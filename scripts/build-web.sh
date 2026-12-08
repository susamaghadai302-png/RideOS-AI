#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

GOOGLE_MAPS_KEY=""
if [ -f "$ROOT_DIR/.env" ]; then
  GOOGLE_MAPS_KEY=$(grep -E '^GOOGLE_MAPS_API_KEY=' "$ROOT_DIR/.env" | head -n 1 | cut -d '=' -f2- | sed -E 's/[[:space:]]+#.*$//' | tr -d '"' | tr -d "'" | xargs 2>/dev/null) || true
fi

API_URL="${API_BASE_URL:-/api/v1}"
DART_DEFINE_ARGS=("--dart-define=API_BASE_URL=$API_URL")

if [ -n "$GOOGLE_MAPS_KEY" ] && [ "$GOOGLE_MAPS_KEY" != "YOUR_ACTUAL_GOOGLE_MAPS_API_KEY_HERE" ] && [ "$GOOGLE_MAPS_KEY" != "YOUR_GOOGLE_MAPS_API_KEY_HERE" ]; then
  echo "🗺️  Injecting GOOGLE_MAPS_API_KEY and API_BASE_URL ($API_URL) into Flutter Web release build..."
  DART_DEFINE_ARGS+=("--dart-define=GOOGLE_MAPS_API_KEY=$GOOGLE_MAPS_KEY")
else
  echo "ℹ️  Building Flutter Web with API endpoint routing: $API_URL (Hosting origin /api/v1; localhost -> http://localhost:3000/api/v1)..."
fi

cd "$ROOT_DIR/apps/mobile"
flutter build web --release "${DART_DEFINE_ARGS[@]}"

if [ -d "$ROOT_DIR/apps/mobile/assets" ]; then
  cp -rn "$ROOT_DIR/apps/mobile/assets/"* "$ROOT_DIR/apps/mobile/build/web/assets/" 2>/dev/null || true
  cp -rn "$ROOT_DIR/apps/mobile/assets" "$ROOT_DIR/apps/mobile/build/web/" 2>/dev/null || true
fi

if [ -n "$GOOGLE_MAPS_KEY" ] && [ "$GOOGLE_MAPS_KEY" != "YOUR_ACTUAL_GOOGLE_MAPS_API_KEY_HERE" ] && [ "$GOOGLE_MAPS_KEY" != "YOUR_GOOGLE_MAPS_API_KEY_HERE" ]; then
  if [ -f "$ROOT_DIR/apps/mobile/build/web/index.html" ]; then
    RIDEOS_MAPS_KEY="$GOOGLE_MAPS_KEY" node -e '
      const fs = require("fs");
      const p = process.argv[1];
      const key = process.env.RIDEOS_MAPS_KEY || "";
      let html = fs.readFileSync(p, "utf8");
      html = html.replace(
        "<!-- GOOGLE_MAPS_CONFIG_INJECTION -->",
        "<script>window.__RIDEOS_GOOGLE_MAPS_API_KEY__ = " + JSON.stringify(key) + ";</script>"
      );
      fs.writeFileSync(p, html);
    ' "$ROOT_DIR/apps/mobile/build/web/index.html"
    echo "✓ Injected Google Maps API Key into release web bundle."
  fi
fi
