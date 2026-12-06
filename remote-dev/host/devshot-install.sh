#!/bin/sh
# Install the pinned playwright-core that devshot uses. Idempotent; writes only to
# ~/.local/share/devshot. devshot drives the system Chromium, so no browser download.
set -eu
VERSION=1.65.2
DIR="${DEVSHOT_HOME:-$HOME/.local/share/devshot}"
if [ -f "$DIR/node_modules/playwright-core/package.json" ] &&
   grep -q "\"version\": \"$VERSION\"" "$DIR/node_modules/playwright-core/package.json"; then
  echo "devshot: playwright-core $VERSION already installed in $DIR"
  exit 0
fi
mkdir -p "$DIR"
[ -f "$DIR/package.json" ] || echo '{"name":"devshot-deps","private":true}' > "$DIR/package.json"
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --prefix "$DIR" --save-exact --no-audit --no-fund "playwright-core@$VERSION"
echo "devshot: installed playwright-core $VERSION in $DIR"
