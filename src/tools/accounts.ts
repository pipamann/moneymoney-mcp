import * as z from "zod";
import { buildCommand, runCommand, type ScriptRunner } from "../applescript.ts";
import { formatTimestamp } from "../dates.ts";
import { roundCents } from "../money.ts";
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

/**
 * Mask an account identifier down to its last four characters (plus the
 * country code of an IBAN). Labels such as "Bargeld" or "Konto 2" are not
 * identifiers and stay readable; numbers are always masked.
 */
export function maskAccountNumber(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const compact = value.replace(/\s+/g, "");
  const digits = compact.replace(/\D/g, "").length;
  const numeric = /^[\d\-/.]+$/.test(compact);
  if (!numeric && digits < 4 && !compact.includes("@")) return value;
  if (compact.length <= 4) return "*".repeat(compact.length);
  const keep = /^[A-Z]{2}\d{2}/.test(compact) ? 2 : 0;
  return `${compact.slice(0, keep)}****${compact.slice(-4)}`;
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

/**
 * MoneyMoney lists groups and accounts as one flat list; `indentation`
 * gives the nesting. Group entries become the `group` of the accounts below them.
 */
export function mapAccounts(raw: RawAccount[], includeSensitive: boolean): AccountsResult {
  const accounts: Account[] = [];
  const totals = new Map<string, number>();
  const groups: { name: string; indentation: number }[] = [];

  for (const item of raw) {
    const indentation = num(item.indentation) ?? 0;
    while (groups.length > 0 && groups[groups.length - 1]!.indentation >= indentation) groups.pop();
    const name = str(item.name) ?? "Unknown";
    if (bool(item.group)) {
      groups.push({ name, indentation });
      continue;
    }

    const [first, ...rest] = balances(item.balance);
    const accountNumber = str(item.accountNumber);
    const refreshed = date(item.refreshTimestamp);
    accounts.push({
      name,
      type: str(item.type),
      group: groups[groups.length - 1]?.name,
      accountNumber: includeSensitive ? accountNumber : maskAccountNumber(accountNumber),
      bic: str(item.bankCode),
      owner: str(item.owner),
      balance: first?.amount,
      currency: first?.currency ?? str(item.currency),
      otherBalances: rest.length > 0 ? rest : undefined,
      portfolio: bool(item.portfolio) ? true : undefined,
      refreshed: refreshed ? formatTimestamp(refreshed) : undefined,
      uuid: str(item.uuid),
    });
    for (const b of [first, ...rest]) {
      if (b) totals.set(b.currency, (totals.get(b.currency) ?? 0) + b.amount);
    }
  }

  return {
    accounts,
    totals: [...totals].map(([currency, balance]) => ({ currency, balance: roundCents(balance) })),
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

export async function exportAccounts(
  runner: ScriptRunner,
  params: { includeSensitive: boolean },
): Promise<AccountsResult> {
  return mapAccounts(await loadAccounts(runner), params.includeSensitive);
}
