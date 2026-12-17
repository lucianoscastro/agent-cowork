import { type AgentFamily, type AgentManifest, Items, jira, projectRepos, providerStatus, read, routeStatus } from '../../core.ts';
import { pollApprover } from './approver.ts';
import { pollAuditor } from './auditor.ts';
import { pollDependabot } from './dependabot.ts';
import { pollDeveloper } from './developer.ts';
import { pollDocumenter } from './documenter.ts';
import { pollPm } from './pm.ts';
import { devRoutes } from './routes.ts';
import { pollSentinel } from './sentinel.ts';
import { AUDIT_CATEGORIES } from './settings.ts';

/** The software agents: they work on a project's repositories, through GitHub and Jira. */

const noRepos = () => (projectRepos().length === 0 ? { reason: 'No project has repositories' } : undefined);
const routeOf = (provider: Parameters<typeof routeStatus>[0]) => {
  const p = routeStatus(provider);
  return p.ready ? undefined : { reason: p.reason!, paused: p.paused };
};

/** The Developer and the Product Manager take cards from a project's board, with a lead and up to two reviewers. */
function boardAgent(agent: 'developer' | 'pm') {
  const j = jira.jiraStatus();
  if (!j.ready) return { reason: j.reason! };
  if (!read('projects').items.some((p) => p.boardId)) return { reason: 'No project has a Jira board' };
  const dev = read('agents.developer');
  const pm = read('agents.pm');
  // The hand-off swaps the label for the Developer's: the same label would send each card back to the Product Manager.
  const ready = dev.label.toLowerCase();
  if (agent === 'pm' && pm.label.toLowerCase() === ready) return { reason: "The trigger label is the Developer's label" };
  if (agent === 'pm' && pm.discoveryLabel.toLowerCase() === ready) return { reason: "The discovery label is the Developer's label" };
  const cfg = agent === 'pm' ? pm : dev;
  const roles = [['lead', cfg.lead], ['reviewer', cfg.reviewer], ['second reviewer', cfg.secondReviewer], ...(agent === 'pm' ? [] : [['QA', dev.qa] as const])] as const;
  for (const [role, choice] of roles.filter(([, c]) => !('enabled' in c) || c.enabled)) {
    const p = routeStatus(choice.provider);
    if (!p.ready) return { reason: `${role}: ${p.reason}`, paused: p.paused };
  }
  return undefined;
}

/** A card waiting for an answer, or one that failed, runs again: forgetting it would drop it, as its Jira status no longer matches the trigger. */
const cardResumes = (item: { data: Record<string, unknown> }) => Boolean(item.data.project);

const manifests: AgentManifest[] = [
  {
    id: 'approver',
    name: 'Approver',
    uses: ['github'],
    poll: pollApprover,
    blocked: () => routeOf(read('agents.approver').provider),
  },
  {
    id: 'dependabot',
    name: 'Dependabot',
    // Its failing-CI card goes to Jira, for the Developer.
    uses: ['github', 'projects', 'jira'],
    poll: pollDependabot,
    blocked: () => routeOf(read('agents.dependabot').provider) ?? noRepos(),
    jira: () => {
      const d = read('agents.dependabot');
      return { statuses: [['Dependabot · CI card moves to', d.cardTransition]], types: [['Dependabot · CI card type', d.cardIssueType]] };
    },
  },
  {
    id: 'pm',
    name: 'Product Manager',
    uses: ['github', 'jira', 'projects', 'brain'],
    poll: pollPm,
    blocked: () => boardAgent('pm'),
    resumes: cardResumes,
  },
  {
    id: 'developer',
    name: 'Developer',
    uses: ['github', 'jira', 'projects', 'brain'],
    poll: pollDeveloper,
    blocked: () => boardAgent('developer'),
    // Redoing a card would open a second branch and PR for it, so Run now only makes it look for cards now.
    runNowForces: false,
    resumes: cardResumes,
    // Its Jira status already moved on (In Progress), so the trigger would never pick it again: back in the queue.
    onRestart: (run) => {
      if (!run.title) return;
      const items = new Items('developer', run.dryRun);
      // A PR follow-up's card stays "watching": its next poll attends the PR again on its own.
      const prior = items.get(run.item);
      if (prior?.status === 'watching') return;
      // A critical plan a person approved stays approved: the build resumes without asking again.
      items.wait(run.item, { project: run.title, reason: 'interrupted by a restart', waitingSince: new Date().toISOString(), resume: true, planApproval: prior?.data.planApproval });
    },
    jira: () => {
      const d = read('agents.developer');
      return { trigger: d.label, statuses: [['Developer · PRs open', d.doneTransition], ['Developer · PRs merged', d.mergedTransition]], types: [] };
    },
    cardOutcomes: true,
  },
  {
    id: 'auditor',
    name: 'Auditor',
    uses: ['github', 'projects', 'findings', 'jira'],
    poll: pollAuditor,
    blocked: () => {
      const { categories } = read('agents.auditor');
      const on = AUDIT_CATEGORIES.filter((c) => categories[c].enabled);
      if (!on.length) return { reason: 'No audit category enabled' };
      for (const c of on) {
        const p = routeStatus(categories[c].provider);
        if (!p.ready) return { reason: `${c}: ${p.reason}`, paused: p.paused };
      }
      return noRepos();
    },
    jira: () => ({ statuses: [], types: [['Auditor · issue type', read('agents.auditor').jiraIssueType]] }),
  },
  {
    id: 'sentinel',
    name: 'Sentinel',
    uses: ['github', 'projects', 'findings', 'jira'],
    poll: pollSentinel,
    blocked: () => {
      const p = providerStatus(read('agents.sentinel').provider);
      if (!p.ready) return { reason: p.reason!, paused: p.paused };
      // Without Jira the Sentinel still runs; confirmed bugs then wait in the inbox.
      return read('projects').items.some((pr) => pr.environment) ? undefined : { reason: 'No project has a test environment' };
    },
    jira: () => ({ statuses: [], types: [['Sentinel · bug type', read('agents.sentinel').bugIssueType]] }),
  },
  {
    id: 'documenter',
    name: 'Documenter',
    uses: ['github', 'projects'],
    poll: pollDocumenter,
    blocked: () => routeOf(read('agents.documenter').provider) ?? noRepos(),
  },
];

export const DEV: AgentFamily = { manifests, shortcuts: { dev: manifests.map((m) => m.id) }, routes: devRoutes };
