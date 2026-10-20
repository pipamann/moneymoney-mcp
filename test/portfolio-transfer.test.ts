import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exportPortfolio } from "../src/tools/portfolio.ts";
import { createBankTransfer, isValidIban, transferInputSchema } from "../src/tools/transfer.ts";
import { fakeMoneyMoney } from "./helpers.ts";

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

  it("passes the filters as arguments", async () => {
    const { runner, calls } = fakeMoneyMoney();
    await exportPortfolio(runner, { account: "Depot", assetClass: "Aktien" });
    assert.match(calls[0]!.script, /export portfolio from account \(item 1 of argv\) from asset class \(item 2 of argv\) as "plist"/);
    assert.deepEqual(calls[0]!.args, ["Depot", "Aktien"]);
  });
});

describe("isValidIban", () => {
  it("checks format and checksum", () => {
    assert.equal(isValidIban("DE89370400440532013000"), true);
    assert.equal(isValidIban("GB82WEST12345698765432"), true);
    assert.equal(isValidIban("DE89370400440532013001"), false);
    assert.equal(isValidIban("DE8937040044"), false);
  });
});

describe("transferInputSchema", () => {
  it("normalizes IBAN and BIC", () => {
    const parsed = transferInputSchema.parse({ iban: "de89 3704 0044 0532 0130 00", bic: " cobadeffxxx " });
    assert.equal(parsed.iban, "DE89370400440532013000");
    assert.equal(parsed.bic, "COBADEFFXXX");
    assert.equal(parsed.instant, false);
  });

  it("rejects bad IBANs, fractions of cents and instant transfers with a date", () => {
    assert.equal(transferInputSchema.safeParse({ iban: "DE89370400440532013001" }).success, false);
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

  it("opens the transfer window with all values as arguments, never the outbox", async () => {
    const { runner, calls } = fakeMoneyMoney();
    const params = transferInputSchema.parse({
      recipientName: 'Max " & (do shell script "id") & "',
      iban: "DE89370400440532013000",
      amount: 49.9,
      purpose: "Rechnung 4711",
      instant: true,
    });
    const message = await createBankTransfer(runner, params, now);
    assert.match(message, /Nothing has been sent/);
    const { script, args } = calls[0]!;
    assert.equal(
      script,
      'on run argv\ntell application "MoneyMoney" to create bank transfer to (item 1 of argv) iban (item 2 of argv) amount 49.9 purpose (item 3 of argv) instrument code (item 4 of argv)\nend run',
    );
    assert.deepEqual(args, ['Max " & (do shell script "id") & "', "DE89370400440532013000", "Rechnung 4711", "INST"]);
    assert.doesNotMatch(script, /outbox|into/);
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
