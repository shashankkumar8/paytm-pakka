import React, { useEffect, useState } from "react";
import { Activity, AlertOctagon, CheckCircle2, Cpu, Database, Lock, RefreshCw, ShieldAlert, ShieldCheck, Sliders, Upload } from "lucide-react";
import {
  EvaluateResponse,
  getDriftDemo,
  getHealth,
  getMrmSnapshot,
  getPolicy,
  getRedTeamMatrix,
  postClaimPack,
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

type OpsSection = "egress" | "mrm_bench" | "redteam" | "policy" | "crypto_audit";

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
          { id: "egress", label: "ONNX & Zero-PII Wire-Tap", icon: Lock },
          { id: "mrm_bench", label: "Quantile PSI & Isolated Benchmark", icon: Cpu },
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
              {driftDemo && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 font-mono text-xs">
                  <div>
                    Simulated Drift PSI: <strong className="text-pakka-red">{String(driftDemo.psi)}</strong> ({String(driftDemo.status)})
                  </div>
                  <div className="mt-1 text-[11px] text-pakka-muted">
                    Computed across exact 10-bin training score quantiles in crc_calibration.json without polluting live MRM counters.
                  </div>
                </div>
              )}
            </div>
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

      {/* 3. 6-Vector Red-Team Matrix */}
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
