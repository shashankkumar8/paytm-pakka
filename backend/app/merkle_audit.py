"""
Binary SHA-256 Merkle Tree for O(log N) Offline Browser Web Crypto Audit Verification.
Compatible with native browser crypto.subtle.digest("SHA-256", utf8("NODE|" + left + "|" + right)).
"""
from __future__ import annotations

import hashlib
from typing import Any


def _hash_pair(left: str, right: str) -> str:
    return hashlib.sha256(f"NODE|{left}|{right}".encode("utf-8")).hexdigest()


def build_merkle_tree(leaves: list[str]) -> list[list[str]]:
    if not leaves:
        empty_root = hashlib.sha256(b"EMPTY_PAKKA_LEDGER").hexdigest()
        return [[empty_root]]
    levels: list[list[str]] = [list(leaves)]
    curr = list(leaves)
    while len(curr) > 1:
        nxt: list[str] = []
        for i in range(0, len(curr), 2):
            left = curr[i]
            right = curr[i + 1] if i + 1 < len(curr) else left
            nxt.append(_hash_pair(left, right))
        levels.append(nxt)
        curr = nxt
    return levels


def compute_merkle_root(leaves: list[str]) -> dict[str, Any]:
    levels = build_merkle_tree(leaves)
    return {
        "merkle_root": levels[-1][0],
        "total_leaves": len(leaves),
        "tree_depth": len(levels),
        "hash_algorithm": "SHA-256",
    }


def generate_merkle_proof(leaves: list[str], leaf_index: int) -> dict[str, Any]:
    if not leaves or leaf_index < 0 or leaf_index >= len(leaves):
        raise ValueError("Invalid leaf_index for Merkle inclusion proof")
    levels = build_merkle_tree(leaves)
    proof_path: list[dict[str, str]] = []
    idx = leaf_index
    for lvl in levels[:-1]:
        if idx % 2 == 0:
            sib_idx = idx + 1 if idx + 1 < len(lvl) else idx
            proof_path.append({"position": "right", "hash": lvl[sib_idx]})
        else:
            proof_path.append({"position": "left", "hash": lvl[idx - 1]})
        idx //= 2
    return {
        "leaf_index": leaf_index,
        "leaf_hash": leaves[leaf_index],
        "merkle_root": levels[-1][0],
        "total_leaves": len(leaves),
        "proof_path": proof_path,
    }


def verify_merkle_proof(leaf_hash: str, proof_path: list[dict[str, str]], expected_root: str) -> bool:
    curr = leaf_hash
    for step in proof_path:
        pos = step["position"]
        sib = step["hash"]
        curr = _hash_pair(sib, curr) if pos == "left" else _hash_pair(curr, sib)
    return curr == expected_root
