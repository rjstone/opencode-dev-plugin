---
name: opencode-api
description: Use when calling or scripting the opencode server's HTTP API - sessions, prompts, messages, the event stream, PTYs and shells, files, MCP, config, permissions, worktrees, integrations - with curl, opencode api or another HTTP client, when reading the server's OpenAPI spec, or when unsure whether an opencode endpoint is v1 (/session, /event, /global/...) or v2 (/api/...).
compatibility: The first lookup downloads the OpenAPI spec (about 1 MB) from opencode.ai into a per-user cache, so it needs network access once; calls need a running opencode server.
license: MIT
metadata:
  author: Robert Stone
  source: https://github.com/rjstone/opencode-dev-plugin
  version: "0.3.1"
---

# opencode server API (v2)

## Overview

opencode v2 moved every server route under `/api/` (`POST /api/session`,
`GET /api/event`, `GET /api/info`), so the v1 routes you remember (`/session`,
`/event`, `/global/health`, `/doc`) are probably wrong. **Do not write opencode
API calls from memory.** Look each one up in the cached OpenAPI spec,
opencode OpenAPI spec (about 1 MB, 170+ operations): search it with the script
instead of reading it. The first run downloads the spec into a per-user
cache (`$XDG_CACHE_HOME/opencode-dev-plugin/opencode-api/`, default
`~/.cache/...`) and re-checks it weekly; offline, it uses the cached copy.
No network at all? Download https://opencode.ai/docs/openapi.json yourself
and add `--spec <file>` to each command.

```bash
python scripts/api_lookup.py --tags                  # areas and operation counts
python scripts/api_lookup.py --list session          # operations in a tag (or matching text)
python scripts/api_lookup.py --op session.prompt     # params (with style), body, responses, opencode api + curl lines
python scripts/api_lookup.py --op POST /api/session  # same, by method and path
python scripts/api_lookup.py --schema Session        # one schema
python scripts/api_lookup.py --grep "fork session"   # words in ids, paths, summaries
```

Paths are relative to this skill's folder. `--depth N` limits how far `$ref`s
expand (default 3; use 1 for large bodies). When the spec and `ERRATA.md`
disagree, `ERRATA.md` wins.

## Calling the server

- **Easiest:** `opencode api <operationId>` (or `opencode api GET /api/...`)
  talks to the running server with its connection and password already set:
  `opencode api session.list --param limit=10`,
  `opencode api session.create --data '{"title": "x"}'`. `--op` prints this
  form for each operation, and a `curl` line to adapt for other clients.
- **Other clients:** HTTP Basic auth, user `opencode`, the server password
  (`OPENCODE_PASSWORD`, or set it with `opencode service set password`):
  `curl -u opencode:$OPENCODE_PASSWORD http://127.0.0.1:<port>/api/info`.
  `opencode service status` prints the address. Never print or log the
  password. Details: https://opencode.ai/docs/cli/web (Markdown: same URL + `.md`).
- `GET /api/info` (`server.info`) returns the version, URLs and paths: a
  cheap first call to check the connection.
- The running server does not serve its own spec (no route for it; v1's
  `/doc` is gone, checked 2026-11-08). The published copy is
  https://opencode.ai/docs/openapi.json, which `api_lookup.py` downloads.
- Events: `GET /api/event` (`event.subscribe`) is a `text/event-stream`;
  filter with the `types` query parameter. It is volatile: a slow reader is
  dropped, and events during a disconnect are lost.
- **Location** (72 of 170 operations take it): the query parameter
  `location` is an object (`style: deepObject`; `--op` flags it and prints
  the URL form): `?location[directory]=<url-encoded dir>` (`curl -g`, or
  encode the brackets as `%5B`/`%5D`). On those operations a plain
  `?directory=` is ignored (the server's default location answers; a few
  others, like `session.list`, have a real `directory` filter of their
  own), and `?location=<dir>` → 400 `InvalidRequestError`
  "Expected object at [\"location\"]". `opencode api` fills it in for the
  current directory. Checked 2026-11-10 against opencode 2.2.6.
- **Plugin RPC:** `POST /api/rpc/{rpcID}/{method}` (`rpc.call`) wraps the
  argument: body `{"input": <value>}` → `{"output": <value>}`. `rpcID` is the
  id in the plugin's `Rpc.define`. A bare argument as the body →
  `rpc.invalid_input` "Expected object".
- **Throwaway server** (tests, sandboxes): choose the password yourself, so
  you never have to read one: `export OPENCODE_PASSWORD="$(openssl rand -hex 24)"`,
  then `opencode serve --hostname 127.0.0.1 --port <n> > serve.log 2>&1 &`
  and call it with `curl -u "opencode:$OPENCODE_PASSWORD" ...`. With the
  variable set the server prints no password (checked 2026-11-28 against
  opencode 2.4.2). Without it, the server makes one up and prints
  `server password <value>` at startup: don't start it that way, and never
  read that line into the conversation. Send the server's output to a file
  either way. Point `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME` and
  `XDG_STATE_HOME` at a temp folder to keep it off your real setup. A
  location's plugins load in the background after its first request, so
  plugin-provided agents, skills, references and MCP servers appear a few
  seconds later.

## Keeping it current

- The cached spec is a verbatim download; **never edit it**. Re-check it now
  with `python scripts/api_lookup.py --refresh --tags`, or
  `python scripts/fetch_spec.py` (`--check` reports staleness without
  writing, `--dir` picks another folder). The docs page https://opencode.ai/docs/api/ is generated from the
  same file.
- Found a mistake (the spec contradicts the running server)? Add an entry to
  `ERRATA.md` with the request, the response and the date.

## Common mistakes

| Mistake | Fix |
| --- | --- |
| v1 routes (`/session/{id}/message`, `/event`, `/global/health`) | Look up the v2 operation: `--grep`, then `--op` |
| Reading `openapi.json` directly | `api_lookup.py`; the file is far too large for context |
| curl without auth | `-u opencode:<password>`, or use `opencode api` |
| Guessing a request body | `--op <id>` shows the schema; `--schema <Name>` for nested types |
| `?directory=<dir>` or `?location=<dir>` | `?location[directory]=<dir>` (deep-object query) |
| RPC call with the bare argument as body | `{"input": <value>}` |
