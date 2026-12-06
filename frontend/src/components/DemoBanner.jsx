export default function DemoBanner() {
  return (
    <div
      role="status"
      className="w-full rounded-lg px-4 py-2.5 text-xs sm:text-sm flex items-center gap-2.5"
      style={{
        backgroundColor: "var(--bg-card)",
        border: "1px solid rgba(245, 158, 11, 0.35)",
        boxShadow: "inset 0 0 0 1px rgba(139, 92, 246, 0.14)",
        color: "var(--text-secondary)",
      }}
    >
      <span
        className="inline-block h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: "var(--status-high)" }}
        aria-hidden="true"
      />
      <span>
        Demo mode: recorded from a real run of HermitQA on the sample app. The full tool runs locally.
      </span>
    </div>
  );
}
