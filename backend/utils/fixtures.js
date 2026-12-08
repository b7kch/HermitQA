/* global AbortSignal */
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const DEFAULT_REPO = "https://github.com/b7kch/HermitQA-flawed_repo";
const DEFAULT_REF = "main";
const MAX_TAR_BYTES = 10 * 1024 * 1024; // 10 MB
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const OWNER_REPO_RE = /^[A-Za-z0-9_.-]{1,100}$/;

const inflightLocks = new Map();

function parseGithubSlug(repoUrl) {
  const raw = String(repoUrl || "").trim();
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid DEMO_FIXTURES_REPO URL: "${raw}"`);
  }
  if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "github.com") {
    throw new Error(`DEMO_FIXTURES_REPO must be an https://github.com/<owner>/<repo> URL.`);
  }
  const parts = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length !== 2) {
    throw new Error(`DEMO_FIXTURES_REPO must match https://github.com/<owner>/<repo>.`);
  }
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  if (!OWNER_REPO_RE.test(owner) || !OWNER_REPO_RE.test(repo)) {
    throw new Error(`Invalid GitHub owner or repo in DEMO_FIXTURES_REPO.`);
  }
  return { owner, repo };
}

function getFixturesBaseDir(ref = DEFAULT_REF) {
  if (process.env.VERCEL === "1") {
    return process.platform === "win32"
      ? path.join(os.tmpdir(), "hermitqa-fixtures", ref)
      : path.posix.join("/tmp/hermitqa-fixtures", ref);
  }
  try {
    fs.accessSync(REPO_ROOT, fs.constants.W_OK);
    return REPO_ROOT;
  } catch {
    return process.platform === "win32"
      ? path.join(os.tmpdir(), "hermitqa-fixtures", ref)
      : path.posix.join("/tmp/hermitqa-fixtures", ref);
  }
}

function parseTarEntries(tarBuffer) {
  const entries = [];
  let offset = 0;
  while (offset + 512 <= tarBuffer.length) {
    const header = tarBuffer.subarray(offset, offset + 512);
    offset += 512;

    // Two consecutive 512-byte zero blocks mark end of archive
    if (header.every((b) => b === 0)) break;

    const nameRaw = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefixRaw = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    const fullName = prefixRaw ? `${prefixRaw}/${nameRaw}` : nameRaw;

    const sizeOctal = header.subarray(124, 136).toString("utf8").replace(/\0.*$/, "").trim();
    const size = sizeOctal ? parseInt(sizeOctal, 8) : 0;
    const typeFlag = String.fromCharCode(header[156] || 48); // '0' default

    const data = tarBuffer.subarray(offset, offset + size);
    const paddedSize = Math.ceil(size / 512) * 512;
    offset += paddedSize;

    entries.push({ name: fullName, typeFlag, size, data });
  }
  return entries;
}

