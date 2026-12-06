const GATE_STYLES = {
  "DO NOT SHIP": {
    color: "var(--status-critical)",
    bg: "var(--status-critical-bg)",
    border: "rgba(239, 68, 68, 0.35)",
  },
  "REVIEW NEEDED": {
    color: "var(--status-high)",
    bg: "var(--status-high-bg)",
    border: "rgba(245, 158, 11, 0.35)",
  },
  "NO BLOCKERS DETECTED": {
    color: "var(--status-verified)",
    bg: "var(--status-verified-bg)",
    border: "rgba(16, 185, 129, 0.35)",
  },
};

export default function VerdictHeader({ auditRun, activeMode }) {
  if (!auditRun) return null;

  const { releaseGate, summary, coverage, targetUrl, timestamp } = auditRun;
  const gateStyle = GATE_STYLES[releaseGate] || GATE_STYLES["REVIEW NEEDED"];
  const formattedTime = timestamp ? new Date(timestamp).toLocaleString() : "";

  return (
    <section
      aria-label="Audit verdict"
      className="rounded-xl p-4 sm:p-6"
      style={{
        backgroundColor: "var(--bg-card)",
        border: "1px solid var(--border-subtle)",
      }}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="inline-flex items-center rounded-md px-3 py-1 text-xs font-bold tracking-wider uppercase"
              style={{
                color: gateStyle.color,
                backgroundColor: gateStyle.bg,
                border: `1px solid ${gateStyle.border}`,
              }}
            >
              {releaseGate}
            </span>
            <span className="text-xs font-mono break-all" style={{ color: "var(--text-muted)" }}>
              {targetUrl}
            </span>
          </div>

          <p className="text-xs sm:text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            Coverage: {coverage?.appBooted ? "App booted" : "Static only"} ·{" "}
            {coverage?.filesScanned ?? 0} files scanned · {coverage?.checksRun ?? 0} checks run ·{" "}
            {coverage?.endpointsProbed ?? 0} endpoints probed
            {coverage?.notChecked?.length
              ? ` · Not checked: ${coverage.notChecked.join(", ")}`
              : ""}
          </p>

          {activeMode === "fixed" && (
            <p className="text-xs font-medium" style={{ color: "var(--accent-purple-glow)" }}>
              This is the same audit run against demo-app-fixed.
            </p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 sm:gap-3 shrink-0">
          <CountCard
            label="Critical"
            count={summary?.critical ?? 0}
            color="var(--status-critical)"
            bg="var(--status-critical-bg)"
          />
          <CountCard
            label="High"
            count={summary?.high ?? 0}
            color="var(--status-high)"
            bg="var(--status-high-bg)"
          />
          <CountCard
            label="Medium"
            count={summary?.medium ?? 0}
            color="var(--status-medium)"
            bg="var(--status-medium-bg)"
          />
        </div>
      </div>

      {formattedTime && (
        <div
          className="mt-4 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            borderTop: "1px solid var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          <span>Run ID: {auditRun.runId}</span>
          <span>Recorded: {formattedTime}</span>
        </div>
      )}
    </section>
  );
}

function CountCard({ label, count, color, bg }) {
  return (
    <div
      className="rounded-lg px-3 py-2 text-center"
      style={{
        backgroundColor: "var(--bg-canvas)",
        border: "1px solid var(--border-subtle)",
      }}
    >
      <div
        className="text-lg sm:text-xl font-bold tabular-nums"
        style={{ color: count > 0 ? color : "var(--text-secondary)" }}
      >
        {count}
      </div>
      <div
        className="mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
        style={{
          color: count > 0 ? color : "var(--text-muted)",
          backgroundColor: count > 0 ? bg : "transparent",
        }}
      >
        {label}
      </div>
    </div>
  );
}
