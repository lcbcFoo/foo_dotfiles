# devreview spec

Shared contract for the review tooling on the dev PC. An agent that needs the
operator's decision runs `devreview`, gives the operator the printed URL and ends
its turn. The operator answers in the remote-dev browser and pastes the copied
reply back into the agent's terminal. Nothing is written back by the page.

## Pieces

| piece | file | owner |
|---|---|---|
| `devreview` CLI (validate, capture, print URL) | `remote-dev/host/devreview` (Python 3 stdlib) | stream A |
| review page (rendered by devfiles) | `remote-dev/host/review/` + hook in `remote-dev/host/devfiles.py` | stream B |
| `devshot` screenshot CLI | `remote-dev/host/devshot.mjs` | stream C |

## Review directory

`devreview` creates `/tmp/devreview/<id>/` where `<id>` is `r-` + 6 chars of
`[a-z0-9]` (random). It contains:

- `review.json`: the normalized review (below), always UTF-8, at most 2 MB.
- every image the review uses, copied in and renamed `img-<n>.<ext>` (png, jpg,
  jpeg, gif, webp, svg); a review is immutable once created.

The URL is `http://localhost:7777/tmp/devreview/<id>/`. devfiles serves the
review page for any directory that contains `review.json` (the page then fetches
`./review.json` and `./img-*` relative to itself).

## Input (what agents write)

A JSON file passed as `devreview FILE`, or the one-liner flags below. Paths in it
are relative to the JSON file's directory (or absolute).

```jsonc
{
  "title": "Checkout redesign",                // required, <= 120 chars
  "ask": "Pick a layout and approve the plan", // required, <= 2000: what to decide
  "context": [                                 // optional, <= 20 blocks, shown in order above the questions
    {"md": "inline **markdown**"},             // <= 20000 chars
    {"file": "PLAN.md"},                       // .md/.txt/.log, inlined as md (text files in a ``` fence), <= 200 KB
    {"image": "shots/a.png", "caption": "Mobile"},
    {"shot": "http://localhost:5173/cart", "viewport": "390x844", "caption": "Cart, mobile"},
                                               // devreview runs devshot; full_page optional bool, wait_for optional CSS
    {"diff": "HEAD~1", "cwd": "~/proj"}        // devreview runs `git diff <args>` in cwd (default: cwd of devreview); "" = working tree; capped 300 KB
  ],
  "questions": [                               // required, 1..30
    {
      "id": "layout",                          // [a-z0-9-]{1,40}, unique
      "title": "Which layout?",                // <= 300
      "detail": "markdown, optional",          // <= 2000
      "choices": [                             // 0..8; 0 = note-only question; or a preset string (below)
        {"id": "a", "label": "Single column", "note": "optional <= 300", "image": "a.png"},  // image or shot allowed
        {"id": "b", "label": "Two columns", "shot": "http://localhost:5173/?v=b"}
      ],
      "recommend": "a"                          // optional choice id
    },
    {"id": "plan", "title": "The plan above", "choices": "approve"}
  ]
}
```

Choice presets (string instead of a list):

| preset | choices (id: label) |
|---|---|
| `approve` | `approve: Approve`, `revise: Revise` |
| `triage` | `now: Do now`, `later: Later`, `skip: Skip` |
| `check` | `ok: Looks right`, `wrong: Wrong` |
| `yesno` | `yes: Yes`, `no: No` |

Choice ids: `[a-z0-9-]{1,40}`, unique within the question.

## Normalized `review.json` (what the page reads)

Same shape with everything resolved, so the page never touches the filesystem:

```jsonc
{
  "version": 1,
  "id": "r-k3f9q2",
  "created": "2026-12-05T17:04:00-08:00",
  "cwd": "/home/foo/proj",                   // where devreview ran
  "title": "...", "ask": "...",
  "context": [
    {"type": "md", "text": "..."},           // md and file blocks both become md
    {"type": "image", "src": "img-1.png", "caption": "..."},  // shot blocks become image blocks
    {"type": "diff", "args": "HEAD~1", "text": "<unified diff>", "truncated": false}
  ],
  "questions": [
    {"id": "layout", "title": "...", "detail": "...", "recommend": "a",
     "choices": [{"id": "a", "label": "...", "note": "...", "image": "img-2.png"}]}
  ]
}
```

Absent optional fields are omitted (never null). Presets are expanded.

## Reply (what "Copy reply" puts on the clipboard)

Plain text, one line per question, in question order:

```
review r-k3f9q2: Checkout redesign
- layout: a
- plan: revise — split step 3 into two PRs
- copy: (unanswered)
- naming: — call it "basket", not "cart"
note: ship the mobile one first
```

- `- <question id>: <choice id>` plus ` — <note>` when the operator wrote one.
- A note with no choice: `- <id>: — <note>`. Nothing at all: `- <id>: (unanswered)`.
- Notes are single-line (newlines become ` / `).
- The optional overall note is the last line, `note: ...`.

## CLI

```
devreview FILE.json                     validate, build, print URL
devreview -q "Question?" [-c LABEL]... [--preset approve|triage|check|yesno]
          [--title T] [--ask A] [--md FILE] [--image FILE] [--shot URL] [--diff ARGS]
devreview --check FILE.json             validate only
devreview --help                        the agent-facing guide (schema, presets, reply format, an example)
```

- `-q` one-liner: title defaults to the question, ask defaults to the question,
  one question with id `q`; `-c` labels become choices with slugged ids (`-c "Use
  SQLite"` -> `use-sqlite`), else `--preset`, else note-only. `--md/--image/--shot/--diff`
  add context blocks (repeatable, in order).
- On success: stdout is exactly two lines: the URL, then
  `Give the operator this URL and end your turn; the reply starts with "review <id>".`
- On error: exit 1, one line per problem on stderr naming the JSON path
  (`questions[1].choices[0].id: must match [a-z0-9-]{1,40}`); nothing is created.
- Warns (stderr) but still succeeds when devfiles is not listening on 7777.
