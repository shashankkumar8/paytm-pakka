from __future__ import annotations

import json
import time
from pathlib import Path

import lightgbm as lgb
import numpy as np
import onnx
import onnxruntime as ort
from onnxmltools import convert_lightgbm
from onnxmltools.convert.common.data_types import FloatTensorType
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.model_selection import train_test_split

FEATURE_NAMES = [
    "amount_inr",
    "is_new_payee",
    "is_collect_request",
    "qr_from_gallery",
    "is_autopay_mandate",
    "mandate_asymmetry_ratio",
    "small_txn_count_15m",
    "proto_passthrough_sim",
    "proto_microprobe_sim",
    "proto_collecthub_sim",
    "app_switch_blur_count",
    "vpa_pasted_flag",
    "amount_edit_count",
    "inter_digit_hesitation_ms",
    "screen_share_active",
    "dot_fri_risk",
    "is_verified_essential_mcc",
    "odd_hour_flag",
]

MODEL_DIR = Path(__file__).resolve().parent.parent / "models"


def generate_upi_dataset(n: int = 40_000, seed: int = 42) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    segments = rng.choice(["metro", "tier3"], size=n, p=[0.50, 0.50])

    y = np.zeros(n, dtype=np.int32)
    scam_idx = rng.choice(n, size=int(n * 0.045), replace=False)
    y[scam_idx] = 1

    X = np.zeros((n, len(FEATURE_NAMES)), dtype=np.float32)

    for i in range(n):
        if y[i] == 0:
            is_mandate = float(rng.random() < 0.04)
            is_tier3 = segments[i] == "tier3"
            if rng.random() < 0.08:
                # Realistic hard negatives: legitimate high-value first-time, 2-3 <=Rs.500 kirana/auto debits, or seniors
                hard_type = rng.choice(["high_first", "small_kirana_burst", "senior_slow"])
                if hard_type == "high_first":
                    X[i] = [
                        float(rng.uniform(12000, 45000)), 1.0, 0.0, 0.0, 0.0, 0.0, 0.0,
                        float(rng.uniform(0.20, 0.50)), float(rng.uniform(0.10, 0.32)), float(rng.uniform(0.08, 0.28)),
                        float(rng.choice([0, 1, 2], p=[0.40, 0.40, 0.20])), float(rng.random() < 0.55),
                        float(rng.integers(0, 3)), float(rng.uniform(240.0, 680.0)),
                        0.0, 0.0, float(rng.random() < 0.20), float(rng.random() < 0.18),
                    ]
                elif hard_type == "small_kirana_burst":
                    X[i] = [
                        float(rng.uniform(80, 495)), float(rng.random() < 0.50), float(rng.random() < 0.06), 0.0, 0.0, 0.0,
                        float(rng.choice([2, 3])),
                        float(rng.uniform(0.14, 0.36)), float(rng.uniform(0.22, 0.50)), float(rng.uniform(0.10, 0.30)),
                        float(rng.choice([0, 1])), float(rng.random() < 0.35), 0.0, float(rng.uniform(160.0, 480.0)),
                        0.0, 0.0, 0.0, float(rng.random() < 0.18),
                    ]
                else:
                    X[i] = [
                        float(rng.uniform(500, 15000)), float(rng.random() < 0.60), float(rng.random() < 0.12),
                        float(rng.random() < 0.10), 0.0, 0.0, float(rng.choice([0, 1])),
                        float(rng.uniform(0.14, 0.40)), float(rng.uniform(0.12, 0.38)), float(rng.uniform(0.14, 0.44)),
                        float(rng.choice([1, 2])), float(rng.random() < 0.42), float(rng.integers(1, 4)),
                        float(rng.uniform(600.0, 1200.0)), 0.0, 0.0, float(rng.random() < 0.20), float(rng.random() < 0.12),
                    ]
            else:
                amt_choices = [150, 350, 490, 1200, 4500, 18000] if is_tier3 else [250, 490, 1500, 5000, 15000, 28000]
                hesitation = float(rng.uniform(140.0, 480.0)) if is_tier3 else float(rng.uniform(90.0, 360.0))
                X[i] = [
                    float(rng.choice(amt_choices, p=[0.25, 0.22, 0.23, 0.15, 0.09, 0.06])),
                    float(rng.random() < 0.18),
                    float(rng.random() < 0.03),
                    float(rng.random() < 0.02),
                    is_mandate,
                    1.0 if is_mandate else 0.0,
                    float(rng.choice([0, 1, 2], p=[0.85, 0.11, 0.04])),
                    float(rng.uniform(0.02, 0.34)),
                    float(rng.uniform(0.02, 0.32)),
                    float(rng.uniform(0.02, 0.28)),
                    float(rng.choice([0, 1], p=[0.88, 0.12])),
                    float(rng.random() < 0.18),
                    float(rng.choice([0, 1], p=[0.85, 0.15])),
                    hesitation,
                    float(rng.random() < 0.005),
                    float(rng.random() < 0.005),
                    float(rng.random() < 0.12),
                    float(rng.random() < 0.08),
                ]
        else:
            if rng.random() < 0.115:
                # Stealthy hard positives: social engineering with realistic benign-overlapping telemetry
                is_t3_scam = segments[i] == "tier3"
                amt_choices = [150, 350, 490, 1200, 4500, 18000] if is_t3_scam else [250, 490, 1500, 5000, 15000, 28000]
                hes = float(rng.uniform(140.0, 480.0)) if is_t3_scam else float(rng.uniform(90.0, 360.0))
                X[i] = [
                    float(rng.choice(amt_choices, p=[0.20, 0.20, 0.22, 0.18, 0.12, 0.08])),
                    float(rng.random() < 0.18), float(rng.random() < 0.03),
                    float(rng.random() < 0.02), 0.0, 0.0, float(rng.choice([0, 1], p=[0.85, 0.15])),
                    float(rng.uniform(0.02, 0.30)), float(rng.uniform(0.02, 0.28)), float(rng.uniform(0.02, 0.26)),
                    float(rng.choice([0, 1], p=[0.86, 0.14])), float(rng.random() < 0.16),
                    float(rng.choice([0, 1], p=[0.85, 0.15])),
                    hes, 0.0, 0.0,
                    float(rng.random() < 0.08), float(rng.random() < 0.08),
                ]
            else:
                mode = rng.choice(["digital_arrest", "collect_refund", "gallery_spoof", "silent_drain", "autopay_trap"])
                if mode == "digital_arrest":
                    X[i] = [
                        float(rng.uniform(15000, 50000)), 1.0, 0.0, 0.0, 0.0, 0.0, 0.0,
                        float(rng.uniform(0.58, 0.96)), float(rng.uniform(0.1, 0.4)), float(rng.uniform(0.1, 0.3)),
                        float(rng.integers(2, 6)), 1.0, float(rng.integers(1, 5)), float(rng.uniform(500.0, 1700.0)),
                        float(rng.random() < 0.65), float(rng.random() < 0.40), 0.0, float(rng.random() < 0.35),
                    ]
                elif mode == "collect_refund":
                    X[i] = [
                        float(rng.uniform(2500, 15000)), 1.0, 1.0, 0.0, 0.0, 0.0, 0.0,
                        float(rng.uniform(0.2, 0.5)), float(rng.uniform(0.1, 0.4)), float(rng.uniform(0.56, 0.95)),
                        float(rng.integers(1, 4)), float(rng.random() < 0.6), float(rng.integers(0, 3)),
                        float(rng.uniform(380.0, 1300.0)), float(rng.random() < 0.15), float(rng.random() < 0.30),
                        0.0, float(rng.random() < 0.25),
                    ]
                elif mode == "gallery_spoof":
                    X[i] = [
                        float(rng.uniform(1500, 20000)), 1.0, 0.0, 1.0, 0.0, 0.0, 0.0,
                        float(rng.uniform(0.48, 0.88)), float(rng.uniform(0.1, 0.4)), float(rng.uniform(0.3, 0.65)),
                        float(rng.integers(1, 4)), 0.0, float(rng.integers(1, 3)), float(rng.uniform(320.0, 1100.0)),
                        0.0, float(rng.random() < 0.25), 0.0, float(rng.random() < 0.2),
                    ]
                elif mode == "autopay_trap":
                    init_amt = float(rng.choice([1.0, 2.0, 5.0]))
                    recur_amt = float(rng.choice([299.0, 499.0, 999.0]))
                    X[i] = [
                        init_amt, 1.0, 0.0, float(rng.random() < 0.4), 1.0, recur_amt / init_amt, 0.0,
                        float(rng.uniform(0.25, 0.60)), float(rng.uniform(0.50, 0.92)), float(rng.uniform(0.2, 0.5)),
                        float(rng.integers(1, 3)), float(rng.random() < 0.5), 0.0, float(rng.uniform(280.0, 880.0)),
                        0.0, float(rng.random() < 0.15), 0.0, float(rng.random() < 0.3),
                    ]
                else:
                    X[i] = [
                        float(rng.uniform(199, 499)), 1.0, float(rng.random() < 0.35), 0.0, 0.0, 0.0,
                        float(rng.integers(3, 7)),
                        float(rng.uniform(0.25, 0.58)), float(rng.uniform(0.58, 0.95)), float(rng.uniform(0.2, 0.5)),
                        float(rng.integers(1, 3)), float(rng.random() < 0.7), 0.0, float(rng.uniform(260.0, 900.0)),
                        0.0, float(rng.random() < 0.20), 0.0, float(rng.random() < 0.45),
                    ]

    # Mild Gaussian noise on prototype similarities & hesitation timings (clipped to valid ranges)
    X[:, 7:10] = np.clip(X[:, 7:10] + rng.normal(0.0, 0.12, size=(n, 3)), 0.0, 1.0).astype(np.float32)
    X[:, 13] = np.clip(X[:, 13] + rng.normal(0.0, 75.0, size=n), 60.0, 3000.0).astype(np.float32)
    return X, y, segments


