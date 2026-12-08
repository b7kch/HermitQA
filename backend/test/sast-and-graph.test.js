const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { runSast } = require("../engines/sast");
const { runSca } = require("../engines/sca");
const { buildFlowGraph } = require("../engines/flowGraph");

const DEMO_APP = path.resolve(__dirname, "..", "..", "demo-app");
const DEMO_FIXED = path.resolve(__dirname, "..", "..", "demo-app-fixed");

test("runSast detects hardcoded key and innerHTML in demo-app and 0 issues in demo-app-fixed", async () => {
  const buggy = await runSast(DEMO_APP);
  assert.ok(buggy.issues.some((i) => i.issueType === "HARDCODED_SECRET"));
  assert.ok(buggy.issues.some((i) => i.issueType === "UNSAFE_PATTERN"));

  const fixed = await runSast(DEMO_FIXED);
  assert.equal(fixed.issues.length, 0);
});

test("runSast flags innerHTML but not textContent on temp fixture", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-sast-"));
  try {
    fs.writeFileSync(path.join(tmp, "safe.js"), "el.textContent = userInput;\n", "utf8");
    assert.equal((await runSast(tmp)).issues.length, 0);

    fs.writeFileSync(path.join(tmp, "unsafe.js"), "el.innerHTML = userInput;\n", "utf8");
    const res = await runSast(tmp);
    assert.equal(res.issues.length, 1);
    assert.equal(res.issues[0].evidenceType, "PATTERN_MATCH");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runSast honors .hermitqa.json config, inline suppressions, and comment filtering", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-cfg-"));
  try {
    fs.mkdirSync(path.join(tmp, "ignored"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "ignored", "bad.js"), "el.innerHTML = x;\n", "utf8");
    fs.writeFileSync(
      path.join(tmp, "suppressed.js"),
      "// el.innerHTML = commentOnly;\n// hermitqa-ignore-next-line\nel.innerHTML = ok;\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmp, ".hermitqa.json"),
      JSON.stringify({ ignorePaths: ["ignored"], minConfidence: 0.7, profile: "balanced", disabledRules: [] }),
      "utf8"
    );
    const res = await runSast(tmp);
    assert.equal(res.issues.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runSast detects universal secrets (redacted), TS/React, and Python rules", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-lang-"));
  try {
    fs.writeFileSync(path.join(tmp, "aws.js"), 'const k = "AKIAIOSFODNN7EXAMPLE";\n', "utf8");
    fs.writeFileSync(path.join(tmp, "Comp.tsx"), "export const X = () => <div dangerouslySetInnerHTML={{__html: a}} />;\n", "utf8");
    fs.writeFileSync(path.join(tmp, "app.py"), 'import pickle\npickle.loads(data)\n', "utf8");

    const res = await runSast(tmp);
    const aws = res.issues.find((i) => i.title.includes("AWS access key"));
    assert.ok(aws, "Expected AWS key finding");
    assert.ok(!aws.evidence.includes("AKIAIOSFODNN7EXAMPLE"), "Raw secret must be redacted");
    assert.ok(res.issues.some((i) => i.title.includes("dangerouslySetInnerHTML")));
    assert.ok(res.issues.some((i) => i.title.includes("pickle.loads(")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runSca flags missing lockfile, unpinned dependency, and deprecated package offline", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-sca-"));
  try {
    fs.writeFileSync(
      path.join(tmp, "package.json"),
      JSON.stringify({ name: "x", dependencies: { request: "*", lodash: "4.17.21" } }),
      "utf8"
    );
    const res = await runSca(tmp);
    assert.ok(res.issues.some((i) => i.issueType === "MISSING_LOCKFILE"));
    assert.ok(res.issues.some((i) => i.issueType === "UNPINNED_DEPENDENCY"));
    assert.ok(res.issues.some((i) => i.issueType === "INSECURE_DEPENDENCY" && i.title.includes("request")));
    assert.ok(!res.issues.some((i) => i.title.includes("lodash")), "Safe lodash 4.17.21 should not flag");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("buildFlowGraph extracts >= 4 routes, calcTotal edges, 1 unresolved edge, and AST maintainability issues", async () => {
  const graph = await buildFlowGraph(DEMO_APP);
  const routes = graph.nodes.filter((n) => n.kind === "route");
  assert.ok(routes.length >= 4);
  assert.ok(graph.nodes.some((n) => n.id === "fn:calcTotal"));
  assert.ok(graph.edges.some((e) => e.resolved === false));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-ast-"));
  try {
    const bigBody = Array.from({ length: 85 }, (_, i) => `  const v${i} = ${i};`).join("\n");
    fs.writeFileSync(
      path.join(tmp, "bad.js"),
      `function hugeFn() {\n${bigBody}\n  try { a(); } catch (e) {}\n  if (a) { if (b) { if (c) { if (d) { if (e) { return 1; } } } } }\n}\n`,
      "utf8"
    );
    const g2 = await buildFlowGraph(tmp);
    const types = new Set((g2.maintainabilityIssues || []).map((i) => i.issueType));
    assert.ok(types.has("EMPTY_CATCH"));
    assert.ok(types.has("OVERSIZED_FUNCTION"));
    assert.ok(types.has("DEEP_NESTING"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
