const fs = require("fs");
const path = require("path");

const { parseRepoUrl, cloneRepo, cleanupClone } = require("../backend/utils/ingest");
const { detectStart, install, start } = require("../backend/utils/runtime");
const { runSast } = require("../backend/engines/sast");
const { runDast } = require("../backend/engines/dast");
const { buildFlowGraph } = require("../backend/engines/flowGraph");
const { runVirtualFix } = require("../backend/engines/virtualFix");
const { verifyPatch } = require("../backend/engines/realVerify");
const { buildContext } = require("../backend/src/decision/context");
const { planChecks } = require("../backend/src/decision/plan");
const { rankFindings } = require("../backend/src/decision/prioritize");
const { generatePdfReport } = require("../backend/utils/pdfReport");

const ROOT_DIR = path.resolve(__dirname, "..");
const BACKEND_SCREENSHOTS_DIR = path.join(ROOT_DIR, "backend", "screenshots");
const BENCHMARKS_DIR = path.join(ROOT_DIR, "backend", "templates", "benchmarks");
const OUT_DIR = path.join(ROOT_DIR, "frontend", "public", "demo", "repos", "flawed-repo");
const OUT_SCREENSHOTS_DIR = path.join(OUT_DIR, "screenshots");

const CANONICAL_ISSUE_TYPE = {
  HARDCODED_KEY: "HARDCODED_SECRET",
  MISSING_HEADERS_CORS: "MISSING_SECURITY_HEADERS",
  XSS: "DOM_XSS",
  API_500: "API_500",
  MOBILE_OVERFLOW: "MOBILE_OVERFLOW",
};

function cleanPngs(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of fs.readdirSync(dir)) {
    if (entry.endsWith(".png")) {
      fs.unlinkSync(path.join(dir, entry));
    }
  }
}

function copyShot(shotPath) {
  if (!shotPath) return null;
  const filename = path.basename(shotPath);
  const src = path.join(BACKEND_SCREENSHOTS_DIR, filename);
  if (!fs.existsSync(src)) {
    throw new Error(`Referenced screenshot missing: ${src}`);
  }
  const dest = path.join(OUT_SCREENSHOTS_DIR, filename);
  fs.copyFileSync(src, dest);
  return `./demo/repos/flawed-repo/screenshots/${filename}`;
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
  if (critical > 0 || high > 0) releaseGate = "DO NOT SHIP";
  else if (medium > 0) releaseGate = "REVIEW NEEDED";
  return { releaseGate, summary: { critical, high, medium, passRate } };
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
  return fs.existsSync(fullPath) ? JSON.parse(fs.readFileSync(fullPath, "utf8")) : null;
}

