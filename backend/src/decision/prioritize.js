const SEVERITY_WEIGHT = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

const EVIDENCE_WEIGHT = {
  VERIFIED_RUNTIME: 1.5,
  PATTERN_MATCH: 1.0,
  AI_SUGGESTED: 0.7,
};

function countAffectedRoutes(graphNodeId, graph) {
  if (!graphNodeId || !graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    return 0;
  }
  const nodesMap = new Map(graph.nodes.map((n) => [n.id, n]));
  if (!nodesMap.has(graphNodeId)) return 0;

  const visited = new Set([graphNodeId]);
  const queue = [graphNodeId];
  let routeCount = 0;

  while (queue.length > 0) {
    const curr = queue.shift();
    const node = nodesMap.get(curr);
    if (node?.kind === "route") {
      routeCount += 1;
    }
    for (const edge of graph.edges) {
      if (edge.to === curr && !visited.has(edge.from)) {
        visited.add(edge.from);
        queue.push(edge.from);
      }
    }
  }
  return routeCount;
}

/**
 * Rank findings by severity * evidence * (1 + routesAffected) * fixFactor.
 * @param {Array<object>} issues
 * @param {{ nodes?: Array<object>, edges?: Array<object> }} [graph]
 */
function rankFindings(issues = [], graph = null) {
  const scored = issues.map((issue) => {
    const sevW = SEVERITY_WEIGHT[issue.severity] ?? 1;
    const evW = EVIDENCE_WEIGHT[issue.evidenceType] ?? 1.0;
    const confW = typeof issue.confidence === "number" ? issue.confidence : 0.75;
    const routesAffected = countAffectedRoutes(issue.graphNodeId, graph);
    const fixFactor = issue.patchable ? 1.0 : 0.8;
    const score = Number((sevW * evW * confW * (1 + routesAffected) * fixFactor).toFixed(2));

    const parts = [
      issue.severity,
      issue.evidenceType === "VERIFIED_RUNTIME" ? "verified at runtime" : "pattern match",
    ];
    if (routesAffected > 0) {
      parts.push(`reachable via ${routesAffected} route${routesAffected === 1 ? "" : "s"}`);
    }
    if (issue.patchable) {
      parts.push("verified fix template available");
    }

    return {
      issueId: issue.id,
      title: issue.title,
      score,
      routesAffected,
      reason: parts.join(", "),
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(a.issueId).localeCompare(String(b.issueId));
  });

  return scored;
}

module.exports = { rankFindings, countAffectedRoutes };
