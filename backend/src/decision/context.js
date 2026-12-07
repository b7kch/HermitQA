const fs = require("fs");
const path = require("path");

const IGNORED_DIRS = new Set(["node_modules", ".git", "screenshots", "data", "dist", "build"]);

function scanFolderStats(rootDir) {
  let sizeBytes = 0;
  let jsFileCount = 0;
  let htmlFileCount = 0;
  let formCount = 0;
  let hasTests = false;

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "test" || entry.name === "tests") hasTests = true;
        walk(full);
      } else if (entry.isFile()) {
        sizeBytes += fs.statSync(full).size;
        if (entry.name.endsWith(".js") || entry.name.endsWith(".mjs") || entry.name.endsWith(".cjs")) {
          jsFileCount += 1;
          if (/\.test\.(js|mjs)$/.test(entry.name)) hasTests = true;
        }
        if (entry.name.endsWith(".html")) {
          htmlFileCount += 1;
          const html = fs.readFileSync(full, "utf8");
          const matches = html.match(/<form\b/gi);
          if (matches) formCount += matches.length;
        }
      }
    }
  }

  if (rootDir && fs.existsSync(rootDir)) {
    walk(rootDir);
  }
  return { sizeKb: Math.round(sizeBytes / 1024), jsFileCount, htmlFileCount, formCount, hasTests };
}

/**
 * Build a structured project context from disk and runtime metadata.
 * @param {string} folder
 * @param {{ booted?: boolean, routeCount?: number, formCount?: number }} [runtime]
 */
function buildContext(folder, runtime = {}) {
  const stats = scanFolderStats(folder);
  const pkgPath = path.join(folder, "package.json");
  let pkg = null;
  if (fs.existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    } catch {
      pkg = null;
    }
  }

  const hasStartScript = Boolean(pkg?.scripts && typeof pkg.scripts.start === "string" && pkg.scripts.start.trim());
  const hasLockfile = fs.existsSync(path.join(folder, "package-lock.json"));
  const hasExpress = Boolean(pkg?.dependencies?.express || pkg?.devDependencies?.express);

  let stack = "unknown";
  if (hasExpress) stack = "express";
  else if (stats.htmlFileCount > 0) stack = "static";

  const hasTests = stats.hasTests || Boolean(pkg?.scripts?.test && !pkg.scripts.test.includes("no test specified"));

  return {
    stack,
    hasStartScript,
    hasLockfile,
    hasTests,
    routeCount: Number(runtime.routeCount ?? 0),
    formCount: Number(runtime.formCount ?? stats.formCount),
    booted: Boolean(runtime.booted),
    sizeKb: stats.sizeKb,
    jsFileCount: stats.jsFileCount,
  };
}

module.exports = { buildContext };
