// Drift script tests: throwaway template and plugin folders in the temp directory (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'template-drift.sh');
const TEMPLATE_URL = 'https://github.com/rjstone/harness-plugin-template';
const TEMPLATE_AGENTS = '# Template\n<!-- template-reference: x -->\nshared\n';

function put(root: string, path: string, content: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

const read = (root: string, p: string) => readFileSync(join(root, p), 'utf8');

// A template folder and a plugin folder holding identical copies, except that the plugin's
// AGENTS.md has its own first line.
function pair(repository = 'https://github.com/someone/demo-plugin') {
  const base = mkdtempSync(join(tmpdir(), 'hpt-drift-'));
  const template = join(base, 'template');
  const plugin = join(base, 'plugin');
  put(template, 'plugin.config.json', JSON.stringify({ repository: TEMPLATE_URL }));
  put(template, 'scripts/template-files.txt',
    '# comment\n\na.txt\nsub/b.txt\nAGENTS.md :: template-reference:\n');
  put(plugin, 'plugin.config.json', JSON.stringify({ repository }));
  for (const root of [template, plugin]) {
    put(root, 'a.txt', 'alpha\n');
    put(root, 'sub/b.txt', 'beta\n');
  }
  put(template, 'AGENTS.md', TEMPLATE_AGENTS);
  put(plugin, 'AGENTS.md', '# Mine\n<!-- template-reference: x -->\nshared\n');
  return { base, template, plugin };
}

function drift(plugin: string, args: string[], env: Record<string, string> = {}) {
  const r = spawnSync('bash', [SCRIPT, ...args], {
    cwd: plugin, encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '', ...env },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('identical files: nothing to report', () => {
  const { base, template, plugin } = pair();
  const r = drift(plugin, [template]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /template-drift: 0 of 3 differ/);
  rmSync(base, { recursive: true });
});

test('a changed file is reported and the exit code stays 0', () => {
  const { base, template, plugin } = pair();
  put(plugin, 'a.txt', 'changed\n');
  const r = drift(plugin, [template]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^a\.txt differs from the template$/m);
  assert.match(r.stdout, /1 of 3 differ/);
  rmSync(base, { recursive: true });
});

test('in CI the report is a warning annotation', () => {
  const { base, template, plugin } = pair();
  put(plugin, 'a.txt', 'changed\n');
  const r = drift(plugin, [template], { GITHUB_ACTIONS: 'true' });
  assert.equal(r.status, 0);
  assert.match(r.stdout,
    /^::warning file=a\.txt::a\.txt differs from the template \(rjstone\/harness-plugin-template\)$/m);
  rmSync(base, { recursive: true });
});

test('a file the plugin lacks is reported', () => {
  const { base, template, plugin } = pair();
  rmSync(join(plugin, 'sub/b.txt'));
  const r = drift(plugin, [template]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^sub\/b\.txt is missing$/m);
  rmSync(base, { recursive: true });
});

test('above the marker is the plugin\'s own', () => {
  const { base, template, plugin } = pair();
  const r = drift(plugin, [template]);
  assert.match(r.stdout, /0 of 3 differ/);
  rmSync(base, { recursive: true });
});

test('below the marker is compared', () => {
  const { base, template, plugin } = pair();
  put(plugin, 'AGENTS.md', '# Mine\n<!-- template-reference: x -->\nlocal edit\n');
  const r = drift(plugin, [template]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^AGENTS\.md differs from the template below the marker$/m);
  rmSync(base, { recursive: true });
});

test('--apply copies files and replaces only what is below the marker', () => {
  const { base, template, plugin } = pair();
  put(plugin, 'a.txt', 'changed\n');
  put(plugin, 'AGENTS.md', '# Mine\n<!-- template-reference: x -->\nlocal edit\n');
  const r = drift(plugin, ['--apply', template]);
  assert.equal(r.status, 0);
  assert.equal(read(plugin, 'a.txt'), 'alpha\n');
  assert.equal(read(plugin, 'AGENTS.md'), '# Mine\n<!-- template-reference: x -->\nshared\n');
  const again = drift(plugin, [template]);
  assert.match(again.stdout, /0 of 3 differ/);
  rmSync(base, { recursive: true });
});

test('--apply leaves a file without the marker alone and exits 1', () => {
  const { base, template, plugin } = pair();
  const own = '# Mine\nno marker here\n';
  put(plugin, 'AGENTS.md', own);
  put(plugin, 'a.txt', 'changed\n');
  const r = drift(plugin, ['--apply', template]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /AGENTS\.md: marker "template-reference:" not found/);
  assert.equal(read(plugin, 'AGENTS.md'), own);
  assert.equal(read(plugin, 'a.txt'), 'alpha\n');
  rmSync(base, { recursive: true });
});

test('report mode says when the marker is missing', () => {
  const { base, template, plugin } = pair();
  put(plugin, 'AGENTS.md', '# Mine\nno marker here\n');
  put(plugin, 'a.txt', 'changed\n');
  const r = drift(plugin, [template]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^AGENTS\.md: marker "template-reference:" not found$/m);
  rmSync(base, { recursive: true });
});

test('a list entry outside the repo is refused', () => {
  const { base, template, plugin } = pair();
  put(template, 'scripts/template-files.txt', 'a.txt\n../evil.txt\n');
  put(plugin, 'a.txt', 'changed\n');
  const r = drift(plugin, ['--apply', template]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /template-files\.txt: bad path "\.\.\/evil\.txt"/);
  assert.equal(read(plugin, 'a.txt'), 'changed\n');
  rmSync(base, { recursive: true });
});

test('does nothing in the template itself', () => {
  const { base, template, plugin } = pair(TEMPLATE_URL + '.git');
  put(plugin, 'a.txt', 'changed\n');
  const r = drift(plugin, [template]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /this is the template; nothing to compare/);
  rmSync(base, { recursive: true });
});

test('a template that can\'t be fetched is a note, not a failure', () => {
  const { base, plugin } = pair();
  const env = { TEMPLATE_DRIFT_URL: 'file:///nonexistent' };
  const r = drift(plugin, [], env);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /could not fetch the template/);
  assert.equal(drift(plugin, ['--apply'], env).status, 1);
  rmSync(base, { recursive: true });
});

test('--apply can replace the drift script it is running', () => {
  const { base, template, plugin } = pair();
  const real = readFileSync(SCRIPT, 'utf8');
  put(plugin, 'scripts/template-drift.sh', real);
  put(template, 'scripts/template-drift.sh', '# extra line 1\n# extra line 2\n# extra line 3\n' + real);
  put(template, 'scripts/template-files.txt', 'scripts/template-drift.sh\n');
  const r = spawnSync('bash', [join(plugin, 'scripts/template-drift.sh'), '--apply', template], {
    cwd: plugin, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '' },
  });
  assert.doesNotMatch(r.stderr, /syntax error/);
  assert.equal(r.status, 0);
  assert.equal(read(plugin, 'scripts/template-drift.sh'), read(template, 'scripts/template-drift.sh'));
  assert.match(r.stdout, /template-drift: applied 1 of 1$/m);
  rmSync(base, { recursive: true });
});

test('an optional entry that is missing locally is silent and not created', () => {
  const { base, template, plugin } = pair();
  put(template, 'scripts/template-files.txt', 'a.txt\n? opt.txt\n');
  put(template, 'opt.txt', 'optional\n');
  const r = drift(plugin, [template]);
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stdout, /opt\.txt/);
  assert.match(r.stdout, /0 of 1 differ/);
  const a = drift(plugin, ['--apply', template]);
  assert.equal(a.status, 0);
  assert.equal(existsSync(join(plugin, 'opt.txt')), false);
  rmSync(base, { recursive: true });
});

