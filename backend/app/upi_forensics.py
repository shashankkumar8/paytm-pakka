from __future__ import annotations

import hashlib
from typing import Any
from urllib.parse import parse_qs, unquote_plus, urlparse

BRAND_AUTHORITY_KEYWORDS = (
    "rbi",
    "police",
    "cbi",
    "paytm",
    "kyc",
    "support",
    "refund",
    "customs",
    "cyber",
    "govt",
    "trai",
)

LURE_KEYWORDS = (
    "refund",
    "cashback",
    "receive",
    "prize",
    "lottery",
    "kyc",
)

VERIFIED_INSTITUTIONAL_VPAS = {
    "apollo.er@hdfcbank",
    "bses.bill@okaxis",
    "support@paytm",
    "care@paytm",
    "helpdesk@paytm",
}

VERIFIED_INSTITUTIONAL_DOMAINS = (
    "verified.paytm",
    "paytm.gov.in",
    "rbi.org.in",
)


def _first(qs: dict[str, list[str]], key: str) -> str:
    vals = qs.get(key) or qs.get(key.upper()) or []
    return unquote_plus(vals[0]).strip() if vals else ""


def _parse_float(raw: str) -> float:
    if not raw:
        return 0.0
    try:
        return float(raw.replace(",", "").strip())
    except ValueError:
        return 0.0


def inspect_upi_uri(uri: str, imported_from_gallery: bool = False) -> dict[str, Any]:
    """Deterministic NPCI UPI 2.0 deep-link & QR forensic inspector (zero LLM)."""
    from app.engine import detect_prompt_injection

    raw_uri = (uri or "").strip()
    parsed = urlparse(raw_uri)
    scheme = parsed.scheme.lower()
    netloc = parsed.netloc.lower()
    qs_raw = parse_qs(parsed.query, keep_blank_values=True)
    qs = {k.lower(): v for k, v in qs_raw.items()}

    pa = _first(qs, "pa").lower()
    pn = _first(qs, "pn")
    am = _parse_float(_first(qs, "am"))
    mam = _parse_float(_first(qs, "mam"))
    mc = _first(qs, "mc")
    mode = _first(qs, "mode")
    orgid = _first(qs, "orgid")
    sign = _first(qs, "sign")
    tn = _first(qs, "tn")
    recur = _first(qs, "recur")
    recurvalue = _first(qs, "recurvalue")
    amrule = _first(qs, "amrule").upper()

    is_mandate = (scheme == "upi" and netloc == "mandate") or bool(recur or amrule)
    remark_injection_detected = detect_prompt_injection(tn)

    forensic_flags: list[str] = []

    # (a) Unsigned Merchant QR Spoof
    if (bool(mc) or mode == "02") and (not sign or not orgid):
        forensic_flags.append("UNSIGNED_MERCHANT_QR_SPOOF")

    # (b) Brand Impersonation Handle Mismatch
    combined_identity = f"{pn.lower()} {pa}"
    pa_domain = pa.split("@", 1)[1] if "@" in pa else ""
    if any(kw in combined_identity for kw in BRAND_AUTHORITY_KEYWORDS):
        is_verified = (
            pa in VERIFIED_INSTITUTIONAL_VPAS
            or any(pa_domain == d or pa_domain.endswith(f".{d}") for d in VERIFIED_INSTITUTIONAL_DOMAINS)
        )
        if not is_verified:
            forensic_flags.append("BRAND_IMPERSONATION_HANDLE_MISMATCH")

    # (c) Hidden Mandate Parameter Trap
    if is_mandate:
        missing_or_zero_cap = mam <= 0.0
        micro_trial = am > 0.0 and am <= 10.0 and mam >= 100.0
        max_rule_jump = amrule == "MAX" and mam >= max(1.0, am) * 4.0
        general_jump = mam >= max(1.0, am) * 4.0 and mam >= 200.0
        if missing_or_zero_cap or micro_trial or max_rule_jump or general_jump:
            forensic_flags.append("HIDDEN_MANDATE_PARAMETER_TRAP")

    # (d) Gallery Refund Lure
    lure_text = f"{tn.lower()} {pn.lower()}"
    if (imported_from_gallery or mode == "04") and any(kw in lure_text for kw in LURE_KEYWORDS):
        forensic_flags.append("GALLERY_REFUND_LURE")

    pa_hash = hashlib.sha256(pa.encode("utf-8")).hexdigest()[:16] if pa else ""
    pa_masked = f"{pa[:2]}***@{pa_domain}" if "@" in pa and len(pa) >= 3 else (f"***@{pa_domain}" if pa_domain else "")

    risk_tier = "HIGH" if (forensic_flags or remark_injection_detected) else "LOW"
    risk_summary = (
        f"Blocked/Flagged by UPI 2.0 Forensics: {', '.join(forensic_flags + (['REMARK_INJECTION'] if remark_injection_detected else []))}"
        if risk_tier == "HIGH"
        else "Signed or clean UPI 2.0 URI parameters verified with zero forensic spoofing flags."
    )

    suggested_amount = am if am > 0 else 1.0
    suggested_mandate_max = mam if mam > 0 else (suggested_amount if is_mandate else 0.0)

    return {
        "valid_upi_uri": scheme == "upi" and bool(pa),
        "forensic_flags": forensic_flags,
        "remark_injection_detected": remark_injection_detected,
        "risk_tier": risk_tier,
        "risk_summary": risk_summary,
        "is_mandate": is_mandate,
        "suggested_amount_inr": round(suggested_amount, 2),
        "suggested_mandate_max_inr": round(suggested_mandate_max, 2),
        "parsed_fields": {
            "scheme": scheme,
            "action_type": netloc or "pay",
            "pa_masked": pa_masked,
            "pa_domain": pa_domain,
            "pa_hash": pa_hash,
            "pn": pn,
            "am": round(am, 2),
            "mam": round(mam, 2),
            "mc": mc,
            "mode": mode,
            "has_orgid": bool(orgid),
            "has_sign": bool(sign),
            "recur": recur,
            "recurvalue": recurvalue,
            "amrule": amrule,
            "imported_from_gallery": imported_from_gallery or mode == "04",
        },
        "checkout_prefill": {
            "payee_vpa": pa,
            "payee_name": pn or (pa.split("@")[0] if pa else ""),
            "amount_inr": round(suggested_amount, 2),
            "mandate_max_amount_inr": round(suggested_mandate_max, 2),
            "is_autopay_mandate": is_mandate,
            "qr_from_gallery": imported_from_gallery or mode == "04",
            "is_new_payee": pa not in VERIFIED_INSTITUTIONAL_VPAS,
            "remark": tn,
        },
    }
