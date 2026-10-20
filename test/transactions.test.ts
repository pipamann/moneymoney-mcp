import assert from "node:assert/strict";
import { readFile, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { describe, it } from "node:test";
import {
  exportTransactionsToFile,
  listTransactions,
  resolveRange,
  summarizeTransactions,
} from "../src/tools/transactions.ts";
import { day, type FakeMoneyMoney, fakeMoneyMoney, tx } from "./helpers.ts";

const NOW = new Date("2026-10-20T10:00:00Z");
const TODAY = "2026-10-20";

/** from/to of every transactions export, in call order. */
const windows = (calls: FakeMoneyMoney["calls"]) =>
  calls.filter((c) => c.script.includes("export transactions")).map((c) => c.args.slice(-2));

const TRANSACTIONS = [
  tx(1, "2024-03-05", -40, { name: "REWE Markt", categoryUuid: "c-2", purpose: "Einkauf" }),
  tx(2, "2025-12-24", 2500, { name: "Arbeitgeber GmbH", categoryUuid: "c-4", purpose: "Gehalt Dezember" }),
  tx(3, "2026-09-01", -800, { name: "Vermieterin", categoryUuid: "c-3", accountNumber: "DE02120300000000202051" }),
  tx(4, "2026-09-15", -55.55, { name: "REWE Markt", categoryUuid: "c-2", endToEndReference: "INV-4711" }),
  tx(5, "2026-09-15", -12.3, { name: "Kiosk", currency: "USD", accountUuid: "a-2" }),
  tx(6, "2026-10-18", -20, {
    name: "Kartenzahlung",
    booked: false,
    valueDate: day("2026-10-21"),
    checkmark: true,
    comment: "noch offen",
  }),
  tx(7, "2026-11-01", -800, { name: "Vermieterin", categoryUuid: "c-3", booked: false }),
];

const base = { limit: 100, offset: 0 };

describe("resolveRange", () => {
  it("defaults to the 12 months up to today, or up to an earlier toDate", () => {
    assert.deepEqual(resolveRange({}, TODAY), { from: "2025-10-21", to: "2026-10-20" });
    assert.deepEqual(resolveRange({ toDate: "2025-12-31" }, TODAY), { from: "2025-01-01", to: "2025-12-31" });
  });

  it("keeps the recent months when toDate is in the future", () => {
    assert.deepEqual(resolveRange({ toDate: "2027-10-20" }, TODAY), { from: "2025-10-21", to: "2027-10-20" });
  });

  it("explains a future fromDate instead of returning nothing", () => {
    assert.throws(() => resolveRange({ fromDate: "2026-11-01" }, TODAY), /toDate defaults to today/);
  });
});

describe("listTransactions", () => {
  it("lists the default range newest first with names instead of UUIDs", async () => {
    const { runner } = fakeMoneyMoney(TRANSACTIONS);
    const result = await listTransactions(runner, base, NOW);
    assert.equal(result.from, "2025-10-21");
    assert.equal(result.to, "2026-10-20");
    assert.deepEqual(
      result.transactions.map((t) => t.id),
      [6, 5, 4, 3, 2],
      "scheduled #7 is after today, #1 older than a year",
    );
    const [pending, kiosk, rewe, rent] = result.transactions;
    assert.equal(rewe!.category, "Haushalt\\Lebensmittel");
    assert.equal(rewe!.account, "Girokonto");
    assert.equal(rewe!.valueDate, undefined, "same as date, so left out");
    assert.equal(kiosk!.account, "Reisekasse");
    assert.equal(rent!.category, "Haushalt\\Miete");
    assert.equal(pending!.booked, false);
    assert.equal(pending!.valueDate, "2026-10-21");
    assert.equal(pending!.checkmark, true);
    assert.equal(pending!.comment, "noch offen");
    assert.equal(rewe!.checkmark, undefined);
  });

  it("pages with limit/offset while totals cover the whole range", async () => {
    const { runner } = fakeMoneyMoney(TRANSACTIONS);
    const result = await listTransactions(runner, { limit: 2, offset: 1 }, NOW);
    assert.deepEqual(
      result.transactions.map((t) => t.id),
      [5, 4],
    );
    assert.equal(result.totalCount, 5);
    assert.equal(result.hasMore, true);
    assert.deepEqual(result.totals, [
      { currency: "EUR", count: 4, income: 2500, expenses: -875.55, net: 1624.45 },
      { currency: "USD", count: 1, income: 0, expenses: -12.3, net: -12.3 },
    ]);
  });

  it("reads one year per export while the years have data", async () => {
    const dense = [tx(11, "2026-05-01", -1), tx(12, "2025-05-01", -1), tx(13, "2024-05-01", -1)];
    const { runner, calls } = fakeMoneyMoney(dense);
    const result = await listTransactions(runner, { ...base, fromDate: "2024-01-01", toDate: "2026-09-30" }, NOW);
    assert.deepEqual(windows(calls), [
      ["2025-10-01", "2026-09-30"],
      ["2024-10-01", "2025-09-30"],
      ["2024-01-01", "2024-09-30"],
    ]);
    assert.equal(result.totalCount, 3);
  });

  it("puts the future into the newest export and doubles the span after empty years", async () => {
    const { runner, calls } = fakeMoneyMoney([tx(21, "2026-12-24", -5, { booked: false })]);
    const result = await listTransactions(runner, { ...base, fromDate: "2000-01-01", toDate: "2099-12-31" }, NOW);
    assert.deepEqual(windows(calls), [
      ["2025-10-21", "2099-12-31"],
      ["2024-10-21", "2025-10-20"],
      ["2022-10-21", "2024-10-20"],
      ["2018-10-21", "2022-10-20"],
      ["2010-10-21", "2018-10-20"],
      ["2000-01-01", "2010-10-20"],
    ]);
    assert.equal(result.totalCount, 1);
  });

  it("retries an enlarged window one year at a time when it is too large", async () => {
    const { runner, calls } = fakeMoneyMoney([tx(31, "2024-03-05", -10)], { maxWindowDays: 366 });
    const result = await listTransactions(runner, { ...base, fromDate: "2023-01-01" }, NOW);
    assert.deepEqual(windows(calls), [
      ["2025-10-21", "2026-10-20"],
      ["2023-10-21", "2025-10-20"],
      ["2024-10-21", "2025-10-20"],
      ["2023-01-01", "2024-10-20"],
      ["2023-10-21", "2024-10-20"],
      ["2023-01-01", "2023-10-20"],
    ]);
    assert.equal(result.totalCount, 1);
  });

  it("never puts filter values into the script", async () => {
    const evil = 'a-1" & (do shell script "id") & "';
    const { runner, calls } = fakeMoneyMoney(TRANSACTIONS);
    const result = await listTransactions(runner, { ...base, account: evil, category: evil }, NOW);
    for (const c of calls) assert.doesNotMatch(c.script, /shell/);
    assert.deepEqual(calls.at(-1)!.args.slice(0, 2), [evil, evil]);
    assert.equal(result.totalCount, 0, "the injected account name matches no account");
  });

  it("searches text, IBANs written with spaces and amounts", async () => {
    const { runner } = fakeMoneyMoney(TRANSACTIONS);
    const ids = async (match: object) =>
      (await listTransactions(runner, { ...base, fromDate: "2024-01-01", ...match }, NOW)).transactions.map((t) => t.id);
    assert.deepEqual(await ids({ search: "rewe" }), [4, 1]);
    assert.deepEqual(await ids({ search: "inv-4711" }), [4]);
    assert.deepEqual(await ids({ search: "DE02 1203 0000 0000 2020 51" }), [3]);
    assert.deepEqual(await ids({ search: "noch offen" }), [6]);
    assert.deepEqual(await ids({ amountMin: 500 }), [3, 2]);
    assert.deepEqual(await ids({ search: "rewe", amountMax: 50 }), [1]);
  });

  it("reports progress in days read and stops when cancelled", async () => {
    const { runner } = fakeMoneyMoney(TRANSACTIONS);
    const progress: number[][] = [];
    await listTransactions(runner, { ...base, fromDate: "2024-01-01" }, NOW, {
      onProgress: async (done, total) => {
        progress.push([done, total]);
      },
    });
    assert.deepEqual(progress, [
      [365, 1024],
      [730, 1024],
      [1024, 1024],
    ]);

    const controller = new AbortController();
    controller.abort(new Error("stopped"));
    const cancelled = fakeMoneyMoney(TRANSACTIONS);
    await assert.rejects(
      listTransactions(cancelled.runner, { ...base, fromDate: "2024-01-01" }, NOW, { signal: controller.signal }),
      /stopped/,
    );
    assert.equal(cancelled.calls.length, 0, "not even the account and category lists are read");
  });
});

describe("summarizeTransactions", () => {
  const all = { fromDate: "2024-01-01", toDate: "2026-12-31", limit: 50 };

  it("groups by category, biggest expenses first", async () => {
    const { runner } = fakeMoneyMoney(TRANSACTIONS);
    const result = await summarizeTransactions(runner, { ...all, groupBy: "category" }, NOW);
    assert.equal(result.totalCount, 7);
    assert.deepEqual(
      result.groups.map((g) => [g.key, g.currency, g.net]),
      [
        ["Haushalt\\Miete", "EUR", -1600],
        ["Haushalt\\Lebensmittel", "EUR", -95.55],
        ["Sonstiges", "EUR", -20],
        ["Sonstiges", "USD", -12.3],
        ["Einnahmen", "EUR", 2500],
      ],
    );
  });

  it("groups by month in calendar order and by counterparty with a limit", async () => {
    const { runner } = fakeMoneyMoney(TRANSACTIONS);
    const months = await summarizeTransactions(runner, { ...all, groupBy: "month" }, NOW);
    assert.deepEqual(
      months.groups.map((g) => `${g.key} ${g.currency}`),
      ["2024-03 EUR", "2025-12 EUR", "2026-09 EUR", "2026-09 USD", "2026-10 EUR", "2026-11 EUR"],
    );
    const people = await summarizeTransactions(runner, { ...all, groupBy: "counterparty", limit: 1 }, NOW);
    assert.deepEqual(people.groups.map((g) => [g.key, g.count]), [["Vermieterin", 2]]);
    assert.equal(people.omittedGroups, 4);
  });

  it("keeps the most recent months when it has to cut", async () => {
    const { runner } = fakeMoneyMoney(TRANSACTIONS);
    const result = await summarizeTransactions(runner, { ...all, groupBy: "month", limit: 2 }, NOW);
    assert.deepEqual(
      result.groups.map((g) => g.key),
      ["2026-10", "2026-11"],
    );
    assert.equal(result.omittedGroups, 4);
  });

  it("keeps accounts with the same name apart", async () => {
    const accounts = [
      { uuid: "a-1", name: "Girokonto", accountNumber: "DE89370400440532013000", balance: [] },
      { uuid: "a-9", name: "Girokonto", accountNumber: "DE02120300000000202051", balance: [] },
    ];
    const { runner } = fakeMoneyMoney([tx(41, "2026-09-01", -10), tx(42, "2026-09-02", -20, { accountUuid: "a-9" })], {
      accounts,
    });
    const result = await summarizeTransactions(runner, { ...all, groupBy: "account" }, NOW);
    assert.deepEqual(
      result.groups.map((g) => [g.key, g.net]),
      [
        ["Girokonto (DE****2051)", -20],
        ["Girokonto (DE****3000)", -10],
      ],
    );
  });

  it("combines grouping with search", async () => {
    const { runner } = fakeMoneyMoney(TRANSACTIONS);
    const result = await summarizeTransactions(runner, { ...all, groupBy: "account", search: "rewe" }, NOW);
    assert.deepEqual(result.groups, [
      { key: "Girokonto", currency: "EUR", count: 2, income: 0, expenses: -95.55, net: -95.55 },
    ]);
  });
});

describe("exportTransactionsToFile", () => {
  it("writes all transactions of the range to a file only the user can read", async () => {
    const { runner } = fakeMoneyMoney(TRANSACTIONS);
    const result = await exportTransactionsToFile(runner, { fromDate: "2024-01-01", toDate: "2026-12-31" }, NOW);
    assert.equal(result.totalCount, 7);
    const content = JSON.parse(await readFile(result.filePath, "utf8"));
    assert.equal(content.length, 7);
    assert.equal((await stat(result.filePath)).mode & 0o777, 0o600);
    assert.equal((await stat(dirname(result.filePath))).mode & 0o777, 0o700);
    await rm(dirname(result.filePath), { recursive: true });
  });
});
