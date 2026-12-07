import { useEffect, useRef, useState } from "react";
import AppShell from "./components/AppShell";
import MainDashboard from "./components/MainDashboard";
import ProjectDashboard from "./components/ProjectDashboard";
import FindingDrawer from "./components/FindingDrawer";

const IS_DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";
const API_BASE = IS_DEMO_MODE
  ? ""
  : typeof window !== "undefined" && (window.location.port === "5173" || window.location.port === "4173")
  ? "http://localhost:5000"
  : "";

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
  const [pdfExporting, setPdfExporting] = useState(false);
  const [projectsList, setProjectsList] = useState([]);
  const graphContainerRef = useRef(null);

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
        const [runRes, graphRes, prevRes, verRes] = await Promise.all([
          fetch("./demo/repos/flawed-repo/run.json", { cache: "no-store" }),
          fetch("./demo/repos/flawed-repo/flow-graph.json", { cache: "no-store" }).catch(() => null),
          fetch("./demo/repos/flawed-repo/previews.json", { cache: "no-store" }).catch(() => null),
          fetch("./demo/repos/flawed-repo/verification.json", { cache: "no-store" }).catch(() => null),
        ]);
        if (!runRes.ok) {
          throw new Error(`Failed to load recorded flawed repo run (HTTP ${runRes.status})`);
        }
        setAuditRun(await runRes.json());
        setFlowGraph(graphRes && graphRes.ok ? await graphRes.json() : null);
        setFixPreviews(prevRes && prevRes.ok ? await prevRes.json() : {});
        setVerificationData(verRes && verRes.ok ? await verRes.json() : null);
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
      Promise.all([
        fetch("./demo/run-001.json", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch("./demo/repos/flawed-repo/run.json", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]).then(([sampleRun, repoRun]) => {
        const list = [];
        if (sampleRun) {
          list.push({ key: "sample", target: "sample", label: "Sample app (demo-app)", run: sampleRun });
        }
        if (repoRun) {
          const sha = repoRun?.repo?.commit ? String(repoRun.repo.commit).slice(0, 7) : "4ee7d0c";
          list.push({
            key: "mock-repo",
            target: "mock-repo",
            label: `b7kch/HermitQA-flawed_repo @ ${sha}`,
            run: repoRun,
          });
        }
        setProjectsList(list);
      });
    } else {
      fetch(`${API_BASE}/api/history`)
        .then((r) => (r.ok ? r.json() : []))
        .then((hist) => {
          if (Array.isArray(hist) && hist.length > 0) {
            const list = [...hist].reverse().map((run, idx) => ({
              key: run.runId || `hist-${idx}`,
              target: null,
              label: run.repo?.url
                ? `${run.repo.url.replace("https://github.com/", "")} @ ${String(run.repo.commit || "").slice(0, 7)}`
                : run.folderPath || run.targetUrl || "Local workspace",
              run,
            }));
            setProjectsList(list);
          }
        })
        .catch(() => {});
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

  async function captureGraphPng() {
    try {
      const container = graphContainerRef.current;
      const svg = container?.querySelector("svg");
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      const width = Math.max(600, Math.round(rect.width || 800));
      const height = Math.max(320, Math.round(rect.height || 460));
      const cloned = svg.cloneNode(true);
      cloned.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      cloned.setAttribute("width", String(width));
      cloned.setAttribute("height", String(height));
      const svgStr = new window.XMLSerializer().serializeToString(cloned);
      const svgBlob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
      const svgUrl = URL.createObjectURL(svgBlob);
      const dataUri = await new Promise((resolve) => {
        const img = new window.Image();
        img.onload = () => {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#09090B";
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          URL.revokeObjectURL(svgUrl);
          resolve(canvas.toDataURL("image/png"));
        };
        img.onerror = () => {
          URL.revokeObjectURL(svgUrl);
          resolve(null);
        };
        img.src = svgUrl;
      });
      return dataUri;
    } catch {
      return null;
    }
  }

  async function handleDownloadPdf() {
    if (!auditRun) return;
    if (IS_DEMO_MODE) {
      const pdfUrl =
        demoTarget === "mock-repo" ? "./demo/repos/flawed-repo/report.pdf" : "./demo/report.pdf";
      const a = document.createElement("a");
      a.href = pdfUrl;
      a.download = `hermitqa-${demoTarget === "mock-repo" ? "flawed-repo" : "demo-app"}-report.pdf`;
      a.click();
      return;
    }
    setPdfExporting(true);
    setError("");
    try {
      const graphImageBase64 = await captureGraphPng();
      const res = await fetch(`${API_BASE}/api/export-pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auditRun,
          flowGraph,
          verification: verificationData,
          graphImageBase64,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `PDF export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `hermitqa-${auditRun.runId || "report"}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message || "PDF export failed.");
    } finally {
      setPdfExporting(false);
    }
  }

  async function handleOpenProject(proj) {
    if (IS_DEMO_MODE && proj.target) {
      if (proj.target !== demoTarget) {
        await loadDemoTarget(proj.target);
      }
      setActiveView("project");
      return;
    }
    if (proj.run) {
      setAuditRun(proj.run);
    }
    setActiveView("project");
  }

  const displayedProjects = IS_DEMO_MODE
    ? projectsList
    : auditRun
    ? [
        {
          key: auditRun.runId || "current",
          target: null,
          label: activeTargetLabel,
          run: auditRun,
        },
        ...projectsList.filter((p) => p.run?.runId !== auditRun.runId),
      ]
    : projectsList;

  return (
    <>
      <AppShell
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((o) => !o)}
        onCloseSidebar={() => setSidebarOpen(false)}
        activeView={activeView}
        onSelectView={setActiveView}
        onJumpSection={handleJumpSection}
        isDemoMode={IS_DEMO_MODE}
        demoTarget={demoTarget}
        onSelectDemoTarget={loadDemoTarget}
        auditRun={auditRun}
        activeTargetLabel={activeTargetLabel}
        onDownloadPdf={handleDownloadPdf}
        pdfExporting={pdfExporting}
      >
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
          <MainDashboard
            isDemoMode={IS_DEMO_MODE}
            projects={displayedProjects}
            onOpenProject={handleOpenProject}
            onRunRepoAudit={runRepoAudit}
            onRunLiveAudit={runLiveAudit}
            loading={loading}
            repoJobStep={repoJobStep}
            repoJobError={repoJobError}
          />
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
              onDownloadPdf={handleDownloadPdf}
              pdfExporting={pdfExporting}
              graphContainerRef={graphContainerRef}
            />
          )}
      </AppShell>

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
    </>
  );
}
