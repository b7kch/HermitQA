import { Component, Suspense, lazy, useEffect, useState } from "react";
import VerdictHeader from "./VerdictHeader";
import AssistantPanel from "./AssistantPanel";
import FindingsTable from "./FindingsTable";

const CodeFlowGraph = lazy(() => import("./CodeFlowGraph"));

class FlowGraphErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-[460px] rounded-xl border border-obsidian-border bg-obsidian-surface flex items-center justify-center p-6 text-center">
          <div className="space-y-2">
            <p className="text-body-sm font-semibold text-dark-on-surface">
              Unable to load Code Flow Graph
            </p>
            <p className="font-mono text-mono-sm text-dark-on-surface-variant">
              The interactive graph chunk failed to load. Other audit sections remain available.
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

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
  onDownloadPdf,
  pdfExporting,
  graphContainerRef,
}) {
  const [copiedId, setCopiedId] = useState(null);
  const [lightboxShot, setLightboxShot] = useState(null);

  useEffect(() => {
    if (!lightboxShot) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setLightboxShot(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxShot]);

  const issues = auditRun?.issues || [];
  const sastIssues = issues.filter((i) => i.engine === "SAST" || i.evidenceType === "PATTERN_MATCH");
  const dastIssues = issues.filter((i) => i.engine === "DAST" || i.evidenceType === "VERIFIED_RUNTIME");
  const previewEntries = Object.entries(fixPreviews || {}).filter(([, p]) => p && p.ok);
  const verifiedEntries = Object.entries(verificationData?.passed || {});
  const badRejected = verificationData?.rejectedBad || null;
  const unresolvedCount = (flowGraph?.edges || []).filter((e) => e.unresolved).length;

  const activeBug = selectedIssue || issues[0] || null;
  const activeSim = activeBug?.nodeId ? fixPreviews?.[activeBug.nodeId] : null;

  const targetName = auditRun?.repo?.url
    ? `${auditRun.repo.url.replace("https://github.com/", "")}${
        auditRun.repo.commit ? ` @ ${String(auditRun.repo.commit).slice(0, 7)}` : ""
      }`
    : auditRun?.folderPath || auditRun?.targetUrl || "workspace";
  const blockerCount = (auditRun?.summary?.critical ?? 0) + (auditRun?.summary?.high ?? 0);
  const topPriority = (auditRun?.recommendedOrder || [])[0];
  const highestBlast =
    topPriority?.routeImpact > 0
      ? `${topPriority.title} (${topPriority.routeImpact} upstream route${topPriority.routeImpact > 1 ? "s" : ""})`
      : issues[0]?.title || "none";
  const verifiedPassCount = verifiedEntries.filter(([, v]) => v?.verified).length;
  const notCheckedText = (auditRun?.coverage?.notChecked || []).join(", ") || "none";
  const briefingSummary =
    issues.length === 0
      ? `Audit of ${targetName} completed with NO BLOCKERS DETECTED across ${
          auditRun?.coverage?.checksRun ?? 0
        } deterministic checks. Not checked: ${notCheckedText}.`
      : `Audit of ${targetName} flagged ${blockerCount} blocker${blockerCount === 1 ? "" : "s"} (${
          auditRun?.summary?.critical ?? 0
        } Critical, ${auditRun?.summary?.high ?? 0} High) across ${issues.length} findings. Highest blast-radius item: ${highestBlast}${
          unresolvedCount > 0 ? `, with ${unresolvedCount} unresolved dynamic call edge(s)` : ""
        }. ${
          verifiedPassCount > 0
            ? `${verifiedPassCount} template patch(es) verified on isolated :4001 temp copies.`
            : "Verify patches on isolated :4001 temp copies before applying."
        } Not checked: ${notCheckedText}.`;

  async function handleCopyPrompt(iss) {
    if (!iss) return;
    const text =
      iss.cursorFixPrompt ||
      `Fix ${iss.title} (${iss.target}). Reproduce: ${iss.reproduce || "N/A"}. Evidence: ${iss.evidence || ""}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(iss.id);
      setTimeout(() => setCopiedId((prev) => (prev === iss.id ? null : prev)), 2000);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  return (
    <div className="flex flex-col gap-gutter-lg text-left">
      {/* Top Action & Verdict Bar */}
      <div className="flex flex-col gap-gutter-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-lg text-dark-on-surface tracking-tight">Project Dashboard</h2>
            {auditRun?.releaseGate && (
              <span
                role="status"
                className={`inline-flex items-center px-gutter-sm py-0.5 rounded-full font-label text-label-md ${
                  auditRun.releaseGate === "DO NOT SHIP"
                    ? "bg-dark-error-container text-dark-on-error-container"
                    : "bg-emerald-gate/15 text-emerald-gate border border-emerald-gate/40"
                }`}
              >
                {auditRun.releaseGate}
              </span>
            )}
            {auditRun?.repo?.commit && (
              <span className="rounded px-gutter-sm py-0.5 font-mono text-mono-sm bg-obsidian-elevated border border-obsidian-border text-royal-violet">
                {String(auditRun.repo.commit).slice(0, 7)}
              </span>
            )}
          </div>
          <p className="font-body text-body-sm text-dark-on-surface-variant">
            6-module deterministic audit workspace: SAST, DAST, Code Graph, Bugs, Simulated Preview, Final Approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            type="button"
            disabled={!auditRun || pdfExporting}
            onClick={onDownloadPdf}
            className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-obsidian-elevated border border-royal-purple/60 text-royal-violet font-label text-label-md hover:bg-royal-purple/15 transition-colors duration-state-change ease-state-change disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-body-md" aria-hidden="true">
              picture_as_pdf
            </span>
            <span>{pdfExporting ? "Exporting PDF..." : "Download PDF Report"}</span>
          </button>
          {isDemoMode && demoTarget === "sample" && (
            <button
              type="button"
              onClick={onToggleBeforeAfter}
              className="inline-flex items-center justify-center px-gutter-md py-gutter-sm rounded bg-gradient-to-r from-royal-purple to-dark-secondary-container text-white font-label text-label-md hover:opacity-90 transition-opacity duration-state-change ease-state-change"
            >
              {activeMode === "fixed"
                ? "Before Fixes (DO NOT SHIP)"
                : "After Fixes (demo-app-fixed)"}
            </button>
          )}
          <button
            type="button"
            onClick={onBackToMain}
            className="inline-flex items-center justify-center px-gutter-md py-gutter-sm rounded bg-obsidian-elevated border border-obsidian-border text-dark-on-surface font-label text-label-md hover:border-royal-purple transition-colors duration-state-change ease-state-change"
          >
            ← Main Dashboard
          </button>
        </div>
      </div>

      <VerdictHeader auditRun={auditRun} activeMode={activeMode} />

      {/* Hermit's Audit Briefing Card (Non-Gamified Executive Summary) */}
      {auditRun && (
        <section
          aria-label="Hermit's Audit Briefing"
          className="p-gutter-md rounded-md bg-obsidian-surface border border-obsidian-border flex items-start gap-gutter-md"
        >
          <img
            src="./brand/hermitqa-icon.png"
            alt="HermitQA"
            className="h-8 w-8 shrink-0 object-contain rounded"
          />
          <div className="flex flex-col gap-1 min-w-0">
            <span className="font-mono text-label-sm uppercase tracking-widest text-royal-violet">
              HERMIT&apos;S AUDIT BRIEFING
            </span>
            <p className="font-body text-body-md text-dark-on-surface">{briefingSummary}</p>
          </div>
        </section>
      )}

      <AssistantPanel
        auditRun={auditRun}
        explainMode={explainMode}
        onChangeExplainMode={onChangeExplainMode}
        onOpenIssueById={(id) => {
          const found = issues.find((i) => i.id === id);
          if (found) onSelectIssue(found);
        }}
      />

      {/* Module 1 & Module 2 (2-Column Top Grid) */}
      <div className="w-full grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg items-stretch">
        {/* 01 · SAST Analysis */}
        <section
          id="sec-sast"
          aria-label="SAST Analysis"
          className="h-full p-gutter-lg rounded-md bg-obsidian-surface border border-obsidian-border flex flex-col items-start gap-gutter-md"
        >
          <header className="w-full flex flex-wrap items-center justify-between gap-gutter-sm">
            <div>
              <h3 className="font-title text-title-md text-dark-on-surface">01 · SAST Analysis</h3>
              <p className="font-body text-body-sm text-dark-on-surface-variant">
                Static scan for hardcoded secrets, unsafe DOM/eval patterns, exposed .env, and syntax errors.
              </p>
            </div>
            <span className="font-mono text-mono-sm px-gutter-sm py-0.5 rounded bg-obsidian-elevated border border-amber-warning text-amber-warning shrink-0">
              PATTERN_MATCH ({sastIssues.length})
            </span>
          </header>

          {sastIssues.length === 0 ? (
            <p className="font-body text-body-sm text-emerald-gate">No SAST pattern matches found.</p>
          ) : (
            <div className="w-full flex flex-col gap-gutter-sm">
              {sastIssues.map((iss) => (
                <button
                  key={iss.id}
                  type="button"
                  onClick={() => onSelectIssue(iss)}
                  className="w-full text-left p-gutter-sm rounded bg-obsidian-elevated border border-obsidian-border-strong hover:border-royal-purple transition-colors duration-state-change ease-state-change flex flex-col sm:flex-row sm:items-center sm:justify-between gap-gutter-xs"
                >
                  <div className="flex items-center gap-gutter-sm min-w-0">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-label-sm uppercase shrink-0 ${
                        iss.severity === "CRITICAL"
                          ? "bg-dark-error-container text-dark-on-error-container"
                          : "bg-amber-warning/15 text-amber-warning"
                      }`}
                    >
                      {iss.severity}
                    </span>
                    <span className="font-mono text-mono-sm text-dark-on-surface truncate">{iss.title}</span>
                  </div>
                  <span className="font-mono text-mono-sm text-dark-on-surface-variant shrink-0">{iss.target}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* 02 · DAST Analysis */}
        <section
          id="sec-dast"
          aria-label="DAST Analysis"
          className="h-full p-gutter-lg rounded-md bg-obsidian-surface border border-obsidian-border flex flex-col items-start gap-gutter-md"
        >
          <header className="w-full flex flex-wrap items-center justify-between gap-gutter-sm">
            <div>
              <h3 className="font-title text-title-md text-dark-on-surface">02 · DAST Analysis</h3>
              <p className="font-body text-body-sm text-dark-on-surface-variant">
                Runtime Playwright probes for OWASP headers, CORS, empty-form 500s, canary DOM XSS, and 375×812 overflow.
              </p>
            </div>
            <span className="font-mono text-mono-sm px-gutter-sm py-0.5 rounded bg-obsidian-elevated border border-emerald-gate text-emerald-gate shrink-0">
              VERIFIED_RUNTIME ({dastIssues.length})
            </span>
          </header>

          {dastIssues.length === 0 ? (
            <p className="font-body text-body-sm text-emerald-gate">No DAST runtime failures detected.</p>
          ) : (
            <div className="w-full flex flex-col gap-gutter-sm">
              {dastIssues.map((iss) => (
                <button
                  key={iss.id}
                  type="button"
                  onClick={() => onSelectIssue(iss)}
                  className="w-full text-left p-gutter-sm rounded bg-obsidian-elevated border border-obsidian-border-strong hover:border-royal-purple transition-colors duration-state-change ease-state-change flex flex-col sm:flex-row sm:items-center sm:justify-between gap-gutter-xs"
                >
                  <div className="flex items-center gap-gutter-sm min-w-0">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-label-sm uppercase shrink-0 ${
                        iss.severity === "CRITICAL"
                          ? "bg-dark-error-container text-dark-on-error-container"
                          : "bg-amber-warning/15 text-amber-warning"
                      }`}
                    >
                      {iss.severity}
                    </span>
                    <span className="font-mono text-mono-sm text-dark-on-surface truncate">{iss.title}</span>
                  </div>
                  <span className="font-mono text-mono-sm text-dark-on-surface-variant shrink-0">{iss.owasp}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* 03 · Code Graph & Blast Radius */}
      <section
        id="sec-graph"
        aria-label="Code Graph and Blast Radius"
        className="w-full p-gutter-lg rounded-md bg-obsidian-surface border border-obsidian-border flex flex-col items-start gap-gutter-md"
      >
        <header className="w-full flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h3 className="font-title text-title-md text-dark-on-surface">03 · Code Graph &amp; Blast Radius</h3>
            <span className="font-mono text-mono-sm px-gutter-sm py-0.5 rounded bg-dark-secondary-container text-dark-on-secondary-container">
              Nodes: {flowGraph?.nodes?.length ?? 0}
            </span>
            {unresolvedCount > 0 && (
              <span className="font-mono text-mono-sm px-gutter-sm py-0.5 rounded bg-obsidian-elevated border border-dashed border-amber-warning text-amber-warning">
                Dashed Unresolved Edges: {unresolvedCount}
              </span>
            )}
          </div>
          <span className="font-mono text-mono-sm text-dark-on-surface-variant">
            acorn AST call-edge map (@xyflow/react)
          </span>
        </header>

        <div className="w-full">
          <FlowGraphErrorBoundary>
            <Suspense
              fallback={
                <div className="h-[460px] rounded-xl border border-obsidian-border bg-obsidian-surface flex items-center justify-center">
                  <span className="font-mono text-mono-sm text-dark-on-surface-variant">
                    Loading code flow graph...
                  </span>
                </div>
              }
            >
              <CodeFlowGraph
                graphData={flowGraph}
                issues={issues}
                selectedNodeId={selectedNodeId}
                onSelectNode={onSelectNode}
                onOpenIssue={onSelectIssue}
                graphContainerRef={graphContainerRef}
              />
            </Suspense>
          </FlowGraphErrorBoundary>
        </div>
      </section>

      {/* 04 · Found Bugs (Logs, Screenshots & Fix Prompts) */}
      <section
        id="sec-bugs"
        aria-label="Found Bugs"
        className="w-full p-gutter-lg rounded-md bg-obsidian-surface border border-obsidian-border flex flex-col items-start gap-gutter-md"
      >
        <header className="w-full flex flex-wrap items-center justify-between gap-gutter-sm">
          <div>
            <h3 className="font-title text-title-md text-dark-on-surface">
              04 · Found Bugs (Logs, Screenshots &amp; Fix Prompts)
            </h3>
            <p className="font-body text-body-sm text-dark-on-surface-variant">
              Filter by severity or evidence tag. Select any finding for reproducible commands, screenshots, and fix prompts.
            </p>
          </div>
        </header>

        <div className="w-full">
          <FindingsTable
            issues={issues}
            selectedId={selectedIssue?.id}
            onSelect={onSelectIssue}
            onViewInGraph={(nodeId) => {
              onViewInGraph(nodeId);
              document.getElementById("sec-graph")?.scrollIntoView({ behavior: "smooth" });
            }}
          />
        </div>

        {/* Inline Active Bug Detail Card (Repro + Screenshots + Copy Fix Prompt) */}
        {activeBug && (
          <div className="w-full p-gutter-md rounded bg-obsidian-elevated border border-obsidian-border-strong flex flex-col items-start gap-gutter-md">
            <div className="w-full flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex flex-wrap items-center gap-gutter-sm min-w-0">
                <span
                  className={`font-mono text-mono-sm px-gutter-sm py-0.5 rounded ${
                    activeBug.severity === "CRITICAL"
                      ? "bg-dark-error-container text-dark-on-error-container"
                      : "bg-amber-warning/15 text-amber-warning"
                  }`}
                >
                  {activeBug.severity} · {activeBug.evidenceType || activeBug.engine}
                </span>
                <span className="font-mono text-mono-md text-dark-on-surface truncate">{activeBug.title}</span>
              </div>

              <button
                type="button"
                onClick={() => handleCopyPrompt(activeBug)}
                className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-royal-purple text-white font-label text-label-md hover:opacity-90 transition-opacity duration-state-change ease-state-change shrink-0"
              >
                <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                  content_copy
                </span>
                <span>{copiedId === activeBug.id ? "Copied Fix Prompt!" : "Copy Fix Prompt"}</span>
              </button>
            </div>

            <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-gutter-md">
              <div className="lg:col-span-7 flex flex-col items-start gap-gutter-xs min-w-0">
                <span className="font-label text-label-sm text-dark-on-surface-variant uppercase tracking-wider">
                  Reproducible Proof
                </span>
                <pre className="w-full p-gutter-sm rounded bg-obsidian-canvas border border-obsidian-border font-mono text-mono-sm text-dark-on-surface whitespace-pre-wrap break-words">
                  {activeBug.reproduce || "No command recorded."}
                  {activeBug.evidence ? `\n→ ${activeBug.evidence}` : ""}
                </pre>
              </div>

              <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                <div className="p-gutter-sm rounded bg-obsidian-canvas border border-crimson-blocker/60 flex flex-col items-start gap-gutter-xs">
                  <span className="font-mono text-mono-sm text-crimson-blocker">Before (Recorded)</span>
                  {activeBug.beforeScreenshot ? (
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxShot({
                          src: activeBug.beforeScreenshot,
                          alt: `${activeBug.title} before`,
                          caption: `Before (Recorded) — ${activeBug.title}`,
                        })
                      }
                      className="w-full text-left cursor-zoom-in rounded border border-obsidian-border hover:border-royal-purple transition-colors overflow-hidden"
                      title="Click to enlarge screenshot"
                    >
                      <img
                        src={activeBug.beforeScreenshot}
                        alt={`${activeBug.title} before`}
                        className="w-full object-cover"
                      />
                    </button>
                  ) : (
                    <span className="font-body text-body-sm text-dark-on-surface-variant">
                      {activeSim?.checkBefore || activeBug.evidence || "Static pattern detected."}
                    </span>
                  )}
                </div>

                <div className="p-gutter-sm rounded bg-obsidian-canvas border border-emerald-gate/60 flex flex-col items-start gap-gutter-xs">
                  <span className="font-mono text-mono-sm text-emerald-gate">After (Verified)</span>
                  {activeSim?.afterScreenshot ? (
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxShot({
                          src: activeSim.afterScreenshot,
                          alt: `${activeBug.title} after`,
                          caption: `After (Verified) — ${activeBug.title}`,
                        })
                      }
                      className="w-full text-left cursor-zoom-in rounded border border-obsidian-border hover:border-royal-purple transition-colors overflow-hidden"
                      title="Click to enlarge screenshot"
                    >
                      <img
                        src={activeSim.afterScreenshot}
                        alt={`${activeBug.title} after`}
                        className="w-full object-cover"
                      />
                    </button>
                  ) : (
                    <span className="font-body text-body-sm text-dark-on-surface-variant">
                      {activeSim?.checkAfter || activeBug.fixCodeSnippet || "Guard / patch applied cleanly."}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Module 5 & Module 6 (2-Column Bottom Grid) */}
      <section
        aria-label="Simulated fix preview and final approval"
        className="w-full grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg items-stretch"
      >
        {/* 05 · Simulated Fix Preview */}
        <article
          id="sec-preview"
          className="h-full p-gutter-lg rounded-md bg-obsidian-surface border border-obsidian-border flex flex-col items-start justify-between gap-gutter-md"
        >
          <div className="w-full flex flex-col items-start gap-gutter-md">
            <header className="w-full flex flex-wrap items-center justify-between gap-gutter-sm">
              <div>
                <h3 className="font-title text-title-md text-dark-on-surface">05 · Simulated Fix Preview</h3>
                <p className="font-body text-body-sm text-dark-on-surface-variant">
                  In-browser route, DOM, and CSS previews showing intended behavior without modifying source files.
                </p>
              </div>
              <span className="font-mono text-mono-sm px-gutter-sm py-0.5 rounded bg-royal-purple text-white shrink-0">
                SIMULATED
              </span>
            </header>

            {previewEntries.length === 0 ? (
              <p className="font-body text-body-sm text-dark-on-surface-variant">
                No simulated previews recorded for this target. Open a finding in live mode to run an in-browser preview.
              </p>
            ) : (
              <div className="w-full flex flex-col gap-gutter-sm">
                {previewEntries.map(([key, sim]) => {
                  const matchedIss =
                    issues.find((i) => i.id === sim.issueId || i.issueType === (sim.issueType || key)) || null;
                  return (
                    <div
                      key={key}
                      className="w-full p-gutter-sm rounded bg-obsidian-elevated border border-obsidian-border-strong flex flex-col gap-gutter-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                        <div className="flex flex-wrap items-center gap-gutter-xs min-w-0">
                          <span className="font-mono text-mono-sm text-dark-on-surface font-semibold">
                            {matchedIss ? matchedIss.title : key}
                          </span>
                          {matchedIss?.target && (
                            <span className="font-mono text-label-sm px-1.5 py-0.5 rounded bg-obsidian-canvas border border-obsidian-border text-dark-on-surface-variant">
                              {matchedIss.target}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-label-sm text-royal-violet shrink-0">Simulated</span>
                      </div>
                      <div className="font-mono text-mono-sm text-crimson-blocker">
                        - {sim.checkBefore}
                      </div>
                      <div className="font-mono text-mono-sm text-emerald-gate">
                        + {sim.checkAfter}
                      </div>
                      {sim.note && (
                        <p className="font-body text-body-sm text-dark-on-surface-variant">{sim.note}</p>
                      )}
                      {(sim.beforeScreenshot || sim.afterScreenshot) && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs pt-gutter-xs">
                          {sim.beforeScreenshot && (
                            <div className="flex flex-col gap-1">
                              <span className="font-mono text-label-sm text-crimson-blocker">Before</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxShot({
                                    src: sim.beforeScreenshot,
                                    alt: `${key} before`,
                                    caption: `Before — ${matchedIss ? matchedIss.title : key}`,
                                  })
                                }
                                className="w-full text-left cursor-zoom-in rounded border border-crimson-blocker/50 hover:border-royal-purple transition-colors overflow-hidden"
                                title="Click to enlarge screenshot"
                              >
                                <img
                                  src={sim.beforeScreenshot}
                                  alt={`${key} before`}
                                  className="w-full"
                                />
                              </button>
                            </div>
                          )}
                          {sim.afterScreenshot && (
                            <div className="flex flex-col gap-1">
                              <span className="font-mono text-label-sm text-royal-violet">
                                After (Simulated Preview)
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxShot({
                                    src: sim.afterScreenshot,
                                    alt: `${key} after simulated`,
                                    caption: `After (Simulated Preview) — ${matchedIss ? matchedIss.title : key}`,
                                  })
                                }
                                className="w-full text-left cursor-zoom-in rounded border border-royal-purple/50 hover:border-royal-violet transition-colors overflow-hidden"
                                title="Click to enlarge screenshot"
                              >
                                <img
                                  src={sim.afterScreenshot}
                                  alt={`${key} after simulated`}
                                  className="w-full"
                                />
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <span className="font-mono text-mono-sm text-royal-violet">0 source files modified</span>
        </article>

        {/* 06 · Final Approval (:4001) */}
        <article
          id="sec-approval"
          className="h-full p-gutter-lg rounded-md bg-obsidian-surface border border-obsidian-border flex flex-col items-start justify-between gap-gutter-md"
        >
          <div className="w-full flex flex-col items-start gap-gutter-md">
            <header className="w-full flex flex-wrap items-center justify-between gap-gutter-sm">
              <div>
                <h3 className="font-title text-title-md text-dark-on-surface">06 · Final Approval (:4001)</h3>
                <p className="font-body text-body-sm text-dark-on-surface-variant">
                  Every template patch is verified on an isolated temp copy through 6 ordered gates before human approval.
                </p>
              </div>
              <span className="font-mono text-mono-sm px-gutter-sm py-0.5 rounded bg-emerald-gate text-on-success shrink-0">
                VERIFIED
              </span>
            </header>

            {verifiedEntries.length > 0 ? (
              <div className="w-full flex flex-col gap-gutter-sm">
                {verifiedEntries.map(([key, ver]) => (
                  <div
                    key={key}
                    className="w-full p-gutter-sm rounded bg-obsidian-elevated border border-emerald-gate/40 flex flex-col gap-gutter-xs"
                  >
                    <div className="flex items-center justify-between gap-gutter-xs">
                      <span className="font-mono text-mono-sm text-dark-on-surface font-semibold">{key}</span>
                      <span className="font-mono text-label-sm text-emerald-gate">
                        {ver.verified ? "6/6 Gates Passed" : "Failed"}
                      </span>
                    </div>
                    <div className="w-full grid grid-cols-2 sm:grid-cols-3 gap-gutter-xs">
                      {ver.gates?.map((g) => (
                        <span
                          key={g.name}
                          className={`font-mono text-mono-sm px-gutter-sm py-gutter-xs rounded bg-obsidian-canvas border ${
                            g.passed
                              ? "border-emerald-gate text-emerald-gate"
                              : "border-crimson-blocker text-crimson-blocker"
                          }`}
                        >
                          {g.passed ? "✓" : "✕"} {g.name}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="font-body text-body-sm text-dark-on-surface-variant">
                Run verification in live mode to inspect temp-copy gate results.
              </p>
            )}

            {badRejected && (
              <div className="w-full p-gutter-sm rounded bg-dark-error-container border border-crimson-blocker flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-mono text-mono-sm text-dark-on-error-container font-semibold">
                    {badRejected.title || 'Rejected Bad Patch ("always return 400")'}
                  </span>
                  <span className="font-mono text-label-sm uppercase text-dark-on-error-container">
                    Failed at gate: {badRejected.gates?.find((g) => !g.passed)?.name || "behavior_preserved"}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-gutter-xs">
                  {badRejected.gates?.map((g) => (
                    <span
                      key={g.name}
                      className={`font-mono text-mono-sm px-gutter-xs py-0.5 rounded bg-obsidian-canvas border ${
                        g.passed
                          ? "border-emerald-gate/60 text-emerald-gate"
                          : "border-crimson-blocker text-crimson-blocker"
                      }`}
                    >
                      {g.passed ? "✓" : "✕"} {g.name}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="w-full flex flex-wrap items-center justify-start gap-gutter-sm">
            <button
              type="button"
              disabled={isDemoMode}
              title={isDemoMode ? "Recorded replay — Approve & Apply runs locally in LIVE mode" : "Open a finding to apply verified patch"}
              onClick={() => {
                if (!isDemoMode && activeBug) onSelectIssue(activeBug);
              }}
              className="inline-flex items-center justify-center px-gutter-md py-gutter-sm rounded bg-emerald-gate text-on-success font-label text-label-md hover:opacity-90 transition-opacity duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isDemoMode ? "Approve & Apply Patch (Recorded)" : "Approve & Apply Patch"}
            </button>
            <button
              type="button"
              disabled={isDemoMode}
              title={isDemoMode ? "Recorded replay — Revert Backup runs locally in LIVE mode" : "Open a finding to revert backup"}
              onClick={() => {
                if (!isDemoMode && activeBug) onSelectIssue(activeBug);
              }}
              className="inline-flex items-center justify-center px-gutter-md py-gutter-sm rounded bg-obsidian-elevated border border-obsidian-border-strong text-dark-on-surface font-label text-label-md hover:border-royal-purple transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Revert Backup
            </button>
          </div>
        </article>
      </section>

      {/* Enlarged Screenshot Lightbox Modal */}
      {lightboxShot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Enlarged screenshot preview"
          onClick={() => setLightboxShot(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-5xl w-full rounded-lg bg-obsidian-surface border border-obsidian-border-strong p-4 flex flex-col gap-3 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-mono-sm text-dark-on-surface truncate">
                {lightboxShot.caption}
              </span>
              <button
                type="button"
                onClick={() => setLightboxShot(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-obsidian-elevated border border-obsidian-border text-label-md text-dark-on-surface hover:border-royal-purple shrink-0"
              >
                <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                  close
                </span>
                <span>Close</span>
              </button>
            </div>
            <div className="w-full flex items-center justify-center bg-obsidian-canvas rounded border border-obsidian-border p-2 overflow-auto max-h-[80vh]">
              <img
                src={lightboxShot.src}
                alt={lightboxShot.alt}
                className="max-w-full max-h-[75vh] object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
