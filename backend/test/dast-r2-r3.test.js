const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");

const { runDast } = require("../engines/dast");

const SCREENSHOTS_DIR = path.resolve(__dirname, "..", "screenshots");

function cleanupRunScreenshots(runId) {
  if (!fs.existsSync(SCREENSHOTS_DIR)) return;
  for (const entry of fs.readdirSync(SCREENSHOTS_DIR)) {
    if (entry.startsWith(`${runId}_`)) {
      fs.rmSync(path.join(SCREENSHOTS_DIR, entry), { force: true });
    }
  }
}

function startFixtureServer(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    srv.listen(0, "127.0.0.1", () => {
      resolve({
        srv,
        baseUrl: `http://127.0.0.1:${srv.address().port}`,
        close: () =>
          new Promise((done) => {
            if (typeof srv.closeAllConnections === "function") {
              srv.closeAllConnections();
            }
            srv.close(() => done());
          }),
      });
    });
  });
}

function sendSafeHtml(res, html) {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'self' 'unsafe-inline'",
    "X-Frame-Options": "DENY",
  });
  res.end(html);
}

test("R2 negative probes detect API_500 with stackFrames, STACK_TRACE_LEAK on <500, ignore benign errors, and respect requestTimeoutMs", async () => {
  const pendingTimers = new Set();
  const fixture = await startFixtureServer((req, res) => {
    if (req.method === "GET" && req.url === "/") {
      return sendSafeHtml(
        res,
        `<!doctype html>
        <html lang="en">
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>R2 Fixture</title></head>
        <body>
          <h1>R2 API Probe Fixture</h1>
          <script>
            function probeRoutes() {
              fetch('/api/crash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
              fetch('/api/leak', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' });
              fetch('/api/benign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
              fetch('/api/hang', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
            }
          </script>
        </body>
        </html>`
      );
    }

    if (req.url === "/api/crash" && req.method === "POST") {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          error: "Internal failure",
          stack: "TypeError: Cannot read properties of undefined\n    at processOrder (/srv/app/routes.js:42:11)",
        })
      );
    }

    if (req.url === "/api/leak" && req.method === "PUT") {
      res.writeHead(400, { "Content-Type": "text/plain" });
      return res.end(
        "SyntaxError: Unexpected token b in JSON at position 1\n    at Object.parse (/srv/app/parser.js:12:9)"
      );
    }

    if (req.url === "/api/benign" && req.method === "POST") {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "Error: invalid coupon" }));
    }

    if (req.url === "/api/hang" && req.method === "POST") {
      const timer = setTimeout(() => {
        pendingTimers.delete(timer);
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        }
      }, 4000);
      pendingTimers.add(timer);
      req.on("close", () => {
        clearTimeout(timer);
        pendingTimers.delete(timer);
      });
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  const runId = `test_r2_probes_${Date.now()}`;
  const t0 = Date.now();
  try {
    const result = await runDast(fixture.baseUrl, runId, {
      requestTimeoutMs: 250,
      latencyBudgetMs: 5000,
    });
    const elapsedMs = Date.now() - t0;

    assert.equal(result.appBooted, true);
    assert.ok(result.endpointsProbed >= 4);
    assert.ok(elapsedMs < 15000, `Expected audit to finish without hanging on /api/hang, took ${elapsedMs}ms`);

    const api500 = result.issues.find((i) => i.issueType === "API_500" && i.target === "/api/crash");
    assert.ok(api500, "Expected API_500 on /api/crash");
    assert.equal(api500.severity, "CRITICAL");
    assert.equal(api500.evidenceTier, "RUNTIME_PROVEN");
    assert.equal(api500.confidence, 1.0);
    assert.ok(Array.isArray(api500.stackFrames) && api500.stackFrames.length > 0);
    assert.equal(api500.stackFrames[0].file, "routes.js");
    assert.equal(api500.stackFrames[0].line, 42);

    const stackLeak = result.issues.find(
      (i) => i.issueType === "STACK_TRACE_LEAK" && i.target === "/api/leak"
    );
    assert.ok(stackLeak, "Expected STACK_TRACE_LEAK on /api/leak");
    assert.equal(stackLeak.severity, "MEDIUM");
    assert.equal(stackLeak.evidenceTier, "RUNTIME_PROVEN");
    assert.equal(stackLeak.confidence, 0.95);
    assert.ok(Array.isArray(stackLeak.stackFrames) && stackLeak.stackFrames.length > 0);

    const benignLeak = result.issues.find(
      (i) => i.target === "/api/benign" && (i.issueType === "STACK_TRACE_LEAK" || i.issueType === "API_500")
    );
    assert.equal(benignLeak, undefined, 'Benign "Error: invalid coupon" JSON must not trigger STACK_TRACE_LEAK');
  } finally {
    for (const t of pendingTimers) clearTimeout(t);
    pendingTimers.clear();
    await fixture.close();
    cleanupRunScreenshots(runId);
  }
});

