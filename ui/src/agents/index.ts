import { DEV_AGENTS } from './dev';
import { LEGAL_AGENTS } from './legal';
import type { AgentUi } from './form';

/** Where agent families plug into the UI: each agent's name, texts and settings form. */
export const AGENT_UI: Record<string, AgentUi> = { ...DEV_AGENTS, ...LEGAL_AGENTS };
export const AGENT_NAMES: Record<string, string> = Object.fromEntries(Object.entries(AGENT_UI).map(([id, a]) => [id, a.name]));
