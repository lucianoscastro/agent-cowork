import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';

// The legal agents read DATA_DIR and ACERVO_DIR when they load: set both before importing them.
const ROOT = mkdtempSync(join(tmpdir(), 'acw-legal-'));
process.env.DATA_DIR = join(ROOT, 'data');
process.env.ACERVO_DIR = join(ROOT, 'acervo');

/**
 * A small acervo in the pipeline's format, with real excerpts of public law (Brazilian statutes are public domain):
 * the split payment articles of LC 214/2025, CTN art. 3, the Constitution with its transitional acts (whose article
 * numbers start again), the writ of mandamus law and the tax administrative procedure (PAF).
 */
const NORMS: Record<string, { sigla: string; titulo: string; text: string }> = {
  'lc-214-2025': {
    sigla: 'LC 214/2025',
    titulo: 'LEI COMPLEMENTAR Nº 214, DE 16 DE JANEIRO DE 2025',
    text: `# LEI COMPLEMENTAR Nº 214, DE 16 DE JANEIRO DE 2025

Art. 31. Nas transações de pagamento relativas a operações com bens ou com serviços, os prestadores de serviços de pagamento eletrônico e as instituições operadoras de sistemas de pagamentos deverão segregar e recolher ao Comitê Gestor do IBS e à RFB, no momento da liquidação financeira da transação (split payment), os valores do IBS e da CBS, de acordo com o disposto nesta Subseção.

§ 1º Os procedimentos do split payment previstos nesta Subseção compreendem: (Redação dada pela Lei Complementar nº 227, de 2026)

Art. 32. O procedimento padrão do split payment obedecerá ao disposto neste artigo.

Art. 33. O procedimento simplificado do split payment será opcional e obedecerá ao disposto neste artigo. (Redação dada pela Lei Complementar nº 227, de 2026)

§ 2º O percentual de que trata o § 1º deste artigo:

I - será estabelecido pelo Comitê Gestor do IBS, para o IBS, e pela RFB, para a CBS, vedada a aplicação de procedimento simplificado para apenas um desses tributos;
`,
  },
  'ctn-1966': {
    sigla: 'CTN (Lei 5.172/1966)',
    titulo: 'LEI Nº 5.172, DE 25 DE OUTUBRO DE 1966',
    text: `# LEI Nº 5.172, DE 25 DE OUTUBRO DE 1966

Art. 3º Tributo é toda prestação pecuniária compulsória, em moeda ou cujo valor nela se possa exprimir, que não constitua sanção de ato ilícito, instituída em lei e cobrada mediante atividade administrativa plenamente vinculada.
`,
  },
  'cf-1988': {
    sigla: 'CF/88',
    titulo: 'CONSTITUIÇÃO DA REPÚBLICA FEDERATIVA DO BRASIL DE 1988',
    text: `# CONSTITUIÇÃO DA REPÚBLICA FEDERATIVA DO BRASIL DE 1988

Art. 1º A República Federativa do Brasil, formada pela união indissolúvel dos Estados e Municípios e do Distrito Federal, constitui-se em Estado Democrático de Direito e tem como fundamentos:

## ATO DAS DISPOSIÇÕES CONSTITUCIONAIS TRANSITÓRIAS

Art. 1º O Presidente da República, o Presidente do Supremo Tribunal Federal e os membros do Congresso Nacional prestarão o compromisso de manter, defender e cumprir a Constituição, no ato e na data de sua promulgação.
`,
  },
  'lei-12016-2009': {
    sigla: 'Lei 12.016/2009 (Mandado de Segurança)',
    titulo: 'LEI Nº 12.016, DE 7 DE AGOSTO DE 2009',
    text: `# LEI Nº 12.016, DE 7 DE AGOSTO DE 2009

Art. 23. O direito de requerer mandado de segurança extinguir-se-á decorridos 120 (cento e vinte) dias, contados da ciência, pelo interessado, do ato impugnado.
`,
  },
  'decreto-70235-1972': {
    sigla: 'Decreto 70.235/1972 (PAF)',
    titulo: 'DECRETO Nº 70.235, DE 6 DE MARÇO DE 1972',
    text: `# DECRETO Nº 70.235, DE 6 DE MARÇO DE 1972

Art. 15. A impugnação, formalizada por escrito e instruída com os documentos em que se fundamentar, será apresentada ao órgão preparador no prazo de 20 (vinte) dias úteis, contado da data em que for feita a intimação da exigência. (Redação dada pela Lei Complementar nº 227, de 2026)

Art. 16. A impugnação mencionará:

I - a autoridade julgadora a quem é dirigida;

II - a qualificação do impugnante;

III - os motivos de fato e de direito em que se fundamenta, os pontos de discordância e as razões e provas que possuir;

IV - as diligências, ou perícias que o impugnante pretenda sejam efetuadas, expostos os motivos que as justifiquem, com a formulação dos quesitos referentes aos exames desejados, assim como, no caso de perícia, o nome, o endereço e a qualificação profissional do seu perito.

V - se a matéria impugnada foi submetida à apreciação judicial, devendo ser juntada cópia da petição.
`,
  },
};

