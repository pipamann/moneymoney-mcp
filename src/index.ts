#!/usr/bin/env node

import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer, VERSION } from "./server.ts";

const USAGE = `moneymoney-mcp ${VERSION}: MCP server for the MoneyMoney banking app (macOS)

Usage: moneymoney-mcp [--enable-transfers]

  --enable-transfers  Add the create_bank_transfer tool. It opens a pre-filled
                      transfer in MoneyMoney; nothing is sent until you confirm
                      it there with a TAN. Without it the server is read-only.
  --help              Show this help.
  --version           Show the version.

Environment:
  MONEYMONEY_ENABLE_TRANSFERS=true  Same as --enable-transfers. 1 works too;
                                    any other value keeps the server read-only.`;

let enableTransfers = false;
for (const arg of process.argv.slice(2)) {
  if (arg === "--enable-transfers") enableTransfers = true;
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
// settings toggle to this variable. Only exact values count, so a typo stays read-only.
const fromEnv = process.env.MONEYMONEY_ENABLE_TRANSFERS;
if (fromEnv === "true" || fromEnv === "1") enableTransfers = true;
else if (fromEnv && fromEnv !== "false" && fromEnv !== "0") {
  console.error(`Ignoring MONEYMONEY_ENABLE_TRANSFERS=${JSON.stringify(fromEnv)}: only true or 1 enable transfers.`);
}

const handle = serveStdio(() => createServer({ enableTransfers }), {
  // Transport and handshake failures are only reported here.
  onerror: (error) => console.error("moneymoney-mcp:", error),
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void handle.close().finally(() => process.exit(0));
  });
}

console.error(
  `moneymoney-mcp ${VERSION} running on stdio (${enableTransfers ? "transfers enabled" : "read-only"})`,
);
