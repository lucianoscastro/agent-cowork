import { AUDIT_CATEGORIES } from '../../api';
import { useT } from '../../i18n';
import { Card, Field, Loading, ModelInput, Num, Select, Text, Toggle, useAction } from '../../ui';
import { type AgentUi, ModelPicker, providerOptions, SaveRow, type SettingsProps, SharedJql, useSave, useSection } from '../form';

/** The software agents' UI: their names, what they do, and their settings forms. */

// {command} marks where the inline <code> goes.
const CI_FAILS_NOTE =
  "A PR in conflict, or failing while behind its base, gets {command}. Failing on an up-to-date branch, Dependabot can't fix it: a card on the project's board lets the Developer agent apply the update and fix what breaks (one card per PR).";


function PmSettings({ settings, reload }: SettingsProps) {
  const t = useT();
  const [pm, setPm] = useSection(settings, 'agents.pm');
  const g = useAction();
  const save = useSave(reload);
  if (!pm) return <Loading />;
  return (
    <Card>
      <div className="row fields short">
        <Field label="Cards in parallel" hint="Across all projects, the same project included. Each card has its own checkout and branch.">
          <Num value={pm.concurrency} min={1} max={4} onChange={(concurrency) => setPm({ ...pm, concurrency })} />
        </Field>
      </div>
      <h3>{t('Trigger and Jira flow')}</h3>
      <div className="row fields short">
        <Field label="Trigger label" hint="The Jira label that sends a card to the Product Manager; at the hand-off it is swapped for the Developer's label.">
          <Text value={pm.label} onChange={(label) => setPm({ ...pm, label })} placeholder="agent-spec" />
        </Field>
        <Field label="Discovery label" hint="A card with this label, usually an epic, gets a discovery instead: discovery.md and clickable prototypes of the main screens, for a person to approve on the card. Nothing is built from it; its stories and tasks, with the trigger label, are specified from it.">
          <Text value={pm.discoveryLabel} onChange={(discoveryLabel) => setPm({ ...pm, discoveryLabel })} placeholder="agent-discovery" />
        </Field>
      </div>
      <SharedJql jira={settings.sections.jira} />
      <h3>{t('Documents')}</h3>
      <Toggle checked={pm.subtasks} onChange={(subtasks) => setPm({ ...pm, subtasks })} label="A Jira sub-task per task (T1: …), moved by the Developer as it builds each one" />
      <Toggle checked={pm.approval} onChange={(approval) => setPm({ ...pm, approval })} label='A person approves the spec on the card before it goes to the Developer (a comment with only "approved"; any other comment asks for a new version). A card that changes a screen also gets a clickable HTML prototype' />
      <h3>{t('Team')}</h3>
      <p className="small muted">{t('Lead')}</p>
      <ModelPicker value={pm.lead} onChange={(lead) => setPm({ ...pm, lead })} settings={settings} />
      <p className="small muted">{t('Independent reviewers of the documents: none, one or both. With both, they review in parallel and each must approve.')}</p>
      <Toggle checked={pm.reviewer.enabled} onChange={(enabled) => setPm({ ...pm, reviewer: { ...pm.reviewer, enabled } })} label="First reviewer" />
      {pm.reviewer.enabled && <ModelPicker value={pm.reviewer} onChange={(r) => setPm({ ...pm, reviewer: { ...r, enabled: true } })} settings={settings} />}
      <Toggle checked={pm.secondReviewer.enabled} onChange={(enabled) => setPm({ ...pm, secondReviewer: { ...pm.secondReviewer, enabled } })} label="Second reviewer" />
      {pm.secondReviewer.enabled && (
        <ModelPicker value={pm.secondReviewer} onChange={(r) => setPm({ ...pm, secondReviewer: { ...r, enabled: true } })} settings={settings} />
      )}
      {!pm.reviewer.enabled && !pm.secondReviewer.enabled && (
        <p className="message warn">{t('No reviewer: the documents go to the Developer unreviewed; only the people on the code PR check them.')}</p>
      )}
      <h3>{t('Loop limits')}</h3>
      <div className="row">
        <Field label="Spec review rounds">
          <Num value={pm.limits.specReview} min={0} max={10} onChange={(specReview) => setPm({ ...pm, limits: { ...pm.limits, specReview } })} />
        </Field>
        <Field label="Max minutes per run">
          <Num value={pm.limits.runMinutes} min={5} max={600} onChange={(runMinutes) => setPm({ ...pm, limits: { ...pm.limits, runMinutes } })} />
        </Field>
      </div>
      <SaveRow action={g} onSave={() => save(g, 'agents.pm', pm)} />
    </Card>
  );
}

