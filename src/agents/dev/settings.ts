import {
  bool,
  choice,
  int,
  jiraLabel,
  type ModelChoice,
  obj,
  oneOf,
  registerAgentSection,
  type Reviewer,
  read,
  reviewer,
  setRepoDocsFolders,
  type Settings,
  type Shadow,
  str,
  strings,
  triggerLabel,
} from '../../core.ts';

/**
 * The software agents' settings: each one's section `agents.<id>`, with its defaults and validation. Registered with
 * the core when this family loads (any of its agents imports this file).
 */

/** What the auditor reviews; each category has its own skill, model and interval (auditor.ts). */
export const AUDIT_CATEGORIES = ['security', 'privacy', 'performance', 'reliability', 'tests', 'code-health', 'dependencies', 'accessibility'] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];
export type AuditCategorySettings = ModelChoice & { enabled: boolean; intervalDays: number };

declare module '../../config.ts' {
  interface AgentSections {
    'agents.approver': ModelChoice & Shadow & { enabled: boolean; concurrency: number };
    'agents.dependabot': ModelChoice & Shadow & {
      enabled: boolean;
      mergeMethod: 'squash' | 'merge' | 'rebase';
      cooldownDays: number;
      allowedUpdates: ('patch' | 'minor')[];
      concurrency: number;
      /** CI failing on an up-to-date PR: a Jira card for the Developer agent (type, labels, status to move it to). */
      failingCiCard: boolean;
      cardIssueType: string;
      cardLabels: string[];
      cardTransition: string;
    };
    // jiraIssueType: the type of the cards created from findings (Findings page).
    // Architecture and business-rule docs per repository, as a PR: every N days when the base branch moved.
    'agents.documenter': Shadow & ModelChoice & { enabled: boolean; intervalDays: number; concurrency: number; folder: string };
    'agents.auditor': Shadow & { enabled: boolean; concurrency: number; jiraIssueType: string; categories: Record<AuditCategory, AuditCategorySettings> };
    // Runs at `nightlyAt` (UTC, HH:MM) once a day per project with a test environment.
    'agents.sentinel': ModelChoice & Shadow & {
      enabled: boolean;
      nightlyAt: string;
      retries: number;
      maxInvestigations: number;
      /** Minutes for one exploration session. */
      exploreMinutes: number;
      /** Hours between explorations of a repository (only when its branch moved). */
      exploreEveryHours: number;
      bugIssueType: string;
    };
    // A card with `label` gets its spec documents (spec, design, ADRs, tasks) as Markdown attachments, then goes
    // to the Developer, straight away or once a person approves it on the card: the label is swapped for the Developer's.
    // A card with `discoveryLabel` gets a discovery and its prototypes instead, for people to approve; nothing is built.
    'agents.pm': Shadow & {
      enabled: boolean;
      label: string;
      discoveryLabel: string;
      lead: ModelChoice;
      // Independent reviewers of the documents, as in the Developer: none, one or both; with both, each must approve.
      reviewer: Reviewer;
      secondReviewer: Reviewer;
      // One Jira sub-task per task of tasks.md, moved by the Developer as it builds each one.
      subtasks: boolean;
      // A person approves the documents on the card (a comment "approved") before the card goes to the Developer.
      approval: boolean;
      limits: { specReview: number; runMinutes: number };
      concurrency: number;
    };
    'agents.developer': Shadow & {
      enabled: boolean;
      // The label of the cards it takes, within the shared jira.readyJql.
      label: string;
      doneTransition: string;
      // Where the card goes when its PRs are merged (the agent stops following them then).
      mergedTransition: string;
      draft: boolean;
      baseBranch: string;
      lead: ModelChoice;
      // The lead's model for the plan alone ('' = the lead's model): a stronger one where judgment matters most.
      planModel: string;
      coderModel: string;
      testerModel: string;
      // A Claude lead building a project with a React repository gets a headless browser that reaches only localhost.
      browserCheck: boolean;
      // Independent reviewers of the plan and the diff: none, one or both; with both, each must approve.
      reviewer: Reviewer;
      secondReviewer: Reviewer;
      // The QA check of the diff, beside the reviewers: each acceptance criterion and its proof, and the end-to-end tests.
      qa: Reviewer;
      // followUp: rounds on an open PR (red pipeline or new comments) without getting it green before a human is asked.
      // taskMinutes: added to runMinutes for each task of a spec built task by task.
      limits: { planReview: number; verify: number; diffReview: number; runMinutes: number; taskMinutes: number; followUp: number };
      concurrency: number;
    };
  }
}

