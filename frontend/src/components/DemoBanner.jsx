export default function DemoBanner() {
  return (
    <div
      role="status"
      className="card w-full px-4 py-2.5 text-xs sm:text-sm flex items-center gap-2.5"
      style={{ color: "var(--text-2)" }}
    >
      <span
        className="inline-block h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: "var(--med)" }}
        aria-hidden="true"
      />
      <span>
        Demo mode: recorded from a real run of HermitQA on the sample app. The full tool runs locally.
      </span>
    </div>
  );
}
