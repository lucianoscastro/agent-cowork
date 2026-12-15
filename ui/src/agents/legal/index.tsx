import { useState } from 'react';
import { api, type LegalAgentInfo } from '../../api';
import { useT } from '../../i18n';
import { Button, Card, Field, Loading, Message, Num, useAction, useFetch } from '../../ui';
import { type AgentUi, ModelPicker, SaveRow, type SettingsProps, useSave, useSection } from '../form';

/** The legal agents' UI: one agent per area of law, the same settings for each. */

type LegalId = 'legal-tributario' | 'legal-civil';

/** The firm's Word template: the documents take its styles, page, header and footer. */
function Template({ agent }: { agent: LegalId }) {
  const t = useT();
  const { data, reload } = useFetch<{ agents: LegalAgentInfo[] }>('/cases');
  const [file, setFile] = useState<File>();
  const upload = useAction();
  const info = data?.agents.find((a) => a.id === agent);
  const send = () =>
    upload.run(async () => {
      if (!file) return;
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      await api(`/cases/${agent}/template`, { method: 'PUT', body: { data } });
      await reload();
    });
  const remove = () =>
    upload.run(async () => {
      await api(`/cases/${agent}/template`, { method: 'DELETE' });
      await reload();
    });
  return (
    <>
      <h3>{t('Acervo and template')}</h3>
      <p className="small muted">
        {info?.acervo
          ? t('Acervo of {date}: {n} norms (catalog {hash}). It is the agents’ only legal source; update it with the pipeline and restart.', {
              date: info.acervo.generatedAt,
              n: info.acervo.norms,
              hash: info.acervo.catalogHash,
            })
          : t('No acervo mounted.')}
      </p>
      <Field
        label="The firm’s Word template"
        hint={
          info?.template
            ? 'A template is set: documents take its styles, page, header and footer. Upload another to replace it.'
            : 'None: documents use a plain A4 layout. Upload a .docx or .dotx with the firm’s styles, header and footer.'
        }
      >
        <input type="file" accept=".docx,.dotx" onChange={(e) => setFile(e.target.files?.[0])} />
      </Field>
      <div className="row">
        <Button busy={upload.busy} disabled={!file} onClick={send}>
          Upload template
        </Button>
        {info?.template && (
          <Button busy={upload.busy} onClick={remove}>
            Remove template
          </Button>
        )}
        <Message message={upload.message} />
      </div>
    </>
  );
}

const legalSettings = (agent: LegalId) =>
  function LegalSettings({ settings, reload }: SettingsProps) {
    const t = useT();
    const [cfg, setCfg] = useSection(settings, `agents.${agent}`);
    const a = useAction();
    const save = useSave(reload);
    if (!cfg) return <Loading />;
    const role = (key: 'lead' | 'research' | 'adversary' | 'reviewer', label: string) => (
      <>
        <p className="small muted">{t(label)}</p>
        <ModelPicker value={cfg[key]} onChange={(v) => setCfg({ ...cfg, [key]: v })} settings={settings} />
      </>
    );
    return (
      <Card>
        <div className="row fields short">
          <Field label="Cases in parallel">
            <Num value={cfg.concurrency} min={1} max={4} onChange={(concurrency) => setCfg({ ...cfg, concurrency })} />
          </Field>
        </div>
        <h3>{t('Team')}</h3>
        {role('lead', 'Lead: writes the thesis and the document')}
        {role('research', 'Research: reads the documents and searches the acervo')}
        {role('adversary', 'Adversary: argues for the other side, before the thesis reaches the lawyer')}
        {role('reviewer', 'Reviewer: reviews the draft after the platform checks its citations')}
        {cfg.adversary.provider === cfg.lead.provider && <p className="message warn">{t('The adversary uses the lead’s provider: another provider attacks the thesis more independently.')}</p>}
        <h3>{t('Limits')}</h3>
        <div className="row">
          <Field label="Fix cycles" hint="How many times a draft goes back to the lead after the citation check and the review.">
            <Num value={cfg.limits.reviewCycles} min={0} max={5} onChange={(reviewCycles) => setCfg({ ...cfg, limits: { ...cfg.limits, reviewCycles } })} />
          </Field>
          <Field label="Max minutes per run">
            <Num value={cfg.limits.runMinutes} min={10} max={600} onChange={(runMinutes) => setCfg({ ...cfg, limits: { ...cfg.limits, runMinutes } })} />
          </Field>
        </div>
        <SaveRow action={a} onSave={() => save(a, `agents.${agent}`, cfg)} />
        <Template agent={agent} />
      </Card>
    );
  };

const DESCRIPTION =
  'Works the cases opened in Cases. It reads the client’s documents, searches the acervo of official norms (its only legal source: it has no web access), writes a thesis and has an adversary attack it, then stops: the lawyer approves, edits or rejects the thesis. Once approved, it drafts the document, the platform checks every citation and quotation against the acervo and the reviewer reviews it, and it delivers a Word document with the list of what the lawyer checks before signing. It never files, sends or signs anything.';

export const LEGAL_AGENTS: Record<string, AgentUi> = {
  'legal-tributario': {
    name: 'Tax lawyer',
    summary: 'Writes tax opinions and defenses from the acervo of tax norms, with a thesis stop for the lawyer.',
    description: DESCRIPTION,
    runNow: 'Looking for cases to work on now.',
    Settings: legalSettings('legal-tributario'),
  },
  'legal-civil': {
    name: 'Civil lawyer',
    summary: 'Writes civil law opinions from the acervo of civil norms, with a thesis stop for the lawyer.',
    description: DESCRIPTION,
    runNow: 'Looking for cases to work on now.',
    Settings: legalSettings('legal-civil'),
  },
};
