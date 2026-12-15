import { Fragment, type ReactNode, useState } from 'react';
import { api, type CaseBriefing, type CaseDetail, type CaseState, type CaseSummary, type LegalAgentInfo } from '../api';
import { useT } from '../i18n';
import { Badge, Button, Card, Empty, Field, FoldCard, Loading, Message, PageHeader, Select, Text, type Tone, Time, useAction, useFetch } from '../ui';

/**
 * The legal agents' cases: a lawyer opens one with a briefing and the client's documents, approves, edits or rejects
 * the thesis (seeing the other side's attack), and downloads the document with the list of what to check before signing.
 */

const STATES: Record<CaseState, { label: string; tone: Tone }> = {
  queued: { label: 'Queued', tone: 'muted' },
  running: { label: 'Working', tone: 'info' },
  thesis: { label: 'Thesis to review', tone: 'warn' },
  approved: { label: 'Approved, drafting', tone: 'info' },
  delivered: { label: 'Delivered', tone: 'ok' },
  rejected: { label: 'Rejected', tone: 'muted' },
  failed: { label: 'Failed', tone: 'bad' },
};

type CasesResponse = { agents: LegalAgentInfo[]; cases: CaseSummary[] };

function StateBadge({ state }: { state: CaseState }) {
  const t = useT();
  return <Badge tone={STATES[state].tone}>{t(STATES[state].label)}</Badge>;
}

