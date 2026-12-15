import { AGENT_NAMES, AGENT_UI } from '../agents';
import { type AgentId, api, type Overview, type Run, saveSection, type SettingsResponse } from '../api';
import { Badge, Button, Card, Embedded, Empty, Loading, Message, needsAttention, reasonText, RunStatus, Tabs, Time, Toggle, useAction, useFetch } from '../ui';
import { useT } from '../i18n';
import { Assets } from './Assets';

const DRY_RUN_NOTE =
  'In dry run an agent does all the work (models, verification) but writes nothing to GitHub or Jira; take agents live one at a time. Dry runs keep their own history, so going live does not skip real work.';

/** The team: each agent with its state; each card opens the agent. */
export function TeamPage() {
  const t = useT();
  const { data, error, reload } = useFetch<Overview>('/overview', 5000);
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <>
      <h1>{t('Agents')}</h1>
      <p className="lead">
        {t('An agent runs only when it is enabled and everything it needs is configured.')} {t(DRY_RUN_NOTE)}
      </p>
      {!data.agents.length && <Empty>List the agents of this instance in AGENTS, in the compose file (for example AGENTS=dev).</Empty>}
      <div className="agents-grid">
        {/* The ones that need attention first; sort is stable, so the rest keep their order. */}
        {[...data.agents].sort((x, y) => Number(needsAttention(y)) - Number(needsAttention(x))).map((a) => (
          <a key={a.id} href={`#/agents/${a.id}`} className="card agent-card">
            <h2>
              {AGENT_NAMES[a.id]}
              <span className="row tight">
                {a.polling && <Badge tone="info">working</Badge>}
                <StateBadge a={a} />
                {data.live.includes(a.id) ? <Badge tone="warn">live</Badge> : <Badge tone="muted">dry run</Badge>}
              </span>
            </h2>
            <p className="what">{t(AGENT_UI[a.id]?.summary ?? '')}</p>
            {!a.on && a.reason !== 'Disabled' && <p className="why">{reasonText(t, a.reason)}</p>}
            {a.on && a.lastError && <p className="why">{t('Last poll failed: {error}', { error: a.lastError.message })}</p>}
            <p className="when">
              {t('Last poll')} <Time iso={a.lastPoll} />
            </p>
          </a>
        ))}
      </div>
    </>
  );
}

