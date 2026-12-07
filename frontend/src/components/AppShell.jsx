import Sidebar from "./Sidebar";

export default function AppShell({
  sidebarOpen,
  onToggleSidebar,
  onCloseSidebar,
  activeView,
  onSelectView,
  onJumpSection,
  isDemoMode,
  demoTarget,
  onSelectDemoTarget,
  auditRun,
  activeTargetLabel,
  onDownloadPdf,
  pdfExporting,
  children,
}) {
  return (
    <div className="min-h-screen w-full flex flex-col bg-obsidian-canvas text-dark-on-background font-body antialiased">
      {/* Persistent Top Header Bar */}
      <header className="w-full px-gutter-md py-gutter-sm bg-obsidian-rail border-b border-obsidian-border flex flex-wrap items-center justify-start gap-gutter-md">
        <div className="flex items-center gap-gutter-md min-w-0">
          <button
            id="sidebar-toggle-btn"
            type="button"
            onClick={onToggleSidebar}
            aria-label="Toggle navigation sidebar"
            aria-expanded={sidebarOpen}
            className="inline-flex items-center justify-center p-gutter-sm rounded bg-obsidian-elevated border border-obsidian-border text-dark-on-surface-variant hover:text-dark-on-surface hover:border-obsidian-border-strong transition-colors duration-state-change ease-state-change shrink-0"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              menu
            </span>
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
        </div>

        <div className="ml-auto flex items-center gap-gutter-sm shrink-0">
          <span className="hidden md:inline-flex items-center rounded px-gutter-md py-gutter-xs bg-obsidian-elevated border border-obsidian-border text-dark-on-surface font-mono text-mono-sm">
            {activeTargetLabel}
          </span>
          <span
            role="status"
            className={`inline-flex items-center rounded px-gutter-sm py-gutter-xs font-label text-label-md uppercase tracking-wider ${
              isDemoMode
                ? "bg-royal-purple/15 text-royal-violet border border-royal-purple/40"
                : "bg-emerald-gate/15 text-emerald-gate border border-emerald-gate/40"
            }`}
          >
            {isDemoMode ? "DEMO MODE · RECORDED REPLAY" : "LIVE MODE · LOCAL ENGINE"}
          </span>
        </div>
      </header>

      {/* Body: Hideable Left Sidebar + Main Canvas */}
      <div className="flex flex-1 min-h-0 w-full relative">
        <Sidebar
          open={sidebarOpen}
          onClose={onCloseSidebar}
          activeView={activeView}
          onSelectView={onSelectView}
          onJumpSection={onJumpSection}
          isDemoMode={isDemoMode}
          demoTarget={demoTarget}
          onSelectDemoTarget={onSelectDemoTarget}
          auditRun={auditRun}
          onDownloadPdf={onDownloadPdf}
          pdfExporting={pdfExporting}
        />

        <main className="flex-1 min-w-0 w-full px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg text-left">
          {children}
        </main>
      </div>
    </div>
  );
}
