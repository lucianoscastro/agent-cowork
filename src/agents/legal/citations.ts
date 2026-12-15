import { type Acervo, articleKey, articleText, type Norm } from './acervo.ts';

/**
 * The citation checker (docs/legal.md §6): every norm and article a document cites, and every excerpt it quotes, checked
 * against the acervo by code. A quote is confirmed only when it is in the article it is attributed to; a norm the
 * acervo does not hold is never a silent pass.
 *
 * Read the way a lawyer reads: an article belongs to the norm written next to it ("LC 214/2025, art. 33" or "art. 33 da
 * LC 214"), else to the last norm named before it, or to the norm a table column is headed with; a quote belongs to the
 * last article named before it. A quote of one word, or of up to 3 words with no article named before it, is a term,
 * not an excerpt, and is left alone.
 */

export type CitationStatus = 'confirmed' | 'article-not-found' | 'quote-not-found' | 'outside-acervo' | 'unattributed';
export type Citation = {
  status: CitationStatus;
  /** The norm as written, and the acervo's id for it. */
  norm?: string;
  normId?: string;
  articles: string[];
  quote?: string;
  /** 1-based line in the document. */
  line: number;
  detail?: string;
};
export type CheckReport = {
  citations: Citation[];
  counts: Record<CitationStatus, number>;
  /** Confirmed over confirmed and failed (article or quote not found); 1 when there is nothing to check. */
  passRate: number;
};

// --- norms as written ---

type Ref = { kind: string; num?: string; year?: string };

const NUMBERED: [RegExp, string][] = [
  [/emenda constitucional|ec/, 'ec'],
  [/lei complementar|lc|lcp/, 'lc'],
  [/decreto-lei|dl/, 'dl'],
  [/decreto/, 'decreto'],
  [/lei/, 'lei'],
  [/res(?:\.|olu[çc][ãa]o)(?:\s+cgibs)?/, 'res'],
  [/minuta do ato conjunto(?:\s+rfb\/cgibs)?/, 'minuta'],
  [/ato conjunto(?:\s+rfb\/cgibs)?/, 'ato-conjunto'],
  [/atc(?:\s+rfb\/cgibs)?|ato t[ée]cnico conjunto(?:\s+rfb\/cgibs)?/, 'atc'],
  [/portaria conjunta(?:\s+mf\/cgibs)?/, 'portaria-conjunta'],
  [/instru[çc][ãa]o normativa(?:\s+rfb)?|in(?:\s+rfb)?/, 'in'],
];
/** Norms cited by name: the name is the key. */
const NAMED: [RegExp, string][] = [
  [/adct/, 'adct'],
  [/cf(?:\/88|\/1988)?|constitui[çc][ãa]o(?: federal)?(?: de 1988)?/, 'cf'],
  [/ctn|c[óo]digo tribut[áa]rio nacional/, 'ctn'],
  [/cpc|c[óo]digo de processo civil/, 'cpc'],
  [/cdc|c[óo]digo de defesa do consumidor/, 'cdc'],
  [/c[óo]digo civil|cc/, 'cc'],
  [/lindb/, 'lindb'],
  [/paf/, 'paf'],
  [/ripi/, 'ripi'],
  [/lei kandir/, 'lei kandir'],
  [/clt/, 'clt'],
];

