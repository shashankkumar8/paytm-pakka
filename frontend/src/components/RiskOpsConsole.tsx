import React, { useEffect, useState } from "react";
import { Activity, AlertOctagon, CheckCircle2, Cpu, Database, Lock, Network, RefreshCw, ShieldAlert, ShieldCheck, Sliders, Upload } from "lucide-react";
import {
  ConformalIpcwSimData,
  EgoGraphData,
  EvaluateResponse,
  UpiForensicResult,
  getConformalIpcwSim,
  getDriftDemo,
  getEgoGraph,
  getHealth,
  getMrmSnapshot,
  getPolicy,
  getRedTeamMatrix,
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
import { OfflineVerifyResult, verifyEvidencePackOffline } from "../lib/ed25519Verify";

interface Props {
  lastResponse: EvaluateResponse | null;
  latestSignedPack: Record<string, unknown> | null;
  publicKeyHex: string;
  failOpenEventsCount?: number;
}

type OpsSection = "egress" | "mrm_bench" | "graph_uri" | "redteam" | "policy" | "crypto_audit";

export const RiskOpsConsole: React.FC<Props> = ({
  lastResponse,
  latestSignedPack,
  publicKeyHex,
  failOpenEventsCount = 0,
}) => {
  const [section, setSection] = useState<OpsSection>("egress");
  const [killSwitch, setKillSwitch] = useState(false);
  const [breakerState, setBreakerState] = useState("CLOSED");
  const [liveFailOpenCount, setLiveFailOpenCount] = useState(failOpenEventsCount);
  const [mrmData, setMrmData] = useState<Record<string, unknown> | null>(null);
  const [driftDemo, setDriftDemo] = useState<Record<string, unknown> | null>(null);
  const [ipcwSim, setIpcwSim] = useState<ConformalIpcwSimData | null>(null);
  const [egoVpa, setEgoVpa] = useState("safe.rbi.verify@ybl");
  const [egoGraph, setEgoGraph] = useState<EgoGraphData | null>(null);
  const [selectedGraphItem, setSelectedGraphItem] = useState<string | null>(null);
  const [forensicUri, setForensicUri] = useState(
    "upi://pay?pa=refund@okaxis&pn=Paytm%20KYC%20Refund&am=1500&mc=5411&mode=02&tn=cashback"
  );
  const [forensicGalleryFlag, setForensicGalleryFlag] = useState(true);
  const [forensicResult, setForensicResult] = useState<UpiForensicResult | null>(null);
  const [benchRes, setBenchRes] = useState<Record<string, unknown> | null>(null);
  const [benchLoading, setBenchLoading] = useState(false);
  const [redTeam, setRedTeam] = useState<{ note: string; scenarios: Array<Record<string, unknown>> } | null>(null);
  const [policyData, setPolicyData] = useState<Record<string, unknown> | null>(null);
  const [policyMsg, setPolicyMsg] = useState("");
  const [bankCode, setBankCode] = useState("SBI");
  const [effDate, setEffDate] = useState("2027-01-01");
  const [debitLimit, setDebitLimit] = useState(500);
  const [creditLimit, setCreditLimit] = useState(500);
  const [proposer, setProposer] = useState("risk_ops_shashank_t");
  const [approver, setApprover] = useState("risk_lead_shashank_k");
  const [auditRes, setAuditRes] = useState<Record<string, unknown> | null>(null);
  const [packText, setPackText] = useState("");
  const [verifyRes, setVerifyRes] = useState<OfflineVerifyResult | null>(null);

  async function refreshAll() {
    const [mrm, pol, aud, hlth] = await Promise.all([
      getMrmSnapshot(),
      getPolicy(),
      verifyAuditChain(),
      getHealth().catch(() => null),
    ]);
    setMrmData(mrm);
    setPolicyData(pol);
    setAuditRes(aud);
    if (hlth && typeof hlth.fail_open_events_count === "number") {
      setLiveFailOpenCount(hlth.fail_open_events_count);
    }
  }

  useEffect(() => {
    setLiveFailOpenCount(failOpenEventsCount);
  }, [failOpenEventsCount]);

  useEffect(() => {
    refreshAll().catch(() => {});
  }, [lastResponse]);

  useEffect(() => {
    if (latestSignedPack) {
      const pretty = JSON.stringify(latestSignedPack, null, 2);
      setPackText(pretty);
      void verifyEvidencePackOffline(pretty, publicKeyHex || undefined).then(setVerifyRes);
    }
  }, [latestSignedPack, publicKeyHex]);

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
    setAuditRes(await verifyAuditChain());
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

  return (
    <div className="mx-auto max-w-6xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h2 className="text-lg font-extrabold text-pakka-navy">
            Risk Ops &amp; Compliance Engineering Console
          </h2>
          <p className="text-xs text-pakka-muted">
            Ed25519 Public Key:{" "}
            <span className="font-mono font-semibold text-pakka-ink">
              {publicKeyHex ? `${publicKeyHex.slice(0, 28)}...` : "loading..."}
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
          { id: "egress", label: "ONNX, TreeSHAP & Zero-PII", icon: Lock },
          { id: "mrm_bench", label: "PSI, Page-Hinkley & IPCW", icon: Cpu },
          { id: "graph_uri", label: "ProtoCP Mule Graph & URI Forensics", icon: Network },
          { id: "redteam", label: "6-Vector Red-Team Matrix", icon: Activity },
          { id: "policy", label: "Atomic Bank Policy", icon: Sliders },
          { id: "crypto_audit", label: "Ed25519 Web Crypto & Hash Chain", icon: Database },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              onClick={async () => {
                setSection(item.id as OpsSection);
                if (item.id === "redteam" && !redTeam) {
                  setRedTeam(await getRedTeamMatrix());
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

      {/* 1. ONNX Scores & Zero-PII Egress Wire-Tap */}
      {section === "egress" && (
        <div className="space-y-4">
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
              : "// Trigger a payment on the Consumer View tab to inspect the exact System-2 egress bytes."}
          </pre>

          {verdict && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 p-4">
                <div className="mb-2 text-xs font-bold uppercase tracking-wider text-pakka-muted">
                  Hot-Gate ONNX &amp; ProtoCP-Inspired Scores
                </div>
                <div className="space-y-1 font-mono text-xs">
                  <div>action: <strong>{verdict.action}</strong> | latency: <strong>{verdict.in_process_latency_ms}ms</strong></div>
                  <div>phrasing_source: <strong>{verdict.phrasing_source}</strong> ({verdict.fallback_render_ms}ms)</div>
                  <div>probability: <strong>{verdict.probability}</strong> (conformal tau: {verdict.crc_threshold})</div>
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

              {/* Exact Local TreeSHAP Drivers & LARC Monetary Triage */}
              <div className="rounded-lg border border-slate-200 p-4 md:col-span-2">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-pakka-muted">
                    Exact Local TreeSHAP Log-Odds Drivers &amp; LARC Monetary Triage (Zero LLM)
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
                    Exact TreeSHAP computes on flagged or elevated intents (prob &gt;= 0.35) to keep sub-15ms FAST_LANE latency overhead near zero. Trigger a flagged scenario on Consumer View to inspect per-feature log-odds bars.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. Real 10-Bin Quantile PSI & Isolated ONNX Benchmark */}
      {section === "mrm_bench" && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-slate-200 p-4">
              <div className="mb-2 text-xs font-bold uppercase tracking-wider text-pakka-muted">
                Stratified Calibration Parity (Synthetic Split)
              </div>
              {cal ? (
                <div className="space-y-1.5 font-mono text-xs">
                  <div>Overall Legit Flagging: <strong>{(cal.overall_legit_flagging_rate * 100).toFixed(2)}%</strong> (&lt; 1.80% target)</div>
                  <div>Metro Flagging Rate: <strong>{(cal.metro_legit_flagging_rate * 100).toFixed(2)}%</strong></div>
                  <div>Tier-3 Flagging Rate: <strong>{(cal.tier3_legit_flagging_rate * 100).toFixed(2)}%</strong></div>
                  <div>Parity Gap: <strong>{(cal.fairness_parity_gap * 100).toFixed(2)}%</strong> (&lt; 0.50% target)</div>
                  <div>ROC-AUC: <strong>{cal.roc_auc}</strong> | Recall: <strong>{(cal.scam_recall * 100).toFixed(1)}%</strong></div>
                </div>
              ) : (
                <div className="h-20 animate-pulse rounded bg-slate-100" />
              )}
            </div>

            <div className="rounded-lg border border-slate-200 p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-pakka-muted">
                  10-Bin Quantile PSI Drift (RBI Dec 3 MRM)
                </span>
                <button
                  onClick={async () => setDriftDemo(await getDriftDemo())}
                  className="rounded-md bg-pakka-navy px-2.5 py-1 text-[11px] font-bold text-white"
                >
                  Simulate Payday Drift
                </button>
              </div>
              <div className="mb-2 font-mono text-xs">
                Live Window Scored: <strong>{String(liveWin?.total_scored ?? 0)}</strong> | Live PSI:{" "}
                <strong>{String(liveWin?.psi ?? 0)}</strong>
              </div>
              <div className="mb-2 font-mono text-xs">
                Page-Hinkley Stat: <strong>{String(liveWin?.page_hinkley_stat ?? 0)}</strong> /{" "}
                {String(liveWin?.page_hinkley_threshold ?? 2.5)} (
                <strong className={liveWin?.page_hinkley_alert ? "text-pakka-red" : "text-emerald-700"}>
                  {liveWin?.page_hinkley_alert ? "CHANGE_POINT_ALERT" : "STABLE"}
                </strong>
                )
              </div>
              {driftDemo && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 font-mono text-xs">
                  <div>
                    Simulated Drift PSI: <strong className="text-pakka-red">{String(driftDemo.psi)}</strong> ({String(driftDemo.status)})
                  </div>
                  <div>
                    Sequential Page-Hinkley: <strong className="text-pakka-red">{String(driftDemo.page_hinkley_stat)}</strong> (alert: {String(driftDemo.page_hinkley_alert)})
                  </div>
                  <div className="mt-1 text-[11px] text-pakka-muted">
                    Computed across exact 10-bin training score quantiles + sequential Page-Hinkley without polluting live MRM counters.
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Progressive IPCW Delayed-Feedback vs Naive Conformal Simulator */}
          <div className="rounded-lg border border-slate-200 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-extrabold text-pakka-navy">
                  Adaptive Conformal Risk Control (Progressive IPCW vs Naive 5-Day Delay)
                </div>
                <div className="text-xs text-pakka-muted">
                  Models UPI&apos;s 0-to-5-day fraud label lag using 1/G_hat(delta) progressive IPCW and integral alpha_t steering under concept drift at Day 8.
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
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3 font-mono text-xs">
                  <div className="rounded border border-red-200 bg-red-50 p-2.5">
                    <div className="text-[11px] text-pakka-muted">Naive Delayed Budget Overshoot</div>
                    <div className="text-base font-extrabold text-pakka-red">+{ipcwSim.naive_budget_overshoot_pct}%</div>
                  </div>
                  <div className="rounded border border-emerald-200 bg-emerald-50 p-2.5">
                    <div className="text-[11px] text-pakka-muted">Progressive IPCW Budget Overshoot</div>
                    <div className="text-base font-extrabold text-emerald-700">+{ipcwSim.ipcw_budget_overshoot_pct}%</div>
                  </div>
                  <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                    <div className="text-[11px] text-pakka-muted">Steered alpha_t (stability ok)</div>
                    <div className="text-base font-extrabold text-pakka-navy">{ipcwSim.current_alpha_t}</div>
                    <div className="text-[10px] text-pakka-muted">{ipcwSim.stability_condition}</div>
                  </div>
                </div>
                <div className="max-h-48 overflow-auto rounded border border-slate-200">
                  <table className="w-full border-collapse text-left font-mono text-[11px]">
                    <thead className="bg-slate-50 text-pakka-muted">
                      <tr>
                        <th className="border-b px-2 py-1.5">Day</th>
                        <th className="border-b px-2 py-1.5">Drift</th>
                        <th className="border-b px-2 py-1.5">Naive alpha</th>
                        <th className="border-b px-2 py-1.5">IPCW alpha</th>
                        <th className="border-b px-2 py-1.5">Naive Loss</th>
                        <th className="border-b px-2 py-1.5">IPCW Loss</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ipcwSim.daily_series.map((d) => (
                        <tr key={d.day} className={d.drift_active ? "bg-amber-50/40" : ""}>
                          <td className="px-2 py-1">{d.day}</td>
                          <td className="px-2 py-1">{d.drift_active ? "YES" : "no"}</td>
                          <td className="px-2 py-1">{d.naive_alpha_t}</td>
                          <td className="px-2 py-1 font-bold text-pakka-navy">{d.ipcw_alpha_t}</td>
                          <td className="px-2 py-1 text-pakka-red">Rs.{d.naive_realized_loss_inr}</td>
                          <td className="px-2 py-1 text-emerald-700">Rs.{d.ipcw_realized_loss_inr}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Isolated ONNX Concurrency Benchmark */}
          <div className="rounded-lg border border-slate-200 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-extrabold text-pakka-navy">
                  Isolated ONNX Concurrency Benchmark (POST /api/v1/ops/run-benchmark)
                </div>
                <div className="text-xs text-pakka-muted">
                  Executes 500 real ONNX evaluations at concurrency 25 in scratch state without touching live Sakshya ledger or MRM counters.
                </div>
              </div>
              <button
                disabled={benchLoading}
                onClick={() => void handleRunBenchmark()}
                className="rounded-lg bg-pakka-cyan px-4 py-2 text-xs font-extrabold text-pakka-navyDark hover:opacity-95 disabled:opacity-50"
              >
                {benchLoading ? "Running 500 ONNX Requests..." : "Run Isolated 500-Req Benchmark"}
              </button>
            </div>

            {benchLoading && (
              <div className="animate-pulse space-y-2 rounded-lg bg-slate-50 p-4">
                <div className="h-4 w-1/3 rounded bg-slate-200" />
                <div className="h-3 w-full rounded bg-slate-200" />
              </div>
            )}

            {benchRes && !benchLoading && (
              <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs">
                {JSON.stringify(benchRes, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* 3. Live ProtoCP Temporal Mule Ego-Graph & UPI 2.0 Forensics */}
      {section === "graph_uri" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* SVG Ego-Graph Topology */}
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
                      pos[n.id] = { x: 105, y: 38 + idx * 36, color: "#486581" };
                    });
                    victimNodes.forEach((n, idx) => {
                      pos[n.id] = { x: 105, y: 185 + idx * 32, color: "#0284C7" };
                    });
                    cashoutNodes.forEach((n, idx) => {
                      pos[n.id] = { x: 615, y: 75 + idx * 62, color: "#B45309" };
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
                                : "#0284C7";
                          return (
                            <g
                              key={`${e.source}-${e.target}-${idx}`}
                              onClick={() =>
                                setSelectedGraphItem(
                                  `${e.edge_type}: ${e.source} -> ${e.target} | Rs.${e.amount_inr} | age ${e.age_sec}s`
                                )
                              }
                              className="cursor-pointer"
                            >
                              <line x1={s.x} y1={s.y} x2={t.x} y2={t.y} stroke={stroke} strokeWidth={2} strokeOpacity={0.75} />
                            </g>
                          );
                        })}
                        {egoGraph.nodes.map((n) => {
                          const p = pos[n.id];
                          if (!p) return null;
                          const r = n.role === "TARGET_PAYEE" ? 20 : 11;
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
                                textAnchor={n.role === "TARGET_PAYEE" ? "middle" : n.role === "CASHOUT_MULE" ? "start" : "end"}
                                dx={n.role === "CASHOUT_MULE" ? 16 : n.role === "TARGET_PAYEE" ? 0 : -16}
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
                  <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-[#486581]" /> Warm-up Camouflage (Rs.20)</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-[#0284C7]" /> Victim Inflow</span>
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
                    <div>tau (M/T3): {egoGraph.proto_thresholds.metro} / {egoGraph.proto_thresholds.tier3}</div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* UPI 2.0 URI Forensic Tester */}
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

      {/* 4. 6-Vector Red-Team Matrix */}
      {section === "redteam" && (
        <div className="space-y-3">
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

      {/* 4. Atomic Channel-Aware Bank SMS Policy */}
      {section === "policy" && (
        <div className="space-y-4">
          <p className="text-xs text-pakka-muted">
            Updates <span className="font-mono">bank_sms_policy.json</span> atomically via temp file + <span className="font-mono">os.replace()</span> with exact <span className="font-mono">&lt;=</span> comparisons and distinct Maker/Checker IDs. SBI example below is strictly hypothetical.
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

      {/* 5. Offline Web Crypto Ed25519 Verifier & SQLite Hash Chain */}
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
                <button onClick={() => void handleGenerateDemoPack()} className="rounded-md bg-pakka-navy px-2.5 py-1.5 text-[11px] font-bold text-white">
                  Generate Signed Pack
                </button>
              </div>
            </div>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={async (e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (!file) return;
                const txt = await file.text();
                setPackText(txt);
                setVerifyRes(await verifyEvidencePackOffline(txt, publicKeyHex || undefined));
              }}
              className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-[11px] text-pakka-muted"
            >
              Drag and drop a downloaded <span className="font-mono">.json</span> claim pack here (or click <strong>Upload Signed Pack JSON</strong> above) to run offline Web Crypto Ed25519 verification.
            </div>
            <textarea
              rows={11}
              value={packText}
              onChange={(e) => setPackText(e.target.value)}
              placeholder="Generate a signed Tri-Rail pack, then edit 1 rupee to test offline tamper rejection."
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
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-pakka-navy">
                SQLite WAL SHA-256 Sakshya Chain
              </span>
              <div className="flex gap-2">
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
            <pre className="max-h-80 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs">
              {JSON.stringify(auditRes, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
