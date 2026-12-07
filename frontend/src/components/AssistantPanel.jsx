export default function AssistantPanel({
  auditRun,
  explainMode,
  onChangeExplainMode,
  onOpenIssueById,
}) {
  if (!auditRun) return null;

  const topRec = auditRun.recommendedOrder?.[0] || null;
  const skippedChecks = auditRun.plan?.skipped || [];
  const stackLabel = auditRun.context?.stack ? `${auditRun.context.stack} app` : "project";

  return (
    <section
      aria-label="HermitQA Assistant"
      className="card p-4 sm:p-5 flex flex-col gap-3 text-left"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <span
            className="rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
            style={{
              color: "var(--v-300)",
              backgroundColor: "var(--bg-2)",
              border: "1px solid rgba(208, 120, 248, 0.35)",
            }}
          >
            Assistant
          </span>
          <span className="text-xs font-mono" style={{ color: "var(--text-3)" }}>
            Context: {stackLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5" role="group" aria-label="Explanation mode">
          <button
            type="button"
            onClick={() => onChangeExplainMode("beginner")}
            className="rounded-lg px-2.5 py-1 text-xs font-medium transition-colors"
            style={{
              backgroundColor: explainMode === "beginner" ? "var(--bg-2)" : "var(--bg-0)",
              border:
                explainMode === "beginner"
                  ? "1px solid var(--v-400)"
                  : "1px solid rgba(208, 120, 248, 0.18)",
              color: explainMode === "beginner" ? "var(--text-1)" : "var(--text-2)",
            }}
          >
            Beginner
          </button>
          <button
            type="button"
            onClick={() => onChangeExplainMode("developer")}
            className="rounded-lg px-2.5 py-1 text-xs font-medium transition-colors"
            style={{
              backgroundColor: explainMode === "developer" ? "var(--bg-2)" : "var(--bg-0)",
              border:
                explainMode === "developer"
                  ? "1px solid var(--v-400)"
                  : "1px solid rgba(208, 120, 248, 0.18)",
              color: explainMode === "developer" ? "var(--text-1)" : "var(--text-2)",
            }}
          >
            Developer
          </button>
        </div>
      </div>

      {topRec ? (
        <div
          className="rounded-xl p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
          style={{
            backgroundColor: "var(--bg-0)",
            border: "1px solid rgba(208, 120, 248, 0.25)",
          }}
        >
          <p className="text-xs sm:text-sm" style={{ color: "var(--text-1)" }}>
            <strong style={{ color: "var(--v-300)" }}>Fix this first:</strong> {topRec.title}{" "}
            <span style={{ color: "var(--text-2)" }}>because {topRec.reason}.</span>
          </p>
          {onOpenIssueById && (
            <button
              type="button"
              onClick={() => onOpenIssueById(topRec.issueId)}
              className="btn-ghost px-3 py-1.5 text-xs font-medium shrink-0 self-start sm:self-auto"
            >
              Inspect finding →
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs sm:text-sm" style={{ color: "var(--ok)" }}>
          No prioritized blockers — all active checks passed for this target.
        </p>
      )}

      {skippedChecks.length > 0 && (
        <div className="flex flex-col gap-1 text-xs" style={{ color: "var(--text-2)" }}>
          {skippedChecks.map((s) => (
            <div key={s.check}>
              <strong style={{ color: "var(--high)" }}>Skipped:</strong> {s.check} because {s.reason}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
