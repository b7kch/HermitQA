const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { execFile, spawn } = require("child_process");
const { chromium } = require("playwright");
const { runSast } = require("./sast");
const { runDast } = require("./dast");
const { FIX_TEMPLATES } = require("../templates/fixTemplates");

const IS_WIN = process.platform === "win32";
const SCREENSHOTS_DIR = path.resolve(__dirname, "..", "screenshots");
const XSS_CANARY = '<img src=x onerror="window.__XSS_HIT=true">';

function normalizeForCompare(p) {
  return IS_WIN ? p.toLowerCase() : p;
}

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

function waitForServer(url, timeoutMs = 8000, child = null) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    async function poll() {
      if (child && (child.exitCode !== null || child.signalCode !== null)) {
        return reject(new Error(`Server process exited early (${child.exitCode ?? child.signalCode})`));
      }
      try {
        const res = await fetch(url);
        if (res.ok) return resolve(true);
      } catch {
        // retry
      }
      if (child && (child.exitCode !== null || child.signalCode !== null)) {
        return reject(new Error(`Server process exited early (${child.exitCode ?? child.signalCode})`));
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
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      return resolve();
    }
    let settled = false;
    let timer = null;
    const done = () => {
      if (!settled) {
        settled = true;
        if (timer) clearTimeout(timer);
        resolve();
      }
    };
    const onExit = () => done();
    child.once("exit", onExit);

    if (IS_WIN && Number.isInteger(child.pid) && child.pid > 0) {
      execFile(
        "taskkill",
        ["/F", "/T", "/PID", String(child.pid)],
        { timeout: 5000, shell: false },
        () => {
          if (settled) return;
          timer = setTimeout(() => {
            child.removeListener("exit", onExit);
            done();
          }, 300);
          if (typeof timer.unref === "function") timer.unref();
        }
      );
    } else {
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
      timer = setTimeout(() => {
        child.removeListener("exit", onExit);
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }
        done();
      }, 1500);
      if (typeof timer.unref === "function") timer.unref();
    }
  });
}

