# HermitQA — Project Overview & Technical Specifications

**HermitQA** is a context-aware, deterministic QA and security assistant built for AI-assisted developers. It audits local workspaces or trusted public GitHub repositories, maps findings onto an AST Code Flow Graph, simulates fixes in-browser without touching source files, verifies curated patches through 6 ordered gates on an isolated copy (`:4001`), and exports a full A4 PDF audit report.

- **Live Hosted Demo (Static Replay):** `https://hermit-qa.vercel.app`
- **Benchmark Flawed Repo:** `https://github.com/b7kch/HermitQA-flawed_repo` (`commit 4ee7d0c`)

---

## 1. Architecture & Operating Modes

```mermaid
flowchart LR
    A["Local Workspace / Public GitHub Repo"] --> B["Guard & Workspace Lock<br/>(guard.js / ingest.js)"]
    B --> C1["SAST Engine<br/>(sast.js)"]
    B --> C2["Playwright DAST<br/>(dast.js)"]
    B --> C3["acorn AST Graph<br/>(flowGraph.js)"]
    C1 & C2 & C3 --> D["Dedupe, Prioritize & Release Gate<br/>(decision/*.js)"]
    D --> E["Simulated Fix Preview<br/>(virtualFix.js)"]
    E --> F["Isolated :4001 Verify<br/>6 Ordered Gates (realVerify.js)"]
    F --> G["Human Approval / PDF Export<br/>(pdfReport.js)"]
```

| Mode | Trigger | Behavior |
|---|---|---|
| **DEMO Mode (Hosted)** | `VITE_DEMO_MODE=true` | Zero backend calls (`0` references to port `5000`). Replays recorded runs, flow graphs, simulated previews, `:4001` verifications, and pre-rendered `report.pdf` files from `frontend/public/demo/`. All cloning/live-audit/patch-apply actions are locked. |
| **LIVE Mode (Local)** | Local dev (`backend` on `:5000`, `frontend` on `:5173`) | Full execution against `localhost` / `127.0.0.1` apps, workspace folders, or trusted public GitHub clones on ephemeral local ports (`4100–4199`), isolated verification on `:4001`, and live PDF generation via `POST /api/export-pdf`. |

---

## 2. Backend Specification (`backend/`)

### Core Engines (`backend/engines/`)
- **`sast.js` (`runSast`)**: Static folder scan for hardcoded secrets (`sk-`), unsafe DOM/eval patterns (`innerHTML =`, `eval(...)`), exposed `.env` files, and syntax errors. Tags findings as `PATTERN_MATCH`.
- **`dast.js` (`runDast`)**: Runtime Playwright Chromium probes against a booted app for:
  - Missing OWASP security headers (`Content-Security-Policy`, `X-Frame-Options`) and wildcard CORS (`Access-Control-Allow-Origin: *`)
  - Unhandled HTTP `500` stack-trace leaks on empty/null form or API inputs
  - Canary DOM XSS execution (`window.__XSS_HIT`)
  - `375×812` mobile viewport horizontal overflow
  - Tags findings as `VERIFIED_RUNTIME` with reproducible `curl` / `grep` commands and Before PNG screenshots.
- **`flowGraph.js` (`buildFlowGraph`)**: Parses JavaScript files with `acorn` into routes, handlers, shared helper functions, and client/file nodes. Flags unresolvable dynamic dispatch calls (e.g., `exporters[format]`) as dashed `resolved: false` edges and links findings to AST nodes (`graphNodeId`).
- **`virtualFix.js` (`runVirtualFix`)**: In-browser fix simulation (using Playwright `page.route`, `addScriptTag`, and `addStyleTag`) supporting `API_500`, `DOM_XSS`, `MOBILE_OVERFLOW`, and `MISSING_SECURITY_HEADERS`. Captures Before/After diffs and screenshots with `0` source files modified.
- **`realVerify.js` (`verifyPatch`)**: Copies the project to an isolated temp directory, boots it on port `4001`, applies the candidate patch, and enforces **6 ordered gates**:
  1. `patch_valid` — exact find/replace matched once per edit
  2. `syntax` — patched JS parses cleanly via `vm.Script`
  3. `app_boots` — temp copy boots on `127.0.0.1:4001`
  4. `bug_gone` — target flaw no longer detected on `:4001`
  5. `no_regressions` — zero new findings introduced
  6. `behavior_preserved` — all baseline `2xx` endpoints still return `2xx` (rejects bad patches such as `"always return 400"`)

