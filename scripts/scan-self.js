const path = require("path");
const { runSast } = require("../backend/engines/sast");

const ROOT_DIR = path.resolve(__dirname, "..");
const TARGETS = [
  path.join(ROOT_DIR, "backend"),
  path.join(ROOT_DIR, "frontend", "src"),
  path.join(ROOT_DIR, "scripts"),
];

function isExpectedRuleOrTemplate(dirRel, target) {
  const file = String(target || "").split(":")[0];
  // SAST rule definitions and benchmark fix templates intentionally contain pattern literals
  if (
    dirRel === "backend" &&
    (file === "engines/sast.js" ||
      file.startsWith("templates/") ||
      file.startsWith("test/") ||
      file.startsWith("public/"))
  ) {
    return true;
  }
  return false;
}

async function main() {
  const blocking = [];

  for (const dir of TARGETS) {
    const dirRel = path.relative(ROOT_DIR, dir).replace(/\\/g, "/");
    const result = await runSast(dir);
    for (const issue of result.issues) {
      if (isExpectedRuleOrTemplate(dirRel, issue.target)) continue;
      if (
        issue.issueType === "HARDCODED_SECRET" ||
        issue.issueType === "UNSAFE_PATTERN" ||
        issue.issueType === "EXPOSED_ENV"
      ) {
        blocking.push({ dir: dirRel, ...issue });
      }
    }
  }

  if (blocking.length > 0) {
    console.error("Self-scan FAILED! Found security/hygiene issues in HermitQA source:");
    for (const b of blocking) {
      console.error(`  [${b.severity}] ${b.dir}/${b.target}: ${b.title}`);
    }
    process.exit(1);
  }

  console.log("Self-scan PASSED: 0 hardcoded secrets, 0 unsafe patterns, 0 exposed .env files in backend/, frontend/src/, and scripts/.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
