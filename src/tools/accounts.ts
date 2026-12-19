import * as z from "zod";
import { buildCommand, runCommand, type ScriptRunner } from "../applescript.ts";
import { formatTimestamp } from "../dates.ts";
import { invalidInput } from "../errors.ts";
import { sumByCurrency } from "../money.ts";
import { bool, date, num, parsePlist, str, topArray } from "../plist.ts";

export const accountSchema = z.object({
  name: z.string(),
  type: z.string().optional().describe("Account type as MoneyMoney names it, e.g. Girokonto"),
  group: z.string().optional().describe("Account group (folder) the account is in; also usable as account filter"),
  accountNumber: z
    .string()
    .optional()
    .describe("IBAN, card number or other identifier; masked unless includeSensitive is true"),
  bic: z.string().optional(),
  owner: z.string().optional(),
  balance: z.number().optional(),
  currency: z.string().optional(),
  otherBalances: z
    .array(z.object({ amount: z.number(), currency: z.string() }))
    .optional()
    .describe("Further balances of multi-currency accounts"),
  portfolio: z.literal(true).optional().describe("Present for securities accounts"),
  refreshed: z.string().optional().describe("Last refresh, local time"),
  uuid: z.string().optional(),
});

export const accountsOutputSchema = z.object({
  accounts: z.array(accountSchema),
  totals: z
    .array(z.object({ currency: z.string(), balance: z.number() }))
    .describe("Sum of the listed balances per currency"),
});

export type Account = z.infer<typeof accountSchema>;
export type AccountsResult = z.infer<typeof accountsOutputSchema>;
export type RawAccount = Record<string, unknown>;

export async function loadAccounts(runner: ScriptRunner, signal?: AbortSignal): Promise<RawAccount[]> {
  const xml = await runCommand(runner, buildCommand("export accounts"), signal);
  return topArray(parsePlist(xml));
}

const IBAN_SHAPE = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;

/** Registered ISO 13616 lengths by country code; catches extra leading zeros that still pass Mod-97. */
const IBAN_LENGTHS: Record<string, number> = {
  AD: 24,
  AE: 23,
  AL: 28,
  AT: 20,
  AZ: 28,
  BA: 20,
  BE: 16,
  BG: 22,
  BH: 22,
  BR: 29,
  BY: 28,
  CH: 21,
  CR: 22,
  CY: 28,
  CZ: 24,
  DE: 22,
  DK: 18,
  DO: 28,
  EE: 20,
  EG: 29,
  ES: 24,
  FI: 18,
  FO: 18,
  FR: 27,
  GB: 22,
  GE: 22,
  GI: 23,
  GL: 18,
  GR: 27,
  GT: 28,
  HR: 21,
  HU: 28,
  IE: 22,
  IL: 23,
  IQ: 23,
  IS: 26,
  IT: 27,
  JO: 30,
  KW: 30,
  KZ: 20,
  LB: 28,
  LC: 32,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  LY: 25,
  MC: 27,
  MD: 24,
  ME: 22,
  MK: 19,
  MR: 27,
  MT: 31,
  MU: 30,
  NL: 18,
  NO: 15,
  PK: 24,
  PL: 28,
  PS: 29,
  PT: 25,
  QA: 29,
  RO: 24,
  RS: 22,
  SA: 24,
  SC: 31,
  SD: 18,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
  ST: 25,
  SV: 28,
  TN: 24,
  TR: 26,
  UA: 29,
  VA: 22,
  VG: 24,
  XK: 20,
};

/**
 * Mask an account identifier (IBAN, card number, PayPal address). Every value is
 * masked: a label like "Bargeld" cannot be told apart from an identifier like
 * "RO49AAAA…" by its characters. The last four characters stay visible only
 * while at least four more are hidden, the country code only of an IBAN.
 */
export function maskAccountNumber(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const compact = value.replace(/\s+/g, "");
  if (compact.length < 8) return "****";
  const country = IBAN_SHAPE.test(compact.toUpperCase()) ? compact.slice(0, 2) : "";
  return `${country}****${compact.slice(-4)}`;
}

