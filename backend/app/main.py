from __future__ import annotations

import hashlib
import os
import random
import threading
import time
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.engine import PakkaEngine, PaymentIntent
from app.ledger_chain import SakshyaLedger
from app.rbi_2027 import ClaimInput, compute_tri_rail_claim
from app.resilience import (
    PUBLIC_KEY_HEX,
    HotReloadBankPolicy,
    IdempotencyConflictError,
    IdempotentReplayCache,
    System2CircuitBreaker,
    sign_evidence_pack,
    verify_signed_evidence_pack,
)

ALLOWED_ORIGINS = os.getenv(
    "PAKKA_ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173",
).split(",")

app = FastAPI(title="Paytm Pakka RFC Prototype API", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in ALLOWED_ORIGINS if o.strip()],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Idempotency-Key"],
    expose_headers=["X-Idempotent-Replay"],
)

policy = HotReloadBankPolicy()
breaker = System2CircuitBreaker(failure_threshold=3, recovery_timeout_sec=20.0)
replay_cache = IdempotentReplayCache(max_items=10_000, ttl_sec=300.0)
ledger = SakshyaLedger()
engine = PakkaEngine(policy=policy, breaker=breaker)

_fail_open_lock = threading.Lock()
fail_open_events_count = 0


def _build_fail_open_verdict(intent: PaymentIntent, latency_ms: float) -> dict:
    payee_hash = hashlib.sha256(intent.payee_vpa.encode("utf-8")).hexdigest()[:16]
    return {
        "pakka_verdict": {
            "fail_open_fallback": True,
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
        result = engine.evaluate(intent)
    except HTTPException:
        raise
    except Exception:
        with _fail_open_lock:
            fail_open_events_count += 1
        latency_ms = (time.perf_counter() - t0) * 1000.0
        fallback = _build_fail_open_verdict(intent, latency_ms)
        if not intent.benchmark_mode:
            bg.add_task(
                ledger.append_event,
                "PRE_PIN_FAIL_OPEN_FALLBACK",
                intent.psp_handle,
                {
                    "payee_hash": fallback["pakka_verdict"]["payee_hash"],
                    "amount_inr": intent.amount_inr,
                    "fail_open_fallback": True,
                },
            )
        return fallback

    if result.get("duplicate_suppressed"):
        return result

    verdict = result["pakka_verdict"]
    if not intent.benchmark_mode:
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


class SafeExitRequest(BaseModel):
    psp_handle: str = "@pthdfc"
    amount_inr: float = Field(gt=0)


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
    return {
        "revoked": True,
        "status": "MANDATE_REVOKED_PRE_DEBIT",
        "message_hi": "AutoPay mandate rok diya gaya hai. Agla recurring debit nahi katega.",
        "sakshya_receipt": receipt,
    }


@app.post("/api/v1/safe-exit")
def trigger_safe_exit(req: SafeExitRequest) -> dict:
    receipt = ledger.append_event(
        event_type="USER_INITIATED_SAFE_EXIT_PAUSE",
        psp_handle=req.psp_handle,
        payload={"amount_inr": req.amount_inr, "client_side_cool_off": True},
    )
    return {
        "screen_title": "Safe-Exit Pause Active",
        "subtitle_hi": "Local UPI PIN entry roka gaya hai. Aapke paise surakshit hain. Call kaat kar shaanti se verify karein.",
        "npci_switch_touched": False,
        "sakshya_receipt": receipt,
    }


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
    """Computes real 10-bin training-quantile PSI for a simulated Diwali/payday shift without mutating live MRM counters."""
    rng = random.Random(2027)
    shifted_scores = [min(0.99, max(0.0, rng.betavariate(2.8, 3.2))) for _ in range(300)]
    detail = engine.mrm_monitor.compute_psi_detail(shifted_scores)
    return {
        "scenario": "Simulated Festival / Payday Distribution Shift (300 synthetic shifted scores, isolated from live MRM counters)",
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


@app.get("/api/v1/ops/benchmark")
def get_calibration_summary() -> dict:
    return engine.calibration
