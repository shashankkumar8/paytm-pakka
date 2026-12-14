from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np


MODIFIABLE_FEATURES = (
    "qr_from_gallery",
    "is_collect_request",
    "is_autopay_mandate",
    "mandate_asymmetry_ratio",
    "small_txn_count_15m",
    "proto_passthrough_sim",
    "proto_microprobe_sim",
    "proto_collecthub_sim",
    "app_switch_blur_count",
    "vpa_pasted_flag",
    "screen_share_active",
)


HINDI_REASON_MAP: dict[str, str] = {
    "qr_from_gallery": "Gallery se import QR par bharosa na karein; yeh fake refund ho sakta hai",
    "is_collect_request": "Collect request PIN daalne se paisa aata nahi, balki account se katta hai",
    "is_autopay_mandate": "Yeh recurring AutoPay mandate hai jo har mahine paise kaat sakta hai",
    "mandate_asymmetry_ratio": "Shuruati chhoti rakam ke peeche bada monthly AutoPay cap chhupa hai",
    "small_txn_count_15m": "Pichle 15 minute mein ek ke baad ek chhote debits ki tezi mili hai",
    "proto_passthrough_sim": "Yeh account tezi se paise nikalne wale naye mule pattern se milta hai",
    "proto_microprobe_sim": "Chhoti rakam ke probe/trial debits wale scam pattern se mail khata hai",
    "proto_collecthub_sim": "Collect/refund rush karne wale sandigdh khate se mail khata hai",
    "app_switch_blur_count": "Call aur payment ke beech baar-baar app badalna dabav/coaching dikhata hai",
    "vpa_pasted_flag": "Nayi UPI ID paste ki gayi hai; bhejne se pehle naam zaroor verify karein",
    "inter_digit_hesitation_ms": "Rakam daalte waqt jhijhak dekhi gayi hai; kisi ke dabav mein pay na karein",
    "screen_share_active": "Screen-sharing active dikh rahi hai; fraudster aapka PIN/OTP dekh sakta hai",
    "dot_fri_risk": "Telecom risk feed mein is receiver se juda khatra darj hai",
    "is_new_payee": "Aap is receiver ko pehli baar paisa bhej rahe hain",
    "amount_inr": "Badi rakam ek baar mein naye account ko jaa rahi hai",
    "odd_hour_flag": "Der raat/off-peak samay par yeh naya transfer ho raha hai",
}


def _sigmoid(z: float) -> float:
    return 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, z))))


class TreeShapExplainer:
    """Exact C++ LightGBM TreeSHAP log-odds attributions & deterministic counterfactual recourse (zero LLM)."""

    def __init__(self, model_path: Path) -> None:
        if not model_path.exists():
            raise RuntimeError(f"Missing TreeSHAP booster model at {model_path}. Run scripts/train_export_onnx.py.")
        self.booster = lgb.Booster(model_file=str(model_path))

    def explain_transaction(
        self,
        features_2d: np.ndarray,
        feature_names: list[str],
        top_k: int = 4,
    ) -> dict[str, Any]:
        arr = np.asarray(features_2d, dtype=np.float32)
        contribs = self.booster.predict(arr, pred_contrib=True)[0]
        raw_margin = float(self.booster.predict(arr, raw_score=True)[0])
        orig_prob = float(self.booster.predict(arr)[0])

        feature_contribs = [float(c) for c in contribs[:-1]]
        base_log_odds = float(contribs[-1])

        ranked = sorted(
            enumerate(feature_contribs),
            key=lambda item: abs(item[1]),
            reverse=True,
        )
        top_drivers = [
            {
                "feature": feature_names[idx] if idx < len(feature_names) else f"f{idx}",
                "value": round(float(arr[0, idx]), 4),
                "shap_log_odds": round(val, 4),
                "direction": "INCREASES_RISK" if val >= 0.0 else "REDUCES_RISK",
            }
            for idx, val in ranked[:top_k]
        ]

        # Counterfactual recourse: zero the single highest positive modifiable risk driver
        best_cf_idx: int | None = None
        best_cf_val = -1.0
        for idx, val in enumerate(feature_contribs):
            fname = feature_names[idx] if idx < len(feature_names) else ""
            if fname in MODIFIABLE_FEATURES and val > best_cf_val and float(arr[0, idx]) > 0.0:
                best_cf_val = val
                best_cf_idx = idx

        if best_cf_idx is not None:
            cf_arr = arr.copy()
            cf_arr[0, best_cf_idx] = 0.0
            cf_name = feature_names[best_cf_idx]
            new_prob = float(self.booster.predict(cf_arr)[0])
            counterfactual_note = (
                f"Zeroing '{cf_name}' (value {float(arr[0, best_cf_idx]):.2f} -> 0) "
                f"shifts predicted fraud probability from {orig_prob:.4f} to {new_prob:.4f}."
            )
            cf_detail = {
                "feature": cf_name,
                "original_prob": round(orig_prob, 4),
                "counterfactual_prob": round(new_prob, 4),
            }
        else:
            cf_detail = {
                "feature": top_drivers[0]["feature"] if top_drivers else "none",
                "original_prob": round(orig_prob, 4),
                "counterfactual_prob": round(orig_prob, 4),
            }
            counterfactual_note = (
                f"Predicted fraud probability is {orig_prob:.4f}; baseline log-odds {_sigmoid(base_log_odds):.4f}."
            )

        plain_hindi_reasons: list[str] = []
        for idx, val in ranked:
            if val <= 0.0:
                continue
            fname = feature_names[idx] if idx < len(feature_names) else ""
            if float(arr[0, idx]) <= 0.0:
                continue
            msg = HINDI_REASON_MAP.get(fname)
            if msg and msg not in plain_hindi_reasons:
                plain_hindi_reasons.append(msg)
            if len(plain_hindi_reasons) >= 3:
                break

        return {
            "base_log_odds": round(base_log_odds, 6),
            "all_contribs_sum": round(sum(feature_contribs), 6),
            "raw_margin": round(raw_margin, 6),
            "additivity_error": round(abs((base_log_odds + sum(feature_contribs)) - raw_margin), 8),
            "all_contribs": [round(v, 6) for v in feature_contribs],
            "top_drivers": top_drivers,
            "plain_hindi_reasons": plain_hindi_reasons,
            "counterfactual_note": counterfactual_note,
            "counterfactual_detail": cf_detail,
        }
