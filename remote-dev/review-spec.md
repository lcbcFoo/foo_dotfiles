# devreview spec (v2)

Shared contract for the review tooling on the dev PC. An agent that needs the
operator's decision runs `devreview`, gives the operator the printed URL and ends
its turn. The operator answers in the remote-dev browser and pastes the copied
reply back. Nothing is written back by the page.

**Design goal: the operator's time.** A review is a deck of cards. Each card is
one screen (no page scroll), uses a fixed template, and owns its visuals. Agents
only fill slots; the page does layout. Text is capped in words so it stays short.
v1 reviews are not supported any more (the page shows "old review format").

| piece | file | owner |
|---|---|---|
| `devreview` CLI | `remote-dev/host/devreview` (Python 3 stdlib) | stream A |
| review page | `remote-dev/host/review/` (+ devfiles hook, unchanged) | stream B |
| `devshot` (+ `--video`) | `remote-dev/host/devshot.mjs` | stream C |

## Review directory

`/tmp/devreview/<id>/` with `<id>` = `r-` + 6 chars `[a-z0-9]`, holding
`review.json` (normalized, below, <= 2 MB) and media copied in as
`m-<n>.<ext>` (png jpg jpeg gif webp svg webm mp4). Immutable once created; built
in a temp dir and renamed atomically. URL: `http://localhost:7777/tmp/devreview/<id>/`.

## Input

```jsonc
{
  "title": "Bakery header",          // <= 6 words
  "cards": [ CARD, ... ]             // 1..12, shown as slides in order
}
```

Every card: `template` (below), `q` (the question, <= 12 words), optional `id`
(`[a-z0-9-]{1,40}`, default `c1`, `c2`, ... by position), optional `more`
(markdown <= 1500 chars, hidden behind an ⓘ), optional `recommend` where noted.
Every slot `id` defaults to a slug of its label; ids are unique within their list.

Word limits count whitespace-separated words. "label" means <= 3 words and
<= 24 chars everywhere.

### MEDIA (anywhere a slot shows something)

Exactly one of:

