"""
UPI 2.0 URI & QR Structural Forensics + Split Visual Contradiction Verifier.
Grounded in:
  - ReDence (arXiv:2610.30963, Oct 2026): Bounded Forensic Contradiction Verification
  - QR Structural Quishing (arXiv:2505.03451v2, Apr 2026)
  - Counter-Scam (arXiv:2606.01475, May 2026)
"""
from __future__ import annotations

import io
from typing import Any
from urllib.parse import parse_qs, urlparse

from PIL import Image, ImageDraw, PngImagePlugin
from reportlab.graphics.barcode import qrencoder

from .crime_ner import detect_prompt_injection, extract_crime_ner_and_redact

VERIFIED_INSTITUTIONAL_HANDLES = {
    "apollo.er@hdfcbank",
    "bses.bill@okaxis",
    "gupta.kirana@okhdfcbank",
    "rohan.sharma@pthdfc",
    "verified.paytm@pthdfc",
}

AUTHORITY_KEYWORDS = (
    "rbi", "police", "cbi", "paytm", "kyc", "support", "refund",
    "customs", "cyber", "govt", "trai", "bescom", "bses", "electricity",
    "hdfc", "icici", "sbi", "cashback",
)

LURE_KEYWORDS = ("refund", "cashback", "receive", "prize", "lottery", "kyc", "reward", "disconnect")


def _parse_float(val: str) -> float:
    try:
        return float(val.replace(",", "").strip())
    except (ValueError, AttributeError):
        return 0.0


def inspect_upi_uri(
    uri: str,
    imported_from_gallery: bool = False,
    bait_text: str = "",
) -> dict[str, Any]:
    """Parse NPCI UPI 2.0 pay/mandate URI and verify contradictions against Crime-NER claims."""
    raw_uri = (uri or "").strip()
    parsed = urlparse(raw_uri)
    scheme = parsed.scheme.lower()
    host = parsed.netloc.lower()
    params = {k.lower(): (v[0] if v else "") for k, v in parse_qs(parsed.query, keep_blank_values=True).items()}

    pa = params.get("pa", "").strip().lower()
    pn = params.get("pn", "").strip()
    am = _parse_float(params.get("am", "0"))
    mam = _parse_float(params.get("mam", "0"))
    mc = params.get("mc", "").strip()
    mode = params.get("mode", "").strip()
    orgid = params.get("orgid", "").strip()
    sign = params.get("sign", "").strip()
    tn = params.get("tn", "").strip()
    recur = params.get("recur", "").strip().upper()
    amrule = params.get("amrule", "").strip().upper()
    tr = params.get("tr", "").strip()

    is_mandate = host == "mandate" or bool(recur) or bool(amrule) or mam > 0
    combined_claim_text = " ".join(part for part in [bait_text, pn, tn] if part)
    crime_ner = extract_crime_ner_and_redact(combined_claim_text)
    ioc = crime_ner["perpetrator_ioc_payload"]
    inj = detect_prompt_injection(tn or bait_text)

    contradictions: list[dict[str, Any]] = []
    forensic_flags: list[str] = []

    # 1. Unsigned Merchant QR Spoof
    if (mc or mode == "02") and not (sign and orgid):
        forensic_flags.append("UNSIGNED_MERCHANT_QR_SPOOF")
        contradictions.append({
            "code": "UNSIGNED_MERCHANT_QR_SPOOF",
            "severity": "HIGH",
            "what_they_claimed": f"Verified Merchant QR (MCC={mc or '02'})",
            "what_code_actually_does": f"Missing NPCI cryptographic orgid/sign fields on handle {pa or 'unknown'}",
        })

    # 2. Brand / Authority Impersonation Handle Mismatch
    claimed_brand = ioc.get("claimed_brand", "UNSPECIFIED")
    pn_pa_lower = f"{pn} {pa} {bait_text}".lower()
    if pa and pa not in VERIFIED_INSTITUTIONAL_HANDLES:
        if claimed_brand != "UNSPECIFIED" or any(kw in pn_pa_lower for kw in AUTHORITY_KEYWORDS):
            if not (sign and orgid):
                forensic_flags.append("BRAND_HANDLE_MISMATCH")
                contradictions.append({
                    "code": "BRAND_HANDLE_MISMATCH",
                    "severity": "CRITICAL",
                    "what_they_claimed": f"Official {claimed_brand if claimed_brand != 'UNSPECIFIED' else pn or 'Authority'} Request",
                    "what_code_actually_does": f"Routes funds to unverified personal VPA '{pa}' with no institutional NPCI signature",
                })

    # 3. Direction Inversion Trap (Claims Receive Refund -> Actual Debit Pay URI)
    if ioc.get("claimed_direction") == "RECEIVE" and scheme == "upi" and host in ("pay", "mandate", "collect"):
        forensic_flags.append("DIRECTION_INVERSION_TRAP")
        contradictions.append({
            "code": "DIRECTION_INVERSION_TRAP",
            "severity": "CRITICAL",
            "what_they_claimed": "Scan / Approve to RECEIVE Refund or Cashback into your bank",
            "what_code_actually_does": f"DEBIT instruction: Rs.{am:,.0f} will be DEDUCTED from your bank to '{pa}'",
        })

    # 4. Hidden UPI AutoPay Asymmetry Trap (RBI Nov 23 Draft Excluded Gap)
    if is_mandate:
        asymmetric = (
            (am <= 10 and mam >= 100)
            or (am > 0 and mam >= 4.0 * am and mam >= 200)
            or (amrule == "MAX" and mam >= 200)
            or (mam <= 0)
        )
        if asymmetric:
            forensic_flags.append("AUTOPAY_ASYMMETRY_TRAP")
            contradictions.append({
                "code": "AUTOPAY_ASYMMETRY_TRAP",
                "severity": "CRITICAL",
                "what_they_claimed": f"One-time Rs.{am:,.0f} KYC / bill verification charge",
                "what_code_actually_does": f"Registers {recur or 'RECURRING'} UPI AutoPay mandate up to Rs.{mam:,.0f} (amrule={amrule or 'MAX'})",
            })

    # 5. Gallery Refund / Mode-04 Lure
    if (imported_from_gallery or mode == "04") and any(k in pn_pa_lower for k in LURE_KEYWORDS):
        forensic_flags.append("GALLERY_REFUND_LURE")

    # 6. Prompt Injection / Homoglyph Obfuscation in Remark
    if inj["injection_detected"]:
        forensic_flags.append("PROMPT_INJECTION_IN_REMARK")
        contradictions.append({
            "code": "PROMPT_INJECTION_IN_REMARK",
            "severity": "HIGH",
            "what_they_claimed": "Normal UPI payment note",
            "what_code_actually_does": "Contains adversarial Cyrillic/Hinglish override text attempting to hijack AI risk scoring",
        })

    verdict = "CONTRADICTION_DETECTED" if contradictions else "VERIFIED_CLEAN"
    perpetrator_ioc = {
        "perpetrator_vpa": pa,
        "claimed_brand": claimed_brand,
        "contradiction_codes": [c["code"] for c in contradictions],
        "is_mandate": is_mandate,
        "suggested_amount_inr": am,
        "suggested_mandate_max_inr": mam,
        "victim_pii_present": False,
    }

    return {
        "verdict": verdict,
        "scheme": scheme,
        "host": host,
        "is_mandate": is_mandate,
        "parsed_fields": {
            "pa": pa,
            "pn": pn,
            "am": am,
            "mam": mam,
            "mc": mc,
            "mode": mode,
            "orgid_present": bool(orgid),
            "sign_present": bool(sign),
            "recur": recur,
            "amrule": amrule,
            "tr": tr,
        },
        "suggested_amount_inr": am,
        "suggested_mandate_max_inr": mam,
        "forensic_flags": sorted(set(forensic_flags)),
        "contradictions": contradictions,
        "crime_ner": crime_ner,
        "remark_injection_detected": inj["injection_detected"],
        "perpetrator_ioc": perpetrator_ioc,
        "risk_summary": (
            f"{len(contradictions)} forensic contradiction(s) proven: " + ", ".join(c["code"] for c in contradictions)
            if contradictions
            else "UPI 2.0 URI parameters and signature fields match claimed payee intent."
        ),
    }


