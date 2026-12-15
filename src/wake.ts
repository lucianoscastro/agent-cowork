/**
 * How the platform and the agents nudge an agent's loop (scheduler.ts): Run now, and waking it before its next poll.
 * Kept apart from the scheduler so the agents can use it without importing the loop that imports them.
 */

const forced = new Set<string>();
/** Run now: the agent's next poll redoes its work, including items it already handled. */
export function forceAgent(id: string): void {
  forced.add(id);
}
/** Whether this poll was forced by Run now; reading it clears it. */
export function takeForce(id: string): boolean {
  return forced.delete(id);
}
/** Whether a Run now waits for the agent's next poll, without clearing it. */
export const isForced = (id: string): boolean => forced.has(id);

const wakers = new Map<string, () => void>();
const busy = new Set<string>();
// A wake that arrives mid-poll (e.g. right after a config change) must not be lost: poll again after.
const wakeRequested = new Set<string>();

/** Ends the current sleep of an agent's loop so it polls right away (or right after the current poll). */
export function wake(agent: string): void {
  if (busy.has(agent)) wakeRequested.add(agent);
  else wakers.get(agent)?.();
}

export const isPolling = (agent: string): boolean => busy.has(agent);

/** For the scheduler: marks a poll as running or done, and says whether a wake arrived meanwhile. */
export const startPoll = (agent: string) => void busy.add(agent);
export const endPoll = (agent: string): boolean => (busy.delete(agent), wakeRequested.delete(agent));
/** For the scheduler: what ends the agent's current sleep. */
export const setWaker = (agent: string, fn: () => void) => void wakers.set(agent, fn);
