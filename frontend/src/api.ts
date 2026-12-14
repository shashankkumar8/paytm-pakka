export const API_BASE: string = (
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL || ""
).replace(/\/+$/, "");

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export interface PaymentIntentPayload {
  idempotency_key: string;
  sender_id: string;
  payee_vpa: string;
  amount_inr: number;
  bank_code: "HDFC" | "ICICI" | "CANARA" | "SBI" | "AXIS" | "YES";
  direction: "DEBIT" | "CREDIT";
  channel: "UPI" | "CARD_IMPS";
  psp_handle: "@ptsbi" | "@pthdfc" | "@ptaxis" | "@ptyes";
  user_segment: "metro" | "tier3";
  sim_date: string;
  is_new_payee: boolean;
  is_collect_request: boolean;
  qr_from_gallery: boolean;
  is_autopay_mandate: boolean;
  mandate_max_amount_inr: number;
  mandate_frequency: "NONE" | "WEEKLY" | "MONTHLY";
  app_switch_blur_count: number;
  app_switch_count?: number;
  vpa_pasted_flag: boolean;
  amount_edit_count: number;
  inter_digit_hesitation_ms: number;
  keystroke_flight_cv?: number;
  paste_to_pay_ms?: number;
  screen_share_active: boolean;
  screen_share_suspected?: boolean;
  biometric_enabled_on_device?: boolean;
  in_known_safe_location?: boolean;
  dot_fri_risk: boolean;
  is_verified_essential_mcc: boolean;
  odd_hour_flag: boolean;
  remark: string;
  emergency_override: boolean;
  trusted_guardian_consented: boolean;
  benchmark_mode: boolean;
}

export interface PakkaVerdict {
  action: "FAST_LANE" | "SOFT_NUDGE" | "COGNITIVE_PAUSE_15S";
  risk_tier: "LOW" | "MEDIUM" | "HIGH";
  ui_salience: "NONE" | "CALM_BLUE_DELIBERATIVE" | "IMPERATIVE_RED_COMMAND";
  ui_salience_basis: string;
  probability: number;
  crc_threshold: number;
  reason_codes: string[];
  proto_scores: {
    pass_through_mule: number;
    micro_probe_harvester: number;
    collect_burst_hub: number;
  };
  coached_session_flagged: boolean;
  in_process_latency_ms: number;
  fallback_render_ms: number;
  phrasing_source: string;
  llm_optional_refinement_allowed: boolean;
  kill_switch_active: boolean;
  circuit_breaker: {
    state: string;
    consecutive_failures: number;
    failure_threshold: number;
  };
  ai_disclosure: string;
  human_assistance_handoff: {
    available: boolean;
    label_hi: string;
    route: string;
  };
  sms_silent: boolean;
  sms_policy_note: string;
  polymorphic_attractor: {
    question_hi: string;
    options: string[];
    trap_option: string;
    on_trap_selected: string;
  } | null;
  pre_debit_hinglish_skip_card: {
    title_hi: string;
    cta: string;
  } | null;
  emergency_override_available: boolean;
  safe_exit_pause_available: boolean;
  vernacular_headline: string;
  vernacular_message: string;
  outbound_llm_payload: Record<string, unknown>;
  egress_pii_verified_clean: boolean;
  payee_hash: string;
  fail_open_fallback?: boolean;
  fail_open_reason?: string;
  larc_monetary_index?: number;
  exposure_cap_breached?: boolean;
  coercion_stress_score?: number;
  coercion_stress_flagged?: boolean;
  settlement_recommendation?: "INSTANT_SETTLE" | "HOLD_TO_SETTLE_LIEN" | "HOLD_WITH_FAMILY_COSIGN";
  recommended_hold_seconds?: number;
  prod_hold_window?: string;
  plain_hindi_reasons?: string[];
  larc_detail?: {
    larc_monetary_index: number;
    exposure_cap_breached: boolean;
    capped_exposure_inr: number;
    dispute_cost_inr: number;
  };
  pipeline_trace?: Array<{
    stage: string;
    status: string;
    latency_ms: number;
    detail: string;
  }>;
  local_explanation?: {
    base_log_odds: number;
    all_contribs_sum?: number;
    raw_margin: number;
    additivity_error: number;
    top_drivers: Array<{
      feature: string;
      value: number;
      shap_log_odds: number;
      direction: "INCREASES_RISK" | "REDUCES_RISK";
    }>;
    plain_hindi_reasons?: string[];
    counterfactual_note: string;
  } | null;
  tri_modal_breakdown?: {
    stream_a_coercion: number;
    stream_b_graph_max_sim: number;
    stream_b_loop_hops: number;
    stream_c_onnx_prob: number;
    pin_gate_mode: "DIRECT_PIN" | "CALM_OVERRIDE" | "PAUSE_AND_CONFIRM" | "FAMILY_COSIGN_REQUIRED";
  };
  auth_dispatch?: {
    method:
      | "BIOMETRIC_FAST_LANE"
      | "STANDARD_UPI_PIN"
      | "STEP_UP_BIOMETRIC_REVOKED_PIN"
      | "OUT_OF_BAND_FAMILY_COSIGN";
    biometric_revoked: boolean;
    biometric_revocation_reason: string;
    regulatory_basis: string;
  };
}

