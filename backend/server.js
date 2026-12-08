const express = require("express");
const helmet = require("helmet");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { validateTarget, validateFolder, validateUrl } = require("./utils/guard");
const { maybeEnsureDemoFixture } = require("./utils/fixtures");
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

const IS_WIN = process.platform === "win32";
const PORT = 5000;

const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
];

function getAllowedOrigins() {
  const allowed = new Set(DEFAULT_ALLOWED_ORIGINS);
  const extra = process.env.FRONTEND_ORIGIN;
  if (typeof extra === "string" && extra.trim()) {
    for (const raw of extra.split(",")) {
      const trimmed = raw.trim();
      if (trimmed && trimmed !== "null") {
        allowed.add(trimmed);
      }
    }
  }
  return allowed;
}

const rateMap = new Map();
const RATE_WINDOW_MS = 60000;
const RATE_MAP_MAX_KEYS = 5000;

function apiRateLimit(req, res, next) {
  const maxRequests = Number(process.env.HERMITQA_RATE_LIMIT_MAX) || 120;
  const key = req.ip || "127.0.0.1";
  const now = Date.now();

  if (rateMap.size >= RATE_MAP_MAX_KEYS) {
    for (const [k, v] of rateMap) {
      if (now > v.resetAt) rateMap.delete(k);
    }
    while (rateMap.size >= RATE_MAP_MAX_KEYS) {
      const oldestKey = rateMap.keys().next().value;
      if (oldestKey === undefined) break;
      rateMap.delete(oldestKey);
    }
  }

  let entry = rateMap.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + RATE_WINDOW_MS };
  }
  entry.count += 1;
  rateMap.delete(key);
  rateMap.set(key, entry);

  if (entry.count > maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader("Retry-After", String(retryAfterSec));
    return res.status(429).json({ error: "Rate limit exceeded. Try again shortly." });
  }
  return next();
}

