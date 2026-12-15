import { type AgentId, read } from './config.ts';
import { applyGithubEnv } from './integrations/github.ts';
import { AGENTS, agentStatus, manifest } from './registry.ts';
import { log } from './sh.ts';
import { endPoll, forceAgent, isForced, setWaker, startPoll } from './wake.ts';

export { isPolling, wake } from './wake.ts';

export const lastPoll: Partial<Record<AgentId, string>> = {};
/** The last poll failure per agent (cleared by a successful poll), shown on the overview. */
export const lastError: Partial<Record<AgentId, { at: string; message: string }>> = {};

/** One independent loop per agent: a long card never delays a review. Config is re-read every cycle. */
// ponytail: polling, not webhooks; a new item waits up to one interval plus the current batch.
export function startScheduler(): void {
  for (const agent of AGENTS) void loop(agent);
}

async function loop(agent: AgentId): Promise<never> {
  for (;;) {
    let again = false;
    const status = agentStatus(agent);
    if (status.on) {
      startPoll(agent);
      applyGithubEnv();
      // The poll takes the Run now request; if it fails (GitHub or Jira down), the next poll gets it back.
      const forced = isForced(agent);
      try {
        await manifest(agent).poll();
        delete lastError[agent];
      } catch (err) {
        if (forced) forceAgent(agent);
        lastError[agent] = { at: new Date().toISOString(), message: (err as Error).message.slice(0, 500) };
        log(`${agent} poll failed:`, (err as Error).message);
      }
      again = endPoll(agent);
      lastPoll[agent] = new Date().toISOString();
    }
    if (again) continue;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, read('general').pollSeconds * 1000);
      setWaker(agent, () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
