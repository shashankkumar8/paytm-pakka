import React from "react";
import type { ArtifactAnalysisResponse } from "../lib/v4Api";

interface Props {
  analysis: ArtifactAnalysisResponse;
}

export const ForensicContradictionCard: React.FC<Props> = ({ analysis }) => {
  const isTrap = analysis.verdict === "CONTRADICTION_DETECTED";
  const herd = analysis.herd_immunity_update;

  return (
    <div className={`rounded-2xl border p-5 ${isTrap ? "bg-white border-red-200 shadow-sm" : "bg-emerald-50/60 border-emerald-200"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${isTrap ? "text-[#D92D20]" : "text-[#0F766E]"}`}>
            {isTrap ? "Forensic Contradiction Proven" : "Verified UPI 2.0 Match"}
          </p>
          <h3 className="text-base font-bold text-[#002970]">
            {isTrap ? "What They Showed You vs. What The UPI Code Actually Does" : "Claimed Payee Matches Signed NPCI URI"}
          </h3>
        </div>
        <span className="font-mono text-xs px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
          Victim PII Masked Locally: {analysis.crime_ner.total_victim_pii_masked}
        </span>
      </div>

      {isTrap && analysis.contradictions.length > 0 && (
        <div className="mt-4 space-y-3">
          {analysis.contradictions.map((c) => (
            <div key={c.code} className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#F5F7FA] border border-slate-200 p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">What They Showed You</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">{c.what_they_claimed}</p>
              </div>
              <div className="rounded-xl bg-red-50 border border-red-200 p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wide text-[#D92D20]">
                  What The UPI Code Actually Does ({c.code})
                </p>
                <p className="mt-1 text-sm font-bold text-[#991B1B]">{c.what_code_actually_does}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {herd && herd.ingested && (
        <div className="mt-4 rounded-xl bg-[#EEF7FD] border border-[#BAE6FD] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-[#002970]">
            <span className="font-bold">Closed-Loop Herd Immunity Updated:</span> Victim PII stripped. Perpetrator IOC{" "}
            <span className="font-mono font-semibold">{herd.perpetrator_vpa}</span> ingested into Warm Graph.
            {herd.shielded_2hop_vpas.length > 0 && (
              <span>
                {" "}2-hop linked mules shielded immediately:{" "}
                <span className="font-mono font-bold text-[#D92D20]">{herd.shielded_2hop_vpas.join(", ")}</span>
              </span>
            )}
          </div>
          <span className="font-mono text-xs font-bold text-[#002970] bg-white px-2.5 py-1 rounded-md border border-[#BAE6FD]">
            IOCs Active: {herd.closed_loop_immunity_count}
          </span>
        </div>
      )}
    </div>
  );
};
