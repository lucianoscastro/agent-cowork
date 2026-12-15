import { bool, choice, int, type ModelChoice, obj, registerAgentSection, type Shadow } from '../../core.ts';
import { AREAS } from './areas.ts';

/**
 * The legal agents' settings, one section per area (`agents.legal-<area>`): the model of each role and the limits.
 * The adversary and the reviewer default to another provider than the lead, so they do not agree by contagion.
 */

export type LegalSettings = Shadow & {
  enabled: boolean;
  /** Writes the thesis and the document. */
  lead: ModelChoice;
  /** Reads the client's documents and searches the acervo. */
  research: ModelChoice;
  adversary: ModelChoice;
  reviewer: ModelChoice;
  /** reviewCycles: how many times a draft goes back to the lead after the checks and the review. */
  limits: { reviewCycles: number; runMinutes: number };
  concurrency: number;
};

declare module '../../config.ts' {
  interface AgentSections {
    'agents.legal-tributario': LegalSettings;
    'agents.legal-civil': LegalSettings;
  }
}

const DEFAULTS: LegalSettings = {
  enabled: false,
  dryRun: true,
  lead: { provider: 'claude', model: 'opus' },
  research: { provider: 'claude', model: 'sonnet' },
  adversary: { provider: 'codex', model: '' },
  reviewer: { provider: 'codex', model: '' },
  limits: { reviewCycles: 2, runMinutes: 90 },
  concurrency: 1,
};

for (const { agent } of AREAS) {
  registerAgentSection<LegalSettings>(agent, {
    defaults: DEFAULTS,
    read: (saved, d) => ({
      ...d,
      ...saved,
      limits: { ...d.limits, ...saved.limits },
    }),
    validate: (o, key) => {
      const limits = obj(o.limits, `${key}.limits`);
      return {
        enabled: bool(o, 'enabled', key),
        lead: choice(o.lead, `${key}.lead`),
        research: choice(o.research, `${key}.research`),
        adversary: choice(o.adversary, `${key}.adversary`),
        reviewer: choice(o.reviewer, `${key}.reviewer`),
        limits: {
          reviewCycles: int(limits, 'reviewCycles', `${key}.limits`, 0, 5),
          runMinutes: int(limits, 'runMinutes', `${key}.limits`, 10, 600),
        },
        concurrency: int(o, 'concurrency', key, 1, 4),
      };
    },
  });
}
