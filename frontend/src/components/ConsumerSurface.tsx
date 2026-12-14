import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Delete,
  Download,
  Eye,
  EyeOff,
  FileText,
  Flame,
  History,
  Landmark,
  Lock,
  PhoneCall,
  QrCode,
  Repeat,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Store,
  Tv,
  Upload,
  Users,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import { PaytmProductLockup, NpciUpiBadge } from "./PaytmBrandLogo";
import {
  EvaluateResponse,
  HoldLease,
  PaymentIntentPayload,
  WalletState,
  getPendingCosign,
  postClaimPack,
  postCreateCosignRequest,
  postEvaluate,
  postExecuteWalletPayment,
  postInspectUpiUri,
  postLegalDossierPdf,
  postRecallHold,
  postReleaseHoldNow,
  postReserveHoldPayment,
  postRevokeMandate,
  postSafeExit,
  postSetPanicSwitch,
  postVerifyMerchantScreenshot,
} from "../api";
import { playPakkaChime, playSuccessChime, speakVernacular } from "../lib/audio";
import { useCoercionTelemetry } from "../lib/coercionTelemetry";
import { decodeQrFromFile, scanQrFromVideoFrame } from "../lib/qrDecode";

export type ConsumerTab = "pay" | "qr" | "autopay" | "passbook";

export interface SandboxInjectionPayload {
  type: "coercion" | "silent_probes_ready";
  nonce: number;
  amount?: number;
  payeeVpa?: string;
  payeeName?: string;
  vpaPasted?: boolean;
  appSwitches?: number;
  verdictRes?: EvaluateResponse;
}

interface Props {
  mode: "consumer" | "business";
  activeTab: ConsumerTab;
  onTabChange: (tab: ConsumerTab) => void;
  onSwitchToBusiness: () => void;
  onOpenFamilySetup: () => void;
  onOpenPrivacyVault: () => void;
  onOpenHumanModal: () => void;
  simDate: string;
  bankCode: PaymentIntentPayload["bank_code"];
  onBankCodeChange: (b: PaymentIntentPayload["bank_code"]) => void;
  channel: PaymentIntentPayload["channel"];
  direction: PaymentIntentPayload["direction"];
  wallet: WalletState | null;
  onWalletUpdated: (w: WalletState) => void;
  onVerdict: (res: EvaluateResponse) => void;
  onClaimGenerated: (signedPack: Record<string, unknown>) => void;
  sandboxSignal: SandboxInjectionPayload | null;
  seniorEase?: boolean;
  pakkaShieldEnabled?: boolean;
  billCategory?: string | null;
  onSelectBillCategory?: (cat: string | null) => void;
}

interface ClaimScenario {
  id: string;
  label: string;
  summary: string;
  incidents: Array<{ txn_id: string; utr: string; amount_inr: number; txn_date: string }>;
  report_date: string;
  recovery_before_comp_inr: number;
  recovery_after_comp_inr: number;
}

const CLAIM_SCENARIOS: ClaimScenario[] = [
  {
    id: "ill1",
    label: "Illustration 1 (Pre-Recovery Rs.15k)",
    summary: "Rs.40,000 loss, Pre-comp recovery Rs.15,000, Day 3",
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
    summary: "Rs.40,000 loss, Post-comp recovery Rs.40,000, Day 1",
    incidents: [{ txn_id: "TXN_ILL2_1", utr: "UTR20270103I2", amount_inr: 40000, txn_date: "2027-01-03" }],
    report_date: "2027-01-04",
    recovery_before_comp_inr: 0,
    recovery_after_comp_inr: 40000,
  },
  {
    id: "ill3",
    label: "Illustration 3 (Partial Post-Recovery Rs.15k)",
    summary: "Rs.40,000 loss, Post-comp recovery Rs.15,000, Day 1",
    incidents: [{ txn_id: "TXN_ILL3_1", utr: "UTR20270103I3", amount_inr: 40000, txn_date: "2027-01-03" }],
    report_date: "2027-01-04",
    recovery_before_comp_inr: 0,
    recovery_after_comp_inr: 15000,
  },
  {
    id: "cliff50k",
    label: "Rs.50,001 Cap Cliff (Ineligible)",
    summary: "Rs.50,001 gross loss exceeds Rs.50,000 scheme ceiling",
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
    summary: "Jan 1 loss reported Jan 7 misses 5-calendar-day clock",
    incidents: [{ txn_id: "TXN_LATE_1", utr: "UTRLATE1", amount_inr: 20000, txn_date: "2027-01-01" }],
    report_date: "2027-01-07",
    recovery_before_comp_inr: 0,
    recovery_after_comp_inr: 0,
  },
];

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
  return val.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

interface PendingCheckout {
  payeeName: string;
  bankingName: string;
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

type CheckoutPhase =
  | "idle"
  | "amount_confirm"
  | "pakka_guard"
  | "upi_pin"
  | "processing"
  | "success"
  | "hold_active";

export const ConsumerSurface: React.FC<Props> = ({
  mode,
  activeTab,
  onTabChange,
  onSwitchToBusiness,
  onOpenFamilySetup,
  onOpenPrivacyVault,
  onOpenHumanModal,
  simDate,
  bankCode,
  onBankCodeChange,
  channel,
  direction,
  wallet,
  onWalletUpdated,
  onVerdict,
  onClaimGenerated,
  sandboxSignal,
  seniorEase = false,
  pakkaShieldEnabled = true,
  billCategory = null,
  onSelectBillCategory,
}) => {
  // Consumer checkout fields
  const [transferSubMode, setTransferSubMode] = useState<"mobile" | "vpa">("mobile");
  const [billPlanType, setBillPlanType] = useState<"Prepaid" | "Postpaid">("Prepaid");
  const [billNumber, setBillNumber] = useState("9810001122");
  const [billOperator, setBillOperator] = useState("Jio / BSES");
  const [billAmountInr, setBillAmountInr] = useState(299);
  const [recipientQuery, setRecipientQuery] = useState("gupta.kirana@okhdfcbank");
  const [payeeName, setPayeeName] = useState("Gupta Kirana Store");
  const [payeeVpa, setPayeeVpa] = useState("gupta.kirana@okhdfcbank");
  const [amountInr, setAmountInr] = useState(180);
  const [remark, setRemark] = useState("");

  // Ephemeral RAM-only behavioural coercion telemetry
  const {
    setAppSwitchCount,
    recordKeystroke,
    recordPaste,
    recordAmountEdit,
    computeSnapshot,
    setVpaPastedFlag,
  } = useCoercionTelemetry();

  // QR Scan / URI state
  const [upiUriInput, setUpiUriInput] = useState("");
  const [decodedQrNote, setDecodedQrNote] = useState<string | null>(null);
  const [decodedPrefill, setDecodedPrefill] = useState<{
    payeeName: string;
    payeeVpa: string;
    amountInr: number;
    mandateMaxAmountInr: number;
    isAutoPayMandate: boolean;
    qrFromGallery: boolean;
    isNewPayee: boolean;
    remark: string;
    flags: string[];
  } | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Pre-PIN modal + Native 6-step Checkout state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkoutPhase, setCheckoutPhase] = useState<CheckoutPhase>("idle");
  const [pinIntentMode, setPinIntentMode] = useState<"INSTANT" | "HOLD_TO_SETTLE">("INSTANT");
  const [activeHoldLease, setActiveHoldLease] = useState<HoldLease | null>(null);
  const [pendingCheckout, setPendingCheckout] = useState<PendingCheckout | null>(null);
  const [lastRes, setLastRes] = useState<EvaluateResponse | null>(null);
  const [pinDigits, setPinDigits] = useState("");
  const [showPinDigits, setShowPinDigits] = useState(false);
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [settledReceipt, setSettledReceipt] = useState<{
    utr: string;
    payeeName: string;
    bankingName: string;
    payeeVpa: string;
    amountInr: number;
    smsDelivered: boolean;
    balanceAfter: number;
    timestampLabel: string;
  } | null>(null);
  const [safeExitScreen, setSafeExitScreen] = useState<{ title: string; subtitle: string } | null>(null);
  const [voiceNote, setVoiceNote] = useState("");
  const [attractorNote, setAttractorNote] = useState("");
  const [comprehensionPassed, setComprehensionPassed] = useState(false);
  const [showWhyStopped, setShowWhyStopped] = useState(false);
  const [mandateRevokedMsg, setMandateRevokedMsg] = useState<string | null>(null);
  const [cosignStatus, setCosignStatus] = useState<string | null>(null);
  const [cosignRequestId, setCosignRequestId] = useState<string | null>(null);

  // Passbook & Legal Dossier state
  const [selectedUtrs, setSelectedUtrs] = useState<string[]>([]);
  const [claimMode, setClaimMode] = useState<"passbook" | "preset">("preset");
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>("ill1");
  const [consentShare, setConsentShare] = useState(false);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [recoveryPack, setRecoveryPack] = useState<Record<string, unknown> | null>(null);

  // Paytm for Business (Din Pakka Karo) state
  const [bizUtr, setBizUtr] = useState("70270102001");
  const [bizAmount, setBizAmount] = useState(499);
  const [bizFile, setBizFile] = useState<File | null>(null);
  const [bizLoading, setBizLoading] = useState(false);
  const [bizResult, setBizResult] = useState<Record<string, unknown> | null>(null);

  // Sync active hold lease with 1s wallet polling
  useEffect(() => {
    if (!activeHoldLease || !wallet?.all_holds) return;
    const updated = wallet.all_holds.find((h) => h.lease_id === activeHoldLease.lease_id);
    if (updated) {
      setActiveHoldLease(updated);
    }
  }, [wallet, activeHoldLease?.lease_id]);

  // Stop webcam on unmount or tab switch
  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Handle presenter drawer signal injections quietly without chrome on main canvas
  useEffect(() => {
    if (!sandboxSignal) return;
    if (sandboxSignal.type === "coercion") {
      setPayeeName(sandboxSignal.payeeName || "Cyber Desk Verification");
      setPayeeVpa(sandboxSignal.payeeVpa || "kyc.arrest.desk@okicici");
      setRecipientQuery(sandboxSignal.payeeVpa || "kyc.arrest.desk@okicici");
      setAmountInr(sandboxSignal.amount || 35000);
      setVpaPastedFlag(true);
      setAppSwitchCount((s) => Math.max(2, s + 2));
      onTabChange("pay");
    } else if (sandboxSignal.type === "silent_probes_ready" && sandboxSignal.verdictRes) {
      const v = sandboxSignal.verdictRes.pakka_verdict;
      setPendingCheckout({
        payeeName: sandboxSignal.payeeName || "Unknown Utility Collect",
        bankingName: "UNKNOWN UTILITY COLLECT",
        payeeVpa: sandboxSignal.payeeVpa || "fresh.drain99@okhdfcbank",
        amountInr: sandboxSignal.amount || 499,
        bankCode,
        channel,
        direction: "DEBIT",
        isNewPayee: true,
        isCollectRequest: false,
        qrFromGallery: false,
        isAutoPayMandate: false,
        mandateMaxAmountInr: 0,
        isVerifiedEssentialMcc: false,
        remark: "",
      });
      setLastRes(sandboxSignal.verdictRes);
      onVerdict(sandboxSignal.verdictRes);
      if (v) {
        if (v.action === "FAST_LANE") {
          setCheckoutPhase("upi_pin");
        } else {
          setCheckoutPhase("pakka_guard");
          playPakkaChime(v.risk_tier === "HIGH" ? "HIGH" : "MEDIUM");
          if (v.risk_tier === "HIGH") {
            setVoiceNote(speakVernacular(`${v.vernacular_headline}. ${v.vernacular_message}`).note);
          }
        }
      }
    }
  }, [sandboxSignal]);

