import { useEffect, useState } from "react";
import DemoBanner from "./components/DemoBanner";
import AuditBar from "./components/AuditBar";
import VerdictHeader from "./components/VerdictHeader";
import FindingsTable from "./components/FindingsTable";
import FindingDrawer from "./components/FindingDrawer";
import CodeFlowGraph from "./components/CodeFlowGraph";

const IS_DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";
const API_BASE = IS_DEMO_MODE ? "" : "http://localhost:5000";

export default function App() {
  const [auditRun, setAuditRun] = useState(null);
  const [flowGraph, setFlowGraph] = useState(null);
  const [fixPreviews, setFixPreviews] = useState({});
  const [verificationData, setVerificationData] = useState(null);
  const [activeMode, setActiveMode] = useState("buggy");
  const [activeTab, setActiveTab] = useState("findings");
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [selectedIssue, setSelectedIssue] = useState(null);
  const [lastFolder, setLastFolder] = useState("../demo-app");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");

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
      if (graphRes && graphRes.ok) {
        setFlowGraph(await graphRes.json());
      } else {
        setFlowGraph(null);
      }
    } catch (err) {
      setError(err.message || "Could not load recorded run.");
    } finally {
      setLoading(false);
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
        setWarning(
          `Target app was not reachable at ${url}. Showing static (SAST) findings only.`
        );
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
      loadRecordedRun("./demo/run-001.json", "buggy");
      fetch("./demo/fixes/fix-previews.json", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : {}))
        .then((data) => setFixPreviews(data || {}))
        .catch(() => setFixPreviews({}));
      fetch("./demo/verification.json", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => setVerificationData(data))
        .catch(() => setVerificationData(null));
    }
  }, []);

  return (
    <div className="min-h-screen w-full">
      <header className="mx-auto max-w-5xl px-4 pt-5 pb-3 sm:px-6 sm:pt-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-3">
            <img
              src="./brand/hermitqa-logo.png"
              alt="HermitQA"
              className="h-8 sm:h-10 w-auto object-contain"
            />
            <span
              className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider"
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
          <p className="text-xs" style={{ color: "var(--text-2)" }}>
            Deterministic QA and security checks
          </p>
        </div>

        {IS_DEMO_MODE && (
          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => loadRecordedRun("./demo/run-001.json", "buggy")}
              className="btn-primary px-4 py-2 text-xs sm:text-sm font-semibold disabled:opacity-60"
            >
              Replay recorded run
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => loadRecordedRun("./demo/run-002-fixed.json", "fixed")}
              className="btn-ghost px-4 py-2 text-xs sm:text-sm font-semibold disabled:opacity-60"
            >
              Show audit after fixes
            </button>
          </div>
        )}
      </header>
      <div className="header-line w-full" />

      <main className="mx-auto max-w-5xl px-4 py-5 sm:px-6 sm:py-6 flex flex-col gap-5">
        {IS_DEMO_MODE ? (
          <DemoBanner />
        ) : (
          <AuditBar onRunAudit={runLiveAudit} loading={loading} />
        )}

        {warning && (
          <div
            role="status"
            className="card px-4 py-3 text-xs sm:text-sm"
            style={{ color: "var(--high)" }}
          >
            {warning}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="card px-4 py-3 text-xs sm:text-sm"
            style={{ color: "var(--crit)" }}
          >
            {error}
          </div>
        )}

        <VerdictHeader auditRun={auditRun} activeMode={activeMode} />

        <div
          role="tablist"
          aria-label="Audit views"
          className="flex items-center gap-2 border-b pb-2"
          style={{ borderColor: "rgba(208, 120, 248, 0.18)" }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "findings"}
            onClick={() => setActiveTab("findings")}
            className="rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors"
            style={{
              backgroundColor: activeTab === "findings" ? "var(--bg-2)" : "transparent",
              border: activeTab === "findings" ? "1px solid var(--v-400)" : "1px solid transparent",
              color: activeTab === "findings" ? "var(--text-1)" : "var(--text-2)",
            }}
          >
            Findings ({auditRun?.issues?.length ?? 0})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "graph"}
            onClick={() => setActiveTab("graph")}
            className="rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors"
            style={{
              backgroundColor: activeTab === "graph" ? "var(--bg-2)" : "transparent",
              border: activeTab === "graph" ? "1px solid var(--v-400)" : "1px solid transparent",
              color: activeTab === "graph" ? "var(--text-1)" : "var(--text-2)",
            }}
          >
            Code Flow Graph
          </button>
        </div>

        {activeTab === "findings" ? (
          <FindingsTable
            issues={auditRun?.issues || []}
            selectedId={selectedIssue?.id}
            onSelect={setSelectedIssue}
            onViewInGraph={(nodeId) => {
              setSelectedNodeId(nodeId);
              setActiveTab("graph");
            }}
          />
        ) : (
          <CodeFlowGraph
            graphData={flowGraph}
            issues={auditRun?.issues || []}
            selectedNodeId={selectedNodeId}
            onSelectNode={setSelectedNodeId}
            onOpenIssue={setSelectedIssue}
          />
        )}
      </main>

      <FindingDrawer
        issue={selectedIssue}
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
