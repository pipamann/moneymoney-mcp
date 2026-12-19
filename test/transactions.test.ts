import assert from "node:assert/strict";
import { readFile, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { describe, it } from "node:test";
import {
  exportTransactionsToFile,
  fold,
  listTransactions,
  resolveRange,
  summarizeTransactions,
} from "../src/tools/transactions.ts";
import { ACCOUNTS, day, type FakeMoneyMoney, fakeMoneyMoney, tx } from "./helpers.ts";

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

  it("does not skip a day when today is February 29", () => {
    assert.deepEqual(resolveRange({}, "2024-02-29"), { from: "2023-03-01", to: "2024-02-29" });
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
      (await listTransactions(runner, { ...base, fromDate: "2024-01-01", ...match }, NOW)).transactions.map(
        (t) => t.id,
      );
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
      { code: "CANCELLED" },
    );
    assert.equal(cancelled.calls.length, 0, "not even the account and category lists are read");
  });
});

describe("search", () => {
  const PEOPLE = [
    tx(51, "2026-09-01", -10, { name: "Müller GmbH" }),
    tx(52, "2026-09-02", -20, { name: "MUELLER BAU" }),
    tx(53, "2026-09-03", -30, { name: "Café Zoë", purpose: "Rechnung Nr. 2026/0815" }),
    tx(54, "2026-09-04", -40, { name: "Foo", purpose: "Bar" }),
    tx(55, "2026-09-05", -50, { name: "Strauß & Söhne" }),
    tx(56, "2026-09-06", 60, { name: "Erstattung", purpose: "Preis €€" }),
  ];
  const ids = async (search: string) =>
    (await listTransactions(fakeMoneyMoney(PEOPLE).runner, { ...base, search }, NOW)).transactions.map((t) => t.id);

  it("folds case, umlauts, accents and punctuation", async () => {
    assert.equal(fold("Strauß & Söhne"), "strauss soehne");
    assert.equal(fold("Café Zoë"), "cafe zoe");
    assert.deepEqual(await ids("müller"), [52, 51]);
    assert.deepEqual(await ids("Mueller"), [52, 51]);
    assert.deepEqual(await ids("cafe zoe"), [53]);
    assert.deepEqual(await ids("strauss & soehne"), [55]);
    assert.deepEqual(await ids("2026-0815"), [53]);
    assert.deepEqual(await ids("20260815"), [53]);
  });

  it("matches inside one field only", async () => {
    assert.deepEqual(await ids("foo bar"), []);
  });

  it("falls back to the raw text when less than two characters are left after folding", async () => {
    assert.deepEqual(await ids("€€"), [56]);
    const rows = [tx(71, "2026-09-01", -1, { name: "C++ Kurs" }), tx(72, "2026-09-02", -1, { name: "Cafe" })];
    const found = await listTransactions(fakeMoneyMoney(rows).runner, { ...base, search: "C++" }, NOW);
    assert.deepEqual(
      found.transactions.map((t) => t.id),
      [71],
    );
  });

  it("starts searches of several words at a word, so short names stay precise", async () => {
    const rows = [
      tx(81, "2026-09-01", -1, { name: "H&M Berlin" }),
      tx(82, "2026-09-02", -1, { name: "H & M Hennes" }),
      tx(83, "2026-09-03", -1, { name: "REWE GmbH Markt" }),
      tx(84, "2026-09-04", -1, { name: "E.ON SE" }),
      tx(85, "2026-09-05", -1, { purpose: "Miete online" }),
      tx(86, "2026-09-06", -1, { purpose: "Datum 01.09." }),
      tx(87, "2026-09-07", -1, { name: "Kaufland" }),
      tx(88, "2026-09-08", -1, { name: "Amazon Payments Europe S.C.A." }),
      tx(89, "2026-09-09", -1, { name: "C & A Mode GmbH" }),
      tx(90, "2026-09-10", -1, { name: "C. Abel" }),
    ];
    const find = async (search: string) =>
      (await listTransactions(fakeMoneyMoney(rows).runner, { ...base, search }, NOW)).transactions.map((t) => t.id);
    assert.deepEqual(await find("H&M"), [82, 81]);
    assert.deepEqual(await find("E.ON"), [84]);
    assert.deepEqual(await find("A.T.U"), []);
    assert.deepEqual(await find("C&A"), [89], "not S.C.A. or C. Abel");
    assert.deepEqual(await find("S.C.A."), [88]);
    assert.deepEqual(await find("land"), [87], "one word still matches inside a word");
  });

  it("ignores spaces in longer text, still from a word start, and leaves short codes exact", async () => {
    const rows = [
      tx(101, "2026-09-01", -1, { name: "H&M, 1. OG" }),
      tx(102, "2026-09-02", -1, { name: "Untermiete 1000" }),
      tx(103, "2026-09-03", -1, { purpose: "Rechnung INV-4711 vom 11.10." }),
      tx(104, "2026-09-04", -1, { purpose: "Euro 20, Jan 26, 13 Monate" }),
      tx(105, "2026-09-05", -1, { name: "1&1 Telecom GmbH" }),
      tx(106, "2026-09-06", -1, { name: "O2 Telefonica" }),
      tx(107, "2026-09-07", -1, { name: "N26 Bank" }),
      tx(108, "2026-09-08", -1, { name: "PayPal Europe", purpose: "PP.3946.PP . Apple Se rvices, Ihr Einkauf" }),
      tx(109, "2026-09-09", -1, { purpose: "Betrag 47,11 EUR" }),
      tx(110, "2026-09-10", -1, { purpose: "Dauerauftrag ab 1.1.2026" }),
      tx(111, "2026-09-11", 1, { purpose: "1,1 Prozent Zinsen" }),
      tx(112, "2026-09-12", -1, { purpose: "Abrechnung 11.12.2026" }),
      tx(113, "2026-09-13", -1, { purpose: "Mandat 123456" }),
    ];
    const find = async (search: string) =>
      (await listTransactions(fakeMoneyMoney(rows).runner, { ...base, search }, NOW)).transactions.map((t) => t.id);
    assert.deepEqual(await find("H&M"), [101], "a number next to an abbreviation");
    assert.deepEqual(await find("Miete 1"), []);
    assert.deepEqual(await find("Miete 1000"), [], "spaces left out, but still from a word start");
    assert.deepEqual(await find("untermiete1000"), [102]);
    assert.deepEqual(await find("INV4711"), [103]);
    assert.deepEqual(await find("4711"), [103], "not the amount 47,11");
    assert.deepEqual(await find("Apple Services"), [108], "banks break lines in the middle of a word");
    assert.deepEqual(await find("Services"), [108]);
    assert.deepEqual(await find("1&1"), [105], "not 4711, the dates 11.10. and 1.1.2026 or 1,1 Prozent");
    assert.deepEqual(await find("1.1"), [110], "as typed, but not inside 11.12.2026");
    assert.deepEqual(await find("1 2 3 4 5 6"), [113], "six characters and more ignore spaces");
    assert.deepEqual(await find("O2"), [106], "not Euro 20");
    assert.deepEqual(await find("N26"), [107], "not Jan 26");
    assert.deepEqual(await find("3M"), [], "not 13 Monate");
  });

  it("does not find the hidden NOTPROVIDED placeholder", async () => {
    const rows = [tx(91, "2026-09-01", -1, { name: "Versicherung", endToEndReference: "NOTPROVIDED" })];
    const found = await listTransactions(fakeMoneyMoney(rows).runner, { ...base, search: "provided" }, NOW);
    assert.deepEqual(found.transactions, []);
  });

  it("filters by direction", async () => {
    const run = (direction: "in" | "out") =>
      listTransactions(fakeMoneyMoney(PEOPLE).runner, { ...base, direction }, NOW).then((r) =>
        r.transactions.map((t) => t.id),
      );
    assert.deepEqual(await run("in"), [56]);
    assert.deepEqual(await run("out"), [55, 54, 53, 52, 51]);
  });
});

