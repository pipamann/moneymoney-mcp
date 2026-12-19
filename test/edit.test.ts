import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { editInputSchema, editTransaction } from "../src/tools/edit.ts";
import { connect, fakeMoneyMoney, tx } from "./helpers.ts";

const TRANSACTIONS = [
  tx(7, "2026-10-01", -40, { name: "REWE Markt", categoryUuid: "c-2", comment: "Wocheneinkauf", checkmark: true }),
  tx(8, "2026-10-01", -12, { name: "Kiosk" }),
];

describe("editInputSchema", () => {
  it("needs id, date and at least one change, and no unknown keys", () => {
    assert.equal(editInputSchema.safeParse({ id: 7, date: "2026-10-01" }).success, false);
    assert.equal(editInputSchema.safeParse({ id: 7, checkmark: true }).success, false, "date is required");
    assert.equal(editInputSchema.safeParse({ id: 7, date: "2026-10-01", note: "x" }).success, false);
    assert.equal(editInputSchema.safeParse({ id: 7, date: "2026-10-01", category: " " }).success, false);
    assert.equal(editInputSchema.safeParse({ id: 7, date: "2026-10-01", comment: "" }).success, true);
  });
});

describe("editTransaction", () => {
  it("checks id and date, then sets only the given fields and returns the previous values", async () => {
    const { runner, calls } = fakeMoneyMoney(TRANSACTIONS);
    const comment = 'Beleg " & (do shell script "id") & "';
    const result = await editTransaction(
      runner,
      editInputSchema.parse({ id: 7, date: "2026-10-01", category: "c-3", comment, checkmark: false }),
    );
    const lookup = calls.find((c) => c.script.includes("export transactions"))!;
    assert.deepEqual(lookup.args, ["2026-10-01", "2026-10-01"], "reads only the booking day, all accounts");
    const { script, args } = calls.at(-1)!;
    assert.equal(
      script,
      'on run argv\ntell application "MoneyMoney" to set transaction id 7 checkmark to (item 1 of argv) category to (item 2 of argv) comment to (item 3 of argv)\nend run',
    );
    assert.deepEqual(args, ["off", "c-3", comment]);
    assert.deepEqual(result.before, { category: "Haushalt\\Lebensmittel", comment: "Wocheneinkauf", checkmark: true });
    assert.deepEqual(result.after, { category: "Haushalt\\Miete", comment, checkmark: false });
    assert.equal(result.name, "REWE Markt");
    assert.equal(result.amount, -40);
  });

  it("reads categories only when the category changes, and reports empty previous values", async () => {
    const { runner, calls } = fakeMoneyMoney(TRANSACTIONS);
    const result = await editTransaction(
      runner,
      editInputSchema.parse({ id: 8, date: "2026-10-01", comment: "Zeitung", checkmark: true }),
    );
    assert.equal(
      calls.some((c) => c.script.includes("export categories")),
      false,
    );
    assert.deepEqual(result.before, { comment: "", checkmark: false });
    assert.deepEqual(calls.at(-1)!.args, ["on", "Zeitung"]);

    const named = await editTransaction(
      runner,
      editInputSchema.parse({ id: 8, date: "2026-10-01", category: "Haushalt\\Miete" }),
    );
    assert.deepEqual(named.before, { category: "Sonstiges" });
    assert.deepEqual(named.after, { category: "Haushalt\\Miete" }, "a name goes to MoneyMoney as given");
  });

  it("falls back to the category UUID when MoneyMoney lists no such category", async () => {
    const { runner } = fakeMoneyMoney([tx(9, "2026-10-01", -5, { categoryUuid: "c-gone" })]);
    const result = await editTransaction(runner, editInputSchema.parse({ id: 9, date: "2026-10-01", category: "c-2" }));
    assert.deepEqual(result.before, { category: "c-gone" });
  });

  it("changes nothing when the id is not booked on that date", async () => {
    const { runner, calls } = fakeMoneyMoney(TRANSACTIONS);
    await assert.rejects(
      editTransaction(runner, editInputSchema.parse({ id: 7, date: "2026-10-02", checkmark: true })),
      { code: "INVALID_INPUT", message: /No transaction 7 is booked on 2026-10-02/ },
    );
    assert.equal(
      calls.some((c) => c.script.includes("set transaction")),
      false,
    );
  });
});

describe("edit_transaction tool", () => {
  it("exists only when editing is switched on", async () => {
    const off = await connect({ runner: fakeMoneyMoney().runner, enableTransfers: true });
    assert.equal(
      (await off.listTools()).tools.some((t) => t.name === "edit_transaction"),
      false,
    );
    await off.close();

    const on = await connect({ runner: fakeMoneyMoney(TRANSACTIONS).runner, enableEditing: true });
    const { tools } = await on.listTools();
    assert.equal(
      tools.some((t) => t.name === "create_bank_transfer"),
      false,
      "editing does not enable transfers",
    );
    const result = await on.callTool({
      name: "edit_transaction",
      arguments: { id: 8, date: "2026-10-01", checkmark: true },
    });
    assert.equal(result.isError, undefined);
    assert.deepEqual((result.structuredContent as { after: unknown }).after, { checkmark: true });
    await on.close();
  });
});