async function probeBaseline2xx(baseUrl, sourceFolder) {
  const serverPath = path.join(sourceFolder, "server.js");
  const serverSrc = fs.existsSync(serverPath) ? fs.readFileSync(serverPath, "utf8") : "";

  const checks = [{ name: "GET /", url: `${baseUrl}/`, method: "GET" }];

  if (serverSrc.includes("/api/health")) {
    checks.push({ name: "GET /api/health", url: `${baseUrl}/api/health`, method: "GET" });
  }
  if (serverSrc.includes("/api/cart")) {
    checks.push({ name: "GET /api/cart", url: `${baseUrl}/api/cart`, method: "GET" });
  }
  if (serverSrc.includes("/api/apply-coupon")) {
    checks.push({
      name: "POST /api/apply-coupon (SAVE20)",
      url: `${baseUrl}/api/apply-coupon`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "SAVE20" }),
    });
  }
  if (serverSrc.includes("/api/checkout")) {
    checks.push({
      name: "POST /api/checkout",
      url: `${baseUrl}/api/checkout`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Ada", email: "ada@example.com", coupon: "SAVE20", note: "ok" }),
    });
  }
  if (serverSrc.includes("/api/notes")) {
    checks.push({ name: "GET /api/notes", url: `${baseUrl}/api/notes`, method: "GET" });
    checks.push({
      name: "POST /api/notes (valid)",
      url: `${baseUrl}/api/notes`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Baseline note", body: "Check 2xx", tag: "general" }),
    });
  }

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
  edits,
  runId = `ver_${Date.now()}`,
}) {
  const resolvedEdits = edits || FIX_TEMPLATES[issueType]?.edits || [];
  const gates = [];
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-verify-"));
  let child = null;

  try {
    const baseSast = await runSast(sourceFolder);
    const baseDast = await runDast(baselineUrl, `${runId}_base`, { latencyBudgetMs: 5000 });
    const baselineKeys = new Set(
      [...baseSast.issues, ...baseDast.issues].map((i) => `${i.issueType}::${i.target}`)
    );
    const baselineProbes = await probeBaseline2xx(baselineUrl, sourceFolder);

    copyDirExcludingNodeModules(sourceFolder, tempDir);

    const tempConfig = path.join(tempDir, "config.js");
    if (fs.existsSync(tempConfig)) {
      const cfg = fs.readFileSync(tempConfig, "utf8");
      fs.writeFileSync(tempConfig, cfg.replace(/PORT:\s*4000/, "PORT: 4001"), "utf8");
    }

    // Gate 1: patch_valid
    const realTempDir = fs.realpathSync(tempDir);
    const normTempDir = normalizeForCompare(realTempDir);
    const normTempDirWithSep = normTempDir.endsWith(path.sep) ? normTempDir : normTempDir + path.sep;
    const diffChunks = [];
    const patchedJsFiles = new Set();
    let patchDetail = "Exact find/replace matched once per edit.";
    let patchValid = Array.isArray(resolvedEdits) && resolvedEdits.length > 0;
    for (const edit of resolvedEdits) {
      const targetFile = path.resolve(realTempDir, String(edit.file || ""));
      const normTarget = normalizeForCompare(targetFile);
      if (
        normTarget === normTempDir ||
        !normTarget.startsWith(normTempDirWithSep) ||
        !fs.existsSync(targetFile)
      ) {
        patchValid = false;
        patchDetail = `Target file missing or outside temp dir: ${edit.file}`;
        break;
      }
      let realTargetFile;
      try {
        realTargetFile = fs.realpathSync(targetFile);
      } catch {
        patchValid = false;
        patchDetail = `Target file missing or outside temp dir: ${edit.file}`;
        break;
      }
      const normRealTarget = normalizeForCompare(realTargetFile);
      if (normRealTarget === normTempDir || !normRealTarget.startsWith(normTempDirWithSep)) {
        patchValid = false;
        patchDetail = `Target file resolves outside temp dir: ${edit.file}`;
        break;
      }
      const rawContent = fs.readFileSync(realTargetFile, "utf8");
      const content = rawContent.replace(/\r\n/g, "\n");
      const findText = edit.find.replace(/\r\n/g, "\n");
      const replaceText = edit.replace.replace(/\r\n/g, "\n");
      const firstIdx = content.indexOf(findText);
      const lastIdx = content.lastIndexOf(findText);
      if (firstIdx === -1 || firstIdx !== lastIdx) {
        patchValid = false;
        patchDetail = `Find block did not match uniquely in ${edit.file}.`;
        break;
      }
      const updated = content.replace(findText, replaceText);
      fs.writeFileSync(realTargetFile, updated, "utf8");
      if (realTargetFile.endsWith(".js")) patchedJsFiles.add(realTargetFile);
      diffChunks.push(
        `--- a/${edit.file}\n+++ b/${edit.file}\n- ${findText.replace(/\n/g, "\n- ")}\n+ ${replaceText.replace(/\n/g, "\n+ ")}`
      );
    }
    gates.push({ name: "patch_valid", passed: patchValid, detail: patchDetail });
    if (!patchValid) {
      return { verified: false, label: "Verified by re-audit", gates, diff: "", afterScreenshot: null };
    }

    // Gate 2: syntax
    let syntaxOk = true;
    let syntaxDetail = "All patched JS files parsed cleanly.";
    for (const jsFile of patchedJsFiles) {
      try {
        new vm.Script(fs.readFileSync(jsFile, "utf8"), { filename: jsFile });
      } catch (err) {
        syntaxOk = false;
        syntaxDetail = `${path.basename(jsFile)}: ${err.message}`;
        break;
      }
    }
    gates.push({ name: "syntax", passed: syntaxOk, detail: syntaxDetail });
    if (!syntaxOk) {
      return {
        verified: false,
        label: "Verified by re-audit",
        gates,
        diff: diffChunks.join("\n\n"),
        afterScreenshot: null,
      };
    }

    // Gate 3: app_boots
    const fallbackModules = path.join(sourceFolder, "node_modules");
    child = spawn(process.execPath, [path.join(tempDir, "server.js")], {
      cwd: tempDir,
      shell: false,
      env: { ...process.env, PORT: "4001", NODE_PATH: fallbackModules },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdoutTail = "";
    let stderrTail = "";
    if (child.stdout) {
      child.stdout.on("data", (chunk) => {
        stdoutTail = (stdoutTail + chunk.toString()).slice(-16384);
      });
    }
    if (child.stderr) {
      child.stderr.on("data", (chunk) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-16384);
      });
    }

    try {
      await waitForServer("http://127.0.0.1:4001/", 8000, child);
      gates.push({ name: "app_boots", passed: true, detail: "Temp copy booted on port 4001." });
    } catch (err) {
      const logTail = (stderrTail || stdoutTail).trim();
      gates.push({
        name: "app_boots",
        passed: false,
        detail: logTail ? `${err.message} (${logTail.slice(-400)})` : err.message,
      });
      return {
        verified: false,
        label: "Verified by re-audit",
        gates,
        diff: diffChunks.join("\n\n"),
        afterScreenshot: null,
      };
    }

    // Gate 4: bug_gone
    const ISSUE_ALIASES = {
      HARDCODED_KEY: ["HARDCODED_SECRET"],
      MISSING_HEADERS_CORS: ["MISSING_SECURITY_HEADERS"],
      XSS: ["DOM_XSS", "UNSAFE_PATTERN"],
      DOM_XSS: ["DOM_XSS", "UNSAFE_PATTERN"],
    };
    const targetTypes = new Set([issueType, ...(ISSUE_ALIASES[issueType] || [])]);
    const afterSast = await runSast(tempDir);
    const afterDast = await runDast("http://127.0.0.1:4001", `${runId}_after`, { latencyBudgetMs: 5000 });
    const afterIssues = [...afterSast.issues, ...afterDast.issues];
    const bugGone = !afterIssues.some((i) => targetTypes.has(i.issueType));
    gates.push({
      name: "bug_gone",
      passed: bugGone,
      detail: bugGone
        ? `${issueType} no longer detected on port 4001.`
        : `${issueType} still present after patch.`,
    });
    if (!bugGone) {
      return {
        verified: false,
        label: "Verified by re-audit",
        gates,
        diff: diffChunks.join("\n\n"),
        afterScreenshot: null,
      };
    }

    // Gate 5: no_regressions
    const baseOrigin = new URL(baselineUrl).origin;
    const newIssues = afterIssues.filter((i) => {
      if (i.issueType === "LATENCY_BUDGET_EXCEEDED") return false;
      const normalizedTarget = i.target.replace("http://127.0.0.1:4001", baseOrigin);
      return (
        !baselineKeys.has(`${i.issueType}::${normalizedTarget}`) &&
        !baselineKeys.has(`${i.issueType}::${i.target}`)
      );
    });
    const noRegressions = newIssues.length === 0;
    gates.push({
      name: "no_regressions",
      passed: noRegressions,
      detail: noRegressions
        ? "Zero new findings introduced by patch."
        : `New finding introduced: ${newIssues.map((n) => n.issueType).join(", ")}`,
    });
    if (!noRegressions) {
      return {
        verified: false,
        label: "Verified by re-audit",
        gates,
        diff: diffChunks.join("\n\n"),
        afterScreenshot: null,
      };
    }

    // Gate 6: behavior_preserved
    const afterProbes = await probeBaseline2xx("http://127.0.0.1:4001", tempDir);
    const broken = baselineProbes.filter((bp, idx) => bp.ok && !afterProbes[idx].ok);
    const behaviorOk = broken.length === 0;
    gates.push({
      name: "behavior_preserved",
      passed: behaviorOk,
      detail: behaviorOk
        ? `All ${baselineProbes.filter((b) => b.ok).length} baseline 2xx endpoints still return 2xx.`
        : `Broken endpoint(s): ${broken
            .map((b) => `${b.name} (was ${b.status}, now ${afterProbes[baselineProbes.indexOf(b)].status})`)
            .join("; ")}`,
    });

    // Capture verified afterScreenshot
    if (!fs.existsSync(SCREENSHOTS_DIR)) {
      fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    }
    let browser = null;
    let page = null;
    let afterScreenshot = null;
    try {
      browser = await chromium.launch({ headless: true });
      const vp = issueType === "MOBILE_OVERFLOW" ? { width: 375, height: 812 } : { width: 1280, height: 800 };
      page = await browser.newPage({ viewport: vp });
      await page.goto("http://127.0.0.1:4001/", { waitUntil: "networkidle", timeout: 8000 });
      if (issueType === "API_500" && (await page.locator("#coupon-input").count()) > 0) {
        await page.locator("#coupon-input").fill("");
        await page.locator("#apply-coupon-btn").click();
        await page.waitForTimeout(300);
      } else if (issueType === "DOM_XSS" && (await page.locator("#order-note").count()) > 0) {
        await page.locator("#order-note").fill(XSS_CANARY);
        await page.waitForTimeout(250);
      }
      const shotName = `${runId}_${issueType.toLowerCase()}_verified_after.png`;
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, shotName), type: "png" });
      afterScreenshot = `/screenshots/${shotName}`;
    } finally {
      await page?.close().catch(() => {});
      await browser?.close().catch(() => {});
    }

    return {
      verified: gates.every((g) => g.passed),
      label: "Verified by re-audit",
      gates,
      diff: diffChunks.join("\n\n"),
      afterScreenshot,
    };
  } finally {
    await stopProcess(child);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // ignore temp cleanup errors
    }
  }
}

module.exports = {
  COUPON_FIX_EDIT: FIX_TEMPLATES.API_500.edits,
  verifyPatch,
};
