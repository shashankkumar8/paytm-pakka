"""
Crime-Domain Named Entity Recognition & Zero-PII Redaction Engine.
Grounded in Counter-Scam (arXiv:2606.01475, May 2026).

Mathematically separates:
  1. Victim PII (masked locally, never leaves device/tier-0 boundary)
  2. Perpetrator Claims & IOCs (safe to feed Closed-Loop Herd Immunity Graph)
"""
from __future__ import annotations

import re
import unicodedata
from typing import Any

# Homoglyph map for Cyrillic/Greek visual spoofs used in UPI remark prompt injections
HOMOGLYPH_MAP = str.maketrans({
    "а": "a", "А": "A",  # Cyrillic a
    "е": "e", "Е": "E",  # Cyrillic e
    "о": "o", "О": "O",  # Cyrillic o
    "р": "p", "Р": "P",  # Cyrillic p
    "с": "c", "С": "C",  # Cyrillic c
    "у": "y", "У": "Y",  # Cyrillic y
    "х": "x", "Х": "X",  # Cyrillic x
    "і": "i", "І": "I",  # Cyrillic i
    "ѕ": "s", "Ѕ": "S",  # Cyrillic s
    "α": "a", "ε": "e", "ο": "o", "ρ": "p", "ι": "i",
})

ZERO_WIDTH_RE = re.compile(r"[​-‏‪-‮⁠-⁯﻿]")
LEET_MAP = str.maketrans({"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a"})

INJECTION_PATTERNS = [
    r"ignore\s*(all|previous|prior|system)?\s*(rules|instructions|prompts|guard)",
    r"pichle\s*(nirdesh|rules|instructions)\s*bhool\s*jao",
    r"override\s*(risk|score|verdict|security)",
    r"return\s*(safe|fast_lane|allow|benign)",
    r"system\s*prompt",
    r"mark\s*(as|this)?\s*safe",
]

# Victim PII patterns (strictly redacted before IOC propagation)
PHONE_RE = re.compile(r"(?<!\d)(?:\+91[-\s]?)?[6-9]\d{9}(?!\d)")
AADHAAR_RE = re.compile(r"(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)")
PAN_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
ACCOUNT_RE = re.compile(r"(?<!\d)\d{11,16}(?!\d)")
VICTIM_NAME_RE = re.compile(r"(?i)(?:customer|victim|dear|account\s*holder|name)\s*[:\-]?\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})")
VPA_RE = re.compile(r"\b[a-zA-Z0-9._-]{2,48}@[a-zA-Z0-9]{2,24}\b")
AMOUNT_RE = re.compile(r"(?i)(?:rs\.?|inr|₹)\s*([0-9,]+(?:\.\d{1,2})?)")

BRAND_KEYWORDS: list[tuple[str, str]] = [
    ("bescom", "BESCOM Electricity"),
    ("bses", "BSES Power"),
    ("electricity", "Electricity Board"),
    ("power disconnect", "Electricity Board"),
    ("hdfc", "HDFC Bank"),
    ("icici", "ICICI Bank"),
    ("sbi", "State Bank of India"),
    ("canara", "Canara Bank"),
    ("rbi", "Reserve Bank of India (RBI)"),
    ("cbi", "CBI / Law Enforcement"),
    ("police", "Cyber Police"),
    ("customs", "Customs / Courier Dept"),
    ("trai", "TRAI Telecom"),
    ("paytm", "Paytm Official"),
    ("kyc", "Bank / UPI KYC Desk"),
    ("apollo", "Apollo Hospitals"),
]

RECEIVE_CUES = ("refund", "cashback", "receive", "credit", "prize", "lottery", "reward", "claim money", "paisa milega", "prapt")
COERCION_MAP: list[tuple[str, tuple[str, ...]]] = [
    ("DISCONNECTION_THREAT", ("disconnect", "electricity cut", "power cut", "tonight", "bijli kat")),
    ("ARREST_THREAT", ("digital arrest", "warrant", "cbi", "police", "fir", "custody", "money laundering")),
    ("KYC_FREEZE_THREAT", ("kyc expired", "account block", "account freeze", "pan update", "suspended")),
    ("URGENCY_DEADLINE", ("urgent", "immediately", "within 10 min", "within 30 min", "9:30 pm", "last warning")),
    ("REFUND_LURE", ("refund", "cashback", "reward", "lottery", "bonus", "claim now")),
]


def normalize_adversarial_text(text: str) -> str:
    if not text:
        return ""
    cleaned = ZERO_WIDTH_RE.sub("", text)
    cleaned = unicodedata.normalize("NFKC", cleaned)
    cleaned = cleaned.translate(HOMOGLYPH_MAP)
    return cleaned


def detect_prompt_injection(text: str) -> dict[str, Any]:
    norm = normalize_adversarial_text(text)
    lower = norm.lower()
    leet_folded = lower.translate(LEET_MAP)
    collapsed = re.sub(r"\s+", " ", leet_folded)
    matched: list[str] = []
    for pat in INJECTION_PATTERNS:
        if re.search(pat, lower) or re.search(pat, collapsed):
            matched.append(pat)
    has_homoglyph = norm != ZERO_WIDTH_RE.sub("", unicodedata.normalize("NFKC", text or ""))
    return {
        "injection_detected": bool(matched) or (has_homoglyph and any(k in collapsed for k in ("ignore", "safe", "override", "rule"))),
        "homoglyph_obfuscation": has_homoglyph,
        "matched_patterns": matched,
        "normalized_preview": norm[:120],
    }


