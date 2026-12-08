const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const DEMO_RUN = path.resolve(__dirname, "..", "..", "frontend", "public", "demo", "run-001.json");
const FLAWED_RUN = path.resolve(
  __dirname,
  "..",
  "..",
  "frontend",
  "public",
  "demo",
  "repos",
  "flawed-repo",
  "run.json"
);

function assertAuditRunSchema(run) {
  for (const key of ["runId", "timestamp", "targetUrl", "releaseGate", "coverage", "summary", "issues"]) {
    assert.ok(key in run, `Missing top-level field: ${key}`);
  }
  assert.ok(["DO NOT SHIP", "REVIEW NEEDED", "NO BLOCKERS DETECTED"].includes(run.releaseGate));
  assert.equal(typeof run.coverage.appBooted, "boolean");
  assert.ok(Array.isArray(run.issues));
  for (const iss of run.issues) {
    for (const k of ["id", "engine", "issueType", "severity", "title", "target", "evidence", "evidenceType"]) {
      assert.ok(k in iss, `Missing issue field: ${k}`);
    }
  }
}

test("recorded run-001.json and flawed-repo/run.json match AuditRun contract", () => {
  const run1 = JSON.parse(fs.readFileSync(DEMO_RUN, "utf8"));
  assertAuditRunSchema(run1);
  assert.equal(run1.releaseGate, "DO NOT SHIP");
  assert.ok(run1.context && run1.plan && Array.isArray(run1.recommendedOrder));

  const flawed = JSON.parse(fs.readFileSync(FLAWED_RUN, "utf8"));
  assertAuditRunSchema(flawed);
  assert.equal(flawed.releaseGate, "DO NOT SHIP");
  assert.ok(flawed.repo && flawed.repo.commit);
});

test("buildReportHtml escapes untrusted HTML/script in finding titles and evidence", () => {
  const { buildReportHtml } = require("../utils/pdfReport");
  const html = buildReportHtml({
    auditRun: {
      runId: "run_xss_test",
      timestamp: "2026-12-07T00:00:00.000Z",
      targetUrl: "http://localhost:4000",
      folderPath: "demo-app",
      releaseGate: "DO NOT SHIP",
      coverage: { appBooted: true, filesScanned: 1, checksRun: 1, checksSkipped: 0, endpointsProbed: 0, notChecked: [] },
      summary: { critical: 1, high: 0, medium: 0, passRate: 0 },
      issues: [
        {
          id: "iss_xss",
          engine: "SAST",
          issueType: "DOM_XSS",
          severity: "CRITICAL",
          owasp: "OWASP A03:2025",
          title: "<script>alert(1)</script>",
          target: "public/app.js:1",
          evidence: "<img src=x onerror=alert(1)>",
          evidenceType: "PATTERN_MATCH",
          reproduce: "curl http://127.0.0.1:4000/?q=<script>alert(1)</script>",
        },
      ],
    },
    flowGraph: { nodes: [], edges: [] },
    verification: null,
  });
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
});

test("live runSast attaches valid CWE identifiers to findings", async () => {
  const { runSast } = require("../engines/sast");
  const demoApp = path.resolve(__dirname, "..", "..", "demo-app");
  const result = await runSast(demoApp);
  assert.ok(result.issues.length >= 2);
  for (const iss of result.issues) {
    assert.ok(typeof iss.cwe === "string" && /^CWE-\d+/.test(iss.cwe), `Missing cwe on ${iss.issueType}`);
    assert.ok(typeof iss.confidence === "number" && iss.confidence > 0 && iss.confidence <= 1);
    assert.ok(typeof iss.evidenceTier === "string");
  }
});
