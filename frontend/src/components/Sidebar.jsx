const PROJECT_SECTIONS = [
  { id: "sec-sast", label: "1. SAST Analysis" },
  { id: "sec-dast", label: "2. DAST Analysis" },
  { id: "sec-graph", label: "3. Code Graph & Blast Radius" },
  { id: "sec-bugs", label: "4. Found Bugs (Logs & Shots)" },
  { id: "sec-preview", label: "5. Simulated Fix Preview" },
  { id: "sec-approval", label: "6. Final Approval" },
];

export default function Sidebar({
  open,
  onClose,
  activeView,
  onSelectView,
  onJumpSection,
  isDemoMode,
  demoTarget,
  onSelectDemoTarget,
  auditRun,
  onDownloadPdf,
  pdfExporting,
}) {
  function handleDownloadJson() {
    if (!auditRun) return;
    const blob = new Blob([JSON.stringify(auditRun, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${auditRun.runId || "audit-run"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const coverage = auditRun?.coverage;
  const issueCount = auditRun?.issues?.length ?? 0;

  return (
    <>
      {/* Mobile backdrop */}
      <div
        className={`fixed inset-0 z-30 bg-black/60 transition-opacity duration-300 ease-in-out lg:hidden ${
          open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        id="app-sidebar"
        aria-label="Sidebar navigation"
        aria-hidden={!open}
        className={`fixed inset-y-0 left-0 z-40 shrink-0 overflow-hidden bg-obsidian-rail border-obsidian-border transition-all duration-300 ease-in-out lg:static lg:z-auto ${
          open
            ? "w-64 translate-x-0 opacity-100 pointer-events-auto border-r"
            : "w-64 -translate-x-full opacity-0 pointer-events-none lg:translate-x-0 lg:w-0 border-r-0"
        }`}
      >
        <div className="w-64 h-full overflow-y-auto p-gutter-md flex flex-col justify-between gap-gutter-md">
          <div className="flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between lg:hidden">
              <span className="font-label text-label-sm text-dark-on-surface-variant uppercase tracking-wider">
                Navigation
              </span>
              <button
                type="button"
                tabIndex={open ? 0 : -1}
                onClick={onClose}
                className="px-gutter-sm py-gutter-xs rounded bg-obsidian-elevated border border-obsidian-border text-body-sm text-dark-on-surface-variant hover:text-dark-on-surface"
                aria-label="Close sidebar"
              >
                Close
              </button>
            </div>

            {/* Views */}
            <nav aria-label="Primary views" className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-dark-on-surface-variant uppercase tracking-wider px-gutter-xs">
                Views
              </span>
              <button
                type="button"
                tabIndex={open ? 0 : -1}
                onClick={() => {
                  onSelectView("main");
                  if (window.innerWidth < 1024) onClose();
                }}
                className={`flex items-center justify-between gap-gutter-sm px-gutter-sm py-gutter-sm rounded font-label text-label-md transition-colors duration-state-change ease-state-change ${
                  activeView === "main"
                    ? "bg-obsidian-elevated border border-royal-purple text-dark-on-surface"
                    : "border border-transparent text-dark-on-surface-variant hover:bg-obsidian-surface hover:text-dark-on-surface"
                }`}
              >
                <span className="flex items-center gap-gutter-sm">
                  <span
                    className={`material-symbols-outlined text-title-md ${
                      activeView === "main" ? "text-royal-violet" : ""
                    }`}
                    aria-hidden="true"
                  >
                    dashboard
                  </span>
                  <span>Main Dashboard</span>
                </span>
              </button>

              <button
                type="button"
                tabIndex={open ? 0 : -1}
                onClick={() => {
                  onSelectView("project");
                  if (window.innerWidth < 1024) onClose();
                }}
                className={`flex items-center justify-between gap-gutter-sm px-gutter-sm py-gutter-sm rounded font-label text-label-md transition-colors duration-state-change ease-state-change ${
                  activeView === "project"
                    ? "bg-obsidian-elevated border border-royal-purple text-dark-on-surface"
                    : "border border-transparent text-dark-on-surface-variant hover:bg-obsidian-surface hover:text-dark-on-surface"
                }`}
              >
                <span className="flex items-center gap-gutter-sm">
                  <span
                    className={`material-symbols-outlined text-title-md ${
                      activeView === "project" ? "text-royal-violet" : ""
                    }`}
                    aria-hidden="true"
                  >
                    fact_check
                  </span>
                  <span>Project Dashboard</span>
                </span>
                <span
                  role="status"
                  className="inline-flex items-center justify-center px-gutter-sm py-0.5 rounded-full bg-dark-surface-container-highest text-dark-on-surface font-label text-label-sm tabular-nums"
                >
                  {issueCount}
                </span>
              </button>
            </nav>

            {/* Project Sections */}
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-dark-on-surface-variant uppercase tracking-wider px-gutter-xs">
                Project Sections
              </span>
              <div className="flex flex-col gap-gutter-xs">
                {PROJECT_SECTIONS.map((sec) => (
                  <button
                    key={sec.id}
                    type="button"
                    tabIndex={open ? 0 : -1}
                    onClick={() => {
                      onJumpSection(sec.id);
                      if (window.innerWidth < 1024) onClose();
                    }}
                    className="text-left rounded px-gutter-sm py-1 font-body text-body-sm text-dark-on-surface-variant hover:bg-obsidian-surface hover:text-dark-on-surface transition-colors duration-state-change ease-state-change"
                  >
                    {sec.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Demo Target Switcher */}
            {isDemoMode && (
              <div className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-dark-on-surface-variant uppercase tracking-wider px-gutter-xs">
                  Demo Target
                </span>
                <button
                  type="button"
                  tabIndex={open ? 0 : -1}
                  onClick={() => onSelectDemoTarget("sample")}
                  className={`text-left px-gutter-sm py-gutter-xs rounded font-body text-body-sm transition-colors duration-state-change ease-state-change ${
                    demoTarget === "sample"
                      ? "bg-obsidian-surface border border-royal-purple text-dark-on-surface"
                      : "border border-transparent text-dark-on-surface-variant hover:bg-obsidian-surface hover:text-dark-on-surface"
                  }`}
                >
                  Sample app (demo-app)
                </button>
                <button
                  type="button"
                  tabIndex={open ? 0 : -1}
                  onClick={() => onSelectDemoTarget("mock-repo")}
                  className={`text-left px-gutter-sm py-gutter-xs rounded font-body text-body-sm transition-colors duration-state-change ease-state-change ${
                    demoTarget === "mock-repo"
                      ? "bg-obsidian-surface border border-royal-purple text-dark-on-surface"
                      : "border border-transparent text-dark-on-surface-variant hover:bg-obsidian-surface hover:text-dark-on-surface"
                  }`}
                >
                  Flawed repo (b7kch/HermitQA-flawed_repo)
                </button>
              </div>
            )}

            {/* Coverage Summary */}
            {coverage && (
              <div className="p-gutter-sm rounded bg-obsidian-surface border border-obsidian-border flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-dark-on-surface-variant uppercase tracking-wider">
                  Coverage Summary
                </span>
                <div className="flex items-center justify-between text-body-sm">
                  <span className="font-body text-body-sm text-dark-on-surface-variant">Checks run</span>
                  <span className="font-mono text-mono-sm text-dark-on-surface tabular-nums">
                    {coverage.checksRun ?? 0}
                  </span>
                </div>
                <div className="flex items-center justify-between text-body-sm">
                  <span className="font-body text-body-sm text-dark-on-surface-variant">Checks skipped</span>
                  <span className="font-mono text-mono-sm text-dark-on-surface tabular-nums">
                    {coverage.checksSkipped ?? 0}
                  </span>
                </div>
                <div className="flex items-center justify-between text-body-sm">
                  <span className="font-body text-body-sm text-dark-on-surface-variant">Files scanned</span>
                  <span className="font-mono text-mono-sm text-dark-on-surface tabular-nums">
                    {coverage.filesScanned ?? 0}
                  </span>
                </div>
                {coverage.notChecked?.length > 0 && (
                  <p className="font-body text-body-sm text-dark-on-surface-variant pt-gutter-xs border-t border-obsidian-border">
                    Not checked: {coverage.notChecked.join(", ")}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Bottom Export & Repo Links */}
          <div className="pt-gutter-sm border-t border-obsidian-border flex flex-col gap-gutter-xs">
            <a
              href="https://github.com/b7kch/HermitQA-flawed_repo"
              target="_blank"
              rel="noopener noreferrer"
              tabIndex={open ? 0 : -1}
              className="inline-flex items-center justify-between px-gutter-sm py-gutter-xs text-royal-violet hover:text-dark-on-surface font-body text-body-sm"
            >
              <span>Benchmark repo on GitHub</span>
              <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                open_in_new
              </span>
            </a>
            <button
              type="button"
              tabIndex={open ? 0 : -1}
              disabled={!auditRun || pdfExporting}
              onClick={onDownloadPdf}
              className="inline-flex items-center justify-center gap-gutter-xs px-gutter-sm py-gutter-sm rounded bg-royal-purple/15 border border-royal-purple/50 text-royal-violet font-label text-label-md hover:bg-royal-purple/25 transition-colors duration-state-change ease-state-change disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                picture_as_pdf
              </span>
              <span>{pdfExporting ? "Exporting PDF..." : "Download PDF Report"}</span>
            </button>
            <button
              type="button"
              tabIndex={open ? 0 : -1}
              disabled={!auditRun}
              onClick={handleDownloadJson}
              className="inline-flex items-center justify-center gap-gutter-xs px-gutter-sm py-gutter-sm rounded bg-obsidian-elevated border border-obsidian-border text-dark-on-surface font-label text-label-md hover:border-obsidian-border-strong transition-colors duration-state-change ease-state-change disabled:opacity-50"
            >
              Download AuditRun JSON
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
