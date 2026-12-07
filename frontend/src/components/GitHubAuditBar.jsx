import { useState } from "react";

const STEPS = [
  { id: "cloning", label: "Cloning" },
  { id: "installing", label: "Installing" },
  { id: "starting", label: "Starting" },
  { id: "auditing", label: "Auditing" },
  { id: "done", label: "Done" },
];

function stepIndex(step) {
  if (step === "stopping") return 3;
  return STEPS.findIndex((s) => s.id === step);
}

export default function GitHubAuditBar({
  isDemoMode,
  onRunRepoAudit,
  loading,
  jobStep,
  jobError,
}) {
  const [repoUrl, setRepoUrl] = useState("");
  const [trusted, setTrusted] = useState(false);

  const disabledReason = "Cloning runs repo code and is available when running locally.";
  const activeIdx = stepIndex(jobStep);

  function handleSubmit(e) {
    e.preventDefault();
    if (isDemoMode || !trusted || loading) return;
    onRunRepoAudit(repoUrl.trim());
  }

  return (
    <section
      aria-label="Audit a GitHub repo"
      title={isDemoMode ? disabledReason : undefined}
      className={`card p-4 flex flex-col gap-3 ${isDemoMode ? "opacity-65" : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-xs sm:text-sm font-semibold" style={{ color: "var(--text-1)" }}>
            Audit a GitHub repo
          </h2>
          {isDemoMode && (
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
              style={{
                color: "var(--text-3)",
                backgroundColor: "var(--bg-0)",
                border: "1px solid rgba(208, 120, 248, 0.2)",
              }}
            >
              Local only
            </span>
          )}
        </div>
        <span className="text-[11px]" style={{ color: "var(--text-3)" }}>
          {isDemoMode ? disabledReason : "Clones are deleted after the run."}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
          <div className="flex-1 min-w-0 flex flex-col gap-1">
            <label
              htmlFor="github-repo-url"
              className="text-xs font-medium"
              style={{ color: "var(--text-2)" }}
            >
              Public GitHub URL
            </label>
            <input
              id="github-repo-url"
              type="text"
              value={repoUrl}
              disabled={isDemoMode || loading}
              title={isDemoMode ? disabledReason : undefined}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="https://github.com/owner/repo"
              className="w-full rounded-lg px-3 py-2 text-xs sm:text-sm font-mono disabled:cursor-not-allowed"
              style={{
                backgroundColor: "var(--bg-0)",
                border: "1px solid rgba(208, 120, 248, 0.24)",
                color: "var(--text-1)",
              }}
            />
          </div>

          <button
            type="submit"
            disabled={isDemoMode || !trusted || loading}
            title={isDemoMode ? disabledReason : undefined}
            className="btn-primary px-4 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading && jobStep && jobStep !== "done" && jobStep !== "failed"
              ? "Cloning & auditing..."
              : "Clone and audit"}
          </button>
        </div>

        <label
          htmlFor="trust-repo-checkbox"
          title={isDemoMode ? disabledReason : undefined}
          className={`inline-flex items-center gap-2 text-xs select-none ${
            isDemoMode ? "cursor-not-allowed" : "cursor-pointer"
          }`}
          style={{ color: "var(--text-2)" }}
        >
          <input
            id="trust-repo-checkbox"
            type="checkbox"
            checked={trusted}
            disabled={isDemoMode || loading}
            onChange={(e) => setTrusted(e.target.checked)}
            className="h-4 w-4 rounded accent-[#9038f8]"
          />
          <span>I trust this repository. Starting it runs its code on my machine.</span>
        </label>
      </form>

      {!isDemoMode && jobStep && (
        <ol
          aria-label="Clone audit progress"
          className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-mono"
        >
          {STEPS.map((step, idx) => {
            const isFailed = jobStep === "failed";
            const isDone = jobStep === "done" || (!isFailed && activeIdx > idx);
            const isCurrent = !isFailed && jobStep !== "done" && activeIdx === idx;

            let color = "var(--text-3)";
            let border = "rgba(208, 120, 248, 0.16)";
            let bg = "var(--bg-0)";

            if (isDone) {
              color = "var(--ok)";
              border = "rgba(52, 211, 153, 0.4)";
              bg = "var(--ok-bg)";
            } else if (isCurrent) {
              color = "var(--v-300)";
              border = "rgba(208, 120, 248, 0.6)";
              bg = "var(--bg-2)";
            } else if (isFailed && idx === Math.max(activeIdx, 0)) {
              color = "var(--crit)";
              border = "rgba(255, 77, 109, 0.45)";
              bg = "var(--crit-bg)";
            }

            return (
              <li
                key={step.id}
                className="inline-flex items-center gap-1.5 rounded px-2 py-0.5"
                style={{ color, backgroundColor: bg, border: `1px solid ${border}` }}
              >
                <span aria-hidden="true">
                  {isDone ? "✓" : isCurrent ? "●" : isFailed && idx === Math.max(activeIdx, 0) ? "✕" : "○"}
                </span>
                <span>{step.label}</span>
              </li>
            );
          })}
        </ol>
      )}

      {!isDemoMode && jobError && (
        <div
          role="alert"
          className="rounded-lg px-3 py-2 text-xs"
          style={{
            color: "var(--crit)",
            backgroundColor: "var(--crit-bg)",
            border: "1px solid rgba(255, 77, 109, 0.4)",
          }}
        >
          {jobError}
        </div>
      )}
    </section>
  );
}
