#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null; then
  echo 'Install Node.js LTS version 24 or later from https://nodejs.org and run again.'
  exit 1
fi
npm ci --ignore-scripts --no-fund --no-audit
node review.mjs
