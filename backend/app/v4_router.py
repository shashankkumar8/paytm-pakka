"""
Paytm Pakka v4.0 Plug-and-Play FastAPI Router.

Attach to existing backend/app/main.py in 2 lines without breaking any existing route:
    from app.v4_router import router as v4_router
    app.include_router(v4_router)
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from .auth_orchestrator import (
    FailOpenGuard,
    build_comprehension_challenge,
    dispatch_auth_tier,
    evaluate_coercion_biometrics,
)
from .conformal_rc import AdaptiveConformalRiskController, PageHinkleyDetector
from .explainability import PakkaExplainer
from .hetero_graph import HeterogeneousMuleGraph
from .legal_dossier_pdf import DPDPConsentStore, build_legal_dossier, render_legal_dossier_pdf
from .merkle_audit import compute_merkle_root, generate_merkle_proof
from .raai_governance import (
    build_pipeline_trace,
    build_signed_raai_model_card,
    run_wrapper_vs_pakka_arena,
    sign_canonical_ed25519,
)
from .screenshot_forensics import analyze_receipt_image, generate_sample_receipt_png
from .tpap_ecosystem import TPAPEcosystemStore
from .upi_forensics import generate_scannable_qr_png, inspect_upi_uri

router = APIRouter(prefix="/api/v1", tags=["Paytm Pakka v4.0"])

BACKEND_ROOT = Path(__file__).resolve().parents[1]
FIXTURES_DIR = BACKEND_ROOT / "fixtures"
EXPLAINER_PATH = BACKEND_ROOT / "models" / "pakka_explainer.txt"

# Singleton v4.0 runtime services (thread-safe, offline, zero external APIs)
v4_graph = HeterogeneousMuleGraph()
v4_ecosystem = TPAPEcosystemStore()
v4_conformal = AdaptiveConformalRiskController()
v4_page_hinkley = PageHinkleyDetector()
v4_dpdp = DPDPConsentStore()
v4_fail_open = FailOpenGuard()
v4_explainer = PakkaExplainer(EXPLAINER_PATH if EXPLAINER_PATH.exists() else None)
v4_signing_key = Ed25519PrivateKey.generate()
v4_merkle_leaves: list[str] = [
    hashlib.sha256(b"PAKKA_V4_GENESIS_ANCHOR").hexdigest(),
]


def _append_merkle_leaf(event_type: str, summary: dict[str, Any]) -> dict[str, Any]:
    raw = json.dumps(
        {"event_type": event_type, "utc": datetime.now(timezone.utc).isoformat(), "summary": summary},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    leaf = hashlib.sha256(raw).hexdigest()
    v4_merkle_leaves.append(leaf)
    return {
        "leaf_index": len(v4_merkle_leaves) - 1,
        "leaf_hash": leaf,
        "merkle_root": compute_merkle_root(v4_merkle_leaves)["merkle_root"],
    }


# ---------------- Request Models ----------------
class InspectUriRequest(BaseModel):
    uri: str
    imported_from_gallery: bool = False
    bait_text: str = ""
    feed_herd_immunity: bool = True


class TriModalEvaluateRequest(BaseModel):
    sender_id: str = "senior_user_01"
    payee_name: str = "Unknown Payee"
    payee_vpa: str
    amount_inr: float = Field(gt=0)
    is_new_payee: bool = True
    is_verified_essential_mcc: bool = False
    qr_from_gallery: bool = False
    is_autopay_mandate: bool = False
    mandate_max_amount_inr: float = 0.0
    small_txn_count_15m: int = 0
    keystroke_flight_cv: float = 0.0
    paste_to_pay_ms: float = 0.0
    app_switch_count: int = 0
    amount_edit_count: int = 0
    screen_share_suspected: bool = False
    in_known_safe_location: bool = True
    biometric_enabled_on_device: bool = True
    uri: str = ""
    bait_text: str = ""
    benchmark_mode: bool = False


class V4SettleRequest(BaseModel):
    direction: str = "DEBIT"
    amount_inr: float = Field(gt=0)
    payee_name: str
    payee_vpa: str
    auth_method: str = "UPI_PIN"
    pin: str = "123456"
    biometric_verified: bool = False


class TrustedContactRequest(BaseModel):
    name: str
    mobile: str
    threshold_inr: float = 10000.0
    enabled: bool = True


class CosignCreateRequest(BaseModel):
    payee_name: str
    payee_vpa: str
    amount_inr: float = Field(gt=0)
    reason_codes: list[str] = Field(default_factory=list)
    coercion_stress_score: float = 0.0


class CosignResolveRequest(BaseModel):
    request_id: str
    decision: str
    trigger_panic_switch: bool = False


class DPDPConsentUpdateRequest(BaseModel):
    scope: str
    granted: bool


class LegalDossierRequest(BaseModel):
    psp_handle: str = "@pthdfc"
    customer_type: str = "INDIVIDUAL"
    utr_list: list[str] = Field(default_factory=lambda: ["UTR70270102001", "UTR70270102002"])
    gross_loss_inr: float = 998.0
    net_loss_inr: float = 998.0
    days_elapsed: int = 2
    resolution_sla_days: int = 45
    ncrp_ack_no: str = "NCRP-2027-0105-88412"
    include_advisory_warning_logs: bool = False


# ---------------- Pipeline A: Real QR / Bait Forensics & Herd Immunity ----------------
@router.post("/upi/inspect-uri")
def api_inspect_upi_uri(req: InspectUriRequest) -> dict[str, Any]:
    forensic = inspect_upi_uri(
        req.uri, imported_from_gallery=req.imported_from_gallery, bait_text=req.bait_text
    )
    herd_result = None
    if req.feed_herd_immunity and forensic["verdict"] == "CONTRADICTION_DETECTED":
        herd_result = v4_graph.ingest_verified_scam_ioc(forensic["perpetrator_ioc"])
        _append_merkle_leaf("HERD_IMMUNITY_IOC_INGESTED", herd_result)
    return {**forensic, "herd_immunity_update": herd_result}


@router.post("/forensics/analyze-artifact")
async def api_analyze_artifact(
    decoded_uri: str = Form(default=""),
    bait_text: str = Form(default=""),
    imported_from_gallery: bool = Form(default=True),
    feed_herd_immunity: bool = Form(default=True),
    file: UploadFile | None = File(default=None),
) -> dict[str, Any]:
    img_forensics: dict[str, Any] | None = None
    effective_uri = decoded_uri.strip()
    effective_bait = bait_text.strip()

    if file is not None:
        raw_bytes = await file.read()
        if raw_bytes:
            img_forensics = analyze_receipt_image(raw_bytes)
            if not effective_bait and img_forensics.get("embedded_bait_text"):
                effective_bait = str(img_forensics["embedded_bait_text"])
            if not effective_uri and img_forensics.get("embedded_upi_uri"):
                effective_uri = str(img_forensics["embedded_upi_uri"])

    if not effective_uri:
        raise HTTPException(
            status_code=400,
            detail="No UPI URI decoded from QR image or input. Upload a valid UPI QR PNG or supply decoded_uri.",
        )

    forensic = inspect_upi_uri(
        effective_uri, imported_from_gallery=imported_from_gallery, bait_text=effective_bait
    )
    herd_result = None
    if feed_herd_immunity and forensic["verdict"] == "CONTRADICTION_DETECTED":
        herd_result = v4_graph.ingest_verified_scam_ioc(forensic["perpetrator_ioc"])
        _append_merkle_leaf("HERD_IMMUNITY_IOC_INGESTED", herd_result)

    return {
        **forensic,
        "image_forensics": img_forensics,
        "herd_immunity_update": herd_result,
    }


@router.get("/upi/fixture/{fixture_name}")
def api_get_fixture_png(fixture_name: str) -> Response:
    aliases = {
        "fake_bescom_autopay": "01_fake_bescom_autopay_qr.png",
        "fake_cashback_refund": "02_fake_cashback_refund_qr.png",
        "camouflaged_mule": "03_camouflaged_mule_vpa_qr.png",
        "forged_counter_2400": "04_forged_counter_receipt_2400.png",
        "legit_apollo": "05_legit_apollo_hospital_qr.png",
        "forged_counter_499": "06_forged_counter_receipt_499.png",
        "genuine_counter_499": "07_genuine_counter_receipt_499.png",
    }
    if fixture_name == "paytm_login":
        png = generate_scannable_qr_png("paytm://login?session=PAKKA-LOCAL-2026&tpap=ver4", box_size=6, border=3)
        return Response(content=png, media_type="image/png")

    fname = aliases.get(fixture_name, fixture_name)
    target = (FIXTURES_DIR / Path(fname).name)
    if not target.exists():
        raise HTTPException(status_code=404, detail=f"Fixture not found: {fixture_name}")
    return Response(content=target.read_bytes(), media_type="image/png")


# ---------------- Pipeline B: Tri-Modal Pre-Auth Fusion & Biometric Step-Up ----------------
@router.post("/v4/evaluate-tri-modal")
def api_v4_evaluate_tri_modal(req: TriModalEvaluateRequest) -> dict[str, Any]:
    def _run() -> dict[str, Any]:
        t0 = time.perf_counter()
        forensic = (
            inspect_upi_uri(req.uri, imported_from_gallery=req.qr_from_gallery, bait_text=req.bait_text)
            if req.uri
            else None
        )
        t1 = time.perf_counter()

        coercion = evaluate_coercion_biometrics(
            is_new_payee=req.is_new_payee,
            keystroke_flight_cv=req.keystroke_flight_cv,
            paste_to_pay_ms=req.paste_to_pay_ms,
            app_switch_count=req.app_switch_count,
            amount_edit_count=req.amount_edit_count,
            screen_share_suspected=req.screen_share_suspected,
        )
        gscore = v4_graph.score_payee_graph(req.payee_vpa)

        reason_codes: list[str] = []
        if forensic:
            reason_codes.extend(forensic["forensic_flags"])
        if coercion["coercion_flagged"]:
            reason_codes.append("BEHAVIORAL_COERCION_STRESS")
        if gscore["herd_immunity_hit"] != "NONE":
            reason_codes.append(gscore["herd_immunity_hit"])
        if gscore["loop_hops_detected"] >= 2 or gscore["max_proto_sim"] >= 0.72:
            reason_codes.append("MULE_LOOP_PROTOTYPE_MATCH")
        if req.small_txn_count_15m >= 2 and req.amount_inr <= 500.0 and req.is_new_payee:
            reason_codes.append("SILENT_MICRO_DRAIN")
        if req.is_autopay_mandate and (
            req.mandate_max_amount_inr <= 0
            or (req.amount_inr <= 10 and req.mandate_max_amount_inr >= 100)
            or req.mandate_max_amount_inr >= 4.0 * req.amount_inr
        ):
            reason_codes.append("AUTOPAY_ASYMMETRY_TRAP")

        reason_codes = sorted(set(reason_codes))
        mandate_ratio = (
            (req.mandate_max_amount_inr / max(req.amount_inr, 1.0)) if req.is_autopay_mandate else 0.0
        )

        # Deterministic risk probability fusion aligned with calibrated feature vector
        feature_names = [
            "qr_from_gallery",
            "mandate_asymmetry_ratio",
            "small_txn_count_15m",
            "proto_passthrough_sim",
            "coercion_stress_score",
            "is_new_payee",
            "herd_immunity_risk",
        ]
        herd_risk = 1.0 if gscore["herd_immunity_hit"] != "NONE" else 0.0
        feat_vec = np.array(
            [[
                1.0 if req.qr_from_gallery else 0.0,
                min(20.0, mandate_ratio),
                float(req.small_txn_count_15m),
                float(gscore["proto_similarities"].get("PASSTHROUGH_MULE", 0.0)),
                float(coercion["coercion_stress_score"]),
                1.0 if req.is_new_payee else 0.0,
                herd_risk,
            ]],
            dtype=np.float64,
        )

        raw_score = (
            0.03
            + (0.35 if req.qr_from_gallery else 0.0)
            + (0.38 if "AUTOPAY_ASYMMETRY_TRAP" in reason_codes else 0.0)
            + (0.34 if "SILENT_MICRO_DRAIN" in reason_codes else 0.0)
            + (0.42 if herd_risk > 0 else 0.0)
            + (0.35 * coercion["coercion_stress_score"])
            + (0.35 if "MULE_LOOP_PROTOTYPE_MATCH" in reason_codes else 0.0)
        )
        if req.is_verified_essential_mcc and not reason_codes:
            raw_score = 0.08
        risk_prob = round(min(0.99, max(0.01, raw_score)), 4)

        if req.is_verified_essential_mcc and not reason_codes and req.amount_inr >= 5000.0:
            base_action = "SOFT_NUDGE"
        elif reason_codes or risk_prob >= 0.45:
            base_action = "COGNITIVE_PAUSE_15S"
        else:
            base_action = "FAST_LANE"

        larc = v4_conformal.larc_value_index(risk_prob, req.amount_inr)
        tc = v4_ecosystem.trusted_contact
        auth_dispatch = dispatch_auth_tier(
            amount_inr=req.amount_inr,
            base_action=base_action,
            biometric_enabled_on_device=req.biometric_enabled_on_device,
            in_known_safe_location=req.in_known_safe_location,
            is_verified_essential_mcc=req.is_verified_essential_mcc,
            coercion_flagged=coercion["coercion_flagged"],
            herd_immunity_hit=gscore["herd_immunity_hit"],
            family_cosign_enabled=bool(tc.get("enabled", False)),
            family_threshold_inr=float(tc.get("threshold_inr", 10000.0)),
            reason_codes=reason_codes,
        )

        # Flaw #4 Fix: compute exact local explanation strictly on flagged/non-benchmark intents
        local_explanation = None
        plain_hindi_reasons: list[str] = []
        comprehension_challenge = None
        if not req.benchmark_mode and (base_action != "FAST_LANE" or auth_dispatch["biometric_revoked"]):
            local_explanation = v4_explainer.explain_transaction(feat_vec, feature_names, top_k=4)
            plain_hindi_reasons = local_explanation["plain_hindi_reasons"]
            comprehension_challenge = build_comprehension_challenge(
                is_mandate=req.is_autopay_mandate,
                amount_inr=req.amount_inr,
                mandate_max_amount_inr=req.mandate_max_amount_inr,
                reason_codes=reason_codes,
            )

        t2 = time.perf_counter()
        stage0_ms = (t1 - t0) * 1000.0
        stage1_ms = (t2 - t1) * 1000.0
        total_ms = round((t2 - t0) * 1000.0, 3)

        if not req.benchmark_mode:
            v4_page_hinkley.update(risk_prob)
            anchor = _append_merkle_leaf(
                "V4_TRI_MODAL_EVAL",
                {"action": base_action, "auth_method": auth_dispatch["method"], "herd": gscore["herd_immunity_hit"]},
            )
            merkle_root = anchor["merkle_root"]
        else:
            merkle_root = compute_merkle_root(v4_merkle_leaves)["merkle_root"]

        return {
            "action": base_action,
            "risk_probability": risk_prob,
            "reason_codes": reason_codes,
            "in_process_latency_ms": total_ms,
            "auth_dispatch": auth_dispatch,
            "comprehension_challenge": comprehension_challenge,
            "coercion_biometrics": coercion,
            "graph_signals": gscore,
            "forensic_contradictions": forensic["contradictions"] if forensic else [],
            "larc": larc,
            "local_explanation": local_explanation,
            "plain_hindi_reasons": plain_hindi_reasons,
            "tri_modal_breakdown": {
                "stream_a_coercion": coercion["coercion_stress_score"],
                "stream_b_graph_max_sim": gscore["max_proto_sim"],
                "stream_c_risk_prob": risk_prob,
                "herd_immunity_hit": gscore["herd_immunity_hit"],
                "auth_method": auth_dispatch["method"],
            },
            "pipeline_trace": build_pipeline_trace(
                stage0_ms=stage0_ms,
                stage1_ms=stage1_ms,
                auth_method=auth_dispatch["method"],
                biometric_revoked=auth_dispatch["biometric_revoked"],
                herd_immunity_hit=gscore["herd_immunity_hit"],
                merkle_root=merkle_root,
            ),
            "rbi_mrm_para55_disclosure": "AI-assisted pre-authentication check (Paytm Pakka). You can request human support anytime.",
        }

    return v4_fail_open.execute(_run)


# ---------------- Pipeline C: Biometric/PIN Settlement, Panic Switch & Family Co-Sign ----------------
@router.get("/v4/ecosystem/state")
def api_v4_ecosystem_state() -> dict[str, Any]:
    return {
        "balance_inr": v4_ecosystem.balance_inr,
        "panic_stop_switch_active": v4_ecosystem.panic_stop_switch_active,
        "in_known_safe_location": v4_ecosystem.in_known_safe_location,
        "trusted_contact": v4_ecosystem.trusted_contact,
        "pending_cosign": v4_ecosystem.pending_cosign,
        "passbook": v4_ecosystem.passbook[:25],
        "verified_merchant_allowlist": sorted(v4_ecosystem.verified_merchant_allowlist),
        "herd_immunity_count": v4_graph.closed_loop_immunity_count,
        "shielded_2hop_vpas": sorted(v4_graph.immune_2hop_vpas.keys()),
    }


@router.post("/v4/ecosystem/reset")
def api_v4_ecosystem_reset() -> dict[str, Any]:
    v4_ecosystem.reset()
    v4_graph.reset()
    v4_page_hinkley.reset()
    v4_dpdp.reset()
    return {"status": "RESET_OK", "balance_inr": v4_ecosystem.balance_inr}


@router.post("/v4/settle")
def api_v4_settle(req: V4SettleRequest) -> dict[str, Any]:
    try:
        entry = v4_ecosystem.settle_upi_payment(
            direction=req.direction,
            amount_inr=req.amount_inr,
            payee_name=req.payee_name,
            payee_vpa=req.payee_vpa,
            auth_method=req.auth_method,
            pin=req.pin,
            biometric_verified=req.biometric_verified,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    _append_merkle_leaf("UPI_SETTLED_V4", {"utr": entry["utr"], "auth_method": entry["auth_method"]})
    return entry


@router.post("/wallet/panic-switch/{enabled}")
def api_panic_switch(enabled: bool) -> dict[str, Any]:
    res = v4_ecosystem.set_panic_switch(enabled)
    _append_merkle_leaf("UPI_PANIC_SWITCH", res)
    return res


@router.post("/wallet/trusted-contact")
def api_trusted_contact(req: TrustedContactRequest) -> dict[str, Any]:
    try:
        return v4_ecosystem.configure_trusted_contact(req.name, req.mobile, req.threshold_inr, req.enabled)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/wallet/cosign/pending")
def api_get_pending_cosign() -> dict[str, Any]:
    return {
        "pending_cosign": v4_ecosystem.pending_cosign,
        "panic_stop_switch_active": v4_ecosystem.panic_stop_switch_active,
        "trusted_contact_name": v4_ecosystem.trusted_contact["name"],
    }


@router.post("/wallet/cosign/request")
def api_create_cosign(req: CosignCreateRequest) -> dict[str, Any]:
    created = v4_ecosystem.create_pending_cosign(
        req.payee_name, req.payee_vpa, req.amount_inr, req.reason_codes, req.coercion_stress_score
    )
    _append_merkle_leaf("PAKKA_PARIVAR_COSIGN_REQUESTED", {"request_id": created["request_id"]})
    return created


@router.post("/wallet/cosign/resolve")
def api_resolve_cosign(req: CosignResolveRequest) -> dict[str, Any]:
    try:
        resolved = v4_ecosystem.resolve_pending_cosign(
            req.request_id, req.decision, trigger_panic_switch=req.trigger_panic_switch
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    _append_merkle_leaf("PAKKA_PARIVAR_COSIGN_RESOLVED", {"request_id": req.request_id, "status": resolved["status"]})
    return resolved


# ---------------- Merchant "Din Pakka Karo" ELA + Credit UTR Shield ----------------
@router.get("/merchant/sample-receipt/{kind}")
def api_merchant_sample_receipt(kind: str) -> Response:
    if kind == "genuine":
        png = generate_sample_receipt_png(499, "UTR70270102001", "Gupta Kirana Store", forged=False)
    elif kind == "forged":
        png = generate_sample_receipt_png(499, "UTR999FORGED499", "Gupta Kirana Store", forged=True)
    else:
        raise HTTPException(status_code=404, detail="Use 'genuine' or 'forged'")
    return Response(content=png, media_type="image/png")


@router.post("/merchant/verify-screenshot")
async def api_merchant_verify_screenshot(
    utr: str = Form(...),
    claimed_amount_inr: float = Form(...),
    file: UploadFile | None = File(default=None),
) -> dict[str, Any]:
    raw_bytes = await file.read() if file is not None else None
    result = v4_ecosystem.verify_merchant_credit_screenshot(
        utr=utr, claimed_amount_inr=claimed_amount_inr, img_bytes=raw_bytes
    )
    _append_merkle_leaf("MERCHANT_DIN_PAKKA_VERIFY", {"utr": result["utr_checked"], "verdict": result["verdict"]})
    return result


# ---------------- Legal Dossier (2-Page Binary PDF) & DPDP Vault ----------------
def _assemble_dossier(req: LegalDossierRequest) -> dict[str, Any]:
    eligible = req.days_elapsed <= 5 and req.gross_loss_inr <= 50000.0
    est_comp = round(min(0.85 * req.net_loss_inr, 25000.0), 2) if eligible else 0.0
    pack_payload = {
        "psp_handle": req.psp_handle,
        "track_1_sponsor_bank_rbi": {
            "customer_type": req.customer_type,
            "gross_loss_inr": req.gross_loss_inr,
            "net_loss_inr": req.net_loss_inr,
            "estimated_compensation_inr": est_comp,
            "days_elapsed": req.days_elapsed,
            "eligible": eligible,
            "resolution_sla_days": req.resolution_sla_days,
        },
        "track_2_ncrp_1930": {"utr_list": req.utr_list},
        "track_3_payment_protect_hdfc_ergo": {"status": "SEPARATE_INSURER_TRACK"},
    }
    signed = sign_canonical_ed25519(pack_payload, v4_signing_key)
    anchor = _append_merkle_leaf("LEGAL_DOSSIER_EXPORTED", {"utr_count": len(req.utr_list)})
    proof = generate_merkle_proof(v4_merkle_leaves, anchor["leaf_index"])
    return build_legal_dossier(
        signed,
        merkle_proof=proof,
        ncrp_ack_no=req.ncrp_ack_no,
        include_advisory_warning_logs=req.include_advisory_warning_logs,
    )


@router.post("/claims/legal-dossier")
def api_legal_dossier_json(req: LegalDossierRequest) -> dict[str, Any]:
    return _assemble_dossier(req)


@router.post("/claims/legal-dossier.pdf")
def api_legal_dossier_pdf(req: LegalDossierRequest) -> Response:
    dossier = _assemble_dossier(req)
    pdf_bytes = render_legal_dossier_pdf(dossier)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="paytm_pakka_rbi_bsa_legal_dossier.pdf"'},
    )


@router.get("/dpdp/consents")
def api_dpdp_consents() -> dict[str, Any]:
    return v4_dpdp.snapshot()


@router.post("/dpdp/consents/update")
def api_dpdp_update(req: DPDPConsentUpdateRequest) -> dict[str, Any]:
    try:
        return v4_dpdp.update_consent(req.scope, req.granted)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/dpdp/erase-optional")
def api_dpdp_erase() -> dict[str, Any]:
    return v4_dpdp.erase_optional_user_data()


# ---------------- Risk Ops: Live SSE Stream, Graph Ego, IPCW, Merkle, RAAI Card, Wrapper Arena ----------------
@router.get("/ops/graph-ego/{payee_vpa}")
def api_ops_graph_ego(payee_vpa: str) -> dict[str, Any]:
    return v4_graph.get_payee_ego_graph(payee_vpa)


@router.get("/ops/herd-immunity")
def api_ops_herd_immunity() -> dict[str, Any]:
    return {
        "closed_loop_immunity_count": v4_graph.closed_loop_immunity_count,
        "confirmed_scam_iocs": list(v4_graph.confirmed_scam_iocs.values()),
        "shielded_2hop_vpas": v4_graph.immune_2hop_vpas,
        "page_hinkley": v4_page_hinkley.status(),
    }


@router.get("/ops/conformal-ipcw-sim")
def api_ops_conformal_ipcw(n_days: int = Query(default=20, ge=10, le=60), drift_day: int = Query(default=8, ge=3, le=30)) -> dict[str, Any]:
    return v4_conformal.simulate_delayed_feedback_comparison(n_days=n_days, drift_day=drift_day)


@router.get("/ops/raai-model-card")
def api_ops_raai_model_card() -> dict[str, Any]:
    root = compute_merkle_root(v4_merkle_leaves)["merkle_root"]
    return build_signed_raai_model_card(
        private_key=v4_signing_key,
        merkle_root=root,
        page_hinkley_stat=v4_page_hinkley.ph_stat,
        fail_open_count=v4_fail_open.fail_open_events_count,
    )


@router.get("/ops/wrapper-arena")
def api_ops_wrapper_arena() -> dict[str, Any]:
    return run_wrapper_vs_pakka_arena(v4_graph)


@router.get("/audit/merkle-root")
def api_audit_merkle_root() -> dict[str, Any]:
    return compute_merkle_root(v4_merkle_leaves)


@router.get("/audit/merkle-proof/{leaf_index}")
def api_audit_merkle_proof(leaf_index: int) -> dict[str, Any]:
    try:
        return generate_merkle_proof(v4_merkle_leaves, leaf_index)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/ops/live-stream")
async def api_ops_live_stream(
    count: int = Query(default=16, ge=1, le=50),
    attack_wave: bool = Query(default=False),
) -> StreamingResponse:
    """Real FastAPI SSE stream emitting live Tri-Modal evaluations (zero audit pollution)."""

    async def _gen():
        local_ph = PageHinkleyDetector(delta=0.015, threshold=2.0, min_samples=6)
        sample_txns = [
            ("Gupta Kirana", "gupta.kirana@okhdfcbank", 180.0, False, False, 0.0),
            ("Metro Electricity", "bses.bill@okaxis", 2450.0, False, False, 0.0),
            ("Rohan Sharma", "rohan.sharma@pthdfc", 2000.0, False, False, 0.0),
            ("Apollo Hospital ER", "apollo.er@hdfcbank", 18000.0, True, False, 0.0),
        ]
        attack_txns = [
            ("BESCOM Urgent KYC", "bescom.help99@okaxis", 499.0, True, True, 0.78),
            ("Paytm Cashback Refund", "refund.desk@okaxis", 7600.0, True, True, 0.82),
            ("RBI Safe Custody", "safe.rbi.verify@ybl", 35000.0, True, True, 0.91),
            ("Power Verify 2-Hop", "power.verify2@ybl", 4500.0, True, False, 0.74),
        ]
        for idx in range(count):
            is_attack = attack_wave and (idx >= max(2, count // 3)) and (idx % 2 == 0)
            pool = attack_txns if is_attack else sample_txns
            name, vpa, amt, is_new, gal, cv = pool[idx % len(pool)]
            eval_req = TriModalEvaluateRequest(
                sender_id=f"stream_u_{idx}",
                payee_name=name,
                payee_vpa=vpa,
                amount_inr=amt,
                is_new_payee=is_new,
                is_verified_essential_mcc=(vpa in ("apollo.er@hdfcbank", "bses.bill@okaxis")),
                qr_from_gallery=gal,
                keystroke_flight_cv=cv,
                app_switch_count=3 if is_attack else 0,
                paste_to_pay_ms=900.0 if is_attack else 0.0,
                benchmark_mode=True,
            )
            res = api_v4_evaluate_tri_modal(eval_req)
            ph = local_ph.update(res["risk_probability"])
            event = {
                "seq": idx + 1,
                "payee_name": name,
                "payee_vpa": vpa,
                "amount_inr": amt,
                "risk_probability": res["risk_probability"],
                "action": res["action"],
                "auth_method": res["auth_dispatch"]["method"],
                "biometric_revoked": res["auth_dispatch"]["biometric_revoked"],
                "larc_monetary_index": res["larc"]["larc_monetary_index"],
                "latency_ms": res["in_process_latency_ms"],
                "page_hinkley_stat": ph["page_hinkley_stat"],
                "page_hinkley_alert": ph["page_hinkley_alert"],
                "alpha_t": v4_conformal.alpha_t,
            }
            yield f"data: {json.dumps(event)}\n\n"
            await asyncio.sleep(0.18)

    return StreamingResponse(_gen(), media_type="text/event-stream")