function DeveloperSettings({ settings, reload }: SettingsProps) {
  const t = useT();
  const [developer, setDeveloper] = useSection(settings, 'agents.developer');
  const c = useAction();
  const save = useSave(reload);
  if (!developer) return <Loading />;
  return (
    <Card>
      <div className="row fields short">
        <Field label="Cards in parallel" hint="Across all projects, the same project included. Each card has its own checkout and branch.">
          <Num value={developer.concurrency} min={1} max={4} onChange={(concurrency) => setDeveloper({ ...developer, concurrency })} />
        </Field>
      </div>
      <h3>{t('Trigger and Jira flow')}</h3>
      <div className="row fields short">
        <Field label="Trigger label" hint="The Jira label that sends a card to the Developer.">
          <Text value={developer.label} onChange={(label) => setDeveloper({ ...developer, label })} placeholder="agent-ready" />
        </Field>
      </div>
      <SharedJql jira={settings.sections.jira} />
      <div className="row fields">
        <Field label="When PRs are open">
          <Text value={developer.doneTransition} onChange={(doneTransition) => setDeveloper({ ...developer, doneTransition })} placeholder="leave unchanged" />
        </Field>
        <Field label="When PRs are merged" hint="The card is done then, and the agent stops following its PRs.">
          <Text value={developer.mergedTransition} onChange={(mergedTransition) => setDeveloper({ ...developer, mergedTransition })} placeholder="leave unchanged" />
        </Field>
      </div>
      <h3>{t('Pull requests')}</h3>
      <div className="row fields">
        <Field label="Default base branch" hint="Used when a project has none; empty uses the repository default.">
          <Text value={developer.baseBranch} onChange={(baseBranch) => setDeveloper({ ...developer, baseBranch })} />
        </Field>
        <Field label="Open PRs as">
          <Select
            value={developer.draft ? 'draft' : 'ready'}
            onChange={(v) => setDeveloper({ ...developer, draft: v === 'draft' })}
            options={[
              { value: 'ready', label: 'Ready for review' },
              { value: 'draft', label: 'Draft' },
            ]}
          />
        </Field>
      </div>
      <h3>{t('Team')}</h3>
      <p className="small muted">{t('Lead')}</p>
      <ModelPicker value={developer.lead} onChange={(lead) => setDeveloper({ ...developer, lead })} settings={settings} />
      <div className="row fields">
        <Field label="Plan model" hint="The lead's model for the plan alone, on the lead's provider. Empty: the lead's model.">
          <ModelInput provider={developer.lead.provider} value={developer.planModel} onChange={(planModel) => setDeveloper({ ...developer, planModel })} />
        </Field>
        <Field label="Coder subagent model" hint="Claude lead only.">
          <ModelInput provider={developer.lead.provider} value={developer.coderModel} onChange={(coderModel) => setDeveloper({ ...developer, coderModel })} />
        </Field>
        <Field label="Tester subagent model" hint="Claude lead only.">
          <ModelInput provider={developer.lead.provider} value={developer.testerModel} onChange={(testerModel) => setDeveloper({ ...developer, testerModel })} />
        </Field>
      </div>
      <Toggle checked={developer.browserCheck} onChange={(browserCheck) => setDeveloper({ ...developer, browserCheck })} label="Check UI changes in a headless browser on localhost (Claude lead, projects with a React repository)" />
      <p className="small muted">{t('Independent reviewers of the plan and the diff: none, one or both. With both, they review in parallel and each must approve.')}</p>
      <Toggle checked={developer.reviewer.enabled} onChange={(enabled) => setDeveloper({ ...developer, reviewer: { ...developer.reviewer, enabled } })} label="First reviewer" />
      {developer.reviewer.enabled && (
        <ModelPicker value={developer.reviewer} onChange={(r) => setDeveloper({ ...developer, reviewer: { ...r, enabled: true } })} settings={settings} />
      )}
      <Toggle
        checked={developer.secondReviewer.enabled}
        onChange={(enabled) => setDeveloper({ ...developer, secondReviewer: { ...developer.secondReviewer, enabled } })}
        label="Second reviewer"
      />
      {developer.secondReviewer.enabled && (
        <ModelPicker value={developer.secondReviewer} onChange={(r) => setDeveloper({ ...developer, secondReviewer: { ...r, enabled: true } })} settings={settings} />
      )}
      {!developer.reviewer.enabled && !developer.secondReviewer.enabled && (
        <p className="message warn">{t('No reviewer: plans and diffs go unreviewed; only the must-pass commands and the people on the PR check the work.')}</p>
      )}
      <p className="small muted">
        {t('QA checks the diff beside the reviewers, on the same commits: each acceptance criterion and the test that proves it, and the end-to-end tests the change breaks or lacks. Its tables go in the pull request.')}
      </p>
      <Toggle checked={developer.qa.enabled} onChange={(enabled) => setDeveloper({ ...developer, qa: { ...developer.qa, enabled } })} label="QA" />
      {developer.qa.enabled && <ModelPicker value={developer.qa} onChange={(r) => setDeveloper({ ...developer, qa: { ...r, enabled: true } })} settings={settings} />}
      <h3>{t('Loop limits')}</h3>
      <div className="row">
        {(
          [
            ['planReview', 'Plan review rounds'],
            ['verify', 'Fix attempts after a red verify'],
            ['diffReview', 'Diff review rounds'],
            ['followUp', 'Rounds on a red PR before asking a human'],
            ['runMinutes', 'Max minutes per run'],
            ['taskMinutes', 'Extra minutes per spec task'],
          ] as const
        ).map(([k, label]) => (
          <Field key={k} label={label}>
            <Num value={developer.limits[k]} onChange={(v) => setDeveloper({ ...developer, limits: { ...developer.limits, [k]: v } })} />
          </Field>
        ))}
      </div>
      <SaveRow action={c} onSave={() => save(c, 'agents.developer', developer)} />
    </Card>
  );
}