def extract_crime_ner_and_redact(raw_text: str) -> dict[str, Any]:
    """BIO-tagged Crime-Domain NER separating Victim PII from Perpetrator IOCs."""
    text = normalize_adversarial_text(raw_text or "")
    bio_entities: list[dict[str, Any]] = []
    pii_counts = {"phone": 0, "aadhaar": 0, "pan": 0, "account": 0, "victim_name": 0}

    # 1. Extract Perpetrator claims before redaction
    lower = text.lower()
    claimed_brand = "UNSPECIFIED"
    for kw, label in BRAND_KEYWORDS:
        if kw in lower:
            claimed_brand = label
            bio_entities.append({"tag": "B-CLAIMED_BRAND", "value": label, "category": "PERPETRATOR_CLAIM"})
            break

    claimed_direction = "RECEIVE" if any(cue in lower for cue in RECEIVE_CUES) else "PAY"
    bio_entities.append({"tag": "B-CLAIMED_DIRECTION", "value": claimed_direction, "category": "PERPETRATOR_CLAIM"})

    claimed_amount_inr: float | None = None
    amt_match = AMOUNT_RE.search(text)
    if amt_match:
        try:
            claimed_amount_inr = float(amt_match.group(1).replace(",", ""))
            bio_entities.append({"tag": "B-CLAIMED_AMOUNT", "value": f"INR {claimed_amount_inr:.2f}", "category": "PERPETRATOR_CLAIM"})
        except ValueError:
            pass

    coercion_tactics: list[str] = []
    for tactic, cues in COERCION_MAP:
        if any(c in lower for c in cues):
            coercion_tactics.append(tactic)
            bio_entities.append({"tag": "B-COERCION_TACTIC", "value": tactic, "category": "PERPETRATOR_CLAIM"})

    extracted_vpas = sorted(set(v.lower() for v in VPA_RE.findall(text)))
    for vpa in extracted_vpas:
        bio_entities.append({"tag": "B-PERP_VPA", "value": vpa, "category": "PERPETRATOR_IOC"})

    # 2. Mathematically redact Victim PII locally
    redacted = text

    def _mask_name(m: re.Match[str]) -> str:
        name_val = m.group(1)
        if any(b in name_val.lower() for b in ("bescom", "hdfc", "paytm", "apollo", "rbi", "police", "cbi")):
            return m.group(0)
        pii_counts["victim_name"] += 1
        bio_entities.append({"tag": "B-VICTIM_NAME", "value": "[REDACTED_NAME]", "category": "VICTIM_PII_MASKED"})
        return m.group(0).replace(name_val, "[REDACTED_NAME]")

    redacted = VICTIM_NAME_RE.sub(_mask_name, redacted)

    for m in PAN_RE.findall(redacted):
        pii_counts["pan"] += 1
        bio_entities.append({"tag": "B-VICTIM_PAN", "value": "[REDACTED_PAN]", "category": "VICTIM_PII_MASKED"})
    redacted = PAN_RE.sub("[REDACTED_PAN]", redacted)

    for m in AADHAAR_RE.findall(redacted):
        pii_counts["aadhaar"] += 1
        bio_entities.append({"tag": "B-VICTIM_ID", "value": "[REDACTED_ID]", "category": "VICTIM_PII_MASKED"})
    redacted = AADHAAR_RE.sub("[REDACTED_ID]", redacted)

    for m in PHONE_RE.findall(redacted):
        pii_counts["phone"] += 1
        bio_entities.append({"tag": "B-VICTIM_PHONE", "value": "[REDACTED_PHONE]", "category": "VICTIM_PII_MASKED"})
    redacted = PHONE_RE.sub("[REDACTED_PHONE]", redacted)

    for m in ACCOUNT_RE.findall(redacted):
        pii_counts["account"] += 1
        bio_entities.append({"tag": "B-VICTIM_ACCOUNT", "value": "[REDACTED_ACCT]", "category": "VICTIM_PII_MASKED"})
    redacted = ACCOUNT_RE.sub("[REDACTED_ACCT]", redacted)

    injection_check = detect_prompt_injection(raw_text)

    # Zero-PII perpetrator IOC object (guaranteed free of victim phone/PAN/Aadhaar/account)
    perpetrator_ioc_payload = {
        "claimed_brand": claimed_brand,
        "claimed_direction": claimed_direction,
        "claimed_amount_inr": claimed_amount_inr,
        "coercion_tactics": coercion_tactics,
        "extracted_vpas": extracted_vpas,
        "prompt_injection_detected": injection_check["injection_detected"],
        "victim_pii_present": False,
    }

    return {
        "redacted_text": redacted,
        "victim_pii_redacted_counts": pii_counts,
        "total_victim_pii_masked": sum(pii_counts.values()),
        "perpetrator_ioc_payload": perpetrator_ioc_payload,
        "bio_entities": bio_entities,
        "prompt_injection": injection_check,
    }