const ACERVO = join(process.env.ACERVO_DIR, 'tributario');
mkdirSync(join(ACERVO, 'normas'), { recursive: true });
mkdirSync(join(ACERVO, 'prompts'), { recursive: true });
for (const [id, n] of Object.entries(NORMS)) writeFileSync(join(ACERVO, 'normas', `${id}.md`), n.text);
writeFileSync(
  join(ACERVO, '_catalog.json'),
  JSON.stringify({
    gerado_em: '2026-12-14',
    normas: Object.entries(NORMS).map(([id, n]) => ({
      id,
      sigla: n.sigla,
      titulo: n.titulo,
      arquivo: `normas/${id}.md`,
    })),
  }),
);
writeFileSync(join(ACERVO, 'prompts', '_regras-comuns.md'), '# Regras\n\n```\nResponda só com base no acervo.\n```\n');

const { articleText, cutArticles, loadAcervo } = await import('../src/agents/legal/acervo.ts');
const { checkCitations } = await import('../src/agents/legal/citations.ts');
const { deadlineMentions, missingParts } = await import('../src/agents/legal/requirements.ts');
const { docxText, markdownBody, toDocx, unzip, zip } = await import('../src/agents/legal/docx.ts');
const { pdfPages } = await import('../src/agents/legal/reading.ts');
const { getCase, newCaseId, readStage, saveCase, validCaseId, documentName } = await import('../src/agents/legal/cases.ts');
const { deliveryChecklist, pollLegal } = await import('../src/agents/legal/flow.ts');
const { openDb, Items, setSecret } = await import('../src/db.ts');
const { SECRETS, write } = await import('../src/config.ts');
const { networkEnv, proxyEnv, startEgress } = await import('../src/egress.ts');

openDb(join(process.env.DATA_DIR, 'db'), 'test-secret-key-0123456789');

test('acervo: articles are cut by number, the transitional acts apart, with the version recorded', () => {
  const cut = cutArticles('Art. 1º Um.\n\nArt. 29-A. Dois.\n\n## Seção\n\nTexto solto.\n\nArt. 1.000. Três.\n');
  assert.deepEqual([...cut.keys()], ['1', '29-A', '1000']);
  const acervo = loadAcervo(ACERVO);
  assert.equal(acervo.version.generatedAt, '2026-12-14');
  assert.match(acervo.version.catalogHash, /^[0-9a-f]{12}$/);
  const cf = acervo.byId.get('cf-1988')!;
  assert.match(articleText(cf, '1', false)[0], /República Federativa/);
  assert.match(articleText(cf, '1', true)[0], /prestarão o compromisso/);
  assert.equal(articleText(cf, '1').length, 2, 'both articles 1 without a side');
  assert.throws(() => loadAcervo(join(ROOT, 'nowhere')), /no acervo at .*_catalog\.json is missing/);
});

const OPINION = `# Parecer

## Ementa

Split payment da CBS e do IBS.

O art. 31 da LC 214/2025 manda segregar e recolher “no momento da liquidação financeira da transação (split payment)”.

Conforme LC 214/2025, art. 33, § 2º, I, o percentual “será estabelecido pelo Comitê Gestor do IBS, para o IBS, e pela RFB, para a CBS”.

Os arts. 31 a 33 da LC 214/2025 regem o tema.

Tributo é prestação compulsória “que não constitua sanção de ato ilícito” (CTN, art. 3º).

O ADCT, art. 1º, fala em “prestarão o compromisso de manter, defender e cumprir a Constituição”.

A Lei 12.016/2009, art. 23, fixa “120 (cento e vinte) dias”.

| Tema | LC 214/2025 |
| --- | --- |
| Procedimento padrão | art. 32 |

A Lei 9.999/2030, art. 5º, trata de outro tema.

## Conclusão

O “split payment” é obrigatório.
`;

