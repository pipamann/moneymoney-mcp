import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoneyMoneyError } from "../src/errors.ts";
import { exportPortfolio } from "../src/tools/portfolio.ts";
import { createBankTransfer, transferInputSchema } from "../src/tools/transfer.ts";
import { ACCOUNTS, fakeMoneyMoney, tx } from "./helpers.ts";

describe("exportPortfolio", () => {
  it("reads the positions out of MoneyMoney's portfolio dictionary", async () => {
    const { runner } = fakeMoneyMoney();
    const result = await exportPortfolio(runner, {});
    assert.equal(result.positions.length, 2);
    const [etf, bond] = result.positions;
    assert.equal(etf!.name, "World ETF");
    assert.equal(etf!.wkn, "A0RPWH");
    assert.equal(etf!.account, "Depot");
    assert.equal(etf!.marketValue, 1005);
    assert.equal(etf!.currency, "EUR");
    assert.equal(etf!.purchasePrice, 80);
    assert.equal(etf!.profitPercent, 25.625);
    assert.match(etf!.priceTime!, /^2026-10-20T/);
    assert.equal(bond!.quantityCurrency, "EUR");
    assert.match(bond!.priceTime!, /^2026-10-19T/, "old 'tradeTimstamp' spelling");
    assert.deepEqual(result.totals, [{ currency: "EUR", marketValue: 2000.1 }]);
  });

  it("passes the filters as arguments, the account as its UUID", async () => {
    const { runner, calls } = fakeMoneyMoney();
    await exportPortfolio(runner, { account: "depot", assetClass: "Aktien" });
    const call = calls.find((c) => c.script.includes("export portfolio"))!;
    assert.match(
      call.script,
      /export portfolio from account \(item 1 of argv\) from asset class \(item 2 of argv\) as "plist"/,
    );
    assert.deepEqual(call.args, ["a-3", "Aktien"]);
  });

  it("hands the cancel signal to every MoneyMoney call", async () => {
    const { runner, calls } = fakeMoneyMoney();
    const controller = new AbortController();
    await exportPortfolio(runner, {}, controller.signal);
    assert.equal(calls.length, 2);
    for (const call of calls) assert.equal(call.signal, controller.signal);
  });
});

describe("transferInputSchema", () => {
  it("accepts direct IBAN/BIC or recipientFrom, validates IBAN/BIC, and rejects mixing both", () => {
    const direct = transferInputSchema.parse({
      recipientName: "Max Mustermann",
      iban: " de89 3704 0044 0532 0130 00 ",
      bic: " cobadeffxxx ",
    });
    assert.equal(direct.iban, "DE89370400440532013000");
    assert.equal(direct.bic, "COBADEFFXXX");
    assert.equal(direct.instant, false);

    assert.equal(transferInputSchema.safeParse({ iban: "DE00370400440532013000" }).success, false, "bad checksum");
    assert.equal(
      transferInputSchema.safeParse({ iban: "DE890370400440532013000" }).success,
      false,
      "wrong length for DE despite valid mod-97",
    );
    assert.equal(transferInputSchema.safeParse({ iban: "not-an-iban" }).success, false);
    assert.equal(transferInputSchema.safeParse({ bic: "37040044" }).success, false, "BLZ is not a BIC");
    assert.equal(transferInputSchema.safeParse({ bic: "NOTPROVIDED" }).success, false);

    const fromBooking = transferInputSchema.parse({ recipientFrom: { id: 7, date: "2026-10-01" } });
    assert.deepEqual(fromBooking.recipientFrom, { id: 7, date: "2026-10-01" });
    assert.equal(
      transferInputSchema.safeParse({ recipientFrom: { id: 7, date: "2026-10-01", iban: "x" } }).success,
      false,
    );
    assert.equal(transferInputSchema.safeParse({ recipientFrom: { id: 7 } }).success, false);

    const mixIban = transferInputSchema.safeParse({
      recipientFrom: { id: 7, date: "2026-10-01" },
      iban: "DE89370400440532013000",
    });
    assert.equal(mixIban.success, false);
    assert.match(mixIban.error!.issues[0]!.message, /not both/);

    const mixBic = transferInputSchema.safeParse({
      recipientFrom: { id: 7, date: "2026-10-01" },
      bic: "COBADEFFXXX",
    });
    assert.equal(mixBic.success, false);
    assert.match(mixBic.error!.issues[0]!.message, /not both/);
  });

  it("rejects fractions of cents and instant transfers with a date", () => {
    assert.equal(transferInputSchema.safeParse({ amount: 10.005 }).success, false);
    assert.equal(transferInputSchema.parse({ amount: 0.1 + 0.2 }).amount, 0.3);
    assert.equal(transferInputSchema.safeParse({ amount: 0 }).success, false);
    assert.equal(transferInputSchema.safeParse({ amount: 1e-9 }).success, false, "would round to 0");
    assert.equal(transferInputSchema.parse({ amount: 0.01 }).amount, 0.01);
    assert.equal(transferInputSchema.safeParse({ instant: true, scheduledDate: "2030-01-01" }).success, false);
    assert.equal(transferInputSchema.safeParse({ purpose: "x".repeat(141) }).success, false);
  });
});