### Decision Layer (`backend/src/decision/`)
- **`context.js` (`buildContext`)**: Detects stack (e.g., Express), start script, route count, and form count.
- **`plan.js` (`planChecks`)**: Plans checks and skips DAST/Form Fuzzing cleanly when `appBooted === false` or `formCount === 0`.
- **`prioritize.js` (`rankFindings`)**: Ranks findings by severity, runtime verification, upstream route blast radius, and verified template availability.
- **`verdict.js` (`evaluateVerdict`)**: Sets `releaseGate` to `DO NOT SHIP` if any `CRITICAL`/`HIGH` blocker exists, `REVIEW NEEDED` for `MEDIUM`-only, or `NO BLOCKERS DETECTED` when empty.

### Security Guards, GitHub Ingest & PDF Generator (`backend/utils/`)
- **`guard.js` (`validateUrl`, `validateFolder`, `validateTarget`)**: Enforces `localhost` / `127.0.0.1` target URLs and restricts folder paths inside the workspace (blocking path traversal with HTTP `400`).
- **`ingest.js` (`parseRepoUrl`, `cloneRepo`, `cleanupClone`)**: Accepts public `https://github.com/<owner>/<repo>` URLs only, rejects credentials/unsafe schemes, enforces size (`100 MB`) and file count (`5,000`) limits, and deletes clones after runs.
- **`runtime.js` (`detectStart`, `install`, `start`)**: Runs `npm install --ignore-scripts`, detects `scripts.start`, and boots clones on ephemeral ports `4100–4199`.
- **`pdfReport.js` (`generatePdfReport`, `buildHermitBriefing`)**: Renders an A4 PDF via Playwright Chromium (`printBackground: true`, `16mm`/`14mm` margins) with workspace-guarded image embedding and 5 sections:
  1. Header & `HERMIT'S FIELD REPORT` (`buildHermitBriefing`)
  2. Blast Radius & Code Flow Graph (`graphImageBase64` + AST node table + unresolved edges)
  3. Detailed Findings, Debug Logs & Reproducible Proofs
  4. Pre-Verification (Before) vs. Post-Verification (After `:4001`) Visual Proof + 6-Gate Table + Rejected Bad Patch
  5. Coverage & Honest Scope Footer

### Express API Endpoints (`backend/server.js`, `127.0.0.1:5000`)
| Method & Route | Purpose |
|---|---|
| `GET /api/history` | Returns recorded `AuditRun` history from `backend/data/history.json` |
| `GET /api/flow-graph` | Computes and returns `flowGraph` for a guarded workspace folder |
| `POST /api/audit` | Runs SAST + `acorn` Flow Graph + Playwright DAST on a local target |
| `POST /api/repo/analyze` | Starts async GitHub clone → install → boot (`4100–4199`) → audit job (`trusted: true` required) |
| `GET /api/repo/status/:id` | Polls 5-step job status (`cloning` → `installing` → `starting` → `auditing` → `done`/`failed`) |
| `POST /api/preview-fix` | Runs `virtualFix.js` in-browser simulation |
| `POST /api/verify-fix` | Runs `realVerify.js` 6-gate verification on `:4001` |
| `POST /api/export-pdf` | Generates and downloads A4 PDF report (`2mb` JSON limit for `graphImageBase64`) |

---

## 3. Frontend Specification (`frontend/`)