test('citations: a right opinion passes, an altered one is caught, a norm outside the acervo is listed', () => {
  const acervo = loadAcervo(ACERVO);
  const ok = checkCitations(OPINION, acervo);
  const failed = ok.citations.filter((c) => c.status !== 'confirmed' && c.status !== 'outside-acervo');
  assert.deepEqual(failed, [], 'every citation of the right opinion is confirmed');
  assert.equal(ok.passRate, 1);
  assert.ok(ok.counts.confirmed >= 8, `confirmed ${ok.counts.confirmed}`);
  const confirmed = (norm: string, article: string) => ok.citations.some((c) => c.status === 'confirmed' && c.normId === norm && c.articles.includes(article));
  assert.ok(confirmed('lc-214-2025', '32'), 'the range and the table column name art. 32');
  assert.ok(confirmed('cf-1988', '1'), 'the ADCT article');
  assert.ok(
    ok.citations.some((c) => c.status === 'outside-acervo' && /9\.999/.test(c.norm ?? '')),
    'the norm outside the acervo is listed',
  );

  const altered = OPINION.replace('liquidação financeira da transação', 'emissão do documento fiscal').replace('CTN, art. 3º', 'CTN, art. 4º');
  const bad = checkCitations(altered, acervo);
  assert.ok(
    bad.citations.some((c) => c.status === 'quote-not-found' && c.quote?.includes('emissão do documento fiscal')),
    'the altered quote',
  );
  assert.ok(
    bad.citations.some((c) => c.status === 'article-not-found' && c.normId === 'ctn-1966'),
    'the article that does not exist',
  );
  assert.ok(bad.passRate < 1);

  // A paragraph or item the article does not have is caught; one it has passes; a norm right after is not an item.
  const status = (t: string) => checkCitations(t, acervo).citations.map((c) => c.status);
  assert.deepEqual(status('A LC 214/2025, art. 33, § 2º, I, rege o tema.'), ['confirmed']);
  assert.deepEqual(status('A LC 214/2025, art. 31, § 9º, inciso XIV, rege o tema.'), ['article-not-found']);
  assert.deepEqual(status('O CTN, art. 3º, § 4º, define tributo.'), ['article-not-found']);
  assert.deepEqual(status('A LC 214/2025, art. 33, § 2º, IX, rege o tema.'), ['article-not-found']);
  assert.deepEqual(status('Tributo se define no art. 3º, CTN.'), ['confirmed']);
});

test('requirements: a pleading lacking its parts is caught; deadlines and dates are listed, never computed', () => {
  const impugnacao = 'Ilustríssimo Senhor Delegado da Delegacia de Julgamento. Empresa X, CNPJ [PREENCHER]. Dos fatos e do direito. Requer o cancelamento.';
  assert.deepEqual(
    missingParts('impugnacao', impugnacao).map((m) => m.label.slice(0, 15)),
    ['Diligências ou ', 'Declaração sobr'],
  );
  assert.deepEqual(
    missingParts('mandado-de-seguranca', 'Excelentíssimo Juízo da Vara Federal. CNPJ. Autoridade coatora. Direito líquido e certo. Dos fatos. Do pedido. Valor da causa. Documentos anexos.'),
    [],
    'the injunction is optional',
  );
  const found = deadlineMentions('A ciência ocorreu em 10/03/2026. O prazo é de 30 (trinta) dias. Outro parágrafo sem data.');
  assert.deepEqual(found, ['A ciência ocorreu em 10/03/2026.', 'O prazo é de 30 (trinta) dias.']);
  assert.deepEqual(
    deadlineMentions('# Parecer\n\n## Ementa\n\nResumo da resposta.\n\n## Conclusão\n\n- O prazo para agir é de 3 anos, a conferir.'),
    ['O prazo para agir é de 3 anos, a conferir.'],
    'a sentence never runs across headings and list items',
  );
});

