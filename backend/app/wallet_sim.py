from __future__ import annotations

import copy
import threading
import time
from datetime import date
from typing import Any

from app.resilience import HotReloadBankPolicy

BANK_ACCOUNT_META: dict[str, dict[str, str]] = {
    "HDFC": {"label": "HDFC Savings ..4821", "psp_handle": "@pthdfc"},
    "ICICI": {"label": "ICICI Savings ..7319", "psp_handle": "@pthdfc"},
    "CANARA": {"label": "Canara Savings ..2094", "psp_handle": "@pthdfc"},
    "SBI": {"label": "SBI Savings ..5512", "psp_handle": "@ptsbi"},
    "AXIS": {"label": "Axis Savings ..6108", "psp_handle": "@ptaxis"},
    "YES": {"label": "YES Bank Savings ..9042", "psp_handle": "@ptyes"},
}

DEFAULT_SAVED_CONTACTS: list[dict[str, Any]] = [
    {
        "name": "Gupta Kirana Store",
        "mobile": "9811204512",
        "vpa": "gupta.kirana@okhdfcbank",
        "banking_name": "RAMESH GUPTA KIRANA",
        "is_new_payee": False,
        "is_verified_essential_mcc": False,
        "default_amount_inr": 180.0,
        "tag": "Saved Kirana",
    },
    {
        "name": "Apollo Hospitals ER",
        "mobile": "9810998877",
        "vpa": "apollo.er@hdfcbank",
        "banking_name": "APOLLO HOSPITALS ENTERPRISE LTD",
        "is_new_payee": True,
        "is_verified_essential_mcc": True,
        "default_amount_inr": 18000.0,
        "tag": "Verified Essential",
    },
    {
        "name": "Rohan Sharma (Son)",
        "mobile": "9811554433",
        "vpa": "rohan.sharma@pthdfc",
        "banking_name": "ROHAN SHARMA",
        "is_new_payee": False,
        "is_verified_essential_mcc": False,
        "default_amount_inr": 2000.0,
        "tag": "Family",
    },
    {
        "name": "Metro Electricity Board",
        "mobile": "9810001122",
        "vpa": "bses.bill@okaxis",
        "banking_name": "BSES RAJDHANI POWER LIMITED",
        "is_new_payee": False,
        "is_verified_essential_mcc": True,
        "default_amount_inr": 2450.0,
        "tag": "Utility Bill",
    },
]


