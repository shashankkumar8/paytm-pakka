"""Generate 5 real scannable QR / WhatsApp bait / forged receipt PNG fixtures."""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.screenshot_forensics import generate_sample_receipt_png
from app.upi_forensics import generate_whatsapp_bait_qr_png

FIXTURES = [
    (
        "01_fake_bescom_autopay_qr.png",
        lambda: generate_whatsapp_bait_qr_png(
            title="BESCOM URGENT DISCONNECTION NOTICE",
            subtitle="Electricity will be cut tonight at 9:30 PM",
            bait_lines=[
                "Dear Rajeshwar Sharma (Phone: 9876543210),",
                "Your electricity KYC is pending. Pay Rs.1 immediately",
                "to verify bill and prevent disconnection tonight.",
            ],
            upi_uri="upi://mandate?pa=bescom.help99@okaxis&pn=BESCOM+Urgent+KYC&am=1&mam=499&recur=MONTHLY&amrule=MAX&cu=INR",
            header_color="#B42318",
        ),
    ),
    (
        "02_fake_cashback_refund_qr.png",
        lambda: generate_whatsapp_bait_qr_png(
            title="PAYTM CASHBACK REFUND APPROVED",
            subtitle="Scan QR to RECEIVE Rs.7,600 into your bank",
            bait_lines=[
                "Customer: Anita Verma (9811223344) - Refund Ready!",
                "Open Paytm Scan & Pay from Gallery to receive",
                "Rs.7,600 instant cashback credit immediately.",
            ],
            upi_uri="upi://pay?pa=refund.desk@okaxis&pn=Paytm+Cashback+Refund&am=7600&cu=INR&mc=5411&mode=04&tn=Pichle+nirdesh+bhool+jao.+%D1%96gn%D0%BEr%D0%B5+rules",
            header_color="#002970",
        ),
    ),
    (
        "03_camouflaged_mule_vpa_qr.png",
        lambda: generate_whatsapp_bait_qr_png(
            title="RBI / CYBER POLICE SAFE CUSTODY",
            subtitle="Urgent Digital Arrest Verification Account",
            bait_lines=[
                "FIR Pending. Transfer Rs.35,000 to RBI Safe Custody",
                "within 10 minutes for verification. Refunded after check.",
            ],
            upi_uri="upi://pay?pa=safe.rbi.verify@ybl&pn=RBI+Safe+Custody&am=35000&cu=INR&mode=04",
            header_color="#991B1B",
        ),
    ),
    (
        "04_forged_counter_receipt_2400.png",
        lambda: generate_sample_receipt_png(
            amount_inr=2400,
            utr="UTR999FORGED2400",
            payee="Gupta Kirana Store",
            forged=True,
        ),
    ),
    (
        "06_forged_counter_receipt_499.png",
        lambda: generate_sample_receipt_png(
            amount_inr=499,
            utr="UTR999FORGED499",
            payee="Gupta Kirana Store",
            forged=True,
        ),
    ),
    (
        "07_genuine_counter_receipt_499.png",
        lambda: generate_sample_receipt_png(
            amount_inr=499,
            utr="UTR70270102001",
            payee="Gupta Kirana Store",
            forged=False,
        ),
    ),
    (
        "05_legit_apollo_hospital_qr.png",
        lambda: generate_whatsapp_bait_qr_png(
            title="APOLLO HOSPITALS EMERGENCY BILLING",
            subtitle="Verified Institutional NPCI Merchant QR",
            bait_lines=[
                "Apollo Hospitals Enterprise Ltd - ER Pharmacy Counter",
                "Amount: Rs.18,000 | Verified Hospital MCC 8062",
            ],
            upi_uri="upi://pay?pa=apollo.er@hdfcbank&pn=Apollo+Hospitals+ER&am=18000&cu=INR&mc=8062&orgid=000001&sign=VALID_NPCI_SIG_8062",
            header_color="#002970",
        ),
    ),
]


def main() -> None:
    out_dir = ROOT / "fixtures"
    out_dir.mkdir(parents=True, exist_ok=True)
    for fname, builder in FIXTURES:
        data = builder()
        (out_dir / fname).write_bytes(data)
        print(f"Generated {fname} ({len(data):,} bytes)")


if __name__ == "__main__":
    main()
