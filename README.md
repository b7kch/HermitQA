# HermitQA

<img src="frontend/public/brand/hermitqa-logo.png" alt="HermitQA" width="320" />

A context-aware QA and security assistant for AI-assisted developers. It finds bugs, shows where they sit in your code, previews a fix, proves it on an isolated copy, and changes your project only after you approve.

[Live demo (recorded)](https://hermit-qa.vercel.app) · [Mock benchmark repo](https://github.com/b7kch/HermitQA-flawed_repo)

## 1. Chosen vertical and persona

- **Vertical:** GenAI & Developer Tools
- **Persona:** A student or solo developer who builds web apps with AI coding tools and has no dedicated QA or security team.
- **Problem:** AI makes apps fast to build, but nobody reliably checks what it ships. Traditional scanners list findings without showing where a bug sits in the call graph or whether a proposed fix actually works without breaking existing endpoints.

## 2. Approach and decision logic

HermitQA inspects the target context, runs deterministic checks, maps findings onto the code flow graph, and requires passing verification gates before any code change (see [docs/decision-logic.md](docs/decision-logic.md) and `backend/src/decision/`):

| Input (context) | Rule | Decision |
|---|---|---|
| Target URL is not `localhost` / `127.0.0.1`, or folder is outside workspace (`HERMITQA_WORKSPACE`) | `backend/utils/guard.js` (`validateTarget`) | Reject with HTTP `400` before any scan runs |
| App fails to boot or has no `scripts.start` | `coverage.appBooted === false` | Skip DAST probes; return SAST + Code Flow Graph only with the reason |
| Finding is `CRITICAL` or `HIGH` | `evaluateVerdict` in `backend/src/decision/verdict.js` | Set release gate to `DO NOT SHIP` (otherwise `REVIEW NEEDED` on Medium, or `NO BLOCKERS DETECTED`) |
| Template patch applied to temp copy on `:4001` | 6 ordered gates in `backend/engines/realVerify.js` | Reject on first failure (`patch_valid`, `syntax`, `app_boots`, `bug_gone`, `no_regressions`, `behavior_preserved`) |
| Hosted environment (`VITE_DEMO_MODE=true`) | Static replay mode in `frontend/src/App.jsx` | Disable cloning and live backend calls; replay recorded JSON from `frontend/public/demo/` |

## 3. How it works

Folder or GitHub URL → Guard & Workspace Lock → SAST (`backend/engines/sast.js`) + Playwright DAST (`backend/engines/dast.js`) + `acorn` Code Flow Graph (`backend/engines/flowGraph.js`) → Deduplicated findings with evidence tags (`VERIFIED_RUNTIME`, `PATTERN_MATCH`) → In-browser **Simulated fix preview** (`backend/engines/virtualFix.js`) → Isolated `:4001` temp-copy verification (`backend/engines/realVerify.js`) → Human approval.

```mermaid
flowchart LR
    M[MCP Client: Claude Code / Desktop] -->|stdio JSON-RPC| MCP[mcp/server.js]
    A[Local App / GitHub Clone] --> B[Guard & Workspace Lock]
    MCP --> CORE[backend/core/audit.js]
    B --> CORE
    CORE --> C1[SAST: Disk Rules]
    CORE --> C2[DAST: Playwright]
    CORE --> C3[AST Graph: acorn]
    C1 & C2 & C3 --> D[Dedupe & Release Verdict]
    D --> E[Simulated Fix Preview]
    E --> F[Temp-Copy Verify :4001\n6 Ordered Gates]
    F --> G[Human Approval / PDF Report]
```

**Evidence tags:** `VERIFIED_RUNTIME` (**Verified**) means reproduced with a real HTTP request or browser measurement. `PATTERN_MATCH` (**Pattern match**) means a static code pattern matched and needs review.

## 4. Assumptions

- Targets are web apps you own or trust, running on `localhost` / `127.0.0.1`.
- Node.js apps with `scripts.start` in `package.json` support live DAST checks; other projects receive static SAST + flow graph checks.
- Automated template patches are curated for the benchmark repos (`backend/templates/fixTemplates.js` and `backend/templates/benchmarks/`); other repos receive findings, reproduce `curl` commands, and copyable fix prompts.

## 5. Limitations

- Not a security guarantee: `NO BLOCKERS DETECTED` means no blockers were found by these checks.
- **Host execution of cloned repos:** When running locally, a cloned repository's `npm start` executes on the host machine (the `"I trust this repository"` checkbox is a UI confirmation, not a security boundary). Planned fix: run clone, install, and boot inside Vercel Sandbox microVMs with a restricted network policy.
- **Language & SAST scope:** `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.tsx` (plus `.html` and `.py` pattern rules) with safe `acorn` AST parsing and pattern-based SAST rules (`innerHTML =`, `eval(`, `exec`/`execSync` command injection, `fs` + `path` traversal, weak `md5`/`sha1` hashes, `httpOnly: false` cookies, wildcard CORS with `credentials: true`, hardcoded key prefixes, exposed `.env`).
- **Curated patches & verification concurrency:** Automated `:4001` temp-copy patches are curated templates only (`backend/templates/`), and verification runs one target at a time on fixed port `4001`.
- **Probe coverage:** No authentication/session flows, CSRF, or SQL/command injection probes (`HermitQA-flawed_repo` includes `GET /api/notes/:id` as a documented expected miss under *Not checked*).
- **Hosted demo:** The hosted site (`VITE_DEMO_MODE=true`) replays recorded runs; GitHub cloning and live audits run locally only (`process.env.VERCEL` returns `403` on `/api/*`).

## 6. Run it

```bash
git clone https://github.com/b7kch/HermitQA.git
cd HermitQA

# Fetch demo-app and demo-app-fixed fixtures on demand (override source with DEMO_FIXTURES_REPO / DEMO_FIXTURES_REF)
npm run fixtures:pull

# Install dependencies
npm --prefix demo-app install
npm --prefix backend install
npm --prefix frontend install
npx --prefix backend playwright install chromium

# Terminal 1: start the buggy sample app (port 4000)
npm run demo

# Terminal 2: start the audit backend (port 5000)
npm run audit

# Terminal 3: start the dashboard in LIVE mode (port 5173)
npm --prefix frontend run dev
```

To build and serve the combined local app on `http://127.0.0.1:5000`: `npm run build:local` followed by `npm run audit`.  
To build the static hosted demo: `VITE_DEMO_MODE=true npm run build`.  
To record the sample app or a benchmark repo: `npm run record` and `npm run record:repo -- https://github.com/b7kch/HermitQA-flawed_repo`.

### MCP integration (Claude Code / Claude Desktop)

HermitQA exposes a local stdio MCP server (`mcp/server.js`) with four read-only/preview/verify tools (no source-writing tools):

- `hermitqa_audit` (`{ folderPath, targetUrl? }`)
- `hermitqa_flow_graph` (`{ folderPath }`)
- `hermitqa_preview_fix` (`{ targetUrl, issueType, issueId? }`)
- `hermitqa_verify_fix` (`{ folderPath, targetUrl, issueType }`)

Optional workspace root override: set `HERMITQA_WORKSPACE=/path/to/projects` (defaults to the HermitQA repository root).

**Claude Code quickstart:**

```bash
claude mcp add hermitqa -- node /absolute/path/to/HermitQA/mcp/server.js
```

**Claude Desktop `mcpServers` config:**

```json
{
  "mcpServers": {
    "hermitqa": {
      "command": "node",
      "args": ["/absolute/path/to/HermitQA/mcp/server.js"],
      "env": {
        "HERMITQA_WORKSPACE": "/absolute/path/to/your/projects"
      }
    }
  }
}
```

### CWE / OWASP Mapping

| Issue Type | OWASP (2025) | CWE |
|---|---|---|
| `HARDCODED_SECRET` | `OWASP A04:2025` | `CWE-798` |
| `DOM_XSS` / `innerHTML =` | `OWASP A05:2025` | `CWE-79` |
| `UNSAFE_PATTERN` (`eval(`) | `OWASP A05:2025` | `CWE-95` |
| `UNSAFE_PATTERN` (command injection `exec` / `execSync`) | `OWASP A05:2025` | `CWE-78` |
| `UNSAFE_PATTERN` (path traversal `fs` + `path`) | `OWASP A05:2025` | `CWE-22` |
| `UNSAFE_PATTERN` (weak hash `md5` / `sha1`) | `OWASP A05:2025` | `CWE-328` |
| `UNSAFE_PATTERN` (insecure cookie `httpOnly: false`) | `OWASP A05:2025` | `CWE-614` |
| `MISSING_SECURITY_HEADERS` / CORS (`credentials: true` + `*`) | `OWASP A02:2025` / `A05:2025` | `CWE-693` / `CWE-942` |
| `API_500` (stack trace leak) | `OWASP A10:2025` | `CWE-209` |
| `EXPOSED_ENV` / `BAD_FILENAME` | `OWASP A02:2025` | `CWE-538` |
| `SYNTAX_ERROR` | `OWASP A10:2025` | `CWE-20` |

## 7. Testing

- `npm test` (`node --test backend/test/*.test.js`): **47 of 47** unit & integration tests passing across `decision/`, `guard.js` (including `HERMITQA_WORKSPACE`), `ingest.js`, `sast.js` (including expanded CWE-78/22/328/614/942 rules), `flowGraph.js`, `pdfReport.js` HTML escaping, `mcp/server.js` stdio tools, Express API guards (`api.test.js`), resilience (`resilience.test.js`), and `AuditRun` + `cwe` schema validation.
- `npm run lint`: **0 errors, 0 warnings** (`eslint backend scripts mcp frontend/src`).
- `node scripts/scan-self.js`: **PASSED** (0 secrets, 0 unsafe patterns, 0 exposed `.env` files).
- `node scripts/verify-flaws.js`: verifies **5 of 5** planted flaws in `demo-app` and **0 of 5** in `demo-app-fixed`.
- `npm run test:clone-safety`: runs **4 of 4** safety checks (invalid URL rejection, `postinstall` hook blocked via `--ignore-scripts`, over-limit repo rejection & cleanup, and `clones/` + ports `4100–4199` clean).
- `node scripts/check-demo.js`: verifies all recorded demo JSON, screenshot, and PDF paths exist (`2.20 MB < 10 MB`).
- CI workflow: [.github/workflows/ci.yml](.github/workflows/ci.yml) runs `npm run lint`, `node scripts/scan-self.js`, `npm test`, and `node scripts/check-demo.js` on every push to `main`.

## 8. Security notes

- `backend/utils/guard.js` restricts live audits to `localhost` / `127.0.0.1` and folders inside the workspace root.
- `backend/utils/ingest.js` and `backend/utils/runtime.js` call `git` and `npm` with fixed argument lists, `--depth 1 --single-branch`, `--ignore-scripts`, 100 MB / 5,000-file limits, symlink stripping, and require explicit `"I trust this repository"` confirmation before starting cloned code.
- `demo-app/` and `demo-app-fixed/` contain intentional fake secrets (`sk-demo-...`) for local testing only and bind to `127.0.0.1:4000`.
- See [SECURITY.md](SECURITY.md) for the full threat model and trust boundaries.

## 9. Efficiency and accessibility

- **Measured benchmark (`npm run bench`):** 5 consecutive audits against `demo-app` measured a **median total time of 4996 ms** (SAST `7–13 ms`, Code Flow Graph `12–25 ms`, DAST `4818–5100 ms`), driver peak RSS **58.7 MB**.
- **Bundle size:** `frontend/dist/` builds to `456.46 kB` JS (`148.09 kB` gzip) and `29.98 kB` CSS (`6.83 kB` gzip).
- **Accessibility:** Keyboard-accessible collapsible sidebar, 4-tab finding drawer with `Escape` close, focus return, and `:focus-visible` rings, `aria-live="polite"` status region, **List view** table for the Code Flow Graph with blast-radius selection, `prefers-reduced-motion` support, and verified zero horizontal overflow at `375x812`.

## 10. Evaluation map

| Focus area | Where to look |
|---|---|
| Problem Statement Alignment | Sections 1–3; [docs/decision-logic.md](docs/decision-logic.md); `backend/src/decision/` |
| Code Quality | [docs/architecture.md](docs/architecture.md); `backend/src/`; `eslint.config.mjs` |
| Security | Section 8; [SECURITY.md](SECURITY.md); `backend/utils/guard.js`; `scripts/scan-self.js` |
| Efficiency & Determinism | Section 9; `npm run bench`; `scripts/record.js`; `scripts/check-demo.js` |
| Testing | Section 7; `backend/test/`; [.github/workflows/ci.yml](.github/workflows/ci.yml) |
| Accessibility & Brand UI | `frontend/src/theme.css`; `frontend/src/components/` |

## 11. Similar tools

`ghost-qa`, `BugMonkey`, and `QA Panda` cover parts of automated web QA. HermitQA focuses on deterministic checks with explicit evidence tags (`Verified` vs `Pattern match`), an AST-parsed Code Flow Graph with blast radius, and temp-copy verification gates before human approval.

## License

MIT