const src = (pairs: [RegExp, string][]) => pairs.map(([re]) => re.source).join('|');
// A numbered norm: kind, then "nº" and the number, then "/2025" or ", de 16 de janeiro de 2025".
const NUMBERED_RE = new RegExp(
  String.raw`(?<![\p{L}\d])(${src(NUMBERED)})\.?(?:\s+n(?:\.|[º°o]\.?|úmero)?)?\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:\s*\/\s*(\d{4}))?(?:,?\s+de\s+(?:\d{1,2}[º°]?\s+de\s+[\p{L}]+\s+de\s+)?(\d{4}))?(?![\p{L}\d])`,
  'giu',
);
const NAMED_RE = new RegExp(String.raw`(?<![\p{L}\d])(${src(NAMED)})(?![\p{L}\d/])`, 'giu');
const BARE_WORDS = String.raw`decreto|lei complementar|lc|lei|res\.|resolu[çc][ãa]o`;
const BARE_RE = new RegExp(String.raw`(?<![\p{L}])(?:(?:o|a|do|da|no|na|pelo|pela|ao|à)\s+(${BARE_WORDS})(?![\p{L}\d-]|\s*n[º°o.]|\s*\d)|(${BARE_WORDS})(?=\s*,\s*arts?\.))`, 'giu');

const kindOf = (pairs: [RegExp, string][], word: string) => pairs.find(([re]) => new RegExp(`^(?:${re.source})$`, 'iu').test(word))?.[1];
const num = (n: string) => n.replace(/\./g, '').replace(/^0+(?=\d)/, '');

/** The norms named in a text, with where each starts and ends. Exported for tests. */
export function normRefs(text: string): (Ref & { at: number; end: number; written: string })[] {
  const out: (Ref & { at: number; end: number; written: string })[] = [];
  for (const m of text.matchAll(NUMBERED_RE)) {
    const kind = kindOf(NUMBERED, m[1].toLowerCase().replace(/\s+/g, ' '));
    if (kind)
      out.push({
        kind,
        num: num(m[2]),
        year: m[3] ?? m[4],
        at: m.index,
        end: m.index + m[0].length,
        written: m[0],
      });
  }
  for (const m of text.matchAll(NAMED_RE)) {
    // "Lei Kandir", "Código Civil": skip a name inside a numbered norm already found ("Lei 5.172").
    if (out.some((r) => m.index >= r.at && m.index < r.end)) continue;
    const kind = kindOf(NAMED, m[1].toLowerCase().replace(/\s+/g, ' '));
    if (kind)
      out.push({
        kind,
        at: m.index,
        end: m.index + m[0].length,
        written: m[0],
      });
  }
  // "o Decreto", "da LC", "(LC, art. 32)": a kind without its number, the last of that kind named before.
  for (const m of text.matchAll(BARE_RE)) {
    if (out.some((r) => m.index >= r.at && m.index < r.end)) continue;
    const word = m[1] ?? m[2];
    const kind = kindOf(NUMBERED, word.toLowerCase());
    const at = m.index + m[0].indexOf(word);
    if (kind) out.push({ kind, at, end: at + word.length, written: word });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The acervo's norms a reference can mean: by kind, number and year, as their catalog names them. */
function aliases(acervo: Acervo): Map<string, Norm[]> {
  const map = new Map<string, Norm[]>();
  const add = (key: string, n: Norm) => map.set(key, [...(map.get(key) ?? []).filter((x) => x !== n), n]);
  for (const n of acervo.norms) {
    // "CTN (Lei 5.172/1966)", "Decreto 70.235/1972 (PAF)", "RESOLUÇÃO CGIBS Nº 6/2026": every name the sigla and title give.
    for (const r of [...normRefs(n.sigla), ...normRefs(n.titulo)]) {
      if (r.kind === 'adct') continue;
      if (r.num) {
        add(`${r.kind}:${r.num}`, n);
        if (r.year) add(`${r.kind}:${r.num}:${r.year}`, n);
      } else add(r.kind, n);
    }
  }
  return map;
}

function resolve(ref: Ref, map: Map<string, Norm[]>): Norm[] {
  if (ref.kind === 'adct') return map.get('cf') ?? [];
  if (!ref.num) return map.get(ref.kind) ?? [];
  const exact = ref.year && map.get(`${ref.kind}:${ref.num}:${ref.year}`);
  if (exact) return exact;
  const loose = map.get(`${ref.kind}:${ref.num}`) ?? [];
  // A year that matches none of them names a norm the acervo does not hold.
  return ref.year ? loose.filter((n) => !/\d{4}/.test(n.sigla) || n.sigla.includes(ref.year!) || n.titulo.includes(ref.year!)) : loose;
}

// --- articles and quotes as written ---

const NUMBER = String.raw`\d{1,3}(?:\.\d{3})*(?:\s*[º°o](?![\p{L}]))?(?:-[A-Z]{1,2}(?![\p{L}]))?`;
// "art. 33", "arts. 28 a 36", "arts. 20, 26, 28 a 36, 531, § 1º, e 579 a 581", "artigo 5º, inciso XV, alínea b".
const ARTICLES_RE = new RegExp(
  String.raw`(?<![\p{L}])art(?:igo)?s?\.?\s*(${NUMBER}(?:(?:\s*,\s*|\s+e\s+|\s+a\s+|\s+ao\s+|\s*,?\s*(?:§§?\s*\d+[º°o]?(?:-[A-Z])?|par[áa]grafo [úu]nico|caput|inc(?:iso)?s?\.?\s*[IVXLC]+|[IVXLC]+\b|al[íi]nea\s+["“]?[a-z]["”]?|["“][a-z]["”])\s*)+${NUMBER})*)`,
  'giu',
);
const QUOTE_RE = /[“«]([^”»\n]{2,800})[”»]|"([^"\n]{2,800})"/g;

