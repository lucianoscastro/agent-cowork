import type { AgentFamily } from '../registry.ts';
import { DEV } from './dev/index.ts';
import { LEGAL } from './legal/index.ts';

/** Where agent families plug into the platform: the core reads its agents from this list and nowhere else. */
export const FAMILIES: AgentFamily[] = [DEV, LEGAL];
