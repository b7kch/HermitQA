const fs = require("fs");
const path = require("path");

const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");
const BACKEND_DIR = path.resolve(__dirname, "..");

const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1"]);

function validateFolder(folderPath) {
  if (!folderPath || typeof folderPath !== "string") {
    return { ok: false, error: "folderPath is required." };
  }

  const trimmed = folderPath.trim();
  const candidates = [
    path.resolve(BACKEND_DIR, trimmed),
    path.resolve(WORKSPACE_ROOT, trimmed),
  ];

  let resolvedFolder = null;
  for (const candidate of candidates) {
    const relative = path.relative(WORKSPACE_ROOT, candidate);
    const insideWorkspace =
      relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
    if (insideWorkspace && fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      resolvedFolder = candidate;
      break;
    }
  }

  if (!resolvedFolder) {
    const primary = candidates[0];
    const relative = path.relative(WORKSPACE_ROOT, primary);
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
      return {
        ok: false,
        error: `Target guard blocked "${folderPath}". Folder must resolve inside the workspace root.`,
      };
    }
    return {
      ok: false,
      error: `Folder does not exist or is not a directory: ${folderPath}`,
    };
  }

  return { ok: true, resolvedFolder };
}

function validateUrl(targetUrl) {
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

  return {
    ok: true,
    targetUrl: parsedUrl.origin + (parsedUrl.pathname === "/" ? "" : parsedUrl.pathname),
  };
}

function validateTarget(targetUrl, folderPath) {
  const urlCheck = validateUrl(targetUrl);
  if (!urlCheck.ok) return urlCheck;

  const folderCheck = validateFolder(folderPath);
  if (!folderCheck.ok) return folderCheck;

  return {
    ok: true,
    targetUrl: urlCheck.targetUrl,
    resolvedFolder: folderCheck.resolvedFolder,
  };
}

module.exports = {
  WORKSPACE_ROOT,
  BACKEND_DIR,
  validateUrl,
  validateFolder,
  validateTarget,
};
