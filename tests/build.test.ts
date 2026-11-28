// Generator tests: each builds a throwaway plugin folder in the temp directory (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diff, merge, plan, write } from '../scripts/generate.ts';
import { parseFrontmatter } from '../scripts/frontmatter.ts';
import { HARNESSES, nameProblem, repoNameOf } from '../scripts/types.ts';

const NAME = 'demo-plugin';

function config(over: Record<string, unknown> = {}) {
  return {
    name: NAME, displayName: 'Demo', version: '1.2.3', description: 'A demo plugin.',
    shortDescription: 'Demo', author: { name: 'someone' }, license: 'MIT', keywords: ['demo'],
    icon: 'assets/icon.png', category: 'Developer Tools',
    harnesses: Object.fromEntries(HARNESSES.map((h) => [h, true])),
    ...over,
  };
}

function put(root: string, path: string, content: string) {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), content);
}

// A plugin folder named NAME (Gemini wants the folder to match), with one skill and an icon.
function fixture(cfg: Record<string, unknown> = config()): string {
  const root = join(mkdtempSync(join(tmpdir(), 'hpt-')), NAME);
  mkdirSync(root);
  put(root, 'plugin.config.json', JSON.stringify(cfg));
  put(root, 'assets/icon.png', 'png');
  put(root, 'skills/hello/SKILL.md', '---\nname: hello\ndescription: Use when testing.\nmetadata:\n  version: "0.1.0"\n---\nBody\n');
  put(root, '.opencode/plugins/demo-plugin.js', 'export default {};\n');
  return root;
}

const read = (root: string, p: string) => JSON.parse(readFileSync(join(root, p), 'utf8'));

test('writes every enabled manifest, then --check is clean', () => {
  const root = fixture();
  const p = plan(root);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.warnings, []);
  write(root, p);
  for (const f of ['plugin.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json',
    '.cursor-plugin/plugin.json', '.antigravity-plugin/plugin.json', 'gemini-extension.json',
    'skills/index.json', '.kimi-plugin/plugin.json', '.muse-plugin/plugin.json', 'package.json']) {
    assert.ok(existsSync(join(root, f)), f);
  }
  assert.deepEqual(diff(root, plan(root)), { stale: [], missing: [], leftover: [] });
  const ap = read(root, 'plugin.json');
  assert.equal(ap.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.deepEqual(ap.extensions['com.openai'].hooks, {});
  assert.equal(read(root, '.claude-plugin/plugin.json').version, '1.2.3');
  assert.equal(read(root, '.claude-plugin/marketplace.json').plugins[0].source, './');
  assert.deepEqual(read(root, 'skills/index.json'), { skills: [{ name: 'hello', version: '0.1.0', files: ['SKILL.md'] }] });
  const pkg = read(root, 'package.json');
  assert.equal(pkg.main, '.opencode/plugins/demo-plugin.js');
  assert.ok(pkg.keywords.includes('pi-package'));
  assert.deepEqual(pkg.pi, { skills: ['./skills'] });
});

test('copies the icon into .claude-plugin/ and leaves the icon key out of the Claude manifest', () => {
  const root = fixture();
  write(root, plan(root));
  assert.equal(readFileSync(join(root, '.claude-plugin/icon.png'), 'utf8'), 'png');
  assert.equal('icon' in read(root, '.claude-plugin/plugin.json'), false);
  put(root, 'assets/icon.png', 'new');
  assert.deepEqual(diff(root, plan(root)).stale, ['.claude-plugin/icon.png']);
  write(root, plan(root));
  assert.equal(readFileSync(join(root, '.claude-plugin/icon.png'), 'utf8'), 'new');
  put(root, 'plugin.config.json', JSON.stringify(config({ harnesses: { ...config().harnesses, claude: false } })));
  write(root, plan(root));
  assert.equal(existsSync(join(root, '.claude-plugin/icon.png')), false);
});

test('the opencode catalog leaves out Python caches, so running tests cannot make it stale', () => {
  const root = fixture();
  put(root, 'skills/hello/scripts/x.py', 'pass\n');
  write(root, plan(root));
  put(root, 'skills/hello/scripts/__pycache__/x.cpython-312.pyc', 'c');
  put(root, 'skills/hello/scripts/y.pyc', 'c');
  assert.deepEqual(read(root, 'skills/index.json').skills[0].files, ['SKILL.md', 'scripts/x.py']);
  assert.deepEqual(diff(root, plan(root)).stale, []);
});

