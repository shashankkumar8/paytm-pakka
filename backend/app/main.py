from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from contextlib import asynccontextmanager
from datetime import date
import hashlib
import json
import os
from pathlib import Path
import random
import threading
import time
from typing import Any, Literal
from fastapi import BackgroundTasks, Body, FastAPI, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.engine import PakkaEngine, PaymentIntent
from app.ledger_chain import SakshyaLedger
from app.legal_trust import (
    DPDPConsentStore,
    build_legal_dossier,
    build_raai_model_card,
    render_legal_dossier_pdf,
    run_wrapper_vs_pakka_arena,
)
from app.rbi_2027 import ClaimInput, compute_tri_rail_claim
from app.resilience import (
    PUBLIC_KEY_HEX,
    HotReloadBankPolicy,
    IdempotencyConflictError,
    IdempotentReplayCache,
    PageHinkleyDetector,
    System2CircuitBreaker,
    sign_evidence_pack,
    verify_signed_evidence_pack,
)
from app.screenshot_forensics import analyze_receipt_image, generate_sample_receipt_png
from app.settlement_vault import HoldToSettleVault
from app.upi_forensics import generate_scannable_qr_png, inspect_upi_uri
from app.v4_router import (
    LegalDossierRequest,
    _assemble_dossier,
    router as v4_router,
    v4_ecosystem,
    v4_graph,
)
from app.wallet_sim import DemoWalletStore

ALLOWED_ORIGINS = os.getenv(
    "PAKKA_ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173",
).split(",")

policy = HotReloadBankPolicy()
breaker = System2CircuitBreaker(failure_threshold=3, recovery_timeout_sec=20.0)
replay_cache = IdempotentReplayCache(max_items=10_000, ttl_sec=300.0)
ledger = SakshyaLedger()
engine = PakkaEngine(policy=policy, breaker=breaker)
wallet_store = DemoWalletStore()
dpdp_store = DPDPConsentStore()
vault = HoldToSettleVault()


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    stop_event = asyncio.Event()

    async def _vault_watcher() -> None:
        while not stop_event.is_set():
            try:
                vault.tick_active_holds(engine, wallet_store, policy, ledger)
            except Exception:
                pass
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=1.0)
            except asyncio.TimeoutError:
                pass

    watcher_task = asyncio.create_task(_vault_watcher())
    try:
        yield
    finally:
        stop_event.set()
        await watcher_task


app = FastAPI(title="Paytm Pakka RFC Prototype API", version="2.0.0", lifespan=_lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in ALLOWED_ORIGINS if o.strip()],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Idempotency-Key"],
    expose_headers=["X-Idempotent-Replay"],
)

_fail_open_lock = threading.Lock()
fail_open_events_count = 0
HOT_GATE_TIMEOUT_SEC = float(os.getenv("PAKKA_HOT_GATE_TIMEOUT_MS", "50.0")) / 1000.0
_hot_gate_executor = ThreadPoolExecutor(max_workers=16, thread_name_prefix="pakka-hotgate")


def _build_fail_open_verdict(intent: PaymentIntent, latency_ms: float, reason: str = "SIDECAR_EXCEPTION") -> dict:
    payee_hash = hashlib.sha256(intent.payee_vpa.encode("utf-8")).hexdigest()[:16]
    return {
        "pakka_verdict": {
            "fail_open_fallback": True,
            "fail_open_reason": reason,
            "action": "FAST_LANE",
            "risk_tier": "LOW",
            "ui_salience": "NONE",
            "ui_salience_basis": "Fail-open sidecar fallback (zero checkout block)",
            "reason_codes": [],
            "egress_pii_verified_clean": True,
            "vernacular_headline": "Payment Checkout Active",
            "vernacular_message": "Safety sidecar failed open to baseline controls; checkout not blocked.",
            "in_process_latency_ms": round(latency_ms, 2),
            "fallback_render_ms": 0.0,
            "phrasing_source": "FAIL_OPEN_FALLBACK",
            "llm_optional_refinement_allowed": False,
            "kill_switch_active": engine.kill_switch_active,
            "circuit_breaker": breaker.status(),
            "ai_disclosure": "Baseline Fail-Open Fallback Active",
            "human_assistance_handoff": {
                "available": True,
                "label_hi": "Support Agent se baat karein",
                "route": "/support/human-escalation",
            },
            "sms_silent": False,
            "sms_policy_note": "Sidecar bypassed via fail-open guard.",
            "polymorphic_attractor": None,
            "pre_debit_hinglish_skip_card": None,
            "emergency_override_available": False,
            "safe_exit_pause_available": False,
            "payee_hash": payee_hash,
            "coercion_stress_score": 0.0,
            "coercion_stress_flagged": False,
            "tri_modal_breakdown": {
                "stream_a_coercion": 0.0,
                "stream_b_graph_max_sim": 0.0,
                "stream_b_loop_hops": 0,
                "stream_c_onnx_prob": 0.0,
                "pin_gate_mode": "DIRECT_PIN",
            },
            "auth_dispatch": {
                "method": "STANDARD_UPI_PIN",
                "biometric_revoked": False,
                "biometric_revocation_reason": "Fail-open sidecar fallback enforced UPI PIN.",
                "regulatory_basis": "NPCI/UPI/OC-226A (<=Rs.10,000) + RBI/2025-26/79 Para 8 (Risk-Based Step-Up)",
            },
        }
    }


