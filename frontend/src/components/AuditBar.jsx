import { useState } from "react";

export default function AuditBar({ onRunAudit, loading }) {
  const [url, setUrl] = useState("http://localhost:4000");
  const [folderPath, setFolderPath] = useState("../demo-app");

  function handleSubmit(e) {
    e.preventDefault();
    onRunAudit(url.trim(), folderPath.trim());
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl p-4 flex flex-col gap-3 sm:flex-row sm:items-end"
      style={{
        backgroundColor: "var(--bg-card)",
        border: "1px solid var(--border-subtle)",
      }}
    >
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <label
          htmlFor="audit-url"
          className="text-xs font-medium"
          style={{ color: "var(--text-secondary)" }}
        >
          Target URL
        </label>
        <input
          id="audit-url"
          type="text"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="http://localhost:4000"
          className="w-full rounded-lg px-3 py-2 text-xs sm:text-sm font-mono focus:outline-none"
          style={{
            backgroundColor: "var(--bg-canvas)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        />
      </div>

      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <label
          htmlFor="audit-folder"
          className="text-xs font-medium"
          style={{ color: "var(--text-secondary)" }}
        >
          Project Folder
        </label>
        <input
          id="audit-folder"
          type="text"
          value={folderPath}
          onChange={(e) => setFolderPath(e.target.value)}
          placeholder="../demo-app"
          className="w-full rounded-lg px-3 py-2 text-xs sm:text-sm font-mono focus:outline-none"
          style={{
            backgroundColor: "var(--bg-canvas)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        />
      </div>

      <button
        type="submit"
        disabled={loading}
        className="btn-primary-gradient rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap disabled:opacity-60"
      >
        {loading ? "Running audit..." : "Run live audit"}
      </button>
    </form>
  );
}
