const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";

export interface ContradictionItem {
  code: string;
  severity: "HIGH" | "CRITICAL";
  what_they_claimed: string;
  what_code_actually_does: string;
}

export interface ArtifactAnalysisResponse {
  verdict: "CONTRADICTION_DETECTED" | "VERIFIED_CLEAN";
  is_mandate: boolean;
  parsed_fields: Record<string, unknown>;
  suggested_amount_inr: number;
  suggested_mandate_max_inr: number;
  forensic_flags: string[];
  contradictions: ContradictionItem[];
  crime_ner: {
    redacted_text: string;
    total_victim_pii_masked: number;
    victim_pii_redacted_counts: Record<string, number>;
    perpetrator_ioc_payload: Record<string, unknown>;
  };
  herd_immunity_update?: {
    ingested: boolean;
    perpetrator_vpa: string;
    shielded_2hop_vpas: string[];
    closed_loop_immunity_count: number;
  } | null;
}

export interface TriModalResponse {
  action: "FAST_LANE" | "SOFT_NUDGE" | "COGNITIVE_PAUSE_15S";
  risk_probability: number;
  reason_codes: string[];
  in_process_latency_ms: number;
  auth_dispatch: {
    tier: string;
    method: string;
    biometric_revoked: boolean;
    biometric_revocation_reason: string;
    requires_family_cosign: boolean;
    regulatory_basis: string;
  };
  comprehension_challenge?: {
    challenge_type: string;
    prompt_hi: string;
    options: Array<{ id: string; label: string; is_safe_answer: boolean }>;
  } | null;
  plain_hindi_reasons: string[];
  local_explanation?: {
    top_drivers: Array<{ feature: string; value: number; shap_log_odds: number; direction: string }>;
    counterfactual_note: string;
  } | null;
  tri_modal_breakdown: {
    stream_a_coercion: number;
    stream_b_graph_max_sim: number;
    stream_c_risk_prob: number;
    herd_immunity_hit: string;
    auth_method: string;
  };
  pipeline_trace: Array<{ stage: string; latency_ms: number; status: string }>;
  rbi_mrm_para55_disclosure: string;
}

export async function analyzeArtifactV4(params: {
  file?: File | null;
  decodedUri?: string;
  baitText?: string;
  importedFromGallery?: boolean;
}): Promise<ArtifactAnalysisResponse> {
  const fd = new FormData();
  if (params.file) fd.append("file", params.file);
  if (params.decodedUri) fd.append("decoded_uri", params.decodedUri);
  if (params.baitText) fd.append("bait_text", params.baitText);
  fd.append("imported_from_gallery", String(params.importedFromGallery ?? true));
  fd.append("feed_herd_immunity", "true");
  const res = await fetch(`${API_BASE}/api/v1/forensics/analyze-artifact`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function evaluateTriModalV4(payload: Record<string, unknown>): Promise<TriModalResponse> {
  const res = await fetch(`${API_BASE}/api/v1/v4/evaluate-tri-modal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function settleV4Payment(payload: Record<string, unknown>) {
  const res = await fetch(`${API_BASE}/api/v1/v4/settle`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function verifyMerchantScreenshotV4(utr: string, claimedAmount: number, file?: File | null) {
  const fd = new FormData();
  fd.append("utr", utr);
  fd.append("claimed_amount_inr", String(claimedAmount));
  if (file) fd.append("file", file);
  const res = await fetch(`${API_BASE}/api/v1/merchant/verify-screenshot`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function downloadLegalDossierPdfV4(payload: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${API_BASE}/api/v1/claims/legal-dossier.pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "paytm_pakka_rbi_bsa_legal_dossier.pdf";
  a.click();
  URL.revokeObjectURL(url);
}

export async function fetchPendingCosignV4() {
  const res = await fetch(`${API_BASE}/api/v1/wallet/cosign/pending`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function resolveCosignV4(requestId: string, decision: "APPROVE" | "REJECT", triggerPanic = false) {
  const res = await fetch(`${API_BASE}/api/v1/wallet/cosign/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ request_id: requestId, decision, trigger_panic_switch: triggerPanic }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function fetchPayeeEgoGraphV4(payeeVpa: string) {
  const res = await fetch(`${API_BASE}/api/v1/ops/graph-ego/${encodeURIComponent(payeeVpa)}`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export function getLiveStreamUrlV4(attackWave: boolean, count = 20): string {
  return `${API_BASE}/api/v1/ops/live-stream?attack_wave=${attackWave}&count=${count}`;
}
