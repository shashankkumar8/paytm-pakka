import React from "react";

export const PaytmUpiLogo: React.FC = () => (
  <span className="inline-flex items-center gap-1 select-none">
    <span className="text-[21px] font-extrabold tracking-tight leading-none">
      <span className="text-[#002970]">Pay</span>
      <span className="text-[#00BAF2]">tm</span>
    </span>
    <svg
      className="h-3.5 w-3.5 shrink-0 text-[#E11D48]"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
    </svg>
    <span className="inline-flex items-center gap-0.5 text-[18px] font-extrabold italic tracking-tight text-[#4B5563] leading-none">
      <span>UPI</span>
      <svg className="h-3.5 w-4 shrink-0" viewBox="0 0 20 16" fill="none" aria-hidden="true">
        <path d="M2 2L9 8L2 14V2Z" fill="#FF9933" />
        <path d="M9 2L16 8L9 14V2Z" fill="#138808" />
      </svg>
    </span>
  </span>
);

export const PaytmProductLockup: React.FC<{ suffix: "pakka" | "business" | "protect" }> = ({
  suffix,
}) => (
  <span className="inline-flex items-center gap-1 text-sm font-extrabold tracking-tight select-none">
    <span>
      <span className="text-[#002970]">Pay</span>
      <span className="text-[#00BAF2]">tm</span>
    </span>
    <span className="text-[#101828]">{suffix}</span>
  </span>
);

export const NpciUpiBadge: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <div className="inline-flex items-center gap-2 select-none">
    <span className="inline-flex items-center gap-0.5 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-extrabold italic tracking-wider text-[#4B5563]">
      <span>UPI</span>
      <svg className="h-2.5 w-3 shrink-0" viewBox="0 0 20 16" fill="none" aria-hidden="true">
        <path d="M2 2L9 8L2 14V2Z" fill="#FF9933" />
        <path d="M9 2L16 8L9 14V2Z" fill="#138808" />
      </svg>
    </span>
    {!compact && (
      <div className="text-right leading-tight">
        <div className="text-[10px] font-extrabold tracking-wider text-[#002970]">
          UNIFIED PAYMENTS INTERFACE
        </div>
        <div className="text-[9px] font-semibold text-slate-500">POWERED BY NPCI</div>
      </div>
    )}
  </div>
);
