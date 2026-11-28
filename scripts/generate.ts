// Computes every generated file from plugin.config.json and the repo's content folders, then
// writes them (write) or compares them with what is on disk (check). See AGENTS.md, "Generator".

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { parseFrontmatter } from './frontmatter.ts';
import { nameProblem, repoNameOf, validateConfig } from './types.ts';
import type { Config, Harness, McpServer, McpSource } from './types.ts';

export const AP_PLUGIN_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
export const AP_MCP_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';
export const ANTIGRAVITY_SCHEMA = 'https://antigravity.google/schemas/v1/plugin.json';

// Every path the generator owns, with the harness that turns it on. A path whose harness is off
// (or whose input is missing) must not exist: write deletes it, check reports it.
const FIXED_OUTPUTS: Record<string, Harness | 'always'> = {
  'plugin.json': 'agentPlugins',
  'mcp.json': 'agentPlugins',
  '.claude-plugin/plugin.json': 'claude',
  '.claude-plugin/marketplace.json': 'claude',
  '.claude-plugin/icon.png': 'claude',
  '.mcp.json': 'claude',
  '.cursor-plugin/plugin.json': 'cursor',
  '.antigravity-plugin/plugin.json': 'antigravity',
  'mcp_config.json': 'antigravity',
  'gemini-extension.json': 'gemini',
  'skills/index.json': 'opencodeCatalog',
  '.kimi-plugin/plugin.json': 'kimi',
  '.muse-plugin/plugin.json': 'muse',
  '.muse-plugin/marketplace.json': 'muse',
  'package.json': 'always',
};
const COPILOT_AGENTS_DIR = 'com.github.copilot/agents';

export interface Skill {
  name: string;
  description: string;
  version?: string;
  files: string[];
}

export interface Plan {
  files: Map<string, string | Buffer>; // repo-relative POSIX path -> content (Buffer for binary copies)
  errors: string[];
  warnings: string[];
}

const posix = (p: string) => p.split(sep).join('/');
const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// Deep merge: objects merge key by key, everything else (arrays included) is replaced.
export function merge(base: Record<string, unknown>, extra: Record<string, unknown> | undefined) {
  if (!extra) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    const b = out[k];
    out[k] = isObject(b) && isObject(v) ? merge(b, v) : v;
  }
  return out;
}

// Drops undefined values so optional config fields leave no "key": null behind.
function clean<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      // Python caches appear whenever a skill's tests run: never list them.
      if (e.isDirectory()) { if (e.name !== '__pycache__') walk(p); }
      else if (e.isFile() && !e.name.endsWith('.pyc')) out.push(posix(relative(dir, p)));
    }
  };
  walk(dir);
  return out.sort();
}

export function readSkills(root: string, needVersion: boolean, errors: string[]): Skill[] {
  const dir = join(root, 'skills');
  if (!existsSync(dir)) return [];
  const skills: Skill[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isDirectory()) continue;
    const file = join(dir, e.name, 'SKILL.md');
    if (!existsSync(file)) { errors.push(`skills/${e.name}/ has no SKILL.md`); continue; }
    const fm = parseFrontmatter(readFileSync(file, 'utf8'));
    if (!fm) { errors.push(`skills/${e.name}/SKILL.md has no frontmatter`); continue; }
    const { name, description, metadata } = fm.data;
    if (name !== e.name) errors.push(`skills/${e.name}/SKILL.md: name must equal the folder name`);
    const p = nameProblem(name);
    if (p) errors.push(`skills/${e.name}/SKILL.md: name ${p}`);
    if (typeof description !== 'string' || description === '' || description.length > 1024) {
      errors.push(`skills/${e.name}/SKILL.md: description must be 1-1024 characters`);
    }
    const version = isObject(metadata) ? metadata.version : undefined;
    if (needVersion && typeof version !== 'string') {
      errors.push(`skills/${e.name}/SKILL.md: metadata.version is required (the opencode catalog uses it)`);
    }
    const nested = listFiles(join(dir, e.name)).filter((f) => f !== 'SKILL.md' && f.endsWith('/SKILL.md'));
    if (nested.length) errors.push(`skills/${e.name}/ has a nested SKILL.md (${nested[0]}): Agent Plugins forbids nesting`);
    skills.push({
      name: e.name,
      description: typeof description === 'string' ? description : '',
      version: typeof version === 'string' ? version : undefined,
      files: listFiles(join(dir, e.name)),
    });
  }
  return skills;
}

