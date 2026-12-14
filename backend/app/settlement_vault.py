from __future__ import annotations

import copy
import hashlib
import threading
import time
from datetime import date
from typing import Any


class HoldToSettleVault:
    """
    Prototype Soft Cool-Off Vault Simulator (RFC Simulation Only).
    Note on regulatory precision: NPCI UPI Reserve Pay (NPCI/UPI/OC-228/2025-26) is capped at
    Rs.10,000 strictly for verified online merchants and is NOT claimed for high-value P2P holds;
    Paytm Pakka production protections run strictly inside the TPAP pre-PIN UX layer.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._seq = 0
        self._leases: dict[str, dict[str, Any]] = {}
        self._order: list[str] = []

    def reset(self) -> None:
        with self._lock:
            self._leases.clear()
            self._order.clear()
            self._seq = 0

    def create_hold(
        self,
        *,
        payee_name: str,
        payee_vpa: str,
        amount_inr: float,
        bank_code: str,
        sim_date: date,
        hold_seconds: int = 25,
        reason_codes: list[str] | None = None,
        risk_score: float = 0.0,
        provisional_utr: str = "",
        direction: str = "DEBIT",
        channel: str = "UPI",
        is_new_payee: bool = True,
        ledger: Any = None,
    ) -> dict[str, Any]:
        now = time.time()
        ttl = max(5, int(hold_seconds))
        clean_vpa = payee_vpa.strip()
        clean_name = payee_name.strip() or clean_vpa.split("@")[0]

        with self._lock:
            self._seq += 1
            lease_id = f"LSE-{int(now * 1000) % 1_000_000:06d}-{self._seq:03d}"
            utr = provisional_utr or f"77{int(now * 1000) % 10_000_000_000:010d}"
            payee_hash = hashlib.sha256(clean_vpa.lower().encode("utf-8")).hexdigest()[:16]
            commitment_src = f"{lease_id}|{utr}|{payee_hash}|{amount_inr:.2f}|{now:.3f}"
            lease_commitment_hash = hashlib.sha256(commitment_src.encode("utf-8")).hexdigest()

            lease: dict[str, Any] = {
                "lease_id": lease_id,
                "provisional_utr": utr,
                "payee_name": clean_name,
                "payee_vpa": clean_vpa,
                "payee_hash": payee_hash,
                "amount_inr": round(float(amount_inr), 2),
                "bank_code": bank_code.upper().strip(),
                "direction": direction.upper().strip(),
                "channel": channel.upper().strip(),
                "sim_date": sim_date.isoformat(),
                "is_new_payee": bool(is_new_payee),
                "hold_seconds": ttl,
                "created_at_epoch": now,
                "expires_at_epoch": now + ttl,
                "remaining_seconds": ttl,
                "status": "RESERVED_HOLD",
                "purpose_code": "77_RISK_HOLD",
                "reason_codes": list(reason_codes or []),
                "risk_score": round(float(risk_score), 4),
                "lease_commitment_hash": lease_commitment_hash,
                "resolution_actor": None,
                "resolution_note": "Funds locked in Pakka Lien Vault; Background Mule Watcher active.",
                "resolved_at_epoch": None,
            }
            self._leases[lease_id] = lease
            self._order.insert(0, lease_id)

        if ledger is not None:
            ledger.append_event(
                event_type="HOLD_TO_SETTLE_LIEN_CREATED",
                psp_handle=f"@pt{bank_code.lower()}",
                payload={
                    "lease_id": lease_id,
                    "payee_hash": payee_hash,
                    "amount_inr": round(float(amount_inr), 2),
                    "hold_seconds": ttl,
                    "purpose_code": "77_RISK_HOLD",
                    "lease_commitment_hash": lease_commitment_hash,
                },
            )
        return copy.deepcopy(lease)

    def _with_remaining(self, lease: dict[str, Any], now: float) -> dict[str, Any]:
        out = copy.deepcopy(lease)
        if out["status"] == "RESERVED_HOLD":
            out["remaining_seconds"] = max(0, int(round(out["expires_at_epoch"] - now)))
        else:
            out["remaining_seconds"] = 0
        return out

    def get_lease(self, lease_id: str) -> dict[str, Any] | None:
        now = time.time()
        with self._lock:
            lease = self._leases.get(lease_id)
            return self._with_remaining(lease, now) if lease else None

    def recall_hold(
        self,
        lease_id: str,
        actor: str,
        wallet_store: Any,
        ledger: Any = None,
    ) -> dict[str, Any]:
        now = time.time()
        norm_actor = actor.upper().strip() or "USER"
        target_status = "REJECTED_BY_FAMILY" if norm_actor == "TRUSTED_FAMILY" else "RECALLED_BY_USER"

        with self._lock:
            lease = self._leases.get(lease_id)
            if not lease:
                raise KeyError(f"Hold lease '{lease_id}' not found.")
            if lease["status"] != "RESERVED_HOLD":
                raise ValueError(f"Hold lease '{lease_id}' is already finalized ({lease['status']}).")

            lease["status"] = target_status
            lease["resolution_actor"] = norm_actor
            lease["resolved_at_epoch"] = now
            lease["resolution_note"] = (
                "Rejected by Pakka Parivar Family Guardian; reserved lien refunded instantly (Rs.0 loss)."
                if target_status == "REJECTED_BY_FAMILY"
                else "Recalled by user during Hold-to-Settle cool-off window (Rs.0 loss)."
            )
            snapshot_lease = self._with_remaining(lease, now)

        wallet_snapshot = wallet_store.release_lien_refund(
            payee_name=snapshot_lease["payee_name"],
            payee_vpa=snapshot_lease["payee_vpa"],
            amount_inr=snapshot_lease["amount_inr"],
            sim_date=date.fromisoformat(snapshot_lease["sim_date"]),
            status_tag="RECALLED_ZERO_LOSS",
            reason_codes=snapshot_lease["reason_codes"],
            note=snapshot_lease["resolution_note"],
        )

        if ledger is not None:
            ledger.append_event(
                event_type="HOLD_TO_SETTLE_RECALLED",
                psp_handle=f"@pt{snapshot_lease['bank_code'].lower()}",
                payload={
                    "lease_id": lease_id,
                    "actor": norm_actor,
                    "status": target_status,
                    "amount_refunded_inr": snapshot_lease["amount_inr"],
                    "payee_hash": snapshot_lease["payee_hash"],
                },
            )
        return {"lease": snapshot_lease, "wallet": wallet_snapshot}

    def evaluate_autonomous_mule_abort(
        self,
        engine: Any,
        wallet_store: Any,
        ledger: Any = None,
    ) -> list[dict[str, Any]]:
        """
        Inspects every active RESERVED_HOLD lease against the live NetworkX ProtoCP temporal
        graph. If sudden mule-ring convergence is detected on a held payee VPA, autonomously
        aborts settlement and returns funds to the user's Available Balance.
        """
        with self._lock:
            active_ids = [lid for lid, item in self._leases.items() if item["status"] == "RESERVED_HOLD"]
            active_copies = [copy.deepcopy(self._leases[lid]) for lid in active_ids]

        aborted: list[dict[str, Any]] = []
        now = time.time()

        for lease in active_copies:
            vpa = lease["payee_vpa"]
            ego = engine.get_payee_ego_graph(vpa)
            sims = ego.get("proto_similarities", {})
            passthrough = float(sims.get("pass_through_mule", 0.0))
            collect_hub = float(sims.get("collect_burst_hub", 0.0))
            inflow_senders = {
                e["source"]
                for e in ego.get("edges", [])
                if e.get("target") == vpa and e.get("edge_type") in ("BURST_INFLOW", "CAMOUFLAGE_WARMUP")
            }

            if passthrough >= 0.55 or collect_hub >= 0.55 or len(inflow_senders) >= 3:
                with self._lock:
                    cur = self._leases.get(lease["lease_id"])
                    if not cur or cur["status"] != "RESERVED_HOLD":
                        continue
                    cur["status"] = "AUTO_ABORTED_MULE_CONVERGENCE"
                    cur["resolution_actor"] = "AUTONOMOUS_PROTOCP_WATCHER"
                    cur["resolved_at_epoch"] = now
                    cur["resolution_note"] = (
                        f"Autonomous ProtoCP Daemon aborted transfer: payee mule similarity "
                        f"({max(passthrough, collect_hub):.2f}) & {len(inflow_senders)} convergent inflows detected."
                    )
                    updated_lease = self._with_remaining(cur, now)

                wallet_store.release_lien_refund(
                    payee_name=updated_lease["payee_name"],
                    payee_vpa=updated_lease["payee_vpa"],
                    amount_inr=updated_lease["amount_inr"],
                    sim_date=date.fromisoformat(updated_lease["sim_date"]),
                    status_tag="AUTONOMOUS_MULE_ABORT_SAVED",
                    reason_codes=updated_lease["reason_codes"] + ["AUTONOMOUS_MULE_CONVERGENCE"],
                    note=updated_lease["resolution_note"],
                )
                if ledger is not None:
                    ledger.append_event(
                        event_type="AUTONOMOUS_MULE_ABORT_EXECUTED",
                        psp_handle=f"@pt{updated_lease['bank_code'].lower()}",
                        payload={
                            "lease_id": updated_lease["lease_id"],
                            "payee_hash": updated_lease["payee_hash"],
                            "amount_saved_inr": updated_lease["amount_inr"],
                            "proto_passthrough_sim": passthrough,
                            "proto_collect_burst_sim": collect_hub,
                            "convergent_inflows": len(inflow_senders),
                        },
                    )
                aborted.append(updated_lease)

        return aborted

    def release_to_final_settlement(
        self,
        lease_id: str,
        wallet_store: Any,
        policy: Any,
        engine: Any,
        ledger: Any = None,
        actor: str = "TIMER_OR_USER_RELEASE",
    ) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            lease = self._leases.get(lease_id)
            if not lease:
                raise KeyError(f"Hold lease '{lease_id}' not found.")
            if lease["status"] != "RESERVED_HOLD":
                raise ValueError(f"Hold lease '{lease_id}' is already finalized ({lease['status']}).")
            lease["status"] = "SETTLED_FINAL"
            lease["resolution_actor"] = actor
            lease["resolved_at_epoch"] = now
            lease["resolution_note"] = "Hold window cleared cleanly; final UPI settlement released."
            snapshot_lease = self._with_remaining(lease, now)

        settled = wallet_store.finalize_lien_settlement(
            policy=policy,
            bank_code=snapshot_lease["bank_code"],
            direction=snapshot_lease["direction"],
            channel=snapshot_lease["channel"],
            sim_date=date.fromisoformat(snapshot_lease["sim_date"]),
            payee_name=snapshot_lease["payee_name"],
            payee_vpa=snapshot_lease["payee_vpa"],
            amount_inr=snapshot_lease["amount_inr"],
            is_new_payee=snapshot_lease["is_new_payee"],
            provisional_utr=snapshot_lease["provisional_utr"],
        )
        if snapshot_lease["direction"] == "DEBIT":
            engine.record_small_debit("consumer_demo_01", snapshot_lease["amount_inr"], snapshot_lease["is_new_payee"])
        engine.update_warm_graph("consumer_demo_01", snapshot_lease["payee_vpa"], snapshot_lease["amount_inr"], False)

        if ledger is not None:
            ledger.append_event(
                event_type="HOLD_TO_SETTLE_FINALIZED",
                psp_handle=f"@pt{snapshot_lease['bank_code'].lower()}",
                payload={
                    "lease_id": lease_id,
                    "utr": settled["receipt"]["utr"],
                    "amount_inr": snapshot_lease["amount_inr"],
                    "actor": actor,
                },
            )
        return {"lease": snapshot_lease, "receipt": settled["receipt"], "wallet": settled["wallet"]}

    def tick_active_holds(
        self,
        engine: Any,
        wallet_store: Any,
        policy: Any,
        ledger: Any = None,
    ) -> dict[str, Any]:
        aborted = self.evaluate_autonomous_mule_abort(engine, wallet_store, ledger)
        now = time.time()
        with self._lock:
            expired_ids = [
                lid
                for lid, item in self._leases.items()
                if item["status"] == "RESERVED_HOLD" and now >= item["expires_at_epoch"]
            ]

        finalized: list[dict[str, Any]] = []
        for lid in expired_ids:
            try:
                res = self.release_to_final_settlement(lid, wallet_store, policy, engine, ledger, actor="EXPIRY_AUTO_SETTLE")
                finalized.append(res["lease"])
            except ValueError:
                pass

        return {"aborted": aborted, "finalized": finalized}

    def list_holds(self) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            items = [self._with_remaining(self._leases[lid], now) for lid in self._order if lid in self._leases]
            active = [x for x in items if x["status"] == "RESERVED_HOLD"]
            return {
                "active_holds": active,
                "all_holds": items,
                "active_count": len(active),
                "total_reserved_inr": round(sum(float(x["amount_inr"]) for x in active), 2),
            }