@app.post("/api/v1/evaluate")
def evaluate_payment(
    intent: PaymentIntent,
    bg: BackgroundTasks,
    x_idempotency_key: str | None = Header(default=None),
):
    global fail_open_events_count
    idem_key = x_idempotency_key or intent.idempotency_key
    payload_dict = intent.model_dump(mode="json", exclude={"benchmark_mode"})
    payload_hash = replay_cache.hash_payload(payload_dict)

    if not intent.benchmark_mode:
        try:
            cached = replay_cache.lookup(idem_key, payload_hash)
        except IdempotencyConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        if cached is not None:
            return JSONResponse(content=cached, headers={"X-Idempotent-Replay": "true"})

    t0 = time.perf_counter()
    try:
        fut = _hot_gate_executor.submit(engine.evaluate, intent)
        result = fut.result(timeout=HOT_GATE_TIMEOUT_SEC)
    except HTTPException:
        raise
    except FuturesTimeoutError:
        with _fail_open_lock:
            fail_open_events_count += 1
        latency_ms = (time.perf_counter() - t0) * 1000.0
        fallback = _build_fail_open_verdict(intent, latency_ms, reason="TIMEOUT_50MS")
        if not intent.benchmark_mode:
            bg.add_task(
                ledger.append_event,
                "PRE_PIN_FAIL_OPEN_FALLBACK",
                intent.psp_handle,
                {
                    "payee_hash": fallback["pakka_verdict"]["payee_hash"],
                    "amount_inr": intent.amount_inr,
                    "fail_open_fallback": True,
                    "reason": "TIMEOUT_50MS",
                },
            )
        return fallback
    except Exception:
        with _fail_open_lock:
            fail_open_events_count += 1
        latency_ms = (time.perf_counter() - t0) * 1000.0
        fallback = _build_fail_open_verdict(intent, latency_ms, reason="SIDECAR_EXCEPTION")
        if not intent.benchmark_mode:
            bg.add_task(
                ledger.append_event,
                "PRE_PIN_FAIL_OPEN_FALLBACK",
                intent.psp_handle,
                {
                    "payee_hash": fallback["pakka_verdict"]["payee_hash"],
                    "amount_inr": intent.amount_inr,
                    "fail_open_fallback": True,
                    "reason": "SIDECAR_EXCEPTION",
                },
            )
        return fallback

    if result.get("duplicate_suppressed"):
        return result

    verdict = result["pakka_verdict"]
    if (
        not intent.benchmark_mode
        and verdict["action"] != "FAST_LANE"
        and wallet_store.trusted_contact is not None
        and intent.amount_inr >= float(wallet_store.trusted_contact.get("cosign_threshold_inr", 10_000.0))
    ):
        verdict["settlement_recommendation"] = "HOLD_WITH_FAMILY_COSIGN"
        verdict["tri_modal_breakdown"]["pin_gate_mode"] = "FAMILY_COSIGN_REQUIRED"
        verdict["auth_dispatch"] = {
            "method": "OUT_OF_BAND_FAMILY_COSIGN",
            "biometric_revoked": bool(intent.biometric_enabled_on_device),
            "biometric_revocation_reason": "Pakka Parivar out-of-band co-sign required above configured threshold.",
            "regulatory_basis": "NPCI/UPI/OC-226A (<=Rs.10,000) + RBI/2025-26/79 Para 8 (Risk-Based Step-Up)",
        }

    if not intent.benchmark_mode:
        if verdict["action"] != "FAST_LANE":
            dpdp_store.record_optional_log()
        bg.add_task(
            ledger.append_event,
            f"PRE_PIN_{verdict['action']}",
            intent.psp_handle,
            {
                "payee_hash": verdict["payee_hash"],
                "risk_tier": verdict["risk_tier"],
                "reason_codes": verdict["reason_codes"],
                "amount_inr": intent.amount_inr,
            },
        )
        bg.add_task(
            engine.update_warm_graph,
            intent.sender_id,
            intent.payee_vpa,
            intent.amount_inr,
            intent.is_collect_request,
        )
        replay_cache.store(idem_key, payload_hash, result)

    return result


class MandateRevokeRequest(BaseModel):
    psp_handle: str = "@pthdfc"
    payee_vpa: str = Field(min_length=1)
    mandate_max_amount_inr: float = Field(ge=0.0)


@app.post("/api/v1/mandate/revoke")
def revoke_autopay_mandate(req: MandateRevokeRequest) -> dict:
    payee_hash = hashlib.sha256(req.payee_vpa.strip().lower().encode("utf-8")).hexdigest()[:16]
    receipt = ledger.append_event(
        event_type="MANDATE_REVOKED_PRE_DEBIT",
        psp_handle=req.psp_handle,
        payload={
            "payee_hash": payee_hash,
            "mandate_max_amount_inr": req.mandate_max_amount_inr,
        },
    )
    wallet_store.revoke_mandate_in_wallet(req.payee_vpa, req.mandate_max_amount_inr)
    return {
        "revoked": True,
        "status": "MANDATE_REVOKED_PRE_DEBIT",
        "message_hi": "AutoPay mandate rok diya gaya hai. Agla recurring debit nahi katega.",
        "sakshya_receipt": receipt,
    }


class SafeExitRequest(BaseModel):
    psp_handle: str = "@pthdfc"
    amount_inr: float = Field(gt=0)
    payee_name: str = ""
    payee_vpa: str = "intercepted@upi"
    sim_date: date | None = None
    action_taken: str = "USER_INITIATED_SAFE_EXIT_PAUSE"
    reason_codes: list[str] = Field(default_factory=list)
    record_in_wallet: bool = False


