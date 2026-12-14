from __future__ import annotations

import copy
import hashlib
import json
import math
import os
import threading
import time
from bisect import bisect_right
from collections import OrderedDict, deque
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

POLICY_PATH = Path(__file__).resolve().parent.parent / "models" / "bank_sms_policy.json"

_ENV_PRIV_HEX = os.getenv("PAKKA_ED25519_PRIVATE_KEY_HEX", "").strip()
_SIGNING_KEY = (
    Ed25519PrivateKey.from_private_bytes(bytes.fromhex(_ENV_PRIV_HEX))
    if len(_ENV_PRIV_HEX) == 64
    else Ed25519PrivateKey.generate()
)
PUBLIC_KEY_HEX = _SIGNING_KEY.public_key().public_bytes_raw().hex()

DEFAULT_BANK_POLICY: dict[str, Any] = {
    "policy_version": "2027.01.01-v1",
    "banks": {
        "HDFC": {
            "effective_date": "2027-01-01",
            "channels": ["UPI"],
            "silent_debit_up_to_inr": 500.0,
            "silent_credit_up_to_inr": 500.0,
        },
        "ICICI": {
            "effective_date": "2027-01-07",
            "channels": ["UPI", "CARD_IMPS"],
            "silent_debit_up_to_inr": 500.0,
            "silent_credit_up_to_inr": 500.0,
        },
        "CANARA": {
            "effective_date": "2027-01-01",
            "channels": ["UPI", "CARD_IMPS"],
            "silent_debit_up_to_inr": 200.0,
            "silent_credit_up_to_inr": 500.0,
        },
        "SBI": {
            "effective_date": "2099-01-01",
            "channels": ["UPI", "CARD_IMPS"],
            "silent_debit_up_to_inr": 0.0,
            "silent_credit_up_to_inr": 0.0,
        },
        "AXIS": {
            "effective_date": "2099-01-01",
            "channels": ["UPI", "CARD_IMPS"],
            "silent_debit_up_to_inr": 0.0,
            "silent_credit_up_to_inr": 0.0,
        },
        "YES": {
            "effective_date": "2099-01-01",
            "channels": ["UPI", "CARD_IMPS"],
            "silent_debit_up_to_inr": 0.0,
            "silent_credit_up_to_inr": 0.0,
        },
    },
    "change_log": [],
}