// --- MCP: one neutral source, one output per harness spelling ------------------------------

interface Vars { root: string; data?: string }

function subst(s: string, v: Vars, where: string, errors: string[]): string {
  if (s.includes('{data}') && v.data === undefined) {
    errors.push(`${where}: {data} has no equivalent there; avoid it or turn that harness off`);
  }
  return s.replaceAll('{root}', v.root).replaceAll('{data}', v.data ?? '');
}

function substAll<T>(value: T, v: Vars, where: string, errors: string[]): T {
  if (typeof value === 'string') return subst(value, v, where, errors) as T;
  if (Array.isArray(value)) return value.map((x) => substAll(x, v, where, errors)) as T;
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, substAll(x, v, where, errors)])) as T;
  }
  return value;
}

function validateMcp(src: unknown, errors: string[]): McpSource | undefined {
  if (!isObject(src) || !isObject(src.servers)) { errors.push('mcp/servers.json must be {"servers": {...}}'); return undefined; }
  for (const [name, s] of Object.entries(src.servers)) {
    if (!isObject(s)) { errors.push(`mcp server ${name}: must be an object`); continue; }
    if (s.type === 'stdio') {
      if (typeof s.command !== 'string' || /\s|\{root\}|\{data\}/.test(s.command)) {
        errors.push(`mcp server ${name}: command must be one bare token (Agent Plugins); put paths in args`);
      }
    } else if (s.type === 'http') {
      if (typeof s.url !== 'string' || !s.url.startsWith('https://')) errors.push(`mcp server ${name}: url must be https://`);
    } else {
      errors.push(`mcp server ${name}: type must be "stdio" or "http"`);
    }
  }
  return src as unknown as McpSource;
}

type Target = 'agentPlugins' | 'claude' | 'antigravity' | 'gemini';

const VARS: Record<Target, Vars> = {
  agentPlugins: { root: '${PLUGIN_ROOT}', data: '${PLUGIN_DATA}' },
  claude: { root: '${CLAUDE_PLUGIN_ROOT}', data: '${CLAUDE_PLUGIN_DATA}' },
  antigravity: { root: '${PLUGIN_ROOT}', data: '${PLUGIN_DATA}' },
  gemini: { root: '${extensionPath}' },
};

function mcpServers(src: McpSource, t: Target, errors: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, s0] of Object.entries(src.servers)) {
    const s = substAll<McpServer>(s0, VARS[t], `mcp server ${name} (${t})`, errors);
    if (s.type === 'stdio') {
      const base = clean({ command: s.command, args: s.args, env: s.env, cwd: s.cwd });
      out[name] = t === 'agentPlugins' ? { type: 'stdio', ...base } : base;
    } else if (t === 'agentPlugins') {
      out[name] = clean({ type: 'streamable-http', url: s.url, headers: s.headers });
    } else if (t === 'claude') {
      out[name] = clean({ type: 'http', url: s.url, headers: s.headers });
    } else if (t === 'gemini') {
      out[name] = clean({ httpUrl: s.url, headers: s.headers });
    } else {
      out[name] = clean({ serverUrl: s.url, headers: s.headers });
    }
  }
  return out;
}

// --- Agents -> Copilot *.agent.md ------------------------------------------------------------

function copilotAgents(root: string, errors: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const dir = join(root, 'agents');
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
    const fm = parseFrontmatter(readFileSync(join(dir, f), 'utf8'));
    const name = fm?.data.name;
    const description = fm?.data.description;
    if (!fm || typeof name !== 'string' || typeof description !== 'string') {
      errors.push(`agents/${f}: frontmatter needs name and description`);
      continue;
    }
    // Only name and description carry over: model and tool names differ between harnesses.
    const head = `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n`;
    out.set(`${COPILOT_AGENTS_DIR}/${f.replace(/\.md$/, '.agent.md')}`, head + fm.body.replace(/^\n+/, '\n'));
  }
  return out;
}

// --- The plan ---------------------------------------------------------------------------------

