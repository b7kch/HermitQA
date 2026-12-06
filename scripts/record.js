const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const ROOT_DIR = path.resolve(__dirname, "..");
const BACKEND_DIR = path.join(ROOT_DIR, "backend");
const BACKEND_SCREENSHOTS_DIR = path.join(BACKEND_DIR, "screenshots");
const DEMO_OUT_DIR = path.join(ROOT_DIR, "frontend", "public", "demo");
const DEMO_SCREENSHOTS_DIR = path.join(DEMO_OUT_DIR, "screenshots");

function waitForServer(url, timeoutMs = 12000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    async function poll() {
      try {
        const res = await fetch(url);
        if (res.ok) return resolve();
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

function startProcess(scriptPath, cwd) {
  const fallbackModules = path.join(ROOT_DIR, "demo-app", "node_modules");
  const env = {
    ...process.env,
    NODE_PATH: process.env.NODE_PATH
      ? `${process.env.NODE_PATH}${path.delimiter}${fallbackModules}`
      : fallbackModules,
  };
  const child = spawn(process.execPath, [scriptPath], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.on("data", (d) => process.stderr.write(`[${path.basename(cwd)}] ${d}`));
  return child;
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

async function runAudit(url, folderPath) {
  const res = await fetch("http://127.0.0.1:5000/api/audit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, folderPath }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Audit failed (${res.status}): ${data.error || JSON.stringify(data)}`);
  }
  return data;
}

function copyAndRewriteScreenshots(auditRun) {
  const rewrittenIssues = auditRun.issues.map((issue) => {
    if (!issue.beforeScreenshot) return issue;
    const filename = path.basename(issue.beforeScreenshot);
    const src = path.join(BACKEND_SCREENSHOTS_DIR, filename);
    const dest = path.join(DEMO_SCREENSHOTS_DIR, filename);
    if (!fs.existsSync(src)) {
      throw new Error(`Referenced screenshot missing: ${src}`);
    }
    fs.copyFileSync(src, dest);
    return {
      ...issue,
      beforeScreenshot: `./demo/screenshots/${filename}`,
    };
  });

  return {
    ...auditRun,
    issues: rewrittenIssues,
  };
}

async function main() {
  fs.mkdirSync(DEMO_SCREENSHOTS_DIR, { recursive: true });
  for (const existing of fs.readdirSync(DEMO_SCREENSHOTS_DIR)) {
    if (existing.endsWith(".png")) {
      fs.unlinkSync(path.join(DEMO_SCREENSHOTS_DIR, existing));
    }
  }

  const backendProc = startProcess(path.join(BACKEND_DIR, "server.js"), BACKEND_DIR);
  let targetProc = null;

  try {
    await waitForServer("http://127.0.0.1:5000/api/history");

    // 1. Audit demo-app
    console.log("Starting demo-app on port 4000...");
    targetProc = startProcess(path.join(ROOT_DIR, "demo-app", "server.js"), path.join(ROOT_DIR, "demo-app"));
    await waitForServer("http://127.0.0.1:4000/api/health");

    console.log("Running audit against demo-app...");
    const rawRun1 = await runAudit("http://localhost:4000", "demo-app");
    const run1 = copyAndRewriteScreenshots(rawRun1);
    fs.writeFileSync(path.join(DEMO_OUT_DIR, "run-001.json"), JSON.stringify(run1, null, 2), "utf8");

    await stopProcess(targetProc);
    targetProc = null;
    await new Promise((r) => setTimeout(r, 500));

    // 2. Audit demo-app-fixed
    console.log("Starting demo-app-fixed on port 4000...");
    targetProc = startProcess(
      path.join(ROOT_DIR, "demo-app-fixed", "server.js"),
      path.join(ROOT_DIR, "demo-app-fixed")
    );
    await waitForServer("http://127.0.0.1:4000/api/health");

    console.log("Running audit against demo-app-fixed...");
    const rawRun2 = await runAudit("http://localhost:4000", "demo-app-fixed");
    const run2 = copyAndRewriteScreenshots(rawRun2);
    fs.writeFileSync(path.join(DEMO_OUT_DIR, "run-002-fixed.json"), JSON.stringify(run2, null, 2), "utf8");

    console.log(`Recorded run-001.json: ${run1.releaseGate} (${run1.issues.length} issues)`);
    console.log(`Recorded run-002-fixed.json: ${run2.releaseGate} (${run2.issues.length} issues)`);
  } finally {
    await stopProcess(targetProc);
    await stopProcess(backendProc);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
