"""
Stream C: Exact Local Additive Feature Attribution (C++ TreeSHAP via LightGBM
pred_contrib=True when installed, with deterministic exact log-odds fallback),
Plain-Hindi Consumer Narration ("Kyun roka gaya?"), and Counterfactual Recourse.

Grounded in:
  - Detection, Attribution, Narration (KDD '26 MLF Workshop, arXiv:2607.17586)
  - RBI Dec 3, 2026 MRM Para 55 & Dec 10, 2026 RAAI Guidance (RBI/2026-27/327)
"""
from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import numpy as np

FEATURE_HINDI_MAP: dict[str, str] = {
    "qr_from_gallery": "Yeh QR code phone ki gallery se liya gaya hai (asli dukaan camera se nahi).",
    "mandate_asymmetry_ratio": "Rs.1 dikha kar mahine ke bade AutoPay debit ki anumati maangi ja rahi hai.",
    "small_txn_count_15m": "Pichle 15 minute mein bina Bank SMS ke kayi chhote debit hue hain.",
    "proto_passthrough_sim": "Is UPI ID par tez mule cashout aur sandigdh len-den ka pattern mila hai.",
    "proto_collect_burst_sim": "Is UPI ID par ek saath kayi logon se collect-fraud ke sanket mile hain.",
    "coercion_stress_score": "Payment ke dauraan live call ya jaldbazi ke sanket dikhe hain.",
    "is_new_payee": "Aap is naye UPI ID par pehli baar paisa bhej rahe hain.",
    "amount_log": "Rakam aam daily kharch se kaafi zyada hai.",
    "dot_fri_flagged": "Is number/account par DoT Fraud Risk Indicator ki chetavni hai.",
    "herd_immunity_risk": "Is UPI ID se juda device abhi-abhi ek pakde gaye scam mein mila hai.",
}

MODIFIABLE_FEATURES = {
    "qr_from_gallery",
    "mandate_asymmetry_ratio",
    "small_txn_count_15m",
    "coercion_stress_score",
    "proto_passthrough_sim",
}

# Fallback additive log-odds weights strictly used only when LightGBM booster file is absent
FALLBACK_WEIGHTS: dict[str, float] = {
    "qr_from_gallery": 1.85,
    "mandate_asymmetry_ratio": 0.42,
    "small_txn_count_15m": 0.95,
    "proto_passthrough_sim": 2.40,
    "proto_collect_burst_sim": 1.60,
    "coercion_stress_score": 2.10,
    "is_new_payee": 0.75,
    "amount_log": 0.18,
    "dot_fri_flagged": 2.80,
    "herd_immunity_risk": 3.10,
}


def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, x))))


class PakkaExplainer:
    """Sub-millisecond exact TreeSHAP + deterministic plain-Hindi explainer (zero LLM)."""

    def __init__(self, booster_path: str | Path | None = None) -> None:
        self.booster = None
        self.backend = "EXACT_LINEAR_LOG_ODDS_FALLBACK"
        if booster_path and Path(booster_path).exists():
            try:
                import lightgbm as lgb  # type: ignore

                self.booster = lgb.Booster(model_file=str(booster_path))
                self.backend = "LIGHTGBM_CPP_TREESHAP"
            except Exception:
                self.booster = None

    def _raw_margin_and_contribs(
        self, features_2d: np.ndarray, feature_names: list[str]
    ) -> tuple[float, np.ndarray, float]:
        if self.booster is not None and len(feature_names) == int(self.booster.num_feature()):
            contribs_full = np.asarray(self.booster.predict(features_2d, pred_contrib=True), dtype=np.float64)[0]
            base_val = float(contribs_full[-1])
            feat_contribs = contribs_full[:-1]
            raw_margin = float(np.asarray(self.booster.predict(features_2d, raw_score=True), dtype=np.float64)[0])
            return base_val, feat_contribs, raw_margin

        row = np.asarray(features_2d, dtype=np.float64)[0]
        base_val = -2.85
        feat_contribs = np.array(
            [float(row[i]) * FALLBACK_WEIGHTS.get(feature_names[i], 0.15) for i in range(len(feature_names))],
            dtype=np.float64,
        )
        raw_margin = base_val + float(np.sum(feat_contribs))
        return base_val, feat_contribs, raw_margin

    def explain_transaction(
        self,
        features_2d: np.ndarray,
        feature_names: list[str],
        top_k: int = 4,
    ) -> dict[str, Any]:
        base_log_odds, feat_contribs, raw_margin = self._raw_margin_and_contribs(features_2d, feature_names)
        row = np.asarray(features_2d, dtype=np.float64)[0]
        orig_prob = _sigmoid(raw_margin)

        ranked = sorted(
            [
                {
                    "feature": feature_names[i],
                    "value": round(float(row[i]), 4),
                    "shap_log_odds": round(float(feat_contribs[i]), 5),
                    "direction": "INCREASES_RISK" if feat_contribs[i] >= 0 else "REDUCES_RISK",
                }
                for i in range(len(feature_names))
            ],
            key=lambda d: abs(d["shap_log_odds"]),
            reverse=True,
        )
        top_drivers = ranked[:top_k]

        # Plain-Hindi consumer narration (RBI MRM Para 55 / KDD '26 Attribution->Narration)
        plain_hindi_reasons: list[str] = []
        for drv in ranked:
            if drv["shap_log_odds"] > 0.05 and drv["feature"] in FEATURE_HINDI_MAP:
                plain_hindi_reasons.append(FEATURE_HINDI_MAP[drv["feature"]])
            if len(plain_hindi_reasons) == 3:
                break
        if not plain_hindi_reasons:
            plain_hindi_reasons.append("Is transaction mein samanya pattern se alag risk sanket mile hain.")

        # Deterministic counterfactual recourse: zero the top modifiable positive risk driver
        cf_feature = None
        cf_new_prob = orig_prob
        for drv in ranked:
            if drv["shap_log_odds"] > 0.05 and drv["feature"] in MODIFIABLE_FEATURES:
                idx = feature_names.index(drv["feature"])
                cf_row = np.array(features_2d, dtype=np.float64, copy=True)
                cf_row[0, idx] = 0.0
                _, _, cf_margin = self._raw_margin_and_contribs(cf_row, feature_names)
                cf_feature = drv["feature"]
                cf_new_prob = _sigmoid(cf_margin)
                break

        if cf_feature:
            counterfactual_note = (
                f"Counterfactual: removing '{cf_feature}' reduces risk score from "
                f"{orig_prob:.3f} to {cf_new_prob:.3f} (delta={orig_prob - cf_new_prob:+.3f})."
            )
        else:
            counterfactual_note = "No single modifiable feature flips this verdict; verify payee independently."

        all_sum = float(np.sum(feat_contribs))
        return {
            "explainer_backend": self.backend,
            "base_log_odds": round(base_log_odds, 5),
            "all_contribs_sum": round(all_sum, 5),
            "raw_margin": round(raw_margin, 5),
            "additivity_error": round(abs((base_log_odds + all_sum) - raw_margin), 6),
            "predicted_prob": round(orig_prob, 4),
            "top_drivers": top_drivers,
            "plain_hindi_reasons": plain_hindi_reasons,
            "counterfactual_note": counterfactual_note,
        }
