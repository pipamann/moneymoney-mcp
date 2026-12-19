import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { connect, fakeMoneyMoney } from "./helpers.ts";

const read = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const manifest = read("manifest.json");
const pkg = read("package.json");

describe("Claude Desktop extension manifest", () => {
  it("matches package.json", () => {
    assert.equal(manifest.name, pkg.name);
    assert.equal(manifest.version, pkg.version);
    assert.equal(manifest.license, pkg.license);
    assert.equal(manifest.server.entry_point, pkg.bin["moneymoney-mcp"]);
    assert.deepEqual(manifest.server.mcp_config.args, [`\${__dirname}/${manifest.server.entry_point}`]);
    assert.deepEqual(manifest.compatibility.platforms, pkg.os);
    assert.equal(manifest.compatibility.runtimes.node, pkg.engines.node);
  });

  it("lists every tool the server can offer", async () => {
    const client = await connect({ runner: fakeMoneyMoney().runner, enableTransfers: true, enableEditing: true });
    const { tools } = await client.listTools();
    assert.deepEqual(manifest.tools.map((t: { name: string }) => t.name).sort(), tools.map((t) => t.name).sort());
    await client.close();
  });

  it("stays read-only until the user switches transfers or editing on", () => {
    for (const [key, variable] of [
      ["enable_transfers", "MONEYMONEY_ENABLE_TRANSFERS"],
      ["enable_editing", "MONEYMONEY_ENABLE_EDITING"],
    ] as const) {
      const setting = manifest.user_config[key];
      assert.equal(setting.type, "boolean");
      assert.equal(setting.default, false);
      assert.equal(
        manifest.server.mcp_config.env[variable],
        `\${user_config.${key}}`,
        "MCPB placeholder the host substitutes",
      );
    }
  });
});
