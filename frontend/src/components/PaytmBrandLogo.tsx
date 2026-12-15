import React from "react";

/**
 * Crisp vector lockup matching paytm.com: Paytm [red SVG heart] UPI [saffron-green chevrons].
 * Zero unicode emojis, zero external image CDNs.
 */
export const PaytmUpiLogo: React.FC<{ className?: string }> = ({ className = "" }) => (
  <span className={`inline-flex items-center gap-1.5 select-none ${className}`} aria-label="Paytm UPI">
    <span className="text-[22px] font-extrabold tracking-tight leading-none">
      <span className="text-[#002970]">Pay</span>
      <span className="text-[#00BAF2]">tm</span>
    </span>
    <svg width="15" height="14" viewBox="0 0 24 24" fill="#E11D48" aria-hidden="true">
      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
    </svg>
    <span className="inline-flex items-center font-extrabold italic tracking-tight text-[18px] text-[#475569] leading-none">
      UPI
      <svg width="14" height="14" viewBox="0 0 18 16" fill="none" className="ml-0.5" aria-hidden="true">
        <path d="M3 2L9 8L3 14" stroke="#FF9933" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M9 2L15 8L9 14" stroke="#138808" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  </span>
);

export const PaytmProductLockup: React.FC<{ suffix: "pakka" | "business" | "protect" }> = ({ suffix }) => (
  <span className="inline-flex items-baseline gap-1 select-none">
    <span className="text-[18px] font-extrabold tracking-tight leading-none">
      <span className="text-[#002970]">Pay</span>
      <span className="text-[#00BAF2]">tm</span>
    </span>
    <span className="text-[18px] font-bold tracking-tight text-[#0F172A] leading-none">{suffix}</span>
  </span>
);

export const NpciUpiBadge: React.FC = () => (
  <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-bold tracking-wide text-[#002970]">
    <span className="italic font-extrabold text-[#334155]">UPI</span>
    <span className="h-3 w-px bg-slate-300" />
    <span className="text-[10px] font-semibold text-slate-600 uppercase">Powered by NPCI</span>
  </span>
);
