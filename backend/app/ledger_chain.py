from __future__ import annotations

from contextlib import closing
import hashlib
import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path


class SakshyaLedger:
    def __init__(self, db_path: str | Path = "pakka_audit.db") -> None:
        self.db_path = str(db_path)
        self._write_lock = threading.Lock()
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=5.0, check_same_thread=False, isolation_level=None)
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA busy_timeout=5000;")
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._write_lock, closing(self._connect()) as conn:
            conn.execute("BEGIN IMMEDIATE;")
            try:
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS sakshya_events (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        created_utc TEXT NOT NULL,
                        event_type TEXT NOT NULL,
                        psp_handle TEXT NOT NULL,
                        payload_json TEXT NOT NULL,
                        prev_hash TEXT NOT NULL,
                        curr_hash TEXT NOT NULL
                    );
                    """
                )
                conn.execute("COMMIT;")
            except Exception:
                conn.execute("ROLLBACK;")
                raise

    @staticmethod
    def _compute_hash(prev_hash: str, created_utc: str, event_type: str, psp_handle: str, payload_json: str) -> str:
        raw = f"{prev_hash}|{created_utc}|{event_type}|{psp_handle}|{payload_json}".encode("utf-8")
        return hashlib.sha256(raw).hexdigest()

    def record_count(self) -> int:
        with closing(self._connect()) as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM sakshya_events").fetchone()
            return int(row["cnt"]) if row else 0

    def append_event(self, event_type: str, psp_handle: str, payload: dict) -> dict:
        created_utc = datetime.now(timezone.utc).isoformat()
        payload_json = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        with self._write_lock, closing(self._connect()) as conn:
            conn.execute("BEGIN IMMEDIATE;")
            try:
                row = conn.execute("SELECT curr_hash FROM sakshya_events ORDER BY id DESC LIMIT 1").fetchone()
                prev_hash = row["curr_hash"] if row else "GENESIS_PAYTM_PAKKA_2027"
                curr_hash = self._compute_hash(prev_hash, created_utc, event_type, psp_handle, payload_json)
                cur = conn.execute(
                    """
                    INSERT INTO sakshya_events (created_utc, event_type, psp_handle, payload_json, prev_hash, curr_hash)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (created_utc, event_type, psp_handle, payload_json, prev_hash, curr_hash),
                )
                row_id = cur.lastrowid
                conn.execute("COMMIT;")
                return {"id": row_id, "created_utc": created_utc, "curr_hash": curr_hash, "prev_hash": prev_hash}
            except Exception:
                conn.execute("ROLLBACK;")
                raise

    def verify_chain(self) -> dict:
        with closing(self._connect()) as conn:
            rows = conn.execute("SELECT * FROM sakshya_events ORDER BY id ASC").fetchall()
        expected_prev = "GENESIS_PAYTM_PAKKA_2027"
        for row in rows:
            if row["prev_hash"] != expected_prev:
                return {"valid": False, "status": "CHAIN_TAMPER_DETECTED", "broken_id": row["id"], "total_records": len(rows)}
            recomputed = self._compute_hash(
                row["prev_hash"], row["created_utc"], row["event_type"], row["psp_handle"], row["payload_json"]
            )
            if recomputed != row["curr_hash"]:
                return {"valid": False, "status": "CHAIN_TAMPER_DETECTED", "broken_id": row["id"], "total_records": len(rows)}
            expected_prev = row["curr_hash"]
        return {
            "valid": True,
            "status": "CHAIN_VERIFIED",
            "total_records": len(rows),
            "trust_boundary_note": "Local hash chain detects row edits without full DB rewrite; production anchors roots to external WORM storage.",
        }

    def simulate_tamper_latest(self) -> dict:
        with self._write_lock, closing(self._connect()) as conn:
            conn.execute("BEGIN IMMEDIATE;")
            try:
                row = conn.execute("SELECT id, payload_json FROM sakshya_events ORDER BY id DESC LIMIT 1").fetchone()
                if not row:
                    conn.execute("COMMIT;")
                    return {"tampered": False, "reason": "No records yet"}
                mutated = row["payload_json"] + " /* tampered */"
                conn.execute("UPDATE sakshya_events SET payload_json = ? WHERE id = ?", (mutated, row["id"]))
                conn.execute("COMMIT;")
                mutated_id = row["id"]
            except Exception:
                conn.execute("ROLLBACK;")
                raise
        return {"tampered": True, "mutated_id": mutated_id, "verification": self.verify_chain()}

    def reset_chain(self) -> dict:
        with self._write_lock, closing(self._connect()) as conn:
            conn.execute("BEGIN IMMEDIATE;")
            try:
                conn.execute("DELETE FROM sakshya_events;")
                conn.execute("COMMIT;")
            except Exception:
                conn.execute("ROLLBACK;")
                raise
        return {"reset": True, "verification": self.verify_chain()}

    @staticmethod
    def _hash_pair(left: str, right: str) -> str:
        return hashlib.sha256(f"NODE|{left}|{right}".encode("utf-8")).hexdigest()

    @classmethod
    def _build_merkle_levels(cls, leaves: list[str]) -> list[list[str]]:
        if not leaves:
            return [["GENESIS_EMPTY_MERKLE_ROOT"]]
        levels: list[list[str]] = [list(leaves)]
        curr = list(leaves)
        while len(curr) > 1:
            nxt: list[str] = []
            for i in range(0, len(curr), 2):
                left = curr[i]
                right = curr[i + 1] if (i + 1) < len(curr) else curr[i]
                nxt.append(cls._hash_pair(left, right))
            levels.append(nxt)
            curr = nxt
        return levels

    def get_merkle_root(self) -> dict:
        with closing(self._connect()) as conn:
            rows = conn.execute("SELECT id, curr_hash FROM sakshya_events ORDER BY id ASC").fetchall()
        leaves = [row["curr_hash"] for row in rows]
        levels = self._build_merkle_levels(leaves)
        return {
            "merkle_root": levels[-1][0],
            "leaf_count": len(leaves),
            "tree_depth": max(0, len(levels) - 1),
            "latest_event_id": int(rows[-1]["id"]) if rows else None,
        }

    def get_merkle_proof(self, event_id: int) -> dict:
        with closing(self._connect()) as conn:
            rows = conn.execute("SELECT id, curr_hash FROM sakshya_events ORDER BY id ASC").fetchall()
        idx_map = {int(row["id"]): idx for idx, row in enumerate(rows)}
        if event_id not in idx_map:
            return {"found": False, "event_id": event_id, "reason": "Event ID not found in ledger"}

        leaves = [row["curr_hash"] for row in rows]
        levels = self._build_merkle_levels(leaves)
        pos = idx_map[event_id]
        proof_path: list[dict[str, str]] = []

        for lvl in levels[:-1]:
            if pos % 2 == 0:
                sib_idx = pos + 1 if (pos + 1) < len(lvl) else pos
                proof_path.append({"position": "RIGHT", "hash": lvl[sib_idx]})
            else:
                sib_idx = pos - 1
                proof_path.append({"position": "LEFT", "hash": lvl[sib_idx]})
            pos //= 2

        return {
            "found": True,
            "event_id": event_id,
            "leaf_hash": leaves[idx_map[event_id]],
            "merkle_root": levels[-1][0],
            "leaf_count": len(leaves),
            "proof_path": proof_path,
        }

    @staticmethod
    def verify_merkle_proof(leaf_hash: str, proof_path: list[dict[str, str]], expected_root: str) -> dict:
        cur = leaf_hash
        for step in proof_path:
            pos = str(step.get("position", "")).upper()
            sib = str(step.get("hash", ""))
            if pos == "LEFT":
                cur = hashlib.sha256(f"NODE|{sib}|{cur}".encode("utf-8")).hexdigest()
            else:
                cur = hashlib.sha256(f"NODE|{cur}|{sib}".encode("utf-8")).hexdigest()
        return {
            "valid": cur == expected_root,
            "computed_root": cur,
            "expected_root": expected_root,
        }