test("R2 latency budget emits LATENCY_BUDGET_EXCEEDED for slow route and stays silent under budget", async () => {
  const fixture = await startFixtureServer((req, res) => {
    if (req.method === "GET" && req.url === "/") {
      return sendSafeHtml(
        res,
        `<!doctype html>
        <html lang="en">
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Latency Fixture</title></head>
        <body><h1>Latency Test</h1></body>
        </html>`
      );
    }
    if (req.method === "GET" && req.url === "/api/slow") {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        }
      }, 180);
      return;
    }
    if (req.method === "GET" && req.url === "/api/fast") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: true }));
    }
    res.writeHead(404);
    res.end();
  });

  const slowRunId = `test_r2_slow_${Date.now()}`;
  const fastRunId = `test_r2_fast_${Date.now()}`;
  try {
    const slowRes = await runDast(fixture.baseUrl, slowRunId, {
      latencyBudgetMs: 60,
      requestTimeoutMs: 2000,
      routes: [{ method: "GET", path: "/api/slow" }],
    });

    assert.equal(slowRes.appBooted, true);
    assert.ok(slowRes.metrics, "Expected metrics object on DAST result");
    assert.equal(slowRes.metrics.latencyBudgetMs, 60);
    assert.ok(slowRes.metrics.maxLatencyMs > 60);
    assert.ok(Array.isArray(slowRes.metrics.slowEndpoints) && slowRes.metrics.slowEndpoints.length >= 1);

    const latencyIssue = slowRes.issues.find((i) => i.issueType === "LATENCY_BUDGET_EXCEEDED");
    assert.ok(latencyIssue, "Expected LATENCY_BUDGET_EXCEEDED finding");
    assert.equal(latencyIssue.severity, "MEDIUM");
    assert.equal(latencyIssue.evidenceTier, "RUNTIME_PROVEN");
    assert.equal(latencyIssue.confidence, 1.0);
    assert.equal(latencyIssue.budgetMs, 60);
    assert.ok(latencyIssue.latencyMs > 60);

    const fastRes = await runDast(fixture.baseUrl, fastRunId, {
      latencyBudgetMs: 5000,
      requestTimeoutMs: 2000,
      routes: [{ method: "GET", path: "/api/fast" }],
    });
    assert.equal(fastRes.issues.some((i) => i.issueType === "LATENCY_BUDGET_EXCEEDED"), false);
    assert.equal(fastRes.metrics.slowEndpoints.length, 0);
  } finally {
    await fixture.close();
    cleanupRunScreenshots(slowRunId);
    cleanupRunScreenshots(fastRunId);
  }
});

