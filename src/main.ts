import { mkdirSync } from 'node:fs';
import { startBackups } from './backup.ts';
import { onInbox, openDb } from './db.ts';
import { RUNTIME_HOSTS } from './config.ts';
import { startEgress } from './egress.ts';
import { assertBootstrap, env } from './env.ts';
import { applyGithubEnv } from './integrations/github.ts';
import { killLeftoversWhenIdle, prepareIsolation } from './isolation.ts';
import { prepareRuntimeHomes, startLimitRefresh } from './providers/index.ts';
import { AGENTS, ALL_AGENTS, manifest, modelsOnlyInstance, startAgents } from './registry.ts';
import { closeOrphanRuns } from './runs.ts';
import { startScheduler } from './scheduler.ts';
import { notifyInbox } from './notify.ts';
import { startServer } from './server.ts';
import { log } from './sh.ts';

assertBootstrap();
// A listed agent missing what it needs (its mounted folder) stops the start here, with the reason.
startAgents();
for (const dir of Object.values(env.paths)) mkdirSync(dir, { recursive: true });
prepareIsolation();
openDb(env.paths.db, env.secretKey);
onInbox(notifyInbox);
// A run of an agent the instance no longer lists is only closed.
closeOrphanRuns((agent, run) => (ALL_AGENTS.includes(agent) ? manifest(agent).onRestart?.(run) : undefined));
prepareRuntimeHomes();
applyGithubEnv();
await startEgress(modelsOnlyInstance() ? () => RUNTIME_HOSTS : undefined);
await startEgress(() => RUNTIME_HOSTS, 'models');
killLeftoversWhenIdle();
startServer();
startScheduler();
startBackups();
startLimitRefresh();
log(`agentCowork "${env.instanceName}" started with ${AGENTS.length ? `agents: ${AGENTS.join(', ')}` : 'no agents (list them in AGENTS, for example AGENTS=dev)'}`);
