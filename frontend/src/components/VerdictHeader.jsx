const GATE_STYLES = {
  "DO NOT SHIP": {
    color: "var(--crit)",
    bg: "var(--crit-bg)",
    border: "rgba(255, 77, 109, 0.4)",
  },
  "REVIEW NEEDED": {
    color: "var(--med)",
    bg: "var(--med-bg)",
    border: "rgba(245, 197, 66, 0.4)",
  },
  "NO BLOCKERS DETECTED": {
    color: "var(--ok)",
    bg: "var(--ok-bg)",
    border: "rgba(52, 211, 153, 0.4)",
  },
};

function formatRepoLabel(repoUrl) {
  if (!repoUrl) return "";
  const gh = repoUrl.match(/^https?:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/i);
  if (gh) return gh[1];
  const parts = repoUrl.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || repoUrl;
}

export default function VerdictHeader({ auditRun, activeMode }) {
  if (!auditRun) return null;

  const { releaseGate, summary, coverage, targetUrl, timestamp, repo } = auditRun;
  const gateStyle = GATE_STYLES[releaseGate] || GATE_STYLES["REVIEW NEEDED"];
  const formattedTime = timestamp ? new Date(timestamp).toLocaleString() : "";
  const repoLabel = repo ? formatRepoLabel(repo.url) : "";
  const shortCommit = repo?.commit ? repo.commit.slice(0, 7) : "";

  return (
    <section aria-label="Audit verdict" className="card p-4 sm:p-6">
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
            <span className="text-xs font-mono break-all" style={{ color: "var(--text-3)" }}>
              {targetUrl}
            </span>
            {repo && (
              <span
                className="inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-mono"
                style={{
                  color: "var(--v-300)",
                  backgroundColor: "var(--bg-0)",
                  border: "1px solid rgba(208, 120, 248, 0.35)",
                }}
              >
                {repoLabel}
                {shortCommit ? ` @ ${shortCommit}` : ""}
              </span>
            )}
          </div>

          <p className="text-xs sm:text-sm leading-relaxed" style={{ color: "var(--text-2)" }}>
            Coverage: {coverage?.appBooted ? "App booted" : "Static only"} ·{" "}
            {coverage?.filesScanned ?? 0} files scanned · {coverage?.checksRun ?? 0} checks run ·{" "}
            {coverage?.endpointsProbed ?? 0} endpoints probed
            {coverage?.notChecked?.length
              ? ` · Not checked: ${coverage.notChecked.join(", ")}`
              : ""}
          </p>

          {activeMode === "fixed" && (
            <p className="text-xs font-medium" style={{ color: "var(--ok)" }}>
              This is the same audit run against demo-app-fixed.
            </p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 sm:gap-3 shrink-0">
          <CountCard
            label="Critical"
            count={summary?.critical ?? 0}
            color="var(--crit)"
            bg="var(--crit-bg)"
          />
          <CountCard
            label="High"
            count={summary?.high ?? 0}
            color="var(--high)"
            bg="var(--high-bg)"
          />
          <CountCard
            label="Medium"
            count={summary?.medium ?? 0}
            color="var(--med)"
            bg="var(--med-bg)"
          />
        </div>
      </div>

      {formattedTime && (
        <div
          className="mt-4 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            borderTop: "1px solid rgba(208, 120, 248, 0.16)",
            color: "var(--text-3)",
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
        backgroundColor: "var(--bg-0)",
        border: "1px solid rgba(208, 120, 248, 0.18)",
      }}
    >
      <div
        className="text-lg sm:text-xl font-bold tabular-nums"
        style={{ color: count > 0 ? color : "var(--text-2)" }}
      >
        {count}
      </div>
      <div
        className="mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
        style={{
          color: count > 0 ? color : "var(--text-3)",
          backgroundColor: count > 0 ? bg : "transparent",
        }}
      >
        {label}
      </div>
    </div>
  );
}
