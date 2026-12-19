import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { build, type PlistValue } from "plist";
import type { ScriptRunner } from "../src/applescript.ts";
import { daysIn } from "../src/dates.ts";
import { MoneyMoneyError } from "../src/errors.ts";
import { createServer, type ServerOptions } from "../src/server.ts";

const xml = (value: unknown): string => build(value as PlistValue);

/** A client talking to a fresh server in memory. */
export async function connect(options: ServerOptions): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer(options).connect(serverTransport);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientTransport);
  return client;
}

/** Noon UTC, the way MoneyMoney encodes booking dates. */
export function day(value: string): Date {
  return new Date(`${value}T12:00:00Z`);
}

export const ACCOUNTS = [
  { name: "Privat", group: true, indentation: 0, uuid: "g-1", balance: [] },
  {
    name: "Girokonto",
    group: false,
    indentation: 1,
    uuid: "a-1",
    type: "Girokonto",
    accountNumber: "DE89370400440532013000",
    bankCode: "COBADEFFXXX",
    owner: "Max Mustermann",
    currency: "EUR",
    balance: [[1234.5, "EUR"]],
    portfolio: false,
    refreshTimestamp: new Date("2026-10-20T07:30:00Z"),
    icon: new Uint8Array([1, 2, 3]),
    attributes: { "MT940-IBAN": "DE89370400440532013000" },
  },
  {
    name: "Reisekasse",
    group: false,
    indentation: 1,
    uuid: "a-2",
    type: "Bargeld",
    accountNumber: "Bargeld",
    currency: "EUR",
    balance: [
      [100, "EUR"],
      [50.25, "USD"],
    ],
    portfolio: false,
  },
  {
    name: "Depot",
    group: false,
    indentation: 0,
    uuid: "a-3",
    type: "Depot",
    accountNumber: "1234567890",
    currency: "EUR",
    balance: [[2000.1, "EUR"]],
    portfolio: true,
  },
];

export const CATEGORIES = [
  { name: "Haushalt", uuid: "c-1", indentation: 0, group: true, budget: {} },
  {
    name: "Lebensmittel",
    uuid: "c-2",
    indentation: 1,
    group: false,
    budget: { amount: 400, available: 120.5, period: "monthly" },
  },
  { name: "Miete", uuid: "c-3", indentation: 1, group: false, budget: { amount: 0, available: 0, period: "monthly" } },
  { name: "Einnahmen", uuid: "c-4", indentation: 0, group: false, budget: {} },
  { name: "Sonstiges", uuid: "c-5", indentation: 0, group: false, default: true },
];

export interface RawTx {
  id: number;
  bookingDate: Date;
  valueDate?: Date;
  name?: string;
  amount: number;
  currency?: string;
  purpose?: string;
  bookingText?: string;
  categoryUuid?: string;
  accountUuid?: string;
  accountNumber?: string;
  bankCode?: string;
  endToEndReference?: string;
  mandateReference?: string;
  creditorId?: string;
  booked?: boolean;
  checkmark?: boolean;
  comment?: string;
}

export function tx(id: number, date: string, amount: number, extra: Partial<RawTx> = {}): RawTx {
  return {
    id,
    bookingDate: day(date),
    valueDate: day(date),
    name: `Partner ${id}`,
    amount,
    currency: "EUR",
    categoryUuid: "c-5",
    accountUuid: "a-1",
    booked: true,
    checkmark: false,
    ...extra,
  };
}