type S = Settings;

const DEFAULTS = {
  'agents.approver': { enabled: false, dryRun: true, provider: 'claude', model: '', concurrency: 2 },
  'agents.dependabot': {
    enabled: false,
    dryRun: true,
    provider: 'claude',
    model: 'haiku',
    mergeMethod: 'squash',
    cooldownDays: 3,
    allowedUpdates: ['patch', 'minor'],
    concurrency: 1,
    // agent-ready matches the Developer's default trigger.
    failingCiCard: true,
    cardIssueType: 'Task',
    cardLabels: ['agent-ready'],
    cardTransition: '',
  },
  'agents.documenter': { enabled: false, dryRun: true, provider: 'claude', model: '', intervalDays: 7, concurrency: 1, folder: '.agents' },
  'agents.auditor': {
    enabled: false,
    dryRun: true,
    concurrency: 1,
    jiraIssueType: 'Task',
    categories: {
      security: { enabled: true, provider: 'claude', model: 'opus', intervalDays: 7 },
      privacy: { enabled: false, provider: 'claude', model: 'opus', intervalDays: 7 },
      performance: { enabled: false, provider: 'claude', model: 'sonnet', intervalDays: 14 },
      reliability: { enabled: false, provider: 'claude', model: 'sonnet', intervalDays: 14 },
      tests: { enabled: false, provider: 'claude', model: 'sonnet', intervalDays: 30 },
      'code-health': { enabled: false, provider: 'claude', model: 'sonnet', intervalDays: 30 },
      dependencies: { enabled: false, provider: 'claude', model: 'sonnet', intervalDays: 7 },
      accessibility: { enabled: false, provider: 'claude', model: 'sonnet', intervalDays: 30 },
    },
  },
  'agents.sentinel': {
    enabled: false,
    dryRun: true,
    provider: 'claude',
    model: 'sonnet',
    nightlyAt: '09:00',
    retries: 2,
    maxInvestigations: 5,
    exploreMinutes: 20,
    exploreEveryHours: 6,
    bugIssueType: 'Bug',
  },
  'agents.pm': {
    enabled: false,
    dryRun: true,
    label: 'agent-spec',
    discoveryLabel: 'agent-discovery',
    lead: { provider: 'claude', model: 'opus' },
    reviewer: { enabled: true, provider: 'codex', model: '' },
    secondReviewer: { enabled: false, provider: 'agy', model: '' },
    subtasks: true,
    approval: false,
    limits: { specReview: 2, runMinutes: 60 },
    concurrency: 1,
  },
  'agents.developer': {
    enabled: false,
    dryRun: true,
    label: 'agent-ready',
    doneTransition: '',
    mergedTransition: '',
    draft: true,
    baseBranch: '',
    lead: { provider: 'claude', model: 'opus' },
    planModel: '',
    coderModel: 'sonnet',
    testerModel: 'sonnet',
    browserCheck: true,
    reviewer: { enabled: true, provider: 'codex', model: '' },
    secondReviewer: { enabled: false, provider: 'agy', model: '' },
    qa: { enabled: true, provider: 'agy', model: '' },
    limits: { planReview: 2, verify: 3, diffReview: 3, runMinutes: 90, taskMinutes: 20, followUp: 3 },
    concurrency: 1,
  },
};

