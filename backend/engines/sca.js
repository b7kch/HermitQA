const fsp = require("fs/promises");
const path = require("path");

const LOCKFILES = ["package-lock.json", "yarn.lock", "pnpm-lock.yaml"];

const KNOWN_INSECURE_PACKAGES = {
  request: "Deprecated HTTP client with unpatched vulnerabilities; use native fetch or undici.",
  "node-uuid": "Deprecated and uses weak Math.random fallback in old versions; use crypto.randomUUID().",
  "event-stream": "Historically compromised supply-chain package; remove or audit exact version.",
  "ua-parser-js": "Ensure >= 0.7.33 / 1.0.33 due to prior supply-chain / ReDoS advisories.",
  lodash: "Ensure >= 4.17.21 to avoid prototype pollution CVEs (CVE-2020-8203 / CVE-2021-23337).",
};

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function runSca(folderPath) {
  const issues = [];
  let checksRun = 0;

  const pkgPath = path.join(folderPath, "package.json");
  if (!(await exists(pkgPath))) {
    return { issues, checksRun };
  }

  let pkg;
  try {
    const raw = await fsp.readFile(pkgPath, "utf8");
    pkg = JSON.parse(raw);
  } catch {
    return { issues, checksRun };
  }

  const deps = {
    ...(pkg.dependencies && typeof pkg.dependencies === "object" ? pkg.dependencies : {}),
    ...(pkg.devDependencies && typeof pkg.devDependencies === "object" ? pkg.devDependencies : {}),
  };
  const depNames = Object.keys(deps);
  if (depNames.length === 0) {
    return { issues, checksRun };
  }

  // 1. Missing lockfile check
  checksRun += 1;
  const lockChecks = await Promise.all(LOCKFILES.map((lf) => exists(path.join(folderPath, lf))));
  if (!lockChecks.some(Boolean)) {
    issues.push({
      nodeId: "sca-lockfile",
      graphNodeId: null,
      engine: "SAST",
      issueType: "MISSING_LOCKFILE",
      severity: "MEDIUM",
      owasp: "OWASP A06:2025",
      cwe: "CWE-1395",
      title: "Missing lockfile for npm/yarn/pnpm dependencies",
      target: "package.json",
      evidence: `Found ${depNames.length} dependencies in package.json with no package-lock.json, yarn.lock, or pnpm-lock.yaml.`,
      evidenceType: "PATTERN_MATCH",
      evidenceTier: "SCA_VERIFIED",
      confidence: 0.9,
      origin: "RULE",
      reproduce: "ls -la package-lock.json yarn.lock pnpm-lock.yaml",
      beforeScreenshot: null,
      patchable: false,
      fixTemplateId: "ADD_LOCKFILE",
      fixCodeSnippet: "npm install --package-lock-only",
      cursorFixPrompt: "Generate and commit package-lock.json to pin transitive dependency versions.",
      fixStatus: "NONE",
    });
  }

  // 2. Wildcard / unpinned versions and known insecure/deprecated packages
  for (const name of depNames) {
    checksRun += 1;
    const version = String(deps[name] || "").trim();
    if (version === "*" || version.toLowerCase() === "latest") {
      issues.push({
        nodeId: "sca-unpinned",
        graphNodeId: null,
        engine: "SAST",
        issueType: "UNPINNED_DEPENDENCY",
        severity: "HIGH",
        owasp: "OWASP A06:2025",
        cwe: "CWE-1104",
        title: `Unpinned wildcard dependency "${name}": "${version}"`,
        target: "package.json",
        evidence: `Dependency "${name}" uses "${version}", allowing arbitrary breaking or malicious updates.`,
        evidenceType: "PATTERN_MATCH",
        evidenceTier: "SCA_VERIFIED",
        confidence: 0.9,
        origin: "RULE",
        reproduce: `node -e "console.log(require('./package.json').dependencies['${name}'])"`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "PIN_DEPENDENCY",
        fixCodeSnippet: `"${name}": "^<pinned-version>"`,
        cursorFixPrompt: `Pin "${name}" in package.json to a specific semver version instead of "${version}".`,
        fixStatus: "NONE",
      });
    }

    if (Object.prototype.hasOwnProperty.call(KNOWN_INSECURE_PACKAGES, name)) {
      const isLodashSafe =
        name === "lodash" && /^[\^~]?4\.17\.(2[1-9]|[3-9]\d)/.test(version);
      if (!isLodashSafe) {
        issues.push({
          nodeId: "sca-known-vuln",
          graphNodeId: null,
          engine: "SAST",
          issueType: "INSECURE_DEPENDENCY",
          severity: "MEDIUM",
          owasp: "OWASP A06:2025",
          cwe: "CWE-1104",
          title: `Known deprecated/vulnerable package "${name}" (${version})`,
          target: "package.json",
          evidence: KNOWN_INSECURE_PACKAGES[name],
          evidenceType: "PATTERN_MATCH",
          evidenceTier: "SCA_VERIFIED",
          confidence: 0.9,
          origin: "RULE",
          reproduce: `npm ls ${name}`,
          beforeScreenshot: null,
          patchable: false,
          fixTemplateId: "UPGRADE_DEPENDENCY",
          fixCodeSnippet: `Update or replace "${name}" in package.json.`,
          cursorFixPrompt: `${KNOWN_INSECURE_PACKAGES[name]} Update "${name}" in package.json.`,
          fixStatus: "NONE",
        });
      }
    }
  }

  return { issues, checksRun };
}

module.exports = { runSca };