| key | extra keys | becomes |
|---|---|---|
| `image`: path | | image |
| `video`: path (.webm/.mp4, <= 50 MB) | | video |
| `shot`: URL | `viewport` "WxH" (default 1280x800), `wait_for` CSS, `wait_ms` 0..10000, `full_page` bool | image (devreview runs devshot) |
| `record`: URL | `viewport`, `seconds` 1..20 (default 6), `wait_for`, `wait_ms` | video (devreview runs `devshot --video`) |
| `live`: URL (http://localhost:PORT/... or 127.0.0.1) | `viewport` (default 1280x800) | live embed (iframe, scaled to fit) |

Paths are relative to the JSON file's directory (or absolute, `~` ok).

### Templates

| template | slots | operator answers |
|---|---|---|
| `pick` | `options` 2..6: `{id?, label, tradeoff? (<= 8 words), MEDIA?}`; `recommend?` | one option |
| `compare` | `views` 1..3: `{id?, label (<= 2 words)}`; `variants` 2..5: `{id?, label, cells: [MEDIA per view, in views order]}`; `baseline?`: `{label, cells}` (shown dimmed, not pickable); `recommend?` | one variant |
| `stage` | `scenarios` 1..6: `{id?, label (<= 4 words)}`; `variants` 1..5: `{id?, label, cells: [MEDIA per scenario]}`; `recommend?` | a variant (when >1) and ok/wrong per scenario |
| `triage` | `items` 1..40: `{id?, label, MEDIA}` | ok/wrong per item |
| `approve` | `points` 1..5: `{id?, text (<= 12 words)}`; `diff?`: `{args, cwd?}` (git diff, as v1: empty = error, cap 300 KB); `doc?`: path to .md/.txt (<= 200 KB) | approve/revise overall, ✎ per point |
| `ask` | `questions` 1..8: `{id?, q (<= 12 words), choices: [label, ...] 2..6 or a preset, recommend?}` | one choice each |

Presets for `ask` choices: `yesno` (yes/no), `approve` (approve/revise), `check`
(ok/wrong), `triage` (now/later/skip). Choice ids are slugs of labels.

Anything may also get a free-text note; media may get pins (below).

## Normalized `review.json`

```jsonc
{
  "version": 2, "id": "r-k3f9q2", "created": "2026-12-05T17:04:00-08:00",
  "cwd": "/home/foo/proj", "title": "Bakery header",
  "cards": [
    {"id": "c1", "template": "pick", "q": "Which header?", "more": "...",
     "recommend": "dark-band",
     "options": [{"id": "classic", "label": "Classic", "tradeoff": "...",
                  "media": {"kind": "image", "src": "m-1.png", "w": 1280, "h": 800}}]},
    {"id": "c2", "template": "approve", "q": "...", "points": [{"id": "p1", "text": "..."}],
     "diff": {"args": "HEAD~1", "text": "<unified diff>", "truncated": false},
     "doc": {"name": "PLAN.md", "text": "..."}}
  ]
}
```

- `media` is always `{kind: image|video|live, src, w, h}`: `src` is a file in the
  review dir, or the URL for `live`; `w`/`h` are the pixel size (images) or the
  viewport (video from `record`, live); for a given video file use its size if
  known, else omit `w`/`h`.
- Point ids default to `p1..pN`, question ids in `ask` to `q1..qN`.
- All defaults filled, presets expanded, absent optional fields omitted.

## Reply ("Copy reply")

One block per card, in order; unanswered parts say so. Example:

```
review r-k3f9q2: Bakery header
c1 pick: dark-band — logo bigger
  pin dark-band @62,40: logo too small
c2 compare: (unanswered)
c3 stage: b · hoplite ok · oracle wrong — glow too long
  pin b/oracle @0:03 70,40: flash too long
c4 triage: ok inicio casa loja · wrong jogo (tiles cramped) figurinhas · todo premium navegacao
c5 approve: revise · p2 ✎ split into two PRs
c6 ask: q1 yes · q2 (unanswered) · db sqlite
note: ship the mobile one first
```

- First line `review <id>: <title>`; one line per card `<card id> <template>: ...`.
- Answers use slot ids. A card note follows ` — `. Notes are single-line
  (newlines become ` / `).
- Pins: indented lines `pin <target> @[m:ss ]x,y: note` where target is
  `<option|variant|item id>[/<view|scenario id>]` and x,y are integer percent of
  the media box; `m:ss` only for video.
- `triage`: `ok <ids> · wrong <id> (note) ... · todo <ids>` (empty groups omitted).
- `approve`: `approve` or `revise`, then `· <point id> ✎ <note>` for each point note.
- `ask`: `<question id> <choice id>` per question, `(unanswered)` when none.
- Last line `note: ...` only if the overall note is set.

## CLI

```
devreview FILE.json        validate, build, print URL (--check: validate only)
devreview -q "Question?" -c LABEL -c LABEL [--preset yesno|approve|check|triage]
                           one `ask` card; title defaults to the question
devreview --help           the agent guide (<= 70 lines, one tiny example per template)
```

Success: stdout is exactly the URL, then
`Give the operator this URL and end your turn; the reply starts with "review <id>".`
Errors: exit 1, one line per problem naming the JSON path, nothing created. If
devfiles can't be reached, warn that this is normal inside a sandbox and succeed.

## Targets (v2.1)

A project describes its reviewable pages and labs once, in `.devreview.json` at
its git root (committed, so every worktree has its own copy). `devreview` finds
it from the current directory's git toplevel (`--repo DIR` overrides). Agents
keep it current when they add a lab.

```jsonc
{
  "version": 1,
  "targets": {
    "battle-lab": {
      "about": "Battle scene with any hero, foes and aura",   // <= 12 words
      "url": "http://localhost:{port}/battle-lab.html?embed=1",
      "port": 1420,                                      // default for {port}; a card may override with "port"
      "start": "npm run lab -- --port {port}",           // hint only: printed when nothing listens; never run
      "viewport": "1280x720", "wait_for": "canvas", "wait_ms": 2500,
      "params": {"hero": ["hoplite", "oracle"], "aura": ["ember", "laurel-gale"]}
    },
    "ui-pass": {
      "about": "Letrado UI-pass prototype pages",
      "url": "file://{repo}/docs/game-systems/ui-pass/{path}",
      "path": "index.html",                              // default for {path}
      "paths": ["inicio.html", "casa.html"],             // allowed values for path (optional)
      "viewport": "390x844"
    }
  }
}
```

- `url` placeholders: `{port}`, `{repo}` (absolute git root of the worktree),
  `{path}`. Params are appended as query string (`&` or `?` as needed).
- `params`: allowed values per param name. A delta naming an undeclared param, or
  a value not in the list, is an error (labs often silently fall back to
  defaults, so a typo would capture the wrong thing). An empty list `[]` means
  "any string".
- `devreview --targets` prints one line per target: name, about, url, params
  with their values, defaults. It's the agent's discovery step (~150 tokens).

### Generated cells

A card may set `target` (a name) and `as` (`shot` | `record` | `live`), plus
any DELTA keys as the card's base. Then every slot that shows media (pick
options, compare views × variants and baseline, stage scenarios × variants,
triage items) may omit MEDIA and give a DELTA instead; `devreview` resolves:

- pick option / triage item: base + slot delta
- compare cell: base + view delta + variant delta (baseline: base + view delta)
- stage cell: base + scenario delta + variant delta

DELTA keys: `params` (object, merged by key), `path`, `viewport`, `as`,
`seconds`, `wait_for`, `wait_ms`, `css` (path to a stylesheet injected before
capture; such media are marked `"experiment": true`), `port`.
The same key set by both the row and the column of one cell (or the same param
name) is an error. Explicit MEDIA on a slot still works and wins.

`--check` prints the resolved grid, one line per cell:
`c1 laurel/hoplite record http://localhost:1420/battle-lab.html?embed=1&aura=laurel-gale&hero=hoplite 1280x720`.

### Evidence

- Before capturing an http(s) URL, devreview checks that something listens on
  its host:port; if not, the error is `<path>: nothing listens on :1420 for
  target battle-lab; start it with: <start>` (or without the hint when none).
- A devshot failure, or HTTP status >= 400, fails the review.
- Page errors / failed requests reported by devshot are kept on the media:
  `"errors": {"count": 3, "first": ["...", "..."]}` (<= 3 strings, <= 200 chars).
- Captured media keep `"url"` (the resolved URL). `css` media get `"experiment": true`.
- `review.json` gets `"source": {"repo", "branch", "commit", "dirty"}` from the
  current directory's git checkout (omitted outside git).
- The page shows a ⚠ badge with the errors on such cells, an "experiment"
  badge on css media, and source + cell URL behind ⓘ / in zoom.
