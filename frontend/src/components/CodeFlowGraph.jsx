import { useMemo, useState } from "react";
import { ReactFlow, Background, Controls, MarkerType } from "@xyflow/react";
import "@xyflow/react/dist/style.css";

function getColumnIndex(node) {
  if (node.isClient || node.id.startsWith("client:") || node.file?.startsWith("public/")) {
    return 0;
  }
  if (node.kind === "route") {
    return 1;
  }
  if (node.kind === "app" || node.kind === "function") {
    return 2;
  }
  return 3;
}

function computeUpstream(selectedId, edges) {
  if (!selectedId) {
    return { nodeSet: new Set(), edgeSet: new Set() };
  }
  const nodeSet = new Set([selectedId]);
  const edgeSet = new Set();
  const queue = [selectedId];

  while (queue.length > 0) {
    const current = queue.shift();
    for (const edge of edges) {
      if (edge.to === current) {
        edgeSet.add(`${edge.from}->${edge.to}->${edge.kind}`);
        if (!nodeSet.has(edge.from)) {
          nodeSet.add(edge.from);
          queue.push(edge.from);
        }
      }
    }
  }

  return { nodeSet, edgeSet };
}

export default function CodeFlowGraph({
  graphData,
  issues,
  selectedNodeId,
  onSelectNode,
  onOpenIssue,
  graphContainerRef,
}) {
  const [viewMode, setViewMode] = useState("graph");
  const nodes = graphData?.nodes || [];
  const edges = graphData?.edges || [];

  const { nodeSet: upstreamNodes, edgeSet: upstreamEdges } = useMemo(
    () => computeUpstream(selectedNodeId, edges),
    [selectedNodeId, edges]
  );

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;
  const dependentRoutes = useMemo(() => {
    if (!selectedNodeId) return [];
    return nodes.filter(
      (n) => n.kind === "route" && n.id !== selectedNodeId && upstreamNodes.has(n.id)
    );
  }, [nodes, selectedNodeId, upstreamNodes]);

  const rfNodes = useMemo(() => {
    const cols = [[], [], [], []];
    for (const n of nodes) {
      cols[getColumnIndex(n)].push(n);
    }
    const colX = [20, 290, 570, 840];
    const positioned = [];

    cols.forEach((colNodes, cIdx) => {
      colNodes.sort((a, b) => a.id.localeCompare(b.id));
      colNodes.forEach((n, rIdx) => {
        const isIssue = n.status === "finding" || n.status === "crash";
        const isCrash = n.status === "crash";
        const isSelected = n.id === selectedNodeId;
        const inBlast = !selectedNodeId || upstreamNodes.has(n.id);

        let borderColor = "#27272A";
        if (isIssue) borderColor = "#EF4444";
        if (isSelected || (selectedNodeId && upstreamNodes.has(n.id) && !isIssue)) {
          borderColor = "#8B5CF6";
        }

        positioned.push({
          id: n.id,
          position: { x: colX[cIdx], y: 24 + rIdx * 88 },
          data: {
            label: (
              <div className="flex flex-col gap-0.5 text-left">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] uppercase tracking-wider font-mono text-[#A1A1AA]">
                    {n.kind}
                  </span>
                  {n.issueIds?.length > 0 && (
                    <span className="rounded px-1.5 py-0.2 text-[9px] font-bold uppercase bg-[rgba(239,68,68,0.18)] text-[#EF4444]">
                      {n.issueIds.length} issue{n.issueIds.length > 1 ? "s" : ""}
                    </span>
                  )}
                </div>
                <div className="text-xs font-semibold text-[#F4F4F5] truncate max-w-[190px]">
                  {n.label}
                </div>
                {n.file && (
                  <div className="text-[10px] font-mono text-[#71717A] truncate max-w-[190px]">
                    {n.file}:{n.line}
                  </div>
                )}
              </div>
            ),
          },
          style: {
            width: 220,
            padding: "8px 10px",
            borderRadius: 10,
            backgroundColor: isSelected ? "#1B1B22" : "#141419",
            border: `${isSelected ? 2 : 1}px solid ${borderColor}`,
            boxShadow: isCrash
              ? "0 0 16px rgba(239, 68, 68, 0.32)"
              : isSelected
              ? "0 0 16px rgba(139, 92, 246, 0.3)"
              : "none",
            opacity: inBlast ? 1 : 0.25,
            cursor: "pointer",
          },
        });
      });
    });

    return positioned;
  }, [nodes, selectedNodeId, upstreamNodes]);

  const rfEdges = useMemo(() => {
    return edges.map((e, idx) => {
      const key = `${e.from}->${e.to}->${e.kind}`;
      const inBlast = !selectedNodeId || upstreamEdges.has(key);
      const stroke = inBlast && selectedNodeId ? "#D078F8" : "rgba(176, 72, 248, 0.45)";
      return {
        id: `e_${idx}_${key}`,
        source: e.from,
        target: e.to,
        label: e.resolved ? e.kind : `${e.kind} (unresolved)`,
        labelStyle: { fill: "#A1A1AA", fontSize: 10 },
        labelBgStyle: { fill: "#09090B", fillOpacity: 0.85 },
        animated: Boolean(selectedNodeId && inBlast),
        style: {
          stroke,
          strokeWidth: inBlast && selectedNodeId ? 2 : 1.5,
          strokeDasharray: e.resolved ? undefined : "6 4",
          opacity: inBlast ? 1 : 0.2,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: stroke,
        },
      };
    });
  }, [edges, selectedNodeId, upstreamEdges]);

  if (!graphData || nodes.length === 0) {
    return (
      <div
        className="rounded-xl p-6 text-center text-xs sm:text-sm"
        style={{
          backgroundColor: "var(--bg-card)",
          border: "1px solid var(--border-subtle)",
          color: "var(--text-secondary)",
        }}
      >
        No code flow graph loaded yet. Run an audit to map routes, functions, and findings.
      </div>
    );
  }

  return (
    <section aria-label="Code Flow Graph" className="flex flex-col gap-3">
      <div
        className="rounded-xl px-4 py-2.5 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between text-xs"
        style={{
          backgroundColor: "var(--bg-card)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5" style={{ color: "var(--text-secondary)" }}>
            <span className="h-2.5 w-2.5 rounded-sm border border-[#EF4444] bg-[rgba(239,68,68,0.2)]" />
            Finding / Crash
          </span>
          <span className="inline-flex items-center gap-1.5" style={{ color: "var(--text-secondary)" }}>
            <span className="h-2.5 w-2.5 rounded-sm border border-[#8B5CF6] bg-[rgba(139,92,246,0.2)]" />
            Blast Radius
          </span>
          <span className="inline-flex items-center gap-1.5" style={{ color: "var(--text-secondary)" }}>
            <span className="w-4 border-t border-dashed border-[#B048F8]" />
            Unresolved dynamic call
          </span>
        </div>

        {selectedNode ? (
          <div className="flex items-center gap-2">
            <span style={{ color: "var(--accent-purple-glow)" }}>
              Blast radius: {dependentRoutes.length} route{dependentRoutes.length === 1 ? "" : "s"} depend on{" "}
              <code className="font-mono">{selectedNode.label}</code>
            </span>
            <button
              type="button"
              onClick={() => onSelectNode(null)}
              className="underline"
              style={{ color: "var(--text-muted)" }}
            >
              Clear
            </button>
          </div>
        ) : (
          <span style={{ color: "var(--text-muted)" }}>
            Click any node to inspect blast radius or open its finding
          </span>
        )}

        <div className="flex items-center gap-1" role="group" aria-label="Graph display mode">
          <button
            type="button"
            onClick={() => setViewMode("graph")}
            className="rounded px-2.5 py-1 text-[11px] font-medium"
            style={{
              backgroundColor: viewMode === "graph" ? "var(--bg-2)" : "var(--bg-0)",
              border: viewMode === "graph" ? "1px solid var(--v-400)" : "1px solid #27272A",
              color: viewMode === "graph" ? "var(--text-1)" : "var(--text-2)",
            }}
          >
            Graph view
          </button>
          <button
            type="button"
            onClick={() => setViewMode("list")}
            className="rounded px-2.5 py-1 text-[11px] font-medium"
            style={{
              backgroundColor: viewMode === "list" ? "var(--bg-2)" : "var(--bg-0)",
              border: viewMode === "list" ? "1px solid var(--v-400)" : "1px solid #27272A",
              color: viewMode === "list" ? "var(--text-1)" : "var(--text-2)",
            }}
          >
            List view
          </button>
        </div>
      </div>

      {viewMode === "graph" ? (
        <div
          ref={graphContainerRef}
          className="w-full h-[460px] sm:h-[560px] rounded-xl overflow-hidden"
          style={{
            backgroundColor: "var(--bg-canvas)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            fitView
            minZoom={0.35}
            maxZoom={1.6}
            onNodeClick={(_, rfNode) => {
              onSelectNode(rfNode.id);
              const raw = nodes.find((n) => n.id === rfNode.id);
              if (raw?.issueIds?.length > 0 && onOpenIssue) {
                const matched = (issues || []).find((i) => i.id === raw.issueIds[0]);
                if (matched) onOpenIssue(matched);
              }
            }}
          >
            <Background color="#27272A" gap={20} />
            <Controls />
          </ReactFlow>
        </div>
      ) : (
        <div
          className="rounded-xl overflow-x-auto p-3"
          style={{
            backgroundColor: "var(--bg-0)",
            border: "1px solid #27272A",
          }}
        >
          <table className="w-full text-left text-xs border-collapse" aria-label="Code flow graph nodes">
            <thead>
              <tr style={{ color: "var(--text-3)", borderBottom: "1px solid #27272A" }}>
                <th className="py-2 pr-3 font-semibold">Node</th>
                <th className="py-2 pr-3 font-semibold">Kind</th>
                <th className="py-2 pr-3 font-semibold">Location</th>
                <th className="py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {nodes.map((n) => {
                const inBlast = !selectedNodeId || upstreamNodes.has(n.id);
                const isIssue = n.status === "finding" || n.status === "crash";
                return (
                  <tr
                    key={n.id}
                    style={{
                      opacity: inBlast ? 1 : 0.4,
                      borderBottom: "1px solid rgba(39, 39, 42, 0.6)",
                    }}
                  >
                    <td className="py-2 pr-3">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectNode(n.id);
                          if (n.issueIds?.length > 0 && onOpenIssue) {
                            const matched = (issues || []).find((i) => i.id === n.issueIds[0]);
                            if (matched) onOpenIssue(matched);
                          }
                        }}
                        className="font-mono font-semibold underline text-left"
                        style={{ color: selectedNodeId === n.id ? "var(--v-300)" : "var(--text-1)" }}
                      >
                        {n.label}
                      </button>
                    </td>
                    <td className="py-2 pr-3 font-mono" style={{ color: "var(--text-2)" }}>
                      {n.kind}
                    </td>
                    <td className="py-2 pr-3 font-mono" style={{ color: "var(--text-3)" }}>
                      {n.file ? `${n.file}:${n.line}` : "—"}
                    </td>
                    <td className="py-2">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase"
                        style={{
                          color: isIssue ? "var(--crit)" : "var(--ok)",
                          backgroundColor: isIssue ? "var(--crit-bg)" : "var(--ok-bg)",
                        }}
                      >
                        {isIssue ? `${n.issueIds.length} issue(s)` : "ok"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