/** ISO 13616 check: country length (when registered) plus Mod-97 checksum == 1. */
export function isValidIban(iban: string): boolean {
  if (!IBAN_SHAPE.test(iban)) return false;
  const expected = IBAN_LENGTHS[iban.slice(0, 2)];
  if (expected !== undefined && iban.length !== expected) return false;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let remainder = 0;
  for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1;
}

/** The value as a compact, upper-case IBAN, or undefined when it is none. */
export function ibanOf(value: unknown): string | undefined {
  const iban = str(value)?.replace(/\s+/g, "").toUpperCase();
  return iban && isValidIban(iban) ? iban : undefined;
}

const BIC_RE = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/**
 * The value as a BIC, or undefined: MoneyMoney's bankCode also holds German bank
 * codes (BLZ) and other routing numbers. The SEPA placeholder NOTPROVIDED has
 * the shape of a BIC but is none.
 */
export function bicOf(value: unknown): string | undefined {
  const bic = str(value)?.replace(/\s+/g, "").toUpperCase();
  return bic && bic !== "NOTPROVIDED" && BIC_RE.test(bic) ? bic : undefined;
}

/** Balances arrive as [[amount, currency], ...]. */
function balances(value: unknown): { amount: number; currency: string }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!Array.isArray(entry)) return [];
    const amount = num(entry[0]);
    const currency = str(entry[1]);
    return amount === undefined || currency === undefined ? [] : [{ amount, currency }];
  });
}

interface Entry {
  item: RawAccount;
  name: string;
  uuid?: string;
  group: boolean;
  portfolio: boolean;
  /** Innermost group the entry is in. */
  parent?: string;
}

/**
 * MoneyMoney lists groups and accounts as one flat list; `indentation`
 * gives the nesting. Each entry learns the innermost group above it.
 */
function entries(raw: RawAccount[]): Entry[] {
  const groups: { name: string; indentation: number }[] = [];
  return raw.map((item) => {
    const indentation = num(item.indentation) ?? 0;
    while (groups.length > 0 && groups[groups.length - 1]!.indentation >= indentation) groups.pop();
    const entry: Entry = {
      item,
      name: str(item.name) ?? "Unknown",
      uuid: str(item.uuid),
      group: bool(item.group) ?? false,
      portfolio: bool(item.portfolio) ?? false,
      parent: groups[groups.length - 1]?.name,
    };
    if (entry.group) groups.push({ name: entry.name, indentation });
    return entry;
  });
}

export function mapAccounts(raw: RawAccount[], includeSensitive: boolean): AccountsResult {
  const accounts: Account[] = [];
  const amounts: [currency: string, amount: number][] = [];

  for (const { item, name, group, portfolio, parent } of entries(raw)) {
    if (group) continue;
    const [first, ...rest] = balances(item.balance);
    const accountNumber = str(item.accountNumber);
    const refreshed = date(item.refreshTimestamp);
    accounts.push({
      name,
      type: str(item.type),
      group: parent,
      accountNumber: includeSensitive ? accountNumber : maskAccountNumber(accountNumber),
      bic: bicOf(item.bankCode),
      owner: str(item.owner),
      balance: first?.amount,
      currency: first?.currency ?? str(item.currency),
      otherBalances: rest.length > 0 ? rest : undefined,
      portfolio: portfolio ? true : undefined,
      refreshed: refreshed ? formatTimestamp(refreshed) : undefined,
      uuid: str(item.uuid),
    });
    for (const b of [first, ...rest]) {
      if (b) amounts.push([b.currency, b.amount]);
    }
  }

  return {
    accounts,
    totals: sumByCurrency(amounts).map(([currency, balance]) => ({ currency, balance })),
  };
}

/**
 * uuid -> account label for transactions and positions. Accounts that share
 * a name (two "Girokonto" at different banks) get their masked account
 * number added, so they stay apart in summaries.
 */
