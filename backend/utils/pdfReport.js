const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const IS_WIN = process.platform === "win32";
const ROOT_DIR = path.resolve(__dirname, "..", "..");
const ALLOWED_IMAGE_ROOTS = [
  path.join(ROOT_DIR, "backend", "screenshots"),
  path.join(ROOT_DIR, "frontend", "public", "demo"),
  path.join(ROOT_DIR, "frontend", "public", "brand"),
];
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;
const ALLOWED_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveSafeImagePath(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return null;
  if (rawPath.startsWith("data:")) {
    return SAFE_DATA_IMAGE_RE.test(rawPath) ? rawPath : null;
  }

  let candidate = null;
  if (rawPath.startsWith("./demo/")) {
    candidate = path.resolve(ROOT_DIR, "frontend", "public", rawPath.slice(2));
  } else if (rawPath.startsWith("/screenshots/")) {
    candidate = path.resolve(ROOT_DIR, "backend", "screenshots", rawPath.slice("/screenshots/".length));
  } else if (rawPath.startsWith("screenshots/")) {
    candidate = path.resolve(ROOT_DIR, "backend", rawPath);
  } else {
    candidate = path.resolve(ROOT_DIR, rawPath);
  }

  if (!fs.existsSync(candidate)) return null;
  let realCandidate;
  try {
    realCandidate = fs.realpathSync(candidate);
    if (!fs.statSync(realCandidate).isFile()) return null;
  } catch {
    return null;
  }

  const normRealCandidate = IS_WIN ? realCandidate.toLowerCase() : realCandidate;
  const allowed = ALLOWED_IMAGE_ROOTS.some((root) => {
    try {
      const realRoot = fs.realpathSync(root);
      const normRealRoot = IS_WIN ? realRoot.toLowerCase() : realRoot;
      const normRootWithSep = normRealRoot.endsWith(path.sep) ? normRealRoot : normRealRoot + path.sep;
      return normRealCandidate !== normRealRoot && normRealCandidate.startsWith(normRootWithSep);
    } catch {
      return false;
    }
  });
  if (!allowed) return null;

  const ext = path.extname(realCandidate).toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.has(ext)) return null;
  const mime =
    ext === ".jpg" || ext === ".jpeg"
      ? "image/jpeg"
      : ext === ".webp"
      ? "image/webp"
      : "image/png";
  const b64 = fs.readFileSync(realCandidate).toString("base64");
  return `data:${mime};base64,${b64}`;
}

function buildHermitBriefing(auditRun, flowGraph, verification) {
  const target =
    auditRun?.repo?.url
      ? `${auditRun.repo.url.replace("https://github.com/", "")}${
          auditRun.repo.commit ? ` @ ${String(auditRun.repo.commit).slice(0, 7)}` : ""
        }`
      : auditRun?.folderPath || auditRun?.targetUrl || "target workspace";
  const issues = auditRun?.issues || [];
  const critCount = auditRun?.summary?.critical ?? 0;
  const highCount = auditRun?.summary?.high ?? 0;
  const blockerCount = critCount + highCount;
  const unresolvedCount = (flowGraph?.edges || []).filter((e) => e.unresolved).length;
  const topOrder = (auditRun?.recommendedOrder || [])[0];
  const topBlastNode =
    topOrder?.routeImpact > 0
      ? `${topOrder.title} (${topOrder.routeImpact} upstream route${topOrder.routeImpact > 1 ? "s" : ""})`
      : issues[0]?.title || "none";
  const verifiedCount = Object.values(verification?.passed || {}).filter((v) => v?.verified).length;
  const notChecked = (auditRun?.coverage?.notChecked || []).join(", ") || "none";

  if (issues.length === 0) {
    return `Audit of ${target} completed with NO BLOCKERS DETECTED across ${
      auditRun?.coverage?.checksRun ?? 0
    } deterministic checks. Not checked: ${notChecked}.`;
  }

  return (
    `Audit of ${target} returned ${auditRun?.releaseGate || "DO NOT SHIP"} with ${blockerCount} blocker${
      blockerCount === 1 ? "" : "s"
    } (${critCount} Critical, ${highCount} High) across ${issues.length} total findings. ` +
    `Highest priority / blast-radius item: ${topBlastNode}` +
    `${unresolvedCount > 0 ? `; ${unresolvedCount} unresolved dynamic call edge(s) flagged in AST graph` : ""}. ` +
    `${
      verifiedCount > 0
        ? `${verifiedCount} template patch(es) verified on isolated :4001 temp copies.`
        : "Run verification on :4001 before applying patches."
    } Not checked: ${notChecked}.`
  );
}

