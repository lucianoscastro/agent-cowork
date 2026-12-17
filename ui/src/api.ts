export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const CHANGED = 'agentcowork:changed';

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      // Required by the server on every write (CSRF protection).
      ...(method !== 'GET' ? { 'x-agentcowork': '1' } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 401 && path !== '/login') onUnauthorized();
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string })?.error ?? String(data));
  // A write may change what the shell shows (the Work count, the live bar): it refreshes on this event.
  if (method !== 'GET') window.dispatchEvent(new Event(CHANGED));
  return data as T;
}

/** An agent's id; each family lists its own (agents/). */
export type AgentId = string;
/** What the instance's agents use: the integrations and pages the UI shows. */
export type Use = 'github' | 'jira' | 'projects' | 'findings' | 'brain' | 'cases';
export type AuditCategory = 'security' | 'privacy' | 'performance' | 'reliability' | 'tests' | 'code-health' | 'dependencies' | 'accessibility';
export const AUDIT_CATEGORIES: { id: AuditCategory; name: string; skill: string; scope: string }[] = [
  { id: 'security', name: 'Security', skill: 'check-pre-deploy', scope: 'Tenant isolation, authorization, IDOR, secrets, injection, XSS, uploads (20 checks)' },
  { id: 'privacy', name: 'Privacy', skill: 'check-privacy', scope: 'Personal data under LGPD/GDPR: logs, masking, retention, data subject rights, sharing' },
  { id: 'performance', name: 'Performance', skill: 'check-performance', scope: 'N+1 and unbounded queries, serial calls, blocking work, caching, bundle size, re-renders' },
  { id: 'reliability', name: 'Reliability', skill: 'check-reliability', scope: 'Swallowed errors, timeouts, idempotency, transactions, health checks, shutdown' },
  { id: 'tests', name: 'Test gaps', skill: 'check-test-gaps', scope: 'Critical rules without tests, tests that cannot fail, flaky and skipped tests' },
  { id: 'code-health', name: 'Code health', skill: 'check-code-health', scope: 'Duplicated rules, dead code, oversized code, layering violations, cycles' },
  { id: 'dependencies', name: 'Dependencies', skill: 'check-dependencies', scope: 'Vulnerable, end-of-life and outdated packages, licenses, lockfiles (runs the package managers)' },
  { id: 'accessibility', name: 'Accessibility', skill: 'check-accessibility', scope: 'WCAG 2.2 AA on React repositories: labels, keyboard, focus, dialogs, contrast' },
];
export type ProviderId = 'claude' | 'codex' | 'agy';
export type ModelChoice = { provider: ProviderId; model: string };

export type Run = {
  id: number;
  agent: AgentId;
  item: string;
  url: string | null;
  title: string | null;
  status: 'running' | 'done' | 'failed' | 'parked' | 'waiting' | 'killed';
  stage: string | null;
  dry_run: number;
  started_at: string;
  ended_at: string | null;
  summary: string | null;
  error: string | null;
  /** All tokens of the run's model calls (fresh input, cache and output). */
  tokens?: number;
  /** Claude's estimate at API prices; 0 when no runtime reported one. */
};
export type RunDetail = Run & { events: { at: string; kind: string; message: string; data: unknown }[] };

export type Overview = {
  instance: string;
  /** Agents out of dry run: they write to GitHub and Jira. */
  live: AgentId[];
  /** Only the agents this instance has (AGENTS in the compose file). */
  agents: { id: AgentId; on: boolean; reason?: string; paused?: boolean; polling: boolean; lastPoll: string | null; lastError: { at: string; message: string } | null }[];
  uses: Use[];
  running: Run[];
  recent: Run[];
  inbox: number;
  following: number;
};

export type Stack = 'node' | 'react' | 'dotnet';
export const STACK_NAMES: Record<Stack, string> = { node: 'Node.js', react: 'React', dotnet: '.NET' };
export type SuiteSetup = {
  framework: 'playwright' | 'cucumber' | 'cypress';
  workdir: string;
  setupCommands: string[];
  runCommand: string;
  isolateArgs: string;
  reportFormat: 'playwright-json' | 'cucumber-json' | 'junit';
  reportArgs: string;
  reportEnv: string[];
  urlVars: string[];
  secretVars: string[];
};
export type ResolvedSuite = SuiteSetup & { repo: string; branch: string };
export type RepoEnvironment = { baseUrl: string; branch?: string; e2e: boolean; explore: boolean };
export type TestEnvironment = { repos: Record<string, RepoEnvironment> };
export type DbEngine = 'sqlserver' | 'postgres' | 'mongodb';
/** A database the agents may use, field by field; its password is a separate secret. */
export type ProjectDatabase = {
  name: string;
  access: 'read' | 'write';
  description: string;
  engine: DbEngine;
  host: string;
  port?: number;
  database: string;
  user: string;
  options?: string;
  srv?: boolean;
};

