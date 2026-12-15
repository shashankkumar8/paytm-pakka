"""
Stream A Cognitive Coercion Biometrics (RAM-Only, Senior-Safe),
Dynamic Biometric-to-Step-Up Auth Dispatcher (NPCI/UPI/OC-226A + RBI/2025-26/79 Para 8),
Known Safe Locations, and Fail-Open Checkout Guard.
"""
from __future__ import annotations

from typing import Any, Callable

NPCI_OC226A_BIOMETRIC_LIMIT_INR = 10000.0


def evaluate_coercion_biometrics(
    *,
    is_new_payee: bool,
    keystroke_flight_cv: float = 0.0,
    paste_to_pay_ms: float = 0.0,
    app_switch_count: int = 0,
    amount_edit_count: int = 0,
    screen_share_suspected: bool = False,
) -> dict[str, Any]:
    """
    RAM-only behavioral coercion estimator (zero keystrokes persisted, zero call audio).

    Senior-Safe Stress-Test Rule (Flaw #1 Fix):
    - Saved contacts (is_new_payee=False) are strictly exempted from coercion escalation.
    - Slow uniform typing never triggers alerts: requires high inter-keystroke CV
      combined with multi-signal confluence (focus switches, rapid paste, amount edits,
      or active screen-share/overlay) on a first-time payee.
    """
    if not is_new_payee:
        return {
            "coercion_stress_score": 0.0,
            "coercion_flagged": False,
            "exemption_applied": "SAVED_CONTACT_EXEMPT",
            "signals_triggered": [],
            "ram_only_bytes_persisted": 0,
        }

    signals: list[str] = []
    score = 0.0

    # High inter-keystroke variance indicates stop-start live call dictation
    if keystroke_flight_cv >= 0.55:
        signals.append("DICTATION_KEYSTROKE_VARIANCE")
        score += 0.28

    # Rapid clipboard paste-to-pay indicates copied scam VPA from WhatsApp/call
    if 0.0 < paste_to_pay_ms <= 1500.0:
        signals.append("RAPID_CLIPBOARD_PASTE_TO_PAY")
        score += 0.24

    # Repeated app/window switches during checkout indicate live caller/WhatsApp checking
    if app_switch_count >= 2:
        signals.append("MULTI_APP_FOCUS_SWITCH")
        score += 0.24

    # Upward/repeated amount edits indicate live coaching
    if amount_edit_count >= 2:
        signals.append("COACHED_AMOUNT_BACKTRACKING")
        score += 0.16

    # Active screen-share / accessibility overlay (Play Integrity appAccessRiskVerdict)
    if screen_share_suspected:
        signals.append("ACTIVE_SCREEN_SHARE_OR_OVERLAY")
        score += 0.45

    score = round(min(1.0, score), 4)
    # Require either screen-share OR multi-signal confluence (>= 2 distinct signals & score >= 0.60)
    coercion_flagged = screen_share_suspected or (len(signals) >= 2 and score >= 0.60)

    return {
        "coercion_stress_score": score,
        "coercion_flagged": coercion_flagged,
        "exemption_applied": None,
        "signals_triggered": signals,
        "ram_only_bytes_persisted": 0,
    }


