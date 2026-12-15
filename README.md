# Paytm Pakka ("Pakka Karo, Phir Pay Karo")

**Internal Q1 2027 RFC Prototype (v4.0)**

![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?style=flat-square&logo=fastapi&logoColor=white)
![ONNX Runtime](https://img.shields.io/badge/ONNX%20Runtime-LightGBM%20Quantized-005CED?style=flat-square)
![React 18](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=002E6E)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Pytest 86 Adversarial Passed](https://img.shields.io/badge/Pytest-86%20Adversarial%20Passed-16A34A?style=flat-square&logo=pytest&logoColor=white)
![Ed25519 + SHA-256 WAL](https://img.shields.io/badge/Integrity-Ed25519%20%2B%20SHA--256%20WAL-0F172A?style=flat-square)
![Paytm Light #00BAF2](https://img.shields.io/badge/Theme-Paytm%20Light%20%2300BAF2-00BAF2?style=flat-square&logoColor=white)

Paytm Pakka is a fail-open, Tri-Modal Pre-PIN UPI trust layer, **NPCI OC-226A Biometric Fast-Lane (`<= Rs.10,000`) with RBI Dynamic Risk-Based Step-Up (`RBI/2025-26/79` Para 8)**, **Pakka Parivar Pre-PIN Family Co-Sign Gate**, and **5-calendar-day fraud-recovery copilot** designed to attach strictly inside Paytm's TPAP consumer UPI checkout, UPI AutoPay mandate registration, and dispute workflows. Grounded in RBI June 24, 2026 Directions (`RBI/2026-27/167`), RBI Nov 23, 2026 Draft Para 76FQ exclusions, NPCI Biometric UPI (`NPCI/UPI/OC-226A`), RBI Dec 10, 2026 RAAI (`RBI/2026-27/327`), BSA 2023 Section 63(4), and DPDP Rules 2025, it neutralizes the Jan 2027 silent-SMS cutoff, AutoPay trial traps, 2-hop loop mule rings, and live coercion scams without adding latency to 98%+ of legitimate payments.

> **Honest Runtime Boundary:** This repository is a **100% local, offline RFC prototype**. ML metrics and conformal thresholds are calibrated on a **synthetic 40,000-row UPI-style split** (`50% train / 25% calibration / 25% test`); there are **no live connections** to NPCI UPI switches (`valadd`), Paytm production APIs, partner banks, 1930 / NCRP, or HDFC ERGO. Ephemeral Ed25519 signing keys are generated in-memory unless `PAKKA_ED25519_PRIVATE_KEY_HEX` is set, and production threshold tuning requires a 14-day Shadow Mode rollout.

---

## Local Runtime & Verification Matrix

| Surface / Endpoint | Local URL | Purpose | Verification Source |
| :--- | :--- | :--- | :--- |
| Consumer & Risk Ops UI | `http://localhost:5173` | Authentic Paytm-light React + Tailwind v3 UI (`/?mode=family` for Family Guard) | `npm run build` (`tsc && vite build`) |
| FastAPI Prototype Server | `http://127.0.0.1:8000` | Unified server (serves compiled `frontend/dist` SPA in production + `v4_router` Tri-Modal Pre-PIN Hot Gate, Crime-NER, 2-hop Herd Immunity, Biometric Dispatch, ELA forensics, TreeSHAP, IPCW, Merkle WAL, PDF) | `pytest -v` (`86 passed`) |
| Interactive OpenAPI Docs | `http://127.0.0.1:8000/docs` | Swagger UI for all 56 REST endpoints (core + `v4_router`) | FastAPI OpenAPI schema |
| Health & Readiness Probe | `http://127.0.0.1:8000/api/v1/health` | Verifies ONNX load, live policy version, 50ms timeout config, and fail-open count | Frontend 10s health poller |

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

## End-to-End Execution Flow (v3.0 Tri-Modal & Dynamic Biometric Orchestration)

```text
User Taps Pay / Scans or Uploads QR / Opens AutoPay Mandate
  |
  +-> [STAGE 0: UPI 2.0 URI FORENSICS & TIER-0 HYGIENE (0 to 2 ms)]
  |     |-- UPI 2.0 Parser: inspects upi://pay & upi://mandate (mc, sign, orgid, am vs mam, mode=04)
  |     |     -> Flags unsigned merchant QR spoofs, brand-impersonation handles, hidden mandate caps
  |     |-- Dual Dedup: X-Idempotency-Key payload-hash replay (409 on mutation) + 60s semantic dedup
  |     +-- Prompt-Injection & Zero-PII Gate: strips zero-width/bidi chars, folds Cyrillic/Greek
  |           homoglyphs & leetspeak, flags Hinglish overrides, drops raw remarks/VPAs/phones
  |
  +-> Paytm App -> Sponsor PSP -> NPCI valadd (already in flight; 0 extra NPCI calls)
  |
  +-> [STAGE 1: TRI-MODAL SYNC ONNX HOT GATE (<15ms p95 in-process, ZERO LLM, fail-open at 50ms)]
  |     |-- Stream A (RAM-Only Coercion Biometrics): keystroke_flight_cv, paste_to_pay_ms,
  |     |     app_switch_count, amount_edit_count, screen_share_suspected -> coercion_stress_score
  |     |-- Stream B (ProtoCP + 2-Hop Loop-Tagging): 4D payee embedding vs 3 fraud prototypes +
  |     |     NetworkX cross-handle 2-hop cycle/loop detector (LOOP_HOP)
  |     |-- Stream C (ONNX + Conformal + Bank Policy): Quantized LightGBM s(x), LARC g(x,a)
  |     |     with Progressive IPCW cutoffs, exact <= Bank SMS Policy & AutoPay asymmetry check
  |     +-- Dynamic Auth Dispatcher (NPCI/UPI/OC-226A + RBI/2025-26/79 Para 8):
  |           * Low Risk & <=Rs.10,000 & Trusted Safe Location -> BIOMETRIC_FAST_LANE
  |           * Clean >Rs.10,000 or Non-Trusted Location       -> STANDARD_UPI_PIN
  |           * Any Risk / Coercion / Screen-Share / Untrusted -> STEP_UP_BIOMETRIC_REVOKED_PIN
  |           * Guardian Linked & Amount >= Threshold        -> OUT_OF_BAND_FAMILY_COSIGN
  |
  +-> [STAGE 2: ADAPTIVE PRE-PIN INTERVENTION (100% TPAP-LEGAL PRE-PIN UX)]
  |     |-- BIOMETRIC_FAST_LANE ---------> 1-Tap Fingerprint/Face ID (NPCI OC-226A, <=Rs.10k)
  |     |-- STANDARD_UPI_PIN ------------> Straight to 6-Digit NPCI UPI PIN Pad
  |     |-- SOFT_NUDGE (Essential MCC) --> Calm Blue Sheet + 1-Tap Emergency Override -> PIN
  |     +-- COGNITIVE_PAUSE_15S (<2%) ---> Blocks PIN & Revokes Biometric:
  |           * Exact C++ TreeSHAP (<0.5ms) + counterfactual logged for Risk Ops
  |           * Enum-only OutboundLLMPayload(extra="forbid") behind Circuit Breaker & Kill-Switch
  |           * Imperative Red alert + opt-in Hindi audio button (zero auto-play) + comprehension
  |           * Actions: Safe-Exit Pause | Pakka Parivar Guardian Co-Sign & Panic Switch | Mandate Revoke
  |
  +-> [STAGE 3: SETTLEMENT (ONLY IF USER AUTHENTICATES BIOMETRIC / 6-DIGIT PIN)]
  |     Enforces NPCI OC-226A Rs.10,000 cap on biometric checkouts, checks Bank SMS policy to Phone
  |     Inbox, and feeds settled <=Rs.500 new-payee debits into the 15-min silent-drain window
  |
  +-> [STAGE 4: ASYNC WARM PATH & AUDIT LEDGER (OFF HOT PATH via BackgroundTasks)]
  |     |-- SQLite WAL SHA-256 + Binary Merkle Tree (threading.Lock + BEGIN IMMEDIATE + busy_timeout=5000)
  |     +-- Dual Drift Monitor: 10-bin Training-Quantile PSI + streaming Page-Hinkley change-point
  |
  +-> [STAGE 5: POST-FRAUD 5-DAY MULTI-UTR TRI-RAIL RECOVERY (USER-INITIATED)]
        Select Passbook UTRs -> RBI June 24, 2026 calc (Illustrations 1-3, 5-day clock, Rs.50k cap)
        -> Ed25519 Signed Canonical JSON + ReportLab 2-page RBI Annex II(1) & BSA Sec 63(4) PDF
        -> 3 Separated Tracks: (1) Sponsor Bank | (2) 1930 NCRP | (3) HDFC ERGO Payment Protect
```

### Stage-by-Stage Backend Mechanics & Benchmark Isolation

1. **Stage 0 (`upi_forensics.py`, `resilience.py`, `engine.py`)**: `inspect_upi_uri()` parses `upi://pay` and `upi://mandate` parameters cleanly without an LLM; `IdempotentReplayCache` replays identical retries and rejects payload mutations on reused keys with HTTP `409`; `detect_prompt_injection()` folds confusables/zero-width chars before stripping raw remarks, VPAs, and phone numbers at Tier-0.
2. **Stage 1 (`engine.py`, `conformal_rc.py`, `main.py`)**: Evaluates `HotReloadBankPolicy` (`os.replace`, exact `<=`), pre-PIN AutoPay asymmetry rules, ProtoCP 4D behavioral similarity, quantized ONNX score `s(x)`, LARC monetary triage `g(x, a)` + Progressive IPCW adaptive thresholds, all wrapped inside a `50ms` `ThreadPoolExecutor` fail-open guard (`PRE_PIN_FAIL_OPEN_FALLBACK`).
3. **Stage 2 (`explainability.py`, `engine.py`, `main.py`)**: On flagged/elevated intents, `TreeShapExplainer` computes exact additive C++ TreeSHAP log-odds and a deterministic single-feature counterfactual, while `OutboundLLMPayload(extra="forbid")` + `assert_zero_pii_egress()` + `System2CircuitBreaker` + RAAI Kill-Switch enforce `<5ms` zero-PII vernacular rendering (`POST /api/v1/safe-exit`, `POST /api/v1/mandate/revoke`).
4. **Stage 3 & Stage 4 (`wallet_sim.py`, `ledger_chain.py`, `resilience.py`)**: Settled PIN payments via `POST /api/v1/wallet/execute-payment` enforce real bank SMS cutoffs into the Phone SMS Inbox and feed `<= Rs.500` new-payee debits into the 15-min rolling detector; off-hot-path `BackgroundTasks` update `SakshyaLedger` (`BEGIN IMMEDIATE` SQLite WAL SHA-256 chain), `mule_graph`, and dual drift monitoring (10-bin PSI + sequential `PageHinkleyDetector`).
5. **Stage 5 & Isolated Benchmark (`rbi_2027.py`, `main.py`)**: `POST /api/v1/claims/rbi-2027` bundles unique passbook UTRs within the `<= Rs.50,000` ceiling and 5-calendar-day clock, computes exact RBI June 24, 2026 Illustrations 1-3, signs with Ed25519 (`ensure_ascii=False`), and keeps warnings user-owned by default (`user_consented_bank_share=False`). Load testing on `POST /api/v1/ops/run-benchmark` uses `benchmark_mode=True` to bypass ledger, MRM, and velocity state, returning `isolation_proof` with `zero_state_pollution: true`.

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
| Batch ONNX Inference Avg Latency | `0.0029 ms` / txn | `< 15 ms` p95 end-to-end Hot Gate | `train_export_onnx.py` + `test_09` |
| 10-Bin Training-Quantile PSI Baseline | `0.0988` to `0.10185` per bin | Balanced `~0.10` across all 10 quantile bins | `train_export_onnx.py` + `test_15` |
| ONNX Numerical Parity vs. LightGBM | Exact match (`rtol=1e-4, atol=1e-5`) | Zero conversion drift | `train_export_onnx.py` |
| Adversarial Pytest Suite | `86 passed` | 86/86 green (`test_pakka.py` 56 + `test_v4_complete_suite.py` 22 + `test_v4_core_kit.py` 5 + `test_v4_api_routes.py` 3: Crime-NER redaction, Closed-Loop 2-hop Herd Immunity, Biometric Fast-Lane OC-226A, RBI Para 8 step-up, Pakka Parivar Panic Switch, RBI math, UPI & ELA forensics, TreeSHAP, LARC+IPCW, Page-Hinkley, Merkle O(log N), BSA PDF, DPDP, SPA isolation) | `pytest -v` |
| Frontend TypeScript + Vite Build | Exit code `0` | Zero TypeScript, Vite, or Tailwind v3 errors | `npm run build` |

---

## Strict Two-Surface Architecture

The frontend (`frontend/src/App.tsx`) enforces a clean role separation between end users and risk operators:

| Surface | Component | Responsibility & Boundaries |
| :--- | :--- | :--- |
| **Consumer & Business** | `frontend/src/components/ConsumerSurface.tsx` + `ForensicContradictionCard.tsx` + `BiometricStepUpSheet.tsx` + `FamilyGuardMode.tsx` + `coercionTelemetry.ts` + `PaytmBrandLogo.tsx` + `v4Api.ts` + `App.tsx` | Pixel-faithful `paytm.com` sticky navbar (`Paytm [red heart] UPI [saffron/green chevrons]`), live **`Paytm Pakka: ON/OFF`** Shield Toggle, `Senior Ease` toggle, **`Known Safe Locations (Home / Office)`** toggle, RAM-only `useCoercionTelemetry()` hook, **`<ForensicContradictionCard />`** (What They Showed You vs What UPI Code Actually Does + 2-hop Herd Immunity), **`<BiometricStepUpSheet />`** (`NPCI/UPI/OC-226A` `<= Rs.10,000` + RBI Para 8 step-up revocation), 6-digit NPCI PIN keypad -> `#00B976` green-tick `Paid Successfully`, `/?mode=family` **`<FamilyGuardMode />`** guardian console, zero-TTS / Web Audio accessibility chimes, `jsQR` + webcam QR scanner, Business `Din Pakka Karo` PIL ELA fake-screenshot detector, ReportLab 2-page RBI Annex II(1) + BSA Sec 63(4) PDF claim generator, collapsible Paytm footer, and discreet `Ctrl+Shift+S` Presenter Sandbox Drawer. Displays **zero** ML probabilities, TreeSHAP scores, PSI charts, or JSON internals. |
| **Risk Ops Console** | `frontend/src/components/RiskOpsConsole.tsx` + `HeteroMuleGraphSvg.tsx` + `merkleVerify.ts` | 7 internal governance tabs: (1) **Live TPAP Stream (SSE)** (`getLiveStreamUrlV4` with `auth_dispatch_method`), (2) **ONNX, TreeSHAP & Zero-PII** (Live 5-Stage Pipeline Trace Bar, Tri-Modal Fusion & Dynamic Auth Dispatch telemetry, `OutboundLLMPayload`, C++ TreeSHAP log-odds + counterfactual recourse, LARC monetary index, 50ms fail-open guard, RAAI Kill-Switch, 3-state circuit breaker), (3) **ProtoCP Mule Graph & URI Forensics** (`<HeteroMuleGraphSvg />` heterogeneous SVG ego-graph + `Crime-NER PII Redaction Diff` + UPI 2.0 URI inspector), (4) **Quantile PSI, IPCW & Benchmark** (10-bin PSI + Page-Hinkley sequential drift + 20-day Progressive IPCW vs Naive simulator + 500-req isolated benchmark), (5) **Red-Team & Wrapper Arena** (6-vector red-team matrix + LLM-wrapper failure arena + RAAI Model Card), (6) **Ed25519 & Merkle Audit** (`Upload Signed Pack JSON`, `Verify Offline`, `verifyMerkleProofOffline()` `O(log N)` verifier, `Tamper 1 Row`, `Reset Chain`), and (7) **Atomic Bank Policy** (maker-checker JSON hot reload). |

---

## Research Grounding (Zero LLM Wrapper Architecture)

1. **UPI 2.0 Deep-Link & QR Forensics (`backend/app/upi_forensics.py`)**: Deterministic NPCI UPI 2.0 URI parser (`upi://pay`, `upi://mandate`) flagging unsigned merchant QRs (`mc` / `mode=02` missing `sign` / `orgid`), brand-authority VPA mismatches, asymmetric `am`/`mam`/`amrule=MAX` mandate traps, and gallery-import (`mode=04`) refund lures.
2. **Adaptive Conformal Risk Control with Progressive IPCW & LARC (`backend/app/conformal_rc.py`)**: Implements risk-optimal LARC monetary triage `g(x, a) = s(x) * (min(a, A_cap) + c_dispute)` (from Nov 2026 Adaptive Conformal Risk Control under Concept Drift and Delayed Feedback) and Progressive IPCW (`w(delta) = 1 / G_hat(delta)`) with dead-time-stable integral steering (`eta * Delta_1 = 0.25 < pi/2`) across UPI's 0-to-5-day reporting lag.
3. **ProtoCP Temporal Ego-Graph Topology (`backend/app/engine.py`, `RiskOpsConsole.tsx`)**: Inspired by ProtoCP (ACM KDD 2026, arXiv:2608.15768); computes anonymized 4D behavioral embeddings (`burstiness`, `fast_cashout`, `value_asymmetry`, `collect_ratio`), cosine prototype similarities, stratified conformal cutoffs, and live offline SVG ego-graph visualization.
4. **Exact Local TreeSHAP & Counterfactual Recourse (`backend/app/explainability.py`)**: Executes compiled C++ LightGBM `pred_contrib=True` (`pakka_explainer.txt`) on elevated/flagged evaluations to emit additive log-odds feature attributions (`additivity_error < 1e-6`) plus deterministic single-feature counterfactual recourse.
5. **Streaming Page-Hinkley Sequential Drift (`backend/app/resilience.py`)**: Complements 10-bin batch PSI inside `MRMDriftMonitor` with an online Page-Hinkley change-point detector (`delta=0.015`, `threshold=2.5`) to catch sudden zero-day scam bursts prior to full batch accumulation.
6. **Screenshot ELA Forensics & ReportLab Statutory PDF (`backend/app/screenshot_forensics.py`, `backend/app/legal_trust.py`)**: Detects FakePay/edited merchant payment screenshots via PIL JPEG Q=90 Error Level Analysis (`ela_roi_ratio`) and EXIF/PNG editor metadata, and renders deterministic 2-page RBI Annex II(1) + Bharatiya Sakshya Adhiniyam (BSA) Section 63(4) PDF dossiers with embedded scannable verification QR codes.
7. **Binary SHA-256 Merkle Inclusion Proofs & DPDP Split (`backend/app/ledger_chain.py`, `backend/app/legal_trust.py`, `ed25519Verify.ts`)**: Maintains an incremental binary SHA-256 Merkle tree over `SakshyaLedger` (`NODE|left|right`) supporting browser-verified `O(log N)` inclusion proofs, paired with DPDP Rules 2025 Rule 3 itemized consents and Rule 14 optional erasure separate from statutory financial logs.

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

## Windows PowerShell Quick Start

```powershell
cd "paytm-pakka"
```

### Terminal 1: Setup Virtualenv, Train & Verify ONNX, Run 86 Tests, Start Backend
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

### Unified Production & Container Deployment (Single-Origin Port 8000)

- **Local Production Build & Launch (`run_production.ps1`)**: Compiles `frontend/dist`, verifies all `86` pytest cases, and launches FastAPI serving both the production React SPA and all `/api/*` endpoints on `http://127.0.0.1:8000`.
- **Docker / Docker Compose**: Multi-stage `Dockerfile` (`node:22-alpine` + `python:3.12-slim`) pre-compiles `frontend/dist` and ONNX/TreeSHAP artifacts; launch via `docker compose up --build`.
- **Render Blueprint (`render.yaml`)**: Pre-configured Docker web service with `/api/v1/health` readiness check.
- **Fresh-Clone Resilience**: `PakkaEngine.__init__` automatically invokes `scripts/train_export_onnx.py` if local `backend/models/` artifacts are absent, and `frontend/src/api.ts` supports optional split-origin `VITE_API_BASE_URL`.

---

## Complete 56-Endpoint API Reference (Core + `v4_router`)

| # | Method | Path | Purpose |
| :--- | :--- | :--- | :--- |
| 1 | `POST` | `/api/v1/evaluate` | Synchronous Tri-Modal Pre-PIN Hot Gate (Coercion + 2-hop Loop Graph + ONNX/TreeSHAP + LARC + `NPCI/UPI/OC-226A` & `RBI/2025-26/79` Para 8 Dynamic Auth Dispatch + 50ms fail-open guard) |
| 2 | `POST` | `/api/v1/vault/reserve-payment` | Prototype reversible settlement simulation (`<= Rs.10,000` OC-228 sandbox hold simulation) |
| 3 | `POST` | `/api/v1/vault/recall/{lease_id}` | Recalls sandbox hold returning 100% of held amount to Available Balance (`Rs.0` loss) |
| 4 | `POST` | `/api/v1/vault/release-now/{lease_id}` | Releases clean sandbox hold immediately to final UTR settlement & Bank SMS policy check |
| 5 | `POST` | `/api/v1/vault/simulate-mule-convergence/{lease_id}` | Injects mule-ring burst edges onto sandbox held payee VPA and triggers auto-abort |
| 6 | `GET` | `/api/v1/vault/holds` | Runs active sandbox hold tick and returns active/resolved leases |
| 7 | `POST` | `/api/v1/upi/inspect-uri` | Deterministic UPI 2.0 deep-link (`upi://pay`, `upi://mandate`) forensic inspector (unsigned QR, brand spoof, hidden mandate) |
| 8 | `GET` | `/api/v1/upi/sample-qr/{preset}` | Generates real scannable PNG QR codes (`safe_kirana`, `gallery_refund_spoof`, `hidden_autopay_mandate`, `paytm_login`) via ReportLab |
| 9 | `GET` | `/api/v1/merchant/sample-receipt/{kind}` | Generates genuine or ELA-forged FakePay sample UPI receipt PNGs for Din Pakka Karo testing |
| 10 | `POST` | `/api/v1/merchant/verify-screenshot` | Merchant Din Pakka Karo check combining passbook UTR verification with PIL Error Level Analysis (ELA) and EXIF inspection |
| 11 | `GET` | `/api/v1/wallet/state` | Returns stateful wallet balance, `reserved_lien_inr`, active holds, saved contacts, passbook, SMS inbox, and active mandates |
| 12 | `POST` | `/api/v1/wallet/execute-payment` | Validates `BIOMETRIC_ON_DEVICE` (`<= Rs.10,000` OC-226A cap) or 6-digit UPI PIN, settles debit/credit with 12-digit UTR, enforces bank SMS policy, and feeds 15-min rolling detector |
| 13 | `POST` | `/api/v1/wallet/simulate-silent-probes` | Executes 2 real Rs.499 new-payee debits into passbook and rolling detector (0 Bank SMS on Jan 2, 2027) so debit #3 triggers `SILENT_MICRO_DRAIN` |
| 14 | `POST` | `/api/v1/wallet/reset` | Resets demo wallet balance (Rs.62,450.00), reserved liens, active holds, passbook, SMS inbox, mandates, panic switch, and transient engine state |
| 15 | `POST` | `/api/v1/wallet/panic-switch/{enabled}` | Toggles client-side outbound emergency debit Stop-Switch while permitting incoming credits |
| 16 | `POST` | `/api/v1/wallet/trusted-contact` | Links a Pakka Parivar guardian enforcing distinct mobile validation and zero balance visibility |
| 17 | `GET` | `/api/v1/wallet/cosign/pending` | Polls pending Pakka Parivar co-sign request without exposing owner balance |
| 18 | `POST` | `/api/v1/wallet/cosign/request` | Creates a high-risk Pakka Parivar pre-PIN co-sign request |
| 19 | `POST` | `/api/v1/wallet/cosign/resolve` | Records guardian `APPROVE` or `REJECT` decision (with optional `trigger_panic_switch`) and blocks compromised checkouts |
| 20 | `POST` | `/api/v1/mandate/revoke` | Revokes asymmetric AutoPay mandate pre-debit, updates wallet mandates, and appends SHA-256 `payee_hash` receipt to SQLite WAL |
| 21 | `POST` | `/api/v1/safe-exit` | Records user-initiated Safe-Exit Pause in SQLite WAL (and optional `PROTECTED_ZERO_LOSS` passbook entry) without calling NPCI switch |
| 22 | `GET` | `/api/v1/policy` | Returns current hot-reloadable bank SMS cutoff rules and maker-checker audit log |
| 23 | `POST` | `/api/v1/policy/update` | Atomically updates bank SMS cutoff rule after two-person maker-checker validation |
| 24 | `POST` | `/api/v1/claims/rbi-2027` | Computes RBI June 24, 2026 multi-UTR Tri-Rail pack, appends SHA-256 ledger event, signs via Ed25519 |
| 25 | `POST` | `/api/v1/claims/verify-offline` | Server-side public-key verification helper for Ed25519 signed claim packs |
| 26 | `POST` | `/api/v1/claims/legal-dossier` | Returns structured RBI Annex II(1) + BSA Sec 63(4) legal dossier JSON with Merkle proof |
| 27 | `POST` | `/api/v1/claims/legal-dossier.pdf` | Renders downloadable 2-page ReportLab PDF dossier with embedded scannable verification QR |
| 28 | `GET` | `/api/v1/dpdp/consents` | Returns DPDP Rules 2025 Rule 3 itemized consent ledger and optional retention counts |
| 29 | `POST` | `/api/v1/dpdp/consents/update` | Updates granular non-mandatory DPDP consent toggles |
| 30 | `POST` | `/api/v1/dpdp/erase-optional` | Erases optional advisory logs under DPDP Rule 14 while preserving immutable statutory audit ledger |
| 31 | `POST` | `/api/v1/ops/run-benchmark` | Runs isolated concurrent throughput benchmark (`benchmark_mode=True`) and proves zero DB/MRM pollution |
| 32 | `GET` | `/api/v1/ops/mrm-drift-demo` | Computes 10-bin training-quantile PSI + Page-Hinkley sequential alert on 300 synthetic festival-shifted scores without mutating live MRM |
| 33 | `GET` | `/api/v1/ops/conformal-ipcw-sim` | Runs 20-day delayed-feedback comparison proving Progressive IPCW (`1/G_hat(delta)`) stabilizes budget overshoot vs Naive feedback |
| 34 | `GET` | `/api/v1/ops/graph-ego/{payee_vpa}` | Exports DPDP-anonymized NetworkX temporal ego-graph (`nodes`, `edges`, `behavioral_vector_4d`, ProtoCP similarities/thresholds) |
| 35 | `GET` | `/api/v1/ops/live-stream` | Server-Sent Events (SSE) stream publishing live sanitized Pre-PIN evaluation telemetry |
| 36 | `GET` | `/api/v1/ops/raai-model-card` | Exposes RBI RAAI December 2026 transparency, fairness parity, and human-handoff model card |
| 37 | `GET` | `/api/v1/ops/wrapper-arena` | Runs live head-to-head comparison showing standalone Pakka engines vs zero-tool LLM prompt wrapper failure modes |
| 38 | `GET` | `/api/v1/ops/public-key` | Exposes active Ed25519 `public_key_hex` for client-side offline pack verification |
| 39 | `POST` | `/api/v1/ops/kill-switch/{enabled}` | Toggles independent RAAI Kill-Switch (`true`/`false`) forcing `<5ms` deterministic template phrasing |
| 40 | `POST` | `/api/v1/ops/circuit-breaker/simulate-fault` | Records synthetic System-2 LLM fault to trip 3-state circuit breaker |
| 41 | `POST` | `/api/v1/ops/circuit-breaker/reset` | Resets System-2 circuit breaker back to `CLOSED` |
| 42 | `GET` | `/api/v1/ops/red-team-matrix` | Executes 6 adversarial scenarios (silent drain, AutoPay, gallery QR, collect refund, coercion, homoglyph injection) |
| 43 | `GET` | `/api/v1/ops/mrm-snapshot` | Returns calibration parity metrics and live rolling window MRM stats + Page-Hinkley + 10-bin PSI detail |
| 44 | `GET` | `/api/v1/ops/benchmark` | Returns full `crc_calibration.json` calibration summary loaded by `PakkaEngine` |
| 45 | `GET` | `/api/v1/health` | Health probe reporting `status`, `onnx_ready`, active `policy_version`, `hot_gate_timeout_ms`, and `fail_open_events_count` |
| 46 | `GET` | `/api/v1/audit/verify` | Walks entire `sakshya_events` SQLite WAL table to verify unbroken SHA-256 hash chain |
| 47 | `GET` | `/api/v1/audit/merkle-root` | Returns current binary SHA-256 Merkle root, leaf count, depth, and `latest_event_id` |
| 48 | `GET` | `/api/v1/audit/merkle-proof/{event_id}` | Returns `O(log N)` Merkle sibling inclusion proof for a specific `sakshya_events` row |
| 49 | `POST` | `/api/v1/audit/demo-tamper` | Mutates latest SQLite WAL row payload in place to demonstrate tamper detection |
| 50 | `POST` | `/api/v1/audit/reset-demo` | Clears `sakshya_events` inside `BEGIN IMMEDIATE` transaction for clean demo restarts |
| 51 | `POST` | `/api/v1/v4/evaluate-tri-modal` | `v4_router` Tri-Modal Pre-Auth Fusion + Crime-NER + 2-hop Herd Immunity + `auth_dispatch` (`BIOMETRIC_FAST_LANE` vs step-up) |
| 52 | `POST` | `/api/v1/v4/settle` | `v4_router` settlement validator enforcing `NPCI OC-226A` `<= Rs.10,000` biometric cap and Panic Switch block |
| 53 | `GET/POST` | `/api/v1/v4/ecosystem/{state,reset}` | Reads or resets `TPAPEcosystemStore`, `HeterogeneousMuleGraph`, `PageHinkleyDetector`, and `DPDPConsentStore` |
| 54 | `POST` | `/api/v1/forensics/analyze-artifact` | Analyzes uploaded QR PNG or `upi://` URI for visual contradictions (`CONTRADICTION_DETECTED`) and updates 2-hop Herd Immunity |
| 55 | `GET` | `/api/v1/upi/fixture/{fixture_name}` | Serves the 7 offline binary PNG QR/receipt fixtures in `backend/fixtures/` |
| 56 | `GET` | `/api/v1/ops/herd-immunity` | Reports active zero-PII perpetrator IOCs and 2-hop shielded mule VPAs |

---

## Submission Metadata & Governance Notice

| Field | Details |
|---|---|
| **Project** | Paytm Pakka (v4.0) - Tri-Modal Pre-PIN UPI Trust Layer, Forensic Herd Immunity & 5-Day Recovery Copilot |
| **Event & Track** | Paytm Build for India AI Hackathon (Gurugram Edition) - Theme 7: Cross-Cutting Plays |
| **Verification Baseline** | 86/86 adversarial pytest cases passing; TypeScript + Vite production build verified |

**Regulatory & Trademark Disclaimer:** This repository is an independent technical RFC prototype prepared for hackathon evaluation and is not an official product, endorsement, or production release of One97 Communications Limited (Paytm), NPCI, RBI, or HDFC ERGO. All statutory estimates follow RBI Directions of June 24, 2026 (effective January 1, 2027) as non-binding user documentation aids; references to RBI's November 23, 2026 draft safeguards note that rules are not yet final, and AI governance controls align voluntarily with RBI's December 2026 Model Risk Management and Responsible AI guidance. All third-party names and handles belong to their respective owners.