class HotReloadBankPolicy:
    """Thread-safe, copy-on-write bank SMS policy with atomic file swaps and maker-checker log."""

    def __init__(self, path: Path = POLICY_PATH) -> None:
        self.path = path
        self._lock = threading.Lock()
        self._mtime_ns: int = 0
        self._last_stat_check: float = 0.0
        self._cache: dict[str, Any] = copy.deepcopy(DEFAULT_BANK_POLICY)
        self._ensure_file()

    def _atomic_write(self, data: dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = self.path.with_suffix(".json.tmp")
        tmp_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
        os.replace(tmp_path, self.path)
        self._mtime_ns = self.path.stat().st_mtime_ns
        self._cache = copy.deepcopy(data)

    def _ensure_file(self) -> None:
        with self._lock:
            if not self.path.exists():
                self._atomic_write(copy.deepcopy(DEFAULT_BANK_POLICY))
            else:
                self._reload_locked()

    def _reload_locked(self) -> None:
        stat = self.path.stat()
        if stat.st_mtime_ns != self._mtime_ns:
            self._cache = json.loads(self.path.read_text(encoding="utf-8"))
            self._mtime_ns = stat.st_mtime_ns

    def get_policy(self) -> dict[str, Any]:
        with self._lock:
            self._reload_locked()
            return copy.deepcopy(self._cache)

    def update_bank_rule(
        self,
        bank_code: str,
        effective_date: str,
        channels: list[str],
        silent_debit_up_to_inr: float,
        silent_credit_up_to_inr: float,
        proposer_id: str,
        approver_id: str,
        note: str = "",
    ) -> dict[str, Any]:
        if not proposer_id or not approver_id or proposer_id.strip() == approver_id.strip():
            raise ValueError("Two-person maker-checker approval required (distinct proposer_id and approver_id).")
        date.fromisoformat(effective_date)
        code = bank_code.upper().strip()

        with self._lock:
            self._reload_locked()
            updated = copy.deepcopy(self._cache)
            old_rule = copy.deepcopy(updated["banks"].get(code))
            new_rule = {
                "effective_date": effective_date,
                "channels": [c.upper().strip() for c in channels],
                "silent_debit_up_to_inr": float(silent_debit_up_to_inr),
                "silent_credit_up_to_inr": float(silent_credit_up_to_inr),
            }
            updated["banks"][code] = new_rule
            updated["policy_version"] = f"hot-reload-{int(time.time())}"
            updated.setdefault("change_log", []).append(
                {
                    "timestamp_utc": datetime.now(timezone.utc).isoformat(),
                    "bank_code": code,
                    "proposer_id": proposer_id.strip(),
                    "approver_id": approver_id.strip(),
                    "note": note,
                    "old_rule": old_rule,
                    "new_rule": new_rule,
                }
            )
            self._atomic_write(updated)
            return copy.deepcopy(self._cache)

    def is_sms_silent(
        self,
        bank_code: str,
        amount_inr: float,
        direction: str,
        channel: str,
        sim_date: date,
    ) -> tuple[bool, str]:
        now_m = time.monotonic()
        with self._lock:
            if (now_m - self._last_stat_check) >= 0.5:
                self._reload_locked()
                self._last_stat_check = now_m
            rule = self._cache["banks"].get(bank_code.upper())
        if not rule:
            return False, "Standard bank SMS active."
        if channel.upper() not in rule.get("channels", []):
            return False, f"Standard {channel.upper()} SMS active."

        eff = date.fromisoformat(rule["effective_date"])
        limit = (
            float(rule["silent_debit_up_to_inr"])
            if direction.upper() == "DEBIT"
            else float(rule["silent_credit_up_to_inr"])
        )
        if sim_date >= eff and limit > 0.0 and amount_inr <= limit:
            return (
                True,
                f"{bank_code.upper()} {channel.upper()} {direction.lower()} SMS silent for <= Rs.{limit:.0f} from {eff.isoformat()} (email only).",
            )
        return False, "Standard bank SMS active."


class IdempotencyConflictError(Exception):
    """Raised when an existing X-Idempotency-Key is reused with a different request payload."""


class IdempotentReplayCache:
    """Replays exact cached verdict for identical (key, payload_hash); raises 409 on payload mismatch."""

    def __init__(self, max_items: int = 10_000, ttl_sec: float = 300.0) -> None:
        self.max_items = max_items
        self.ttl_sec = ttl_sec
        self._lock = threading.Lock()
        self._store: OrderedDict[str, tuple[float, str, dict[str, Any]]] = OrderedDict()

    @staticmethod
    def hash_payload(payload: dict[str, Any]) -> str:
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str).encode("utf-8")
        return hashlib.sha256(canonical).hexdigest()

    def lookup(self, key: str, payload_hash: str) -> dict[str, Any] | None:
        with self._lock:
            entry = self._store.get(key)
            if not entry:
                return None
            ts, stored_hash, response = entry
            if (time.time() - ts) > self.ttl_sec:
                self._store.pop(key, None)
                return None
            if stored_hash != payload_hash:
                raise IdempotencyConflictError(f"Idempotency key '{key}' already used with a different payload.")
            self._store.move_to_end(key)
            return copy.deepcopy(response)

    def store(self, key: str, payload_hash: str, response: dict[str, Any]) -> None:
        with self._lock:
            self._store[key] = (time.time(), payload_hash, copy.deepcopy(response))
            self._store.move_to_end(key)
            while len(self._store) > self.max_items:
                self._store.popitem(last=False)


class System2CircuitBreaker:
    """3-state circuit breaker (CLOSED -> OPEN -> HALF_OPEN) isolating payment path from LLM faults."""

    def __init__(self, failure_threshold: int = 3, recovery_timeout_sec: float = 20.0) -> None:
        self.failure_threshold = failure_threshold
        self.recovery_timeout_sec = recovery_timeout_sec
        self._lock = threading.Lock()
        self.state: str = "CLOSED"
        self.consecutive_failures: int = 0
        self.opened_at: float = 0.0

    def allow_llm(self) -> bool:
        with self._lock:
            if self.state == "CLOSED":
                return True
            if self.state == "OPEN" and (time.time() - self.opened_at) >= self.recovery_timeout_sec:
                self.state = "HALF_OPEN"
                return True
            return self.state == "HALF_OPEN"

    def record_success(self) -> None:
        with self._lock:
            self.consecutive_failures = 0
            self.state = "CLOSED"

    def record_failure(self) -> None:
        with self._lock:
            self.consecutive_failures += 1
            if self.consecutive_failures >= self.failure_threshold or self.state == "HALF_OPEN":
                self.state = "OPEN"
                self.opened_at = time.time()

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "state": self.state,
                "consecutive_failures": self.consecutive_failures,
                "failure_threshold": self.failure_threshold,
                "recovery_timeout_sec": self.recovery_timeout_sec,
            }