  // Keyboard support for NPCI 6-Digit UPI PIN screen
  useEffect(() => {
    if (checkoutPhase !== "upi_pin") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= "0" && e.key <= "9") {
        setPinDigits((d) => (d.length < 6 ? d + e.key : d));
      } else if (e.key === "Backspace") {
        setPinDigits((d) => d.slice(0, -1));
      } else if (e.key === "Enter" && pinDigits.length === 6 && !pinSubmitting) {
        void confirmPinPayment();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [checkoutPhase, pinDigits, pinSubmitting]);

  // Poll Pakka Parivar Co-Sign when active for this payment
  useEffect(() => {
    if (!cosignRequestId) return;
    const id = window.setInterval(async () => {
      try {
        const res = await getPendingCosign();
        const p = res.pending;
        if (p && p.request_id === cosignRequestId) {
          setCosignStatus(p.status);
          if (p.status === "REJECTED") {
            window.clearInterval(id);
            void triggerSafeExitAndShield(
              lastRes?.pakka_verdict?.reason_codes || ["PAKKA_PARIVAR_GUARDIAN_BLOCK"],
              "FAMILY_COSIGN_REJECTED"
            );
          } else if (p.status === "APPROVED") {
            window.clearInterval(id);
          }
        }
      } catch {
        // ignore transient poll error
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [cosignRequestId]);

  function resolveRecipientTarget(rawInput: string) {
    const trimmed = rawInput.trim();
    const match = wallet?.saved_contacts.find(
      (c) =>
        c.vpa.toLowerCase() === trimmed.toLowerCase() ||
        (c.mobile && c.mobile === trimmed) ||
        c.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (match) {
      return {
        payeeName: match.name,
        bankingName: match.banking_name || match.name.toUpperCase(),
        payeeVpa: match.vpa,
        isNewPayee: match.is_new_payee,
        isVerifiedEssentialMcc: match.is_verified_essential_mcc,
      };
    }
    const cleanVpa = trimmed.includes("@") ? trimmed : `${trimmed.replace(/\s+/g, "").toLowerCase()}@okaxis`;
    const derivedName = cleanVpa.split("@")[0] || "UPI Recipient";
    return {
      payeeName,
      bankingName: (payeeName || derivedName).toUpperCase(),
      payeeVpa: cleanVpa,
      isNewPayee: true,
      isVerifiedEssentialMcc: false,
    };
  }

  function openCheckoutSheet(cfg: Partial<PendingCheckout>) {
    setError(null);
    setSettledReceipt(null);
    setSafeExitScreen(null);
    setLastRes(null);
    setPinDigits("");
    setPinIntentMode("INSTANT");
    setShowPinDigits(false);
    setAttractorNote("");
    setComprehensionPassed(false);
    setShowWhyStopped(false);
    setMandateRevokedMsg(null);
    setCosignStatus(null);
    setCosignRequestId(null);

    const resolved = resolveRecipientTarget(cfg.payeeVpa ?? payeeVpa ?? recipientQuery);
    const chosenAmt = Number(cfg.amountInr ?? amountInr);
    if (!Number.isFinite(chosenAmt) || chosenAmt <= 0) {
      setError("Please enter a valid transfer amount greater than Rs.0.");
      return;
    }
    if (!resolved.payeeVpa) {
      setError("Please enter a valid recipient mobile number or UPI ID.");
      return;
    }
    const target: PendingCheckout = {
      payeeName: cfg.payeeName ?? resolved.payeeName,
      bankingName: cfg.bankingName ?? resolved.bankingName,
      payeeVpa: cfg.payeeVpa ?? resolved.payeeVpa,
      amountInr: chosenAmt,
      bankCode: cfg.bankCode ?? bankCode,
      channel: cfg.channel ?? channel,
      direction: cfg.direction ?? direction,
      isNewPayee: cfg.isNewPayee ?? resolved.isNewPayee,
      isCollectRequest: cfg.isCollectRequest ?? false,
      qrFromGallery: cfg.qrFromGallery ?? false,
      isAutoPayMandate: cfg.isAutoPayMandate ?? false,
      mandateMaxAmountInr: cfg.mandateMaxAmountInr ?? 0,
      isVerifiedEssentialMcc: cfg.isVerifiedEssentialMcc ?? resolved.isVerifiedEssentialMcc,
      remark: cfg.remark ?? remark,
    };
    setPendingCheckout(target);
    setCheckoutPhase("amount_confirm");
  }

  async function startPrePinCheck(
    cfg: Partial<PendingCheckout> & {
      emergencyOverride?: boolean;
      overrideBlurCount?: number;
      overridePasted?: boolean;
    }
  ) {
    setLoading(true);
    setError(null);
    setSettledReceipt(null);
    setSafeExitScreen(null);
    setPinDigits("");
    setAttractorNote("");
    setComprehensionPassed(false);
    setShowWhyStopped(false);
    setMandateRevokedMsg(null);
    setCosignStatus(null);
    setCosignRequestId(null);

    const effectiveVpa = (cfg.payeeVpa ?? pendingCheckout?.payeeVpa ?? payeeVpa).trim();
    const resolved = resolveRecipientTarget(effectiveVpa);

    const target: PendingCheckout = {
      payeeName: cfg.payeeName ?? pendingCheckout?.payeeName ?? resolved.payeeName,
      bankingName: cfg.bankingName ?? pendingCheckout?.bankingName ?? resolved.bankingName,
      payeeVpa: effectiveVpa,
      amountInr: cfg.amountInr ?? pendingCheckout?.amountInr ?? Number(amountInr),
      bankCode: cfg.bankCode ?? pendingCheckout?.bankCode ?? bankCode,
      channel: cfg.channel ?? pendingCheckout?.channel ?? channel,
      direction: cfg.direction ?? pendingCheckout?.direction ?? direction,
      isNewPayee: cfg.isNewPayee ?? pendingCheckout?.isNewPayee ?? resolved.isNewPayee,
      isCollectRequest: cfg.isCollectRequest ?? pendingCheckout?.isCollectRequest ?? false,
      qrFromGallery: cfg.qrFromGallery ?? pendingCheckout?.qrFromGallery ?? false,
      isAutoPayMandate: cfg.isAutoPayMandate ?? pendingCheckout?.isAutoPayMandate ?? false,
      mandateMaxAmountInr: cfg.mandateMaxAmountInr ?? pendingCheckout?.mandateMaxAmountInr ?? 0,
      isVerifiedEssentialMcc:
        cfg.isVerifiedEssentialMcc ?? pendingCheckout?.isVerifiedEssentialMcc ?? resolved.isVerifiedEssentialMcc,
      remark: cfg.remark ?? pendingCheckout?.remark ?? remark,
    };
    setPendingCheckout(target);

    if (!pakkaShieldEnabled) {
      setLoading(false);
      setVoiceNote("");
      setPinIntentMode("INSTANT");
      setCheckoutPhase("upi_pin");
      return;
    }

    const telem = computeSnapshot({
      appSwitches: cfg.overrideBlurCount,
      vpaPasted: cfg.overridePasted,
    });
    const effectiveBlur = telem.app_switch_count;
    const effectivePasted = telem.vpa_pasted_flag;
    const effectiveHesitation = effectiveBlur >= 2 ? 920 : telem.inter_digit_hesitation_ms;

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
      app_switch_count: effectiveBlur,
      vpa_pasted_flag: effectivePasted,
      amount_edit_count: telem.amount_edit_count,
      inter_digit_hesitation_ms: effectiveHesitation,
      keystroke_flight_cv: telem.keystroke_flight_cv,
      paste_to_pay_ms: telem.paste_to_pay_ms,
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
          setVoiceNote("");
          setPinIntentMode("INSTANT");
          setCheckoutPhase("upi_pin");
        } else {
          setCheckoutPhase("pakka_guard");
          playPakkaChime(v.risk_tier === "HIGH" ? "HIGH" : "MEDIUM");
          if (v.risk_tier === "HIGH") {
            setVoiceNote(speakVernacular(`${v.vernacular_headline}. ${v.vernacular_message}`).note);
            if (wallet?.trusted_contact && target.amountInr >= wallet.trusted_contact.cosign_threshold_inr) {
              const cs = await postCreateCosignRequest({
                payee_name: target.payeeName,
                amount_inr: target.amountInr,
                risk_reason: v.reason_codes.join(", ") || "HIGH_RISK_PRE_PIN",
              });
              setCosignRequestId(cs.request_id);
              setCosignStatus(cs.status);
            }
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
    setCheckoutPhase("processing");
    try {
      const minAnimDelay = new Promise((resolve) => window.setTimeout(resolve, 850));
      if (pinIntentMode === "HOLD_TO_SETTLE") {
        const verdict = lastRes?.pakka_verdict;
        const [reserved] = await Promise.all([
          postReserveHoldPayment({
            bank_code: pendingCheckout.bankCode,
            direction: pendingCheckout.direction,
            channel: pendingCheckout.channel,
            sim_date: simDate,
            payee_name: pendingCheckout.payeeName,
            payee_vpa: pendingCheckout.payeeVpa,
            amount_inr: pendingCheckout.amountInr,
            is_new_payee: pendingCheckout.isNewPayee,
            hold_seconds: verdict?.recommended_hold_seconds || 25,
            reason_codes: verdict?.reason_codes || [],
            risk_score: verdict?.probability || 0.85,
            pin: pinDigits,
          }),
          minAnimDelay,
        ]);
        onWalletUpdated(reserved.wallet);
        setActiveHoldLease(reserved.lease);
        setPinDigits("");
        setLastRes(null);
        playPakkaChime("SAFE");
        setCheckoutPhase("hold_active");
        return;
      }

      const [settled] = await Promise.all([
        postExecuteWalletPayment({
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
        }),
        minAnimDelay,
      ]);
      onWalletUpdated(settled.wallet);
      setPinDigits("");
      setLastRes(null);
      setSettledReceipt({
        utr: settled.receipt.utr,
        payeeName: settled.receipt.payee_name,
        bankingName: pendingCheckout.bankingName,
        payeeVpa: settled.receipt.payee_vpa,
        amountInr: settled.receipt.amount_inr,
        smsDelivered: settled.receipt.sms_delivered,
        balanceAfter: settled.wallet.balance_inr,
        timestampLabel: new Date().toLocaleTimeString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      });
      playSuccessChime();
      setCheckoutPhase("success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "UPI PIN confirmation failed.");
      setCheckoutPhase("upi_pin");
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
      onWalletUpdated(res.wallet);
    }
    setCheckoutPhase("idle");
    setLastRes(null);
    setSafeExitScreen({ title: res.screen_title, subtitle: res.subtitle_hi });
  }

  async function inspectDecodedUpiString(uriString: string, importedFromGallery: boolean, sourceLabel: string) {
    setError(null);
    setUpiUriInput(uriString);
    try {
      const res = await postInspectUpiUri(uriString, importedFromGallery);
      const pf = res.checkout_prefill;
      setDecodedPrefill({
        payeeName: pf.payee_name,
        payeeVpa: pf.payee_vpa,
        amountInr: pf.amount_inr,
        mandateMaxAmountInr: pf.mandate_max_amount_inr,
        isAutoPayMandate: pf.is_autopay_mandate,
        qrFromGallery: pf.qr_from_gallery,
        isNewPayee: pf.is_new_payee,
        remark: pf.remark,
        flags: res.forensic_flags,
      });
      setDecodedQrNote(`${sourceLabel} -> Payee: ${pf.payee_vpa} | Amount: ₹${pf.amount_inr}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to parse UPI URI.");
    }
  }

  async function handleQrImageUpload(file: File) {
    setError(null);
    const res = await decodeQrFromFile(file);
    if (!res.ok) {
      setError(res.detail);
      return;
    }
    await inspectDecodedUpiString(res.data, true, res.detail);
  }

  async function startLiveCameraScanner() {
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setCameraActive(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);

      const scanLoop = window.setInterval(() => {
        if (!videoRef.current || !canvasRef.current) return;
        const decoded = scanQrFromVideoFrame(videoRef.current, canvasRef.current);
        if (decoded) {
          window.clearInterval(scanLoop);
          stream.getTracks().forEach((t) => t.stop());
          setCameraActive(false);
          void inspectDecodedUpiString(decoded, false, "Camera live scan");
        }
      }, 300);
    } catch {
      setCameraActive(false);
      setCameraError("Camera permission unavailable or no webcam attached. Upload a PNG/JPG QR or paste a upi:// URI below.");
    }
  }

  const debitedTxns = useMemo(
    () => (wallet?.passbook || []).filter((t) => t.status === "DEBITED"),
    [wallet]
  );

  const activeScenario = CLAIM_SCENARIOS.find((s) => s.id === selectedScenarioId) || CLAIM_SCENARIOS[0];

  function buildCurrentClaimBody() {
    const selectedTxns = debitedTxns.filter((t) => selectedUtrs.includes(t.utr));
    const usePassbook = claimMode === "passbook" && selectedTxns.length > 0;
    return usePassbook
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
  }

  async function handleExportSignedJson() {
    setRecoveryLoading(true);
    setError(null);
    try {
      const pack = await postClaimPack(buildCurrentClaimBody());
      setRecoveryPack(pack);
      onClaimGenerated(pack);
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "paytm_pakka_ed25519_proof.json";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate signed JSON pack.");
    } finally {
      setRecoveryLoading(false);
    }
  }

  async function handleDownloadLegalPdf() {
    setRecoveryLoading(true);
    setError(null);
    try {
      const body = buildCurrentClaimBody();
      const [pack, pdfBlob] = await Promise.all([postClaimPack(body), postLegalDossierPdf(body)]);
      setRecoveryPack(pack);
      onClaimGenerated(pack);
      const url = URL.createObjectURL(pdfBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "paytm_pakka_rbi_bsa63_dossier.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate RBI + BSA PDF dossier.");
    } finally {
      setRecoveryLoading(false);
    }
  }

  async function handleVerifyBusinessScreenshot() {
    setBizLoading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("utr", bizUtr);
      fd.append("claimed_amount_inr", String(bizAmount));
      fd.append("bank_code", bankCode);
      fd.append("sim_date", simDate);
      if (bizFile) {
        fd.append("file", bizFile);
      }
      const res = await postVerifyMerchantScreenshot(fd);
      setBizResult(res);
      if (res.soundbox_audio_hi) {
        speakVernacular(String(res.soundbox_audio_hi));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify screenshot.");
    } finally {
      setBizLoading(false);
    }
  }

  const verdict = lastRes?.pakka_verdict;
  const displayBalance = wallet ? wallet.balance_inr : 62450;
  const panicActive = Boolean(wallet?.panic_stop_switch_active);

  // RENDER PAYTM FOR BUSINESS VIEW (DIN PAKKA KARO)
  if (mode === "business") {
    const forensics = bizResult?.image_forensics as Record<string, unknown> | undefined;
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-6 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-pakka-cyan">
                Paytm for Business | Merchant Settlement Counter
              </div>
              <h2 className="text-xl font-extrabold text-pakka-navy">
                Din Pakka Karo - Soundbox &amp; Screenshot Verification
              </h2>
              <p className="text-xs text-pakka-muted">
                Verify customer UPI payment screenshots using real Error Level Analysis (ELA), editor metadata inspection, and bank settlement UTR matching.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
              <div className="font-bold text-pakka-navy">Sample Settled Credit on Record</div>
              <div className="font-mono text-pakka-muted">UTR: 70270102001 | Amount: ₹499 | Bank SMS: Suppressed</div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
            <div className="space-y-3 md:col-span-6">
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-pakka-cyan bg-sky-50/40 p-5 text-center hover:bg-sky-50">
                <Upload className="mb-1.5 h-5 w-5 text-pakka-cyan" />
                <span className="text-xs font-bold text-pakka-navy">
                  {bizFile ? `Selected: ${bizFile.name}` : "Upload Customer Payment Screenshot (PNG / JPG)"}
                </span>
                <span className="mt-0.5 text-[11px] text-pakka-muted">
                  Checks JPEG recompression ELA variance and FakePay / PicsArt tags
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={(e) => setBizFile(e.target.files?.[0] || null)}
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase text-pakka-muted">Claimed UTR</label>
                  <input
                    value={bizUtr}
                    onChange={(e) => setBizUtr(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase text-pakka-muted">Claimed Amount (₹)</label>
                  <input
                    type="number"
                    value={bizAmount}
                    onChange={(e) => setBizAmount(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs font-bold"
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={bizLoading}
                onClick={() => void handleVerifyBusinessScreenshot()}
                className="w-full rounded-xl bg-pakka-cyan py-3 text-xs font-extrabold text-white hover:opacity-95 disabled:opacity-50"
              >
                {bizLoading ? "Running ELA Forensics & Settlement Check..." : "Verify Settlement & Speak Soundbox"}
              </button>
            </div>

            <div className="md:col-span-6">
              {bizResult ? (
                <div
                  className={`space-y-3 rounded-2xl border-2 p-5 ${
                    bizResult.verified
                      ? "border-emerald-300 bg-emerald-50"
                      : "border-pakka-red bg-red-50"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-sm font-extrabold ${
                        bizResult.verified ? "text-emerald-800" : "text-pakka-red"
                      }`}
                    >
                      {String(bizResult.status)}
                    </span>
                    <button
                      type="button"
                      onClick={() => speakVernacular(String(bizResult.soundbox_audio_hi || ""))}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-pakka-navy"
                    >
                      <Volume2 className="h-3.5 w-3.5 text-pakka-cyan" /> Replay Soundbox
                    </button>
                  </div>

                  <p className="text-xs font-bold text-pakka-ink">{String(bizResult.soundbox_audio_hi)}</p>

                  {Boolean(bizResult.sms_suppressed) && (
                    <div className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-[11px] font-semibold text-amber-900">
                      {String(bizResult.sms_policy_note)} - Soundbox &amp; ledger confirm settlement independently of bank SMS.
                    </div>
                  )}

                  {forensics && (
                    <div className="rounded-xl border border-slate-200 bg-white p-3 font-mono text-[11px] space-y-1">
                      <div>Software Metadata: <strong>{String(forensics.software_metadata)}</strong></div>
                      <div>
                        ELA Global Mean: {String(forensics.ela_mean)} | ROI ELA: {String(forensics.ela_roi)} | Ratio:{" "}
                        <strong>{String(forensics.ela_roi_ratio)}</strong> (Max Diff: {String(forensics.ela_max_diff)})
                      </div>
                      <div>
                        Forensic Flags:{" "}
                        <strong className={forensics.image_tamper_suspected ? "text-pakka-red" : "text-emerald-700"}>
                          {(forensics.forensic_flags as string[]).length > 0
                            ? (forensics.forensic_flags as string[]).join(", ")
                            : "CLEAN_IMAGE"}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-slate-200 bg-[#F5F7FA] p-6 text-center text-xs text-pakka-muted">
                  <Store className="mb-2 h-7 w-7 text-pakka-navy/40" />
                  Upload a customer receipt PNG or verify UTR <span className="font-mono font-bold">70270102001</span> to run live ELA + metadata inspection.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // MAIN CONSUMER VIEW (AUTHENTIC PAYTM.COM LAYOUT)
  const activeHold = wallet?.active_holds?.[0] ?? null;
  const latestHold = wallet?.all_holds?.[0] ?? null;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Subtle Paytm Info Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-4 py-2 text-xs text-slate-600 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex h-2 w-2 rounded-full ${
              pakkaShieldEnabled ? "bg-[#00B976] animate-pulse" : "bg-amber-500"
            }`}
          />
          <span>
            No KYC Required to pay using UPI on Paytm.{" "}
            <strong className="text-[#002970]">
              {pakkaShieldEnabled
                ? "Protected by Paytm Pakka Pre-PIN Shield."
                : "Pakka Pre-PIN Shield is currently OFF (Unprotected Baseline Mode)."}
            </strong>
          </span>
        </div>
        {pakkaShieldEnabled && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-800">
            Pakka Active
          </span>
        )}
      </div>

      {/* ACTIVE HOLD-TO-SETTLE REVERSIBLE LIEN BANNER (ONLY SHOWN WHEN ACTIVE OR JUST AUTO-ABORTED) */}
      {activeHold ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border-2 border-[#D97706] bg-amber-50 p-5 shadow-sm">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-[#D97706] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                Reversible UPI Lien Active
              </span>
              <span className="font-mono text-xs font-extrabold text-[#92400E]">
                00:{String(activeHold.remaining_seconds).padStart(2, "0")} remaining before final settlement
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-[#002970]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#00B976] animate-pulse" />
                Background Mule Watcher ACTIVE
              </span>
            </div>
            <div className="text-sm font-extrabold text-[#101828]">
              ₹{formatInr(activeHold.amount_inr)} held before payout to {activeHold.payee_name} (
              <span className="font-mono text-xs">{activeHold.payee_vpa}</span>)
            </div>
            <div className="text-xs font-medium text-slate-700">
              Available Balance: <strong>₹{formatInr(displayBalance)}</strong> | Protected in Hold Vault:{" "}
              <strong className="text-[#D97706]">₹{formatInr(wallet?.reserved_lien_inr ?? activeHold.amount_inr)}</strong>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                const res = await postRecallHold(activeHold.lease_id, "USER");
                onWalletUpdated(res.wallet);
              }}
              className="rounded-xl bg-[#D92D20] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-red-700"
            >
              Recall ₹{formatInr(activeHold.amount_inr)} Now (₹0 Loss)
            </button>
            <button
              type="button"
              onClick={async () => {
                const res = await postReleaseHoldNow(activeHold.lease_id, "USER_INSTANT_RELEASE");
                onWalletUpdated(res.wallet);
              }}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-bold text-[#002970] hover:bg-slate-50"
            >
              Release Now
            </button>
          </div>
        </div>
      ) : (
        latestHold?.status === "AUTO_ABORTED_MULE_CONVERGENCE" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#00B976] bg-emerald-50 p-5 shadow-sm">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-[#00B976]" />
              <div>
                <div className="text-sm font-extrabold text-emerald-950">
                  Autonomous Protection: Mule Ring Activity Detected During Hold - ₹
                  {formatInr(latestHold.amount_inr)} Automatically Returned to Your {bankCode} Account!
                </div>
                <div className="mt-0.5 text-xs text-emerald-800">{latestHold.resolution_note}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onTabChange("passbook")}
              className="rounded-xl bg-[#002970] px-3.5 py-2 text-xs font-bold text-white"
            >
              View Zero-Loss Entry
            </button>
          </div>
        )
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-pakka-red">
          {error}
        </div>
      )}

      {/* Safe-Exit Pause Confirmation Card */}
      {safeExitScreen && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-pakka-calmBlue bg-sky-50 p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-6 w-6 text-pakka-calmBlue" />
            <div>
              <div className="text-base font-extrabold text-pakka-navy">{safeExitScreen.title}</div>
              <div className="mt-0.5 text-xs font-medium text-pakka-ink">{safeExitScreen.subtitle}</div>
              <div className="mt-1 text-[11px] font-bold text-emerald-700">
                ₹0 debited. Logged as Protected Zero-Loss in your Passbook.
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onOpenHumanModal}
              className="inline-flex items-center gap-1 rounded-lg bg-pakka-navy px-3 py-2 text-xs font-bold text-white"
            >
              <PhoneCall className="h-3.5 w-3.5" /> Talk to a Human
            </button>
            <button
              type="button"
              onClick={() => setSafeExitScreen(null)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-pakka-ink"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* RECHARGE & BILLS SUB-HEADER ICON BAR (#002970) WHEN CATEGORY SELECTED */}
      {billCategory && (
        <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-sm">
          <div className="bg-[#002970] px-6 py-4 text-white">
            <div className="mb-3 flex items-center justify-between text-xs">
              <span className="font-bold uppercase tracking-wider text-[#00BAF2]">
                Recharges &amp; Bill Payments
              </span>
              <button
                type="button"
                onClick={() => onSelectBillCategory?.(null)}
                className="rounded-full bg-white/10 px-3 py-1 text-[11px] font-bold hover:bg-white/20"
              >
                Back to UPI Home
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {[
                { label: "Mobile Recharge", icon: Smartphone, amt: 299, op: "Jio Prepaid" },
                { label: "Electricity Bill", icon: Zap, amt: 2450, op: "BSES Rajdhani" },
                { label: "DTH Recharge", icon: Tv, amt: 399, op: "Tata Play" },
                { label: "Piped Gas Bill", icon: Flame, amt: 860, op: "IGL Gas" },
                { label: "Loan EMI", icon: Landmark, amt: 4800, op: "HDFC Retail EMI" },
                { label: "Insurance Premium", icon: Shield, amt: 1200, op: "HDFC ERGO" },
              ].map((cat) => {
                const Icon = cat.icon;
                const active = billCategory === cat.label;
                return (
                  <button
                    key={cat.label}
                    type="button"
                    onClick={() => {
                      onSelectBillCategory?.(cat.label);
                      setBillAmountInr(cat.amt);
                      setBillOperator(cat.op);
                    }}
                    className={`flex flex-col items-center gap-1.5 rounded-xl px-2 py-2.5 text-center transition ${
                      active ? "bg-[#00BAF2] text-white" : "hover:bg-white/10 text-white/90"
                    }`}
                  >
                    <Icon className="h-5 w-5" strokeWidth={1.75} />
                    <span className="text-[11px] font-bold leading-tight">{cat.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 p-6 md:grid-cols-12 items-end">
            <div className="md:col-span-3 space-y-2">
              <div className="flex gap-4 text-xs font-bold">
                {(["Prepaid", "Postpaid"] as const).map((pt) => (
                  <label key={pt} className="flex cursor-pointer items-center gap-1.5 text-[#002970]">
                    <input
                      type="radio"
                      checked={billPlanType === pt}
                      onChange={() => setBillPlanType(pt)}
                      className="accent-[#00BAF2]"
                    />
                    {pt}
                  </label>
                ))}
              </div>
              <div>
                <div className="text-[11px] font-semibold text-slate-500">Mobile / Consumer Number</div>
                <input
                  value={billNumber}
                  onChange={(e) => setBillNumber(e.target.value)}
                  className="mt-1 w-full border-b-2 border-slate-200 pb-1.5 font-mono text-sm font-bold text-[#002970] focus:border-[#00BAF2] focus:outline-none"
                />
              </div>
            </div>

            <div className="md:col-span-4 flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-50 border border-sky-200 text-xs font-extrabold text-[#002970]">
                {billOperator.slice(0, 3).toUpperCase()}
              </div>
              <div className="flex-1">
                <div className="text-[11px] font-semibold text-slate-500">Operator / Biller</div>
                <input
                  value={billOperator}
                  onChange={(e) => setBillOperator(e.target.value)}
                  className="mt-1 w-full border-b-2 border-slate-200 pb-1.5 text-sm font-bold text-[#101828] focus:border-[#00BAF2] focus:outline-none"
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <div className="text-[11px] font-semibold text-slate-500">Amount (₹)</div>
              <input
                type="number"
                value={billAmountInr}
                onChange={(e) => setBillAmountInr(Math.max(1, Number(e.target.value)))}
                className="mt-1 w-full border-b-2 border-slate-200 pb-1.5 font-mono text-base font-extrabold text-[#002970] focus:border-[#00BAF2] focus:outline-none"
              />
            </div>

            <div className="md:col-span-3">
              <button
                type="button"
                onClick={() =>
                  openCheckoutSheet({
                    payeeName: `${billOperator} (${billCategory})`,
                    bankingName: `${billOperator.toUpperCase()} BILLER LTD`,
                    payeeVpa: "bses.bill@okaxis",
                    amountInr: billAmountInr,
                    isNewPayee: false,
                    isVerifiedEssentialMcc: true,
                    remark: `${billCategory} - ${billNumber}`,
                  })
                }
                className="w-full rounded-xl bg-[#00BAF2] py-3 text-sm font-extrabold text-white shadow-sm hover:opacity-95"
              >
                Proceed to Pay ₹{formatInr(billAmountInr)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HERO WHITE CARD */}
      <div className="rounded-2xl border border-[#E5E7EB] bg-white p-6 shadow-sm">
        {/* Hero Top Tab Row + Paytm Pakka Lockup */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center gap-6">
            {[
              { id: "pay", label: "Send Money", icon: Send },
              { id: "qr", label: "Scan & Pay QR", icon: QrCode },
              { id: "autopay", label: "UPI AutoPay", icon: Repeat },
              { id: "passbook", label: "Balance & History", icon: History },
            ].map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onTabChange(t.id as ConsumerTab)}
                  className={`flex items-center gap-2 border-b-[3px] pb-2.5 text-sm font-bold transition ${
                    active
                      ? "border-pakka-cyan text-pakka-navy"
                      : "border-transparent text-slate-600 hover:text-pakka-navy"
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? "text-pakka-cyan" : "text-pakka-navy"}`} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Right Lockup matching Paytm travel */}
          <div className="flex items-center gap-2">
            <PaytmProductLockup suffix="pakka" />
            {panicActive && (
              <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[10px] font-extrabold text-pakka-red">
                PANIC STOP ACTIVE
              </span>
            )}
          </div>
        </div>

        {/* TAB 1: SEND MONEY */}
        {activeTab === "pay" && (
          <div className="space-y-4">
            {/* Radio Pill Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className={`flex flex-wrap items-center gap-6 font-bold ${seniorEase ? "text-sm" : "text-xs"}`}>
                <label className="flex cursor-pointer items-center gap-2 text-pakka-ink">
                  <input
                    type="radio"
                    checked={transferSubMode === "mobile"}
                    onChange={() => setTransferSubMode("mobile")}
                    className="accent-pakka-cyan"
                  />
                  To Mobile / Contact
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-pakka-ink">
                  <input
                    type="radio"
                    checked={transferSubMode === "vpa"}
                    onChange={() => setTransferSubMode("vpa")}
                    className="accent-pakka-cyan"
                  />
                  To UPI ID
                </label>
              </div>
              {seniorEase && (
                <span className="rounded-full bg-sky-50 border border-sky-200 px-3 py-1 text-xs font-extrabold text-pakka-navy">
                  Senior Ease Active: High Contrast &amp; Hindi Clarity
                </span>
              )}
            </div>

            {/* Bordered Multi-Column Horizontal Transfer Strip */}
            <div className="grid grid-cols-1 divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
              {/* From Account */}
              <div className="px-4 py-3 lg:col-span-3">
                <div className={`${seniorEase ? "text-xs" : "text-[11px]"} font-semibold text-slate-500`}>
                  From Account
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-1">
                  <select
                    value={bankCode}
                    onChange={(e) => onBankCodeChange(e.target.value as PaymentIntentPayload["bank_code"])}
                    className={`w-full appearance-none bg-transparent font-extrabold text-pakka-navy focus:outline-none ${
                      seniorEase ? "text-base" : "text-sm"
                    }`}
                  >
                    <option value="HDFC">HDFC ..4821 (₹{formatInr(displayBalance)})</option>
                    <option value="ICICI">ICICI ..7319 (₹{formatInr(displayBalance)})</option>
                    <option value="CANARA">Canara ..2094 (₹{formatInr(displayBalance)})</option>
                    <option value="SBI">SBI ..5512 (₹{formatInr(displayBalance)})</option>
                  </select>
                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                </div>
              </div>

              {/* Pay To (Mobile / Contact / UPI ID) */}
              <div className="px-4 py-3 lg:col-span-3">
                <div className={`${seniorEase ? "text-xs" : "text-[11px]"} font-semibold text-slate-500`}>
                  {transferSubMode === "mobile" ? "Recipient Mobile / Name / UPI ID" : "Pay To (UPI ID)"}
                </div>
                <input
                  value={recipientQuery}
                  onPaste={() => recordPaste()}
                  onChange={(e) => {
                    recordKeystroke();
                    const q = e.target.value;
                    setRecipientQuery(q);
                    const matched = resolveRecipientTarget(q);
                    setPayeeVpa(matched.payeeVpa);
                    setPayeeName(matched.payeeName);
                  }}
                  placeholder={transferSubMode === "mobile" ? "9811554433 or name@bank" : "name@bank"}
                  className={`mt-0.5 w-full bg-transparent font-mono font-bold text-pakka-ink focus:outline-none ${
                    seniorEase ? "text-base" : "text-sm"
                  }`}
                />
              </div>

              {/* Amount */}
              <div className="px-4 py-3 lg:col-span-2">
                <div className={`${seniorEase ? "text-xs" : "text-[11px]"} font-semibold text-slate-500`}>
                  Amount (₹)
                </div>
                <input
                  type="number"
                  value={amountInr}
                  onChange={(e) => {
                    recordKeystroke();
                    recordAmountEdit();
                    setAmountInr(Number(e.target.value));
                  }}
                  className={`mt-0.5 w-full bg-transparent font-mono font-extrabold text-pakka-navy focus:outline-none ${
                    seniorEase ? "text-lg" : "text-sm"
                  }`}
                />
              </div>

              {/* Note */}
              <div className="px-4 py-3 lg:col-span-2">
                <div className={`${seniorEase ? "text-xs" : "text-[11px]"} font-semibold text-slate-500`}>
                  Note (Optional)
                </div>
                <input
                  value={remark}
                  onChange={(e) => {
                    recordKeystroke();
                    setRemark(e.target.value);
                  }}
                  placeholder="Add remark"
                  className={`mt-0.5 w-full bg-transparent text-pakka-ink focus:outline-none ${
                    seniorEase ? "text-base" : "text-sm"
                  }`}
                />
              </div>

              {/* Primary CTA */}
              <div className="flex items-center justify-center bg-slate-50/40 p-2.5 lg:col-span-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => openCheckoutSheet({})}
                  className={`w-full rounded-xl bg-pakka-cyan font-extrabold text-white shadow-sm transition hover:opacity-95 disabled:opacity-50 ${
                    seniorEase ? "py-3.5 text-base" : "py-3 text-sm"
                  }`}
                >
                  {loading ? "Checking..." : "Proceed to Pay"}
                </button>
              </div>
            </div>

            {/* Bottom Quick Pay Strip (4 Contacts) */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
                <span>Quick Pay</span>
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                  ₹ Pakka Protected
                </span>
              </div>
              <div className="flex flex-wrap gap-2.5">
                {[
                  {
                    name: "Gupta Kirana Store",
                    bankingName: "RAMESH GUPTA KIRANA",
                    vpa: "gupta.kirana@okhdfcbank",
                    amt: 180,
                    tag: "Saved Merchant",
                    isNew: false,
                    mcc: false,
                  },
                  {
                    name: "Apollo Hospitals ER",
                    bankingName: "APOLLO HOSPITALS ENTERPRISE LTD",
                    vpa: "apollo.er@hdfcbank",
                    amt: 18000,
                    tag: "Verified Hospital",
                    isNew: true,
                    mcc: true,
                  },
                  {
                    name: "Rohan Sharma (Son)",
                    bankingName: "ROHAN SHARMA",
                    vpa: "rohan.sharma@pthdfc",
                    amt: 2000,
                    tag: "Family",
                    isNew: false,
                    mcc: false,
                  },
                  {
                    name: "Metro Electricity Board",
                    bankingName: "BSES RAJDHANI POWER LIMITED",
                    vpa: "bses.bill@okaxis",
                    amt: 2450,
                    tag: "Utility Bill",
                    isNew: false,
                    mcc: true,
                  },
                ].map((c) => (
                  <button
                    key={c.vpa}
                    type="button"
                    onClick={() => {
                      setPayeeName(c.name);
                      setPayeeVpa(c.vpa);
                      setRecipientQuery(c.vpa);
                      setAmountInr(c.amt);
                      setRemark("");
                      openCheckoutSheet({
                        payeeName: c.name,
                        bankingName: c.bankingName,
                        payeeVpa: c.vpa,
                        amountInr: c.amt,
                        isNewPayee: c.isNew,
                        isVerifiedEssentialMcc: c.mcc,
                        remark: "",
                      });
                    }}
                    className={`rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-left transition hover:border-pakka-cyan ${
                      seniorEase ? "text-sm" : ""
                    }`}
                  >
                    <div className={`${seniorEase ? "text-sm" : "text-xs"} font-bold text-pakka-ink`}>
                      {c.name} <span className="font-mono text-pakka-navy">₹{formatInr(c.amt)}</span>
                    </div>
                    <div className="text-[10px] text-slate-500">{c.tag}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: SCAN & PAY QR */}
        {activeTab === "qr" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-pakka-cyan bg-sky-50/40 p-4 text-center hover:bg-sky-50 md:col-span-5">
                <Upload className="mb-1 h-5 w-5 text-pakka-cyan" />
                <span className="text-xs font-bold text-pakka-navy">Upload QR Image (PNG / JPG)</span>
                <span className="text-[11px] text-slate-500">Decoded offline in browser via jsQR</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleQrImageUpload(file);
                    e.target.value = "";
                  }}
                />
              </label>

              <div className="flex flex-col justify-between gap-2 rounded-xl border border-slate-200 p-4 md:col-span-7">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-pakka-navy">UPI Link / Camera Scanner</span>
                  <button
                    type="button"
                    onClick={() => void startLiveCameraScanner()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-pakka-navy px-3 py-1.5 text-xs font-bold text-pakka-navy hover:bg-sky-50"
                  >
                    <Camera className="h-3.5 w-3.5" /> Scan with Camera
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    value={upiUriInput}
                    onChange={(e) => setUpiUriInput(e.target.value)}
                    placeholder="Paste upi://pay?... or upi://mandate?... URI"
                    className="flex-1 rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={!upiUriInput.trim()}
                    onClick={() => void inspectDecodedUpiString(upiUriInput, false, "Parsed URI")}
                    className="rounded-xl bg-pakka-cyan px-4 py-2 text-xs font-extrabold text-white disabled:opacity-50"
                  >
                    Decode
                  </button>
                </div>
                {cameraError && <div className="text-[11px] text-pakka-red">{cameraError}</div>}
              </div>
            </div>

            {cameraActive && (
              <div className="relative overflow-hidden rounded-xl border border-slate-300 bg-black p-2 text-center">
                <video ref={videoRef} className="mx-auto max-h-60 rounded-lg" muted playsInline />
                <canvas ref={canvasRef} className="hidden" />
                <button
                  type="button"
                  onClick={() => {
                    streamRef.current?.getTracks().forEach((t) => t.stop());
                    setCameraActive(false);
                  }}
                  className="mt-2 rounded-lg bg-white px-3 py-1 text-xs font-bold text-pakka-navy"
                >
                  Close Camera
                </button>
              </div>
            )}

            {decodedQrNote && decodedPrefill && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-[#F5F7FA] p-4">
                <div>
                  <div className="text-xs font-extrabold text-pakka-navy">{decodedQrNote}</div>
                  <div className="mt-1 font-mono text-[11px] text-slate-600">
                    Payee Name: {decodedPrefill.payeeName} | Gallery Import: {String(decodedPrefill.qrFromGallery)} | AutoPay:{" "}
                    {String(decodedPrefill.isAutoPayMandate)}
                    {decodedPrefill.flags.length > 0 && ` | Flags: ${decodedPrefill.flags.join(", ")}`}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() =>
                    openCheckoutSheet({
                      payeeName: decodedPrefill.payeeName,
                      bankingName: decodedPrefill.payeeName.toUpperCase(),
                      payeeVpa: decodedPrefill.payeeVpa,
                      amountInr: decodedPrefill.amountInr,
                      isNewPayee: decodedPrefill.isNewPayee,
                      qrFromGallery: decodedPrefill.qrFromGallery,
                      isAutoPayMandate: decodedPrefill.isAutoPayMandate,
                      mandateMaxAmountInr: decodedPrefill.mandateMaxAmountInr,
                      remark: decodedPrefill.remark,
                    })
                  }
                  className="rounded-xl bg-pakka-cyan px-5 py-2.5 text-xs font-extrabold text-white"
                >
                  Verify &amp; Pay
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: UPI AUTOPAY (MIRRORING PAYTM AUTOMATIC PAYMENTS) */}
        {activeTab === "autopay" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left 7 Cols: Automatic Payments Showcase + Incoming Mandate */}
            <div className="space-y-4 lg:col-span-7">
              <div className="rounded-2xl border border-slate-200 bg-gradient-to-br from-[#F5F7FA] to-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-2 max-w-xs">
                    <div className="text-xl font-extrabold text-[#002970]">Automatic Payments</div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Set once, verify caps before initial UPI PIN, and stop asymmetrical ₹1-to-₹499 recurring traps.
                    </p>
                    <div className="inline-flex items-center gap-2 rounded-full bg-[#DCFCE7] px-3 py-1 text-[11px] font-bold text-emerald-900">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#00B976]" />
                      <span>₹158 was paid automatically for Electricity Bill</span>
                    </div>
                  </div>

                  {/* Floating #00BAF2 "Set an Automatic Payment" Preview Card */}
                  <div className="rounded-xl bg-[#00BAF2] p-3.5 text-white shadow-md min-w-[200px]">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-white/85">
                      UPI AutoPay Shield
                    </div>
                    <div className="mt-1 text-xs font-extrabold">Set an Automatic Payment</div>
                    <div className="mt-2 rounded-lg bg-white/15 px-2.5 py-1.5 font-mono text-[10px]">
                      Pre-PIN Cap Guard: ON
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                <div className="flex items-center justify-between">
                  <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                    PENDING MANDATE REQUEST
                  </span>
                  <span className="font-mono text-xs font-bold text-pakka-navy">₹1 Trial</span>
                </div>
                <div className="text-sm font-extrabold text-pakka-ink">
                  Pay ₹1 for KYC Cashback Verification
                </div>
                <div className="text-xs text-slate-500">
                  Payee: <span className="font-mono">kyc.cashback@okicici</span> | Recurring AutoPay ceiling: up to{" "}
                  <strong>₹499/month</strong>
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() =>
                    openCheckoutSheet({
                      payeeName: "KYC Cashback AutoPay",
                      bankingName: "KYC CASHBACK SERVICES",
                      payeeVpa: "kyc.cashback@okicici",
                      amountInr: 1,
                      isNewPayee: true,
                      isAutoPayMandate: true,
                      mandateMaxAmountInr: 499,
                      remark: "",
                    })
                  }
                  className="w-full rounded-xl bg-pakka-cyan py-2.5 text-xs font-extrabold text-white"
                >
                  Review &amp; Approve Mandate
                </button>
              </div>
            </div>

            <div className="space-y-2.5 rounded-xl border border-slate-200 p-4 lg:col-span-5">
              <div className="text-xs font-extrabold text-pakka-navy">Active &amp; Revoked Mandates</div>
              {!wallet || wallet.active_mandates.length === 0 ? (
                <div className="rounded-lg bg-[#F5F7FA] p-4 text-center text-xs text-slate-500">
                  No AutoPay mandates linked to this account yet.
                </div>
              ) : (
                wallet.active_mandates.map((m) => (
                  <div
                    key={m.mandate_id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F5F7FA] p-2.5 text-xs"
                  >
                    <div>
                      <div className="font-bold text-pakka-ink">{m.payee_name}</div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {m.payee_vpa} | Cap: ₹{m.max_recurring_inr}/{m.frequency}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                          m.status === "ACTIVE" ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {m.status}
                      </span>
                      {m.status === "ACTIVE" && (
                        <button
                          type="button"
                          onClick={async () => {
                            await postRevokeMandate(BANK_TO_PSP[bankCode] || "@pthdfc", m.payee_vpa, m.max_recurring_inr);
                            onWalletUpdated({
                              ...wallet,
                              active_mandates: wallet.active_mandates.map((x) =>
                                x.mandate_id === m.mandate_id ? { ...x, status: "REVOKED" } : x
                              ),
                            });
                          }}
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
          </div>
        )}

        {/* TAB 4: BALANCE & HISTORY (PASSBOOK + CLAIM SELECTION) */}
        {activeTab === "passbook" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="space-y-2.5 lg:col-span-7">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-pakka-navy">
                  Passbook &amp; Disputed UTR Selection
                </span>
                <span className="text-[11px] text-slate-500">Select debited UTRs to include in 5-day claim</span>
              </div>
              {!wallet || wallet.passbook.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-6 text-center text-xs text-slate-500">
                  No transactions recorded in this session yet.
                </div>
              ) : (
                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {wallet.passbook.map((t) => {
                    const isProtected =
                      t.status === "PROTECTED_ZERO_LOSS" ||
                      t.status === "RECALLED_ZERO_LOSS" ||
                      t.status === "AUTONOMOUS_MULE_ABORT_SAVED";
                    const isDebited = t.status === "DEBITED";
                    const checked = selectedUtrs.includes(t.utr);
                    const badgeLabel =
                      t.status === "AUTONOMOUS_MULE_ABORT_SAVED"
                        ? "Auto-Aborted Mule · ₹0 Loss"
                        : t.status === "RECALLED_ZERO_LOSS"
                          ? "Recalled Hold · ₹0 Loss"
                          : "Protected · ₹0 Loss";
                    return (
                      <div
                        key={t.txn_id}
                        className={`flex items-start justify-between gap-2 rounded-xl border p-3 text-xs ${
                          isProtected ? "border-sky-200 bg-sky-50" : "border-slate-200 bg-white"
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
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
                              className="mt-1 accent-pakka-navy"
                            />
                          )}
                          <div>
                            <div className="font-bold text-pakka-ink">{t.payee_name}</div>
                            <div className="font-mono text-[11px] text-slate-500">
                              UTR: {t.utr} | {t.txn_date}
                            </div>
                            {isProtected ? (
                              <span className="mt-1 inline-block rounded bg-sky-200 px-2 py-0.5 text-[10px] font-bold text-pakka-navy">
                                {badgeLabel}
                              </span>
                            ) : (
                              <span
                                className={`mt-1 inline-block rounded px-2 py-0.5 text-[10px] font-bold ${
                                  t.sms_delivered ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-pakka-red"
                                }`}
                              >
                                {t.sms_delivered ? "Bank SMS Received" : "No Bank SMS - Policy <= Rs.500"}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-right font-mono font-extrabold">
                          {isProtected ? (
                            <span className="text-pakka-calmBlue">Saved ₹{t.amount_saved_inr ?? t.amount_inr}</span>
                          ) : isDebited ? (
                            <span className="inline-flex items-center text-pakka-red">
                              <ArrowUpRight className="h-3.5 w-3.5" /> ₹{t.amount_inr}
                            </span>
                          ) : (
                            <span className="inline-flex items-center text-emerald-700">
                              <ArrowDownLeft className="h-3.5 w-3.5" /> ₹{t.amount_inr}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 lg:col-span-5">
              <div className="text-xs font-extrabold text-pakka-navy">RBI 5-Day Claim &amp; BSA 63(4) Bundle</div>
              <div className="flex flex-wrap gap-1.5">
                {CLAIM_SCENARIOS.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => {
                      setClaimMode("preset");
                      setSelectedScenarioId(sc.id);
                    }}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                      claimMode === "preset" && selectedScenarioId === sc.id
                        ? "border-pakka-navy bg-pakka-navy text-white"
                        : "border-slate-300 bg-white text-pakka-ink"
                    }`}
                  >
                    {sc.label}
                  </button>
                ))}
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] text-pakka-ink">
                {claimMode === "passbook" && selectedUtrs.length > 0 ? (
                  <div>
                    <strong>Using Passbook UTRs:</strong> {selectedUtrs.length} UTR(s) totaling{" "}
                    <span className="font-mono font-bold">
                      ₹{debitedTxns.filter((t) => selectedUtrs.includes(t.utr)).reduce((a, b) => a + b.amount_inr, 0)}
                    </span>
                  </div>
                ) : (
                  <div>{activeScenario.summary}</div>
                )}
              </div>
              <label className="flex items-center gap-2 text-[11px] text-pakka-ink">
                <input type="checkbox" checked={consentShare} onChange={(e) => setConsentShare(e.target.checked)} />
                Optional: Attach my Pakka advisory log (DPDP opt-in)
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={recoveryLoading}
                  onClick={() => void handleDownloadLegalPdf()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-pakka-navy py-2.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  <FileText className="h-3.5 w-3.5" /> Download Legal PDF
                </button>
                <button
                  type="button"
                  disabled={recoveryLoading}
                  onClick={() => void handleExportSignedJson()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-pakka-navy bg-white py-2.5 text-xs font-bold text-pakka-navy disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" /> Export Signed JSON
                </button>
              </div>
              {recoveryPack && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] font-semibold text-emerald-800">
                  Tri-Rail Dossier ready (Sponsor Bank, 1930 NCRP, HDFC ERGO). Verify Ed25519 offline inside Paytm Protect.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* LOWER TWO-COLUMN GRID (EXACT PAYTM.COM BOTTOM ROW MIRROR) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left 8 Cols: 6 Thin-Stroke Safety & Recharge Services */}
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-6 shadow-sm lg:col-span-8">
          <h3 className="mb-5 text-base font-extrabold text-pakka-navy">
            Recharges, Bills &amp; UPI Safety
          </h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              {
                label: "Mobile Recharge",
                icon: Smartphone,
                onClick: () => {
                  onSelectBillCategory?.("Mobile Recharge");
                  setBillAmountInr(299);
                  setBillOperator("Jio Prepaid");
                },
                badge: null,
              },
              {
                label: "Electricity Bill",
                icon: Zap,
                onClick: () => {
                  onSelectBillCategory?.("Electricity Bill");
                  setBillAmountInr(2450);
                  setBillOperator("BSES Rajdhani");
                },
                badge: null,
              },
              {
                label: "AutoPay Guard",
                icon: Repeat,
                onClick: () => onTabChange("autopay"),
                badge: null,
              },
              {
                label: "Pakka Parivar",
                icon: Users,
                onClick: onOpenFamilySetup,
                badge: wallet?.trusted_contact ? "LINKED" : null,
              },
              {
                label: "Panic Switch",
                icon: Shield,
                onClick: async () => {
                  const updated = await postSetPanicSwitch(!panicActive);
                  onWalletUpdated(updated);
                },
                badge: panicActive ? "ACTIVE" : null,
              },
              {
                label: "5-Day Fraud Help",
                icon: FileText,
                onClick: () => onTabChange("passbook"),
                badge: null,
              },
            ].map((tile) => {
              const Icon = tile.icon;
              return (
                <button
                  key={tile.label}
                  type="button"
                  onClick={() => void tile.onClick()}
                  className="group relative flex flex-col items-center rounded-xl p-3 text-center transition hover:bg-[#F5F7FA]"
                >
                  {tile.badge && (
                    <span
                      className={`mb-1 rounded-full px-2 py-0.5 text-[9px] font-extrabold ${
                        tile.badge === "ACTIVE" ? "bg-red-100 text-pakka-red" : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {tile.badge}
                    </span>
                  )}
                  <div className="mb-2.5 flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-50 text-pakka-navy transition group-hover:bg-pakka-cyan group-hover:text-white">
                    <Icon className="h-5 w-5" strokeWidth={1.75} />
                  </div>
                  <span className="text-xs font-bold leading-snug text-pakka-ink">{tile.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right 4 Cols: Promo Sky Card Mirror */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#99E4FF] bg-gradient-to-br from-[#B8EEFF] to-[#E2F7FF] p-6 shadow-sm lg:col-span-4">
          <div>
            <h3 className="text-xl font-extrabold leading-tight text-pakka-navy">
              Get 5-Day RBI Claim &amp; Court Dossier in PDF
            </h3>
            <p className="mt-1.5 text-xs font-medium text-pakka-navy/80">
              Bundle disputed UTRs with Ed25519 &amp; BSA Sec 63(4) proof. Ready for Bank, 1930 &amp; HDFC ERGO.
            </p>
          </div>

          <div className="mt-4 space-y-2 rounded-xl border border-white/80 bg-white/90 p-3 shadow-sm">
            <button
              type="button"
              disabled={recoveryLoading}
              onClick={() => void handleDownloadLegalPdf()}
              className="flex w-full items-center justify-between rounded-lg bg-pakka-navy px-3 py-2 text-xs font-bold text-white hover:bg-pakka-navyDark disabled:opacity-50"
            >
              <span>RBI Annex II(1) + BSA PDF</span>
              <Download className="h-3.5 w-3.5 text-pakka-cyan" />
            </button>
            <button
              type="button"
              disabled={recoveryLoading}
              onClick={() => void handleExportSignedJson()}
              className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-pakka-navy hover:bg-slate-50 disabled:opacity-50"
            >
              <span>Ed25519 Proof JSON</span>
              <Download className="h-3.5 w-3.5 text-pakka-navy" />
            </button>
          </div>
        </div>
      </div>

      {/* NATIVE MODAL 1: AUTHENTIC 6-STEP PAYTM UPI CHECKOUT FLOW */}
      {checkoutPhase === "amount_confirm" && pendingCheckout && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-[420px] overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
            {/* Top NPCI / UPI Banner */}
            <div className="flex items-center justify-between border-b border-slate-200 bg-[#F5F7FA] px-5 py-3">
              <PaytmProductLockup suffix="pakka" />
              <div className="flex items-center gap-2">
                <NpciUpiBadge />
                <button
                  type="button"
                  onClick={() => setCheckoutPhase("idle")}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-200/70"
                  aria-label="Close checkout"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-4 p-6 text-center">
              {/* Circular Payee Avatar + Verified Banking Name */}
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#002970] text-lg font-extrabold text-white shadow-sm">
                {pendingCheckout.payeeName
                  .split(" ")
                  .slice(0, 2)
                  .map((w) => w[0] || "")
                  .join("")
                  .toUpperCase()}
              </div>
              <div>
                <div className={`${seniorEase ? "text-xl" : "text-base"} font-extrabold text-[#101828]`}>
                  Paying {pendingCheckout.payeeName}
                </div>
                <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#00B976]" />
                  <span>Banking Name: {pendingCheckout.bankingName}</span>
                </div>
                <div className="mt-1 font-mono text-xs text-slate-500">{pendingCheckout.payeeVpa}</div>
              </div>

              {/* Oversized Editable Rupee Amount */}
              <div className="rounded-2xl border border-slate-200 bg-[#F5F7FA] px-4 py-4">
                <div className="flex items-center justify-center gap-1">
                  <span className={`${seniorEase ? "text-4xl" : "text-3xl"} font-extrabold text-[#002970]`}>
                    ₹
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={pendingCheckout.amountInr}
                    onChange={(e) => {
                      const nextAmt = Math.max(1, Number(e.target.value));
                      setAmountInr(nextAmt);
                      recordAmountEdit();
                      setPendingCheckout((prev) => (prev ? { ...prev, amountInr: nextAmt } : prev));
                    }}
                    className={`w-40 bg-transparent text-center font-extrabold tabular-nums text-[#002970] focus:outline-none ${
                      seniorEase ? "text-[44px] leading-none" : "text-4xl"
                    }`}
                  />
                </div>
                {seniorEase && (
                  <div className="mt-2 text-sm font-extrabold text-[#D92D20]">
                    Aapke khate se ₹{formatInr(pendingCheckout.amountInr)} katega
                  </div>
                )}
              </div>

              {/* Add a message pill */}
              <div className="flex justify-center">
                <input
                  value={pendingCheckout.remark}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRemark(val);
                    setPendingCheckout((prev) => (prev ? { ...prev, remark: val } : prev));
                  }}
                  placeholder="Add a message (optional)"
                  className="w-64 rounded-full border border-slate-200 bg-slate-50 px-4 py-1.5 text-center text-xs text-pakka-ink focus:border-[#00BAF2] focus:outline-none"
                />
              </div>

              {/* Balance / Panic Switch / Error Guards */}
              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-bold text-[#D92D20]">
                  {error}
                </div>
              )}

              {panicActive && pendingCheckout.direction === "DEBIT" && (
                <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-left text-xs space-y-2">
                  <div className="font-extrabold text-[#D92D20]">
                    Emergency Outbound Stop-Switch Active
                  </div>
                  <div className="text-slate-700">
                    All outgoing UPI debits are paused on your account while incoming credits remain active.
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const updated = await postSetPanicSwitch(false);
                      onWalletUpdated(updated);
                    }}
                    className="rounded-lg bg-[#002970] px-3 py-1.5 text-[11px] font-bold text-white"
                  >
                    Turn Off Stop-Switch to Continue
                  </button>
                </div>
              )}

              {pendingCheckout.direction === "DEBIT" && pendingCheckout.amountInr > displayBalance && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-900">
                  Insufficient balance in {pendingCheckout.bankCode} ..4821 (Available: ₹{formatInr(displayBalance)})
                </div>
              )}

              {/* Bottom Bank Strip & Pay CTA */}
              <div className="space-y-3 border-t border-slate-100 pt-4 text-left">
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <div>
                    <div className="font-bold text-[#002970]">
                      Pay from {pendingCheckout.bankCode} Bank ..4821
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Available Balance: ₹{formatInr(displayBalance)}
                    </div>
                  </div>
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#00BAF2] border border-slate-200">
                    UPI
                  </span>
                </div>
                <button
                  type="button"
                  disabled={
                    loading ||
                    pendingCheckout.amountInr <= 0 ||
                    (pendingCheckout.direction === "DEBIT" &&
                      (pendingCheckout.amountInr > displayBalance || panicActive))
                  }
                  onClick={() => void startPrePinCheck(pendingCheckout)}
                  className={`w-full rounded-2xl bg-[#00BAF2] font-extrabold text-white shadow-sm hover:opacity-95 disabled:opacity-50 ${
                    seniorEase ? "py-4 text-lg" : "py-3.5 text-base"
                  }`}
                >
                  {loading ? "Checking Safety..." : `Pay ₹${formatInr(pendingCheckout.amountInr)}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP C: AUTHENTIC NPCI 6-DIGIT UPI PIN SCREEN */}
      {checkoutPhase === "upi_pin" && pendingCheckout && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4">
          <div className="w-full max-w-[420px] overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
            {/* Top White NPCI Bank + UPI Bar */}
            <div className="flex items-center justify-between px-5 py-3.5 bg-white border-b border-slate-100">
              <span className="text-sm font-extrabold text-[#002970]">
                {pendingCheckout.bankCode} Bank
              </span>
              <div className="flex items-center gap-2">
                <NpciUpiBadge compact />
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutPhase("idle");
                    setPinDigits("");
                  }}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Navy Summary Strip */}
            <div className="flex items-center justify-between bg-[#002970] px-5 py-3 text-white">
              <div className="truncate pr-3">
                <div className="text-[10px] uppercase tracking-wider text-[#00BAF2] font-bold">To</div>
                <div className={`${seniorEase ? "text-base" : "text-sm"} font-extrabold truncate`}>
                  {pendingCheckout.payeeName}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-[10px] uppercase tracking-wider text-[#00BAF2] font-bold">Sending</div>
                <div className={`${seniorEase ? "text-lg" : "text-base"} font-extrabold tabular-nums`}>
                  ₹{formatInr(pendingCheckout.amountInr)}
                </div>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex items-center justify-between">
                <span className={`${seniorEase ? "text-sm" : "text-xs"} font-extrabold tracking-wider text-[#101828]`}>
                  ENTER 6-DIGIT UPI PIN
                </span>
                <button
                  type="button"
                  onClick={() => setShowPinDigits((s) => !s)}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#002970]"
                >
                  {showPinDigits ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {showPinDigits ? "HIDE" : "SHOW"}
                </button>
              </div>

              <div className="flex justify-center gap-2.5">
                {Array.from({ length: 6 }).map((_, idx) => {
                  const char = pinDigits[idx];
                  const filled = idx < pinDigits.length;
                  return (
                    <div
                      key={idx}
                      className={`flex h-12 w-11 items-center justify-center rounded-xl border-b-2 font-mono text-xl font-extrabold transition ${
                        filled
                          ? "border-[#002970] bg-sky-50 text-[#002970]"
                          : "border-slate-300 bg-[#F5F7FA] text-slate-400"
                      }`}
                    >
                      {filled ? (showPinDigits ? char : "•") : ""}
                    </div>
                  );
                })}
              </div>

              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-center text-xs font-bold text-[#D92D20]">
                  {error}
                </div>
              )}

              <div className="text-center font-mono text-[11px] text-slate-400">Test PIN: 123456</div>

              {/* Tactile NPCI Keypad */}
              <div className="grid grid-cols-3 gap-2 pt-1">
                {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      if (pinDigits.length < 6) setPinDigits((p) => p + d);
                    }}
                    className={`flex items-center justify-center rounded-xl border border-slate-200 bg-[#F5F7FA] font-mono font-bold text-[#002970] hover:bg-slate-200/70 ${
                      seniorEase ? "h-14 text-xl" : "h-12 text-lg"
                    }`}
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPinDigits((p) => p.slice(0, -1))}
                  className={`flex items-center justify-center rounded-xl border border-slate-200 bg-slate-100 text-[#002970] hover:bg-slate-200 ${
                    seniorEase ? "h-14" : "h-12"
                  }`}
                  aria-label="Backspace"
                >
                  <Delete className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (pinDigits.length < 6) setPinDigits((p) => p + "0");
                  }}
                  className={`flex items-center justify-center rounded-xl border border-slate-200 bg-[#F5F7FA] font-mono font-bold text-[#002970] hover:bg-slate-200/70 ${
                    seniorEase ? "h-14 text-xl" : "h-12 text-lg"
                  }`}
                >
                  0
                </button>
                <button
                  type="button"
                  disabled={pinDigits.length !== 6 || pinSubmitting}
                  onClick={() => void confirmPinPayment()}
                  aria-label="Submit UPI PIN"
                  className={`flex items-center justify-center rounded-xl bg-[#00BAF2] text-white shadow-sm hover:opacity-95 disabled:opacity-40 ${
                    seniorEase ? "h-14" : "h-12"
                  }`}
                >
                  <Check className="h-6 w-6 stroke-[3]" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP D: ANIMATED PROCESSING GRAPHIC (~850ms) */}
      {checkoutPhase === "processing" && pendingCheckout && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4">
          <div className="w-full max-w-[420px] rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-2xl space-y-6">
            <div className="relative mx-auto flex h-24 w-24 items-center justify-center">
              <span className="animate-paytm-ring absolute inset-0 rounded-full border-4 border-[#00BAF2]" />
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#002970] text-white font-extrabold text-sm tracking-wider">
                UPI
              </div>
            </div>
            <div>
              <div className="text-lg font-extrabold text-[#002970]">Processing Payment...</div>
              <div className="mt-1 text-xs font-medium text-slate-600">
                Contacting {pendingCheckout.bankCode} Bank via NPCI UPI for ₹
                {formatInr(pendingCheckout.amountInr)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP E: ICONIC ANIMATED GREEN-TICK PAID SUCCESSFULLY SCREEN */}
      {checkoutPhase === "success" && settledReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4">
          <div className="w-full max-w-[420px] overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
            <div className="bg-[#00B976] px-6 py-8 text-center text-white space-y-3">
              <div className="animate-paytm-tick-circle mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-white/20 ring-4 ring-white/40">
                <svg className="h-11 w-11 text-white" viewBox="0 0 52 52" fill="none">
                  <path
                    className="animate-paytm-tick-check"
                    d="M14 27L22 35L38 17"
                    stroke="currentColor"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <div className={`${seniorEase ? "text-4xl" : "text-3xl"} font-extrabold tabular-nums`}>
                ₹{formatInr(settledReceipt.amountInr)}
              </div>
              <div className={`${seniorEase ? "text-lg" : "text-base"} font-extrabold`}>
                Paid Successfully
              </div>
            </div>

            <div className="p-6 space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-[#F5F7FA] p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Paid To</span>
                  <span className="font-extrabold text-[#002970]">{settledReceipt.payeeName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Banking Name</span>
                  <span className="font-bold text-emerald-700">{settledReceipt.bankingName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">UPI ID</span>
                  <span className="font-mono text-pakka-ink">{settledReceipt.payeeVpa}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2">
                  <span className="text-slate-500">UPI Ref No (UTR)</span>
                  <span className="font-mono font-bold text-[#002970]">{settledReceipt.utr}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">From Account</span>
                  <span className="font-semibold text-pakka-ink">
                    {bankCode} Bank ..4821 · {settledReceipt.timestampLabel}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Bank SMS Alert</span>
                  <span
                    className={`font-bold ${
                      settledReceipt.smsDelivered ? "text-emerald-700" : "text-amber-700"
                    }`}
                  >
                    {settledReceipt.smsDelivered
                      ? "Bank SMS Sent"
                      : "Silent SMS Window: Protected in Passbook"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutPhase("idle");
                    onTabChange("passbook");
                  }}
                  className="rounded-xl border border-slate-300 bg-white py-3 text-xs font-extrabold text-[#002970] hover:bg-slate-50"
                >
                  View Passbook
                </button>
                <button
                  type="button"
                  onClick={() => setCheckoutPhase("idle")}
                  className="rounded-xl bg-[#00BAF2] py-3 text-xs font-extrabold text-white hover:opacity-95"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP B: PRE-PIN PROTECTION SHEET (CALM BLUE OR IMPERATIVE RED) */}
      {checkoutPhase === "pakka_guard" && verdict && verdict.action !== "FAST_LANE" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div
            className={`w-full max-w-lg space-y-3 rounded-2xl border-2 p-6 shadow-2xl ${
              verdict.ui_salience === "IMPERATIVE_RED_COMMAND"
                ? "border-pakka-red bg-white"
                : "border-pakka-calmBlue bg-white"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                {verdict.risk_tier === "HIGH" ? (
                  <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-pakka-red" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-pakka-calmBlue" />
                )}
                <div>
                  <div
                    className={`${seniorEase ? "text-xl" : "text-base"} font-extrabold leading-snug ${
                      verdict.risk_tier === "HIGH" ? "text-pakka-red" : "text-pakka-navy"
                    }`}
                  >
                    {verdict.vernacular_headline}
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-slate-500">
                    {verdict.ai_disclosure}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCheckoutPhase("idle");
                  setLastRes(null);
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-pakka-red">
                {error}
              </div>
            )}

            {verdict.sms_silent && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-pakka-red">
                Bank SMS Alert Band Hai: {verdict.sms_policy_note}
              </div>
            )}

            <p className={`${seniorEase ? "text-base" : "text-sm"} font-medium leading-relaxed text-pakka-ink`}>
              {verdict.vernacular_message}
            </p>

            {/* Voice + Collapsible Plain Hindi TreeSHAP Explanation */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setVoiceNote(speakVernacular(`${verdict.vernacular_headline}. ${verdict.vernacular_message}`).note)
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-pakka-navy"
              >
                <Volume2 className="h-3.5 w-3.5 text-pakka-cyan" /> Suniye (Audio)
              </button>
              {verdict.local_explanation?.plain_hindi_reasons &&
                verdict.local_explanation.plain_hindi_reasons.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowWhyStopped((s) => !s)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-pakka-navy"
                  >
                    {showWhyStopped ? "Hide Reasons" : "Kyun roka gaya?"}
                  </button>
                )}
              {voiceNote && <span className="text-[11px] text-slate-500">{voiceNote}</span>}
            </div>

            {showWhyStopped && verdict.local_explanation?.plain_hindi_reasons && (
              <ul className={`list-disc space-y-1 rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 pl-6 font-medium text-pakka-ink ${seniorEase ? "text-sm" : "text-xs"}`}>
                {verdict.local_explanation.plain_hindi_reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}

            {/* Live Pakka Parivar Co-Sign Wait Status */}
            {cosignStatus && (
              <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs font-bold text-pakka-navy">
                Pakka Parivar Family Guardian Check: <span className="font-mono">{cosignStatus}</span> (Balance hidden from guardian)
              </div>
            )}

            {/* Silent-Drain 1-Tap Recovery CTA */}
            {verdict.reason_codes.includes("SILENT_MICRO_DRAIN") && debitedTxns.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedUtrs(debitedTxns.slice(0, 2).map((t) => t.utr));
                  setClaimMode("passbook");
                  setCheckoutPhase("idle");
                  setLastRes(null);
                  onTabChange("passbook");
                }}
                className="w-full rounded-xl bg-pakka-navy py-2.5 text-xs font-extrabold text-white"
              >
                Recover the {Math.min(2, debitedTxns.length)} Drained UTRs (5-Day Claim PDF)
              </button>
            )}

            {/* Active Comprehension Micro-Check */}
            {verdict.polymorphic_attractor && (
              <div className="rounded-xl border border-red-200 bg-red-50/40 p-3">
                <div className="mb-2 text-xs font-bold text-pakka-ink">
                  {verdict.polymorphic_attractor.question_hi}
                </div>
                <div className="grid grid-cols-2 gap-2">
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
                          setAttractorNote("Aapne sahi pehchana. Safe rehne ke liye Safe-Exit chunein.");
                        }
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-pakka-ink hover:bg-slate-50"
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                {attractorNote && <div className="mt-1.5 text-xs font-bold text-pakka-red">{attractorNote}</div>}
              </div>
            )}

            {/* Pre-Debit AutoPay Revoke */}
            {verdict.pre_debit_hinglish_skip_card && (
              <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 text-xs">
                <div className="mb-2 font-medium">{verdict.pre_debit_hinglish_skip_card.title_hi}</div>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await postRevokeMandate(
                      BANK_TO_PSP[bankCode] || "@pthdfc",
                      pendingCheckout?.payeeVpa || payeeVpa,
                      pendingCheckout?.mandateMaxAmountInr || 499
                    );
                    setMandateRevokedMsg(res.message_hi);
                  }}
                  className="rounded-lg bg-pakka-navy px-3 py-1.5 text-xs font-bold text-white"
                >
                  {verdict.pre_debit_hinglish_skip_card.cta}
                </button>
                {mandateRevokedMsg && (
                  <div className="mt-2 rounded bg-emerald-100 px-2.5 py-1 font-bold text-emerald-800">
                    {mandateRevokedMsg}
                  </div>
                )}
              </div>
            )}

            {/* Modal Action Row */}
            <div className="flex flex-wrap gap-2 pt-1">
              {verdict.emergency_override_available && verdict.action === "SOFT_NUDGE" && pendingCheckout && (
                <button
                  type="button"
                  onClick={() => void startPrePinCheck({ ...pendingCheckout, emergencyOverride: true })}
                  className="rounded-xl bg-pakka-calmBlue px-4 py-2.5 text-xs font-bold text-white"
                >
                  Emergency Override: Proceed to PIN
                </button>
              )}

              {verdict.safe_exit_pause_available && (
                <button
                  type="button"
                  onClick={() => void triggerSafeExitAndShield(verdict.reason_codes, "USER_SAFE_EXIT_PAUSE")}
                  className="rounded-xl bg-pakka-red px-4 py-2.5 text-xs font-bold text-white"
                >
                  Safe-Exit Pause
                </button>
              )}

              <button
                type="button"
                onClick={onOpenHumanModal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-bold text-pakka-ink"
              >
                <PhoneCall className="h-3.5 w-3.5" /> Talk to a Human
              </button>

              {verdict.risk_tier === "HIGH" && (!verdict.polymorphic_attractor || comprehensionPassed) && (
                <div className="flex w-full flex-wrap gap-2 pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setPinIntentMode("HOLD_TO_SETTLE");
                      setCheckoutPhase("upi_pin");
                    }}
                    className="flex-1 rounded-xl bg-[#D97706] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-amber-700"
                  >
                    Proceed via Reversible Hold-to-Settle Vault (Safe Cool-Off)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPinIntentMode("INSTANT");
                      setCheckoutPhase("upi_pin");
                    }}
                    className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[11px] font-bold text-pakka-red hover:bg-red-100"
                  >
                    Instant PIN Override
                  </button>
                </div>
              )}
            </div>

            {verdict.risk_tier === "HIGH" && (
              <div className="rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-[11px] font-medium text-slate-600">
                Optional Protection: Paytm Payment Protect by HDFC ERGO (from Rs.30/yr) - shown only after an alert.
              </div>
            )}
          </div>
        </div>
      )}

      {/* STEP 5B: PROTECTED HOLD-TO-SETTLE ACTIVE MODAL */}
      {checkoutPhase === "hold_active" && activeHoldLease && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4">
          <div className="w-full max-w-[420px] overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
            <div
              className={`px-6 py-7 text-center text-white space-y-2.5 ${
                activeHoldLease.status === "AUTO_ABORTED_MULE_CONVERGENCE" ||
                activeHoldLease.status === "RECALLED_BY_USER"
                  ? "bg-[#00B976]"
                  : "bg-[#D97706]"
              }`}
            >
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-white/20 ring-4 ring-white/35">
                <ShieldCheck className="h-9 w-9 text-white" />
              </div>
              <div className={`${seniorEase ? "text-4xl" : "text-3xl"} font-extrabold tabular-nums`}>
                ₹{formatInr(activeHoldLease.amount_inr)}
              </div>
              <div className="text-sm font-extrabold">
                {activeHoldLease.status === "AUTO_ABORTED_MULE_CONVERGENCE"
                  ? "Auto-Aborted by Mule Daemon - Funds Returned!"
                  : activeHoldLease.status === "RECALLED_BY_USER"
                    ? "Recalled Safely - ₹0 Loss!"
                    : "Protected Hold Active - Funds Safe in Your Account"}
              </div>
              {activeHoldLease.status === "RESERVED_HOLD" && (
                <div className="inline-block rounded-full bg-black/20 px-3 py-1 font-mono text-xs font-bold">
                  00:{String(activeHoldLease.remaining_seconds).padStart(2, "0")} cool-off countdown
                </div>
              )}
            </div>

            <div className="p-6 space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-[#F5F7FA] p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Lease ID</span>
                  <span className="font-mono font-bold text-[#002970]">{activeHoldLease.lease_id}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Payee</span>
                  <span className="font-bold text-pakka-ink">{activeHoldLease.payee_name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Purpose Code</span>
                  <span className="font-mono text-pakka-navy">{activeHoldLease.purpose_code}</span>
                </div>
                <div className="border-t border-slate-200 pt-2 text-[11px] font-semibold text-slate-700">
                  {activeHoldLease.status === "RESERVED_HOLD"
                    ? "Background Mule Watcher Monitoring Payee - Recall anytime at zero cost."
                    : activeHoldLease.resolution_note}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {activeHoldLease.status === "RESERVED_HOLD" ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await postRecallHold(activeHoldLease.lease_id, "USER");
                      onWalletUpdated(res.wallet);
                      setActiveHoldLease(res.lease);
                    }}
                    className="rounded-xl bg-[#D92D20] py-3 text-xs font-extrabold text-white hover:bg-red-700"
                  >
                    Recall ₹{formatInr(activeHoldLease.amount_inr)} Now
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCheckoutPhase("idle");
                      onTabChange("passbook");
                    }}
                    className="rounded-xl border border-slate-300 bg-white py-3 text-xs font-extrabold text-[#002970]"
                  >
                    View Passbook
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCheckoutPhase("idle")}
                  className="rounded-xl bg-[#002970] py-3 text-xs font-extrabold text-white"
                >
                  Done (Monitor on Home)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
