"""
TPAP Ecosystem Controls:
  1. Pakka Parivar Opt-In Trusted Person Mechanism (distinct mobile, zero balance shown,
     zero financial liability - filling RBI Nov 23, 2026 Draft UPI/Mandate exclusion)
  2. Client-Side UPI Panic Stop-Switch (blocks outward DEBIT; inward CREDIT stays open)
  3. Biometric UPI OC-226A Settlement Cap Enforcement (strict <= INR 10,000)
  4. Merchant "Din Pakka Karo" Authoritative Credit UTR + PIL ELA Forensics
     (Flaw #2 Fix: Authoritative Credit UTR is final source of truth; ELA is forensic badge;
      verified merchants feed back into Paytm's verified-merchant allowlist)
"""
from __future__ import annotations

import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Any

from .auth_orchestrator import NPCI_OC226A_BIOMETRIC_LIMIT_INR
from .screenshot_forensics import analyze_receipt_image


class TPAPEcosystemStore:
    """Thread-safe state for Pakka Parivar, Panic Switch, Biometric Settlement & Merchant Counter."""

    def __init__(self, owner_mobile: str = "9876543210") -> None:
        self._lock = threading.Lock()
        self.owner_mobile = owner_mobile
        self.reset()

    def reset(self) -> None:
        with self._lock:
            self.balance_inr = 62450.0
            self.panic_stop_switch_active = False
            self.in_known_safe_location = True
            self.trusted_contact: dict[str, Any] = {
                "enabled": True,
                "name": "Rohan Sharma (Son)",
                "mobile": "9811554433",
                "threshold_inr": 10000.0,
                "zero_balance_visibility": True,
                "zero_financial_liability": True,
            }
            self.pending_cosign: dict[str, Any] | None = None
            self.passbook: list[dict[str, Any]] = []
            self.verified_merchant_allowlist: set[str] = {
                "apollo.er@hdfcbank",
                "bses.bill@okaxis",
            }
            self.merchant_settled_credits: dict[str, dict[str, Any]] = {
                "UTR70270102001": {
                    "utr": "UTR70270102001",
                    "amount_inr": 499.0,
                    "payer_vpa": "rahul.buyer@ptsbi",
                    "merchant_vpa": "gupta.kirana@okhdfcbank",
                    "settled_date": "2027-01-02",
                    "bank_code": "HDFC",
                    "sms_delivered": False,
                    "sms_note": "HDFC UPI credit <= Rs.500 SMS suppressed from Jan 1, 2027",
                }
            }

    def configure_trusted_contact(
        self, name: str, mobile: str, threshold_inr: float, enabled: bool
    ) -> dict[str, Any]:
        clean_mob = "".join(ch for ch in (mobile or "") if ch.isdigit())[-10:]
        if len(clean_mob) != 10:
            raise ValueError("Trusted contact mobile must be a valid 10-digit Indian number.")
        if clean_mob == self.owner_mobile:
            raise ValueError("RBI Draft Para 76FV rule: Trusted contact mobile must differ from account owner's mobile.")
        with self._lock:
            self.trusted_contact = {
                "enabled": bool(enabled),
                "name": name.strip() or "Trusted Family Member",
                "mobile": clean_mob,
                "threshold_inr": max(1000.0, float(threshold_inr)),
                "zero_balance_visibility": True,
                "zero_financial_liability": True,
            }
            return dict(self.trusted_contact)

    def set_panic_switch(self, active: bool) -> dict[str, Any]:
        with self._lock:
            self.panic_stop_switch_active = bool(active)
            return {
                "panic_stop_switch_active": self.panic_stop_switch_active,
                "outward_debits_allowed": not self.panic_stop_switch_active,
                "inward_credits_allowed": True,
                "policy_ref": "Mirrors RBI Nov 23, 2026 Draft Para 76FH for UPI inside TPAP",
            }

    def create_pending_cosign(
        self,
        payee_name: str,
        payee_vpa: str,
        amount_inr: float,
        reason_codes: list[str],
        coercion_score: float = 0.0,
    ) -> dict[str, Any]:
        """Privacy-safe family approval request (strictly ZERO account balance exposed!)."""
        with self._lock:
            req = {
                "request_id": f"COSIGN-{uuid.uuid4().hex[:8].upper()}",
                "status": "PENDING",
                "payee_name": payee_name,
                "payee_vpa": payee_vpa,
                "amount_inr": round(float(amount_inr), 2),
                "reason_codes": list(reason_codes),
                "coercion_stress_score": round(float(coercion_score), 3),
                "trusted_contact_name": self.trusted_contact["name"],
                "account_balance_exposed": False,
                "trusted_person_financial_liability": "ZERO",
                "expires_in_minutes": 60,
                "created_utc": datetime.now(timezone.utc).isoformat(),
            }
            self.pending_cosign = req
            return dict(req)

    def resolve_pending_cosign(
        self, request_id: str, decision: str, trigger_panic_switch: bool = False
    ) -> dict[str, Any]:
        dec = decision.strip().upper()
        if dec not in ("APPROVE", "REJECT"):
            raise ValueError("Decision must be APPROVE or REJECT")
        with self._lock:
            if not self.pending_cosign or self.pending_cosign["request_id"] != request_id:
                raise ValueError("No matching pending co-sign request found")
            self.pending_cosign["status"] = "APPROVED" if dec == "APPROVE" else "REJECTED"
            self.pending_cosign["resolved_utc"] = datetime.now(timezone.utc).isoformat()
            if dec == "REJECT":
                self.passbook.insert(0, {
                    "utr": f"SHIELD{int(time.time() * 1000) % 10**8:08d}",
                    "payee_name": self.pending_cosign["payee_name"],
                    "payee_vpa": self.pending_cosign["payee_vpa"],
                    "amount_inr": self.pending_cosign["amount_inr"],
                    "status": "PROTECTED_ZERO_LOSS",
                    "protected_by": "PAKKA_PARIVAR_FAMILY_REJECT",
                })
                if trigger_panic_switch:
                    self.panic_stop_switch_active = True
            res = dict(self.pending_cosign)
            res["panic_stop_switch_active"] = self.panic_stop_switch_active
            return res

    def settle_upi_payment(
        self,
        *,
        direction: str,
        amount_inr: float,
        payee_name: str,
        payee_vpa: str,
        auth_method: str = "UPI_PIN",
        pin: str = "123456",
        biometric_verified: bool = False,
    ) -> dict[str, Any]:
        """Settle payment enforcing Panic Stop-Switch and NPCI OC-226A Rs.10k Biometric cap."""
        d = direction.strip().upper()
        with self._lock:
            if d == "DEBIT" and self.panic_stop_switch_active:
                raise PermissionError(
                    "Client-Side UPI Panic Stop-Switch is ACTIVE: outward debits are paused while inward credits remain open."
                )

            if d == "DEBIT":
                if auth_method == "BIOMETRIC_ON_DEVICE":
                    if amount_inr > NPCI_OC226A_BIOMETRIC_LIMIT_INR:
                        raise ValueError(
                            f"NPCI/UPI/OC-226A statutory cap violated: Biometric UPI is capped at INR {NPCI_OC226A_BIOMETRIC_LIMIT_INR:,.0f}."
                        )
                    if not biometric_verified:
                        raise ValueError("On-device biometric verification required.")
                else:
                    if not (len(pin) == 6 and pin.isdigit()):
                        raise ValueError("Valid 6-digit UPI PIN required.")

                if amount_inr > self.balance_inr:
                    raise ValueError("Insufficient account balance.")
                self.balance_inr = round(self.balance_inr - amount_inr, 2)
                status = "DEBITED"
            else:
                self.balance_inr = round(self.balance_inr + amount_inr, 2)
                status = "CREDITED"

            utr = f"70{int(time.time() * 1000) % 10**10:010d}"
            entry = {
                "utr": utr,
                "direction": d,
                "amount_inr": round(float(amount_inr), 2),
                "payee_name": payee_name,
                "payee_vpa": payee_vpa,
                "auth_method": auth_method if d == "DEBIT" else "INWARD_CREDIT",
                "status": status,
                "balance_after_inr": self.balance_inr,
            }
            self.passbook.insert(0, entry)
            return entry

    def verify_merchant_credit_screenshot(
        self,
        *,
        utr: str,
        claimed_amount_inr: float,
        img_bytes: bytes | None = None,
    ) -> dict[str, Any]:
        """
        Merchant "Din Pakka Karo" Counter Verifier (Master Spec Part 5 Flaw #2 Fix):
        - Authoritative Credit UTR Settlement Ledger is ALWAYS final ground truth
          (prevents WhatsApp-compressed genuine screenshots from being falsely rejected).
        - PIL ELA + metadata inspection serves as an instant visual forensic badge.
        - Confirmed genuine settled credits feed back into Paytm's verified_merchant_allowlist.
        """
        clean_utr = (utr or "").strip().upper()
        img_forensics = analyze_receipt_image(img_bytes) if img_bytes else None

        with self._lock:
            record = self.merchant_settled_credits.get(clean_utr)
            utr_matched = (
                record is not None
                and abs(float(record["amount_inr"]) - float(claimed_amount_inr)) < 0.01
            )
            promoted_merchant_vpa: str | None = None
            if utr_matched and record and record.get("merchant_vpa"):
                promoted_merchant_vpa = str(record["merchant_vpa"]).lower()
                self.verified_merchant_allowlist.add(promoted_merchant_vpa)
            allowlist_size = len(self.verified_merchant_allowlist)

        tamper_suspected = bool(img_forensics and img_forensics["image_tamper_suspected"])

        if utr_matched and not tamper_suspected:
            verdict = "GENUINE_SETTLED_CREDIT"
            soundbox_hi = f"Paytm par {int(claimed_amount_inr)} rupaye prapt hue. Pakka Confirmed!"
        elif utr_matched and tamper_suspected:
            # Flaw #2 Fix: Authoritative ledger confirms money genuinely arrived despite image recompression/warning!
            verdict = "GENUINE_SETTLED_CREDIT_WITH_IMAGE_WARNING"
            soundbox_hi = f"Khate mein {int(claimed_amount_inr)} rupaye settled hain (image compression warning)."
        else:
            verdict = "FAKE_OR_UNSETTLED_SCREENSHOT"
            soundbox_hi = "Savdhaan! Yeh nakli ya adhoora screenshot hai. Aapke khate mein paisa nahi aaya hai."

        return {
            "verdict": verdict,
            "utr_checked": clean_utr,
            "claimed_amount_inr": round(float(claimed_amount_inr), 2),
            "ledger_settled_match": utr_matched,
            "authoritative_source": "PAYTM_MERCHANT_SETTLEMENT_LEDGER",
            "ledger_record": record,
            "image_forensics": img_forensics,
            "image_tamper_suspected": tamper_suspected,
            "promoted_to_verified_merchant_allowlist": promoted_merchant_vpa,
            "verified_merchant_allowlist_count": allowlist_size,
            "soundbox_hi": soundbox_hi,
        }
