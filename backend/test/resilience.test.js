const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

const { MAX_HISTORY, getHistoryFilePath, readHistory, appendHistory } = require("../core/audit");
const app = require("../server");

function requestJson(server, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: addr.port,
        path: urlPath,
        method,
        headers: payload
          ? {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(payload),
            }
          : {},
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          let parsed = null;
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = raw;
          }
          resolve({ status: res.statusCode, headers: res.headers, body: parsed });
        });
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test("getHistoryFilePath uses tmpdir when VERCEL=1", () => {
  const prev = process.env.VERCEL;
  try {
    process.env.VERCEL = "1";
    const resolved = getHistoryFilePath();
    assert.equal(resolved, path.join(os.tmpdir(), "hermitqa-history.json"));
  } finally {
    if (prev === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prev;
  }
});

test("appendHistory writes atomically and caps retention at MAX_HISTORY (50)", async () => {
  const prevVercel = process.env.VERCEL;
  process.env.VERCEL = "1";
  const tmpHistory = getHistoryFilePath();
  await fs.promises.rm(tmpHistory, { force: true });

  try {
    assert.equal(MAX_HISTORY, 50);
    for (let i = 1; i <= 55; i += 1) {
      await appendHistory({ runId: `run_${i}` });
    }
    const stored = await readHistory();
    assert.equal(stored.length, 50);
    assert.equal(stored[0].runId, "run_6");
    assert.equal(stored[49].runId, "run_55");
  } finally {
    await fs.promises.rm(tmpHistory, { force: true });
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});

test("server returns 429 with Retry-After when concurrency limits are reached", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    app._testInternals.setActiveAudits(2);
    const auditRes = await requestJson(server, "POST", "/api/audit", {
      folderPath: "demo-app",
      targetUrl: "http://127.0.0.1:4000",
    });
    assert.equal(auditRes.status, 429);
    assert.equal(auditRes.headers["retry-after"], "5");
    assert.equal(auditRes.body.code, "TOO_MANY_REQUESTS");

    app._testInternals.setActiveVerifications(1);
    const verifyRes = await requestJson(server, "POST", "/api/verify-fix", {
      folderPath: "demo-app",
    });
    assert.equal(verifyRes.status, 429);
    assert.equal(verifyRes.headers["retry-after"], "5");
    assert.equal(verifyRes.body.code, "TOO_MANY_REQUESTS");
  } finally {
    app._testInternals.setActiveAudits(0);
    app._testInternals.setActiveVerifications(0);
    await new Promise((resolve) => server.close(resolve));
  }
});

test("centralized error handler returns structured { error, code } without leaking stack", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const addr = server.address();
    const res = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: addr.port,
          path: "/api/audit",
          method: "POST",
          headers: { "Content-Type": "application/json" },
        },
        (r) => {
          let raw = "";
          r.on("data", (c) => {
            raw += c;
          });
          r.on("end", () => resolve({ status: r.statusCode, body: JSON.parse(raw) }));
        }
      );
      req.on("error", reject);
      req.write("{invalid-json");
      req.end();
    });
    assert.equal(res.status, 400);
    assert.equal(typeof res.body.error, "string");
    assert.equal(res.body.stack, undefined);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