test('an optional entry that exists and differs is reported and applied', () => {
  const { base, template, plugin } = pair();
  put(template, 'scripts/template-files.txt', 'a.txt\n?   opt.txt\n');
  put(template, 'opt.txt', 'optional\n');
  put(plugin, 'opt.txt', 'old\n');
  const r = drift(plugin, [template]);
  assert.match(r.stdout, /^opt\.txt differs from the template$/m);
  assert.match(r.stdout, /1 of 2 differ/);
  drift(plugin, ['--apply', template]);
  assert.equal(read(plugin, 'opt.txt'), 'optional\n');
  rmSync(base, { recursive: true });
});

test('an entry missing from the template is exit 1 with --apply, exit 0 in report mode', () => {
  const { base, template, plugin } = pair();
  put(template, 'scripts/template-files.txt', 'a.txt\nnot-there.txt\n');
  put(plugin, 'a.txt', 'changed\n');
  assert.equal(drift(plugin, [template]).status, 0);
  const r = drift(plugin, ['--apply', template]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not-there\.txt: not in the template/);
  assert.match(r.stdout, /applied 1 of 2/);
  rmSync(base, { recursive: true });
});

test('--apply that cannot write says failed, not updated, and exits 1', () => {
  const { base, template, plugin } = pair();
  put(plugin, 'a.txt', 'changed\n');
  // A directory where the file should go makes the move fail.
  rmSync(join(plugin, 'sub/b.txt'));
  mkdirSync(join(plugin, 'sub/b.txt'));
  const r = drift(plugin, ['--apply', template]);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout, /updated sub\/b\.txt/);
  assert.match(r.stderr, /sub\/b\.txt: could not write/);
  assert.equal(read(plugin, 'a.txt'), 'alpha\n');
  rmSync(base, { recursive: true });
});
