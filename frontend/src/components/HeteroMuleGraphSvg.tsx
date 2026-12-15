import React from "react";

interface GraphNode {
  id: string;
  node_type: string;
  role: string;
  ioc_status: string;
}

interface GraphEdge {
  source: string;
  target: string;
  edge_type: string;
  amount_inr: number;
}

interface Props {
  targetVpa: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  behavioralVector?: Record<string, number>;
  herdImmunityHit?: string;
}

const NODE_COLORS: Record<string, string> = {
  TARGET_PAYEE: "#D92D20",
  VPA: "#0284C7",
  DEVICE: "#B45309",
  MANDATE: "#002970",
  PSP_BANK: "#0F766E",
  USER: "#486581",
};

const EDGE_COLORS: Record<string, string> = {
  CAMOUFLAGE_WARMUP: "#64748B",
  BURST_INFLOW: "#0284C7",
  FAST_CASHOUT: "#D92D20",
  LOOP_HOP: "#991B1B",
  SHARED_DEVICE: "#B45309",
  HERD_IMMUNITY_IOC: "#DC2626",
};

export const HeteroMuleGraphSvg: React.FC<Props> = ({
  targetVpa,
  nodes,
  edges,
  behavioralVector,
  herdImmunityHit = "NONE",
}) => {
  const cx = 320;
  const cy = 165;
  const radius = 122;

  const others = nodes.filter((n) => n.id !== targetVpa);
  const positions: Record<string, { x: number; y: number }> = {
    [targetVpa]: { x: cx, y: cy },
  };
  others.forEach((n, idx) => {
    const angle = (2 * Math.PI * idx) / Math.max(others.length, 1) - Math.PI / 2;
    positions[n.id] = {
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * (radius * 0.85),
    };
  });

  return (
    <div className="rounded-2xl bg-white border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#002970]">
            Heterogeneous Temporal Mule Graph (THGT-FD + ProtoCP)
          </p>
          <p className="text-xs text-slate-600 font-mono">Target Hub: {targetVpa}</p>
        </div>
        <span className={`font-mono text-xs font-bold px-2.5 py-1 rounded-full ${
          herdImmunityHit !== "NONE" ? "bg-red-100 text-[#D92D20]" : "bg-slate-100 text-slate-700"
        }`}>
          Herd Immunity: {herdImmunityHit}
        </span>
      </div>

      <svg viewBox="0 0 640 330" className="w-full h-72 bg-[#F8FAFC] rounded-xl border border-slate-200">
        {edges.map((e, i) => {
          const p1 = positions[e.source];
          const p2 = positions[e.target];
          if (!p1 || !p2) return null;
          const color = EDGE_COLORS[e.edge_type] || "#94A3B8";
          const dashed = e.edge_type === "SHARED_DEVICE" || e.edge_type === "HERD_IMMUNITY_IOC";
          return (
            <g key={`${e.source}-${e.target}-${i}`}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={color}
                strokeWidth={e.edge_type === "HERD_IMMUNITY_IOC" ? 2.5 : 1.6}
                strokeDasharray={dashed ? "5 4" : undefined}
                opacity={0.85}
              />
            </g>
          );
        })}

        {nodes.map((n) => {
          const pos = positions[n.id];
          if (!pos) return null;
          const isTarget = n.id === targetVpa;
          const fill = n.ioc_status === "TWO_HOP_DEVICE_IMMUNITY"
            ? "#D92D20"
            : NODE_COLORS[n.role] || NODE_COLORS[n.node_type] || "#475569";
          const shortLabel = n.id.length > 18 ? `${n.id.slice(0, 16)}..` : n.id;
          return (
            <g key={n.id}>
              <circle
                cx={pos.x}
                cy={pos.y}
                r={isTarget ? 20 : 13}
                fill={fill}
                stroke="#FFFFFF"
                strokeWidth={2.5}
              />
              <text
                x={pos.x}
                y={pos.y + (isTarget ? 32 : 24)}
                textAnchor="middle"
                fontSize="10"
                fontWeight={isTarget ? "700" : "600"}
                fill="#102A43"
                fontFamily="IBM Plex Mono, monospace"
              >
                {shortLabel}
              </text>
            </g>
          );
        })}
      </svg>

      {behavioralVector && (
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
          {Object.entries(behavioralVector).map(([k, v]) => (
            <div key={k} className="rounded-lg bg-[#F5F7FA] border border-slate-200 px-3 py-2">
              <p className="text-[10px] uppercase font-bold text-slate-500">{k.replace("_", " ")}</p>
              <p className="font-mono text-sm font-bold text-[#002970]">{Number(v).toFixed(2)}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