test('check reports a hand edit as stale', () => {
  const root = fixture();
  write(root, plan(root));
  put(root, 'gemini-extension.json', '{}\n');
  assert.deepEqual(diff(root, plan(root)).stale, ['gemini-extension.json']);
});

test('turning a harness off removes its files', () => {
  const root = fixture();
  write(root, plan(root));
  const off = config();
  (off.harnesses as Record<string, boolean>).cursor = false;
  put(root, 'plugin.config.json', JSON.stringify(off));
  const p = plan(root);
  assert.deepEqual(diff(root, p).leftover, ['.cursor-plugin/plugin.json']);
  write(root, p);
  assert.ok(!existsSync(join(root, '.cursor-plugin/plugin.json')));
});

test('MCP servers get each harness variable spelling', () => {
  const root = fixture();
  put(root, 'mcp/servers.json', JSON.stringify({ servers: {
    local: { type: 'stdio', command: 'node', args: ['{root}/mcp/server.js'], env: { DATA: '{data}' } },
    remote: { type: 'http', url: 'https://example.com/mcp' },
  } }));
  // Gemini has no data variable, so it must be off for {data} to be allowed.
  const cfg = config();
  (cfg.harnesses as Record<string, boolean>).gemini = false;
  put(root, 'plugin.config.json', JSON.stringify(cfg));
  const p = plan(root);
  assert.deepEqual(p.errors, []);
  write(root, p);
  const ap = read(root, 'mcp.json');
  assert.equal(ap.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  assert.deepEqual(ap.mcpServers.local, { type: 'stdio', command: 'node', args: ['${PLUGIN_ROOT}/mcp/server.js'], env: { DATA: '${PLUGIN_DATA}' } });
  assert.deepEqual(ap.mcpServers.remote, { type: 'streamable-http', url: 'https://example.com/mcp' });
  const cl = read(root, '.mcp.json');
  assert.deepEqual(cl.mcpServers.local.args, ['${CLAUDE_PLUGIN_ROOT}/mcp/server.js']);
  assert.equal(cl.mcpServers.remote.type, 'http');
  assert.equal(read(root, '.cursor-plugin/plugin.json').mcpServers, './.mcp.json');
  assert.deepEqual(read(root, 'mcp_config.json').mcpServers.local.args, ['${PLUGIN_ROOT}/mcp/server.js']);
});

test('{data} with Gemini on is an error, and so is a path in command', () => {
  const root = fixture();
  put(root, 'mcp/servers.json', JSON.stringify({ servers: {
    a: { type: 'stdio', command: 'node', args: ['{data}/x'] },
    b: { type: 'stdio', command: '{root}/bin/server' },
  } }));
  const errors = plan(root).errors.join('\n');
  assert.match(errors, /a \(gemini\).*\{data\}/);
  assert.match(errors, /server b: command must be one bare token/);
});

test('Gemini gets ${extensionPath} and a context file when GEMINI.md exists', () => {
  const root = fixture();
  put(root, 'GEMINI.md', '# Context\n');
  put(root, 'mcp/servers.json', JSON.stringify({ servers: { s: { type: 'stdio', command: 'node', args: ['{root}/s.js'] } } }));
  write(root, plan(root));
  const g = read(root, 'gemini-extension.json');
  assert.equal(g.contextFileName, 'GEMINI.md');
  assert.deepEqual(g.mcpServers.s.args, ['${extensionPath}/s.js']);
});

test('agents become Copilot .agent.md files with name and description only', () => {
  const root = fixture();
  put(root, 'agents/reviewer.md', '---\nname: reviewer\ndescription: Reviews code.\nmodel: sonnet\n---\n\nYou review code.\n');
  write(root, plan(root));
  const out = readFileSync(join(root, 'com.github.copilot/agents/reviewer.agent.md'), 'utf8');
  assert.equal(out, '---\nname: "reviewer"\ndescription: "Reviews code."\n---\n\nYou review code.\n');
  put(root, 'agents/reviewer.md', 'no frontmatter');
  assert.match(plan(root).errors.join(), /agents\/reviewer.md/);
});

test('Cursor manifest points at hooks-cursor.json when it exists', () => {
  const root = fixture();
  put(root, 'hooks/hooks-cursor.json', '{"version":1,"hooks":{}}\n');
  write(root, plan(root));
  assert.equal(read(root, '.cursor-plugin/plugin.json').hooks, './hooks/hooks-cursor.json');
});

test('Pi extensions are listed from .pi/extensions', () => {
  const root = fixture();
  put(root, '.pi/extensions/demo.ts', 'export default function () {}\n');
  write(root, plan(root));
  assert.deepEqual(read(root, 'package.json').pi.extensions, ['./.pi/extensions/demo.ts']);
});

test('config problems are reported, and nothing is generated', () => {
  const root = fixture(config({ name: 'Bad_Name', version: '1', displayName: 'x'.repeat(31) }));
  const p = plan(root);
  assert.equal(p.files.size, 0);
  const all = p.errors.join('\n');
  assert.match(all, /name must be lowercase/);
  assert.match(all, /version must be semver/);
  assert.match(all, /displayName must be at most 30/);
});

test('skill problems are reported', () => {
  const root = fixture();
  put(root, 'skills/other/SKILL.md', '---\nname: wrong\ndescription: Use when.\n---\n');
  put(root, 'skills/empty/.keep', '');
  put(root, 'skills/hello/sub/SKILL.md', '---\nname: sub\ndescription: x\n---\n');
  const all = plan(root).errors.join('\n');
  assert.match(all, /skills\/other\/SKILL.md: name must equal the folder name/);
  assert.match(all, /skills\/other\/SKILL.md: metadata.version is required/);
  assert.match(all, /skills\/empty\/ has no SKILL.md/);
  assert.match(all, /skills\/hello\/ has a nested SKILL.md/);
});

test('opencode on without its entry file is an error', () => {
  const root = fixture();
  const cfg = config();
  put(root, 'plugin.config.json', JSON.stringify(cfg));
  writeFileSync(join(root, '.opencode/plugins/demo-plugin.js'), '');
  assert.deepEqual(plan(root).errors, []);
  put(root, 'plugin.config.json', JSON.stringify(config({ name: 'other-name' })));
  assert.match(plan(root).errors.join(), /\.opencode\/plugins\/other-name\.js does not exist/);
});

test('per-harness blocks merge into one manifest only', () => {
  const root = fixture(config({ claude: { userConfig: { k: { type: 'string', title: 'K', description: 'k' } } }, codex: { interface: { capabilities: ['Read'] } } }));
  write(root, plan(root));
  assert.ok(read(root, '.claude-plugin/plugin.json').userConfig.k);
  assert.equal(read(root, '.cursor-plugin/plugin.json').userConfig, undefined);
  const openai = read(root, 'plugin.json').extensions['com.openai'];
  assert.deepEqual(openai.interface.capabilities, ['Read']);
  assert.equal(openai.interface.displayName, 'Demo');
});

test('name rule and helpers', () => {
  assert.equal(nameProblem('good-name-2'), undefined);
  for (const bad of ['claude', 'claude-x', 'anthropic-x', 'a.b', 'a--b', '-a', 'A', 'x'.repeat(65)]) {
    assert.ok(nameProblem(bad), bad);
  }
  assert.deepEqual(merge({ a: { b: 1, c: [1] } }, { a: { c: [2] } }), { a: { b: 1, c: [2] } });
  const fm = parseFrontmatter('---\nname: x\ndescription: >-\n  one\n  two\nmetadata:\n  version: "1.0.0"\n---\nbody');
  assert.deepEqual(fm?.data, { name: 'x', description: 'one two', metadata: { version: '1.0.0' } });
  assert.equal(fm?.body, 'body');
});

test('repoNameOf reads the last path segment of the repository URL', () => {
  assert.equal(repoNameOf('https://github.com/o/x-plugin'), 'x-plugin');
  assert.equal(repoNameOf('https://github.com/o/x-plugin.git'), 'x-plugin');
  assert.equal(repoNameOf('https://github.com/o/x-plugin/'), 'x-plugin');
  assert.equal(repoNameOf('https://github.com/'), undefined);
  assert.equal(repoNameOf(undefined), undefined);
});

test('a repo named <name>-plugin: every manifest says <name>, Gemini says the repo name', () => {
  const root = fixture(config({ name: 'demo', repository: 'https://github.com/someone/demo-plugin' }));
  put(root, '.opencode/plugins/demo.js', 'export default {};\n');
  const p = plan(root);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.warnings, []);
  write(root, p);
  for (const f of ['plugin.json', '.claude-plugin/plugin.json', '.cursor-plugin/plugin.json',
    '.antigravity-plugin/plugin.json', '.kimi-plugin/plugin.json', '.muse-plugin/plugin.json', 'package.json']) {
    assert.equal(read(root, f).name, 'demo', f);
  }
  const m = read(root, '.claude-plugin/marketplace.json');
  assert.equal(m.name, 'demo');
  assert.equal(m.plugins[0].name, 'demo');
  assert.equal(read(root, 'gemini-extension.json').name, 'demo-plugin');
});