class PageHinkleyDetector:
    """Sequential change-point drift detector for sudden fraud-wave bursts."""

    def __init__(self, delta: float = 0.015, threshold: float = 2.5, min_samples: int = 25) -> None:
        self.delta = float(delta)
        self.threshold = float(threshold)
        self.min_samples = int(min_samples)
        self._lock = threading.Lock()
        self.n: int = 0
        self.mean: float = 0.0
        self.m_t: float = 0.0
        self.min_m_t: float = 0.0

    def update(self, x: float) -> dict[str, Any]:
        val = float(x)
        with self._lock:
            self.n += 1
            self.mean += (val - self.mean) / self.n
            self.m_t += val - self.mean - self.delta
            if self.m_t < self.min_m_t:
                self.min_m_t = self.m_t
            ph_stat = max(0.0, self.m_t - self.min_m_t)
            alert = (self.n >= self.min_samples) and (ph_stat > self.threshold)
            return {
                "samples": self.n,
                "mean": round(self.mean, 4),
                "ph_stat": round(ph_stat, 4),
                "threshold": self.threshold,
                "alert": alert,
            }

    def status(self) -> dict[str, Any]:
        with self._lock:
            ph_stat = max(0.0, self.m_t - self.min_m_t)
            alert = (self.n >= self.min_samples) and (ph_stat > self.threshold)
            return {
                "samples": self.n,
                "mean": round(self.mean, 4),
                "ph_stat": round(ph_stat, 4),
                "threshold": self.threshold,
                "alert": alert,
            }