describe("transaction fields", () => {
  const SEPA = [
    tx(61, "2026-09-01", -29.99, {
      name: "Mobilfunk AG",
      accountNumber: "DE02120300000000202051",
      bankCode: "BYLADEM1001",
      endToEndReference: "NOTPROVIDED",
      mandateReference: "M-12345",
      creditorId: "DE98ZZZ09999999999",
    }),
    tx(62, "2026-09-02", -5, { accountUuid: "a-404", endToEndReference: "E2E-1" }),
  ];

  it("masks the counterparty IBAN unless includeSensitive, and drops NOTPROVIDED", async () => {
    const { runner } = fakeMoneyMoney(SEPA);
    const [masked] = (await listTransactions(runner, base, NOW)).transactions.slice(1);
    assert.equal(masked!.counterpartyAccount, "DE****2051");
    assert.equal(masked!.counterpartyBic, undefined);
    assert.equal(masked!.endToEndReference, undefined);
    assert.equal(masked!.mandateReference, "M-12345");
    assert.equal(masked!.creditorId, "DE98ZZZ09999999999");

    const [full] = (await listTransactions(runner, { ...base, includeSensitive: true }, NOW)).transactions.slice(1);
    assert.equal(full!.counterpartyAccount, "DE02120300000000202051");
    assert.equal(full!.counterpartyBic, "BYLADEM1001");
  });

  it("masks counterparty identifiers with few digits too, and shows no bank code as BIC", async () => {
    const rows = [
      tx(63, "2026-09-03", -1, { accountNumber: "RO49AAAAAAAAAAAAAAAAAAAA", bankCode: "37040044" }),
      tx(64, "2026-09-02", -1, { accountNumber: "AB1234" }),
    ];
    const { runner } = fakeMoneyMoney(rows);
    const [masked, short] = (await listTransactions(runner, base, NOW)).transactions;
    assert.equal(masked!.counterpartyAccount, "RO****AAAA");
    assert.equal(short!.counterpartyAccount, "****");
    const [full] = (await listTransactions(runner, { ...base, includeSensitive: true }, NOW)).transactions;
    assert.equal(full!.counterpartyBic, undefined, "37040044 is a German bank code, not a BIC");
  });

  it("leaves booked out when MoneyMoney gives no status, as the transfer tool does not guess either", async () => {
    const row = tx(65, "2026-09-03", -1);
    delete row.booked;
    const [t] = (await listTransactions(fakeMoneyMoney([row]).runner, base, NOW)).transactions;
    assert.equal(t!.booked, undefined);
  });

  it("shows the account UUID when the account is not in MoneyMoney's list", async () => {
    const [unknown] = (await listTransactions(fakeMoneyMoney(SEPA).runner, base, NOW)).transactions;
    assert.equal(unknown!.account, "a-404");
    assert.equal(unknown!.endToEndReference, "E2E-1");
  });

  it("rounds sums to 8 decimals, enough for Bitcoin", async () => {
    const coins = [
      tx(71, "2026-09-01", 0.00012345, { currency: "BTC" }),
      tx(72, "2026-09-02", 0.00000001, { currency: "BTC" }),
      tx(73, "2026-09-03", 0.1, {}),
      tx(74, "2026-09-04", 0.2, {}),
    ];
    const { totals } = await listTransactions(fakeMoneyMoney(coins).runner, base, NOW);
    assert.deepEqual(
      totals.map((t) => [t.currency, t.income]),
      [
        ["EUR", 0.3],
        ["BTC", 0.00012346],
      ],
    );
  });
});

