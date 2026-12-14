from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field, model_validator

RBI_EFFECTIVE_DATE = date(2027, 1, 1)
RBI_SCHEME_END_DATE = date(2027, 12, 31)


class IncidentTxn(BaseModel):
    txn_id: str = Field(min_length=1)
    utr: str = Field(min_length=1)
    amount_inr: int = Field(ge=1)
    txn_date: date


class ClaimInput(BaseModel):
    psp_handle: Literal["@ptsbi", "@pthdfc", "@ptaxis", "@ptyes"]
    customer_type: Literal["INDIVIDUAL", "SOLE_PROPRIETOR", "COMPANY_LLP"]
    incidents: list[IncidentTxn] = Field(min_length=1)
    report_date: date
    recovery_before_comp_inr: int = Field(default=0, ge=0)
    recovery_after_comp_inr: int = Field(default=0, ge=0)
    has_payment_protect_hdfc_ergo: bool = True
    is_cross_border: bool = False
    scam_mo: str = "COERCION_DIGITAL_ARREST"
    user_consented_bank_share: bool = False

    @model_validator(mode="after")
    def validate_bundle_integrity(self) -> ClaimInput:
        seen_utrs: set[str] = set()
        for txn in self.incidents:
            norm_utr = txn.utr.strip().upper()
            if norm_utr in seen_utrs:
                raise ValueError(f"Duplicate UTR '{txn.utr}' detected in multi-UTR incident bundle.")
            seen_utrs.add(norm_utr)
        latest_txn = max(t.txn_date for t in self.incidents)
        if self.report_date < latest_txn:
            raise ValueError("report_date cannot precede the latest transaction date in the bundle.")
        return self


def _split_contribution(comp_inr: int, is_cross_border: bool) -> dict[str, int]:
    """Exact RBI 65/10/10 (domestic) or 65/20 (cross-border) share of 85% compensation."""
    if comp_inr <= 0:
        return {"rbi": 0, "sender_bank": 0, "beneficiary_bank": 0}
    rbi_share = round(comp_inr * 65 / 85)
    if is_cross_border:
        return {"rbi": rbi_share, "sender_bank": comp_inr - rbi_share, "beneficiary_bank": 0}
    sender_share = round(comp_inr * 10 / 85)
    beneficiary_share = comp_inr - rbi_share - sender_share
    return {"rbi": rbi_share, "sender_bank": sender_share, "beneficiary_bank": beneficiary_share}