/** Validates a section sent by the UI; throws with a readable message when invalid. */
function validate(o: Record<string, unknown>, key: string): unknown {
  switch (key) {
    case 'agents.approver':
      return { enabled: bool(o, 'enabled', key), ...choice(o, key), concurrency: int(o, 'concurrency', key, 1, 8) };
    case 'agents.dependabot':
      return {
        enabled: bool(o, 'enabled', key),
        ...choice(o, key),
        mergeMethod: oneOf(o, 'mergeMethod', key, ['squash', 'merge', 'rebase'] as const),
        cooldownDays: int(o, 'cooldownDays', key, 0, 60),
        allowedUpdates: strings(o, 'allowedUpdates', key, /^(patch|minor)$/),
        concurrency: int(o, 'concurrency', key, 1, 4),
        failingCiCard: bool(o, 'failingCiCard', key),
        cardIssueType: str(o, 'cardIssueType', key, { required: true, max: 60 }),
        cardLabels: strings(o, 'cardLabels', key, /^[\w.-]{1,60}$/),
        cardTransition: str(o, 'cardTransition', key, { max: 100 }),
      };
    case 'agents.documenter': {
      const folder = str(o, 'folder', key, { required: true, max: 100 }).replace(/^\.\/|\/+$/g, '');
      // A folder inside the repository, never its root or a path that climbs out of it.
      if (!/^[\w.-]+(\/[\w.-]+)*$/.test(folder) || folder.split('/').some((part) => part === '..' || part === '.')) {
        throw new Error(`${key}.folder must be a folder inside the repository, e.g. .agents or docs/architecture`);
      }
      return { enabled: bool(o, 'enabled', key), ...choice(o, key), intervalDays: int(o, 'intervalDays', key, 1, 365), concurrency: int(o, 'concurrency', key, 1, 4), folder };
    }
    case 'agents.pm': {
      const limits = obj(o.limits, `${key}.limits`);
      const label = jiraLabel(o, key);
      const discoveryLabel = jiraLabel(o, key, 'discoveryLabel');
      // Jira matches labels whatever their case.
      if (discoveryLabel.toLowerCase() === label.toLowerCase()) throw new Error(`${key}.discoveryLabel must differ from ${key}.label`);
      return {
        enabled: bool(o, 'enabled', key),
        label,
        discoveryLabel,
        lead: choice(o.lead, `${key}.lead`),
        reviewer: reviewer(o.reviewer, `${key}.reviewer`),
        secondReviewer: reviewer(o.secondReviewer, `${key}.secondReviewer`),
        subtasks: bool(o, 'subtasks', key),
        approval: bool(o, 'approval', key),
        limits: { specReview: int(limits, 'specReview', `${key}.limits`, 0, 10), runMinutes: int(limits, 'runMinutes', `${key}.limits`, 5, 600) },
        concurrency: int(o, 'concurrency', key, 1, 4),
      };
    }
    case 'agents.auditor': {
      const categories = obj(o.categories, `${key}.categories`);
      return {
        enabled: bool(o, 'enabled', key),
        concurrency: int(o, 'concurrency', key, 1, 4),
        jiraIssueType: str(o, 'jiraIssueType', key, { required: true, max: 60 }),
        categories: Object.fromEntries(
          AUDIT_CATEGORIES.map((cat) => {
            const where = `${key}.categories.${cat}`;
            const c = obj(categories[cat], where);
            return [cat, { enabled: bool(c, 'enabled', where), ...choice(c, where), intervalDays: int(c, 'intervalDays', where, 1, 365) }];
          }),
        ),
      };
    }
    case 'agents.sentinel': {
      const nightlyAt = str(o, 'nightlyAt', key, { required: true, max: 5 });
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(nightlyAt)) throw new Error(`${key}.nightlyAt must be HH:MM (UTC)`);
      if (choice(o, key).provider !== 'claude') throw new Error(`${key}: the browser tools need Claude Code as the provider`);
      return {
        enabled: bool(o, 'enabled', key),
        ...choice(o, key),
        nightlyAt,
        retries: int(o, 'retries', key, 0, 5),
        maxInvestigations: int(o, 'maxInvestigations', key, 0, 30),
        exploreMinutes: int(o, 'exploreMinutes', key, 5, 120),
        exploreEveryHours: int(o, 'exploreEveryHours', key, 1, 168),
        bugIssueType: str(o, 'bugIssueType', key, { required: true, max: 60 }),
      };
    }
    case 'agents.developer': {
      const limits = obj(o.limits, `${key}.limits`);
      return {
        enabled: bool(o, 'enabled', key),
        label: jiraLabel(o, key),
        doneTransition: str(o, 'doneTransition', key, { max: 100 }),
        mergedTransition: str(o, 'mergedTransition', key, { max: 100 }),
        draft: bool(o, 'draft', key),
        baseBranch: str(o, 'baseBranch', key, { max: 200 }),
        lead: choice(o.lead, `${key}.lead`),
        planModel: str(o, 'planModel', key, { max: 200 }),
        coderModel: str(o, 'coderModel', key, { max: 200 }),
        testerModel: str(o, 'testerModel', key, { max: 200 }),
        browserCheck: bool(o, 'browserCheck', key),
        reviewer: reviewer(o.reviewer, `${key}.reviewer`),
        secondReviewer: reviewer(o.secondReviewer, `${key}.secondReviewer`),
        qa: reviewer(o.qa, `${key}.qa`),
        limits: {
          planReview: int(limits, 'planReview', `${key}.limits`, 0, 10),
          verify: int(limits, 'verify', `${key}.limits`, 1, 10),
          diffReview: int(limits, 'diffReview', `${key}.limits`, 0, 10),
          runMinutes: int(limits, 'runMinutes', `${key}.limits`, 5, 600),
          taskMinutes: int(limits, 'taskMinutes', `${key}.limits`, 0, 120),
          followUp: int(limits, 'followUp', `${key}.limits`, 1, 10),
        },
        concurrency: int(o, 'concurrency', key, 1, 4),
      };
    }
  }
  throw new Error(`Unknown settings section "${key}"`);
}

