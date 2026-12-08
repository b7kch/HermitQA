const fsp = require("fs/promises");
const path = require("path");
const acorn = require("acorn");

const IGNORED_DIRS = new Set(["node_modules", ".git", "screenshots", "data", "dist", "build", "coverage"]);
const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);
const BATCH_SIZE = 10;

async function collectFiles(rootDir) {
  const jsFiles = [];
  const otherFiles = [];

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
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const rel = path.relative(rootDir, fullPath).replace(/\\/g, "/");
        if (entry.name.endsWith(".js") || entry.name.endsWith(".mjs") || entry.name.endsWith(".cjs")) {
          jsFiles.push({ fullPath, rel });
        } else {
          otherFiles.push({ fullPath, rel });
        }
      }
    }
  }

  await walk(rootDir);
  return { jsFiles, otherFiles };
}

function parseAst(code) {
  try {
    return acorn.parse(code, { ecmaVersion: "latest", locations: true, sourceType: "module" });
  } catch {
    return acorn.parse(code, { ecmaVersion: "latest", locations: true, sourceType: "script" });
  }
}

function walkAst(node, visitors, context) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visitors, context);
    return;
  }
  if (!node.type) return;

  const nextContext = visitors[node.type] ? visitors[node.type](node, context) ?? context : context;
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    const child = node[key];
    if (child && typeof child === "object") {
      walkAst(child, visitors, nextContext);
    }
  }
}

function getCalleeName(callee) {
  if (!callee) return null;
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier") {
    const obj = getCalleeName(callee.object);
    return obj ? `${obj}.${callee.property.name}` : callee.property.name;
  }
  return null;
}

const CONTROL_FLOW_TYPES = new Set([
  "IfStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
  "SwitchStatement",
  "TryStatement",
]);

function collectMaintainabilityIssues(ast, fileRel) {
  const issues = [];
  let reportedDeepForFile = false;

  function checkFnSize(node, nameHint) {
    if (!node.loc) return;
    const lineCount = node.loc.end.line - node.loc.start.line + 1;
    if (lineCount > 80) {
      issues.push({
        nodeId: "ast-maintainability",
        graphNodeId: nameHint ? `fn:${nameHint}` : null,
        engine: "SAST",
        issueType: "OVERSIZED_FUNCTION",
        severity: "LOW",
        owasp: "Code Quality",
        cwe: "CWE-1120",
        title: `Oversized function${nameHint ? ` "${nameHint}"` : ""} (${lineCount} lines) in ${fileRel}:${node.loc.start.line}`,
        target: `${fileRel}:${node.loc.start.line}`,
        evidence: `Function spans ${lineCount} lines (threshold: > 80 lines).`,
        evidenceType: "PATTERN_MATCH",
        evidenceTier: "AST_VERIFIED",
        confidence: 0.9,
        origin: "RULE",
        reproduce: `sed -n '${node.loc.start.line},${Math.min(node.loc.end.line, node.loc.start.line + 10)}p' "${fileRel}"`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "SPLIT_LARGE_FUNCTION",
        fixCodeSnippet: "Extract cohesive helper functions to keep functions concise.",
        cursorFixPrompt: `Refactor the ${lineCount}-line function in ${fileRel}:${node.loc.start.line} into smaller helpers.`,
        fixStatus: "NONE",
      });
    }
  }

  function visit(node, depth) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth);
      return;
    }
    if (!node.type) return;

    if (node.type === "CatchClause" && node.body?.body?.length === 0 && node.loc) {
      issues.push({
        nodeId: "ast-maintainability",
        graphNodeId: null,
        engine: "SAST",
        issueType: "EMPTY_CATCH",
        severity: "LOW",
        owasp: "OWASP A10:2025",
        cwe: "CWE-390",
        title: `Empty catch block in ${fileRel}:${node.loc.start.line}`,
        target: `${fileRel}:${node.loc.start.line}`,
        evidence: "Swallowed exception inside empty catch {} block.",
        evidenceType: "PATTERN_MATCH",
        evidenceTier: "AST_VERIFIED",
        confidence: 0.9,
        origin: "RULE",
        reproduce: `sed -n '${node.loc.start.line}p' "${fileRel}"`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "HANDLE_CATCH_ERROR",
        fixCodeSnippet: "Log or handle the caught error explicitly.",
        cursorFixPrompt: `Handle or log the error in the empty catch block at ${fileRel}:${node.loc.start.line}.`,
        fixStatus: "NONE",
      });
    }

    if (node.type === "FunctionDeclaration") {
      checkFnSize(node, node.id?.name || null);
    } else if (node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
      checkFnSize(node, null);
    }

    const nextDepth = CONTROL_FLOW_TYPES.has(node.type) ? depth + 1 : depth;
    if (!reportedDeepForFile && nextDepth >= 5 && node.loc) {
      reportedDeepForFile = true;
      issues.push({
        nodeId: "ast-maintainability",
        graphNodeId: null,
        engine: "SAST",
        issueType: "DEEP_NESTING",
        severity: "MEDIUM",
        owasp: "Code Quality",
        cwe: "CWE-1124",
        title: `Deeply nested control flow (depth ${nextDepth}) in ${fileRel}:${node.loc.start.line}`,
        target: `${fileRel}:${node.loc.start.line}`,
        evidence: `Control flow nesting depth reached ${nextDepth} (threshold: >= 5).`,
        evidenceType: "PATTERN_MATCH",
        evidenceTier: "AST_VERIFIED",
        confidence: 0.9,
        origin: "RULE",
        reproduce: `sed -n '${node.loc.start.line}p' "${fileRel}"`,
        beforeScreenshot: null,
        patchable: false,
        fixTemplateId: "FLATTEN_NESTING",
        fixCodeSnippet: "Use early returns or extract helpers to flatten nested blocks.",
        cursorFixPrompt: `Flatten the deeply nested control flow at ${fileRel}:${node.loc.start.line} using early returns.`,
        fixStatus: "NONE",
      });
    }

    for (const key of Object.keys(node)) {
      if (key === "loc" || key === "start" || key === "end") continue;
      const child = node[key];
      if (child && typeof child === "object") {
        visit(child, nextDepth);
      }
    }
  }

  visit(ast, 0);
  return issues;
}