def compute_tri_rail_claim(req: ClaimInput, sakshya_receipt_hash: str) -> dict:
    earliest_txn_date = min(t.txn_date for t in req.incidents)
    latest_txn_date = max(t.txn_date for t in req.incidents)
    gross_loss_inr = sum(t.amount_inr for t in req.incidents)

    days_elapsed = (req.report_date - earliest_txn_date).days
    within_5_days = 0 <= days_elapsed <= 5
    in_scheme_year = (
        RBI_EFFECTIVE_DATE <= earliest_txn_date <= RBI_SCHEME_END_DATE
        and RBI_EFFECTIVE_DATE <= latest_txn_date <= RBI_SCHEME_END_DATE
    )
    eligible_entity = req.customer_type in ("INDIVIDUAL", "SOLE_PROPRIETOR")
    within_50k_cap = gross_loss_inr <= 50_000

    small_value_eligible = within_5_days and in_scheme_year and eligible_entity and within_50k_cap

    effective_pre_recovery = min(gross_loss_inr, req.recovery_before_comp_inr)
    net_loss_before = max(0, gross_loss_inr - effective_pre_recovery)
    initial_comp = min(round(0.85 * net_loss_before), 25_000) if small_value_eligible else 0
    initial_split = _split_contribution(initial_comp, req.is_cross_border)

    clawback = None
    if small_value_eligible and req.recovery_after_comp_inr > 0:
        capped_post_recovery = min(net_loss_before, req.recovery_after_comp_inr)
        total_recovery = min(gross_loss_inr, effective_pre_recovery + capped_post_recovery)
        revised_net_loss = max(0, gross_loss_inr - total_recovery)
        revised_comp = min(round(0.85 * revised_net_loss), 25_000)
        revised_split = _split_contribution(revised_comp, req.is_cross_border)

        additional_to_customer = max(0, capped_post_recovery + revised_comp - initial_comp)
        clawback = {
            "recovery_after_comp_inr": capped_post_recovery,
            "revised_net_loss_inr": revised_net_loss,
            "revised_comp_payable_inr": revised_comp,
            "additional_to_customer_inr": additional_to_customer,
            "refund_to_rbi_inr": initial_split["rbi"] - revised_split["rbi"],
            "refund_to_sender_bank_inr": initial_split["sender_bank"] - revised_split["sender_bank"],
            "refund_to_beneficiary_bank_inr": initial_split["beneficiary_bank"] - revised_split["beneficiary_bank"],
        }

    now_iso = datetime.now(timezone.utc).isoformat()
    bundled_utrs = [
        {"txn_id": t.txn_id, "utr": t.utr, "amount_inr": t.amount_inr, "txn_date": t.txn_date.isoformat()}
        for t in req.incidents
    ]

    return {
        "disclaimer": (
            "Non-binding statutory estimate only. Liability classification, bona-fide review, and payout "
            "approval rest solely with the customer's bank under RBI Directions of June 24, 2026."
        ),
        "incident_bundle": {
            "utr_count": len(bundled_utrs),
            "aggregate_gross_loss_inr": gross_loss_inr,
            "earliest_txn_date": earliest_txn_date.isoformat(),
            "utrs": bundled_utrs,
        },
        "timestamps": {
            "earliest_txn_date": earliest_txn_date.isoformat(),
            "report_date": req.report_date.isoformat(),
            "evidence_pack_generated_utc": now_iso,
            "days_elapsed_from_earliest": days_elapsed,
            "within_5_calendar_days": within_5_days,
            "bank_resolution_sla_days": 60 if req.is_cross_border else 45,
        },
        "user_ownership_guard": {
            "advisory_warnings_user_owned": True,
            "advisory_warning_log_attached": req.user_consented_bank_share,
            "note": "Pakka advisory logs are never auto-pushed to sponsor banks without explicit user export consent.",
        },
        "separate_rail_statuses": {
            "rail_1_bank_complaint": {
                "status": "READY_TO_SUBMIT_TO_PSP_BANK",
                "psp_handle": req.psp_handle,
                "sakshya_receipt_hash": sakshya_receipt_hash,
                "small_value_scheme_eligible": small_value_eligible,
                "ineligibility_reasons": [
                    r
                    for r, cond in [
                        ("Missed 5-calendar-day reporting window from earliest debit", not within_5_days),
                        ("Transaction outside Jan 1 - Dec 31, 2027 1-year window", not in_scheme_year),
                        ("Companies/LLPs excluded from small-value scheme", not eligible_entity),
                        ("Aggregate gross loss exceeds Rs.50,000 small-value cap", not within_50k_cap),
                    ]
                    if cond
                ],
                "net_loss_before_comp_inr": net_loss_before,
                "estimated_small_value_comp_inr": initial_comp,
                "initial_contribution_split_inr": initial_split,
                "post_comp_recovery_apportionment": clawback,
            },
            "rail_2_ncrp_1930": {
                "status": "PREFILLED_FOR_1930_PORTAL",
                "bundled_utrs": [t.utr for t in req.incidents],
                "scam_category": req.scam_mo,
                "aggregate_amount_inr": gross_loss_inr,
                "helpline": "1930 / cybercrime.gov.in",
            },
            "rail_3_paytm_payment_protect_hdfc_ergo": {
                "status": "READY_FOR_INSURER_REVIEW" if req.has_payment_protect_hdfc_ergo else "NOT_ENROLLED",
                "insurer": "HDFC ERGO General Insurance (Paytm Payment Protect)",
                "separate_track_note": "Insurance claim is tracked independently of RBI bank liability and small-value compensation.",
            },
        },
    }
