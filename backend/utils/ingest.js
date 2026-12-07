const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");
const CLONES_ROOT = path.join(WORKSPACE_ROOT, "clones");
const OWNER_REPO_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const MAX_BYTES = 100 * 1024 * 1024;
const MAX_FILES = 5000;

function parseRepoUrl(input) {
  if (!input || typeof input !== "string") {
    throw new Error("Repository URL is required.");
  }
  const trimmed = input.trim();

  // Optional offline local repo path when ALLOW_LOCAL_REPOS=true
  if (process.env.ALLOW_LOCAL_REPOS === "true" && path.isAbsolute(trimmed)) {
    if (!fs.existsSync(trimmed) || !fs.statSync(trimmed).isDirectory()) {
      throw new Error(`Local repo directory does not exist: ${trimmed}`);
    }
    const repo = path.basename(trimmed);
    return {
      owner: "local",
      repo,
      cloneUrl: trimmed,
      isLocal: true,
    };
  }

  if (trimmed.includes("@") || trimmed.includes("?")) {
    throw new Error("Repository URL must not contain credentials (@) or query strings (?).");
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid repository URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Only https://github.com/<owner>/<repo> URLs are allowed.");
  }
  if (parsed.hostname.toLowerCase() !== "github.com") {
    throw new Error("Only github.com repositories are allowed.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Repository URL must not contain credentials, query strings, or fragments.");
  }

  const parts = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length !== 2) {
    throw new Error("URL must match https://github.com/<owner>/<repo>.");
  }

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  if (!OWNER_REPO_RE.test(owner) || !OWNER_REPO_RE.test(repo)) {
    throw new Error("Invalid GitHub owner or repository name.");
  }

  return {
    owner,
    repo,
    cloneUrl: `https://github.com/${owner}/${repo}.git`,
    isLocal: false,
  };
}

function inspectAndStripSymlinks(rootDir) {
  let fileCount = 0;
  let totalBytes = 0;

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const stat = fs.lstatSync(fullPath);

      if (stat.isSymbolicLink()) {
        fs.unlinkSync(fullPath);
        continue;
      }

      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile()) {
        fileCount += 1;
        totalBytes += stat.size;
        if (fileCount > MAX_FILES) {
          throw new Error(`Repository exceeds maximum file limit (${MAX_FILES} files).`);
        }
        if (totalBytes > MAX_BYTES) {
          throw new Error(`Repository exceeds maximum size limit (100 MB).`);
        }
      }
    }
  }

  walk(rootDir);
  return { fileCount, totalBytes };
}

async function cloneRepo(parsed) {
  fs.mkdirSync(CLONES_ROOT, { recursive: true });
  const safeName = `${parsed.owner}-${parsed.repo}-${Date.now()}`;
  const cloneDir = path.join(CLONES_ROOT, safeName);

  try {
    await execFileAsync(
      "git",
      ["clone", "--depth", "1", "--single-branch", "--no-tags", parsed.cloneUrl, cloneDir],
      {
        timeout: 60000,
        maxBuffer: 2 * 1024 * 1024,
        shell: false,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      }
    );

    const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], {
      cwd: cloneDir,
      timeout: 10000,
      maxBuffer: 1024 * 1024,
      shell: false,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    const commit = stdout.trim();

    const stats = inspectAndStripSymlinks(cloneDir);
    return {
      cloneDir,
      commit,
      ...stats,
    };
  } catch (err) {
    cleanupClone(cloneDir);
    throw err;
  }
}

function cleanupClone(dir) {
  if (!dir || typeof dir !== "string") {
    throw new Error("Refusing cleanup: invalid directory path.");
  }
  const resolved = path.resolve(dir);
  const relative = path.relative(CLONES_ROOT, resolved);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Refusing cleanup: "${dir}" is outside ${CLONES_ROOT}.`);
  }
  if (fs.existsSync(resolved)) {
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return true;
}

module.exports = {
  WORKSPACE_ROOT,
  CLONES_ROOT,
  parseRepoUrl,
  cloneRepo,
  cleanupClone,
};
