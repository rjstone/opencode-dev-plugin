@AGENTS.md

# Claude Code notes

- Before committing, run `bash scripts/ci.sh`, `claude plugin validate .` and
  `claude plugin validate . --profile directory`.
- Try the plugin in a session with `claude --plugin-dir .` (skills appear as
  `<name>:<skill>`).
- Cloud sessions can't push tags, and don't need to: push the release commit and the release
  workflow tags it (AGENTS.md, "Commits, versions and releases").
