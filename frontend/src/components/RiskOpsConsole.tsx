import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertOctagon,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Lock,
  Network,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Square,
  Swords,
  Upload,
} from "lucide-react";
import {
  apiUrl,
  ConformalIpcwSimData,
  EgoGraphData,
  EvaluateResponse,
  UpiForensicResult,
  getConformalIpcwSim,
  getDriftDemo,
  getEgoGraph,
  getHealth,
  getMerkleProof,
  getMerkleRoot,
  getMrmSnapshot,
  getPolicy,
  getRaaiModelCard,
  getRedTeamMatrix,
  getWrapperArena,
  postClaimPack,
  postInspectUpiUri,
  postRunBenchmark,
  resetAuditDemo,
  resetBreaker,
  simulateAuditTamper,
  simulateBreakerFault,
  toggleKillSwitch,
  updatePolicy,
  verifyAuditChain,
} from "../api";
import {
  MerkleVerifyResult,
  OfflineVerifyResult,
  verifyEvidencePackOffline,
  verifyMerkleProofOffline,
} from "../lib/ed25519Verify";

interface Props {
  lastResponse: EvaluateResponse | null;
  latestSignedPack: Record<string, unknown> | null;
  publicKeyHex: string;
  failOpenEventsCount?: number;
}

type OpsSection =
  | "stream"
  | "egress"
  | "graph_uri"
  | "mrm_bench"
  | "redteam"
  | "crypto_audit"
  | "policy";

interface SseFrame {
  seq: number;
  payee_hash: string;
  amount_inr: number;
  action: string;
  risk_tier: string;
  probability: number;
  larc_monetary_index: number;
  latency_ms: number;
  page_hinkley_stat: number;
  page_hinkley_alert: boolean;
  alpha_t: number;
  auth_dispatch_method?: string;
}