def build_quantile_psi_reference(scores: np.ndarray, num_bins: int = 10) -> tuple[list[float], list[float]]:
    """Compute strictly monotonic 10-bin training score quantile edges and expected proportions."""
    raw_quantiles = np.quantile(scores, np.linspace(0.0, 1.0, num_bins + 1))
    edges = [0.0]
    for q in raw_quantiles[1:-1]:
        val = round(float(q), 6)
        # Ensure strictly increasing rounded edges even when probabilities tie
        if val <= edges[-1]:
            val = round(min(0.999999, edges[-1] + 1e-5), 6)
        edges.append(val)
    edges.append(1.0)
    counts, _ = np.histogram(scores, bins=np.array(edges, dtype=np.float64))
    total = max(int(counts.sum()), 1)
    expected = [round(max(float(c) / total, 1e-4), 6) for c in counts]
    return edges, expected


def main() -> None:
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    X, y, seg = generate_upi_dataset(n=40_000, seed=42)
    strat = np.array([f"{yi}_{si}" for yi, si in zip(y, seg)])

    X_train, X_temp, y_train, y_temp, seg_train, seg_temp, _, strat_temp = train_test_split(
        X, y, seg, strat, test_size=0.50, stratify=strat, random_state=42
    )
    X_cal, X_test, y_cal, y_test, seg_cal, seg_test = train_test_split(
        X_temp, y_temp, seg_temp, test_size=0.50, stratify=strat_temp, random_state=42
    )

    pos_weight = float((y_train == 0).sum() / max((y_train == 1).sum(), 1))
    clf = lgb.LGBMClassifier(
        n_estimators=55,
        max_depth=3,
        learning_rate=0.05,
        min_child_samples=45,
        reg_lambda=10.0,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.8,
        scale_pos_weight=pos_weight,
        random_state=42,
        n_jobs=1,
        verbose=-1,
    )
    clf.fit(X_train, y_train)
    clf.booster_.save_model(str(MODEL_DIR / "pakka_explainer.txt"))

    onnx_path = MODEL_DIR / "pakka_scorer.onnx"
    onnx_model = convert_lightgbm(
        clf,
        initial_types=[("input", FloatTensorType([None, X_train.shape[1]]))],
        target_opset=15,
        zipmap=False,
    )
    onnx.checker.check_model(onnx_model)
    onnx.save_model(onnx_model, str(onnx_path))

    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    input_name = sess.get_inputs()[0].name

    sample = X_test[:32].astype(np.float32)
    _, onnx_sample_probs = sess.run(None, {input_name: sample})
    np.testing.assert_allclose(onnx_sample_probs, clf.predict_proba(sample), rtol=1e-4, atol=1e-5)

    def predict_pos_probs(arr: np.ndarray) -> np.ndarray:
        _, probs = sess.run(None, {input_name: arr.astype(np.float32)})
        return probs[:, 1].astype(np.float32)

    train_probs = predict_pos_probs(X_train)
    cal_probs = predict_pos_probs(X_cal)
    alpha = 0.0135

    cal_proto_idx = np.argmax(X_cal[:, 7:10], axis=1)
    test_proto_idx = np.argmax(X_test[:, 7:10], axis=1)

    thresholds: dict[str, float] = {}
    proto_thresholds: dict[str, float] = {}

    for cohort in ("metro", "tier3"):
        benign_cohort = cal_probs[(y_cal == 0) & (seg_cal == cohort)]
        n_b = len(benign_cohort)
        q_level = min(1.0, np.ceil((n_b + 1) * (1.0 - alpha)) / n_b)
        cohort_tau = float(np.quantile(benign_cohort, q_level))
        thresholds[cohort] = cohort_tau

        for p_idx in range(3):
            cell = cal_probs[(y_cal == 0) & (seg_cal == cohort) & (cal_proto_idx == p_idx)]
            if len(cell) >= 2000:
                q_cell = min(1.0, np.ceil((len(cell) + 1) * (1.0 - alpha)) / len(cell))
                proto_thresholds[f"{cohort}_p{p_idx}"] = float(np.quantile(cell, q_cell))
            else:
                proto_thresholds[f"{cohort}_p{p_idx}"] = cohort_tau

    psi_bin_edges, psi_expected_proportions = build_quantile_psi_reference(train_probs, num_bins=10)

    t0 = time.perf_counter()
    test_probs = predict_pos_probs(X_test)
    avg_ms = ((time.perf_counter() - t0) * 1000.0) / len(X_test)

    preds = np.array([
        1 if p >= proto_thresholds[f"{c}_p{k}"] else 0
        for p, c, k in zip(test_probs, seg_test, test_proto_idx)
    ])
    legit_mask = y_test == 0
    scam_mask = y_test == 1
    metro_flag = float(preds[legit_mask & (seg_test == "metro")].mean())
    tier3_flag = float(preds[legit_mask & (seg_test == "tier3")].mean())
    overall_legit_flag = float(preds[legit_mask].mean())

    metrics = {
        "evaluation_note": "Evaluated on synthetic UPI-style split; live calibration runs in 14-day Shadow Mode.",
        "thresholds": thresholds,
        "proto_thresholds": proto_thresholds,
        "alpha_flagging_guardrail": alpha,
        "psi_quantile_edges": psi_bin_edges,
        "psi_expected_proportions": psi_expected_proportions,
        "roc_auc": round(float(roc_auc_score(y_test, test_probs)), 4),
        "pr_auc": round(float(average_precision_score(y_test, test_probs)), 4),
        "scam_recall": round(float(preds[scam_mask].mean()), 4),
        "overall_legit_flagging_rate": round(overall_legit_flag, 4),
        "metro_legit_flagging_rate": round(metro_flag, 4),
        "tier3_legit_flagging_rate": round(tier3_flag, 4),
        "fairness_parity_gap": round(abs(metro_flag - tier3_flag), 4),
        "onnx_avg_latency_ms": round(avg_ms, 4),
        "feature_names": FEATURE_NAMES,
    }
    (MODEL_DIR / "crc_calibration.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    print("Exported verified ONNX model & 10-bin Quantile PSI calibration:")
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
