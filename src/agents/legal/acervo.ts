import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * An area's acervo: the official norms its agents read, as the pipeline writes them (docs/legal.md §4). Each norm is a
 * Markdown file whose articles start on their own line (`Art. 33.`); `_catalog.json` names each norm and its file.
 * Mounted read-only at /acervo/<area>.
 */

export const ACERVO_ROOT = process.env.ACERVO_DIR ?? '/acervo';
export const acervoDir = (area: string) => join(ACERVO_ROOT, area);

type CatalogNorm = {
  id: string;
  sigla: string;
  titulo: string;
  arquivo: string;
  fonte?: string;
  status?: string;
  data_conferencia?: string;
};
type Catalog = { gerado_em: string; normas: CatalogNorm[] };

/** A norm, its articles cut by number: every occurrence (the Constitution numbers its transitional articles again). */
export type Norm = CatalogNorm & {
  text: string;
  articles: Map<string, { start: number; end: number }[]>;
  transitionalAt: number;
};

export type Acervo = {
  dir: string;
  /** When the pipeline built it, and the hash of its catalog: recorded on every run and written in every document. */
  version: { generatedAt: string; catalogHash: string };
  norms: Norm[];
  byId: Map<string, Norm>;
};

/** The canonical key of an article number: `1º` → `1`, `1.000` → `1000`, `156-a` → `156-A`. */
export const articleKey = (n: string) =>
  n
    .replace(/[º°]|(?<=\d)o\b/g, '')
    .replace(/(?<=\d)\.(?=\d{3}\b)/g, '')
    .replace(/\.$/, '')
    .toUpperCase()
    .trim();

const ARTICLE_LINE = /^Art\.\s*(\d{1,3}(?:\.\d{3})*)\s*(?:[º°o](?![a-z]))?\.?\s*(?:-\s*([A-Z]{1,2})\b)?/gm;
const TRANSITIONAL = /^#{1,6}\s*ATO DAS DISPOSI[ÇC][ÕO]ES CONSTITUCIONAIS TRANSIT[ÓO]RIAS/m;

/** Cuts a norm's text into articles: each from its `Art. N` line to the next article or heading. Exported for tests. */
export function cutArticles(text: string): Map<string, { start: number; end: number }[]> {
  const starts = [...text.matchAll(ARTICLE_LINE)].map((m) => ({
    key: articleKey(m[2] ? `${m[1]}-${m[2]}` : m[1]),
    start: m.index,
  }));
  const headings = [...text.matchAll(/^#{1,6} /gm)].map((m) => m.index);
  const articles = new Map<string, { start: number; end: number }[]>();
  starts.forEach((s, i) => {
    const next = Math.min(starts[i + 1]?.start ?? text.length, headings.find((h) => h > s.start) ?? text.length);
    articles.set(s.key, [...(articles.get(s.key) ?? []), { start: s.start, end: next }]);
  });
  return articles;
}

const cache = new Map<string, { mtime: number; acervo: Acervo }>();

/** Loads an area's acervo (cached until its catalog changes); throws with a readable reason when it is missing. */
export function loadAcervo(dir: string): Acervo {
  const catalogFile = join(dir, '_catalog.json');
  if (!existsSync(catalogFile)) throw new Error(`no acervo at ${dir}: _catalog.json is missing (mount the area's acervo there, read-only)`);
  const mtime = statSync(catalogFile).mtimeMs;
  const hit = cache.get(dir);
  if (hit && hit.mtime === mtime) return hit.acervo;
  const raw = readFileSync(catalogFile);
  const catalog = JSON.parse(raw.toString('utf8')) as Catalog;
  if (!Array.isArray(catalog.normas)) throw new Error(`${catalogFile} has no "normas" list`);
  const norms = catalog.normas.map((n) => {
    const text = readFileSync(join(dir, n.arquivo), 'utf8');
    const transitional = TRANSITIONAL.exec(text);
    return {
      ...n,
      text,
      articles: cutArticles(text),
      transitionalAt: transitional ? transitional.index : -1,
    };
  });
  const acervo: Acervo = {
    dir,
    version: {
      generatedAt: catalog.gerado_em,
      catalogHash: createHash('sha256').update(raw).digest('hex').slice(0, 12),
    },
    norms,
    byId: new Map(norms.map((n) => [n.id, n])),
  };
  cache.set(dir, { mtime, acervo });
  return acervo;
}

/** The text of an article of a norm (every occurrence; `transitional` picks those of the ADCT), or none. */
export function articleText(norm: Norm, article: string, transitional?: boolean): string[] {
  const all = norm.articles.get(articleKey(article)) ?? [];
  const part = norm.transitionalAt < 0 || transitional === undefined ? all : all.filter((a) => a.start > norm.transitionalAt === transitional);
  return part.map((a) => norm.text.slice(a.start, a.end));
}
