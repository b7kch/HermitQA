# HermitQA MVP Completion Summary

**Branch / Tag:** `main` & `mvp` at `mvp-final` (`e85d4e0`)  
**Repository:** https://github.com/b7kch/HermitQA

## Completed Milestones

| Milestone | Scope | Key Files |
|---|---|---|
| **Prototype (proto-v1)** | `demo-app` (5 planted flaws) + `demo-app-fixed` (0 flaws), Guard, SAST, DAST, `/api/audit`, static demo-mode dashboard, Vercel config | `demo-app/`, `demo-app-fixed/`, `scripts/verify-flaws.js`, `backend/server.js`, `frontend/vercel.json` |
| **M0 — Live Mode** | Local `LIVE` mode with `AuditBar` (`POST http://localhost:5000/api/audit`), `LIVE`/`DEMO` badge, guard & unreachable error handling; zero port `5000` calls in `DEMO` mode | `frontend/src/App.jsx`, `frontend/src/components/AuditBar.jsx` |
| **M1 — Code Flow Graph** | `demo-app` shared helpers (`calcTotal`, `validateCart`, `/api/cart`, dynamic call), `acorn` AST parser (`GET /api/flow-graph`), `@xyflow/react` graph tab, blast radius, `View in graph`, `graphNodeId` mapping | `backend/engines/flowGraph.js`, `frontend/src/components/CodeFlowGraph.jsx` |
| **M2 — Simulated Fix Preview** | In-browser previews (`page.route`, `page.addScriptTag`, `page.addStyleTag`), `POST /api/preview-fix`, recorded `fixes/fix-previews.json` + Before/After screenshots | `backend/engines/virtualFix.js`, `frontend/public/demo/fixes/fix-previews.json` |
| **M3 — Real Verification** | Template patches, temp-copy re-audit on port `4001`, 6 ordered gates, `POST /api/verify-fix`, rejected bad patch (`behavior_preserved: false`), recorded `verification.json` | `backend/templates/fixTemplates.js`, `backend/engines/realVerify.js`, `frontend/public/demo/verification.json` |
| **M4 — Brand Kit & Polish** | HermitQA wizard logo & favicon, `theme.css` (palette, `.vignette`, `--sim` vs `--ok`), 4-tab drawer (**Evidence**, **Fix preview**, **Verify**, **Prompt**), severity & evidence filter chips | `frontend/public/brand/`, `frontend/src/theme.css`, `frontend/src/components/FindingDrawer.jsx`, `frontend/src/components/FindingsTable.jsx` |
| **M5 — Record & Package** | Unified `npm run record`, `scripts/check-demo.js`, updated `README.md`, `VITE_DEMO_MODE=true npm run build`, pushed to `origin` | `scripts/record.js`, `scripts/check-demo.js`, `README.md` |

## Verified Checks

- `node scripts/verify-flaws.js`: **5 of 5** flaws in `demo-app`, **0 of 5** in `demo-app-fixed`.
- `node scripts/check-demo.js`: all referenced demo JSON & screenshot paths exist; `frontend/public/demo/` size is **0.51 MB** (`< 10 MB`).
- `VITE_DEMO_MODE=true npm run build` + headless Chromium check on `frontend/dist/`:
  - Brand logo & `.vignette` loaded; zero console errors, zero page errors, zero HTTP 4xx/5xx responses.
  - All 4 drawer tabs, Before/After simulated previews, 6 passing verification gates, and **"Why gates matter"** rejected bad patch rendered cleanly.
  - Mobile `375x812` layout: `scrollWidth === 375` (`innerWidth === 375`, zero horizontal overflow).

## Remaining Manual Steps

1. Open the Production Vercel URL in a private window and on a phone to confirm public access.
2. Record the 60-second local demo video (`npm run demo`, `npm run audit`, `npm run demo:fixed`).
3. Capture PPT screenshots from the live link and submit.