const app = express();
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);
app.use((req, res, next) => {
  res.setHeader("Vary", "Origin");
  const origin = req.headers.origin;
  if (origin && origin !== "null" && getAllowedOrigins().has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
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
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/screenshots", express.static(path.join(__dirname, "screenshots")));

async function finishRepoJobNoDast(job, { runId, cloneInfo, sastResult, repoMeta, reason }) {
  job.step = "auditing";
  const { auditRun, flowGraph } = await buildAuditRun({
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
  if (!fs.existsSync(BENCHMARKS_DIR)) return null;
  const realBenchDir = fs.realpathSync(BENCHMARKS_DIR);
  const indexPath = path.join(realBenchDir, "index.json");
  if (!fs.existsSync(indexPath)) return null;
  const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  const normalizedMap = {};
  for (const [k, v] of Object.entries(index)) {
    normalizedMap[k.toLowerCase()] = v;
  }
  const normalized = String(repoKey || "").trim().toLowerCase();
  const shortName = normalized.includes("/") ? normalized.split("/").pop() : normalized;
  const patchFile = normalizedMap[normalized] || normalizedMap[shortName];
  if (!patchFile || typeof patchFile !== "string") return null;

  const fullPath = path.resolve(realBenchDir, String(patchFile));
  const normBench = IS_WIN ? realBenchDir.toLowerCase() : realBenchDir;
  const normBenchWithSep = normBench.endsWith(path.sep) ? normBench : normBench + path.sep;
  const normFull = IS_WIN ? fullPath.toLowerCase() : fullPath;
  if (normFull === normBench || !normFull.startsWith(normBenchWithSep)) {
    return null;
  }
  if (!fs.existsSync(fullPath)) return null;

  let realFullPath;
  try {
    realFullPath = fs.realpathSync(fullPath);
  } catch {
    return null;
  }
  const normRealFull = IS_WIN ? realFullPath.toLowerCase() : realFullPath;
  if (normRealFull === normBench || !normRealFull.startsWith(normBenchWithSep)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(realFullPath, "utf8"));
}

const MAX_CONCURRENT_AUDITS = 2;
const MAX_CONCURRENT_VERIFICATIONS = 1;
let activeAudits = 0;
let activeVerifications = 0;
const trackedChildren = new Set();

app.get("/api/history", async (req, res, next) => {
  try {
    res.json(await readHistory());
  } catch (err) {
    next(err);
  }
});

app.get("/api/flow-graph", async (req, res) => {
  const folderPath = await maybeEnsureDemoFixture(req.query.folderPath);
  const check = validateFolder(folderPath);
  if (!check.ok) {
    return res.status(400).json({ error: check.error });
  }
  try {
    const sastResult = await runSast(check.resolvedFolder);
    const graph = await buildFlowGraph(check.resolvedFolder, sastResult.issues);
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

app.post("/api/verify-fix", async (req, res, next) => {
  if (activeVerifications >= MAX_CONCURRENT_VERIFICATIONS) {
    res.set("Retry-After", "5");
    return res.status(429).json({
      error: "A fix verification is already running. Please retry shortly.",
      code: "TOO_MANY_REQUESTS",
    });
  }
  activeVerifications += 1;
  try {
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

  const resolvedInputFolder = await maybeEnsureDemoFixture(folderPath);
  const check = validateTarget(url || targetUrl, resolvedInputFolder);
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
  } catch (err) {
    return next(err);
  } finally {
    activeVerifications = Math.max(0, activeVerifications - 1);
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
      const sastResult = await runSast(cloneInfo.cloneDir);

      if (!startMeta.supported) {
        await finishRepoJobNoDast(job, {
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
        await finishRepoJobNoDast(job, {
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
        await finishRepoJobNoDast(job, {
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
      const { auditRun, flowGraph } = await buildAuditRun({
        runId,
        targetUrl: runtimeHandle.url,
        folderPath: `clones/${path.basename(cloneInfo.cloneDir)}`,
        resolvedFolder: cloneInfo.cloneDir,
        sastResult,
        dastResult,
        repo: repoMeta,
      });
      await appendHistory(auditRun);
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
  if (activeAudits >= MAX_CONCURRENT_AUDITS) {
    res.set("Retry-After", "5");
    return res.status(429).json({
      error: "Too many concurrent audits. Please retry shortly.",
      code: "TOO_MANY_REQUESTS",
    });
  }

  const body = req.body || {};
  const targetUrl = body.targetUrl || body.url;
  const folderPath = body.folderPath;
  const validation = validateTarget(targetUrl, folderPath);
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error });
  }

  activeAudits += 1;
  try {
    const { auditRun } = await auditWorkspace({
      folderPath,
      targetUrl: validation.targetUrl,
    });
    return res.json(auditRun);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message || "Audit failed." });
  } finally {
    activeAudits = Math.max(0, activeAudits - 1);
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

app.use((err, req, res, _next) => {
  if (res.headersSent) return _next(err);
  if (err?.type === "entity.parse.failed" || (err instanceof SyntaxError && err.status === 400 && "body" in err)) {
    return res.status(400).json({ error: "Invalid JSON payload." });
  }
  if (err?.type === "entity.too.large" || err?.status === 413) {
    return res.status(413).json({ error: "Request body exceeds 1 MB limit." });
  }
  const status = err?.statusCode || err?.status || 500;
  const code = err?.code || (status === 429 ? "TOO_MANY_REQUESTS" : "INTERNAL_ERROR");
  const message = status >= 500 ? "Internal server error." : err?.message || "Request failed.";
  return res.status(status).json({ error: message, code });
});

function cleanupTrackedChildren() {
  for (const child of trackedChildren) {
    try {
      if (child && !child.killed) {
        child.kill("SIGTERM");
      }
    } catch {
      // ignore cleanup errors
    }
  }
  trackedChildren.clear();
}

if (require.main === module && !process.env.VERCEL) {
  const server = app.listen(PORT, "127.0.0.1", () => {
    console.log(`HermitQA backend listening on http://127.0.0.1:${PORT}`);
  });
  const handleShutdown = () => {
    cleanupTrackedChildren();
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", handleShutdown);
  process.on("SIGTERM", handleShutdown);
}

app._testInternals = {
  getActiveAudits: () => activeAudits,
  setActiveAudits: (v) => {
    activeAudits = v;
  },
  getActiveVerifications: () => activeVerifications,
  setActiveVerifications: (v) => {
    activeVerifications = v;
  },
  trackedChildren,
  cleanupTrackedChildren,
};

module.exports = app;
