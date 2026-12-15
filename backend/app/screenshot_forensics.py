"""
Merchant Counter ("Din Pakka Karo") Payment Screenshot Forensics.
Grounded in FraudBench (arXiv:2605.08820v2, Sep 2026) & Document Manipulation Benchmarks
(arXiv:2508.11021, Aug 2025) showing MLLMs score 0.49-0.63 AUC on forged receipts.

Uses deterministic PIL Error Level Analysis (ROI-to-Background ELA Ratio) + PNG/EXIF
editor-signature inspection paired with authoritative Credit UTR settlement lookup.
"""
from __future__ import annotations

import hashlib
import io
from typing import Any

from PIL import Image, ImageChops, ImageDraw, PngImagePlugin

SUSPICIOUS_EDITORS = (
    "photoshop", "picsart", "canva", "fakepay", "editor",
    "gimp", "snapseed", "modified", "spoof", "prank",
)


def generate_sample_receipt_png(
    amount_inr: int,
    utr: str,
    payee: str = "Gupta Kirana Store",
    forged: bool = False,
) -> bytes:
    """Generate a realistic genuine or forged UPI payment receipt PNG."""
    img = Image.new("RGB", (460, 600), "#F5F7FA")
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, 460, 102], fill="#002970")
    draw.rectangle([0, 98, 460, 104], fill="#00BAF2")
    draw.text((24, 24), "UPI Payment Receipt", fill="#FFFFFF")
    draw.text((24, 56), f"Paid to {payee}", fill="#D9E8FA")

    draw.rounded_rectangle([22, 124, 438, 420], radius=12, fill="#FFFFFF", outline="#CBD5E1", width=2)
    draw.text((44, 152), "PAID SUCCESSFULLY", fill="#00B976")
    draw.text((44, 194), f"INR {amount_inr:,}.00", fill="#102A43")
    draw.text((44, 248), f"UPI Ref No (UTR): {utr}", fill="#486581")
    draw.text((44, 282), "Date: 02 Jan 2027, 02:14 PM", fill="#486581")
    draw.text((44, 318), "Bank Credit SMS: Silent (<= Rs.500 Jan 2027 Policy)", fill="#B45309")

    if forged:
        # Simulate real fake-receipt forgery: compress base at low JPEG quality then paste crisp edited overlay
        patch = Image.new("RGB", (280, 96), "#FFFFFF")
        pdraw = ImageDraw.Draw(patch)
        pdraw.text((10, 12), f"INR {amount_inr:,}.00", fill="#000000")
        pdraw.text((10, 56), f"UPI Ref No (UTR): {utr}", fill="#222222")

        base_jpg = io.BytesIO()
        img.save(base_jpg, format="JPEG", quality=65)
        base_jpg.seek(0)
        img = Image.open(base_jpg).convert("RGB")
        img.paste(patch, (34, 184))

    meta = PngImagePlugin.PngInfo()
    if forged:
        meta.add_text("Software", "FakePay-Receipt-Editor 2.4 / PicsArt")
        meta.add_text("Comment", "Edited amount overlay")
    else:
        meta.add_text("Software", "Paytm-Android-TPAP-Verified")

    buf = io.BytesIO()
    img.save(buf, format="PNG", pnginfo=meta)
    return buf.getvalue()


def analyze_receipt_image(img_bytes: bytes) -> dict[str, Any]:
    """Run deterministic PIL ELA ROI-to-Background ratio + metadata inspection."""
    img = Image.open(io.BytesIO(img_bytes))
    info = {str(k): str(v) for k, v in (img.info or {}).items() if isinstance(v, (str, int, float))}
    rgb = img.convert("RGB")
    w, h = rgb.size

    resaved = io.BytesIO()
    rgb.save(resaved, format="JPEG", quality=90)
    resaved.seek(0)
    comp = Image.open(resaved).convert("RGB")

    diff = ImageChops.difference(rgb, comp)
    extrema = diff.getextrema()
    max_diff = max(ex[1] for ex in extrema)

    # Full-image mean ELA vs. Amount/UTR ROI ELA (robust against uniform WhatsApp JPEG recompression)
    pixels = list(diff.getdata())
    mean_ela = sum((px[0] + px[1] + px[2]) / 3.0 for px in pixels) / max(len(pixels), 1)
    roi = diff.crop((int(w * 0.05), int(h * 0.25), int(w * 0.78), int(h * 0.56)))
    roi_pixels = list(roi.getdata())
    roi_ela = sum((px[0] + px[1] + px[2]) / 3.0 for px in roi_pixels) / max(len(roi_pixels), 1)
    ela_roi_ratio = round(roi_ela / max(mean_ela, 0.05), 3)

    software_tag = info.get("Software", "")
    combined_meta = f"{software_tag} {info.get('Comment', '')}".lower()
    editor_flagged = any(tok in combined_meta for tok in SUSPICIOUS_EDITORS)

    flags: list[str] = []
    if editor_flagged:
        flags.append("METADATA_EDITOR_SIGNATURE_DETECTED")
    if max_diff >= 16 and ela_roi_ratio >= 1.25:
        flags.append("ELA_COMPRESSION_PATCH_ANOMALY")

    return {
        "sha256_image": hashlib.sha256(img_bytes).hexdigest(),
        "dimensions": f"{w}x{h}",
        "software_metadata": software_tag or "NONE",
        "embedded_bait_text": info.get("BaitText", ""),
        "embedded_upi_uri": info.get("EmbeddedUPI", ""),
        "ela_mean": round(mean_ela, 3),
        "ela_roi": round(roi_ela, 3),
        "ela_max_diff": int(max_diff),
        "ela_roi_ratio": ela_roi_ratio,
        "forensic_flags": flags,
        "image_tamper_suspected": bool(flags),
    }
