# TODO

Open work for the harness plugin template. The layout is documented in
[`AGENTS.md`](AGENTS.md). Done items are removed (the history is in
git).

## Follow-ups from the first build

- [ ] Validate `plugin.json` and `mcp.json` against vendored Agent Plugins 1.0 JSON schemas in
  CI (the generator only checks the config today).
- [ ] Add `agy plugin validate --strict .` (Antigravity) and `hermes plugins validate` to
  `check.yml` once they install on a CI runner.
- [ ] Antigravity's key for an HTTP MCP server (`serverUrl` is a guess) and Gemini's
  (`httpUrl`): confirm before shipping an HTTP server.
- [ ] Example optional parts as a second fixture or a docs page: an agent, a Claude hook with
  `run-hook.cmd`, `hooks/hooks-cursor.json`, an MCP server, `.opencode/plugins/<name>.js`, a
  Pi extension.

## Test before relying on it

Each item names the conflict number in `AGENTS.md` where there is one. Use a throwaway repo made
from the template, one real install per harness.

- [ ] **Cursor**: which wins when both a root `plugin.json` and `.cursor-plugin/plugin.json`
  exist (conflict 9)? superpowers ships only `.cursor-plugin/`, so this is not shown there.
- [ ] **Gemini CLI**: superpowers ships a Claude-schema `hooks/hooks.json` next to
  `gemini-extension.json`, so Gemini tolerates the file. Does Gemini run it, and with what
  variables (conflict 3)?
- [ ] **Codex**: root Agent Plugins `plugin.json` with `extensions.com.openai` vs
  `.codex-plugin/plugin.json` (superpowers' choice). Install both forms (conflict 13), and
  confirm `hooks: {}` stops Codex loading `hooks/hooks.json` (conflict 12).
- [ ] **Copilot CLI and VS Code**: with a root Agent Plugins `plugin.json`, do they still load
  `agents/` and hooks from the Claude layout, or only `skills/`, `mcp.json` and
  `com.github.copilot/` (conflict 1)? superpowers has no root `plugin.json`.
- [ ] **Claude Code**: does `.mcp.json` load with Agent Plugins extras (`$schema`, `type` per
  server)? If yes, `mcp.json` and `.mcp.json` could become one file (conflict 2).
- [ ] **Antigravity**: agents with Claude model names (`model: sonnet`) (conflict 6), and whether
  `agy plugin validate --strict` installs and runs on a CI runner.
- [ ] **Kiro**: does `${PLUGIN_ROOT}` expand in `mcp.json`?
- [ ] **Hermes**: is `.hermes-plugin/` a documented location, or only superpowers' convention?
  Does `hermes plugins install <owner>/<repo>` pick it up ahead of the Agent Plugins form?
- [ ] **opencode**: `opencode plugin add github:<owner>/<repo>` with root `package.json` `main`
  and the `index.js` directory form, on the pinned v2 version (superpowers' pattern).

Settled by superpowers (no test needed):

- Pi installs from the repo root through `package.json` (`keywords: ["pi-package"]`,
  `pi.extensions`, `pi.skills: ["./skills"]`); opencode and Pi share that `package.json`.
- Cursor hooks go in a separate file named by `.cursor-plugin/plugin.json`
  (`hooks/hooks-cursor.json`, `version: 1`, camelCase events, relative command).

## Research

- [ ] **Kimi Code** (`.kimi-plugin/plugin.json`): read its docs for the full field list and
  install command; superpowers uses `skills`, `sessionStart`, `skillInstructions`, `interface`.
- [ ] **Muse** (`.muse-plugin/plugin.json`, `marketplace.json`): find its docs; superpowers uses
  `schemaVersion: 1` and `capabilities` (skills listed by path, hooks as `{id, event, command[],
  timeoutMs}`).
- [ ] **Agent Plugins 1.1** (draft): read the rest of the spec (root `hooks.json`,
  `displayName`, icon) and re-check conflict 4 once it is final.
- [ ] **Cursor**: read `cursor/plugin-template` for anything the reference page left out.
- [ ] Re-check every harness's docs before the first release of the template: several formats
  changed in 2026.

## opencode-dev-plugin

- [ ] SkillSpector CI: `.skillspector/<skill>.yaml` baselines came over from `rjstone/agent-skills`,
  but this repo has no SkillSpector workflow yet. Port `skillspector.yml` and
  `scripts/skillspector_ci.py` from there, or run the scan by hand before releases.
- [ ] `skills/opencode-api/references/openapi.json` is about 930 KiB. The Claude plugin directory
  limits files to 256 KiB (the local `--profile directory` check doesn't flag it). Decide before
  submitting there: split it, compress it, or fetch it at refresh time only.
- [ ] Tag the first release `v0.1.0` (the maintainer: cloud sessions can't push tags), then add
  the plugin to `rjstone/plugin-marketplace`.
- [ ] `opencode-console`: still missing upstream (checked 2026-11-08, still true 2026-11-22): a
  REST API for members, usage, budgets and billing. Usage is readable only through the Console
  MCP tools (`get_usage`, `get_member_usage`). Revisit if a REST account API appears.
- [ ] `opencode-build` `ERRATA.md`: record the doc mistakes already seen (verify each against the
  installed `@opencode/plugin` types).
- [ ] The docs-cache skills each copy `refresh_references.py` (each must stand alone when
  installed). If the copies drift, generate them from one template.