- **Stack:** React 18, Vite 5, Tailwind CSS (`obsidian-*` dark palette, `Inter`, `JetBrains Mono`, `Material Symbols Outlined`), `@xyflow/react`.
- **Shared Layout (`AppShell.jsx`, `Sidebar.jsx`):**
  - Left-aligned persistent header with `[ ≡ ]` collapsible sidebar toggle, `./brand/hermitqa-icon.png` + `./brand/hermitqa-wordmark.png`, active target chip, and `DEMO MODE · RECORDED REPLAY` / `LIVE MODE · LOCAL ENGINE` badge.
  - Smooth 300ms collapsible `#app-sidebar` with view switcher (`Main Dashboard`, `Project Dashboard` + finding count badge), 6 section quick-jump anchors, `Demo Target` switcher, `Coverage Summary`, GitHub link, **Download PDF Report**, and **Download AuditRun JSON**.
- **Screen 1 — `MainDashboard.jsx`:**
  - **Start a New Audit:** `Audit a GitHub Repo` (default, URL + trust checkbox + 5-step progress tracker) and `Audit Local Workspace` (`targetUrl` + `folderPath`). Fully locked in `DEMO` mode.
  - **How to read this demo** card.
  - **Previously Audited Projects** list showing recorded runs (`Sample app (demo-app)` and `b7kch/HermitQA-flawed_repo @ 4ee7d0c`) in `DEMO` mode or `/api/history` runs in `LIVE` mode, each with severity counts and **Open Project Dashboard →**.
- **Screen 2 — `ProjectDashboard.jsx` (6-Module Workspace):**
  - Top Action & Verdict Bar (`Download PDF Report`, `Before Fixes` / `After Fixes` toggle, `← Main Dashboard`), `VerdictHeader`, `HERMIT'S AUDIT BRIEFING` executive summary card, and `AssistantPanel` (`Beginner` / `Developer` toggle).
  - **01 · SAST Analysis** (`PATTERN_MATCH`), **02 · DAST Analysis** (`VERIFIED_RUNTIME`), **03 · Code Graph & Blast Radius** (`CodeFlowGraph.jsx`), **04 · Found Bugs** (`FindingsTable.jsx`, reproducible `curl`/`grep`, Before/After thumbnails, `Copy Fix Prompt`), **05 · Simulated Fix Preview** (`SIMULATED`, `0 source files modified`), **06 · Final Approval (:4001)** (6 ordered gates + rejected bad patch contrast card + `Approve & Apply Patch` / `Revert Backup`), plus a clickable **Enlarged Screenshot Lightbox Modal**.

---

## 4. Benchmark Targets, Recording & Verification Scripts

- **`demo-app/` & `demo-app-fixed/`**: Local buggy vs. fixed Node/Express checkout & coupon demo apps (5 intentional flaws vs. 0 flaws).
- **`backend/templates/benchmarks/index.json`**: Maps `b7kch/hermitqa-flawed_repo` to `mock-notes.patches.json` (curated patches + `BAD_ALWAYS_400`).
- **Pre-recorded Demo Artifacts (`frontend/public/demo/`):** `run-001.json`, `run-002-fixed.json`, `flow-graph.json`, `flow-graph-fixed.json`, `fixes/fix-previews.json`, `verification.json`, `report.pdf`, and `repos/flawed-repo/{run,flow-graph,previews,verification}.json` + `report.pdf` + screenshots.
- **Root NPM & Verification Scripts (`package.json`, `scripts/`):**
  - `npm test` — Node test runner (`backend/test/*.test.js`, 14 unit/contract tests)
  - `npm run lint` — ESLint across `backend/`, `scripts/`, and `frontend/src/`
  - `node scripts/scan-self.js` — Self-scan for hardcoded secrets, unsafe DOM/eval patterns, and exposed `.env` files
  - `node scripts/check-demo.js` — Validates demo JSON/screenshot/PDF references and `< 10 MB` budget
  - `npm run record` / `npm run record:repo -- <repoUrl>` — Records live runs, flow graphs, previews, `:4001` verifications, and `report.pdf`
  - `node scripts/verify-flaws.js`, `npm run test:clone-safety`, `npm run bench`

