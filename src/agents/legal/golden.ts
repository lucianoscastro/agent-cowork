/**
 * The legal golden set: the firm's past cases, worked again as test cases, to compare models and prompts on questions
 * whose answer the firm already gave. Inside the container:
 *
 *   agentcowork-entrypoint node src/agents/legal/golden.ts <agent> <folder> [--settings <json>]
 *
 * `<folder>` holds one folder per past case: `case.json` ({ title, kind, briefing: { client, question, facts, goal,
 * deadline, restrictions } }), an optional `documents/` folder, and an optional `expected.md`, the firm's own document.
 * Each case runs to its thesis, which is approved as it is (by "golden"), then to its delivery. The report gives, per
 * case, the citation pass rate of the delivered document (and of the firm's own, when given), the required parts
 * missing, the blocking review findings left and the tokens. `--settings` is any part of the agent's settings, e.g. the
 * lead on another model. Calls never fall back to another provider: a switch would mix the comparison.
 *
 * The cases show up in Cases as test cases opened by "golden"; delete them there when done.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertBootstrap, env, noFallback, openDb, prepareIsolation, prepareRuntimeHomes, runsUsage, RUNTIME_HOSTS, startEgress } from '../../core.ts';
import { acervoDir, loadAcervo } from './acervo.ts';
import { areaOf, type Kind } from './areas.ts';
import { type Case, caseDir, documentName, documentPath, getCase, newCaseId, readStage, saveCase } from './cases.ts';
import { type CheckReport, checkCitations } from './citations.ts';
import { runCase } from './flow.ts';
import { missingParts } from './requirements.ts';
import './settings.ts';

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
if (process.getuid?.() === 0) {
  console.error('Run it through the entrypoint: docker exec <container> agentcowork-entrypoint node src/agents/legal/golden.ts …');
  process.exit(2);
}
const overrides = JSON.parse(option('--settings') ?? '{}') as Record<string, unknown>;
const [agent, folder] = args;
if (!agent || !folder) {
  console.error('Usage: node src/agents/legal/golden.ts <agent> <folder> [--settings <json>]');
  process.exit(2);
}
const area = areaOf(agent);

assertBootstrap();
prepareIsolation();
openDb(env.paths.db, env.secretKey);
prepareRuntimeHomes();
await startEgress();
await startEgress(() => RUNTIME_HOSTS, 'models');
noFallback();

const acervo = loadAcervo(acervoDir(area.id));
const rate = (r: CheckReport) => `${(r.passRate * 100).toFixed(0)}% (${r.counts.confirmed}/${r.counts.confirmed + r.counts['article-not-found'] + r.counts['quote-not-found'] + r.counts.unattributed})`;
const rows: string[] = [];
const report: Record<string, unknown>[] = [];

for (const name of readdirSync(folder).sort()) {
  const dir = join(folder, name);
  if (!existsSync(join(dir, 'case.json'))) continue;
  const past = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as { title: string; kind: Kind; briefing: Partial<Case['briefing']> };
  const now = new Date().toISOString();
  const c: Case = {
    id: newCaseId(),
    agent,
    kind: past.kind,
    title: `[golden] ${past.title}`,
    briefing: { client: '', question: '', facts: '', goal: '', deadline: '', restrictions: '', ...past.briefing },
    documents: [],
    state: 'queued',
    dryRun: true,
    createdBy: 'golden',
    createdAt: now,
    updatedAt: now,
    runs: [],
  };
  saveCase(c);
  const docs = join(dir, 'documents');
  if (existsSync(docs)) {
    mkdirSync(join(caseDir(agent, c.id), 'documents'), { recursive: true });
    for (const f of readdirSync(docs)) copyFileSync(join(docs, f), documentPath(c, f));
    c.documents = readdirSync(docs).map(documentName);
    saveCase(c);
  }
  console.error(`${name}: case ${c.id}`);
  await runCase(agent, c.id, overrides);
  let after = getCase(agent, c.id)!;
  if (after.state === 'thesis') {
    saveCase({ ...after, state: 'approved', decision: { action: 'approve', by: 'golden', at: new Date().toISOString(), note: '', edited: false } });
    await runCase(agent, c.id, overrides);
    after = getCase(agent, c.id)!;
  }
  const final = readStage(after, 'final.md');
  const check = final ? checkCitations(final, acervo) : undefined;
  const expected = existsSync(join(dir, 'expected.md')) ? checkCitations(readFileSync(join(dir, 'expected.md'), 'utf8'), acervo) : undefined;
  let lastReview: { findings: { severity: string }[] } | undefined;
  for (let i = 0; readStage(after, `review-${i}.json`); i++) lastReview = JSON.parse(readStage(after, `review-${i}.json`)!);
  const tokens = [...runsUsage(after.runs).values()].reduce((a, b) => a + b, 0);
  const missing = final ? missingParts(after.kind, final).map((m) => m.label) : [];
  const blocking = lastReview?.findings.filter((f) => f.severity === 'blocking').length ?? 0;
  report.push({ case: name, id: after.id, state: after.state, error: after.error, passRate: check?.passRate, counts: check?.counts, expectedPassRate: expected?.passRate, missing, blocking, tokens, runs: after.runs });
  rows.push(`| ${name} | ${after.state} | ${check ? rate(check) : '—'} | ${expected ? rate(expected) : '—'} | ${check?.counts['outside-acervo'] ?? '—'} | ${missing.length} | ${blocking} | ${(tokens / 1e6).toFixed(2)}M | ${after.runs.join(', ')} |`);
}

const out = join(env.paths.logs, 'golden', `${agent}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
mkdirSync(join(env.paths.logs, 'golden'), { recursive: true });
writeFileSync(out, JSON.stringify({ agent, acervo: acervo.version, overrides, cases: report }, null, 1));
console.log(`Acervo ${acervo.version.generatedAt} (${acervo.version.catalogHash})${Object.keys(overrides).length ? `, settings ${JSON.stringify(overrides)}` : ''}\n`);
console.log('| Case | State | Citations confirmed | Firm’s document | Outside the acervo | Required parts missing | Blocking findings | Tokens | Runs |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
console.log(rows.join('\n'));
console.log(`\nReport: ${out}`);
process.exit(0);
