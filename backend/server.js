const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { validateTarget, validateFolder, validateUrl } = require("./utils/guard");
const { CLONES_ROOT, parseRepoUrl, cloneRepo, cleanupClone } = require("./utils/ingest");
const { detectStart, install, start } = require("./utils/runtime");
const { runSast } = require("./engines/sast");
const { runDast } = require("./engines/dast");
const { buildFlowGraph } = require("./engines/flowGraph");
const { runVirtualFix } = require("./engines/virtualFix");
const { verifyPatch } = require("./engines/realVerify");
const { FIX_TEMPLATES } = require("./templates/fixTemplates");
const { generatePdfReport } = require("./utils/pdfReport");
const {
  NO_DAST_STUB,
  readHistory,
  appendHistory,
  buildAuditRun,
  auditWorkspace,
} = require("./core/audit");

const BENCHMARKS_DIR = path.join(__dirname, "templates", "benchmarks");
const repoJobs = new Map();

// Clean up any leftover clones on server startup
if (fs.existsSync(CLONES_ROOT)) {
  for (const entry of fs.readdirSync(CLONES_ROOT)) {
    try {
      cleanupClone(path.join(CLONES_ROOT, entry));
    } catch {
      // ignore
    }
  }
}

const PORT = 5000;

const ALLOWED_ORIGINS = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
]);

const rateMap = new Map();
function apiRateLimit(req, res, next) {
  const key = req.ip || "127.0.0.1";
  const now = Date.now();
  const windowMs = 60000;
  const entry = rateMap.get(key) || { count: 0, resetAt: now + windowMs };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + windowMs;
  }
  entry.count += 1;
  rateMap.set(key, entry);
  if (entry.count > 120) {
    return res.status(429).json({ error: "Rate limit exceeded. Try again shortly." });
  }
  return next();
}

const app = express();
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use("/api", apiRateLimit);
app.use("/api", (req, res, next) => {
  if (process.env.VERCEL) {
    return res.status(403).json({ error: "Live audits are disabled on the hosted demo. Run HermitQA locally." });
  }
  return next();
});
app.use("/api/export-pdf", express.json({ limit: "2mb" }));
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/screenshots", express.static(path.join(__dirname, "screenshots")));

function finishRepoJobNoDast(job, { runId, cloneInfo, sastResult, repoMeta, reason }) {
  job.step = "auditing";
  const { auditRun, flowGraph } = buildAuditRun({
    runId,
    targetUrl: "http://localhost:0",
    folderPath: `clones/${path.basename(cloneInfo.cloneDir)}`,
    resolvedFolder: cloneInfo.cloneDir,
    sastResult,
    dastResult: { ...NO_DAST_STUB, issues: [] },
    repo: repoMeta,
  });
  job.reason = reason;
  job.result = { auditRun, flowGraph };
  job.step = "done";
}

function loadBenchmarkPatches(repoKey) {
  const indexPath = path.join(BENCHMARKS_DIR, "index.json");
  if (!fs.existsSync(indexPath)) return null;
  const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  const normalizedMap = {};
  for (const [k, v] of Object.entries(index)) {
    normalizedMap[k.toLowerCase()] = v;
  }
  const normalized = String(repoKey || "").trim().toLowerCase();
  const shortName = normalized.includes("/") ? normalized.split("/").pop() : normalized;
  const patchFile = normalizedMap[normalized] || normalizedMap[shortName];
  if (!patchFile) return null;
  const fullPath = path.join(BENCHMARKS_DIR, patchFile);
  if (!fs.existsSync(fullPath)) return null;
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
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
  const { url, targetUrl, folderPath, issueType, templateId, repoUrl, repoName, useBadPatch } = req.body || {};

  if (repoUrl || repoName) {
    let parsed = null;
    if (repoUrl) {
      try {
        parsed = parseRepoUrl(repoUrl);
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }

    const lookupKey = parsed ? `${parsed.owner}/${parsed.repo}` : repoName;
    const benchmark = loadBenchmarkPatches(lookupKey);
    if (!benchmark) {
      return res.json({
        verified: false,
        reason: "No curated patch for this repo. Use the fix prompt.",
      });
    }

    let cloneInfo = null;
    let runtimeHandle = null;
    try {
      let sourceFolder;
      let baselineUrl;

      if (parsed) {
        cloneInfo = await cloneRepo(parsed);
        await install(cloneInfo.cloneDir);
        runtimeHandle = await start(cloneInfo.cloneDir);
        sourceFolder = cloneInfo.cloneDir;
        baselineUrl = runtimeHandle.url;
      } else {
        const folderCheck = validateFolder(folderPath);
        const urlCheck = validateUrl(url || targetUrl);
        if (!folderCheck.ok || !urlCheck.ok) {
          return res.status(400).json({ error: folderCheck.error || urlCheck.error });
        }
        sourceFolder = folderCheck.resolvedFolder;
        baselineUrl = urlCheck.targetUrl;
      }

      if (useBadPatch && benchmark.badPatchForDemo) {
        const result = await verifyPatch({
          sourceFolder,
          baselineUrl,
          issueType: "API_500",
          edits: [benchmark.badPatchForDemo],
        });
        return res.json(result);
      }

      const selected = issueType
        ? benchmark.patches.filter((p) => p.issueType === issueType)
        : benchmark.patches;
      if (selected.length === 0) {
        return res.json({
          verified: false,
          reason: "No curated patch for this repo. Use the fix prompt.",
        });
      }
      const result = await verifyPatch({
        sourceFolder,
        baselineUrl,
        issueType: selected[0].issueType,
        edits: selected,
      });
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message || "Benchmark verification failed." });
    } finally {
      if (runtimeHandle) await runtimeHandle.stop().catch(() => {});
      if (cloneInfo?.cloneDir) {
        try {
          cleanupClone(cloneInfo.cloneDir);
        } catch {
          // ignore
        }
      }
    }
  }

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