async function main() {
  const repoUrl = process.argv[2] || "https://github.com/b7kch/HermitQA-flawed_repo.git";
  const parsed = parseRepoUrl(repoUrl);
  const runId = "run_mock_notes";

  fs.mkdirSync(OUT_DIR, { recursive: true });
  cleanPngs(OUT_SCREENSHOTS_DIR);

  let cloneInfo = null;
  let runtimeHandle = null;

  try {
    console.log(`Cloning ${parsed.cloneUrl}...`);
    cloneInfo = await cloneRepo(parsed);
    const startMeta = detectStart(cloneInfo.cloneDir);
    if (!startMeta.supported) {
      throw new Error(`Repo has no start script: ${startMeta.reason}`);
    }

    console.log(`Installing dependencies (--ignore-scripts)...`);
    await install(cloneInfo.cloneDir);

    console.log(`Starting repo on local port...`);
    runtimeHandle = await start(cloneInfo.cloneDir);

    const repoMeta = {
      url: parsed.isLocal ? parsed.cloneUrl : `https://github.com/${parsed.owner}/${parsed.repo}`,
      commit: cloneInfo.commit,
      clonedAt: new Date().toISOString(),
      startCommand: startMeta.startCommand,
    };

    console.log(`Running SAST + DAST against ${runtimeHandle.url}...`);
    const sastResult = await runSast(cloneInfo.cloneDir);
    const dastResult = await runDast(runtimeHandle.url, runId);

    const combinedIssues = mergeIssues(sastResult.issues, dastResult.issues).map((issue, idx) => ({
      id: `iss_${String(idx + 1).padStart(3, "0")}`,
      ...issue,
    }));

    const flowGraph = await buildFlowGraph(cloneInfo.cloneDir, combinedIssues);
    const mappedIssues = combinedIssues.map((iss) => {
      const matchedNode = flowGraph.nodes.find((n) => n.issueIds.includes(iss.id));
      return {
        ...(matchedNode ? { ...iss, graphNodeId: matchedNode.id } : iss),
        beforeScreenshot: copyShot(iss.beforeScreenshot),
      };
    });

    const totalChecksRun = sastResult.checksRun + dastResult.checksRun;
    const { releaseGate, summary } = computeSummaryAndGate(mappedIssues, totalChecksRun);
    const routeCount = flowGraph.nodes.filter((n) => n.kind === "route").length;
    const context = buildContext(cloneInfo.cloneDir, {
      booted: dastResult.appBooted,
      routeCount,
    });
    const plan = planChecks(context);
    const recommendedOrder = rankFindings(mappedIssues, flowGraph);

    const auditRun = {
      runId,
      timestamp: new Date().toISOString(),
      targetUrl: runtimeHandle.url,
      folderPath: `clones/${parsed.owner}-${parsed.repo}`,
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
      repo: repoMeta,
      context,
      plan,
      recommendedOrder,
    };

    fs.writeFileSync(path.join(OUT_DIR, "run.json"), JSON.stringify(auditRun, null, 2), "utf8");
    fs.writeFileSync(path.join(OUT_DIR, "flow-graph.json"), JSON.stringify(flowGraph, null, 2), "utf8");

    // Record simulated fix previews while cloned app is still running on ephemeral port
    console.log("Recording simulated fix previews...");
    const previewableTypes = ["MISSING_SECURITY_HEADERS", "DOM_XSS", "MOBILE_OVERFLOW", "API_500"];
    const previews = {};
    for (const issueType of previewableTypes) {
      const matched = mappedIssues.find((i) => i.issueType === issueType);
      if (!matched) continue;
      const sim = await runVirtualFix(
        runtimeHandle.url,
        issueType,
        matched.id,
        `${runId}_${issueType.toLowerCase()}`
      );
      previews[issueType] = {
        ...sim,
        beforeScreenshot: copyShot(sim.beforeScreenshot),
        afterScreenshot: copyShot(sim.afterScreenshot),
      };
    }
    fs.writeFileSync(path.join(OUT_DIR, "previews.json"), JSON.stringify(previews, null, 2), "utf8");

    // Curated verification (including rejected bad patch)
    const lookupKey = `${parsed.owner}/${parsed.repo}`;
    const benchmark = loadBenchmarkPatches(lookupKey);
    if (!benchmark) {
      throw new Error(`No curated benchmark patches found for ${lookupKey}`);
    }

    console.log("Running curated patch verifications...");
    const passed = {};
    for (const patch of benchmark.patches) {
      const ver = await verifyPatch({
        sourceFolder: cloneInfo.cloneDir,
        baselineUrl: runtimeHandle.url,
        issueType: patch.issueType,
        edits: [patch],
        runId: `${runId}_${patch.id.toLowerCase()}`,
      });
      const canonicalKey = CANONICAL_ISSUE_TYPE[patch.issueType] || patch.issueType;
      passed[canonicalKey] = {
        ...ver,
        afterScreenshot: copyShot(ver.afterScreenshot),
      };
    }

    console.log("Running deliberately bad patch verification...");
    const badVer = await verifyPatch({
      sourceFolder: cloneInfo.cloneDir,
      baselineUrl: runtimeHandle.url,
      issueType: "API_500",
      edits: [benchmark.badPatchForDemo],
      runId: `${runId}_bad`,
    });

    const verificationPayload = {
      runId,
      repo: repoMeta,
      passed,
      rejectedBad: {
        title: benchmark.badPatchForDemo.id || "Bad patch (always returns 400)",
        ...badVer,
      },
    };
    fs.writeFileSync(
      path.join(OUT_DIR, "verification.json"),
      JSON.stringify(verificationPayload, null, 2),
      "utf8"
    );

    console.log("Generating static repo PDF report...");
    const reportBuf = await generatePdfReport({
      auditRun,
      flowGraph,
      verification: verificationPayload,
    });
    fs.writeFileSync(path.join(OUT_DIR, "report.pdf"), reportBuf);

    console.log(
      `Recorded ${repoMeta.url} @ ${repoMeta.commit.slice(0, 7)}: ${auditRun.releaseGate} (${auditRun.issues.length} issues)`
    );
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
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
