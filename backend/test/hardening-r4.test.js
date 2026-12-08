const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const pdfModPath = require.resolve("../utils/pdfReport");
const realPdfMod = require(pdfModPath);
require.cache[pdfModPath] = {
  id: pdfModPath,
  filename: pdfModPath,
  loaded: true,
  exports: {
    ...realPdfMod,
    generatePdfReport: async () => Buffer.from("%PDF-1.4\n%mock\n"),
  },
};

const app = require("../server");
const { validateUrl, validateFolder } = require("../utils/guard");
const { CLONES_ROOT, parseRepoUrl, cleanupClone } = require("../utils/ingest");
const runtime = require("../utils/runtime");
const { verifyPatch } = require("../engines/realVerify");

const ROOT_DIR = path.resolve(__dirname, "..", "..");

function startTestServer() {
  return new Promise((resolve) => {
    const srv = http.createServer(app);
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

test("R4 server.js helmet headers, CORS allowlist, 1mb body limit, malformed JSON 400, and /api/ rate limiting", async () => {
  const server = await startTestServer();
  const prevFrontendOrigin = process.env.FRONTEND_ORIGIN;
  const prevRateLimitMax = process.env.HERMITQA_RATE_LIMIT_MAX;
  let apiCallsMade = 0;

  const apiFetch = async (pathname, init) => {
    apiCallsMade += 1;
    return fetch(`${server.baseUrl}${pathname}`, init);
  };

  try {
    // 1. Helmet headers + no-Origin request
    const rNoOrigin = await apiFetch("/api/history");
    assert.equal(rNoOrigin.status, 200);
    assert.equal(rNoOrigin.headers.get("x-content-type-options"), "nosniff");
    assert.ok(rNoOrigin.headers.get("referrer-policy"), "Expected Referrer-Policy header");
    assert.ok(rNoOrigin.headers.get("x-frame-options"), "Expected X-Frame-Options header");
    assert.equal(rNoOrigin.headers.get("x-powered-by"), null);
    assert.equal(rNoOrigin.headers.get("cross-origin-resource-policy"), "cross-origin");
    assert.equal(rNoOrigin.headers.get("access-control-allow-origin"), null);
    assert.ok(
      String(rNoOrigin.headers.get("vary") || "")
        .toLowerCase()
        .includes("origin"),
      "Expected Vary: Origin"
    );

    // 2. CORS allowlist
    for (const allowedOrigin of ["http://localhost:5173", "http://127.0.0.1:5173"]) {
      const r = await apiFetch("/api/history", { headers: { Origin: allowedOrigin } });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("access-control-allow-origin"), allowedOrigin);
      assert.ok(String(r.headers.get("vary") || "").toLowerCase().includes("origin"));
    }

    process.env.FRONTEND_ORIGIN = "https://custom-ui.hermitqa.local";
    const rCustomOrigin = await apiFetch("/api/history", {
      headers: { Origin: "https://custom-ui.hermitqa.local" },
    });
    assert.equal(rCustomOrigin.status, 200);
    assert.equal(
      rCustomOrigin.headers.get("access-control-allow-origin"),
      "https://custom-ui.hermitqa.local"
    );

    for (const blockedOrigin of ["https://evil.example", "null"]) {
      const rBlocked = await apiFetch("/api/history", { headers: { Origin: blockedOrigin } });
      assert.equal(rBlocked.status, 200);
      assert.equal(
        rBlocked.headers.get("access-control-allow-origin"),
        null,
        `Origin ${blockedOrigin} must not receive Access-Control-Allow-Origin`
      );
      assert.ok(String(rBlocked.headers.get("vary") || "").toLowerCase().includes("origin"));
    }

    // 3. Uniform express.json({ limit: "1mb" }) on /api/export-pdf and /api/audit
    const oversizedPayload = JSON.stringify({
      auditRun: { runId: "big", releaseGate: "NO BLOCKERS DETECTED", issues: [] },
      graphImageBase64: `data:image/png;base64,${"A".repeat(1100 * 1024)}`,
    });
    const rLargePdf = await apiFetch("/api/export-pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: oversizedPayload,
    });
    assert.equal(rLargePdf.status, 413);

    const rLargeAudit = await apiFetch("/api/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pad: "B".repeat(1100 * 1024) }),
    });
    assert.equal(rLargeAudit.status, 413);

    // 4. Malformed JSON returns 400 without leaking stack trace
    const rBadJson = await apiFetch("/api/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad-json",
    });
    assert.equal(rBadJson.status, 400);
    const badJsonText = await rBadJson.text();
    assert.ok(!badJsonText.includes("SyntaxError"));
    assert.ok(!badJsonText.includes("node_modules"));
    assert.ok(!/\bat\s+[A-Za-z_$]/.test(badJsonText), "400 error must not leak stack frames");

    // 5. Rate limiting active on /api/
    const dynamicLimit = apiCallsMade + 2;
    process.env.HERMITQA_RATE_LIMIT_MAX = String(dynamicLimit);
    const rUnder1 = await apiFetch("/api/history");
    const rUnder2 = await apiFetch("/api/history");
    assert.equal(rUnder1.status, 200);
    assert.equal(rUnder2.status, 200);

    const rExceeded = await apiFetch("/api/history");
    assert.equal(rExceeded.status, 429);
    const retryAfter = Number(rExceeded.headers.get("retry-after"));
    assert.ok(Number.isFinite(retryAfter) && retryAfter >= 1, "Expected Retry-After header on 429");
  } finally {
    if (prevFrontendOrigin === undefined) {
      delete process.env.FRONTEND_ORIGIN;
    } else {
      process.env.FRONTEND_ORIGIN = prevFrontendOrigin;
    }
    if (prevRateLimitMax === undefined) {
      delete process.env.HERMITQA_RATE_LIMIT_MAX;
    } else {
      process.env.HERMITQA_RATE_LIMIT_MAX = prevRateLimitMax;
    }
    await server.close();
  }
});