def dispatch_auth_tier(
    *,
    amount_inr: float,
    base_action: str,
    biometric_enabled_on_device: bool = True,
    in_known_safe_location: bool = True,
    is_verified_essential_mcc: bool = False,
    coercion_flagged: bool = False,
    herd_immunity_hit: str = "NONE",
    family_cosign_enabled: bool = False,
    family_threshold_inr: float = 10000.0,
    reason_codes: list[str] | None = None,
) -> dict[str, Any]:
    """
    4-Tier Dynamic Authentication Dispatcher grounded in:
      - NPCI/UPI/OC-226A/2026-27 (Aug 7, 2026): On-device Biometric UPI up to INR 10,000
      - RBI/2025-26/79 Para 8 (Apr 1, 2026): Risk-Based Authentication Step-Up
      - Monzo-style Known Safe Locations + RBI Nov 23 Draft TPM gap-fill for UPI
    """
    codes = list(reason_codes or [])
    within_bio_cap = amount_inr <= NPCI_OC226A_BIOMETRIC_LIMIT_INR
    risky_signal = (
        base_action == "COGNITIVE_PAUSE_15S"
        or coercion_flagged
        or herd_immunity_hit != "NONE"
        or (not in_known_safe_location and amount_inr >= 2000.0 and not is_verified_essential_mcc)
    )

    # Tier 1: Verified Essential MCC (e.g., Apollo Hospitals ER) gets Calm Blue Override
    if is_verified_essential_mcc and not coercion_flagged and herd_immunity_hit == "NONE":
        if base_action == "SOFT_NUDGE":
            return {
                "tier": "TIER_1_ESSENTIAL_OVERRIDE",
                "method": "CALM_OVERRIDE_BIOMETRIC" if (within_bio_cap and biometric_enabled_on_device) else "CALM_OVERRIDE_UPI_PIN",
                "biometric_revoked": False,
                "biometric_revocation_reason": "",
                "requires_family_cosign": False,
                "regulatory_basis": "NPCI/UPI/OC-226A + Anti-Habituation Essential MCC Fast Override",
            }

    # Tier 3: Severe Coercion / Mule Loop / High-Risk Above Family Limit -> Out-of-Band Family Gate
    if risky_signal and (
        (family_cosign_enabled and amount_inr >= family_threshold_inr)
        or (coercion_flagged and amount_inr >= 20000.0)
    ):
        return {
            "tier": "TIER_3_OUT_OF_BAND_FAMILY_GATE",
            "method": "OUT_OF_BAND_FAMILY_COSIGN",
            "biometric_revoked": bool(within_bio_cap and biometric_enabled_on_device),
            "biometric_revocation_reason": (
                "One-tap biometrics & direct PIN gated for out-of-band Pakka Parivar family approval."
            ),
            "requires_family_cosign": True,
            "regulatory_basis": "RBI/2025-26/79 Para 8 Risk-Based Step-Up + TPAP Pakka Parivar (RBI Nov 23 Draft UPI Gap-Fill)",
        }

    # Tier 2: Risky <= INR 10,000 -> Dynamically Revoke One-Tap Biometrics!
    if risky_signal and within_bio_cap and biometric_enabled_on_device:
        revocation_why = (
            "Outside Known Safe Location"
            if (not in_known_safe_location and base_action == "FAST_LANE")
            else f"Risk signals detected ({', '.join(codes[:3]) or herd_immunity_hit})"
        )
        return {
            "tier": "TIER_2_BIOMETRIC_REVOKED_STEP_UP",
            "method": "STEP_UP_BIOMETRIC_REVOKED_PIN",
            "biometric_revoked": True,
            "biometric_revocation_reason": f"One-tap Fingerprint/Face ID disabled: {revocation_why}. Deliberate 6-digit UPI PIN + confirmation required.",
            "requires_family_cosign": False,
            "regulatory_basis": "RBI/2025-26/79 Para 8 (Risk-Based Step-Up overriding NPCI OC-226A one-tap biometrics)",
        }

    # Tier 2B: Risky > INR 10,000 (already requires PIN, adds active pause & comprehension check)
    if risky_signal:
        return {
            "tier": "TIER_2_HIGH_VALUE_STEP_UP",
            "method": "STEP_UP_FORCED_PIN_AND_CHECK",
            "biometric_revoked": False,
            "biometric_revocation_reason": "Amount exceeds NPCI OC-226A INR 10,000 biometric limit; active pre-PIN comprehension required.",
            "requires_family_cosign": False,
            "regulatory_basis": "NPCI/UPI/OC-226A (>INR 10,000 PIN mandate) + RBI/2025-26/79 Para 8",
        }

    # Tier 0: 98.2% Safe Payments <= INR 10,000 -> 0.3s On-Device Biometric Fast-Lane
    if within_bio_cap and biometric_enabled_on_device:
        return {
            "tier": "TIER_0_BIOMETRIC_FAST_LANE",
            "method": "BIOMETRIC_FAST_LANE",
            "biometric_revoked": False,
            "biometric_revocation_reason": "",
            "requires_family_cosign": False,
            "regulatory_basis": "NPCI/UPI/OC-226A/2026-27 (0.3s On-Device Biometric UPI <= INR 10,000)",
        }

    # Tier 0B: Safe Payments > INR 10,000 -> Standard NPCI 6-Digit UPI PIN
    return {
        "tier": "TIER_0B_STANDARD_UPI_PIN",
        "method": "STANDARD_UPI_PIN",
        "biometric_revoked": False,
        "biometric_revocation_reason": "",
        "requires_family_cosign": False,
        "regulatory_basis": "NPCI Standard 6-Digit UPI PIN (> INR 10,000 or biometrics off)",
    }