export interface EvaluateResponse {
  duplicate_suppressed?: boolean;
  dedup_note?: string;
  pakka_verdict?: PakkaVerdict;
  replayed?: boolean;
}

export async function postEvaluate(payload: PaymentIntentPayload): Promise<EvaluateResponse> {
  const res = await fetch(apiUrl("/api/v1/evaluate"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Idempotency-Key": payload.idempotency_key,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  const data = (await res.json()) as EvaluateResponse;
  return { ...data, replayed: res.headers.get("X-Idempotent-Replay") === "true" };
}

export interface SavedContact {
  name: string;
  mobile?: string;
  vpa: string;
  banking_name?: string;
  is_new_payee: boolean;
  is_verified_essential_mcc: boolean;
  default_amount_inr: number;
  tag: string;
}

export interface WalletTxn {
  txn_id: string;
  utr: string;
  payee_name: string;
  payee_vpa: string;
  amount_inr: number;
  amount_saved_inr?: number;
  txn_date: string;
  bank_code: string;
  direction: string;
  channel: string;
  status: "DEBITED" | "CREDITED" | "PROTECTED_ZERO_LOSS" | "RECALLED_ZERO_LOSS" | "AUTONOMOUS_MULE_ABORT_SAVED";
  sms_delivered: boolean;
  sms_suppression_reason: string;
  is_new_payee?: boolean;
  action_taken?: string;
  auth_method?: string;
  reason_codes?: string[];
}

export interface WalletSms {
  sms_id: string;
  sender: string;
  date: string;
  utr: string;
  amount_inr: number;
  body: string;
}

export interface WalletMandate {
  mandate_id: string;
  payee_name: string;
  payee_vpa: string;
  initial_amount_inr: number;
  max_recurring_inr: number;
  frequency: string;
  status: "ACTIVE" | "REVOKED";
  created_date: string;
}

export interface HoldLease {
  lease_id: string;
  provisional_utr: string;
  payee_name: string;
  payee_vpa: string;
  payee_hash: string;
  amount_inr: number;
  bank_code: string;
  direction: string;
  channel: string;
  sim_date: string;
  is_new_payee: boolean;
  hold_seconds: number;
  remaining_seconds: number;
  status:
    | "RESERVED_HOLD"
    | "RECALLED_BY_USER"
    | "AUTO_ABORTED_MULE_CONVERGENCE"
    | "REJECTED_BY_FAMILY"
    | "SETTLED_FINAL";
  purpose_code: string;
  reason_codes: string[];
  risk_score: number;
  lease_commitment_hash: string;
  resolution_actor: string | null;
  resolution_note: string;
}

export interface WalletState {
  account_label: string;
  bank_code: "HDFC" | "ICICI" | "CANARA" | "SBI" | "AXIS" | "YES";
  psp_handle: "@ptsbi" | "@pthdfc" | "@ptaxis" | "@ptyes";
  balance_inr: number;
  reserved_lien_inr?: number;
  active_holds?: HoldLease[];
  all_holds?: HoldLease[];
  saved_contacts: SavedContact[];
  passbook: WalletTxn[];
  sms_inbox: WalletSms[];
  active_mandates: WalletMandate[];
  silent_window_summary: {
    silent_debit_count: number;
    silent_debit_total_inr: number;
    last_reason: string;
  };
  scam_value_prevented_inr: number;
  panic_stop_switch_active?: boolean;
  trusted_contact?: {
    name: string;
    mobile: string;
    relationship: string;
    cosign_threshold_inr: number;
  } | null;
  pending_cosign?: {
    request_id: string;
    payee_name: string;
    amount_inr: number;
    risk_reason: string;
    status: "PENDING" | "APPROVED" | "REJECTED";
    guardian_name: string;
    owner_balance_visible: boolean;
    guardian_liability: string;
  } | null;
}

export async function getWalletState(): Promise<WalletState> {
  const res = await fetch(apiUrl("/api/v1/wallet/state"));
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function postExecuteWalletPayment(body: {
  sender_id?: string;
  bank_code: string;
  direction: string;
  channel: string;
  sim_date: string;
  payee_name: string;
  payee_vpa: string;
  amount_inr: number;
  is_new_payee: boolean;
  is_autopay_mandate?: boolean;
  mandate_max_amount_inr?: number;
  remark?: string;
  pin: string;
  auth_method?: "UPI_PIN" | "BIOMETRIC_ON_DEVICE";
  biometric_verified?: boolean;
}): Promise<{ status: string; receipt: WalletTxn; wallet: WalletState }> {
  const res = await fetch(apiUrl("/api/v1/wallet/execute-payment"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function postSimulateSilentProbes(body: {
  sender_id?: string;
  bank_code: string;
  channel?: string;
  sim_date: string;
  probe_amount_inr?: number;
}): Promise<{ probes_executed: number; receipts: WalletTxn[]; wallet: WalletState }> {
  const res = await fetch(apiUrl("/api/v1/wallet/simulate-silent-probes"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function postResetWallet(bank_code = "HDFC", sender_id = "consumer_demo_01"): Promise<WalletState> {
  const res = await fetch(apiUrl("/api/v1/wallet/reset"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bank_code, sender_id }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function postSafeExit(
  psp_handle: string,
  amount_inr: number,
  extra?: {
    payee_name?: string;
    payee_vpa?: string;
    sim_date?: string;
    action_taken?: string;
    reason_codes?: string[];
    record_in_wallet?: boolean;
  }
) {
  const res = await fetch(apiUrl("/api/v1/safe-exit"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ psp_handle, amount_inr, ...extra }),
  });
  return res.json();
}

export async function postRevokeMandate(
  psp_handle: string,
  payee_vpa: string,
  mandate_max_amount_inr: number
): Promise<{
  revoked: boolean;
  status: string;
  message_hi: string;
  sakshya_receipt: Record<string, unknown>;
}> {
  const res = await fetch(apiUrl("/api/v1/mandate/revoke"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ psp_handle, payee_vpa, mandate_max_amount_inr }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function postClaimPack(body: Record<string, unknown>) {
  const res = await fetch(apiUrl("/api/v1/claims/rbi-2027"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function postRunBenchmark(total_requests = 500, concurrency = 25) {
  const res = await fetch(apiUrl("/api/v1/ops/run-benchmark"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ total_requests, concurrency }),
  });
  return res.json();
}

export async function getDriftDemo() {
  const res = await fetch(apiUrl("/api/v1/ops/mrm-drift-demo"));
  return res.json();
}

export async function getPublicKey(): Promise<{ algorithm: string; public_key_hex: string }> {
  const res = await fetch(apiUrl("/api/v1/ops/public-key"));
  return res.json();
}

export async function toggleKillSwitch(enabled: boolean) {
  const res = await fetch(apiUrl(`/api/v1/ops/kill-switch/${enabled}`), { method: "POST" });
  return res.json();
}

export async function simulateBreakerFault() {
  const res = await fetch(apiUrl("/api/v1/ops/circuit-breaker/simulate-fault"), { method: "POST" });
  return res.json();
}

export async function resetBreaker() {
  const res = await fetch(apiUrl("/api/v1/ops/circuit-breaker/reset"), { method: "POST" });
  return res.json();
}

export async function getPolicy() {
  const res = await fetch(apiUrl("/api/v1/policy"));
  return res.json();
}

export async function updatePolicy(body: Record<string, unknown>) {
  const res = await fetch(apiUrl("/api/v1/policy/update"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function getRedTeamMatrix() {
  const res = await fetch(apiUrl("/api/v1/ops/red-team-matrix"));
  return res.json();
}

export async function getMrmSnapshot() {
  const res = await fetch(apiUrl("/api/v1/ops/mrm-snapshot"));
  return res.json();
}

export async function getHealth(): Promise<{
  status: string;
  onnx_ready: boolean;
  policy_version: string;
  fail_open_events_count?: number;
}> {
  const res = await fetch(apiUrl("/api/v1/health"));
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function verifyAuditChain() {
  const res = await fetch(apiUrl("/api/v1/audit/verify"));
  return res.json();
}

export async function simulateAuditTamper() {
  const res = await fetch(apiUrl("/api/v1/audit/demo-tamper"), { method: "POST" });
  return res.json();
}

export async function resetAuditDemo() {
  const res = await fetch(apiUrl("/api/v1/audit/reset-demo"), { method: "POST" });
  return res.json();
}

export interface UpiForensicResult {
  valid_upi_uri: boolean;
  forensic_flags: string[];
  remark_injection_detected: boolean;
  risk_tier: "LOW" | "HIGH";
  risk_summary: string;
  is_mandate: boolean;
  suggested_amount_inr: number;
  suggested_mandate_max_inr: number;
  parsed_fields: Record<string, unknown>;
  checkout_prefill: {
    payee_vpa: string;
    payee_name: string;
    amount_inr: number;
    mandate_max_amount_inr: number;
    is_autopay_mandate: boolean;
    qr_from_gallery: boolean;
    is_new_payee: boolean;
    remark: string;
  };
}

export async function postInspectUpiUri(uri: string, imported_from_gallery = false): Promise<UpiForensicResult> {
  const res = await fetch(apiUrl("/api/v1/upi/inspect-uri"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uri, imported_from_gallery }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export interface EgoGraphNode {
  id: string;
  role: "WARMUP_PROBE" | "VICTIM_INFLOW" | "TARGET_PAYEE" | "CASHOUT_MULE";
  in_degree: number;
  out_degree: number;
}

export interface EgoGraphEdge {
  source: string;
  target: string;
  amount_inr: number;
  age_sec: number;
  is_collect: boolean;
  edge_type: "CAMOUFLAGE_WARMUP" | "BURST_INFLOW" | "FAST_CASHOUT" | "LOOP_HOP";
}

export interface EgoGraphData {
  payee_vpa: string;
  present_in_graph: boolean;
  nodes: EgoGraphNode[];
  edges: EgoGraphEdge[];
  loop_hops_detected?: number;
  behavioral_vector_4d: {
    burstiness: number;
    fast_cashout: number;
    value_asymmetry: number;
    collect_ratio: number;
  };
  proto_similarities: {
    pass_through_mule: number;
    micro_probe_harvester: number;
    collect_burst_hub: number;
  };
  nearest_prototype_index: number;
  proto_thresholds: {
    metro: number;
    tier3: number;
  };
}

export async function getEgoGraph(payee_vpa: string): Promise<EgoGraphData> {
  const res = await fetch(apiUrl(`/api/v1/ops/graph-ego/${encodeURIComponent(payee_vpa)}`));
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export interface ConformalIpcwSimData {
  target_budget_rate: number;
  current_alpha_t: number;
  naive_final_alpha_t: number;
  eta_gain: number;
  stability_condition: string;
  delay_cdf: Record<string, number>;
  naive_budget_overshoot_pct: number;
  ipcw_budget_overshoot_pct: number;
  daily_series: Array<{
    day: number;
    drift_active: boolean;
    true_fraud_rate: number;
    naive_estimated_rate: number;
    ipcw_estimated_rate: number;
    naive_alpha_t: number;
    ipcw_alpha_t: number;
    naive_realized_loss_inr: number;
    ipcw_realized_loss_inr: number;
  }>;
}

export async function getConformalIpcwSim(): Promise<ConformalIpcwSimData> {
  const res = await fetch(apiUrl("/api/v1/ops/conformal-ipcw-sim"));
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function postVerifyMerchantScreenshot(formData: FormData) {
  const res = await fetch(apiUrl("/api/v1/merchant/verify-screenshot"), {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function postLegalDossier(payload: Record<string, unknown>) {
  const res = await fetch(apiUrl("/api/v1/claims/legal-dossier"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function postLegalDossierPdf(payload: Record<string, unknown>): Promise<Blob> {
  const res = await fetch(apiUrl("/api/v1/claims/legal-dossier.pdf"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.blob();
}

export async function getRaaiModelCard() {
  const res = await fetch(apiUrl("/api/v1/ops/raai-model-card"));
  return res.json();
}

export async function getWrapperArena() {
  const res = await fetch(apiUrl("/api/v1/ops/wrapper-arena"));
  return res.json();
}

export async function getMerkleRoot() {
  const res = await fetch(apiUrl("/api/v1/audit/merkle-root"));
  return res.json();
}

export async function getMerkleProof(eventId: number) {
  const res = await fetch(apiUrl(`/api/v1/audit/merkle-proof/${eventId}`));
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function getDpdpConsents() {
  const res = await fetch(apiUrl("/api/v1/dpdp/consents"));
  return res.json();
}

export async function postUpdateDpdpConsents(updates: Record<string, boolean>) {
  const res = await fetch(apiUrl("/api/v1/dpdp/consents/update"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  return res.json();
}

export async function postEraseDpdpOptional() {
  const res = await fetch(apiUrl("/api/v1/dpdp/erase-optional"), { method: "POST" });
  return res.json();
}

export async function postSetPanicSwitch(enabled: boolean): Promise<WalletState> {
  const res = await fetch(apiUrl(`/api/v1/wallet/panic-switch/${enabled}`), { method: "POST" });
  return res.json();
}

export async function postSetTrustedContact(body: {
  name: string;
  mobile: string;
  relationship: string;
  cosign_threshold_inr?: number;
}): Promise<WalletState> {
  const res = await fetch(apiUrl("/api/v1/wallet/trusted-contact"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function getPendingCosign() {
  const res = await fetch(apiUrl("/api/v1/wallet/cosign/pending"));
  return res.json();
}

export async function postCreateCosignRequest(body: {
  payee_name: string;
  amount_inr: number;
  risk_reason: string;
}) {
  const res = await fetch(apiUrl("/api/v1/wallet/cosign/request"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

export async function postResolveCosign(
  request_id: string,
  decision: "APPROVE" | "REJECT",
  trigger_panic_switch = false
) {
  const res = await fetch(apiUrl("/api/v1/wallet/cosign/resolve"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ request_id, decision, trigger_panic_switch }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function postReserveHoldPayment(body: {
  bank_code: string;
  direction: string;
  channel: string;
  sim_date: string;
  payee_name: string;
  payee_vpa: string;
  amount_inr: number;
  is_new_payee: boolean;
  hold_seconds?: number;
  reason_codes?: string[];
  risk_score?: number;
  pin: string;
}): Promise<{ status: string; lease: HoldLease; wallet: WalletState }> {
  const res = await fetch(apiUrl("/api/v1/vault/reserve-payment"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function postRecallHold(
  leaseId: string,
  actor = "USER"
): Promise<{ lease: HoldLease; wallet: WalletState }> {
  const res = await fetch(apiUrl(`/api/v1/vault/recall/${encodeURIComponent(leaseId)}?actor=${encodeURIComponent(actor)}`), {
    method: "POST",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function postReleaseHoldNow(
  leaseId: string,
  actor = "USER_OR_FAMILY_APPROVAL"
): Promise<{ lease: HoldLease; receipt: WalletTxn; wallet: WalletState }> {
  const res = await fetch(
    apiUrl(`/api/v1/vault/release-now/${encodeURIComponent(leaseId)}?actor=${encodeURIComponent(actor)}`),
    { method: "POST" }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function postSimulateMuleConvergence(leaseId: string): Promise<{
  aborted_leases: HoldLease[];
  lease: HoldLease;
  wallet: WalletState;
}> {
  const res = await fetch(
    apiUrl(`/api/v1/vault/simulate-mule-convergence/${encodeURIComponent(leaseId)}`),
    { method: "POST" }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function getVaultHolds(): Promise<{
  active_holds: HoldLease[];
  all_holds: HoldLease[];
  active_count: number;
  total_reserved_inr: number;
}> {
  const res = await fetch(apiUrl("/api/v1/vault/holds"));
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}
