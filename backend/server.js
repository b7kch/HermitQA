const express = require("express");
const fs = require("fs");
const path = require("path");
const { validateTarget } = require("./utils/guard");
const { runSast } = require("./engines/sast");
const { runDast } = require("./engines/dast");

const PORT = 5000;
const DATA_DIR = path.join(__dirname, "data");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");

const app = express();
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
  if (critical > 0) {
    releaseGate = "DO NOT SHIP";
  } else if (high > 0 || medium > 0) {
    releaseGate = "REVIEW NEEDED";
  }

  return {
    releaseGate,
    summary: { critical, high, medium, passRate },
  };
}

app.get("/api/history", (req, res) => {
  res.json(readHistory());
});

app.post("/api/audit", async (req, res) => {
  const { targetUrl, folderPath } = req.body || {};
  const validation = validateTarget(targetUrl, folderPath);
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error });
  }

  try {
    const sastResult = runSast(validation.resolvedFolder);
    const dastResult = await runDast(validation.targetUrl);

    const combinedIssues = [...sastResult.issues, ...dastResult.issues].map((issue, idx) => ({
      id: `iss_${String(idx + 1).padStart(3, "0")}`,
      ...issue,
    }));

    const totalChecksRun = sastResult.checksRun + dastResult.checksRun;
    const { releaseGate, summary } = computeSummaryAndGate(combinedIssues, totalChecksRun);

    const auditRun = {
      runId: `run_${Date.now()}`,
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
      issues: combinedIssues,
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
