#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

echo
echo "  BlockForge"
echo "  ----------------------------------------"
echo

if ! command -v node >/dev/null 2>&1; then
  echo "  Node.js is not installed."
  echo "  Install the LTS build from https://nodejs.org, then run this again."
  echo
  exit 1
fi

MAJOR=$(node -p "process.versions.node.split('.')[0]")
MINOR=$(node -p "process.versions.node.split('.')[1]")
if [ "$MAJOR" -lt 22 ] || { [ "$MAJOR" -eq 22 ] && [ "$MINOR" -lt 5 ]; }; then
  echo "  Node $(node -v) is too old. BlockForge needs 22.5 or newer,"
  echo "  because it uses Node's built-in SQLite database."
  echo
  echo "  Install the current LTS from https://nodejs.org, then run this again."
  echo
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "  Installing dependencies..."
  npm install --no-audit --no-fund
fi

if [ ! -f data/blockforge.db ]; then
  echo "  Preparing the demo data..."
  node src/seed.js
fi

echo
echo "  Starting. Press Ctrl+C to stop."
echo
exec node server.js
