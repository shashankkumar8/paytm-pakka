import React, { useState } from "react";
import type { TriModalResponse } from "../lib/v4Api";

interface Props {
  payeeName: string;
  amountInr: number;
  verdict: TriModalResponse;
  seniorEase?: boolean;
  onBiometricConfirm: () => void;
  onProceedToPin: () => void;
  onSafeExit: () => void;
  onRequestFamilyCosign?: () => void;
}

export const BiometricStepUpSheet: React.FC<Props> = ({
  payeeName,
  amountInr,
  verdict,
  seniorEase = false,
  onBiometricConfirm,
  onProceedToPin,
  onSafeExit,
  onRequestFamilyCosign,
}) => {
  const [showReasons, setShowReasons] = useState(true);
  const [selectedOpt, setSelectedOpt] = useState<string | null>(null);
  const [trapTriggered, setTrapTriggered] = useState(false);

  const dispatch = verdict.auth_dispatch;
  const challenge = verdict.comprehension_challenge;

  // Tier 0: 0.3s On-Device Biometric Fast-Lane (NPCI/UPI/OC-226A <= Rs.10,000)
  if (dispatch.method === "BIOMETRIC_FAST_LANE") {
    return (
      <div className="rounded-2xl bg-white border border-slate-200 p-6 text-center space-y-4">
        <span className="inline-block text-[11px] font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-[#EEF7FD] text-[#002970]">
          NPCI OC-226A Biometric Fast-Lane (&lt;= Rs.10,000)
        </span>
        <div>
          <p className="text-sm text-slate-600">Paying {payeeName}</p>
          <p className={`font-extrabold text-[#002970] mt-1 ${seniorEase ? "text-4xl" : "text-3xl"}`}>
            Rs.{amountInr.toLocaleString("en-IN")}
          </p>
          {seniorEase && (
            <p className="text-xs font-semibold text-slate-600 mt-1">
              Aapke khate se Rs.{amountInr.toLocaleString("en-IN")} katega
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onBiometricConfirm}
          className="mx-auto flex flex-col items-center justify-center w-24 h-24 rounded-full bg-[#EEF7FD] border-2 border-[#00BAF2] hover:bg-[#E0F4FF] transition"
        >
          <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#002970" strokeWidth="1.8">
            <path d="M12 11a2 2 0 0 0-2 2v3a2 2 0 0 0 4 0v-3a2 2 0 0 0-2-2z" />
            <path d="M7.5 11.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 4.5 4.5v3.5" />
            <path d="M4.5 12A7.5 7.5 0 0 1 12 4.5a7.5 7.5 0 0 1 7.5 7.5v2" />
          </svg>
          <span className="text-[11px] font-bold text-[#002970] mt-1">Tap Sensor</span>
        </button>

        <button
          type="button"
          onClick={onProceedToPin}
          className="text-xs font-semibold text-[#0284C7] hover:underline"
        >
          Use 6-Digit UPI PIN instead
        </button>
      </div>
    );
  }

  // Tier 2 / Tier 3: Biometric Revoked Step-Up or Family Co-Sign Gate (Zero Auto-TTS!)
  const challengePassed =
    !challenge ||
    (selectedOpt !== null &&
      Boolean(challenge.options.find((o) => o.id === selectedOpt)?.is_safe_answer));

  return (
    <div className="rounded-2xl bg-white border-2 border-red-200 p-5 space-y-4">
      <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5">
        <p className="text-xs font-extrabold uppercase tracking-wide text-[#D92D20]">
          {dispatch.biometric_revoked
            ? "One-Tap Biometric Disabled (RBI/2025-26/79 Risk-Based Step-Up)"
            : "High-Risk Payment Protection Active"}
        </p>
        <p className="text-xs text-[#7F1D1D] mt-1">{dispatch.biometric_revocation_reason}</p>
      </div>

      <div className="flex items-baseline justify-between">
        <div>
          <p className="text-xs text-slate-500">Payee: {payeeName}</p>
          <p className={`font-extrabold text-[#D92D20] ${seniorEase ? "text-3xl" : "text-2xl"}`}>
            RUKO: Rs.{amountInr.toLocaleString("en-IN")} JAANE WALE HAIN
          </p>
        </div>
      </div>

      <div className="rounded-xl bg-[#F5F7FA] border border-slate-200 p-3">
        <button
          type="button"
          onClick={() => setShowReasons((s) => !s)}
          className="w-full flex items-center justify-between text-xs font-bold text-[#002970]"
        >
          <span>Kyun roka gaya? (Exact AI Reasons)</span>
          <span>{showReasons ? "Hide" : "Show"}</span>
        </button>
        {showReasons && (
          <ul className="mt-2 space-y-1.5 text-xs text-slate-800 list-disc pl-4">
            {verdict.plain_hindi_reasons.map((r, idx) => (
              <li key={idx}>{r}</li>
            ))}
          </ul>
        )}
      </div>

      {challenge && !trapTriggered && (
        <div className="space-y-2">
          <p className="text-xs font-bold text-[#002970]">{challenge.prompt_hi}</p>
          <div className="grid grid-cols-1 gap-2">
            {challenge.options.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setSelectedOpt(opt.id);
                  if (!opt.is_safe_answer) {
                    setTrapTriggered(true);
                    onSafeExit();
                  }
                }}
                className={`text-left text-xs font-semibold px-3.5 py-2.5 rounded-xl border transition ${
                  selectedOpt === opt.id
                    ? "bg-[#EEF7FD] border-[#00BAF2] text-[#002970]"
                    : "bg-white border-slate-200 text-slate-800 hover:bg-slate-50"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          onClick={onSafeExit}
          className="flex-1 px-4 py-2.5 rounded-xl bg-[#002970] text-white text-xs font-bold hover:bg-[#001F54]"
        >
          Cancel Safely (Safe-Exit Pause)
        </button>
        {dispatch.requires_family_cosign && onRequestFamilyCosign ? (
          <button
            type="button"
            onClick={onRequestFamilyCosign}
            className="flex-1 px-4 py-2.5 rounded-xl bg-[#00BAF2] text-white text-xs font-bold hover:bg-[#009FD1]"
          >
            Send to Pakka Parivar Family Phone
          </button>
        ) : (
          <button
            type="button"
            disabled={!challengePassed}
            onClick={onProceedToPin}
            className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 disabled:opacity-40"
          >
            I Understand, Continue to 6-Digit PIN
          </button>
        )}
      </div>

      <p className="text-[11px] text-slate-500 border-t border-slate-100 pt-2">
        {verdict.rbi_mrm_para55_disclosure}
      </p>
    </div>
  );
};
