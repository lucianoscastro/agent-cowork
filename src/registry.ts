import { FAMILIES } from './agents/index.ts';
import { type AgentId, agentSettings, SECRETS } from './config.ts';
import { getSecret, type Item } from './db.ts';
import { env } from './env.ts';
import { setAgentNames } from './notify.ts';

/**
 * The agents the platform knows: each family (agents/<family>/) gives a manifest per agent, and AGENTS lists those an
 * instance has. The core names no agent: what it knows of one comes from its manifest.
 */

/** What an agent uses from the instance: the integrations it acts through and the pages it fills. */
export type Use = 'github' | 'jira' | 'projects' | 'findings' | 'brain' | 'cases';

export type AgentManifest = {
  id: AgentId;
  /** Its name in the UI and the notifications. */
  name: string;
  uses: Use[];
  /** One cycle of its loop (scheduler.ts). */
  poll: () => Promise<void>;
  /** Why it cannot run now beyond being disabled or missing the GitHub token, or undefined when it can. Each poll asks. */
  blocked?: () => { reason: string; paused?: boolean } | undefined;
  /** Throws when the instance lacks what the agent needs to exist (a mounted folder): the start stops and says why. */
  assertReady?: () => void;
  /** Run now forces its next poll to redo what it handled (the default); false only wakes it. */
  runNowForces?: boolean;
  /** A Retry from the Inbox resumes this item where it stopped, instead of picking it up from scratch. */
  resumes?: (item: Item) => boolean;
  /** One of its runs that a restart cut. */
  onRestart?: (run: { item: string; title: string | null; dryRun: boolean }) => void;
  /** What it names on a Jira board, for the board check: the cards it takes, statuses and issue types. */
  jira?: () => { trigger?: string; statuses: [string, string][]; types: [string, string][] };
  /** The usage page reports what its cards came to, by model. */
  cardOutcomes?: boolean;
  /** Its calls reach only the model providers (egress.ts, scope 'models'). */
  modelsOnly?: boolean;
};

/** A family of agents (software, legal): its manifests, the shortcuts AGENTS accepts for them, and its own API. */
export type AgentFamily = { manifests: AgentManifest[]; shortcuts?: Record<string, AgentId[]>; routes?: () => void };

const MANIFESTS = FAMILIES.flatMap((f) => f.manifests);
/** Every agent the platform knows, in the order the UI lists them. */
export const ALL_AGENTS: AgentId[] = MANIFESTS.map((m) => m.id);
const SHORTCUTS: Record<string, AgentId[]> = Object.assign({}, ...FAMILIES.map((f) => f.shortcuts ?? {}));
setAgentNames(Object.fromEntries(MANIFESTS.map((m) => [m.id, m.name])));

export const manifest = (id: AgentId): AgentManifest => {
  const m = MANIFESTS.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown agent ${id}`);
  return m;
};

/**
 * The agents an instance has, from the AGENTS variable (names or shortcuts, split by commas or spaces). An agent left
 * out does not exist in the instance: no poll, no settings page, no way to turn it on from the UI. Exported for tests.
 */
export function parseAgents(value: string): AgentId[] {
  const names = value.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const unknown = names.filter((n) => !Object.hasOwn(SHORTCUTS, n) && !ALL_AGENTS.includes(n));
  if (unknown.length) throw new Error(`Unknown agent in AGENTS: ${unknown.join(', ')}. Known: ${[...Object.keys(SHORTCUTS), ...ALL_AGENTS].join(', ')}`);
  const listed = new Set(names.flatMap((n) => (Object.hasOwn(SHORTCUTS, n) ? SHORTCUTS[n] : [n])));
  return ALL_AGENTS.filter((a) => listed.has(a));
}

export const AGENTS = parseAgents(env.agents);

/**
 * Every agent of the instance reaches only the model providers: then the general proxy lets through only those hosts
 * too, so a call that picks it by hand (any agent process can reach any loopback port) reaches nothing more. Exported
 * for tests.
 */
export const modelsOnlyInstance = (agents = AGENTS): boolean => agents.length > 0 && agents.every((a) => manifest(a).modelsOnly);

/** What the instance's agents use, for the pages and integrations the UI shows. */
export const instanceUses = (agents = AGENTS): Use[] => [...new Set(agents.flatMap((a) => manifest(a).uses))];

/** The manifests of the instance's agents. */
export const instanceManifests = (): AgentManifest[] => AGENTS.map(manifest);

/** Stops the start when a listed agent lacks what it needs to exist (its mounted folder), with the reason. */
export function startAgents(): void {
  for (const m of instanceManifests()) m.assertReady?.();
}

/** The API routes of the families that have an agent in the instance (server.ts adds them after its own). */
export function familyRoutes(): void {
  for (const f of FAMILIES) if (f.manifests.some((m) => AGENTS.includes(m.id))) f.routes?.();
}

/** Whether an agent can run now, and the first reason it can't. Re-evaluated on every poll. */
export function agentStatus(agent: AgentId): { on: boolean; reason?: string; paused?: boolean } {
  // Paused: enabled and configured, but its provider waits for a usage limit to reset.
  const off = (reason: string, paused?: boolean) => ({ on: false, reason, ...(paused && { paused }) });
  if (!agentSettings(agent).enabled) return off('Disabled');
  const m = manifest(agent);
  if (m.uses.includes('github') && !getSecret(SECRETS.githubToken)) return off('GitHub token not set');
  const blocked = m.blocked?.();
  return blocked ? off(blocked.reason, blocked.paused) : { on: true };
}