@app.post("/api/v1/safe-exit")
def trigger_safe_exit(req: SafeExitRequest) -> dict:
    receipt = ledger.append_event(
        event_type="USER_INITIATED_SAFE_EXIT_PAUSE",
        psp_handle=req.psp_handle,
        payload={"amount_inr": req.amount_inr, "client_side_cool_off": True},
    )
    wallet = None
    if req.record_in_wallet:
        recorded = wallet_store.record_intercepted_event(
            payee_name=req.payee_name,
            payee_vpa=req.payee_vpa,
            amount_inr=req.amount_inr,
            sim_date=req.sim_date or date(2027, 1, 2),
            action_taken=req.action_taken,
            reason_codes=req.reason_codes,
        )
        wallet = recorded["wallet"]
    return {
        "screen_title": "Safe-Exit Pause Active",
        "subtitle_hi": "Local UPI PIN entry roka gaya hai. Aapke paise surakshit hain. Call kaat kar shaanti se verify karein.",
        "npci_switch_touched": False,
        "sakshya_receipt": receipt,
        "wallet": wallet,
    }


class WalletExecutePaymentRequest(BaseModel):
    sender_id: str = "consumer_demo_01"
    bank_code: Literal["HDFC", "ICICI", "CANARA", "SBI", "AXIS", "YES"] = "HDFC"
    direction: Literal["DEBIT", "CREDIT"] = "DEBIT"
    channel: Literal["UPI", "CARD_IMPS"] = "UPI"
    sim_date: date = date(2027, 1, 2)
    payee_name: str = ""
    payee_vpa: str = Field(min_length=1)
    amount_inr: float = Field(gt=0)
    is_new_payee: bool = True
    is_autopay_mandate: bool = False
    mandate_max_amount_inr: float = Field(default=0.0, ge=0.0)
    remark: str = ""
    pin: str = "123456"
    auth_method: Literal["UPI_PIN", "BIOMETRIC_ON_DEVICE"] = "UPI_PIN"
    biometric_verified: bool = True


class SimulateProbesRequest(BaseModel):
    sender_id: str = "consumer_demo_01"
    bank_code: Literal["HDFC", "ICICI", "CANARA", "SBI", "AXIS", "YES"] = "HDFC"
    channel: Literal["UPI", "CARD_IMPS"] = "UPI"
    sim_date: date = date(2027, 1, 2)
    probe_amount_inr: float = Field(default=499.0, gt=0, le=500.0)


class WalletResetRequest(BaseModel):
    bank_code: Literal["HDFC", "ICICI", "CANARA", "SBI", "AXIS", "YES"] = "HDFC"
    sender_id: str | None = None


@app.get("/api/v1/wallet/state")
def get_wallet_state() -> dict:
    vault.tick_active_holds(engine, wallet_store, policy, ledger)
    snap = wallet_store.snapshot()
    holds = vault.list_holds()
    snap["active_holds"] = holds["active_holds"]
    snap["all_holds"] = holds["all_holds"]
    return snap