async function extractFilteredTar(tarBuffer, destRoot, allowedPrefixes) {
  const entries = parseTarEntries(tarBuffer);
  const resolvedRoot = path.resolve(destRoot);
  let extractedCount = 0;

  const hasPrefixedEntries = entries.some((entry) => {
    if (!entry.name || entry.name.endsWith("/pax_global_header") || entry.typeFlag === "g" || entry.typeFlag === "x") {
      return false;
    }
    const slashIdx = entry.name.indexOf("/");
    const relPath = slashIdx >= 0 ? entry.name.slice(slashIdx + 1) : entry.name;
    return allowedPrefixes.some((p) => relPath === p || relPath.startsWith(`${p}/`));
  });

  const flatTargetDir = !hasPrefixedEntries && allowedPrefixes.includes("demo-app") ? "demo-app" : null;

  for (const entry of entries) {
    if (!entry.name || entry.name.endsWith("/pax_global_header") || entry.typeFlag === "g" || entry.typeFlag === "x") {
      continue;
    }

    // Reject symlinks ('2') and hardlinks ('1')
    if (entry.typeFlag === "1" || entry.typeFlag === "2") {
      throw new Error(`Refusing symlink/hardlink entry in fixture archive: ${entry.name}`);
    }

    // Strip leading <repo>-<ref>/ prefix
    const slashIdx = entry.name.indexOf("/");
    const relPath = slashIdx >= 0 ? entry.name.slice(slashIdx + 1) : entry.name;
    if (!relPath) continue;

    // Reject absolute paths and .. traversal
    if (path.isAbsolute(relPath) || relPath.startsWith("/") || relPath.startsWith("\\")) {
      throw new Error(`Refusing absolute path in fixture archive: ${relPath}`);
    }
    const parts = relPath.split(/[\\/]/);
    if (parts.includes("..")) {
      throw new Error(`Refusing path traversal in fixture archive: ${relPath}`);
    }

    const normalizedPosix = parts.join("/");
    let destRel = normalizedPosix;
    if (flatTargetDir) {
      destRel = `${flatTargetDir}/${normalizedPosix}`;
    } else {
      const isAllowed = allowedPrefixes.some(
        (p) => normalizedPosix === p || normalizedPosix.startsWith(`${p}/`)
      );
      if (!isAllowed) continue;
    }

    const targetPath = path.resolve(resolvedRoot, destRel);
    const relToRoot = path.relative(resolvedRoot, targetPath);
    if (!relToRoot || relToRoot.startsWith("..") || path.isAbsolute(relToRoot)) {
      throw new Error(`Canonical containment check failed for ${relPath}`);
    }

    if (entry.typeFlag === "5" || normalizedPosix.endsWith("/")) {
      await fsp.mkdir(targetPath, { recursive: true });
    } else if (entry.typeFlag === "0" || entry.typeFlag === "\0") {
      await fsp.mkdir(path.dirname(targetPath), { recursive: true });
      await fsp.writeFile(targetPath, entry.data);
      extractedCount += 1;
    }
  }

  return extractedCount;
}

async function ensureDemoFixtures({ variant = "demo-app", force = false } = {}) {
  const repoUrl = process.env.DEMO_FIXTURES_REPO || DEFAULT_REPO;
  const ref = (process.env.DEMO_FIXTURES_REF || DEFAULT_REF).trim() || DEFAULT_REF;
  const { owner, repo } = parseGithubSlug(repoUrl);

  const variants =
    variant === "all"
      ? ["demo-app", "demo-app-fixed"]
      : variant === "demo-app-fixed"
      ? ["demo-app-fixed"]
      : ["demo-app"];

  const baseDir = getFixturesBaseDir(ref);

  if (!force) {
    const allExist = variants.every((v) => fs.existsSync(path.join(baseDir, v, "package.json")));
    if (allExist) {
      return {
        baseDir,
        paths: Object.fromEntries(variants.map((v) => [v, path.join(baseDir, v)])),
        cached: true,
      };
    }
  }

  const lockKey = `${baseDir}::${variants.join(",")}`;
  if (inflightLocks.has(lockKey)) {
    return inflightLocks.get(lockKey);
  }

  const promise = (async () => {
    try {
      const tarballUrl = `https://codeload.github.com/${owner}/${repo}/tar.gz/refs/heads/${encodeURIComponent(ref)}`;
      const res = await fetch(tarballUrl, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) {
        throw new Error(`Failed to fetch demo fixtures (${res.status} ${res.statusText}) from ${tarballUrl}`);
      }

      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength > MAX_TAR_BYTES) {
        throw new Error(`Demo fixtures archive exceeds 10 MB limit (${arrayBuf.byteLength} bytes).`);
      }

      const tarBuf = zlib.gunzipSync(Buffer.from(arrayBuf));
      await extractFilteredTar(tarBuf, baseDir, variants);

      return {
        baseDir,
        paths: Object.fromEntries(variants.map((v) => [v, path.join(baseDir, v)])),
        cached: false,
      };
    } finally {
      inflightLocks.delete(lockKey);
    }
  })();

  inflightLocks.set(lockKey, promise);
  return promise;
}

async function maybeEnsureDemoFixture(folderPath) {
  if (!folderPath || typeof folderPath !== "string") return folderPath;
  const trimmed = folderPath.trim();
  const base = path.basename(trimmed);
  if (base !== "demo-app" && base !== "demo-app-fixed") {
    return folderPath;
  }
  const { paths } = await ensureDemoFixtures({ variant: base });
  return paths[base] || folderPath;
}

module.exports = {
  ensureDemoFixtures,
  maybeEnsureDemoFixture,
  getFixturesBaseDir,
  parseTarEntries,
  extractFilteredTar,
  parseGithubSlug,
};
