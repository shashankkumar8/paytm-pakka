from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from datetime import date
import hashlib
import os
import random
import threading
import time
from typing import Literal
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
    PageHinkleyDetector,
    System2CircuitBreaker,
    sign_evidence_pack,
    verify_signed_evidence_pack,
)
from app.upi_forensics import inspect_upi_uri
from app.wallet_sim import DemoWalletStore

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
wallet_store = DemoWalletStore()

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
    return wallet_store.snapshot()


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
    return wallet_store.reset(bank_code=req.bank_code)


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
    return engine.get_payee_ego_graph(payee_vpa)


@app.get("/api/v1/ops/conformal-ipcw-sim")
def simulate_conformal_ipcw() -> dict:
    return engine.conformal_rc.simulate_delayed_feedback_comparison(n_days=20, drift_day=8)


@app.get("/api/v1/ops/benchmark")
def get_calibration_summary() -> dict:
    return engine.calibration
