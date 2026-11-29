# opencode-dev

[![version](https://raw.githubusercontent.com/rjstone/opencode-dev-plugin/badges/version.svg)](https://github.com/rjstone/opencode-dev-plugin/releases)
[![skills](https://raw.githubusercontent.com/rjstone/opencode-dev-plugin/badges/skills.svg)](https://github.com/rjstone/opencode-dev-plugin/tree/main/skills)
[![skills.sh](https://skills.sh/b/rjstone/opencode-dev-plugin)](https://skills.sh/rjstone/opencode-dev-plugin)
[![check](https://raw.githubusercontent.com/rjstone/opencode-dev-plugin/badges/check.svg)](https://github.com/rjstone/opencode-dev-plugin/actions/workflows/check.yml)
![tests](https://raw.githubusercontent.com/rjstone/opencode-dev-plugin/badges/tests.svg)
![license](https://raw.githubusercontent.com/rjstone/opencode-dev-plugin/badges/license.svg)

Skills for developing with [opencode](https://opencode.ai) v2, for any coding agent. Each skill
carries a cached copy of the relevant upstream docs, so the agent answers from the real
reference instead of memory, and says whether an API is v1 or v2.

| Skill | Use it for |
|---|---|
| `opencode-build` | writing opencode plugins: `Plugin.define`, hooks, tools, `@opencode/plugin`, SDK and client, porting v1 plugins |
| `opencode-cli` | the CLI and TUI: `opencode run`, sessions, models, `cli.json`, keybinds, themes, web UI, ACP |
| `opencode-api` | the server HTTP API, from its OpenAPI spec (searched with a script, too large to read whole) |
| `opencode-console` | OpenCode Console: workspaces, members, budgets, keys, inference endpoints, the Console CLI and MCP server |

The skills moved here, with their history, from
[rjstone/agent-skills](https://github.com/rjstone/agent-skills).

## Installing

| Harness | Command |
|---|---|
| Claude Code | `/plugin marketplace add rjstone/plugin-marketplace`, then `/plugin install opencode-dev@rjstone` |
| Claude Code, direct | `/plugin marketplace add rjstone/opencode-dev-plugin`, then `/plugin install opencode-dev@opencode-dev` |
| OpenAI Codex | `codex plugin marketplace add rjstone/plugin-marketplace` |
| GitHub Copilot CLI | `copilot plugin install rjstone/opencode-dev-plugin` |
| VS Code | add `"rjstone/opencode-dev-plugin"` to the `chat.plugins.marketplaces` setting |
| Cursor | install from the Cursor marketplace once published |
| Google Antigravity | `agy plugin install https://github.com/rjstone/opencode-dev-plugin` |
| Gemini CLI | `gemini extensions install https://github.com/rjstone/opencode-dev-plugin` |
| Qwen Code | `qwen extensions install rjstone/opencode-dev-plugin` |
| Kiro | Powers panel, Add Custom Power, then the repository URL |
| Factory Droid | `droid plugin marketplace add rjstone/opencode-dev-plugin`, then `droid plugin install opencode-dev@opencode-dev` |
| Augment Auggie | `auggie plugin marketplace add rjstone/opencode-dev-plugin` |
| JetBrains Junie CLI | `/extensions marketplace add rjstone/opencode-dev-plugin`, then `/extensions install opencode-dev` |
| Devin | `devin plugins install rjstone/opencode-dev-plugin` |
| Hermes | `hermes plugins install rjstone/opencode-dev-plugin` |
| opencode | add `https://raw.githubusercontent.com/rjstone/opencode-dev-plugin/main/skills/` to `skills` in `opencode.json` |
| Pi | `pi install git:github.com/rjstone/opencode-dev-plugin@vX.Y.Z` |
| Any agent, skills only | `npx skills add rjstone/opencode-dev-plugin` |

Some of these are still being tested; see [`TODO.md`](TODO.md).

### Renamed in 0.2.0

The plugin was called `opencode-dev-plugin`. Installs under the old id
(`opencode-dev-plugin@rjstone`) get no more updates: uninstall it and install
`opencode-dev@rjstone`. Skills are now `opencode-dev:<skill>`.

## Developing

[`AGENTS.md`](AGENTS.md) documents the layout, the generator and the skill maintenance rules.
Before committing, run `bash scripts/ci.sh`, `claude plugin validate .` and
`claude plugin validate . --profile directory`.

## Licence

MIT. See [LICENSE](LICENSE).
