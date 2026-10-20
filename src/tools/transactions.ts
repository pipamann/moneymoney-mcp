import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as z from "zod";
import { buildCommand, runCommand, type ScriptRunner } from "../applescript.ts";
import { addDays, addYears, type DayRange, daySchema, daysIn, formatDay, localDay, windowEndingOn } from "../dates.ts";
import { InvalidInputError, ResultTooLargeError, TimeoutError } from "../errors.ts";
import { roundCents } from "../money.ts";
import { bool, date, dictArray, num, parsePlist, str } from "../plist.ts";
import { accountNames, loadAccounts } from "./accounts.ts";
import { categoryPaths, loadCategories } from "./categories.ts";

// --- Inputs -----------------------------------------------------------------

export const filterShape = {
  account: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Account UUID, IBAN, account number, name or group name (see export_accounts)"),
  category: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Category UUID or name; separate nested names with a backslash, e.g. Haushalt\\Lebensmittel"),
  fromDate: daySchema.optional().describe("First booking date, YYYY-MM-DD. Default: 12 months before toDate"),
  toDate: daySchema
    .optional()
    .describe("Last booking date, YYYY-MM-DD, inclusive. Default: today. Use a future date to include scheduled transactions"),
};

export const matchShape = {
  search: z
    .string()
    .trim()
    .min(2)
    .optional()
    .describe(
      "Case-insensitive text matched against counterparty name and IBAN, purpose, booking text, comment and SEPA references",
    ),
  amountMin: z.number().nonnegative().optional().describe("Minimum absolute amount (matches money in and out)"),
  amountMax: z.number().nonnegative().optional().describe("Maximum absolute amount (matches money in and out)"),
};

interface Filter {
  account?: string;
  category?: string;
  fromDate?: string;
  toDate?: string;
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
  amount: z.number().describe("Negative when money goes out"),
  currency: z.string().optional(),
  purpose: z.string().optional(),
  bookingText: z.string().optional(),
  category: z.string().optional(),
  account: z.string().optional(),
  comment: z.string().optional(),
  booked: z.boolean().describe("false for pending or scheduled transactions"),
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
  const from = filter.fromDate ?? addDays(addYears(to < today ? to : today, -1), 1);
  if (from > to) {
    throw new InvalidInputError(
      `fromDate ${from} is after toDate ${to}. toDate defaults to today; pass it to look at scheduled transactions.`,
    );
  }
  return { from, to };
}

interface Labels {
  accounts: Map<string, string>;
  categories: Map<string, string>;
}

async function loadLabels(runner: ScriptRunner, signal: AbortSignal | undefined): Promise<Labels> {
  signal?.throwIfAborted();
  const accounts = accountNames(await loadAccounts(runner, signal));
  const categories = categoryPaths(await loadCategories(runner, signal));
  return { accounts, categories };
}

