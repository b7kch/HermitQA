import { useEffect, useState } from "react";

const IMPACT_BY_TYPE = {
  HARDCODED_SECRET:
    "Anyone with read access to the repository or bundle can extract this credential and impersonate your integration.",
  MISSING_SECURITY_HEADERS:
    "Missing CSP/X-Frame-Options and wildcard CORS leave pages exposed to clickjacking and cross-origin data reads.",
  DOM_XSS:
    "Attackers can execute arbitrary JavaScript in a visitor's browser session via crafted input.",
  UNSAFE_PATTERN:
    "Unsafe DOM or evaluation sinks can execute untrusted input if user-controlled data reaches them.",
  API_500:
    "Malformed or empty requests crash the handler and leak internal stack traces to callers.",
  MOBILE_OVERFLOW:
    "Mobile visitors on 375px screens must scroll horizontally, breaking layout usability.",
};

export default function FindingDrawer({ issue, fixesData, onClose }) {
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedRepro, setCopiedRepro] = useState(false);

  useEffect(() => {
    setCopiedPrompt(false);
    setCopiedRepro(false);
  }, [issue?.id]);

  useEffect(() => {
    if (!issue) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [issue, onClose]);

  if (!issue) return null;

  async function copyText(text, setFlag) {
    try {
      await navigator.clipboard.writeText(text);
      setFlag(true);
      setTimeout(() => setFlag(false), 1800);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  }

  const impactText =
    IMPACT_BY_TYPE[issue.issueType] ||
    "Shipping this issue exposes the application to avoidable security or reliability risk.";

  const simPreview = fixesData?.simulated?.[issue.issueType] || null;
  const realVerified = fixesData?.verified?.[issue.issueType] || null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: "rgba(9, 9, 11, 0.72)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={issue.title}
    >
      <aside
        className="h-full w-full max-w-lg overflow-y-auto p-5 sm:p-6 flex flex-col gap-5"
        style={{
          backgroundColor: "var(--bg-elevated)",
          borderLeft: "1px solid var(--border-purple)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="text-xs font-mono uppercase"
                style={{ color: "var(--text-muted)" }}
              >
                {issue.engine} · {issue.owasp}
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-semibold leading-snug" style={{ color: "var(--text-primary)" }}>
              {issue.title}
            </h3>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="rounded-lg px-2.5 py-1 text-xs font-medium shrink-0"
            style={{
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--border-subtle)",
              color: "var(--text-secondary)",
            }}
          >
            Close
          </button>
        </div>

        {/* 1. Where it lives */}
        <DrawerBlock title="Where it lives">
          <p className="text-xs sm:text-sm" style={{ color: "var(--text-secondary)" }}>
            Target: <code className="font-mono text-xs" style={{ color: "var(--text-primary)" }}>{issue.target}</code>.{" "}
            {issue.evidence}
          </p>
        </DrawerBlock>

        {/* 2. What happens if you ship this */}
        <DrawerBlock title="What happens if you ship this">
          <p className="text-xs sm:text-sm" style={{ color: "var(--text-secondary)" }}>
            {impactText}
          </p>
        </DrawerBlock>

        {/* 3. How to fix it */}
        <DrawerBlock title="How to fix it">
          <p className="text-xs sm:text-sm mb-2" style={{ color: "var(--text-secondary)" }}>
            {issue.cursorFixPrompt}
          </p>
          {issue.fixCodeSnippet && (
            <pre className="code-block rounded-lg p-3 text-xs overflow-x-auto" style={{ color: "var(--text-primary)" }}>
              <code>{issue.fixCodeSnippet}</code>
            </pre>
          )}
        </DrawerBlock>

        {/* Reproduce command */}
        {issue.reproduce && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>
                Reproduce
              </span>
              <button
                type="button"
                onClick={() => copyText(issue.reproduce, setCopiedRepro)}
                className="text-xs font-medium"
                style={{ color: "var(--accent-purple)" }}
              >
                {copiedRepro ? "Copied" : "Copy command"}
              </button>
            </div>
            <pre className="code-block rounded-lg p-3 text-xs overflow-x-auto" style={{ color: "var(--text-secondary)" }}>
              <code>{issue.reproduce}</code>
            </pre>
          </div>
        )}

        {/* Evidence screenshot */}
        {issue.beforeScreenshot && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>
              Captured Screenshot
            </span>
            <div
              className="rounded-lg overflow-hidden p-2"
              style={{
                backgroundColor: "var(--bg-canvas)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <img
                src={issue.beforeScreenshot}
                alt={`Screenshot evidence for ${issue.title}`}
                className="w-full h-auto rounded object-contain"
              />
            </div>
          </div>
        )}

        {/* Fix preview & verification (recorded) */}
        {(simPreview || realVerified) && (
          <div className="flex flex-col gap-3">
            <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>
              Fix preview
            </span>

            {simPreview && simPreview.ok && (
              <div
                className="rounded-lg p-3.5 flex flex-col gap-2.5"
                style={{
                  backgroundColor: "var(--bg-card)",
                  border: "1px solid rgba(168, 85, 247, 0.35)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      color: "var(--status-simulated)",
                      backgroundColor: "var(--status-simulated-bg)",
                    }}
                  >
                    Simulated preview
                  </span>
                  <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                    In-browser only
                  </span>
                </div>
                <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                  {simPreview.note}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] uppercase mb-1" style={{ color: "var(--text-muted)" }}>
                      Before
                    </div>
                    <img
                      src={simPreview.beforeScreenshot}
                      alt="Simulated preview before"
                      className="w-full rounded border"
                      style={{ borderColor: "var(--border-subtle)" }}
                    />
                  </div>
                  <div>
                    <div className="text-[10px] uppercase mb-1" style={{ color: "var(--text-muted)" }}>
                      After (simulated)
                    </div>
                    <img
                      src={simPreview.afterScreenshot}
                      alt="Simulated preview after"
                      className="w-full rounded border"
                      style={{ borderColor: "var(--border-purple)" }}
                    />
                  </div>
                </div>
              </div>
            )}

            {realVerified && (
              <div
                className="rounded-lg p-3.5 flex flex-col gap-2.5"
                style={{
                  backgroundColor: "var(--bg-card)",
                  border: "1px solid rgba(16, 185, 129, 0.35)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      color: "var(--status-verified)",
                      backgroundColor: "var(--status-verified-bg)",
                    }}
                  >
                    Verified by re-audit
                  </span>
                  <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                    Temp copy on :4001
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {realVerified.gates?.map((g) => (
                    <div
                      key={g.name}
                      className="flex items-center justify-between rounded px-2 py-1 text-[11px] font-mono"
                      style={{
                        backgroundColor: "var(--bg-canvas)",
                        border: "1px solid var(--border-subtle)",
                        color: g.passed ? "var(--status-verified)" : "var(--status-critical)",
                      }}
                    >
                      <span>{g.name}</span>
                      <span>{g.passed ? "PASS" : "FAIL"}</span>
                    </div>
                  ))}
                </div>
                {realVerified.afterScreenshot && (
                  <img
                    src={realVerified.afterScreenshot}
                    alt="Verified re-audit after"
                    className="w-full rounded border"
                    style={{ borderColor: "var(--border-subtle)" }}
                  />
                )}
              </div>
            )}
          </div>
        )}

        <div className="mt-auto pt-2">
          <button
            type="button"
            onClick={() => copyText(issue.cursorFixPrompt || "", setCopiedPrompt)}
            className="btn-primary-gradient w-full rounded-lg px-4 py-2.5 text-sm font-semibold"
          >
            {copiedPrompt ? "Copied Fix Prompt!" : "Copy Fix Prompt"}
          </button>
        </div>
      </aside>
    </div>
  );
}

function DrawerBlock({ title, children }) {
  return (
    <div
      className="rounded-lg p-3.5"
      style={{
        backgroundColor: "var(--bg-card)",
        border: "1px solid var(--border-subtle)",
      }}
    >
      <h4
        className="text-xs font-semibold uppercase tracking-wide mb-1.5"
        style={{ color: "var(--accent-purple)" }}
      >
        {title}
      </h4>
      {children}
    </div>
  );
}
