const fs = require("fs");
const path = require("path");
const vm = require("vm");

const IGNORED_DIRS = new Set(["node_modules", ".git", "screenshots", "data", "dist", "build", "coverage"]);
const FIXTURE_PREFIXES = [
  "frontend/public/demo",
  "backend/public",
  "backend/test",
  "backend/templates/benchmarks",
  "demo-app",
  "demo-app-fixed",
];
const CODE_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".html"]);

const SECRET_PATTERNS = [
  { name: "sk- API key", regex: /\bsk-[A-Za-z0-9_-]{8,}/ },
  { name: "Google AIza key", regex: /\bAIza[0-9A-Za-z_-]{10,}/ },
  { name: "GitHub ghp_ token", regex: /\bghp_[A-Za-z0-9]{10,}/ },
];

const UNSAFE_PATTERNS = [
  { name: "eval(", regex: /\beval\s*\(/, cwe: "CWE-95", snippet: "Avoid eval(); use JSON.parse or a safe parser." },
  { name: "innerHTML =", regex: /\.innerHTML\s*=/, cwe: "CWE-79", snippet: "element.textContent = value;" },
];

function collectFiles(rootDir, { includeFixtures = false } = {}) {
  const results = [];

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      const relPosix = path.relative(rootDir, fullPath).replace(/\\/g, "/");
      if (
        !includeFixtures &&
        FIXTURE_PREFIXES.some((prefix) => relPosix === prefix || relPosix.startsWith(`${prefix}/`))
      ) {
        continue;
      }
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  }

  walk(rootDir);
  return results;
}

function isBadFilename(filename) {
  if (/\s/.test(filename)) return true;
  if (/\.(bak|old|orig|tmp|swp)$/i.test(filename)) return true;
  if (filename === ".DS_Store" || filename === "Thumbs.db") return true;
  return false;
}