describe("account selection", () => {
  const twins = [
    { name: "Privat", group: true, indentation: 0, uuid: "g-1", balance: [] },
    { name: "PayPal", group: false, indentation: 1, uuid: "p-1", accountNumber: "max@example.com", balance: [] },
    { name: "Firma", group: true, indentation: 0, uuid: "g-2", balance: [] },
    { name: "PayPal", group: false, indentation: 1, uuid: "p-2", accountNumber: "info@firma.de", balance: [] },
    {
      name: "Girokonto",
      group: false,
      indentation: 1,
      uuid: "a-1",
      accountNumber: "DE89370400440532013000",
      balance: [],
    },
  ];
  const DATA = [tx(91, "2026-09-01", -1, { accountUuid: "p-1" }), tx(92, "2026-09-02", -2, { accountUuid: "a-1" })];
  const exportsOf = (calls: FakeMoneyMoney["calls"]) =>
    calls.filter((c) => c.script.includes("export transactions")).map((c) => c.args[0]);

  it("sends the UUID of the one account or group a name, label or IBAN stands for", async () => {
    for (const [selector, uuid] of [
      ["girokonto", "a-1"],
      ["DE89 3704 0044 0532 0130 00", "a-1"],
      ["Firma", "g-2"],
      ["PayPal (****.com)", "p-1"],
      ["P-2", "p-2"],
    ]) {
      const { runner, calls } = fakeMoneyMoney(DATA, { accounts: twins });
      await listTransactions(runner, { ...base, account: selector }, NOW);
      assert.deepEqual(exportsOf(calls), [uuid], selector);
    }
  });

  it("lists the candidates when a name is ambiguous", async () => {
    const { runner, calls } = fakeMoneyMoney(DATA, { accounts: twins });
    await assert.rejects(listTransactions(runner, { ...base, account: "PayPal" }, NOW), {
      code: "INVALID_INPUT",
      message: /"PayPal" matches 2 .*uuid p-1.*uuid p-2/,
    });
    assert.deepEqual(exportsOf(calls), []);
  });

  it("filters a group by its members and passes unknown selectors through", async () => {
    const group = fakeMoneyMoney(TRANSACTIONS);
    const result = await listTransactions(group.runner, { ...base, account: "privat" }, NOW);
    assert.deepEqual(exportsOf(group.calls), ["g-1"]);
    assert.ok(result.totalCount > 0);
    const unknown = fakeMoneyMoney(TRANSACTIONS, { accounts: ACCOUNTS });
    await listTransactions(unknown.runner, { ...base, account: "Sparbuch" }, NOW);
    assert.deepEqual(exportsOf(unknown.calls), ["Sparbuch"]);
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
    assert.deepEqual(
      people.groups.map((g) => [g.key, g.count]),
      [["Vermieterin", 2]],
    );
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
  it("writes only the matching transactions when filtered", async () => {
    const { runner } = fakeMoneyMoney(TRANSACTIONS);
    const result = await exportTransactionsToFile(
      runner,
      { fromDate: "2024-01-01", toDate: "2026-12-31", search: "vermieterin", direction: "out" },
      NOW,
    );
    const content = JSON.parse(await readFile(result.filePath, "utf8"));
    assert.deepEqual(
      content.map((t: { id: number }) => t.id),
      [7, 3],
    );
    assert.equal(content[1].counterpartyAccount, "DE****2051");
    await rm(dirname(result.filePath), { recursive: true });
  });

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
