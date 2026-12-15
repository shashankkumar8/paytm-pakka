"""
Stream B: Heterogeneous Temporal Transaction Graph + 2-Hop Loop Tagging +
Closed-Loop Herd Immunity.

Grounded in:
  - THGT-FD (arXiv:2609.07100, Sep 2026): User <-> VPA <-> Device <-> Mandate <-> PSP_BANK
  - ProtoCP (ACM SIGKDD 2026, arXiv:2608.15768): Behavioral Prototype-Conditioned Conformal Scoring
  - Tager AI (RBI HaRBInger 2024 Winner): Real-Time Mule Loop Tagging
"""
from __future__ import annotations

import hashlib
import math
import threading
import time
from typing import Any

import networkx as nx

# Three canonical behavioral prototypes [burstiness, fast_cashout, value_asymmetry, collect_ratio]
FRAUD_PROTOTYPES: dict[str, tuple[float, float, float, float]] = {
    "PASSTHROUGH_MULE": (0.85, 0.95, 0.90, 0.25),
    "MICRO_PROBE_HARVESTER": (0.90, 0.45, 0.20, 0.35),
    "COLLECT_BURST_HUB": (0.95, 0.55, 0.70, 0.95),
}


def _cosine_sim(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return round(dot / (na * nb), 4)


def _anon_id(raw: str, prefix: str = "U") -> str:
    return f"{prefix}_{hashlib.sha256(raw.encode('utf-8')).hexdigest()[:8]}"


class HeterogeneousMuleGraph:
    """Thread-safe multi-entity UPI risk graph with Closed-Loop 2-Hop Herd Immunity."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.reset()

    def reset(self) -> None:
        with self._lock:
            self.g = nx.MultiDiGraph()
            self.confirmed_scam_iocs: dict[str, dict[str, Any]] = {}
            self.immune_2hop_vpas: dict[str, dict[str, Any]] = {}
            self.closed_loop_immunity_count = 0
            self._seed_initial_topology()

    def _seed_initial_topology(self) -> None:
        now = time.time()
        # 1. Camouflaged Mule Ring (4x Rs.20 warm-up probes + victim burst + 2-hop loop cashout)
        mule_hub = "safe.rbi.verify@ybl"
        hop1 = "mule.hop1@ptaxis"
        hop2 = "mule.cashout@ptyes"
        self.g.add_node(mule_hub, node_type="VPA", psp="@ptyes")
        self.g.add_node(hop1, node_type="VPA", psp="@ptaxis")
        self.g.add_node(hop2, node_type="VPA", psp="@ptyes")
        self.g.add_node("dev_ring_01", node_type="DEVICE")
        self.g.add_node("@ptyes", node_type="PSP_BANK")
        self.g.add_node("@ptaxis", node_type="PSP_BANK")
        self.g.add_edge(mule_hub, "dev_ring_01", edge_type="SHARED_DEVICE", amount_inr=0.0, ts=now - 600, is_collect=False)
        self.g.add_edge(hop1, "dev_ring_01", edge_type="SHARED_DEVICE", amount_inr=0.0, ts=now - 580, is_collect=False)
        self.g.add_edge(mule_hub, "@ptyes", edge_type="PSP_RAIL", amount_inr=0.0, ts=now - 600, is_collect=False)

        # 4x Rs.20 warm-up camouflage probes
        for i in range(4):
            w_user = f"warmup_u{i}"
            self.g.add_node(w_user, node_type="USER")
            self.g.add_edge(w_user, mule_hub, edge_type="CAMOUFLAGE_WARMUP", amount_inr=20.0, ts=now - 3000 + i * 120, is_collect=False)
        # 3 victim burst inflows + fast cashout loop hops
        for i, amt in enumerate([28000.0, 35000.0, 42000.0]):
            v_user = f"victim_u{i}"
            self.g.add_node(v_user, node_type="USER")
            self.g.add_edge(v_user, mule_hub, edge_type="BURST_INFLOW", amount_inr=amt, ts=now - 240 + i * 35, is_collect=False)
        self.g.add_edge(mule_hub, hop1, edge_type="FAST_CASHOUT", amount_inr=98000.0, ts=now - 90, is_collect=False)
        self.g.add_edge(hop1, hop2, edge_type="LOOP_HOP", amount_inr=96500.0, ts=now - 45, is_collect=False)

        # 2. Device-Linked BESCOM/Power Herd-Immunity Ring (User #1 -> User #2 live demo!)
        bescom_vpa = "bescom.help99@okaxis"
        sibling_vpa = "power.verify2@ybl"
        shared_dev = "dev_mule_77"
        mandate_node = "mandate_bescom_499"
        self.g.add_node(bescom_vpa, node_type="VPA", psp="@ptaxis")
        self.g.add_node(sibling_vpa, node_type="VPA", psp="@pthdfc")
        self.g.add_node(shared_dev, node_type="DEVICE")
        self.g.add_node(mandate_node, node_type="MANDATE", cap_inr=499.0)
        self.g.add_node("@pthdfc", node_type="PSP_BANK")
        self.g.add_edge(bescom_vpa, shared_dev, edge_type="SHARED_DEVICE", amount_inr=0.0, ts=now - 400, is_collect=False)
        self.g.add_edge(sibling_vpa, shared_dev, edge_type="SHARED_DEVICE", amount_inr=0.0, ts=now - 390, is_collect=False)
        self.g.add_edge(bescom_vpa, mandate_node, edge_type="MANDATE_LINK", amount_inr=499.0, ts=now - 380, is_collect=False)
        self.g.add_edge(bescom_vpa, "@ptaxis", edge_type="PSP_RAIL", amount_inr=0.0, ts=now - 380, is_collect=False)
        self.g.add_edge(sibling_vpa, "@pthdfc", edge_type="PSP_RAIL", amount_inr=0.0, ts=now - 380, is_collect=False)

    def record_transaction_edge(
        self,
        sender_id: str,
        payee_vpa: str,
        amount_inr: float,
        is_collect: bool = False,
        edge_type: str = "TXN_INFLOW",
    ) -> None:
        vpa = payee_vpa.strip().lower()
        with self._lock:
            self.g.add_node(sender_id, node_type="USER")
            if vpa not in self.g:
                self.g.add_node(vpa, node_type="VPA")
            self.g.add_edge(
                sender_id,
                vpa,
                edge_type=edge_type,
                amount_inr=float(amount_inr),
                ts=time.time(),
                is_collect=bool(is_collect),
            )

    def ingest_verified_scam_ioc(self, ioc: dict[str, Any]) -> dict[str, Any]:
        """
        Closed-Loop 2-Hop Herd Immunity:
        Ingests a zero-PII Perpetrator IOC from Pipeline A and contaminates any
        2-hop VPA sharing a DEVICE node in real time.
        """
        vpa = str(ioc.get("perpetrator_vpa", "")).strip().lower()
        if not vpa:
            return {"ingested": False, "shielded_2hop_vpas": [], "closed_loop_immunity_count": self.closed_loop_immunity_count}

        with self._lock:
            now = time.time()
            self.confirmed_scam_iocs[vpa] = {
                "perpetrator_vpa": vpa,
                "claimed_brand": ioc.get("claimed_brand", "UNSPECIFIED"),
                "contradiction_codes": list(ioc.get("contradiction_codes", [])),
                "ingested_ts": now,
                "victim_pii_present": False,
            }
            if vpa not in self.g:
                self.g.add_node(vpa, node_type="VPA")
            self.g.nodes[vpa]["ioc_status"] = "CONFIRMED_SCAM_IOC"

            # Find shared DEVICE nodes (1-hop) and sibling VPAs (2-hop)
            shielded_2hop: list[str] = []
            shared_devices = [
                nbr for nbr in self.g.successors(vpa)
                if self.g.nodes[nbr].get("node_type") == "DEVICE"
            ]
            for dev in shared_devices:
                self.g.nodes[dev]["ioc_status"] = "CONTAMINATED_DEVICE"
                for pred in self.g.predecessors(dev):
                    if pred != vpa and self.g.nodes[pred].get("node_type") == "VPA":
                        self.g.nodes[pred]["ioc_status"] = "TWO_HOP_DEVICE_IMMUNITY"
                        self.immune_2hop_vpas[pred] = {
                            "source_ioc_vpa": vpa,
                            "shared_device": dev,
                            "claimed_brand": ioc.get("claimed_brand", "UNSPECIFIED"),
                            "shielded_ts": now,
                        }
                        self.g.add_edge(vpa, pred, edge_type="HERD_IMMUNITY_IOC", amount_inr=0.0, ts=now, is_collect=False)
                        shielded_2hop.append(pred)

            self.closed_loop_immunity_count += 1
            return {
                "ingested": True,
                "perpetrator_vpa": vpa,
                "shared_devices": shared_devices,
                "shielded_2hop_vpas": sorted(set(shielded_2hop)),
                "closed_loop_immunity_count": self.closed_loop_immunity_count,
            }

    def score_payee_graph(self, payee_vpa: str) -> dict[str, Any]:
        """Compute 4D ProtoCP behavioral embedding, prototype similarities, loop hops & herd immunity."""
        vpa = (payee_vpa or "").strip().lower()
        with self._lock:
            herd_hit = "NONE"
            herd_detail: dict[str, Any] = {}
            if vpa in self.confirmed_scam_iocs:
                herd_hit = "DIRECT_IOC"
                herd_detail = dict(self.confirmed_scam_iocs[vpa])
            elif vpa in self.immune_2hop_vpas:
                herd_hit = "TWO_HOP_DEVICE_IMMUNITY"
                herd_detail = dict(self.immune_2hop_vpas[vpa])

            if vpa not in self.g:
                vec = (0.85, 0.05, 0.80, 0.05) if herd_hit != "NONE" else (0.0, 0.0, 0.0, 0.0)
                sims = {k: _cosine_sim(vec, p) for k, p in FRAUD_PROTOTYPES.items()}
                return {
                    "behavioral_vector_4d": {
                        "burstiness": vec[0], "fast_cashout": vec[1],
                        "value_asymmetry": vec[2], "collect_ratio": vec[3],
                    },
                    "proto_similarities": sims,
                    "max_proto_sim": max(sims.values()),
                    "loop_hops_detected": 0,
                    "herd_immunity_hit": herd_hit,
                    "herd_immunity_detail": herd_detail,
                }

            in_edges = list(self.g.in_edges(vpa, data=True))
            out_edges = list(self.g.out_edges(vpa, data=True))
            txn_in = [d for _, _, d in in_edges if d.get("amount_inr", 0) > 0]
            cashout_out = [d for _, _, d in out_edges if d.get("edge_type") in ("FAST_CASHOUT", "LOOP_HOP")]

            in_count = len(txn_in)
            in_sum = sum(d.get("amount_inr", 0.0) for d in txn_in)
            out_sum = sum(d.get("amount_inr", 0.0) for d in cashout_out)
            if in_count == 0 and out_sum == 0 and herd_hit == "NONE":
                vec = (0.0, 0.0, 0.0, 0.0)
                sims = {k: _cosine_sim(vec, p) for k, p in FRAUD_PROTOTYPES.items()}
                return {
                    "behavioral_vector_4d": {
                        "burstiness": 0.0, "fast_cashout": 0.0,
                        "value_asymmetry": 0.0, "collect_ratio": 0.0,
                    },
                    "proto_similarities": sims,
                    "max_proto_sim": 0.0,
                    "loop_hops_detected": 0,
                    "herd_immunity_hit": herd_hit,
                    "herd_immunity_detail": herd_detail,
                }

            burstiness = min(1.0, in_count / 6.0)
            fast_cashout = min(1.0, out_sum / max(in_sum, 1.0)) if out_sum > 0 else 0.05

            amts = [d.get("amount_inr", 0.0) for d in txn_in]
            value_asymmetry = min(1.0, (max(amts) / max(min(amts), 1.0)) / 500.0) if len(amts) >= 2 else 0.05
            collect_cnt = sum(1 for d in txn_in if d.get("is_collect"))
            collect_ratio = min(1.0, collect_cnt / max(in_count, 1)) if in_count else 0.05

            # Boost behavioral risk cleanly if herd immunity hit is active
            if herd_hit != "NONE":
                burstiness = max(burstiness, 0.85)
                value_asymmetry = max(value_asymmetry, 0.80)

            vec = (round(burstiness, 4), round(fast_cashout, 4), round(value_asymmetry, 4), round(collect_ratio, 4))
            sims = {k: _cosine_sim(vec, p) for k, p in FRAUD_PROTOTYPES.items()}

            # 2-hop loop / pass-through count
            loop_hops = 0
            for _, nxt, d in out_edges:
                if d.get("edge_type") in ("FAST_CASHOUT", "LOOP_HOP"):
                    loop_hops += 1
                    for _, nxt2, d2 in self.g.out_edges(nxt, data=True):
                        if d2.get("edge_type") in ("FAST_CASHOUT", "LOOP_HOP"):
                            loop_hops += 1

            return {
                "behavioral_vector_4d": {
                    "burstiness": vec[0],
                    "fast_cashout": vec[1],
                    "value_asymmetry": vec[2],
                    "collect_ratio": vec[3],
                },
                "proto_similarities": sims,
                "max_proto_sim": max(sims.values()),
                "loop_hops_detected": loop_hops,
                "herd_immunity_hit": herd_hit,
                "herd_immunity_detail": herd_detail,
            }

    def get_payee_ego_graph(self, payee_vpa: str) -> dict[str, Any]:
        """Export anonymized 2-hop heterogeneous ego-graph for offline SVG rendering."""
        vpa = (payee_vpa or "safe.rbi.verify@ybl").strip().lower()
        score = self.score_payee_graph(vpa)
        with self._lock:
            if vpa not in self.g:
                return {
                    "target_vpa": vpa,
                    "nodes": [{"id": vpa, "node_type": "VPA", "role": "TARGET_PAYEE", "ioc_status": "CLEAN"}],
                    "edges": [],
                    **score,
                    "closed_loop_immunity_count": self.closed_loop_immunity_count,
                }

            # Collect 2-hop undirected neighborhood around target VPA
            undir = self.g.to_undirected()
            sub_nodes = set(nx.single_source_shortest_path_length(undir, vpa, cutoff=2).keys())
            nodes_out: list[dict[str, Any]] = []
            id_map: dict[str, str] = {}

            for n in sorted(sub_nodes):
                ntype = self.g.nodes[n].get("node_type", "VPA")
                display_id = _anon_id(n, "USR") if ntype == "USER" else n
                id_map[n] = display_id
                role = "TARGET_PAYEE" if n == vpa else ntype
                nodes_out.append({
                    "id": display_id,
                    "node_type": ntype,
                    "role": role,
                    "ioc_status": self.g.nodes[n].get("ioc_status", "NORMAL"),
                    "in_degree": self.g.in_degree(n),
                    "out_degree": self.g.out_degree(n),
                })

            now = time.time()
            edges_out: list[dict[str, Any]] = []
            for u, v, d in self.g.edges(data=True):
                if u in sub_nodes and v in sub_nodes:
                    edges_out.append({
                        "source": id_map[u],
                        "target": id_map[v],
                        "edge_type": d.get("edge_type", "TXN_INFLOW"),
                        "amount_inr": round(float(d.get("amount_inr", 0.0)), 2),
                        "age_sec": max(0, int(now - float(d.get("ts", now)))),
                        "is_collect": bool(d.get("is_collect", False)),
                    })

            return {
                "target_vpa": vpa,
                "nodes": nodes_out,
                "edges": edges_out,
                **score,
                "closed_loop_immunity_count": self.closed_loop_immunity_count,
                "confirmed_ioc_count": len(self.confirmed_scam_iocs),
                "shielded_2hop_vpas": sorted(self.immune_2hop_vpas.keys()),
            }