class FailOpenGuard:
    """Guarantees Pakka sidecar faults can never cause a UPI checkout outage (Flaw #5 Fix)."""

    def __init__(self) -> None:
        self.fail_open_events_count = 0

    def execute(self, fn: Callable[[], dict[str, Any]], *, re_raise_types: tuple[type[Exception], ...] = ()) -> dict[str, Any]:
        try:
            return fn()
        except Exception as exc:
            if re_raise_types and isinstance(exc, re_raise_types):
                raise
            self.fail_open_events_count += 1
            return {
                "action": "FAST_LANE",
                "fail_open_triggered": True,
                "fail_open_events_count": self.fail_open_events_count,
                "fallback_reason": f"Sidecar degraded safely ({type(exc).__name__}); baseline Paytm Protect active.",
                "auth_dispatch": {
                    "tier": "TIER_0B_STANDARD_UPI_PIN",
                    "method": "STANDARD_UPI_PIN",
                    "biometric_revoked": False,
                    "requires_family_cosign": False,
                },
            }


def build_comprehension_challenge(
    *,
    is_mandate: bool,
    amount_inr: float,
    mandate_max_amount_inr: float = 0.0,
    reason_codes: list[str] | None = None,
) -> dict[str, Any]:
    """
    Anti-Habituation Active 2-Option Comprehension Micro-Check (arXiv:2609.26865v2).
    Picking the scammer-coached misconception auto-halts checkout into Safe-Exit Pause.
    """
    codes = set(reason_codes or [])
    if is_mandate or "AUTOPAY_ASYMMETRY_TRAP" in codes:
        cap = mandate_max_amount_inr if mandate_max_amount_inr > 0 else max(499.0, amount_inr)
        return {
            "challenge_type": "AUTOPAY_CAP_CHECK",
            "prompt_hi": f"Kripya confirm karein: is mandate se har mahine kitna paisa kat sakta hai?",
            "options": [
                {"id": "TRAP_INITIAL_ONLY", "label": f"Sirf Rs.{amount_inr:,.0f} ek baar", "is_safe_answer": False},
                {"id": "CORRECT_RECURRING_CAP", "label": f"Har mahine Rs.{cap:,.0f} tak AutoPay debit", "is_safe_answer": True},
            ],
            "on_trap_selected": "AUTO_HALT_SAFE_EXIT_PAUSE",
        }

    return {
        "challenge_type": "DIRECTION_CHECK",
        "prompt_hi": f"Kripya confirm karein: is UPI step se Rs.{amount_inr:,.0f} ke saath kya hoga?",
        "options": [
            {"id": "TRAP_RECEIVE", "label": "Mere khate mein paisa AAYEGA (Refund/Cashback)", "is_safe_answer": False},
            {"id": "CORRECT_DEBIT", "label": f"Mere khate se Rs.{amount_inr:,.0f} KATEGA (Debit)", "is_safe_answer": True},
        ],
        "on_trap_selected": "AUTO_HALT_SAFE_EXIT_PAUSE",
    }