export type Project = {
  name: string;
  boardId?: string;
  baseBranch?: string;
  repos: Record<string, { repo: string; stack: Stack; verify?: string[] }>;
  environment?: TestEnvironment;
  databases?: ProjectDatabase[];
};

/** Each agent goes live on its own; in dry run it writes nothing to GitHub or Jira. */
type Shadow = { dryRun: boolean };

export type NotifyEvent = 'inbox' | 'pr' | 'limit' | 'merged';
export const NOTIFY_EVENTS: { id: NotifyEvent; label: string }[] = [
  { id: 'inbox', label: 'Something needs a person (Inbox)' },
  { id: 'pr', label: 'An agent opened or updated pull requests (Developer, Documenter)' },
  { id: 'limit', label: 'A provider paused at its usage limit' },
  { id: 'merged', label: 'Dependabot merged a pull request' },
];

/** What the core reads of every agent's section, whatever its family. */
export type AgentSwitches = { enabled: boolean; dryRun: boolean };

export type Sections = {
  general: { language: 'en-US' | 'pt-BR' | 'es-ES'; pollSeconds: number; fallback: boolean; runTokens: number; allowedHosts: string[] };
  github: { gitName: string; gitEmail: string };
  /** readyJql: the cards any agent may take from a board; each agent adds its own label. */
  jira: { url: string; email: string; readyJql: string; startTransition: string; blockedTransition: string; reviewTransition: string; readyTransition: string; assign: boolean; worklog: boolean };
  notifications: { uiUrl: string; events: Record<NotifyEvent, boolean> };
  'providers.claude': { authMethod: 'api-key' | 'account'; defaultModel: string };
  'providers.codex': { authMethod: 'api-key' | 'account'; defaultModel: string };
  'providers.agy': { authMethod: 'api-key' | 'account'; defaultModel: string };
  'agents.approver': Shadow & ModelChoice & { enabled: boolean; concurrency: number };
  'agents.dependabot': Shadow & ModelChoice & {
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
  'agents.documenter': Shadow & ModelChoice & { enabled: boolean; intervalDays: number; concurrency: number; folder: string };
  'agents.auditor': Shadow & { enabled: boolean; concurrency: number; jiraIssueType: string; categories: Record<AuditCategory, ModelChoice & { enabled: boolean; intervalDays: number }> };
  'agents.sentinel': Shadow & ModelChoice & {
    enabled: boolean;
    nightlyAt: string;
    retries: number;
    maxInvestigations: number;
    exploreMinutes: number;
    exploreEveryHours: number;
    bugIssueType: string;
  };
  /**
   * A card with `label` gets its spec documents as attachments, then goes to the Developer (after a person approves them,
   * with `approval`); one with `discoveryLabel` gets a discovery for a person to approve, and nothing is built from it.
   */
  'agents.pm': Shadow & {
    enabled: boolean;
    label: string;
    discoveryLabel: string;
    lead: ModelChoice;
    reviewer: ModelChoice & { enabled: boolean };
    secondReviewer: ModelChoice & { enabled: boolean };
    subtasks: boolean;
    approval: boolean;
    limits: { specReview: number; runMinutes: number };
    concurrency: number;
  };
  'agents.developer': Shadow & {
    enabled: boolean;
    label: string;
    doneTransition: string;
    mergedTransition: string;
    draft: boolean;
    baseBranch: string;
    lead: ModelChoice;
    planModel: string;
    coderModel: string;
    testerModel: string;
    browserCheck: boolean;
    reviewer: ModelChoice & { enabled: boolean };
    secondReviewer: ModelChoice & { enabled: boolean };
    qa: ModelChoice & { enabled: boolean };
    limits: { planReview: number; verify: number; diffReview: number; runMinutes: number; taskMinutes: number; followUp: number };
    concurrency: number;
  };
  'agents.legal-tributario': LegalSettings;
  'agents.legal-civil': LegalSettings;
  projects: { items: Project[] };
  stacks: Record<Stack, string[]>;
} & { [section: `agents.${string}`]: AgentSwitches };

/** A legal agent's settings: the model of each role and the limits of a case. */
export type LegalSettings = Shadow & {
  enabled: boolean;
  lead: ModelChoice;
  research: ModelChoice;
  adversary: ModelChoice;
  reviewer: ModelChoice;
  limits: { reviewCycles: number; runMinutes: number };
  concurrency: number;
};

export type CaseState = 'queued' | 'running' | 'thesis' | 'approved' | 'delivered' | 'rejected' | 'failed';
export type CaseSummary = { agent: AgentId; id: string; kind: string; title: string; state: CaseState; dryRun: boolean; createdBy: string; createdAt: string; updatedAt: string };
export type CaseBriefing = { client: string; question: string; facts: string; goal: string; deadline: string; restrictions: string };
export type LegalAgentInfo = {
  id: AgentId;
  name: string;
  kinds: { id: string; name: string }[];
  template: boolean;
  enabled: boolean;
  acervo: { generatedAt: string; catalogHash: string; norms: number } | null;
};
export type CitationCheck = {
  citations: { status: 'confirmed' | 'article-not-found' | 'quote-not-found' | 'outside-acervo' | 'unattributed'; norm?: string; articles: string[]; quote?: string; line: number; detail?: string }[];
  counts: Record<string, number>;
  passRate: number;
};
export type CaseDetail = CaseSummary & {
  briefing: CaseBriefing;
  documents: string[];
  decision?: { action: 'approve' | 'reject'; by: string; at: string; note: string; edited: boolean };
  acervo?: { generatedAt: string; catalogHash: string };
  error?: string;
  runs: number[];
  stages: Record<string, string | null>;
  reviews: { findings: { severity: 'blocking' | 'minor'; text: string }[]; summary: string }[];
  check: CitationCheck | null;
  docx: boolean;
};

export type SettingsResponse = {
  sections: Sections;
  secrets: Record<string, boolean>;
  /** By project, then repository: the names of its stored test variables. */
  testVars: Record<string, Record<string, string[]>>;
  /** By project, then database name: whether its password is stored. */
  databases: Record<string, Record<string, boolean>>;
  providers: Record<ProviderId, { ready: boolean; reason?: string; authMethod: string; account?: AccountInfo }>;
  agents: Partial<Record<AgentId, { on: boolean; reason?: string; paused?: boolean }>>;
  uses: Use[];
  assets: {
    instructions: { source: string; path: string };
    skills: { source: string; path: string };
    files: AssetFile[];
  };
  /** Why agents share the platform's user, why the firewall is off (null: they are not), and hosts refused lately. */
  isolation: { userOff: string | null; firewallOff: string | null; blocked: HostCount[]; reached: HostCount[]; modelsOnly: boolean };
};

/** A host the network proxy refused or let through, how often, and when last. */
export type HostCount = { host: string; count: number; at: string };

export type AssetFile = { name: string; group: 'instructions' | 'prompts' | 'skills'; source: string };

export type AccountInfo = { email?: string; name?: string; plan?: string; organization?: string; untilLabel?: string; since?: string; until?: string; keyHint?: string; note?: string };

export type LoginState = {
  provider: ProviderId;
  status: 'starting' | 'paste-code' | 'finishing' | 'done' | 'failed';
  url?: string;
  paste?: 'code' | 'callback-url';
  message?: string;
};

export type InboxItem = {
  key: string;
  agent: AgentId;
  dryRun: boolean;
  status: 'waiting' | 'human' | 'watching' | 'failed';
  attempts: number;
  data: Record<string, unknown>;
  updatedAt: string;
};

export const saveSection = <K extends keyof Sections>(key: K, value: Sections[K]) =>
  api<Sections[K]>(`/settings/${key}`, { method: 'PUT', body: value });
export const setSecret = (name: string, value: string) => api(`/secrets/${name}`, { method: 'PUT', body: { value } });
export const clearSecret = (name: string) => api(`/secrets/${name}`, { method: 'DELETE' });