function DocumenterSettings({ settings, reload }: SettingsProps) {
  const t = useT();
  const [documenter, setDocumenter] = useSection(settings, 'agents.documenter');
  const f = useAction();
  const save = useSave(reload);
  if (!documenter) return <Loading />;
  return (
    <Card>
      <ModelPicker value={documenter} onChange={(v) => setDocumenter({ ...documenter, ...v })} settings={settings} />
      <div className="row fields">
        <Field label="Docs folder" hint="Inside each repository; the agent writes only there and the platform reverts anything else. Other files in it are kept.">
          <Text value={documenter.folder} onChange={(folder) => setDocumenter({ ...documenter, folder })} placeholder=".agents" />
        </Field>
        <Field label="Every (days)" hint="Only when the base branch has new commits since the last docs. Run now documents every repository at once.">
          <Num value={documenter.intervalDays} min={1} max={365} onChange={(intervalDays) => setDocumenter({ ...documenter, intervalDays })} />
        </Field>
        <Field label="Repositories in parallel">
          <Num value={documenter.concurrency} min={1} max={4} onChange={(concurrency) => setDocumenter({ ...documenter, concurrency })} />
        </Field>
      </div>
      <SaveRow action={f} onSave={() => save(f, 'agents.documenter', documenter)} />
    </Card>
  );
}

