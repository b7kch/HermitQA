const assert = require("assert");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

process.env.ALLOW_LOCAL_REPOS = "true";

const { CLONES_ROOT, parseRepoUrl, cloneRepo, cleanupClone } = require("../backend/utils/ingest");
const { install } = require("../backend/utils/runtime");

function createTempGitRepo(name, populateFn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `hermitqa-fixture-${name}-`));
  populateFn(dir);
  execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@hermitqa.local"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "HermitQA Test"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "fixture"], { cwd: dir, stdio: "ignore" });
  return dir;
}

function isPortListening(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(true));
    server.once("listening", () => {
      server.close(() => resolve(false));
    });
    server.listen(port, "127.0.0.1");
  });
}

async function main() {
  // 1. URL rejections from G1
  const badUrls = [
    "http://github.com/a/b",
    "https://gitlab.com/a/b",
    "https://user:pw@github.com/a/b",
    "file:///tmp/x",
    "https://github.com/a/b?token=1",
  ];
  for (const url of badUrls) {
    assert.throws(() => parseRepoUrl(url), `Expected parseRepoUrl to reject: ${url}`);
  }
  console.log("PASS 1/4: All G1 invalid URLs rejected.");

  // 2. postinstall hook blocked (--ignore-scripts)
  const hookRepo = createTempGitRepo("postinstall", (dir) => {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "hook-test",
        version: "1.0.0",
        scripts: {
          postinstall: "node -e \"require('fs').writeFileSync('PWNED.txt','pwned')\"",
          start: "node -e \"setInterval(()=>{},1000)\"",
        },
      }),
      "utf8"
    );
  });

  let clonedHookDir = null;
  try {
    const parsed = parseRepoUrl(hookRepo);
    const cloned = await cloneRepo(parsed);
    clonedHookDir = cloned.cloneDir;
    await install(cloned.cloneDir);
    assert.strictEqual(
      fs.existsSync(path.join(cloned.cloneDir, "PWNED.txt")),
      false,
      "postinstall script must NOT run during install!"
    );
    cleanupClone(cloned.cloneDir);
    clonedHookDir = null;
    console.log("PASS 2/4: postinstall hook blocked (PWNED.txt not created).");
  } finally {
    if (clonedHookDir) cleanupClone(clonedHookDir);
    fs.rmSync(hookRepo, { recursive: true, force: true });
  }

  // 3. Repo over file/size limit is rejected and deleted
  const hugeRepo = createTempGitRepo("oversize", (dir) => {
    for (let i = 0; i < 5005; i += 1) {
      fs.writeFileSync(path.join(dir, `f_${i}.txt`), "x");
    }
  });

  let hugeRejected = false;
  try {
    const parsedHuge = parseRepoUrl(hugeRepo);
    await cloneRepo(parsedHuge);
  } catch (err) {
    hugeRejected = /maximum (file|size) limit/i.test(err.message);
  } finally {
    fs.rmSync(hugeRepo, { recursive: true, force: true });
  }
  assert.strictEqual(hugeRejected, true, "Expected oversize/over-file repo to be rejected.");
  console.log("PASS 3/4: Over-limit repo rejected and deleted.");

  // 4. clones/ is empty and no process listening on 4100-4199
  const clonesLeft = fs.existsSync(CLONES_ROOT) ? fs.readdirSync(CLONES_ROOT) : [];
  assert.strictEqual(clonesLeft.length, 0, `Expected clones/ empty, found: ${clonesLeft.join(", ")}`);

  for (let port = 4100; port <= 4199; port += 1) {
    const busy = await isPortListening(port);
    assert.strictEqual(busy, false, `Expected port ${port} to be free.`);
  }
  console.log("PASS 4/4: clones/ is empty and ports 4100-4199 are free.");
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