function runSast(folderPath, options = {}) {
  const files = collectFiles(folderPath, options);
  const issues = [];
  let checksRun = 0;

  for (const filePath of files) {
    const relPath = path.relative(folderPath, filePath).replace(/\\/g, "/");
    const baseName = path.basename(filePath);
    const ext = path.extname(filePath).toLowerCase();

    // 1. Exposed .env files
    checksRun += 1;
    if (baseName === ".env" || baseName.startsWith(".env.")) {
      issues.push({
        nodeId: "sast-hygiene",
        engine: "SAST",
        issueType: "EXPOSED_ENV",
        severity: "HIGH",
        owasp: "OWASP A02:2025",
        cwe: "CWE-538",
        title: `Exposed environment file: ${relPath}`,
        target: relPath,
        evidence: `Found ${baseName} inside target folder.`,
        evidenceType: "PATTERN_MATCH",
        origin: "RULE",
        graphNodeId: null,
        reproduce: `ls -la "${relPath}"`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "REMOVE_EXPOSED_ENV",
        fixCodeSnippet: "Move secrets to environment variables outside the served/committed folder.",
        cursorFixPrompt: `Remove ${relPath} from the repository and add .env* to .gitignore.`,
        fixStatus: "NONE",
      });
    }

    // 2. Bad filenames
    checksRun += 1;
    if (isBadFilename(baseName)) {
      issues.push({
        nodeId: "sast-hygiene",
        engine: "SAST",
        issueType: "BAD_FILENAME",
        severity: "MEDIUM",
        owasp: "OWASP A02:2025",
        cwe: "CWE-538",
        title: `Suspicious or messy filename: ${relPath}`,
        target: relPath,
        evidence: `Filename "${baseName}" matches backup/whitespace/OS metadata pattern.`,
        evidenceType: "PATTERN_MATCH",
        origin: "RULE",
        graphNodeId: null,
        reproduce: `ls -la "${relPath}"`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "RENAME_BAD_FILE",
        fixCodeSnippet: "Rename or remove backup/OS metadata files.",
        cursorFixPrompt: `Clean up or rename ${relPath} so no backup or whitespace filenames remain.`,
        fixStatus: "NONE",
      });
    }

    if (!CODE_EXTENSIONS.has(ext) && ext !== ".json") continue;

    const content = fs.readFileSync(filePath, "utf8");
    const lines = content.split(/\r?\n/);

    // 3. Syntax check for JS / JSON
    if (ext === ".json") {
      checksRun += 1;
      try {
        JSON.parse(content);
      } catch (err) {
        issues.push({
          nodeId: "sast-hygiene",
          engine: "SAST",
          issueType: "SYNTAX_ERROR",
          severity: "HIGH",
          owasp: "OWASP A10:2025",
          cwe: "CWE-20",
          title: `JSON syntax error in ${relPath}`,
          target: relPath,
          evidence: err.message,
          evidenceType: "PATTERN_MATCH",
        origin: "RULE",
        graphNodeId: null,
          reproduce: `node -e "JSON.parse(require('fs').readFileSync('${relPath}','utf8'))"`,
          beforeScreenshot: null,
          patchable: false,
          fixTemplateId: "FIX_SYNTAX_ERROR",
          fixCodeSnippet: "Fix invalid JSON syntax.",
          cursorFixPrompt: `Fix the JSON syntax error in ${relPath}: ${err.message}`,
          fixStatus: "NONE",
        });
      }
    } else if (ext === ".js" || ext === ".cjs") {
      const isEsmSyntax =
        ext === ".js" &&
        (baseName.endsWith(".config.js") ||
          relPath.startsWith("frontend/") ||
          /^\s*(import\s+[\w*{'"`]|export\s+(default|const|let|var|function|class|\{))/m.test(content));
      if (!isEsmSyntax) {
        checksRun += 1;
        try {
          new vm.Script(content, { filename: relPath });
        } catch (err) {
          issues.push({
            nodeId: "sast-hygiene",
            engine: "SAST",
            issueType: "SYNTAX_ERROR",
            severity: "HIGH",
            owasp: "OWASP A10:2025",
            cwe: "CWE-20",
            title: `JavaScript syntax error in ${relPath}`,
            target: relPath,
            evidence: err.message,
            evidenceType: "PATTERN_MATCH",
            origin: "RULE",
            graphNodeId: null,
            reproduce: `node --check "${relPath}"`,
            beforeScreenshot: null,
            patchable: false,
            fixTemplateId: "FIX_SYNTAX_ERROR",
            fixCodeSnippet: "Fix JavaScript syntax error.",
            cursorFixPrompt: `Fix the JavaScript syntax error in ${relPath}: ${err.message}`,
            fixStatus: "NONE",
          });
        }
      }
    }

    // 4. Hardcoded secrets (sk-, AIza, ghp_)
    checksRun += 1;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      for (const pattern of SECRET_PATTERNS) {
        const match = line.match(pattern.regex);
        if (match) {
          const masked = match[0].slice(0, 7) + "***";
          issues.push({
            nodeId: "sast-secrets",
            engine: "SAST",
            issueType: "HARDCODED_SECRET",
            severity: "CRITICAL",
            owasp: "OWASP A04:2025",
            cwe: "CWE-798",
            title: `Hardcoded ${pattern.name} in ${relPath}:${i + 1}`,
            target: `${relPath}:${i + 1}`,
            evidence: `Matched secret prefix (${masked}) on line ${i + 1}.`,
            evidenceType: "PATTERN_MATCH",
        origin: "RULE",
        graphNodeId: null,
            reproduce: `grep -n "${match[0].slice(0, 8)}" "${relPath}"`,
            beforeScreenshot: null,
            patchable: true,
            fixTemplateId: "SECRET_TO_ENV",
            fixCodeSnippet: "const API_KEY = process.env.API_KEY || '';",
            cursorFixPrompt: `In ${relPath} line ${i + 1}, replace the hardcoded secret with process.env.API_KEY. Change nothing else.`,
            fixStatus: "NONE",
          });
        }
      }
    }

    // 5. Unsafe patterns (eval(, innerHTML =)
    checksRun += 1;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      for (const unsafe of UNSAFE_PATTERNS) {
        if (unsafe.regex.test(line)) {
          issues.push({
            nodeId: "sast-hygiene",
            engine: "SAST",
            issueType: "UNSAFE_PATTERN",
            severity: "HIGH",
            owasp: "OWASP A05:2025",
            cwe: unsafe.cwe,
            title: `Unsafe "${unsafe.name}" pattern in ${relPath}:${i + 1}`,
            target: `${relPath}:${i + 1}`,
            evidence: `Line ${i + 1}: ${line.trim()}`,
            evidenceType: "PATTERN_MATCH",
        origin: "RULE",
        graphNodeId: null,
            reproduce: `grep -n "${unsafe.name}" "${relPath}"`,
            beforeScreenshot: null,
            patchable: true,
            fixTemplateId: unsafe.name === "innerHTML =" ? "XSS_TEXTCONTENT" : "REMOVE_EVAL",
            fixCodeSnippet: unsafe.snippet,
            cursorFixPrompt: `In ${relPath} line ${i + 1}, replace unsafe ${unsafe.name} with safe DOM/data handling. Change nothing else.`,
            fixStatus: "NONE",
          });
        }
      }
    }
  }

  return {
    filesScanned: files.length,
    checksRun,
    issues,
  };
}

module.exports = { runSast };
