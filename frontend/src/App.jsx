import { useEffect, useState } from "react";
import Sidebar from "./components/Sidebar";
import DemoBanner from "./components/DemoBanner";
import GitHubAuditBar from "./components/GitHubAuditBar";
import AuditBar from "./components/AuditBar";
import AssistantPanel from "./components/AssistantPanel";
import ProjectDashboard from "./components/ProjectDashboard";
import FindingDrawer from "./components/FindingDrawer";

const IS_DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";
const API_BASE = IS_DEMO_MODE ? "" : "http://localhost:5000";

function mapRepoError(raw) {
  const msg = String(raw || "");
  if (!msg) return "Repository analysis failed.";
  if (/github\.com|Invalid repository URL|Only https:\/\/|credentials|URL must match|Invalid GitHub owner|Repository URL is required/i.test(msg)) {
    return "Not a valid GitHub repository URL. Enter a public https://github.com/<owner>/<repo> URL.";
  }
  if (/maximum size limit|maximum file limit/i.test(msg)) {
    return "Repository is too large (exceeds 100 MB or 5,000 files limit).";
  }
  if (/no scripts\.start|No package\.json/i.test(msg)) {
    return "No start script found in package.json. Showing static findings only.";
  }
  if (/Install failed/i.test(msg)) {
    return "Dependency install failed (--ignore-scripts). Showing static findings only.";
  }
  if (/App did not boot|did not respond/i.test(msg)) {
    return "App did not boot on a local port. Showing static findings only.";
  }
  return msg;
}

