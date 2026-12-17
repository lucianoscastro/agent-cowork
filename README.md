# agentCowork

[![build](https://github.com/lucianoscastro/agent-cowork/actions/workflows/docker.yml/badge.svg)](https://github.com/lucianoscastro/agent-cowork/actions/workflows/docker.yml)
[![CVE scan](https://github.com/lucianoscastro/agent-cowork/actions/workflows/cve.yml/badge.svg)](https://github.com/lucianoscastro/agent-cowork/actions/workflows/cve.yml)
[![Docker pulls](https://img.shields.io/docker/pulls/lucianoscastro/agent-cowork)](https://hub.docker.com/r/lucianoscastro/agent-cowork)
[![Image size](https://img.shields.io/docker/image-size/lucianoscastro/agent-cowork/latest)](https://hub.docker.com/r/lucianoscastro/agent-cowork)

A self-hosted control plane that runs a small team of AI coding agents for a software company, on its GitHub and Jira:

| Agent | What it does |
| --- | --- |
| **Product Manager** | Turns a Jira card labelled `agent-spec` into the documents a developer builds from: `spec.md` (the problem, acceptance criteria in EARS with concrete values, out of scope, assumptions), `tasks.md` (ordered tasks, a test per criterion), and `design.md` and ADRs when the work needs them, sized to the change. Gray areas are asked on the card first, in one batch of numbered questions with a recommended answer each. An independent review (one or two reviewers, as in the Developer; Codex by default) checks the documents; then they are attached to the card, each task becomes a Jira sub-task, and the card goes **to the Developer** (`agent-spec` is swapped for `agent-ready`), straight away or, with approval switched on, once a person comments "approved" on the card (a card that changes a screen also gets a clickable HTML prototype for that review); the Developer builds and verifies one task at a time, moving its sub-task along. The human gate is the review of the code's PR, plus the spec approval when it is on. A card labelled `agent-discovery` (usually an epic) gets a **discovery** instead: `discovery.md` (the direction, the screens, a technical analysis against the code and the cards proposed to build it) and clickable prototypes of the main screens, which a person approves on the card; nothing is built from it, and the cards created as its children are specified from it. Method adapted from the Tech Leads Club and compozy spec-driven skills. |
| **Developer** | Picks agent-ready Jira cards and plans the work with a lead runtime (Claude Code by default). Up to **two independent reviewers** (each switchable; by default one, on Codex) check the plan in parallel, and each must approve. The platform rates each plan's risk from what it declares and the files it changes; a **critical** plan (data loss, access control, money, an irreversible effect) waits for a person to approve it on the card. The lead builds it, with optional coder and tester subagents on their own models. The platform then runs install, build and tests; the reviewers audit the diff and a **QA check** matches each acceptance criterion with the test that proves it and the change with the end-to-end tests, on the same commits. A later round checks the earlier findings and what changed since. Then the agent opens one PR per changed repository, with the risk and the QA tables. A card that needs no code ends another way: the platform opens **promotion PRs** between existing branches (e.g. `develop` → `qa`), posts the **answer** to a question, or hands a **checklist** to a person for what agents cannot access. It then **follows each PR until it is closed**: it answers every review comment (fixing it, or declining it with a justification) and keeps the pipeline green, including quality gates such as SonarQube. Merging stays with humans. |
| **Dependabot** | Assesses Dependabot PRs. Patch and minor updates that pass every gate (release cooldown, green CI, the repository's verify commands, a low-cost model's risk check) are approved and merged. Everything else goes to a human. |
| **Approver** | Reviews PRs that request review **directly** from the configured GitHub user. Approves when there is nothing to suggest; otherwise comments inline. |
| **Auditor** | Audits every project repository in the categories you enable: **security**, **privacy (LGPD)**, **performance**, **reliability**, **test gaps**, **code health**, **dependencies** and **accessibility**. Each category has its own skill, model and interval, and runs only when the base branch moved. The Findings page shows each repository's history per category (new, still open and fixed findings) and turns a finding into a Jira card; critical and high findings go to the Inbox. Read-only on the code. |
| **Sentinel** | QA for each project's test environment. It finds the project's end-to-end suite on its own (Playwright, Cucumber or Cypress, from the repository's files), runs it once a day against the environment with a report format of its own choosing, runs each failed test again alone to rule out flakiness, reproduces the ones that keep failing in a real browser, and files the real bugs on the project's board with screenshots, the HAR and the steps (or comments on the open bug). Every few hours it also explores what changed in the repositories marked for it and sends what it confirms to the inbox, where a person turns it into a card. Setup is two checks, a URL and a branch per repository, plus one JSON of test variables per repository: the suite is found again on every run. |
| **Documenter** | Keeps a living map of each repository in a docs folder (`.agents` by default): architecture, modules, data model, entry points, security, state machines, critical flows, technical debt and one file per business domain, with Mermaid diagrams and a `file:line` reference for every rule. The first run writes it all; every few days it updates what new commits touched. It writes only in that folder and opens one PR per repository, updating it while it is open. |

It also has **legal agents**, one per area of law (`legal-tributario`, `legal-civil`), for a law firm: from a briefing and the client's documents (PDFs read page by page, scans by OCR) they research an acervo of official norms (their only legal source: no web), write a thesis, have an adversary attack it, and stop for the lawyer to approve, edit or reject it in **Cases**. Then they draft the opinion or pleading, the platform checks every citation and quotation against the acervo and the parts the law requires, and they deliver a Word document in the firm's template with the list of what the lawyer checks before signing. They never file, send or sign anything. See [docs/legal.md](docs/legal.md).

Agents run on **Claude Code**, **Codex** or **Antigravity (`agy`)**, each authenticated with an **API key or an account login**. Everything is configured in an admin UI. Run one container per company, with nothing shared between them.

> Start with **dry run** on (the default). Agents then do all the work (models, verification) but write nothing to GitHub or Jira, so you can compare their judgment with yours first.

## How it works

```mermaid
flowchart LR
  subgraph D[Developer]
    D1[Card agent-ready] --> D2[Lead plans]
    D2 --> D3{Reviewer: plan}
    D3 -->|changes, round limit| D2
    D3 -->|ok| D4[Lead builds, with subagents]
    D4 --> D5{Platform: verify}
    D5 -->|red, round limit| D4
    D5 -->|green| D6{Reviewer: diff}
    D6 -->|findings, round limit| D4
    D6 -->|ok| D7[Draft PR per repo, card updated]
    D7 --> D8{PR open?}
    D8 -->|comments or red pipeline| D9[Fix or justify, verify, push, reply]
    D9 --> D8
    D8 -->|merged or closed| D10[Card done]
    D2 & D4 -->|question| Q[Ask on the card, Blocked]
    D3 & D5 & D6 -->|limit or dispute| P[Parked for a human]
    Q & P -->|human comments| D2
  end
```

Each project also has a **brain**: an Obsidian-compatible vault of lessons the agents learned (environments, databases, conventions, decisions). Every agent reads it before working. Runs add to it when people answered or reviewed, a finding or failing build was fixed, a PR was closed or corrected by people before its merge, an author answered the Approver's findings, or the Sentinel traced a failing test to the environment. People add, edit and delete notes in **Work → Brain**.

A project can also list **databases** (SQL Server, PostgreSQL or MongoDB), each read-only or write. The developer agent and its reviewers query them through tools the platform serves (`db_list`, `db_schema`, `db_query`), and the steps that change code can validate a migration with `db_validate`: it runs twice in one transaction (the second run proves it is idempotent) that is always rolled back. A database change itself always ships as an idempotent script in a pull request. Each database is filled in field by field (engine, host, port, database, user, options); only the password is a secret, stored encrypted, and no model sees it or the URL the platform builds from them; results and errors are masked for it. Claude Code and Codex get the tools; Antigravity does not yet (its CLI only reads MCP servers from a global file). When the plan runs on Antigravity and the card cannot be done right without the database, the plan says so: the card waits in Blocked with a note and resumes on its own once Claude Code or Codex is back (nobody needs to act, so it stays out of the Inbox).

| Principle | How it is enforced |
| --- | --- |
| Gates, not trust | The platform runs verification itself. An independent reviewer checks plans and diffs, and the lead cannot dismiss it: disagreements park the run for a human. Every loop has a round limit. |
| Edges as code | Runtimes get an allow-listed environment with **only their own credential**: never the GitHub or Jira tokens or a database URL, which only the orchestrator holds. Reviews run read-only. Repository hooks and MCP configs are ignored. |
| Humans own decisions | The developer agent never merges. Questions go to the card in one batch, and the agent resumes when someone answers. |
| Isolation | One container per company, one worktree per run. Read-only root filesystem, `no-new-privileges`. Agents and the repositories' commands run as their own Linux user, with no capability and no access to the platform's secrets, database or logs, and reach the network only through the platform's proxy, to allowed hosts (General → Network). |
| Kill switch | Any run, or all runs of an agent, can be stopped from the UI. Every action is in the audit log. |

## Quick start

```bash
cp compose.example.yaml compose.yaml           # one service per company
cp env/example.env env/company-a.env           # bootstrap: admin user and secret key
openssl rand -base64 32                        # paste as AGENTCOWORK_SECRET_KEY
docker compose up -d --build company-a
```

Open <http://localhost:8081>, sign in with the admin user from the env file, then:

Home shows a setup checklist until these are done:

1. **Setup → Accounts:** store the GitHub token of the user the agents act as; for the developer agent, also the Jira site, email and API token. Then pick API key or account login for each agent runtime and connect it.
2. **Setup → Projects** (developer and Dependabot): the Jira board (developer), the repositories (each checked out in a folder named after it), and each repository's stack (Node.js, React or .NET). The stack picks the verify commands set under Setup → General; a repository can replace them with its own. **Export** saves a project's settings as JSON (no secrets, no brain) and **Import project** brings one into another instance.
3. **Team → each agent → Settings:** enable it, and pick runtimes, models, triggers and limits.
4. Watch **Work → Runs** in dry run. When you trust an agent's results, turn its dry run off in its Settings, one agent at a time.

Only bootstrap settings live in the env file. Everything else is stored in the database, with secrets encrypted.

## Credentials

| Where | What | How to get it |
| --- | --- | --- |
| Integrations → GitHub | Token of the user the agents act as | A classic PAT with `repo` and `read:org` (authorized for SSO if needed), or `gh auth token` |
| Integrations → Jira | Site, email, **classic** API token | <https://id.atlassian.com/manage-profile/security/api-tokens>. Do not create a token "with scopes". |
| Providers → Claude Code | API key, **or** account login | Account: the UI runs `claude setup-token`. Open the link, sign in, and paste the code back. |
| Providers → Codex | API key, **or** account login | Account: the UI runs the device flow. Open the link and enter the code shown. |
| Providers → Antigravity | Gemini API key, **or** account login (experimental) | Account login is for **business** Google accounts only: Google's terms do not allow personal accounts in tools like this. After opening the link you have 60 s to paste the code. See [docs/spikes/agy.md](docs/spikes/agy.md). |

## Bootstrap environment (`env/<instance>.env`)

| Variable | Description |
| --- | --- |
| `INSTANCE_NAME` | Shown in the UI and logs. |
| `AGENTS` | The agents this instance has, by name or a shortcut: `dev` for the 7 software agents, `legal` for every legal agent; `dev`, `approver,dependabot`, `legal-tributario`… Commas or spaces. Unset: no agents. An agent left out does not exist in the instance, and its pages are hidden. |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | The admin user of the UI, who adds one login per person in **Setup → People** (admin, or member: only Cases). |
| `ACERVO_DIR` | Where the legal agents' acervos are, one folder per area (`tributario`, `civil`). Default `/acervo`. |
| `AGENTCOWORK_SECRET_KEY` | At least 16 characters. Encrypts stored secrets and signs sessions. Losing it makes stored secrets unreadable, and you have to re-enter them. |
| `UI_PORT` | Port inside the container. Default `8080`. |

## Volumes

| Mount | Content | Back up |
| --- | --- | --- |
| `/data/db` | SQLite: settings, runs, audit log, encrypted secrets | Yes |
| `/data/work` | Clones, run worktrees, pnpm and NuGet caches. Caches share the volume with worktrees so pnpm can hardlink. | No (rebuildable) |
| `/data/auth` | Codex and Antigravity account logins (Claude's account token is stored encrypted in the database) | Yes, sensitive |
| `/data/logs` | Run logs and runtime transcripts, kept until you delete them in **Runs** | Optional |
| `/data/brain` (bind) | Project brains: one Markdown vault per project, lessons the agents learned. Bind-mount it (owned by uid 1000) to open a project's folder in Obsidian. | Yes (included in `/backups`) |
| `/backups` (bind) | Daily online backups of `db`, `auth`, the brains and the legal cases, keeping 7 days | — |
| `/data/cases` | The legal agents' cases: briefings, client documents, stages and deliverables (client data) | Yes (included in `/backups`) |
| `/acervo/<area>` (bind, read-only) | Each legal agent's acervo of official norms, built by its pipeline | No (rebuildable) |
| `/overrides` (bind, read-only, optional) | Replacements for the shipped instructions, skills and prompts | — |

An older compose file (no `user: root` and `cap_add`) still starts, as `node`: agents then share the platform's user, and no firewall holds them to the network proxy (tools that use the proxy still meet its list; a program that ignores it reaches any host). **Setup → General → Network** says so. Copy the hardening lines of [`compose.example.yaml`](compose.example.yaml) to isolate them. On the first start with them, the platform opens the checkouts and the package caches to the agents' group (uid 1001), hands the runtime logins to the agents' user, and closes its own folders to everyone else.

## Instructions, skills and prompts

The image ships defaults, versioned in [`defaults/`](defaults):

| Path | Content |
| --- | --- |
| `defaults/AGENTS.md` | Global instructions. At startup each runtime gets a link to it in its own place (`~/.claude/CLAUDE.md`, `$CODEX_HOME/AGENTS.md`, `~/.gemini/GEMINI.md`). |
| `defaults/skills/` | `code-rules`, `review-code`, `tdd-workflow`, `systematic-debugging`, `spec-writing`, `browser-check`, `backend-patterns`, `frontend-patterns`, `design-system`, `ui-taste`, `git-workflow`, `codebase-onboarding`, and the audit skills `check-pre-deploy`, `check-privacy`, `check-performance`, `check-reliability`, `check-test-gaps`, `check-code-health`, `check-dependencies`, `check-accessibility` |
| `defaults/prompts/` | SCOPED prompts (Scope, Context, Operations, Plan B, Edges, Done), one folder per agent: `approver/review`, `dependabot/assess`, `developer/{plan, review-plan, implement, fix, review-diff, qa, address-review, follow-up}`, `auditor/audit` (one prompt for every audit category, pointed at its skill), `sentinel/{reproduce, explore}`, `documenter/document`, `brain/learn`, `legal/{reader, research, thesis, adversary, draft, review}` (shared by every area of law), plus the subagents in `developer/agents/`. |

To replace any of them, mount your own file or folder read-only at the same path under `/overrides`, for example `./overrides/prompts/approver/review.md:/overrides/prompts/approver/review.md:ro`. The UI shows whether each item is the **default** or a **custom mount**. By design, they cannot be edited in the UI. Files must be readable by uid 1000 and, for instructions and skills, by the agents' uid 1001 (readable by all, for example).

## Admin UI

| Group | Pages | Purpose |
| --- | --- | --- |
| Home | Today | A setup checklist until the instance is ready, what waits for you, what runs, each agent's state and why it is off, recent runs, account limits |
| Work | Inbox · Runs · Findings · Brain · Usage | What needs a decision, with its action on each row; run history with timelines, logs, transcripts and cleanup; audit findings over time; what agents learned per project; account limits, tokens and cost |
| Team | One page per agent | Overview (state, on and dry run switches, Run now, Stop, last runs, its inbox), Settings, and its Prompts (read-only); the nav counts agents that are on but not working |
| Setup | Projects · Accounts · General · Instructions · Activity | Repositories, test environments and databases; GitHub, Jira and the agent runtimes (folded once connected); defaults; the shipped instructions, prompts and skills (read-only); audit log and recent server logs |

A bar under the navigation names the agents that are live (writing to GitHub and Jira) on every page.

The UI has a single admin login, signed session cookies, CSRF protection and a strict Content Security Policy. Publish it on `127.0.0.1` (as the example does) or behind your own TLS proxy.

## Image

Debian trixie base with Node 26, **pnpm** (the only package manager; npm is removed), the .NET 11 SDK, git, the GitHub CLI, Chromium and the three agent CLIs. CI scans the published image for CVEs daily (see the badge); exemptions waiting on an upstream fix live in `.github/trivyignore`, each with an expiry date. It covers Node, React and .NET 11 projects that use pnpm (a project on an older .NET needs its SDK added to `DOTNET_PACKAGES`).

Pinned versions, as build args: `RUNTIME_IMAGE` (by digest; the build also applies pending Debian security updates), `CLAUDE_CODE_VERSION`, `CODEX_VERSION`, and agy's `AGY_BUILD` with `AGY_SHA512_AMD64`/`AGY_SHA512_ARM64`. A new CLI release can change how agents behave (login prompts, output formats), so bump one on purpose and run a dry-run cycle before shipping it. For agy, the current build and checksums are in `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/linux_amd64.json` (and `linux_arm64.json`). The Node major is the `RUNTIME_IMAGE` tag and `DOTNET_PACKAGES` lists the .NET SDK majors installed (today 11 only; add an older one, space-separated, while a project still targets it, since its tests need that major's runtime), pinning majors only, so security fixes keep arriving, and `PNPM_VERSION` stays `latest` by choice (set it to pin pnpm too).

## Development

```bash
npm ci
npm run typecheck && npm test
npm run build:ui                       # or: npm run dev:ui (Vite dev server, proxies /api to :8080)
npx playwright install chromium && npm run test:e2e   # browser smoke tests: starts its own server on a throwaway data dir
ADMIN_USERNAME=admin ADMIN_PASSWORD=dev AGENTCOWORK_SECRET_KEY=dev-secret-key-123456 DATA_DIR=./data npm start
```

Node 24+ runs the TypeScript sources directly, with no build step for the server. The design lives in [docs/SPEC.md](docs/SPEC.md).

## Publishing

`.github/workflows/docker.yml` runs the tests and publishes `${DOCKERHUB_USERNAME}/agent-cowork` on pushes to `main` and on `v*` tags. It needs the secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`.

## License

[MIT](LICENSE). Some default skills and instructions come from third-party MIT projects; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
