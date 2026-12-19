import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const ENTRY = fileURLToPath(new URL("../src/index.ts", import.meta.url));

/** Starts the real entry point over stdio, the way Claude Desktop does, and lists its tools. */
async function start(args: string[], env: Record<string, string> = {}) {
  // The transport passes only a few safe variables plus `env`, so the caller's own environment cannot leak in.
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [ENTRY, ...args],
    env,
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  let canTransfer: boolean;
  let canEdit: boolean;
  try {
    const { tools } = await client.listTools();
    canTransfer = tools.some((t) => t.name === "create_bank_transfer");
    canEdit = tools.some((t) => t.name === "edit_transaction");
  } finally {
    await client.close();
  }
  return { canTransfer, canEdit, stderr };
}

describe("moneymoney-mcp command", () => {
  it("enables transfers with --enable-transfers", async () => {
    const { canTransfer, stderr } = await start(["--enable-transfers"]);
    assert.equal(canTransfer, true);
    assert.match(stderr, /transfers enabled/);
  });

  it("enables transfers only when MONEYMONEY_ENABLE_TRANSFERS is exactly true or 1", async () => {
    const cases: [string | undefined, boolean][] = [
      [undefined, false],
      ["true", true],
      ["1", true],
      ["false", false],
      ["0", false],
      ["", false],
      ["TRUE", false],
      ["yes", false],
      [" true", false],
    ];
    const results = await Promise.all(
      cases.map(([value]) => start([], value === undefined ? {} : { MONEYMONEY_ENABLE_TRANSFERS: value })),
    );
    assert.deepEqual(
      Object.fromEntries(cases.map(([value], i) => [String(value), results[i]!.canTransfer])),
      Object.fromEntries(cases.map(([value, expected]) => [String(value), expected])),
    );
  });

  it("enables editing with --enable-editing or MONEYMONEY_ENABLE_EDITING, independently of transfers", async () => {
    const flag = await start(["--enable-editing"]);
    assert.deepEqual([flag.canEdit, flag.canTransfer], [true, false]);
    assert.match(flag.stderr, /editing enabled/);
    const both = await start(["--enable-transfers"], { MONEYMONEY_ENABLE_EDITING: "1" });
    assert.deepEqual([both.canEdit, both.canTransfer], [true, true]);
    assert.match(both.stderr, /transfers and editing enabled/);
    const typo = await start([], { MONEYMONEY_ENABLE_EDITING: "yes" });
    assert.equal(typo.canEdit, false);
    assert.match(typo.stderr, /Ignoring MONEYMONEY_ENABLE_EDITING="yes"/);
    assert.equal((await start([])).canEdit, false);
  });

  it("refuses unknown options instead of ignoring them", () => {
    const run = spawnSync(process.execPath, [ENTRY, "--enable-transfer"], { encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /Unknown option: --enable-transfer/);
  });

  it("says when it ignores a value instead of failing silently", async () => {
    const { canTransfer, stderr } = await start([], { MONEYMONEY_ENABLE_TRANSFERS: "yes" });
    assert.equal(canTransfer, false);
    assert.match(stderr, /Ignoring MONEYMONEY_ENABLE_TRANSFERS="yes"/);
    assert.match(stderr, /read-only/);
  });
});
