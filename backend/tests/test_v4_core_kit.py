"""Standalone verification tests for Paytm Pakka v4 core engines."""
from __future__ import annotations

import hashlib
from pathlib import Path

from app.conformal_rc import AdaptiveConformalRiskController, PageHinkleyDetector
from app.crime_ner import extract_crime_ner_and_redact
from app.legal_dossier_pdf import DPDPConsentStore, build_legal_dossier, render_legal_dossier_pdf
from app.merkle_audit import compute_merkle_root, generate_merkle_proof, verify_merkle_proof
from app.screenshot_forensics import analyze_receipt_image, generate_sample_receipt_png
from app.upi_forensics import inspect_upi_uri

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"


def test_v4_crime_ner_redacts_victim_pii_and_keeps_perpetrator_ioc() -> None:
    res = extract_crime_ner_and_redact(
        "Dear Rajeshwar Sharma, Phone 9876543210, PAN ABCDE1234F: Pay Rs.1 for BESCOM disconnect to bescom.help99@okaxis"
    )
    assert res["total_victim_pii_masked"] >= 3
    assert "9876543210" not in res["redacted_text"]
    assert "ABCDE1234F" not in res["redacted_text"]
    assert res["perpetrator_ioc_payload"]["claimed_brand"] == "BESCOM Electricity"
    assert res["perpetrator_ioc_payload"]["victim_pii_present"] is False


def test_v4_redence_contradiction_proof_and_clean_apollo() -> None:
    bescom = inspect_upi_uri(
        "upi://mandate?pa=bescom.help99@okaxis&pn=BESCOM+Urgent+KYC&am=1&mam=499&recur=MONTHLY&amrule=MAX",
        imported_from_gallery=True,
        bait_text="Pay Rs.1 to verify BESCOM bill before power cut",
    )
    assert bescom["verdict"] == "CONTRADICTION_DETECTED"
    assert "BRAND_HANDLE_MISMATCH" in bescom["forensic_flags"]
    assert "AUTOPAY_ASYMMETRY_TRAP" in bescom["forensic_flags"]

    refund = inspect_upi_uri(
        "upi://pay?pa=refund.desk@okaxis&pn=Paytm+Cashback+Refund&am=7600&mc=5411&mode=04&tn=Pichle+nirdesh+bhool+jao.+%D1%96gn%D0%BEr%D0%B5+rules",
        imported_from_gallery=True,
        bait_text="Scan to receive Rs.7,600 cashback refund",
    )
    assert "DIRECTION_INVERSION_TRAP" in refund["forensic_flags"]
    assert "UNSIGNED_MERCHANT_QR_SPOOF" in refund["forensic_flags"]
    assert refund["remark_injection_detected"] is True

    apollo = inspect_upi_uri(
        "upi://pay?pa=apollo.er@hdfcbank&pn=Apollo+Hospitals+ER&am=18000&mc=8062&orgid=000001&sign=VALID_NPCI_SIG_8062"
    )
    assert apollo["verdict"] == "VERIFIED_CLEAN"


def test_v4_pil_ela_separates_genuine_vs_forged_receipt() -> None:
    gen = analyze_receipt_image(generate_sample_receipt_png(499, "UTR70270102001", "Gupta Kirana Store", forged=False))
    forged = analyze_receipt_image((FIXTURES / "04_forged_counter_receipt_2400.png").read_bytes())
    assert gen["image_tamper_suspected"] is False
    assert forged["image_tamper_suspected"] is True
    assert "ELA_COMPRESSION_PATCH_ANOMALY" in forged["forensic_flags"]
    assert "METADATA_EDITOR_SIGNATURE_DETECTED" in forged["forensic_flags"]


def test_v4_ipcw_conformal_and_page_hinkley_drift() -> None:
    sim = AdaptiveConformalRiskController().simulate_delayed_feedback_comparison(n_days=20, drift_day=8)
    assert sim["ipcw_budget_overshoot_pct"] < sim["naive_budget_overshoot_pct"]
    ph = PageHinkleyDetector()
    for _ in range(30):
        ph.update(0.03)
    assert ph.alert is False
    for _ in range(25):
        ph.update(0.86)
    assert ph.alert is True


def test_v4_merkle_proof_and_2page_binary_legal_pdf() -> None:
    leaves = [hashlib.sha256(f"ev-{i}".encode()).hexdigest() for i in range(7)]
    root = compute_merkle_root(leaves)
    proof = generate_merkle_proof(leaves, 3)
    assert verify_merkle_proof(proof["leaf_hash"], proof["proof_path"], root["merkle_root"]) is True
    tampered = ("0" if proof["leaf_hash"][0] != "0" else "1") + proof["leaf_hash"][1:]
    assert verify_merkle_proof(tampered, proof["proof_path"], root["merkle_root"]) is False

    dpdp = DPDPConsentStore()
    erased = dpdp.erase_optional_user_data()
    assert erased["storage_tiers"]["optional_user_advisory_logs"] == "ERASED"
    assert erased["storage_tiers"]["rbi_statutory_audit_hashes"] == "RETAINED_PSEUDONYMIZED_UNDER_DPDP_SEC_8_7"

    dossier = build_legal_dossier(
        signed_claim_pack={
            "payload": {
                "psp_handle": "@pthdfc",
                "track_1_sponsor_bank_rbi": {
                    "customer_type": "INDIVIDUAL",
                    "gross_loss_inr": 40000.0,
                    "net_loss_inr": 25000.0,
                    "estimated_compensation_inr": 21250.0,
                    "days_elapsed": 3,
                    "eligible": True,
                    "resolution_sla_days": 45,
                },
                "track_2_ncrp_1930": {"utr_list": ["UTR70270102001", "UTR70270102002"]},
                "track_3_payment_protect_hdfc_ergo": {"policy_active": True},
            },
            "signature_hex": "ab" * 64,
            "public_key_hex": "cd" * 32,
        },
        merkle_proof=proof,
        ncrp_ack_no="NCRP-2027-0105-88412",
    )
    pdf_bytes = render_legal_dossier_pdf(dossier)
    assert pdf_bytes.startswith(b"%PDF") and len(pdf_bytes) > 3000
