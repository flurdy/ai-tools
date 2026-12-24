# Pi startup spotlight

An opt-in, dependency-free Pi extension that shows two randomly selected loaded skills or prompt
templates near the editor when starting a fresh interactive session:

```text
Startup spotlight
Prompt · /ask-flash — Ask the fast, low-cost flash quorum for a quick second opinion
Skill · /handoffs — Browse and load current-repo or workspace-member handoffs
```

Skill discovery still uses Pi's native `skill:name` metadata; the display-only `/name` shorthand
does not register command aliases, and explicit `/skill:name` remains available. The spotlight never
runs a command, reads a skill or prompt body, adds a message to model context, or calls a model.

## Install and enable

From the repository root:

```bash
make apply
make verify-apply
```

This adds `~/.pi/agent/extensions/flurdy-skill-spotlight.ts` through the existing conflict-checked
installer. It does not overwrite unrelated resources or change settings. Restart Pi after first
installation; `/reload` loads later edits but deliberately does not show the spotlight.

The extension is **off by default**. Enable it for a fresh session:

```bash
env PI_SKILL_SPOTLIGHT=1 pi
```

Set the same environment variable in your launcher environment to enable future sessions. Unset
it or set it to `0` before launching to disable it. Only the exact value `1` enables output; no
user configuration is changed automatically.

## Behavior

- Requires TUI mode, terminal stdout, and a fresh `session_start` (`startup` or `new`). A new
  `/new` session is eligible; resume, fork and reload are not.
- Initial CLI resumes can report `startup`, so an existing session file, conversation history,
  compaction or parent-session metadata also suppresses the spotlight. Fresh setup/system metadata
  alone is not conversation history. There is no persistent spotlight ledger.
- Uses Pi's `getCommands()` snapshot, filtering for valid loaded skills and prompt templates with
  usable descriptions. Extension commands, invalid names and empty descriptions are excluded.
  Prompt names must start with an ASCII letter or digit and otherwise use only those, `.`, `_` or `-`.
  No filesystem scan or second catalog is maintained. Resources added later by another extension's
  `resources_discover` hook are not included in this initial snapshot.
- Draws two distinct entries uniformly from one combined pool, so a pair may be two skills, two
  prompts or one of each. No type quota, favourites, usage weighting or history applies. A single
  eligible entry is shown once; with none, nothing is shown.
- The standard `aboveEditor` widget sits **below** the startup header/resources. This is layout
  ordering, not a delayed notification; no timer or header replacement is needed. Pi handles
  line wrapping. Descriptions are plain text with terminal controls/bidi formatting removed and
  each capped at 140 Unicode code points.
- Removes its own widget on the first agent run or session shutdown; it does not clear other
  widgets, block input, execute a suggested command, or alter the system prompt.
- Print, JSON, RPC and redirected-output runs remain quiet, even when the opt-in is inherited.
  Hosts missing the modern mode/start-reason APIs fail quietly. Verified with Pi 1.0.4.

A spotlight is a reminder, not an endorsement of a command's safety or suitability for the current
task. Invocation still requires the user's normal intent and permissions. The feature adds
no prompt content beyond Pi's ordinary skill advertising.

## Verification

```bash
make check-skill-spotlight
make check
# Optional typecheck after `npm ci --prefix pi`:
pi/node_modules/.bin/tsc -p pi/skill-spotlight/tsconfig.json
# Real TUI and RPC smoke; needs installed Pi, tmux, Python 3, and Node >=22.19:
python3 pi/skill-spotlight/smoke.py
```

Unit tests cover discovery, selection, sanitization, lifecycle, opt-in, headless suppression and
optional failures. Installation tests cover idempotence and file/directory/symlink collisions.
The smoke launches an isolated tmux server with disposable home/settings, one fixture skill and one
fixture prompt, checks visual order, narrow resize, disabled/resumed/reloaded suppression and RPC silence, and
never submits a model prompt. Its scratch files stay under ignored `.artifacts/` and are removed
on exit. It neither installs into your live home nor uses your credentials.
