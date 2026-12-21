# Pi task session names for Herdr and Orca

Names an unnamed Pi session after its claimed task or watcher role, for example
`task-one` or `task-two · watch-release`. Both hosts use the same configuration.

The extension uses Pi's `setSessionName()`, not a tab rename or a second title writer.
Orca keeps its managed spinner. In Herdr, the existing [Kitty tab title](../kitty-tab-title/)
extension can include the session name in the terminal title. Pi reports the name with
working and done status (OSC 7501); a blocking dialog reports its own title instead.
A GUI can prefer a manual tab label over the live title.

## Signals

| Signal | Name part |
| --- | --- |
| Successful bash `next-select start <selector>`; a numeric selector uses `--expect-id` | Claimed task ID |
| Successful bash `bd update <one-id> --claim`, `--status in_progress` or `-s in_progress` | Claimed task ID |
| Prompt starting with `/watch-release` or `/watch-prs` (also `/skill:` or `$` prefixed) | Watcher role |

A later claim replaces the task; the role persists. Task IDs must match a strict Beads-style ID of at
most 64 characters, and roles come from the fixed list above, so prompt text, tool output, file
contents and arbitrary arguments never reach the name. This is a command-shape heuristic, not a
tracker lookup: an executable named `bd` or `next-select` with a successful tool result supplies the
signal. Failed commands, other tools, multi-ID updates, unsupported flags and flags before an update
ID are ignored. Only a standalone literal command is accepted; chains, pipelines, redirections,
substitutions, comments and scripts are ignored because their final exit status cannot prove the
claim ran successfully. Quoted values and backslash-newline continuations are supported. No model
or provider calls are made. Jira keys and branches are not used.

## Precedence

1. A name you set (`/name`, `--name`, or another extension) always wins. The extension renames only
   an unnamed session or a name it set itself.
2. Otherwise the latest claimed task, then the watcher role, joined by ` · `.
3. Without either signal the session stays unnamed and the host keeps its fallback label.

Each automatic name appends a `session_info` entry and a `flurdy-task-session-name` custom entry to
the session file. Before each update, ownership is reconstructed from the current session's entries;
there is no cached session context or subprocess handle. A later `session_info` you wrote, even for
the same name, leaves the name yours immediately and across reload/resume. Clearing the name
returns control to automatic naming on the next signal. Automatic names also appear in
`/resume`, and stay with the session if you later open it in another terminal.

## Host detection

- Orca: `ORCA_PANE_KEY` and a Pi UI (TUI or RPC), as before.
- Herdr: interactive Pi TUI, `TERM_PROGRAM=ghostty`, a local `HC_TERMINAL_ID` such as
  `t1b` and an absolute `HC_TERMINAL_SOCKET` path. Kitty, tmux and screen markers
  (`KITTY_WINDOW_ID`, `TMUX`, `STY`) exclude this path. Standalone Ghostty is not enough.

These are launch hints, not proof of a live connection. Don't export them globally.
The extension opens no socket and targets no other terminal. Print and JSON modes stay inactive.

## Install and rollback

`make apply` links it as `~/.pi/agent/extensions/flurdy-task-session-name.ts`; restart Pi after first
installation, then `/reload` for later changes. To roll back, remove that link and `/reload`. Existing
automatic names stay in session files; rename or keep them with `/name`.

Checked with Pi 1.10.0 and Herdr core 0.1.23: the enclosing terminal exposed both
Herdr markers and reported Pi working. That alone does not verify the rendered labels.

## Verification

From the repository root, with Node >=22.19:

```bash
make check-task-session-name
pi/node_modules/.bin/tsc -p pi/task-session-name/tsconfig.json
```

The tests cover claim parsing, quoting, rejection of compound shell syntax, failure and tool filtering,
user-name precedence (including same-name manual edits), clearing, reload/resume ownership,
forged entries, the role vocabulary, and host and UI gates.

For an attended check, use an unnamed Pi session in an automatically labelled Herdr tab.
Observe two different successful claim signals. Compare the session name, tab and agent row
while working, waiting for input and done. Check that a manual `/name` survives a further
signal after reload or resume. Terminal metadata alone does not prove what the GUI displays.
