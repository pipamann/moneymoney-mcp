import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as z from "zod";
import { buildCommand, runCommand, type ScriptRunner } from "../applescript.ts";
import {
  addDays,
  type DayRange,
  daySchema,
  daysIn,
  formatDay,
  localDay,
  windowEndingOn,
  yearsBefore,
} from "../dates.ts";
import { checkCancelled, invalidInput, MoneyMoneyError } from "../errors.ts";
import { fromUnits, toUnits } from "../money.ts";
import { bool, date, dictArray, num, parsePlist, str } from "../plist.ts";
import { accountNames, bicOf, loadAccounts, maskAccountNumber, resolveAccount } from "./accounts.ts";
import { categoryPaths, loadCategories } from "./categories.ts";

// --- Inputs -----------------------------------------------------------------

export const filterShape = {
  account: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Account or account group: name, UUID or IBAN (see export_accounts). If several share the name, the error lists their UUIDs",
    ),
  category: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Category UUID or name; separate nested names with a backslash, e.g. Haushalt\\Lebensmittel"),
  fromDate: daySchema
    .optional()
    .describe("First booking date, YYYY-MM-DD. Default: 12 months before today, or before toDate if that is earlier"),
  toDate: daySchema
    .optional()
    .describe(
      "Last booking date, YYYY-MM-DD, inclusive. Default: today. Use a future date to include scheduled transactions",
    ),
  direction: z.enum(["in", "out"]).optional().describe("in: only money received, out: only money paid"),
};

export const matchShape = {
  search: z
    .string()
    .trim()
    .min(2)
    .optional()
    .describe(
      "Text to find in counterparty name and IBAN, purpose, booking text, comment and SEPA references. Ignores case, accents and punctuation; ü and ue, ß and ss count as the same. Several words match from the start of a word, so H&M does not find GmbH Markt. From six characters on, spaces do not count either (IBANs, lines broken inside a word)",
    ),
  amountMin: z.number().nonnegative().optional().describe("Minimum absolute amount (matches money in and out)"),
  amountMax: z.number().nonnegative().optional().describe("Maximum absolute amount (matches money in and out)"),
};

export const sensitiveShape = {
  includeSensitive: z
    .boolean()
    .default(false)
    .describe("Return full counterparty IBANs and BICs instead of masked IBANs (default false)"),
};

interface Filter {
  account?: string;
  category?: string;
  fromDate?: string;
  toDate?: string;
  direction?: "in" | "out";
}

interface Match {
  search?: string;
  amountMin?: number;
  amountMax?: number;
}

/** Shared cross-field checks, used with `.superRefine` on the tool input schemas. */
export function checkFilter(value: Filter & Match, ctx: z.RefinementCtx): void {
  if (value.fromDate && value.toDate && value.fromDate > value.toDate) {
    ctx.addIssue({ code: "custom", path: ["fromDate"], message: "fromDate must not be after toDate" });
  }
  if (value.amountMin !== undefined && value.amountMax !== undefined && value.amountMin > value.amountMax) {
    ctx.addIssue({ code: "custom", path: ["amountMin"], message: "amountMin must not be greater than amountMax" });
  }
}

// --- Outputs ----------------------------------------------------------------

export const transactionSchema = z.object({
  id: z.number().optional(),
  date: z.string().describe("Booking date"),
  valueDate: z.string().optional().describe("Only present when it differs from the booking date"),
  name: z.string().optional().describe("Counterparty"),
  counterpartyAccount: z
    .string()
    .optional()
    .describe("Counterparty IBAN or account number; masked unless includeSensitive is true"),
  counterpartyBic: z.string().optional().describe("Only with includeSensitive, and only when the bank sent a BIC"),
  amount: z.number().describe("Negative when money goes out"),
  currency: z.string().optional(),
  purpose: z.string().optional(),
  bookingText: z.string().optional(),
  endToEndReference: z.string().optional().describe("SEPA end-to-end reference"),
  mandateReference: z.string().optional().describe("SEPA direct debit mandate"),
  creditorId: z.string().optional().describe("SEPA creditor ID of a direct debit"),
  category: z.string().optional(),
  account: z.string().optional(),
  comment: z.string().optional(),
  booked: z
    .boolean()
    .optional()
    .describe("false for pending or scheduled transactions; missing if MoneyMoney gives no status"),
  checkmark: z.literal(true).optional(),
});

export const totalsSchema = z.array(
  z.object({
    currency: z.string(),
    count: z.number(),
    income: z.number().describe("Sum of positive amounts"),
    expenses: z.number().describe("Sum of negative amounts"),
    net: z.number(),
  }),
);

