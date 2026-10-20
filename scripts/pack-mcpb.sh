#!/bin/sh
# Packs dist/ into moneymoney-mcp.mcpb, the Claude Desktop extension.
# The bundle gets only what the server needs at runtime: manifest.json,
# package.json, LICENSE, dist/ and the production dependencies, installed
# fresh from package-lock.json in a temporary folder.
set -eu
cd "$(dirname "$0")/.."

root=$(pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

cp -R manifest.json package.json package-lock.json LICENSE dist "$stage/"
cd "$stage"
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
# Pinned and run through npx instead of a devDependency: its own dependency tree
# would add audit warnings to this repository, and none of it ends up in the bundle.
# Packing "." from inside the folder keeps mcpb's file listing readable.
npx --yes @anthropic-ai/mcpb@2.1.2 pack . "$root/moneymoney-mcp.mcpb"
