const fs = require("fs");
const os = require("os");
const path = require("path");
const { validateFolder, validateUrl } = require("../utils/guard");
const { maybeEnsureDemoFixture } = require("../utils/fixtures");
const { loadRepoConfig } = require("../utils/configLoader");
const { runSast, collectFiles } = require("../engines/sast");
const { runSca } = require("../engines/sca");
const { runDast } = require("../engines/dast");
const { buildFlowGraph, mapIssuesToGraph } = require("../engines/flowGraph");
const { buildContext } = require("../src/decision/context");
const { planChecks } = require("../src/decision/plan");
const { rankFindings } = require("../src/decision/prioritize");
const { evaluateVerdict } = require("../src/decision/verdict");

const DATA_DIR = path.resolve(__dirname, "..", "data");
const DEFAULT_HISTORY_FILE = path.join(DATA_DIR, "history.json");
const TMP_HISTORY_FILE = path.join(os.tmpdir(), "hermitqa-history.json");
const MAX_HISTORY = 50;

let memoryHistory = [];

function getHistoryFilePath() {
  if (process.env.VERCEL === "1") {
    return TMP_HISTORY_FILE;
  }
  return DEFAULT_HISTORY_FILE;
}

const NO_DAST_STUB = Object.freeze({
  appBooted: false,
  checksRun: 0,
  checksSkipped: 8,
  endpointsProbed: 0,
  issues: [],
});

async function readHistory() {
  const targetFile = getHistoryFilePath();
  try {
    const raw = await fs.promises.readFile(targetFile, "utf8");
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [];
    memoryHistory = list.slice(-MAX_HISTORY);
    return memoryHistory;
  } catch (err) {
    if (err && (err.code === "ENOENT" || err.code === "EROFS")) {
      return [...memoryHistory];
    }
    return [...memoryHistory];
  }
}