const rangeShape = {
  from: z.string(),
  to: z.string(),
};

export const listOutputSchema = z.object({
  ...rangeShape,
  totalCount: z.number().describe("Matching transactions in the whole range"),
  offset: z.number(),
  returned: z.number(),
  hasMore: z.boolean().describe("More matching transactions follow; raise offset to page"),
  totals: totalsSchema.describe("Over all matching transactions in the range, not only the returned ones"),
  transactions: z.array(transactionSchema).describe("Newest first"),
});

export const fileOutputSchema = z.object({
  ...rangeShape,
  filePath: z.string(),
  totalCount: z.number(),
  totals: totalsSchema,
});

export const summaryOutputSchema = z.object({
  ...rangeShape,
  groupBy: z.string(),
  totalCount: z.number(),
  totals: totalsSchema,
  groups: z.array(
    z.object({
      key: z.string(),
      currency: z.string(),
      count: z.number(),
      income: z.number(),
      expenses: z.number(),
      net: z.number(),
    }),
  ),
  omittedGroups: z.number().describe("Groups left out because of limit; they are still part of totals"),
});

export type Transaction = z.infer<typeof transactionSchema>;
export type ListResult = z.infer<typeof listOutputSchema>;
export type FileResult = z.infer<typeof fileOutputSchema>;
export type SummaryResult = z.infer<typeof summaryOutputSchema>;
export type RawTransaction = Record<string, unknown>;

// --- Fetching ---------------------------------------------------------------

export function resolveRange(filter: Filter, today: string): DayRange {
  const to = filter.toDate ?? today;
  // The 12 months up to today (or up to toDate if that is earlier): exactly one export window.
  const from = filter.fromDate ?? yearsBefore(to < today ? to : today, 1);
  if (from > to) {
    throw invalidInput(
      `fromDate ${from} is after toDate ${to}. toDate defaults to today; pass it to look at scheduled transactions.`,
    );
  }
  return { from, to };
}

interface Labels {
  accounts: Map<string, string>;
  categories: Map<string, string>;
}

/** Names for account and category UUIDs, and the account filter as MoneyMoney should get it. */
async function prepare(
  runner: ScriptRunner,
  filter: Filter,
  signal: AbortSignal | undefined,
): Promise<{ labels: Labels; account: string | undefined }> {
  checkCancelled(signal);
  const accounts = await loadAccounts(runner, signal);
  const categories = categoryPaths(await loadCategories(runner, signal));
  return {
    labels: { accounts: accountNames(accounts), categories },
    account: filter.account === undefined ? undefined : resolveAccount(accounts, filter.account),
  };
}

/** MoneyMoney writes this when the payer gave no end-to-end reference. */
const NO_REFERENCE = "NOTPROVIDED";

export function mapTransaction(t: RawTransaction, labels: Labels, includeSensitive = false): Transaction {
  const booking = date(t.bookingDate);
  const value = date(t.valueDate);
  const day = booking ? formatDay(booking) : "";
  const valueDay = value ? formatDay(value) : undefined;
  const categoryUuid = str(t.categoryUuid);
  const accountUuid = str(t.accountUuid);
  const counterpartyAccount = str(t.accountNumber);
  const endToEnd = str(t.endToEndReference);
  return {
    id: num(t.id),
    date: day,
    valueDate: valueDay !== day ? valueDay : undefined,
    name: str(t.name),
    counterpartyAccount: includeSensitive ? counterpartyAccount : maskAccountNumber(counterpartyAccount),
    counterpartyBic: includeSensitive ? bicOf(t.bankCode) : undefined,
    amount: num(t.amount) ?? 0,
    currency: str(t.currency),
    purpose: str(t.purpose),
    bookingText: str(t.bookingText),
    endToEndReference: endToEnd !== NO_REFERENCE ? endToEnd : undefined,
    mandateReference: str(t.mandateReference),
    creditorId: str(t.creditorId),
    category: (categoryUuid && labels.categories.get(categoryUuid)) || str(t.category),
    account: accountUuid ? (labels.accounts.get(accountUuid) ?? accountUuid) : undefined,
    comment: str(t.comment),
    booked: bool(t.booked),
    checkmark: bool(t.checkmark) ? true : undefined,
  };
}

const SEARCH_FIELDS = [
  "name",
  "purpose",
  "bookingText",
  "comment",
  "accountNumber",
  "endToEndReference",
  "mandateReference",
  "creditorId",
] as const;

