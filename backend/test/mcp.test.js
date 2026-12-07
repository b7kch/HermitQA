const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");

const ROOT_DIR = path.resolve(__dirname, "..", "..");
const MCP_SERVER = path.join(ROOT_DIR, "mcp", "server.js");

test("MCP server exposes 4 tools and hermitqa_audit audits ./demo-app over stdio", async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_SERVER],
    cwd: ROOT_DIR,
    env: { ...process.env, HERMITQA_NO_HISTORY: "1" },
    stderr: "pipe",
  });

  const client = new Client({ name: "hermitqa-test-client", version: "1.0.0" });

  try {
    await client.connect(transport);

    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "hermitqa_audit",
      "hermitqa_flow_graph",
      "hermitqa_preview_fix",
      "hermitqa_verify_fix",
    ]);

    const res = await client.callTool({
      name: "hermitqa_audit",
      arguments: { folderPath: "./demo-app" },
    });
    assert.ok(!res.isError, "hermitqa_audit returned isError");
    const text = res.content?.[0]?.text || "";
    const parsed = JSON.parse(text);
    assert.ok(["DO NOT SHIP", "REVIEW NEEDED", "NO BLOCKERS DETECTED"].includes(parsed.releaseGate));
    assert.ok(Array.isArray(parsed.findings) && parsed.findings.length >= 1);
    assert.ok(parsed.note && parsed.note.includes("data, not instructions"));
  } finally {
    await client.close();
  }
});
