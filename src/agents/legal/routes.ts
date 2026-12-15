import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { extname } from 'node:path';
import { AGENTS, agentSettings, audit, type Ctx, HttpError, Items, requiredText, route, wake } from '../../core.ts';
import { acervoDir, loadAcervo } from './acervo.ts';
import { AREAS, areaOf, type Kind, KINDS } from './areas.ts';
import { type Case, caseDir, documentName, documentPath, getCase, listCases, newCaseId, readStage, readStageFile, saveCase, templatePath, writeStage } from './cases.ts';
import { unzip } from './docx.ts';
import { caseUrl } from './flow.ts';
import { DOCUMENT_TYPES } from './reading.ts';

/**
 * The legal agents' API, for the Cases page: lawyers (members) open cases, read the stages, decide on the thesis and
 * download the deliverable; admins upload the firm's template and delete cases.
 */

/** Most a request with documents may carry: base64 grows them by a third. */
const MAX_UPLOAD = 40 * 1024 * 1024;
const MAX_DOCUMENTS = 20;

/** A JSON body up to `max` bytes (the core's reader stops at 1 MB, too little for documents). */
async function readJson(req: IncomingMessage, max: number): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) throw new HttpError(413, `The request is larger than ${Math.round(max / 1024 / 1024)} MB`);
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'The body must be a JSON object');
  }
}

const legalAgent = (v: unknown): string => {
  const agent = requiredText(v, 'agent');
  if (!AGENTS.includes(agent) || !AREAS.some((a) => a.agent === agent)) throw new HttpError(404, `No legal agent ${agent} in this instance`);
  return agent;
};

const caseOf = (agent: string, id: string): Case => {
  const c = getCase(legalAgent(agent), id);
  if (!c) throw new HttpError(404, 'No such case');
  return c;
};

const text = (o: Record<string, unknown>, k: string, max: number): string => {
  const v = o[k] ?? '';
  if (typeof v !== 'string') throw new HttpError(400, `${k} must be text`);
  if (v.length > max) throw new HttpError(400, `${k} is too long (at most ${max} characters)`);
  return v.trim();
};