export const POSITIONS = [
  {
    id: 1,
    name: "World ETF",
    isin: "IE00B4L5Y983",
    securityNumber: "A0RPWH",
    type: "Fonds",
    accountUuid: "a-3",
    assetClassUuid: "x-1",
    quantity: 10,
    price: 100.5,
    currencyOfPrice: "EUR",
    amount: 1005,
    currencyOfAmount: "EUR",
    purchasePrice: 80,
    currencyOfPurchasePrice: "EUR",
    absoluteProfit: 205,
    relativeProfit: 25.625,
    currencyOfProfit: "EUR",
    market: "Xetra",
    tradeTimestamp: new Date("2026-10-20T15:35:00Z"),
  },
  {
    id: 2,
    name: "Old Bond",
    type: "Anleihe",
    accountUuid: "a-3",
    quantity: 1000,
    currencyOfQuantity: "EUR",
    amount: 995.1,
    currencyOfAmount: "EUR",
    tradeTimstamp: new Date("2026-10-19T09:00:00Z"),
  },
];

export interface FakeMoneyMoney {
  runner: ScriptRunner;
  calls: { script: string; args: readonly string[]; signal?: AbortSignal }[];
}

export interface FakeOptions {
  fail?: Error;
  accounts?: object[];
  /** Answer exports longer than this many days with RESULT_TOO_LARGE. */
  maxWindowDays?: number;
}

/** UUIDs of the accounts a selector stands for: the account itself, or every account below a group. */
function accountsFor(accounts: object[], selector: string): Set<string> {
  const list = accounts as { uuid?: string; group?: boolean; indentation?: number }[];
  const start = list.findIndex((a) => a.uuid === selector);
  const found = list[start];
  if (!found) return new Set();
  if (!found.group) return new Set([selector]);
  const members = new Set<string>();
  for (const a of list.slice(start + 1)) {
    if ((a.indentation ?? 0) <= (found.indentation ?? 0)) break;
    if (!a.group && a.uuid) members.add(a.uuid);
  }
  return members;
}

/**
 * A stand-in for osascript + MoneyMoney. It answers export commands from
 * the fixtures, applying the date and account filters MoneyMoney applies.
 * Accounts are matched by UUID only, as the server always sends UUIDs for the accounts it knows.
 */
export function fakeMoneyMoney(transactions: RawTx[] = [], options: FakeOptions = {}): FakeMoneyMoney {
  const calls: FakeMoneyMoney["calls"] = [];
  const runner: ScriptRunner = async (script, args, signal) => {
    calls.push({ script, args, signal });
    if (options.fail) throw options.fail;
    const value = (keyword: string): string | undefined => {
      const match = new RegExp(`${keyword} \\(item (\\d+) of argv\\)`).exec(script);
      return match ? args[Number(match[1]) - 1] : undefined;
    };
    if (script.includes("export accounts")) return xml(options.accounts ?? ACCOUNTS);
    if (script.includes("export categories")) return xml(CATEGORIES);
    // Like MoneyMoney: these exports fail without `as` and, for transactions, `from date`.
    const missing = () =>
      new MoneyMoneyError("APPLESCRIPT_ERROR", "Some parameter is missing for export transactions.");
    if (script.includes("export portfolio")) {
      if (!script.includes('as "plist"')) throw missing();
      return xml({ creator: "Test", portfolio: POSITIONS });
    }
    if (script.includes("export transactions")) {
      const from = value("from date");
      if (from === undefined || !script.includes('as "plist"')) throw missing();
      const to = value("to date") ?? "9999-12-31";
      if (options.maxWindowDays !== undefined && daysIn({ from, to }) > options.maxWindowDays) {
        throw new MoneyMoneyError("RESULT_TOO_LARGE");
      }
      const account = value("from account");
      const members = account === undefined ? undefined : accountsFor(options.accounts ?? ACCOUNTS, account);
      const list = transactions.filter((t) => {
        const d = t.bookingDate.toISOString().slice(0, 10);
        return d >= from && d <= to && (!members || members.has(t.accountUuid ?? ""));
      });
      // Oldest first, to make sure the server sorts by itself.
      list.sort((a, b) => a.bookingDate.getTime() - b.bookingDate.getTime());
      return xml({ creator: "Test", transactions: list });
    }
    if (script.includes("create bank transfer") || script.includes("set transaction")) return "";
    throw new Error(`fake MoneyMoney does not know: ${script}`);
  };
  return { runner, calls };
}
