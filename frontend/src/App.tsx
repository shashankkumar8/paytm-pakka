import React, { useCallback, useEffect, useState } from "react";
import {
  EvaluateResponse,
  PaymentIntentPayload,
  WalletState,
  getDpdpConsents,
  getHealth,
  getPendingCosign,
  getPublicKey,
  getWalletState,
  postEraseDpdpOptional,
  postEvaluate,
  postResetWallet,
  postResolveCosign,
  postSetPanicSwitch,
  postSetTrustedContact,
  postSimulateSilentProbes,
  postUpdateDpdpConsents,
  resetAuditDemo,
} from "./api";
import {
  ConsumerSurface,
  ConsumerTab,
  SandboxInjectionPayload,
} from "./components/ConsumerSurface";
import { RiskOpsConsole } from "./components/RiskOpsConsole";

interface PendingCosignEnvelope {
  trusted_contact: {
    name: string;
    mobile: string;
    relationship: string;
    cosign_threshold_inr: number;
  } | null;
  pending: {
    request_id: string;
    payee_name: string;
    amount_inr: number;
    risk_reason: string;
    status: "PENDING" | "APPROVED" | "REJECTED";
    guardian_name: string;
    owner_balance_visible: boolean;
    guardian_liability: string;
  } | null;
  owner_balance_visible: boolean;
  guardian_liability: string;
}

