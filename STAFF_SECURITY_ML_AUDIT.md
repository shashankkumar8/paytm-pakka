# Staff Python/ML & Security Engineer Audit Report (Paytm Pakka Backend)

## 1. Summary of 8 Silent Bugs Found & Neutralized

| # | Audit Vector | Silent Failure Mode Found in Prior Draft | Production Invariant Applied | Verification Status |
| --- | --- | --- | --- | --- |
| **1** | **Date-Boundary Off-by-One & Channel Scope** | `is_sms_silent()` previously ignored `direction` (`DEBIT` vs. `CREDIT`) and `channel` (`UPI` vs. `CARD_IMPS`), breaking Canara Bank's asymmetric cutoff (debit `<= ₹200` vs. credit `<= ₹500`) and HDFC's UPI-only scope, while relying on brittle `500.01` float hacks. | Explicit `effective_date`, `channels`, `silent_debit_up_to_inr`, and `silent_credit_up_to_inr` fields evaluated with `sim_date >= eff` and `amount_inr <= limit`. Tested at exact Dec 31 / Jan 1 / Jan 6 / Jan 7 boundaries. | `test_04_bank_sms_date_channel_direction_boundaries` (PASSED) |
| **2** | **Multi-UTR Aggregation & Duplicate / Future-Date Traps** | `ClaimInput` accepted duplicate UTRs (allowing double-counted losses to falsely breach the `₹50,000` gross-loss cap) and allowed `report_date < latest_txn_date`. | Pydantic `@model_validator` rejects duplicate UTRs (case-insensitive) and future-dated incidents, anchors the 5-calendar-day clock to `min(txn_date)`, enforces exact `<= ₹50,000` eligibility cliff, and verifies RBI June 24, 2026 Illustrations 1–3 to the rupee. | `test_01`–`test_03`, `test_05` (PASSED) |
| **3** | **AutoPay Mandate Asymmetry Edge Cases** | A fixed `>= 5.0x` and `>= ₹250` threshold missed `₹100 -> ₹499/mo` (`4.99x`), `₹1 -> ₹149/mo` (`< ₹250`), and unspecified zero caps (`mandate_max_amount_inr == 0`). | `_is_autopay_asymmetric()` flags missing/zero caps on new-payee mandates, micro-trials (`amount_inr <= 10` and `mandate_max_amount_inr >= 100`), and `>= 4.0x` jumps with `mandate_max_amount_inr >= 200`. | `test_06_autopay_asymmetry_edge_cases` (PASSED) |
| **4** | **Unicode Homoglyph & Hinglish Prompt-Injection Bypasses** | Plain `unicodedata.normalize("NFKC", text)` does not fold Cyrillic/Greek confusables (e.g., Cyrillic `і`/`о`/`а`), zero-width joiners (`\u200b`), leetspeak (`1gn0r3`), or spaced obfuscation (`i g n o r e`). | Added `detect_prompt_injection()`: strips invisible/bidi chars, applies NFKC + Cyrillic/Greek/leetspeak confusable mapping, collapses non-alpha spacing, matches English + Hinglish override skeletons, and drops all raw remarks at Tier-0. | `test_07_homoglyph_zero_width_and_hinglish_injection` (PASSED) |
| **5** | **Zero-PII Enforcement on Outbound LLM Payloads** | Untyped dicts with a narrow regex missed formatted `+91` phones, spaced Aadhaar, PAN numbers, and `upi://` URIs. | Enforced closed Pydantic schema `OutboundLLMPayload(extra="forbid")` accepting strictly whitelisted enum codes, amount bands, and locales, gated by `assert_zero_pii_egress()` multi-pattern PII assertion. | `test_08_zero_pii_outbound_llm_contract` (PASSED) |
| **6** | **SQLite WAL Concurrency & Windows Handle Leak** | `with sqlite3.connect(...)` with `isolation_level=None` does not close connections on context exit, leaking file handles and risking `database is locked` or forked hash chains under burst writes on Windows. | Serialized writes behind `threading.Lock()` + `contextlib.closing()` + `PRAGMA busy_timeout=5000;` + `BEGIN IMMEDIATE;` transactions; moved ledger appends off the checkout thread into FastAPI `BackgroundTasks`. | `test_12_sqlite_wal_concurrency_and_tamper_detection` (PASSED) |
| **7** | **ONNX Conversion & Numerical Parity** | `onnxmltools.convert_lightgbm` requires `zipmap=False` as a direct argument (not `options={...}`) and `skl2onnx>=1.19.1`. | Fixed conversion call (`target_opset=15, zipmap=False`), added `onnx.checker.check_model`, and enforced `np.testing.assert_allclose` numerical equivalence against LightGBM probabilities. | `scripts/train_export_onnx.py` (PASSED) |
| **8** | **Benchmark Pollution, Missing PSI Math & Ed25519 Byte Parity** | Load tests polluted live audit/MRM counters; PSI was unimplemented; Python `json.dumps` (`ensure_ascii=True`) diverged from JS `JSON.stringify` on non-ASCII characters. | Added `benchmark_mode=True` isolation, exact 10-bin PSI math in `MRMDriftMonitor`, and `ensure_ascii=False` canonical JSON signing matching browser `@noble/ed25519` verification byte-for-byte. | `test_13`, `test_15`, cross-verify script (PASSED) |
| **9** | **Fail-Open Sidecar Guard (50ms Timeout) & Pre-Debit Mandate Revoke** | Uncaught runtime exceptions or stalls `>50ms` in `engine.evaluate()` would block checkout; AutoPay skip CTA needed a dedicated pre-debit revocation audit receipt without logging raw payee VPAs. | Wrapped `engine.evaluate()` in `/api/v1/evaluate` in a bounded `ThreadPoolExecutor` (`50ms` hard fail-open timeout + exception fallback returning `FAST_LANE`, `fail_open_events_count` & `hot_gate_timeout_ms` in `/api/v1/health`), preserved HTTP `409` idempotency conflicts, and added `POST /api/v1/mandate/revoke` logging SHA-256 `payee_hash` to `SakshyaLedger`. Expanded verification to **28 adversarial tests**. | `test_19`–`test_28` (28/28 PASSED) |

---

## 2. Execution Instructions (Windows PowerShell)

### Option A: One-Command Launchers
Terminal 1 (Backend):
```powershell
.\run_backend.ps1
```
Terminal 2 (Frontend):
```powershell
.\run_frontend.ps1
```

### Option B: Manual Step-by-Step
Terminal 1 (Backend):
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python scripts\train_export_onnx.py
pytest -v
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload --reload-dir app
```
Terminal 2 (Functional Load Test — 500 Requests, Concurrency 25, Isolated):
```powershell
cd backend
.\.venv\Scripts\Activate.ps1
python scripts\stress_benchmark.py
```
Terminal 3 (Frontend):
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`.
