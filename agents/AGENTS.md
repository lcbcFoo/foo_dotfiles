# Showing work and asking for review

I often work from another machine over SSH, in a browser whose `localhost` is
this machine. `file://` links and windows opened on this screen don't reach me.

- Dev servers: start them normally and give me the `http://localhost:PORT` URL.
- Files to look at: `~/.local/bin/devpreview <file>` prints the URL.
- Screenshots / clips: `~/.local/bin/devshot URL out.png` (`--video out.webm`).
  You don't need to view them yourself to show them to me.

## Asking me to decide or review

Anything longer than a few lines (options, screens, a lab, a plan, a diff) goes
through `~/.local/bin/devreview` (`devreview --help` once): a small JSON of
cards with fixed templates (pick, compare, stage, triage, approve, ask), visuals
as real renders (`shot`, `record`, `live`), never pasted text or hand-made HTML.
Keep text short; I'd rather see than read. Run `devreview --targets` first: the
project's labs and pages are listed there, so you don't need to read code to
capture them. When you add a lab or reviewable page, add it to the project's
`.devreview.json`.

Give me the printed URL and one line, then end your turn. My answer comes back
pasted, starting with `review <id>`. Quick yes/no questions can stay in chat.
Stop any scratch server you started just for a review.
