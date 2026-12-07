const fs = require("fs");
const path = require("path");

const PUBLIC_DIR = path.resolve(__dirname, "..", "frontend", "public");
const DEMO_DIR = path.join(PUBLIC_DIR, "demo");

function dirSizeBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

function assertFileRef(relPath, source) {
  if (!relPath) return;
  const normalized = relPath.replace(/^\.\//, "");
  const full = path.join(PUBLIC_DIR, normalized);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing referenced file "${relPath}" in ${source}`);
  }
}

function main() {
  const required = [
    "run-001.json",
    "run-002-fixed.json",
    "flow-graph.json",
    "flow-graph-fixed.json",
    "fixes/fix-previews.json",
    "verification.json",
    "repos/flawed-repo/run.json",
    "repos/flawed-repo/flow-graph.json",
    "repos/flawed-repo/verification.json",
  ];

  for (const rel of required) {
    const full = path.join(DEMO_DIR, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`Required demo file missing: ${rel}`);
    }
  }

  const run1 = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, "run-001.json"), "utf8"));
  const run2 = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, "run-002-fixed.json"), "utf8"));
  const previews = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, "fixes", "fix-previews.json"), "utf8"));
  const verification = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, "verification.json"), "utf8"));
  const repoRun = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, "repos", "flawed-repo", "run.json"), "utf8"));
  const repoVer = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, "repos", "flawed-repo", "verification.json"), "utf8"));

  for (const iss of run1.issues || []) {
    assertFileRef(iss.beforeScreenshot, "run-001.json");
  }
  for (const iss of run2.issues || []) {
    assertFileRef(iss.beforeScreenshot, "run-002-fixed.json");
  }
  for (const [k, p] of Object.entries(previews)) {
    assertFileRef(p.beforeScreenshot, `fix-previews.json (${k})`);
    assertFileRef(p.afterScreenshot, `fix-previews.json (${k})`);
  }
  for (const [k, v] of Object.entries(verification.passed || {})) {
    assertFileRef(v.afterScreenshot, `verification.json (${k})`);
  }
  for (const iss of repoRun.issues || []) {
    assertFileRef(iss.beforeScreenshot, "repos/flawed-repo/run.json");
  }
  for (const [k, v] of Object.entries(repoVer.passed || {})) {
    assertFileRef(v.afterScreenshot, `repos/flawed-repo/verification.json (${k})`);
  }

  const totalBytes = dirSizeBytes(DEMO_DIR);
  const mb = (totalBytes / (1024 * 1024)).toFixed(2);
  if (totalBytes > 10 * 1024 * 1024) {
    throw new Error(`public/demo/ is ${mb} MB, exceeding 10 MB limit`);
  }

  console.log(`check-demo passed: all referenced files exist, public/demo/ size is ${mb} MB (< 10 MB).`);
}

main();
