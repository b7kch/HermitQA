const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const { buildContext } = require("../src/decision/context");
const { planChecks } = require("../src/decision/plan");
const { rankFindings } = require("../src/decision/prioritize");
const { evaluateVerdict } = require("../src/decision/verdict");

const DEMO_APP = path.resolve(__dirname, "..", "..", "demo-app");

test("buildContext detects express stack, start script, and forms on demo-app", () => {
  const ctx = buildContext(DEMO_APP, { booted: true, routeCount: 4 });
  assert.equal(ctx.stack, "express");
  assert.equal(ctx.hasStartScript, true);
  assert.equal(ctx.booted, true);
  assert.ok(ctx.formCount >= 1);
  assert.ok(ctx.jsFileCount >= 3);
});

test("planChecks skips DAST and Form Fuzzing when app did not boot", () => {
  const ctx = buildContext(DEMO_APP, { booted: false, formCount: 2 });
  const plan = planChecks(ctx);
  assert.ok(plan.run.some((c) => c.check === "SAST"));
  assert.ok(plan.skipped.some((c) => c.check.startsWith("DAST") && /did not boot/i.test(c.reason)));
  assert.ok(plan.skipped.some((c) => c.check === "Form Fuzzing"));
});

test("planChecks skips Form Fuzzing when formCount is 0", () => {
  const plan = planChecks({
    stack: "express",
    jsFileCount: 2,
    booted: true,
    formCount: 0,
  });
  assert.ok(plan.run.some((c) => c.check.startsWith("DAST")));
  assert.ok(plan.skipped.some((c) => c.check === "Form Fuzzing" && /No HTML forms/i.test(c.reason)));
});

test("rankFindings puts verified runtime crash with route impact first", () => {
  const graph = {
    nodes: [
      { id: "route:POST /api/apply-coupon", kind: "route" },
      { id: "file:config.js", kind: "file" },
    ],
    edges: [],
  };
  const issues = [
    {
      id: "iss_001",
      title: "Hardcoded key",
      severity: "CRITICAL",
      evidenceType: "PATTERN_MATCH",
      graphNodeId: "file:config.js",
      patchable: true,
    },
    {
      id: "iss_002",
      title: "POST /api/apply-coupon returns 500",
      severity: "CRITICAL",
      evidenceType: "VERIFIED_RUNTIME",
      graphNodeId: "route:POST /api/apply-coupon",
      patchable: true,
    },
  ];
  const ranked = rankFindings(issues, graph);
  assert.equal(ranked[0].issueId, "iss_002");
  assert.equal(ranked[0].routesAffected, 1);
  assert.ok(ranked[0].score > ranked[1].score);
});

test("evaluateVerdict returns DO NOT SHIP for critical/high, NO BLOCKERS DETECTED for empty", () => {
  assert.equal(evaluateVerdict([{ severity: "HIGH" }], 10).releaseGate, "DO NOT SHIP");
  assert.equal(evaluateVerdict([{ severity: "MEDIUM" }], 10).releaseGate, "REVIEW NEEDED");
  assert.equal(evaluateVerdict([], 10).releaseGate, "NO BLOCKERS DETECTED");
});