test("R2 broken links/assets emits grouped BROKEN_INTERNAL_LINKS and ignores automatic /favicon.ico 404", async () => {
  const brokenFixture = await startFixtureServer((req, res) => {
    if (req.method === "GET" && req.url === "/") {
      return sendSafeHtml(
        res,
        `<!doctype html>
        <html lang="en">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Broken Links Fixture</title>
          <script src="/missing-script.js"></script>
        </head>
        <body>
          <h1>Broken Links</h1>
          <a href="/missing-page">Missing Page</a>
          <a href="/ok-page">OK Page</a>
        </body>
        </html>`
      );
    }
    if (req.url === "/ok-page") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      return res.end("ok");
    }
    res.writeHead(404);
    res.end("Not Found");
  });

  const faviconOnlyFixture = await startFixtureServer((req, res) => {
    if (req.method === "GET" && req.url === "/") {
      return sendSafeHtml(
        res,
        `<!doctype html>
        <html lang="en">
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Clean Favicon</title></head>
        <body><h1>No Explicit Favicon</h1></body>
        </html>`
      );
    }
    res.writeHead(404);
    res.end("Not Found");
  });

  const brokenRunId = `test_r2_links_${Date.now()}`;
  const favRunId = `test_r2_fav_${Date.now()}`;
  try {
    const brokenRes = await runDast(brokenFixture.baseUrl, brokenRunId, { latencyBudgetMs: 5000 });
    const linkIssues = brokenRes.issues.filter((i) => i.issueType === "BROKEN_INTERNAL_LINKS");
    assert.equal(linkIssues.length, 1, "Expected single grouped BROKEN_INTERNAL_LINKS issue");

    const linkIssue = linkIssues[0];
    assert.equal(linkIssue.evidenceTier, "RUNTIME_PROVEN");
    assert.equal(linkIssue.confidence, 1.0);
    assert.ok(Array.isArray(linkIssue.brokenResources));
    const brokenPaths = linkIssue.brokenResources.map((b) => b.path);
    assert.ok(brokenPaths.includes("/missing-script.js"));
    assert.ok(brokenPaths.includes("/missing-page"));
    assert.ok(!brokenPaths.includes("/favicon.ico"), "Automatic /favicon.ico 404 must be ignored");

    const favRes = await runDast(faviconOnlyFixture.baseUrl, favRunId, { latencyBudgetMs: 5000 });
    assert.equal(
      favRes.issues.some((i) => i.issueType === "BROKEN_INTERNAL_LINKS"),
      false,
      "Automatic /favicon.ico 404 without <link rel='icon'> must not emit BROKEN_INTERNAL_LINKS"
    );
  } finally {
    await brokenFixture.close();
    await faviconOnlyFixture.close();
    cleanupRunScreenshots(brokenRunId);
    cleanupRunScreenshots(favRunId);
  }
});

test("R3 DOM A11y audit flags missing lang, grouped missing alt, grouped unlabelled controls, and heading hierarchy", async () => {
  const ONE_PX_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
  );

  const fixture = await startFixtureServer((req, res) => {
    if (req.method === "GET" && req.url === "/") {
      return sendSafeHtml(
        res,
        `<!doctype html>
        <html>
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>A11y Flaws</title></head>
        <body>
          <h2>Section Without H1</h2>
          <h4>Skipped H3</h4>
          <img id="hero" src="/pixel.png">
          <img class="thumb" src="/pixel.png" alt="">
          <img src="/pixel.png" alt="   ">
          <img src="/pixel.png" alt="Valid alt">
          <img src="/pixel.png" aria-hidden="true">

          <form id="a11y-form">
            <input id="unlabelled-text" type="text">
            <select name="country"><option value="us">US</option></select>
            <textarea class="bio"></textarea>

            <label for="for-labelled">Email</label>
            <input id="for-labelled" type="email">

            <label>Wrapped Name <input type="text"></label>
            <input type="text" aria-label="Search site">
            <span id="ext-lbl">Feedback</span>
            <textarea aria-labelledby="ext-lbl"></textarea>
            <input type="hidden" name="csrf" value="1">
            <input type="submit" value="Send">
          </form>
          <script>
            document.getElementById('a11y-form').addEventListener('submit', (e) => e.preventDefault());
          </script>
        </body>
        </html>`
      );
    }
    if (req.url === "/pixel.png") {
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end(ONE_PX_PNG);
    }
    res.writeHead(404);
    res.end();
  });

  const runId = `test_r3_a11y_${Date.now()}`;
  try {
    const res = await runDast(fixture.baseUrl, runId, { latencyBudgetMs: 5000 });

    const langIssues = res.issues.filter((i) => i.issueType === "A11Y_MISSING_LANG");
    assert.equal(langIssues.length, 1);
    assert.equal(langIssues[0].category, "accessibility");
    assert.equal(langIssues[0].evidenceTier, "RUNTIME_PROVEN");
    assert.equal(langIssues[0].confidence, 1.0);

    const altIssues = res.issues.filter((i) => i.issueType === "A11Y_MISSING_ALT");
    assert.equal(altIssues.length, 1, "Multiple missing-alt images must be grouped into one finding");
    assert.equal(altIssues[0].category, "accessibility");
    assert.equal(altIssues[0].evidenceTier, "RUNTIME_PROVEN");
    assert.equal(altIssues[0].count, 3);
    assert.ok(Array.isArray(altIssues[0].sampleSelectors) && altIssues[0].sampleSelectors.length === 3);

    const labelIssues = res.issues.filter((i) => i.issueType === "A11Y_UNLABELLED_CONTROL");
    assert.equal(labelIssues.length, 1, "Unlabelled controls must be grouped into one finding");
    assert.equal(labelIssues[0].category, "accessibility");
    assert.equal(labelIssues[0].evidenceTier, "RUNTIME_PROVEN");
    assert.equal(labelIssues[0].count, 3);
    assert.ok(Array.isArray(labelIssues[0].sampleSelectors) && labelIssues[0].sampleSelectors.length === 3);

    const headingIssues = res.issues.filter((i) => i.issueType === "A11Y_HEADING_HIERARCHY");
    assert.equal(headingIssues.length, 1);
    assert.equal(headingIssues[0].severity, "LOW");
    assert.equal(headingIssues[0].category, "accessibility");
    assert.equal(headingIssues[0].evidenceTier, "RUNTIME_PROVEN");
    assert.equal(headingIssues[0].confidence, 0.95);
    assert.ok(headingIssues[0].count >= 2);
  } finally {
    await fixture.close();
    cleanupRunScreenshots(runId);
  }
});

