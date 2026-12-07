const path = require("path");
const { spawn } = require("child_process");

const ROOT_DIR = path.resolve(__dirname, "..");

function waitFor(url) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    (async function poll() {
      try {
        const res = await fetch(url);
        if (res.ok) return resolve();
      } catch {
        // retry
      }
      if (Date.now() - start > 10000) return reject(new Error(`Timeout waiting for ${url}`));
      setTimeout(poll, 200);
    })();
  });
}

function median(nums) {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

async function main() {
  const demo = spawn(process.execPath, [path.join(ROOT_DIR, "demo-app", "server.js")], {
    cwd: path.join(ROOT_DIR, "demo-app"),
    stdio: "ignore",
  });
  const backend = spawn(process.execPath, [path.join(ROOT_DIR, "backend", "server.js")], {
    cwd: path.join(ROOT_DIR, "backend"),
    stdio: "ignore",
  });

  const totals = [];
  let peakRssMb = 0;

  try {
    await waitFor("http://127.0.0.1:4000/api/health");
    await waitFor("http://127.0.0.1:5000/api/history");

    for (let i = 1; i <= 5; i += 1) {
      const res = await fetch("http://127.0.0.1:5000/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "http://127.0.0.1:4000", folderPath: "demo-app" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Audit failed (${res.status})`);
      totals.push(data.timings.totalMs);
      const rssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
      if (rssMb > peakRssMb) peakRssMb = rssMb;
      console.log(
        `Run ${i}/5: total=${data.timings.totalMs}ms (sast=${data.timings.sastMs}ms, graph=${data.timings.flowGraphMs}ms, dast=${data.timings.dastMs}ms), issues=${data.issues.length}`
      );
    }

    console.log(`\nMedian totalMs: ${median(totals)}ms | Driver peak RSS: ${peakRssMb} MB`);
  } finally {
    demo.kill();
    backend.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