// What a citation names after its article: "§ 2º, I", "parágrafo único", "inciso XIV, alínea b". Roman numerals in
// capitals only, so a word is never read as one.
const TAIL_RE = /^(?:[\s,]*(?:§§?\s*\d+[º°o]?(?:-[A-Z])?|[Pp]ar[áa]grafo [úu]nico|caput|[Ii]nc(?:iso)?s?\.?\s*[IVXLC]+\b|[IVXLC]+\b|[Aa]l[íi]nea\s+["“]?[a-z]["”]?|["“][a-z]["”]))+/u;

/** The paragraph and the item an article citation names after its number, when it names them. Exported for tests. */
export function subParts(after: string): { paragraph?: string; item?: string } {
  const tail = TAIL_RE.exec(after)?.[0] ?? '';
  const p = /§\s*(\d+)[º°o]?(?:-([A-Z]))?|[Pp]ar[áa]grafo [úu]nico/u.exec(tail);
  const item = /(?:^|[\s,.])([IVXLC]+)\b/u.exec(tail.slice(p ? p.index + p[0].length : 0))?.[1];
  return {
    ...(p ? { paragraph: p[1] ? `${p[1]}${p[2] ? `-${p[2]}` : ''}` : 'único' } : {}),
    ...(item ? { item } : {}),
  };
}

/** Whether an article's text has the paragraph and the item cited: the item in that paragraph, or in the caput. */
function hasParts(article: string, { paragraph, item }: { paragraph?: string; item?: string }): boolean {
  const starts = [...article.matchAll(/^\s*(?:§\s*\d|[Pp]ar[áa]grafo [úu]nico)/gmu)].map((m) => m.index);
  let from = 0;
  let to = starts[0] ?? article.length;
  if (paragraph) {
    const [num, suffix] = paragraph.split('-');
    const head = paragraph === 'único' ? /^\s*par[áa]grafo [úu]nico/imu : new RegExp(String.raw`^\s*§\s*${num}[º°o]?${suffix ? `-${suffix}(?![A-Z])` : String.raw`(?![\d\-º°o])`}`, 'mu');
    const at = head.exec(article)?.index;
    if (at === undefined) return false;
    from = at;
    to = starts.find((s) => s > at) ?? article.length;
  }
  return !item || new RegExp(String.raw`^\s*${item}\s*[-–—]`, 'mu').test(article.slice(from, to));
}

