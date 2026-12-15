import { useEffect, useState } from 'react';
import { type ModelChoice, type ProviderId, saveSection, type Sections, type SettingsResponse } from '../api';
import { useT } from '../i18n';
import { Button, Field, Message, ModelInput, PROVIDER_NAMES, reasonText, Select, useAction, useUnsaved } from '../ui';

/** What an agent family gives the UI for each of its agents (agents/index.ts). */
export type AgentUi = {
  name: string;
  /** One line: what it does, for cards and headers. */
  summary: string;
  /** How it works, in the agent's page. */
  description: string;
  /** What Run now does. */
  runNow: string;
  /** Its settings form; saving applies on the agent's next poll. */
  Settings: (props: SettingsProps) => React.ReactNode;
  /** Writes outside the platform when live (GitHub, Jira…), for the go-live question. */
  writesTo?: string;
};
export type SettingsProps = { settings: SettingsResponse; reload: () => Promise<void> };

export const MODEL_HINT = 'Pick from the list or type any id. Empty uses the provider default.';
export const providerOptions = (Object.keys(PROVIDER_NAMES) as ProviderId[]).map((p) => ({ value: p, label: PROVIDER_NAMES[p] }));
export const modelLabel = (c: ModelChoice) => `${PROVIDER_NAMES[c.provider]}${c.model ? ` · ${c.model}` : ''}`;

export function ModelPicker({ value, onChange, settings }: { value: ModelChoice; onChange: (v: ModelChoice) => void; settings: SettingsResponse }) {
  const t = useT();
  const status = settings.providers[value.provider];
  return (
    <div className="row fields">
      <Field label="Provider" hint={status.ready ? 'Ready' : reasonText(t, status.reason)}>
        <Select value={value.provider} onChange={(provider) => onChange({ ...value, provider })} options={providerOptions} />
      </Field>
      <Field label="Model" hint={MODEL_HINT}>
        <ModelInput provider={value.provider} value={value.model} onChange={(model) => onChange({ ...value, model })} ready={status.ready} />
      </Field>
    </div>
  );
}

export function useSection<K extends keyof Sections>(settings: SettingsResponse | undefined, key: K) {
  const [value, setValue] = useState<Sections[K]>();
  useEffect(() => {
    if (settings) setValue(settings.sections[key]);
  }, [settings, key]);
  useUnsaved(value, settings?.sections[key]);
  return [value, setValue] as const;
}

export function SaveRow({ action, onSave }: { action: ReturnType<typeof useAction>; onSave: () => void }) {
  return (
    <div className="row">
      <Button variant="primary" busy={action.busy} onClick={onSave}>
        Save
      </Button>
      <Message message={action.message} />
    </div>
  );
}

/** Saves a section and reloads the settings, through an action that shows the result. */
export const useSave = (reload: () => Promise<void>) => <K extends keyof Sections>(action: ReturnType<typeof useAction>, key: K, value: Sections[K]) =>
  action.run(async () => {
    await saveSection(key, value);
    await reload();
  });

/** The JQL every agent that takes cards shares, shown under each agent's own labels. */
export function SharedJql({ jira }: { jira: Sections['jira'] }) {
  const t = useT();
  const flow = (
    [
      ['taken', jira.startTransition],
      ['waiting for people', jira.blockedTransition],
      ['waiting for approval', jira.reviewTransition || jira.blockedTransition],
      ['handed over', jira.readyTransition],
    ] as const
  ).filter(([, to]) => to);
  return (
    <p className="small muted">
      {t('Labels apply within the JQL every agent shares:')} <code>{jira.readyJql}</code>
      {flow.length > 0 && (
        <>
          {' · '}
          {t('the card moves:')} {flow.map(([when, to], i) => <span key={when}>{i > 0 && ', '}{t(when)} → <code>{to}</code></span>)}
        </>
      )}{' '}
      · <a href="#/accounts">{t('Edit in Setup → Accounts')}</a>
    </p>
  );
}

