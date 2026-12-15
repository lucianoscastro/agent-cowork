import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { env } from '../../core.ts';
import type { Kind } from './areas.ts';

/**
 * The cases: one folder each under DATA_DIR/cases/<agent>/<id>, client data the agents' user cannot read (isolation).
 * case.json holds the briefing and the state; documents/ what the lawyer sent; stages/ each stage's output, so a case
 * resumes where it stopped and nothing is redone.
 */

export type CaseState = 'queued' | 'running' | 'thesis' | 'approved' | 'delivered' | 'rejected' | 'failed';

export type Briefing = {
  /** Who the firm acts for. */
  client: string;
  question: string;
  facts: string;
  goal: string;
  deadline: string;
  restrictions: string;
};

export type Decision = {
  action: 'approve' | 'reject';
  by: string;
  at: string;
  note: string;
  edited: boolean;
};

export type Case = {
  id: string;
  agent: string;
  kind: Kind;
  title: string;
  briefing: Briefing;
  documents: string[];
  state: CaseState;
  dryRun: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  decision?: Decision;
  /** The acervo the case was researched on, recorded by the platform. */
  acervo?: { generatedAt: string; catalogHash: string };
  error?: string;
  runs: number[];
};

const ID = /^\d{8}-\d{6}-[0-9a-f]{4}$/;
/** A stage file: a name the platform gives, never a path. */
const STAGE_FILE = /^[\w.-]{1,80}$/;

export const caseDir = (agent: string, id: string) => join(env.paths.cases, agent, id);
export const validCaseId = (id: string) => ID.test(id);
/** The firm's Word template for an agent's documents (docx.ts), uploaded by an admin. */
export const templatePath = (agent: string) => join(env.paths.cases, agent, 'template.docx');

export function newCaseId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return `${stamp.slice(0, 8)}-${stamp.slice(8)}-${randomBytes(2).toString('hex')}`;
}

/** A case by its id, or undefined (an id that is not one, a folder without case.json). */
export function getCase(agent: string, id: string): Case | undefined {
  if (!validCaseId(id)) return undefined;
  const file = join(caseDir(agent, id), 'case.json');
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Case) : undefined;
}

/** Saves a case whole: written aside and renamed, so a crash never leaves half a file. */
export function saveCase(c: Case): Case {
  const dir = caseDir(c.agent, c.id);
  mkdirSync(join(dir, 'stages'), { recursive: true });
  c.updatedAt = new Date().toISOString();
  writeFileSync(join(dir, 'case.json.tmp'), JSON.stringify(c, null, 1));
  renameSync(join(dir, 'case.json.tmp'), join(dir, 'case.json'));
  return c;
}

/** The cases of an agent, newest first. */
export function listCases(agent: string): Case[] {
  const root = join(env.paths.cases, agent);
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter(validCaseId)
    .sort()
    .reverse()
    .flatMap((id) => getCase(agent, id) ?? []);
}

/** A stage's output, or undefined when the stage has not run. */
export function readStage(c: Case, name: string): string | undefined {
  if (!STAGE_FILE.test(name)) return undefined;
  const file = join(caseDir(c.agent, c.id), 'stages', name);
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
}

/** A stage's file as bytes (the .docx), or undefined. */
export function readStageFile(c: Case, name: string): Buffer | undefined {
  if (!STAGE_FILE.test(name)) return undefined;
  const file = join(caseDir(c.agent, c.id), 'stages', name);
  return existsSync(file) ? readFileSync(file) : undefined;
}

export function writeStage(c: Case, name: string, content: string | Buffer): void {
  if (!STAGE_FILE.test(name)) throw new Error(`bad stage file ${name}`);
  const dir = join(caseDir(c.agent, c.id), 'stages');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content);
}

/** A document's name as stored: its base name, letters, digits, dots, dashes and spaces only. */
export function documentName(name: string): string {
  const clean = basename(name)
    .normalize('NFKD')
    .replace(/[^\w. -]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
  if (!clean) throw new Error(`"${name}" is not a usable file name`);
  return clean;
}

export const documentPath = (c: Case, name: string) => join(caseDir(c.agent, c.id), 'documents', documentName(name));
