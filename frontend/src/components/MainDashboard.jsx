import { useState } from "react";
import AssistantPanel from "./AssistantPanel";

const CLONE_STEPS = [
  { id: "cloning", label: "Cloning" },
  { id: "installing", label: "Installing" },
  { id: "starting", label: "Starting" },
  { id: "auditing", label: "Auditing" },
  { id: "done", label: "Done" },
];

function stepIndex(step) {
  if (step === "stopping") return 3;
  return CLONE_STEPS.findIndex((s) => s.id === step);
}

export default function MainDashboard({
  isDemoMode,
  demoTarget,
  onSelectDemoTarget,
  auditRun,
  activeTargetLabel,
  explainMode,
  onChangeExplainMode,
  onOpenIssueById,
  onOpenProjectDashboard,
  onRunRepoAudit,
  onRunLiveAudit,
  loading,
  repoJobStep,
  repoJobError,
}) {
  const [intakeTab, setIntakeTab] = useState("github");
  const [repoUrl, setRepoUrl] = useState("");
  const [trusted, setTrusted] = useState(false);
  const [targetUrl, setTargetUrl] = useState("http://localhost:4000");
  const [folderPath, setFolderPath] = useState("../demo-app");

  const isMockRepo = demoTarget === "mock-repo";
  const shortSha = auditRun?.repo?.commit ? String(auditRun.repo.commit).slice(0, 7) : "4ee7d0c";
  const disabledReason = "Cloning runs repo code and is available when running locally.";
  const activeIdx = stepIndex(repoJobStep);

  function handleRepoSubmit(e) {
    e.preventDefault();
    if (isDemoMode || !trusted || loading) return;
    onRunRepoAudit(repoUrl.trim());
  }

  function handleLocalSubmit(e) {
    e.preventDefault();
    if (isDemoMode || loading) return;
    onRunLiveAudit(targetUrl.trim(), folderPath.trim());
  }

  return (
    <div className="flex flex-col gap-gutter-lg text-left">
      {/* 1. Demo Mode Status Strip & Target Switcher (G4) */}
      {isDemoMode && (
        <section
          aria-label="Mode banner"
          className="px-gutter-md py-gutter-sm rounded-md bg-obsidian-surface border border-obsidian-border flex flex-wrap items-center justify-between gap-gutter-md"
        >
          <div className="flex items-start sm:items-center gap-gutter-sm min-w-0">
            <span
              role="status"
              aria-label="Demo mode active"
              className="inline-block mt-1.5 sm:mt-0 w-2.5 h-2.5 rounded-full bg-amber-warning shrink-0"
            />
            <p className="font-body text-body-md text-dark-on-surface">
              {isMockRepo ? (
                <>
                  Recorded clone of{" "}
                  <a
                    href="https://github.com/b7kch/HermitQA-flawed_repo"
                    target="_blank"
                    rel="noreferrer"
                    className="underline font-mono text-royal-violet hover:text-dark-on-surface"
                  >
                    github.com/b7kch/HermitQA-flawed_repo
                  </a>{" "}
                  at commit <code className="font-mono text-mono-sm">{shortSha}</code>. The full tool runs locally.
                </>
              ) : (
                "Demo mode: recorded from a real run of HermitQA on the sample app. The full tool runs locally."
              )}
            </p>
          </div>

          <div className="flex items-center gap-gutter-xs shrink-0" role="group" aria-label="Demo target switcher">
            <button
              type="button"
              onClick={() => onSelectDemoTarget("sample")}
              className={`px-gutter-sm py-gutter-xs rounded font-label text-label-md transition-colors duration-state-change ease-state-change ${
                !isMockRepo
                  ? "bg-obsidian-elevated border border-royal-purple text-dark-on-surface"
                  : "bg-obsidian-rail border border-obsidian-border text-dark-on-surface-variant hover:text-dark-on-surface"
              }`}
            >
              Sample app
            </button>
            <button
              type="button"
              onClick={() => onSelectDemoTarget("mock-repo")}
              className={`px-gutter-sm py-gutter-xs rounded font-label text-label-md transition-colors duration-state-change ease-state-change ${
                isMockRepo
                  ? "bg-obsidian-elevated border border-royal-purple text-dark-on-surface"
                  : "bg-obsidian-rail border border-obsidian-border text-dark-on-surface-variant hover:text-dark-on-surface"
              }`}
            >
              Flawed repo (GitHub)
            </button>
          </div>
        </section>
      )}

      {/* 2. Start a New Audit Card (G3) */}
      <section
        aria-label="Target intake"
        title={isDemoMode ? disabledReason : undefined}
        className={`rounded-md bg-obsidian-surface border border-obsidian-border overflow-hidden ${
          isDemoMode ? "opacity-80" : ""
        }`}
      >
        <div className="px-gutter-lg py-gutter-md border-b border-obsidian-border bg-obsidian-rail flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm">
            <h2 className="font-title text-title-md text-dark-on-surface">Start a New Audit</h2>
            <span className="font-mono text-label-sm px-gutter-sm py-0.5 rounded bg-obsidian-elevated border border-obsidian-border text-dark-on-surface-variant">
              {isDemoMode ? "LOCAL ONLY" : "GITHUB + LOCAL"}
            </span>
          </div>
          <span className="font-body text-body-sm text-dark-on-surface-variant">
            {isDemoMode
              ? disabledReason
              : "Runs SAST, Playwright DAST, and AST graph locally on ephemeral ports · Clones are deleted after the run."}
          </span>
        </div>

        {/* Intake Mode Tabs */}
        <div className="flex flex-col">
          <div
            role="tablist"
            aria-label="Audit source method"
            className="px-gutter-lg flex items-center gap-gutter-md border-b border-obsidian-border bg-obsidian-rail"
          >
            <button
              role="tab"
              type="button"
              id="tab-github"
              aria-selected={intakeTab === "github"}
              aria-controls="panel-github"
              tabIndex={intakeTab === "github" ? 0 : -1}
              onClick={() => setIntakeTab("github")}
              className={`py-gutter-sm border-b-2 font-label text-label-lg transition-colors duration-state-change ease-state-change ${
                intakeTab === "github"
                  ? "border-royal-violet text-dark-on-surface"
                  : "border-transparent text-dark-on-surface-variant hover:text-dark-on-surface"
              }`}
            >
              Audit a GitHub Repo
            </button>
            <button
              role="tab"
              type="button"
              id="tab-local"
              aria-selected={intakeTab === "local"}
              aria-controls="panel-local"
              tabIndex={intakeTab === "local" ? 0 : -1}
              onClick={() => setIntakeTab("local")}
              className={`py-gutter-sm border-b-2 font-label text-label-lg transition-colors duration-state-change ease-state-change ${
                intakeTab === "local"
                  ? "border-royal-violet text-dark-on-surface"
                  : "border-transparent text-dark-on-surface-variant hover:text-dark-on-surface"
              }`}
            >
              Audit Local Workspace
            </button>
          </div>

          {/* Panel 1: Audit a GitHub Repo (Default) */}
          {intakeTab === "github" ? (
            <form
              role="tabpanel"
              id="panel-github"
              aria-labelledby="tab-github"
              onSubmit={handleRepoSubmit}
              className="p-gutter-lg flex flex-col gap-gutter-md"
            >
              <div className="flex flex-col gap-gutter-xs">
                <label htmlFor="github-repo-url" className="font-label text-label-md text-dark-on-surface-variant">
                  Public GitHub URL
                </label>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-gutter-sm">
                  <input
                    id="github-repo-url"
                    type="url"
                    value={repoUrl}
                    disabled={isDemoMode || loading}
                    title={isDemoMode ? disabledReason : undefined}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    placeholder="https://github.com/owner/repo"
                    className="flex-1 min-w-0 px-gutter-md py-gutter-sm rounded bg-obsidian-canvas border border-obsidian-border text-dark-on-surface font-mono text-mono-md placeholder:text-dark-on-surface-variant focus:border-royal-purple focus:outline-none disabled:cursor-not-allowed"
                  />
                  <button
                    type="submit"
                    disabled={isDemoMode || !trusted || loading}
                    title={isDemoMode ? disabledReason : undefined}
                    className="inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-gradient-to-r from-royal-purple to-dark-secondary-container text-white font-label text-label-lg transition-opacity duration-state-change ease-state-change hover:opacity-90 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading && repoJobStep && repoJobStep !== "done" && repoJobStep !== "failed"
                      ? "Cloning & auditing..."
                      : "Clone and audit"}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <label
                  htmlFor="trust-repo-checkbox"
                  title={isDemoMode ? disabledReason : undefined}
                  className={`inline-flex items-center gap-gutter-sm select-none ${
                    isDemoMode ? "cursor-not-allowed" : "cursor-pointer"
                  }`}
                >
                  <input
                    id="trust-repo-checkbox"
                    type="checkbox"
                    checked={trusted}
                    disabled={isDemoMode || loading}
                    onChange={(e) => setTrusted(e.target.checked)}
                    className="h-4 w-4 rounded bg-obsidian-canvas border-obsidian-border text-royal-purple accent-[#8B5CF6]"
                  />
                  <span className="font-body text-body-sm text-dark-on-surface-variant">
                    I trust this repository. Starting it runs its code on my machine.
                  </span>
                </label>

                <span className="font-body text-body-sm text-dark-on-surface-variant">
                  Clones are deleted after the run.
                </span>
              </div>

              {!isDemoMode && repoJobStep && (
                <ol
                  aria-label="Clone audit progress"
                  className="flex flex-wrap items-center gap-gutter-xs pt-gutter-xs font-mono text-mono-sm"
                >
                  {CLONE_STEPS.map((step, idx) => {
                    const isFailed = repoJobStep === "failed";
                    const isDone = repoJobStep === "done" || (!isFailed && activeIdx > idx);
                    const isCurrent = !isFailed && repoJobStep !== "done" && activeIdx === idx;

                    let pillClass = "bg-obsidian-canvas border-obsidian-border text-dark-on-surface-variant";
                    if (isDone) {
                      pillClass = "bg-emerald-gate/10 border-emerald-gate text-emerald-gate";
                    } else if (isCurrent) {
                      pillClass = "bg-royal-purple/15 border-royal-purple text-royal-violet";
                    } else if (isFailed && idx === Math.max(activeIdx, 0)) {
                      pillClass = "bg-dark-error-container border-crimson-blocker text-dark-on-error-container";
                    }

                    return (
                      <li
                        key={step.id}
                        className={`inline-flex items-center gap-1.5 rounded px-gutter-sm py-0.5 border ${pillClass}`}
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

              {!isDemoMode && repoJobError && (
                <div
                  role="alert"
                  className="rounded px-gutter-md py-gutter-sm bg-dark-error-container border border-crimson-blocker text-body-sm text-dark-on-error-container"
                >
                  {repoJobError}
                </div>
              )}
            </form>
          ) : (
            /* Panel 2: Audit Local Workspace */
            <form
              role="tabpanel"
              id="panel-local"
              aria-labelledby="tab-local"
              onSubmit={handleLocalSubmit}
              className="p-gutter-lg flex flex-col sm:flex-row sm:items-end gap-gutter-md"
            >
              <div className="flex-1 min-w-0 flex flex-col gap-gutter-xs">
                <label htmlFor="audit-url" className="font-label text-label-md text-dark-on-surface-variant">
                  Target URL
                </label>
                <input
                  id="audit-url"
                  type="text"
                  value={targetUrl}
                  disabled={isDemoMode || loading}
                  title={isDemoMode ? disabledReason : undefined}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="http://localhost:4000"
                  className="w-full px-gutter-md py-gutter-sm rounded bg-obsidian-canvas border border-obsidian-border text-dark-on-surface font-mono text-mono-md focus:border-royal-purple focus:outline-none disabled:cursor-not-allowed"
                />
              </div>

              <div className="flex-1 min-w-0 flex flex-col gap-gutter-xs">
                <label htmlFor="audit-folder" className="font-label text-label-md text-dark-on-surface-variant">
                  Project Folder
                </label>
                <input
                  id="audit-folder"
                  type="text"
                  value={folderPath}
                  disabled={isDemoMode || loading}
                  title={isDemoMode ? disabledReason : undefined}
                  onChange={(e) => setFolderPath(e.target.value)}
                  placeholder="../demo-app"
                  className="w-full px-gutter-md py-gutter-sm rounded bg-obsidian-canvas border border-obsidian-border text-dark-on-surface font-mono text-mono-md focus:border-royal-purple focus:outline-none disabled:cursor-not-allowed"
                />
              </div>

              <button
                type="submit"
                disabled={isDemoMode || loading}
                title={isDemoMode ? disabledReason : undefined}
                className="inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-gradient-to-r from-royal-purple to-dark-secondary-container text-white font-label text-label-lg transition-opacity duration-state-change ease-state-change hover:opacity-90 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? "Running audit..." : "Run live audit"}
              </button>
            </form>
          )}
        </div>
      </section>

      {/* 3. How to Read This Demo Card */}
      <section
        aria-label="How to read this demo"
        className="p-gutter-lg rounded-md bg-obsidian-surface border border-obsidian-border flex flex-col gap-gutter-xs"
      >
        <h2 className="font-title text-title-md text-dark-on-surface">How to read this demo</h2>
        <p className="font-body text-body-md text-dark-on-surface-variant max-w-prose">
          This hosted page replays recorded outputs from the real local HermitQA engine with zero backend calls. When
          running locally (<code className="font-mono text-mono-sm text-dark-on-surface">LIVE</code> mode), HermitQA
          clones trusted GitHub repos or inspects local workspaces on ephemeral ports (
          <code className="font-mono text-mono-sm text-dark-on-surface">4100–4199</code>), runs SAST + Playwright DAST +
          acorn Code Flow Graph, and verifies patches on an isolated port{" "}
          <code className="font-mono text-mono-sm text-dark-on-surface">4001</code> temp copy before you approve any
          file change.
        </p>
      </section>

      {/* 4. Assistant + Latest Audit Verdict Card */}
      {auditRun && (
        <>
          <AssistantPanel
            auditRun={auditRun}
            explainMode={explainMode}
            onChangeExplainMode={onChangeExplainMode}
            onOpenIssueById={onOpenIssueById}
          />

          <section
            aria-label="Latest audit verdict"
            className="p-gutter-lg rounded-md bg-obsidian-surface border border-obsidian-border flex flex-col gap-gutter-md"
          >
            <div className="flex flex-wrap items-center justify-between gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex flex-wrap items-center gap-gutter-sm">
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
                  <span className="font-title text-title-md text-dark-on-surface">{activeTargetLabel}</span>
                </div>
                <p className="font-body text-body-sm text-dark-on-surface-variant tabular-nums">
                  {auditRun.coverage?.filesScanned ?? 0} files scanned · {auditRun.coverage?.checksRun ?? 0} checks run
                  · {auditRun.issues?.length ?? 0} findings
                </p>
              </div>

              <button
                type="button"
                onClick={onOpenProjectDashboard}
                className="inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-gradient-to-r from-royal-purple to-dark-secondary-container text-white font-label text-label-lg transition-opacity duration-state-change ease-state-change hover:opacity-90"
              >
                <span>Open Project Dashboard</span>
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  arrow_forward
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
              <div className="p-gutter-md rounded bg-obsidian-rail border border-obsidian-border flex flex-col gap-gutter-xs">
                <span className="font-headline text-headline-lg text-crimson-blocker tabular-nums">
                  {auditRun.summary?.critical ?? 0}
                </span>
                <span className="font-label text-label-sm text-dark-on-surface-variant uppercase tracking-wider">
                  Critical
                </span>
              </div>
              <div className="p-gutter-md rounded bg-obsidian-rail border border-obsidian-border flex flex-col gap-gutter-xs">
                <span className="font-headline text-headline-lg text-amber-warning tabular-nums">
                  {auditRun.summary?.high ?? 0}
                </span>
                <span className="font-label text-label-sm text-dark-on-surface-variant uppercase tracking-wider">
                  High
                </span>
              </div>
              <div className="p-gutter-md rounded bg-obsidian-rail border border-obsidian-border flex flex-col gap-gutter-xs">
                <span className="font-headline text-headline-lg text-dark-on-surface-variant tabular-nums">
                  {auditRun.summary?.medium ?? 0}
                </span>
                <span className="font-label text-label-sm text-dark-on-surface-variant uppercase tracking-wider">
                  Medium
                </span>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
