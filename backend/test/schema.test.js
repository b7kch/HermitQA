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