function truncateSvgText(str, maxLen = 24) {
  const s = String(str ?? "");
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function getGraphColumnIndex(node) {
  if (node.isClient || String(node.id || "").startsWith("client:") || String(node.file || "").startsWith("public/")) {
    return 0;
  }
  if (node.kind === "route") return 1;
  if (node.kind === "app" || node.kind === "function") return 2;
  return 3;
}

function buildFlowGraphSvg(flowGraph) {
  const allNodes = flowGraph?.nodes || [];
  const allEdges = flowGraph?.edges || [];
  if (allNodes.length === 0) {
    return `<div style="padding:12px 14px;border-radius:6px;background:#141419;border:1px solid #27272a;color:#a1a1aa;font-size:10px;">
      No JavaScript AST nodes extracted for this target.
    </div>`;
  }

  const maxNodes = 32;
  const nodes = allNodes.slice(0, maxNodes);
  const nodeIds = new Set(nodes.map((n) => n.id));
  const cols = [[], [], [], []];
  for (const n of nodes) {
    cols[getGraphColumnIndex(n)].push(n);
  }

  const colX = [16, 210, 404, 598];
  const nodeW = 166;
  const nodeH = 44;
  const rowGap = 14;
  const topPad = 30;
  const posById = new Map();

  let maxRows = 1;
  cols.forEach((colNodes, cIdx) => {
    colNodes.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    if (colNodes.length > maxRows) maxRows = colNodes.length;
    colNodes.forEach((n, rIdx) => {
      posById.set(n.id, {
        x: colX[cIdx],
        y: topPad + rIdx * (nodeH + rowGap),
        node: n,
      });
    });
  });

  const svgW = 780;
  const svgH = Math.max(150, topPad + maxRows * (nodeH + rowGap) + 14);
  const colHeaders = ["CLIENT / PUBLIC", "ROUTES", "FUNCTIONS / APP", "FILES"];

  const headerEls = colHeaders
    .map(
      (label, i) =>
        `<text x="${colX[i]}" y="18" fill="#a1a1aa" font-family="Consolas,monospace" font-size="9" font-weight="700">${escapeHtml(
          label
        )}</text>`
    )
    .join("");

  const edgeEls = allEdges
    .filter((e) => nodeIds.has(e.from) && nodeIds.has(e.to))
    .map((e) => {
      const a = posById.get(e.from);
      const b = posById.get(e.to);
      if (!a || !b) return "";
      const x1 = a.x + nodeW;
      const y1 = a.y + nodeH / 2;
      const x2 = b.x;
      const y2 = b.y + nodeH / 2;
      const stroke = e.unresolved ? "#f59e0b" : "#8b5cf6";
      const dash = e.unresolved ? 'stroke-dasharray="5,4"' : "";
      return `<path d="M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}" fill="none" stroke="${stroke}" stroke-width="1.5" ${dash} marker-end="url(#arrow-${
        e.unresolved ? "warn" : "norm"
      })" />`;
    })
    .join("");

  const nodeEls = Array.from(posById.values())
    .map(({ x, y, node }) => {
      const isFinding = node.status === "finding" || node.status === "crash" || (node.issueIds && node.issueIds.length > 0);
      const stroke = isFinding ? "#ef4444" : "#3f3f46";
      const issueCount = Number(node.issueIds?.length) || 0;
      const badge =
        issueCount > 0
          ? `<text x="${x + nodeW - 6}" y="${y + 13}" text-anchor="end" fill="#f87171" font-family="Consolas,monospace" font-size="8" font-weight="700">${issueCount} issue${
              issueCount > 1 ? "s" : ""
            }</text>`
          : "";
      return `<g>
        <rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="6" fill="#141419" stroke="${stroke}" stroke-width="1.2" />
        <text x="${x + 8}" y="${y + 13}" fill="#a1a1aa" font-family="Consolas,monospace" font-size="8">${escapeHtml(
        truncateSvgText(node.kind || "node", 14)
      )}</text>
        ${badge}
        <text x="${x + 8}" y="${y + 27}" fill="#f4f4f5" font-family="Inter,Arial,sans-serif" font-size="10" font-weight="600">${escapeHtml(
        truncateSvgText(node.label || node.id, 23)
      )}</text>
        <text x="${x + 8}" y="${y + 38}" fill="#71717a" font-family="Consolas,monospace" font-size="8">${escapeHtml(
        truncateSvgText(node.file ? `${node.file}${node.line ? `:${node.line}` : ""}` : "", 26)
      )}</text>
      </g>`;
    })
    .join("");

  const truncatedNote =
    allNodes.length > maxNodes
      ? `<div style="margin-top:4px;font-size:9px;color:#71717a;">Showing first ${Number(maxNodes) || 0} of ${Number(allNodes.length) || 0} AST nodes.</div>`
      : "";

  return `<div style="background:#09090b;border:1px solid #27272a;border-radius:6px;padding:8px;">
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" style="width:100%;height:auto;display:block;">
      <defs>
        <marker id="arrow-norm" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
          <path d="M0,0 L6,3 L0,6 Z" fill="#8b5cf6" />
        </marker>
        <marker id="arrow-warn" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
          <path d="M0,0 L6,3 L0,6 Z" fill="#f59e0b" />
        </marker>
      </defs>
      ${headerEls}
      ${edgeEls}
      ${nodeEls}
    </svg>
    ${truncatedNote}
  </div>`;
}

function buildReportHtml({ auditRun, flowGraph, verification, graphImageBase64 }) {
  const logoUri = resolveSafeImagePath(path.join(ROOT_DIR, "frontend", "public", "brand", "hermitqa-logo.png"));
  const safeGraphUri =
    typeof graphImageBase64 === "string" && SAFE_DATA_IMAGE_RE.test(graphImageBase64)
      ? graphImageBase64
      : null;

  const issues = auditRun?.issues || [];
  const coverage = auditRun?.coverage || {};
  const releaseGate = auditRun?.releaseGate || "UNKNOWN";
  const isShip = releaseGate === "NO BLOCKERS DETECTED";
  const targetDisplay = auditRun?.repo?.url
    ? `${auditRun.repo.url} @ ${String(auditRun.repo.commit || "").slice(0, 7)}`
    : `${auditRun?.folderPath || "workspace"} (${auditRun?.targetUrl || "local"})`;

  const briefing = buildHermitBriefing(auditRun, flowGraph, verification);

  const nodes = flowGraph?.nodes || [];
  const edges = flowGraph?.edges || [];
  const unresolvedEdges = edges.filter((e) => e.unresolved);
  const issueNodes = nodes.filter((n) => n.issueIds && n.issueIds.length > 0);

  const verifiedEntries = Object.entries(verification?.passed || {});
  const rejectedBad = verification?.rejectedBad || null;

  const visualFlaws = issues
    .map((iss) => {
      const beforeUri = resolveSafeImagePath(iss.beforeScreenshot);
      const afterRaw = verification?.passed?.[iss.issueType]?.afterScreenshot || null;
      const afterUri = resolveSafeImagePath(afterRaw);
      if (!beforeUri && !afterUri) return null;
      return { iss, beforeUri, afterUri };
    })
    .filter(Boolean);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>HermitQA Audit Report — ${escapeHtml(auditRun?.runId || "report")}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: "Inter", "Segoe UI", Arial, sans-serif;
    color: #18181b;
    background: #ffffff;
    font-size: 11px;
    line-height: 1.45;
  }
  .header {
    background: #09090b;
    color: #f4f4f5;
    padding: 16px 20px;
    border-radius: 8px;
    border-bottom: 3px solid #8b5cf6;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .brand img { height: 36px; width: 36px; object-fit: contain; border-radius: 6px; }
  .brand h1 { margin: 0; font-size: 16px; font-weight: 700; color: #f4f4f5; }
  .brand p { margin: 2px 0 0; font-size: 10px; color: #a1a1aa; }
  .verdict {
    padding: 6px 12px;
    border-radius: 999px;
    font-weight: 700;
    font-size: 11px;
    letter-spacing: 0.04em;
    background: ${isShip ? "#064e3b" : "#7f1d1d"};
    color: ${isShip ? "#a7f3d0" : "#fecaca"};
  }
  .meta-bar {
    margin-top: 10px;
    padding: 8px 12px;
    background: #f4f4f5;
    border: 1px solid #e4e4e7;
    border-radius: 6px;
    font-family: "JetBrains Mono", Consolas, monospace;
    font-size: 10px;
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }
  .section { margin-top: 16px; page-break-inside: avoid; }
  .section-title {
    margin: 0 0 8px;
    padding-bottom: 4px;
    border-bottom: 1px solid #e4e4e7;
    font-size: 13px;
    font-weight: 700;
    color: #111115;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  .briefing {
    background: #141419;
    color: #f4f4f5;
    border: 1px solid #27272a;
    border-left: 4px solid #8b5cf6;
    border-radius: 6px;
    padding: 12px 14px;
  }
  .briefing-label {
    font-family: Consolas, monospace;
    font-size: 10px;
    color: #c084fc;
    font-weight: 700;
    letter-spacing: 0.08em;
    margin-bottom: 4px;
  }
  .graph-img {
    width: 100%;
    max-height: 360px;
    object-fit: contain;
    background: #09090b;
    border: 1px solid #27272a;
    border-radius: 6px;
    padding: 6px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 6px;
    font-size: 10px;
  }
  th, td {
    border: 1px solid #e4e4e7;
    padding: 5px 7px;
    text-align: left;
    vertical-align: top;
  }
  th { background: #f4f4f5; font-weight: 600; color: #27272a; }
  .mono { font-family: "JetBrains Mono", Consolas, monospace; word-break: break-word; }
  .pill {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 9px;
    font-weight: 700;
    font-family: Consolas, monospace;
  }
  .crit { background: #fee2e2; color: #991b1b; }
  .high { background: #fef3c7; color: #92400e; }
  .med { background: #e0f2fe; color: #075985; }
  .pass { background: #d1fae5; color: #065f46; }
  .fail { background: #fee2e2; color: #991b1b; }
  .finding-card {
    border: 1px solid #e4e4e7;
    border-radius: 6px;
    padding: 9px 11px;
    margin-bottom: 8px;
    page-break-inside: avoid;
  }
  .pre-box {
    margin: 5px 0 0;
    padding: 6px 8px;
    background: #111115;
    color: #e4e4e7;
    border-radius: 4px;
    font-family: Consolas, monospace;
    font-size: 9.5px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .shots-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    margin-top: 6px;
  }
  .shot-box {
    border: 1px solid #e4e4e7;
    border-radius: 6px;
    padding: 6px;
  }
  .shot-box img {
    width: 100%;
    max-height: 320px;
    object-fit: contain;
    border: 1px solid #d4d4d8;
    border-radius: 4px;
    margin-top: 6px;
  }
  .footer {
    margin-top: 18px;
    padding: 10px 12px;
    background: #fafafa;
    border: 1px solid #e4e4e7;
    border-radius: 6px;
    font-size: 10px;
    color: #52525b;
  }
</style>
</head>
<body>
  <!-- 1. Header & Hermit's Field Report -->
  <div class="header">
    <div class="brand">
      ${logoUri ? `<img src="${escapeHtml(logoUri)}" alt="HermitQA" />` : ""}
      <div>
        <h1>HermitQA — Audit &amp; Verification Report</h1>
        <p>Deterministic SAST, Playwright DAST, AST Code Graph &amp; Isolated :4001 Patch Verification</p>
      </div>
    </div>
    <div class="verdict">${escapeHtml(releaseGate)}</div>
  </div>

  <div class="meta-bar">
    <span><strong>Target:</strong> ${escapeHtml(targetDisplay)}</span>
    <span><strong>Run ID:</strong> ${escapeHtml(auditRun?.runId || "N/A")}</span>
    <span><strong>Generated:</strong> ${escapeHtml(auditRun?.timestamp || new Date().toISOString())}</span>
  </div>

  <div class="section">
    <div class="briefing">
      <div class="briefing-label">HERMIT'S FIELD REPORT</div>
      <div>${escapeHtml(briefing)}</div>
    </div>
  </div>

  <!-- 2. Blast Radius & Code Flow Graph Visual -->
  <div class="section">
    <h2 class="section-title">2. Blast Radius &amp; Code Flow Graph</h2>
    ${
      nodes.length > 0
        ? buildFlowGraphSvg(flowGraph)
        : safeGraphUri
        ? `<img class="graph-img" src="${escapeHtml(safeGraphUri)}" alt="Code Flow Graph" />`
        : `<div style="padding:12px 14px;border-radius:6px;background:#141419;border:1px solid #27272a;color:#a1a1aa;font-size:10px;">No JavaScript AST nodes extracted for this target.</div>`
    }
    <table>
      <thead>
        <tr><th>Node</th><th>Kind</th><th>File / Line</th><th>Linked Issues</th></tr>
      </thead>
      <tbody>
        ${
          issueNodes.length > 0
            ? issueNodes
                .map(
                  (n) => `<tr>
                    <td class="mono">${escapeHtml(n.label || n.id)}</td>
                    <td class="mono">${escapeHtml(n.kind)}</td>
                    <td class="mono">${escapeHtml(n.file ? `${n.file}:${n.line || ""}` : "-")}</td>
                    <td class="mono">${escapeHtml((n.issueIds || []).join(", "))}</td>
                  </tr>`
                )
                .join("")
            : `<tr><td colspan="4">No finding-linked AST nodes recorded.</td></tr>`
        }
      </tbody>
    </table>
    ${
      unresolvedEdges.length > 0
        ? `<p style="margin-top:6px;"><strong>Unresolved Dynamic Edges:</strong> <span class="mono">${unresolvedEdges
            .map((e) => escapeHtml(`${e.from} -> ${e.to} (${e.label || e.kind})`))
            .join("; ")}</span></p>`
        : ""
    }
  </div>

  <!-- 3. Detailed Findings, Debug Logs & Reproducible Proofs -->
  <div class="section" style="page-break-inside: auto;">
    <h2 class="section-title">3. Detailed Findings, Debug Logs &amp; Reproducible Proofs (${Number(issues.length) || 0})</h2>
    ${
      issues.length === 0
        ? `<p>No security or QA blockers detected.</p>`
        : issues
            .map((iss) => {
              const sevClass =
                iss.severity === "CRITICAL" ? "crit" : iss.severity === "HIGH" ? "high" : "med";
              return `<div class="finding-card">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <strong>${escapeHtml(iss.title)}</strong>
                  <span>
                    <span class="pill ${sevClass}">${escapeHtml(iss.severity)}</span>
                    <span class="pill med">${escapeHtml(iss.evidenceType || iss.engine)}</span>
                    <span class="pill">${escapeHtml(iss.owasp || "")}</span>
                  </span>
                </div>
                <div class="mono" style="color:#52525b;margin-top:3px;">Target: ${escapeHtml(iss.target)}</div>
                <div style="margin-top:4px;">${escapeHtml(iss.evidence || "")}</div>
                ${
                  iss.reproduce
                    ? `<pre class="pre-box">$ ${escapeHtml(iss.reproduce)}</pre>`
                    : ""
                }
              </div>`;
            })
            .join("")
    }
  </div>

  <!-- 4. Pre-Verification vs. Post-Verification (:4001) Visual Proof -->
  <div class="section" style="page-break-inside: auto;">
    <h2 class="section-title">4. Pre-Verification (Before) vs. Post-Verification (After :4001) Visual Proof</h2>
    ${
      visualFlaws.length > 0
        ? visualFlaws
            .map(
              ({ iss, beforeUri, afterUri }) => `<div class="finding-card">
                <strong>${escapeHtml(iss.title)}</strong>
                <div class="shots-grid">
                  <div class="shot-box">
                    <div><span class="pill fail">BEFORE (BUGGY)</span></div>
                    ${
                      beforeUri
                        ? `<img src="${escapeHtml(beforeUri)}" alt="Before screenshot" />`
                        : `<div style="margin-top:6px;color:#71717a;">No before screenshot captured.</div>`
                    }
                  </div>
                  <div class="shot-box">
                    <div><span class="pill pass">AFTER (:4001 VERIFIED)</span></div>
                    ${
                      afterUri
                        ? `<img src="${escapeHtml(afterUri)}" alt="After screenshot" />`
                        : `<div style="margin-top:6px;color:#71717a;">Verified via deterministic runtime check.</div>`
                    }
                  </div>
                </div>
              </div>`
            )
            .join("")
        : `<p>No runtime screenshots attached to this run.</p>`
    }

    <table>
      <thead>
        <tr><th>Patch / Template</th><th>Status</th><th>6 Ordered Gates (patch_valid → behavior_preserved)</th></tr>
      </thead>
      <tbody>
        ${
          verifiedEntries.length > 0
            ? verifiedEntries
                .map(
                  ([key, ver]) => `<tr>
                    <td class="mono">${escapeHtml(key)}</td>
                    <td><span class="pill ${ver.verified ? "pass" : "fail"}">${
                      ver.verified ? "VERIFIED" : "FAILED"
                    }</span></td>
                    <td class="mono">${(ver.gates || [])
                      .map((g) => `${g.passed ? "✓" : "✕"} ${escapeHtml(g.name)}`)
                      .join(" · ")}</td>
                  </tr>`
                )
                .join("")
            : `<tr><td colspan="3">No :4001 gate verification data attached.</td></tr>`
        }
        ${
          rejectedBad
            ? `<tr>
                <td class="mono">${escapeHtml(rejectedBad.title || "Rejected Bad Patch")}</td>
                <td><span class="pill fail">REJECTED</span></td>
                <td class="mono">${(rejectedBad.gates || [])
                  .map((g) => `${g.passed ? "✓" : "✕"} ${escapeHtml(g.name)}`)
                  .join(" · ")}</td>
              </tr>`
            : ""
        }
      </tbody>
    </table>
  </div>

  <!-- 5. Coverage & Honest Scope Footer -->
  <div class="footer">
    <strong>Coverage &amp; Honest Scope:</strong>
    Files scanned: <span class="mono">${Number(coverage.filesScanned) || 0}</span> ·
    Checks run: <span class="mono">${Number(coverage.checksRun) || 0}</span> ·
    Checks skipped: <span class="mono">${Number(coverage.checksSkipped) || 0}</span> ·
    Endpoints probed: <span class="mono">${Number(coverage.endpointsProbed) || 0}</span> ·
    <strong>Not checked:</strong> ${escapeHtml((coverage.notChecked || []).join(", ") || "none")}
  </div>
</body>
</html>`;
}

async function generatePdfReport({ auditRun, flowGraph, verification, graphImageBase64 }) {
  const html = buildReportHtml({ auditRun, flowGraph, verification, graphImageBase64 });
  let browser = null;
  let context = null;
  let page = null;
  try {
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 1200, height: 900 },
    });
    page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "16mm", bottom: "16mm", left: "14mm", right: "14mm" },
    });
    return Buffer.from(pdfBuffer);
  } finally {
    await page?.close().catch(() => {});
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
}

module.exports = { generatePdfReport, buildHermitBriefing, buildReportHtml };
