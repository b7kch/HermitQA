// Starting a repo runs its code.
const fs = require("fs");
const net = require("net");
const path = require("path");
const { execFile, spawn } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

const IS_WIN = process.platform === "win32";
const NPM_CLI = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
const HAS_NPM_CLI = fs.existsSync(NPM_CLI);
const MIN_PORT = 4100;
const MAX_PORT = 4199;

function getNpmInvocation(args) {
  if (HAS_NPM_CLI) {
    return { bin: process.execPath, args: [NPM_CLI, ...args] };
  }
  return { bin: "npm", args };
}

function detectStart(dir) {
  const pkgPath = path.join(dir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    return { supported: false, reason: "No package.json found in repository root." };
  }
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  } catch {
    return { supported: false, reason: "package.json is not valid JSON." };
  }
  if (!pkg.scripts || typeof pkg.scripts.start !== "string" || !pkg.scripts.start.trim()) {
    return { supported: false, reason: "package.json has no scripts.start command." };
  }
  return {
    supported: true,
    startCommand: pkg.scripts.start.trim(),
  };
}

async function install(dir) {
  const hasLockfile = fs.existsSync(path.join(dir, "package-lock.json"));
  const subcommand = hasLockfile ? "ci" : "install";
  const inv = getNpmInvocation([subcommand, "--ignore-scripts", "--no-audit", "--no-fund"]);

  await execFileAsync(inv.bin, inv.args, {
    cwd: dir,
    timeout: 180000,
    maxBuffer: 4 * 1024 * 1024,
    shell: false,
    env: { ...process.env, npm_config_loglevel: "error" },
  });

  return { subcommand };
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, "127.0.0.1");
  });
}

async function findFreePort() {
  for (let port = MIN_PORT; port <= MAX_PORT; port += 1) {
    if (await isPortFree(port)) return port;
  }
  throw new Error(`No free port available in range ${MIN_PORT}-${MAX_PORT}.`);
}

function killProcessTree(child) {
  return new Promise((resolve) => {
    if (!child || !child.pid) return resolve();
    if (IS_WIN) {
      execFile(
        "taskkill",
        ["/F", "/T", "/PID", String(child.pid)],
        { timeout: 5000, shell: false },
        () => {
          setTimeout(resolve, 300);
        }
      );
    } else {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
      }
      setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve();
      }, 800);
    }
  });
}

async function pollReady(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status >= 200 && res.status <= 399) {
        return true;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`App did not respond with HTTP 200-399 at ${url} within ${timeoutMs / 1000}s.`);
}

async function start(dir) {
  const port = await findFreePort();
  const inv = getNpmInvocation(["start"]);
  const child = spawn(inv.bin, inv.args, {
    cwd: dir,
    shell: false,
    detached: !IS_WIN,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PORT: String(port) },
  });

  let stderrTail = "";
  child.stderr.on("data", (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-1000);
  });

  const stop = async () => {
    await killProcessTree(child);
  };

  try {
    await pollReady(`http://127.0.0.1:${port}/`, 20000);
    return {
      port,
      url: `http://127.0.0.1:${port}`,
      child,
      stop,
    };
  } catch (err) {
    await stop();
    const detail = stderrTail ? ` (${stderrTail.trim()})` : "";
    throw new Error(`${err.message}${detail}`);
  }
}

module.exports = {
  detectStart,
  install,
  start,
};