/** Article numbers in a list: ranges keep both ends and what lies between. Exported for tests. */
export function articleList(list: string): { from: string; to?: string }[] {
  const cleaned = list.replace(/§§?\s*\d+[º°o]?(?:-[A-Z])?|par[áa]grafo [úu]nico|caput|inc(?:iso)?s?\.?\s*[IVXLC]+|al[íi]nea\s+["“]?[a-z]["”]?|["“][a-z]["”]|\b[IVXLC]+\b/giu, ' ');
  const parts = [...cleaned.matchAll(new RegExp(String.raw`(${NUMBER})(?:\s+a(?:o)?\s+(${NUMBER}))?`, 'gu'))];
  return parts.map((p) => ({
    from: articleKey(p[1]),
    ...(p[2] ? { to: articleKey(p[2]) } : {}),
  }));
}

/** The articles a list names in a norm, ranges expanded in the norm's order. */
function expand(norm: Norm, list: { from: string; to?: string }[]): string[] {
  const keys = [...norm.articles.keys()];
  return list.flatMap(({ from, to }) => {
    if (!to) return [from];
    const a = keys.indexOf(from);
    const b = keys.indexOf(to);
    return a >= 0 && b >= a ? keys.slice(a, b + 1) : [from, to];
  });
}

/** Text compared as a reader would: case, quote marks, dashes, spacing and Markdown emphasis apart. Exported for tests. */
export const normalize = (s: string) =>
  s
    .normalize('NFC')
    .replace(/[*_`]/g, '')
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/[“”«»"]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** Whether every fragment of a quote ("a … b") is in the text, in order. */
function contains(text: string, quote: string): boolean {
  const hay = normalize(text);
  let from = 0;
  for (const part of quote
    .split(/\s*(?:…|\.\.\.|\(\s*\.\.\.\s*\)|\[\s*\.\.\.\s*\])\s*/)
    .map(normalize)
    .filter(Boolean)) {
    const at = hay.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}

// --- the document ---

type Context = {
  norms: Norm[];
  written?: string;
  transitional?: boolean;
  articles: string[];
};

// What may stand between an article and its own norm: its paragraphs, items and letters, then "da", "do", "das"…
const OWN =
  /^[\s,]*(?:(?:§§?\s*\d+[º°o]?(?:-[A-Z])?|par[áa]grafo [úu]nico|caput|inc(?:iso)?s?\.?\s*[IVXLC]+|[IVXLC]+|al[íi]nea\s+["“]?[a-z]["”]?|["“][a-z]["”]|e)[\s,]*)*(?:d[aeo]s?|n[ao]s?|,)?\s*$/iu;

/** Splits a Markdown table row into its cells. */
const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');

/** Checks every citation of a Markdown document against the acervo. */
export function checkCitations(markdown: string, acervo: Acervo): CheckReport {
  const map = aliases(acervo);
  const citations: Citation[] = [];
  // "o Decreto", "a LC", "a Res.": the last norm of that kind named before, as a lawyer writes once it is named.
  const lastOfKind = new Map<string, Context>();
  const toContext = (ref: Ref & { written: string }): Context => {
    const ctx =
      ref.num || NAMED.some(([, k]) => k === ref.kind)
        ? {
            norms: resolve(ref, map),
            written: ref.written,
            transitional: ref.kind === 'adct' ? true : ref.kind === 'cf' ? false : undefined,
            articles: [],
          }
        : (lastOfKind.get(ref.kind) ?? {
            norms: [],
            written: ref.written,
            articles: [],
          });
    if (ref.num) lastOfKind.set(ref.kind, ctx);
    return ctx;
  };
  let carried: Context | undefined;
  let columns: (Context | undefined)[] | undefined;
  const lines = markdown.split('\n');
  lines.forEach((line, i) => {
    if (/^\s*#/.test(line)) {
      carried = undefined;
      columns = undefined;
      return;
    }
    const isRow = /^\s*\|.*\|\s*$/.test(line);
    if (!isRow) columns = undefined;
    if (isRow && /^\s*\|[\s:|-]+\|\s*$/.test(line)) return;
    // A table's first row heads its columns: a norm there is every cell's below it.
    if (isRow && !columns) {
      const next = lines[i + 1] ?? '';
      if (/^\s*\|[\s:|-]+\|\s*$/.test(next)) {
        columns = cells(line).map((c) => {
          const refs = normRefs(c);
          const norms = refs.flatMap((r) => resolve(r, map));
          return refs.length
            ? {
                norms,
                written: refs.map((r) => r.written).join(' / '),
                articles: [],
              }
            : undefined;
        });
        return;
      }
    }
    const segments = isRow ? cells(line).map((text, col) => ({ text, base: columns?.[col] })) : [{ text: line, base: undefined }];
    for (const { text, base } of segments) {
      let context: Context | undefined = base ? { ...base } : isRow ? undefined : carried;
      const refs = normRefs(text);
      type Event =
        | {
            at: number;
            kind: 'art';
            end: number;
            list: { from: string; to?: string }[];
            parts?: { paragraph?: string; item?: string };
            own?: Context;
            seen?: Context;
            named?: boolean;
          }
        | { at: number; kind: 'quote'; end: number; text: string }
        | {
            at: number;
            kind: 'norm';
            end: number;
            ctx: Context;
            consumed?: boolean;
          };
      const events: Event[] = [
        ...[...text.matchAll(ARTICLES_RE)].map((m) => ({
          at: m.index,
          end: m.index + m[0].length,
          kind: 'art' as const,
          list: articleList(m[1]),
        })),
        ...[...text.matchAll(QUOTE_RE)].map((m) => ({
          at: m.index,
          end: m.index + m[0].length,
          kind: 'quote' as const,
          text: m[1] ?? m[2],
        })),
        ...refs.map((ref) => ({
          at: ref.at,
          end: ref.end,
          kind: 'norm' as const,
          ctx: toContext(ref),
        })),
      ].sort((a, b) => a.at - b.at);
      // A single article's paragraph and item, read up to the next norm or quote ("art. 186, CC" names no item).
      for (const [k, e] of events.entries()) if (e.kind === 'art' && e.list.length === 1 && !e.list[0].to) e.parts = subParts(text.slice(e.end, events[k + 1]?.at ?? text.length));
      // Pass 1: each article's norm. "art. 26, § 1º, I, da Res. 6": the norm right after the article is its own.
      for (const [k, e] of events.entries()) {
        if (e.kind === 'norm') {
          if (!e.consumed) context = e.ctx;
          continue;
        }
        if (e.kind !== 'art') continue;
        const after = events[k + 1];
        if (after?.kind === 'norm' && OWN.test(text.slice(e.end, after.at))) {
          after.consumed = true;
          e.own = after.ctx;
          context = after.ctx;
        }
        e.named = Boolean(e.own) || refs.some((r) => r.at < e.at) || Boolean(base);
        if (!context) continue;
        const articles = context.norms.length ? [...new Set(context.norms.flatMap((n) => expand(n, e.list)))] : e.list.map((a) => a.from);
        context = { ...context, articles };
        e.seen = context;
      }
      // Pass 2: the citations, and each quote's article: the one named before it, or the one in parentheses right after it.
      let last: Context | undefined = base ? { ...base } : isRow ? undefined : carried;
      for (const [k, e] of events.entries()) {
        // A norm named after an article and before a quote, as in "o Decreto usa o “…”": the same article, in that norm.
        if (e.kind === 'norm') {
          if (!e.consumed)
            last = {
              ...e.ctx,
              articles: last?.articles.length ? last.articles : [],
            };
          continue;
        }
        if (e.kind === 'art') {
          if (e.seen) last = e.seen;
          // Only an article whose norm is written beside it, or heads its column, is checked: a carried norm may be wrong.
          if (!e.seen || !e.named) continue;
          const c = e.seen;
          if (!c.norms.length) {
            citations.push({
              status: 'outside-acervo',
              norm: c.written,
              articles: c.articles,
              line: i + 1,
              detail: 'not in the acervo: check it in the official source',
            });
            continue;
          }
          const missing = e.list.flatMap((a) => [a.from, ...(a.to ? [a.to] : [])]).filter((a) => !c.norms.some((n) => articleText(n, a, c.transitional).length));
          const parts = e.parts && (e.parts.paragraph || e.parts.item) ? e.parts : undefined;
          // The paragraph or item cited must be in the article: "art. 31, § 9º" of an article with three paragraphs is not.
          if (!missing.length && parts && !c.norms.some((n) => articleText(n, e.list[0].from, c.transitional).some((t) => hasParts(t, parts)))) {
            const named = [parts.paragraph && (parts.paragraph === 'único' ? 'parágrafo único' : `§ ${parts.paragraph}`), parts.item].filter(Boolean).join(', ');
            citations.push({
              status: 'article-not-found',
              norm: c.written,
              normId: c.norms[0].id,
              articles: c.articles,
              line: i + 1,
              detail: `no ${named} in art. ${e.list[0].from} of ${c.norms.map((n) => n.sigla).join(' / ')}`,
            });
            continue;
          }
          citations.push(
            missing.length
              ? {
                  status: 'article-not-found',
                  norm: c.written,
                  normId: c.norms[0].id,
                  articles: missing,
                  line: i + 1,
                  detail: `no art. ${missing.join(', ')} in ${c.norms.map((n) => n.sigla).join(' / ')}`,
                }
              : {
                  status: 'confirmed',
                  norm: c.written,
                  normId: c.norms[0].id,
                  articles: c.articles,
                  line: i + 1,
                },
          );
          continue;
        }
        // A quote of one word is a term, not an excerpt.
        if (e.text.trim().split(/\s+/).length < 2) continue;
        const next = events.slice(k + 1).find((x) => x.kind === 'art');
        const forward = next?.kind === 'art' && next.seen && /^\s*[”"»]?[\s,.;:]*\((?:[^)(]*?)$/.test(text.slice(e.end, next.at)) ? next.seen : undefined;
        const c = forward ?? last;
        if (!c?.articles.length) {
          // With no article to check it against, a quote of up to 3 words is a term (“split payment”), not an excerpt.
          if (e.text.trim().split(/\s+/).length <= 3) continue;
          citations.push({
            status: 'unattributed',
            quote: e.text,
            articles: [],
            line: i + 1,
            detail: 'no article is named before it',
          });
          continue;
        }
        if (!c.norms.length) {
          citations.push({
            status: 'outside-acervo',
            norm: c.written,
            articles: c.articles,
            quote: e.text,
            line: i + 1,
            detail: 'not in the acervo: check it in the official source',
          });
          continue;
        }
        const found = c.norms.some((n) => c.articles.some((a) => articleText(n, a, c.transitional).some((t) => contains(t, e.text))));
        citations.push({
          status: found ? 'confirmed' : 'quote-not-found',
          norm: c.written,
          normId: c.norms[0].id,
          articles: c.articles,
          quote: e.text,
          line: i + 1,
          ...(found
            ? {}
            : {
                detail: `not in art. ${c.articles.slice(0, 5).join(', ')}${c.articles.length > 5 ? '…' : ''} of ${c.norms.map((n) => n.sigla).join(' / ')}`,
              }),
        });
      }
      if (!isRow) carried = context;
    }
  });
  const counts = {
    confirmed: 0,
    'article-not-found': 0,
    'quote-not-found': 0,
    'outside-acervo': 0,
    unattributed: 0,
  } as Record<CitationStatus, number>;
  for (const c of citations) counts[c.status]++;
  const failed = counts['article-not-found'] + counts['quote-not-found'];
  return {
    citations,
    counts,
    passRate: counts.confirmed + failed ? counts.confirmed / (counts.confirmed + failed) : 1,
  };
}
