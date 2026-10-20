#!/usr/bin/env node

import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer, VERSION } from "./server.ts";

const USAGE = `moneymoney-mcp ${VERSION}: MCP server for the MoneyMoney banking app (macOS)

Usage: moneymoney-mcp [--enable-transfers]

  --enable-transfers  Add the create_bank_transfer tool. It opens a pre-filled
                      transfer in MoneyMoney; nothing is sent until you confirm
                      it there with a TAN. Without this flag the server is read-only.
  --help              Show this help.
  --version           Show the version.`;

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
