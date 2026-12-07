const PROJECT_SECTIONS = [
  { id: "sec-sast", label: "1. SAST Analysis" },
  { id: "sec-dast", label: "2. DAST Analysis" },
  { id: "sec-graph", label: "3. Code Graph & Blast Radius" },
  { id: "sec-bugs", label: "4. Found Bugs (Logs & Screenshots)" },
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
        aria-label="Sidebar navigation"
        aria-hidden={!open}
        className={`fixed inset-y-0 left-0 z-40 shrink-0 overflow-hidden transition-all duration-300 ease-in-out lg:static lg:z-auto ${
          open
            ? "w-64 translate-x-0 opacity-100 pointer-events-auto"
            : "w-64 -translate-x-full opacity-0 pointer-events-none lg:translate-x-0 lg:w-0"
        }`}
        style={{
          backgroundColor: "#111115",
          borderRight: open ? "1px solid #27272A" : "0px solid transparent",
        }}
      >
        <div className="w-64 h-full overflow-y-auto p-4 flex flex-col gap-5">
          <div className="flex items-center justify-between lg:hidden">
            <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-3)" }}>
              Navigation
            </span>
            <button
              type="button"
              tabIndex={open ? 0 : -1}
              onClick={onClose}
              className="btn-ghost px-2 py-1 text-xs"
              aria-label="Close sidebar"
            >
              Close
            </button>
          </div>

          {/* Views */}
          <div className="flex flex-col gap-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider px-2" style={{ color: "var(--text-3)" }}>
              Views
            </div>
            <NavButton
              tabIndex={open ? 0 : -1}
              active={activeView === "main"}
              onClick={() => {
                onSelectView("main");
                if (window.innerWidth < 1024) onClose();
              }}
              label="Main Dashboard"
            />
            <NavButton
              tabIndex={open ? 0 : -1}
              active={activeView === "project"}
              onClick={() => {
                onSelectView("project");
                if (window.innerWidth < 1024) onClose();
              }}
              label="Project Dashboard"
            />
          </div>

          {/* 6 Project Sections */}
          <div className="flex flex-col gap-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider px-2 mb-0.5" style={{ color: "var(--text-3)" }}>
              Project Sections
            </div>
            {PROJECT_SECTIONS.map((sec) => (
              <button
                key={sec.id}
                type="button"
                tabIndex={open ? 0 : -1}
                onClick={() => {
                  onJumpSection(sec.id);
                  if (window.innerWidth < 1024) onClose();
                }}
                className="text-left rounded-lg px-2.5 py-1.5 text-xs transition-colors hover:bg-white/5"
                style={{ color: "var(--text-2)" }}
              >
                {sec.label}
              </button>
            ))}
          </div>

          {/* Demo Target Switcher */}
          {isDemoMode && (
            <div className="flex flex-col gap-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider px-2" style={{ color: "var(--text-3)" }}>
                Demo Target
              </div>
              <NavButton
                tabIndex={open ? 0 : -1}
                active={demoTarget === "sample"}
                onClick={() => onSelectDemoTarget("sample")}
                label="Sample app (demo-app)"
              />
              <NavButton
                tabIndex={open ? 0 : -1}
                active={demoTarget === "mock-repo"}
                onClick={() => onSelectDemoTarget("mock-repo")}
                label="Flawed repo (GitHub clone)"
              />
            </div>
          )}

          {/* Coverage Summary */}
          {coverage && (
            <div
              className="rounded-xl p-3 flex flex-col gap-1.5 text-xs"
              style={{
                backgroundColor: "#09090B",
                border: "1px solid #27272A",
              }}
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-3)" }}>
                Coverage Summary
              </div>
              <div className="flex justify-between" style={{ color: "var(--text-2)" }}>
                <span>Checks run</span>
                <span className="font-mono">{coverage.checksRun ?? 0}</span>
              </div>
              <div className="flex justify-between" style={{ color: "var(--text-2)" }}>
                <span>Checks skipped</span>
                <span className="font-mono">{coverage.checksSkipped ?? 0}</span>
              </div>
              <div className="flex justify-between" style={{ color: "var(--text-2)" }}>
                <span>Files scanned</span>
                <span className="font-mono">{coverage.filesScanned ?? 0}</span>
              </div>
              {coverage.notChecked?.length > 0 && (
                <div className="pt-1 border-t text-[11px]" style={{ borderColor: "#27272A", color: "var(--text-3)" }}>
                  Not checked: {coverage.notChecked.join(", ")}
                </div>
              )}
            </div>
          )}

          {/* Links & Export */}
          <div className="mt-auto flex flex-col gap-2 pt-2 border-t" style={{ borderColor: "#27272A" }}>
            <a
              href="https://github.com/b7kch/HermitQA-flawed_repo"
              target="_blank"
              rel="noreferrer"
              tabIndex={open ? 0 : -1}
              className="rounded-lg px-2.5 py-1.5 text-xs underline"
              style={{ color: "var(--v-300)" }}
            >
              Benchmark repo on GitHub ↗
            </a>
            <button
              type="button"
              tabIndex={open ? 0 : -1}
              disabled={!auditRun}
              onClick={handleDownloadJson}
              className="btn-ghost w-full px-3 py-1.5 text-xs font-medium text-left disabled:opacity-50"
            >
              Download AuditRun JSON
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

function NavButton({ active, onClick, label, tabIndex = 0 }) {
  return (
    <button
      type="button"
      tabIndex={tabIndex}
      onClick={onClick}
      className="w-full text-left rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors"
      style={{
        backgroundColor: active ? "var(--bg-2)" : "transparent",
        border: active ? "1px solid var(--v-400)" : "1px solid transparent",
        color: active ? "var(--text-1)" : "var(--text-2)",
      }}
    >
      {label}
    </button>
  );
}
