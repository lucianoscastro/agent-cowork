import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentDir, forEachLimit, Items, log, MAX_ATTEMPTS, type ModelChoice, type ProviderId, read, renderPrompt, routeStatus, type Run, type RunEnd, runProvider, withRun } from '../../core.ts';
import { acervoDir, loadAcervo, type Acervo } from './acervo.ts';
import { areaOf, KINDS } from './areas.ts';
import { type Case, documentPath, getCase, listCases, readStage, saveCase, templatePath, writeStage } from './cases.ts';
import { type CheckReport, checkCitations } from './citations.ts';
import { toDocx } from './docx.ts';
import { documentText } from './reading.ts';
import { deadlineMentions, kindDeadline, missingParts, REQUIREMENTS, type Requirement } from './requirements.ts';
import type { LegalSettings } from './settings.ts';

/**
 * The legal flow (docs/legal.md §5): reading, research, thesis, adversary, then a stop for the lawyer; once the thesis is
 * approved, drafting, the checks and the review (at most limits.reviewCycles fixes), and the delivery with the list of
 * what the lawyer checks. Each role is its own read-only call that reaches only the model providers; the platform writes
 * every file. A stage whose output is saved is not redone, so a case resumes where it stopped.
 */

export const settingsOf = (agent: string) => read(`agents.${agent}` as 'agents.legal-tributario') as LegalSettings;
export const caseUrl = (c: Pick<Case, 'agent' | 'id'>) => `#/cases/${c.agent}/${c.id}`;

type Md = { markdown: string; summary: string };
const MD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { markdown: { type: 'string' }, summary: { type: 'string' } },
  required: ['markdown', 'summary'],
};
type Review = {
  findings: { severity: 'blocking' | 'minor'; text: string }[];
  // What the reviewer could not check, and why: absent in reviews saved before it.
  unchecked?: string[];
  summary: string;
};
const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          severity: { type: 'string', enum: ['blocking', 'minor'] },
          text: { type: 'string' },
        },
        required: ['severity', 'text'],
      },
    },
    unchecked: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
  },
  required: ['findings', 'unchecked', 'summary'],
};

/** The citations a check could not confirm (a norm outside the acervo is listed, not failed). */
const failures = (r: CheckReport) => r.citations.filter((c) => c.status === 'article-not-found' || c.status === 'quote-not-found' || c.status === 'unattributed');

