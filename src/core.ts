/**
 * The platform's public entry: everything an agent family (agents/<family>/) may use of the core, and nothing else.
 * A test fails when an agent imports a core module directly, so this list is the API a family is written against.
 */
export { brainContext, CREDENTIAL_HINTS, CREDENTIAL_SHAPES, learning, setRepoDocsFolders } from './brain.ts';
export {
  agentSettings,
  bool,
  choice,
  envSecretName,
  hostOf,
  int,
  jiraLabel,
  type ModelChoice,
  type Obj,
  obj,
  oneOf,
  outputLanguage,
  parseTestVars,
  type Project,
  projectOf,
  type ProjectRepo,
  projectRepos,
  type ProviderId,
  PROVIDERS,
  read,
  registerAgentSection,
  type RepoEnvironment,
  repoFolder,
  type Reviewer,
  reviewer,
  RUNTIME_HOSTS,
  type Settings,
  type Shadow,
  str,
  strings,
  triggerLabel,
  verifyCommands,
} from './config.ts';
export { databasesPrompt, grantDatabases, type ToolServer } from './databases.ts';
export { audit, getSecret, type Item, Items, MAX_ATTEMPTS, openDb, sql } from './db.ts';
export { startEgress } from './egress.ts';
export { assertBootstrap, env } from './env.ts';
export { type Ctx, HttpError, projectRepo, requiredText, route, savedProject } from './http.ts';
export { actionsLinks, applyGithubEnv, failedLogTail, gh, ghJson, PEOPLE } from './integrations/github.ts';
export * as jira from './integrations/jira.ts';
export { BOT_MARK } from './integrations/jira.ts';
export { agentDir, NO_FOLLOW, prepareIsolation, readAgentFile, runAgent, spawnAgent } from './isolation.ts';
export { notify } from './notify.ts';
export { playwrightConfig } from './providers/browser.ts';
export { noFallback, prepareRuntimeHomes, providerStatus, routeStatus, runProvider, type Subagent, TOOL_RUNTIMES, toolsStatus } from './providers/index.ts';
export { getRun, listRuns, type Run, type RunEnd, withRun } from './runs.ts';
export { checkout, type Checkout, fetchBranches, forEachLimit, log, maskSecrets, pushBranch, REDACTED, removeCheckout, renderPrompt, run, untrusted, withLock } from './sh.ts';
export { runsUsage } from './usage.ts';
export { takeForce, wake } from './wake.ts';
// Last: the registry loads the families, whose modules use everything above as they load.
export { type AgentFamily, type AgentManifest, AGENTS, agentStatus, type Use } from './registry.ts';