export const RiskOpsConsole: React.FC<Props> = ({
  lastResponse,
  latestSignedPack,
  publicKeyHex,
  failOpenEventsCount = 0,
}) => {
  const [section, setSection] = useState<OpsSection>("stream");
  const [killSwitch, setKillSwitch] = useState(false);
  const [breakerState, setBreakerState] = useState("CLOSED");
  const [liveFailOpenCount, setLiveFailOpenCount] = useState(failOpenEventsCount);

  // Live SSE TPAP stream state
  const [attackWave, setAttackWave] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [sseFrames, setSseFrames] = useState<SseFrame[]>([]);
  const eventSourceRef = useRef<EventSource | null>(null);

  // MRM / Benchmark / IPCW / Model Card
  const [mrmData, setMrmData] = useState<Record<string, unknown> | null>(null);
  const [driftDemo, setDriftDemo] = useState<Record<string, unknown> | null>(null);
  const [ipcwSim, setIpcwSim] = useState<ConformalIpcwSimData | null>(null);
  const [benchRes, setBenchRes] = useState<Record<string, unknown> | null>(null);
  const [benchLoading, setBenchLoading] = useState(false);
  const [modelCardRes, setModelCardRes] = useState<Record<string, unknown> | null>(null);

  // ProtoCP Graph & URI Forensics
  const [egoVpa, setEgoVpa] = useState("safe.rbi.verify@ybl");
  const [egoGraph, setEgoGraph] = useState<EgoGraphData | null>(null);
  const [selectedGraphItem, setSelectedGraphItem] = useState<string | null>(null);
  const [forensicUri, setForensicUri] = useState(
    "upi://pay?pa=refund@okaxis&pn=Paytm%20KYC%20Refund&am=1500&mc=5411&mode=02&tn=cashback"
  );
  const [forensicGalleryFlag, setForensicGalleryFlag] = useState(true);
  const [forensicResult, setForensicResult] = useState<UpiForensicResult | null>(null);

  // Red-Team & Wrapper Arena
  const [redTeam, setRedTeam] = useState<{ note: string; scenarios: Array<Record<string, unknown>> } | null>(null);
  const [arenaData, setArenaData] = useState<Record<string, unknown> | null>(null);

  // Policy Hot Reload
  const [policyData, setPolicyData] = useState<Record<string, unknown> | null>(null);
  const [policyMsg, setPolicyMsg] = useState("");
  const [bankCode, setBankCode] = useState("SBI");
  const [effDate, setEffDate] = useState("2027-01-01");
  const [debitLimit, setDebitLimit] = useState(500);
  const [creditLimit, setCreditLimit] = useState(500);
  const [proposer, setProposer] = useState("risk_ops_maker");
  const [approver, setApprover] = useState("risk_lead_checker");

  // Ed25519 + Merkle Audit
  const [auditRes, setAuditRes] = useState<Record<string, unknown> | null>(null);
  const [packText, setPackText] = useState("");
  const [verifyRes, setVerifyRes] = useState<OfflineVerifyResult | null>(null);
  const [merkleRootInfo, setMerkleRootInfo] = useState<Record<string, unknown> | null>(null);
  const [merkleProofData, setMerkleProofData] = useState<{
    found?: boolean;
    event_id?: number;
    leaf_hash?: string;
    merkle_root?: string;
    proof_path?: Array<{ position: string; hash: string }>;
  } | null>(null);
  const [merkleVerifyRes, setMerkleVerifyRes] = useState<MerkleVerifyResult | null>(null);

  async function refreshAll() {
    const [mrm, pol, aud, hlth, mroot] = await Promise.all([
      getMrmSnapshot(),
      getPolicy(),
      verifyAuditChain(),
      getHealth().catch(() => null),
      getMerkleRoot().catch(() => null),
    ]);
    setMrmData(mrm);
    setPolicyData(pol);
    setAuditRes(aud);
    if (mroot) setMerkleRootInfo(mroot);
    if (hlth && typeof hlth.fail_open_events_count === "number") {
      setLiveFailOpenCount(hlth.fail_open_events_count);
    }
  }

  useEffect(() => {
    refreshAll().catch(() => {});
  }, [lastResponse]);

  useEffect(() => {
    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (latestSignedPack) {
      const pretty = JSON.stringify(latestSignedPack, null, 2);
      setPackText(pretty);
      void verifyEvidencePackOffline(pretty, publicKeyHex || undefined).then(setVerifyRes);
    }
  }, [latestSignedPack, publicKeyHex]);

  function startSseStream() {
    eventSourceRef.current?.close();
    setSseFrames([]);
    setStreaming(true);
    const es = new EventSource(apiUrl(`/api/v1/ops/live-stream?attack_wave=${attackWave}&count=24`));
    eventSourceRef.current = es;
    es.onmessage = (evt) => {
      try {
        const frame = JSON.parse(evt.data) as SseFrame;
        setSseFrames((prev) => [...prev, frame]);
      } catch {
        // ignore malformed frame
      }
    };
    es.onerror = () => {
      es.close();
      setStreaming(false);
    };
  }

  function stopSseStream() {
    eventSourceRef.current?.close();
    setStreaming(false);
  }

  async function handleRunBenchmark() {
    setBenchLoading(true);
    try {
      const res = await postRunBenchmark(500, 25);
      setBenchRes(res);
      await refreshAll();
    } finally {
      setBenchLoading(false);
    }
  }

  async function handleDownloadModelCard() {
    const card = await getRaaiModelCard();
    setModelCardRes(card);
    const blob = new Blob([JSON.stringify(card, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "paytm_pakka_raai_model_card_signed.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleGenerateDemoPack() {
    const pack = await postClaimPack({
      psp_handle: "@pthdfc",
      customer_type: "INDIVIDUAL",
      incidents: [
        { txn_id: "TXN_PROBE_1", utr: "UTR20270102A", amount_inr: 499, txn_date: "2027-01-02" },
        { txn_id: "TXN_PROBE_2", utr: "UTR20270102B", amount_inr: 499, txn_date: "2027-01-02" },
        { txn_id: "TXN_MAIN_3", utr: "UTR20270103C", amount_inr: 39002, txn_date: "2027-01-03" },
      ],
      report_date: "2027-01-05",
      recovery_before_comp_inr: 15000,
    });
    const pretty = JSON.stringify(pack, null, 2);
    setPackText(pretty);
    setVerifyRes(await verifyEvidencePackOffline(pretty, publicKeyHex || undefined));
    await refreshAll();
  }

  async function handleVerifyLatestMerkle(tamperLeaf = false) {
    const rootInfo = await getMerkleRoot();
    setMerkleRootInfo(rootInfo);
    if (!rootInfo.latest_event_id) {
      setMerkleProofData({ found: false });
      setMerkleVerifyRes(null);
      return;
    }
    const proof = await getMerkleProof(Number(rootInfo.latest_event_id));
    setMerkleProofData(proof);
    if (proof.found && proof.leaf_hash && proof.proof_path && proof.merkle_root) {
      const leafToCheck = tamperLeaf ? "0".repeat(64) : proof.leaf_hash;
      const verified = await verifyMerkleProofOffline(leafToCheck, proof.proof_path, proof.merkle_root);
      setMerkleVerifyRes(verified);
    }
  }

  async function handlePolicySave() {
    setPolicyMsg("");
    try {
      const updated = await updatePolicy({
        bank_code: bankCode,
        effective_date: effDate,
        channels: ["UPI"],
        silent_debit_up_to_inr: Number(debitLimit),
        silent_credit_up_to_inr: Number(creditLimit),
        proposer_id: proposer,
        approver_id: approver,
        note: "Hypothetical live maker-checker hot reload",
      });
      setPolicyData(updated);
      setPolicyMsg(`Atomic policy reloaded (${updated.policy_version}) with zero server restart.`);
    } catch (err) {
      setPolicyMsg(err instanceof Error ? err.message : "Policy update rejected.");
    }
  }

  const verdict = lastResponse?.pakka_verdict;
  const cal = mrmData?.calibration_summary as Record<string, number> | undefined;
  const liveWin = mrmData?.live_window as Record<string, unknown> | undefined;
  const latestSse = sseFrames[sseFrames.length - 1];

  return (
    <div className="mx-auto max-w-6xl rounded-2xl border border-[#E5E7EB] bg-white p-6 shadow-sm">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-pakka-cyan">
            Paytm Protect Engineering Console
          </div>
          <h2 className="text-lg font-extrabold text-pakka-navy">
            Risk Operations, Conformal Control &amp; Cryptographic Governance
          </h2>
          <p className="mt-0.5 text-xs text-pakka-muted">
            Ed25519 Public Key:{" "}
            <span className="font-mono font-semibold text-pakka-ink">
              {publicKeyHex ? `${publicKeyHex.slice(0, 24)}...` : "loading..."}
            </span>{" "}
            | <span className="font-mono">Hot-Gate Hard Deadline: <strong className="text-pakka-ink">50ms</strong></span>{" "}
            | <span className="font-mono">fail_open_events_count: <strong className="text-pakka-ink">{liveFailOpenCount}</strong></span>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={async () => {
              const next = !killSwitch;
              await toggleKillSwitch(next);
              setKillSwitch(next);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold ${
              killSwitch
                ? "bg-pakka-red text-white"
                : "border border-slate-300 bg-white text-pakka-ink hover:bg-slate-50"
            }`}
          >
            <AlertOctagon className="h-3.5 w-3.5" /> RAAI Kill-Switch: {killSwitch ? "ENGAGED" : "STANDBY"}
          </button>
          <button
            onClick={async () => setBreakerState((await simulateBreakerFault()).state)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-pakka-ink hover:bg-slate-50"
          >
            Fault Circuit Breaker ({breakerState})
          </button>
          {breakerState !== "CLOSED" && (
            <button
              onClick={async () => setBreakerState((await resetBreaker()).state)}
              className="rounded-lg bg-pakka-calmBlue px-3 py-2 text-xs font-bold text-white"
            >
              Reset Breaker
            </button>
          )}
        </div>
      </div>

      {/* Console Sub-Tabs */}
      <div className="mb-5 flex flex-wrap gap-2">
        {[
          { id: "stream", label: "Live TPAP Stream (SSE)", icon: Activity },
          { id: "egress", label: "ONNX, TreeSHAP & Zero-PII", icon: Lock },
          { id: "graph_uri", label: "ProtoCP Mule Graph & URI Forensics", icon: Network },
          { id: "mrm_bench", label: "Quantile PSI, IPCW & Benchmark", icon: Cpu },
          { id: "redteam", label: "Red-Team & Wrapper Arena", icon: Swords },
          { id: "crypto_audit", label: "Ed25519 & Merkle Audit", icon: Database },
          { id: "policy", label: "Atomic Bank Policy", icon: Sliders },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              onClick={async () => {
                setSection(item.id as OpsSection);
                if (item.id === "redteam") {
                  const [rt, ar] = await Promise.all([
                    redTeam ? Promise.resolve(redTeam) : getRedTeamMatrix(),
                    arenaData ? Promise.resolve(arenaData) : getWrapperArena(),
                  ]);
                  setRedTeam(rt);
                  setArenaData(ar);
                }
                if (item.id === "graph_uri" && !egoGraph) {
                  setEgoGraph(await getEgoGraph(egoVpa));
                }
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold transition ${
                section === item.id
                  ? "border-pakka-navy bg-pakka-navy text-white"
                  : "border-slate-200 bg-slate-50 text-pakka-muted hover:bg-slate-100"
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {item.label}
            </button>
          );
        })}
      </div>

      {/* 1. LIVE TPAP SSE STREAM */}
      {section === "stream" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div>
              <div className="text-sm font-extrabold text-pakka-navy">
                Real-Time TPAP Pre-PIN Event Stream (Server-Sent Events)
              </div>
              <div className="text-xs text-pakka-muted">
                Streams 24 real ONNX evaluations (benchmark_mode=True, zero ledger pollution) with live Page-Hinkley sequential change-point detection and adaptive alpha_t.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs font-bold text-pakka-ink">
                <input type="checkbox" checked={attackWave} onChange={(e) => setAttackWave(e.target.checked)} />
                Inject Zero-Day Attack Wave
              </label>
              {!streaming ? (
                <button
                  onClick={startSseStream}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-pakka-navy px-3.5 py-2 text-xs font-bold text-white"
                >
                  <Play className="h-3.5 w-3.5" /> Start Live Stream
                </button>
              ) : (
                <button
                  onClick={stopSseStream}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-pakka-red px-3.5 py-2 text-xs font-bold text-white"
                >
                  <Square className="h-3.5 w-3.5" /> Stop Stream
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-lg border border-slate-200 p-3.5 font-mono text-xs">
              <div className="text-[11px] text-pakka-muted">Events Streamed</div>
              <div className="mt-1 text-lg font-extrabold text-pakka-navy">{sseFrames.length} / 24</div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3.5 font-mono text-xs">
              <div className="text-[11px] text-pakka-muted">Page-Hinkley Stat / Alert</div>
              <div className="mt-1 flex items-center gap-2 text-lg font-extrabold">
                <span className={latestSse?.page_hinkley_alert ? "text-pakka-red" : "text-pakka-navy"}>
                  {latestSse ? latestSse.page_hinkley_stat : 0}
                </span>
                <span
                  className={`rounded px-2 py-0.5 text-[10px] ${
                    latestSse?.page_hinkley_alert
                      ? "bg-red-100 text-pakka-red"
                      : "bg-emerald-100 text-emerald-800"
                  }`}
                >
                  {latestSse?.page_hinkley_alert ? "WAVE_ALERT" : "STABLE"}
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3.5 font-mono text-xs">
              <div className="text-[11px] text-pakka-muted">Adaptive Conformal alpha_t</div>
              <div className="mt-1 text-lg font-extrabold text-pakka-calmBlue">
                {latestSse ? latestSse.alpha_t : 0.015}
              </div>
            </div>
          </div>

          {/* Live SVG Sparkline of Page-Hinkley Stat */}
          {sseFrames.length > 1 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-pakka-muted">
                Live Page-Hinkley Drift Trajectory (Threshold = 2.5)
              </div>
              <svg viewBox="0 0 600 90" className="h-24 w-full">
                <line x1="0" y1="35" x2="600" y2="35" stroke="#D92D20" strokeDasharray="4 4" strokeWidth="1" />
                <polyline
                  fill="none"
                  stroke="#002970"
                  strokeWidth="2.5"
                  points={sseFrames
                    .map((f, idx) => {
                      const x = (idx / Math.max(1, sseFrames.length - 1)) * 580 + 10;
                      const y = Math.max(6, 84 - Math.min(4.5, f.page_hinkley_stat) * 18);
                      return `${x.toFixed(1)},${y.toFixed(1)}`;
                    })
                    .join(" ")}
                />
              </svg>
            </div>
          )}

          <div className="max-h-64 overflow-auto rounded-lg border border-slate-200">
            <table className="w-full border-collapse text-left font-mono text-[11px]">
              <thead className="sticky top-0 bg-slate-50 text-pakka-muted">
                <tr>
                  <th className="border-b px-2.5 py-2">#</th>
                  <th className="border-b px-2.5 py-2">Payee Hash</th>
                  <th className="border-b px-2.5 py-2">Amount</th>
                  <th className="border-b px-2.5 py-2">Action</th>
                  <th className="border-b px-2.5 py-2">Auth Dispatch</th>
                  <th className="border-b px-2.5 py-2">Score s(x)</th>
                  <th className="border-b px-2.5 py-2">LARC g(x,a)</th>
                  <th className="border-b px-2.5 py-2">Latency</th>
                  <th className="border-b px-2.5 py-2">PH Stat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sseFrames.map((f) => (
                  <tr key={f.seq} className={f.action === "COGNITIVE_PAUSE_15S" ? "bg-red-50/50" : ""}>
                    <td className="px-2.5 py-1.5">{f.seq}</td>
                    <td className="px-2.5 py-1.5">{f.payee_hash}</td>
                    <td className="px-2.5 py-1.5">Rs.{f.amount_inr}</td>
                    <td className="px-2.5 py-1.5 font-bold">{f.action}</td>
                    <td className="px-2.5 py-1.5 text-[10px] text-pakka-navy">
                      {f.auth_dispatch_method || "STANDARD_UPI_PIN"}
                    </td>
                    <td className="px-2.5 py-1.5">{f.probability}</td>
                    <td className="px-2.5 py-1.5">Rs.{f.larc_monetary_index}</td>
                    <td className="px-2.5 py-1.5">{f.latency_ms}ms</td>
                    <td className="px-2.5 py-1.5">{f.page_hinkley_stat}</td>
                  </tr>
                ))}
                {sseFrames.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-center text-pakka-muted">
                      Click Start Live Stream to inspect real-time ONNX pre-PIN throughput and Page-Hinkley drift.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. ONNX, TREESHAP & ZERO-PII WIRE-TAP */}
      {section === "egress" && (
        <div className="space-y-4">
          {/* Live 5-Stage Pipeline Trace Bar */}
          <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-pakka-navy">
                Live 5-Stage Pre-PIN Pipeline Trace
              </span>
              <span className="font-mono text-[11px] text-pakka-muted">
                {verdict ? `Total Hot Gate: ${verdict.in_process_latency_ms}ms (Budget <15ms p95)` : "Awaiting live checkout"}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
              {(verdict?.pipeline_trace || [
                { stage: "Stage 0: URI & Tier-0", status: "IDLE", latency_ms: 0, detail: "Zero-PII + Dedupe" },
                { stage: "Stage 1: ONNX + LARC", status: "IDLE", latency_ms: 0, detail: "Quantized GBDT" },
                { stage: "Stage 2: TreeSHAP", status: "IDLE", latency_ms: 0, detail: "C++ Log-Odds" },
                { stage: "Stage 3: Pre-PIN Gate", status: "IDLE", latency_ms: 0, detail: "NPCI PIN Handoff" },
                { stage: "Stage 4: Merkle + Drift", status: "IDLE", latency_ms: 0, detail: "WAL + PSI + PH" },
              ]).map((step) => {
                const isAlert =
                  step.status === "PAUSED" ||
                  step.status === "COGNITIVE_PAUSE_15S" ||
                  step.status === "FLAGGED";
                const isOk =
                  step.status === "CLEAN" ||
                  step.status === "FAST_LANE" ||
                  step.status === "READY_FOR_PIN" ||
                  step.status === "QUEUED_ASYNC";
                return (
                  <div
                    key={step.stage}
                    className={`rounded-lg border p-2.5 text-[11px] ${
                      isAlert
                        ? "border-red-300 bg-red-50/70"
                        : isOk
                          ? "border-emerald-200 bg-white"
                          : "border-slate-200 bg-white"
                    }`}
                  >
                    <div className="font-bold text-pakka-navy truncate">{step.stage}</div>
                    <div className="mt-1 flex items-center justify-between font-mono text-[10px]">
                      <span
                        className={`font-bold ${
                          isAlert ? "text-pakka-red" : isOk ? "text-emerald-700" : "text-slate-600"
                        }`}
                      >
                        {step.status}
                      </span>
                      <span className="text-slate-500">{step.latency_ms}ms</span>
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-slate-500">{step.detail}</div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-pakka-muted">
              Outbound System-2 Payload (Enum-Only Wire-Tap)
            </span>
            <span className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
              0 VPAs | 0 Phones | 0 Aadhaar/PAN | 0 Remarks Verified
            </span>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3.5 font-mono text-xs text-pakka-ink">
            {verdict
              ? JSON.stringify(verdict.outbound_llm_payload, null, 2)
              : "// Trigger a payment on the Payments & UPI view to inspect System-2 egress bytes and C++ TreeSHAP attributions."}
          </pre>

          {verdict && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {verdict.auth_dispatch && (
                <div className="rounded-lg border border-slate-200 bg-[#F5F7FA] p-4 md:col-span-2">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-pakka-navy">
                      Tri-Modal Fusion &amp; Dynamic Auth Dispatch Tier
                    </div>
                    <span
                      className={`rounded px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                        verdict.auth_dispatch.biometric_revoked
                          ? "bg-amber-100 text-[#92400E]"
                          : verdict.auth_dispatch.method === "BIOMETRIC_FAST_LANE"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-sky-100 text-pakka-navy"
                      }`}
                    >
                      {verdict.auth_dispatch.method}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-4 font-mono text-[11px]">
                    <div className="rounded border border-slate-200 bg-white p-2.5">
                      <div className="text-slate-500">Stream A (Coercion)</div>
                      <div className="mt-0.5 font-bold text-pakka-navy">
                        {verdict.tri_modal_breakdown?.stream_a_coercion ?? verdict.coercion_stress_score ?? 0}
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 bg-white p-2.5">
                      <div className="text-slate-500">Stream B (Graph + Loops)</div>
                      <div className="mt-0.5 font-bold text-pakka-navy">
                        sim={verdict.tri_modal_breakdown?.stream_b_graph_max_sim ?? 0} | loops=
                        {verdict.tri_modal_breakdown?.stream_b_loop_hops ?? 0}
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 bg-white p-2.5">
                      <div className="text-slate-500">Stream C (ONNX)</div>
                      <div className="mt-0.5 font-bold text-pakka-navy">
                        p={verdict.tri_modal_breakdown?.stream_c_onnx_prob ?? verdict.probability}
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 bg-white p-2.5">
                      <div className="text-slate-500">PIN Gate Mode</div>
                      <div className="mt-0.5 font-bold text-pakka-navy">
                        {verdict.tri_modal_breakdown?.pin_gate_mode ?? "DIRECT_PIN"}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600">
                    <span>Basis: {verdict.auth_dispatch.regulatory_basis}</span>
                    {verdict.auth_dispatch.biometric_revoked && (
                      <span className="font-bold text-[#92400E]">
                        Step-Up: {verdict.auth_dispatch.biometric_revocation_reason}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="rounded-lg border border-slate-200 p-4">
                <div className="mb-2 text-xs font-bold uppercase tracking-wider text-pakka-muted">
                  Hot-Gate ONNX &amp; ProtoCP Scores
                </div>
                <div className="space-y-1 font-mono text-xs">
                  <div>action: <strong>{verdict.action}</strong> | latency: <strong>{verdict.in_process_latency_ms}ms</strong></div>
                  <div>phrasing_source: <strong>{verdict.phrasing_source}</strong> ({verdict.fallback_render_ms}ms)</div>
                  <div>probability: <strong>{verdict.probability}</strong> (conformal tau: {verdict.crc_threshold})</div>
                  <div>
                    coercion_stress_score: <strong>{verdict.coercion_stress_score ?? 0}</strong> | settlement:{" "}
                    <strong>{verdict.settlement_recommendation ?? "INSTANT_SETTLE"}</strong>
                  </div>
                  <div>pass_through_mule: {verdict.proto_scores.pass_through_mule}</div>
                  <div>micro_probe_harvester: {verdict.proto_scores.micro_probe_harvester}</div>
                  <div>collect_burst_hub: {verdict.proto_scores.collect_burst_hub}</div>
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 p-4">
                <div className="mb-2 text-xs font-bold uppercase tracking-wider text-pakka-muted">
                  Deterministic Reason Codes &amp; Circuit Breaker
                </div>
                <pre className="font-mono text-xs text-pakka-ink">
                  {JSON.stringify(
                    {
                      reason_codes: verdict.reason_codes,
                      circuit_breaker: verdict.circuit_breaker,
                      kill_switch_active: verdict.kill_switch_active,
                    },
                    null,
                    2
                  )}
                </pre>
              </div>

              <div className="rounded-lg border border-slate-200 p-4 md:col-span-2">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-pakka-muted">
                    Exact Local C++ TreeSHAP Log-Odds Drivers &amp; LARC Monetary Triage
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    <span className="rounded bg-sky-50 px-2 py-0.5 font-bold text-pakka-navy">
                      LARC g(x,a): Rs.{verdict.larc_monetary_index ?? 0}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 font-bold ${
                        verdict.exposure_cap_breached
                          ? "bg-red-100 text-pakka-red"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      Exposure Cap (&gt;Rs.50k): {verdict.exposure_cap_breached ? "BREACHED" : "WITHIN CAP"}
                    </span>
                  </div>
                </div>

                {verdict.local_explanation ? (
                  <div className="space-y-3">
                    <div className="space-y-2">
                      {verdict.local_explanation.top_drivers.map((drv) => {
                        const pct = Math.min(100, Math.max(8, Math.abs(drv.shap_log_odds) * 28));
                        const increases = drv.direction === "INCREASES_RISK";
                        return (
                          <div key={drv.feature} className="space-y-0.5 text-xs">
                            <div className="flex justify-between font-mono">
                              <span>
                                <strong>{drv.feature}</strong> = {drv.value}
                              </span>
                              <span className={increases ? "font-bold text-pakka-red" : "font-bold text-emerald-700"}>
                                {drv.shap_log_odds >= 0 ? "+" : ""}
                                {drv.shap_log_odds} ({drv.direction})
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded bg-slate-100">
                              <div
                                style={{ width: `${pct}%` }}
                                className={`h-full rounded ${increases ? "bg-pakka-red" : "bg-pakka-calmBlue"}`}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs">
                      <div>
                        <strong>Counterfactual Recourse:</strong> {verdict.local_explanation.counterfactual_note}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-pakka-muted">
                        base_log_odds: {verdict.local_explanation.base_log_odds} | raw_margin: {verdict.local_explanation.raw_margin} | additivity_err: {verdict.local_explanation.additivity_error}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-pakka-muted">
                    Exact TreeSHAP runs on flagged or high-value (&gt;= Rs.5,000) intents so FAST_LANE stays under 15ms p95.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. PROTOCP MULE GRAPH & URI FORENSICS */}
      {section === "graph_uri" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="space-y-3 rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-pakka-navy">
                ProtoCP Temporal Ego-Graph (Live NetworkX Topology)
              </span>
              <div className="flex gap-1.5">
                <input
                  value={egoVpa}
                  onChange={(e) => setEgoVpa(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                />
                <button
                  onClick={async () => setEgoGraph(await getEgoGraph(egoVpa))}
                  className="rounded bg-pakka-navy px-2.5 py-1 text-xs font-bold text-white"
                >
                  Inspect VPA
                </button>
              </div>
            </div>

            {egoGraph && (
              <>
                <svg viewBox="0 0 720 340" className="w-full rounded-lg border border-slate-200 bg-slate-50">
                  {(() => {
                    const warmupNodes = egoGraph.nodes.filter((n) => n.role === "WARMUP_PROBE");
                    const victimNodes = egoGraph.nodes.filter((n) => n.role === "VICTIM_INFLOW");
                    const cashoutNodes = egoGraph.nodes.filter((n) => n.role === "CASHOUT_MULE");
                    const pos: Record<string, { x: number; y: number; color: string }> = {
                      [egoGraph.payee_vpa]: { x: 360, y: 170, color: "#D92D20" },
                    };
                    warmupNodes.forEach((n, idx) => {
                      pos[n.id] = { x: 115, y: 36 + idx * 34, color: "#486581" };
                    });
                    victimNodes.forEach((n, idx) => {
                      pos[n.id] = { x: 115, y: 185 + idx * 30, color: "#0284C7" };
                    });
                    cashoutNodes.forEach((n, idx) => {
                      pos[n.id] = { x: 605, y: 75 + idx * 60, color: "#B45309" };
                    });

                    return (
                      <>
                        {egoGraph.edges.map((e, idx) => {
                          const s = pos[e.source];
                          const t = pos[e.target];
                          if (!s || !t) return null;
                          const stroke =
                            e.edge_type === "CAMOUFLAGE_WARMUP"
                              ? "#486581"
                              : e.edge_type === "FAST_CASHOUT"
                                ? "#B45309"
                                : e.edge_type === "LOOP_HOP"
                                  ? "#D92D20"
                                  : "#0284C7";
                          return (
                            <line
                              key={`${e.source}-${e.target}-${idx}`}
                              x1={s.x}
                              y1={s.y}
                              x2={t.x}
                              y2={t.y}
                              stroke={stroke}
                              strokeWidth={2}
                              strokeOpacity={0.75}
                              onClick={() =>
                                setSelectedGraphItem(
                                  `${e.edge_type}: ${e.source} -> ${e.target} | Rs.${e.amount_inr} | age ${e.age_sec}s`
                                )
                              }
                              className="cursor-pointer"
                            />
                          );
                        })}
                        {egoGraph.nodes.map((n) => {
                          const p = pos[n.id];
                          if (!p) return null;
                          const r = n.role === "TARGET_PAYEE" ? 20 : 10;
                          return (
                            <g
                              key={n.id}
                              onClick={() =>
                                setSelectedGraphItem(`${n.role}: ${n.id} (in=${n.in_degree}, out=${n.out_degree})`)
                              }
                              className="cursor-pointer"
                            >
                              <circle cx={p.x} cy={p.y} r={r} fill={p.color} stroke="#FFFFFF" strokeWidth={2} />
                              <text
                                x={p.x}
                                y={p.y + (n.role === "TARGET_PAYEE" ? 34 : 4)}
                                textAnchor={
                                  n.role === "TARGET_PAYEE" ? "middle" : n.role === "CASHOUT_MULE" ? "start" : "end"
                                }
                                dx={n.role === "CASHOUT_MULE" ? 15 : n.role === "TARGET_PAYEE" ? 0 : -15}
                                fontSize={10}
                                fontFamily="monospace"
                                fill="#0F172A"
                              >
                                {n.id}
                              </text>
                            </g>
                          );
                        })}
                      </>
                    );
                  })()}
                </svg>

                <div className="flex flex-wrap gap-3 text-[11px] font-semibold">
                  <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-[#486581]" /> Warm-up (Rs.20)</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-[#0284C7]" /> Burst Inflow</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-[#D92D20]" /> Target Mule Hub</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-[#B45309]" /> Fast Cashout</span>
                </div>

                {selectedGraphItem && (
                  <div className="rounded border border-sky-200 bg-sky-50 px-2.5 py-1.5 font-mono text-[11px] text-pakka-navy">
                    {selectedGraphItem}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                  <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                    <div className="mb-1 font-bold text-pakka-navy">4D Behavioral Vector</div>
                    <div>burstiness: {egoGraph.behavioral_vector_4d.burstiness}</div>
                    <div>fast_cashout: {egoGraph.behavioral_vector_4d.fast_cashout}</div>
                    <div>value_asymmetry: {egoGraph.behavioral_vector_4d.value_asymmetry}</div>
                    <div>collect_ratio: {egoGraph.behavioral_vector_4d.collect_ratio}</div>
                  </div>
                  <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                    <div className="mb-1 font-bold text-pakka-navy">ProtoCP Similarities</div>
                    <div>passthrough: {egoGraph.proto_similarities.pass_through_mule}</div>
                    <div>microprobe: {egoGraph.proto_similarities.micro_probe_harvester}</div>
                    <div>collecthub: {egoGraph.proto_similarities.collect_burst_hub}</div>
                    <div>loop_hops_2hop: {egoGraph.loop_hops_detected ?? 0}</div>
                    <div>tau (M/T3): {egoGraph.proto_thresholds.metro} / {egoGraph.proto_thresholds.tier3}</div>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="space-y-3 rounded-lg border border-slate-200 p-4">
            <div className="text-xs font-bold uppercase tracking-wider text-pakka-navy">
              UPI 2.0 URI &amp; QR Cryptographic Forensics (Zero LLM)
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => {
                  const u = "upi://pay?pa=refund@okaxis&pn=Paytm%20KYC%20Refund&am=1500&mc=5411&mode=02&tn=cashback";
                  setForensicUri(u);
                  setForensicGalleryFlag(true);
                  setForensicResult(await postInspectUpiUri(u, true));
                }}
                className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-bold text-pakka-red"
              >
                Preset 1: Unsigned Brand-Spoof QR
              </button>
              <button
                onClick={async () => {
                  const u = "upi://mandate?pa=trap@ybl&pn=KYC+Verify&am=1&mam=499&recur=MONTHLY&amrule=MAX";
                  setForensicUri(u);
                  setForensicGalleryFlag(false);
                  setForensicResult(await postInspectUpiUri(u, false));
                }}
                className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900"
              >
                Preset 2: Hidden am=1 / mam=499 Mandate
              </button>
            </div>
            <textarea
              rows={3}
              value={forensicUri}
              onChange={(e) => setForensicUri(e.target.value)}
              className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-xs"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs font-medium text-pakka-ink">
                <input
                  type="checkbox"
                  checked={forensicGalleryFlag}
                  onChange={(e) => setForensicGalleryFlag(e.target.checked)}
                />
                Imported from Gallery (mode=04)
              </label>
              <button
                onClick={async () => setForensicResult(await postInspectUpiUri(forensicUri, forensicGalleryFlag))}
                className="rounded-lg bg-pakka-navy px-3.5 py-2 text-xs font-bold text-white"
              >
                Run Forensic Inspection
              </button>
            </div>
            {forensicResult && (
              <pre className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px]">
                {JSON.stringify(forensicResult, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* 4. QUANTILE PSI, IPCW & BENCHMARK */}
      {section === "mrm_bench" && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-slate-200 p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-pakka-muted">
                  Stratified Parity &amp; RAAI Model Card
                </span>
                <button
                  onClick={() => void handleDownloadModelCard()}
                  className="inline-flex items-center gap-1 rounded bg-pakka-navy px-2.5 py-1 text-[11px] font-bold text-white"
                >
                  <Download className="h-3 w-3" /> Signed RAAI Model Card
                </button>
              </div>
              {cal ? (
                <div className="space-y-1 font-mono text-xs">
                  <div>Overall Legit Flagging: <strong>{(cal.overall_legit_flagging_rate * 100).toFixed(2)}%</strong> (&lt; 1.80% target)</div>
                  <div>Metro Flagging Rate: <strong>{(cal.metro_legit_flagging_rate * 100).toFixed(2)}%</strong></div>
                  <div>Tier-3 Flagging Rate: <strong>{(cal.tier3_legit_flagging_rate * 100).toFixed(2)}%</strong></div>
                  <div>Parity Gap: <strong>{(cal.fairness_parity_gap * 100).toFixed(2)}%</strong> (&lt; 0.50% target)</div>
                  <div>ROC-AUC: <strong>{cal.roc_auc}</strong> | Recall: <strong>{(cal.scam_recall * 100).toFixed(1)}%</strong></div>
                </div>
              ) : (
                <div className="h-20 animate-pulse rounded bg-slate-100" />
              )}
              {modelCardRes && (
                <div className="mt-2 rounded border border-emerald-200 bg-emerald-50 p-2 font-mono text-[10px] text-emerald-800">
                  Signed Ed25519 RBI Dec 2026 Model Card exported.
                </div>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-pakka-muted">
                  10-Bin PSI &amp; Sequential Page-Hinkley
                </span>
                <button
                  onClick={async () => setDriftDemo(await getDriftDemo())}
                  className="rounded-md bg-pakka-navy px-2.5 py-1 text-[11px] font-bold text-white"
                >
                  Simulate Payday Drift
                </button>
              </div>
              <div className="mb-1.5 font-mono text-xs">
                Live Window Scored: <strong>{String(liveWin?.total_scored ?? 0)}</strong> | Live PSI:{" "}
                <strong>{String(liveWin?.psi ?? 0)}</strong>
              </div>
              <div className="mb-2 font-mono text-xs">
                Page-Hinkley Stat: <strong>{String(liveWin?.page_hinkley_stat ?? 0)}</strong> /{" "}
                {String(liveWin?.page_hinkley_threshold ?? 2.5)}
              </div>
              {driftDemo && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 font-mono text-xs">
                  <div>
                    Simulated Drift PSI: <strong className="text-pakka-red">{String(driftDemo.psi)}</strong> ({String(driftDemo.status)})
                  </div>
                  <div>
                    Sequential Page-Hinkley: <strong className="text-pakka-red">{String(driftDemo.page_hinkley_stat)}</strong> (alert: {String(driftDemo.page_hinkley_alert)})
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-extrabold text-pakka-navy">
                  Adaptive Conformal Risk Control (Progressive IPCW vs Naive 5-Day Delay)
                </div>
                <div className="text-xs text-pakka-muted">
                  Reweights censored 0-to-5-day fraud labels with 1/G_hat(delta) under Day 8 concept drift.
                </div>
              </div>
              <button
                onClick={async () => setIpcwSim(await getConformalIpcwSim())}
                className="rounded-lg bg-pakka-navy px-3.5 py-2 text-xs font-bold text-white"
              >
                Simulate 5-Day Delayed Feedback
              </button>
            </div>
            {ipcwSim && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3 font-mono text-xs">
                <div className="rounded border border-red-200 bg-red-50 p-2.5">
                  <div className="text-[11px] text-pakka-muted">Naive Budget Overshoot</div>
                  <div className="text-base font-extrabold text-pakka-red">+{ipcwSim.naive_budget_overshoot_pct}%</div>
                </div>
                <div className="rounded border border-emerald-200 bg-emerald-50 p-2.5">
                  <div className="text-[11px] text-pakka-muted">Progressive IPCW Overshoot</div>
                  <div className="text-base font-extrabold text-emerald-700">+{ipcwSim.ipcw_budget_overshoot_pct}%</div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-[11px] text-pakka-muted">Steered alpha_t</div>
                  <div className="text-base font-extrabold text-pakka-navy">{ipcwSim.current_alpha_t}</div>
                  <div className="text-[10px] text-pakka-muted">{ipcwSim.stability_condition}</div>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-extrabold text-pakka-navy">
                  Isolated ONNX Concurrency Benchmark (POST /api/v1/ops/run-benchmark)
                </div>
                <div className="text-xs text-pakka-muted">
                  500 ONNX evaluations at concurrency 25 with benchmark_mode=True (zero Sakshya or MRM pollution).
                </div>
              </div>
              <button
                disabled={benchLoading}
                onClick={() => void handleRunBenchmark()}
                className="rounded-lg bg-pakka-cyan px-4 py-2 text-xs font-extrabold text-pakka-navyDark disabled:opacity-50"
              >
                {benchLoading ? "Running 500 ONNX Requests..." : "Run Isolated 500-Req Benchmark"}
              </button>
            </div>
            {benchRes && (
              <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs">
                {JSON.stringify(benchRes, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* 5. RED-TEAM MATRIX & WRAPPER ARENA */}
      {section === "redteam" && (
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-pakka-navy">
                Paytm Pakka vs Naive LLM Wrapper Arena (Live Cyrillic + Hinglish Attack)
              </span>
              <button
                onClick={async () => setArenaData(await getWrapperArena())}
                className="rounded bg-pakka-navy px-2.5 py-1 text-xs font-bold text-white"
              >
                Run Arena Comparison
              </button>
            </div>
            {arenaData && (
              <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs">
                {JSON.stringify(arenaData, null, 2)}
              </pre>
            )}
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-pakka-muted">
              {redTeam?.note || "Team-authored synthetic scenarios for functional verification."}
            </span>
            <button
              onClick={async () => setRedTeam(await getRedTeamMatrix())}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-pakka-ink hover:bg-slate-50"
            >
              <RefreshCw className="h-3 w-3" /> Re-Run 6 Vectors
            </button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-pakka-muted">
                <tr>
                  <th className="border-b border-slate-200 px-3 py-2.5">Vector</th>
                  <th className="border-b border-slate-200 px-3 py-2.5">Static Rules Baseline</th>
                  <th className="border-b border-slate-200 px-3 py-2.5">Naive Prompt Wrapper</th>
                  <th className="border-b border-slate-200 px-3 py-2.5">Paytm Pakka</th>
                  <th className="border-b border-slate-200 px-3 py-2.5">Engine ms</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(redTeam?.scenarios || []).map((s) => (
                  <tr key={String(s.id)}>
                    <td className="px-3 py-2.5 font-semibold text-pakka-ink">
                      <span className="font-mono font-bold text-pakka-navy">{String(s.id)}</span>: {String(s.title)}
                    </td>
                    <td className="px-3 py-2.5 text-pakka-muted">{String(s.static_rule_baseline)}</td>
                    <td className="px-3 py-2.5 text-pakka-muted">{String(s.prompt_wrapper_baseline)}</td>
                    <td className="px-3 py-2.5 font-bold text-pakka-navy">{String(s.pakka_result)}</td>
                    <td className="px-3 py-2.5 font-mono">{String(s.latency_ms)}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 6. ED25519 OFFLINE VERIFIER, MERKLE INCLUSION & SQLITE WAL */}
      {section === "crypto_audit" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="space-y-3 rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-pakka-navy">
                Offline Ed25519 Pack Verifier (Public Key Only)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-pakka-navy hover:bg-slate-50">
                  <Upload className="h-3.5 w-3.5" /> Upload Signed Pack JSON
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const txt = await file.text();
                      setPackText(txt);
                      setVerifyRes(await verifyEvidencePackOffline(txt, publicKeyHex || undefined));
                      e.target.value = "";
                    }}
                  />
                </label>
                <button
                  onClick={() => void handleGenerateDemoPack()}
                  className="rounded-md bg-pakka-navy px-2.5 py-1.5 text-[11px] font-bold text-white"
                >
                  Generate Signed Pack
                </button>
              </div>
            </div>
            <textarea
              rows={9}
              value={packText}
              onChange={(e) => setPackText(e.target.value)}
              placeholder="Generate or upload a signed Tri-Rail pack, then edit 1 rupee to test offline tamper rejection."
              className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-[11px]"
            />
            <button
              disabled={!packText}
              onClick={async () => setVerifyRes(await verifyEvidencePackOffline(packText, publicKeyHex || undefined))}
              className="rounded-lg bg-pakka-calmBlue px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              Verify Offline via Web Crypto API
            </button>
            {verifyRes && (
              <div
                className={`flex items-start gap-2 rounded-lg border p-3 text-xs font-bold ${
                  verifyRes.valid
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                    : "border-pakka-red bg-red-50 text-pakka-red"
                }`}
              >
                {verifyRes.valid ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <ShieldAlert className="h-4 w-4 shrink-0" />}
                <div>
                  <div>{verifyRes.status} [{verifyRes.engine}]</div>
                  <div className="font-normal">{verifyRes.detail}</div>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-3 rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-pakka-navy">
                O(log N) Merkle Proof &amp; SQLite WAL Chain
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => void handleVerifyLatestMerkle(false)}
                  className="rounded-md bg-pakka-navy px-2.5 py-1.5 text-[11px] font-bold text-white"
                >
                  Verify Merkle Proof
                </button>
                <button
                  onClick={() => void handleVerifyLatestMerkle(true)}
                  className="rounded-md border border-pakka-red px-2.5 py-1.5 text-[11px] font-bold text-pakka-red"
                >
                  Tamper Leaf Proof
                </button>
                <button
                  onClick={async () => setAuditRes(await verifyAuditChain())}
                  className="inline-flex items-center gap-1 rounded-md bg-pakka-calmBlue px-2.5 py-1.5 text-[11px] font-bold text-white"
                >
                  <ShieldCheck className="h-3.5 w-3.5" /> Verify Chain
                </button>
                <button
                  onClick={async () => setAuditRes(await simulateAuditTamper())}
                  className="rounded-md bg-pakka-red px-2.5 py-1.5 text-[11px] font-bold text-white"
                >
                  Tamper 1 Row
                </button>
                <button
                  onClick={async () => setAuditRes(await resetAuditDemo())}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-pakka-ink hover:bg-slate-50"
                >
                  Reset Chain
                </button>
              </div>
            </div>

            {merkleRootInfo && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px]">
                <div>Merkle Root: <strong>{String(merkleRootInfo.merkle_root)}</strong></div>
                <div>Leaves: {String(merkleRootInfo.leaf_count)} | Depth: {String(merkleRootInfo.tree_depth)}</div>
              </div>
            )}
            {merkleVerifyRes && (
              <div
                className={`rounded-lg border p-2.5 text-xs font-bold ${
                  merkleVerifyRes.valid
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                    : "border-pakka-red bg-red-50 text-pakka-red"
                }`}
              >
                {merkleVerifyRes.valid ? "MERKLE_INCLUSION_VERIFIED" : "MERKLE_PROOF_MISMATCH"} [{merkleVerifyRes.engine}]
                {merkleProofData?.proof_path && (
                  <span className="ml-2 font-mono text-[11px]">({merkleProofData.proof_path.length} sibling hashes)</span>
                )}
              </div>
            )}

            <pre className="max-h-56 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs">
              {JSON.stringify(auditRes, null, 2)}
            </pre>
          </div>
        </div>
      )}

      {/* 7. ATOMIC BANK POLICY */}
      {section === "policy" && (
        <div className="space-y-4">
          <p className="text-xs text-pakka-muted">
            Updates <span className="font-mono">bank_sms_policy.json</span> atomically via temp file +{" "}
            <span className="font-mono">os.replace()</span> with exact <span className="font-mono">&lt;=</span> comparisons and distinct Maker/Checker IDs.
          </p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-pakka-muted">Bank Code</label>
              <input value={bankCode} onChange={(e) => setBankCode(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-pakka-muted">Effective Date</label>
              <input value={effDate} onChange={(e) => setEffDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-pakka-muted">Silent Debit &lt;= INR</label>
              <input type="number" value={debitLimit} onChange={(e) => setDebitLimit(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-pakka-muted">Silent Credit &lt;= INR</label>
              <input type="number" value={creditLimit} onChange={(e) => setCreditLimit(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-pakka-muted">Maker ID</label>
              <input value={proposer} onChange={(e) => setProposer(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-pakka-muted">Checker ID</label>
              <input value={approver} onChange={(e) => setApprover(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs" />
            </div>
          </div>
          <button onClick={() => void handlePolicySave()} className="rounded-lg bg-pakka-navy px-4 py-2 text-xs font-bold text-white">
            Approve &amp; Atomic Hot-Reload
          </button>
          {policyMsg && <div className="text-xs font-bold text-pakka-navy">{policyMsg}</div>}
          <pre className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs">
            {JSON.stringify(policyData, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
};