interface DpdpState {
  framework: string;
  consents: Record<string, boolean>;
  optional_advisory_logs_count: number;
  last_erasure_utc: string | null;
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `pk-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

const DPDP_LABELS: Record<string, { title: string; desc: string; locked?: boolean }> = {
  pre_pin_core_safety: {
    title: "Pre-PIN Safety Gate (Mandatory Core)",
    desc: "Synchronous ONNX and graph check required to pause suspected fraud before UPI PIN entry.",
    locked: true,
  },
  scam_advisory_bank_export: {
    title: "Share Pre-PIN Advisory Logs with Sponsor Bank",
    desc: "Off by default. Warning events stay user-owned unless explicitly exported in a 5-day claim.",
  },
  voice_accessibility_prompts: {
    title: "Spoken Hindi Pre-PIN Audio Guidance",
    desc: "Local Web Speech synthesis in the browser when a high-risk transfer pauses.",
  },
  behavioral_session_cadence_ram_only: {
    title: "RAM-Only Session Hesitation & Blur Signals",
    desc: "Ephemeral session cadence counters discarded immediately after evaluation; never saved to disk.",
  },
};

export default function App() {
  const isFamilyMode =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("mode") === "family";

  // Surface & Consumer navigation
  const [surface, setSurface] = useState<"consumer" | "ops">("consumer");
  const [consumerMode, setConsumerMode] = useState<"consumer" | "business">("consumer");
  const [consumerTab, setConsumerTab] = useState<ConsumerTab>("pay");
  const [seniorEase, setSeniorEase] = useState<boolean>(false);

  // Core account & policy context
  const [simDate, setSimDate] = useState<string>("2027-01-02");
  const [bankCode, setBankCode] = useState<PaymentIntentPayload["bank_code"]>("HDFC");
  const [channel, setChannel] = useState<PaymentIntentPayload["channel"]>("UPI");
  const [direction, setDirection] = useState<PaymentIntentPayload["direction"]>("DEBIT");

  // Live backend state
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [health, setHealth] = useState<{
    status: string;
    onnx_ready: boolean;
    policy_version: string;
    fail_open_events_count?: number;
  } | null>(null);
  const [publicKeyHex, setPublicKeyHex] = useState<string>("");
  const [lastResponse, setLastResponse] = useState<EvaluateResponse | null>(null);
  const [latestSignedPack, setLatestSignedPack] = useState<Record<string, unknown> | null>(null);
  const [sandboxSignal, setSandboxSignal] = useState<SandboxInjectionPayload | null>(null);

  // Drawers & modals
  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const [presenterDrawerOpen, setPresenterDrawerOpen] = useState(false);
  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [dpdpModalOpen, setDpdpModalOpen] = useState(false);
  const [humanModalOpen, setHumanModalOpen] = useState(false);

  // Family Guard standalone state
  const [cosignEnv, setCosignEnv] = useState<PendingCosignEnvelope | null>(null);
  const [cosignFeedback, setCosignFeedback] = useState<string | null>(null);

  // Trusted contact form state
  const [guardianName, setGuardianName] = useState("Rajesh Sharma (Son)");
  const [guardianMobile, setGuardianMobile] = useState("9820012345");
  const [guardianRel, setGuardianRel] = useState("Son");
  const [guardianThreshold, setGuardianThreshold] = useState("10000");
  const [guardianSaving, setGuardianSaving] = useState(false);
  const [guardianMsg, setGuardianMsg] = useState<string | null>(null);

  // DPDP Privacy Vault state
  const [dpdpState, setDpdpState] = useState<DpdpState | null>(null);
  const [dpdpMsg, setDpdpMsg] = useState<string | null>(null);

  // Presenter action status
  const [presenterBusy, setPresenterBusy] = useState(false);
  const [presenterStatus, setPresenterStatus] = useState<string | null>(null);

  const refreshCore = useCallback(async () => {
    try {
      const [h, w, pk] = await Promise.all([
        getHealth().catch(() => null),
        getWalletState().catch(() => null),
        getPublicKey().catch(() => null),
      ]);
      if (h) setHealth(h);
      if (w) {
        setWallet(w);
        setBankCode(w.bank_code);
      }
      if (pk?.public_key_hex) setPublicKeyHex(pk.public_key_hex);
    } catch {
      // Offline badge in header reflects unreachable backend honestly
    }
  }, []);

  useEffect(() => {
    refreshCore();
  }, [refreshCore]);

  // Keyboard shortcut Ctrl+Shift+S opens the discreet Presenter Drawer
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey && e.shiftKey && (e.key === "S" || e.key === "s")) {
        e.preventDefault();
        setPresenterDrawerOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Poll pending Pakka Parivar co-sign requests every 1s when ?mode=family is active
  useEffect(() => {
    if (!isFamilyMode) return;
    let mounted = true;
    const loadCosign = async () => {
      try {
        const res = await getPendingCosign();
        if (mounted) setCosignEnv(res as PendingCosignEnvelope);
      } catch {
        // Ignore transient poll errors
      }
    };
    loadCosign();
    const timer = window.setInterval(loadCosign, 1000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [isFamilyMode]);

  // Load DPDP consent ledger when Privacy Vault opens
  const openPrivacyVault = async () => {
    setDpdpModalOpen(true);
    setDpdpMsg(null);
    try {
      const res = await getDpdpConsents();
      setDpdpState(res as DpdpState);
    } catch {
      setDpdpMsg("Unable to fetch DPDP consent store from backend.");
    }
  };

  const handleToggleDpdp = async (key: string, nextVal: boolean) => {
    if (key === "pre_pin_core_safety") return;
    try {
      const res = await postUpdateDpdpConsents({ [key]: nextVal });
      setDpdpState((prev) =>
        prev ? { ...prev, consents: res.consents as Record<string, boolean> } : prev
      );
      setDpdpMsg(`Consent updated: ${key}`);
    } catch {
      setDpdpMsg("Failed to update consent preference.");
    }
  };

  const handleEraseDpdpOptional = async () => {
    try {
      const res = await postEraseDpdpOptional();
      const fresh = await getDpdpConsents();
      setDpdpState(fresh as DpdpState);
      setDpdpMsg(
        `Erased ${res.erased_optional_logs ?? 0} optional advisory log entries (DPDP Rule 14).`
      );
    } catch {
      setDpdpMsg("Erasure request failed.");
    }
  };

  const handleSaveTrustedContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardianSaving(true);
    setGuardianMsg(null);
    try {
      const updated = await postSetTrustedContact({
        name: guardianName.trim(),
        mobile: guardianMobile.trim(),
        relationship: guardianRel.trim() || "Family Guardian",
        cosign_threshold_inr: Number(guardianThreshold) || 10000,
      });
      setWallet(updated);
      setGuardianMsg("Trusted family guardian linked with zero balance visibility.");
    } catch (err) {
      setGuardianMsg(err instanceof Error ? err.message : "Failed to save guardian.");
    } finally {
      setGuardianSaving(false);
    }
  };

  const handleTogglePanicSwitch = async () => {
    if (!wallet) return;
    try {
      const next = !wallet.panic_stop_switch_active;
      const updated = await postSetPanicSwitch(next);
      setWallet(updated);
    } catch {
      // Keep current state on failure
    }
  };

  const handleBankChange = (nextBank: PaymentIntentPayload["bank_code"]) => {
    setBankCode(nextBank);
    setWallet((prev) => (prev ? { ...prev, bank_code: nextBank } : prev));
  };

  // Presenter Drawer handlers
  const handleFireSilentProbesAndThirdDebit = async () => {
    setPresenterBusy(true);
    setPresenterStatus(null);
    try {
      const probeRes = await postSimulateSilentProbes({
        sender_id: "consumer_demo_01",
        bank_code: bankCode,
        channel,
        sim_date: simDate,
        probe_amount_inr: 499,
      });
      setWallet(probeRes.wallet);

      const thirdPayload: PaymentIntentPayload = {
        idempotency_key: makeUuid(),
        sender_id: "consumer_demo_01",
        payee_vpa: "fresh.drain99@okhdfcbank",
        amount_inr: 499,
        bank_code: bankCode,
        direction: "DEBIT",
        channel,
        psp_handle: "@pthdfc",
        user_segment: "tier3",
        sim_date: simDate,
        is_new_payee: true,
        is_collect_request: false,
        qr_from_gallery: false,
        is_autopay_mandate: false,
        mandate_max_amount_inr: 0,
        mandate_frequency: "NONE",
        app_switch_blur_count: 1,
        vpa_pasted_flag: false,
        amount_edit_count: 0,
        inter_digit_hesitation_ms: 420,
        screen_share_active: false,
        dot_fri_risk: false,
        is_verified_essential_mcc: false,
        odd_hour_flag: false,
        remark: "",
        emergency_override: false,
        trusted_guardian_consented: false,
        benchmark_mode: false,
      };
      const evalRes = await postEvaluate(thirdPayload);
      setLastResponse(evalRes);
      setSurface("consumer");
      setConsumerMode("consumer");
      setConsumerTab("pay");
      setSandboxSignal({
        type: "silent_probes_ready",
        nonce: Date.now(),
        amount: 499,
        payeeVpa: "fresh.drain99@okhdfcbank",
        payeeName: "Unknown Utility Collect",
        verdictRes: evalRes,
      });
      setPresenterStatus(
        `Fired 2 x Rs.499 silent probes (${simDate}) and evaluated 3rd debit (${evalRes.pakka_verdict?.action}).`
      );
      setPresenterDrawerOpen(false);
    } catch (err) {
      setPresenterStatus(err instanceof Error ? err.message : "Probe sequence failed.");
    } finally {
      setPresenterBusy(false);
    }
  };

  const handleSimulateCoercionCall = () => {
    setSurface("consumer");
    setConsumerMode("consumer");
    setConsumerTab("pay");
    setSandboxSignal({
      type: "coercion",
      nonce: Date.now(),
      amount: 35000,
      payeeVpa: "kyc.arrest.desk@okicici",
      payeeName: "Cyber Desk Verification",
      vpaPasted: true,
      appSwitches: 4,
    });
    setPresenterDrawerOpen(false);
  };

  const handleResetWalletAndAudit = async () => {
    setPresenterBusy(true);
    setPresenterStatus(null);
    try {
      const [w] = await Promise.all([postResetWallet(bankCode), resetAuditDemo()]);
      setWallet(w);
      setLastResponse(null);
      setLatestSignedPack(null);
      const h = await getHealth().catch(() => null);
      if (h) setHealth(h);
      setPresenterStatus("Wallet balance (Rs.62,450), passbook, SMS inbox, and Sakshya audit chain reset.");
    } catch (err) {
      setPresenterStatus(err instanceof Error ? err.message : "Reset failed.");
    } finally {
      setPresenterBusy(false);
    }
  };

  const handleFamilyDecision = async (decision: "APPROVE" | "REJECT") => {
    if (!cosignEnv?.pending?.request_id) return;
    try {
      const res = await postResolveCosign(cosignEnv.pending.request_id, decision);
      setCosignFeedback(
        decision === "REJECT"
          ? "Blocked! Pre-PIN approval denied. Payment cannot proceed."
          : "Approved by Family Guardian. Payer can now proceed to UPI PIN."
      );
      setCosignEnv((prev) =>
        prev
          ? {
              ...prev,
              pending: res.request ?? prev.pending,
            }
          : prev
      );
    } catch (err) {
      setCosignFeedback(err instanceof Error ? err.message : "Decision failed.");
    }
  };

  // Standalone ?mode=family Guardian View
  if (isFamilyMode) {
    const pending = cosignEnv?.pending;
    return (
      <div className="min-h-screen bg-[#F5F7FA] text-[#101828] flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xl font-extrabold tracking-tight text-[#002970]">Paytm</span>
            <svg
              className="w-4 h-4 text-[#00BAF2]"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
            </svg>
            <span className="text-xl font-extrabold tracking-tight text-[#002970]">Pakka Parivar</span>
          </div>
          <a
            href="/"
            className="text-xs font-semibold text-[#002970] border border-slate-300 rounded-full px-4 py-1.5 hover:bg-slate-50"
          >
            Back to Paytm Home
          </a>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-lg p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#00BAF2]">
                  Family Guard Co-Sign Console
                </p>
                <h1 className="text-lg font-extrabold text-[#002970]">
                  {cosignEnv?.trusted_contact?.name || "Trusted Guardian"}
                </h1>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-700">
                Live Sync 1s
              </span>
            </div>

            <div className="rounded-xl bg-[#F5F7FA] border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700 font-medium">
              Account Balance Hidden | Zero Financial Liability
            </div>

            {pending && pending.status === "PENDING" ? (
              <div className="rounded-2xl border-2 border-[#D92D20] bg-red-50/40 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded bg-[#D92D20] text-white text-[10px] font-bold uppercase tracking-wide">
                    High-Risk Co-Sign Alert
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{pending.request_id}</span>
                </div>
                <div>
                  <p className="text-xs text-slate-600">Transfer Requested To</p>
                  <p className="text-lg font-extrabold text-[#101828]">{pending.payee_name}</p>
                  <p className="text-3xl font-extrabold text-[#D92D20] mt-1">
                    ₹{pending.amount_inr.toLocaleString("en-IN")}
                  </p>
                </div>
                <div className="rounded-xl bg-white border border-red-200 p-3 text-xs text-slate-700">
                  <span className="font-bold text-[#D92D20]">Risk Reason: </span>
                  {pending.risk_reason}
                </div>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => handleFamilyDecision("REJECT")}
                    className="py-3 rounded-xl bg-[#D92D20] text-white text-sm font-bold hover:bg-red-700"
                  >
                    Block Payment
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFamilyDecision("APPROVE")}
                    className="py-3 rounded-xl border border-slate-300 bg-white text-[#002970] text-sm font-bold hover:bg-slate-50"
                  >
                    Approve
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-[#F5F7FA] p-6 text-center space-y-2">
                <p className="text-sm font-bold text-[#002970]">
                  {pending ? `Last Decision: ${pending.status}` : "No pending high-risk co-sign requests"}
                </p>
                <p className="text-xs text-slate-600">
                  Waiting for flagged transfers above threshold. You never see the account balance
                  or transaction history.
                </p>
              </div>
            )}

            {cosignFeedback && (
              <div className="rounded-xl bg-sky-50 border border-sky-200 px-3.5 py-2.5 text-xs font-semibold text-[#002970]">
                {cosignFeedback}
              </div>
            )}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-[#101828] flex flex-col">
      {/* Authentic paytm.com Sticky White Navbar */}
      <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200/80 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
          {/* Left: Paytm <red-heart> UPI Lockup */}
          <button
            type="button"
            onClick={() => {
              setSurface("consumer");
              setConsumerMode("consumer");
              setConsumerTab("pay");
            }}
            className="flex items-center gap-1.5 text-left shrink-0"
          >
            <span className="text-[22px] font-extrabold tracking-tight text-[#002970]">
              Paytm
            </span>
            <svg
              className="w-4 h-4 text-[#D92D20]"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
            </svg>
            <span className="text-[19px] font-extrabold tracking-tight text-[#00BAF2]">
              UPI
            </span>
          </button>

          {/* Center Navigation Links */}
          <nav className="hidden lg:flex items-center gap-6 text-[13px] font-bold text-[#101828]">
            <button
              type="button"
              onClick={() => {
                setSurface("consumer");
                setConsumerMode("consumer");
                setConsumerTab("pay");
              }}
              className={`py-1 transition-colors ${
                surface === "consumer" && consumerMode === "consumer" && consumerTab === "pay"
                  ? "text-[#00BAF2]"
                  : "hover:text-[#002970]"
              }`}
            >
              Payments &amp; UPI
            </button>
            <button
              type="button"
              onClick={() => {
                setSurface("consumer");
                setConsumerMode("consumer");
                setConsumerTab("autopay");
              }}
              className={`py-1 transition-colors ${
                surface === "consumer" && consumerMode === "consumer" && consumerTab === "autopay"
                  ? "text-[#00BAF2]"
                  : "hover:text-[#002970]"
              }`}
            >
              AutoPay &amp; Guard
            </button>
            <button
              type="button"
              onClick={() => {
                setSurface("consumer");
                setConsumerMode("consumer");
                setConsumerTab("passbook");
              }}
              className={`py-1 transition-colors ${
                surface === "consumer" && consumerMode === "consumer" && consumerTab === "passbook"
                  ? "text-[#00BAF2]"
                  : "hover:text-[#002970]"
              }`}
            >
              Balance &amp; History
            </button>
            <button
              type="button"
              onClick={() => {
                setSurface("consumer");
                setConsumerMode("business");
              }}
              className={`py-1 transition-colors ${
                surface === "consumer" && consumerMode === "business"
                  ? "text-[#00BAF2]"
                  : "hover:text-[#002970]"
              }`}
            >
              Paytm for Business
            </button>
            <button
              type="button"
              onClick={() => setSurface("ops")}
              className={`py-1 transition-colors ${
                surface === "ops" ? "text-[#00BAF2]" : "hover:text-[#002970]"
              }`}
            >
              Paytm Protect
            </button>
          </nav>

          {/* Right Controls: Senior Ease, Family Guard, Risk Ops toggle, Account Pill */}
          <div className="flex items-center gap-2 shrink-0">
            {!health && (
              <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                API Offline
              </span>
            )}
            <button
              type="button"
              onClick={() => setSeniorEase((s) => !s)}
              aria-pressed={seniorEase}
              className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                seniorEase
                  ? "bg-[#002970] text-white border-[#002970]"
                  : "bg-white text-[#002970] border-slate-200 hover:border-[#00BAF2]"
              }`}
              title="Toggle Senior-First High-Contrast Large Text Mode"
            >
              Senior Ease{seniorEase ? ": ON" : ""}
            </button>
            <a
              href="/?mode=family"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center px-3 py-1.5 rounded-full border border-slate-200 bg-slate-50 text-xs font-bold text-[#002970] hover:border-[#00BAF2]"
            >
              Family Guard
            </a>
            {surface === "ops" && (
              <button
                type="button"
                onClick={() => setSurface("consumer")}
                className="px-3 py-1.5 rounded-full text-xs font-bold bg-[#00BAF2] text-white border border-[#00BAF2]"
              >
                Consumer App
              </button>
            )}
            <button
              type="button"
              onClick={() => setAccountDrawerOpen(true)}
              className="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#002970] text-white text-xs font-bold hover:bg-[#001C4D] transition-colors"
            >
              <span className="w-2 h-2 rounded-full bg-[#00BAF2]" />
              <span>
                {wallet?.bank_code || bankCode} ..4821 · ₹
                {(wallet?.balance_inr ?? 62450).toLocaleString("en-IN")}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Surface */}
      <main className="flex-1 py-6">
        {surface === "consumer" ? (
          <ConsumerSurface
            mode={consumerMode}
            activeTab={consumerTab}
            onTabChange={setConsumerTab}
            onSwitchToBusiness={() => setConsumerMode("business")}
            onOpenFamilySetup={() => {
              setGuardianMsg(null);
              setFamilyModalOpen(true);
            }}
            onOpenPrivacyVault={openPrivacyVault}
            onOpenHumanModal={() => setHumanModalOpen(true)}
            simDate={simDate}
            bankCode={bankCode}
            onBankCodeChange={handleBankChange}
            channel={channel}
            direction={direction}
            wallet={wallet}
            onWalletUpdated={setWallet}
            onVerdict={(res) => setLastResponse(res)}
            onClaimGenerated={(pack) => setLatestSignedPack(pack)}
            sandboxSignal={sandboxSignal}
            seniorEase={seniorEase}
          />
        ) : (
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <RiskOpsConsole
              lastResponse={lastResponse}
              latestSignedPack={latestSignedPack}
              publicKeyHex={publicKeyHex}
              failOpenEventsCount={health?.fail_open_events_count}
            />
          </div>
        )}
      </main>

      {/* Quiet Product Footer with Discreet Sandbox Link */}
      <footer className="border-t border-slate-200 bg-white mt-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-3 text-xs text-[#475467]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-bold text-[#002970]">Paytm Pakka UPI Shield</span>
            <span>Aligned with RBI June 24, 2026 Directions &amp; DPDP Rules 2025</span>
            {health && (
              <span className="font-mono text-[11px] text-emerald-700">
                ONNX Ready | Policy {health.policy_version}
              </span>
            )}
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={openPrivacyVault}
              className="hover:text-[#002970] underline decoration-slate-300"
            >
              Privacy Vault
            </button>
            <button
              type="button"
              onClick={() => setHumanModalOpen(true)}
              className="hover:text-[#002970] underline decoration-slate-300"
            >
              24x7 Fraud Helpline
            </button>
            <button
              type="button"
              onClick={() => setPresenterDrawerOpen(true)}
              className="text-slate-400 hover:text-[#002970] transition-colors"
              title="Open Sandbox Controls (Ctrl+Shift+S)"
            >
              Sandbox Controls
            </button>
          </div>
        </div>
      </footer>

      {/* Account & Bank Alerts Slide-Over Drawer */}
      {accountDrawerOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
          <div className="w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-[#002970] text-white">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#00BAF2] font-bold">
                  Linked Savings &amp; Alerts
                </p>
                <h2 className="text-base font-extrabold">
                  {wallet?.account_label || `${bankCode} Savings ..4821`}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAccountDrawerOpen(false)}
                className="px-2.5 py-1 rounded-lg bg-white/10 text-xs font-bold hover:bg-white/20"
              >
                Close
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Balance & Bank Switcher */}
              <div className="rounded-2xl bg-[#F5F7FA] border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-600">Available Balance</span>
                  <span className="text-xl font-extrabold text-[#002970]">
                    ₹{(wallet?.balance_inr ?? 62450).toLocaleString("en-IN")}
                  </span>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">
                    Active Remitter Bank
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(["HDFC", "ICICI", "CANARA", "SBI"] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => handleBankChange(b)}
                        className={`py-1.5 rounded-lg text-xs font-bold border ${
                          bankCode === b
                            ? "bg-[#002970] text-white border-[#002970]"
                            : "bg-white text-slate-700 border-slate-200"
                        }`}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Silent-SMS Summary */}
              {wallet && wallet.silent_window_summary.silent_debit_count > 0 && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 space-y-1">
                  <p className="text-xs font-extrabold text-amber-900">
                    Silent SMS Window Active ({wallet.silent_window_summary.silent_debit_count} hidden debits)
                  </p>
                  <p className="text-xs text-amber-800">
                    ₹{wallet.silent_window_summary.silent_debit_total_inr.toLocaleString("en-IN")} debited
                    without bank SMS ({wallet.silent_window_summary.last_reason}).
                  </p>
                </div>
              )}

              {/* Emergency Panic Stop-Switch */}
              <div className="rounded-2xl border border-slate-200 p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-[#002970]">Emergency Outbound Stop-Switch</p>
                  <p className="text-xs text-slate-600">
                    Blocks all outgoing UPI debits immediately while allowing incoming credits.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleTogglePanicSwitch}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 ${
                    wallet?.panic_stop_switch_active
                      ? "bg-[#D92D20] text-white"
                      : "bg-slate-100 text-[#002970] border border-slate-300"
                  }`}
                >
                  {wallet?.panic_stop_switch_active ? "ACTIVE (ON)" : "Enable"}
                </button>
              </div>

              {/* Quick Governance Links */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setAccountDrawerOpen(false);
                    setFamilyModalOpen(true);
                  }}
                  className="p-3 rounded-xl border border-slate-200 text-left hover:border-[#00BAF2]"
                >
                  <p className="text-xs font-bold text-[#002970]">Pakka Parivar</p>
                  <p className="text-[11px] text-slate-500">
                    {wallet?.trusted_contact ? wallet.trusted_contact.name : "Link family guardian"}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAccountDrawerOpen(false);
                    openPrivacyVault();
                  }}
                  className="p-3 rounded-xl border border-slate-200 text-left hover:border-[#00BAF2]"
                >
                  <p className="text-xs font-bold text-[#002970]">DPDP Privacy Vault</p>
                  <p className="text-[11px] text-slate-500">Manage consents &amp; erasure</p>
                </button>
              </div>

              {/* Phone Bank SMS Inbox */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Phone Bank SMS Inbox ({wallet?.sms_inbox.length ?? 0})
                  </h3>
                  <span className="font-mono text-[11px] text-slate-500">{simDate}</span>
                </div>
                {wallet && wallet.sms_inbox.length > 0 ? (
                  <div className="space-y-2">
                    {wallet.sms_inbox.map((sms) => (
                      <div
                        key={sms.sms_id}
                        className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between text-[11px] font-bold text-[#002970]">
                          <span>{sms.sender}</span>
                          <span className="font-mono text-slate-500">{sms.date}</span>
                        </div>
                        <p className="text-xs text-slate-700 leading-relaxed">{sms.body}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
                    No bank SMS received in inbox yet. Small debits under silent-SMS bank rules do
                    not generate SMS alerts.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hidden Presenter Simulation Drawer (Ctrl+Shift+S or Footer Link) */}
      {presenterDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-[1px]">
          <div className="w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-[#001C4D] text-white">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[#00BAF2]">
                  Ctrl+Shift+S Presenter Sandbox
                </p>
                <h2 className="text-base font-extrabold">Scenario &amp; Artifact Controls</h2>
              </div>
              <button
                type="button"
                onClick={() => setPresenterDrawerOpen(false)}
                className="px-2.5 py-1 rounded-lg bg-white/10 text-xs font-bold hover:bg-white/20"
              >
                Close
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {/* Policy Date Switch */}
              <div className="space-y-2">
                <label className="block font-bold uppercase tracking-wider text-slate-500">
                  Policy Effective Date
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { d: "2026-12-19", label: "Dec 19, 2026 (Pre-RBI)" },
                    { d: "2027-01-02", label: "Jan 2, 2027 (HDFC/Canara)" },
                    { d: "2027-01-07", label: "Jan 7, 2027 (ICICI)" },
                  ].map((item) => (
                    <button
                      key={item.d}
                      type="button"
                      onClick={() => setSimDate(item.d)}
                      className={`p-2 rounded-xl border text-left font-bold ${
                        simDate === item.d
                          ? "bg-[#002970] text-white border-[#002970]"
                          : "bg-[#F5F7FA] text-slate-700 border-slate-200"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Channel & Direction */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Channel
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(["UPI", "CARD_IMPS"] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setChannel(c)}
                        className={`py-1.5 rounded-lg font-bold border ${
                          channel === c
                            ? "bg-[#00BAF2] text-white border-[#00BAF2]"
                            : "bg-white text-slate-700 border-slate-200"
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Direction
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(["DEBIT", "CREDIT"] as const).map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => setDirection(dir)}
                        className={`py-1.5 rounded-lg font-bold border ${
                          direction === dir
                            ? "bg-[#00BAF2] text-white border-[#00BAF2]"
                            : "bg-white text-slate-700 border-slate-200"
                        }`}
                      >
                        {dir}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Guided Attack Simulations */}
              <div className="space-y-2.5">
                <p className="font-bold uppercase tracking-wider text-slate-500">
                  Live Threat Walkthroughs
                </p>
                <button
                  type="button"
                  disabled={presenterBusy}
                  onClick={handleFireSilentProbesAndThirdDebit}
                  className="w-full py-2.5 px-3.5 rounded-xl bg-[#002970] text-white font-bold text-left hover:bg-[#001C4D] disabled:opacity-60"
                >
                  Fire 2 Silent ₹499 Background Probes + Attempt 3rd Debit
                </button>
                <button
                  type="button"
                  onClick={handleSimulateCoercionCall}
                  className="w-full py-2.5 px-3.5 rounded-xl border border-[#D92D20] bg-red-50 text-[#D92D20] font-bold text-left hover:bg-red-100"
                >
                  Simulate Incoming Coercion Call (₹35,000 Mule)
                </button>
                <a
                  href="/?mode=family"
                  target="_blank"
                  rel="noreferrer"
                  className="block w-full py-2.5 px-3.5 rounded-xl border border-slate-200 bg-[#F5F7FA] text-[#002970] font-bold hover:border-[#00BAF2]"
                >
                  Open Pakka Parivar Family Guard Window (?mode=family)
                </a>
              </div>

              {/* Downloadable Real QR & Screenshot Artifacts */}
              <div className="space-y-2">
                <p className="font-bold uppercase tracking-wider text-slate-500">
                  Download Real Test Artifacts (PNG)
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  {[
                    {
                      href: "/api/v1/upi/sample-qr/safe_kirana",
                      label: "QR: Safe Kirana Merchant (Unsigned/Saved)",
                    },
                    {
                      href: "/api/v1/upi/sample-qr/gallery_refund_spoof",
                      label: "QR: Gallery Refund Spoof (Paytm KYC Lure)",
                    },
                    {
                      href: "/api/v1/upi/sample-qr/hidden_autopay_mandate",
                      label: "QR: Hidden AutoPay Mandate (₹1 -> ₹499/mo)",
                    },
                    {
                      href: "/api/v1/merchant/sample-receipt/genuine",
                      label: "Receipt PNG: Genuine Paytm TPAP Screenshot",
                    },
                    {
                      href: "/api/v1/merchant/sample-receipt/forged",
                      label: "Receipt PNG: FakePay ELA-Tampered Screenshot",
                    },
                  ].map((item) => (
                    <a
                      key={item.href}
                      href={item.href}
                      download
                      className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-[#F5F7FA] font-semibold text-[#002970] flex items-center justify-between"
                    >
                      <span>{item.label}</span>
                      <span className="font-mono text-[10px] text-[#00BAF2]">PNG</span>
                    </a>
                  ))}
                </div>
              </div>

              {/* Reset Action */}
              <div className="pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={presenterBusy}
                  onClick={handleResetWalletAndAudit}
                  className="w-full py-2.5 px-3.5 rounded-xl border border-slate-300 bg-slate-100 text-slate-800 font-bold hover:bg-slate-200 disabled:opacity-60"
                >
                  Reset Account Balance &amp; Audit Chain
                </button>
              </div>

              {presenterStatus && (
                <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-xs font-semibold text-[#002970]">
                  {presenterStatus}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Pakka Parivar Trusted Contact Setup Modal */}
      {familyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#00BAF2]">
                  Pakka Parivar Family Guard
                </p>
                <h2 className="text-lg font-extrabold text-[#002970]">
                  Link Trusted Co-Sign Guardian
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setFamilyModalOpen(false)}
                className="text-xs font-bold text-slate-500 hover:text-[#002970]"
              >
                Close
              </button>
            </div>
            <p className="text-xs text-slate-600">
              High-risk transfers above your threshold pause for 1-tap guardian approval. The
              guardian never sees your account balance and bears zero liability.
            </p>
            <form onSubmit={handleSaveTrustedContact} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Guardian Name</label>
                <input
                  type="text"
                  value={guardianName}
                  onChange={(e) => setGuardianName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Mobile Number</label>
                  <input
                    type="text"
                    value={guardianMobile}
                    onChange={(e) => setGuardianMobile(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Relationship</label>
                  <input
                    type="text"
                    value={guardianRel}
                    onChange={(e) => setGuardianRel(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Co-Sign Threshold (₹)
                </label>
                <input
                  type="number"
                  value={guardianThreshold}
                  onChange={(e) => setGuardianThreshold(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                  min={0}
                />
              </div>
              {guardianMsg && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-800 font-semibold">
                  {guardianMsg}
                </div>
              )}
              <div className="flex items-center justify-between pt-2">
                <a
                  href="/?mode=family"
                  target="_blank"
                  rel="noreferrer"
                  className="font-bold text-[#00BAF2] hover:underline"
                >
                  Open Guardian View
                </a>
                <button
                  type="submit"
                  disabled={guardianSaving}
                  className="px-5 py-2.5 rounded-xl bg-[#002970] text-white font-bold hover:bg-[#001C4D] disabled:opacity-60"
                >
                  {guardianSaving ? "Saving..." : "Save Guardian"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DPDP Rules 2025 Privacy Vault Modal */}
      {dpdpModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#00BAF2]">
                  DPDP Act &amp; Rules 2025
                </p>
                <h2 className="text-lg font-extrabold text-[#002970]">
                  Privacy Vault &amp; Itemized Consents
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDpdpModalOpen(false)}
                className="text-xs font-bold text-slate-500 hover:text-[#002970]"
              >
                Close
              </button>
            </div>

            {dpdpState ? (
              <div className="space-y-3 text-xs">
                <p className="text-slate-600">{dpdpState.framework}</p>
                <div className="space-y-2">
                  {Object.entries(dpdpState.consents).map(([k, val]) => {
                    const meta = DPDP_LABELS[k] || { title: k, desc: "" };
                    return (
                      <div
                        key={k}
                        className="rounded-2xl border border-slate-200 p-3 flex items-center justify-between gap-3"
                      >
                        <div>
                          <p className="font-bold text-[#002970]">{meta.title}</p>
                          <p className="text-[11px] text-slate-600">{meta.desc}</p>
                        </div>
                        <button
                          type="button"
                          disabled={meta.locked}
                          onClick={() => handleToggleDpdp(k, !val)}
                          className={`px-3 py-1.5 rounded-lg font-bold shrink-0 ${
                            val
                              ? "bg-emerald-600 text-white"
                              : "bg-slate-200 text-slate-700"
                          } ${meta.locked ? "opacity-75 cursor-not-allowed" : ""}`}
                        >
                          {val ? "ON" : "OFF"}
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div className="rounded-2xl bg-[#F5F7FA] border border-slate-200 p-3.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-[#002970]">
                      Optional Advisory Logs: {dpdpState.optional_advisory_logs_count}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      RBI statutory financial audit logs remain immutable; optional logs can be
                      erased anytime.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleEraseDpdpOptional}
                    className="px-3.5 py-2 rounded-xl bg-[#D92D20] text-white font-bold shrink-0 hover:bg-red-700"
                  >
                    Erase Optional Logs
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Loading DPDP consent controls...</p>
            )}

            {dpdpMsg && (
              <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-xs font-semibold text-[#002970]">
                {dpdpMsg}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 24x7 Human Escalation Modal */}
      {humanModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#D92D20]">
                  RAAI Human-in-the-Loop Escalation
                </p>
                <h2 className="text-lg font-extrabold text-[#002970]">
                  Talk to a Fraud Specialist
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setHumanModalOpen(false)}
                className="text-xs font-bold text-slate-500 hover:text-[#002970]"
              >
                Close
              </button>
            </div>
            <div className="space-y-2.5 text-xs text-slate-700">
              <div className="rounded-2xl border border-slate-200 bg-[#F5F7FA] p-3.5">
                <p className="font-bold text-[#002970]">National Cyber Crime Helpline</p>
                <p className="mt-0.5">
                  Dial <span className="font-mono font-bold text-[#D92D20]">1930</span> or file at
                  cybercrime.gov.in immediately to trigger lien freezes across beneficiary banks.
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-[#F5F7FA] p-3.5">
                <p className="font-bold text-[#002970]">Sponsor Bank &amp; Paytm 24x7 Desk</p>
                <p className="mt-0.5">
                  Never share OTP, UPI PIN, or screen-share codes on an incoming call. Police, CBI,
                  and RBI never conduct video-call verification or ask for refundable deposits.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setHumanModalOpen(false)}
              className="w-full py-2.5 rounded-xl bg-[#002970] text-white text-xs font-bold hover:bg-[#001C4D]"
            >
              Return Safely
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
