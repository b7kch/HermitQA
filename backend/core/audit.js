const fs = require("fs");
const path = require("path");
const { validateFolder, validateUrl } = require("../utils/guard");
const { maybeEnsureDemoFixture } = require("../utils/fixtures");
const { loadRepoConfig } = require("../utils/configLoader");
const { runSast } = require("../engines/sast");
const { runSca } = require("../engines/sca");
const { runDast } = require("../engines/dast");
const { buildFlowGraph, mapIssuesToGraph } = require("../engines/flowGraph");
const { buildContext } = require("../src/decision/context");
const { planChecks } = require("../src/decision/plan");
const { rankFindings } = require("../src/decision/prioritize");
const { evaluateVerdict } = require("../src/decision/verdict");

const DATA_DIR = path.resolve(__dirname, "..", "data");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");

const NO_DAST_STUB = Object.freeze({
  appBooted: false,
  checksRun: 0,
  checksSkipped: 8,
  endpointsProbed: 0,
  issues: [],
});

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

  const [sastTimed, scaTimed, graphTimed] = await Promise.all([
    (async () => {
      const t0 = Date.now();
      const sastRes = await runSast(folderCheck.resolvedFolder, { config: repoConfig });
      return { res: sastRes, ms: Date.now() - t0 };
    })(),
    (async () => {
      const t0 = Date.now();
      const scaRes = await runSca(folderCheck.resolvedFolder);
      return { res: scaRes, ms: Date.now() - t0 };
    })(),
    (async () => {
      const t0 = Date.now();
      const graphRes = await buildFlowGraph(folderCheck.resolvedFolder, []);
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
    appendHistory(auditRun);
  }
  return { auditRun, flowGraph };
}

module.exports = {
  NO_DAST_STUB,
  readHistory,
  appendHistory,
  mergeIssues,
  buildAuditRun,
  auditWorkspace,
};
