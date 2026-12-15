"""
Statutory 2-Page Binary PDF Generator (RBI June 24, 2026 Annex II(1) + BSA 2023 Section 63(4))
and DPDP Rules 2025 (Rule 3 & Rule 14) Consent & 3-Tier Erasure Vault.
"""
from __future__ import annotations

import hashlib
import io
import json
import threading
import uuid
from datetime import datetime, timezone
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image as RLImage
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .upi_forensics import generate_scannable_qr_png

VERBATIM_RBI_ONE_TIME_DECLARATION = (
    "I understand that compensation for small value fraudulent electronic banking transactions "
    "is available to an individual only once and declare that I have not previously availed "
    "such a compensation from any bank."
)


class DPDPConsentStore:
    """Thread-safe DPDP Rules 2025 Rule 3 & Rule 14 Consent & Erasure Vault."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.reset()

    def reset(self) -> None:
        with self._lock:
            now = datetime.now(timezone.utc).isoformat()
            self.consents: dict[str, dict[str, Any]] = {
                "pre_auth_risk_scoring": {
                    "label": "Pre-Authentication Biometric & Scam Risk Scoring",
                    "granted": True,
                    "purpose": "RBI/2025-26/79 risk-based step-up inside Paytm TPAP",
                    "receipt_id": f"DPDP-{uuid.uuid4().hex[:10].upper()}",
                    "updated_utc": now,
                },
                "pakka_parivar_family_cosign": {
                    "label": "Pakka Parivar Trusted Contact Approval (Zero Balance Shared)",
                    "granted": True,
                    "purpose": "Out-of-band family check on high-risk UPI intents",
                    "receipt_id": f"DPDP-{uuid.uuid4().hex[:10].upper()}",
                    "updated_utc": now,
                },
                "optional_bank_advisory_export": {
                    "label": "Share Pakka Advisory Warning History With Sponsor Bank",
                    "granted": False,
                    "purpose": "Opt-in only (kept user-owned by default to avoid RBI negligence traps)",
                    "receipt_id": f"DPDP-{uuid.uuid4().hex[:10].upper()}",
                    "updated_utc": now,
                },
            }
            self.optional_advisory_records = 3
            self.last_erasure_utc: str | None = None

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return {
                "dpdp_rules_version": "DPDP Rules 2025 (G.S.R. 846(E))",
                "consents": json.loads(json.dumps(self.consents)),
                "storage_tiers": {
                    "ephemeral_ram_coercion_telemetry": "0_BYTES_PERSISTED",
                    "optional_user_advisory_logs": (
                        "ERASED" if self.optional_advisory_records == 0 else f"{self.optional_advisory_records}_RECORDS_USER_OWNED"
                    ),
                    "rbi_statutory_audit_hashes": "RETAINED_PSEUDONYMIZED_UNDER_DPDP_SEC_8_7",
                },
                "last_erasure_utc": self.last_erasure_utc,
            }

    def update_consent(self, scope: str, granted: bool) -> dict[str, Any]:
        with self._lock:
            if scope not in self.consents:
                raise ValueError(f"Unknown DPDP consent scope: {scope}")
            self.consents[scope]["granted"] = bool(granted)
            self.consents[scope]["receipt_id"] = f"DPDP-{uuid.uuid4().hex[:10].upper()}"
            self.consents[scope]["updated_utc"] = datetime.now(timezone.utc).isoformat()
        return self.snapshot()

    def erase_optional_user_data(self) -> dict[str, Any]:
        with self._lock:
            erased_count = self.optional_advisory_records
            self.optional_advisory_records = 0
            self.consents["optional_bank_advisory_export"]["granted"] = False
            self.last_erasure_utc = datetime.now(timezone.utc).isoformat()
        snap = self.snapshot()
        snap["erased_optional_records"] = erased_count
        return snap


def build_legal_dossier(
    signed_claim_pack: dict[str, Any],
    merkle_proof: dict[str, Any] | None = None,
    ncrp_ack_no: str = "PENDING_1930_FILING",
    device_label: str = "Paytm Pakka Web Client",
    include_advisory_warning_logs: bool = False,
) -> dict[str, Any]:
    """Assemble statutory RBI Annex II(1) + BSA 2023 Sec 63(4) Dual-Part Dossier."""
    payload = signed_claim_pack.get("payload", signed_claim_pack)
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    pack_sha256 = hashlib.sha256(canonical).hexdigest()
    now_utc = datetime.now(timezone.utc).isoformat()

    bank_track = payload.get("track_1_sponsor_bank_rbi", {})
    ncrp_track = payload.get("track_2_ncrp_1930", {})
    ins_track = payload.get("track_3_payment_protect_hdfc_ergo", {})

    return {
        "dossier_version": "PAKKA-LEGAL-V4",
        "generated_utc": now_utc,
        "pack_sha256": pack_sha256,
        "ed25519_signature_hex": signed_claim_pack.get("signature_hex", ""),
        "ed25519_public_key_hex": signed_claim_pack.get("public_key_hex", ""),
        "merkle_root": (merkle_proof or {}).get("merkle_root", "UNANCHORED"),
        "merkle_proof": merkle_proof,
        "rbi_annex_ii_1": {
            "circular_ref": "RBI/2026-27/167 (June 24, 2026 Directions, effective Jan 1, 2027)",
            "psp_handle": payload.get("psp_handle", "@pthdfc"),
            "customer_type": bank_track.get("customer_type", "INDIVIDUAL"),
            "utr_list": ncrp_track.get("utr_list", []),
            "gross_loss_inr": bank_track.get("gross_loss_inr", 0.0),
            "net_loss_inr": bank_track.get("net_loss_inr", 0.0),
            "estimated_compensation_inr": bank_track.get("estimated_compensation_inr", 0.0),
            "days_elapsed": bank_track.get("days_elapsed", 0),
            "eligible": bank_track.get("eligible", False),
            "sla_days": bank_track.get("resolution_sla_days", 45),
            "ncrp_ack_no": ncrp_ack_no,
            "verbatim_one_time_declaration": VERBATIM_RBI_ONE_TIME_DECLARATION,
            "advisory_warning_log_attached": bool(include_advisory_warning_logs),
            "advisory_ownership_policy": "USER_OWNED_DEFAULT_OFF_RBI_PARA_4_20C_III",
            "audit_retention_note": "Bank retains scheme audit trail for 2 years post scheme closure; advisory logs remain user-owned unless opted in.",
            "non_binding_disclaimer": "Non-binding statutory estimate only. Final admissibility and payout determination rests solely with the sponsor bank.",
        },
        "bsa_section_63_4": {
            "statute_ref": "Bharatiya Sakshya Adhiniyam, 2023 - Section 63(4) Schedule Certificate Draft",
            "part_a_user_device": {
                "device_identifier": device_label,
                "capture_utc": now_utc,
                "section_63_2_condition": "Electronic UPI ledger & passbook records produced from Paytm Pakka system operating regularly during the relevant period.",
                "disclosed_sha256_hash": pack_sha256,
                "signatory_role": "Account Holder / Device Custodian",
            },
            "part_b_technical_expert": {
                "hash_algorithm": "SHA-256 (FIPS 180-4)",
                "asymmetric_signature_algorithm": "Ed25519 (RFC 8032)",
                "public_key_hex": signed_claim_pack.get("public_key_hex", ""),
                "merkle_root": (merkle_proof or {}).get("merkle_root", "UNANCHORED"),
                "signatory_role": "Authorized Technical / Risk Officer",
            },
        },
        "insurance_track_summary": ins_track,
    }


def render_legal_dossier_pdf(dossier: dict[str, Any]) -> bytes:
    """Generate a real downloadable 2-page binary PDF via ReportLab with embedded QR proof."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=14 * mm,
        rightMargin=14 * mm,
        topMargin=13 * mm,
        bottomMargin=13 * mm,
    )
    styles = getSampleStyleSheet()
    navy = colors.HexColor("#002970")
    cyan = colors.HexColor("#00BAF2")
    slate = colors.HexColor("#F5F7FA")
    border = colors.HexColor("#CBD5E1")

    h1 = ParagraphStyle("H1", parent=styles["Heading1"], fontSize=13, textColor=navy, spaceAfter=3)
    h2 = ParagraphStyle("H2", parent=styles["Heading2"], fontSize=10, textColor=navy, spaceBefore=8, spaceAfter=4)
    body = ParagraphStyle("Body", parent=styles["Normal"], fontSize=8.5, leading=12, textColor=colors.HexColor("#102A43"))
    mono = ParagraphStyle("Mono", parent=styles["Code"], fontSize=7.4, leading=10, textColor=colors.HexColor("#102A43"))

    annex = dossier["rbi_annex_ii_1"]
    bsa = dossier["bsa_section_63_4"]
    utrs = ", ".join(annex.get("utr_list") or ["NONE"])

    story: list[Any] = []
    # PAGE 1: RBI ANNEX II(1)
    story.append(Paragraph("PAYTM PAKKA - RBI ANNEX II(1) SMALL-VALUE FRAUD CLAIM DRAFT", h1))
    story.append(Paragraph(f"Circular: {annex['circular_ref']} | Generated UTC: {dossier['generated_utc']}", body))
    story.append(Spacer(1, 6))

    tbl_data = [
        ["Statutory Field", "Verified Value"],
        ["Sponsor PSP Handle", str(annex["psp_handle"])],
        ["Applicant Category", str(annex["customer_type"])],
        ["Bundled Disputed UTRs", utrs],
        ["Gross Loss / Net Loss", f"INR {annex['gross_loss_inr']:,.2f} / INR {annex['net_loss_inr']:,.2f}"],
        ["Estimated Comp (85% up to INR 25,000)", f"INR {annex['estimated_compensation_inr']:,.2f}"],
        ["5-Calendar-Day Window", f"Day {annex['days_elapsed']} of 5 (Eligible: {annex['eligible']})"],
        ["Resolution SLA", f"{annex['sla_days']} calendar days"],
        ["1930 / NCRP Reference", str(annex["ncrp_ack_no"])],
    ]
    tbl = Table(tbl_data, colWidths=[66 * mm, 114 * mm])
    tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), navy),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8.2),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, slate]),
        ("GRID", (0, 0), (-1, -1), 0.5, border),
        ("PADDING", (0, 0), (-1, -1), 4.5),
    ]))
    story.append(tbl)
    story.append(Spacer(1, 8))
    story.append(Paragraph(f"<b>Mandatory One-Time Claim Declaration:</b> {annex['verbatim_one_time_declaration']}", body))
    story.append(Spacer(1, 5))
    story.append(Paragraph(f"<b>Retention & Privacy:</b> {annex['audit_retention_note']}", body))
    story.append(Spacer(1, 4))
    story.append(Paragraph(f"<b>Disclaimer:</b> {annex['non_binding_disclaimer']}", body))

    # PAGE 2: BSA SECTION 63(4) DUAL-PART CERTIFICATE + VERIFICATION QR
    story.append(PageBreak())
    story.append(Paragraph("BHARATIYA SAKSHYA ADHINIYAM (BSA), 2023 - SECTION 63(4) CERTIFICATE DRAFT", h1))
    story.append(Paragraph(bsa["statute_ref"], body))
    story.append(Spacer(1, 6))

    story.append(Paragraph("PART A - DEVICE HOLDER / USER DECLARATION", h2))
    story.append(Paragraph(f"Device Identifier: {bsa['part_a_user_device']['device_identifier']}", body))
    story.append(Paragraph(f"Capture Timestamp (UTC): {bsa['part_a_user_device']['capture_utc']}", body))
    story.append(Paragraph(f"Condition (Sec 63(2)): {bsa['part_a_user_device']['section_63_2_condition']}", body))
    story.append(Paragraph("Signature of Account Holder: _______________________________  Date: _______________", body))

    story.append(Spacer(1, 8))
    story.append(Paragraph("PART B - TECHNICAL EXPERT CRYPTOGRAPHIC HASH & MERKLE APPENDIX", h2))
    story.append(Paragraph(f"Hash Algorithm:         {bsa['part_b_technical_expert']['hash_algorithm']}", mono))
    story.append(Paragraph(f"Canonical Pack SHA-256: {dossier['pack_sha256']}", mono))
    story.append(Paragraph(f"Signature Algorithm:    {bsa['part_b_technical_expert']['asymmetric_signature_algorithm']}", mono))
    story.append(Paragraph(f"Ed25519 Public Key:     {dossier['ed25519_public_key_hex'] or 'N/A'}", mono))
    story.append(Paragraph(f"Ed25519 Signature Hex:  {(dossier['ed25519_signature_hex'] or 'N/A')[:68]}...", mono))
    story.append(Paragraph(f"Audit Merkle Root:      {dossier['merkle_root']}", mono))
    story.append(Spacer(1, 8))

    # Embed real scannable verification QR containing Pack SHA-256 + Merkle Root
    verify_payload = f"PAKKA-VERIFY|SHA256:{dossier['pack_sha256'][:24]}|MERKLE:{str(dossier['merkle_root'])[:24]}"
    qr_png = generate_scannable_qr_png(verify_payload, box_size=4, border=2)
    story.append(Paragraph("<b>Offline Cryptographic Proof QR (Verify via Paytm Protect Web Crypto Verifier):</b>", body))
    story.append(Spacer(1, 3))
    story.append(RLImage(io.BytesIO(qr_png), width=32 * mm, height=32 * mm))
    story.append(Spacer(1, 8))
    story.append(Paragraph("Signature of Technical Expert: _____________________________  Date: _______________", body))

    doc.build(story)
    return buf.getvalue()