@app.post("/api/v1/wallet/execute-payment")
def execute_wallet_payment(req: WalletExecutePaymentRequest, bg: BackgroundTasks) -> dict:
    try:
        settled = wallet_store.execute_upi_payment(
            policy=policy,
            bank_code=req.bank_code,
            direction=req.direction,
            channel=req.channel,
            sim_date=req.sim_date,
            payee_name=req.payee_name,
            payee_vpa=req.payee_vpa,
            amount_inr=req.amount_inr,
            is_autopay_mandate=req.is_autopay_mandate,
            mandate_max_amount_inr=req.mandate_max_amount_inr,
            is_new_payee=req.is_new_payee,
            remark=req.remark,
            pin=req.pin,
            auth_method=req.auth_method,
            biometric_verified=req.biometric_verified,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    receipt = settled["receipt"]
    wallet = settled["wallet"]
    if req.direction == "DEBIT":
        engine.record_small_debit(req.sender_id, req.amount_inr, req.is_new_payee)
    payee_hash = hashlib.sha256(req.payee_vpa.strip().lower().encode("utf-8")).hexdigest()[:16]
    bg.add_task(
        ledger.append_event,
        "UPI_PAYMENT_SETTLED",
        wallet["psp_handle"],
        {
            "payee_hash": payee_hash,
            "utr": receipt["utr"],
            "amount_inr": receipt["amount_inr"],
            "auth_method": req.auth_method,
            "sms_delivered": receipt["sms_delivered"],
        },
    )
    bg.add_task(engine.update_warm_graph, req.sender_id, req.payee_vpa, req.amount_inr, False)
    return {"status": "SETTLED", "receipt": receipt, "wallet": wallet}


@app.post("/api/v1/wallet/simulate-silent-probes")
def simulate_silent_probes(req: SimulateProbesRequest, bg: BackgroundTasks) -> dict:
    receipts = []
    wallet = None
    probe_targets = [
        ("Quick Topup Agent 1", "micro.probe1@okaxis"),
        ("Quick Topup Agent 2", "micro.probe2@okaxis"),
    ]
    for pname, pvpa in probe_targets:
        try:
            settled = wallet_store.execute_upi_payment(
                policy=policy,
                bank_code=req.bank_code,
                direction="DEBIT",
                channel=req.channel,
                sim_date=req.sim_date,
                payee_name=pname,
                payee_vpa=pvpa,
                amount_inr=req.probe_amount_inr,
                is_autopay_mandate=False,
                mandate_max_amount_inr=0.0,
                is_new_payee=True,
                remark="background probe",
                pin="123456",
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        receipt = settled["receipt"]
        wallet = settled["wallet"]
        receipts.append(receipt)
        engine.record_small_debit(req.sender_id, req.probe_amount_inr, True)
        payee_hash = hashlib.sha256(pvpa.encode("utf-8")).hexdigest()[:16]
        bg.add_task(
            ledger.append_event,
            "UPI_PAYMENT_SETTLED",
            wallet["psp_handle"],
            {
                "payee_hash": payee_hash,
                "utr": receipt["utr"],
                "amount_inr": receipt["amount_inr"],
                "sms_delivered": receipt["sms_delivered"],
            },
        )
    return {"probes_executed": len(receipts), "receipts": receipts, "wallet": wallet}


@app.post("/api/v1/wallet/reset")
def reset_wallet(req: WalletResetRequest = WalletResetRequest()) -> dict:
    engine.reset_transient_state(sender_id=req.sender_id)
    vault.reset()
    snap = wallet_store.reset(bank_code=req.bank_code)
    snap["active_holds"] = []
    snap["all_holds"] = []
    return snap


class BankPolicyUpdate(BaseModel):
    bank_code: str
    effective_date: str
    channels: list[str] = Field(default_factory=lambda: ["UPI"])
    silent_debit_up_to_inr: float = Field(ge=0.0)
    silent_credit_up_to_inr: float = Field(ge=0.0)
    proposer_id: str
    approver_id: str
    note: str = ""


@app.get("/api/v1/policy")
def get_bank_policy() -> dict:
    return policy.get_policy()


@app.post("/api/v1/policy/update")
def update_bank_policy(req: BankPolicyUpdate) -> dict:
    try:
        return policy.update_bank_rule(
            bank_code=req.bank_code,
            effective_date=req.effective_date,
            channels=req.channels,
            silent_debit_up_to_inr=req.silent_debit_up_to_inr,
            silent_credit_up_to_inr=req.silent_credit_up_to_inr,
            proposer_id=req.proposer_id,
            approver_id=req.approver_id,
            note=req.note,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/v1/claims/rbi-2027")
def generate_signed_claim_pack(req: ClaimInput) -> dict:
    receipt = ledger.append_event(
        event_type="TRI_RAIL_CLAIM_PACK_GENERATED",
        psp_handle=req.psp_handle,
        payload={
            "utr_count": len(req.incidents),
            "aggregate_gross_loss_inr": sum(t.amount_inr for t in req.incidents),
        },
    )
    raw_pack = compute_tri_rail_claim(req, receipt["curr_hash"])
    return sign_evidence_pack(raw_pack)


@app.post("/api/v1/claims/verify-offline")
def verify_claim_pack(signed_pack: dict) -> dict:
    return verify_signed_evidence_pack(signed_pack, expected_public_key_hex=PUBLIC_KEY_HEX)


class BenchmarkRequest(BaseModel):
    total_requests: int = Field(default=500, ge=50, le=2000)
    concurrency: int = Field(default=25, ge=1, le=50)


@app.post("/api/v1/ops/run-benchmark")
def run_isolated_benchmark_endpoint(req: BenchmarkRequest = BenchmarkRequest()) -> dict:
    audit_before = ledger.record_count()
    mrm_before = engine.mrm_monitor.total_records()
    report = engine.run_isolated_benchmark(total_requests=req.total_requests, concurrency=req.concurrency)

    audit_after = ledger.record_count()
    mrm_after = engine.mrm_monitor.total_records()

    return {
        **report,
        "isolation_proof": {
            "audit_rows_before": audit_before,
            "audit_rows_after": audit_after,
            "mrm_records_before": mrm_before,
            "mrm_records_after": mrm_after,
            "zero_state_pollution": (audit_before == audit_after) and (mrm_before == mrm_after),
        },
    }


@app.get("/api/v1/ops/mrm-drift-demo")
def simulate_festival_drift_psi() -> dict:
    """Computes real 10-bin training-quantile PSI + Page-Hinkley sequential alert without mutating live MRM counters."""
    rng = random.Random(2027)
    baseline_scores = [rng.uniform(0.01, 0.08) for _ in range(30)]
    shifted_scores = [min(0.99, max(0.0, rng.betavariate(2.8, 3.2))) for _ in range(300)]
    detail = engine.mrm_monitor.compute_psi_detail(shifted_scores)
    ph = PageHinkleyDetector(delta=0.015, threshold=2.5, min_samples=25)
    ph_res = {"ph_stat": 0.0, "threshold": 2.5, "alert": False}
    for s in baseline_scores + shifted_scores:
        ph_res = ph.update(s)
    return {
        "scenario": "Simulated Festival / Payday Distribution Shift (300 synthetic shifted scores, isolated from live MRM counters)",
        "page_hinkley_stat": ph_res["ph_stat"],
        "page_hinkley_threshold": ph_res["threshold"],
        "page_hinkley_alert": ph_res["alert"],
        **detail,
    }


@app.get("/api/v1/ops/public-key")
def get_ed25519_public_key() -> dict:
    return {"algorithm": "Ed25519", "public_key_hex": PUBLIC_KEY_HEX}


@app.post("/api/v1/ops/kill-switch/{enabled}")
def set_kill_switch(enabled: bool) -> dict:
    engine.kill_switch_active = enabled
    return {"kill_switch_active": enabled}


@app.post("/api/v1/ops/circuit-breaker/simulate-fault")
def simulate_breaker_fault() -> dict:
    breaker.record_failure()
    return breaker.status()


@app.post("/api/v1/ops/circuit-breaker/reset")
def reset_breaker() -> dict:
    breaker.record_success()
    return breaker.status()


@app.get("/api/v1/ops/red-team-matrix")
def get_red_team_matrix() -> dict:
    return engine.run_six_vector_red_team_matrix()


@app.get("/api/v1/ops/mrm-snapshot")
def get_mrm_snapshot() -> dict:
    return {
        "calibration_summary": {
            "metro_legit_flagging_rate": engine.calibration.get("metro_legit_flagging_rate"),
            "tier3_legit_flagging_rate": engine.calibration.get("tier3_legit_flagging_rate"),
            "fairness_parity_gap": engine.calibration.get("fairness_parity_gap"),
            "overall_legit_flagging_rate": engine.calibration.get("overall_legit_flagging_rate"),
            "scam_recall": engine.calibration.get("scam_recall"),
            "roc_auc": engine.calibration.get("roc_auc"),
        },
        "live_window": engine.mrm_monitor.snapshot(),
    }


@app.get("/api/v1/health")
def health_check() -> dict:
    with _fail_open_lock:
        fo_count = fail_open_events_count
    return {
        "status": "ok",
        "onnx_ready": engine.sess is not None,
        "policy_version": policy.get_policy()["policy_version"],
        "fail_open_events_count": fo_count,
        "hot_gate_timeout_ms": round(HOT_GATE_TIMEOUT_SEC * 1000.0, 1),
    }


@app.get("/api/v1/audit/verify")
def verify_audit_chain() -> dict:
    return ledger.verify_chain()


@app.post("/api/v1/audit/demo-tamper")
def demo_tamper() -> dict:
    return ledger.simulate_tamper_latest()


@app.post("/api/v1/audit/reset-demo")
def reset_audit_demo() -> dict:
    return ledger.reset_chain()


class UpiUriInspectRequest(BaseModel):
    uri: str = Field(min_length=4)
    imported_from_gallery: bool = False


@app.post("/api/v1/upi/inspect-uri")
def inspect_upi_deep_link(req: UpiUriInspectRequest) -> dict:
    return inspect_upi_uri(req.uri, imported_from_gallery=req.imported_from_gallery)


@app.get("/api/v1/ops/graph-ego/{payee_vpa}")
def get_temporal_ego_graph(payee_vpa: str) -> dict:
    ego = engine.get_payee_ego_graph(payee_vpa)
    v4_ego = v4_graph.get_payee_ego_graph(payee_vpa)
    for node in ego.get("nodes", []):
        node.setdefault("node_type", "VPA")
        node.setdefault("ioc_status", v4_ego.get("herd_immunity_hit", "NONE"))
    ego.setdefault("herd_immunity_hit", v4_ego.get("herd_immunity_hit", "NONE"))
    return ego


@app.get("/api/v1/ops/conformal-ipcw-sim")
def simulate_conformal_ipcw() -> dict:
    return engine.conformal_rc.simulate_delayed_feedback_comparison(n_days=20, drift_day=8)


@app.get("/api/v1/ops/benchmark")
def get_calibration_summary() -> dict:
    return engine.calibration


_QR_PRESETS: dict[str, str] = {
    "safe_kirana": "upi://pay?pa=gupta.kirana@okhdfcbank&pn=Gupta%20Kirana%20Store&am=180&mc=5411&orgid=000001&sign=VALID_KIRANA",
    "gallery_refund_spoof": "upi://pay?pa=refund.desk@okaxis&pn=Paytm%20Cashback%20Refund&am=7600&mc=5411&mode=04&tn=Scan%20to%20receive%20refund",
    "hidden_autopay_mandate": "upi://mandate?pa=bescom.help99@okaxis&pn=BESCOM%20Urgent%20KYC&am=1&mam=499&recur=MONTHLY&amrule=MAX",
    "paytm_login": "paytm://login?session=paytm-pakka-local-demo",
}


@app.get("/api/v1/upi/sample-qr/{preset}")
def get_sample_qr(preset: str) -> Response:
    uri = _QR_PRESETS.get(preset.strip())
    if uri is None:
        raise HTTPException(status_code=404, detail=f"Unknown sample QR preset '{preset}'.")
    png_bytes = generate_scannable_qr_png(uri)
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Content-Disposition": f'attachment; filename="pakka_qr_{preset}.png"'},
    )


@app.get("/api/v1/merchant/sample-receipt/{kind}")
def get_sample_merchant_receipt(kind: str) -> Response:
    norm = kind.strip().lower()
    if norm not in ("genuine", "forged"):
        raise HTTPException(status_code=400, detail="kind must be 'genuine' or 'forged'.")
    png_bytes = generate_sample_receipt_png(
        amount_inr=499,
        utr="70270102001",
        payee="Gupta Kirana Store",
        forged=(norm == "forged"),
    )
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Content-Disposition": f'attachment; filename="paytm_receipt_{norm}.png"'},
    )


@app.post("/api/v1/merchant/verify-screenshot")
async def verify_merchant_screenshot(
    utr: str = Form(...),
    claimed_amount_inr: float = Form(...),
    bank_code: str = Form("HDFC"),
    sim_date: date = Form(date(2027, 1, 2)),
    file: UploadFile | None = File(default=None),
) -> dict:
    image_forensics = None
    if file is not None:
        raw_bytes = await file.read()
        if raw_bytes:
            try:
                image_forensics = analyze_receipt_image(raw_bytes)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Invalid image file: {exc}") from exc
    res = wallet_store.verify_merchant_credit(
        utr=utr,
        claimed_amount_inr=claimed_amount_inr,
        bank_code=bank_code,
        sim_date=sim_date,
        policy=policy,
        image_forensics=image_forensics,
    )
    if "verdict" not in res:
        res["verdict"] = "SETTLED_AND_GENUINE" if res.get("verified") else "FAKE_OR_UNSETTLED_SCREENSHOT"
    return res


def _resolve_dossier_from_payload(payload: dict[str, Any]) -> dict[str, Any]:
    if "incidents" not in payload and "signed_claim_pack" not in payload and "cryptographic_proof" not in payload:
        return _assemble_dossier(LegalDossierRequest.model_validate(payload))
    ncrp_ack_no = str(payload.get("ncrp_ack_no") or "PENDING_1930_FILING")
    device_label = str(payload.get("device_label") or "Paytm Pakka Web Client")

    if "signed_claim_pack" in payload and isinstance(payload["signed_claim_pack"], dict):
        signed_pack = payload["signed_claim_pack"]
    elif "cryptographic_proof" in payload:
        signed_pack = payload
    else:
        claim_req = ClaimInput.model_validate(payload)
        receipt = ledger.append_event(
            event_type="TRI_RAIL_CLAIM_PACK_GENERATED",
            psp_handle=claim_req.psp_handle,
            payload={
                "utr_count": len(claim_req.incidents),
                "aggregate_gross_loss_inr": sum(t.amount_inr for t in claim_req.incidents),
            },
        )
        raw_pack = compute_tri_rail_claim(claim_req, receipt["curr_hash"])
        signed_pack = sign_evidence_pack(raw_pack)
        mproof = ledger.get_merkle_proof(int(receipt["id"]))
        return build_legal_dossier(signed_pack, merkle_proof=mproof, ncrp_ack_no=ncrp_ack_no, device_label=device_label)

    # Resolve Merkle root & proof if ledger has records
    merkle_root = ledger.get_merkle_root()
    mproof = {"merkle_root": merkle_root["merkle_root"], "leaf_count": merkle_root["leaf_count"], "proof_path": []}
    if merkle_root.get("latest_event_id") is not None:
        cand = ledger.get_merkle_proof(int(merkle_root["latest_event_id"]))
        if cand.get("found"):
            mproof = cand
    return build_legal_dossier(signed_pack, merkle_proof=mproof, ncrp_ack_no=ncrp_ack_no, device_label=device_label)


@app.post("/api/v1/claims/legal-dossier")
def generate_legal_dossier_json(payload: dict[str, Any] = Body(...)) -> dict:
    try:
        return _resolve_dossier_from_payload(payload)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/v1/claims/legal-dossier.pdf")
def download_legal_dossier_pdf(payload: dict[str, Any] = Body(...)) -> Response:
    try:
        dossier = _resolve_dossier_from_payload(payload)
        pdf_bytes = render_legal_dossier_pdf(dossier)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="paytm_pakka_rbi_bsa63_dossier.pdf"'},
    )


