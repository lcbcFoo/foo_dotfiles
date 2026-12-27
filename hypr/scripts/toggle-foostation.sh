#!/usr/bin/env sh
# Toggle the Foostation music scratchpad (special:music); launch Foostation if not running.

set -eu

clients=$(hyprctl clients -j 2>/dev/null || echo '[]')

win_info=$(printf '%s' "$clients" | jq -r '
  map(select(
    ((.class // "") | ascii_downcase | contains("foostation")) or
    ((.title // "") | ascii_downcase == "foostation")
  )) | first // empty | "\(.address)\t\(.workspace.name // "")"
' 2>/dev/null || true)

if [ -n "$win_info" ]; then
  addr=$(printf '%s' "$win_info" | cut -f1)
  ws=$(printf '%s' "$win_info" | cut -f2)
  if [ "$ws" = "special:music" ]; then
    exec hyprctl dispatch togglespecialworkspace music
  else
    hyprctl dispatch movetoworkspacesilent "special:music,address:${addr}" >/dev/null 2>&1 || true
    exec hyprctl dispatch togglespecialworkspace music
  fi
fi

bin=""
if command -v foostation >/dev/null 2>&1; then
  bin=$(command -v foostation)
elif [ -x "$HOME/.local/bin/foostation" ]; then
  bin="$HOME/.local/bin/foostation"
fi

if [ -n "$bin" ]; then
  exec hyprctl dispatch exec "[workspace special:music] $bin"
fi