/** The briefing as the agents read it. Exported for tests. */
export function briefingText(c: Case): string {
  const b = c.briefing;
  const part = (title: string, text: string) => (text.trim() ? `## ${title}\n\n${text.trim()}\n` : '');
  return [
    `# ${c.title}\n`,
    `Documento pedido: ${KINDS[c.kind]}\n`,
    part('Cliente (para quem o escritório atua)', b.client),
    part('Questão', b.question),
    part('Fatos', b.facts),
    part('Objetivo', b.goal),
    part('Prazo informado pelo advogado', b.deadline),
    part('Restrições', b.restrictions),
    c.documents.length ? `## Documentos enviados\n\n${c.documents.map((d) => `- ${d}`).join('\n')}\n` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** The acervo's own rules for agents (its prompts/_regras-comuns.md), when it has them. */
function areaRules(acervo: Acervo): string {
  try {
    const text = readFileSync(join(acervo.dir, 'prompts', '_regras-comuns.md'), 'utf8');
    return /```\n([\s\S]*?)```/.exec(text)?.[1].trim() ?? text.trim();
  } catch {
    return '';
  }
}

/** One role's call: read-only, in a folder of its own with the case files it may read, reaching only the model providers. */
async function ask<T>(run: Run, role: ModelChoice, label: string, prompt: string, schema: object, files: Record<string, string>, avoid?: ProviderId[]) {
  const dir = agentDir('legal');
  try {
    mkdirSync(join(dir, 'caso'));
    // New files only: the folder is the agents' too, and a link planted there must not be followed.
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, 'caso', name), text, { flag: 'wx' });
    return await runProvider<T>(role.provider, {
      run,
      label,
      prompt,
      schema,
      cwd: dir,
      mode: 'read-only',
      model: role.model,
      network: 'models',
      avoid,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A stage's output: saved, or made now and saved. */
async function stage(run: Run, c: Case, file: string, name: string, make: () => Promise<string>): Promise<string> {
  const saved = readStage(c, file);
  if (saved !== undefined) return saved;
  run.stage(name);
  const out = await make();
  writeStage(c, file, out);
  return out;
}

/** The text of every document of the case, with its page marks. */
async function documentsText(c: Case, signal: AbortSignal): Promise<string> {
  const parts: string[] = [];
  for (const name of c.documents) parts.push(await documentText(documentPath(c, name), name, signal));
  return parts.join('\n\n---\n\n');
}

/** What every stage prompt is told: the area, the document and the parts the law requires of it, the acervo and its rules. */
function promptVars(c: Case, acervo: Acervo): Record<string, string> {
  const area = areaOf(c.agent);
  const parts = REQUIREMENTS[c.kind].map((r) => `- ${r.label}${r.optional ? ' (se cabível)' : ''}`).join('\n');
  return { area: area.name, kind: KINDS[c.kind], parts, acervo: acervo.dir, rules: areaRules(acervo), adversary: area.adversary };
}

/** Stages 1 to 4, then the stop: the thesis and the attack wait for the lawyer. */
async function toThesis(run: Run, c: Case, cfg: LegalSettings, acervo: Acervo): Promise<RunEnd> {
  const vars = promptVars(c, acervo);
  const briefing = briefingText(c);
  const documents = c.documents.length ? await stage(run, c, 'documents.md', 'Reading the documents', () => documentsText(c, run.signal)) : '';
  const dossier = documents
    ? await stage(run, c, 'dossier.md', 'Reading', async () => {
        const prompt = await renderPrompt('legal/reader', vars);
        return (
          await ask<Md>(run, cfg.research, 'reader', prompt, MD_SCHEMA, {
            'briefing.md': briefing,
            'documentos.md': documents,
          })
        ).output.markdown;
      })
    : '';
  const facts = {
    'briefing.md': briefing,
    ...(dossier && { 'dossie.md': dossier }),
  };
  const research = await stage(run, c, 'research.md', 'Research', async () => {
    const prompt = await renderPrompt('legal/research', vars);
    return (await ask<Md>(run, cfg.research, 'research', prompt, MD_SCHEMA, facts)).output.markdown;
  });
  let leadProvider: ProviderId = cfg.lead.provider;
  const thesis = await stage(run, c, 'thesis.md', 'Thesis', async () => {
    const prompt = await renderPrompt('legal/thesis', vars);
    const result = await ask<Md>(run, cfg.lead, 'thesis', prompt, MD_SCHEMA, {
      ...facts,
      'pesquisa.md': research,
    });
    leadProvider = result.provider ?? leadProvider;
    return result.output.markdown;
  });
  // The adversary reads the thesis, never the lead's reasoning, and runs on another provider when one is free.
  await stage(run, c, 'attack.md', 'Adversary', async () => {
    const prompt = await renderPrompt('legal/adversary', vars);
    return (await ask<Md>(run, cfg.adversary, 'adversary', prompt, MD_SCHEMA, { ...facts, 'tese.md': thesis }, [leadProvider])).output.markdown;
  });
  return {
    status: 'waiting',
    summary: 'Tese e contraditório prontos: aguardam o advogado.',
  };
}

/** Stages 5 to 7: draft, checks and review, delivery. */
async function toDelivery(run: Run, c: Case, cfg: LegalSettings, acervo: Acervo): Promise<RunEnd> {
  const vars = promptVars(c, acervo);
  const thesis = readStage(c, 'thesis-approved.md') ?? readStage(c, 'thesis.md') ?? '';
  const facts = {
    'briefing.md': briefingText(c),
    ...(readStage(c, 'dossier.md') && {
      'dossie.md': readStage(c, 'dossier.md')!,
    }),
    'pesquisa.md': readStage(c, 'research.md') ?? '',
    'tese-aprovada.md': thesis,
    'contraditorio.md': readStage(c, 'attack.md') ?? '',
    ...(c.decision?.note && { 'nota-do-advogado.md': c.decision.note }),
  };
  let draft = await stage(run, c, 'draft-0.md', 'Drafting', async () => {
    const prompt = await renderPrompt('legal/draft', { ...vars, fixes: '' });
    return (await ask<Md>(run, cfg.lead, 'draft', prompt, MD_SCHEMA, facts)).output.markdown;
  });
  let check: CheckReport;
  let missing: Requirement[];
  let review: Review = { findings: [], summary: '' };
  for (let cycle = 0; ; cycle++) {
    run.checkpoint();
    check = checkCitations(draft, acervo);
    missing = missingParts(c.kind, draft);
    writeStage(c, `check-${cycle}.json`, JSON.stringify(check, null, 1));
    const reviewed = readStage(c, `review-${cycle}.json`);
    if (reviewed) review = JSON.parse(reviewed) as Review;
    else {
      run.stage(`Review ${cycle + 1}`);
      const prompt = await renderPrompt('legal/review', vars);
      // The reviewer reads the draft and the facts, not the thesis stages' reasoning.
      const files = {
        'briefing.md': facts['briefing.md'],
        ...(facts['dossie.md'] && { 'dossie.md': facts['dossie.md'] }),
        'minuta.md': draft,
      };
      review = (await ask<Review>(run, cfg.reviewer, `review-${cycle + 1}`, prompt, REVIEW_SCHEMA, files, [cfg.lead.provider])).output;
      writeStage(c, `review-${cycle}.json`, JSON.stringify(review, null, 1));
    }
    const blocking = review.findings.filter((f) => f.severity === 'blocking');
    const failed = failures(check);
    run.event('info', `Cycle ${cycle + 1}: ${check.counts.confirmed} citations confirmed, ${failed.length} not, ${missing.length} required part(s) missing, ${blocking.length} blocking finding(s)`);
    if ((!failed.length && !missing.length && !blocking.length) || cycle >= cfg.limits.reviewCycles) break;
    const fixes = [
      ...failed.map(
        (f) =>
          `- Linha ${f.line}: ${f.norm ?? 'norma não identificada'}${f.articles.length ? `, art. ${f.articles.join(', ')}` : ''}${f.quote ? ` — trecho “${f.quote}”` : ''}: ${f.detail ?? f.status}. Corrija a citação conforme o texto do acervo, ou retire a aspa se não for literal.`,
      ),
      ...missing.map((m) => `- Falta a parte exigida: ${m.label}.`),
      ...blocking.map((f) => `- Revisor: ${f.text}`),
    ].join('\n');
    draft = await stage(run, c, `draft-${cycle + 1}.md`, `Fix ${cycle + 1}`, async () => {
      const prompt = await renderPrompt('legal/draft', {
        ...vars,
        fixes: `## Fixes to make\n\nFix each point below, then return the whole document.\n\n${fixes}`,
      });
      return (
        await ask<Md>(run, cfg.lead, `fix-${cycle + 1}`, prompt, MD_SCHEMA, {
          ...facts,
          'minuta.md': draft,
        })
      ).output.markdown;
    });
  }

  run.stage('Delivery');
  const base = `Base: acervo de normas oficiais conferido em ${acervo.version.generatedAt} (catálogo ${acervo.version.catalogHash}). Citações conferidas pela plataforma: ${check.counts.confirmed} confirmada(s), ${failures(check).length} não confirmada(s), ${check.counts['outside-acervo']} fora do acervo.`;
  const final = `${draft.trimEnd()}\n\n---\n\n*${base}*\n`;
  writeStage(c, 'final.md', final);
  const checklist = deliveryChecklist(
    c,
    acervo,
    final,
    check,
    missing.map((m) => m.label),
    review,
  );
  writeStage(c, 'checklist.md', checklist);
  const template = templatePath(c.agent);
  let docx: Buffer;
  try {
    docx = toDocx(final, readTemplate(template));
  } catch (err) {
    run.event('warn', `The firm's template could not be used (${(err as Error).message}); the document uses the plain one`);
    docx = toDocx(final);
  }
  writeStage(c, 'final.docx', docx);
  const failed = failures(check).length;
  return {
    status: 'done',
    summary: `${KINDS[c.kind]} pronto: ${check.counts.confirmed} citação(ões) confirmada(s), ${failed} não confirmada(s), ${missing.length} parte(s) exigida(s) faltando.`,
  };
}

/** What the lawyer checks before signing, written by the platform: never by the model. Exported for tests. */
export function deliveryChecklist(c: Case, acervo: Acervo, text: string, check: CheckReport, missing: string[], review: Review): string {
  const lines: string[] = [`# Lista de conferência — ${c.title}`, ''];
  const section = (title: string, items: string[]) => items.length && lines.push(`## ${title}`, '', ...items.map((i) => `- [ ] ${i}`), '');
  section(
    'Citações não confirmadas no acervo',
    failures(check).map(
      (f) => `Linha ${f.line}: ${f.norm ?? 'norma não identificada'}${f.articles.length ? `, art. ${f.articles.join(', ')}` : ''}${f.quote ? ` — “${f.quote}”` : ''} (${f.detail ?? f.status})`,
    ),
  );
  section('Normas fora do acervo: confira na fonte oficial', [
    ...new Set(check.citations.filter((x) => x.status === 'outside-acervo').map((x) => `${x.norm}${x.articles.length ? `, art. ${x.articles.join(', ')}` : ''}`)),
  ]);
  section('Partes exigidas que faltam', missing);
  section('Prazos e datas: confira cada um (a plataforma não calcula prazos)', [kindDeadline(c.kind, acervo), ...deadlineMentions(text)].filter((d) => d !== undefined));
  section(
    'Apontamentos do revisor que ficaram',
    review.findings.map((f) => `${f.severity === 'blocking' ? '[bloqueante] ' : ''}${f.text}`),
  );
  section('O que o revisor não conseguiu conferir', review.unchecked ?? []);
  section('Sempre', [
    'Confira cada dispositivo citado no link oficial (o acervo não substitui o DOU) e se houve alteração posterior à data do acervo.',
    'Confira os fatos, valores e datas com os documentos do cliente.',
    'Revise, ajuste e assine: o agente não protocola, não envia e não assina nada.',
  ]);
  return lines.join('\n');
}

const readTemplate = (file: string): Buffer | undefined => {
  try {
    return readFileSync(file);
  } catch {
    return undefined;
  }
};

/** Runs a case from where it stopped, and mirrors its state in the Inbox. `overrides`: other settings (the golden set). */
export async function runCase(agent: string, id: string, overrides: Partial<LegalSettings> = {}): Promise<void> {
  const c = getCase(agent, id);
  if (!c || (c.state !== 'queued' && c.state !== 'approved')) return;
  const cfg = { ...settingsOf(agent), ...overrides };
  const items = new Items(agent, c.dryRun);
  const approved = c.state === 'approved';
  const acervo = loadAcervo(acervoDir(areaOf(agent).id));
  c.state = 'running';
  c.acervo = acervo.version;
  saveCase(c);
  const end = await withRun(
    {
      agent,
      item: c.id,
      url: caseUrl(c),
      title: c.title,
      dryRun: c.dryRun,
      timeoutMs: cfg.limits.runMinutes * 60_000,
    },
    (run) => {
      c.runs.push(run.id);
      saveCase(c);
      return approved ? toDelivery(run, c, cfg, acervo) : toThesis(run, c, cfg, acervo);
    },
  );
  const entry = { title: c.title, url: caseUrl(c) };
  if (end.status === 'waiting') {
    c.state = 'thesis';
    items.wait(c.id, {
      ...entry,
      reason: 'Tese pronta, com o contraditório: aprove, edite ou rejeite.',
    });
  } else if (end.status === 'done') {
    c.state = 'delivered';
    items.human(c.id, {
      ...entry,
      reason: `${end.summary} Confira a lista de conferência, revise e assine.`,
    });
  } else {
    c.state = 'failed';
    c.error = end.summary ?? end.status;
    if (end.status === 'killed') items.stopped(c.id, entry);
    else items.fail(c.id, c.error, entry);
  }
  saveCase(c);
}

/** Why a legal agent waits: its lead's provider (and every fallback) is paused or not connected. */
export function legalBlocked(agent: string): { reason: string; paused?: boolean } | undefined {
  const p = routeStatus(settingsOf(agent).lead.provider);
  return p.ready ? undefined : { reason: `Lead: ${p.reason}`, paused: p.paused };
}

/**
 * One cycle of a legal agent: cases a Retry from the Inbox puts back, and cases a usage limit stopped (they never
 * reach the Inbox: they run again once the providers are back), then every case queued or approved. A case the lawyer
 * decided on is woken at once (routes.ts); the poll is the fallback. The golden set's cases are its own (golden.ts).
 */
export async function pollLegal(agent: string): Promise<void> {
  const cfg = settingsOf(agent);
  const cases = listCases(agent).filter((c) => c.createdBy !== 'golden');
  for (const c of cases) {
    const item = new Items(agent, c.dryRun).get(c.id);
    const retried = (c.state === 'failed' || c.state === 'running') && item?.status === 'waiting' && item.data.resume;
    const limited = c.state === 'failed' && item?.status === 'failed' && item.attempts < MAX_ATTEMPTS;
    if (retried || limited) {
      c.state = c.decision?.action === 'approve' ? 'approved' : 'queued';
      delete c.error;
      saveCase(c);
    }
  }
  const due = cases.filter((c) => c.state === 'queued' || c.state === 'approved');
  if (due.length) log(`${agent}: ${due.length} case(s) to work on`);
  await forEachLimit(due, cfg.concurrency, (c) => runCase(agent, c.id).catch((err) => log(`${agent}: case ${c.id} failed:`, (err as Error).message)));
}

/** A run a restart cut: its case goes back to where it was, to run again. */
export function restartCase(agent: string, id: string): void {
  const c = getCase(agent, id);
  // A golden case belongs to its replay, which may still be running in its own process.
  if (c?.state !== 'running' || c.createdBy === 'golden') return;
  c.state = c.decision?.action === 'approve' ? 'approved' : 'queued';
  saveCase(c);
}
