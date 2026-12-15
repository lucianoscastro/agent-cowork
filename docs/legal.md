# agentCowork — Agents per instance and the legal agents (design)

Status: draft, 2026-12-15 · Not implemented · Extends [SPEC.md](SPEC.md)

## 1. Why

agentCowork's core is not specific to software: it runs agents on the providers' subscriptions with fallback and usage limits, isolates them (own Linux user, egress allowlist), keeps a human in the loop (Inbox, dry run), and audits and backs up everything. Only the agents on top are software agents.

This design lets each instance choose its agents at deploy time, and adds the first non-software agents: **legal**, one agent per area of law. The first area is **tax law (tributário)**, for a law firm that wants to use it.

## 2. Decisions

| Decision | Detail |
| --- | --- |
| Agents per instance | The compose file lists the agents: `AGENTS=dev` (shortcut for the 7 software agents), `AGENTS=approver,dependabot`, `AGENTS=legal-tributario`, or any mix. Without `AGENTS` an instance has no agents: only the core (accounts, providers, usage). An existing instance must add `AGENTS=dev` to its compose before it takes this version. |
| One public monorepo | The core and every agent, software and legal, live in this repository, which stays public (§3.1). |
| One container per firm | As in [SPEC.md §3](SPEC.md#3-deployment-model): no data, credentials or processes shared between firms. |
| An area is data, not code | A legal area = an acervo (corpus of official norms) + prompts + a delivery checklist. The flow and the checks are shared by every area. |
| Acervo mounted read-only | Each area needs its acervo at `/acervo/<area>`. A legal agent whose acervo is missing stops the start with a clear message. |
| Search before vectors | Agents search the acervo with file tools (index, grep, read by article). BM25 or embeddings only if synonyms start to miss, as in the Brain. |
| Citations checked by the platform | Every cited article and quoted excerpt is checked against the acervo by code, not only by a reviewer agent ("Gates, not trust"). |
| Adversary before the thesis stop | The lawyer approves the thesis already seeing the strongest attack against it: one decision, all the facts. |
| First deliverable | A consultative opinion (parecer) on the consumption-tax reform (IBS, CBS, IS and the transition). Pleadings come later. |
| The lawyer signs | Agents never file, send or sign anything. Every deliverable ends in the Inbox for a person. |

## 3. Agents per instance

`AGENTS` lists the agents an instance has. `dev` is a shortcut for the 7 software agents. An agent not listed does not exist in the instance: it never runs, its pages are hidden, and nobody can turn it on from the UI. The UI keeps turning the listed agents on and off and choosing dry run: the compose decides **what exists**, the UI decides **what runs**.

Pages and integrations follow the agents' needs: a page appears when a listed agent needs it.

| Agent | Needs |
| --- | --- |
| Approver | GitHub token, a provider |
| Dependabot, Auditor, Documenter | Projects with repositories |
| Sentinel | A project with a test environment |
| Developer, Product Manager | Jira and a project with a board |
| `legal-<area>` | The area's acervo at `/acervo/<area>`; adds the Consultas page (briefing form, cases, deliverables) |

So an instance with `AGENTS=approver` shows neither Projects nor Jira, and one with `AGENTS=legal-tributario` shows no Projects, GitHub or Jira (the Dependabot, Auditor and Sentinel can open Jira cards, so they show it). The GitHub token stops being a requirement of every agent. A weak dependency (the Product Manager without the Developer writes specs that nobody builds) is a warning in the UI, not a start error.

`AGENTS` is a bootstrap variable, like the admin login: which agents an instance has is a deployment choice, not a UI setting.

### 3.1 Code layout

- Each agent lives in its own folder and exports a **manifest**: its id, what it needs (§3), its settings with defaults and validation, its poll, and its prompts. The core keeps a list of the manifests and starts only those in `AGENTS`; it names no agent itself.
- Agents use the core only through its public entry. A test fails when an agent imports a core module directly. That entry is the API a community agent will use.
- Shared code of one family (the software agents' diff policy, verify, PR follow-up) lives in that family's shared folder, not in the core.
- **Community extensions start with data**: a new area of law (acervo, prompts, checklist), prompts and skills. They run inside the sandbox. Third-party code agents wait until the API has two families on it (software and legal) and a trust model, because an agent's code runs in the platform process, with the secrets key, the database and the platform's capabilities.

### Deployment examples

```yaml
# Tax law only
services:
  firm-a:
    image: lucianoscastro/agent-cowork:latest
    environment:
      AGENTS: legal-tributario
    volumes:
      - ./acervo/tributario:/acervo/tributario:ro
```

```yaml
# Tax and civil law in one instance
    environment:
      AGENTS: legal-tributario,legal-civil
    volumes:
      - ./acervo/tributario:/acervo/tributario:ro
      - ./acervo/civil:/acervo/civil:ro
```

## 4. The acervo

Each area's acervo is built outside agentCowork by a pipeline that downloads official sources only (Planalto, the tax authorities) and writes, per area:

- `normas/<category>/<id>.md`: one norm per file. A YAML header carries the official link (`fonte`), the check date, the status and the source's `sha256`. Each article starts on its own line (`Art. N.`), and so does each paragraph.
- `INDEX_AI.md`: the timeline and a router from topic to file and articles.
- `_catalog.json`: the same metadata for code, with each norm's structure and article ranges.
- `prompts/`: the area's SCOPED prompt and its profiles.

This format is the contract between the pipeline and the legal agents: a new area is a new acervo in the same format. The tax acervo today covers the consumption-tax reform (EC 132/2023, LC 214/2025, LC 227/2026, the CBS and IBS regulations, the joint acts), the taxes in transition and the general rules (CTN, administrative tax procedure, Simples Nacional). It does not cover income tax, social security contributions, the tax authority's normative instructions and rulings, state and municipal law, or case law.

## 5. The flow

| # | Stage | Who | Output |
| --- | --- | --- | --- |
| 0 | Briefing | Lawyer (form) | Side, goal, deadline, restrictions, documents |
| 1 | Reading | Reader | Dossier of facts, amounts and dates, each with its page |
| 2 | Research | Researcher | The norms that apply, read in the acervo, with exact citations |
| 3a | Thesis (draft) | Lead | Proposed thesis |
| 4 | Adversary | Adversary | The attack the other side (for tax: the tax authority) would make |
| 3b | **Stop** | Lawyer | Approves, edits or rejects the thesis, seeing the attack |
| 5 | Drafting | Lead | The opinion or pleading |
| 6 | Review | Reviewer + platform checks | Findings; at most 2 fix cycles |
| 7 | Delivery | Lead | The document, plus the list of what the lawyer checks personally |

- **Roles are separate calls with their own context.** The adversary and the reviewer receive the thesis or the draft, never the lead's reasoning, so they do not agree by contagion. The adversary should run on a different provider than the lead.
- **The stop ends the run.** The case waits in the Inbox; the lawyer's decision resumes it from stage 5. Stage outputs live in the case folder, so nothing is redone.
- **For an opinion** stage 1 reads only the documents the client sent, if any. Court records (and OCR of scanned PDFs) come with pleadings.

## 6. Platform guarantees

| Guarantee | How |
| --- | --- |
| Citations exist | A checker parses every citation ("LC 214/2025, art. 33, § 2º, I") and every quoted excerpt in the draft, maps the norm to its file through `_catalog.json`, cuts the article from `Art. 33.` to the next article, and requires each excerpt inside it (whitespace and quote style normalized). A failure goes back to the lead; after 2 cycles it reaches the delivery list as "not confirmed". |
| Outside the acervo is marked | A norm the acervo does not hold is never a silent pass: it is listed as "outside the acervo, check in the official source". |
| The acervo version is recorded | Each run records the acervo's generation date and the hash of `_catalog.json`; the platform, not the model, writes "Base: acervo checked on …" in the document. |
| No web in v1 | Legal agents reach only the model providers. The acervo is their only legal source. A researcher with official hosts only (court and tax-authority sites) may come with case law. |
| Deadlines are not computed by the model | Any deadline in a document is listed in the delivery checklist to check. |
| Nothing leaves without a person | Stage 3b and stage 7 end in the Inbox; agents have no tool that files or sends. |

The checker is deterministic and has its own tests, starting from a real opinion written with the acervo.

## 7. Data, users and privacy

- **Cases are client data.** They live in their own backed-up volume, not in the work volume (which holds caches). Logs and transcripts carry client data too: their retention is a setting.
- **Model accounts** are the firm's own business plans, which do not train on its data. Check each provider's terms for automated use before going live.
- **Users.** The spec has one admin per instance. A firm needs one login per person, because approving a thesis is a personal act that the audit must name. Needed before real use (phase 2).

## 8. Phases

| Phase | Content | Done when |
| --- | --- | --- |
| 0 | Agents per instance: `AGENTS`, pages and integrations from the agents' needs, GitHub required only by the software agents, no agents by default | No `AGENTS`: no agents and no agent pages, with a hint to set it; `AGENTS=dev` behaves as today; `AGENTS=approver` shows no Jira or Projects; an instance with only a legal agent starts without GitHub and shows no software pages |
| 1 | Tax opinion: briefing form, cases, the flow with the stop, the citation checker, acervo version, `.docx` export with the firm's template | The checker passes a real opinion and catches altered citations; 3 to 5 real questions from the firm produce opinions the lawyer accepts with edits only |
| 2 | Users and golden set: one login per person, approvals in the audit; replay of the firm's past opinions | Each approval names its person; the golden set reports citation pass rate per run |
| 3 | Tax litigation: reading court records (PDF text, OCR, page marks), administrative defense and writ of mandamus, procedural requirement checks | A defense against a real tax assessment passes the checks |
| 4 | Civil law: a civil acervo in the same format, prompts and checklist | `AGENTS=legal-tributario,legal-civil` runs both |

## 9. Open questions

- Where the firm's instance runs (their server or one we operate), and who operates backups.
- The firm's `.docx` template and their opinion format.
- How many people will use it, and with which roles.
- Past opinions the firm can share, anonymized, for the golden set.
- The product name: agentCowork is described today as a team of software agents.
