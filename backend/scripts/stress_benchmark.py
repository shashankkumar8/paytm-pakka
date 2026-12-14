from __future__ import annotations

import asyncio
import json
import random
import time
from pathlib import Path

import httpx

BASE_URL = "http://127.0.0.1:8000"
OUT_PATH = Path(__file__).resolve().parent.parent / "models" / "latency_benchmark.json"


def _pct(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int(p * (len(sorted_vals) - 1))))
    return round(sorted_vals[idx], 2)


async def run_load_test(total_requests: int = 500, concurrency: int = 25) -> dict:
    sem = asyncio.Semaphore(concurrency)
    http_latencies: list[float] = []
    engine_latencies: list[float] = []
    errors = 0

    async with httpx.AsyncClient(base_url=BASE_URL, timeout=10.0) as client:
        # Warm up 5 requests to prime ONNX runtime threadpool & connection pool
        for w in range(5):
            await client.post(
                "/api/v1/evaluate",
                json={
                    "idempotency_key": f"warmup-{w}",
                    "sender_id": "u_warmup",
                    "payee_vpa": "warmup@okhdfcbank",
                    "amount_inr": 250,
                    "is_new_payee": False,
                    "benchmark_mode": True,
                },
            )

        async def fire_one(i: int) -> None:
            nonlocal errors
            payload = {
                "idempotency_key": f"load-{int(time.time())}-{i}",
                "sender_id": f"u_load_{i % 100}",
                "payee_vpa": f"merchant_{i % 250}@okhdfcbank",
                "amount_inr": random.choice([150, 350, 490, 1200, 4500]),
                "bank_code": random.choice(["HDFC", "ICICI", "CANARA", "SBI"]),
                "user_segment": random.choice(["metro", "tier3"]),
                "is_new_payee": random.random() < 0.14,
                "sim_date": "2027-01-02",
                "benchmark_mode": True,
            }
            async with sem:
                t0 = time.perf_counter()
                try:
                    r = await client.post("/api/v1/evaluate", json=payload)
                    elapsed_ms = (time.perf_counter() - t0) * 1000.0
                    if r.status_code != 200:
                        errors += 1
                    else:
                        http_latencies.append(elapsed_ms)
                        verdict = r.json().get("pakka_verdict") or {}
                        if "in_process_latency_ms" in verdict:
                            engine_latencies.append(float(verdict["in_process_latency_ms"]))
                except Exception:
                    errors += 1

        t_start = time.perf_counter()
        await asyncio.gather(*(fire_one(i) for i in range(total_requests)))
        wall_sec = time.perf_counter() - t_start

    http_latencies.sort()
    engine_latencies.sort()

    report = {
        "benchmark_note": "Functional local laptop load test (500 requests at concurrency 25, isolated benchmark_mode=True).",
        "total_requests": total_requests,
        "concurrency": concurrency,
        "errors": errors,
        "wall_time_sec": round(wall_sec, 2),
        "throughput_rps": round(len(http_latencies) / max(wall_sec, 0.001), 1),
        "in_process_engine_ms": {
            "p50": _pct(engine_latencies, 0.50),
            "p95": _pct(engine_latencies, 0.95),
            "p99": _pct(engine_latencies, 0.99),
        },
        "end_to_end_http_ms": {
            "p50": _pct(http_latencies, 0.50),
            "p95": _pct(http_latencies, 0.95),
            "p99": _pct(http_latencies, 0.99),
        },
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


if __name__ == "__main__":
    result = asyncio.run(run_load_test(total_requests=500, concurrency=25))
    print(json.dumps(result, indent=2))