test('docx: Markdown becomes a Word document, in the firm template when there is one, and reads back', () => {
  const md = '# Parecer\n\n## Ementa\n\nTexto com **negrito** e *itálico* & <sinais>.\n\n- item um\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n> citação\n';
  const plain = unzip(toDocx(md));
  const doc = plain.get('word/document.xml')!.toString('utf8');
  assert.match(doc, /<w:pStyle w:val="Title"\/>/);
  assert.match(doc, /<w:pStyle w:val="Heading2"\/>/);
  assert.match(doc, /<w:b\/><\/w:rPr><w:t xml:space="preserve">negrito/);
  assert.match(doc, /&amp; &lt;sinais&gt;/);
  assert.match(doc, /<w:tbl>/);
  assert.match(doc, /<w:pgSz w:w="11906"/, 'A4');
  // A Portuguese Word names its heading styles in its own ids: found by the style's name.
  const styles = '<w:styles><w:style w:type="paragraph" w:styleId="Ttulo2"><w:name w:val="heading 2"/></w:style></w:styles>';
  const template = zip(
    new Map([
      ['[Content_Types].xml', Buffer.from('<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml"/></Types>')],
      ['word/styles.xml', Buffer.from(styles)],
      ['word/header1.xml', Buffer.from('<w:hdr>Escritório</w:hdr>')],
      ['word/document.xml', Buffer.from('<w:document><w:body><w:p><w:r><w:t>Modelo</w:t></w:r></w:p><w:sectPr><w:headerReference r:id="rId9"/></w:sectPr></w:body></w:document>')],
    ]),
  );
  const firm = unzip(toDocx(md, template));
  const body = firm.get('word/document.xml')!.toString('utf8');
  assert.match(body, /<w:pStyle w:val="Ttulo2"\/>/);
  assert.doesNotMatch(body, /Modelo/, 'the template body is replaced');
  assert.match(body, /<w:headerReference r:id="rId9"\/><\/w:sectPr><\/w:body>/, 'its section (header, page) is kept');
  assert.equal(firm.get('word/header1.xml')!.toString(), '<w:hdr>Escritório</w:hdr>');
  assert.match(firm.get('[Content_Types].xml')!.toString(), /document\.main\+xml/, 'a .dotx gives a document');
  assert.match(docxText(toDocx(md)), /Parecer\nEmenta\nTexto com negrito e itálico & <sinais>\./);
  assert.throws(() => toDocx(md, Buffer.from('not a zip')), /not a ZIP/);
  // A template whose only section break sits in a paragraph (a cover page): its body goes, the default section comes.
  const sections = zip(
    new Map([
      ['[Content_Types].xml', Buffer.from('<Types/>')],
      ['word/document.xml', Buffer.from('<w:document><w:body><w:p><w:pPr><w:sectPr><w:pgSz/></w:sectPr></w:pPr><w:r><w:t>Capa</w:t></w:r></w:p></w:body></w:document>')],
    ]),
  );
  const out = unzip(toDocx(md, sections)).get('word/document.xml')!.toString('utf8');
  assert.doesNotMatch(out, /Capa|<w:pgSz\/>/, 'nothing of the template body is left');
  assert.equal(out.match(/<w:sectPr>/g)?.length, 1);
  assert.match(out, /<w:sectPr><w:pgSz w:w="11906"[\s\S]*<\/w:sectPr><\/w:body>/);
  assert.equal(markdownBody(''), '');
});

test('reading: PDF pages get their marks; case ids and document names cannot leave their folder', () => {
  assert.deepEqual(pdfPages('um\fdois\f'), ['um', 'dois']);
  assert.ok(validCaseId(newCaseId()));
  assert.ok(!validCaseId('../../etc'));
  assert.equal(documentName('../../etc/passwd'), 'passwd');
  assert.equal(documentName('Auto de Infração nº 1.pdf'), 'Auto de Infracao no 1.pdf');
  assert.throws(() => documentName('..'), /not a usable file name/);
});

test('network: a legal call goes through the proxy that reaches only the model providers', async () => {
  const all = await startEgress(() => ['*'], 'all');
  const models = await startEgress(() => ['api.anthropic.com'], 'models');
  try {
    assert.notEqual(networkEnv('models').HTTPS_PROXY, proxyEnv('all').HTTPS_PROXY);
    assert.equal(networkEnv('models').HTTPS_PROXY, proxyEnv('models').HTTPS_PROXY);
    assert.deepEqual(networkEnv(undefined), {});
  } finally {
    all.close();
    models.close();
  }
});

