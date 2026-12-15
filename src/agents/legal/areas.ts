/**
 * The areas of law: one agent each (`legal-<area>`), its acervo at /acervo/<area>, and the documents it writes. The
 * flow, the checks and the prompts are shared (docs/legal.md §2: an area is data, not code).
 */

/** What a case asks for: an opinion, or a pleading with its own required parts (requirements.ts). */
export const KINDS = {
  parecer: 'Parecer',
  impugnacao: 'Impugnação (processo administrativo fiscal)',
  'mandado-de-seguranca': 'Mandado de segurança',
} as const;
export type Kind = keyof typeof KINDS;

export type Area = {
  id: string;
  /** The agent's id and name. */
  agent: string;
  name: string;
  /** Who argues against the client, as the adversary stage plays it. */
  adversary: string;
  kinds: Kind[];
};

export const AREAS: Area[] = [
  {
    id: 'tributario',
    agent: 'legal-tributario',
    name: 'Tax lawyer',
    adversary: 'a Fazenda Pública (o fisco: Receita Federal, Comitê Gestor do IBS, PGFN), com a leitura mais restritiva ao contribuinte que as normas admitem',
    kinds: ['parecer', 'impugnacao', 'mandado-de-seguranca'],
  },
  {
    id: 'civil',
    agent: 'legal-civil',
    name: 'Civil lawyer',
    adversary: 'a parte contrária, com a leitura das normas mais favorável a ela',
    kinds: ['parecer'],
  },
];

export const areaOf = (agent: string): Area => {
  const area = AREAS.find((a) => a.agent === agent);
  if (!area) throw new Error(`Unknown legal agent ${agent}`);
  return area;
};
