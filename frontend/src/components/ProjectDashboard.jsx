import VerdictHeader from "./VerdictHeader";
import AssistantPanel from "./AssistantPanel";
import FindingsTable from "./FindingsTable";
import CodeFlowGraph from "./CodeFlowGraph";

export default function ProjectDashboard({
  auditRun,
  flowGraph,
  fixPreviews,
  verificationData,
  explainMode,
  onChangeExplainMode,
  isDemoMode,
  demoTarget,
  activeMode,
  onToggleBeforeAfter,
  selectedNodeId,
  onSelectNode,
  selectedIssue,
  onSelectIssue,
  onViewInGraph,
  onBackToMain,
}) {
  const issues = auditRun?.issues || [];
  const sastIssues = issues.filter((i) => i.engine === "SAST" || i.evidenceType === "PATTERN_MATCH");
  const dastIssues = issues.filter((i) => i.engine === "DAST" || i.evidenceType === "VERIFIED_RUNTIME");
  const previewEntries = Object.entries(fixPreviews || {}).filter(([, p]) => p && p.ok);
  const verifiedEntries = Object.entries(verificationData?.passed || {});
  const badRejected = verificationData?.rejectedBad || null;

  return (
    <div className="flex flex-col gap-6 text-left">
      {/* Project Dashboard Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight" style={{ color: "var(--text-1)" }}>
              Project Dashboard
            </h2>
            {auditRun?.repo?.commit && (
              <span
                className="rounded px-2 py-0.5 text-[11px] font-mono"
                style={{
                  backgroundColor: "var(--bg-2)",
                  border: "1px solid rgba(208, 120, 248, 0.28)",
                  color: "var(--v-300)",
                }}
              >
                {String(auditRun.repo.commit).slice(0, 7)}
              </span>
            )}
          </div>
          <p className="text-xs" style={{ color: "var(--text-2)" }}>
            6-module deterministic audit workspace: SAST, DAST, Code Graph, Bugs, Simulated Preview, Final Approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDemoMode && demoTarget === "sample" && (
            <button
              type="button"
              onClick={onToggleBeforeAfter}
              className="btn-primary px-3.5 py-2 text-xs font-semibold"
            >
              {activeMode === "fixed"
                ? "Show audit before fixes (DO NOT SHIP)"
                : "Show audit after fixes (demo-app-fixed)"}
            </button>
          )}
          <button
            type="button"
            onClick={onBackToMain}
            className="btn-ghost px-3 py-2 text-xs font-medium"
          >
            ← Main Dashboard
          </button>
        </div>
      </div>

      <VerdictHeader auditRun={auditRun} activeMode={activeMode} />

      <AssistantPanel
        auditRun={auditRun}
        explainMode={explainMode}
        onChangeExplainMode={onChangeExplainMode}
        onOpenIssueById={(id) => {
          const found = issues.find((i) => i.id === id);
          if (found) onSelectIssue(found);
        }}
      />

      {/* 1. SAST Analysis */}
      <section id="sec-sast" aria-label="SAST Analysis" className="card p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-semibold" style={{ color: "var(--text-1)" }}>
              1. SAST Analysis
            </h3>
            <p className="text-xs" style={{ color: "var(--text-2)" }}>
              Static folder scan for hardcoded secrets, unsafe DOM/eval patterns, exposed .env, and syntax errors.
            </p>
          </div>
          <span
            className="rounded px-2 py-0.5 text-[11px] font-semibold"
            style={{
              color: "var(--med)",
              backgroundColor: "var(--med-bg)",
              border: "1px solid rgba(245, 197, 66, 0.4)",
            }}
          >
            PATTERN_MATCH ({sastIssues.length})
          </span>
        </div>

        {sastIssues.length === 0 ? (
          <p className="text-xs" style={{ color: "var(--ok)" }}>
            No SAST pattern matches found.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {sastIssues.map((iss) => (
              <button
                key={iss.id}
                type="button"
                onClick={() => onSelectIssue(iss)}
                className="w-full text-left rounded-lg px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 transition-colors hover:bg-white/5"
                style={{
                  backgroundColor: "var(--bg-0)",
                  border: "1px solid rgba(208, 120, 248, 0.16)",
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase shrink-0"
                    style={{
                      color: iss.severity === "CRITICAL" ? "var(--crit)" : "var(--high)",
                      backgroundColor: iss.severity === "CRITICAL" ? "var(--crit-bg)" : "var(--high-bg)",
                    }}
                  >
                    {iss.severity}
                  </span>
                  <span className="text-xs sm:text-sm font-medium truncate" style={{ color: "var(--text-1)" }}>
                    {iss.title}
                  </span>
                </div>
                <span className="text-xs font-mono shrink-0" style={{ color: "var(--text-3)" }}>
                  {iss.target}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 2. DAST Analysis */}
      <section id="sec-dast" aria-label="DAST Analysis" className="card p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-semibold" style={{ color: "var(--text-1)" }}>
              2. DAST Analysis
            </h3>
            <p className="text-xs" style={{ color: "var(--text-2)" }}>
              Runtime Playwright probes for OWASP headers, CORS, empty-form 500s, canary DOM XSS, and 375px mobile overflow.
            </p>
          </div>
          <span
            className="rounded px-2 py-0.5 text-[11px] font-semibold"
            style={{
              color: "var(--ok)",
              backgroundColor: "var(--ok-bg)",
              border: "1px solid rgba(52, 211, 153, 0.4)",
            }}
          >
            VERIFIED_RUNTIME ({dastIssues.length})
          </span>
        </div>

        {dastIssues.length === 0 ? (
          <p className="text-xs" style={{ color: "var(--ok)" }}>
            No DAST runtime failures detected.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {dastIssues.map((iss) => (
              <button
                key={iss.id}
                type="button"
                onClick={() => onSelectIssue(iss)}
                className="w-full text-left rounded-lg px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 transition-colors hover:bg-white/5"
                style={{
                  backgroundColor: "var(--bg-0)",
                  border: "1px solid rgba(208, 120, 248, 0.16)",
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase shrink-0"
                    style={{
                      color: iss.severity === "CRITICAL" ? "var(--crit)" : "var(--high)",
                      backgroundColor: iss.severity === "CRITICAL" ? "var(--crit-bg)" : "var(--high-bg)",
                    }}
                  >
                    {iss.severity}
                  </span>
                  <span className="text-xs sm:text-sm font-medium truncate" style={{ color: "var(--text-1)" }}>
                    {iss.title}
                  </span>
                </div>
                <span className="text-xs font-mono shrink-0" style={{ color: "var(--text-3)" }}>
                  {iss.owasp}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 3. Code Graph & Blast Radius */}
      <section id="sec-graph" aria-label="Code Graph and Blast Radius" className="card p-4 sm:p-5 flex flex-col gap-3">
        <div>
          <h3 className="text-sm sm:text-base font-semibold" style={{ color: "var(--text-1)" }}>
            3. Code Graph &amp; Blast Radius
          </h3>
          <p className="text-xs" style={{ color: "var(--text-2)" }}>
            Parsed with acorn and rendered with @xyflow/react. Click any node to trace upstream routes; dashed edges mark dynamic unresolved calls.
          </p>
        </div>

        <CodeFlowGraph
          graphData={flowGraph}
          issues={issues}
          selectedNodeId={selectedNodeId}
          onSelectNode={onSelectNode}
          onOpenIssue={onSelectIssue}
        />
      </section>

      {/* 4. Found Bugs (Logs & Screenshots) */}
      <section id="sec-bugs" aria-label="Found Bugs" className="card p-4 sm:p-5 flex flex-col gap-3">
        <div>
          <h3 className="text-sm sm:text-base font-semibold" style={{ color: "var(--text-1)" }}>
            4. Found Bugs (Logs &amp; Screenshots)
          </h3>
          <p className="text-xs" style={{ color: "var(--text-2)" }}>
            Filter by severity or evidence tag. Click any finding for reproduce curl commands, runtime logs, and captured screenshots.
          </p>
        </div>

        <FindingsTable
          issues={issues}
          selectedId={selectedIssue?.id}
          onSelect={onSelectIssue}
          onViewInGraph={(nodeId) => {
            onViewInGraph(nodeId);
            document.getElementById("sec-graph")?.scrollIntoView({ behavior: "smooth" });
          }}
        />
      </section>

      {/* 5. Simulated Fix Preview */}
      <section id="sec-preview" aria-label="Simulated Fix Preview" className="card p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-semibold" style={{ color: "var(--text-1)" }}>
              5. Simulated Fix Preview
            </h3>
            <p className="text-xs" style={{ color: "var(--text-2)" }}>
              In-browser route, DOM, and CSS previews showing intended behavior without modifying source files.
            </p>
          </div>
          <span
            className="rounded px-2 py-0.5 text-[11px] font-semibold"
            style={{
              color: "var(--sim)",
              backgroundColor: "var(--sim-bg)",
              border: "1px solid rgba(56, 189, 248, 0.45)",
            }}
          >
            Simulated preview
          </span>
        </div>

        {previewEntries.length === 0 ? (
          <p className="text-xs" style={{ color: "var(--text-3)" }}>
            No simulated previews recorded for this target. Open a finding row in live mode to run an in-browser preview.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {previewEntries.map(([key, sim]) => (
              <div
                key={key}
                className="rounded-xl p-3 flex flex-col gap-2"
                style={{
                  backgroundColor: "var(--bg-0)",
                  border: "1px solid rgba(56, 189, 248, 0.3)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-semibold" style={{ color: "var(--text-1)" }}>
                    {key}
                  </span>
                  <span className="text-[10px] font-semibold" style={{ color: "var(--sim)" }}>
                    Simulated
                  </span>
                </div>
                <div className="text-[11px] font-mono" style={{ color: "var(--text-3)" }}>
                  Before: {sim.checkBefore}
                </div>
                <div className="text-[11px] font-mono" style={{ color: "var(--sim)" }}>
                  After: {sim.checkAfter}
                </div>
                <div className="grid grid-cols-2 gap-1.5 mt-auto">
                  {sim.beforeScreenshot && (
                    <img
                      src={sim.beforeScreenshot}
                      alt={`${key} before`}
                      className="w-full rounded border"
                      style={{ borderColor: "rgba(255, 77, 109, 0.35)" }}
                    />
                  )}
                  {sim.afterScreenshot && (
                    <img
                      src={sim.afterScreenshot}
                      alt={`${key} after simulated`}
                      className="w-full rounded border"
                      style={{ borderColor: "rgba(56, 189, 248, 0.45)" }}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 6. Final Approval */}
      <section id="sec-approval" aria-label="Final Approval" className="card p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-semibold" style={{ color: "var(--text-1)" }}>
              6. Final Approval (Port 4001 Temp-Copy Gates)
            </h3>
            <p className="text-xs" style={{ color: "var(--text-2)" }}>
              Every template patch is verified on an isolated copy through 6 ordered gates before human approval.
            </p>
          </div>
          <span
            className="rounded px-2 py-0.5 text-[11px] font-semibold"
            style={{
              color: "var(--ok)",
              backgroundColor: "var(--ok-bg)",
              border: "1px solid rgba(52, 211, 153, 0.45)",
            }}
          >
            Verified by re-audit
          </span>
        </div>

        {verifiedEntries.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {verifiedEntries.map(([key, ver]) => (
              <div
                key={key}
                className="rounded-xl p-3.5 flex flex-col gap-2"
                style={{
                  backgroundColor: "var(--bg-0)",
                  border: "1px solid rgba(52, 211, 153, 0.35)",
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-semibold" style={{ color: "var(--text-1)" }}>
                    {key}
                  </span>
                  <span
                    className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase"
                    style={{
                      color: ver.verified ? "var(--ok)" : "var(--crit)",
                      backgroundColor: ver.verified ? "var(--ok-bg)" : "var(--crit-bg)",
                    }}
                  >
                    {ver.verified ? "6/6 Gates Passed" : "Failed"}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1 text-[11px] font-mono">
                  {ver.gates?.map((g) => (
                    <div key={g.name} className="flex items-center justify-between px-2 py-1 rounded bg-[#141419]">
                      <span style={{ color: "var(--text-2)" }}>{g.name}</span>
                      <span style={{ color: g.passed ? "var(--ok)" : "var(--crit)" }}>
                        {g.passed ? "PASS" : "FAIL"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs" style={{ color: "var(--text-3)" }}>
            Run verification in live mode to inspect temp-copy gate results.
          </p>
        )}

        {badRejected && (
          <div
            className="rounded-xl p-3.5 flex flex-col gap-2"
            style={{
              backgroundColor: "var(--bg-0)",
              border: "1px solid rgba(255, 77, 109, 0.4)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--crit)" }}>
                Why gates matter — Rejected bad patch
              </span>
              <span
                className="rounded px-2 py-0.5 text-[10px] font-bold uppercase"
                style={{ color: "var(--crit)", backgroundColor: "var(--crit-bg)" }}
              >
                Rejected
              </span>
            </div>
            <p className="text-xs" style={{ color: "var(--text-2)" }}>
              {badRejected.title}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px] font-mono">
              {badRejected.gates?.map((g) => (
                <div key={g.name} className="flex items-center justify-between px-2 py-1 rounded bg-[#141419]">
                  <span style={{ color: "var(--text-2)" }}>{g.name}</span>
                  <span style={{ color: g.passed ? "var(--ok)" : "var(--crit)" }}>
                    {g.passed ? "PASS" : "FAIL"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled
            title="Available when running locally"
            className="btn-primary px-4 py-2 text-xs font-semibold opacity-50 cursor-not-allowed"
          >
            Approve &amp; Apply
          </button>
          <button
            type="button"
            disabled
            title="Available when running locally"
            className="btn-ghost px-4 py-2 text-xs font-medium opacity-50 cursor-not-allowed"
          >
            Revert
          </button>
          <span className="text-[11px]" style={{ color: "var(--text-3)" }}>
            {isDemoMode
              ? "Available when running locally (never modifies files on the hosted demo)."
              : "Backs up originals to .hermitqa-backup/ before applying."}
          </span>
        </div>
      </section>
    </div>
  );
}