describe("createBankTransfer", () => {
  const now = new Date("2026-10-20T10:00:00Z");
  const EARLIER = [
    tx(81, "2026-10-01", -49.9, {
      name: "Stadtwerke Musterstadt ",
      accountNumber: "DE02 1203 0000 0000 2020 51",
      bankCode: "BYLADEM1001",
    }),
    tx(82, "2026-10-01", -12, { name: "Kartenzahlung" }),
    tx(83, "2026-10-01", 30, { name: "Alte Überweisung", accountNumber: "0532013000", bankCode: "37040044" }),
    tx(85, "2026-10-01", -10, { name: "Vorgemerkt", accountNumber: "DE89370400440532013000", booked: false }),
    tx(86, "2026-10-01", -10, { name: "Ohne Status", accountNumber: "DE89370400440532013000" }),
    tx(87, "2026-10-01", -10, { name: "  ", accountNumber: "DE89370400440532013000" }),
    tx(88, "2026-10-01", -10, {
      name: `${"Lange Firma ".repeat(6)}GmbH & Co. KG`,
      accountNumber: "DE89370400440532013000",
    }),
    tx(89, "2026-10-01", 120, {
      name: "Kunde Einzahlung",
      accountNumber: "DE89370400440532013000",
      bankCode: "COBADEFFXXX",
    }),
    tx(90, "2026-10-01", -55, {
      name: "Versicherung Lastschrift",
      accountNumber: "DE02120300000000202051",
      mandateReference: "M-123",
      creditorId: "DE98ZZZ09999999999",
    }),
  ];
  delete EARLIER[4]!.booked;

  it("opens a pre-filled window with a direct IBAN and BIC, never the outbox", async () => {
    const { runner, calls } = fakeMoneyMoney(EARLIER);
    const params = transferInputSchema.parse({
      fromAccount: "Girokonto",
      recipientName: "Hessisches Competence Center (HCC)",
      iban: "DE89 3704 0044 0532 0130 00",
      bic: "COBADEFFXXX",
      amount: 103,
      purpose: "Bescheid Nr. 653726200854",
    });
    const result = await createBankTransfer(runner, params, now);
    assert.match(result.message, /Nothing has been sent/);
    assert.doesNotMatch(result.message, /still empty/);
    assert.equal(result.fromAccount, "Girokonto");
    assert.equal(result.recipientName, "Hessisches Competence Center (HCC)");
    assert.equal(result.iban, "DE****3000", "masked in the result");
    assert.equal(result.amount, 103);

    const { script, args } = calls.at(-1)!;
    assert.equal(
      script,
      'on run argv\ntell application "MoneyMoney" to create bank transfer from account (item 1 of argv) to (item 2 of argv) iban (item 3 of argv) bic (item 4 of argv) amount 103 purpose (item 5 of argv)\nend run',
    );
    assert.deepEqual(args, [
      "a-1",
      "Hessisches Competence Center (HCC)",
      "DE89370400440532013000",
      "COBADEFFXXX",
      "Bescheid Nr. 653726200854",
    ]);
    assert.doesNotMatch(script, /outbox|into/);
  });

  it("saves to the outbox only when asked, with date and instant code as before", async () => {
    const { runner, calls } = fakeMoneyMoney(EARLIER);
    const base = { fromAccount: "Girokonto", recipientName: "Max", iban: "DE89370400440532013000", amount: 10 };
    assert.equal(transferInputSchema.parse(base).target, "window", "the window stays the default");
    assert.equal(transferInputSchema.safeParse({ ...base, target: "send" }).success, false);

    const result = await createBankTransfer(
      runner,
      transferInputSchema.parse({ ...base, target: "outbox", scheduledDate: "2026-10-30" }),
      now,
    );
    assert.match(result.message, /outbox\. Nothing has been sent/);
    assert.equal(result.target, "outbox");
    const { script, args } = calls.at(-1)!;
    assert.match(script, /scheduled date \(item 4 of argv\) into \(item 5 of argv\)\nend run$/);
    assert.deepEqual(args.slice(-2), ["2026-10-30", "outbox"]);

    await createBankTransfer(runner, transferInputSchema.parse({ ...base, target: "outbox", instant: true }), now);
    assert.deepEqual(calls.at(-1)!.args.slice(-2), ["INST", "outbox"]);
  });

  it("warns against a blind retry when an outbox transfer times out", async () => {
    const { runner } = fakeMoneyMoney([], { fail: new MoneyMoneyError("TIMEOUT") });
    const base = { recipientName: "Max", iban: "DE89370400440532013000", amount: 10 };
    await assert.rejects(createBankTransfer(runner, transferInputSchema.parse({ ...base, target: "outbox" }), now), {
      code: "TIMEOUT",
      message: /may have saved the transfer to its outbox anyway/,
    });
    await assert.rejects(createBankTransfer(runner, transferInputSchema.parse(base), now), {
      code: "TIMEOUT",
      message: /did not answer in time\. It handles one request at a time/,
    });
  });

  it("copies name, IBAN and BIC from any earlier booked transaction (outgoing, incoming, or direct debit)", async () => {
    const { runner, calls } = fakeMoneyMoney(EARLIER);
    const params = transferInputSchema.parse({
      recipientFrom: { id: 81, date: "2026-10-01" },
      amount: 49.9,
      purpose: 'Rechnung " & (do shell script "id") & "',
      instant: true,
    });
    const result = await createBankTransfer(runner, params, now);
    assert.match(result.message, /Nothing has been sent/);
    assert.equal(result.recipientName, "Stadtwerke Musterstadt");
    assert.equal(result.iban, "DE****2051", "masked in the result");
    assert.equal(result.amount, 49.9);

    const lookup = calls.find((c) => c.script.includes("export transactions"))!;
    assert.deepEqual(lookup.args, ["2026-10-01", "2026-10-01"], "reads only the booking day, all accounts");
    const { script, args } = calls.at(-1)!;
    assert.equal(
      script,
      'on run argv\ntell application "MoneyMoney" to create bank transfer to (item 1 of argv) iban (item 2 of argv) bic (item 3 of argv) amount 49.9 purpose (item 4 of argv) instrument code (item 5 of argv)\nend run',
    );
    assert.deepEqual(args, [
      "Stadtwerke Musterstadt",
      "DE02120300000000202051",
      "BYLADEM1001",
      'Rechnung " & (do shell script "id") & "',
      "INST",
    ]);
    assert.doesNotMatch(script, /outbox|into/);

    const incoming = await createBankTransfer(
      runner,
      transferInputSchema.parse({ recipientFrom: { id: 89, date: "2026-10-01" }, amount: 20 }),
      now,
    );
    assert.equal(incoming.recipientName, "Kunde Einzahlung");
    assert.equal(incoming.iban, "DE****3000");

    const debit = await createBankTransfer(
      runner,
      transferInputSchema.parse({ recipientFrom: { id: 90, date: "2026-10-01" }, amount: 55 }),
      now,
    );
    assert.equal(debit.recipientName, "Versicherung Lastschrift");
    assert.equal(debit.iban, "DE****2051");
  });

  it("allows recipientName alongside recipientFrom (including overriding empty or >70-char booked names) and without IBAN", async () => {
    const { runner, calls } = fakeMoneyMoney(EARLIER);
    const overridden = await createBankTransfer(
      runner,
      transferInputSchema.parse({
        recipientFrom: { id: 88, date: "2026-10-01" },
        recipientName: "Lange Firma GmbH",
        amount: 10,
      }),
      now,
    );
    assert.equal(overridden.recipientName, "Lange Firma GmbH");
    assert.equal(overridden.iban, "DE****3000");
    assert.equal(calls.at(-1)!.args[0], "Lange Firma GmbH");

    const namedBlank = await createBankTransfer(
      runner,
      transferInputSchema.parse({
        recipientFrom: { id: 87, date: "2026-10-01" },
        recipientName: "Ergänzter Name",
        amount: 10,
      }),
      now,
    );
    assert.equal(namedBlank.recipientName, "Ergänzter Name");
    assert.equal(namedBlank.iban, "DE****3000");

    const alone = await createBankTransfer(
      runner,
      transferInputSchema.parse({ recipientName: "Neu GmbH", amount: 5 }),
      now,
    );
    assert.equal(alone.iban, undefined);
    assert.match(alone.message, /user enters it there/);
    assert.doesNotMatch(calls.at(-1)!.script, /iban/);
  });

  it("refuses transactions that are missing, not booked or have no IBAN, before opening anything", async () => {
    const { runner, calls } = fakeMoneyMoney(EARLIER);
    const attempt = (id: number, date = "2026-10-01") =>
      createBankTransfer(runner, transferInputSchema.parse({ recipientFrom: { id, date } }), now);
    await assert.rejects(attempt(81, "2026-10-02"), {
      code: "INVALID_INPUT",
      message: /No transaction 81 is booked on 2026-10-02/,
    });
    await assert.rejects(attempt(82), { code: "INVALID_INPUT", message: /no counterparty IBAN/ });
    await assert.rejects(
      attempt(83),
      { code: "INVALID_INPUT", message: /no counterparty IBAN/ },
      "a national account number",
    );
    await assert.rejects(attempt(85), { code: "INVALID_INPUT", message: /pending or scheduled/ });
    await assert.rejects(attempt(86), { code: "INVALID_INPUT", message: /no booking status/ });
    await assert.rejects(attempt(87), { code: "INVALID_INPUT", message: /no counterparty name/ });
    await assert.rejects(
      attempt(88),
      { code: "INVALID_INPUT", message: /longer than the 70 characters/ },
      "not cut short",
    );
    const exports = calls.length;
    await assert.rejects(attempt(81, "2026-10-21"), { code: "INVALID_INPUT", message: /in the future/ });
    assert.equal(calls.length, exports, "a future date is refused without asking MoneyMoney");
    assert.ok(calls.every((c) => !c.script.includes("create bank transfer")));
  });

  it("drops a bank code that is no BIC", async () => {
    const withBlz = [
      tx(84, "2026-10-01", -1, { name: "X", accountNumber: "DE89370400440532013000", bankCode: "37040044" }),
    ];
    const { runner, calls } = fakeMoneyMoney(withBlz);
    await createBankTransfer(runner, transferInputSchema.parse({ recipientFrom: { id: 84, date: "2026-10-01" } }), now);
    assert.doesNotMatch(calls.at(-1)!.script, / bic /);
  });

  it("sends the paying account as its UUID and refuses groups, securities, cash and unknown accounts", async () => {
    const accounts = [
      { name: "Gemeinschaftskonto", group: true, indentation: 0, uuid: "g-2", balance: [] },
      {
        name: "Gemeinschaftskonto",
        group: false,
        indentation: 1,
        uuid: "a-5",
        accountNumber: "DE89370400440532013000",
        balance: [],
      },
      {
        name: "Barclays Visa",
        group: false,
        indentation: 0,
        uuid: "a-7",
        type: "Credit card",
        accountNumber: "DE02120300000000202051",
        balance: [],
      },
      ...ACCOUNTS,
    ];
    const { runner, calls } = fakeMoneyMoney([], { accounts });
    const result = await createBankTransfer(
      runner,
      transferInputSchema.parse({ fromAccount: "Gemeinschaftskonto" }),
      now,
    );
    assert.deepEqual(calls.at(-1)!.args, ["a-5"]);
    assert.equal(result.fromAccount, "Gemeinschaftskonto");
    for (const fromAccount of ["Privat", "Depot", "Reisekasse", "Barclays Visa"]) {
      await assert.rejects(
        createBankTransfer(runner, transferInputSchema.parse({ fromAccount }), now),
        { code: "INVALID_INPUT", message: /cannot pay a transfer/ },
        fromAccount,
      );
    }
    await assert.rejects(createBankTransfer(runner, transferInputSchema.parse({ fromAccount: "Sparbuch" }), now), {
      code: "INVALID_INPUT",
      message: /No account matches/,
    });
    assert.equal(calls.filter((c) => c.script.includes("create bank transfer")).length, 1);
  });

  it("hands the request's cancel signal to the runner", async () => {
    const { runner, calls } = fakeMoneyMoney();
    const controller = new AbortController();
    await createBankTransfer(runner, transferInputSchema.parse({ amount: 5 }), now, controller.signal);
    assert.equal(calls[0]!.signal, controller.signal);
  });

  it("refuses a scheduled date in the past", async () => {
    const { runner, calls } = fakeMoneyMoney();
    await assert.rejects(
      createBankTransfer(runner, transferInputSchema.parse({ scheduledDate: "2026-10-19" }), now),
      /in the past/,
    );
    assert.equal(calls.length, 0);
  });
});