class MRMDriftMonitor:
    """Live RBI Dec 3, 2026 MRM tracker computing 10-bin training-quantile PSI, Page-Hinkley drift, and cohort parity."""

    def __init__(
        self,
        quantile_edges: list[float],
        expected_proportions: list[float],
        window_size: int = 2000,
    ) -> None:
        if len(quantile_edges) != 11 or len(expected_proportions) != 10:
            quantile_edges = [round(i / 10.0, 2) for i in range(11)]
            expected_proportions = [0.1] * 10
        self.quantile_edges = [float(e) for e in quantile_edges]
        self.expected_proportions = [max(float(b), 1e-4) for b in expected_proportions]
        self._lock = threading.Lock()
        self.records: deque[dict[str, Any]] = deque(maxlen=window_size)
        self.page_hinkley = PageHinkleyDetector(delta=0.015, threshold=2.5, min_samples=25)

    def record(self, cohort: str, flagged: bool, latency_ms: float, prob: float) -> None:
        with self._lock:
            self.records.append(
                {"cohort": cohort, "flagged": flagged, "latency_ms": float(latency_ms), "prob": float(prob)}
            )
        self.page_hinkley.update(prob)

    def total_records(self) -> int:
        with self._lock:
            return len(self.records)

    def compute_psi_detail(self, probs: list[float]) -> dict[str, Any]:
        if not probs:
            return {
                "psi": 0.0,
                "status": "NO_DATA",
                "bins": [
                    {
                        "bin": i + 1,
                        "low": self.quantile_edges[i],
                        "high": self.quantile_edges[i + 1],
                        "expected": self.expected_proportions[i],
                        "actual": 0.0,
                        "contribution": 0.0,
                    }
                    for i in range(10)
                ],
            }

        counts = [0] * 10
        inner_edges = self.quantile_edges[1:-1]  # 9 internal split points
        for p in probs:
            idx = bisect_right(inner_edges, float(p))
            counts[min(9, max(0, idx))] += 1

        n = len(probs)
        psi_total = 0.0
        bins_detail = []
        for i in range(10):
            actual_p = max(counts[i] / n, 1e-4)
            expected_p = self.expected_proportions[i]
            contrib = (actual_p - expected_p) * math.log(actual_p / expected_p)
            psi_total += contrib
            bins_detail.append(
                {
                    "bin": i + 1,
                    "low": self.quantile_edges[i],
                    "high": self.quantile_edges[i + 1],
                    "expected": round(expected_p, 4),
                    "actual": round(counts[i] / n, 4),
                    "contribution": round(contrib, 4),
                }
            )
        psi_rounded = round(psi_total, 4)
        status = "DRIFT_ALERT" if psi_rounded > 0.20 else ("MODERATE_SHIFT" if psi_rounded > 0.10 else "STABLE")
        return {"psi": psi_rounded, "status": status, "bins": bins_detail}

    def compute_psi(self, probs: list[float]) -> float:
        return float(self.compute_psi_detail(probs)["psi"])

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            snap = list(self.records)
        ph_status = self.page_hinkley.status()
        if not snap:
            return {
                "total_scored": 0,
                "status": "WARMING_UP",
                "psi": 0.0,
                "psi_detail": self.compute_psi_detail([]),
                "page_hinkley_stat": ph_status["ph_stat"],
                "page_hinkley_threshold": ph_status["threshold"],
                "page_hinkley_alert": ph_status["alert"],
                "page_hinkley_samples": ph_status["samples"],
                "overall_flagging_rate": 0.0,
                "metro_flagging_rate": 0.0,
                "tier3_flagging_rate": 0.0,
                "parity_gap": 0.0,
                "guardrail_kill_breached": False,
            }

        lats = sorted(r["latency_ms"] for r in snap)
        probs = [r["prob"] for r in snap]
        n = len(snap)
        metro = [r for r in snap if r["cohort"] == "metro"]
        tier3 = [r for r in snap if r["cohort"] == "tier3"]
        overall_flag = sum(1 for r in snap if r["flagged"]) / n
        metro_flag = (sum(1 for r in metro if r["flagged"]) / len(metro)) if metro else 0.0
        tier3_flag = (sum(1 for r in tier3 if r["flagged"]) / len(tier3)) if tier3 else 0.0
        psi_detail = self.compute_psi_detail(probs)
        psi = psi_detail["psi"]

        return {
            "total_scored": n,
            "psi": psi,
            "psi_status": psi_detail["status"],
            "psi_drift_warning": psi > 0.20 and n >= 50,
            "psi_detail": psi_detail,
            "page_hinkley_stat": ph_status["ph_stat"],
            "page_hinkley_threshold": ph_status["threshold"],
            "page_hinkley_alert": ph_status["alert"],
            "page_hinkley_samples": ph_status["samples"],
            "overall_flagging_rate": round(overall_flag, 4),
            "metro_flagging_rate": round(metro_flag, 4),
            "tier3_flagging_rate": round(tier3_flag, 4),
            "parity_gap": round(abs(metro_flag - tier3_flag), 4),
            "guardrail_kill_breached": overall_flag > 0.02 and n >= 100,
            "latency_ms": {
                "p50": round(lats[int(0.50 * (n - 1))], 2),
                "p95": round(lats[int(0.95 * (n - 1))], 2),
                "p99": round(lats[int(0.99 * (n - 1))], 2),
            },
        }


def sign_evidence_pack(pack: dict[str, Any]) -> dict[str, Any]:
    """Asymmetric Ed25519 signature; ensure_ascii=False guarantees UTF-8 byte parity with browser Web Crypto."""
    unsigned = {k: v for k, v in pack.items() if k != "cryptographic_proof"}
    canonical = json.dumps(unsigned, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str).encode("utf-8")
    sig_hex = _SIGNING_KEY.sign(canonical).hex()
    return {
        **unsigned,
        "cryptographic_proof": {
            "algorithm": "Ed25519",
            "signature_hex": sig_hex,
            "public_key_hex": PUBLIC_KEY_HEX,
        },
    }


def verify_signed_evidence_pack(signed_pack: dict[str, Any], expected_public_key_hex: str | None = None) -> dict[str, Any]:
    """Offline Ed25519 verifier requiring only the public key (never touches private key)."""
    proof = signed_pack.get("cryptographic_proof") or {}
    sig_hex = proof.get("signature_hex", "")
    pub_hex = expected_public_key_hex or proof.get("public_key_hex", "")
    unsigned = {k: v for k, v in signed_pack.items() if k != "cryptographic_proof"}
    canonical = json.dumps(unsigned, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str).encode("utf-8")
    try:
        pub = Ed25519PublicKey.from_public_bytes(bytes.fromhex(pub_hex))
        pub.verify(bytes.fromhex(sig_hex), canonical)
        return {"valid": True, "status": "PACK_VERIFIED"}
    except (ValueError, InvalidSignature):
        return {"valid": False, "status": "SIGNATURE_MISMATCH"}