async function buildFlowGraph(folderPath, issues = [], options = {}) {
  const { jsFiles, otherFiles } = Array.isArray(options.files)
    ? options.files.reduce(
        (acc, fullPath) => {
          const rel = path.relative(folderPath, fullPath).replace(/\\/g, "/");
          if (fullPath.endsWith(".js") || fullPath.endsWith(".mjs") || fullPath.endsWith(".cjs")) {
            acc.jsFiles.push({ fullPath, rel });
          } else {
            acc.otherFiles.push({ fullPath, rel });
          }
          return acc;
        },
        { jsFiles: [], otherFiles: [] }
      )
    : await collectFiles(folderPath);
  const nodesMap = new Map();
  const edgesMap = new Map();
  const functionRanges = [];
  const routeRanges = [];
  const definedFunctions = new Map(); // name -> nodeId
  const skippedFiles = [];
  const maintainabilityIssues = [];

  function addNode(node) {
    if (!nodesMap.has(node.id)) {
      nodesMap.set(node.id, {
        status: "ok",
        issueIds: [],
        ...node,
      });
    }
    return nodesMap.get(node.id);
  }

  function addEdge(from, to, kind, resolved = true) {
    const key = `${from}::${to}::${kind}::${resolved}`;
    if (!edgesMap.has(key)) {
      edgesMap.set(key, { from, to, kind, resolved });
    }
  }

  // Always include app:server
  addNode({
    id: "app:server",
    kind: "app",
    label: "server.js (app-wide)",
    file: "server.js",
    line: 1,
  });

  // Include key project files (config.js, public/style.css)
  for (const f of jsFiles) {
    if (f.rel === "config.js") {
      addNode({
        id: `file:${f.rel}`,
        kind: "file",
        label: f.rel,
        file: f.rel,
        line: 1,
      });
    }
  }
  for (const f of otherFiles) {
    if (f.rel === "public/style.css") {
      addNode({
        id: `file:${f.rel}`,
        kind: "file",
        label: f.rel,
        file: f.rel,
        line: 1,
      });
    }
  }

  const parsedFiles = [];

  // Pass 1: read & parse files in bounded concurrent batches
  for (let i = 0; i < jsFiles.length; i += BATCH_SIZE) {
    const batch = jsFiles.slice(i, i + BATCH_SIZE);
    const readResults = await Promise.all(
      batch.map(async (file) => {
        try {
          const code = await fsp.readFile(file.fullPath, "utf8");
          return { file, code, error: null };
        } catch (err) {
          return { file, code: null, error: err.message };
        }
      })
    );

    for (const { file, code, error } of readResults) {
      if (error !== null) {
        skippedFiles.push({ file: file.rel, error });
        continue;
      }
      let ast;
      try {
        ast = parseAst(code);
      } catch (err) {
        skippedFiles.push({ file: file.rel, error: err.message });
        continue;
      }
      parsedFiles.push({ ...file, ast });
      maintainabilityIssues.push(...collectMaintainabilityIssues(ast, file.rel));

      const isClient = file.rel.startsWith("public/");

      walkAst(
        ast,
        {
        FunctionDeclaration(node) {
          if (node.id?.name) {
            const fnName = node.id.name;
            const nodeId = `fn:${fnName}`;
            addNode({
              id: nodeId,
              kind: "function",
              label: `${fnName}()`,
              file: file.rel,
              line: node.loc.start.line,
              isClient,
            });
            definedFunctions.set(fnName, nodeId);
            functionRanges.push({
              id: nodeId,
              file: file.rel,
              startLine: node.loc.start.line,
              endLine: node.loc.end.line,
            });
          }
        },
        VariableDeclarator(node) {
          if (
            node.id?.type === "Identifier" &&
            node.init &&
            (node.init.type === "FunctionExpression" || node.init.type === "ArrowFunctionExpression")
          ) {
            const fnName = node.id.name;
            const nodeId = `fn:${fnName}`;
            addNode({
              id: nodeId,
              kind: "function",
              label: `${fnName}()`,
              file: file.rel,
              line: node.loc.start.line,
              isClient,
            });
            definedFunctions.set(fnName, nodeId);
            functionRanges.push({
              id: nodeId,
              file: file.rel,
              startLine: node.loc.start.line,
              endLine: node.loc.end.line,
            });
          }
        },
        CallExpression(node) {
          // Express routes: app.get('/path', handler)
          if (
            node.callee.type === "MemberExpression" &&
            node.callee.object.type === "Identifier" &&
            node.callee.object.name === "app" &&
            node.callee.property.type === "Identifier" &&
            HTTP_METHODS.has(node.callee.property.name) &&
            node.arguments[0]?.type === "Literal" &&
            typeof node.arguments[0].value === "string"
          ) {
            const method = node.callee.property.name.toUpperCase();
            const routePath = node.arguments[0].value;
            const routeId = `route:${method} ${routePath}`;
            addNode({
              id: routeId,
              kind: "route",
              label: `${method} ${routePath}`,
              file: file.rel,
              line: node.loc.start.line,
            });
            addEdge("app:server", routeId, "calls", true);

            const handler = node.arguments[node.arguments.length - 1];
            if (handler?.loc) {
              routeRanges.push({
                id: routeId,
                file: file.rel,
                startLine: handler.loc.start.line,
                endLine: handler.loc.end.line,
              });
            }
          }

          // Local require('./config')
          if (
            node.callee.type === "Identifier" &&
            node.callee.name === "require" &&
            node.arguments[0]?.type === "Literal" &&
            typeof node.arguments[0].value === "string" &&
            node.arguments[0].value.startsWith(".")
          ) {
            const reqTarget = node.arguments[0].value.replace(/^\.\//, "");
            const targetFile = reqTarget.endsWith(".js") ? reqTarget : `${reqTarget}.js`;
            const fileNodeId = `file:${targetFile}`;
            addNode({
              id: fileNodeId,
              kind: "file",
              label: targetFile,
              file: targetFile,
              line: 1,
            });
            addEdge("app:server", fileNodeId, "imports", true);
          }
        },
      },
      null
    );
    }
  }

  // Pass 2: trace calls, client fetch() -> route requests, and unresolved dynamic calls
  for (const file of parsedFiles) {
    const isClient = file.rel.startsWith("public/");

    function findEnclosingScope(line) {
      let bestFn = null;
      for (const r of functionRanges) {
        if (r.file === file.rel && line >= r.startLine && line <= r.endLine) {
          if (!bestFn || r.endLine - r.startLine < bestFn.endLine - bestFn.startLine) {
            bestFn = r;
          }
        }
      }
      if (bestFn) return bestFn.id;

      for (const r of routeRanges) {
        if (r.file === file.rel && line >= r.startLine && line <= r.endLine) {
          return r.id;
        }
      }
      return isClient ? `file:${file.rel}` : "app:server";
    }

    // Track local variables assigned from computed member expressions (e.g., const rule = discountRules[code])
    const dynamicVars = new Set();

    walkAst(
      file.ast,
      {
        VariableDeclarator(node) {
          if (
            node.id?.type === "Identifier" &&
            node.init?.type === "MemberExpression" &&
            node.init.computed
          ) {
            dynamicVars.add(node.id.name);
          }
        },
        Property(node) {
          // Object property arrow functions like discountRules.SAVE20: (subtotal) => calcTotal(...)
          if (
            node.key?.type === "Identifier" &&
            node.value &&
            (node.value.type === "ArrowFunctionExpression" || node.value.type === "FunctionExpression")
          ) {
            const parentLine = node.loc.start.line;
            // Check calls inside this property function
            walkAst(
              node.value,
              {
                CallExpression(callNode) {
                  const name = getCalleeName(callNode.callee);
                  if (name && definedFunctions.has(name)) {
                    const targetFn = definedFunctions.get(name);
                    const scopeId = findEnclosingScope(parentLine);
                    if (scopeId && scopeId !== targetFn) {
                      addEdge(scopeId, targetFn, "calls", true);
                    }
                  }
                },
              },
              null
            );
          }
        },
        CallExpression(node) {
          const line = node.loc.start.line;
          const callerId = findEnclosingScope(line);
          const calleeName = getCalleeName(node.callee);

          // Client fetch('/api/...') -> link to matching route
          if (
            calleeName === "fetch" &&
            node.arguments[0]?.type === "Literal" &&
            typeof node.arguments[0].value === "string"
          ) {
            const reqPath = node.arguments[0].value;
            let method = "GET";
            if (node.arguments[1]?.type === "ObjectExpression") {
              for (const prop of node.arguments[1].properties) {
                if (
                  prop.key?.type === "Identifier" &&
                  prop.key.name === "method" &&
                  prop.value?.type === "Literal"
                ) {
                  method = String(prop.value.value).toUpperCase();
                }
              }
            }
            const routeId = `route:${method} ${reqPath}`;
            if (nodesMap.has(routeId)) {
              const clientCaller = isClient ? `client:${reqPath}` : callerId;
              if (isClient) {
                addNode({
                  id: clientCaller,
                  kind: "function",
                  label: `client ${reqPath}`,
                  file: file.rel,
                  line,
                  isClient: true,
                });
              }
              addEdge(clientCaller, routeId, "requests", true);
            } else {
              const extId = `ext:fetch ${reqPath}`;
              addNode({ id: extId, kind: "external", label: `fetch(${reqPath})`, file: file.rel, line });
              addEdge(callerId, extId, "calls", true);
            }
            return;
          }

          // Direct call to a known project function
          if (calleeName && definedFunctions.has(calleeName)) {
            const targetId = definedFunctions.get(calleeName);
            if (callerId.startsWith("file:") && !nodesMap.has(callerId)) {
              const rel = callerId.slice(5);
              addNode({ id: callerId, kind: "file", label: rel, file: rel, line: 1, isClient });
            }
            if (callerId !== targetId) {
              addEdge(callerId, targetId, "calls", true);
            }
            return;
          }

          // Dynamic / unresolved call (e.g., rule(89.0) or exporters[format](notes))
          if (node.callee.type === "Identifier" && dynamicVars.has(node.callee.name)) {
            const extId = `ext:dynamic:${node.callee.name}`;
            addNode({
              id: extId,
              kind: "external",
              label: `${node.callee.name}() [dynamic]`,
              file: file.rel,
              line,
            });
            addEdge(callerId, extId, "calls", false);
          } else if (
            (node.callee.type === "MemberExpression" && node.callee.computed) ||
            (node.callee.type === "LogicalExpression" &&
              ((node.callee.left?.type === "MemberExpression" && node.callee.left.computed) ||
                (node.callee.right?.type === "MemberExpression" && node.callee.right.computed)))
          ) {
            const mem =
              node.callee.type === "MemberExpression"
                ? node.callee
                : node.callee.left?.type === "MemberExpression" && node.callee.left.computed
                ? node.callee.left
                : node.callee.right;
            const objName = getCalleeName(mem.object) || "dynamic";
            const propName =
              mem.property.type === "Identifier" ? mem.property.name : "expr";
            const dynLabel = `${objName}[${propName}]`;
            const extId = `ext:dynamic:${dynLabel}`;
            addNode({
              id: extId,
              kind: "external",
              label: `${dynLabel}() [dynamic]`,
              file: file.rel,
              line,
            });
            addEdge(callerId, extId, "calls", false);
          }
        },
      },
      null
    );
  }

  const graph = {
    nodes: Array.from(nodesMap.values()),
    edges: Array.from(edgesMap.values()),
    skippedFiles,
    maintainabilityIssues,
  };

  if (issues && issues.length > 0) {
    mapIssuesToGraph(graph, issues, functionRanges, routeRanges);
  }

  return graph;
}

function findEnclosingNodeForLocation(nodesMap, fileRel, line, functionRanges, routeRanges) {
  if (functionRanges) {
    let bestFn = null;
    for (const r of functionRanges) {
      if (r.file === fileRel && line >= r.startLine && line <= r.endLine) {
        if (!bestFn || r.endLine - r.startLine < bestFn.endLine - bestFn.startLine) {
          bestFn = r;
        }
      }
    }
    if (bestFn && nodesMap.has(bestFn.id)) return bestFn.id;
  }
  if (routeRanges) {
    for (const r of routeRanges) {
      if (r.file === fileRel && line >= r.startLine && line <= r.endLine) {
        if (nodesMap.has(r.id)) return r.id;
      }
    }
  }
  return null;
}

function mapIssuesToGraph(graph, issues, functionRanges = [], routeRanges = []) {
  const nodesMap = new Map(graph.nodes.map((n) => [n.id, n]));

  return issues.map((issue) => {
    let graphNodeId = issue.graphNodeId || null;

    if (issue.issueType === "HARDCODED_SECRET") {
      const fileRel = String(issue.target || "").split(":")[0] || "config.js";
      graphNodeId = nodesMap.has(`file:${fileRel}`) ? `file:${fileRel}` : "app:server";
    } else if (issue.issueType === "MISSING_SECURITY_HEADERS") {
      graphNodeId = "app:server";
    } else if (issue.issueType === "MOBILE_OVERFLOW") {
      graphNodeId = nodesMap.has("file:public/style.css") ? "file:public/style.css" : "app:server";
    } else if (issue.issueType === "DOM_XSS" || issue.issueType === "UNSAFE_PATTERN") {
      // Try extracting file:line from target (e.g. "#order-note (public/app.js:18)" or "public/app.js:18")
      const match = String(issue.target || "").match(/([A-Za-z0-9_./-]+\.js):(\d+)/);
      if (match) {
        const [, fileRel, lineStr] = match;
        const found = findEnclosingNodeForLocation(
          nodesMap,
          fileRel,
          Number(lineStr),
          functionRanges,
          routeRanges
        );
        if (found) graphNodeId = found;
      }
      if (!graphNodeId && nodesMap.has("fn:renderOrderNote")) {
        graphNodeId = "fn:renderOrderNote";
      }
    } else if (issue.issueType === "API_500" || issue.issueType === "STACK_TRACE_LEAK") {
      if (Array.isArray(issue.stackFrames) && issue.stackFrames.length > 0) {
        for (const frame of issue.stackFrames) {
          const found = findEnclosingNodeForLocation(
            nodesMap,
            frame.file,
            frame.line,
            functionRanges,
            routeRanges
          );
          if (found) {
            graphNodeId = found;
            break;
          }
        }
      }
      if (!graphNodeId && issue.target) {
        for (const m of ["POST", "PUT", "PATCH", "GET"]) {
          const routeCandidate = `route:${m} ${issue.target}`;
          if (nodesMap.has(routeCandidate)) {
            graphNodeId = routeCandidate;
            break;
          }
        }
      }
      if (!graphNodeId && nodesMap.has("app:server")) {
        graphNodeId = "app:server";
      }
    } else if (
      issue.issueType === "BROKEN_INTERNAL_LINKS" ||
      issue.issueType === "LATENCY_BUDGET_EXCEEDED" ||
      String(issue.issueType || "").startsWith("A11Y_")
    ) {
      if (nodesMap.has("app:server")) {
        graphNodeId = "app:server";
      }
    }

    if (graphNodeId && nodesMap.has(graphNodeId)) {
      const node = nodesMap.get(graphNodeId);
      if (issue.id && !node.issueIds.includes(issue.id)) {
        node.issueIds.push(issue.id);
      }
      if (issue.issueType === "API_500" || issue.severity === "CRITICAL") {
        node.status = issue.issueType === "API_500" ? "crash" : "finding";
      } else if (node.status === "ok") {
        node.status = "finding";
      }
    }

    return {
      ...issue,
      graphNodeId: graphNodeId || null,
    };
  });
}

module.exports = {
  buildFlowGraph,
  mapIssuesToGraph,
};
