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

const TABS = [
  { id: "evidence", label: "Evidence" },
  { id: "preview", label: "Fix preview" },
  { id: "verify", label: "Verify" },
  { id: "prompt", label: "Prompt" },
];

export default function FindingDrawer({
  issue,
  explainMode = "developer",
  isDemoMode,
  fixPreviews,
  verificationData,
  onRunLivePreview,
  onRunLiveVerify,
  onClose,
}) {
  const [activeTab, setActiveTab] = useState("evidence");
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedRepro, setCopiedRepro] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [qaChip, setQaChip] = useState(null);

  useEffect(() => {
    setCopiedPrompt(false);
    setCopiedRepro(false);
    setActiveTab("evidence");
    setQaChip(null);
  }, [issue?.id]);

  useEffect(() => {
    if (!issue) return undefined;
    const prevFocus = document.activeElement;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (prevFocus && typeof prevFocus.focus === "function") {
        prevFocus.focus();
      }
    };
  }, [issue, onClose]);

  if (!issue) return null;

  async function copyText(text, setFlag) {
    try {
      await navigator.clipboard.writeText(text);
      setFlag(true);
      setTimeout(() => setFlag(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  const impactText =
    IMPACT_BY_TYPE[issue.issueType] ||
    "Shipping this issue exposes the application to avoidable security or reliability risk.";

  const simPreview = fixPreviews?.[issue.issueType] || null;
  const realVerified = verificationData?.passed?.[issue.issueType] || null;
  const badRejected = verificationData?.rejectedBad || null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: "rgba(4, 2, 10, 0.78)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={issue.title}
    >
      <aside
        className="h-full w-full max-w-xl overflow-y-auto p-5 sm:p-6 flex flex-col gap-4"
        style={{
          backgroundColor: "var(--bg-2)",
          borderLeft: "1px solid transparent",
          backgroundImage:
            "linear-gradient(var(--bg-2), var(--bg-2)), var(--grad-edge)",
          backgroundOrigin: "border-box",
          backgroundClip: "padding-box, border-box",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 shrink-0">
          <div className="flex flex-col gap-1 min-w-0">
            <span className="text-xs font-mono uppercase" style={{ color: "var(--text-3)" }}>
              {issue.engine} · {issue.owasp}
            </span>
            <h3 className="text-base sm:text-lg font-semibold leading-snug" style={{ color: "var(--text-1)" }}>
              {issue.title}
            </h3>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="btn-ghost px-2.5 py-1 text-xs font-medium shrink-0"
          >
            Close
          </button>
        </div>

        {/* 4 Drawer Tabs */}
        <div
          role="tablist"
          aria-label="Finding details"
          className="flex items-center gap-1 border-b overflow-x-auto shrink-0"
          style={{ borderColor: "rgba(208, 120, 248, 0.2)" }}
        >
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(t.id)}
                className="px-3 py-2 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors"
                style={{
                  borderColor: active ? "var(--v-400)" : "transparent",
                  color: active ? "var(--v-300)" : "var(--text-2)",
                }}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {activeTab === "evidence" && (
          <div className="flex flex-col gap-3.5">
            <DrawerBlock title="Where it lives">
              <p className="text-xs sm:text-sm" style={{ color: "var(--text-2)" }}>
                Target: <code className="font-mono text-xs" style={{ color: "var(--text-1)" }}>{issue.target}</code>.{" "}
                {issue.evidence}
              </p>
            </DrawerBlock>

            <DrawerBlock title="What happens if you ship this">
              <p className="text-xs sm:text-sm" style={{ color: "var(--text-2)" }}>
                {impactText}
              </p>
            </DrawerBlock>

            <DrawerBlock title="How to fix it">
              <p className="text-xs sm:text-sm" style={{ color: "var(--text-2)" }}>
                {explainMode === "beginner"
                  ? "Use the verified fix template or copy the AI fix prompt on the Prompt tab to patch this safely."
                  : issue.cursorFixPrompt}
              </p>
            </DrawerBlock>

            {/* Quick question chips */}
            <div className="flex flex-wrap gap-1.5">
              {[
                {
                  id: "serious",
                  label: "Why is this serious?",
                  answer: `${issue.severity} (${issue.owasp}): ${impactText}`,
                },
                {
                  id: "breaks",
                  label: "What breaks if I ship it?",
                  answer: impactText,
                },
                {
                  id: "safe",
                  label: "What is the safest fix?",
                  answer: issue.patchable
                    ? "Apply the verified template patch and run all 6 port-4001 gates before saving."
                    : issue.cursorFixPrompt,
                },
              ].map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setQaChip(qaChip?.id === chip.id ? null : chip)}
                  className="btn-ghost px-2.5 py-1 text-[11px] font-medium"
                  style={{
                    borderColor: qaChip?.id === chip.id ? "var(--v-400)" : undefined,
                  }}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {qaChip && (
              <div
                className="rounded-lg p-3 text-xs"
                style={{
                  backgroundColor: "var(--bg-0)",
                  border: "1px solid rgba(208, 120, 248, 0.3)",
                  color: "var(--text-1)",
                }}
              >
                {qaChip.answer}
              </div>
            )}

            {explainMode === "developer" && issue.reproduce && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-3)" }}>
                    Reproduce
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(issue.reproduce, setCopiedRepro)}
                    className="btn-ghost px-2.5 py-1 text-xs font-medium"
                  >
                    {copiedRepro ? "Copied" : "Copy command"}
                  </button>
                </div>
                <pre className="code-block rounded-lg p-3 text-xs overflow-x-auto">
                  <code>{issue.reproduce}</code>
                </pre>
              </div>
            )}

            {issue.beforeScreenshot && (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-3)" }}>
                  Captured Screenshot
                </span>
                <div
                  className="rounded-lg overflow-hidden p-2"
                  style={{
                    backgroundColor: "var(--bg-0)",
                    border: "1px solid rgba(208, 120, 248, 0.2)",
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
          </div>
        )}

        {activeTab === "preview" && (
          <div className="flex flex-col gap-3">
            {!isDemoMode && onRunLivePreview && (
              <button
                type="button"
                disabled={busyAction}
                onClick={async () => {
                  setBusyAction(true);
                  await onRunLivePreview(issue);
                  setBusyAction(false);
                }}
                className="btn-primary px-3.5 py-2 text-xs font-semibold self-start disabled:opacity-60"
              >
                {busyAction ? "Running preview..." : "Run simulated preview"}
              </button>
            )}

            {simPreview && simPreview.ok ? (
              <div className="card p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      color: "var(--sim)",
                      backgroundColor: "var(--sim-bg)",
                      border: "1px solid rgba(56, 189, 248, 0.45)",
                    }}
                  >
                    Simulated preview
                  </span>
                  <span className="text-[11px]" style={{ color: "var(--text-3)" }}>
                    In-browser only
                  </span>
                </div>

                <p className="text-xs" style={{ color: "var(--text-2)" }}>
                  {simPreview.note}
                </p>

                {simPreview.checkBefore && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
                    <div className="code-block rounded p-2">Before: {simPreview.checkBefore}</div>
                    <div className="code-block rounded p-2">After: {simPreview.checkAfter}</div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <div className="text-[10px] uppercase mb-1" style={{ color: "var(--text-3)" }}>
                      Before
                    </div>
                    <img
                      src={simPreview.beforeScreenshot}
                      alt="Simulated preview before"
                      className="w-full rounded border"
                      style={{ borderColor: "rgba(255, 77, 109, 0.35)" }}
                    />
                  </div>
                  <div>
                    <div className="text-[10px] uppercase mb-1" style={{ color: "var(--text-3)" }}>
                      After (simulated)
                    </div>
                    <img
                      src={simPreview.afterScreenshot}
                      alt="Simulated preview after"
                      className="w-full rounded border"
                      style={{ borderColor: "rgba(56, 189, 248, 0.45)" }}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="card p-4 text-xs" style={{ color: "var(--text-2)" }}>
                No simulated preview recorded for this finding type ({issue.issueType}).
              </div>
            )}
          </div>
        )}

        {activeTab === "verify" && (
          <div className="flex flex-col gap-3.5">
            {!isDemoMode && onRunLiveVerify && (
              <button
                type="button"
                disabled={busyAction}
                onClick={async () => {
                  setBusyAction(true);
                  await onRunLiveVerify(issue);
                  setBusyAction(false);
                }}
                className="btn-primary px-3.5 py-2 text-xs font-semibold self-start disabled:opacity-60"
              >
                {busyAction ? "Verifying on temp copy..." : "Verify fix on temp copy"}
              </button>
            )}

            {realVerified ? (
              <div className="card p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      color: "var(--ok)",
                      backgroundColor: "var(--ok-bg)",
                      border: "1px solid rgba(52, 211, 153, 0.45)",
                    }}
                  >
                    Verified by re-audit
                  </span>
                  <span className="text-[11px]" style={{ color: "var(--text-3)" }}>
                    Temp copy on :4001
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  {realVerified.gates?.map((g) => (
                    <div
                      key={g.name}
                      className="code-block rounded px-2.5 py-1.5 text-[11px] flex flex-col gap-0.5"
                    >
                      <div className="flex items-center justify-between">
                        <span style={{ color: "var(--text-1)" }}>{g.name}</span>
                        <span style={{ color: g.passed ? "var(--ok)" : "var(--crit)" }}>
                          {g.passed ? "PASS" : "FAIL"}
                        </span>
                      </div>
                      {g.detail && (
                        <span style={{ color: "var(--text-3)" }}>{g.detail}</span>
                      )}
                    </div>
                  ))}
                </div>

                {realVerified.diff && (
                  <pre className="code-block rounded-lg p-3 text-[11px] overflow-x-auto">
                    <code>{realVerified.diff}</code>
                  </pre>
                )}

                {realVerified.afterScreenshot && (
                  <img
                    src={realVerified.afterScreenshot}
                    alt="Verified re-audit after"
                    className="w-full rounded border"
                    style={{ borderColor: "rgba(52, 211, 153, 0.45)" }}
                  />
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled
                    title="Available when running locally"
                    className="btn-ghost px-3 py-1.5 text-xs font-medium opacity-50 cursor-not-allowed"
                  >
                    Apply fix (local only)
                  </button>
                  <button
                    type="button"
                    disabled
                    title="Available when running locally"
                    className="btn-ghost px-3 py-1.5 text-xs font-medium opacity-50 cursor-not-allowed"
                  >
                    Revert
                  </button>
                </div>
              </div>
            ) : (
              <div className="card p-4 text-xs" style={{ color: "var(--text-2)" }}>
                No automated template verification recorded for {issue.issueType}.
              </div>
            )}

            {badRejected && (
              <div className="card p-4 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--crit)" }}>
                    Why gates matter
                  </h4>
                  <span
                    className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      color: "var(--crit)",
                      backgroundColor: "var(--crit-bg)",
                      border: "1px solid rgba(255, 77, 109, 0.45)",
                    }}
                  >
                    Rejected patch
                  </span>
                </div>
                <p className="text-xs" style={{ color: "var(--text-2)" }}>
                  {badRejected.title || "Deliberately bad patch (always return 400)"}
                </p>
                <div className="flex flex-col gap-1">
                  {badRejected.gates?.map((g) => (
                    <div
                      key={g.name}
                      className="code-block rounded px-2.5 py-1 text-[11px] flex items-center justify-between gap-2"
                    >
                      <span>{g.name}</span>
                      <span style={{ color: g.passed ? "var(--ok)" : "var(--crit)" }}>
                        {g.passed ? "PASS" : "FAIL"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === "prompt" && (
          <div className="flex flex-col gap-3.5">
            {issue.fixCodeSnippet && (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-3)" }}>
                  Suggested Code
                </span>
                <pre className="code-block rounded-lg p-3 text-xs overflow-x-auto">
                  <code>{issue.fixCodeSnippet}</code>
                </pre>
              </div>
            )}

            <DrawerBlock title="Fix Prompt">
              <p className="text-xs sm:text-sm" style={{ color: "var(--text-2)" }}>
                {issue.cursorFixPrompt}
              </p>
            </DrawerBlock>

            <button
              type="button"
              onClick={() => copyText(issue.cursorFixPrompt || "", setCopiedPrompt)}
              className="btn-primary w-full px-4 py-2.5 text-sm font-semibold"
            >
              {copiedPrompt ? "Copied Fix Prompt!" : "Copy Fix Prompt"}
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}

function DrawerBlock({ title, children }) {
  return (
    <div className="card p-3.5">
      <h4
        className="text-xs font-semibold uppercase tracking-wide mb-1.5"
        style={{ color: "var(--v-300)" }}
      >
        {title}
      </h4>
      {children}
    </div>
  );
}