test("R2 + R3 clean, fast, accessible page + API fixture emits zero A11y/R2 findings", async () => {
  const ONE_PX_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
  );

  const fixture = await startFixtureServer((req, res) => {
    if (req.method === "GET" && req.url === "/") {
      return sendSafeHtml(
        res,
        `<!doctype html>
        <html lang="en">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Clean Accessible Fixture</title>
          <style>body { margin: 0; max-width: 100%; overflow-x: hidden; }</style>
        </head>
        <body>
          <h1>Accessible Shop</h1>
          <h2>Apply Coupon</h2>
          <img src="/logo.png" alt="Shop logo">
          <a href="/about">About</a>
          <form id="coupon-form" action="/api/coupon" method="POST">
            <label for="coupon-code">Coupon</label>
            <input id="coupon-code" name="code" type="text">
            <button type="submit">Apply</button>
          </form>
          <p id="status"></p>
          <script>
            document.getElementById('coupon-form').addEventListener('submit', async (e) => {
              e.preventDefault();
              const r = await fetch('/api/coupon', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code: document.getElementById('coupon-code').value })
              });
              const data = await r.json();
              document.getElementById('status').textContent = data.message || data.error || '';
            });
          </script>
        </body>
        </html>`
      );
    }
    if (req.method === "GET" && req.url === "/logo.png") {
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end(ONE_PX_PNG);
    }
    if (req.method === "GET" && req.url === "/about") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      return res.end("About page");
    }
    if (req.method === "POST" && req.url === "/api/coupon") {
      let body = "";
      req.on("data", (c) => {
        body += c;
      });
      req.on("end", () => {
        try {
          const parsed = body ? JSON.parse(body) : {};
          if (!parsed.code) {
            res.writeHead(400, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ error: "Error: invalid coupon" }));
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ message: "Applied" }));
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "Invalid JSON" }));
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const runId = `test_r2_r3_clean_${Date.now()}`;
  try {
    const res = await runDast(fixture.baseUrl, runId, {
      latencyBudgetMs: 5000,
      requestTimeoutMs: 2000,
    });
    assert.equal(res.appBooted, true);
    assert.equal(res.issues.length, 0, `Expected 0 issues, got: ${JSON.stringify(res.issues.map((i) => i.issueType))}`);
  } finally {
    await fixture.close();
    cleanupRunScreenshots(runId);
  }
});
