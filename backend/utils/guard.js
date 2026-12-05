const fs = require("fs");
const path = require("path");

const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");
const BACKEND_DIR = path.resolve(__dirname, "..");

const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1"]);

function validateTarget(targetUrl, folderPath) {
  if (!targetUrl || typeof targetUrl !== "string") {
    return { ok: false, error: "targetUrl is required." };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl.trim());
  } catch {
    return { ok: false, error: "targetUrl is not a valid URL." };
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return { ok: false, error: "Only http and https URLs are allowed." };
  }

  if (!ALLOWED_HOSTS.has(parsedUrl.hostname)) {
    return {
      ok: false,
      error: `Target guard blocked "${parsedUrl.hostname}". Only localhost or 127.0.0.1 URLs are allowed.`,
    };
  }

  if (!folderPath || typeof folderPath !== "string") {
    return { ok: false, error: "folderPath is required." };
  }

  const resolvedFolder = path.resolve(BACKEND_DIR, folderPath.trim());
  const relative = path.relative(WORKSPACE_ROOT, resolvedFolder);

  if (
    relative === "" ||
    relative.startsWith("..") ||
    path.isAbsolute(relative)
  ) {
    return {
      ok: false,
      error: `Target guard blocked "${folderPath}". Folder must resolve inside the workspace root.`,
    };
  }

  if (!fs.existsSync(resolvedFolder) || !fs.statSync(resolvedFolder).isDirectory()) {
    return {
      ok: false,
      error: `Folder does not exist or is not a directory: ${folderPath}`,
    };
  }

  return {
    ok: true,
    targetUrl: parsedUrl.origin + (parsedUrl.pathname === "/" ? "" : parsedUrl.pathname),
    resolvedFolder,
  };
}

module.exports = {
  WORKSPACE_ROOT,
  BACKEND_DIR,
  validateTarget,
};