async function writeHistoryAtomic(filePath, history) {
  const dir = path.dirname(filePath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmpFile = path.join(
    dir,
    `.history-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`
  );
  await fs.promises.writeFile(tmpFile, JSON.stringify(history, null, 2), "utf8");
  await fs.promises.rename(tmpFile, filePath);
}

async function appendHistory(run) {
  const current = await readHistory();
  const next = [...current, run].slice(-MAX_HISTORY);
  memoryHistory = next;

  const targetFile = getHistoryFilePath();
  try {
    await writeHistoryAtomic(targetFile, next);
  } catch (err) {
    if (err && (err.code === "EROFS" || err.code === "EACCES" || err.code === "EPERM") && targetFile !== TMP_HISTORY_FILE) {
      try {
        await writeHistoryAtomic(TMP_HISTORY_FILE, next);
      } catch {
        // Keep in-memory fallback
      }
    }
  }
  return next;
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

async function buildAuditRun({
  runId,
  targetUrl,
  folderPath,
  resolvedFolder,
  sastResult,
  dastResult,
  flowGraph: prebuiltGraph,
  timings,
  repo,
}) {
  const combinedIssues = mergeIssues(sastResult.issues, dastResult.issues).map((issue, idx) => ({
    id: `iss_${String(idx + 1).padStart(3, "0")}`,
    ...issue,
  }));

  let flowGraph;
  if (prebuiltGraph) {
    flowGraph = {
      nodes: prebuiltGraph.nodes.map((n) => ({ ...n, issueIds: [] })),
      edges: prebuiltGraph.edges,
      skippedFiles: prebuiltGraph.skippedFiles,
      maintainabilityIssues: prebuiltGraph.maintainabilityIssues || [],
    };
    mapIssuesToGraph(flowGraph, combinedIssues);
  } else {
    flowGraph = await buildFlowGraph(resolvedFolder, combinedIssues);
  }

  const mappedIssues = combinedIssues.map((iss) => {
    const matchedNode = flowGraph.nodes.find((n) => n.issueIds.includes(iss.id));
    return matchedNode ? { ...iss, graphNodeId: matchedNode.id } : iss;
  });

  const totalChecksRun = sastResult.checksRun + dastResult.checksRun;
  const { releaseGate, summary } = evaluateVerdict(mappedIssues, totalChecksRun);
  const routeCount = flowGraph.nodes.filter((n) => n.kind === "route").length;
  const context = buildContext(resolvedFolder, {
    booted: dastResult.appBooted,
    routeCount,
  });
  const plan = planChecks(context);
  const recommendedOrder = rankFindings(mappedIssues, flowGraph);

  const auditRun = {
    runId,
    timestamp: new Date().toISOString(),
    targetUrl,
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
    context,
    plan,
    recommendedOrder,
  };

  if (timings) {
    auditRun.timings = timings;
  }
  if (repo) {
    auditRun.repo = repo;
  }

  return { auditRun, flowGraph };
}

async function auditWorkspace({ folderPath, targetUrl }) {
  folderPath = await maybeEnsureDemoFixture(folderPath);
  const folderCheck = validateFolder(folderPath);
  if (!folderCheck.ok) {
    const err = new Error(folderCheck.error);
    err.statusCode = 400;
    throw err;
  }

  let validatedUrl = "http://localhost:0";
  if (targetUrl) {
    const urlCheck = validateUrl(targetUrl);
    if (!urlCheck.ok) {
      const err = new Error(urlCheck.error);
      err.statusCode = 400;
      throw err;
    }
    validatedUrl = urlCheck.targetUrl || targetUrl;
  }

  const totalStart = Date.now();
  const runId = `run_${totalStart}`;
  const repoConfig = await loadRepoConfig(folderCheck.resolvedFolder);
  const collectedFiles = await collectFiles(folderCheck.resolvedFolder, {
    ignorePaths: repoConfig.ignorePaths,
  });

  const [sastTimed, scaTimed, graphTimed] = await Promise.all([
    (async () => {
      const t0 = Date.now();
      const sastRes = await runSast(folderCheck.resolvedFolder, {
        config: repoConfig,
        files: collectedFiles,
      });
      return { res: sastRes, ms: Date.now() - t0 };
    })(),
    (async () => {
      const t0 = Date.now();
      const scaRes = await runSca(folderCheck.resolvedFolder);
      return { res: scaRes, ms: Date.now() - t0 };
    })(),
    (async () => {
      const t0 = Date.now();
      const graphRes = await buildFlowGraph(folderCheck.resolvedFolder, [], {
        files: collectedFiles,
      });
      return { res: graphRes, ms: Date.now() - t0 };
    })(),
  ]);

  const extraStaticIssues = [
    ...scaTimed.res.issues,
    ...(graphTimed.res.maintainabilityIssues || []),
  ].filter((iss) => {
    if (repoConfig.disabledRules.includes(iss.issueType)) return false;
    const conf = typeof iss.confidence === "number" ? iss.confidence : 0.75;
    if (conf < repoConfig.minConfidence) return false;
    if (repoConfig.profile === "quiet") {
      return iss.severity === "CRITICAL" || iss.severity === "HIGH";
    }
    if (repoConfig.profile === "balanced") {
      return iss.severity !== "LOW" || conf >= 0.85;
    }
    return true;
  });

  const combinedSastResult = {
    filesScanned: sastTimed.res.filesScanned,
    checksRun: sastTimed.res.checksRun + scaTimed.res.checksRun,
    issues: [...sastTimed.res.issues, ...extraStaticIssues],
  };

  let dastResult = { ...NO_DAST_STUB, issues: [] };
  let dastMs = 0;
  if (targetUrl) {
    const routes = graphTimed.res.nodes
      .filter((n) => n.kind === "route")
      .map((n) => {
        const raw = String(n.label || (n.id ? n.id.replace(/^route:/, "") : "")).trim();
        const spaceIdx = raw.indexOf(" ");
        if (spaceIdx === -1) return null;
        return {
          method: raw.slice(0, spaceIdx).toUpperCase(),
          path: raw.slice(spaceIdx + 1).trim(),
        };
      })
      .filter(Boolean);
    const dastStart = Date.now();
    dastResult = await runDast(validatedUrl, runId, { routes });
    dastMs = Date.now() - dastStart;
  }

  const { auditRun, flowGraph } = await buildAuditRun({
    runId,
    targetUrl: validatedUrl,
    folderPath,
    resolvedFolder: folderCheck.resolvedFolder,
    sastResult: combinedSastResult,
    dastResult,
    flowGraph: graphTimed.res,
    timings: {
      sastMs: sastTimed.ms,
      scaMs: scaTimed.ms,
      flowGraphMs: graphTimed.ms,
      dastMs,
      totalMs: Date.now() - totalStart,
    },
  });

  if (process.env.HERMITQA_NO_HISTORY !== "1") {
    await appendHistory(auditRun);
  }
  return { auditRun, flowGraph };
}

module.exports = {
  NO_DAST_STUB,
  MAX_HISTORY,
  getHistoryFilePath,
  readHistory,
  appendHistory,
  mergeIssues,
  buildAuditRun,
  auditWorkspace,
};
