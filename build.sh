#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
npx --yes --package typescript@5.7.2 tsc --noEmit -p tsconfig.json
npx --yes --package esbuild@0.24.2 esbuild src/main.ts --bundle --format=iife --target=es2020 --outfile=app.js --legal-comments=none
