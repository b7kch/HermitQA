const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { runSast } = require("../engines/sast");
const { buildFlowGraph } = require("../engines/flowGraph");

test("runSast flags command injection (CWE-78) and ignores static/execFile calls", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-cwe78-"));
  try {
    fs.writeFileSync(
      path.join(tmp, "vuln.mjs"),
      'import { exec, execSync } from "child_process";\nexec(`ls ${userDir}`);\nexecSync("cat " + filePath);\n',
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmp, "safe.mjs"),
      'import { execFile } from "child_process";\nexecFile("ls", [userDir], { shell: false });\nconst m = /a/.exec("a" + "b");\n',
      "utf8"
    );

    const res = await runSast(tmp);
    const cwe78 = res.issues.filter((i) => i.cwe === "CWE-78");
    assert.equal(cwe78.length, 2);
    assert.ok(cwe78.every((i) => i.target.startsWith("vuln.mjs:")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runSast flags path traversal (CWE-22) and ignores contained/static fs calls", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-cwe22-"));
  try {
    fs.writeFileSync(
      path.join(tmp, "routes.ts"),
      'import fs from "fs";\nimport path from "path";\nexport function read(req: any) { return fs.readFileSync(path.join("/data", req.params.file), "utf8"); }\n',
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmp, "safe.ts"),
      'import fs from "fs";\nimport path from "path";\nexport function readSafe() { return fs.readFileSync(path.join("/data", "config.json"), "utf8"); }\n',
      "utf8"
    );

    const res = await runSast(tmp);
    const cwe22 = res.issues.filter((i) => i.cwe === "CWE-22");
    assert.equal(cwe22.length, 1);
    assert.ok(cwe22[0].target.startsWith("routes.ts:"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runSast flags weak hashes (CWE-328) and ignores sha256", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-cwe328-"));
  try {
    fs.writeFileSync(
      path.join(tmp, "hash.cjs"),
      'const crypto = require("crypto");\nconst h1 = crypto.createHash("md5").update(x).digest("hex");\nconst h2 = crypto.createHash("sha1").update(x).digest("hex");\nconst ok = crypto.createHash("sha256").update(x).digest("hex");\n',
      "utf8"
    );

    const res = await runSast(tmp);
    const cwe328 = res.issues.filter((i) => i.cwe === "CWE-328");
    assert.equal(cwe328.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runSast flags insecure cookie (CWE-614) and wildcard CORS with credentials (CWE-942)", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-cwe614-942-"));
  try {
    fs.writeFileSync(
      path.join(tmp, "auth.js"),
      'res.cookie("sid", token, { httpOnly: false, secure: true });\napp.use(cors({ origin: "*", credentials: true }));\n',
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmp, "safe.js"),
      'res.cookie("sid", token, { httpOnly: true, secure: true });\napp.use(cors({ origin: "https://example.com", credentials: true }));\n',
      "utf8"
    );

    const res = await runSast(tmp);
    assert.equal(res.issues.filter((i) => i.cwe === "CWE-614").length, 1);
    assert.equal(res.issues.filter((i) => i.cwe === "CWE-942").length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("buildFlowGraph safely skips unparseable TS/JSX syntax without crashing", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-fg-ext-"));
  try {
    fs.writeFileSync(path.join(tmp, "App.jsx"), "export const App = () => <div>Hello</div>;\n", "utf8");
    fs.writeFileSync(path.join(tmp, "types.ts"), "export interface User { id: string; }\n", "utf8");
    fs.writeFileSync(path.join(tmp, "mod.mjs"), "export function ping() { return 'pong'; }\n", "utf8");

    const graph = await buildFlowGraph(tmp);
    assert.ok(graph && Array.isArray(graph.nodes));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