const UMLAUTS: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };

/**
 * Text as the search compares it: lowercase, umlauts spelled out (ü = ue, the
 * way banks often transmit them), other accents dropped, and every run of
 * punctuation or white space as one space.
 */
export function fold(text: string): string {
  const lower = text.toLowerCase();
  // Most bank texts are plain ASCII; skip Unicode normalization for them.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: \x00-\x7f is an intentional ASCII range test (matches any non-ASCII char).
  if (!/[^\x00-\x7f]/.test(lower)) return lower.replace(/[^a-z0-9]+/g, " ").trim();
  return lower
    .normalize("NFC")
    .replace(/[äöüß]/g, (c) => UMLAUTS[c]!)
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** A field the search looks at, without the "NOTPROVIDED" placeholder the results do not show either. */
function searchValue(t: RawTransaction, field: (typeof SEARCH_FIELDS)[number]): string | undefined {
  const value = str(t[field]);
  return field === "endToEndReference" && value === NO_REFERENCE ? undefined : value;
}

/**
 * Does the search text occur in one of the fields? Each field on its own, so a
 * match never spans two fields.
 *
 * - One word matches anywhere, several words must begin at a word: "E.ON"
 *   finds "E.ON SE" but not "Miete online", "H&M" not "GmbH Markt".
 * - Abbreviations of single letters must stand alone: "C&A" finds "C & A Mode"
 *   but not "S.C.A." or "C. Abel". A number next to them is fine: "H&M" finds
 *   "H&M, 1. OG".
 * - Text of six or more characters also matches with spaces left out or added,
 *   still from the start of a word: banks break long purposes into lines in the
 *   middle of a word ("Apple Se rvices"), and IBANs and references come with or
 *   without spaces. "INV4711" finds "INV-4711", "Miete 1000" not "Untermiete 1000".
 *   Shorter text like "1&1", "O2" or "4711" does not, or it would match dates
 *   and amounts like "11.10." or "47,11".
 * - Text that folds to less than two characters, like "C++" or "€€", and short
 *   codes of single characters with a digit, like "1&1", are compared as typed,
 *   but not inside a longer word or number: folded, "1&1" would be the "1 1"
 *   of "1.1.2026" or "1,1 %", and "1.1" is not in "11.12.".
 */
function textMatcher(search: string): (t: RawTransaction) => boolean {
  const pattern = (source: string) => RegExp.prototype.test.bind(new RegExp(source, "u"));
  const needle = fold(search);
  const compactNeedle = needle.replaceAll(" ", "");
  const words = needle.split(" ");
  const singles = words.every((w) => w.length === 1);
  if (compactNeedle.length < 2 || (singles && compactNeedle.length < 6 && /\p{N}/u.test(needle))) {
    const raw = search.trim().toLowerCase();
    const chars = [...raw];
    const edge = (c: string | undefined) => /[\p{L}\p{N}]/u.test(c ?? "");
    const literal = pattern(
      (edge(chars[0]) ? "(?<![\\p{L}\\p{N}])" : "") +
        raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
        (edge(chars.at(-1)) ? "(?![\\p{L}\\p{N}])" : ""),
    );
    return (t) =>
      SEARCH_FIELDS.some((f) => {
        const value = searchValue(t, f);
        return value !== undefined && literal(value.toLowerCase());
      });
  }
  // fold() leaves only letters, digits and single spaces: nothing to escape in a pattern.
  const matches: (folded: string) => boolean = singles
    ? // Whole letters, with no single letter right before or after.
      pattern(`(?<!(?:^| )\\p{L} )(?<=^| )${needle}(?= |$)(?! \\p{L}(?: |$))`)
    : words.length > 1
      ? (folded) => ` ${folded}`.includes(` ${needle}`)
      : (folded) => folded.includes(needle);
  // From the start of a word, with or without a space between any two characters.
  const spaced = compactNeedle.length >= 6 ? pattern(`(?<![^ ])${[...compactNeedle].join(" ?")}`) : undefined;
  return (t) =>
    SEARCH_FIELDS.some((f) => {
      const value = searchValue(t, f);
      if (value === undefined) return false;
      const folded = fold(value);
      return matches(folded) || (spaced?.(folded) ?? false);
    });
}

/** The checks a transaction must pass besides MoneyMoney's own account, category and date filters. */
export function matcher(params: Filter & Match): (t: RawTransaction) => boolean {
  const text = params.search ? textMatcher(params.search) : undefined;
  return (t) => {
    const amount = num(t.amount) ?? 0;
    if (params.direction === "in" && !(amount > 0)) return false;
    if (params.direction === "out" && !(amount < 0)) return false;
    const absolute = Math.abs(amount);
    if (params.amountMin !== undefined && absolute < params.amountMin) return false;
    if (params.amountMax !== undefined && absolute > params.amountMax) return false;
    return text === undefined || text(t);
  };
}

/** Newest booking date first; MoneyMoney does not document its order. */
function byDateDesc(a: RawTransaction, b: RawTransaction): number {
  const da = date(a.bookingDate)?.getTime() ?? 0;
  const db = date(b.bookingDate)?.getTime() ?? 0;
  return db - da || (num(b.id) ?? 0) - (num(a.id) ?? 0);
}

/** Progress reporting and cancellation for scans over several years. */
export interface ScanHooks {
  signal?: AbortSignal;
  /** `done` and `total` count days of the range; `window` is the part just read. */
  onProgress?: (done: number, total: number, window: DayRange) => Promise<void>;
}

/** Longest window after several empty ones; empty exports are cheap whatever their span. */
const MAX_WINDOW_YEARS = 16;

/** One export of MoneyMoney's transactions; `account` and `category` as MoneyMoney takes them. */
export async function exportWindow(
  runner: ScriptRunner,
  filter: { account?: string; category?: string },
  window: DayRange,
  signal?: AbortSignal,
): Promise<RawTransaction[]> {
  const xml = await runCommand(
    runner,
    buildCommand(
      "export transactions",
      [
        ["from account", filter.account],
        ["from category", filter.category],
        ["from date", window.from],
        ["to date", window.to],
      ],
      'as "plist"',
    ),
    signal,
  );
  return dictArray(parsePlist(xml), "transactions");
}

/**
 * Visit every matching transaction of the range, newest first. MoneyMoney is
 * asked for one year at a time, so each export stays small however long the
 * range is. The newest window also covers everything after today, where only
 * scheduled transactions live, and after an empty window the next one doubles
 * in length, so a range like "since 1900" costs a few extra calls, not a hundred.
 */
async function scan(
  runner: ScriptRunner,
  filter: { account?: string; category?: string },
  range: DayRange,
  today: string,
  accept: (t: RawTransaction) => boolean,
  hooks: ScanHooks,
  visit: (t: RawTransaction) => void,
): Promise<void> {
  const total = daysIn(range);
  let window: DayRange = {
    from: windowEndingOn(range.to < today ? range.to : today, 1, range.from).from,
    to: range.to,
  };
  let years = 1;
  for (;;) {
    checkCancelled(hooks.signal);
    let raw: RawTransaction[];
    try {
      raw = await exportWindow(runner, filter, window, hooks.signal);
    } catch (e) {
      // A window enlarged after empty years can still meet dense older data: retry one year.
      const tooBig = e instanceof MoneyMoneyError && (e.code === "RESULT_TOO_LARGE" || e.code === "TIMEOUT");
      if (years > 1 && tooBig) {
        years = 1;
        window = windowEndingOn(window.to, 1, range.from);
        continue;
      }
      throw e;
    }
    raw.sort(byDateDesc);
    for (const t of raw) if (accept(t)) visit(t);
    await hooks.onProgress?.(daysIn({ from: window.from, to: range.to }), total, window);

    if (window.from <= range.from) return;
    years = raw.length === 0 ? Math.min(years * 2, MAX_WINDOW_YEARS) : 1;
    window = windowEndingOn(addDays(window.from, -1), years, range.from);
  }
}

// --- Totals -----------------------------------------------------------------

/** Income and expenses in exact 10^-8 units, see toUnits. */
type Sums = { count: number; income: bigint; expenses: bigint };

class Totals {
  private readonly sums = new Map<string, Sums>();

  add(key: string, amount: number): void {
    const s = this.sums.get(key) ?? { count: 0, income: 0n, expenses: 0n };
    s.count += 1;
    if (amount >= 0) s.income += toUnits(amount);
    else s.expenses += toUnits(amount);
    this.sums.set(key, s);
  }

  entries(): [string, { count: number; income: number; expenses: number; net: number }][] {
    return [...this.sums].map(([key, s]) => [
      key,
      {
        count: s.count,
        income: fromUnits(s.income),
        expenses: fromUnits(s.expenses),
        net: fromUnits(s.income + s.expenses),
      },
    ]);
  }
}

function currencyTotals(totals: Totals): z.infer<typeof totalsSchema> {
  return totals.entries().map(([currency, sums]) => ({ currency, ...sums }));
}

// --- Tools ------------------------------------------------------------------

type Sensitive = { includeSensitive?: boolean };

/**
 * Shared scaffolding for the three scanning tools: resolve the range, load the
 * labels, then scan every matching transaction of the range, feeding each one to
 * `visit` and adding it to the per-currency totals. Each tool only supplies what
 * it does with a transaction and turns the returned pieces into its own result.
 */
async function scanRange(
  runner: ScriptRunner,
  params: Filter & Match,
  now: Date,
  hooks: ScanHooks,
  visit: (t: RawTransaction, labels: Labels) => void,
): Promise<{ range: DayRange; labels: Labels; totals: Totals }> {
  const today = localDay(now);
  const range = resolveRange(params, today);
  const { labels, account } = await prepare(runner, params, hooks.signal);
  const totals = new Totals();
  await scan(runner, { account, category: params.category }, range, today, matcher(params), hooks, (t) => {
    totals.add(str(t.currency) ?? "", num(t.amount) ?? 0);
    visit(t, labels);
  });
  return { range, labels, totals };
}

export async function listTransactions(
  runner: ScriptRunner,
  params: Filter & Match & Sensitive & { limit: number; offset: number },
  now: Date,
  hooks: ScanHooks = {},
): Promise<ListResult> {
  const page: Transaction[] = [];
  let index = 0;
  const { range, totals } = await scanRange(runner, params, now, hooks, (t, labels) => {
    if (index >= params.offset && page.length < params.limit) {
      page.push(mapTransaction(t, labels, params.includeSensitive));
    }
    index += 1;
  });
  return {
    ...range,
    totalCount: index,
    offset: params.offset,
    returned: page.length,
    hasMore: params.offset + page.length < index,
    totals: currencyTotals(totals),
    transactions: page,
  };
}

/** Write every matching transaction of the range to a private temp file. */
export async function exportTransactionsToFile(
  runner: ScriptRunner,
  params: Filter & Match & Sensitive,
  now: Date,
  hooks: ScanHooks = {},
): Promise<FileResult> {
  const all: Transaction[] = [];
  const { range, totals } = await scanRange(runner, params, now, hooks, (t, labels) => {
    all.push(mapTransaction(t, labels, params.includeSensitive));
  });
  const dir = await mkdtemp(join(tmpdir(), "moneymoney-"));
  const filePath = join(dir, `transactions-${range.from}-to-${range.to}.json`);
  await writeFile(filePath, JSON.stringify(all), { mode: 0o600 });
  return { ...range, filePath, totalCount: all.length, totals: currencyTotals(totals) };
}

export const groupByValues = ["category", "month", "counterparty", "account"] as const;
export type GroupBy = (typeof groupByValues)[number];

export async function summarizeTransactions(
  runner: ScriptRunner,
  params: Filter & Match & { groupBy: GroupBy; limit: number },
  now: Date,
  hooks: ScanHooks = {},
): Promise<SummaryResult> {
  const groups = new Totals();
  let count = 0;
  const { range, totals } = await scanRange(runner, params, now, hooks, (t, labels) => {
    const currency = str(t.currency) ?? "";
    const amount = num(t.amount) ?? 0;
    const tx = mapTransaction(t, labels);
    const key =
      params.groupBy === "month"
        ? tx.date.slice(0, 7)
        : params.groupBy === "category"
          ? (tx.category ?? "(no category)")
          : params.groupBy === "account"
            ? (tx.account ?? "(unknown account)")
            : tx.name?.trim() || "(no name)";
    // Group per key and currency; \u0000 cannot occur in either.
    groups.add(`${key}\u0000${currency}`, amount);
    count += 1;
  });

  const all = groups.entries().map(([id, sums]) => {
    const [key = "", currency = ""] = id.split("\u0000");
    return { key, currency, ...sums };
  });
  let shown: typeof all;
  if (params.groupBy === "month") {
    // Keep the most recent months, listed in calendar order.
    all.sort((a, b) => a.key.localeCompare(b.key) || a.currency.localeCompare(b.currency));
    shown = all.slice(Math.max(0, all.length - params.limit));
  } else {
    all.sort((a, b) => a.expenses - b.expenses || b.income - a.income);
    shown = all.slice(0, params.limit);
  }
  return {
    ...range,
    groupBy: params.groupBy,
    totalCount: count,
    totals: currencyTotals(totals),
    groups: shown,
    omittedGroups: all.length - shown.length,
  };
}
