import React, { useEffect, useState } from "react";
import { Calendar, ShieldCheck, SlidersHorizontal, Smartphone, WifiOff } from "lucide-react";
import { EvaluateResponse, getHealth, getPublicKey } from "./api";
import { ConsumerSurface } from "./components/ConsumerSurface";
import { RiskOpsConsole } from "./components/RiskOpsConsole";

export default function App() {
  const [surface, setSurface] = useState<"consumer" | "ops">("consumer");
  const [simDate, setSimDate] = useState("2027-01-02");
  const [lastResponse, setLastResponse] = useState<EvaluateResponse | null>(null);
  const [latestSignedPack, setLatestSignedPack] = useState<Record<string, unknown> | null>(null);
  const [publicKeyHex, setPublicKeyHex] = useState("");
  const [backendStatus, setBackendStatus] = useState<"checking" | "online" | "offline">("checking");
  const [policyVersion, setPolicyVersion] = useState("");
  const [failOpenCount, setFailOpenCount] = useState(0);
  const [showHumanModal, setShowHumanModal] = useState(false);

  useEffect(() => {
    let active = true;
    const pollHealth = async () => {
      try {
        const h = await getHealth();
        if (!active) return;
        setBackendStatus(h.status === "ok" && h.onnx_ready ? "online" : "offline");
        setPolicyVersion(h.policy_version);
        if (typeof h.fail_open_events_count === "number") {
          setFailOpenCount(h.fail_open_events_count);
        }
      } catch {
        if (active) setBackendStatus("offline");
      }
    };
    void pollHealth();
    getPublicKey()
      .then((res) => {
        if (active) setPublicKeyHex(res.public_key_hex);
      })
      .catch(() => {});
    const id = window.setInterval(() => void pollHealth(), 10000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  return (
    <div className="min-h-screen bg-pakka-canvas font-sans text-pakka-ink">
      {/* Top Bar with Strict Two-Surface Switch */}
      <header className="border-b-4 border-pakka-cyan bg-pakka-navy px-5 py-3 text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-6 w-6 text-pakka-cyan" />
            <div>
              <div className="text-base font-extrabold tracking-tight">Pakka Trust Layer</div>
              <div className="text-[11px] text-slate-300">
                Internal Q1 2027 RFC Prototype (Team Aliens) | Offline-First Build
              </div>
            </div>
          </div>

          {/* Two-Surface Switcher */}
          <div className="flex rounded-lg bg-pakka-navyDark p-1">
            <button
              onClick={() => setSurface("consumer")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-bold transition ${
                surface === "consumer" ? "bg-pakka-cyan text-pakka-navyDark" : "text-slate-200 hover:text-white"
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" /> Consumer / Merchant
            </button>
            <button
              onClick={() => setSurface("ops")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-bold transition ${
                surface === "ops" ? "bg-pakka-cyan text-pakka-navyDark" : "text-slate-200 hover:text-white"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" /> Risk Ops Console
            </button>
          </div>

          {/* Date Policy Switch */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { d: "2026-12-19", label: "Dec 19 (SMS On)" },
              { d: "2027-01-02", label: "Jan 2 (HDFC/Canara Off)" },
              { d: "2027-01-07", label: "Jan 7 (+ICICI Off)" },
            ].map((opt) => (
              <button
                key={opt.d}
                onClick={() => setSimDate(opt.d)}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-bold transition ${
                  simDate === opt.d
                    ? "bg-white text-pakka-navy"
                    : "bg-white/10 text-slate-200 hover:bg-white/20"
                }`}
              >
                <Calendar className="h-3 w-3" /> {opt.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="px-5 py-6">
        {backendStatus === "offline" && (
          <div className="mx-auto mb-4 flex max-w-6xl items-center justify-between gap-2 rounded-lg border border-pakka-red bg-red-50 px-4 py-2.5 text-xs font-bold text-pakka-red">
            <span className="inline-flex items-center gap-2">
              <WifiOff className="h-4 w-4 shrink-0" />
              Backend API Disconnected (http://127.0.0.1:8000 unreachable). Start .\run_backend.ps1 to enable live ONNX scoring and signing.
            </span>
            <span className="font-mono text-[11px]">GET /api/v1/health failed</span>
          </div>
        )}
        {backendStatus === "online" && policyVersion && (
          <div className="mx-auto mb-4 flex max-w-6xl items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-1.5 text-[11px] font-semibold text-emerald-800">
            <span>Backend Online | ONNX Ready</span>
            <span className="font-mono">Policy: {policyVersion}</span>
          </div>
        )}
        {surface === "consumer" ? (
          <ConsumerSurface
            simDate={simDate}
            onVerdict={(res) => setLastResponse(res)}
            onClaimGenerated={(pack) => setLatestSignedPack(pack)}
            onOpenHumanModal={() => setShowHumanModal(true)}
          />
        ) : (
          <RiskOpsConsole
            lastResponse={lastResponse}
            latestSignedPack={latestSignedPack}
            publicKeyHex={publicKeyHex}
            failOpenEventsCount={failOpenCount}
          />
        )}
      </main>

      {showHumanModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          onClick={() => setShowHumanModal(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="mb-2 text-base font-extrabold text-pakka-navy">
              24x7 Human Support Escalation
            </h3>
            <p className="mb-3 text-xs leading-relaxed text-pakka-muted">
              Aligned with RBI December 2026 Model Risk Management and Responsible AI guidance, you can switch from automated guidance to a human support agent at any step.
            </p>
            <div className="mb-4 space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-pakka-ink">
              <div><strong>National Cybercrime Helpline:</strong> 1930 / cybercrime.gov.in</div>
              <div><strong>Reporting Window:</strong> Report to both your bank and 1930 within 5 calendar days.</div>
            </div>
            <button
              onClick={() => setShowHumanModal(false)}
              className="w-full rounded-lg bg-pakka-navy py-2 text-xs font-bold text-white"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
