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
  const [fixesData, setFixesData] = useState(null);
  const [activeMode, setActiveMode] = useState("buggy");
  const [activeTab, setActiveTab] = useState("findings");
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [selectedIssue, setSelectedIssue] = useState(null);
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
      setSelectedNodeId(null);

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
      if (normalized.coverage && normalized.coverage.appBooted === false) {
        setWarning(
          `Target app was not reachable at ${url}. Showing static (SAST) findings only.`
        );
      }
    } catch {
      setError(
        `Backend not running at ${API_BASE}. Start it locally with: npm run audit`
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (IS_DEMO_MODE) {
      loadRecordedRun("./demo/run-001.json", "buggy");
      fetch("./demo/run-001-fixes.json", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => setFixesData(data))
        .catch(() => setFixesData(null));
    }
  }, []);

  return (
    <div
      className="min-h-screen w-full ambient-backdrop"
      style={{ backgroundColor: "var(--bg-canvas)" }}
    >
      <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6 sm:py-8 flex flex-col gap-5">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div
              className="h-7 w-7 rounded-lg flex items-center justify-center text-xs font-bold"
              style={{
                background: "var(--grad-primary)",
                color: "var(--text-primary)",
              }}
            >
              HQ
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-bold tracking-tight" style={{ color: "var(--text-primary)" }}>
                  HermitQA
                </h1>
                <span
                  className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider"
                  style={
                    IS_DEMO_MODE
                      ? {
                          color: "var(--status-high)",
                          backgroundColor: "var(--status-high-bg)",
                          border: "1px solid rgba(245, 158, 11, 0.35)",
                        }
                      : {
                          color: "var(--status-verified)",
                          backgroundColor: "var(--status-verified-bg)",
                          border: "1px solid rgba(16, 185, 129, 0.35)",
                        }
                  }
                >
                  {IS_DEMO_MODE ? "DEMO" : "LIVE"}
                </span>
              </div>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                Deterministic SAST + DAST Release Gate
              </p>
            </div>
          </div>

          {IS_DEMO_MODE && (
            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                disabled={loading}
                onClick={() => loadRecordedRun("./demo/run-001.json", "buggy")}
                className="btn-primary-gradient rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold disabled:opacity-60"
              >
                Replay recorded run
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={() => loadRecordedRun("./demo/run-002-fixed.json", "fixed")}
                className="rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold transition-colors disabled:opacity-60"
                style={{
                  backgroundColor: activeMode === "fixed" ? "var(--bg-elevated)" : "transparent",
                  border: "1px solid var(--accent-purple)",
                  color: "var(--text-primary)",
                }}
              >
                Show audit after fixes
              </button>
            </div>
          )}
        </header>

        {IS_DEMO_MODE ? (
          <DemoBanner />
        ) : (
          <AuditBar onRunAudit={runLiveAudit} loading={loading} />
        )}

        {warning && (
          <div
            role="status"
            className="rounded-lg px-4 py-3 text-xs sm:text-sm"
            style={{
              backgroundColor: "var(--status-high-bg)",
              border: "1px solid rgba(245, 158, 11, 0.35)",
              color: "var(--status-high)",
            }}
          >
            {warning}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg px-4 py-3 text-xs sm:text-sm"
            style={{
              backgroundColor: "var(--status-critical-bg)",
              border: "1px solid rgba(239, 68, 68, 0.35)",
              color: "var(--status-critical)",
            }}
          >
            {error}
          </div>
        )}

        <VerdictHeader auditRun={auditRun} activeMode={activeMode} />

        <div
          role="tablist"
          aria-label="Audit views"
          className="flex items-center gap-2 border-b pb-2"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "findings"}
            onClick={() => setActiveTab("findings")}
            className="rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors"
            style={{
              backgroundColor: activeTab === "findings" ? "var(--bg-elevated)" : "transparent",
              border: activeTab === "findings" ? "1px solid var(--border-purple)" : "1px solid transparent",
              color: activeTab === "findings" ? "var(--text-primary)" : "var(--text-secondary)",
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
              backgroundColor: activeTab === "graph" ? "var(--bg-elevated)" : "transparent",
              border: activeTab === "graph" ? "1px solid var(--border-purple)" : "1px solid transparent",
              color: activeTab === "graph" ? "var(--text-primary)" : "var(--text-secondary)",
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
      </div>

      <FindingDrawer
        issue={selectedIssue}
        fixesData={activeMode === "buggy" ? fixesData : null}
        onClose={() => setSelectedIssue(null)}
      />
    </div>
  );
}
