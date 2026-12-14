# Paytm Pakka ("Pakka Karo, Phir Pay Karo")

**Internal Q1 2027 RFC Prototype | Team Aliens (Shashank Tomar, Shashank Kumar)**

![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?style=flat-square&logo=fastapi&logoColor=white)
![ONNX Runtime](https://img.shields.io/badge/ONNX%20Runtime-LightGBM%20Quantized-005CED?style=flat-square)
![React 18](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=002E6E)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Pytest 18 Adversarial Passed](https://img.shields.io/badge/Pytest-18%20Adversarial%20Passed-16A34A?style=flat-square&logo=pytest&logoColor=white)
![Ed25519 + SHA-256 WAL](https://img.shields.io/badge/Integrity-Ed25519%20%2B%20SHA--256%20WAL-0F172A?style=flat-square)
![Paytm Light #00BAF2](https://img.shields.io/badge/Theme-Paytm%20Light%20%2300BAF2-00BAF2?style=flat-square&logoColor=white)

Paytm Pakka is a fail-open, three-stage pre-PIN UPI trust layer and 5-calendar-day fraud-recovery copilot designed to attach inside Paytm's consumer UPI checkout, UPI AutoPay mandate registration, and dispute workflows. It addresses the January 2027 small-value SMS cutoff (RBI June 24, 2026 Directions), deceptive AutoPay trial traps, live coercion scams, and multi-UTR 5-day claim bundling without adding latency to 98%+ of legitimate payments.

> **Honest Runtime Boundary:** This repository is a **100% local, offline RFC prototype**. ML metrics and conformal thresholds are calibrated on a **synthetic 40,000-row UPI-style split** (`50% train / 25% calibration / 25% test`); there are **no live connections** to NPCI UPI switches (`valadd`), Paytm production APIs, partner banks, 1930 / NCRP, or HDFC ERGO. Ephemeral Ed25519 signing keys are generated in-memory unless `PAKKA_ED25519_PRIVATE_KEY_HEX` is set, and production threshold tuning requires a 14-day Shadow Mode rollout.

---

## Local Runtime & Verification Matrix

| Surface / Endpoint | Local URL | Purpose | Verification Source |
| :--- | :--- | :--- | :--- |
| Consumer & Risk Ops UI | `http://localhost:5173` | Two-surface React + Tailwind v3 prototype UI | `npm run build` (`tsc && vite build`) |
| FastAPI Prototype Server | `http://127.0.0.1:8000` | Pre-PIN Hot Gate, RBI 2027 calculator, WAL ledger | `pytest -v` (`18 passed`) |
| Interactive OpenAPI Docs | `http://127.0.0.1:8000/docs` | Swagger UI for all 19 REST endpoints | FastAPI OpenAPI schema |
| Health & Readiness Probe | `http://127.0.0.1:8000/api/v1/health` | Verifies ONNX session load and live policy version | Frontend 10s health poller |

---

## Architecture Diagrams

### 1. End-to-End 3-Stage Fail-Open Pipeline

```mermaid
flowchart LR
    U["User Pre-PIN Checkout Intent"] --> D1["Dual Dedupe Gate<br/>X-Idempotency-Key + 60s Semantic Cache"]
    D1 --> S0["Tier-0 Confusable Sanitizer<br/>detect_prompt_injection + Strip Raw Text"]
    S0 --> P1["Hot-Reload Bank SMS Policy<br/>HDFC / ICICI / Canara Date + Channel Cutoff"]
    P1 --> M1["ONNX LightGBM + Cohort CRC<br/>Metro vs Tier-3 Thresholds + AutoPay Guard"]
    M1 -->|"Flagged <= 1.8% Legit"| G2["Stage 2: Template-First Hinglish Guidance<br/>Kill-Switch + 3-State Breaker + Safe-Exit"]
    M1 -->|"Unflagged >= 98% Legit"| FL["FAST_LANE (Zero Friction)"]
    G2 --> R3["Stage 3: 5-Day Multi-UTR Tri-Rail Pack<br/>Ed25519 Signed + SQLite WAL SHA-256 Ledger"]
    FL --> BG["Async BackgroundTasks<br/>SQLite WAL Append + NetworkX Warm Graph"]
```

### 2. Tiered Risk Routing & Anti-Habituation State Diagram

```mermaid
stateDiagram-v2
    [*] --> SyncHotGate: Pre-PIN Intent (<15ms Budget)
    SyncHotGate --> FAST_LANE: Score < Threshold & No Rule Hit
    SyncHotGate --> SOFT_NUDGE: Verified Essential MCC & No Trap
    SOFT_NUDGE --> FAST_LANE: 1-Tap Emergency Override
    SyncHotGate --> COGNITIVE_PAUSE_15S: Score >= Threshold or Rule / Injection Hit
    COGNITIVE_PAUSE_15S --> SAFE_EXIT_PAUSE: User Chooses Safe-Exit or Wrong Comprehension Answer
    COGNITIVE_PAUSE_15S --> HUMAN_ESCALATION: Talk to a Human Handoff
    COGNITIVE_PAUSE_15S --> TEMPLATE_FALLBACK: Kill-Switch Active or Circuit Breaker OPEN (<5ms)
    SAFE_EXIT_PAUSE --> [*]: Local PIN Entry Halted (Zero NPCI Switch Call)
```

### 3. Cryptographic Integrity & Zero-PII Boundary

```mermaid
flowchart LR
    RAW["Raw Payment Intent<br/>(VPA, Remark, Phone)"] --> SAN["Tier-0 Sanitizer<br/>NFKC + Cyrillic/Greek/Leet Fold"]
    SAN -->|"Strips VPAs, Phones, Remarks"| ENUM["OutboundLLMPayload (extra='forbid')<br/>Whitelisted ReasonCodes + Amount Band Only"]
    ENUM --> GATE["assert_zero_pii_egress()<br/>Multi-Pattern PII Regex Gate"]
    GATE --> S2["System 2 Phrasing / Templates"]
    CLAIM["ClaimInput Multi-UTR Bundle"] --> CALC["RBI June 24, 2026 Deterministic Calc<br/><= Rs.50,000 Cap + 5-Day Clock"]
    CALC --> WAL["SakshyaLedger (SQLite WAL)<br/>threading.Lock + BEGIN IMMEDIATE SHA-256 Chain"]
    WAL --> ED["sign_evidence_pack()<br/>Canonical JSON (ensure_ascii=False) + Ed25519"]
    ED --> VER["Browser Offline Verifier<br/>Web Crypto API + @noble/ed25519 (Public Key Only)"]
```

---

## Verified Synthetic Calibration & Adversarial Test Results

All model metrics below were produced by running `python scripts\train_export_onnx.py` on the synthetic 40,000-row dataset (`50% train / 25% cal / 25% test` with hard-negative/stealth-positive class overlap) and verified via `.\.venv\Scripts\pytest.exe -v`.

| Metric / Check | Observed Value | Target / Invariant | Verification Method |
| :--- | :--- | :--- | :--- |
| ROC-AUC (Synthetic Test Split) | `0.9432` | Realistic `0.93 - 0.98` | `train_export_onnx.py` |
| PR-AUC (Synthetic Test Split) | `0.8731` | High-precision minority class detection | `train_export_onnx.py` |
| Scam Recall (at Calibrated Thresholds) | `87.11%` (`0.8711`) | Realistic `78% - 94%` | `train_export_onnx.py` |
| Overall Legitimate Flagging Rate | `1.38%` (`0.0138`) | `< 1.80%` guardrail (`alpha = 0.0135`) | `train_export_onnx.py` + `test_15` |
| Metro vs. Tier-3 Flagging Rates | `1.20%` vs. `1.56%` | Cohort-stratified parity | `train_export_onnx.py` + `test_15` |
| Fairness Parity Gap (`|metro - tier3|`) | `0.36%` (`0.0036`) | `< 0.50%` (`< 0.005`) | `train_export_onnx.py` + `test_15` |
| Batch ONNX Inference Avg Latency | `0.0015 ms` / txn | `< 15 ms` p95 end-to-end Hot Gate | `train_export_onnx.py` + `test_09` |
| 10-Bin Training-Quantile PSI Baseline | `0.0988` to `0.10185` per bin | Balanced `~0.10` across all 10 quantile bins | `train_export_onnx.py` + `test_15` |
| ONNX Numerical Parity vs. LightGBM | Exact match (`rtol=1e-4, atol=1e-5`) | Zero conversion drift | `train_export_onnx.py` |
| Adversarial Pytest Suite | `18 passed, 1 warning in 4.07s` | 18/18 green (RBI math, WAL, Ed25519, RAAI, PSI) | `pytest -v` (`test_01` - `test_18`) |
| Frontend TypeScript + Vite Build | Exit code `0` | Zero TypeScript, Vite, or Tailwind v3 errors | `npm run build` |

---

## Strict Two-Surface Architecture

The frontend (`frontend/src/App.tsx`) enforces a clean role separation between end users and risk operators:

| Surface | Component | Responsibility & Boundaries |
| :--- | :--- | :--- |
| **Consumer / Merchant** | `frontend/src/components/ConsumerSurface.tsx` | Checkout simulator (`@pthdfc` TPAP), Jan 1 vs. Jan 7 date simulation (`2026-12-19`, `2027-01-02`, `2027-01-07`), Silent-Drain & AutoPay dark-pattern simulation, Hospital Calm Blue emergency override, Safe-Exit Pause cool-off (`POST /api/v1/safe-exit`), 24x7 Human Escalation modal, Web Audio + Hindi voice alerts, and 5-Day Multi-UTR Tri-Rail Recovery Pack builder. Displays **zero** ML probabilities, PSI charts, or JSON internals. |
| **Risk Ops Console** | `frontend/src/components/RiskOpsConsole.tsx` | 5 internal governance tabs: (1) **Zero-PII Egress & Kill-Switch** (inspect `OutboundLLMPayload`, toggle RAAI Kill-Switch, trip/reset 3-state circuit breaker), (2) **MRM Fairness & 500-Req Benchmark** (Metro vs. Tier-3 parity, 10-bin PSI drift simulator, isolated 500-request concurrency benchmark), (3) **6-Vector Red-Team Matrix**, (4) **Maker-Checker Policy Hot Reload** (two-person distinct `proposer_id` / `approver_id` atomic JSON swap), and (5) **Ed25519 Offline Verifier & SQLite WAL Audit** (`Verify Offline`, `Tamper 1 Row`, `Reset Chain`). |

---

## Cryptographic & Zero-PII Contracts

1. **Tier-0 Prompt Injection & Homoglyph Sanitizer (`backend/app/engine.py`)**:
   - `detect_prompt_injection()` applies `unicodedata.normalize("NFKC", ...)`, strips invisible/zero-width/bidi characters (`INVISIBLE_CHARS_RE`), maps Cyrillic/Greek confusables and leetspeak via `CONFUSABLE_MAP`, collapses spacing, and checks English + Hinglish override skeletons (`ignore`, `bhooljao`, `pichlenirdesh`, `safedikhao`, etc.).
   - All raw `remark`, VPA, and phone fields are structurally dropped at Tier-0 and never enter System 2.
2. **Closed Outbound LLM Schema (`OutboundLLMPayload`)**:
   - Configured with `ConfigDict(extra="forbid")`; permits only whitelisted `ReasonCode` enums, `amount_band` (`SUB_500`, `MID_500_TO_15K`, `HIGH_OVER_15K`), and `lang` (`hi-IN`, `en-IN`), verified at runtime by `assert_zero_pii_egress()` against multi-pattern phone, Aadhaar, PAN, VPA, and `upi://` regexes.
3. **Asymmetric Ed25519 Claim Packs (`backend/app/resilience.py`, `frontend/src/lib/ed25519Verify.ts`)**:
   - Signed on the backend using canonical JSON (`sort_keys=True, separators=(",", ":"), ensure_ascii=False`) so UTF-8 byte output matches browser `JSON.stringify(canonicalize(obj))` byte-for-byte.
   - Verified 100% offline in the browser via native `window.crypto.subtle` (`Ed25519`) with `@noble/ed25519` fallback using **only** `public_key_hex` (zero symmetric HMAC secrets shipped client-side).
4. **Thread-Safe SQLite WAL SHA-256 Hash Chain (`backend/app/ledger_chain.py`)**:
   - `SakshyaLedger` serializes all mutations under `threading.Lock()` + `contextlib.closing()` + `PRAGMA busy_timeout=5000;` + `BEGIN IMMEDIATE;` transactions, with checkout audit inserts offloaded to `FastAPI` `BackgroundTasks`.
   - Each event chains `prev_hash|created_utc|event_type|psp_handle|payload_json` into SHA-256 (`curr_hash`), detectable via `GET /api/v1/audit/verify`.

---

## Prototype-to-Paytm Production Swap Contract

| Capability | Local RFC Prototype Implementation | Paytm Production Integration Target |
| :--- | :--- | :--- |
| Pre-PIN Attach Hook | `POST /api/v1/evaluate` on checkout click | Hooked post-NPCI `valadd` response prior to NPCI Common Library PIN pad (zero extra `valadd` calls) |
| Behavioural & Focus Signals | Browser `visibilitychange` focus blur count + session fields | Android `onWindowFocusChanged` + Play Integrity `appAccessRiskVerdict` (zero call audio, zero persisted keystrokes) |
| Temporal Mule Graph | Asynchronous `NetworkX` in-process fan-in/fan-out warmup | Streaming Flink / Redis + Graph store updated off the hot checkout path |
| Bank SMS Policy Store | Atomic local JSON swap (`os.replace`) in `HotReloadBankPolicy` | Config service / etcd backed by internal IAM two-person maker-checker approval workflow |
| Tamper-Evident Audit | Local SQLite WAL SHA-256 hash chain (`SakshyaLedger`) | Append-only WORM object storage (S3 Object Lock / immutable audit pipeline) |
| Recovery & Claim Rails | Deterministic `compute_tri_rail_claim()` JSON + Ed25519 signature | Direct API integrations to Sponsor PSP dispute queue (`@pthdfc`/`@ptsbi`), `1930`/NCRP portal, and HDFC ERGO Payment Protect |

---

## 2.5-Minute Demo Walkthrough

1. **0:00 - 0:30 | Healthy Fast Lane vs. Jan 2027 Silent-SMS Blindspot**: On **Consumer / Merchant**, confirm the backend online banner (`GET /api/v1/health`). With date set to `Jan 2 (HDFC/Canara Off)`, run a normal low-risk kirana payment (`FAST_LANE`), then click the 3x `Rs.499` silent-drain burst preset to show `HDFC UPI debit SMS silent for <= Rs.500` catching clustered micro-drains before PIN entry.
2. **0:30 - 1:00 | AutoPay Trap, Hospital Override & Safe-Exit**: Trigger an AutoPay trap (`Rs.1 -> Rs.499/mo`) and test the 2-option active comprehension check. Switch to a verified essential hospital MCC to demonstrate **Calm Blue** salience with `1-Tap Emergency Override`, then test **Safe-Exit Pause** and **Talk to a Human** escalation.
3. **1:00 - 1:35 | 5-Day Multi-UTR RBI Tri-Rail Claim Pack**: Open the **5-Day Recovery** tab, bundle multiple UTRs within the `<= Rs.50,000` gross-loss ceiling, and generate an Ed25519-signed claim pack showing separate tracks for Sponsor PSP Bank, `1930`/NCRP, and HDFC ERGO Payment Protect plus exact RBI 65/10/10 math and non-binding disclaimer.
4. **1:35 - 2:10 | Risk Ops Console: Zero-PII, Kill-Switch & Benchmark Isolation**: Switch to **Risk Ops Console**. Show enum-only `OutboundLLMPayload` (zero VPA/phone/remark), toggle the RAAI **Kill-Switch** (`<5ms` deterministic fallback), trigger **Festival PSI Drift** (`10-bin quantile PSI`), and run the **500-Req Isolated Benchmark** (`zero_state_pollution: true`).
5. **2:10 - 2:30 | Offline Ed25519 Verification & SQLite WAL Tamper Recovery**: Open **Crypto & Audit**, verify the generated pack 100% offline in browser Web Crypto, click **Tamper 1 Row** to trigger `CHAIN_TAMPER_DETECTED`, and click **Reset Chain** to restore a clean `CHAIN_VERIFIED` ledger.

---

## Windows PowerShell Quick Start

```powershell
git clone https://github.com/shashankkumar8/paytm-pakka.git
cd paytm-pakka
```

### Terminal 1: Setup Virtualenv, Train & Verify ONNX, Run 18 Tests, Start Backend
```powershell
.\run_backend.ps1
```
*(Starts Uvicorn on `http://127.0.0.1:8000` with `--reload --reload-dir app` so atomic writes to `backend/models/bank_sms_policy.json` never restart the server or rotate the ephemeral Ed25519 key mid-demo.)*

### Terminal 2: Install Node Dependencies & Start Local UI
```powershell
.\run_frontend.ps1
```
*(Opens Vite dev server on `http://localhost:5173`.)*

### Optional Terminal 3: Standalone 500-Request Stress Benchmark
```powershell
cd backend
.\.venv\Scripts\Activate.ps1
python scripts\stress_benchmark.py
```

---

## Complete 19-Endpoint API Reference

| # | Method | Path | Purpose |
| :--- | :--- | :--- | :--- |
| 1 | `POST` | `/api/v1/evaluate` | Synchronous Pre-PIN Hot Gate (dedupe, Tier-0 sanitizer, SMS policy, ONNX + CRC, async ledger/graph tasks) |
| 2 | `POST` | `/api/v1/safe-exit` | Records user-initiated Safe-Exit Pause in SQLite WAL without calling NPCI switch |
| 3 | `GET` | `/api/v1/policy` | Returns current hot-reloadable bank SMS cutoff rules and maker-checker audit log |
| 4 | `POST` | `/api/v1/policy/update` | Atomically updates bank SMS cutoff rule after two-person maker-checker validation |
| 5 | `POST` | `/api/v1/claims/rbi-2027` | Computes RBI June 24, 2026 multi-UTR Tri-Rail pack, appends SHA-256 ledger event, signs via Ed25519 |
| 6 | `POST` | `/api/v1/claims/verify-offline` | Server-side public-key verification helper for Ed25519 signed claim packs |
| 7 | `POST` | `/api/v1/ops/run-benchmark` | Runs isolated concurrent throughput benchmark (`benchmark_mode=True`) and proves zero DB/MRM pollution |
| 8 | `GET` | `/api/v1/ops/mrm-drift-demo` | Computes 10-bin training-quantile PSI on 300 synthetic festival-shifted scores without mutating live MRM |
| 9 | `GET` | `/api/v1/ops/public-key` | Exposes active Ed25519 `public_key_hex` for client-side offline pack verification |
| 10 | `POST` | `/api/v1/ops/kill-switch/{enabled}` | Toggles independent RAAI Kill-Switch (`true`/`false`) forcing `<5ms` deterministic template phrasing |
| 11 | `POST` | `/api/v1/ops/circuit-breaker/simulate-fault` | Records synthetic System-2 LLM fault to trip 3-state circuit breaker |
| 12 | `POST` | `/api/v1/ops/circuit-breaker/reset` | Resets System-2 circuit breaker back to `CLOSED` |
| 13 | `GET` | `/api/v1/ops/red-team-matrix` | Executes 6 adversarial scenarios (silent drain, AutoPay, gallery QR, collect refund, coercion, homoglyph injection) |
| 14 | `GET` | `/api/v1/ops/mrm-snapshot` | Returns calibration parity metrics and live rolling window MRM stats + 10-bin PSI detail |
| 15 | `GET` | `/api/v1/health` | Health probe reporting `status`, `onnx_ready`, and active `policy_version` |
| 16 | `GET` | `/api/v1/audit/verify` | Walks entire `sakshya_events` SQLite WAL table to verify unbroken SHA-256 hash chain |
| 17 | `POST` | `/api/v1/audit/demo-tamper` | Mutates latest SQLite WAL row payload in place to demonstrate tamper detection |
| 18 | `POST` | `/api/v1/audit/reset-demo` | Clears `sakshya_events` inside `BEGIN IMMEDIATE` transaction for clean demo restarts |
| 19 | `GET` | `/api/v1/ops/benchmark` | Returns full `crc_calibration.json` calibration summary loaded by `PakkaEngine` |