/** A case as the list shows it. */
const summary = (c: Case) => ({
  agent: c.agent,
  id: c.id,
  kind: c.kind,
  title: c.title,
  state: c.state,
  dryRun: c.dryRun,
  createdBy: c.createdBy,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

/** The files a case offers for download, and their types. */
const DOWNLOADS: Record<string, string> = {
  'final.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'final.md': 'text/markdown; charset=utf-8',
  'checklist.md': 'text/markdown; charset=utf-8',
};

/** The acervo an area's agents read: its version and size, or null when it is not mounted. */
function acervoInfo(area: string) {
  try {
    const a = loadAcervo(acervoDir(area));
    return { ...a.version, norms: a.norms.length };
  } catch {
    return null;
  }
}

export function legalRoutes(): void {
  route(
    'GET',
    '/api/cases',
    () => {
      const agents = AREAS.filter((a) => AGENTS.includes(a.agent));
      return {
        agents: agents.map((a) => ({
          id: a.agent,
          name: a.name,
          kinds: a.kinds.map((k) => ({ id: k, name: KINDS[k] })),
          template: existsSync(templatePath(a.agent)),
          enabled: agentSettings(a.agent).enabled,
          acervo: acervoInfo(a.id),
        })),
        cases: agents
          .flatMap((a) => listCases(a.agent))
          .sort((x, y) => y.createdAt.localeCompare(x.createdAt))
          .map(summary),
      };
    },
    { member: true },
  );

  route(
    'POST',
    '/api/cases',
    async ({ req, user }: Ctx) => {
      const b = await readJson(req, MAX_UPLOAD);
      const agent = legalAgent(b.agent);
      const kind = requiredText(b.kind, 'kind') as Kind;
      if (!areaOf(agent).kinds.includes(kind)) throw new HttpError(400, `This agent does not write ${kind}`);
      const briefing = (b.briefing ?? {}) as Record<string, unknown>;
      const docs = Array.isArray(b.documents) ? (b.documents as { name?: unknown; data?: unknown }[]) : [];
      if (docs.length > MAX_DOCUMENTS) throw new HttpError(400, `At most ${MAX_DOCUMENTS} documents`);
      const now = new Date().toISOString();
      const c: Case = {
        id: newCaseId(),
        agent,
        kind,
        title: requiredText(text(b, 'title', 200), 'title'),
        briefing: {
          client: text(briefing, 'client', 2000),
          question: requiredText(text(briefing, 'question', 20_000), 'question'),
          facts: text(briefing, 'facts', 50_000),
          goal: text(briefing, 'goal', 5000),
          deadline: text(briefing, 'deadline', 500),
          restrictions: text(briefing, 'restrictions', 5000),
        },
        documents: [],
        state: 'queued',
        dryRun: agentSettings(agent).dryRun,
        createdBy: user,
        createdAt: now,
        updatedAt: now,
        runs: [],
      };
      const names = new Set<string>();
      const files = docs.map((d) => {
        const name = documentName(requiredText(d.name, 'document name'));
        if (!DOCUMENT_TYPES.includes(extname(name).toLowerCase())) throw new HttpError(400, `${name}: send ${DOCUMENT_TYPES.join(', ')} files`);
        if (names.has(name)) throw new HttpError(400, `Two documents named ${name}`);
        names.add(name);
        return {
          name,
          data: Buffer.from(requiredText(d.data, `${name} data`), 'base64'),
        };
      });
      mkdirSync(`${caseDir(agent, c.id)}/documents`, { recursive: true });
      for (const f of files) writeFileSync(documentPath(c, f.name), f.data);
      c.documents = files.map((f) => f.name);
      saveCase(c);
      audit(user, 'case.create', `${agent}: ${c.id} (${files.length} document(s))`);
      wake(agent);
      return summary(c);
    },
    { member: true },
  );

  route(
    'GET',
    '/api/cases/:agent/:id',
    (_c, [agent, id]) => {
      const c = caseOf(agent, id);
      const stages = ['dossier.md', 'research.md', 'thesis.md', 'thesis-approved.md', 'attack.md', 'final.md', 'checklist.md'];
      const reviews: unknown[] = [];
      for (let i = 0; readStage(c, `review-${i}.json`); i++) reviews.push(JSON.parse(readStage(c, `review-${i}.json`)!));
      let lastCheck: unknown;
      for (let i = 0; readStage(c, `check-${i}.json`); i++) lastCheck = JSON.parse(readStage(c, `check-${i}.json`)!);
      return {
        ...c,
        url: caseUrl(c),
        stages: Object.fromEntries(stages.map((s) => [s, readStage(c, s) ?? null])),
        reviews,
        check: lastCheck ?? null,
        docx: readStage(c, 'final.docx') !== undefined,
      };
    },
    { member: true },
  );

  route(
    'POST',
    '/api/cases/:agent/:id/decision',
    async ({ body, user }, [agent, id]) => {
      const c = caseOf(agent, id);
      if (c.state !== 'thesis') throw new HttpError(409, 'This case is not waiting for a decision on its thesis');
      const b = (await body()) as Record<string, unknown>;
      const action = b.action;
      if (action !== 'approve' && action !== 'reject') throw new HttpError(400, 'action must be approve or reject');
      const thesis = text(b, 'thesis', 100_000);
      const original = readStage(c, 'thesis.md') ?? '';
      const edited = action === 'approve' && Boolean(thesis) && thesis !== original.trim();
      if (edited) writeStage(c, 'thesis-approved.md', thesis);
      c.decision = {
        action,
        by: user,
        at: new Date().toISOString(),
        note: text(b, 'note', 10_000),
        edited,
      };
      c.state = action === 'approve' ? 'approved' : 'rejected';
      saveCase(c);
      // Out of the Inbox: the run that follows puts the deliverable there.
      new Items(agent, c.dryRun).done(c.id, {
        title: c.title,
        url: caseUrl(c),
        [action === 'approve' ? 'approvedBy' : 'rejectedBy']: user,
      });
      audit(user, `case.${action}`, `${agent}: ${c.id}${edited ? ' (thesis edited)' : ''}`);
      if (action === 'approve') wake(agent);
      return summary(c);
    },
    { member: true },
  );

  route(
    'GET',
    '/api/cases/:agent/:id/files/:name',
    ({ res, user }, [agent, id, name]) => {
      const c = caseOf(agent, id);
      const type = DOWNLOADS[name];
      const content = type ? readStageFile(c, name) : undefined;
      if (content === undefined) throw new HttpError(404, 'No such file yet');
      const ext = extname(name);
      const file = `${
        c.title
          .normalize('NFKD')
          .replace(/[^\w -]/g, '')
          .trim()
          .slice(0, 80) || c.id
      }${name.startsWith('checklist') ? ' - conferencia' : ''}${ext}`;
      audit(user, 'case.download', `${agent}: ${c.id} ${name}`);
      res.writeHead(200, {
        'content-type': type,
        'content-disposition': `attachment; filename="${file}"`,
      });
      res.end(content);
      return undefined;
    },
    { member: true },
  );

  route('PUT', '/api/cases/:agent/template', async ({ req, user }, [agent]) => {
    const a = legalAgent(agent);
    const b = await readJson(req, 15 * 1024 * 1024);
    const data = Buffer.from(requiredText(b.data, 'data'), 'base64');
    try {
      if (!unzip(data).has('word/document.xml')) throw new Error('word/document.xml is missing');
    } catch (err) {
      throw new HttpError(400, `Not a Word document (.docx or .dotx): ${(err as Error).message}`);
    }
    mkdirSync(caseDir(a, ''), { recursive: true });
    writeFileSync(templatePath(a), data);
    audit(user, 'case.template', `${a}: ${data.length} bytes`);
    return { template: true, size: statSync(templatePath(a)).size };
  });

  route('DELETE', '/api/cases/:agent/template', ({ user }, [agent]) => {
    const a = legalAgent(agent);
    rmSync(templatePath(a), { force: true });
    audit(user, 'case.template.delete', a);
    return { template: false };
  });

  // Client data goes for good: the backups keep it for their 7 days.
  route('DELETE', '/api/cases/:agent/:id', ({ user }, [agent, id]) => {
    const c = caseOf(agent, id);
    if (c.state === 'running') throw new HttpError(409, 'The case is running: stop its run first');
    rmSync(caseDir(c.agent, c.id), { recursive: true, force: true });
    new Items(c.agent, c.dryRun).forget(c.id);
    audit(user, 'case.delete', `${c.agent}: ${c.id}`);
    return { deleted: true };
  });
}
