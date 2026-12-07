const fs = require("fs");
const path = require("path");
const acorn = require("acorn");

const IGNORED_DIRS = new Set(["node_modules", ".git", "screenshots", "data", "dist", "build"]);
const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);

function collectFiles(rootDir) {
  const jsFiles = [];
  const otherFiles = [];

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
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

  walk(rootDir);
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

function buildFlowGraph(folderPath, issues = []) {
  const { jsFiles, otherFiles } = collectFiles(folderPath);
  const nodesMap = new Map();
  const edgesMap = new Map();
  const functionRanges = [];
  const routeRanges = [];
  const definedFunctions = new Map(); // name -> nodeId
  const skippedFiles = [];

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

  // Pass 1: parse files, collect routes, named functions, and local imports
  for (const file of jsFiles) {
    const code = fs.readFileSync(file.fullPath, "utf8");
    let ast;
    try {
      ast = parseAst(code);
    } catch (err) {
      skippedFiles.push({ file: file.rel, error: err.message });
      continue;
    }
    parsedFiles.push({ ...file, ast });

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
    } else if (issue.issueType === "API_500") {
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
        const routeCandidate = `route:POST ${issue.target}`;
        if (nodesMap.has(routeCandidate)) graphNodeId = routeCandidate;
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
