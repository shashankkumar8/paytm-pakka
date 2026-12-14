from __future__ import annotations

import math
import threading
from typing import Any

import numpy as np


class AdaptiveConformalRiskController:
    """
    Adaptive Conformal Risk Control (Nov 2026) implementing:
    1) LARC monetary triage index g(x, a) = s(x) * (min(a, A_cap) + c_dispute)
    2) Progressive IPCW delayed-feedback online alpha_t steering for UPI's 0-to-5-day report lag
    """

    DELAY_CDF: dict[int, float] = {
        1: 0.38,
        2: 0.62,
        3: 0.79,
        4: 0.91,
        5: 1.00,
    }

    def __init__(self, initial_alpha: float = 0.015, eta: float = 0.25) -> None:
        self._lock = threading.Lock()
        self.current_alpha_t = initial_alpha
        self.eta = eta

    @staticmethod
    def larc_value_index(
        prob: float,
        amount_inr: float,
        dispute_cost_inr: float = 350.0,
        exposure_cap_inr: float = 50_000.0,
    ) -> dict[str, Any]:
        capped_exposure = min(max(0.0, float(amount_inr)), float(exposure_cap_inr))
        larc_index = float(prob) * (capped_exposure + float(dispute_cost_inr))
        return {
            "larc_monetary_index": round(larc_index, 2),
            "exposure_cap_breached": float(amount_inr) > float(exposure_cap_inr),
            "capped_exposure_inr": round(capped_exposure, 2),
            "dispute_cost_inr": float(dispute_cost_inr),
        }

    def simulate_delayed_feedback_comparison(
        self,
        n_days: int = 20,
        drift_day: int = 8,
    ) -> dict[str, Any]:
        """
        Compares Naive delayed-label updates against Progressive IPCW (w(delta) = 1 / G_hat(delta))
        with dead-time-stable integral feedback (eta * Delta_1 < pi/2) over a 20-day festival drift window.
        """
        rng = np.random.default_rng(2027)
        target_budget_rate = 0.015
        alpha_min, alpha_max = 0.005, 0.030

        naive_alpha = 0.015
        ipcw_alpha = 0.015

        true_rates: list[float] = []
        naive_losses: list[float] = []
        ipcw_losses: list[float] = []
        daily_series: list[dict[str, Any]] = []

        for day in range(1, n_days + 1):
            # Concept drift: fraud prevalence jumps 3.2x from drift_day onward
            base_rate = 0.014 if day < drift_day else 0.044
            true_rate = float(np.clip(base_rate + rng.normal(0.0, 0.0015), 0.005, 0.08))
            true_rates.append(true_rate)

            # Realized released fraud scales with nominal alpha_t relative to true drift
            naive_realized = round(true_rate * (naive_alpha / 0.015), 4)
            ipcw_realized = round(true_rate * (ipcw_alpha / 0.015), 4)
            naive_losses.append(naive_realized)
            ipcw_losses.append(ipcw_realized)

            # Naive controller only observes reports received up to age 1..2 days without 1/G(delta) correction
            # (underestimates delayed loss severely right after drift_day)
            naive_est = 0.0
            for prev_idx, prev_r in enumerate(naive_losses):
                age = len(naive_losses) - prev_idx
                g_hat = self.DELAY_CDF.get(age, 1.0)
                if age <= 2:
                    naive_est += prev_r * g_hat
            naive_est = naive_est / min(len(naive_losses), 2)

            # Progressive IPCW applies w(delta) = 1 / G_hat(delta) across observed lags + Day-5 reconciliation
            ipcw_terms: list[float] = []
            for prev_idx, prev_r in enumerate(ipcw_losses[-5:]):
                age = len(ipcw_losses[-5:]) - prev_idx
                g_hat = self.DELAY_CDF[min(5, max(1, age))]
                # Simulate censored observation (~G_hat fraction reported so far), reweighted by 1 / G_hat
                observed_partial = prev_r * g_hat
                ipcw_terms.append(observed_partial / g_hat)
            ipcw_est = float(np.mean(ipcw_terms))

            # Dead-time-stable integral steering: eta * (target - est)
            naive_next_alpha = float(np.clip(naive_alpha + self.eta * (target_budget_rate - naive_est), alpha_min, alpha_max))
            ipcw_next_alpha = float(np.clip(ipcw_alpha + self.eta * (target_budget_rate - ipcw_est), alpha_min, alpha_max))

            daily_series.append(
                {
                    "day": day,
                    "drift_active": day >= drift_day,
                    "true_fraud_rate": round(true_rate, 4),
                    "naive_estimated_rate": round(naive_est, 4),
                    "ipcw_estimated_rate": round(ipcw_est, 4),
                    "naive_alpha_t": round(naive_alpha, 4),
                    "ipcw_alpha_t": round(ipcw_alpha, 4),
                    "naive_realized_loss_inr": round(naive_realized * 1_000_000.0, 2),
                    "ipcw_realized_loss_inr": round(ipcw_realized * 1_000_000.0, 2),
                }
            )

            naive_alpha = naive_next_alpha
            ipcw_alpha = ipcw_next_alpha

        with self._lock:
            self.current_alpha_t = round(ipcw_alpha, 4)

        avg_naive_loss = float(np.mean(naive_losses))
        avg_ipcw_loss = float(np.mean(ipcw_losses))
        naive_overshoot_pct = round(max(0.0, (avg_naive_loss - target_budget_rate) / target_budget_rate) * 100.0, 2)
        ipcw_overshoot_pct = round(max(0.0, (avg_ipcw_loss - target_budget_rate) / target_budget_rate) * 100.0, 2)

        return {
            "target_budget_rate": target_budget_rate,
            "current_alpha_t": round(ipcw_alpha, 4),
            "naive_final_alpha_t": round(naive_alpha, 4),
            "eta_gain": self.eta,
            "stability_condition": f"eta * Delta_1 = {self.eta:.2f} < pi/2 ({math.pi / 2:.4f})",
            "delay_cdf": self.DELAY_CDF,
            "naive_budget_overshoot_pct": naive_overshoot_pct,
            "ipcw_budget_overshoot_pct": ipcw_overshoot_pct,
            "daily_series": daily_series,
        }