/** What the agent did lately and what it waits on: its state, its last runs, its inbox. */
function AgentOverview({ id, overview, reload, settings, reloadSettings }: { id: AgentId; overview: Overview; reload: () => Promise<void>; settings: SettingsResponse; reloadSettings: () => Promise<void> }) {
  const t = useT();
  const a = overview.agents.find((x) => x.id === id)!;
  const runNow = useAction();
  const switches = useAction();
  const key = `agents.${id}` as const;
  const section = settings.sections[key];
  // On and dry run live here, where the state is read: saved at once, going live asks first.
  const change = (patch: { enabled?: boolean; dryRun?: boolean }) => {
    // Confirm whenever the change makes it write for real: dry run off while on, or on while dry run is off.
    const next = { ...section, ...patch };
    const goesLive = next.enabled && !next.dryRun && !(section.enabled && !section.dryRun);
    if (goesLive && !window.confirm(t('Take {agent} live? It will write to {where} as the configured users.', { agent: AGENT_NAMES[id], where: AGENT_UI[id].writesTo ?? 'the outside' }))) return;
    void switches.run(async () => {
      await saveSection(key, { ...section, ...patch } as typeof section);
      await Promise.all([reload(), reloadSettings()]);
    }, 'Saved');
  };
  const { data: runs } = useFetch<Run[]>(`/runs?agent=${id}&limit=10`, 10_000);
  const { data: inbox } = useFetch<{ agent: AgentId }[]>('/inbox', 30_000);
  const waiting = inbox?.filter((i) => i.agent === id).length ?? 0;
  return (
    <>
      <Card title="State">
        <dl className="facts">
          <dt>{t('Status')}</dt>
          <dd>
            <StateBadge a={a} /> {!a.on && a.reason !== 'Disabled' && <span className="reason inline">{reasonText(t, a.reason)}</span>}
          </dd>
          <dt>{t('Switches')}</dt>
          <dd className="row tight">
            <Toggle checked={section.enabled} disabled={switches.busy} onChange={(enabled) => change({ enabled })} label="Enabled" />
            <Toggle checked={section.dryRun} disabled={switches.busy} onChange={(dryRun) => change({ dryRun })} label="Dry run (writes nothing to GitHub or Jira)" />
            <Message message={switches.message} />
          </dd>
          <dt>{t('Last poll')}</dt>
          <dd>
            <Time iso={a.lastPoll} />
            {a.polling && <> · <Badge tone="info">working</Badge></>}
          </dd>
          {a.lastError && (
            <>
              <dt>{t('Last poll failed')}</dt>
              <dd className="message bad pre">
                <Time iso={a.lastError.at} />: {a.lastError.message}
              </dd>
            </>
          )}
          <dt>{t('Waiting for you')}</dt>
          <dd>{waiting ? <a href="#/inbox">{t('{n} in the inbox', { n: waiting })}</a> : <span className="muted">{t('nothing')}</span>}</dd>
        </dl>
        <div className="row" style={{ marginTop: 16 }}>
          <Button
            variant="primary"
            disabled={!a.on}
            busy={runNow.busy}
            onClick={() =>
              runNow.run(
                () => api(`/agents/${id}/run-now`, { method: 'POST' }).then(reload),
                AGENT_UI[id].runNow,
              )
            }
          >
            Run now
          </Button>
          {(a.polling || overview.running.some((r) => r.agent === id)) && (
            <Button
              variant="danger"
              onClick={() =>
                window.confirm(
                  t('Stop everything {agent} is running now? The stopped items go to the inbox and are not picked up again until you Retry them. The agent stays on.', {
                    agent: AGENT_NAMES[id],
                  }),
                ) &&
                api(`/agents/${id}/stop`, { method: 'POST' }).then(reload)
              }
            >
              Stop running work
            </Button>
          )}
        </div>
        <Message message={runNow.message} />
      </Card>
      <Card title="Last runs" actions={<a href={`#/runs`}>{t('All runs')}</a>}>
        {!runs ? null : runs.length === 0 ? (
          <Empty>No runs yet.</Empty>
        ) : (
          <table>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td>
                    <a href={`#/runs/${r.id}`}>#{r.id}</a>
                  </td>
                  <td>{r.title ?? r.item}</td>
                  <td>
                    <RunStatus status={r.status} /> {r.dry_run ? <Badge tone="muted">dry run</Badge> : null}
                  </td>
                  <td className="clip muted">{r.summary || r.error || r.stage}</td>
                  <td className="num">
                    <Time iso={r.started_at} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

/** An agent's settings form, from its family (agents/). */
function AgentSettingsForm({ id, settings, reload }: { id: AgentId; settings: SettingsResponse; reload: () => Promise<void> }) {
  const Form = AGENT_UI[id].Settings;
  return <Form settings={settings} reload={reload} />;
}

/** One agent: overview, settings and its prompts (read-only), each a tab with its own address. */
export function AgentPage({ id, tab }: { id: AgentId; tab: string }) {
  const t = useT();
  const { data: overview, error: overviewError, reload: reloadOverview } = useFetch<Overview>('/overview', 5000);
  const { data: settings, error: settingsError, reload } = useFetch<SettingsResponse>('/settings');
  if (!overview || !settings) return <Loading error={overviewError ?? settingsError} retry={() => void Promise.all([reloadOverview(), reload()])} />;
  return (
    <>
      <header className="hero">
        <div>
          <h1>{AGENT_NAMES[id]}</h1>
        </div>
      </header>
      <p className="lead">{t(AGENT_UI[id].summary)}</p>
      <details className="fold">
        <summary>{t('How it works')}</summary>
        <p className="muted">{t(AGENT_UI[id].description)}</p>
      </details>
      <Tabs
        base={`agents/${id}`}
        current={tab}
        tabs={[
          { id: '', label: 'Overview' },
          { id: 'settings', label: 'Settings' },
          { id: 'prompts', label: 'Prompts' },
        ]}
      />
      {tab === 'settings' ? (
        <>
          <p className="muted">
            {t(DRY_RUN_NOTE)} {t('Changes apply on the next poll.')}
          </p>
          <AgentSettingsForm id={id} settings={settings} reload={reload} />
        </>
      ) : tab === 'prompts' ? (
        <Embedded.Provider value>
          <Assets only={`prompts/${id}/`} />
        </Embedded.Provider>
      ) : (
        <AgentOverview id={id} overview={overview} reload={reloadOverview} settings={settings} reloadSettings={reload} />
      )}
    </>
  );
}

/** On, paused by a provider usage limit, or off. */
function StateBadge({ a }: { a: { on: boolean; paused?: boolean } }) {
  if (a.on) return <Badge tone="ok">on</Badge>;
  return a.paused ? <Badge tone="warn">paused</Badge> : <Badge tone="muted">off</Badge>;
}
