#!/usr/bin/env sh
# Ironbar helper for Foostation (reads ~/.cache/foostation/now-playing.json,
# falls back to any active MPRIS2 player via playerctl).

set -eu

STATUS_FILE="${XDG_CACHE_HOME:-$HOME/.cache}/foostation/now-playing.json"

pango_escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

truncate_str() {
  str="$1"
  max="$2"
  len=$(printf '%s' "$str" | wc -m)
  if [ "$len" -gt "$max" ]; then
    printf '%s…' "$(printf '%s' "$str" | cut -c1-"$((max - 1))")"
  else
    printf '%s' "$str"
  fi
}

fmt_time() {
  sec="${1:-0}"
  if [ "$sec" -lt 0 ] 2>/dev/null; then sec=0; fi
  printf '%02d:%02d' "$((sec / 60))" "$((sec % 60))"
}

progress_bar() {
  pos="${1:-0}"
  dur="${2:-0}"
  width=22
  filled=0
  if [ "$dur" -gt 0 ] 2>/dev/null; then
    filled=$(( (pos * width) / dur ))
    [ "$filled" -gt "$width" ] && filled="$width"
    [ "$filled" -lt 0 ] && filled=0
  fi
  rest=$((width - filled))
  bar_fill=""
  bar_rest=""
  i=0
  while [ "$i" -lt "$filled" ]; do
    bar_fill="${bar_fill}━"
    i=$((i + 1))
  done
  i=0
  while [ "$i" -lt "$rest" ]; do
    bar_rest="${bar_rest}─"
    i=$((i + 1))
  done
  printf '<span foreground="#5dffe9">%s</span><span foreground="#66636e">%s</span>' "$bar_fill" "$bar_rest"
}

# Load playback state into shell variables
SRC="none"
STATUS="stopped"
TITLE=""
ARTIST=""
ALBUM=""
CODEC=""
POS=0
DUR=0

load_state() {
  if [ -f "$STATUS_FILE" ] && pgrep -f 'foostation\.jar' >/dev/null 2>&1; then
    eval "$(jq -r '
      "STATUS=" + ((.status // "stopped") | @sh),
      "TITLE=" + ((.title // "") | @sh),
      "ARTIST=" + ((.artist // "") | @sh),
      "ALBUM=" + ((.album // "") | @sh),
      "CODEC=" + ((.codec // "") | @sh),
      "POS=" + (((.positionSec // 0) | floor) | tostring | @sh),
      "DUR=" + (((.durationSec // 0) | floor) | tostring | @sh)
    ' "$STATUS_FILE" 2>/dev/null || true)"
    if [ "$STATUS" = "playing" ] || [ "$STATUS" = "paused" ]; then
      SRC="foostation"
      return
    fi
  fi

  if command -v playerctl >/dev/null 2>&1; then
    pstatus=$(playerctl status 2>/dev/null || true)
    case "$pstatus" in
      Playing|Paused)
        SRC="mpris"
        STATUS=$(printf '%s' "$pstatus" | tr '[:upper:]' '[:lower:]')
        TITLE=$(playerctl metadata xesam:title 2>/dev/null || true)
        ARTIST=$(playerctl metadata xesam:artist 2>/dev/null || true)
        ALBUM=$(playerctl metadata xesam:album 2>/dev/null || true)
        POS=$(playerctl position 2>/dev/null | awk '{printf "%d", $1}' || echo 0)
        len_us=$(playerctl metadata mpris:length 2>/dev/null || echo 0)
        DUR=$(awk -v u="${len_us:-0}" 'BEGIN { printf "%d", (u / 1000000) }')
        ;;
    esac
  fi
}

control_player() {
  cmd="$1"
  if command -v playerctl >/dev/null 2>&1; then
    if playerctl -p foostation status >/dev/null 2>&1; then
      playerctl -p foostation "$cmd" >/dev/null 2>&1 || true
    else
      playerctl "$cmd" >/dev/null 2>&1 || true
    fi
  fi
}

case "${1:-summary}" in
  summary)
    load_state
    if [ "$SRC" = "none" ] || [ -z "$TITLE" ]; then
      printf '<span foreground="#858289">󰎈</span>\n'
      exit 0
    fi
    short_title=$(pango_escape "$(truncate_str "$TITLE" 22)")
    short_artist=$(pango_escape "$(truncate_str "$ARTIST" 16)")
    if [ "$STATUS" = "playing" ]; then
      icon='<span foreground="#5dffe9">󰎈</span>'
      if [ -n "$short_artist" ]; then
        printf '%s <span foreground="#f0ebe8">%s</span> <span foreground="#66636e">·</span> <span foreground="#bbb4ba">%s</span>\n' "$icon" "$short_title" "$short_artist"
      else
        printf '%s <span foreground="#f0ebe8">%s</span>\n' "$icon" "$short_title"
      fi
    else
      printf '<span foreground="#858289">󰏤</span> <span foreground="#bbb4ba">%s</span>\n' "$short_title"
    fi
    ;;

  header)
    load_state
    if [ "$SRC" = "none" ] || [ -z "$TITLE" ]; then
      printf 'FOOSTATION  ·  IDLE\n'
      exit 0
    fi
    state_up=$(printf '%s' "$STATUS" | tr '[:lower:]' '[:upper:]')
    if [ "$SRC" = "foostation" ] && [ -n "$CODEC" ]; then
      printf 'FOOSTATION  ·  %s  ·  %s\n' "$(pango_escape "$CODEC")" "$state_up"
    elif [ "$SRC" = "foostation" ]; then
      printf 'FOOSTATION  ·  %s\n' "$state_up"
    else
      printf 'NOW PLAYING  ·  %s\n' "$state_up"
    fi
    ;;

  info)
    load_state
    if [ "$SRC" = "none" ] || [ -z "$TITLE" ]; then
      printf '<span foreground="#bbb4ba">Nothing playing</span>\n<span foreground="#858289" size="small">Press SUPER+SHIFT+M or click Open to launch Foostation</span>\n'
      exit 0
    fi
    esc_title=$(pango_escape "$(truncate_str "$TITLE" 44)")
    esc_artist=$(pango_escape "$(truncate_str "${ARTIST:-Unknown Artist}" 28)")
    esc_album=$(pango_escape "$(truncate_str "$ALBUM" 26)")
    sub="$esc_artist"
    if [ -n "$esc_album" ]; then
      sub="${esc_artist}  <span foreground=\"#66636e\">·</span>  ${esc_album}"
    fi
    bar=$(progress_bar "$POS" "$DUR")
    printf '<span foreground="#f0ebe8" weight="bold">%s</span>\n<span foreground="#bbb4ba">%s</span>\n\n<span foreground="#858289">%s</span>  %s  <span foreground="#858289">%s</span>\n' \
      "$esc_title" "$sub" "$(fmt_time "$POS")" "$bar" "$(fmt_time "$DUR")"
    ;;

  prev)
    control_player previous
    ;;
  toggle)
    control_player play-pause
    ;;
  next)
    control_player next
    ;;
  *)
    exit 1
    ;;
esac
