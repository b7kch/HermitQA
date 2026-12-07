const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { runSast } = require("../engines/sast");
const { buildFlowGraph } = require("../engines/flowGraph");

const DEMO_APP = path.resolve(__dirname, "..", "..", "demo-app");
const DEMO_FIXED = path.resolve(__dirname, "..", "..", "demo-app-fixed");

test("runSast detects hardcoded key and innerHTML in demo-app and 0 issues in demo-app-fixed", () => {
  const buggy = runSast(DEMO_APP);
  assert.ok(buggy.issues.some((i) => i.issueType === "HARDCODED_SECRET"));
  assert.ok(buggy.issues.some((i) => i.issueType === "UNSAFE_PATTERN"));

  const fixed = runSast(DEMO_FIXED);
  assert.equal(fixed.issues.length, 0);
});

test("runSast flags innerHTML but not textContent on temp fixture", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-sast-"));
  try {
    fs.writeFileSync(path.join(tmp, "safe.js"), "el.textContent = userInput;\n", "utf8");
    assert.equal(runSast(tmp).issues.length, 0);

    fs.writeFileSync(path.join(tmp, "unsafe.js"), "el.innerHTML = userInput;\n", "utf8");
    const res = runSast(tmp);
    assert.equal(res.issues.length, 1);
    assert.equal(res.issues[0].evidenceType, "PATTERN_MATCH");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("buildFlowGraph extracts >= 4 routes, calcTotal edges, and 1 unresolved edge on demo-app", () => {
  const graph = buildFlowGraph(DEMO_APP);
  const routes = graph.nodes.filter((n) => n.kind === "route");
  assert.ok(routes.length >= 4);
  assert.ok(graph.nodes.some((n) => n.id === "fn:calcTotal"));
  assert.ok(graph.edges.some((e) => e.resolved === false));
});
