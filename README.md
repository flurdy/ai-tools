# AI Tools

Personal tools and configuration for Claude Code, Codex, and Pi.

This repository is the maintained source for the components documented here. Some existing dotfiles installations still provide dispatch shims or local configuration; see each component's README for its installation boundary.

## Tools

| Tool | Agent | What it does |
| --- | --- | --- |
| [Claude statusline](claude/statusline/) | Claude Code | Responsive Bobthefish-inspired Claude Code statusline with model, cost, context, rate limit, git, and PR signals. |
| [Claude artifact-hygiene gate](claude/artifact-hygiene-gate/) | Claude Code | Audits detected Bash `git push` commands and denies findings or incomplete coverage. |
| [Claude Kitty tab title](claude/kitty-tab-title/) | Claude Code | Hook script and settings fragment for showing repo/session state in Kitty tab titles. |
| [Claude worktree co-tenancy](claude/worktree-cotenancy/) | Claude Code | Hook and statusline signal warning when two live sessions share a worktree, which the exit dialog can delete out from under one of them. |
| [Codex artifact-hygiene gate](codex/artifact-hygiene-gate/) | Codex | Reuses the canonical push audit through Codex `PreToolUse(Bash)`. |
| [Codex Kitty tab title](codex/kitty-tab-title/) | Codex | Codex hook script and `hooks.json` for the same Kitty tab title workflow. |
| [Pi statusline](https://github.com/flurdy/pi-statusline) | Pi | Pi extension for a responsive Bobthefish/Claude-Code-inspired footer with model, session guard, context, git, PR, cost, token, and cache signals. |
| [Pi session mode](https://github.com/flurdy/pi-session-mode) | Pi | Guarded plan mode plus a canonical Git-worktree writer lease for implementation sessions. |
| [Pi Flurdy dark theme](pi/theme/) | Pi | High-contrast dark theme with clearly separated success green and warning amber. |
| [Pi `APPEND_SYSTEM.md` example](pi/append-system/) | Pi | Opt-in appended system instructions for concise next steps and safe remote Git operations. |
| [Pi settings starter](pi/settings/) | Pi | Redacted global settings starter, component catalog, and explicit safe-MCP configuration boundary. |
| [Pi Kitty tab title](pi/kitty-tab-title/) | Pi | Pi extension for showing repo/session state in Kitty tab titles, matching the Claude/Codex workflow. |
| [Pi completion notifications](pi/notify/) | Pi | Terminal notifications after a run fully settles; defers to Orca's host integration. |
| [Pi task session names](pi/task-session-name/) | Pi | Names unnamed Herdr and Orca sessions after the claimed task or watcher role; never overrides your own name. |
| [Pi prompt shortcuts](pi/prompt-shortcuts/) | Pi | Manual Continue, Checkpoint, Unblock and Why prompts with idle/draft guards; never approval. |
| [Pi skill spotlight](pi/skill-spotlight/) | Pi | Opt-in startup tip featuring two loaded skills or prompts, outside model context. |
| [Pi model report](pi/models/) | Pi / shell | `make models` or `pi-models` lists local defaults, scoped models and optional router and second-opinion tables offline. |
| [Quota helpers](pi/quota/) | Pi / shell | `codex-quota`, `claude-quota` and `openrouter-quota` print the Codex weekly quota and credits, Claude Code's session and weekly usage, and OpenRouter credits as JSON for the `/quota` prompt or a direct check without a model turn. They need a `pi-statusline` checkout beside this one. |
| [Claude launcher](claude/launcher/) | Claude Code | Fish `cl` launcher that picks main checkout, worktree, handoff, or new worktree before starting Claude. |
| [Pi launcher](pi/launcher/) | Pi | Fish `pl` launcher that picks main checkout, worktree, handoff, or new worktree before starting Pi. |
| [Launcher internals](shared/launcher/) | Shared | Provider-neutral context picker and worktree creator used by `cl` and `pl`. |
| [Project workspace scaffold](shared/project-workspace/) | Shared | Creates a safe cross-project context and Beads workspace around existing repositories or greenfield projects. |
| [Kitty shell reset](shared/kitty/) | Shared | Fish prompt hook that clears the agent tab title when returning to the shell. |

## Related projects and docs

These independently usable repositories are installed and versioned separately, but complement
the tools here:

- [flurdy/agent-skills](https://github.com/flurdy/agent-skills) — portable workflows for Pi,
  Claude Code, and Codex.
- [flurdy/pi-skill-model-router](https://github.com/flurdy/pi-skill-model-router) — an optional
  Pi extension that maps skill routing metadata to locally configured models, with its
  pre-extraction history in this repository.
- [flurdy/pi-session-mode](https://github.com/flurdy/pi-session-mode) — independently installed
  guarded modes, writer leases and `/leases` inspection; its pre-extraction history is here.
- [flurdy/pi-watch-loop](https://github.com/flurdy/pi-watch-loop) — the independently installed
  protocol-v1 extension for bounded fixed and adaptive watch workflows, with its pre-extraction
  history preserved from this repository.
- [flurdy/pi-statusline](https://github.com/flurdy/pi-statusline) — the independently installed
  Pi footer, with its pre-extraction history here. The [quota helpers](pi/quota/) reuse its
  account fetchers from a sibling checkout; the [Claude statusline](claude/statusline/) stays here.
- [flurdy/herdr-workbench](https://github.com/flurdy/herdr-workbench) — a separate Herdr App layout with
  project bookmarks, an agent inbox, and Git, Beads and Usage panels. Its optional workspace
  arrows and Usage panel use this repo’s [workspace helper](shared/project-workspace/) and
  [quota helpers](pi/quota/).

The Kitty tab title write-up is at <https://flurdy.com/docs/kitty-ai-tabs/>.

## Install reviewed Pi resources

From the repository root:

```bash
make apply
make verify-apply
```

This links the Kitty tab title, completion notifier, Herdr and Orca task session names, prompt shortcuts, skill spotlight, and theme into `~/.pi/agent`, and links `pi-models`, `codex-quota`, `claude-quota` and `openrouter-quota` into `~/bin`. Override the CLI destination with `BIN_DIR`; keep it on Pi's inherited `PATH` (see [quota helper installation](pi/quota/README.md#install)). The installer refuses conflicting resources and leaves unrelated settings untouched. The spotlight remains opt-in via `PI_SKILL_SPOTLIGHT=1` (see [startup tip details](pi/skill-spotlight/README.md)); disable other completion notifiers first (see [notification behavior](pi/notify/README.md)).

For attended bulk installs, the workspace supplies its reviewed Python link planner via
`WORKSPACE_LINK_PLANNER`. Only that mode uses `make apply-plan` and
`make apply EXPECT_PLAN_SHA256=<digest>`; it refuses collisions and leaves matching links intact.

This does not install settings, launchers, `APPEND_SYSTEM.md`, the statusline, session-mode, skill-model-router, or watch-loop; install those from their own repositories. Restart Pi after first linking an extension; `/reload` loads later changes.

## Verify

`make check` runs the root suites listed in the [Makefile](Makefile), including both artifact-hygiene gates, extraction contracts, Pi notification, task session naming, prompt-shortcut and skill-spotlight tests, model report, quota and goal-fixture tests, and Gondolin policy checks. It is not every component's full verification suite. For component-specific tests and checks—such as Pi extension typechecking, launcher integration tests, or the project-workspace suite—use the commands in that component's README. The Pi extensions and quota helpers share one typechecking toolchain: install it with `npm ci --prefix pi`.


## Layout

```text
claude/
  artifact-hygiene-gate/
  statusline/
  kitty-tab-title/
  worktree-cotenancy/
  launcher/
codex/
  artifact-hygiene-gate/
  kitty-tab-title/
pi/
  theme/
  append-system/
  settings/
  kitty-tab-title/
  notify/
  task-session-name/
  prompt-shortcuts/
  skill-spotlight/
  models/
  quota/
  launcher/
shared/
  launcher/
  project-workspace/
  kitty/
docs/
```

## Experiments

- [Gondolin bounded pilot](pi/experiments/gondolin/) — explicit disposable-checkout native-tool
  routing through a pinned KVM guest; not approved for daily/global activation.
- [Goal baseline fixture](pi/experiments/goal-baseline/) — no-model CSV repair fixture
  and frozen checks; preparation only, with no sandbox or execution runner.

## Notes

These tools reflect personal workflows and have component-specific prerequisites and limitations. Start with the relevant README before installing or adopting a component.

## Author

Created and maintained by [Ivar Abrahamsen](https://flurdy.com) / [@flurdy](https://github.com/flurdy).

PRs, issues, forks, and adaptations are welcome. These tools are personal and opinionated, but shared in case they are useful as-is or as a starting point.

## License

[MIT](LICENSE) © [Ivar Abrahamsen](https://flurdy.com)
