#!/usr/bin/env node

import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer, VERSION } from "./server.ts";

const USAGE = `moneymoney-mcp ${VERSION}: MCP server for the MoneyMoney banking app (macOS)

Usage: moneymoney-mcp [--enable-transfers] [--enable-editing]

  --enable-transfers  Add the create_bank_transfer tool. It prepares a transfer
                      in MoneyMoney's payment window or outbox; nothing is sent
                      until you confirm it there with a TAN.
  --enable-editing    Add the edit_transaction tool. It sets category, comment
                      and checkmark of a transaction in MoneyMoney.
  --help              Show this help.
  --version           Show the version.

Without these options the server is read-only.

Environment:
  MONEYMONEY_ENABLE_TRANSFERS=true  Same as --enable-transfers.
  MONEYMONEY_ENABLE_EDITING=true    Same as --enable-editing.
                                    1 works too; any other value leaves it off.`;

let enableTransfers = false;
let enableEditing = false;
for (const arg of process.argv.slice(2)) {
  if (arg === "--enable-transfers") enableTransfers = true;
  else if (arg === "--enable-editing") enableEditing = true;
  else if (arg === "--help" || arg === "-h") {
    console.log(USAGE);
    process.exit(0);
  } else if (arg === "--version") {
    console.log(VERSION);
    process.exit(0);
  } else {
    // Fail loudly: a mistyped flag should not silently change what the server can do.
    console.error(`Unknown option: ${arg}\n\n${USAGE}`);
    process.exit(2);
  }
}

// For clients that cannot add a flag conditionally: the Claude Desktop extension maps its
// settings toggles to these variables. Only exact values count, so a typo stays off.
function envSwitch(name: string): boolean {
  const value = process.env[name];
  if (value === "true" || value === "1") return true;
  if (value && value !== "false" && value !== "0") {
    console.error(`Ignoring ${name}=${JSON.stringify(value)}: only true or 1 switch it on.`);
  }
  return false;
}
if (envSwitch("MONEYMONEY_ENABLE_TRANSFERS")) enableTransfers = true;
if (envSwitch("MONEYMONEY_ENABLE_EDITING")) enableEditing = true;

const handle = serveStdio(() => createServer({ enableTransfers, enableEditing }), {
  // Transport and handshake failures are only reported here.
  onerror: (error) => console.error("moneymoney-mcp:", error),
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void handle.close().finally(() => process.exit(0));
  });
}

const enabled = [enableTransfers && "transfers", enableEditing && "editing"].filter(Boolean);
const mode = enabled.length > 0 ? `${enabled.join(" and ")} enabled` : "read-only";
console.error(`moneymoney-mcp ${VERSION} running on stdio (${mode})`);
