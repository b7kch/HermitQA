const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { spawn } = require("child_process");
const { chromium } = require("playwright");
const { runSast } = require("./sast");
const { runDast } = require("./dast");

const SCREENSHOTS_DIR = path.resolve(__dirname, "..", "screenshots");

const COUPON_FIX_EDIT = [
  {
    file: "server.js",
    find: `app.post("/api/apply-coupon", (req, res) => {
  try {
    const rawCode = req.body.code;
    if (rawCode.trim() === "") {
      throw new Error("Coupon processing failed: empty coupon code");
    }`,
    replace: `app.post("/api/apply-coupon", (req, res) => {
  try {
    const rawCode = req.body && typeof req.body.code === "string" ? req.body.code : "";
    if (rawCode.trim() === "") {
      return res.status(400).json({ valid: false, error: "Coupon code is required." });
    }`,
  },
];

function copyDirExcludingNodeModules(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirExcludingNodeModules(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function waitForServer(url, timeoutMs = 8000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    async function poll() {
      try {
        const res = await fetch(url);
        if (res.ok) return resolve(true);
      } catch {
        // retry
      }
      if (Date.now() - start > timeoutMs) {
        return reject(new Error(`Timed out waiting for ${url}`));
      }
      setTimeout(poll, 200);
    }
    poll();
  });
}

function stopProcess(child) {
  return new Promise((resolve) => {
    if (!child || child.killed) return resolve();
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
    setTimeout(() => {
      if (!child.killed) child.kill("SIGKILL");
      resolve();
    }, 1500);
  });
}

async function probeBaseline2xx(baseUrl) {
  const checks = [
    { name: "GET /", url: `${baseUrl}/`, method: "GET" },
    { name: "GET /api/health", url: `${baseUrl}/api/health`, method: "GET" },
    {
      name: "POST /api/apply-coupon (SAVE20)",
      url: `${baseUrl}/api/apply-coupon`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "SAVE20" }),
    },
    {
      name: "POST /api/checkout",
      url: `${baseUrl}/api/checkout`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Ada", email: "ada@example.com", coupon: "SAVE20", note: "ok" }),
    },
  ];

  const results = [];
  for (const c of checks) {
    try {
      const res = await fetch(c.url, {
        method: c.method,
        headers: c.headers,
        body: c.body,
      });
      results.push({ name: c.name, ok: res.status >= 200 && res.status < 300, status: res.status });
    } catch {
      results.push({ name: c.name, ok: false, status: 0 });
    }
  }
  return results;
}

