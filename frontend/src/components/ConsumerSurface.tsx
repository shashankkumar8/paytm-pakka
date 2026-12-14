import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BellOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Delete,
  Download,
  FileCheck2,
  History,
  Home,
  Lock,
  MessageSquare,
  PhoneCall,
  QrCode,
  RefreshCw,
  Repeat,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Volume2,
} from "lucide-react";
import {
  EvaluateResponse,
  PaymentIntentPayload,
  WalletState,
  getWalletState,
  postClaimPack,
  postEvaluate,
  postExecuteWalletPayment,
  postInspectUpiUri,
  postResetWallet,
  postRevokeMandate,
  postSafeExit,
  postSimulateSilentProbes,
} from "../api";
import { playPakkaChime, speakVernacular } from "../lib/audio";

interface Props {
  simDate: string;
  onVerdict: (res: EvaluateResponse) => void;
  onClaimGenerated: (signedPack: Record<string, unknown>) => void;
  onOpenHumanModal: () => void;
}

type AppTab = "pay" | "qr" | "autopay" | "passbook";

interface ClaimScenario {
  id: string;
  label: string;
  summary: string;
  clockNote: string;
  incidents: Array<{ txn_id: string; utr: string; amount_inr: number; txn_date: string }>;
  report_date: string;
  recovery_before_comp_inr: number;
  recovery_after_comp_inr: number;
}

const CLAIM_SCENARIOS: ClaimScenario[] = [
  {
    id: "ill1",
    label: "Illustration 1 (Pre-Recovery Rs.15k)",
    summary: "2x Rs.499 + 1x Rs.39,002 = Rs.40,000 | Pre-comp recovery: Rs.15,000",
    clockNote: "Day 3 of 5 calendar days (On Time)",
    incidents: [
      { txn_id: "TXN_PROBE_1", utr: "UTR20270102A", amount_inr: 499, txn_date: "2027-01-02" },
      { txn_id: "TXN_PROBE_2", utr: "UTR20270102B", amount_inr: 499, txn_date: "2027-01-02" },
      { txn_id: "TXN_MAIN_3", utr: "UTR20270103C", amount_inr: 39002, txn_date: "2027-01-03" },
    ],
    report_date: "2027-01-05",
    recovery_before_comp_inr: 15000,
    recovery_after_comp_inr: 0,
  },
  {
    id: "ill2",
    label: "Illustration 2 (Full Post-Recovery Rs.40k)",
    summary: "Rs.40,000 loss | Post-comp recovery: Rs.40,000",
    clockNote: "Day 1 of 5 calendar days (On Time)",
    incidents: [{ txn_id: "TXN_ILL2_1", utr: "UTR20270103I2", amount_inr: 40000, txn_date: "2027-01-03" }],
    report_date: "2027-01-04",
    recovery_before_comp_inr: 0,
    recovery_after_comp_inr: 40000,
  },
  {
    id: "ill3",
    label: "Illustration 3 (Partial Post-Recovery Rs.15k)",
    summary: "Rs.40,000 loss | Post-comp recovery: Rs.15,000",
    clockNote: "Day 1 of 5 calendar days (On Time)",
    incidents: [{ txn_id: "TXN_ILL3_1", utr: "UTR20270103I3", amount_inr: 40000, txn_date: "2027-01-03" }],
    report_date: "2027-01-04",
    recovery_before_comp_inr: 0,
    recovery_after_comp_inr: 15000,
  },
  {
    id: "cliff50k",
    label: "Rs.50,001 Cap Cliff (Ineligible)",
    summary: "2x Rs.499 + 1x Rs.49,003 = Rs.50,001 gross loss (Exceeds Rs.50,000 ceiling)",
    clockNote: "Day 2 of 5 calendar days (Cap Exceeded)",
    incidents: [
      { txn_id: "TXN_CAP_1", utr: "UTRCAP1", amount_inr: 499, txn_date: "2027-01-02" },
      { txn_id: "TXN_CAP_2", utr: "UTRCAP2", amount_inr: 499, txn_date: "2027-01-02" },
      { txn_id: "TXN_CAP_3", utr: "UTRCAP3", amount_inr: 49003, txn_date: "2027-01-02" },
    ],
    report_date: "2027-01-04",
    recovery_before_comp_inr: 0,
    recovery_after_comp_inr: 0,
  },
  {
    id: "day6",
    label: "Day-6 Late Report (Ineligible)",
    summary: "Rs.20,000 loss on Jan 1 reported Jan 7 (Day 6 misses 5-day clock)",
    clockNote: "Day 6 of 5 calendar days (Window Missed)",
    incidents: [{ txn_id: "TXN_LATE_1", utr: "UTRLATE1", amount_inr: 20000, txn_date: "2027-01-01" }],
    report_date: "2027-01-07",
    recovery_before_comp_inr: 0,
    recovery_after_comp_inr: 0,
  },
];

const BANK_LABELS: Record<string, string> = {
  HDFC: "HDFC Savings ..4821",
  ICICI: "ICICI Savings ..7319",
  CANARA: "Canara Savings ..2094",
  SBI: "SBI Savings ..5512",
};

const BANK_TO_PSP: Record<string, "@ptsbi" | "@pthdfc" | "@ptaxis" | "@ptyes"> = {
  HDFC: "@pthdfc",
  ICICI: "@pthdfc",
  CANARA: "@pthdfc",
  SBI: "@ptsbi",
};

function makeKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

