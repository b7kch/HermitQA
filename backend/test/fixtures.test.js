const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  ensureDemoFixtures,
  getFixturesBaseDir,
  extractFilteredTar,
  parseGithubSlug,
} = require("../utils/fixtures");

function buildTarHeader(name, size = 0, typeFlag = "0") {
  const header = Buffer.alloc(512, 0);
  Buffer.from(name, "utf8").copy(header, 0, 0, Math.min(100, name.length));
  Buffer.from("0000644\0", "ascii").copy(header, 100);
  Buffer.from("0000000\0", "ascii").copy(header, 108);
  Buffer.from("0000000\0", "ascii").copy(header, 116);
  const sizeOctal = size.toString(8).padStart(11, "0") + "\0";
  Buffer.from(sizeOctal, "ascii").copy(header, 124);
  Buffer.from("00000000000\0", "ascii").copy(header, 136);
  Buffer.from("        ", "ascii").copy(header, 148); // checksum placeholder
  Buffer.from(typeFlag, "ascii").copy(header, 156);
  Buffer.from("ustar\0", "ascii").copy(header, 257);
  Buffer.from("00", "ascii").copy(header, 263);

  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i];
  const chk = sum.toString(8).padStart(6, "0") + "\0 ";
  Buffer.from(chk, "ascii").copy(header, 148);
  return header;
}

function buildTarBuffer(entries) {
  const chunks = [];
  for (const entry of entries) {
    const data = entry.data ? Buffer.from(entry.data, "utf8") : Buffer.alloc(0);
    chunks.push(buildTarHeader(entry.name, data.length, entry.typeFlag || "0"));
    if (data.length > 0) {
      chunks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}

test("extractFilteredTar rejects zip-slip, absolute paths, and symlinks/hardlinks", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hermitqa-tar-test-"));
  try {
    const tarZipSlip = buildTarBuffer([
      { name: "HermitQA-flawed_repo-main/demo-app/../../evil.txt", data: "x" },
    ]);
    await assert.rejects(
      () => extractFilteredTar(tarZipSlip, tmpDir, ["demo-app/"]),
      /traversal|unsafe/i
    );

    const tarAbs = buildTarBuffer([
      { name: "/etc/passwd", data: "x" },
    ]);
    // Absolute path outside allowed prefix or rejected directly
    const tarAbsInPrefix = buildTarBuffer([
      { name: "HermitQA-flawed_repo-main//demo-app/a.txt", data: "x" },
    ]);
    await extractFilteredTar(tarAbs, tmpDir, ["demo-app/"]);
    assert.equal(fs.existsSync(path.join(tmpDir, "etc", "passwd")), false);
    await assert.rejects(
      () => extractFilteredTar(tarAbsInPrefix, tmpDir, ["demo-app/"]),
      /absolute/i
    );

    const tarSymlink = buildTarBuffer([
      { name: "HermitQA-flawed_repo-main/demo-app/link", typeFlag: "2" },
    ]);
    await assert.rejects(
      () => extractFilteredTar(tarSymlink, tmpDir, ["demo-app/"]),
      /symlink|hardlink/i
    );

    const tarHardlink = buildTarBuffer([
      { name: "HermitQA-flawed_repo-main/demo-app/hardlink", typeFlag: "1" },
    ]);
    await assert.rejects(
      () => extractFilteredTar(tarHardlink, tmpDir, ["demo-app/"]),
      /symlink|hardlink/i
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("getFixturesBaseDir uses tmpdir when VERCEL=1", () => {
  const prev = process.env.VERCEL;
  process.env.VERCEL = "1";
  try {
    const dir = getFixturesBaseDir("main");
    assert.equal(dir, path.join(os.tmpdir(), "hermitqa-fixtures", "main"));
  } finally {
    if (prev === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prev;
  }
});

test("ensureDemoFixtures reuses warm cache without network and rejects invalid repo URL", async () => {
  await ensureDemoFixtures({ variant: "demo-app", force: false });
  const res = await ensureDemoFixtures({ variant: "demo-app", force: false });
  assert.equal(res.cached, true);
  assert.ok(fs.existsSync(res.paths["demo-app"]));

  assert.throws(() => parseGithubSlug("not-a-github-url"), /Invalid DEMO_FIXTURES_REPO/i);
});
