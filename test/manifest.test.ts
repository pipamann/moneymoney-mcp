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
    const client = await connect({ runner: fakeMoneyMoney().runner, enableTransfers: true });
    const { tools } = await client.listTools();
    assert.deepEqual(manifest.tools.map((t: { name: string }) => t.name).sort(), tools.map((t) => t.name).sort());
    await client.close();
  });

  it("stays read-only until the user switches transfers on", () => {
    const setting = manifest.user_config.enable_transfers;
    assert.equal(setting.type, "boolean");
    assert.equal(setting.default, false);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal MCPB placeholder the host substitutes, not a JS template.
    assert.equal(manifest.server.mcp_config.env.MONEYMONEY_ENABLE_TRANSFERS, "${user_config.enable_transfers}");
  });
});