test("R4 guard.js and ingest.js enforce credential, sibling-prefix, dot, dash, and CLONES_ROOT boundaries", () => {
  // validateUrl rejects credentials
  assert.equal(validateUrl("http://user:pass@localhost:4000").ok, false);
  assert.equal(validateUrl("http://admin@127.0.0.1:4000").ok, false);

  // validateFolder rejects sibling prefix, ".", and ".."
  assert.equal(validateFolder("demo-app-evil").ok, false);
  assert.equal(validateFolder("..").ok, false);

  const prevWs = process.env.HERMITQA_WORKSPACE;
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-r4-ws-"));
  const wsRoot = path.join(tmpBase, "ws");
  const siblingEvil = path.join(tmpBase, "ws-evil");
  const validSub = path.join(wsRoot, "app");
  fs.mkdirSync(validSub, { recursive: true });
  fs.mkdirSync(siblingEvil, { recursive: true });
  try {
    process.env.HERMITQA_WORKSPACE = wsRoot;
    assert.equal(validateFolder("app").ok, true);
    assert.equal(validateFolder(".").ok, false, 'validateFolder(".") must be rejected');
    assert.equal(validateFolder("..").ok, false, 'validateFolder("..") must be rejected');
    assert.equal(
      validateFolder(`../${path.basename(siblingEvil)}`).ok,
      false,
      "Sibling prefix folder must be rejected"
    );
    assert.equal(validateFolder(siblingEvil).ok, false, "Absolute sibling prefix folder must be rejected");
  } finally {
    if (prevWs === undefined) {
      delete process.env.HERMITQA_WORKSPACE;
    } else {
      process.env.HERMITQA_WORKSPACE = prevWs;
    }
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }

  // parseRepoUrl rejects leading "-", ".", and ".."
  for (const badRepo of [
    "https://github.com/-badowner/repo",
    "https://github.com/owner/-badrepo",
    "https://github.com/./repo",
    "https://github.com/owner/.",
    "https://github.com/../repo",
    "https://github.com/owner/..",
  ]) {
    assert.throws(() => parseRepoUrl(badRepo), `Expected parseRepoUrl to reject ${badRepo}`);
  }

  // cleanupClone refuses CLONES_ROOT itself, sibling prefix, and outside paths
  assert.throws(() => cleanupClone(CLONES_ROOT));
  assert.throws(() => cleanupClone(`${CLONES_ROOT}-evil`));
  assert.throws(() => cleanupClone(path.join(CLONES_ROOT, "..")));
  assert.throws(() => cleanupClone(os.tmpdir()));
});

