import { type AgentId, AUDIT_CATEGORIES, projectRepos, read, SECRETS } from '../config.ts';
import { getSecret } from '../db.ts';
import { env } from '../env.ts';
import { jiraStatus } from '../integrations/jira.ts';
import { providerStatus, routeStatus } from '../providers/index.ts';

/** Every agent the platform knows, in the order the UI lists them. */
export const ALL_AGENTS: AgentId[] = ['approver', 'dependabot', 'pm', 'developer', 'auditor', 'sentinel', 'documenter'];

/** What an agent uses from the instance: the integrations it acts through and the pages it fills. */
export type Use = 'github' | 'jira' | 'projects' | 'findings' | 'brain';
export const USES: Record<AgentId, Use[]> = {
  approver: ['github'],
  // Its failing-CI card goes to Jira, for the Developer.
  dependabot: ['github', 'projects', 'jira'],
  pm: ['github', 'jira', 'projects', 'brain'],
  developer: ['github', 'jira', 'projects', 'brain'],
  auditor: ['github', 'projects', 'findings', 'jira'],
  sentinel: ['github', 'projects', 'findings', 'jira'],
  documenter: ['github', 'projects'],
};

/** Names in AGENTS that stand for several agents. */
const SHORTCUTS: Record<string, AgentId[]> = { dev: ALL_AGENTS };

/**
 * The agents an instance has, from the AGENTS variable (names or shortcuts, split by commas or spaces). An agent left
 * out does not exist in the instance: no poll, no settings page, no way to turn it on from the UI. Exported for tests.
 */
export function parseAgents(value: string): AgentId[] {
  const names = value.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const unknown = names.filter((n) => !Object.hasOwn(SHORTCUTS, n) && !ALL_AGENTS.includes(n as AgentId));
  if (unknown.length) throw new Error(`Unknown agent in AGENTS: ${unknown.join(', ')}. Known: ${[...Object.keys(SHORTCUTS), ...ALL_AGENTS].join(', ')}`);
  const listed = new Set(names.flatMap((n) => (Object.hasOwn(SHORTCUTS, n) ? SHORTCUTS[n] : [n as AgentId])));
  return ALL_AGENTS.filter((a) => listed.has(a));
}

export const AGENTS = parseAgents(env.agents);

/** What the instance's agents use, for the pages and integrations the UI shows. */
export const instanceUses = (agents = AGENTS): Use[] => [...new Set(agents.flatMap((a) => USES[a]))];

const forced = new Set<AgentId>();
/** Run now: the agent's next poll redoes its work, including items it already handled. */
export function forceAgent(id: AgentId): void {
  forced.add(id);
}
/** Whether this poll was forced by Run now; reading it clears it. */
export function takeForce(id: AgentId): boolean {
  return forced.delete(id);
}
/** Whether a Run now waits for the agent's next poll, without clearing it. */
export const isForced = (id: AgentId): boolean => forced.has(id);

/** Whether an agent can run now, and the first reason it can't. Re-evaluated on every poll. */
export function agentStatus(agent: AgentId): { on: boolean; reason?: string; paused?: boolean } {
  // Paused: enabled and configured, but its provider waits for a usage limit to reset.
  const off = (reason: string, paused?: boolean) => ({ on: false, reason, ...(paused && { paused }) });
  const cfg = read(`agents.${agent}`);
  if (!cfg.enabled) return off('Disabled');
  if (USES[agent].includes('github') && !getSecret(SECRETS.githubToken)) return off('GitHub token not set');
  if (agent === 'developer' || agent === 'pm') {
    const jira = jiraStatus();
    if (!jira.ready) return off(jira.reason!);
    if (!read('projects').items.some((p) => p.boardId)) return off('No project has a Jira board');
    const dev = read('agents.developer');
    const pm = read('agents.pm');
    // The hand-off swaps the label for the Developer's: the same label would send each card back to the Product Manager.
    const ready = dev.label.toLowerCase();
    if (agent === 'pm' && pm.label.toLowerCase() === ready) return off("The trigger label is the Developer's label");
    if (agent === 'pm' && pm.discoveryLabel.toLowerCase() === ready) return off("The discovery label is the Developer's label");
    const roles = agent === 'pm'
      ? ([['lead', pm.lead], ['reviewer', pm.reviewer], ['second reviewer', pm.secondReviewer]] as const)
      : ([['lead', dev.lead], ['reviewer', dev.reviewer], ['second reviewer', dev.secondReviewer]] as const);
    for (const [role, choice] of roles.filter(([, c]) => !('enabled' in c) || c.enabled)) {
      const p = routeStatus(choice.provider);
      if (!p.ready) return off(`${role}: ${p.reason}`, p.paused);
    }
    return { on: true };
  }
  if (agent === 'auditor') {
    const { categories } = read('agents.auditor');
    const on = AUDIT_CATEGORIES.filter((c) => categories[c].enabled);
    if (!on.length) return off('No audit category enabled');
    for (const c of on) {
      const p = routeStatus(categories[c].provider);
      if (!p.ready) return off(`${c}: ${p.reason}`, p.paused);
    }
    if (projectRepos().length === 0) return off('No project has repositories');
    return { on: true };
  }
  if (agent === 'sentinel') {
    const p = providerStatus(read('agents.sentinel').provider);
    if (!p.ready) return off(p.reason!, p.paused);
    if (!read('projects').items.some((pr) => pr.environment)) return off('No project has a test environment');
    // Without Jira the Sentinel still runs; confirmed bugs then wait in the inbox.
    return { on: true };
  }
  const p = routeStatus(read(`agents.${agent}`).provider);
  if (!p.ready) return off(p.reason!, p.paused);
  if ((agent === 'dependabot' || agent === 'documenter') && projectRepos().length === 0) return off('No project has repositories');
  return { on: true };
}