app.post("/api/repo/analyze", (req, res) => {
  const { repoUrl, trusted } = req.body || {};
  if (trusted !== true) {
    return res.status(400).json({ error: "You must confirm you trust this repository before starting it." });
  }

  let parsed;
  try {
    parsed = parseRepoUrl(repoUrl);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const jobId = `job_${crypto.randomUUID()}`;
  const job = {
    id: jobId,
    repoUrl: parsed.cloneUrl,
    step: "cloning",
    error: null,
    reason: null,
    result: null,
  };
  repoJobs.set(jobId, job);

  (async () => {
    let cloneInfo = null;
    let runtimeHandle = null;
    try {
      cloneInfo = await cloneRepo(parsed);
      const startMeta = detectStart(cloneInfo.cloneDir);
      const repoMeta = {
        url: parsed.isLocal ? parsed.cloneUrl : `https://github.com/${parsed.owner}/${parsed.repo}`,
        commit: cloneInfo.commit,
        clonedAt: new Date().toISOString(),
        startCommand: startMeta.supported ? startMeta.startCommand : null,
      };

      const runId = `run_${Date.now()}`;
      const sastResult = runSast(cloneInfo.cloneDir);

      if (!startMeta.supported) {
        finishRepoJobNoDast(job, {
          runId,
          cloneInfo,
          sastResult,
          repoMeta,
          reason: startMeta.reason,
        });
        return;
      }

      job.step = "installing";
      try {
        await install(cloneInfo.cloneDir);
      } catch (err) {
        finishRepoJobNoDast(job, {
          runId,
          cloneInfo,
          sastResult,
          repoMeta,
          reason: `Install failed: ${err.message}`,
        });
        return;
      }

      job.step = "starting";
      try {
        runtimeHandle = await start(cloneInfo.cloneDir);
      } catch (err) {
        finishRepoJobNoDast(job, {
          runId,
          cloneInfo,
          sastResult,
          repoMeta,
          reason: `App did not boot: ${err.message}`,
        });
        return;
      }

      job.step = "auditing";
      const dastResult = await runDast(runtimeHandle.url, runId);
      const { auditRun, flowGraph } = buildAuditRun({
        runId,
        targetUrl: runtimeHandle.url,
        folderPath: `clones/${path.basename(cloneInfo.cloneDir)}`,
        resolvedFolder: cloneInfo.cloneDir,
        sastResult,
        dastResult,
        repo: repoMeta,
      });
      appendHistory(auditRun);
      job.result = { auditRun, flowGraph };
      job.step = "stopping";
    } catch (err) {
      job.step = "failed";
      job.error = err.message || "Repository analysis failed.";
    } finally {
      if (runtimeHandle) {
        await runtimeHandle.stop().catch(() => {});
      }
      if (cloneInfo?.cloneDir) {
        try {
          cleanupClone(cloneInfo.cloneDir);
        } catch {
          // ignore
        }
      }
      if (job.step === "stopping") {
        job.step = "done";
      }
      const cleanupTimer = setTimeout(() => {
        repoJobs.delete(jobId);
      }, 30 * 60 * 1000);
      if (typeof cleanupTimer.unref === "function") cleanupTimer.unref();
    }
  })();

  return res.json({ jobId });
});

app.get("/api/repo/status/:id", (req, res) => {
  const job = repoJobs.get(req.params.id);
  if (!job) {
    return res.status(404).json({ error: "Job not found." });
  }
  return res.json(job);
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
    const { auditRun } = await auditWorkspace({
      folderPath,
      targetUrl: validation.targetUrl,
    });
    return res.json(auditRun);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message || "Audit failed." });
  }
});

app.post("/api/export-pdf", async (req, res) => {
  try {
    const { auditRun, flowGraph, verification, graphImageBase64 } = req.body || {};
    if (!auditRun || typeof auditRun !== "object") {
      return res.status(400).json({ error: "auditRun payload is required." });
    }
    const pdfBuffer = await generatePdfReport({
      auditRun,
      flowGraph: flowGraph || { nodes: [], edges: [] },
      verification: verification || null,
      graphImageBase64: typeof graphImageBase64 === "string" ? graphImageBase64 : null,
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="hermitqa-${String(auditRun.runId || "report").replace(/[^a-zA-Z0-9_-]/g, "")}.pdf"`
    );
    return res.send(pdfBuffer);
  } catch (err) {
    return res.status(500).json({ error: err.message || "PDF export failed." });
  }
});

if (require.main === module && !process.env.VERCEL) {
  app.listen(PORT, "127.0.0.1", () => {
    console.log(`HermitQA backend listening on http://127.0.0.1:${PORT}`);
  });
}

module.exports = app;
