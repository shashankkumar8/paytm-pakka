from __future__ import annotations

import hashlib
import io
from typing import Any

from PIL import Image, ImageChops, ImageDraw, ImageFont, PngImagePlugin

EDITOR_SOFTWARE_KEYWORDS = (
    "photoshop",
    "picsart",
    "canva",
    "fakepay",
    "editor",
    "gimp",
    "snapseed",
    "modified",
)


def _load_font(size: int) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    try:
        return ImageFont.truetype("arial.ttf", size)
    except OSError:
        return ImageFont.load_default()


def generate_sample_receipt_png(amount_inr: int, utr: str, payee: str, forged: bool = False) -> bytes:
    """Builds a sample UPI receipt PNG; forged receipts carry JPEG recompression mismatch + editor metadata."""
    w, h = 520, 680
    img = Image.new("RGB", (w, h), (245, 247, 250))
    draw = ImageDraw.Draw(img)
    font_title = _load_font(22)
    font_amt = _load_font(34)
    font_body = _load_font(16)
    font_small = _load_font(13)

    # Header bar
    draw.rectangle([0, 0, w, 78], fill=(0, 41, 112))
    draw.text((24, 26), "Paytm UPI Payment Receipt", fill=(255, 255, 255), font=font_title)

    # Main receipt card
    draw.rounded_rectangle([24, 98, w - 24, h - 36], radius=16, fill=(255, 255, 255), outline=(229, 231, 235), width=2)
    draw.text((48, 128), "Payment Successful", fill=(22, 163, 74), font=font_title)
    draw.text((48, 168), f"To: {payee}", fill=(15, 23, 42), font=font_body)

    # ROI region (x: 40..480, y: 205..325): amount + UTR
    draw.rectangle([44, 210, w - 44, 320], fill=(240, 249, 255), outline=(186, 230, 253), width=1)
    draw.text((60, 224), f"Rs. {amount_inr}", fill=(0, 41, 112), font=font_amt)
    draw.text((60, 280), f"UPI Ref No (UTR): {utr}", fill=(71, 85, 105), font=font_body)

    draw.text((48, 355), "Account: HDFC Bank ..4821", fill=(71, 85, 105), font=font_small)
    draw.text((48, 385), "Channel: UPI | Status: SETTLED", fill=(71, 85, 105), font=font_small)

    png_info = PngImagePlugin.PngInfo()
    if forged:
        # Step 1: Compress clean base at low JPEG quality to embed compression noise across background
        jpeg_buf = io.BytesIO()
        img.save(jpeg_buf, format="JPEG", quality=68)
        jpeg_buf.seek(0)
        recompressed = Image.open(jpeg_buf).convert("RGB")

        # Step 2: Paste sharp lossless edited overlay patch over the amount & UTR ROI
        patch_draw = ImageDraw.Draw(recompressed)
        patch_draw.rectangle([44, 210, w - 44, 320], fill=(255, 255, 255), outline=(0, 186, 242), width=2)
        patch_draw.text((62, 224), f"Rs. {amount_inr}", fill=(0, 41, 112), font=font_amt)
        patch_draw.text((62, 280), f"UPI Ref No (UTR): {utr}", fill=(15, 23, 42), font=font_body)

        png_info.add_text("Software", "FakePay-Receipt-Editor 2.4 / PicsArt")
        out = io.BytesIO()
        recompressed.save(out, format="PNG", pnginfo=png_info)
        return out.getvalue()

    png_info.add_text("Software", "Paytm-Android-TPAP-Verified")
    out = io.BytesIO()
    img.save(out, format="PNG", pnginfo=png_info)
    return out.getvalue()


def _mean_diff(diff_img: Image.Image) -> float:
    data = list(diff_img.get_flattened_data()) if hasattr(diff_img, "get_flattened_data") else list(diff_img.getdata())
    if not data:
        return 0.0
    total = sum(r + g + b for r, g, b in data)
    return total / (len(data) * 3.0)


def analyze_receipt_image(img_bytes: bytes) -> dict[str, Any]:
    """Performs genuine PIL Error Level Analysis (JPEG Q=90 resave diff) + PNG/EXIF metadata inspection."""
    sha256_image = hashlib.sha256(img_bytes).hexdigest()
    img = Image.open(io.BytesIO(img_bytes))
    rgb = img.convert("RGB")
    w, h = rgb.size

    # Collect text / software metadata
    meta_pieces: list[str] = []
    for k, v in (img.info or {}).items():
        if isinstance(v, (str, bytes)):
            val = v.decode("utf-8", errors="ignore") if isinstance(v, bytes) else v
            if k.lower() in {"software", "creator", "producer", "comment", "author"} or any(
                kw in val.lower() for kw in EDITOR_SOFTWARE_KEYWORDS
            ):
                meta_pieces.append(f"{k}: {val}")
    software_metadata = "; ".join(meta_pieces) if meta_pieces else "None detected"

    # Re-compress at JPEG Q=90 for Error Level Analysis
    resaved_buf = io.BytesIO()
    rgb.save(resaved_buf, format="JPEG", quality=90)
    resaved_buf.seek(0)
    resaved = Image.open(resaved_buf).convert("RGB")

    diff = ImageChops.difference(rgb, resaved)
    ela_mean = round(_mean_diff(diff), 4)

    # Amount/UTR central ROI crop (where fake receipt apps splice text)
    roi_box = (
        max(0, int(w * 0.08)),
        max(0, int(h * 0.28)),
        min(w, int(w * 0.92)),
        min(h, int(h * 0.50)),
    )
    roi_diff = diff.crop(roi_box)
    ela_roi = round(_mean_diff(roi_diff), 4)

    extrema = diff.getextrema()
    ela_max_diff = int(max(hi for _, hi in extrema))
    ela_roi_ratio = round(ela_roi / max(ela_mean, 0.05), 3)

    forensic_flags: list[str] = []
    if any(kw in software_metadata.lower() for kw in EDITOR_SOFTWARE_KEYWORDS):
        forensic_flags.append("METADATA_EDITOR_TAG")

    # Localized ROI splice over a previously JPEG-compressed base exhibits elevated ROI-to-global ELA ratio
    if ela_roi_ratio >= 2.2 or (ela_roi >= 1.8 and ela_max_diff >= 75):
        forensic_flags.append("ELA_LOCALIZED_PATCH_ANOMALY")

    return {
        "sha256_image": sha256_image,
        "dimensions": f"{w}x{h}",
        "software_metadata": software_metadata,
        "ela_mean": ela_mean,
        "ela_roi": ela_roi,
        "ela_roi_ratio": ela_roi_ratio,
        "ela_max_diff": ela_max_diff,
        "forensic_flags": forensic_flags,
        "image_tamper_suspected": len(forensic_flags) > 0,
    }
