import { useEffect, useState } from "react";
import DemoBanner from "./components/DemoBanner";
import VerdictHeader from "./components/VerdictHeader";
import FindingsTable from "./components/FindingsTable";
import FindingDrawer from "./components/FindingDrawer";

export default function App() {
  const [auditRun, setAuditRun] = useState(null);
  const [fixesData, setFixesData] = useState(null);
  const [activeMode, setActiveMode] = useState("buggy");
  const [selectedIssue, setSelectedIssue] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadRecordedRun(filePath, mode) {
    setLoading(true);
    setError("");
    setSelectedIssue(null);
    try {
      const res = await fetch(filePath, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`Failed to load ${filePath} (HTTP ${res.status})`);
      }
      const data = await res.json();
      setAuditRun(data);
      setActiveMode(mode);
    } catch (err) {
      setError(err.message || "Could not load recorded run.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadRecordedRun("./demo/run-001.json", "buggy");
    fetch("./demo/run-001-fixes.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => setFixesData(data))
      .catch(() => setFixesData(null));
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
              <h1 className="text-base sm:text-lg font-bold tracking-tight" style={{ color: "var(--text-primary)" }}>
                HermitQA
              </h1>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                Deterministic SAST + DAST Release Gate
              </p>
            </div>
          </div>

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
        </header>

        <DemoBanner />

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

        <FindingsTable
          issues={auditRun?.issues || []}
          selectedId={selectedIssue?.id}
          onSelect={setSelectedIssue}
        />
      </div>

      <FindingDrawer
        issue={selectedIssue}
        fixesData={activeMode === "buggy" ? fixesData : null}
        onClose={() => setSelectedIssue(null)}
      />
    </div>
  );
}
