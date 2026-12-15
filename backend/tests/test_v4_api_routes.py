"""End-to-End FastAPI TestClient Integration Tests for v4_router.py."""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.v4_router import router as v4_router

app = FastAPI()
app.include_router(v4_router)
client = TestClient(app)

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"


def test_api_v4_biometric_fast_lane_and_oc226a_cap() -> None:
    client.post("/api/v1/v4/ecosystem/reset")
    r = client.post("/api/v1/v4/evaluate-tri-modal", json={
        "payee_name": "Gupta Kirana", "payee_vpa": "gupta.kirana@okhdfcbank",
        "amount_inr": 180.0, "is_new_payee": False, "biometric_enabled_on_device": True,
    })
    assert r.status_code == 200
    body = r.json()
    assert body["action"] == "FAST_LANE"
    assert body["auth_dispatch"]["method"] == "BIOMETRIC_FAST_LANE"

    s_ok = client.post("/api/v1/v4/settle", json={
        "direction": "DEBIT", "amount_inr": 180.0, "payee_name": "Gupta Kirana",
        "payee_vpa": "gupta.kirana@okhdfcbank", "auth_method": "BIOMETRIC_ON_DEVICE", "biometric_verified": True,
    })
    assert s_ok.status_code == 200

    # Above Rs.10,000 biometric must return HTTP 400
    s_bad = client.post("/api/v1/v4/settle", json={
        "direction": "DEBIT", "amount_inr": 12000.0, "payee_name": "Big",
        "payee_vpa": "big@okaxis", "auth_method": "BIOMETRIC_ON_DEVICE", "biometric_verified": True,
    })
    assert s_bad.status_code == 400


def test_api_v4_forensic_artifact_and_2hop_herd_immunity() -> None:
    client.post("/api/v1/v4/ecosystem/reset")
    png_bytes = (FIXTURES / "01_fake_bescom_autopay_qr.png").read_bytes()
    r1 = client.post(
        "/api/v1/forensics/analyze-artifact",
        files={"file": ("01_fake_bescom_autopay_qr.png", png_bytes, "image/png")},
        data={"imported_from_gallery": "true", "feed_herd_immunity": "true"},
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["verdict"] == "CONTRADICTION_DETECTED"
    assert "power.verify2@ybl" in d1["herd_immunity_update"]["shielded_2hop_vpas"]

    # User #2 pays 2-hop linked power.verify2@ybl -> Biometric Revoked + Blocked!
    r2 = client.post("/api/v1/v4/evaluate-tri-modal", json={
        "sender_id": "user_2", "payee_name": "Power Verify", "payee_vpa": "power.verify2@ybl",
        "amount_inr": 4500.0, "is_new_payee": True, "biometric_enabled_on_device": True,
    })
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["graph_signals"]["herd_immunity_hit"] == "TWO_HOP_DEVICE_IMMUNITY"
    assert d2["auth_dispatch"]["biometric_revoked"] is True
    assert d2["auth_dispatch"]["method"] == "STEP_UP_BIOMETRIC_REVOKED_PIN"


def test_api_v4_merchant_ela_and_binary_pdf_and_sse() -> None:
    forged_bytes = (FIXTURES / "06_forged_counter_receipt_499.png").read_bytes()
    rm = client.post(
        "/api/v1/merchant/verify-screenshot",
        files={"file": ("06_forged_counter_receipt_499.png", forged_bytes, "image/png")},
        data={"utr": "UTR999FORGED499", "claimed_amount_inr": "499"},
    )
    assert rm.status_code == 200
    assert rm.json()["verdict"] == "FAKE_OR_UNSETTLED_SCREENSHOT"

    rp = client.post("/api/v1/claims/legal-dossier.pdf", json={"gross_loss_inr": 998.0, "net_loss_inr": 998.0})
    assert rp.status_code == 200
    assert rp.headers["content-type"].startswith("application/pdf")
    assert rp.content.startswith(b"%PDF")

    rs = client.get("/api/v1/ops/live-stream?count=4&attack_wave=true")
    assert rs.status_code == 200
    assert rs.text.count("data: ") == 4
