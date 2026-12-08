import { useCallback, useMemo, useState } from "react";

const SEVERITY_ORDER = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };

const SEVERITY_STYLES = {
  CRITICAL: { color: "var(--crit)", bg: "var(--crit-bg)" },
  HIGH: { color: "var(--high)", bg: "var(--high-bg)" },
  MEDIUM: { color: "var(--med)", bg: "var(--med-bg)" },
};

function EvidenceBadge({ evidenceType }) {
  const isVerified = evidenceType === "VERIFIED_RUNTIME";
  return (
    <span
      className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap"
      style={{
        color: isVerified ? "var(--ok)" : "var(--med)",
        border: `1px solid ${isVerified ? "rgba(52, 211, 153, 0.45)" : "rgba(245, 197, 66, 0.45)"}`,
        backgroundColor: isVerified ? "var(--ok-bg)" : "var(--med-bg)",
      }}
    >
      {isVerified ? "Verified" : "Pattern match"}
    </span>
  );
}

export default function FindingsTable({ issues, selectedId, onSelect, onViewInGraph }) {
  const [showMedium, setShowMedium] = useState(false);
  const [sevFilter, setSevFilter] = useState("ALL");
  const [evFilter, setEvFilter] = useState("ALL");

  const filtered = useMemo(() => {
    return (issues || []).filter((i) => {
      if (sevFilter !== "ALL" && i.severity !== sevFilter) return false;
      if (evFilter === "VERIFIED" && i.evidenceType !== "VERIFIED_RUNTIME") return false;
      if (evFilter === "PATTERN" && i.evidenceType !== "PATTERN_MATCH") return false;
      return true;
    });
  }, [issues, sevFilter, evFilter]);

  const { mediumIssues, visibleIssues } = useMemo(() => {
    const sorted = [...filtered].sort(
      (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)
    );
    const primary = sorted.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH");
    const medium = sorted.filter((i) => i.severity === "MEDIUM");
    const visible = sevFilter === "MEDIUM" || showMedium ? [...primary, ...medium] : primary;
    return { primaryIssues: primary, mediumIssues: medium, visibleIssues: visible };
  }, [filtered, sevFilter, showMedium]);

  const handleSevFilter = useCallback((id) => setSevFilter(id), []);
  const handleEvFilter = useCallback((id) => setEvFilter(id), []);

  if (!issues || issues.length === 0) {
    return (
      <section className="card p-6 text-center">
        <p className="text-sm font-semibold" style={{ color: "var(--ok)" }}>
          No blockers detected in this run.
        </p>
        <p className="mt-1 text-xs" style={{ color: "var(--text-2)" }}>
          All SAST and DAST checks passed for the recorded target.
        </p>
      </section>
    );
  }

  return (
    <section aria-label="Audit findings" className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-sm font-semibold tracking-wide uppercase" style={{ color: "var(--text-2)" }}>
          Findings ({filtered.length})
        </h2>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "ALL", label: "All" },
            { id: "CRITICAL", label: "Critical" },
            { id: "HIGH", label: "High" },
            { id: "MEDIUM", label: "Medium" },
          ].map((f) => (
            <FilterChip
              key={f.id}
              active={sevFilter === f.id}
              onClick={() => handleSevFilter(f.id)}
              label={f.label}
            />
          ))}
          <span className="mx-1 text-xs" style={{ color: "var(--text-3)" }} aria-hidden="true">
            |
          </span>
          {[
            { id: "ALL", label: "Any evidence" },
            { id: "VERIFIED", label: "Verified" },
            { id: "PATTERN", label: "Pattern match" },
          ].map((f) => (
            <FilterChip
              key={f.id}
              active={evFilter === f.id}
              onClick={() => handleEvFilter(f.id)}
              label={f.label}
            />
          ))}
        </div>
      </div>

      {visibleIssues.length === 0 ? (
        <div className="card p-5 text-center text-xs sm:text-sm" style={{ color: "var(--text-2)" }}>
          No findings match the active filter.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {visibleIssues.map((issue) => {
            const sev = SEVERITY_STYLES[issue.severity] || SEVERITY_STYLES.MEDIUM;
            const isSelected = selectedId === issue.id;
            return (
              <button
                key={issue.id}
                type="button"
                onClick={() => onSelect(issue)}
                className="relative w-full text-left rounded-xl px-3.5 py-3 transition-colors"
                style={{
                  backgroundColor: isSelected ? "var(--bg-2)" : "var(--bg-1)",
                  border: isSelected
                    ? "1px solid rgba(208, 120, 248, 0.55)"
                    : "1px solid rgba(208, 120, 248, 0.16)",
                }}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-0.5 rounded-r"
                    style={{ background: "var(--grad-brand)" }}
                  />
                )}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="inline-flex shrink-0 items-center rounded px-2 py-0.5 text-[11px] font-bold uppercase"
                      style={{ color: sev.color, backgroundColor: sev.bg }}
                    >
                      {issue.severity}
                    </span>
                    <span
                      className="text-sm font-medium truncate"
                      style={{ color: "var(--text-1)" }}
                      title={issue.title}
                    >
                      {issue.title}
                    </span>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                    <span
                      className="text-xs font-mono truncate max-w-[160px]"
                      style={{ color: "var(--text-3)" }}
                      title={issue.target}
                    >
                      {issue.target}
                    </span>
                    {issue.graphNodeId && onViewInGraph && (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation();
                          onViewInGraph(issue.graphNodeId);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            e.stopPropagation();
                            onViewInGraph(issue.graphNodeId);
                          }
                        }}
                        className="text-[11px] font-medium underline cursor-pointer whitespace-nowrap"
                        style={{ color: "var(--v-300)" }}
                      >
                        View in graph
                      </span>
                    )}
                    <EvidenceBadge evidenceType={issue.evidenceType} />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {sevFilter !== "MEDIUM" && mediumIssues.length > 0 && (
        <button
          type="button"
          onClick={() => setShowMedium((v) => !v)}
          className="btn-ghost self-start mt-1 px-3 py-1.5 text-xs font-medium"
          style={{ color: "var(--text-2)" }}
        >
          {showMedium
            ? `Hide Medium findings (${mediumIssues.length})`
            : `Show ${mediumIssues.length} Medium finding${mediumIssues.length === 1 ? "" : "s"}`}
        </button>
      )}
    </section>
  );
}

function FilterChip({ active, onClick, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg px-2.5 py-1 text-xs font-medium transition-colors"
      style={{
        backgroundColor: active ? "var(--bg-2)" : "var(--bg-1)",
        border: active
          ? "1px solid var(--v-400)"
          : "1px solid rgba(208, 120, 248, 0.18)",
        color: active ? "var(--text-1)" : "var(--text-2)",
      }}
    >
      {label}
    </button>
  );
}
