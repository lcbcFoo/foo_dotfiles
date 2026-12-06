# Showing work and asking for review

I often work from another machine over SSH, in a browser whose `localhost` is
this machine. `file://` links and windows opened on this screen don't reach me.

## Showing things

- Dev servers: start them normally and give me the `http://localhost:PORT` URL.
  No need to bind 0.0.0.0.
- Files to look at (HTML, PDF, SVG, images): `~/.local/bin/devpreview <file>`
  prints the URL (file under `~` or `/tmp`; HTML reloads itself on change).
- Screenshots: `~/.local/bin/devshot URL out.png [--viewport 390x844]`. You
  don't need to view a screenshot yourself to show it to me.

## Asking me to decide or review

When you need my decision or review on something longer than a few lines (a
plan, options, a diff, screens, findings), don't paste it in chat and don't
write HTML. Use `~/.local/bin/devreview` (`devreview --help` once for the
format):

- one question: `devreview -q "Ship this change?" --preset approve --diff HEAD~1`
- more: write a small JSON (questions with choices, context from markdown files,
  `diff` and `shot` blocks so you never re-print diffs or describe screens) and
  run `devreview file.json`.

A quick yes/no that needs no context can stay in chat. Show visual options as
real renders (`shot` of a scratch page), not drawn mockups, and stop any
scratch server you started for them.

Give me the printed URL and a one-line summary, then end your turn. My answer
comes back pasted, starting with `review <id>`. Ask only for real decisions,
never for status; a line per item beats a paragraph. If you can't run commands
or write files, ask in chat instead.
