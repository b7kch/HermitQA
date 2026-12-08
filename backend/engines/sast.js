const fsp = require("fs/promises");
const path = require("path");
const vm = require("vm");
const { loadRepoConfig } = require("../utils/configLoader");

const IGNORED_DIRS = new Set(["node_modules", ".git", "screenshots", "data", "dist", "build", "coverage"]);
const FIXTURE_PREFIXES = [
  "frontend/public/demo",
  "backend/public",
  "backend/test",
  "backend/templates/benchmarks",
  "demo-app",
  "demo-app-fixed",
];
const CODE_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".html", ".py"]);
const SECRET_SCAN_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".html",
  ".py",
  ".json",
  ".yml",
  ".yaml",
  ".toml",
  ".ini",
  ".cfg",
  ".conf",
  ".sh",
]);

const BATCH_SIZE = 10;

const SECRET_PATTERNS = [
  { name: "AWS access key", regex: /\bAKIA[0-9A-Z]{16}\b/, cwe: "CWE-798" },
  { name: "GitHub ghp_ token", regex: /\bghp_[A-Za-z0-9]{10,}\b/, cwe: "CWE-798" },
  { name: "Google AIza key", regex: /\bAIza[0-9A-Za-z_-]{10,}\b/, cwe: "CWE-798" },
  {
    name: "private key header",
    regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    cwe: "CWE-798",
  },
  { name: "sk- API key", regex: /\bsk-[A-Za-z0-9_-]{20,}\b/, cwe: "CWE-798" },
];