async function verifyPatch({
  sourceFolder,
  baselineUrl = "http://127.0.0.1:4000",
  issueType = "API_500",
  edits = COUPON_FIX_EDIT,
  runId = `ver_${Date.now()}`,
}) {
  const gates = [
    { name: "patch_valid", passed: false },
    { name: "syntax", passed: false },
    { name: "app_boots", passed: false },
    { name: "bug_gone", passed: false },
    { name: "no_regressions", passed: false },
    { name: "behavior_preserved", passed: false },
  ];

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-verify-"));
  let child = null;

  try {
    // Baseline audit & 2xx checks on original running app
    const baseSast = runSast(sourceFolder);
    const baseDast = await runDast(baselineUrl, `${runId}_base`);
    const baselineKeys = new Set(
      [...baseSast.issues, ...baseDast.issues].map((i) => `${i.issueType}::${i.target}`)
    );
    const baselineProbes = await probeBaseline2xx(baselineUrl);

    // Copy to temp directory
    copyDirExcludingNodeModules(sourceFolder, tempDir);

    // Force temp copy to listen on port 4001
    const tempConfig = path.join(tempDir, "config.js");
    if (fs.existsSync(tempConfig)) {
      const cfg = fs.readFileSync(tempConfig, "utf8");
      fs.writeFileSync(tempConfig, cfg.replace(/PORT:\s*4000/, "PORT: 4001"), "utf8");
    }

    // Gate 1: patch_valid
    const diffChunks = [];
    const patchedJsFiles = new Set();
    let patchValid = Array.isArray(edits) && edits.length > 0;
    for (const edit of edits || []) {
      const targetFile = path.resolve(tempDir, edit.file);
      if (!targetFile.startsWith(tempDir) || !fs.existsSync(targetFile)) {
        patchValid = false;
        break;
      }
      const content = fs.readFileSync(targetFile, "utf8");
      const firstIdx = content.indexOf(edit.find);
      const lastIdx = content.lastIndexOf(edit.find);
      if (firstIdx === -1 || firstIdx !== lastIdx) {
        patchValid = false;
        break;
      }
      const updated = content.replace(edit.find, edit.replace);
      fs.writeFileSync(targetFile, updated, "utf8");
      if (targetFile.endsWith(".js")) patchedJsFiles.add(targetFile);
      diffChunks.push(`--- a/${edit.file}\n+++ b/${edit.file}\n- ${edit.find.replace(/\n/g, "\n- ")}\n+ ${edit.replace.replace(/\n/g, "\n+ ")}`);
    }
    gates[0].passed = patchValid;
    if (!patchValid) {
      return { verified: false, label: "Verified by re-audit", gates, diff: "", afterScreenshot: null };
    }

    // Gate 2: syntax
    let syntaxOk = true;
    for (const jsFile of patchedJsFiles) {
      try {
        new vm.Script(fs.readFileSync(jsFile, "utf8"), { filename: jsFile });
      } catch {
        syntaxOk = false;
        break;
      }
    }
    gates[1].passed = syntaxOk;
    if (!syntaxOk) {
      return {
        verified: false,
        label: "Verified by re-audit",
        gates,
        diff: diffChunks.join("\n\n"),
        afterScreenshot: null,
      };
    }

    // Gate 3: app_boots on port 4001
    const fallbackModules = path.join(sourceFolder, "node_modules");
    child = spawn(process.execPath, [path.join(tempDir, "server.js")], {
      cwd: tempDir,
      env: { ...process.env, NODE_PATH: fallbackModules },
      stdio: ["ignore", "pipe", "pipe"],
    });

    try {
      await waitForServer("http://127.0.0.1:4001/api/health", 8000);
      gates[2].passed = true;
    } catch {
      gates[2].passed = false;
      return {
        verified: false,
        label: "Verified by re-audit",
        gates,
        diff: diffChunks.join("\n\n"),
        afterScreenshot: null,
      };
    }

    // Gate 4 & 5: re-audit temp copy -> bug_gone & no_regressions
    const afterSast = runSast(tempDir);
    const afterDast = await runDast("http://127.0.0.1:4001", `${runId}_after`);
    const afterIssues = [...afterSast.issues, ...afterDast.issues];

    gates[3].passed = !afterIssues.some((i) => i.issueType === issueType);

    const hasRegression = afterIssues.some((i) => {
      const normalizedTarget = i.target.replace("127.0.0.1:4001", "127.0.0.1:4000");
      return !baselineKeys.has(`${i.issueType}::${normalizedTarget}`) && !baselineKeys.has(`${i.issueType}::${i.target}`);
    });
    gates[4].passed = !hasRegression;

    // Gate 6: behavior_preserved
    const afterProbes = await probeBaseline2xx("http://127.0.0.1:4001");
    const behaviorOk = baselineProbes.every((bp, idx) => !bp.ok || afterProbes[idx].ok);
    gates[5].passed = behaviorOk;

    // Capture verified afterScreenshot
    if (!fs.existsSync(SCREENSHOTS_DIR)) {
      fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    }
    const browser = await chromium.launch({ headless: true });
    let afterScreenshot = null;
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto("http://127.0.0.1:4001/", { waitUntil: "networkidle", timeout: 8000 });
      await page.locator("#coupon-input").fill("");
      await page.locator("#apply-coupon-btn").click();
      await page.waitForTimeout(300);
      const shotName = `${runId}_verified_after.png`;
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, shotName), type: "png" });
      afterScreenshot = `/screenshots/${shotName}`;
    } finally {
      await browser.close();
    }

    const verified = gates.every((g) => g.passed);
    return {
      verified,
      label: "Verified by re-audit",
      gates,
      diff: diffChunks.join("\n\n"),
      afterScreenshot,
    };
  } finally {
    await stopProcess(child);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors
    }
  }
}

module.exports = {
  COUPON_FIX_EDIT,
  verifyPatch,
};
