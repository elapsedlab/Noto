#!/usr/bin/env bash
# Build the zip that is uploaded to the Chrome Web Store (or attached to a GitHub release).
# Only the files the extension needs are included: no tests, CI config or docs other than the licenses.
#
#   scripts/package.sh            → dist/noto-<version>.zip
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(node -p "require('./manifest.json').version")
out="dist/noto-${version}.zip"

files=(
  manifest.json _locales background.js content icons lib library options popover popup sidepanel vendor viewer welcome
  LICENSE THIRD_PARTY_NOTICES.md
)
for f in "${files[@]}"; do
  [ -e "$f" ] || { echo "missing: $f" >&2; exit 1; }
done

mkdir -p dist
rm -f "$out"
zip -qr "$out" "${files[@]}" -x '*.DS_Store'
echo "$out ($(du -h "$out" | cut -f1))"