---

## 5. Folder Structure

```text
hermitqa/
├── .github/workflows/ci.yml        # CI workflow (lint, unit tests, self-scan, demo check)
├── api/index.js                    # Vercel serverless entrypoint exporting backend/server.js
├── backend/
│   ├── server.js                   # Express API server (127.0.0.1:5000), rate limit, CORS, routes
│   ├── data/history.json           # Persisted local AuditRun history
│   ├── engines/
│   │   ├── sast.js                 # Static AST/regex security & hygiene scanner (runSast)
│   │   ├── dast.js                 # Playwright runtime probes (runDast)
│   │   ├── flowGraph.js            # acorn JS parser & route/call graph builder (buildFlowGraph)
│   │   ├── virtualFix.js           # In-browser fix simulation (runVirtualFix)
│   │   └── realVerify.js           # Isolated :4001 temp-copy 6-gate verifier (verifyPatch)
│   ├── src/
│   │   ├── config.js               # Backend configuration constants
│   │   ├── types.js                # JSDoc typedefs (AuditRun, Issue, FlowGraph, ReleaseGate)
│   │   └── decision/
│   │       ├── context.js          # Stack, start script, and form detection (buildContext)
│   │       ├── plan.js             # Conditional check planner (planChecks)
│   │       ├── prioritize.js       # Severity + blast-radius ranker (rankFindings)
│   │       └── verdict.js          # Release gate evaluator (evaluateVerdict)
│   ├── templates/
│   │   ├── fixTemplates.js         # Curated fix templates for demo-app & bad patch demo
│   │   └── benchmarks/
│   │       ├── index.json          # Repo slug -> benchmark patch mapping
│   │       └── mock-notes.patches.json # Curated patches + BAD_ALWAYS_400 for flawed-repo
│   ├── utils/
│   │   ├── guard.js                # Localhost URL & workspace folder guards (validateTarget)
│   │   ├── ingest.js               # Safe public GitHub clone/cleanup (parseRepoUrl, cloneRepo)
│   │   ├── runtime.js              # Isolated --ignore-scripts install & boot on 4100–4199
│   │   └── pdfReport.js            # Playwright Chromium A4 PDF generator (generatePdfReport)
│   └── test/                       # Node native test suite (14 tests)
│       ├── decision.test.js
│       ├── guard-and-ingest.test.js
│       ├── sast-and-graph.test.js
│       └── schema.test.js
├── demo-app/                       # Intentionally flawed Express + vanilla JS benchmark app
├── demo-app-fixed/                 # Clean reference version (0 flaws)
├── docs/
│   ├── architecture.md
│   ├── decision-logic.md
│   └── PROJECT_OVERVIEW.md         # This specification document
├── frontend/
│   ├── index.html                  # Dark mode root + Inter / JetBrains Mono / Material Symbols
│   ├── tailwind.config.js          # Stitch Obsidian & Royal Purple design tokens
│   ├── public/brand/               # Logo, wizard icon, wordmark, favicons
│   ├── public/demo/                # Recorded JSONs, screenshots, & pre-rendered report.pdf
│   │   ├── fixes/fix-previews.json
│   │   └── repos/flawed-repo/      # Recorded GitHub benchmark run, previews, verification, PDF
│   └── src/
│       ├── App.jsx                 # State orchestration, DEMO/LIVE routing, PDF/JSON export
│       ├── index.css / theme.css   # Global dark theme & custom styles
│       └── components/
│           ├── AppShell.jsx        # Persistent top header + collapsible sidebar + <main>
│           ├── Sidebar.jsx         # Views, 6 quick-jump anchors, coverage, JSON/PDF download
│           ├── MainDashboard.jsx   # GitHub/Local intake tabs + Previously Audited Projects
│           ├── ProjectDashboard.jsx# 6-module audit workspace, Briefing, Lightbox modal
│           ├── VerdictHeader.jsx   # Release gate & severity summary banner
│           ├── AssistantPanel.jsx  # Top-priority triage recommendation + Beginner/Developer toggle
│           ├── CodeFlowGraph.jsx   # Interactive @xyflow/react AST graph + PNG export ref
│           ├── FindingsTable.jsx   # Filterable findings list (severity / evidence tags)
│           └── FindingDrawer.jsx   # Slide-over inspector (evidence, curl, fix prompt, verify)
├── scripts/
│   ├── record.js                   # Records demo-app + demo-app-fixed JSONs & report.pdf
│   ├── record-repo.js              # Clones, audits, simulates, verifies & records GitHub repo
│   ├── check-demo.js               # Validates demo asset integrity & < 10 MB bundle budget
│   ├── scan-self.js                # Security self-scan across backend/, frontend/src/, scripts/
│   ├── verify-flaws.js             # Verifies 5/5 flaws in demo-app and 0/5 in demo-app-fixed
│   ├── test-clone-safety.js        # Verifies URL, size/file limits, and clone cleanup guards
│   └── bench.js                    # Benchmark timing script
├── eslint.config.mjs               # ESLint configuration (backend, scripts, frontend/src)
├── package.json                    # Root npm scripts (audit, demo, test, lint, record:repo)
├── README.md
└── SECURITY.md
```