/** A Claude Code stand-in: answers each stage by its prompt's title, and fails when the call lacks its case files. */
function fakeClaude(): string {
  const bin = join(ROOT, 'bin');
  mkdirSync(bin, { recursive: true });
  // A synthetic defense: the first draft lacks two parts the PAF requires (art. 16, IV and V); the fix adds them.
  const defense =
    '# Impugnação\\n\\nIlustríssimo Senhor Delegado da Delegacia de Julgamento.\\n\\nEmpresa X, CNPJ [PREENCHER], impugna o Auto de Infração nº 123 [auto.pdf, p. 1].\\n\\n## Dos fatos e do direito\\n\\nO Decreto 70.235/1972, art. 15, dá “20 (vinte) dias úteis, contado da data em que for feita a intimação da exigência”.\\n\\n## Dos pedidos\\n\\nRequer o cancelamento do auto.';
  const parts = '\\n\\n## Das diligências\\n\\nNão há diligência nem perícia a requerer.\\n\\n## Da ação judicial\\n\\nA matéria não foi submetida a ação judicial.';
  const good =
    '# Parecer\\n\\n## Ementa\\n\\nSplit payment.\\n\\nO art. 31 da LC 214/2025 manda recolher “no momento da liquidação financeira da transação”.\\n\\n## Conclusão\\n\\nO prazo é de 30 dias.';
  writeFileSync(
    join(bin, 'claude'),
    `#!/usr/bin/env node
const { existsSync } = require('node:fs');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const title = input.split('\\n')[0];
  const need = (f) => { if (!existsSync('caso/' + f)) { console.error('missing caso/' + f); process.exit(3); } };
  need('briefing.md');
  let out;
  if (title.startsWith('# Reading')) (need('documentos.md'), (out = { markdown: 'Dossiê: nota [nota.txt, p. 1].', summary: 's' }));
  else if (title.startsWith('# Research')) out = { markdown: 'LC 214/2025, art. 31.', summary: 's' };
  else if (title.startsWith('# Thesis')) (need('pesquisa.md'), (out = { markdown: 'Tese: recolhe na liquidação (LC 214/2025, art. 31).', summary: 's' }));
  else if (title.startsWith('# Adversary')) (need('tese.md'), (out = { markdown: 'Ataque: depende de regulamento.', summary: 's' }));
  else if (title.startsWith('# Drafting')) {
    need('tese-aprovada.md');
    const fix = input.includes('## Fixes to make');
    if (input.includes('Impugnação (processo administrativo fiscal)')) out = { markdown: input.includes('Falta a parte exigida: Diligências') ? '${defense}${parts}' : '${defense}', summary: 's' };
    else out = { markdown: fix ? '${good}' : '${good}'.replace('liquidação financeira', 'emissão da nota'), summary: 's' };
  } else if (title.startsWith('# Review')) (need('minuta.md'), (out = { findings: [], summary: 'ok' }));
  else process.exit(4);
  console.log(JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: out, usage: { input_tokens: 1, output_tokens: 1 } }));
});
`,
  );
  chmodSync(join(bin, 'claude'), 0o755);
  return bin;
}