/** A little Markdown (headings, lists, quotes, bold and italic), as React elements: never raw HTML. */
function Doc({ text }: { text: string }) {
  const inline = (s: string): ReactNode[] =>
    s
      .split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g)
      .map((part, i) =>
        part.startsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : part.startsWith('*') && part.length > 2 ? <em key={i}>{part.slice(1, -1)}</em> : <Fragment key={i}>{part}</Fragment>,
      );
  const blocks = text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .filter((b) => b.trim());
  return (
    <div className="doc">
      {blocks.map((block, i) => {
        const lines = block.split('\n').filter((l) => l.trim());
        const heading = /^(#{1,6})\s+(.*)$/.exec(block);
        if (heading && lines.length === 1) {
          const level = Math.min(heading[1].length + 2, 6);
          const H = `h${level}` as 'h3';
          return <H key={i}>{inline(heading[2])}</H>;
        }
        if (lines.every((l) => /^\s*([-*+]|\d+[.)]|- \[ \])\s+/.test(l))) {
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*([-*+]|\d+[.)])\s+(\[ \]\s+)?/, ''))}</li>
              ))}
            </ul>
          );
        }
        if (lines.every((l) => /^\s*>/.test(l))) return <blockquote key={i}>{inline(lines.map((l) => l.replace(/^\s*>\s?/, '')).join(' '))}</blockquote>;
        if (lines.every((l) => /^\s*\|/.test(l)))
          return (
            <pre key={i} className="small">
              {block}
            </pre>
          );
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(l.replace(/^#{1,6}\s+/, ''))}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

function CaseList() {
  const t = useT();
  const { data, error, reload } = useFetch<CasesResponse>('/cases', 15_000);
  if (!data) return <Loading error={error} retry={reload} />;
  const names = Object.fromEntries(data.agents.map((a) => [a.id, a.name]));
  return (
    <>
      <PageHeader title="Cases">
        <a className="btn primary" href="#/cases/new">
          {t('New case')}
        </a>
      </PageHeader>
      {data.agents.some((a) => !a.enabled) && <p className="message warn">{t('An agent of these cases is off: turn it on in Team for its cases to run.')}</p>}
      {data.cases.length === 0 ? (
        <Empty>{t('No cases yet. Open one with the question, the facts and the client’s documents.')}</Empty>
      ) : (
        <Card>
          <table>
            <thead>
              <tr>
                <th>{t('Case')}</th>
                {data.agents.length > 1 && <th>{t('Area')}</th>}
                <th>{t('State')}</th>
                <th>{t('Opened by')}</th>
                <th>{t('Updated')}</th>
              </tr>
            </thead>
            <tbody>
              {data.cases.map((c) => (
                <tr key={`${c.agent}/${c.id}`}>
                  <td>
                    <a href={`#/cases/${c.agent}/${c.id}`}>{c.title}</a> {c.dryRun && <Badge tone="muted">{t('Test')}</Badge>}
                  </td>
                  {data.agents.length > 1 && <td>{t(names[c.agent] ?? c.agent)}</td>}
                  <td>
                    <StateBadge state={c.state} />
                  </td>
                  <td>{c.createdBy}</td>
                  <td>
                    <Time iso={c.updatedAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

const readBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

function NewCase() {
  const t = useT();
  const { data, error, reload } = useFetch<CasesResponse>('/cases');
  const [agent, setAgent] = useState('');
  const [kind, setKind] = useState('parecer');
  const [title, setTitle] = useState('');
  const [briefing, setBriefing] = useState<CaseBriefing>({
    client: '',
    question: '',
    facts: '',
    goal: '',
    deadline: '',
    restrictions: '',
  });
  const [files, setFiles] = useState<File[]>([]);
  const create = useAction();
  if (!data) return <Loading error={error} retry={reload} />;
  if (!data.agents.length) return <Empty>{t('This instance has no legal agent.')}</Empty>;
  const chosen = data.agents.find((a) => a.id === agent) ?? data.agents[0];
  const area = (k: keyof CaseBriefing, label: string, hint: string, rows = 4) => (
    <Field label={label} hint={hint}>
      <textarea rows={rows} value={briefing[k]} onChange={(e) => setBriefing({ ...briefing, [k]: e.target.value })} />
    </Field>
  );
  const submit = () =>
    create.run(async () => {
      const documents = await Promise.all(files.map(async (f) => ({ name: f.name, data: await readBase64(f) })));
      const c = await api<CaseSummary>('/cases', {
        method: 'POST',
        body: { agent: chosen.id, kind, title, briefing, documents },
      });
      window.location.hash = `#/cases/${c.agent}/${c.id}`;
    });
  return (
    <>
      <PageHeader title="New case" />
      <Card>
        <div className="row fields">
          {data.agents.length > 1 && (
            <Field label="Area">
              <Select
                value={chosen.id}
                onChange={(v) => (setAgent(v), setKind('parecer'))}
                options={data.agents.map((a) => ({
                  value: a.id,
                  label: t(a.name),
                }))}
              />
            </Field>
          )}
          <Field label="Document">
            <Select
              value={kind}
              onChange={setKind}
              options={chosen.kinds.map((k) => ({
                value: k.id,
                label: k.name,
              }))}
            />
          </Field>
        </div>
        <Field label="Title" hint="How the team finds the case: the client and the subject.">
          <Text value={title} onChange={setTitle} placeholder="Empresa X — split payment" />
        </Field>
        {area('client', 'Client', 'Who the firm acts for, and its activity.', 2)}
        {area('question', 'Question', 'What the client asks, or what the document must achieve.', 4)}
        {area('facts', 'Facts', 'What happened, with dates and amounts. The documents below add to it.', 6)}
        {area('goal', 'Goal', 'What a good outcome is for the client.', 2)}
        <Field label="Deadline" hint="The date the lawyer needs it, or the legal deadline as you know it. The platform never computes deadlines.">
          <Text value={briefing.deadline} onChange={(deadline) => setBriefing({ ...briefing, deadline })} />
        </Field>
        {area('restrictions', 'Restrictions', 'What the document must not do or say.', 2)}
        <Field label="Documents" hint="PDF (scans are read by OCR), Word, text or Markdown; up to 20 files.">
          <input type="file" multiple accept=".pdf,.docx,.txt,.md" onChange={(e) => setFiles([...(e.target.files ?? [])])} />
        </Field>
        <div className="row">
          <Button variant="primary" busy={create.busy} disabled={!title.trim() || !briefing.question.trim()} onClick={submit}>
            Open case
          </Button>
          <a className="btn" href="#/cases">
            {t('Cancel')}
          </a>
          <Message message={create.message} />
        </div>
      </Card>
    </>
  );
}

function ThesisDecision({ c, reload }: { c: CaseDetail; reload: () => Promise<void> }) {
  const t = useT();
  const [thesis, setThesis] = useState(c.stages['thesis.md'] ?? '');
  const [note, setNote] = useState('');
  const decide = useAction();
  const send = (action: 'approve' | 'reject') =>
    decide.run(async () => {
      await api(`/cases/${c.agent}/${c.id}/decision`, {
        method: 'POST',
        body: { action, thesis, note },
      });
      await reload();
    });
  return (
    <Card title={t('Your decision')}>
      <p className="small muted">{t('Approve the thesis as it is or edited, with any instruction for the drafting; or reject it to close the case. The decision is recorded with your name.')}</p>
      <Field label="Thesis" hint="Edit it here: the drafting defends what you approve.">
        <textarea rows={14} value={thesis} onChange={(e) => setThesis(e.target.value)} />
      </Field>
      <Field label="Instructions for the drafting" hint="Optional: what to stress, what to leave out, the tone.">
        <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="row">
        <Button variant="primary" busy={decide.busy} disabled={!thesis.trim()} onClick={() => send('approve')}>
          Approve and draft
        </Button>
        <Button busy={decide.busy} onClick={() => send('reject')}>
          Reject
        </Button>
        <Message message={decide.message} />
      </div>
    </Card>
  );
}

function CasePage({ agent, id, admin }: { agent: string; id: string; admin: boolean }) {
  const t = useT();
  const { data: c, error, reload } = useFetch<CaseDetail>(`/cases/${agent}/${id}`, 10_000);
  if (!c) return <Loading error={error} retry={reload} />;
  const s = c.stages;
  const file = (name: string) => `/api/cases/${c.agent}/${c.id}/files/${name}`;
  const blocking = c.reviews.at(-1)?.findings.filter((f) => f.severity === 'blocking').length ?? 0;
  return (
    <>
      <PageHeader title={c.title}>
        <StateBadge state={c.state} />
        {c.dryRun && <Badge tone="muted">{t('Test')}</Badge>}
      </PageHeader>
      <p className="small muted">
        {t('Opened by {who}', { who: c.createdBy })} · <Time iso={c.createdAt} />
        {c.acervo && ` · ${t('acervo of {date} (catalog {hash})', { date: c.acervo.generatedAt, hash: c.acervo.catalogHash })}`}
        {admin && c.runs.length > 0 && (
          <>
            {' · '}
            {c.runs.map((r, i) => (
              <Fragment key={r}>
                {i > 0 && ', '}
                <a href={`#/runs/${r}`}>{t('run {id}', { id: r })}</a>
              </Fragment>
            ))}
          </>
        )}
      </p>
      {c.state === 'failed' && <p className="message bad">{t(admin ? 'The case stopped: {error}. Retry it from the Inbox: it resumes from the last saved stage.' : 'The case stopped: {error}. An admin can retry it from the Inbox: it resumes from the last saved stage.', { error: c.error ?? '' })}</p>}
      {(c.state === 'queued' || c.state === 'running' || c.state === 'approved') && <p className="message">{t('The agents are working on this case. This page refreshes on its own.')}</p>}

      {s['final.md'] && (
        <Card
          title={t('Document')}
          actions={
            <div className="row">
              {c.docx && (
                <a className="btn primary" href={file('final.docx')}>
                  {t('Download .docx')}
                </a>
              )}
              <a className="btn" href={file('final.md')}>
                {t('Markdown')}
              </a>
              <a className="btn" href={file('checklist.md')}>
                {t('Checklist')}
              </a>
            </div>
          }
        >
          {c.check && (
            <p className="small">
              {t('Citations checked against the acervo: {ok} confirmed, {bad} not confirmed, {outside} outside the acervo.', {
                ok: c.check.counts.confirmed ?? 0,
                bad: (c.check.counts['article-not-found'] ?? 0) + (c.check.counts['quote-not-found'] ?? 0) + (c.check.counts.unattributed ?? 0),
                outside: c.check.counts['outside-acervo'] ?? 0,
              })}
              {blocking > 0 && ` ${t('{n} blocking review finding(s) remain.', { n: blocking })}`}
            </p>
          )}
          {s['checklist.md'] && <Doc text={s['checklist.md']} />}
        </Card>
      )}

      {c.state === 'thesis' && (
        <div className="grid two">
          <Card title={t('Thesis')}>
            <Doc text={s['thesis.md'] ?? ''} />
          </Card>
          <Card title={t('The other side’s attack')}>
            <Doc text={s['attack.md'] ?? ''} />
          </Card>
        </div>
      )}
      {c.state === 'thesis' && <ThesisDecision key={`${c.agent}/${c.id}`} c={c} reload={reload} />}
      {c.decision && (
        <p className="small muted">
          {t(c.decision.action === 'approve' ? 'Thesis approved by {who}' : 'Thesis rejected by {who}', { who: c.decision.by })} · <Time iso={c.decision.at} />
          {c.decision.edited && ` · ${t('edited')}`}
        </p>
      )}

      {s['final.md'] && (
        <FoldCard title={t('Document text')} open={false}>
          <Doc text={s['final.md']} />
        </FoldCard>
      )}
      {c.state !== 'thesis' && s['thesis.md'] && (
        <FoldCard title={t('Thesis and attack')} open={false}>
          <h3>{t('Thesis')}</h3>
          <Doc text={s['thesis-approved.md'] ?? s['thesis.md']} />
          <h3>{t('The other side’s attack')}</h3>
          <Doc text={s['attack.md'] ?? ''} />
        </FoldCard>
      )}
      {s['research.md'] && (
        <FoldCard title={t('Research')} open={false}>
          <Doc text={s['research.md']} />
        </FoldCard>
      )}
      {s['dossier.md'] && (
        <FoldCard title={t('Dossier of facts')} open={false}>
          <Doc text={s['dossier.md']} />
        </FoldCard>
      )}
      <FoldCard title={t('Briefing')} open={false}>
        <dl>
          {(
            [
              ['Client', c.briefing.client],
              ['Question', c.briefing.question],
              ['Facts', c.briefing.facts],
              ['Goal', c.briefing.goal],
              ['Deadline', c.briefing.deadline],
              ['Restrictions', c.briefing.restrictions],
            ] as const
          )
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <Fragment key={k}>
                <dt>{t(k)}</dt>
                <dd className="pre">{v}</dd>
              </Fragment>
            ))}
          {c.documents.length > 0 && (
            <>
              <dt>{t('Documents')}</dt>
              <dd>{c.documents.join(', ')}</dd>
            </>
          )}
        </dl>
      </FoldCard>
    </>
  );
}

/** admin: the person may open runs (a member sees the cases only). */
export function Cases({ route, admin }: { route: string[]; admin: boolean }) {
  const [, agent, id] = route;
  if (agent === 'new') return <NewCase />;
  if (agent && id) return <CasePage agent={agent} id={id} admin={admin} />;
  return <CaseList />;
}
