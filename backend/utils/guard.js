const fs = require("fs");
const path = require("path");

const DEFAULT_WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");
const BACKEND_DIR = path.resolve(__dirname, "..");

const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1"]);

function getWorkspaceRoot() {
  const override = process.env.HERMITQA_WORKSPACE;
  if (override && typeof override === "string" && override.trim()) {
    const resolved = path.resolve(override.trim());
    try {
      return fs.realpathSync(resolved);
    } catch {
      return resolved;
    }
  }
  try {
    return fs.realpathSync(DEFAULT_WORKSPACE_ROOT);
  } catch {
    return DEFAULT_WORKSPACE_ROOT;
  }
}

const IS_WIN = process.platform === "win32";

function resolveCanonical(targetPath) {
  const resolved = path.resolve(targetPath);
  try {
    return fs.realpathSync(resolved);
  } catch {
    const tail = [];
    let curr = resolved;
    while (true) {
      const parent = path.dirname(curr);
      if (parent === curr) return resolved;
      tail.unshift(path.basename(curr));
      curr = parent;
      try {
        return path.join(fs.realpathSync(curr), ...tail);
      } catch {
        // continue walking up
      }
    }
  }
}

function normalizeForCompare(p) {
  return IS_WIN ? p.toLowerCase() : p;
}

function isInsideRoot(root, target) {
  const normRoot = normalizeForCompare(resolveCanonical(root));
  const normTarget = normalizeForCompare(resolveCanonical(target));
  const normRootWithSep = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep;
  return normTarget !== normRoot && normTarget.startsWith(normRootWithSep);
}

function validateFolder(folderPath) {
  if (!folderPath || typeof folderPath !== "string") {
    return { ok: false, error: "folderPath is required." };
  }

  const workspaceRoot = getWorkspaceRoot();
  const trimmed = folderPath.trim();
  if (!trimmed) {
    return { ok: false, error: "folderPath is required." };
  }
  const candidates =
    workspaceRoot === DEFAULT_WORKSPACE_ROOT || workspaceRoot === fs.realpathSync(DEFAULT_WORKSPACE_ROOT)
      ? [path.resolve(BACKEND_DIR, trimmed), path.resolve(workspaceRoot, trimmed)]
      : [path.resolve(workspaceRoot, trimmed)];

  let resolvedFolder = null;
  for (const candidate of candidates) {
    if (!isInsideRoot(workspaceRoot, candidate)) continue;
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isDirectory()) continue;
    let realCandidate;
    try {
      realCandidate = fs.realpathSync(candidate);
    } catch {
      continue;
    }
    if (isInsideRoot(workspaceRoot, realCandidate)) {
      resolvedFolder = realCandidate;
      break;
    }
  }

  if (!resolvedFolder) {
    const primary = candidates[0];
    if (!isInsideRoot(workspaceRoot, primary)) {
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

  if (parsedUrl.username || parsedUrl.password) {
    return { ok: false, error: "URL must not contain credentials." };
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
  WORKSPACE_ROOT: DEFAULT_WORKSPACE_ROOT,
  BACKEND_DIR,
  getWorkspaceRoot,
  validateUrl,
  validateFolder,
  validateTarget,
};
