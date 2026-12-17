# Pi model report

Run `make models` from the ai-tools root with Python 3.10+ (standard library only).
No installation, provider calls or model turn required. `make check-models` runs the fixture tests.

The [ai-tools installer](../../README.md#install-reviewed-pi-resources) also links `pi-models`
into `~/bin` (override with `BIN_DIR`). With that directory on `PATH`, run `pi-models` from
anywhere. The optional `/pi-models` prompt from [agent-skills](https://github.com/flurdy/agent-skills)
uses the same command and consumes a model turn.

| Local file | Report |
| --- | --- |
| `~/.pi/agent/settings.json` | Pi default, thinking level and scoped `enabledModels` in configured order |
| `~/.pi/agent/pl-launcher.json` | Fresh `pl` default and thinking level |
| `~/.pi/agent/model-tier-router.json` | Tier candidates by rank, weights and thinking overrides |
| `~/.agents/second-opinion/config.json` | Profiles, quorum, routes and subscription lists |

`PI_CODING_AGENT_DIR` overrides the directory for settings and the router only. Missing Pi settings
are noted; absent optional files are skipped. Invalid JSON stops the report.

These are user settings, not a live session or availability check. Patterns and aliases stay
unresolved. `Metered` shows only the file's explicit `modelPolicies` value (`-` if absent),
not effective billing or permission to run a model.
