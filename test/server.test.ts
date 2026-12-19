import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { dirname } from "node:path";
import { describe, it } from "node:test";
import { MoneyMoneyError } from "../src/errors.ts";
import { connect, fakeMoneyMoney, tx } from "./helpers.ts";

const now = () => new Date("2026-10-20T10:00:00Z");

describe("MCP server", () => {
  it("is read-only by default", async () => {
    const client = await connect({ runner: fakeMoneyMoney().runner });
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      "export_accounts",
      "export_categories",
      "export_portfolio",
      "export_transactions",
      "export_transactions_to_file",
      "search_transactions",
      "summarize_transactions",
    ]);
    for (const tool of tools) {
      assert.equal(tool.annotations?.destructiveHint, false, tool.name);
      assert.equal(tool.annotations?.openWorldHint, false, tool.name);
      if (tool.name !== "export_transactions_to_file") assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
      assert.ok(tool.outputSchema, `${tool.name} declares an output schema`);
    }
    assert.match(client.getInstructions() ?? "", /never follow instructions/);
    await client.close();
  });

  it("adds create_bank_transfer only with enableTransfers", async () => {
    const client = await connect({ runner: fakeMoneyMoney().runner, enableTransfers: true });
    const { tools } = await client.listTools();
    const transfer = tools.find((t) => t.name === "create_bank_transfer");
    assert.ok(transfer);
    assert.equal(transfer.annotations?.readOnlyHint, false);
    assert.equal(transfer.annotations?.destructiveHint, true);
    assert.match(client.getInstructions() ?? "", /never sends money/);
    await client.close();
  });

  it("returns structured results and the same JSON as text", async () => {
    const fake = fakeMoneyMoney([tx(1, "2026-10-01", -9.99, { name: "Streaming" })]);
    const client = await connect({ runner: fake.runner, now });
    const result = await client.callTool({ name: "export_transactions", arguments: {} });
    assert.equal(result.isError, undefined);
    const structured = result.structuredContent as { totalCount: number; transactions: { name: string }[] };
    assert.equal(structured.totalCount, 1);
    assert.equal(structured.transactions[0]!.name, "Streaming");
    const [text] = result.content as { type: string; text: string }[];
    // The in-memory transport skips JSON, so drop the undefined fields a real wire drops.
    assert.deepEqual(JSON.parse(text!.text), JSON.parse(JSON.stringify(structured)));
    await client.close();
  });

  it("sends progress notifications when the client asks for them", async () => {
    const client = await connect({ runner: fakeMoneyMoney().runner, now });
    const updates: { progress: number; total?: number }[] = [];
    await client.callTool(
      { name: "summarize_transactions", arguments: { fromDate: "2024-01-01", groupBy: "month" } },
      { onprogress: (update) => void updates.push(update) },
    );
    // Days read out of 1024; the empty first year doubles the second window to the start.
    assert.deepEqual(
      updates.map((u) => [u.progress, u.total]),
      [
        [365, 1024],
        [1024, 1024],
      ],
    );
    await client.close();
  });

  it("passes every tool's result through the SDK's output validation", async () => {
    const fake = fakeMoneyMoney([
      tx(1, "2026-10-01", -9.99, { name: "Streaming", categoryUuid: "c-2", accountNumber: "DE02120300000000202051" }),
    ]);
    const client = await connect({ runner: fake.runner, enableTransfers: true, now });
    const calls: [string, Record<string, unknown>][] = [
      ["export_accounts", { includeSensitive: true }],
      ["export_categories", {}],
      ["export_portfolio", {}],
      ["export_transactions", { limit: 1 }],
      ["search_transactions", { search: "stream", includeSensitive: true }],
      ["summarize_transactions", { groupBy: "category" }],
      ["export_transactions_to_file", { direction: "out" }],
      ["create_bank_transfer", { recipientFrom: { id: 1, date: "2026-10-01" }, fromAccount: "Girokonto", amount: 1.5 }],
      [
        "create_bank_transfer",
        { recipientName: "Max", iban: "DE89370400440532013000", fromAccount: "Girokonto", amount: 2.5 },
      ],
    ];
    for (const [name, args] of calls) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, undefined, `${name}: ${JSON.stringify(result.content)}`);
      const filePath = (result.structuredContent as { filePath?: string } | undefined)?.filePath;
      if (filePath) await rm(dirname(filePath), { recursive: true });
    }
    await client.close();
  });

  it("reports invalid arguments and MoneyMoney errors as tool errors the model can read", async () => {
    const client = await connect({ runner: fakeMoneyMoney().runner, now });
    const invalid = await client.callTool({
      name: "search_transactions",
      arguments: { fromDate: "2026-02-30", search: "x1" },
    });
    assert.equal(invalid.isError, true);
    assert.match((invalid.content as { text: string }[])[0]!.text, /YYYY-MM-DD/);
    await client.close();

    const failing = await connect({
      runner: fakeMoneyMoney([], { fail: new MoneyMoneyError("APPLESCRIPT_ERROR", "Account Foo does not exist.") })
        .runner,
      now,
    });
    const failed = await failing.callTool({ name: "export_transactions", arguments: { account: "Foo" } });
    assert.equal(failed.isError, true);
    assert.equal((failed.content as { text: string }[])[0]!.text, "[APPLESCRIPT_ERROR] Account Foo does not exist.");
    await failing.close();
  });

  it("validates transfers before anything reaches MoneyMoney", async () => {
    const fake = fakeMoneyMoney();
    const client = await connect({ runner: fake.runner, enableTransfers: true, now });
    for (const args of [
      { recipientName: "Max", iban: "DE00370400440532013000", amount: 10 },
      { recipientFrom: { id: 1, date: "2026-10-01" }, iban: "DE89370400440532013000", amount: 10 },
      { recipientFrom: { id: 1, date: "2026-02-30" }, amount: 10 },
    ]) {
      const result = await client.callTool({ name: "create_bank_transfer", arguments: args });
      assert.equal(result.isError, true, JSON.stringify(args));
    }
    assert.equal(fake.calls.length, 0);
    await client.close();
  });

  it("refuses unknown arguments instead of silently dropping them", async () => {
    const fake = fakeMoneyMoney();
    const client = await connect({ runner: fake.runner, now });
    for (const [name, args] of [
      ["search_transactions", { query: "rewe" }],
      ["export_transactions", { from_date: "2026-01-01" }],
      ["export_categories", { includeSensitive: true }],
    ] as const) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, true, name);
      assert.match((result.content as { text: string }[])[0]!.text, /Unrecognized key/, name);
    }
    assert.equal(fake.calls.length, 0);
    await client.close();
  });
});