class DemoWalletStore:
    """Thread-safe stateful demo bank account, passbook, SMS inbox, and AutoPay mandate store."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._utr_seq = 0
        self.bank_code = "HDFC"
        self.psp_handle = "@pthdfc"
        self.balance_inr = 62450.0
        self.reserved_lien_inr = 0.0
        self.passbook: list[dict[str, Any]] = []
        self.sms_inbox: list[dict[str, Any]] = []
        self.active_mandates: list[dict[str, Any]] = []
        self.saved_contacts = copy.deepcopy(DEFAULT_SAVED_CONTACTS)
        self.owner_mobile = "9810000001"
        self.trusted_contact: dict[str, Any] | None = None
        self.pending_cosign: dict[str, Any] | None = None
        self.panic_stop_switch_active: bool = False
        self.merchant_credits: list[dict[str, Any]] = self._default_merchant_credits()

    @staticmethod
    def _default_merchant_credits() -> list[dict[str, Any]]:
        return [
            {
                "utr": "70270102001",
                "payer_name": "Ramesh Kumar",
                "amount_inr": 499.0,
                "txn_date": "2027-01-02",
                "bank_code": "HDFC",
                "channel": "UPI",
                "sms_delivered": False,
                "status": "SETTLED_CREDIT",
            }
        ]

    def _next_utr_locked(self) -> str:
        self._utr_seq += 1
        ms_tail = (int(time.time() * 1000) + self._utr_seq) % 10_000_000_000
        return f"70{ms_tail:010d}"

    def _snapshot_locked(self) -> dict[str, Any]:
        meta = BANK_ACCOUNT_META.get(self.bank_code, {"label": f"{self.bank_code} Savings ..4821", "psp_handle": "@pthdfc"})
        silent_debits = [
            t for t in self.passbook
            if t.get("status") == "DEBITED" and not t.get("sms_delivered", True)
        ]
        protected_events = [
            t for t in self.passbook
            if t.get("status") in ("PROTECTED_ZERO_LOSS", "RECALLED_ZERO_LOSS", "AUTONOMOUS_MULE_ABORT_SAVED")
        ]
        return {
            "account_label": meta["label"],
            "bank_code": self.bank_code,
            "psp_handle": self.psp_handle,
            "balance_inr": round(self.balance_inr, 2),
            "reserved_lien_inr": round(self.reserved_lien_inr, 2),
            "saved_contacts": copy.deepcopy(self.saved_contacts),
            "passbook": copy.deepcopy(self.passbook),
            "sms_inbox": copy.deepcopy(self.sms_inbox),
            "active_mandates": copy.deepcopy(self.active_mandates),
            "silent_window_summary": {
                "silent_debit_count": len(silent_debits),
                "silent_debit_total_inr": round(sum(float(t["amount_inr"]) for t in silent_debits), 2),
                "last_reason": silent_debits[0]["sms_suppression_reason"] if silent_debits else "",
            },
            "scam_value_prevented_inr": round(
                sum(float(t.get("amount_saved_inr", 0.0)) for t in protected_events), 2
            ),
            "panic_stop_switch_active": self.panic_stop_switch_active,
            "trusted_contact": copy.deepcopy(self.trusted_contact),
            "pending_cosign": copy.deepcopy(self.pending_cosign),
        }

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return self._snapshot_locked()

    def execute_upi_payment(
        self,
        policy: HotReloadBankPolicy,
        bank_code: str,
        direction: str,
        channel: str,
        sim_date: date,
        payee_name: str,
        payee_vpa: str,
        amount_inr: float,
        is_autopay_mandate: bool = False,
        mandate_max_amount_inr: float = 0.0,
        is_new_payee: bool = True,
        remark: str = "",
        pin: str = "123456",
        auth_method: str = "UPI_PIN",
        biometric_verified: bool = True,
    ) -> dict[str, Any]:
        norm_auth = auth_method.upper().strip()
        if norm_auth not in ("UPI_PIN", "BIOMETRIC_ON_DEVICE"):
            raise ValueError("Unsupported auth_method. Use 'UPI_PIN' or 'BIOMETRIC_ON_DEVICE'.")
        if amount_inr <= 0:
            raise ValueError("Amount must be greater than zero.")
        if norm_auth == "BIOMETRIC_ON_DEVICE":
            if not biometric_verified:
                raise ValueError("On-device biometric verification required.")
            if amount_inr > 10_000.0:
                raise ValueError("NPCI OC-226A caps Biometric UPI payments strictly at Rs.10,000; 6-digit UPI PIN required.")
        else:
            if not isinstance(pin, str) or len(pin) != 6 or not pin.isdigit():
                raise ValueError("Invalid 6-digit UPI PIN.")

        norm_bank = bank_code.upper().strip()
        norm_dir = direction.upper().strip()
        norm_chan = channel.upper().strip()

        with self._lock:
            if norm_dir == "DEBIT" and self.panic_stop_switch_active:
                raise ValueError("Panic Stop-Switch is active: outward UPI debits are paused while inward credits remain allowed.")
            if norm_dir == "DEBIT" and amount_inr > self.balance_inr:
                raise ValueError(f"Insufficient balance (Available: Rs.{self.balance_inr:.2f}).")

            self.bank_code = norm_bank
            self.psp_handle = BANK_ACCOUNT_META.get(norm_bank, {"psp_handle": "@pthdfc"})["psp_handle"]

            if norm_dir == "DEBIT":
                self.balance_inr = round(self.balance_inr - amount_inr, 2)
            else:
                self.balance_inr = round(self.balance_inr + amount_inr, 2)

            utr = self._next_utr_locked()
            txn_id = f"TXN_{utr[-8:]}"
            sms_silent, sms_reason = policy.is_sms_silent(norm_bank, amount_inr, norm_dir, norm_chan, sim_date)
            sms_delivered = not sms_silent
            suppression_reason = sms_reason if sms_silent else ""
            display_name = payee_name.strip() or payee_vpa.split("@")[0]

            record: dict[str, Any] = {
                "txn_id": txn_id,
                "utr": utr,
                "payee_name": display_name,
                "payee_vpa": payee_vpa,
                "amount_inr": round(float(amount_inr), 2),
                "txn_date": sim_date.isoformat(),
                "bank_code": norm_bank,
                "direction": norm_dir,
                "channel": norm_chan,
                "status": "DEBITED" if norm_dir == "DEBIT" else "CREDITED",
                "sms_delivered": sms_delivered,
                "sms_suppression_reason": suppression_reason,
                "is_new_payee": is_new_payee,
                "auth_method": norm_auth,
                "remark": remark,
            }
            self.passbook.insert(0, record)

            if sms_delivered:
                verb = "debited" if norm_dir == "DEBIT" else "credited"
                self.sms_inbox.insert(
                    0,
                    {
                        "sms_id": f"SMS_{utr[-6:]}",
                        "sender": f"{norm_bank}-BANK",
                        "date": sim_date.isoformat(),
                        "utr": utr,
                        "amount_inr": round(float(amount_inr), 2),
                        "body": (
                            f"{norm_bank} Bank: Rs.{amount_inr:.2f} {verb} via {norm_chan} "
                            f"(UTR {utr}) to {display_name}. Avl Bal Rs.{self.balance_inr:,.2f}."
                        ),
                    },
                )

            if is_autopay_mandate:
                self.active_mandates.insert(
                    0,
                    {
                        "mandate_id": f"MND_{utr[-6:]}",
                        "payee_name": display_name,
                        "payee_vpa": payee_vpa,
                        "initial_amount_inr": round(float(amount_inr), 2),
                        "max_recurring_inr": round(float(mandate_max_amount_inr), 2),
                        "frequency": "MONTHLY",
                        "status": "ACTIVE",
                        "created_date": sim_date.isoformat(),
                    },
                )

            return {"receipt": copy.deepcopy(record), "wallet": self._snapshot_locked()}

    def record_intercepted_event(
        self,
        payee_name: str,
        payee_vpa: str,
        amount_inr: float,
        sim_date: date,
        action_taken: str,
        reason_codes: list[str] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            self._utr_seq += 1
            display_name = payee_name.strip() or payee_vpa.split("@")[0]
            entry: dict[str, Any] = {
                "txn_id": f"PAKKA_SHIELD_{self._utr_seq:04d}",
                "utr": f"SHIELD_{self._utr_seq:04d}",
                "payee_name": display_name,
                "payee_vpa": payee_vpa,
                "amount_inr": round(float(amount_inr), 2),
                "amount_saved_inr": round(float(amount_inr), 2),
                "txn_date": sim_date.isoformat(),
                "bank_code": self.bank_code,
                "direction": "DEBIT",
                "channel": "UPI",
                "status": "PROTECTED_ZERO_LOSS",
                "action_taken": action_taken,
                "reason_codes": list(reason_codes or []),
                "sms_delivered": True,
                "sms_suppression_reason": "",
            }
            self.passbook.insert(0, entry)
            return {"event": copy.deepcopy(entry), "wallet": self._snapshot_locked()}

    def place_lien(
        self,
        bank_code: str,
        amount_inr: float,
        direction: str = "DEBIT",
        pin: str = "123456",
    ) -> dict[str, Any]:
        if not isinstance(pin, str) or len(pin) != 6 or not pin.isdigit():
            raise ValueError("Invalid 6-digit UPI PIN.")
        if amount_inr <= 0:
            raise ValueError("Amount must be greater than zero.")
        norm_bank = bank_code.upper().strip()
        norm_dir = direction.upper().strip()
        with self._lock:
            if norm_dir == "DEBIT" and self.panic_stop_switch_active:
                raise ValueError("Panic Stop-Switch is active: outward UPI debits are paused while inward credits remain allowed.")
            if amount_inr > self.balance_inr:
                raise ValueError(f"Insufficient balance (Available: Rs.{self.balance_inr:.2f}).")
            self.bank_code = norm_bank
            self.psp_handle = BANK_ACCOUNT_META.get(norm_bank, {"psp_handle": "@pthdfc"})["psp_handle"]
            self.balance_inr = round(self.balance_inr - amount_inr, 2)
            self.reserved_lien_inr = round(self.reserved_lien_inr + amount_inr, 2)
            utr = self._next_utr_locked()
            return {"utr": utr, "wallet": self._snapshot_locked()}

    def release_lien_refund(
        self,
        payee_name: str,
        payee_vpa: str,
        amount_inr: float,
        sim_date: date,
        status_tag: str = "RECALLED_ZERO_LOSS",
        reason_codes: list[str] | None = None,
        note: str = "",
    ) -> dict[str, Any]:
        with self._lock:
            self._utr_seq += 1
            release_amt = min(float(amount_inr), float(self.reserved_lien_inr))
            self.reserved_lien_inr = round(max(0.0, self.reserved_lien_inr - release_amt), 2)
            self.balance_inr = round(self.balance_inr + float(amount_inr), 2)
            display_name = payee_name.strip() or payee_vpa.split("@")[0]
            self.passbook.insert(
                0,
                {
                    "txn_id": f"LIEN_REFUND_{self._utr_seq:04d}",
                    "utr": f"REV_{self._utr_seq:04d}",
                    "payee_name": display_name,
                    "payee_vpa": payee_vpa,
                    "amount_inr": round(float(amount_inr), 2),
                    "amount_saved_inr": round(float(amount_inr), 2),
                    "txn_date": sim_date.isoformat(),
                    "bank_code": self.bank_code,
                    "direction": "DEBIT",
                    "channel": "UPI",
                    "status": status_tag,
                    "action_taken": note or status_tag,
                    "reason_codes": list(reason_codes or []),
                    "sms_delivered": True,
                    "sms_suppression_reason": "",
                },
            )
            return self._snapshot_locked()

    def finalize_lien_settlement(
        self,
        policy: HotReloadBankPolicy,
        bank_code: str,
        direction: str,
        channel: str,
        sim_date: date,
        payee_name: str,
        payee_vpa: str,
        amount_inr: float,
        is_new_payee: bool,
        provisional_utr: str,
    ) -> dict[str, Any]:
        norm_bank = bank_code.upper().strip()
        norm_dir = direction.upper().strip()
        norm_chan = channel.upper().strip()
        with self._lock:
            release_amt = min(float(amount_inr), float(self.reserved_lien_inr))
            self.reserved_lien_inr = round(max(0.0, self.reserved_lien_inr - release_amt), 2)
            utr = provisional_utr or self._next_utr_locked()
            txn_id = f"TXN_{utr[-8:]}"
            sms_silent, sms_reason = policy.is_sms_silent(norm_bank, amount_inr, norm_dir, norm_chan, sim_date)
            sms_delivered = not sms_silent
            suppression_reason = sms_reason if sms_silent else ""
            display_name = payee_name.strip() or payee_vpa.split("@")[0]
            record: dict[str, Any] = {
                "txn_id": txn_id,
                "utr": utr,
                "payee_name": display_name,
                "payee_vpa": payee_vpa,
                "amount_inr": round(float(amount_inr), 2),
                "txn_date": sim_date.isoformat(),
                "bank_code": norm_bank,
                "direction": norm_dir,
                "channel": norm_chan,
                "status": "DEBITED" if norm_dir == "DEBIT" else "CREDITED",
                "sms_delivered": sms_delivered,
                "sms_suppression_reason": suppression_reason,
                "is_new_payee": is_new_payee,
                "remark": "Released from Hold-to-Settle Vault",
            }
            self.passbook.insert(0, record)
            if sms_delivered:
                self.sms_inbox.insert(
                    0,
                    {
                        "sms_id": f"SMS_{utr[-6:]}",
                        "sender": f"{norm_bank}-BANK",
                        "date": sim_date.isoformat(),
                        "utr": utr,
                        "amount_inr": round(float(amount_inr), 2),
                        "body": (
                            f"{norm_bank} Bank: Rs.{amount_inr:.2f} debited via {norm_chan} "
                            f"(UTR {utr}) to {display_name}. Avl Bal Rs.{self.balance_inr:,.2f}."
                        ),
                    },
                )
            return {"receipt": copy.deepcopy(record), "wallet": self._snapshot_locked()}

    def revoke_mandate_in_wallet(self, payee_vpa: str, max_recurring_inr: float = 0.0) -> dict[str, Any]:
        norm_vpa = payee_vpa.strip().lower()
        with self._lock:
            matched = False
            for m in self.active_mandates:
                if str(m.get("payee_vpa", "")).strip().lower() == norm_vpa and m.get("status") == "ACTIVE":
                    m["status"] = "REVOKED"
                    matched = True
            if not matched:
                self._utr_seq += 1
                self.active_mandates.insert(
                    0,
                    {
                        "mandate_id": f"MND_REV_{self._utr_seq:04d}",
                        "payee_name": payee_vpa.split("@")[0],
                        "payee_vpa": payee_vpa,
                        "initial_amount_inr": 0.0,
                        "max_recurring_inr": round(float(max_recurring_inr), 2),
                        "frequency": "MONTHLY",
                        "status": "REVOKED",
                        "created_date": date(2027, 1, 2).isoformat(),
                    },
                )
            return self._snapshot_locked()

    def set_panic_switch(self, enabled: bool) -> dict[str, Any]:
        with self._lock:
            self.panic_stop_switch_active = bool(enabled)
            return self._snapshot_locked()

    def set_trusted_contact(
        self,
        name: str,
        mobile: str,
        relationship: str = "Family Guardian",
        cosign_threshold_inr: float = 10_000.0,
    ) -> dict[str, Any]:
        digits = "".join(ch for ch in mobile if ch.isdigit())
        if len(digits) < 10:
            raise ValueError("Trusted contact mobile number must have at least 10 digits.")
        if digits[-10:] == self.owner_mobile[-10:]:
            raise ValueError("Trusted contact mobile must differ from account owner mobile.")
        with self._lock:
            self.trusted_contact = {
                "name": name.strip() or "Family Guardian",
                "mobile": digits[-10:],
                "relationship": relationship.strip() or "Family Guardian",
                "cosign_threshold_inr": float(cosign_threshold_inr),
            }
            return self._snapshot_locked()

    def create_pending_cosign(
        self,
        payee_name: str,
        amount_inr: float,
        risk_reason: str,
        lease_id: str | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            self._utr_seq += 1
            req = {
                "request_id": f"COSIGN_{self._utr_seq:04d}",
                "payee_name": payee_name.strip() or "Unverified Receiver",
                "amount_inr": round(float(amount_inr), 2),
                "risk_reason": risk_reason,
                "lease_id": lease_id,
                "status": "PENDING",
                "guardian_name": (self.trusted_contact or {}).get("name", "Family Guardian"),
                "owner_balance_visible": False,
                "guardian_liability": "ZERO_LIABILITY",
            }
            self.pending_cosign = req
            return copy.deepcopy(req)

    def get_pending_cosign(self) -> dict[str, Any]:
        with self._lock:
            return {
                "trusted_contact": copy.deepcopy(self.trusted_contact),
                "pending": copy.deepcopy(self.pending_cosign),
                "owner_balance_visible": False,
                "guardian_liability": "ZERO_LIABILITY",
            }

    def resolve_pending_cosign(
        self,
        request_id: str,
        decision: str,
        trigger_panic_switch: bool = False,
    ) -> dict[str, Any]:
        norm = decision.upper().strip()
        if norm not in ("APPROVE", "REJECT"):
            raise ValueError("Co-sign decision must be 'APPROVE' or 'REJECT'.")
        with self._lock:
            if not self.pending_cosign or self.pending_cosign.get("request_id") != request_id:
                raise ValueError("No matching pending co-sign request found.")
            self.pending_cosign["status"] = "APPROVED" if norm == "APPROVE" else "REJECTED"
            if norm == "REJECT":
                self._utr_seq += 1
                amt = float(self.pending_cosign.get("amount_inr", 0.0))
                self.passbook.insert(
                    0,
                    {
                        "txn_id": f"PARIVAR_BLK_{self._utr_seq:04d}",
                        "utr": f"PARIVAR_{self._utr_seq:04d}",
                        "payee_name": self.pending_cosign.get("payee_name", "Blocked Payee"),
                        "payee_vpa": "blocked.by.parivar@upi",
                        "amount_inr": round(amt, 2),
                        "amount_saved_inr": round(amt, 2),
                        "txn_date": date(2027, 1, 2).isoformat(),
                        "bank_code": self.bank_code,
                        "direction": "DEBIT",
                        "channel": "UPI",
                        "status": "PROTECTED_ZERO_LOSS",
                        "action_taken": "PAKKA_PARIVAR_COSIGN_REJECT",
                        "reason_codes": [self.pending_cosign.get("risk_reason", "FAMILY_REJECTED")],
                        "sms_delivered": True,
                        "sms_suppression_reason": "",
                    },
                )
                if trigger_panic_switch:
                    self.panic_stop_switch_active = True
            self.pending_cosign["panic_stop_switch_active"] = self.panic_stop_switch_active
            return copy.deepcopy(self.pending_cosign)

    def verify_merchant_credit(
        self,
        utr: str,
        claimed_amount_inr: float,
        bank_code: str,
        sim_date: date,
        policy: HotReloadBankPolicy,
        image_forensics: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        norm_utr = utr.strip().upper().removeprefix("UTR")
        sms_silent, sms_reason = policy.is_sms_silent(bank_code, claimed_amount_inr, "CREDIT", "UPI", sim_date)
        with self._lock:
            match = next(
                (c for c in self.merchant_credits if c["utr"].strip().upper().removeprefix("UTR") == norm_utr),
                None,
            )
        tamper = bool(image_forensics and image_forensics.get("image_tamper_suspected"))
        settled_ok = (
            match is not None
            and round(float(match["amount_inr"]), 2) == round(float(claimed_amount_inr), 2)
        )
        verified = settled_ok and not tamper
        if tamper:
            status = "FORGED_SCREENSHOT_BLOCKED"
            soundbox_hi = f"Savdhan! Screenshot mein chhedchhad mili hai. Rs.{int(claimed_amount_inr)} accept na karein."
        elif not settled_ok:
            status = "UNSETTLED_OR_MISMATCH"
            soundbox_hi = f"Savdhan! UTR {utr} abhi aapke bank mein settle nahi hua hai."
        else:
            status = "SETTLED_VERIFIED"
            soundbox_hi = f"Paytm par {int(claimed_amount_inr)} rupaye prapt hue, UTR {match['utr']} pakka hai."

        return {
            "verified": verified,
            "status": status,
            "soundbox_audio_hi": soundbox_hi,
            "sms_suppressed": sms_silent,
            "sms_policy_note": sms_reason if sms_silent else "Bank credit SMS active.",
            "matched_credit": copy.deepcopy(match),
            "image_forensics": image_forensics,
        }

    def reset(self, bank_code: str = "HDFC") -> dict[str, Any]:
        norm_bank = bank_code.upper().strip()
        with self._lock:
            self.bank_code = norm_bank
            self.psp_handle = BANK_ACCOUNT_META.get(norm_bank, {"psp_handle": "@pthdfc"})["psp_handle"]
            self.balance_inr = 62450.0
            self.reserved_lien_inr = 0.0
            self.passbook = []
            self.sms_inbox = []
            self.active_mandates = []
            self.trusted_contact = None
            self.pending_cosign = None
            self.panic_stop_switch_active = False
            self.merchant_credits = self._default_merchant_credits()
            return self._snapshot_locked()
