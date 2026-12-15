import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { asset } from '../assets.ts';
import { log } from '../sh.ts';
import { SECRETS } from '../config.ts';
import { TOOLS_TOKEN_ENV } from '../databases.ts';
import { getSecret } from '../db.ts';
import { networkEnv } from '../egress.ts';
import { env } from '../env.ts';
import type { ProviderRequest, ProviderResult } from './index.ts';
import { authMethod } from './index.ts';
import { blockedUntil, claudeLimits, claudeUsage, recordLimits } from './limits.ts';
import { jsonLines, spawnStream } from './process.ts';

// Shell commands for moving around (`cd x && ls`): one command outside the list denies the whole compound line.
// Claude Code itself runs simple readers (cat, head, grep) inside the working directory and applies NO_READ to
// them (checked: `cd /proc && cat self/status` is denied). Left out on purpose: commands that can write a file
// (sort -o, tree -o) or run one (find -exec, rg --pre, git grep -O), git branch (-D), anything on the network.
const READ_ONLY_SHELL = ['cd', 'ls', 'wc', 'git diff', 'git log', 'git show', 'git status', 'git ls-files', 'git rev-parse', 'git blame'];
const READ_ONLY_TOOLS = ['Read', 'Glob', 'Grep', ...READ_ONLY_SHELL.map((c) => `Bash(${c}:*)`), 'Skill'];
const READ_ONLY_HINT =
  'Read-only shell: cd, ls, wc, read-only git commands (diff, log, show, status, ls-files, rev-parse, blame) and simple readers (cat, head, grep) inside the checkout. Paths outside it, find, and anything that writes, installs or reaches the network are denied. Prefer the Read, Grep and Glob tools.';
/** Never readable by the model: process environments (the runtime's own credential) and the platform's data. */
const NO_READ = () => ['/proc', env.paths.auth, env.paths.db, env.paths.cases, env.backupsDir].map((dir) => `Read(/${dir}/**)`);
// The container is the sandbox for write mode: the agent needs a shell to build and test.
const WRITE_TOOLS = ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash', 'Skill', 'Task', 'Agent'];

/**
 * Reads the account's usage windows from Anthropic's usage endpoint, as `/usage` does: no model call, so the usage page
 * stays current between runs. The platform's own request, with the stored account token. Never throws.
 */
export async function refreshClaudeLimits(): Promise<void> {
  const token = authMethod('claude') === 'account' ? getSecret(SECRETS.claudeOauthToken) : undefined;
  if (!token) return;
  try {
    const res = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const usage = claudeUsage((await res.json()) as Record<string, unknown>);
    // A pause already later (a failed run's) stays: the refresh only ever starts one or moves it later.
    if (usage.limitedUntil && Date.parse(usage.limitedUntil) <= (blockedUntil('claude') ?? 0)) delete usage.limitedUntil;
    if (usage.windows.length) recordLimits('claude', usage);
  } catch (err) {
    log('claude: reading the account usage failed:', (err as Error).message);
  }
}

function credentials(): NodeJS.ProcessEnv {
  return authMethod('claude') === 'api-key'
    ? { ANTHROPIC_API_KEY: getSecret(SECRETS.providerApiKey('claude')) }
    : { CLAUDE_CODE_OAUTH_TOKEN: getSecret(SECRETS.claudeOauthToken) };
}

/**
 * The run's own result. Background subagents that finish after it append more `result` events (with an
 * `origin` of task-notification) that carry no answer and would hide a limit error. Exported for tests.
 */
export const mainResult = (events: Record<string, unknown>[]) =>
  events.findLast((e) => e.type === 'result' && (e.origin as { kind?: string } | undefined)?.kind !== 'task-notification');

/** The MCP servers of a call: the browser's config file, and the platform's tools with this run's token. */
function mcpConfig(req: ProviderRequest): string[] {
  const configs = [
    ...(req.browser ? [req.browser] : []),
    // Claude Code expands the variable itself: the token stays out of the command line.
    ...(req.tools ? [JSON.stringify({ mcpServers: { agentcowork: { type: 'http', url: req.tools.url, headers: { Authorization: `Bearer \${${TOOLS_TOKEN_ENV}}` } } } })] : []),
  ];
  return configs.length ? ['--mcp-config', ...configs] : [];
}

/**
 * A fresh Claude Code config directory in the call's folder, holding only the platform's instructions and skills:
 * settings, hooks, plugins or agents that an earlier call wrote never load (`--setting-sources user` reads this
 * directory). Exported for tests.
 */
export async function claudeConfigDir(home: string): Promise<string> {
  const dir = join(home, '.claude');
  await mkdir(dir);
  await symlink(asset('AGENTS.md').path, join(dir, 'CLAUDE.md'));
  await symlink(asset('skills').path, join(dir, 'skills'));
  return dir;
}

export async function runClaude<T>(req: ProviderRequest): Promise<ProviderResult<T>> {
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--json-schema', JSON.stringify(req.schema),
    '--permission-mode', 'dontAsk',
    // Ignore hooks/MCP servers committed in the checked-out repo: they would run code from an untrusted branch.
    '--setting-sources', 'user',
    '--strict-mcp-config',
    ...(req.model ? ['--model', req.model] : []),
    ...(req.subagents ? ['--agents', JSON.stringify(req.subagents)] : []),
    // Browser and database tools come only from the platform's own config (strict mode ignores every other MCP source).
    ...mcpConfig(req),
    '--allowedTools', ...(req.mode === 'write' ? WRITE_TOOLS : READ_ONLY_TOOLS), ...(req.browser ? ['mcp__playwright'] : []), ...(req.tools ? ['mcp__agentcowork'] : []),
    // git diff/log/show can write a file (--output) or read any file (--no-index), wherever the flag goes.
    '--disallowedTools', ...NO_READ(), 'Bash(git * --output*)', 'Bash(git * --no-index*)', 'Bash(git diff --no-index:*)',
    ...(req.mode === 'write' ? [] : ['--append-system-prompt', READ_ONLY_HINT]),
  ];
  const out = await spawnStream('claude', args, {
    cwd: req.cwd,
    // Nonessential traffic (telemetry, error reports, updates) would only meet hosts the network proxy refuses.
    env: {
      ...credentials(),
      CLAUDE_CONFIG_DIR: await claudeConfigDir(req.home!),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      ...networkEnv(req.network),
      ...(req.tools ? { [TOOLS_TOKEN_ENV]: req.tools.token } : {}),
    },
    home: req.home!,
    input: req.prompt,
    signal: req.run.signal,
    transcript: req.run.transcript(req.label),
  });
  const events = jsonLines(out.stdout);
  const limits = claudeLimits(events);
  if (limits) recordLimits('claude', limits);
  const result = mainResult(events) as
    | { is_error?: boolean; result?: string; structured_output?: T; usage?: Record<string, number> }
    | undefined;
  if (!result) throw new Error(`claude exited ${out.code} without a result: ${out.stderr.slice(-500)}`);
  if (result.is_error || result.structured_output === undefined) {
    throw new Error(`claude: ${result.result || 'no structured output'}`.slice(0, 1000));
  }
  return {
    output: result.structured_output,
    usage: {
      inputTokens: result.usage?.input_tokens,
      outputTokens: result.usage?.output_tokens,
      cacheReadTokens: result.usage?.cache_read_input_tokens,
      cacheWriteTokens: result.usage?.cache_creation_input_tokens,
    },
  };
}
