export default function DemoBanner({ demoTarget = "sample", onSelectTarget, repo }) {
  const isMock = demoTarget === "mock-repo";
  const shortSha = repo?.commit ? String(repo.commit).slice(0, 7) : "4ee7d0c";

  return (
    <div
      role="status"
      className="card w-full px-4 py-3 text-xs sm:text-sm flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between"
      style={{ color: "var(--text-2)" }}
    >
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        <span
          className="inline-block mt-1 sm:mt-0 h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: "var(--med)" }}
          aria-hidden="true"
        />
        <span className="text-left">
          {isMock ? (
            <>
              Recorded clone of{" "}
              <a
                href="https://github.com/b7kch/HermitQA-flawed_repo"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-mono"
                style={{ color: "var(--v-300)" }}
              >
                github.com/b7kch/HermitQA-flawed_repo
              </a>{" "}
              at commit <code className="font-mono">{shortSha}</code>. The full tool runs locally.
            </>
          ) : (
            "Demo mode: recorded from a real run of HermitQA on the sample app. The full tool runs locally."
          )}
        </span>
      </div>

      {onSelectTarget && (
        <div className="flex items-center gap-1.5 shrink-0" role="group" aria-label="Demo target switcher">
          <button
            type="button"
            onClick={() => onSelectTarget("sample")}
            className="rounded-lg px-2.5 py-1 text-xs font-medium transition-colors"
            style={{
              backgroundColor: !isMock ? "var(--bg-2)" : "var(--bg-0)",
              border: !isMock ? "1px solid var(--v-400)" : "1px solid rgba(208, 120, 248, 0.18)",
              color: !isMock ? "var(--text-1)" : "var(--text-2)",
            }}
          >
            Sample app
          </button>
          <button
            type="button"
            onClick={() => onSelectTarget("mock-repo")}
            className="rounded-lg px-2.5 py-1 text-xs font-medium transition-colors"
            style={{
              backgroundColor: isMock ? "var(--bg-2)" : "var(--bg-0)",
              border: isMock ? "1px solid var(--v-400)" : "1px solid rgba(208, 120, 248, 0.18)",
              color: isMock ? "var(--text-1)" : "var(--text-2)",
            }}
          >
            Flawed repo (cloned from GitHub)
          </button>
        </div>
      )}
    </div>
  );
}
