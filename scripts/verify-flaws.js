/* global window, document */
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { ensureDemoFixtures } = require("../backend/utils/fixtures");

const ROOT_DIR = path.resolve(__dirname, "..");

function loadPlaywright() {
  const candidates = [
    path.join(ROOT_DIR, "node_modules", "playwright"),
    path.join(ROOT_DIR, "backend", "node_modules", "playwright"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return require(candidate);
    }
  }
  return require("playwright");
}

function waitForServer(url, timeoutMs = 10000) {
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

function startApp(appDir) {
  const serverPath = path.join(appDir, "server.js");
  const fallbackModules = path.join(ROOT_DIR, "demo-app", "node_modules");
  const env = {
    ...process.env,
    NODE_PATH: process.env.NODE_PATH
      ? `${process.env.NODE_PATH}${path.delimiter}${fallbackModules}`
      : fallbackModules,
  };
  const child = spawn(process.execPath, [serverPath], {
    cwd: appDir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.on("data", (d) => process.stderr.write(`[${path.basename(appDir)}] ${d}`));
  return child;
}

function stopApp(child) {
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

async function checkApp(name, appDir, playwright) {
  const results = [];

  // Flaw 1: Hardcoded sk-demo- key in config.js (file check)
  const configContent = fs.readFileSync(path.join(appDir, "config.js"), "utf8");
  const hasHardcodedKey = /["']sk-demo-[A-Za-z0-9]+["']/.test(configContent);
  results.push({ id: 1, name: "Hardcoded API key in config.js", present: hasHardcodedKey });

  // Flaw 3: innerHTML usage in public/app.js (file check)
  const appJsContent = fs.readFileSync(path.join(appDir, "public", "app.js"), "utf8");
  const hasInnerHtml = /\.innerHTML\s*=/.test(appJsContent);
  results.push({ id: 3, name: "innerHTML XSS in public/app.js", present: hasInnerHtml });

  const child = startApp(appDir);
  try {
    await waitForServer("http://127.0.0.1:4000/api/health");

    // Flaw 2: Missing CSP / X-Frame-Options and wildcard CORS (HTTP check)
    const homeRes = await fetch("http://127.0.0.1:4000/");
    const csp = homeRes.headers.get("content-security-policy");
    const xfo = homeRes.headers.get("x-frame-options");
    const acao = homeRes.headers.get("access-control-allow-origin");
    const hasHeaderFlaw = !csp || !xfo || acao === "*";
    results.push({ id: 2, name: "Missing security headers / wildcard CORS", present: hasHeaderFlaw });

    // Flaw 4: Empty POST /api/apply-coupon returns 500 with stack trace (HTTP check)
    const couponRes = await fetch("http://127.0.0.1:4000/api/apply-coupon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const couponBody = await couponRes.json().catch(() => ({}));
    const has500Flaw = couponRes.status === 500 && Boolean(couponBody.stack);
    results.push({ id: 4, name: "POST /api/apply-coupon 500 + stack trace", present: has500Flaw });

    // Flaw 5: Horizontal overflow at 375px viewport (Playwright check)
    const browser = await playwright.chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
      await page.goto("http://127.0.0.1:4000/", { waitUntil: "networkidle" });
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      const hasOverflowFlaw = overflow.scrollWidth > overflow.innerWidth;
      results.push({
        id: 5,
        name: `375px horizontal overflow (${overflow.scrollWidth}px vs ${overflow.innerWidth}px)`,
        present: hasOverflowFlaw,
      });
    } finally {
      await browser.close();
    }
  } finally {
    await stopApp(child);
  }

  results.sort((a, b) => a.id - b.id);
  const count = results.filter((r) => r.present).length;
  console.log(`\n${name}: ${count} of 5 flaws present`);
  for (const r of results) {
    console.log(`  [${r.present ? "FLAW" : "PASS"}] #${r.id} ${r.name}`);
  }
  return count;
}

async function main() {
  const playwright = loadPlaywright();
  const { paths } = await ensureDemoFixtures({ variant: "all" });
  const demoCount = await checkApp("demo-app", paths["demo-app"], playwright);
  const fixedCount = await checkApp("demo-app-fixed", paths["demo-app-fixed"], playwright);

  if (demoCount !== 5 || fixedCount !== 0) {
    console.error(`\nMismatch! Expected 5 of 5 in demo-app and 0 of 5 in demo-app-fixed.`);
    process.exit(1);
  }
  console.log("\nVerification passed: 5 of 5 flaws in demo-app, 0 of 5 in demo-app-fixed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