test('a repo named <name>-plugin with any other name is an error', () => {
  const root = fixture(config({ repository: 'https://github.com/someone/demo-plugin' }));
  assert.match(plan(root).errors.join('\n'),
    /name must be "demo": the repository is "demo-plugin", and a plugin is named after its repository without "-plugin"/);
});

test('other repository names put no rule on the name, and Gemini uses the name', () => {
  const root = fixture(config({ repository: 'https://github.com/someone/demo-tools' }));
  const p = plan(root);
  assert.deepEqual(p.errors, []);
  write(root, p);
  assert.equal(read(root, 'gemini-extension.json').name, 'demo-plugin');
});

test('the folder a checkout sits in does not matter', () => {
  const root = fixture();
  const moved = `${root}-worktree`;
  renameSync(root, moved);
  const p = plan(moved);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.warnings, []);
  write(moved, p);
  assert.deepEqual(diff(moved, plan(moved)), { stale: [], missing: [], leftover: [] });
});

test('an icon that is a generated path is a config error and the file is left alone', () => {
  const root = fixture(config({ icon: '.claude-plugin/icon.png' }));
  put(root, '.claude-plugin/icon.png', 'mine');
  const result = plan(root);
  assert.ok(result.errors.some((e) => e.includes(
    'icon must not be a generated file (.claude-plugin/icon.png): keep the source icon elsewhere, such as assets/icon.png')));
  assert.equal(readFileSync(join(root, '.claude-plugin/icon.png'), 'utf8'), 'mine');
});