test("R4 runtime.js npm invocation, child_process shell:false contracts, and realVerify.js traversal guard", async () => {
  const ingestSrc = fs.readFileSync(path.join(ROOT_DIR, "backend", "utils", "ingest.js"), "utf8");
  const runtimeSrc = fs.readFileSync(path.join(ROOT_DIR, "backend", "utils", "runtime.js"), "utf8");
  const verifySrc = fs.readFileSync(path.join(ROOT_DIR, "backend", "engines", "realVerify.js"), "utf8");
  const serverSrc = fs.readFileSync(path.join(ROOT_DIR, "backend", "server.js"), "utf8");

  // 1. Source/contract checks for child_process usage
  for (const [name, src] of [
    ["ingest.js", ingestSrc],
    ["runtime.js", runtimeSrc],
    ["realVerify.js", verifySrc],
  ]) {
    assert.ok(!/\bexec\s*\(/.test(src) && !/\bexecSync\s*\(/.test(src), `${name} must not call shell exec/execSync`);
    assert.ok(/shell:\s*false/.test(src), `${name} must specify shell: false`);
  }

  assert.ok(/\btry\s*\{[\s\S]*?cleanupClone\(cloneDir\)[\s\S]*?\}/.test(ingestSrc), "ingest.js must clean up cloneDir on failure");
  assert.ok(/\btry\s*\{[\s\S]*?await\s+stop\(\)/.test(runtimeSrc), "runtime.js must clean up child process on failure");
  assert.ok(/\btry\s*\{[\s\S]*?\}\s*finally\s*\{[\s\S]*?stopProcess\(child\)[\s\S]*?rmSync\(tempDir/.test(verifySrc), "realVerify.js must have try/finally cleanup");
  assert.ok(/\btry\s*\{[\s\S]*?\}\s*finally\s*\{[\s\S]*?runtimeHandle\.stop\(\)[\s\S]*?cleanupClone/.test(serverSrc), "server.js must have try/finally clone/runtime cleanup");

  assert.ok(/timeout:\s*\d+/.test(ingestSrc) && /maxBuffer:\s*[^,\n}]+/.test(ingestSrc));
  assert.ok(/timeout:\s*\d+/.test(runtimeSrc) && /maxBuffer:\s*[^,\n}]+/.test(runtimeSrc));
  assert.ok(/function\s+getNpmInvocation\s*\(/.test(runtimeSrc));
  assert.ok(/process\.execPath/.test(runtimeSrc) && /npm-cli\.js/.test(runtimeSrc));
  assert.ok(/if\s*\(\s*IS_WIN\s*\)\s*\{\s*throw\s+new\s+Error/.test(runtimeSrc));

  // 2. Runtime behavior check: start() boots a temp app via getNpmInvocation (works on win32 with shell:false)
  const tmpApp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-rt-"));
  let handle = null;
  try {
    fs.writeFileSync(
      path.join(tmpApp, "package.json"),
      JSON.stringify({ name: "tiny-rt", scripts: { start: "node index.js" } }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmpApp, "index.js"),
      `const http = require("http");
       const srv = http.createServer((req, res) => { res.writeHead(200); res.end("ok"); });
       srv.listen(Number(process.env.PORT), "127.0.0.1");`,
      "utf8"
    );
    handle = await runtime.start(tmpApp);
    assert.match(handle.url, /^http:\/\/127\.0\.0\.1:41\d{2}$/);
    const res = await fetch(handle.url);
    assert.equal(res.status, 200);
  } finally {
    if (handle) await handle.stop();
    fs.rmSync(tmpApp, { recursive: true, force: true });
  }

  // 3. realVerify.js rejects path traversal outside tempDir without touching outside files
  const tmpSrc = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-rv-src-"));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-rv-out-"));
  const outsideFile = path.join(outsideDir, "secret.js");
  fs.writeFileSync(path.join(tmpSrc, "server.js"), "console.log('ok');\n", "utf8");
  fs.writeFileSync(outsideFile, "const untouched = true;\n", "utf8");

  const dummySrv = http.createServer((req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/html",
      "Content-Security-Policy": "default-src 'self'",
      "X-Frame-Options": "DENY",
    });
    res.end("<!doctype html><html lang='en'><body><h1>Hi</h1></body></html>");
  });
  await new Promise((r) => dummySrv.listen(0, "127.0.0.1", r));
  const dummyUrl = `http://127.0.0.1:${dummySrv.address().port}`;
  const relEscape = path.relative(tmpSrc, outsideFile);

  try {
    const verifyRes = await verifyPatch({
      sourceFolder: tmpSrc,
      baselineUrl: dummyUrl,
      issueType: "API_500",
      edits: [{ file: relEscape, find: "const untouched = true;", replace: "const pwned = true;" }],
      runId: `test_rv_${Date.now()}`,
    });
    assert.equal(verifyRes.verified, false);
    assert.equal(verifyRes.gates[0].name, "patch_valid");
    assert.equal(verifyRes.gates[0].passed, false);
    assert.equal(fs.readFileSync(outsideFile, "utf8"), "const untouched = true;\n");
  } finally {
    if (typeof dummySrv.closeAllConnections === "function") dummySrv.closeAllConnections();
    await new Promise((r) => dummySrv.close(r));
    fs.rmSync(tmpSrc, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test("R4 pdfReport.js rejects unsafe image URIs/paths and escapes &, <, >, \", ' everywhere", () => {
  const { buildReportHtml } = realPdfMod;
  const tmpImgDir = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-img-"));
  const outsidePng = path.join(tmpImgDir, "outside.png");
  fs.writeFileSync(
    outsidePng,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64"
    )
  );

  try {
    const html = buildReportHtml({
      auditRun: {
        runId: `id&<>"'`,
        timestamp: `2026-12-08<script>'test"</script>`,
        targetUrl: `http://localhost:4000/?q=<img src=x>&a="1"'2'`,
        folderPath: `app&<>"'`,
        releaseGate: `DO NOT SHIP & <script>"'`,
        repo: {
          url: `https://github.com/org/repo?x=<script>&y="1"'2'`,
          commit: "abc1234",
        },
        coverage: {
          appBooted: true,
          filesScanned: 1,
          checksRun: 1,
          checksSkipped: 0,
          endpointsProbed: 0,
          notChecked: [`SAST<tag>&"'`],
        },
        summary: { critical: 1, high: 0, medium: 0, passRate: 0 },
        issues: [
          {
            id: "iss_1",
            engine: "DAST",
            issueType: "API_500",
            severity: "CRITICAL",
            owasp: `OWASP & <tag> "1" '2'`,
            title: `Bad & <script> "quoted" 'single'`,
            target: `/api/<x>&"1"'2'`,
            evidence: `Evidence & <b>bold</b> "q" 's'`,
            evidenceType: "VERIFIED_RUNTIME",
            reproduce: `curl 'http://localhost:4000?a=1&b=<2>"3"'`,
            beforeScreenshot: "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIj48L3N2Zz4=",
          },
          {
            id: "iss_2",
            engine: "DAST",
            issueType: "DOM_XSS",
            severity: "HIGH",
            title: "Quote breakout image",
            target: "/",
            evidence: "test",
            evidenceType: "VERIFIED_RUNTIME",
            beforeScreenshot: 'data:image/png;base64,AAAA" onerror="alert(1)',
          },
          {
            id: "iss_3",
            engine: "DAST",
            issueType: "MOBILE_OVERFLOW",
            severity: "HIGH",
            title: "Outside root image",
            target: "/",
            evidence: "test",
            evidenceType: "VERIFIED_RUNTIME",
            beforeScreenshot: outsidePng,
          },
        ],
      },
      flowGraph: {
        nodes: [],
        edges: [],
      },
      verification: null,
      graphImageBase64: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    });

    // Unsafe image URIs and outside paths must not be embedded
    assert.ok(!html.includes("data:image/svg+xml"));
    assert.ok(!html.includes('onerror="alert(1)'));
    assert.ok(!html.includes("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"));
    assert.ok(html.includes("No runtime screenshots attached to this run."));

    // Verify escaping of &, <, >, ", '
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&amp;"));
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(html.includes("&quot;quoted&quot;"));
    assert.ok(html.includes("&#39;single&#39;"));
    assert.ok(html.includes("SAST&lt;tag&gt;&amp;&quot;&#39;"));
    assert.ok(html.includes("https://github.com/org/repo?x=&lt;script&gt;&amp;y=&quot;1&quot;&#39;2&#39;"));
  } finally {
    fs.rmSync(tmpImgDir, { recursive: true, force: true });
  }
});

test("R4 repo hygiene: .env.example is absent and root .gitignore includes .env*", () => {
  assert.equal(fs.existsSync(path.join(ROOT_DIR, ".env.example")), false, ".env.example must be absent");
  const gitignore = fs.readFileSync(path.join(ROOT_DIR, ".gitignore"), "utf8");
  const lines = gitignore.split(/\r?\n/).map((l) => l.trim());
  assert.ok(lines.includes(".env*"), "Root .gitignore must include .env*");
});