const JS_UNSAFE_PATTERNS = [
  { name: "eval(", regex: /\beval\s*\(/, cwe: "CWE-95", snippet: "Avoid eval(); use JSON.parse or a safe parser." },
  {
    name: "new Function(",
    regex: /\bnew\s+Function\s*\(/,
    cwe: "CWE-95",
    snippet: "Avoid new Function(); use static functions instead.",
  },
  { name: "innerHTML =", regex: /\.innerHTML\s*=/, cwe: "CWE-79", snippet: "element.textContent = value;" },
  {
    name: "command injection (exec)",
    regex: /(?:^|[^\w.])(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{[^}]+\}[^`]*`|[^)\n]*\+[^)\n]*)/,
    cwe: "CWE-78",
    snippet: "Use execFile/execFileSync with an argument array and shell: false.",
  },
  {
    name: "path traversal (fs + path)",
    regex:
      /\bfs(?:Promises|p)?\.(?:readFile|readFileSync|writeFile|writeFileSync|unlink|unlinkSync|rm|rmSync|createReadStream|createWriteStream)\s*\([^)\n]*path\.(?:join|resolve)\s*\([^)\n]*\breq\./,
    cwe: "CWE-22",
    snippet: "Resolve the path and verify resolvedPath.startsWith(baseDir + path.sep) before fs access.",
  },
  {
    name: "weak hash (md5/sha1)",
    regex: /\bcreateHash\s*\(\s*["'](?:md5|sha1)["']\s*\)/i,
    cwe: "CWE-328",
    snippet: 'Use crypto.createHash("sha256") or a modern password hash (scrypt/argon2).',
  },
  {
    name: "insecure cookie (httpOnly: false)",
    regex: /\bhttpOnly\s*:\s*false\b/,
    cwe: "CWE-614",
    snippet: "Set httpOnly: true on session and auth cookies.",
  },
  {
    name: "insecure CORS (wildcard with credentials)",
    regex:
      /(?:origin\s*:\s*["']\*["'][^}\n]*credentials\s*:\s*true|credentials\s*:\s*true[^}\n]*origin\s*:\s*["']\*["'])/,
    cwe: "CWE-942",
    snippet: "Specify an explicit allowlisted origin instead of '*' when credentials: true.",
  },
];

const TS_REACT_UNSAFE_PATTERNS = [
  ...JS_UNSAFE_PATTERNS,
  {
    name: "dangerouslySetInnerHTML",
    regex: /\bdangerouslySetInnerHTML\b/,
    cwe: "CWE-79",
    snippet: "Render sanitized JSX text or use DOMPurify before rendering.",
  },
];

const PYTHON_UNSAFE_PATTERNS = [
  { name: "eval(", regex: /\beval\s*\(/, cwe: "CWE-95", snippet: "Use ast.literal_eval() instead of eval()." },
  { name: "exec(", regex: /\bexec\s*\(/, cwe: "CWE-95", snippet: "Avoid exec() on dynamic strings." },
  {
    name: "pickle.loads(",
    regex: /\bpickle\.loads?\s*\(/,
    cwe: "CWE-502",
    snippet: "Use json.loads() instead of pickle on untrusted data.",
  },
  {
    name: "yaml.load(",
    regex: /\byaml\.load\s*\((?!.*SafeLoader)/,
    cwe: "CWE-502",
    snippet: "Use yaml.safe_load() instead of yaml.load().",
  },
  {
    name: "subprocess shell=True",
    regex: /\bsubprocess\.[a-zA-Z_]+\([^)]*shell\s*=\s*True/,
    cwe: "CWE-78",
    snippet: "Pass argument arrays with shell=False.",
  },
  {
    name: "raw SQL string interpolation",
    regex: /(?:SELECT|INSERT|UPDATE|DELETE)\b[^#\n]*(?:f["']|["']\s*\+)/i,
    cwe: "CWE-89",
    snippet: "Use parameterized SQL queries instead of f-strings or concatenation.",
  },
];

function redactSecret(matchText) {
  const s = String(matchText || "");
  if (s.startsWith("-----BEGIN")) return "-----BEGIN***";
  if (s.length <= 7) return `${s.slice(0, 3)}***`;
  return `${s.slice(0, 7)}***`;
}

function isBadFilename(filename) {
  if (/\s/.test(filename)) return true;
  if (/\.(bak|old|orig|tmp|swp)$/i.test(filename)) return true;
  if (filename === ".DS_Store" || filename === "Thumbs.db") return true;
  return false;
}

function isCommentLine(line) {
  const trimmed = line.trim();
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("#")
  );
}

function isIgnoredByConfig(relPosix, ignorePaths) {
  return ignorePaths.some((ig) => {
    const norm = ig.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
    return relPosix === norm || relPosix.startsWith(`${norm}/`);
  });
}

async function collectFiles(rootDir, { includeFixtures = false, ignorePaths = [] } = {}) {
  const results = [];

  async function walk(dir) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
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
      if (ignorePaths.length > 0 && isIgnoredByConfig(relPosix, ignorePaths)) {
        continue;
      }
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  }

  await walk(rootDir);
  return results;
}

function passesProfileAndConfidence(issue, config) {
  if (config.disabledRules.includes(issue.issueType)) return false;
  const conf = typeof issue.confidence === "number" ? issue.confidence : 0.75;
  if (conf < config.minConfidence) return false;
  if (config.profile === "quiet") {
    return issue.severity === "CRITICAL" || issue.severity === "HIGH";
  }
  if (config.profile === "balanced") {
    return issue.severity !== "LOW" || conf >= 0.85;
  }
  return true;
}

async function scanSingleFile(folderPath, filePath) {
  const relPath = path.relative(folderPath, filePath).replace(/\\/g, "/");
  const baseName = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const issues = [];
  let checksRun = 0;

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
      evidenceTier: "PATTERN_MATCH",
      confidence: 0.75,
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
      evidenceTier: "PATTERN_MATCH",
      confidence: 0.75,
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

  if (!SECRET_SCAN_EXTENSIONS.has(ext) && !CODE_EXTENSIONS.has(ext)) {
    return { issues, checksRun };
  }

  let content;
  try {
    content = await fsp.readFile(filePath, "utf8");
  } catch {
    return { issues, checksRun };
  }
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
        evidenceTier: "AST_VERIFIED",
        confidence: 0.9,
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
          evidenceTier: "AST_VERIFIED",
          confidence: 0.9,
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

  // 4. Universal secrets
  checksRun += 1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const prevLine = i > 0 ? lines[i - 1] : "";
    if (prevLine.includes("hermitqa-ignore-next-line")) continue;
    for (const pattern of SECRET_PATTERNS) {
      const m = line.match(pattern.regex);
      if (m) {
        issues.push({
          nodeId: "sast-secrets",
          engine: "SAST",
          issueType: "HARDCODED_SECRET",
          severity: "CRITICAL",
          owasp: "OWASP A04:2025",
          cwe: pattern.cwe,
          title: `Hardcoded ${pattern.name} in ${relPath}:${i + 1}`,
          target: `${relPath}:${i + 1}`,
          evidence: `Matched secret prefix (${redactSecret(m[0])}) on line ${i + 1}.`,
          evidenceType: "PATTERN_MATCH",
          evidenceTier: "PATTERN_MATCH",
          confidence: 0.75,
          origin: "RULE",
          graphNodeId: null,
          reproduce: `grep -n "${m[0].slice(0, 8)}" "${relPath}"`,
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

  // 5. Language-routed unsafe code patterns (skip .json and comments)
  let unsafePatterns = null;
  if (ext === ".js" || ext === ".cjs" || ext === ".mjs" || ext === ".html") {
    unsafePatterns = JS_UNSAFE_PATTERNS;
  } else if (ext === ".ts" || ext === ".tsx" || ext === ".jsx") {
    unsafePatterns = TS_REACT_UNSAFE_PATTERNS;
  } else if (ext === ".py") {
    unsafePatterns = PYTHON_UNSAFE_PATTERNS;
  }

  if (unsafePatterns) {
    checksRun += 1;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const prevLine = i > 0 ? lines[i - 1] : "";
      if (prevLine.includes("hermitqa-ignore-next-line")) continue;
      if (isCommentLine(line)) continue;
      for (const unsafe of unsafePatterns) {
        if (unsafe.regex.test(line)) {
          issues.push({
            nodeId: unsafe.name === "innerHTML =" ? "sast-xss" : "sast-eval",
            engine: "SAST",
            issueType: "UNSAFE_PATTERN",
            severity: "HIGH",
            owasp: "OWASP A05:2025",
            cwe: unsafe.cwe,
            title: `Unsafe "${unsafe.name}" pattern in ${relPath}:${i + 1}`,
            target: `${relPath}:${i + 1}`,
            evidence: `Matched "${unsafe.name}" on line ${i + 1}: ${line.trim().slice(0, 120)}`,
            evidenceType: "PATTERN_MATCH",
            evidenceTier: "PATTERN_MATCH",
            confidence: 0.75,
            origin: "RULE",
            graphNodeId: null,
            reproduce: `grep -n "${unsafe.name}" "${relPath}"`,
            beforeScreenshot: null,
            patchable: unsafe.name === "innerHTML =",
            fixTemplateId: unsafe.name === "innerHTML =" ? "XSS_TEXTCONTENT" : "UNSAFE_PATTERN",
            fixCodeSnippet: unsafe.snippet,
            cursorFixPrompt: `In ${relPath} line ${i + 1}, replace ${unsafe.name} with a safe alternative (${unsafe.snippet}).`,
            fixStatus: "NONE",
          });
        }
      }
    }
  }

  return { issues, checksRun };
}

async function runSast(folderPath, options = {}) {
  const config = options.config || (await loadRepoConfig(folderPath));
  const files = Array.isArray(options.files)
    ? options.files
    : await collectFiles(folderPath, {
        includeFixtures: Boolean(options.includeFixtures),
        ignorePaths: config.ignorePaths,
      });

  const issues = [];
  let checksRun = 0;

  for (let i = 0; i < files.length; i += BATCH_SIZE) {
    const batch = files.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(batch.map((fp) => scanSingleFile(folderPath, fp)));
    for (const r of results) {
      checksRun += r.checksRun;
      for (const iss of r.issues) {
        if (passesProfileAndConfidence(iss, config)) {
          issues.push(iss);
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

module.exports = { runSast, collectFiles };