test('cliff.toml is generated: commit link from repository, merge commits skipped', () => {
  const root = fixture(config({ name: 'demo', repository: 'https://github.com/someone/demo-plugin.git' }));
  put(root, '.opencode/plugins/demo.js', 'export default {};\n');
  const p = plan(root);
  assert.deepEqual(p.errors, []);
  write(root, p);
  const toml = readFileSync(join(root, 'cliff.toml'), 'utf8');
  assert.match(toml, /^# Generated from plugin\.config\.json by scripts\/build\.ts; don't edit by hand\./);
  assert.ok(toml.includes('](https://github.com/someone/demo-plugin/commit/{{ commit.id }})'));
  assert.ok(toml.includes('{ message = "^Merge (pull request|branch)", skip = true },'));
  assert.ok(toml.includes(String.raw`tag_pattern = "v[0-9]+\\.[0-9]+\\.[0-9]+$"`));
  assert.ok(toml.includes(String.raw`{ message = "^chore\\(release\\)", skip = true },`));
  assert.ok(toml.includes('{{ commit.message | split(pat="\\n") | first | upper_first | trim }} \\\n'));
  assert.deepEqual(diff(root, plan(root)), { stale: [], missing: [], leftover: [] });
});

test('cliff.toml without a repository prints the commit id as plain text', () => {
  const root = fixture();
  write(root, plan(root));
  const toml = readFileSync(join(root, 'cliff.toml'), 'utf8');
  assert.ok(!toml.includes('/commit/'));
  assert.ok(toml.includes('{{ commit.id | truncate(length=7, end="") }}'));
});

test('a hand-edited cliff.toml is stale', () => {
  const root = fixture();
  write(root, plan(root));
  writeFileSync(join(root, 'cliff.toml'), readFileSync(join(root, 'cliff.toml'), 'utf8') + '# edit\n');
  assert.ok(diff(root, plan(root)).stale.includes('cliff.toml'));
});
