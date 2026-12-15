import type { AgentFamily, AgentManifest } from '../../core.ts';
import './settings.ts';
import { acervoDir, loadAcervo } from './acervo.ts';
import { AREAS } from './areas.ts';
import { legalBlocked, pollLegal, restartCase } from './flow.ts';
import { legalRoutes } from './routes.ts';

/** The legal agents (docs/legal.md): one per area of law, each needing its acervo mounted. */
const manifests: AgentManifest[] = AREAS.map((area) => ({
  id: area.agent,
  name: area.name,
  uses: ['cases'],
  modelsOnly: true,
  poll: () => pollLegal(area.agent),
  blocked: () => legalBlocked(area.agent),
  assertReady: () => {
    try {
      loadAcervo(acervoDir(area.id));
    } catch (err) {
      throw new Error(`${area.agent} needs its acervo: ${(err as Error).message}`);
    }
  },
  // Run now only wakes it: a case is never redone from scratch.
  runNowForces: false,
  // A failed or stopped case resumes from its last saved stage.
  resumes: (item) => item.status === 'failed' || String(item.data.reason ?? '').startsWith('Stopped'),
  onRestart: (run) => restartCase(area.agent, run.item),
}));

export const LEGAL: AgentFamily = {
  manifests,
  shortcuts: { legal: AREAS.map((a) => a.agent) },
  routes: legalRoutes,
};