---

## 6. Code-Level Reference & Data Schemas

### Core Data Contracts (`backend/src/types.js`)
- **`AuditRun`**:
  - `runId` (`string`), `timestamp` (`ISO string`), `targetUrl`, `folderPath`
  - `releaseGate`: `"DO NOT SHIP" | "REVIEW NEEDED" | "NO BLOCKERS DETECTED"`
  - `coverage`: `{ appBooted, filesScanned, checksRun, checksSkipped, endpointsProbed, notChecked }`
  - `summary`: `{ critical, high, medium, passRate }`
  - `issues`: `Issue[]`
  - Optional metadata: `context`, `plan`, `recommendedOrder`, `repo` (`{ url, commit, clonedAt, startCommand }`)
- **`Issue`**:
  - `id`, `nodeId`, `graphNodeId`, `engine` (`"SAST" | "DAST"`), `issueType`, `severity` (`"CRITICAL" | "HIGH" | "MEDIUM" | "LOW"`), `owasp`
  - `title`, `target`, `evidence`, `evidenceType` (`"VERIFIED_RUNTIME" | "PATTERN_MATCH" | "AI_SUGGESTED"`), `origin` (`"RULE" | "AI_PROBE"`)
  - `reproduce` (exact `curl` or `grep` command), `beforeScreenshot`
  - `patchable`, `fixTemplateId`, `fixCodeSnippet`, `cursorFixPrompt`, `fixStatus` (`"NONE" | "SIMULATED_PREVIEW" | "REAL_VERIFIED"`)
- **`FlowGraph`**:
  - `nodes`: `[{ id, kind, label, file, line, status, issueIds, isClient }]`
  - `edges`: `[{ from, to, kind, label, resolved, unresolved }]` (`resolved: false` renders as dashed edge)

### Key Frontend State & Export Flows (`frontend/src/App.jsx`)
- `IS_DEMO_MODE` (`import.meta.env.VITE_DEMO_MODE === "true"`): When `true`, `API_BASE` is `""` and zero requests are sent to `127.0.0.1:5000`.
- `loadDemoTarget(target)`: Loads either `./demo/run-001.json` + `./demo/fixes/fix-previews.json` (`"sample"`) or `./demo/repos/flawed-repo/run.json` + `./demo/repos/flawed-repo/previews.json` (`"mock-repo"`).
- `captureGraphPng()` & `handleDownloadPdf()`: In `DEMO` mode, downloads `./demo/report.pdf` or `./demo/repos/flawed-repo/report.pdf`. In `LIVE` mode, serializes the `@xyflow/react` `<svg>` from `graphContainerRef` onto an HTML5 `<canvas>` as PNG and `POST`s `{ auditRun, flowGraph, verification, graphImageBase64 }` to `/api/export-pdf`.

