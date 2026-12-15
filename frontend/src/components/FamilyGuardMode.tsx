import React, { useEffect, useState } from "react";
import { PaytmUpiLogo } from "./PaytmBrandLogo";
import { fetchPendingCosignV4, resolveCosignV4 } from "../lib/v4Api";

interface PendingCosign {
  request_id: string;
  status: string;
  payee_name: string;
  payee_vpa: string;
  amount_inr: number;
  reason_codes: string[];
  coercion_stress_score: number;
  trusted_contact_name: string;
  account_balance_exposed: boolean;
  trusted_person_financial_liability: string;
}

export const FamilyGuardMode: React.FC = () => {
  const [pending, setPending] = useState<PendingCosign | null>(null);
  const [panicActive, setPanicActive] = useState(false);
  const [statusNote, setStatusNote] = useState("");

  useEffect(() => {
    const load = async () => {
      try {
        const data = await fetchPendingCosignV4();
        setPending(data.pending_cosign);
        setPanicActive(Boolean(data.panic_stop_switch_active));
      } catch {
        // Keep polling cleanly offline
      }
    };
    load();
    const id = window.setInterval(load, 1000);
    return () => window.clearInterval(id);
  }, []);

  const handleResolve = async (decision: "APPROVE" | "REJECT", panic: boolean) => {
    if (!pending) return;
    const res = await resolveCosignV4(pending.request_id, decision, panic);
    setPending(res);
    setPanicActive(Boolean(res.panic_stop_switch_active));
    setStatusNote(
      decision === "REJECT"
        ? "Payment frozen on senior's device (Rs.0 lost)."
        : "Approved for PIN completion on senior's device."
    );
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <PaytmUpiLogo />
          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[#EEF7FD] text-[#002970]">
            Pakka Parivar Guard
          </span>
        </div>

        <div className="rounded-xl bg-[#F8FAFC] border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700">
          <p className="font-bold text-[#002970]">Privacy & Liability Boundary (RBI Draft Para 76FV-76FZ)</p>
          <p className="mt-1">Account Balance: <strong>Hidden</strong> | Your Financial Liability: <strong>ZERO</strong></p>
          {panicActive && (
            <p className="mt-1 font-bold text-[#D92D20]">Client-Side UPI Panic Stop-Switch: ACTIVE</p>
          )}
        </div>

        {pending && pending.status === "PENDING" ? (
          <div className="rounded-2xl border-2 border-red-200 bg-red-50/40 p-4 space-y-3">
            <p className="text-xs font-extrabold uppercase text-[#D92D20]">Urgent High-Risk Approval Request</p>
            <p className="text-2xl font-extrabold text-[#002970]">
              Rs.{pending.amount_inr.toLocaleString("en-IN")}
            </p>
            <p className="text-xs text-slate-700">
              Payee: <strong>{pending.payee_name}</strong> (<span className="font-mono">{pending.payee_vpa}</span>)
            </p>
            <p className="text-xs font-mono text-[#991B1B]">
              Signals: {pending.reason_codes.join(", ") || "COERCION_STRESS"} (Stress={pending.coercion_stress_score})
            </p>
            <div className="grid grid-cols-1 gap-2 pt-2">
              <button
                type="button"
                onClick={() => handleResolve("REJECT", true)}
                className="w-full py-2.5 rounded-xl bg-[#D92D20] text-white text-xs font-bold hover:bg-[#B42318]"
              >
                Block Payment & Activate UPI Panic Switch
              </button>
              <button
                type="button"
                onClick={() => handleResolve("REJECT", false)}
                className="w-full py-2.5 rounded-xl bg-[#002970] text-white text-xs font-bold"
              >
                Block Payment Only (Rs.0 Lost)
              </button>
              <button
                type="button"
                onClick={() => handleResolve("APPROVE", false)}
                className="w-full py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Verified Genuine - Approve
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-xl bg-[#F5F7FA] border border-slate-200 p-6 text-center">
            <p className="text-sm font-bold text-[#002970]">Listening for High-Risk UPI Requests</p>
            <p className="text-xs text-slate-600 mt-1">
              {statusNote || "When a coerced or high-risk transfer triggers on the main device, it appears here within 1 second."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
