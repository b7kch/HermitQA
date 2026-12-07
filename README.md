# HermitQA

<img src="frontend/public/brand/hermitqa-logo.png" alt="HermitQA" width="320" />

A context-aware QA and security assistant for AI-assisted developers. It finds bugs, shows where they sit in your code, previews a fix, proves it on an isolated copy, and changes your project only after you approve.

[Live demo (recorded)](https://hermit-qa.vercel.app) · [Mock benchmark repo](https://github.com/b7kch/HermitQA-flawed_repo)

## 1. Chosen vertical and persona

- **Vertical:** GenAI & Developer Tools
- **Persona:** A student or solo developer who builds web apps with AI coding tools and has no dedicated QA or security team.
- **Problem:** AI makes apps fast to build, but nobody reliably checks what it ships. Traditional scanners list findings without showing where a bug sits in the call graph or whether a proposed fix actually works without breaking existing endpoints.

## 2. Approach and decision logic

[Verify](docs/decision-logic.md) — **Approach & decision logic:** HermitQA inspects the target context, runs deterministic checks, maps findings onto the code flow graph, and requires passing verification gates before any code change (see [docs/decision-logic.md](docs/decision-logic.md) and `backend/src/decision/`):

| Input (context) | Rule | Decision |
|---|---|---|
| Target URL is not `localhost` / `127.0.0.1`, or folder is outside workspace | `backend/utils/guard.js` (`validateTarget`) | Reject with HTTP `400` before any scan runs |
| App fails to boot or has no `scripts.start` | `coverage.appBooted === false` | Skip DAST probes; return SAST + Code Flow Graph only with the reason |
| Finding is `CRITICAL` or `HIGH` | `computeSummaryAndGate` in `backend/server.js` | Set release gate to `DO NOT SHIP` (otherwise `REVIEW NEEDED` on Medium, or `NO BLOCKERS DETECTED`) |
| Template patch applied to temp copy on `:4001` | 6 ordered gates in `backend/engines/realVerify.js` | Reject on first failure (`patch_valid`, `syntax`, `app_boots`, `bug_gone`, `no_regressions`, `behavior_preserved`) |
| Hosted environment (`VITE_DEMO_MODE=true`) | Static replay mode in `frontend/src/App.jsx` | Disable cloning and live backend calls; replay recorded JSON from `frontend/public/demo/` |

## 3. How it works

Folder or GitHub URL → Guard & Workspace Lock → SAST (`backend/engines/sast.js`) + Playwright DAST (`backend/engines/dast.js`) + `acorn` Code Flow Graph (`backend/engines/flowGraph.js`) → Deduplicated findings with evidence tags (`VERIFIED_RUNTIME`, `PATTERN_MATCH`) → In-browser **Simulated fix preview** (`backend/engines/virtualFix.js`) → Isolated `:4001` temp-copy verification (`backend/engines/realVerify.js`) → Human approval.

```mermaid
flowchart LR
    A[Local App / GitHub Clone] --> B[Guard & Workspace Lock]
    B --> C1[SAST: Disk Rules]
    B --> C2[DAST: Playwright]
    B --> C3[AST Graph: acorn]
    C1 & C2 & C3 --> D[Dedupe & Release Verdict]
    D --> E[Simulated Fix Preview]
    E --> F[Temp-Copy Verify :4001\n6 Ordered Gates]
    F --> G[Human Approval]
```

**Evidence tags:** `VERIFIED_RUNTIME` (**Verified**) means reproduced with a real HTTP request or browser measurement. `PATTERN_MATCH` (**Pattern match**) means a static code pattern matched and needs review.

## 4. Assumptions

- Targets are web apps you own or trust, running on `localhost` / `127.0.0.1`.
- Node.js apps with `scripts.start` in `package.json` support live DAST checks; other projects receive static SAST + flow graph checks.
- Automated template patches are curated for the benchmark repos (`backend/templates/fixTemplates.js` and `backend/templates/benchmarks/`); other repos receive findings, reproduce `curl` commands, and copyable fix prompts.

## 5. Limitations

- Not a security guarantee: `NO BLOCKERS DETECTED` means no blockers were found by these checks.
- Login/session flows and business-logic authorization flaws are not covered (`HermitQA-flawed_repo` includes `GET /api/notes/:id` as a documented expected miss under *Not checked*).
- The Code Flow Graph uses static `acorn` parsing and draws unresolvable dynamic calls (such as `exporters[format]`) as dashed `resolved: false` edges.
- The hosted site replays recorded runs; GitHub cloning and live audits run locally only.

## 6. Run it

```bash
git clone https://github.com/b7kch/HermitQA.git
cd HermitQA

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

To build the static hosted demo: `VITE_DEMO_MODE=true npm run build`.  
To record the sample app or a benchmark repo: `npm run record` and `npm run record:repo -- https://github.com/b7kch/HermitQA-flawed_repo`.

## 7. Testing

- `npm test` (`node --test backend/test/*.test.js`): **14 of 14** unit tests passing across `decision/` (`context`, `plan`, `prioritize`, `verdict`), `guard.js`, `ingest.js` (`parseRepoUrl`, `cleanupClone`), `sast.js`, `flowGraph.js`, and `AuditRun` JSON contract validation.
- `npm run lint`: **0 errors, 0 warnings** (`eslint backend scripts frontend/src`).
- `node scripts/scan-self.js`: **PASSED** (0 secrets, 0 unsafe patterns, 0 exposed `.env` files).
- `node scripts/verify-flaws.js`: verifies **5 of 5** planted flaws in `demo-app` and **0 of 5** in `demo-app-fixed`.
- `npm run test:clone-safety`: runs **4 of 4** safety checks (invalid URL rejection, `postinstall` hook blocked via `--ignore-scripts`, over-limit repo rejection & cleanup, and `clones/` + ports `4100–4199` clean).
- `node scripts/check-demo.js`: verifies all recorded demo JSON and screenshot paths exist (`0.72 MB < 10 MB`).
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