export function accountNames(raw: RawAccount[]): Map<string, string> {
  const accounts = raw.flatMap((item) => {
    const uuid = str(item.uuid);
    const name = str(item.name);
    if (!uuid || !name || bool(item.group)) return [];
    const number = maskAccountNumber(str(item.accountNumber));
    return [{ uuid, name, withNumber: number ? `${name} (${number})` : undefined }];
  });
  const counts = new Map<string, number>();
  const count = (key: string | undefined) => {
    if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const a of accounts) {
    count(a.name);
    count(a.withNumber);
  }
  const labels = new Map<string, string>();
  for (const a of accounts) {
    if (counts.get(a.name) === 1) labels.set(a.uuid, a.name);
    else if (a.withNumber && counts.get(a.withNumber) === 1) labels.set(a.uuid, a.withNumber);
    else labels.set(a.uuid, `${a.name} (${a.uuid})`);
  }
  return labels;
}

const compact = (value: string): string => value.replace(/\s+/g, "").toUpperCase();

/** MoneyMoney's account types that cannot send a SEPA transfer, even when they carry a settlement IBAN. */
const NO_TRANSFERS = new Set(["Credit card", "PayPal", "Fixed term deposit", "Loan account", "Portfolio"]);

/** Could MoneyMoney send a transfer from this entry? Needs a real account with an IBAN; the bank decides the rest. */
const canPay = (e: Entry): boolean =>
  !e.group && !e.portfolio && !NO_TRANSFERS.has(str(e.item.type) ?? "") && ibanOf(e.item.accountNumber) !== undefined;

/**
 * Turn an account selector into the UUID MoneyMoney should get. MoneyMoney itself
 * takes the first account or group whose name fits, and several of them often
 * share a name ("PayPal", "Tagesgeldkonto", an account inside a group of the same
 * name). Matches UUIDs, names, the labels this server prints and account numbers
 * (IBANs, PayPal addresses) written with or without spaces, ignoring case.
 *
 * - one match: its UUID
 * - several: INVALID_INPUT listing them, so the model can pass a UUID
 * - none: the selector unchanged, for MoneyMoney to judge
 *
 * With `bankAccountsOnly` (transfers) only accounts with an IBAN count, so no
 * group, securities account, card, PayPal or cash account, and a selector that
 * matches nothing is an error too.
 */
export function resolveAccount(raw: RawAccount[], selector: string, bankAccountsOnly = false): string {
  const wanted = selector.trim();
  const lower = wanted.toLowerCase();
  const number = compact(wanted);
  const labels = accountNames(raw);
  const matches = entries(raw).filter((e) => {
    if (!e.uuid) return false;
    if (e.uuid.toLowerCase() === lower || e.name.toLowerCase() === lower) return true;
    if (labels.get(e.uuid)?.toLowerCase() === lower) return true;
    const accountNumber = str(e.item.accountNumber);
    return accountNumber !== undefined && compact(accountNumber) === number;
  });
  const usable = bankAccountsOnly ? matches.filter(canPay) : matches;
  if (usable.length === 1) return usable[0]!.uuid!;

  const describe = (e: Entry) => {
    const kind = e.group ? "group" : e.portfolio ? "securities account" : "account";
    return `${e.group ? e.name : labels.get(e.uuid!)} (${kind}${e.parent ? ` in ${e.parent}` : ""}, uuid ${e.uuid})`;
  };
  if (usable.length > 1) {
    throw invalidInput(
      `"${wanted}" matches ${usable.length} accounts or groups: ${usable.map(describe).join("; ")}. Pass the uuid of the one you mean.`,
    );
  }
  if (matches.length > 0) {
    throw invalidInput(
      `"${wanted}" cannot pay a transfer: ${matches.map(describe).join("; ")}. That takes a bank account with an IBAN, not a group, card, PayPal, cash or securities account.`,
    );
  }
  if (bankAccountsOnly) {
    throw invalidInput(`No account matches "${wanted}". Take its name or uuid from export_accounts.`);
  }
  return wanted;
}

export async function exportAccounts(
  runner: ScriptRunner,
  params: { includeSensitive: boolean },
  signal?: AbortSignal,
): Promise<AccountsResult> {
  return mapAccounts(await loadAccounts(runner, signal), params.includeSensitive);
}