test('flow: a case stops at the thesis, then a fix cycle corrects a quote and the delivery lists what to check', async () => {
  process.env.PATH = `${fakeClaude()}:${process.env.PATH}`;
  setSecret(SECRETS.claudeOauthToken, 'fake-token');
  const claude = { provider: 'claude', model: '' };
  write('agents.legal-tributario', {
    enabled: true,
    dryRun: false,
    lead: claude,
    research: claude,
    adversary: claude,
    reviewer: claude,
    limits: { reviewCycles: 2, runMinutes: 30 },
    concurrency: 1,
  });
  const now = new Date().toISOString();
  const id = newCaseId();
  const agent = 'legal-tributario';
  const c = saveCase({
    id,
    agent,
    kind: 'parecer',
    title: 'Split payment',
    state: 'queued',
    dryRun: false,
    createdBy: 'ana',
    createdAt: now,
    updatedAt: now,
    runs: [],
    documents: ['nota.txt'],
    briefing: {
      client: 'Empresa X',
      question: 'Quando o IBS é recolhido no split payment?',
      facts: '',
      goal: '',
      deadline: '',
      restrictions: '',
    },
  });
  mkdirSync(join(process.env.DATA_DIR!, 'cases', agent, id, 'documents'), {
    recursive: true,
  });
  writeFileSync(join(process.env.DATA_DIR!, 'cases', agent, id, 'documents', 'nota.txt'), 'Nota fiscal de 10/03/2026.');

  await pollLegal(agent);
  let saved = getCase(agent, id)!;
  assert.equal(saved.state, 'thesis', saved.error);
  assert.match(readStage(saved, 'documents.md')!, /^\[nota\.txt, p\. 1\]/);
  assert.match(readStage(saved, 'attack.md')!, /Ataque/);
  assert.equal(new Items(agent, false).get(id)?.status, 'waiting', 'the thesis waits in the Inbox');
  assert.match(String(new Items(agent, false).get(id)?.data.url), /^#\/cases\/legal-tributario\//);

  saveCase({
    ...saved,
    state: 'approved',
    decision: {
      action: 'approve',
      by: 'ana',
      at: now,
      note: '',
      edited: false,
    },
  });
  await pollLegal(agent);
  saved = getCase(agent, id)!;
  assert.equal(saved.state, 'delivered', saved.error);
  assert.ok(readStage(saved, 'draft-1.md'), 'the altered quote went back to the lead once');
  assert.equal(JSON.parse(readStage(saved, 'check-1.json')!).passRate, 1);
  const final = readStage(saved, 'final.md')!;
  assert.match(final, new RegExp(`acervo de normas oficiais conferido em 2026-12-14 \\(catálogo ${loadAcervo(ACERVO).version.catalogHash}\\)`));
  const checklist = readStage(saved, 'checklist.md')!;
  assert.match(checklist, /## Prazos e datas[\s\S]*O prazo é de 30 dias\./);
  assert.match(checklist, /não protocola, não envia e não assina/);
  assert.match(docxText(readFileSync(join(process.env.DATA_DIR!, 'cases', agent, id, 'stages', 'final.docx'))), /no momento da liquidação financeira da transação/);
  assert.equal(new Items(agent, false).get(id)?.status, 'human', 'the deliverable waits for the lawyer');
  assert.equal(saved.acervo?.generatedAt, '2026-12-14');
  assert.equal(saved.runs.length, 2);
  assert.ok(existsSync(join(process.env.DATA_DIR!, 'cases', agent, id, 'case.json')));
  void c;
});

test(
  'flow: a defense against a synthetic assessment is read page by page, gets its missing parts back and quotes the deadline',
  { skip: !hasTool('pdftotext') && 'pdftotext is not installed' },
  async () => {
    process.env.PATH = `${fakeClaude()}:${process.env.PATH}`;
    const agent = 'legal-tributario';
    const now = new Date().toISOString();
    const id = newCaseId();
    const docs = join(process.env.DATA_DIR!, 'cases', agent, id, 'documents');
    mkdirSync(docs, { recursive: true });
    writeFileSync(join(docs, 'auto.pdf'), tinyPdf(['Auto de Infracao numero 123 lavrado contra Empresa X', 'Ciencia da intimacao em 10/03/2026']));
    const base = {
      id,
      agent,
      kind: 'impugnacao' as const,
      title: 'Auto de infração 123',
      dryRun: false,
      createdBy: 'ana',
      createdAt: now,
      updatedAt: now,
      runs: [],
      documents: ['auto.pdf'],
      briefing: { client: 'Empresa X', question: 'Impugnar o auto 123.', facts: '', goal: 'Cancelar o auto.', deadline: '', restrictions: '' },
    };
    saveCase({ ...base, state: 'queued' });
    await pollLegal(agent);
    let saved = getCase(agent, id)!;
    assert.equal(saved.state, 'thesis', saved.error);
    assert.match(readStage(saved, 'documents.md')!, /\[auto\.pdf, p\. 1\][\s\S]*Auto de Infracao[\s\S]*\[auto\.pdf, p\. 2\][\s\S]*10\/03\/2026/);

    saveCase({ ...saved, state: 'approved', decision: { action: 'approve', by: 'ana', at: now, note: '', edited: false } });
    await pollLegal(agent);
    saved = getCase(agent, id)!;
    assert.equal(saved.state, 'delivered', saved.error);
    assert.deepEqual(
      JSON.parse(readStage(saved, 'check-0.json')!).citations.filter((c: { status: string }) => c.status !== 'confirmed'),
      [],
      'the deadline quote is confirmed in the acervo',
    );
    assert.match(readStage(saved, 'draft-1.md')!, /## Das diligências[\s\S]*## Da ação judicial/, 'the missing parts went back to the lead');
    const checklist = readStage(saved, 'checklist.md')!;
    assert.doesNotMatch(checklist, /Partes exigidas que faltam/);
    assert.match(checklist, /## Prazos e datas[\s\S]*Decreto 70\.235\/1972 \(PAF\), art\. 15, no acervo de 2026-12-14/);
  },
);

test('flow: a case a usage limit stopped runs again on its own; one that failed otherwise waits for a person', async () => {
  const agent = 'legal-tributario';
  const now = new Date().toISOString();
  const make = (error: string) => {
    const c = saveCase({
      id: newCaseId(),
      agent,
      kind: 'parecer',
      title: 'Limite',
      state: 'failed',
      error,
      dryRun: false,
      createdBy: 'ana',
      createdAt: now,
      updatedAt: now,
      runs: [],
      documents: [],
      briefing: { client: 'X', question: 'Q?', facts: '', goal: '', deadline: '', restrictions: '' },
    });
    new Items(agent, false).fail(c.id, error, { title: c.title });
    return c.id;
  };
  const limited = make("You've hit your usage limit");
  const broken = make('agy exited 1 without JSON');
  await pollLegal(agent);
  assert.equal(getCase(agent, limited)!.state, 'thesis', 'the limited case ran again');
  assert.equal(getCase(agent, broken)!.state, 'failed', 'the other waits for a Retry in the Inbox');
});

test('flow: the checklist lists unconfirmed citations, norms outside the acervo and the kind deadline', () => {
  const acervo = loadAcervo(ACERVO);
  const text = 'O art. 31 da LC 214/2025 diz “no dia seguinte”. A Lei 9.999/2030, art. 5º, também.';
  const now = new Date().toISOString();
  const list = deliveryChecklist(
    {
      id: newCaseId(),
      agent: 'legal-tributario',
      kind: 'impugnacao',
      title: 'Auto',
      state: 'running',
      dryRun: false,
      createdBy: 'a',
      createdAt: now,
      updatedAt: now,
      runs: [],
      documents: [],
      briefing: {
        client: '',
        question: '',
        facts: '',
        goal: '',
        deadline: '',
        restrictions: '',
      },
    },
    acervo,
    text,
    checkCitations(text, acervo),
    ['Pedido'],
    {
      findings: [{ severity: 'blocking', text: 'Falta o pedido.' }],
      summary: '',
    },
  );
  assert.match(list, /## Citações não confirmadas[\s\S]*“no dia seguinte”/);
  assert.match(list, /## Normas fora do acervo[\s\S]*9\.999/);
  assert.match(list, /Decreto 70\.235\/1972 \(PAF\), art\. 15, no acervo de 2026-12-14: “Art\. 15\. A impugnação, formalizada[^”]*20 \(vinte\) dias úteis/, 'the deadline is quoted from the acervo');
  assert.match(list, /\[bloqueante\] Falta o pedido\./);
});

test('reading: a PDF is read page by page with its marks', { skip: !hasTool('pdftotext') && 'pdftotext is not installed' }, async () => {
  const { documentText } = await import('../src/agents/legal/reading.ts');
  const file = join(ROOT, 'auto.pdf');
  writeFileSync(file, tinyPdf(['Auto de Infracao numero 123 lavrado contra a empresa', 'Valor do credito tributario lancado R$ 1.000,00', '', 'R$ 1.234,56 em 10/03/2026']));
  const text = await documentText(file, 'auto.pdf');
  assert.match(text, /^\[auto\.pdf, p\. 1\]\nAuto de Infracao numero 123/);
  assert.match(text, /\[auto\.pdf, p\. 2\]\nValor do credito/);
  // A page without text goes to OCR; one OCR cannot read is marked, and the case goes on.
  assert.match(text, /\[auto\.pdf, p\. 3\]\n\(página sem texto legível: confira no original\)\n/);
  // A page of amounts and dates has few letters: what its text layer holds is kept whatever OCR reads.
  assert.match(text, /\[auto\.pdf, p\. 4\]\n[\s\S]*1\.234,56/);
});

function hasTool(name: string): boolean {
  try {
    execFileSync('which', [name], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** A PDF with one line of text per page (Helvetica), the cross-reference table computed. */
function tinyPdf(pages: string[]): Buffer {
  const objects: string[] = [];
  const n = pages.length;
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((line, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${line}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