function ApproverSettings({ settings, reload }: SettingsProps) {
  const t = useT();
  const [approver, setApprover] = useSection(settings, 'agents.approver');
  const a = useAction();
  const save = useSave(reload);
  if (!approver) return <Loading />;
  return (
    <Card>
      <ModelPicker value={approver} onChange={(v) => setApprover({ ...approver, ...v })} settings={settings} />
      <Field label="Reviews in parallel">
        <Num value={approver.concurrency} min={1} max={8} onChange={(concurrency) => setApprover({ ...approver, concurrency })} />
      </Field>
      <SaveRow action={a} onSave={() => save(a, 'agents.approver', approver)} />
    </Card>
  );
}

function DependabotSettings({ settings, reload }: SettingsProps) {
  const t = useT();
  const [dependabot, setDependabot] = useSection(settings, 'agents.dependabot');
  const b = useAction();
  const save = useSave(reload);
  if (!dependabot) return <Loading />;
  return (
    <Card>
      <ModelPicker value={dependabot} onChange={(v) => setDependabot({ ...dependabot, ...v })} settings={settings} />
      <div className="row fields">
        <Field label="Cooldown (days)" hint="Merge only releases at least this old.">
          <Num value={dependabot.cooldownDays} min={0} max={60} onChange={(cooldownDays) => setDependabot({ ...dependabot, cooldownDays })} />
        </Field>
        <Field label="Merge method">
          <Select
            value={dependabot.mergeMethod}
            onChange={(mergeMethod) => setDependabot({ ...dependabot, mergeMethod })}
            options={[{ value: 'squash', label: 'Squash' }, { value: 'merge', label: 'Merge commit' }, { value: 'rebase', label: 'Rebase' }]}
          />
        </Field>
        <Field label="Auto-merge updates">
          <div className="row">
            {(['patch', 'minor'] as const).map((kind) => (
              <Toggle
                key={kind}
                label={kind}
                checked={dependabot.allowedUpdates.includes(kind)}
                onChange={(on) =>
                  setDependabot({ ...dependabot, allowedUpdates: on ? [...dependabot.allowedUpdates, kind] : dependabot.allowedUpdates.filter((x) => x !== kind) })
                }
              />
            ))}
          </div>
        </Field>
      </div>
      <h3>{t('When CI fails')}</h3>
      <p className="hint">
        {t(CI_FAILS_NOTE).split('{command}')[0]}
        <code>@dependabot rebase</code>
        {t(CI_FAILS_NOTE).split('{command}')[1]}
      </p>
      <Toggle
        checked={dependabot.failingCiCard}
        onChange={(failingCiCard) => setDependabot({ ...dependabot, failingCiCard })}
        label="Open a Jira card for the Developer (otherwise it goes to the inbox)"
      />
      {dependabot.failingCiCard && (
        <div className="row fields">
          <Field label="Issue type">
            <Text value={dependabot.cardIssueType} onChange={(cardIssueType) => setDependabot({ ...dependabot, cardIssueType })} />
          </Field>
          <Field label="Labels" hint="Comma-separated. Keep the one the Developer's trigger looks for (agent-ready by default).">
            <Text
              value={dependabot.cardLabels.join(', ')}
              onChange={(v) => setDependabot({ ...dependabot, cardLabels: v.split(',').map((l) => l.trim()).filter(Boolean) })}
            />
          </Field>
          <Field label="Move it to" hint="The status the Developer picks cards from, if its trigger is a status. Empty leaves it as created.">
            <Text value={dependabot.cardTransition} onChange={(cardTransition) => setDependabot({ ...dependabot, cardTransition })} placeholder="e.g. Ready for Dev" />
          </Field>
        </div>
      )}
      <SaveRow action={b} onSave={() => save(b, 'agents.dependabot', dependabot)} />
    </Card>
  );
}

