const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { validateTarget, validateFolder, validateUrl } = require("../utils/guard");
const { parseRepoUrl, cleanupClone } = require("../utils/ingest");

test("validateUrl accepts localhost and 127.0.0.1 and rejects external hosts", () => {
  assert.equal(validateUrl("http://localhost:4000").ok, true);
  assert.equal(validateUrl("http://127.0.0.1:4100").ok, true);
  assert.equal(validateUrl("http://example.com").ok, false);
  assert.equal(validateUrl("ftp://localhost:4000").ok, false);
});

test("validateFolder accepts workspace subfolders and rejects path traversal", () => {
  assert.equal(validateFolder("demo-app").ok, true);
  assert.equal(validateFolder("../../etc").ok, false);
  assert.equal(validateFolder("/tmp").ok, false);
});

test("validateTarget combines URL and folder checks", () => {
  const ok = validateTarget("http://localhost:4000", "demo-app");
  assert.equal(ok.ok, true);
  assert.equal(path.basename(ok.resolvedFolder), "demo-app");
  assert.equal(validateTarget("http://example.com", "demo-app").ok, false);
});

test("parseRepoUrl accepts valid GitHub URLs and rejects unsafe schemes/credentials", () => {
  const parsed = parseRepoUrl("https://github.com/b7kch/HermitQA-flawed_repo.git");
  assert.equal(parsed.owner, "b7kch");
  assert.equal(parsed.repo, "HermitQA-flawed_repo");

  for (const bad of [
    "http://github.com/a/b",
    "https://gitlab.com/a/b",
    "https://user:pw@github.com/a/b",
    "file:///tmp/x",
    "https://github.com/a/b?token=1",
  ]) {
    assert.throws(() => parseRepoUrl(bad));
  }
});

test("cleanupClone refuses paths outside clones/", () => {
  assert.throws(() => cleanupClone("/tmp"));
  assert.throws(() => cleanupClone(path.resolve(__dirname, "..")));
});

test("HERMITQA_WORKSPACE override enforces custom root, accepts inside path, and rejects outside/traversal", () => {
  const prev = process.env.HERMITQA_WORKSPACE;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-ws-"));
  const insideDir = path.join(tmpRoot, "my-app");
  fs.mkdirSync(insideDir, { recursive: true });
  try {
    process.env.HERMITQA_WORKSPACE = tmpRoot;
    assert.equal(validateFolder("my-app").ok, true);
    assert.equal(validateFolder(insideDir).ok, true);
    assert.equal(validateFolder("../outside").ok, false);
    assert.equal(validateFolder(path.resolve(__dirname, "..", "..", "demo-app")).ok, false);
  } finally {
    if (prev === undefined) {
      delete process.env.HERMITQA_WORKSPACE;
    } else {
      process.env.HERMITQA_WORKSPACE = prev;
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
