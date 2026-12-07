const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");

// Stub generatePdfReport before importing server so ~500kb payload test does not require Chromium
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

function startTestServer() {
  return new Promise((resolve) => {
    const srv = http.createServer(app);
    srv.listen(0, "127.0.0.1", () => {
      resolve({
        srv,
        baseUrl: `http://127.0.0.1:${srv.address().port}`,
      });
    });
  });
}

test("Express API security guards, body limit, and Vercel 403 lockout", async () => {
  const { srv, baseUrl } = await startTestServer();
  const prevVercel = process.env.VERCEL;
  try {
    // 1. /api/audit rejects non-localhost target (400)
    const r1 = await fetch(`${baseUrl}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://example.com", folderPath: "demo-app" }),
    });
    assert.equal(r1.status, 400);

    // 2. /api/repo/analyze without trusted: true (400)
    const r2 = await fetch(`${baseUrl}/api/repo/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repoUrl: "https://github.com/b7kch/HermitQA-flawed_repo", trusted: false }),
    });
    assert.equal(r2.status, 400);

    // 3. /api/repo/analyze with non-GitHub URL (400)
    const r3 = await fetch(`${baseUrl}/api/repo/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repoUrl: "https://gitlab.com/foo/bar", trusted: true }),
    });
    assert.equal(r3.status, 400);

    // 4. /api/flow-graph with ../../etc (400)
    const r4 = await fetch(`${baseUrl}/api/flow-graph?folderPath=../../etc`);
    assert.equal(r4.status, 400);

    // 5. /api/export-pdf with empty body (400)
    const r5 = await fetch(`${baseUrl}/api/export-pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(r5.status, 400);

    // 6. /api/export-pdf accepts ~500kb graphImageBase64 without 413
    const largeGraph = `data:image/png;base64,${"A".repeat(500 * 1024)}`;
    const r6 = await fetch(`${baseUrl}/api/export-pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        auditRun: { runId: "run_test", releaseGate: "NO BLOCKERS DETECTED", issues: [] },
        flowGraph: { nodes: [], edges: [] },
        graphImageBase64: largeGraph,
      }),
    });
    assert.equal(r6.status, 200);
    assert.equal(r6.headers.get("content-type"), "application/pdf");

    // 7. With process.env.VERCEL set, /api/audit returns 403
    process.env.VERCEL = "1";
    const r7 = await fetch(`${baseUrl}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "http://localhost:4000", folderPath: "demo-app" }),
    });
    assert.equal(r7.status, 403);
  } finally {
    if (prevVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = prevVercel;
    }
    srv.close();
  }
});
