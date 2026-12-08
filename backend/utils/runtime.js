// Starting a repo runs its code.
const fs = require("fs");
const net = require("net");
const path = require("path");
const { execFile, spawn } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

const IS_WIN = process.platform === "win32";
const MIN_PORT = 4100;
const MAX_PORT = 4199;

function findNpmCli() {
  const envPath = process.env.npm_execpath;
  if (typeof envPath === "string" && envPath.endsWith(".js") && fs.existsSync(envPath)) {
    return envPath;
  }
  const candidates = [
    path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    path.resolve(path.dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  try {
    const resolved = require.resolve("npm/bin/npm-cli.js");
    if (resolved && fs.existsSync(resolved)) {
      return resolved;
    }
  } catch {
    // ignore
  }
  return null;
}

function getNpmInvocation(args) {
  const cliPath = findNpmCli();
  if (cliPath) {
    return { bin: process.execPath, args: [cliPath, ...args] };
  }
  if (IS_WIN) {
    throw new Error("Could not locate npm-cli.js on Windows; refusing bare 'npm' invocation with shell: false.");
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
    if (!child || !Number.isInteger(child.pid) || child.pid <= 0) {
      return resolve();
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      return resolve();
    }

    let settled = false;
    let timer = null;
    const done = () => {
      if (!settled) {
        settled = true;
        if (timer) clearTimeout(timer);
        resolve();
      }
    };
    const onExit = () => done();
    child.once("exit", onExit);

    if (IS_WIN) {
      execFile(
        "taskkill",
        ["/F", "/T", "/PID", String(child.pid)],
        { timeout: 5000, shell: false },
        () => {
          if (settled) return;
          timer = setTimeout(() => {
            child.removeListener("exit", onExit);
            done();
          }, 300);
          if (typeof timer.unref === "function") timer.unref();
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
      timer = setTimeout(() => {
        child.removeListener("exit", onExit);
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }
        done();
      }, 800);
      if (typeof timer.unref === "function") timer.unref();
    }
  });
}

async function pollReady(url, timeoutMs = 20000, child = null) {
  const startTime = Date.now();
  while (Date.now() - startTime < timeoutMs) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      throw new Error(
        `App process exited early (${child.exitCode ?? child.signalCode}) before responding at ${url}.`
      );
    }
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

  if (child.stdout) {
    child.stdout.on("data", () => {});
  }
  let stderrTail = "";
  if (child.stderr) {
    child.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-1000);
    });
  }

  const stop = async () => {
    await killProcessTree(child);
  };

  try {
    await pollReady(`http://127.0.0.1:${port}/`, 20000, child);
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