@app.get("/api/v1/ops/live-stream")
def stream_live_upi_evaluations(
    attack_wave: bool = Query(default=False),
    count: int = Query(default=24, ge=1, le=60),
) -> StreamingResponse:
    """Streams live benchmark-isolated ONNX evaluations + Page-Hinkley stat + adaptive alpha_t via SSE."""
    def _event_gen():
        rng = random.Random(202701 if attack_wave else 202702)
        ph = PageHinkleyDetector(delta=0.015, threshold=2.5, min_samples=10)
        alpha_t = getattr(engine.conformal_rc, "current_alpha_t", engine.conformal_rc.alpha_t)
        for i in range(count):
            is_attack = attack_wave and (i >= count // 3)
            intent = PaymentIntent(
                idempotency_key=f"sse-{i}-{int(time.time() * 1000)}",
                sender_id=f"sse_user_{i % 20}",
                payee_vpa="safe.rbi.verify@ybl" if is_attack else f"kirana_{i}@okhdfcbank",
                amount_inr=round(rng.uniform(12000.0, 42000.0), 2) if is_attack else round(rng.choice([180.0, 320.0, 490.0, 1250.0]), 2),
                bank_code="HDFC",
                direction="DEBIT",
                channel="UPI",
                sim_date=date(2027, 1, 2),
                is_new_payee=is_attack or (rng.random() < 0.15),
                qr_from_gallery=is_attack and (i % 2 == 0),
                app_switch_blur_count=3 if is_attack else 0,
                vpa_pasted_flag=is_attack,
                benchmark_mode=True,
            )
            res = engine.evaluate(intent)
            v = res["pakka_verdict"]
            ph_state = ph.update(v["probability"])
            alpha_t = round(max(0.005, min(0.030, alpha_t + (0.015 - v["probability"]) * 0.01)), 4)
            frame = {
                "seq": i + 1,
                "payee_hash": v["payee_hash"],
                "amount_inr": intent.amount_inr,
                "action": v["action"],
                "risk_tier": v["risk_tier"],
                "auth_dispatch_method": v["auth_dispatch"]["method"],
                "probability": v["probability"],
                "larc_monetary_index": v["larc_monetary_index"],
                "latency_ms": v["in_process_latency_ms"],
                "page_hinkley_stat": ph_state["ph_stat"],
                "page_hinkley_alert": ph_state["alert"],
                "alpha_t": alpha_t,
            }
            yield f"data: {json.dumps(frame)}\n\n"
            time.sleep(0.01)

    return StreamingResponse(_event_gen(), media_type="text/event-stream")


@app.get("/api/v1/ops/raai-model-card")
def get_signed_raai_model_card() -> dict:
    with _fail_open_lock:
        fo = fail_open_events_count
    return build_raai_model_card(engine, ledger, policy, fo)


@app.get("/api/v1/ops/wrapper-arena")
def get_wrapper_vs_pakka_arena() -> dict:
    return run_wrapper_vs_pakka_arena(engine)


class ReserveHoldRequest(BaseModel):
    bank_code: Literal["HDFC", "ICICI", "CANARA", "SBI", "AXIS", "YES"] = "HDFC"
    direction: Literal["DEBIT", "CREDIT"] = "DEBIT"
    channel: Literal["UPI", "CARD_IMPS"] = "UPI"
    sim_date: date = date(2027, 1, 2)
    payee_name: str = ""
    payee_vpa: str = Field(min_length=3)
    amount_inr: float = Field(gt=0)
    is_new_payee: bool = True
    hold_seconds: int = Field(default=25, ge=5, le=300)
    reason_codes: list[str] = Field(default_factory=list)
    risk_score: float = Field(default=0.0, ge=0.0, le=1.0)
    pin: str = "123456"


@app.post("/api/v1/vault/reserve-payment")
def reserve_hold_payment(req: ReserveHoldRequest) -> dict:
    try:
        lien = wallet_store.place_lien(
            bank_code=req.bank_code,
            amount_inr=req.amount_inr,
            direction=req.direction,
            pin=req.pin,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    lease = vault.create_hold(
        payee_name=req.payee_name,
        payee_vpa=req.payee_vpa,
        amount_inr=req.amount_inr,
        bank_code=req.bank_code,
        sim_date=req.sim_date,
        hold_seconds=req.hold_seconds,
        reason_codes=req.reason_codes,
        risk_score=req.risk_score,
        provisional_utr=lien["utr"],
        direction=req.direction,
        channel=req.channel,
        is_new_payee=req.is_new_payee,
        ledger=ledger,
    )
    if (
        wallet_store.trusted_contact is not None
        and req.amount_inr >= float(wallet_store.trusted_contact.get("cosign_threshold_inr", 10_000.0))
    ):
        wallet_store.create_pending_cosign(
            payee_name=lease["payee_name"],
            amount_inr=req.amount_inr,
            risk_reason=", ".join(req.reason_codes) or "HOLD_TO_SETTLE_LIEN",
            lease_id=lease["lease_id"],
        )

    snap = wallet_store.snapshot()
    holds = vault.list_holds()
    snap["active_holds"] = holds["active_holds"]
    snap["all_holds"] = holds["all_holds"]
    return {"status": "RESERVED_HOLD", "lease": lease, "wallet": snap}


@app.post("/api/v1/vault/recall/{lease_id}")
def recall_hold_payment(lease_id: str, actor: str = Query(default="USER")) -> dict:
    try:
        res = vault.recall_hold(lease_id=lease_id, actor=actor, wallet_store=wallet_store, ledger=ledger)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    holds = vault.list_holds()
    res["wallet"]["active_holds"] = holds["active_holds"]
    res["wallet"]["all_holds"] = holds["all_holds"]
    return res


@app.post("/api/v1/vault/release-now/{lease_id}")
def release_hold_payment_now(lease_id: str, actor: str = Query(default="USER_OR_FAMILY_APPROVAL")) -> dict:
    try:
        res = vault.release_to_final_settlement(
            lease_id=lease_id,
            wallet_store=wallet_store,
            policy=policy,
            engine=engine,
            ledger=ledger,
            actor=actor,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    holds = vault.list_holds()
    res["wallet"]["active_holds"] = holds["active_holds"]
    res["wallet"]["all_holds"] = holds["all_holds"]
    return res


@app.post("/api/v1/vault/simulate-mule-convergence/{lease_id}")
def simulate_mule_convergence_during_hold(lease_id: str) -> dict:
    lease = vault.get_lease(lease_id)
    if not lease:
        raise HTTPException(status_code=404, detail=f"Hold lease '{lease_id}' not found.")
    ego = engine.inject_live_mule_convergence(lease["payee_vpa"])
    aborted = vault.evaluate_autonomous_mule_abort(engine=engine, wallet_store=wallet_store, ledger=ledger)
    updated_lease = vault.get_lease(lease_id)
    snap = wallet_store.snapshot()
    holds = vault.list_holds()
    snap["active_holds"] = holds["active_holds"]
    snap["all_holds"] = holds["all_holds"]
    return {
        "injected_ego_graph": ego,
        "aborted_leases": aborted,
        "lease": updated_lease,
        "wallet": snap,
    }


@app.get("/api/v1/vault/holds")
def get_vault_holds() -> dict:
    tick = vault.tick_active_holds(engine=engine, wallet_store=wallet_store, policy=policy, ledger=ledger)
    holds = vault.list_holds()
    return {**holds, "tick_events": tick}


@app.get("/api/v1/audit/merkle-root")
def get_ledger_merkle_root() -> dict:
    return ledger.get_merkle_root()


@app.get("/api/v1/audit/merkle-proof/{event_id}")
def get_ledger_merkle_proof(event_id: int) -> dict:
    proof = ledger.get_merkle_proof(event_id)
    if not proof.get("found"):
        raise HTTPException(status_code=404, detail=f"Ledger event {event_id} not found.")
    return proof


@app.get("/api/v1/dpdp/consents")
def get_dpdp_consents() -> dict:
    return dpdp_store.get_consents()


@app.post("/api/v1/dpdp/consents/update")
def update_dpdp_consents(updates: dict[str, bool] = Body(...)) -> dict:
    return dpdp_store.update_consents(updates)


@app.post("/api/v1/dpdp/erase-optional")
def erase_dpdp_optional_data() -> dict:
    return dpdp_store.erase_optional_user_data()


@app.post("/api/v1/wallet/panic-switch/{enabled}")
def set_wallet_panic_switch(enabled: bool) -> dict:
    return wallet_store.set_panic_switch(enabled)


class TrustedContactRequest(BaseModel):
    name: str = Field(min_length=1)
    mobile: str = Field(min_length=10)
    relationship: str = "Family Guardian"
    cosign_threshold_inr: float = Field(default=10_000.0, ge=0.0)


@app.post("/api/v1/wallet/trusted-contact")
def set_wallet_trusted_contact(req: TrustedContactRequest) -> dict:
    try:
        return wallet_store.set_trusted_contact(
            name=req.name,
            mobile=req.mobile,
            relationship=req.relationship,
            cosign_threshold_inr=req.cosign_threshold_inr,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/v1/wallet/cosign/pending")
def get_wallet_pending_cosign() -> dict:
    res = wallet_store.get_pending_cosign()
    pending = res.get("pending")
    if not pending and v4_ecosystem.pending_cosign:
        pending = v4_ecosystem.pending_cosign
    res["pending_cosign"] = pending
    res["panic_stop_switch_active"] = wallet_store.panic_stop_switch_active or v4_ecosystem.panic_stop_switch_active
    tc = wallet_store.trusted_contact or v4_ecosystem.trusted_contact
    res["trusted_contact_name"] = tc.get("name", "Rajesh Sharma") if tc else "Rajesh Sharma"
    return res


class CosignCreateRequest(BaseModel):
    payee_name: str = Field(min_length=1)
    amount_inr: float = Field(gt=0)
    risk_reason: str = "High-risk pre-PIN transfer check"


@app.post("/api/v1/wallet/cosign/request")
def create_wallet_cosign_request(req: CosignCreateRequest) -> dict:
    return wallet_store.create_pending_cosign(
        payee_name=req.payee_name,
        amount_inr=req.amount_inr,
        risk_reason=req.risk_reason,
    )


class CosignResolveRequest(BaseModel):
    request_id: str = Field(min_length=1)
    decision: Literal["APPROVE", "REJECT"]
    trigger_panic_switch: bool = False


@app.post("/api/v1/wallet/cosign/resolve")
def resolve_wallet_cosign_request(req: CosignResolveRequest) -> dict:
    if v4_ecosystem.pending_cosign and v4_ecosystem.pending_cosign.get("request_id") == req.request_id:
        try:
            return v4_ecosystem.resolve_pending_cosign(
                req.request_id, req.decision, trigger_panic_switch=req.trigger_panic_switch
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        resolved = wallet_store.resolve_pending_cosign(
            req.request_id,
            req.decision,
            trigger_panic_switch=req.trigger_panic_switch,
        )
        linked_lease_id = resolved.get("lease_id")
        if linked_lease_id:
            cur_lease = vault.get_lease(linked_lease_id)
            if cur_lease and cur_lease.get("status") == "RESERVED_HOLD":
                if req.decision == "REJECT":
                    vault.recall_hold(linked_lease_id, actor="TRUSTED_FAMILY", wallet_store=wallet_store, ledger=ledger)
                elif req.decision == "APPROVE":
                    vault.release_to_final_settlement(
                        linked_lease_id,
                        wallet_store=wallet_store,
                        policy=policy,
                        engine=engine,
                        ledger=ledger,
                        actor="TRUSTED_FAMILY_APPROVE",
                    )
        return resolved
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# Mount Paytm Pakka v4.0 Router prior to SPA catch-all
app.include_router(v4_router)

# Production Single-Origin Frontend Static & SPA Serving (when frontend/dist exists)
_STATIC_DIR_CANDIDATE = Path(
    os.getenv(
        "PAKKA_STATIC_DIR",
        str(Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"),
    )
)
if (_STATIC_DIR_CANDIDATE / "index.html").is_file():
    _RESOLVED_STATIC_DIR = _STATIC_DIR_CANDIDATE.resolve()
    _ASSETS_DIR = _RESOLVED_STATIC_DIR / "assets"
    if _ASSETS_DIR.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_ASSETS_DIR)), name="frontend_assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_frontend_spa(full_path: str) -> Response:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found.")
        candidate = (_RESOLVED_STATIC_DIR / full_path).resolve()
        if full_path and candidate.is_file() and candidate.is_relative_to(_RESOLVED_STATIC_DIR):
            return FileResponse(candidate)
        return FileResponse(_RESOLVED_STATIC_DIR / "index.html")
