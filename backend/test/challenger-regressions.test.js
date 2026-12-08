const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");

const { runDast } = require("../engines/dast");
const { validateFolder } = require("../utils/guard");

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

test("Regression: DAST detects bare Windows stack paths and extracts Windows stackFrames", async () => {
  const fixture = await startFixtureServer((req, res) => {
    if (req.method === "GET" && req.url === "/") {
      return sendSafeHtml(
        res,
        `<!doctype html>
        <html lang="en">
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Win Stack</title></head>
        <body>
          <h1>Win Stack Fixture</h1>
          <script>
            function probe() {
              fetch('/api/win-paren', { method: 'POST' });
              fetch('/api/win-bare', { method: 'POST' });
            }
          </script>
        </body>
        </html>`
      );
    }
    if (req.url === "/api/win-paren" && req.method === "POST") {
      res.writeHead(400, { "Content-Type": "text/plain" });
      return res.end("Error: boom\n    at Object.foo (C:\\app\\server.js:12:3)");
    }
    if (req.url === "/api/win-bare" && req.method === "POST") {
      res.writeHead(400, { "Content-Type": "text/plain" });
      return res.end("Error: boom\n    at C:\\app\\server.js:12:3");
    }
    res.writeHead(404);
    res.end();
  });

  const runId = `reg_winstack_${Date.now()}`;
  try {
    const res = await runDast(fixture.baseUrl, runId, { latencyBudgetMs: 5000 });

    const parenLeak = res.issues.find(
      (i) => i.issueType === "STACK_TRACE_LEAK" && i.target === "/api/win-paren"
    );
    assert.ok(parenLeak, "Expected STACK_TRACE_LEAK on /api/win-paren");
    assert.ok(
      Array.isArray(parenLeak.stackFrames) && parenLeak.stackFrames.length === 1,
      `Expected extracted Windows stackFrame, got: ${JSON.stringify(parenLeak.stackFrames)}`
    );
    assert.equal(parenLeak.stackFrames[0].file, "server.js");
    assert.equal(parenLeak.stackFrames[0].line, 12);
    assert.equal(parenLeak.stackFrames[0].fn, "Object.foo");

    const bareLeak = res.issues.find(
      (i) => i.issueType === "STACK_TRACE_LEAK" && i.target === "/api/win-bare"
    );
    assert.ok(bareLeak, "Expected STACK_TRACE_LEAK on bare Windows path /api/win-bare");
    assert.ok(
      Array.isArray(bareLeak.stackFrames) && bareLeak.stackFrames.length === 1,
      `Expected extracted bare Windows stackFrame, got: ${JSON.stringify(bareLeak.stackFrames)}`
    );
    assert.equal(bareLeak.stackFrames[0].file, "server.js");
    assert.equal(bareLeak.stackFrames[0].line, 12);
  } finally {
    await fixture.close();
    cleanupRunScreenshots(runId);
  }
});

test("Regression: DAST resolves cleanly without rejecting when target drops mid-audit", async () => {
  let reqCount = 0;
  const fixture = await startFixtureServer((req, res) => {
    reqCount += 1;
    if (reqCount === 1 && req.url === "/") {
      return sendSafeHtml(
        res,
        `<!doctype html>
        <html lang="en">
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Drop Mid Audit</title></head>
        <body><h1>Drop Mid Audit</h1></body>
        </html>`
      );
    }
    res.socket.destroy();
  });

  const runId = `reg_midcrash_${Date.now()}`;
  try {
    const res = await runDast(fixture.baseUrl, runId, { latencyBudgetMs: 5000 });
    assert.equal(res.appBooted, true);
    assert.ok(Array.isArray(res.issues));
  } finally {
    await fixture.close();
    cleanupRunScreenshots(runId);
  }
});

test("Regression: validateFolder rejects whitespace-only folderPath", () => {
  const res = validateFolder("   ");
  assert.equal(res.ok, false, `Expected validateFolder("   ") to fail, got: ${JSON.stringify(res)}`);
});
