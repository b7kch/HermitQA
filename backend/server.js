const express = require("express");
const fs = require("fs");
const path = require("path");
const { validateTarget, validateFolder, validateUrl } = require("./utils/guard");
const { runSast } = require("./engines/sast");
const { runDast } = require("./engines/dast");
const { buildFlowGraph } = require("./engines/flowGraph");
const { runVirtualFix } = require("./engines/virtualFix");
const { verifyPatch } = require("./engines/realVerify");
const { FIX_TEMPLATES } = require("./templates/fixTemplates");

const PORT = 5000;
const DATA_DIR = path.join(__dirname, "data");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");

const app = express();
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
app.use("/screenshots", express.static(path.join(__dirname, "screenshots")));

function readHistory() {
  if (!fs.existsSync(HISTORY_FILE)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(HISTORY_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendHistory(run) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const history = readHistory();
  history.push(run);
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2), "utf8");
}

function computeSummaryAndGate(issues, checksRun) {
  let critical = 0;
  let high = 0;
  let medium = 0;

  for (const issue of issues) {
    if (issue.severity === "CRITICAL") critical += 1;
    else if (issue.severity === "HIGH") high += 1;
    else if (issue.severity === "MEDIUM") medium += 1;
  }

  const totalChecks = Math.max(checksRun, 1);
  const failedChecks = Math.min(issues.length, totalChecks);
  const passRate = Number((((totalChecks - failedChecks) / totalChecks) * 100).toFixed(1));

  let releaseGate = "NO BLOCKERS DETECTED";
  if (critical > 0 || high > 0) {
    releaseGate = "DO NOT SHIP";
  } else if (medium > 0) {
    releaseGate = "REVIEW NEEDED";
  }

  return {
    releaseGate,
    summary: { critical, high, medium, passRate },
  };
}

function mergeIssues(sastIssues, dastIssues) {
  const hasDomXss = dastIssues.some((iss) => iss.issueType === "DOM_XSS");
  const xssSastMatches = [];
  const remainingSast = [];

  for (const iss of sastIssues) {
    if (hasDomXss && iss.issueType === "UNSAFE_PATTERN" && iss.fixTemplateId === "XSS_TEXTCONTENT") {
      xssSastMatches.push(iss);
    } else {
      remainingSast.push(iss);
    }
  }

  const mergedDast = dastIssues.map((iss) => {
    if (iss.issueType === "DOM_XSS" && xssSastMatches.length > 0) {
      const locations = xssSastMatches.map((m) => m.target).join(", ");
      return {
        ...iss,
        target: `${iss.target} (${locations})`,
        evidence: `${iss.evidence} Also matched unsafe innerHTML sink at ${locations}.`,
      };
    }
    return iss;
  });

  return [...remainingSast, ...mergedDast];
}

app.get("/api/history", (req, res) => {
  res.json(readHistory());
});

app.get("/api/flow-graph", (req, res) => {
  const folderPath = req.query.folderPath;
  const check = validateFolder(folderPath);
  if (!check.ok) {
    return res.status(400).json({ error: check.error });
  }
  try {
    const sastResult = runSast(check.resolvedFolder);
    const graph = buildFlowGraph(check.resolvedFolder, sastResult.issues);
    return res.json(graph);
  } catch (err) {
    return res.status(500).json({ error: err.message || "Flow graph build failed." });
  }
});

app.post("/api/preview-fix", async (req, res) => {
  const { url, targetUrl, issueId, issueType } = req.body || {};
  const check = validateUrl(url || targetUrl);
  if (!check.ok) {
    return res.status(400).json({ error: check.error });
  }
  if (!issueType) {
    return res.status(400).json({ error: "issueType is required." });
  }
  try {
    const preview = await runVirtualFix(check.targetUrl, issueType, issueId || null);
    return res.json(preview);
  } catch (err) {
    return res.status(500).json({ error: err.message || "Simulated preview failed." });
  }
});

app.post("/api/verify-fix", async (req, res) => {
  const { url, targetUrl, folderPath, issueType, templateId } = req.body || {};
  const check = validateTarget(url || targetUrl, folderPath);
  if (!check.ok) {
    return res.status(400).json({ error: check.error });
  }
  const tpl =
    (templateId && Object.values(FIX_TEMPLATES).find((t) => t.id === templateId)) ||
    FIX_TEMPLATES[issueType];
  if (!tpl) {
    return res.status(400).json({ error: `No fix template found for ${issueType || templateId}.` });
  }
  try {
    const result = await verifyPatch({
      sourceFolder: check.resolvedFolder,
      baselineUrl: check.targetUrl,
      issueType: tpl.issueType,
      edits: tpl.edits,
    });
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message || "Verification failed." });
  }
});

app.post("/api/audit", async (req, res) => {
  const body = req.body || {};
  const targetUrl = body.targetUrl || body.url;
  const folderPath = body.folderPath;
  const validation = validateTarget(targetUrl, folderPath);
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error });
  }

  try {
    const runId = `run_${Date.now()}`;
    const sastResult = runSast(validation.resolvedFolder);
    const dastResult = await runDast(validation.targetUrl, runId);

    const combinedIssues = mergeIssues(sastResult.issues, dastResult.issues).map((issue, idx) => ({
      id: `iss_${String(idx + 1).padStart(3, "0")}`,
      ...issue,
    }));

    const flowGraph = buildFlowGraph(validation.resolvedFolder, combinedIssues);
    const mappedIssues = combinedIssues.map((iss) => {
      const matchedNode = flowGraph.nodes.find((n) => n.issueIds.includes(iss.id));
      return matchedNode ? { ...iss, graphNodeId: matchedNode.id } : iss;
    });

    const totalChecksRun = sastResult.checksRun + dastResult.checksRun;
    const { releaseGate, summary } = computeSummaryAndGate(mappedIssues, totalChecksRun);

    const auditRun = {
      runId,
      timestamp: new Date().toISOString(),
      targetUrl: validation.targetUrl,
      folderPath,
      releaseGate,
      coverage: {
        appBooted: dastResult.appBooted,
        filesScanned: sastResult.filesScanned,
        checksRun: totalChecksRun,
        checksSkipped: dastResult.checksSkipped,
        endpointsProbed: dastResult.endpointsProbed,
        notChecked: ["login/session flows", "business-logic flaws"],
      },
      summary,
      issues: mappedIssues,
    };

    appendHistory(auditRun);
    return res.json(auditRun);
  } catch (err) {
    return res.status(500).json({ error: err.message || "Audit failed." });
  }
});

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`HermitQA backend listening on http://localhost:${PORT}`);
  });
}

module.exports = app;
