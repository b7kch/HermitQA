# HermitQA Decision Logic

HermitQA's decision layer (`backend/src/decision/`) turns raw scan outputs into an explainable plan, prioritized fix order, and release verdict.

## 1. Context Extraction (`context.js`)

`buildContext(folder, runtime)` inspects the target folder and runtime status to produce:
- `stack`: `"express"` (Express in `package.json`), `"static"` (HTML files present), or `"unknown"`
- `hasStartScript`, `hasLockfile`, `hasTests`
- `routeCount`, `formCount`, `jsFileCount`, `sizeKb`, `booted`

## 2. Check Planning (`plan.js`)

`planChecks(context)` decides which checks run and which are skipped, recording a plain-English `reason` for each:

| Check | Condition to Run | Reason When Skipped |
|---|---|---|
| `SAST` | Always runs | — |
| `Code Flow Graph` | `context.jsFileCount > 0` | No JavaScript files found in the target folder |
| `DAST (Headers, XSS, Mobile)` | `context.booted === true` | App did not boot or was unreachable on localhost |
| `Form Fuzzing` | `context.booted === true && context.formCount > 0` | App did not boot, or no HTML forms found on the target page |

## 3. Finding Prioritization (`prioritize.js`)

`rankFindings(issues, graph)` computes a deterministic priority score for every finding:

```text
score = severityWeight × evidenceWeight × (1 + routesAffected) × fixFactor
```

- `severityWeight`: `CRITICAL = 4`, `HIGH = 3`, `MEDIUM = 2`, `LOW = 1`
- `evidenceWeight`: `VERIFIED_RUNTIME = 1.5`, `PATTERN_MATCH = 1.0`, `AI_SUGGESTED = 0.7`
- `routesAffected`: number of upstream `route` nodes in the Code Flow Graph that reach `issue.graphNodeId`
- `fixFactor`: `1.0` when `issue.patchable === true`, `0.8` otherwise

The highest-scoring finding becomes the Assistant panel's **"Fix this first"** recommendation.

## 4. Release Verdict (`verdict.js`)

`evaluateVerdict(issues, checksRun)` applies fixed thresholds:
- `DO NOT SHIP`: `critical > 0 || high > 0`
- `REVIEW NEEDED`: `critical === 0 && high === 0 && medium > 0`
- `NO BLOCKERS DETECTED`: `critical === 0 && high === 0 && medium === 0`