export function plan(root: string, configPath = join(root, 'plugin.config.json')): Plan {
  const files = new Map<string, string | Buffer>();
  const errors: string[] = [];
  const warnings: string[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (e) {
    return { files, errors: [`cannot read ${basename(configPath)}: ${(e as Error).message}`], warnings };
  }
  const problems = validateConfig(raw);
  if (problems.length) return { files, errors: problems.map((p) => `plugin.config.json: ${p}`), warnings };
  const c = raw as Config;
  const on = c.harnesses;
  const exists = (p: string) => existsSync(join(root, p));

  if (c.icon in FIXED_OUTPUTS) {
    errors.push(`icon must not be a generated file (${c.icon}): keep the source icon elsewhere, such as assets/icon.png`);
  } else if (!exists(c.icon)) errors.push(`icon ${c.icon} does not exist`);
  const skills = readSkills(root, on.opencodeCatalog, errors);
  if (skills.length === 0) warnings.push('skills/ holds no skills');

  let mcp: McpSource | undefined;
  if (exists('mcp/servers.json')) {
    try {
      mcp = validateMcp(JSON.parse(readFileSync(join(root, 'mcp/servers.json'), 'utf8')), errors);
    } catch (e) {
      errors.push(`mcp/servers.json: ${(e as Error).message}`);
    }
  }
  const author = clean({ name: c.author.name, email: c.author.email, url: c.author.url });
  const icon = `./${c.icon}`;
  const common = clean({
    name: c.name, version: c.version, description: c.description, author,
    homepage: c.homepage, repository: c.repository, license: c.license, keywords: c.keywords,
  });

  if (on.agentPlugins) {
    // Codex reads the OpenAI settings here; `hooks: {}` stops it loading the Claude-schema
    // hooks/hooks.json (AGENTS.md, conflict 12).
    const openai = merge({
      interface: clean({
        displayName: c.displayName, shortDescription: c.shortDescription, longDescription: c.description,
        developerName: c.author.name, category: c.category, capabilities: [],
        websiteURL: c.homepage, composerIcon: icon, logo: icon,
      }),
      hooks: {},
    }, c.codex);
    files.set('plugin.json', json(merge({ $schema: AP_PLUGIN_SCHEMA, ...common, extensions: { 'com.openai': openai } }, c.agentPlugins)));
    if (mcp) files.set('mcp.json', json({ $schema: AP_MCP_SCHEMA, mcpServers: mcpServers(mcp, 'agentPlugins', errors) }));
  }
  if (on.claude) {
    // No `icon` key: Claude Code finds .claude-plugin/icon.png by itself, and the claude.ai
    // marketplace sync (Agent SDK) warns about `icon` as an unknown key and strips it.
    files.set('.claude-plugin/plugin.json', json(merge(common, c.claude)));
    if (exists(c.icon)) {
      files.set('.claude-plugin/icon.png', readFileSync(join(root, c.icon)));
    }
    files.set('.claude-plugin/marketplace.json', json(merge({
      name: c.name,
      owner: clean({ name: c.author.name, email: c.author.email }),
      description: `Single-plugin marketplace for ${c.name}. The plugin is the repository root.`,
      plugins: [{ name: c.name, source: './', description: c.description }],
    }, c.claudeMarketplace)));
  }
  if (mcp && (on.claude || on.cursor)) {
    files.set('.mcp.json', json({ mcpServers: mcpServers(mcp, 'claude', errors) }));
  }
  if (on.cursor) {
    files.set('.cursor-plugin/plugin.json', json(merge(clean({
      ...common, displayName: c.displayName, logo: icon,
      // Cursor expands ${CLAUDE_PLUGIN_ROOT} but not ${PLUGIN_ROOT} (conflict 2).
      mcpServers: mcp ? './.mcp.json' : undefined,
      hooks: exists('hooks/hooks-cursor.json') ? './hooks/hooks-cursor.json' : undefined,
    }), c.cursor)));
  }
  if (on.antigravity) {
    const { keywords, ...rest } = common;
    files.set('.antigravity-plugin/plugin.json', json(merge({
      $schema: ANTIGRAVITY_SCHEMA, ...rest, displayName: c.displayName, keywords, logo: c.icon,
    }, c.antigravity)));
    if (mcp) files.set('mcp_config.json', json({ mcpServers: mcpServers(mcp, 'antigravity', errors) }));
  }
  if (on.gemini) {
    const repo = repoNameOf(c.repository);
    const geminiName = repo?.endsWith('-plugin') ? repo : c.name;
    files.set('gemini-extension.json', json(merge(clean({
      name: geminiName, version: c.version, description: c.description,
      contextFileName: exists('GEMINI.md') ? 'GEMINI.md' : undefined,
      mcpServers: mcp ? mcpServers(mcp, 'gemini', errors) : undefined,
    }), c.gemini)));
  }
  if (on.copilotExtras) for (const [p, t] of copilotAgents(root, errors)) files.set(p, t);
  if (on.opencodeCatalog) {
    files.set('skills/index.json', json({
      skills: skills.map((s) => ({ name: s.name, version: s.version, files: s.files })),
    }));
  }
  if (on.kimi) {
    files.set('.kimi-plugin/plugin.json', json(merge(clean({
      name: c.name, version: c.version, description: c.description, author,
      homepage: c.homepage, license: c.license, keywords: c.keywords, skills: './skills/',
      interface: clean({
        displayName: c.displayName, shortDescription: c.shortDescription, longDescription: c.description,
        developerName: c.author.name, capabilities: [], websiteURL: c.homepage,
      }),
    }), c.kimi)));
  }
  if (on.muse) {
    files.set('.muse-plugin/plugin.json', json(merge({
      schemaVersion: 1, name: c.name, displayName: c.displayName, version: c.version, description: c.description,
      compat: { source: 'native', manifestDir: '.muse-plugin' },
      capabilities: {
        skills: skills.map((s) => ({ id: s.name, path: `skills/${s.name}/SKILL.md` })),
        commands: [], hooks: [], mcpServers: [], reminders: [],
      },
    }, c.muse)));
    files.set('.muse-plugin/marketplace.json', json({
      name: c.name, description: c.description,
      owner: clean({ name: c.author.name, email: c.author.email }),
      plugins: [{ name: c.name, description: c.description, version: c.version, source: './', author }],
    }));
  }

  // package.json: always written (it also holds the dev scripts); opencode and Pi add to it.
  const opencodeEntry = `.opencode/plugins/${c.name}.js`;
  if (on.opencode && !exists(opencodeEntry)) errors.push(`harnesses.opencode is on but ${opencodeEntry} does not exist`);
  const piExtensions = exists('.pi/extensions')
    ? listFiles(join(root, '.pi/extensions')).filter((f) => /\.(ts|js)$/.test(f)).map((f) => `./.pi/extensions/${f}`)
    : [];
  files.set('package.json', json(merge(clean({
    name: c.name, version: c.version, description: c.description, license: c.license,
    author: c.author.name, homepage: c.homepage,
    repository: c.repository ? { type: 'git', url: `git+${c.repository}.git` } : undefined,
    type: 'module',
    main: on.opencode ? opencodeEntry : undefined,
    keywords: on.pi ? [...new Set([...c.keywords, 'pi-package'])] : c.keywords,
    pi: on.pi ? clean({ extensions: piExtensions.length ? piExtensions : undefined, skills: ['./skills'] }) : undefined,
    engines: { node: '>=22.18' },
    scripts: {
      build: 'node scripts/build.ts',
      check: 'node scripts/build.ts --check',
      test: 'node --test tests/*.test.ts',
      typecheck: 'npm install --no-save --no-package-lock --silent typescript@5.9 @types/node@22 && tsc -p .',
    },
  }), c.packageJson)));

  return { files, errors, warnings };
}

// Paths the generator owns that are on disk now (so check can report leftovers).
function ownedOnDisk(root: string): string[] {
  const out = Object.keys(FIXED_OUTPUTS).filter((p) => existsSync(join(root, p)));
  const agents = join(root, COPILOT_AGENTS_DIR);
  if (existsSync(agents) && statSync(agents).isDirectory()) {
    for (const f of readdirSync(agents)) if (f.endsWith('.agent.md')) out.push(`${COPILOT_AGENTS_DIR}/${f}`);
  }
  return out;
}

export interface Diff { stale: string[]; missing: string[]; leftover: string[] }

export function diff(root: string, p: Plan): Diff {
  const d: Diff = { stale: [], missing: [], leftover: [] };
  for (const [path, content] of p.files) {
    const full = join(root, path);
    if (!existsSync(full)) d.missing.push(path);
    else if (typeof content === 'string' ? readFileSync(full, 'utf8') !== content : !readFileSync(full).equals(content)) {
      d.stale.push(path);
    }
  }
  for (const path of ownedOnDisk(root)) if (!p.files.has(path)) d.leftover.push(path);
  return d;
}

export function write(root: string, p: Plan): Diff {
  const d = diff(root, p);
  for (const path of [...d.missing, ...d.stale]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), p.files.get(path) as string | Buffer);
  }
  for (const path of d.leftover) rmSync(join(root, path));
  return d;
}
