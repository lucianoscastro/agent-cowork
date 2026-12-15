import { type Acervo, articleText } from './acervo.ts';
import type { Kind } from './areas.ts';

/**
 * What a document must hold by law, checked by code on every draft (docs/legal.md §8, phase 3), and the deadlines the
 * lawyer checks. A check finds the part by its usual words: it says a part is missing, never that a present one is right.
 */

export type Requirement = { label: string; test: RegExp; optional?: boolean };

export const REQUIREMENTS: Record<Kind, Requirement[]> = {
  parecer: [
    {
      label: 'Ementa ou resumo da conclusão no início',
      test: /\bementa\b|\bresumo\b|\bs[íi]ntese\b/i,
    },
    { label: 'Conclusão', test: /conclus[ãa]o|conclui-se|em conclus/i },
  ],
  // Decreto 70.235/1972, art. 16.
  impugnacao: [
    {
      label: 'Autoridade julgadora a que se dirige (Decreto 70.235/1972, art. 16, I)',
      test: /delegacia de julgamento|\bDRJ\b|autoridade julgadora|julgador/i,
    },
    {
      label: 'Qualificação do impugnante (art. 16, II)',
      test: /\bCNPJ\b|\bCPF\b/,
    },
    {
      label: 'Motivos de fato e de direito e os pontos de discordância (art. 16, III)',
      test: /dos fatos|do direito|fundamentos?/i,
    },
    {
      label: 'Diligências ou perícias pretendidas, com quesitos, ou a declaração de que não há (art. 16, IV)',
      test: /dilig[êe]ncia|per[íi]cia/i,
    },
    {
      label: 'Declaração sobre ação judicial com o mesmo objeto (art. 16, V)',
      test: /a[çc][ãa]o judicial|submetid[ao] (ao|à) (poder )?judici|via judicial/i,
    },
    { label: 'Pedido', test: /\brequer\b|\bpede\b|do pedido|dos pedidos/i },
  ],
  // CPC, art. 319; Lei 12.016/2009, arts. 1º, 6º e 7º.
  'mandado-de-seguranca': [
    {
      label: 'Juízo a que se dirige (CPC, art. 319, I)',
      test: /ju[íi]zo|\bvara\b|excelent[íi]ssim/i,
    },
    {
      label: 'Qualificação do impetrante (CPC, art. 319, II)',
      test: /\bCNPJ\b|\bCPF\b/,
    },
    {
      label: 'Autoridade coatora e a pessoa jurídica a que se vincula (Lei 12.016/2009, art. 6º)',
      test: /autoridade coatora/i,
    },
    {
      label: 'Direito líquido e certo (Lei 12.016/2009, art. 1º)',
      test: /direito l[íi]quido e certo/i,
    },
    {
      label: 'Fatos e fundamentos jurídicos do pedido (CPC, art. 319, III)',
      test: /dos fatos|do direito|fundamentos?/i,
    },
    {
      label: 'Pedido com suas especificações (CPC, art. 319, IV)',
      test: /do pedido|dos pedidos|\brequer\b/i,
    },
    { label: 'Valor da causa (CPC, art. 319, V)', test: /valor da causa/i },
    {
      label: 'Prova pré-constituída: os documentos que acompanham a inicial (Lei 12.016/2009, art. 6º)',
      test: /documentos?|\bdoc\.\s*\d|anexo/i,
    },
    {
      label: 'Pedido de liminar, se cabível (Lei 12.016/2009, art. 7º, III)',
      test: /liminar/i,
      optional: true,
    },
  ],
};

/**
 * The article that sets each kind's deadline. The checklist quotes it from the acervo at delivery, never from code or
 * memory: deadlines change (LC 227/2026 rewrote the PAF's), and the platform does not compute them.
 */
export const KIND_DEADLINES: Partial<Record<Kind, { norm: string; article: string; check: string }>> = {
  impugnacao: { norm: 'decreto-70235-1972', article: '15', check: 'Impugnação: confira a data da intimação e a contagem do prazo.' },
  'mandado-de-seguranca': { norm: 'lei-12016-2009', article: '23', check: 'Mandado de segurança: confira a data da ciência do ato impugnado e a contagem do prazo.' },
};

/** A kind's deadline for the checklist: the article's text as the acervo has it, or a pointer to the official source. */
export function kindDeadline(kind: Kind, acervo: Acervo): string | undefined {
  const d = KIND_DEADLINES[kind];
  if (!d) return undefined;
  const norm = acervo.byId.get(d.norm);
  const caput = norm && articleText(norm, d.article)[0]?.split('\n')[0].trim();
  return caput ? `${d.check} ${norm.sigla}, art. ${d.article}, no acervo de ${acervo.version.generatedAt}: “${caput}”` : `${d.check} O prazo não está no acervo: confira na fonte oficial.`;
}

/** The required parts a document lacks (optional ones apart). Exported for tests. */
export function missingParts(kind: Kind, text: string): Requirement[] {
  return REQUIREMENTS[kind].filter((r) => !r.optional && !r.test.test(text));
}

/** Sentences of a text that name a deadline or a date: each goes to the lawyer to check. Exported for tests. */
export function deadlineMentions(text: string, max = 15): string[] {
  // A line is a paragraph, a heading or a list item: a sentence never crosses it. Markdown marks are dropped.
  const sentences = text
    .split('\n')
    .map((l) => l.replace(/^\s*(?:#{1,6}|[-*+>]|\d+[.)]|\|)\s*/, '').replace(/\s+/g, ' ').trim())
    .flatMap((l) => l.split(/(?<=[.;:!?])\s+(?=[A-ZÀ-Ú(“"])/u))
    .map((s) => s.trim())
    .filter(Boolean);
  const found = sentences.filter((s) =>
    /\bprazos?\b|\b\d+\s*(?:\([^)]{1,20}\)\s*)?dias\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{1,2}º? de (janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro) de \d{4}\b/iu.test(
      s,
    ),
  );
  return [...new Set(found)].slice(0, max).map((s) => (s.length > 300 ? `${s.slice(0, 297)}…` : s));
}