function SentinelSettings({ settings, reload }: SettingsProps) {
  const t = useT();
  const [sentinel, setSentinel] = useSection(settings, 'agents.sentinel');
  const e = useAction();
  const save = useSave(reload);
  if (!sentinel) return <Loading />;
  return (
    <Card>
      <ModelPicker value={sentinel} onChange={(v) => setSentinel({ ...sentinel, ...v })} settings={settings} />
      <p className="hint">{t('The browser tools need Claude Code as the provider.')}</p>
      <div className="row fields">
        <Field label="End-to-end tests run at (UTC)" hint="Pick a quiet hour: if the project's CI also tests this environment, keep the two apart.">
          <Text value={sentinel.nightlyAt} onChange={(nightlyAt) => setSentinel({ ...sentinel, nightlyAt })} placeholder="09:00" />
        </Field>
        <Field label="Explore every (hours)" hint="Only repositories whose branch moved since the last exploration.">
          <Num value={sentinel.exploreEveryHours} min={1} max={168} onChange={(exploreEveryHours) => setSentinel({ ...sentinel, exploreEveryHours })} />
        </Field>
      </div>
      <SaveRow action={e} onSave={() => save(e, 'agents.sentinel', sentinel)} />
    </Card>
  );
}

function AuditorSettings({ settings, reload }: SettingsProps) {
  const t = useT();
  const [auditor, setAuditor] = useSection(settings, 'agents.auditor');
  const d = useAction();
  const save = useSave(reload);
  if (!auditor) return <Loading />;
  return (
    <Card>
      <table className="categories">
        <thead>
          <tr>
            <th>{t('Category')}</th>
            <th>{t('Provider')}</th>
            <th>{t('Model')}</th>
            <th>{t('Every (days)')}</th>
          </tr>
        </thead>
        <tbody>
          {AUDIT_CATEGORIES.map((c) => {
            const cat = auditor.categories[c.id];
            const setCat = (next: typeof cat) => setAuditor({ ...auditor, categories: { ...auditor.categories, [c.id]: next } });
            return (
              <tr key={c.id}>
                <td>
                  <Toggle checked={cat.enabled} onChange={(enabled) => setCat({ ...cat, enabled })} label={c.name} />
                  <div className="muted small">
                    {t(c.scope)} · skill <code>{c.skill}</code>
                  </div>
                </td>
                <td>
                  <Select value={cat.provider} onChange={(provider) => setCat({ ...cat, provider })} options={providerOptions} />
                </td>
                <td>
                  <ModelInput provider={cat.provider} value={cat.model} onChange={(model) => setCat({ ...cat, model })} />
                </td>
                <td>
                  <Num value={cat.intervalDays} min={1} max={365} onChange={(intervalDays) => setCat({ ...cat, intervalDays })} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">{t('Each enabled category is a full audit per repository: enabling many multiplies model usage.')}</p>
      <div className="row fields">
        <Field label="Repositories in parallel" hint="All due categories of a repository run at once, on one shared checkout.">
          <Num value={auditor.concurrency} min={1} max={4} onChange={(concurrency) => setAuditor({ ...auditor, concurrency })} />
        </Field>
        <Field label="Jira issue type for findings" hint="Used by Create Jira card on the Findings page.">
          <Text value={auditor.jiraIssueType} onChange={(jiraIssueType) => setAuditor({ ...auditor, jiraIssueType })} />
        </Field>
      </div>
      <SaveRow action={d} onSave={() => save(d, 'agents.auditor', auditor)} />
    </Card>
  );
}

const WRITES = 'GitHub and Jira';

export const DEV_AGENTS: Record<string, AgentUi> = {
  approver: {
    name: 'Approver',
    summary: 'Reviews PRs that request your review directly; approves when there is nothing to suggest.',
    description:
      "Reviews open PRs that request review directly from the GitHub user of this instance. Approves when there is nothing to suggest; otherwise comments inline.",
    runNow: 'Reviewing every PR that still requests your review now, including commits already reviewed.',
    Settings: ApproverSettings,
    writesTo: WRITES,
  },
  dependabot: {
    name: 'Dependabot',
    summary: 'Merges green patch and minor Dependabot PRs; sends the rest to a person.',
    description:
      "Watches every repository of the projects under Projects. Merges Dependabot PRs when the release is older than the cooldown, checks are green, the repository's verify commands pass and the model finds no risk. Everything else goes to the inbox.",
    runNow: 'Assessing every open Dependabot PR again now, including the ones already handled.',
    Settings: DependabotSettings,
    writesTo: WRITES,
  },
  pm: {
    name: 'Product Manager',
    summary: 'Turns agent-spec Jira cards into spec, design and task documents attached to the card, then hands them to the Developer; agent-discovery cards get a discovery with prototypes for approval.',
    description:
      "Picks cards with the trigger label (agent-spec by default) from each project's Jira board and writes their spec documents: spec.md (the problem and the acceptance criteria), tasks.md, and design.md and ADRs when needed. Gray areas are asked on the card first, in one batch of numbered questions; the run resumes when someone answers. The independent reviewers check the documents (one or two, as in the Developer), then they are attached to the card, each task becomes a sub-task, and the card goes to the Developer, straight away or once a person approves the spec on the card: the trigger label is swapped for agent-ready. To change a spec, comment what to change and put the label back; the Developer sends the card back itself when something in the spec does not hold. It never writes code and never changes priority or estimates. A card with the discovery label (agent-discovery by default) gets a discovery instead: discovery.md (the direction, the screens and the technical analysis) and clickable prototypes of the main screens, which a person approves on the card; nothing is built from it, and the cards created as its children are specified from it.",
    runNow: 'Looking for cards with the trigger label now, including the ones already specified.',
    Settings: PmSettings,
    writesTo: WRITES,
  },
  developer: {
    name: 'Developer',
    summary: 'Turns agent-ready Jira cards into verified PRs and keeps them green until they close.',
    description:
      "Picks agent-ready cards from each project's Jira board, plans with the lead, has the reviewer check the plan and the diff, verifies with the repository commands (and, for a card with a spec, builds and verifies one task at a time, moving its sub-task, and checks that every acceptance criterion has its test) and opens a PR per changed repository. Then it follows each PR until it is merged or closed: it answers every review comment (fixing it, or declining it with a justification) and keeps the pipeline green, including quality gates such as SonarQube. Merging stays with humans.",
    runNow: 'Looking for agent-ready cards now. Cards already picked are not redone (that would open a second PR).',
    Settings: DeveloperSettings,
    writesTo: WRITES,
  },
  auditor: {
    name: 'Auditor',
    summary: 'Audits each repository by category (security, privacy, performance…) when its code moves.',
    description:
      "Audits every repository of the projects under Projects on its base branch, one category at a time, each with its own skill, model and interval, and only when the branch has new commits since that category's last audit. Results go to the Findings page; critical and high findings also go to the inbox. Read-only on the code.",
    runNow: 'Auditing every enabled category of every repository now, each as its own run.',
    Settings: AuditorSettings,
    writesTo: WRITES,
  },
  sentinel: {
    name: 'Sentinel',
    summary: "Runs each test environment's end-to-end suite, reproduces real failures and files them as bugs.",
    description:
      "Once a day per project with a test environment (Projects → Test environment): runs the project's end-to-end suite (Playwright, Cucumber or Cypress, found in its repositories), runs each failed test again on its own to rule out flakiness, reproduces the ones that keep failing in a browser, and files the real bugs on the project's board with screenshots, the HAR and the steps, or comments on the open bug. Every few hours it also explores what changed in the repositories checked for it, and sends what it confirms to the inbox, where a person turns it into a card.",
    runNow: 'Running the end-to-end suites and the explorations now.',
    Settings: SentinelSettings,
    writesTo: WRITES,
  },
  documenter: {
    name: 'Documenter',
    summary: "Documents each repository's architecture, business rules and flows, with diagrams, as a pull request.",
    description:
      "Documents every repository of the projects under Projects: architecture, modules, data model, entry points, security, state machines, critical flows, technical debt and one file per business domain, with Mermaid diagrams and a code reference for every rule. The first run writes it all; later ones update what the new commits touched. It writes only in the docs folder and opens one PR per repository, updating it while it is open. Merging stays with humans.",
    runNow: 'Documenting every repository now, whatever its interval or last commit.',
    Settings: DocumenterSettings,
    writesTo: WRITES,
  },
};