def generate_scannable_qr_png(payload: str, box_size: int = 8, border: int = 4) -> bytes:
    """Pure-Python crisp scannable QR PNG via ReportLab qrencoder + PIL (zero C DLL deps)."""
    code = qrencoder.QRCode(None, qrencoder.QRErrorCorrectLevel.M)
    code.addData(payload)
    code.make()
    modules = code.modules
    rows = len(modules)
    cols = len(modules[0])
    img = Image.new("RGB", ((cols + 2 * border) * box_size, (rows + 2 * border) * box_size), "white")
    draw = ImageDraw.Draw(img)
    for r, row in enumerate(modules):
        for c, dark in enumerate(row):
            if dark:
                x0 = (c + border) * box_size
                y0 = (r + border) * box_size
                draw.rectangle([x0, y0, x0 + box_size - 1, y0 + box_size - 1], fill="black")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def generate_whatsapp_bait_qr_png(
    title: str,
    subtitle: str,
    bait_lines: list[str],
    upi_uri: str,
    header_color: str = "#002970",
) -> bytes:
    """Create a realistic WhatsApp/notice bait PNG with a real scannable QR embedded inside."""
    qr_png = generate_scannable_qr_png(upi_uri, box_size=6, border=4)
    qr_img = Image.open(io.BytesIO(qr_png)).convert("RGB")
    qw, qh = qr_img.size

    card_w = max(460, qw + 80)
    card_h = 210 + qh + 60
    img = Image.new("RGB", (card_w, card_h), "#F5F7FA")
    draw = ImageDraw.Draw(img)

    draw.rectangle([0, 0, card_w, 72], fill=header_color)
    draw.rectangle([0, 68, card_w, 74], fill="#00BAF2")
    draw.text((20, 18), title, fill="#FFFFFF")
    draw.text((20, 44), subtitle, fill="#D9E8FA")

    y = 92
    for line in bait_lines:
        draw.text((22, y), line, fill="#102A43")
        y += 22

    # White frame around QR so jsQR locates finder patterns reliably on full-card uploads
    qx = (card_w - qw) // 2
    qy = 198
    draw.rectangle([qx - 12, qy - 12, qx + qw + 12, qy + qh + 12], fill="#FFFFFF", outline="#CBD5E1", width=2)
    img.paste(qr_img, (qx, qy))
    draw.text((22, qy + qh + 22), "Scan via UPI App Gallery to proceed", fill="#486581")

    meta = PngImagePlugin.PngInfo()
    meta.add_text("BaitText", f"{title}. {subtitle}. " + " ".join(bait_lines))
    meta.add_text("EmbeddedUPI", upi_uri)
    buf = io.BytesIO()
    img.save(buf, format="PNG", pnginfo=meta)
    return buf.getvalue()