export function mapTransaction(t: RawTransaction, labels: Labels): Transaction {
  const booking = date(t.bookingDate);
  const value = date(t.valueDate);
  const day = booking ? formatDay(booking) : "";
  const valueDay = value ? formatDay(value) : undefined;
  const categoryUuid = str(t.categoryUuid);
  const accountUuid = str(t.accountUuid);
  return {
    id: num(t.id),
    date: day,
    valueDate: valueDay !== day ? valueDay : undefined,
    name: str(t.name),
    amount: num(t.amount) ?? 0,
    currency: str(t.currency),
    purpose: str(t.purpose),
    bookingText: str(t.bookingText),
    category: (categoryUuid && labels.categories.get(categoryUuid)) || str(t.category),
    account: accountUuid ? labels.accounts.get(accountUuid) : undefined,
    comment: str(t.comment),
    booked: bool(t.booked) ?? true,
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

export function matches(t: RawTransaction, match: Match): boolean {
  if (match.search) {
    const needle = match.search.toLowerCase();
    const haystack = SEARCH_FIELDS.map((f) => str(t[f]) ?? "").join("\n").toLowerCase();
    // IBANs are often written with spaces but stored without.
    const compactNeedle = needle.replace(/\s+/g, "");
    if (!haystack.includes(needle) && !haystack.replace(/[ \t]+/g, "").includes(compactNeedle)) {
      return false;
    }
  }
  const amount = Math.abs(num(t.amount) ?? 0);
  if (match.amountMin !== undefined && amount < match.amountMin) return false;
  if (match.amountMax !== undefined && amount > match.amountMax) return false;
  return true;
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

/**
 * Visit every matching transaction of the range, newest first. MoneyMoney is
 * asked for one year at a time, so each export stays small however long the
 * range is. The newest window also covers everything after today, where only
 * scheduled transactions live, and after an empty window the next one doubles
 * in length, so a range like "since 1900" costs a few extra calls, not a hundred.
 */
async function scan(
  runner: ScriptRunner,
  filter: Filter,
  range: DayRange,
  today: string,
  match: Match,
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
    hooks.signal?.throwIfAborted();
    let xml: string;
    try {
      xml = await runCommand(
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
        hooks.signal,
      );
    } catch (e) {
      // A window enlarged after empty years can still meet dense older data: retry one year.
      if (years > 1 && (e instanceof ResultTooLargeError || e instanceof TimeoutError)) {
        years = 1;
        window = windowEndingOn(window.to, 1, range.from);
        continue;
      }
      throw e;
    }
    const raw = dictArray(parsePlist(xml), "transactions");
    raw.sort(byDateDesc);
    for (const t of raw) if (matches(t, match)) visit(t);
    await hooks.onProgress?.(daysIn({ from: window.from, to: range.to }), total, window);

    if (window.from <= range.from) return;
    years = raw.length === 0 ? Math.min(years * 2, MAX_WINDOW_YEARS) : 1;
    window = windowEndingOn(addDays(window.from, -1), years, range.from);
  }
}

// --- Totals -----------------------------------------------------------------

type Sums = { count: number; income: number; expenses: number };

class Totals {
  private readonly sums = new Map<string, Sums>();

  add(key: string, amount: number): void {
    const s = this.sums.get(key) ?? { count: 0, income: 0, expenses: 0 };
    s.count += 1;
    if (amount >= 0) s.income += amount;
    else s.expenses += amount;
    this.sums.set(key, s);
  }

  entries(): [string, { count: number; income: number; expenses: number; net: number }][] {
    return [...this.sums].map(([key, s]) => [
      key,
      {
        count: s.count,
        income: roundCents(s.income),
        expenses: roundCents(s.expenses),
        net: roundCents(s.income + s.expenses),
      },
    ]);
  }
}

function currencyTotals(totals: Totals): z.infer<typeof totalsSchema> {
  return totals.entries().map(([currency, sums]) => ({ currency, ...sums }));
}

// --- Tools ------------------------------------------------------------------

export async function listTransactions(
  runner: ScriptRunner,
  params: Filter & Match & { limit: number; offset: number },
  now: Date,
  hooks: ScanHooks = {},
): Promise<ListResult> {
  const today = localDay(now);
  const range = resolveRange(params, today);
  const labels = await loadLabels(runner, hooks.signal);
  const totals = new Totals();
  const page: Transaction[] = [];
  let index = 0;
  await scan(runner, params, range, today, params, hooks, (t) => {
    totals.add(str(t.currency) ?? "", num(t.amount) ?? 0);
    if (index >= params.offset && page.length < params.limit) page.push(mapTransaction(t, labels));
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
  params: Filter,
  now: Date,
  hooks: ScanHooks = {},
): Promise<FileResult> {
  const today = localDay(now);
  const range = resolveRange(params, today);
  const labels = await loadLabels(runner, hooks.signal);
  const totals = new Totals();
  const all: Transaction[] = [];
  await scan(runner, params, range, today, {}, hooks, (t) => {
    totals.add(str(t.currency) ?? "", num(t.amount) ?? 0);
    all.push(mapTransaction(t, labels));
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
  const today = localDay(now);
  const range = resolveRange(params, today);
  const labels = await loadLabels(runner, hooks.signal);
  const totals = new Totals();
  const groups = new Totals();
  let count = 0;
  await scan(runner, params, range, today, params, hooks, (t) => {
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
            : (tx.name?.trim() || "(no name)");
    totals.add(currency, amount);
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