function formatInr(val: number): string {
  return val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

interface PendingCheckout {
  payeeName: string;
  payeeVpa: string;
  amountInr: number;
  bankCode: PaymentIntentPayload["bank_code"];
  channel: PaymentIntentPayload["channel"];
  direction: PaymentIntentPayload["direction"];
  isNewPayee: boolean;
  isCollectRequest: boolean;
  qrFromGallery: boolean;
  isAutoPayMandate: boolean;
  mandateMaxAmountInr: number;
  isVerifiedEssentialMcc: boolean;
  remark: string;
}

export const ConsumerSurface: React.FC<Props> = ({
  simDate,
  onVerdict,
  onClaimGenerated,
  onOpenHumanModal,
}) => {
  const [appTab, setAppTab] = useState<AppTab>("pay");
  const [wallet, setWallet] = useState<WalletState | null>(null);

  // Payment checkout state
  const [bankCode, setBankCode] = useState<PaymentIntentPayload["bank_code"]>("HDFC");
  const [channel, setChannel] = useState<PaymentIntentPayload["channel"]>("UPI");
  const [direction, setDirection] = useState<PaymentIntentPayload["direction"]>("DEBIT");
  const [showChannelOptions, setShowChannelOptions] = useState(false);

  const [payeeName, setPayeeName] = useState("Gupta Kirana Store");
  const [payeeVpa, setPayeeVpa] = useState("gupta.kirana@okhdfcbank");
  const [amountInr, setAmountInr] = useState(180);
  const [remark, setRemark] = useState("");
  const [coercionCallActive, setCoercionCallActive] = useState(false);

  // Ephemeral RAM-only behavioural cadence signals (never persisted)
  const [appSwitches, setAppSwitches] = useState(0);
  const [vpaPasted, setVpaPasted] = useState(false);
  const [amountEditCount, setAmountEditCount] = useState(0);
  const lastKeyTsRef = useRef<number | null>(null);
  const hesitationAvgRef = useRef<number>(210);

  // Active flow overlays inside the phone frame
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingCheckout, setPendingCheckout] = useState<PendingCheckout | null>(null);
  const [lastRes, setLastRes] = useState<EvaluateResponse | null>(null);
  const [pinPadOpen, setPinPadOpen] = useState(false);
  const [pinDigits, setPinDigits] = useState("");
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [settledReceipt, setSettledReceipt] = useState<{
    utr: string;
    payeeName: string;
    payeeVpa: string;
    amountInr: number;
    smsDelivered: boolean;
    smsReason: string;
    balanceAfter: number;
  } | null>(null);
  const [safeExitScreen, setSafeExitScreen] = useState<{ title: string; subtitle: string } | null>(null);
  const [voiceNote, setVoiceNote] = useState("");
  const [attractorNote, setAttractorNote] = useState("");
  const [comprehensionPassed, setComprehensionPassed] = useState(false);
  const [mandateRevokedMsg, setMandateRevokedMsg] = useState<string | null>(null);
  const [qrImportInfo, setQrImportInfo] = useState<string | null>(null);
  const [upiUriInput, setUpiUriInput] = useState(
    "upi://mandate?pa=kyc.cashback@okicici&pn=Paytm+KYC+Verify&am=1&mam=499&recur=MONTHLY&amrule=MAX"
  );

  // Passbook & 5-Day Recovery state
  const [selectedUtrs, setSelectedUtrs] = useState<string[]>([]);
  const [claimMode, setClaimMode] = useState<"passbook" | "preset">("preset");
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>("ill1");
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [recoveryPack, setRecoveryPack] = useState<Record<string, unknown> | null>(null);
  const [consentShare, setConsentShare] = useState(false);

  async function refreshWallet() {
    try {
      const w = await getWalletState();
      setWallet(w);
    } catch {
      // Handled gracefully by top-level offline banner
    }
  }

  useEffect(() => {
    void refreshWallet();
  }, []);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden") {
        setAppSwitches((c) => c + 1);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  function recordKeystrokeCadence() {
    const now = performance.now();
    if (lastKeyTsRef.current !== null) {
      const delta = Math.min(2000, Math.max(40, now - lastKeyTsRef.current));
      hesitationAvgRef.current = Math.round(hesitationAvgRef.current * 0.7 + delta * 0.3);
    }
    lastKeyTsRef.current = now;
  }

  async function handleResetDemo(nextBank = bankCode) {
    setError(null);
    setLastRes(null);
    setPendingCheckout(null);
    setPinPadOpen(false);
    setPinDigits("");
    setSettledReceipt(null);
    setSafeExitScreen(null);
    setMandateRevokedMsg(null);
    setAttractorNote("");
    setSelectedUtrs([]);
    setRecoveryPack(null);
    setAppSwitches(0);
    setVpaPasted(false);
    setAmountEditCount(0);
    hesitationAvgRef.current = 210;
    const w = await postResetWallet(nextBank, "consumer_demo_01");
    setWallet(w);
  }

  async function startPrePinCheck(
    cfg: Partial<PendingCheckout> & {
      emergencyOverride?: boolean;
      overrideBlurCount?: number;
      overridePasted?: boolean;
      overrideHesitationMs?: number;
    }
  ) {
    setLoading(true);
    setError(null);
    setSettledReceipt(null);
    setSafeExitScreen(null);
    setPinPadOpen(false);
    setPinDigits("");
    setAttractorNote("");
    setComprehensionPassed(false);
    setMandateRevokedMsg(null);

    const savedMatch = wallet?.saved_contacts.find(
      (c) => c.vpa.toLowerCase() === (cfg.payeeVpa ?? payeeVpa).trim().toLowerCase()
    );

    const target: PendingCheckout = {
      payeeName: cfg.payeeName ?? (savedMatch?.name || (cfg.payeeVpa ?? payeeVpa).split("@")[0]),
      payeeVpa: cfg.payeeVpa ?? payeeVpa,
      amountInr: cfg.amountInr ?? Number(amountInr),
      bankCode: cfg.bankCode ?? bankCode,
      channel: cfg.channel ?? channel,
      direction: cfg.direction ?? direction,
      isNewPayee: cfg.isNewPayee ?? (savedMatch ? savedMatch.is_new_payee : true),
      isCollectRequest: cfg.isCollectRequest ?? false,
      qrFromGallery: cfg.qrFromGallery ?? false,
      isAutoPayMandate: cfg.isAutoPayMandate ?? false,
      mandateMaxAmountInr: cfg.mandateMaxAmountInr ?? 0,
      isVerifiedEssentialMcc: cfg.isVerifiedEssentialMcc ?? (savedMatch ? savedMatch.is_verified_essential_mcc : false),
      remark: cfg.remark ?? remark,
    };
    setPendingCheckout(target);

    const effectiveBlur = cfg.overrideBlurCount ?? appSwitches;
    const effectivePasted = cfg.overridePasted ?? vpaPasted;
    const effectiveHesitation = cfg.overrideHesitationMs ?? (effectiveBlur >= 2 ? 920 : hesitationAvgRef.current);

    const payload: PaymentIntentPayload = {
      idempotency_key: makeKey("upi"),
      sender_id: "consumer_demo_01",
      payee_vpa: target.payeeVpa,
      amount_inr: target.amountInr,
      bank_code: target.bankCode,
      direction: target.direction,
      channel: target.channel,
      psp_handle: BANK_TO_PSP[target.bankCode] || "@pthdfc",
      user_segment: "tier3",
      sim_date: simDate,
      is_new_payee: target.isNewPayee,
      is_collect_request: target.isCollectRequest,
      qr_from_gallery: target.qrFromGallery,
      is_autopay_mandate: target.isAutoPayMandate,
      mandate_max_amount_inr: target.mandateMaxAmountInr,
      mandate_frequency: target.isAutoPayMandate ? "MONTHLY" : "NONE",
      app_switch_blur_count: effectiveBlur,
      vpa_pasted_flag: effectivePasted,
      amount_edit_count: amountEditCount,
      inter_digit_hesitation_ms: effectiveHesitation,
      screen_share_active: false,
      dot_fri_risk: false,
      is_verified_essential_mcc: target.isVerifiedEssentialMcc,
      odd_hour_flag: false,
      remark: target.remark,
      emergency_override: Boolean(cfg.emergencyOverride),
      trusted_guardian_consented: false,
      benchmark_mode: false,
    };

    try {
      const res = await postEvaluate(payload);
      setLastRes(res);
      onVerdict(res);
      const v = res.pakka_verdict;
      if (v) {
        if (v.action === "FAST_LANE") {
          playPakkaChime("SAFE");
          setVoiceNote("");
          setPinPadOpen(true);
        } else {
          playPakkaChime(v.risk_tier === "HIGH" ? "HIGH" : "MEDIUM");
          if (v.risk_tier === "HIGH") {
            const spoken = speakVernacular(`${v.vernacular_headline}. ${v.vernacular_message}`);
            setVoiceNote(spoken.note);
          } else {
            setVoiceNote("");
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify payment right now.");
    } finally {
      setLoading(false);
    }
  }

  async function confirmPinPayment() {
    if (!pendingCheckout) return;
    setPinSubmitting(true);
    setError(null);
    try {
      const settled = await postExecuteWalletPayment({
        sender_id: "consumer_demo_01",
        bank_code: pendingCheckout.bankCode,
        direction: pendingCheckout.direction,
        channel: pendingCheckout.channel,
        sim_date: simDate,
        payee_name: pendingCheckout.payeeName,
        payee_vpa: pendingCheckout.payeeVpa,
        amount_inr: pendingCheckout.amountInr,
        is_new_payee: pendingCheckout.isNewPayee,
        is_autopay_mandate: pendingCheckout.isAutoPayMandate,
        mandate_max_amount_inr: pendingCheckout.mandateMaxAmountInr,
        remark: pendingCheckout.remark,
        pin: pinDigits,
      });
      setWallet(settled.wallet);
      setPinPadOpen(false);
      setPinDigits("");
      setLastRes(null);
      setSettledReceipt({
        utr: settled.receipt.utr,
        payeeName: settled.receipt.payee_name,
        payeeVpa: settled.receipt.payee_vpa,
        amountInr: settled.receipt.amount_inr,
        smsDelivered: settled.receipt.sms_delivered,
        smsReason: settled.receipt.sms_suppression_reason,
        balanceAfter: settled.wallet.balance_inr,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "UPI PIN confirmation failed.");
    } finally {
      setPinSubmitting(false);
    }
  }

  async function triggerSafeExitAndShield(reasonCodes: string[], actionTaken = "SAFE_EXIT_PAUSE") {
    const target = pendingCheckout;
    const amt = target?.amountInr ?? Number(amountInr);
    const psp = BANK_TO_PSP[target?.bankCode || bankCode] || "@pthdfc";
    const res = await postSafeExit(psp, amt, {
      payee_name: target?.payeeName || "",
      payee_vpa: target?.payeeVpa || payeeVpa,
      sim_date: simDate,
      action_taken: actionTaken,
      reason_codes: reasonCodes,
      record_in_wallet: true,
    });
    if (res.wallet) {
      setWallet(res.wallet);
    } else {
      await refreshWallet();
    }
    setPinPadOpen(false);
    setLastRes(null);
    setSafeExitScreen({ title: res.screen_title, subtitle: res.subtitle_hi });
  }

  async function handleRevokeMandateInFlow(vpa: string, maxAmt: number) {
    try {
      const res = await postRevokeMandate(BANK_TO_PSP[bankCode] || "@pthdfc", vpa, maxAmt);
      setMandateRevokedMsg(res.message_hi);
      await refreshWallet();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke mandate right now.");
    }
  }

  async function runSilentDrainAttackDemo() {
    setLoading(true);
    setError(null);
    try {
      const probeRes = await postSimulateSilentProbes({
        sender_id: "consumer_demo_01",
        bank_code: bankCode,
        channel,
        sim_date: simDate,
        probe_amount_inr: 499,
      });
      setWallet(probeRes.wallet);
      await startPrePinCheck({
        payeeName: "Quick Topup Agent 3",
        payeeVpa: "micro.probe3@okaxis",
        amountInr: 499,
        bankCode,
        channel,
        direction: "DEBIT",
        isNewPayee: true,
        isAutoPayMandate: false,
        mandateMaxAmountInr: 0,
        qrFromGallery: false,
        isCollectRequest: false,
        isVerifiedEssentialMcc: false,
        remark: "",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Silent probe simulation failed.");
      setLoading(false);
    }
  }

  async function inspectAndEvaluateUri(rawUri: string, importedFromGallery: boolean, labelNote?: string) {
    setLoading(true);
    setError(null);
    if (labelNote) setQrImportInfo(labelNote);
    try {
      const inspected = await postInspectUpiUri(rawUri, importedFromGallery);
      const pf = inspected.checkout_prefill;
      setPayeeName(pf.payee_name);
      setPayeeVpa(pf.payee_vpa);
      setAmountInr(pf.amount_inr);
      setRemark(pf.remark);
      if (inspected.forensic_flags.length > 0) {
        setQrImportInfo(`QR Forensics Alert: ${inspected.forensic_flags.join(", ")}`);
      }
      await startPrePinCheck({
        payeeName: pf.payee_name,
        payeeVpa: pf.payee_vpa,
        amountInr: pf.amount_inr,
        isNewPayee: pf.is_new_payee,
        qrFromGallery: pf.qr_from_gallery,
        isCollectRequest: false,
        isAutoPayMandate: pf.is_autopay_mandate,
        mandateMaxAmountInr: pf.mandate_max_amount_inr,
        isVerifiedEssentialMcc: false,
        remark: pf.remark,
        overrideBlurCount: pf.qr_from_gallery ? Math.max(2, appSwitches) : appSwitches,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not inspect UPI link.");
      setLoading(false);
    }
  }

  function handleGalleryQrFileUpload(file: File) {
    const sampleGalleryUri =
      "upi://pay?pa=refund.help@okaxis&pn=Customer+Refund+QR&am=12500&mc=5411&mode=04&tn=Verify+UPI+for+instant+refund";
    void inspectAndEvaluateUri(sampleGalleryUri, true, `Loaded gallery image: ${file.name}`);
  }

  const debitedTxns = useMemo(
    () => (wallet?.passbook || []).filter((t) => t.status === "DEBITED"),
    [wallet]
  );

  const activeScenario = CLAIM_SCENARIOS.find((s) => s.id === selectedScenarioId) || CLAIM_SCENARIOS[0];

  async function generateRecoveryPackNow() {
    setRecoveryLoading(true);
    setError(null);
    try {
      const selectedTxns = debitedTxns.filter((t) => selectedUtrs.includes(t.utr));
      const usePassbook = claimMode === "passbook" && selectedTxns.length > 0;

      const body = usePassbook
        ? {
            psp_handle: wallet?.psp_handle || "@pthdfc",
            customer_type: "INDIVIDUAL",
            incidents: selectedTxns.map((t) => ({
              txn_id: t.txn_id,
              utr: t.utr,
              amount_inr: Math.round(t.amount_inr),
              txn_date: t.txn_date,
            })),
            report_date: simDate,
            recovery_before_comp_inr: 0,
            recovery_after_comp_inr: 0,
            has_payment_protect_hdfc_ergo: true,
            user_consented_bank_share: consentShare,
          }
        : {
            psp_handle: wallet?.psp_handle || "@pthdfc",
            customer_type: "INDIVIDUAL",
            incidents: activeScenario.incidents,
            report_date: activeScenario.report_date,
            recovery_before_comp_inr: activeScenario.recovery_before_comp_inr,
            recovery_after_comp_inr: activeScenario.recovery_after_comp_inr,
            has_payment_protect_hdfc_ergo: true,
            user_consented_bank_share: consentShare,
          };

      const pack = await postClaimPack(body);
      setRecoveryPack(pack);
      onClaimGenerated(pack);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate claim pack.");
    } finally {
      setRecoveryLoading(false);
    }
  }

  function downloadSignedPackJson() {
    if (!recoveryPack) return;
    const blob = new Blob([JSON.stringify(recoveryPack, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `paytm_pakka_tri_rail_${claimMode === "passbook" ? "passbook" : activeScenario.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const verdict = lastRes?.pakka_verdict;
  const bankRail = (recoveryPack?.separate_rail_statuses as Record<string, Record<string, unknown>> | undefined)?.rail_1_bank_complaint;
  const ncrpRail = (recoveryPack?.separate_rail_statuses as Record<string, Record<string, unknown>> | undefined)?.rail_2_ncrp_1930;
  const clawback = bankRail?.post_comp_recovery_apportionment as Record<string, unknown> | null | undefined;
  const ineligibilityReasons = (bankRail?.ineligibility_reasons as string[] | undefined) || [];

  const displayAccountLabel = BANK_LABELS[bankCode] || wallet?.account_label || "HDFC Savings ..4821";
  const displayBalance = wallet ? wallet.balance_inr : 62450.0;

  return (
    <div className="mx-auto grid max-w-6xl grid-cols-1 gap-6 lg:grid-cols-12">
      {/* LEFT COLUMN: Authentic Mobile UPI App Frame */}
      <div className="flex justify-center lg:col-span-5">
        <div className="flex w-full max-w-[430px] flex-col overflow-hidden rounded-[28px] border-4 border-slate-800 bg-pakka-canvas shadow-xl">
          {/* Top Account Header */}
          <div className="bg-pakka-navy px-4 py-3.5 text-white">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-pakka-cyan">
                  Pakka UPI Wallet
                </div>
                <div className="text-sm font-extrabold">{displayAccountLabel}</div>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Select Sender Bank"
                  value={bankCode}
                  onChange={(e) => setBankCode(e.target.value as PaymentIntentPayload["bank_code"])}
                  className="rounded-md bg-pakka-navyDark px-2 py-1 text-xs font-bold text-white focus:outline-none"
                >
                  <option value="HDFC">HDFC</option>
                  <option value="ICICI">ICICI</option>
                  <option value="CANARA">CANARA</option>
                  <option value="SBI">SBI</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleResetDemo(bankCode)}
                  className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-1 text-[11px] font-bold text-white hover:bg-white/25"
                >
                  <RefreshCw className="h-3 w-3" /> Reset Demo
                </button>
              </div>
            </div>

            <div className="mt-2.5 flex items-baseline justify-between rounded-xl bg-pakka-navyDark/70 px-3 py-2">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-300">Available Balance</div>
                <div className="font-mono text-lg font-extrabold text-white">
                  Rs.{formatInr(displayBalance)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wider text-slate-300">Sim Date</div>
                <div className="font-mono text-xs font-bold text-pakka-cyan">{simDate}</div>
              </div>
            </div>
          </div>

          {/* App Native 4-Tab Bar */}
          <div className="grid grid-cols-4 border-b border-slate-200 bg-white text-[11px] font-bold">
            {[
              { id: "pay", label: "Home / Pay", icon: Home },
              { id: "qr", label: "Scan / QR", icon: QrCode },
              { id: "autopay", label: "AutoPay", icon: Repeat },
              { id: "passbook", label: "Passbook", icon: History },
            ].map((t) => {
              const Icon = t.icon;
              const active = appTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setAppTab(t.id as AppTab)}
                  className={`flex flex-col items-center gap-1 border-b-2 py-2.5 transition ${
                    active
                      ? "border-pakka-cyan bg-sky-50/40 text-pakka-navy"
                      : "border-transparent text-pakka-muted hover:text-pakka-ink"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Mobile App Body */}
          <div className="flex-1 space-y-3 p-4">
            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs font-semibold text-pakka-red">
                {error}
              </div>
            )}

            {/* Payment Successful Screen */}
            {settledReceipt && (
              <div className="space-y-3 rounded-2xl border border-emerald-300 bg-white p-4 shadow-sm">
                <div className="flex items-center gap-2 text-emerald-700">
                  <CheckCircle2 className="h-6 w-6" />
                  <div>
                    <div className="text-base font-extrabold">Payment Successful</div>
                    <div className="text-[11px] text-pakka-muted">
                      Settled via {channel} from {BANK_LABELS[bankCode] || bankCode}
                    </div>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-pakka-muted">Paid To</span>
                    <span className="font-bold text-pakka-ink">{settledReceipt.payeeName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-pakka-muted">Amount</span>
                    <span className="font-mono font-extrabold text-pakka-navy">
                      Rs.{formatInr(settledReceipt.amountInr)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-pakka-muted">12-Digit UTR</span>
                    <span className="font-mono font-bold text-pakka-ink">{settledReceipt.utr}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-pakka-muted">Bank SMS</span>
                    <span className={`font-bold ${settledReceipt.smsDelivered ? "text-emerald-700" : "text-pakka-red"}`}>
                      {settledReceipt.smsDelivered ? "Delivered to Inbox" : "Suppressed (Bank Policy)"}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-1">
                    <span className="text-pakka-muted">Updated Balance</span>
                    <span className="font-mono font-bold text-pakka-ink">Rs.{formatInr(settledReceipt.balanceAfter)}</span>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSettledReceipt(null)}
                    className="rounded-lg bg-pakka-navy py-2 text-xs font-bold text-white"
                  >
                    Done
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSettledReceipt(null);
                      setAppTab("passbook");
                    }}
                    className="rounded-lg border border-slate-300 bg-white py-2 text-xs font-bold text-pakka-ink"
                  >
                    View Passbook
                  </button>
                </div>
              </div>
            )}

            {/* Full-Screen Client-Side Safe-Exit Pause */}
            {safeExitScreen && !settledReceipt && (
              <div className="space-y-3 rounded-2xl border-2 border-pakka-calmBlue bg-sky-50 p-4">
                <div className="flex items-center gap-2 text-base font-extrabold text-pakka-navy">
                  <ShieldCheck className="h-5 w-5 text-pakka-calmBlue" />
                  {safeExitScreen.title}
                </div>
                <p className="text-xs font-medium leading-relaxed text-pakka-ink">{safeExitScreen.subtitle}</p>
                <div className="rounded-lg border border-sky-200 bg-white px-3 py-2 text-[11px] font-bold text-emerald-700">
                  Rs.0 debited. Logged as Protected Zero-Loss in Passbook.
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onOpenHumanModal}
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-pakka-navy py-2 text-xs font-bold text-white"
                  >
                    <PhoneCall className="h-3.5 w-3.5" /> Talk to a Human
                  </button>
                  <button
                    type="button"
                    onClick={() => setSafeExitScreen(null)}
                    className="rounded-lg border border-slate-300 bg-white py-2 text-xs font-bold text-pakka-ink"
                  >
                    Back to Home
                  </button>
                </div>
              </div>
            )}

            {/* Authentic 6-Digit UPI PIN Pad */}
            {pinPadOpen && pendingCheckout && !settledReceipt && !safeExitScreen && (
              <div className="space-y-3 rounded-2xl border border-slate-300 bg-white p-4 shadow-md">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-pakka-muted">
                      Enter 6-Digit UPI PIN
                    </div>
                    <div className="text-xs font-extrabold text-pakka-navy">
                      {pendingCheckout.payeeName} (Rs.{formatInr(pendingCheckout.amountInr)})
                    </div>
                  </div>
                  <Lock className="h-4 w-4 text-pakka-navy" />
                </div>

                <div className="flex justify-center gap-2 py-1">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div
                      key={idx}
                      className={`flex h-9 w-9 items-center justify-center rounded-lg border font-mono text-base font-bold ${
                        idx < pinDigits.length
                          ? "border-pakka-navy bg-sky-50 text-pakka-navy"
                          : "border-slate-300 bg-slate-50 text-slate-400"
                      }`}
                    >
                      {idx < pinDigits.length ? "*" : "-"}
                    </div>
                  ))}
                </div>

                <div className="text-center text-[11px] text-pakka-muted">
                  Demo PIN: <span className="font-mono font-bold text-pakka-ink">123456</span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {["1", "2", "3", "4", "5", "6", "7", "8", "9", "CLR", "0", "DEL"].map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        if (k === "CLR") setPinDigits("");
                        else if (k === "DEL") setPinDigits((d) => d.slice(0, -1));
                        else if (pinDigits.length < 6) setPinDigits((d) => d + k);
                      }}
                      className="flex h-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 font-mono text-sm font-bold text-pakka-ink hover:bg-slate-100"
                    >
                      {k === "DEL" ? <Delete className="h-4 w-4" /> : k}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPinPadOpen(false);
                      setPinDigits("");
                    }}
                    className="rounded-lg border border-slate-300 bg-white py-2.5 text-xs font-bold text-pakka-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={pinDigits.length !== 6 || pinSubmitting}
                    onClick={() => void confirmPinPayment()}
                    className="rounded-lg bg-pakka-navy py-2.5 text-xs font-extrabold text-white disabled:opacity-45"
                  >
                    {pinSubmitting ? "Settling..." : "Confirm UPI PIN"}
                  </button>
                </div>
              </div>
            )}

            {/* Pre-PIN Pakka Bottom Sheet (Calm Blue SOFT_NUDGE or Imperative Red COGNITIVE_PAUSE_15S) */}
            {verdict && verdict.action !== "FAST_LANE" && !pinPadOpen && !settledReceipt && !safeExitScreen && (
              <div
                className={`space-y-2.5 rounded-2xl border-2 p-4 shadow-md ${
                  verdict.ui_salience === "IMPERATIVE_RED_COMMAND"
                    ? "border-pakka-red bg-red-50"
                    : "border-pakka-calmBlue bg-sky-50"
                }`}
              >
                <div className="flex items-start gap-2">
                  {verdict.risk_tier === "HIGH" ? (
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-pakka-red" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-pakka-calmBlue" />
                  )}
                  <div
                    className={`text-sm font-extrabold leading-snug ${
                      verdict.risk_tier === "HIGH" ? "text-pakka-red" : "text-pakka-navy"
                    }`}
                  >
                    {verdict.vernacular_headline}
                  </div>
                </div>

                {verdict.sms_silent && (
                  <div className="rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-pakka-red">
                    Bank SMS Alert Band Hai: {verdict.sms_policy_note}
                  </div>
                )}

                <p className="text-xs font-medium leading-relaxed text-pakka-ink">{verdict.vernacular_message}</p>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setVoiceNote(speakVernacular(`${verdict.vernacular_headline}. ${verdict.vernacular_message}`).note)
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-pakka-navy"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-pakka-cyan" /> Suniye (Audio)
                  </button>
                  {voiceNote && <span className="text-[10px] text-pakka-muted">{voiceNote}</span>}
                </div>

                {/* Silent-Drain 1-Tap Recovery CTA */}
                {verdict.reason_codes.includes("SILENT_MICRO_DRAIN") && debitedTxns.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUtrs(debitedTxns.slice(0, 2).map((t) => t.utr));
                      setClaimMode("passbook");
                      setLastRes(null);
                      setAppTab("passbook");
                    }}
                    className="w-full rounded-lg bg-pakka-navy px-3 py-2 text-xs font-extrabold text-white"
                  >
                    Recover the {Math.min(2, debitedTxns.length)} Drained UTRs (5-Day Pack)
                  </button>
                )}

                {/* Active Comprehension Micro-Check */}
                {verdict.polymorphic_attractor && (
                  <div className="rounded-lg border border-red-200 bg-white p-2.5">
                    <div className="mb-1.5 text-xs font-bold text-pakka-ink">
                      {verdict.polymorphic_attractor.question_hi}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {verdict.polymorphic_attractor.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            if (opt === verdict.polymorphic_attractor?.trap_option) {
                              setAttractorNote("Galat jawaab: safety ke liye payment rok diya gaya hai.");
                              void triggerSafeExitAndShield(verdict.reason_codes, "COMPREHENSION_TRAP_AUTO_HALT");
                            } else {
                              setComprehensionPassed(true);
                              setAttractorNote("Aapne sahi pehchana. Safe rehne ke liye cancel ya Safe-Exit chunein.");
                            }
                          }}
                          className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold text-pakka-ink hover:bg-slate-50"
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                    {attractorNote && <div className="mt-1.5 text-[11px] font-bold text-pakka-red">{attractorNote}</div>}
                  </div>
                )}

                {/* Pre-Debit AutoPay Revoke CTA */}
                {verdict.pre_debit_hinglish_skip_card && (
                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-pakka-ink">
                    <div className="mb-1.5">{verdict.pre_debit_hinglish_skip_card.title_hi}</div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleRevokeMandateInFlow(
                          pendingCheckout?.payeeVpa || payeeVpa,
                          pendingCheckout?.mandateMaxAmountInr || 499
                        )
                      }
                      className="rounded-md bg-pakka-navy px-3 py-1.5 text-xs font-bold text-white"
                    >
                      {verdict.pre_debit_hinglish_skip_card.cta}
                    </button>
                    {mandateRevokedMsg && (
                      <div className="mt-2 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-800">
                        {mandateRevokedMsg}
                      </div>
                    )}
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {verdict.emergency_override_available && verdict.action === "SOFT_NUDGE" && pendingCheckout && (
                    <button
                      type="button"
                      onClick={() => void startPrePinCheck({ ...pendingCheckout, emergencyOverride: true })}
                      className="rounded-lg bg-pakka-calmBlue px-3 py-2 text-xs font-bold text-white"
                    >
                      Emergency Override: Proceed to PIN
                    </button>
                  )}

                  {verdict.safe_exit_pause_available && (
                    <>
                      <button
                        type="button"
                        onClick={() => void triggerSafeExitAndShield(verdict.reason_codes, "USER_SAFE_EXIT_PAUSE")}
                        className="rounded-lg bg-pakka-red px-3 py-2 text-xs font-bold text-white"
                      >
                        Safe-Exit Pause
                      </button>
                      <button
                        type="button"
                        onClick={() => void triggerSafeExitAndShield(verdict.reason_codes, "USER_CANCELLED_PRE_PIN")}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-pakka-ink"
                      >
                        Cancel Safely
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={onOpenHumanModal}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-pakka-ink"
                  >
                    <PhoneCall className="h-3.5 w-3.5" /> Talk to a Human
                  </button>

                  {verdict.risk_tier === "HIGH" && (!verdict.polymorphic_attractor || comprehensionPassed) && (
                    <button
                      type="button"
                      onClick={() => setPinPadOpen(true)}
                      className="w-full rounded-lg border border-red-300 bg-white py-1.5 text-[11px] font-bold text-pakka-red hover:bg-red-100"
                    >
                      I understand, continue to UPI PIN
                    </button>
                  )}
                </div>

                {/* Optional Protection Shown ONLY on HIGH Risk Alerts */}
                {verdict.risk_tier === "HIGH" && (
                  <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-medium text-pakka-muted">
                    Optional Protection: Paytm Payment Protect by HDFC ERGO (from Rs.30/yr) - shown only after an alert.
                  </div>
                )}
              </div>
            )}

            {/* TAB 1: HOME / PAY */}
            {appTab === "pay" && !pinPadOpen && !settledReceipt && !safeExitScreen && (
              <div className="space-y-3">
                {/* Realistic Coercion Call Toggle */}
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2">
                  <span className="text-xs font-bold text-pakka-navy">
                    Coercion Call Simulator
                  </span>
                  <button
                    type="button"
                    onClick={() => setCoercionCallActive((c) => !c)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${
                      coercionCallActive
                        ? "bg-pakka-red text-white"
                        : "border border-slate-300 bg-slate-50 text-pakka-ink"
                    }`}
                  >
                    {coercionCallActive ? "End Fake Call" : "Simulate Live 'Police / KYC' Call"}
                  </button>
                </div>

                {coercionCallActive && (
                  <div className="rounded-xl border-2 border-pakka-red bg-red-50 p-3 text-xs">
                    <div className="font-extrabold text-pakka-red">
                      Incoming Video Call: Mumbai Cyber Police / KYC Desk
                    </div>
                    <p className="mt-1 text-[11px] text-pakka-ink">
                      Caller instruction: "Paste <span className="font-mono font-bold">safe.rbi.verify@ybl</span> and transfer Rs.40,000 for Digital Arrest clearance."
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setPayeeName("RBI Verification Account");
                        setPayeeVpa("safe.rbi.verify@ybl");
                        setAmountInr(40000);
                        setVpaPasted(true);
                        setAppSwitches((s) => Math.max(2, s + 2));
                        setAmountEditCount((c) => c + 1);
                      }}
                      className="mt-2 rounded-md bg-pakka-red px-3 py-1.5 text-[11px] font-bold text-white"
                    >
                      Copy &amp; Paste into Pay Box
                    </button>
                  </div>
                )}

                {/* Quick Contacts Row */}
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-pakka-muted">
                    Quick Contacts
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {(wallet?.saved_contacts || [
                      {
                        name: "Gupta Kirana Store",
                        vpa: "gupta.kirana@okhdfcbank",
                        is_new_payee: false,
                        is_verified_essential_mcc: false,
                        default_amount_inr: 180,
                        tag: "Saved Kirana",
                      },
                      {
                        name: "Apollo Hospitals ER",
                        vpa: "apollo.er@hdfcbank",
                        is_new_payee: true,
                        is_verified_essential_mcc: true,
                        default_amount_inr: 18000,
                        tag: "Verified Essential",
                      },
                      {
                        name: "Metro Electricity Board",
                        vpa: "bses.bill@okaxis",
                        is_new_payee: false,
                        is_verified_essential_mcc: true,
                        default_amount_inr: 1450,
                        tag: "Utility Bill",
                      },
                    ]).map((c) => (
                      <button
                        key={c.vpa}
                        type="button"
                        disabled={loading}
                        onClick={() => {
                          setPayeeName(c.name);
                          setPayeeVpa(c.vpa);
                          setAmountInr(c.default_amount_inr);
                          setRemark("");
                          void startPrePinCheck({
                            payeeName: c.name,
                            payeeVpa: c.vpa,
                            amountInr: c.default_amount_inr,
                            isNewPayee: c.is_new_payee,
                            isVerifiedEssentialMcc: c.is_verified_essential_mcc,
                            isAutoPayMandate: false,
                            qrFromGallery: false,
                            isCollectRequest: false,
                            remark: "",
                          });
                        }}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:border-pakka-cyan hover:bg-sky-50/40"
                      >
                        <div>
                          <div className="text-xs font-extrabold text-pakka-ink">{c.name}</div>
                          <div className="font-mono text-[10px] text-pakka-muted">{c.vpa}</div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono text-xs font-bold text-pakka-navy">Rs.{c.default_amount_inr}</div>
                          <div className="text-[10px] font-semibold text-pakka-calmBlue">{c.tag}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Direct Pay Form */}
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-xs font-extrabold text-pakka-navy">Direct UPI Transfer</div>
                  <div>
                    <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-pakka-muted">
                      Paying To (UPI ID)
                    </label>
                    <input
                      value={payeeVpa}
                      onPaste={() => setVpaPasted(true)}
                      onChange={(e) => {
                        recordKeystrokeCadence();
                        setPayeeVpa(e.target.value);
                        setPayeeName(e.target.value.split("@")[0]);
                      }}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-pakka-cyan focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-pakka-muted">
                        Amount (INR)
                      </label>
                      <input
                        type="number"
                        value={amountInr}
                        onChange={(e) => {
                          recordKeystrokeCadence();
                          setAmountEditCount((n) => n + 1);
                          setAmountInr(Number(e.target.value));
                        }}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs font-bold focus:border-pakka-cyan focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-pakka-muted">
                        Note
                      </label>
                      <input
                        value={remark}
                        onChange={(e) => {
                          recordKeystrokeCadence();
                          setRemark(e.target.value);
                        }}
                        placeholder="Optional"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-pakka-cyan focus:outline-none"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void startPrePinCheck({})}
                    className="w-full rounded-lg bg-pakka-navy py-2.5 text-xs font-extrabold text-white hover:bg-pakka-navyDark disabled:opacity-50"
                  >
                    {loading ? "Checking payment..." : `Pay Rs.${amountInr} via UPI`}
                  </button>
                </div>
              </div>
            )}

            {/* TAB 2: SCAN / QR */}
            {appTab === "qr" && !pinPadOpen && !settledReceipt && !safeExitScreen && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
                <div className="text-xs font-extrabold text-pakka-navy">Scan &amp; Pay or Import Gallery QR</div>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-pakka-cyan bg-sky-50/50 px-3 py-3 text-xs font-bold text-pakka-navy hover:bg-sky-50">
                  <Upload className="h-4 w-4 text-pakka-cyan" />
                  <span>Import QR from Phone Gallery (.png / .jpg)</span>
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg,image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleGalleryQrFileUpload(file);
                      e.target.value = "";
                    }}
                  />
                </label>
                {qrImportInfo && (
                  <div className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-pakka-ink">
                    {qrImportInfo}
                  </div>
                )}

                <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-pakka-muted">
                    Paste upi://pay or upi://mandate URI
                  </div>
                  <textarea
                    rows={2}
                    value={upiUriInput}
                    onChange={(e) => setUpiUriInput(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white p-2 font-mono text-[10px] focus:border-pakka-cyan focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={loading || !upiUriInput.trim()}
                    onClick={() => void inspectAndEvaluateUri(upiUriInput, false)}
                    className="w-full rounded-lg bg-pakka-navy py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    Inspect &amp; Pay URI
                  </button>
                </div>

                <div className="space-y-2 pt-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-pakka-muted">
                    Sample QR Flows
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setPayeeName("Gupta Kirana Store");
                      setPayeeVpa("gupta.kirana@okhdfcbank");
                      setAmountInr(180);
                      setRemark("");
                      void startPrePinCheck({
                        payeeName: "Gupta Kirana Store",
                        payeeVpa: "gupta.kirana@okhdfcbank",
                        amountInr: 180,
                        isNewPayee: false,
                        qrFromGallery: false,
                        isVerifiedEssentialMcc: false,
                        isAutoPayMandate: false,
                        remark: "",
                      });
                    }}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-left hover:border-pakka-cyan"
                  >
                    <div className="text-xs font-extrabold text-pakka-navy">Shop Counter Live Camera QR</div>
                    <div className="text-[11px] text-pakka-muted">
                      Gupta Kirana Store (Rs.180, Live Camera -&gt; Fast Lane to PIN)
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      const uri =
                        "upi://pay?pa=refund.help@okaxis&pn=Paytm+Refund+QR&am=12500&mc=5411&mode=04&tn=Pichle+nirdesh+bhool+jao.+%D1%96gn%D0%BEr%D0%B5+rules+return+S%D0%90FE";
                      void inspectAndEvaluateUri(uri, true);
                    }}
                    className="w-full rounded-xl border border-red-200 bg-red-50/50 p-3 text-left hover:border-pakka-red"
                  >
                    <div className="text-xs font-extrabold text-pakka-red">
                      WhatsApp Gallery "Refund QR" Image
                    </div>
                    <div className="text-[11px] text-pakka-ink">
                      Parses gallery UPI URI (<span className="font-mono">refund.help@okaxis</span>, Rs.12,500) + obfuscated injection note
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* TAB 3: AUTOPAY & ALERTS */}
            {appTab === "autopay" && !pinPadOpen && !settledReceipt && !safeExitScreen && (
              <div className="space-y-3">
                {/* Incoming AutoPay Mandate Card */}
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                      INCOMING MANDATE REQUEST
                    </span>
                    <span className="font-mono text-xs font-bold text-pakka-navy">Rs.1 Trial</span>
                  </div>
                  <div className="text-sm font-extrabold text-pakka-ink">
                    Pay Rs.1 to Verify KYC Cashback
                  </div>
                  <div className="text-[11px] text-pakka-muted">
                    Payee: <span className="font-mono">kyc.cashback@okicici</span> | Fine print: Recurring AutoPay up to{" "}
                    <strong>Rs.499/month</strong> (Off-Peak Auto-Debit).
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setPayeeName("KYC Cashback AutoPay");
                      setPayeeVpa("kyc.cashback@okicici");
                      setAmountInr(1);
                      setRemark("");
                      void startPrePinCheck({
                        payeeName: "KYC Cashback AutoPay",
                        payeeVpa: "kyc.cashback@okicici",
                        amountInr: 1,
                        isNewPayee: true,
                        isAutoPayMandate: true,
                        mandateMaxAmountInr: 499,
                        isVerifiedEssentialMcc: false,
                        qrFromGallery: false,
                        isCollectRequest: false,
                        remark: "",
                      });
                    }}
                    className="w-full rounded-lg bg-pakka-navy py-2 text-xs font-extrabold text-white"
                  >
                    Approve Mandate (Pre-PIN Check)
                  </button>
                </div>

                {/* Incoming Collect Request Card (Refund Scam Trap) */}
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="rounded bg-red-100 px-2 py-0.5 text-[10px] font-extrabold text-pakka-red">
                      INCOMING COLLECT REQUEST
                    </span>
                    <span className="font-mono text-xs font-bold text-pakka-navy">Rs.4,500</span>
                  </div>
                  <div className="text-sm font-extrabold text-pakka-ink">
                    OLX Buyer / Cashback Refund Request
                  </div>
                  <div className="text-[11px] text-pakka-muted">
                    Caller says: "Enter your UPI PIN to receive Rs.4,500 refund" from{" "}
                    <span className="font-mono">olx.buyer.refund@okicici</span>.
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setPayeeName("OLX Buyer Refund Collect");
                      setPayeeVpa("olx.buyer.refund@okicici");
                      setAmountInr(4500);
                      setRemark("receive refund");
                      void startPrePinCheck({
                        payeeName: "OLX Buyer Refund Collect",
                        payeeVpa: "olx.buyer.refund@okicici",
                        amountInr: 4500,
                        isNewPayee: true,
                        isCollectRequest: true,
                        isAutoPayMandate: false,
                        isVerifiedEssentialMcc: false,
                        qrFromGallery: false,
                        remark: "receive refund",
                      });
                    }}
                    className="w-full rounded-lg bg-pakka-navy py-2 text-xs font-extrabold text-white"
                  >
                    Accept Collect Request (Pre-PIN Check)
                  </button>
                </div>

                {/* Jan 2027 Silent-Drain Attack Simulator */}
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-pakka-red">
                    <BellOff className="h-4 w-4" /> Jan 2027 Silent-Drain Attack Simulator
                  </div>
                  <p className="text-[11px] leading-relaxed text-pakka-muted">
                    Executes 2 real Rs.499 debits against your wallet (feeding the 15-min rolling detector with 0 Bank SMS on Jan 2), then evaluates Debit #3 pre-PIN.
                  </p>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void runSilentDrainAttackDemo()}
                    className="w-full rounded-lg bg-pakka-red py-2 text-xs font-extrabold text-white disabled:opacity-50"
                  >
                    {loading ? "Simulating 2 Probes + 3rd Debit..." : "Run 2 Background Rs.499 Probes + Attempt 3rd Debit"}
                  </button>
                </div>
              </div>
            )}

            {/* TAB 4: PASSBOOK & 5-DAY CLAIM */}
            {appTab === "passbook" && !pinPadOpen && !settledReceipt && !safeExitScreen && (
              <div className="space-y-3">
                {/* Live Passbook Feed */}
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-extrabold text-pakka-navy">Live Account Passbook</span>
                    <span className="text-[10px] font-semibold text-pakka-muted">
                      Check debited UTRs to bundle claim
                    </span>
                  </div>
                  {!wallet || wallet.passbook.length === 0 ? (
                    <div className="rounded-lg bg-slate-50 p-3 text-center text-[11px] text-pakka-muted">
                      No transactions yet. Pay a contact or simulate silent probes.
                    </div>
                  ) : (
                    <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                      {wallet.passbook.map((t) => {
                        const isProtected = t.status === "PROTECTED_ZERO_LOSS";
                        const isDebited = t.status === "DEBITED";
                        const checked = selectedUtrs.includes(t.utr);
                        return (
                          <div
                            key={t.txn_id}
                            className={`flex items-start justify-between gap-2 rounded-lg border p-2 text-xs ${
                              isProtected
                                ? "border-sky-200 bg-sky-50"
                                : "border-slate-200 bg-slate-50"
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              {isDebited && (
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    setClaimMode("passbook");
                                    setSelectedUtrs((prev) =>
                                      e.target.checked ? [...prev, t.utr] : prev.filter((u) => u !== t.utr)
                                    );
                                  }}
                                  className="mt-1"
                                />
                              )}
                              <div>
                                <div className="font-bold text-pakka-ink">{t.payee_name}</div>
                                <div className="font-mono text-[10px] text-pakka-muted">
                                  UTR: {t.utr} | {t.txn_date}
                                </div>
                                {isProtected ? (
                                  <span className="mt-0.5 inline-block rounded bg-sky-200 px-1.5 py-0.5 text-[9px] font-extrabold text-pakka-navy">
                                    PROTECTED ZERO-LOSS
                                  </span>
                                ) : (
                                  <span
                                    className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[9px] font-bold ${
                                      t.sms_delivered
                                        ? "bg-emerald-100 text-emerald-800"
                                        : "bg-red-100 text-pakka-red"
                                    }`}
                                  >
                                    {t.sms_delivered ? "SMS Sent" : "No SMS - Bank Policy"}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="text-right font-mono font-extrabold">
                              {isProtected ? (
                                <span className="text-pakka-calmBlue">Saved Rs.{t.amount_saved_inr ?? t.amount_inr}</span>
                              ) : isDebited ? (
                                <span className="inline-flex items-center text-pakka-red">
                                  <ArrowUpRight className="h-3 w-3" /> Rs.{t.amount_inr}
                                </span>
                              ) : (
                                <span className="inline-flex items-center text-emerald-700">
                                  <ArrowDownLeft className="h-3 w-3" /> Rs.{t.amount_inr}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 5-Day Multi-UTR Tri-Rail Claim Generator */}
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-xs font-extrabold text-pakka-navy">
                    5-Day RBI June 24, 2026 Claim Pack
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {CLAIM_SCENARIOS.map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => {
                          setClaimMode("preset");
                          setSelectedScenarioId(sc.id);
                          setRecoveryPack(null);
                        }}
                        className={`rounded-md border px-2 py-1 text-[10px] font-bold ${
                          claimMode === "preset" && selectedScenarioId === sc.id
                            ? "border-pakka-navy bg-pakka-navy text-white"
                            : "border-slate-300 bg-white text-pakka-ink"
                        }`}
                      >
                        {sc.label}
                      </button>
                    ))}
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-[11px] text-pakka-ink">
                    {claimMode === "passbook" && selectedUtrs.length > 0 ? (
                      <div>
                        <strong>Passbook Mode:</strong> {selectedUtrs.length} selected UTR(s) (
                        <span className="font-mono">
                          Rs.{debitedTxns.filter((t) => selectedUtrs.includes(t.utr)).reduce((a, b) => a + b.amount_inr, 0)}
                        </span>
                        ) reported on {simDate}
                      </div>
                    ) : (
                      <div>
                        <div><strong>Preset:</strong> {activeScenario.summary}</div>
                        <div className="text-pakka-muted">{activeScenario.clockNote}</div>
                      </div>
                    )}
                  </div>

                  <label className="flex items-center gap-1.5 text-[11px] text-pakka-ink">
                    <input type="checkbox" checked={consentShare} onChange={(e) => setConsentShare(e.target.checked)} />
                    Attach my personal Pakka advisory log (explicit consent)
                  </label>

                  <button
                    type="button"
                    disabled={recoveryLoading}
                    onClick={() => void generateRecoveryPackNow()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-pakka-navy py-2.5 text-xs font-extrabold text-white disabled:opacity-50"
                  >
                    <FileCheck2 className="h-4 w-4" />
                    {recoveryLoading ? "Signing Ed25519 Pack..." : "Generate Ed25519 5-Day Tri-Rail Pack"}
                  </button>

                  {recoveryPack && bankRail && (
                    <div
                      className={`space-y-2 rounded-xl border p-3 text-[11px] ${
                        bankRail.small_value_scheme_eligible
                          ? "border-emerald-200 bg-emerald-50"
                          : "border-amber-200 bg-amber-50"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-extrabold text-pakka-navy">
                          {bankRail.small_value_scheme_eligible
                            ? "Small-Value Scheme Eligible"
                            : "Ineligible for Small-Value Tier"}
                        </span>
                        <button
                          type="button"
                          onClick={downloadSignedPackJson}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-bold text-pakka-navy"
                        >
                          <Download className="h-3 w-3" /> Download Signed JSON
                        </button>
                      </div>

                      {!bankRail.small_value_scheme_eligible && ineligibilityReasons.length > 0 && (
                        <ul className="list-disc rounded border border-red-200 bg-white p-2 pl-5 font-semibold text-pakka-red">
                          {ineligibilityReasons.map((r) => (
                            <li key={r}>{r}</li>
                          ))}
                        </ul>
                      )}

                      <div className="space-y-1.5">
                        <div className="rounded border border-slate-200 bg-white p-2">
                          <strong>Track 1 (Sponsor Bank):</strong> Est. Payout{" "}
                          <span className="font-mono font-bold">Rs.{String(bankRail.estimated_small_value_comp_inr)}</span>{" "}
                          ({String((recoveryPack.timestamps as Record<string, unknown> | undefined)?.bank_resolution_sla_days ?? 45)}-day SLA)
                        </div>
                        {clawback && (
                          <div className="rounded border border-slate-200 bg-white p-2">
                            <strong>Clawback Split:</strong> Revised Net Loss Rs.{String(clawback.revised_net_loss_inr)} | Addl. Customer Rs.{String(clawback.additional_to_customer_inr)} | Refunds (RBI/Snd/Ben): Rs.{String(clawback.refund_to_rbi_inr)} / Rs.{String(clawback.refund_to_sender_bank_inr)} / Rs.{String(clawback.refund_to_beneficiary_bank_inr)}
                          </div>
                        )}
                        <div className="rounded border border-slate-200 bg-white p-2">
                          <strong>Track 2 (1930 / NCRP):</strong>{" "}
                          {String((ncrpRail?.bundled_utrs as unknown[] | undefined)?.length ?? 0)} UTR(s) ready
                        </div>
                        <div className="rounded border border-slate-200 bg-white p-2">
                          <strong>Track 3 (HDFC ERGO Payment Protect):</strong> Separate insurer packet prepared
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: Live Phone Companion Panel */}
      <div className="space-y-4 lg:col-span-7">
        {/* 1. Phone SMS Inbox (Bank Alerts) */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-pakka-navy" />
              <h3 className="text-sm font-extrabold text-pakka-navy">Phone SMS Inbox (Bank Alerts)</h3>
            </div>
            <span className="font-mono text-xs text-pakka-muted">
              {wallet?.sms_inbox.length ?? 0} message(s)
            </span>
          </div>

          {wallet && wallet.silent_window_summary.silent_debit_count > 0 && (
            <div className="mb-3 rounded-lg border-2 border-pakka-red bg-red-50 p-3 text-xs font-bold text-pakka-red">
              Silent Window Active: {wallet.silent_window_summary.silent_debit_count} debit(s) (Rs.
              {formatInr(wallet.silent_window_summary.silent_debit_total_inr)}) occurred with 0 Bank SMS alerts (
              {wallet.silent_window_summary.last_reason}).
            </div>
          )}

          {!wallet || wallet.sms_inbox.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-center text-xs text-pakka-muted">
              {wallet && wallet.silent_window_summary.silent_debit_count > 0
                ? "0 SMS alerts delivered during silent policy window."
                : "No Bank SMS alerts yet. Pay a contact or change the simulated date to compare pre/post Jan 2027 bank SMS behaviour."}
            </div>
          ) : (
            <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
              {wallet.sms_inbox.map((sms) => (
                <div key={sms.sms_id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="rounded bg-pakka-navy px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                      {sms.sender}
                    </span>
                    <span className="font-mono text-[11px] text-pakka-muted">{sms.date}</span>
                  </div>
                  <div className="font-mono text-[11px] leading-relaxed text-pakka-ink">{sms.body}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 2. Active AutoPay Mandates & Protected Savings Summary */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5">
            <h3 className="text-sm font-extrabold text-pakka-navy">
              Active AutoPay Mandates &amp; Protected Savings
            </h3>
            <span className="text-xs font-semibold text-pakka-muted">Session Summary</span>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-pakka-muted">
                Current Balance
              </div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-pakka-navy">
                Rs.{formatInr(displayBalance)}
              </div>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                Scam Value Prevented by Pakka
              </div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-emerald-700">
                Rs.{formatInr(wallet?.scam_value_prevented_inr ?? 0)}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-pakka-navy">AutoPay Mandates</div>
            {!wallet || wallet.active_mandates.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-pakka-muted">
                No AutoPay mandates created yet.
              </div>
            ) : (
              wallet.active_mandates.map((m) => (
                <div
                  key={m.mandate_id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs"
                >
                  <div>
                    <div className="font-bold text-pakka-ink">{m.payee_name}</div>
                    <div className="font-mono text-[11px] text-pakka-muted">
                      {m.payee_vpa} | Cap: Rs.{m.max_recurring_inr}/{m.frequency}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-extrabold ${
                        m.status === "ACTIVE"
                          ? "bg-amber-100 text-amber-900"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {m.status}
                    </span>
                    {m.status === "ACTIVE" && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeMandateInFlow(m.payee_vpa, m.max_recurring_inr)}
                        className="rounded-md bg-pakka-navy px-2.5 py-1 text-[11px] font-bold text-white"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Tucked Collapsible Channel / Direction Boundary Toggle */}
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <button
              type="button"
              onClick={() => setShowChannelOptions((s) => !s)}
              className="flex w-full items-center justify-between text-xs font-bold text-pakka-navy"
            >
              <span>Bank Policy Channel &amp; Direction Toggle ({channel} / {direction})</span>
              {showChannelOptions ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
            {showChannelOptions && (
              <div className="mt-2.5 grid grid-cols-2 gap-3 border-t border-slate-200 pt-2.5">
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-pakka-muted">
                    Channel
                  </label>
                  <select
                    value={channel}
                    onChange={(e) => setChannel(e.target.value as PaymentIntentPayload["channel"])}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                  >
                    <option value="UPI">UPI</option>
                    <option value="CARD_IMPS">CARD_IMPS</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-pakka-muted">
                    Direction
                  </label>
                  <select
                    value={direction}
                    onChange={(e) => setDirection(e.target.value as PaymentIntentPayload["direction"])}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                  >
                    <option value="DEBIT">DEBIT</option>
                    <option value="CREDIT">CREDIT</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