export default function App() {
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const [activeView, setActiveView] = useState("main");
  const [auditRun, setAuditRun] = useState(null);
  const [flowGraph, setFlowGraph] = useState(null);
  const [fixPreviews, setFixPreviews] = useState({});
  const [verificationData, setVerificationData] = useState(null);
  const [activeMode, setActiveMode] = useState("buggy");
  const [demoTarget, setDemoTarget] = useState("sample");
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [selectedIssue, setSelectedIssue] = useState(null);
  const [explainMode, setExplainMode] = useState("developer");
  const [lastFolder, setLastFolder] = useState("../demo-app");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [repoJobStep, setRepoJobStep] = useState("");
  const [repoJobError, setRepoJobError] = useState("");

  async function loadRecordedRun(filePath, mode) {
    setLoading(true);
    setError("");
    setSelectedIssue(null);
    setSelectedNodeId(null);
    try {
      const graphPath = mode === "fixed" ? "./demo/flow-graph-fixed.json" : "./demo/flow-graph.json";
      const [res, graphRes] = await Promise.all([
        fetch(filePath, { cache: "no-store" }),
        fetch(graphPath, { cache: "no-store" }).catch(() => null),
      ]);
      if (!res.ok) {
        throw new Error(`Failed to load ${filePath} (HTTP ${res.status})`);
      }
      const data = await res.json();
      setAuditRun(data);
      setActiveMode(mode);
      setFlowGraph(graphRes && graphRes.ok ? await graphRes.json() : null);
    } catch (err) {
      setError(err.message || "Could not load recorded run.");
    } finally {
      setLoading(false);
    }
  }

  async function loadDemoTarget(target) {
    setDemoTarget(target);
    setWarning("");
    if (target === "mock-repo") {
      setLoading(true);
      setError("");
      setSelectedIssue(null);
      setSelectedNodeId(null);
      try {
        const [runRes, graphRes, verRes] = await Promise.all([
          fetch("./demo/repos/flawed-repo/run.json", { cache: "no-store" }),
          fetch("./demo/repos/flawed-repo/flow-graph.json", { cache: "no-store" }).catch(() => null),
          fetch("./demo/repos/flawed-repo/verification.json", { cache: "no-store" }).catch(() => null),
        ]);
        if (!runRes.ok) {
          throw new Error(`Failed to load recorded flawed repo run (HTTP ${runRes.status})`);
        }
        setAuditRun(await runRes.json());
        setFlowGraph(graphRes && graphRes.ok ? await graphRes.json() : null);
        setVerificationData(verRes && verRes.ok ? await verRes.json() : null);
        setFixPreviews({});
        setActiveMode("buggy");
      } catch (err) {
        setError(err.message || "Could not load recorded flawed repo run.");
      } finally {
        setLoading(false);
      }
      return;
    }

    await loadRecordedRun("./demo/run-001.json", "buggy");
    try {
      const [prevRes, verRes] = await Promise.all([
        fetch("./demo/fixes/fix-previews.json", { cache: "no-store" }).catch(() => null),
        fetch("./demo/verification.json", { cache: "no-store" }).catch(() => null),
      ]);
      setFixPreviews(prevRes && prevRes.ok ? await prevRes.json() : {});
      setVerificationData(verRes && verRes.ok ? await verRes.json() : null);
    } catch {
      setFixPreviews({});
      setVerificationData(null);
    }
  }

  async function runLiveAudit(url, folderPath) {
    if (IS_DEMO_MODE) return;
    setLoading(true);
    setError("");
    setWarning("");
    setSelectedIssue(null);
    setSelectedNodeId(null);
    setLastFolder(folderPath);
    try {
      const res = await fetch(`${API_BASE}/api/audit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, folderPath }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Audit failed (HTTP ${res.status}).`);
        return;
      }
      const normalized = {
        ...data,
        issues: (data.issues || []).map((iss) => ({
          ...iss,
          beforeScreenshot:
            iss.beforeScreenshot && iss.beforeScreenshot.startsWith("/screenshots/")
              ? `${API_BASE}${iss.beforeScreenshot}`
              : iss.beforeScreenshot,
        })),
      };
      setAuditRun(normalized);
      setActiveMode("live");

      if (normalized.coverage && normalized.coverage.appBooted === false) {
        setWarning(`Target app was not reachable at ${url}. Showing static (SAST) findings only.`);
      }

      try {
        const gRes = await fetch(
          `${API_BASE}/api/flow-graph?folderPath=${encodeURIComponent(folderPath)}`
        );
        if (gRes.ok) {
          const gData = await gRes.json();
          const nodesWithIssues = (gData.nodes || []).map((n) => {
            const matched = (normalized.issues || []).filter((iss) => iss.graphNodeId === n.id);
            if (matched.length === 0) return { ...n, status: "ok", issueIds: [] };
            const hasCrash = matched.some((m) => m.issueType === "API_500" || m.severity === "CRITICAL");
            return {
              ...n,
              status: hasCrash ? "crash" : "finding",
              issueIds: matched.map((m) => m.id),
            };
          });
          setFlowGraph({ ...gData, nodes: nodesWithIssues });
        }
      } catch {
        setFlowGraph(null);
      }
    } catch {
      setError(`Backend not running at ${API_BASE}. Start it locally with: npm run audit`);
    } finally {
      setLoading(false);
    }
  }

  async function runRepoAudit(repoUrl) {
    if (IS_DEMO_MODE) return;
    setLoading(true);
    setError("");
    setWarning("");
    setRepoJobError("");
    setRepoJobStep("cloning");
    setSelectedIssue(null);
    setSelectedNodeId(null);

    try {
      const startRes = await fetch(`${API_BASE}/api/repo/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoUrl, trusted: true }),
      });
      const startData = await startRes.json().catch(() => ({}));
      if (!startRes.ok) {
        const mapped = mapRepoError(startData.error);
        setRepoJobStep("failed");
        setRepoJobError(mapped);
        return;
      }

      for (let i = 0; i < 240; i += 1) {
        await new Promise((r) => setTimeout(r, 700));
        const stRes = await fetch(`${API_BASE}/api/repo/status/${startData.jobId}`);
        const job = await stRes.json().catch(() => ({}));
        setRepoJobStep(job.step || "auditing");

        if (job.step === "failed") {
          setRepoJobError(mapRepoError(job.error));
          return;
        }
        if (job.step === "done" && job.result) {
          const rawRun = job.result.auditRun;
          const normalized = {
            ...rawRun,
            issues: (rawRun.issues || []).map((iss) => ({
              ...iss,
              beforeScreenshot:
                iss.beforeScreenshot && iss.beforeScreenshot.startsWith("/screenshots/")
                  ? `${API_BASE}${iss.beforeScreenshot}`
                  : iss.beforeScreenshot,
            })),
          };
          setAuditRun(normalized);
          setFlowGraph(job.result.flowGraph || null);
          setFixPreviews({});
          setVerificationData(null);
          setActiveMode("live");
          if (job.reason) {
            setWarning(mapRepoError(job.reason));
          }
          return;
        }
      }
      setRepoJobStep("failed");
      setRepoJobError("Repository analysis timed out.");
    } catch {
      setRepoJobStep("failed");
      setRepoJobError(`Backend not running at ${API_BASE}. Start it locally with: npm run audit`);
    } finally {
      setLoading(false);
    }
  }

  async function runLivePreview(issue) {
    if (IS_DEMO_MODE || !auditRun) return;
    try {
      const res = await fetch(`${API_BASE}/api/preview-fix`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: auditRun.targetUrl,
          issueId: issue.id,
          issueType: issue.issueType,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setFixPreviews((prev) => ({
          ...prev,
          [issue.issueType]: {
            ...data,
            beforeScreenshot: data.beforeScreenshot?.startsWith("/screenshots/")
              ? `${API_BASE}${data.beforeScreenshot}`
              : data.beforeScreenshot,
            afterScreenshot: data.afterScreenshot?.startsWith("/screenshots/")
              ? `${API_BASE}${data.afterScreenshot}`
              : data.afterScreenshot,
          },
        }));
      }
    } catch {
      // ignore
    }
  }

  async function runLiveVerify(issue) {
    if (IS_DEMO_MODE || !auditRun) return;
    try {
      const res = await fetch(`${API_BASE}/api/verify-fix`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: auditRun.targetUrl,
          folderPath: lastFolder,
          issueType: issue.issueType,
          repoUrl: auditRun.repo?.url,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setVerificationData((prev) => ({
          ...(prev || {}),
          passed: {
            ...(prev?.passed || {}),
            [issue.issueType]: {
              ...data,
              afterScreenshot: data.afterScreenshot?.startsWith("/screenshots/")
                ? `${API_BASE}${data.afterScreenshot}`
                : data.afterScreenshot,
            },
          },
        }));
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    if (IS_DEMO_MODE) {
      loadDemoTarget("sample");
    }
  }, []);

  const activeTargetLabel = IS_DEMO_MODE
    ? demoTarget === "mock-repo"
      ? `b7kch/HermitQA-flawed_repo @ ${String(auditRun?.repo?.commit || "4ee7d0c").slice(0, 7)}`
      : "Sample app (demo-app)"
    : auditRun?.repo?.url
    ? `${auditRun.repo.url.replace("https://github.com/", "")} @ ${String(auditRun.repo.commit || "").slice(0, 7)}`
    : auditRun?.targetUrl || "Local workspace";

  function handleJumpSection(sectionId) {
    setActiveView("project");
    setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth" });
    }, 60);
  }

  return (
    <div className="min-h-screen w-full flex flex-col">
      {/* Persistent Top-Left Header Bar */}
      <header
        className="w-full px-4 py-4 sm:px-6 sm:py-5 flex items-center justify-start gap-3.5 sm:gap-4"
        style={{ backgroundColor: "rgba(9, 9, 11, 0.9)" }}
      >
        <button
          type="button"
          onClick={() => setSidebarOpen((o) => !o)}
          aria-label="Toggle sidebar"
          aria-expanded={sidebarOpen}
          className="btn-ghost px-3 py-2 text-base font-mono shrink-0"
        >
          ≡
        </button>

        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src="./brand/hermitqa-icon.png"
            alt="HermitQA wizard"
            className="h-11 w-11 sm:h-14 sm:w-14 shrink-0 object-contain"
          />
          <div className="flex flex-col items-start gap-1 text-left min-w-0">
            <img
              src="./brand/hermitqa-wordmark.png"
              alt="HermitQA"
              className="h-6 sm:h-8 w-auto object-contain"
            />
            <span className="text-xs sm:text-sm font-medium" style={{ color: "#d8cef0" }}>
              Deterministic QA and security checks
            </span>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2.5 shrink-0">
          <span
            className="hidden md:inline-flex items-center rounded-md px-3 py-1.5 text-xs font-mono"
            style={{
              backgroundColor: "var(--bg-1)",
              border: "1px solid #27272A",
              color: "var(--text-2)",
            }}
          >
            {activeTargetLabel}
          </span>
          <span
            className="inline-flex items-center rounded px-2.5 py-1 text-xs font-bold uppercase tracking-wider"
            style={
              IS_DEMO_MODE
                ? {
                    color: "var(--med)",
                    backgroundColor: "var(--med-bg)",
                    border: "1px solid rgba(245, 197, 66, 0.4)",
                  }
                : {
                    color: "var(--ok)",
                    backgroundColor: "var(--ok-bg)",
                    border: "1px solid rgba(52, 211, 153, 0.4)",
                  }
            }
          >
            {IS_DEMO_MODE ? "DEMO" : "LIVE"}
          </span>
        </div>
      </header>
      <div className="header-line w-full" />

      {/* Body: Hideable Left Sidebar + Main Canvas */}
      <div className="flex flex-1 min-h-0 w-full">
        <Sidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          activeView={activeView}
          onSelectView={setActiveView}
          onJumpSection={handleJumpSection}
          isDemoMode={IS_DEMO_MODE}
          demoTarget={demoTarget}
          onSelectDemoTarget={loadDemoTarget}
          auditRun={auditRun}
        />

        <main className="flex-1 min-w-0 p-4 sm:p-6 flex flex-col gap-5 text-left">
          <div className="sr-only" aria-live="polite">
            {loading
              ? "Running HermitQA audit..."
              : auditRun
              ? `Audit complete: ${auditRun.releaseGate}, ${auditRun.issues?.length ?? 0} findings.`
              : ""}
          </div>
          {warning && (
            <div role="status" className="card px-4 py-3 text-xs sm:text-sm" style={{ color: "var(--high)" }}>
              {warning}
            </div>
          )}

          {error && (
            <div role="alert" className="card px-4 py-3 text-xs sm:text-sm" style={{ color: "var(--crit)" }}>
              {error}
            </div>
          )}

          {activeView === "main" ? (
            <div className="flex flex-col gap-5 text-left">
              {IS_DEMO_MODE && (
                <DemoBanner
                  demoTarget={demoTarget}
                  onSelectTarget={loadDemoTarget}
                  repo={auditRun?.repo}
                />
              )}

              <GitHubAuditBar
                isDemoMode={IS_DEMO_MODE}
                onRunRepoAudit={runRepoAudit}
                loading={loading}
                jobStep={repoJobStep}
                jobError={repoJobError}
              />

              {!IS_DEMO_MODE && <AuditBar onRunAudit={runLiveAudit} loading={loading} />}

              {/* How to read this demo */}
              {IS_DEMO_MODE && (
                <section aria-label="How to read this demo" className="card p-4 flex flex-col gap-2">
                  <h2 className="text-xs sm:text-sm font-semibold" style={{ color: "var(--text-1)" }}>
                    How to read this demo
                  </h2>
                  <p className="text-xs leading-relaxed" style={{ color: "var(--text-2)" }}>
                    This hosted page replays recorded outputs from the real local HermitQA engine with zero backend calls.
                    When running locally (<code className="font-mono">LIVE</code> mode), HermitQA clones trusted GitHub repos
                    to ephemeral local ports (<code className="font-mono">4100–4199</code>), runs SAST + Playwright DAST +
                    acorn Code Flow Graph, and verifies template patches on an isolated port <code className="font-mono">4001</code>{" "}
                    temp copy before you approve any file change.
                  </p>
                </section>
              )}

              {/* Project Overview Cards */}
              {auditRun && (
                <>
                  <AssistantPanel
                    auditRun={auditRun}
                    explainMode={explainMode}
                    onChangeExplainMode={setExplainMode}
                    onOpenIssueById={(id) => {
                      const found = (auditRun.issues || []).find((i) => i.id === id);
                      if (found) setSelectedIssue(found);
                    }}
                  />
                  <section aria-label="Project overview" className="card p-4 sm:p-5 flex flex-col gap-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="rounded px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider"
                          style={{
                            color: auditRun.releaseGate === "DO NOT SHIP" ? "var(--crit)" : "var(--ok)",
                            backgroundColor:
                              auditRun.releaseGate === "DO NOT SHIP" ? "var(--crit-bg)" : "var(--ok-bg)",
                          }}
                        >
                          {auditRun.releaseGate}
                        </span>
                        <span className="text-xs font-mono" style={{ color: "var(--text-3)" }}>
                          {activeTargetLabel}
                        </span>
                      </div>
                      <p className="text-xs" style={{ color: "var(--text-2)" }}>
                        {auditRun.coverage?.filesScanned ?? 0} files scanned · {auditRun.coverage?.checksRun ?? 0} checks run ·{" "}
                        {auditRun.issues?.length ?? 0} findings
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveView("project")}
                      className="btn-primary px-4 py-2 text-xs sm:text-sm font-semibold self-start sm:self-auto"
                    >
                      Open Project Dashboard →
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5 max-w-md">
                    <MiniStat label="Critical" value={auditRun.summary?.critical ?? 0} color="var(--crit)" />
                    <MiniStat label="High" value={auditRun.summary?.high ?? 0} color="var(--high)" />
                    <MiniStat label="Medium" value={auditRun.summary?.medium ?? 0} color="var(--med)" />
                  </div>
                </section>
                </>
              )}
            </div>
          ) : (
            <ProjectDashboard
              auditRun={auditRun}
              flowGraph={flowGraph}
              fixPreviews={fixPreviews}
              verificationData={verificationData}
              explainMode={explainMode}
              onChangeExplainMode={setExplainMode}
              isDemoMode={IS_DEMO_MODE}
              demoTarget={demoTarget}
              activeMode={activeMode}
              onToggleBeforeAfter={() =>
                loadRecordedRun(
                  activeMode === "fixed" ? "./demo/run-001.json" : "./demo/run-002-fixed.json",
                  activeMode === "fixed" ? "buggy" : "fixed"
                )
              }
              selectedNodeId={selectedNodeId}
              onSelectNode={setSelectedNodeId}
              selectedIssue={selectedIssue}
              onSelectIssue={setSelectedIssue}
              onViewInGraph={(nodeId) => setSelectedNodeId(nodeId)}
              onBackToMain={() => setActiveView("main")}
            />
          )}
        </main>
      </div>

      <FindingDrawer
        issue={selectedIssue}
        explainMode={explainMode}
        isDemoMode={IS_DEMO_MODE}
        fixPreviews={activeMode === "buggy" || activeMode === "live" ? fixPreviews : {}}
        verificationData={activeMode === "buggy" || activeMode === "live" ? verificationData : null}
        onRunLivePreview={runLivePreview}
        onRunLiveVerify={runLiveVerify}
        onClose={() => setSelectedIssue(null)}
      />
    </div>
  );
}

function MiniStat({ label, value, color }) {
  return (
    <div
      className="rounded-lg p-2.5 text-left"
      style={{
        backgroundColor: "var(--bg-0)",
        border: "1px solid #27272A",
      }}
    >
      <div className="text-lg font-bold tabular-nums" style={{ color }}>
        {value}
      </div>
      <div className="text-[11px] uppercase" style={{ color: "var(--text-3)" }}>
        {label}
      </div>
    </div>
  );
}
