import { useState } from "react";

const SEVERITY_ORDER = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };

const SEVERITY_STYLES = {
  CRITICAL: {
    color: "var(--status-critical)",
    bg: "var(--status-critical-bg)",
  },
  HIGH: {
    color: "var(--status-high)",
    bg: "var(--status-high-bg)",
  },
  MEDIUM: {
    color: "var(--status-medium)",
    bg: "var(--status-medium-bg)",
  },
};

function EvidenceBadge({ evidenceType }) {
  const isVerified = evidenceType === "VERIFIED_RUNTIME";
  return (
    <span
      className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap"
      style={{
        color: isVerified ? "var(--status-verified)" : "var(--status-medium)",
        backgroundColor: isVerified ? "var(--status-verified-bg)" : "var(--status-medium-bg)",
      }}
    >
      {isVerified ? "Verified" : "Pattern match"}
    </span>
  );
}

export default function FindingsTable({ issues, selectedId, onSelect, onViewInGraph }) {
  const [showMedium, setShowMedium] = useState(false);

  const sorted = [...(issues || [])].sort(
    (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)
  );
  const primaryIssues = sorted.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH");
  const mediumIssues = sorted.filter((i) => i.severity === "MEDIUM");
  const visibleIssues = showMedium ? [...primaryIssues, ...mediumIssues] : primaryIssues;

  if (!issues || issues.length === 0) {
    return (
      <section
        className="rounded-xl p-6 text-center"
        style={{
          backgroundColor: "var(--bg-card)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <p className="text-sm font-semibold" style={{ color: "var(--status-verified)" }}>
          No blockers detected in this run.
        </p>
        <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)" }}>
          All SAST and DAST checks passed for the recorded target.
        </p>
      </section>
    );
  }

  return (
    <section aria-label="Audit findings" className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-sm font-semibold tracking-wide uppercase" style={{ color: "var(--text-secondary)" }}>
          Findings ({issues.length})
        </h2>
        <span className="text-xs" style={{ color: "var(--text-muted)" }}>
          Click a row for evidence &amp; fix prompt
        </span>
      </div>

      <div className="flex flex-col gap-2">
        {visibleIssues.map((issue) => {
          const sev = SEVERITY_STYLES[issue.severity] || SEVERITY_STYLES.MEDIUM;
          const isSelected = selectedId === issue.id;
          return (
            <button
              key={issue.id}
              type="button"
              onClick={() => onSelect(issue)}
              className="w-full text-left rounded-xl px-3.5 py-3 transition-colors focus:outline-none"
              style={{
                backgroundColor: isSelected ? "var(--bg-elevated)" : "var(--bg-card)",
                border: isSelected
                  ? "1px solid var(--border-purple)"
                  : "1px solid var(--border-subtle)",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = "var(--border-purple)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = isSelected
                  ? "var(--border-purple)"
                  : "var(--border-subtle)";
              }}
            >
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
                    style={{ color: "var(--text-primary)" }}
                    title={issue.title}
                  >
                    {issue.title}
                  </span>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                  <span
                    className="text-xs font-mono truncate max-w-[160px]"
                    style={{ color: "var(--text-muted)" }}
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
                      style={{ color: "var(--accent-purple)" }}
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

      {mediumIssues.length > 0 && (
        <button
          type="button"
          onClick={() => setShowMedium((v) => !v)}
          className="self-start mt-1 rounded-lg px-3 py-1.5 text-xs font-medium"
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-secondary)",
          }}
        >
          {showMedium
            ? `Hide Medium findings (${mediumIssues.length})`
            : `Show ${mediumIssues.length} Medium finding${mediumIssues.length === 1 ? "" : "s"}`}
        </button>
      )}
    </section>
  );
}
