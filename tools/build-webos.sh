#!/usr/bin/env bash
# Builds the LG .ipk with the official webOS CLI (ares-package). Linux/macOS/CI equivalent of tools/windows/Build-WebOS.ps1.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; OUT="$ROOT/dist"; STAGE="$ROOT/dist/stage"
ARES="${ARES_PACKAGE:-ares-package}"
rm -rf "$STAGE" && mkdir -p "$STAGE" "$OUT"
cp -R "$ROOT/webos/app" "$STAGE/app" && mkdir -p "$STAGE/app/core" && cp "$ROOT"/core/src/*.js "$STAGE/app/core/" && rm -f "$STAGE/app/core/index.js"
cp -R "$ROOT/webos/service" "$STAGE/service" && rm -rf "$STAGE/service/test" "$STAGE/service/node_modules"
mkdir -p "$STAGE/service/core" && cp "$ROOT"/core/src/*.js "$STAGE/service/core/"
(cd "$STAGE/service" && npm install --omit=dev --no-audit --no-fund --no-package-lock >/dev/null)
"$ARES" "$STAGE/app" "$STAGE/service" -o "$OUT"
ls -la "$OUT"/*.ipk