type Ids = 'approver' | 'dependabot' | 'documenter' | 'auditor' | 'sentinel' | 'pm' | 'developer';
const section = <I extends Ids>(id: I, read?: (saved: Partial<S[`agents.${I}`]>, d: S[`agents.${I}`]) => S[`agents.${I}`]) =>
  registerAgentSection(id, { defaults: DEFAULTS[`agents.${id}`] as S[`agents.${I}`], read, validate: (o, key) => validate(o, key) as never });

section('approver');
section('dependabot');
section('documenter');
// Categories added in later versions get their defaults in sections saved before them.
section('auditor', (saved, d) => ({
  ...d,
  ...saved,
  categories: Object.fromEntries(AUDIT_CATEGORIES.map((cat) => [cat, { ...d.categories[cat], ...saved.categories?.[cat] }])) as S['agents.auditor']['categories'],
}));
section('sentinel');
// Limits and reviewers added in later versions get their defaults in sections saved before them.
section('pm', (saved, d) => ({
  ...d,
  ...saved,
  limits: { ...d.limits, ...saved.limits },
  reviewer: { ...d.reviewer, ...saved.reviewer },
  secondReviewer: { ...d.secondReviewer, ...saved.secondReviewer },
}));
section('developer', (saved, d) => ({
  ...d,
  ...saved,
  // Saved before the shared JQL: the label of its own trigger JQL.
  label: saved.label ?? triggerLabel((saved as { triggerJql?: string }).triggerJql ?? '') ?? d.label,
  limits: { ...d.limits, ...saved.limits },
  reviewer: { ...d.reviewer, ...saved.reviewer },
  secondReviewer: { ...d.secondReviewer, ...saved.secondReviewer },
  // Saved before the QA check: it stays off until someone turns it on, so an upgrade does not add calls on its own.
  qa: saved.qa ?? { ...d.qa, enabled: !Object.keys(saved).length },
}));

// The Documenter's folder is one of the docs folders every prompt lists from a checkout (brain.ts).
setRepoDocsFolders(() => [read('agents.documenter').folder]);
