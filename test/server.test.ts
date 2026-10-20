import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { AppleScriptError } from "../src/errors.ts";
import { createServer, type ServerOptions } from "../src/server.ts";
import { fakeMoneyMoney, tx } from "./helpers.ts";

async function connect(options: ServerOptions): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer(options).connect(serverTransport);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientTransport);
  return client;
}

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

  it("sends one progress notification per year when the client asks for progress", async () => {
    const client = await connect({ runner: fakeMoneyMoney().runner, now });
    const updates: { progress: number; total?: number }[] = [];
    await client.callTool(
      { name: "summarize_transactions", arguments: { fromDate: "2024-01-01", groupBy: "month" } },
      { onprogress: (update) => void updates.push(update) },
    );
    assert.deepEqual(
      updates.map((u) => [u.progress, u.total]),
      [
        [1, 3],
        [2, 3],
        [3, 3],
      ],
    );
    await client.close();
  });

  it("reports invalid arguments and MoneyMoney errors as tool errors the model can read", async () => {
    const client = await connect({ runner: fakeMoneyMoney().runner, now });
    const invalid = await client.callTool({ name: "search_transactions", arguments: { fromDate: "2026-02-30", search: "x1" } });
    assert.equal(invalid.isError, true);
    assert.match((invalid.content as { text: string }[])[0]!.text, /YYYY-MM-DD/);
    await client.close();

    const failing = await connect({
      runner: fakeMoneyMoney([], { fail: new AppleScriptError("Account Foo does not exist.") }).runner,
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
    const result = await client.callTool({
      name: "create_bank_transfer",
      arguments: { iban: "DE00 1234 5678 9012 3456 78", amount: 10 },
    });
    assert.equal(result.isError, true);
    assert.equal(fake.calls.length, 0);
    await client.close();
  });
});
