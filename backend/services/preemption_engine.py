"""Geometric & kinematic pre-emptive safety hazard forecasting engine (zero numpy)."""

from __future__ import annotations

import math
import time
from typing import Any

from backend.config import REGULATORY_CATALOG, STANDARD_FRAMEWORKS, resolve_standard_clause


def _bbox_center(bbox: list[float]) -> tuple[float, float]:
    return ((bbox[0] + bbox[2]) * 0.5, (bbox[1] + bbox[3]) * 0.5)


def _bbox_foot(bbox: list[float]) -> tuple[float, float]:
    """Return floor-contact anchor point (bottom center) for spatial zone testing."""
    return ((bbox[0] + bbox[2]) * 0.5, bbox[3])


def point_in_polygon(x: float, y: float, polygon: list[list[float]]) -> bool:
    """Ray-casting point-in-polygon check on normalized [0..1] coordinates."""
    n = len(polygon)
    if n < 3:
        return False
    inside = False
    j = n - 1
    for i in range(n):
        xi, yi = polygon[i][0], polygon[i][1]
        xj, yj = polygon[j][0], polygon[j][1]
        intersects = ((yi > y) != (yj > y)) and (
            x < (xj - xi) * (y - yi) / ((yj - yi) if abs(yj - yi) > 1e-9 else 1e-9) + xi
        )
        if intersects:
            inside = not inside
        j = i
    return inside


def _dist_point_to_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    dx = bx - ax
    dy = by - ay
    len_sq = dx * dx + dy * dy
    if len_sq <= 1e-12:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / len_sq))
    proj_x = ax + t * dx
    proj_y = ay + t * dy
    return math.hypot(px - proj_x, py - proj_y)


def distance_point_to_polygon(x: float, y: float, polygon: list[list[float]]) -> float:
    """Return 0.0 if inside polygon, else minimum Euclidean distance to boundary."""
    if not polygon or len(polygon) < 3:
        return 999.0
    if point_in_polygon(x, y, polygon):
        return 0.0
    min_d = 999.0
    n = len(polygon)
    for i in range(n):
        ax, ay = polygon[i][0], polygon[i][1]
        bx, by = polygon[(i + 1) % n][0], polygon[(i + 1) % n][1]
        d = _dist_point_to_segment(x, y, ax, ay, bx, by)
        if d < min_d:
            min_d = d
    return min_d


class PreemptionEngine:
    """Stateful multi-camera kinematic tracker & Time-to-Intersection (TTI) forecaster."""

    def __init__(self) -> None:
        # tracks[scope_id] = { track_id: {class_name, cx, cy, fx, fy, vx, vy, last_ts} }
        self._tracks: dict[str, dict[str, dict[str, Any]]] = {}
        self._seq: dict[str, int] = {}

    def reset_scope(self, scope_id: str) -> None:
        self._tracks.pop(scope_id, None)
        self._seq.pop(scope_id, None)

    def _next_id(self, scope_id: str) -> str:
        val = self._seq.get(scope_id, 0) + 1
        self._seq[scope_id] = val
        return f"T-{val:02d}"

    def update_tracks(
        self,
        scope_id: str,
        detections: list[dict[str, Any]],
        timestamp: float | None = None,
    ) -> list[dict[str, Any]]:
        """Match detections across frames and compute smoothed velocity vectors (units/sec)."""
        ts = timestamp if timestamp is not None else time.monotonic()
        prev_map = self._tracks.get(scope_id, {})
        # Expire stale tracks (> 8s)
        prev_map = {k: v for k, v in prev_map.items() if ts - v["last_ts"] <= 8.0}

        used_prev: set[str] = set()
        updated_map: dict[str, dict[str, Any]] = {}
        enriched: list[dict[str, Any]] = []

        for det in detections:
            cls = det.get("class_name", "object")
            bbox = det.get("bbox", [0.0, 0.0, 0.1, 0.1])
            cx, cy = _bbox_center(bbox)
            fx, fy = _bbox_foot(bbox)

            # Respect explicit track_id hint if given, else nearest-centroid match
            hint_id = det.get("track_hint")
            best_tid: str | None = None
            best_dist = 0.22

            if hint_id and hint_id in prev_map and hint_id not in used_prev:
                best_tid = hint_id
            else:
                for tid, old in prev_map.items():
                    if tid in used_prev or old["class_name"] != cls:
                        continue
                    d = math.hypot(cx - old["cx"], cy - old["cy"])
                    if d < best_dist:
                        best_dist = d
                        best_tid = tid

            if best_tid is not None:
                used_prev.add(best_tid)
                old = prev_map[best_tid]
                dt = max(0.05, ts - old["last_ts"])
                inst_vx = (cx - old["cx"]) / dt
                inst_vy = (cy - old["cy"]) / dt
                # Smooth velocity unless explicit override provided
                vx = det.get("vx") if det.get("vx") is not None else (0.55 * inst_vx + 0.45 * old["vx"])
                vy = det.get("vy") if det.get("vy") is not None else (0.55 * inst_vy + 0.45 * old["vy"])
                tid = best_tid
            else:
                vx = float(det.get("vx") or 0.0)
                vy = float(det.get("vy") or 0.0)
                tid = hint_id or self._next_id(scope_id)

            speed = math.hypot(vx, vy)
            track_rec = {
                "track_id": tid,
                "class_name": cls,
                "cx": cx,
                "cy": cy,
                "fx": fx,
                "fy": fy,
                "vx": vx,
                "vy": vy,
                "speed": round(speed, 4),
                "last_ts": ts,
            }
            updated_map[tid] = track_rec

            det_copy = dict(det)
            det_copy["track_id"] = tid
            det_copy["vx"] = round(vx, 4)
            det_copy["vy"] = round(vy, 4)
            det_copy["speed"] = round(speed, 4)
            enriched.append(det_copy)

        self._tracks[scope_id] = updated_map
        return enriched

    def evaluate_frame_risk(
        self,
        scope_id: str,
        detections: list[dict[str, Any]],
        zones: list[dict[str, Any]],
        rules_by_code: dict[str, dict[str, Any]] | None = None,
        timestamp: float | None = None,
        require_hardhat: bool = True,
        require_vest: bool = True,
        require_fr_ppe: bool = False,
        require_clinical_ppe: bool = False,
        standard_framework: str = "osha_ansi",
    ) -> dict[str, Any]:
        """Evaluate cross-industry PPE violations, exclusion breaches, and future TTI pre-emptive hazards."""
        rules_by_code = rules_by_code or {}
        fw_id = standard_framework if standard_framework in STANDARD_FRAMEWORKS else "osha_ansi"
        tracked = self.update_tracks(scope_id, detections, timestamp=timestamp)

        persons = [d for d in tracked if d.get("class_name") == "person"]
        machinery = [d for d in tracked if d.get("class_name") in ("forklift", "crane_load")]
        sparks = [d for d in tracked if d.get("class_name") in ("spark_hazard", "fire_hazard")]
        gas_plumes = [d for d in tracked if d.get("class_name") == "gas_plume"]
        bio_spills = [d for d in tracked if d.get("class_name") == "biohazard_spill"]
        chem_spills = [d for d in tracked if d.get("class_name") == "chemical_spill"]
        smoke_plumes = [d for d in tracked if d.get("class_name") == "smoke_plume"]
        blocked_exits = [d for d in tracked if d.get("class_name") == "blocked_exit"]

        preemptive_events: list[dict[str, Any]] = []
        violations: list[dict[str, Any]] = []
        risk_score = 10.0

        def rule_enabled(code: str) -> bool:
            r = rules_by_code.get(code)
            return True if r is None else bool(r.get("enabled", 1))

        def rule_threshold(code: str, default_val: float) -> float:
            r = rules_by_code.get(code)
            if r and r.get("preemptive_threshold_sec"):
                return float(r["preemptive_threshold_sec"])
            return default_val

        def clause_meta(code: str) -> dict[str, str]:
            return resolve_standard_clause(code, fw_id)

        zone_tti_limit = rule_threshold("ZONE_EXCLUSION", 4.5)
        forklift_tti_limit = rule_threshold("PROX_FORKLIFT", 4.8)

        def _check_person_approaching_hazards(
            p: dict[str, Any],
            hazards: list[dict[str, Any]],
            rule_code: str,
            default_tti: float,
            event_title_prefix: str,
            zone_fallback: str,
        ) -> None:
            nonlocal risk_score
            if not hazards or not rule_enabled(rule_code):
                return
            tid = p["track_id"]
            cx, cy = _bbox_center(p["bbox"])
            vx, vy = float(p.get("vx", 0.0)), float(p.get("vy", 0.0))
            speed = math.hypot(vx, vy)
            tti_limit = rule_threshold(rule_code, default_tti)
            if speed <= 0.012:
                return
            for hz in hazards:
                hcx, hcy = _bbox_center(hz["bbox"])
                dist_now = math.hypot(cx - hcx, cy - hcy)
                hit_t = None
                hit_pt = None
                for step in range(1, 25):
                    t = step * 0.25
                    if t > tti_limit:
                        break
                    ppx = max(0.0, min(1.0, cx + vx * t))
                    ppy = max(0.0, min(1.0, cy + vy * t))
                    fut_d = math.hypot(ppx - hcx, ppy - hcy)
                    if fut_d < 0.145 and fut_d < dist_now * 0.92:
                        hit_t = round(t, 1)
                        hit_pt = [round(hcx, 4), round(hcy, 4)]
                        break
                if hit_t is not None and hit_pt is not None:
                    proj_risk = min(87.0, 64.0 + (tti_limit - hit_t) * 5.2)
                    risk_score = max(risk_score, proj_risk)
                    meta = clause_meta(rule_code)
                    preemptive_events.append({
                        "rule_code": rule_code,
                        "severity": "PREEMPTIVE",
                        "alert_kind": "PREEMPTIVE",
                        "track_id": tid,
                        "zone_name": zones[0]["name"] if zones else zone_fallback,
                        "tti_seconds": hit_t,
                        "projected_point": hit_pt,
                        "vector": [round(cx, 4), round(cy, 4), hit_pt[0], hit_pt[1]],
                        "title": f"{event_title_prefix} (TTI {hit_t}s)",
                        "description": f"Personnel ({tid}) approaching active hazard plume/spill; exposure predicted in {hit_t}s.",
                        "standard_framework": meta["framework_id"],
                        "violation_category": meta["category"],
                        "regulatory_ref": meta["standard"],
                        "remediation": meta["remediation"],
                    })

        # 1. Evaluate each person against zones, machinery, hazards, and industry PPE
        for p in persons:
            tid = p["track_id"]
            fx, fy = _bbox_foot(p["bbox"])
            cx, cy = _bbox_center(p["bbox"])
            vx, vy = float(p.get("vx", 0.0)), float(p.get("vy", 0.0))
            speed = math.hypot(vx, vy)
            in_danger_zone = False

            # A. Zone boundary proximity & TTI forecast
            if rule_enabled("ZONE_EXCLUSION"):
                meta_zone = clause_meta("ZONE_EXCLUSION")
                for z in zones:
                    poly = z.get("points", [])
                    if len(poly) < 3:
                        continue
                    zname = z.get("name", "Exclusion Zone")
                    buf = float(z.get("buffer_dist", 0.04))
                    dist_now = distance_point_to_polygon(fx, fy, poly)

                    if dist_now == 0.0:
                        in_danger_zone = True
                        risk_score = max(risk_score, 86.0)
                        violations.append({
                            "rule_code": "ZONE_EXCLUSION",
                            "severity": "CRITICAL",
                            "alert_kind": "VIOLATION",
                            "track_id": tid,
                            "zone_name": zname,
                            "tti_seconds": 0.0,
                            "title": f"Restricted Boundary Breached — {zname}",
                            "description": f"Personnel ({tid}) detected inside active {zname}. Immediate halt required.",
                            "standard_framework": meta_zone["framework_id"],
                            "violation_category": meta_zone["category"],
                            "regulatory_ref": meta_zone["standard"],
                            "remediation": meta_zone["remediation"],
                        })
                    elif speed > 0.015:
                        hit_t: float | None = None
                        hit_pt: list[float] | None = None
                        for step in range(1, 25):
                            t = step * 0.25
                            if t > zone_tti_limit:
                                break
                            px = max(0.0, min(1.0, fx + vx * t))
                            py = max(0.0, min(1.0, fy + vy * t))
                            d_fut = distance_point_to_polygon(px, py, poly)
                            if d_fut <= max(0.015, buf * 0.35):
                                hit_t = round(t, 1)
                                hit_pt = [round(px, 4), round(py, 4)]
                                break
                        if hit_t is not None and hit_pt is not None:
                            proj_risk = min(84.0, 58.0 + (zone_tti_limit - hit_t) * 6.5)
                            risk_score = max(risk_score, proj_risk)
                            preemptive_events.append({
                                "rule_code": "ZONE_EXCLUSION",
                                "severity": "PREEMPTIVE",
                                "alert_kind": "PREEMPTIVE",
                                "track_id": tid,
                                "zone_name": zname,
                                "tti_seconds": hit_t,
                                "projected_point": hit_pt,
                                "vector": [round(fx, 4), round(fy, 4), hit_pt[0], hit_pt[1]],
                                "title": f"Pre-emptive Zone Approach — {zname} (TTI {hit_t}s)",
                                "description": f"Worker ({tid}) trajectory projected to breach {zname} in {hit_t}s.",
                                "standard_framework": meta_zone["framework_id"],
                                "violation_category": meta_zone["category"],
                                "regulatory_ref": meta_zone["standard"],
                                "remediation": meta_zone["remediation"],
                            })

            # B. Moving Machinery (Forklift / Crane Load) Trajectory Convergence
            if rule_enabled("PROX_FORKLIFT") and machinery:
                meta_prox = clause_meta("PROX_FORKLIFT")
                for m in machinery:
                    mcx, mcy = _bbox_center(m["bbox"])
                    mvx, mvy = float(m.get("vx", 0.0)), float(m.get("vy", 0.0))
                    dist_now = math.hypot(cx - mcx, cy - mcy)

                    if dist_now < 0.095:
                        risk_score = max(risk_score, 94.0)
                        violations.append({
                            "rule_code": "PROX_FORKLIFT",
                            "severity": "CRITICAL",
                            "alert_kind": "VIOLATION",
                            "track_id": tid,
                            "zone_name": zones[0]["name"] if zones else "Machinery Corridor",
                            "tti_seconds": 0.0,
                            "title": f"Critical Pedestrian–{m['class_name'].title()} Proximity",
                            "description": f"Worker ({tid}) within unsafe clearance radius of active {m['class_name']}.",
                            "standard_framework": meta_prox["framework_id"],
                            "violation_category": meta_prox["category"],
                            "regulatory_ref": meta_prox["standard"],
                            "remediation": meta_prox["remediation"],
                        })
                    elif speed > 0.012 or math.hypot(mvx, mvy) > 0.012:
                        hit_t = None
                        hit_pt = None
                        for step in range(1, 25):
                            t = step * 0.25
                            if t > forklift_tti_limit:
                                break
                            ppx = max(0.0, min(1.0, cx + vx * t))
                            ppy = max(0.0, min(1.0, cy + vy * t))
                            mpx = max(0.0, min(1.0, mcx + mvx * t))
                            mpy = max(0.0, min(1.0, mcy + mvy * t))
                            fut_d = math.hypot(ppx - mpx, ppy - mpy)
                            if fut_d < 0.115 and fut_d < dist_now * 0.9:
                                hit_t = round(t, 1)
                                hit_pt = [round((ppx + mpx) * 0.5, 4), round((ppy + mpy) * 0.5, 4)]
                                break
                        if hit_t is not None and hit_pt is not None:
                            proj_risk = min(85.0, 62.0 + (forklift_tti_limit - hit_t) * 5.8)
                            risk_score = max(risk_score, proj_risk)
                            preemptive_events.append({
                                "rule_code": "PROX_FORKLIFT",
                                "severity": "PREEMPTIVE",
                                "alert_kind": "PREEMPTIVE",
                                "track_id": tid,
                                "zone_name": zones[0]["name"] if zones else "Forklift Corridor",
                                "tti_seconds": hit_t,
                                "projected_point": hit_pt,
                                "vector": [round(cx, 4), round(cy, 4), hit_pt[0], hit_pt[1]],
                                "title": f"Pre-emptive Forklift Crossing Risk (TTI {hit_t}s)",
                                "description": f"Converging paths between worker ({tid}) and {m['class_name']} ({m['track_id']}); impact window in {hit_t}s.",
                                "standard_framework": meta_prox["framework_id"],
                                "violation_category": meta_prox["category"],
                                "regulatory_ref": meta_prox["standard"],
                                "remediation": meta_prox["remediation"],
                            })

            # B2. Pre-emptive approach checks for Gas Plumes, Biohazard Spills, and Chemical Spills
            _check_person_approaching_hazards(p, gas_plumes, "OG_GAS_VAPOR", 5.0, "Pre-emptive Gas Exposure Approach", "Process Unit")
            _check_person_approaching_hazards(p, bio_spills, "HC_BIOHAZARD_SPILL", 4.5, "Pre-emptive Biohazard Slip/Exposure", "Clinical Corridor")
            _check_person_approaching_hazards(p, chem_spills, "ENV_SPILL_RUNOFF", 5.0, "Pre-emptive Chemical Spill Approach", "Containment Yard")

            # C. Industry-Aware & Granular PPE Checks
            if require_hardhat and rule_enabled("PPE_HARDHAT") and p.get("has_hardhat") is False:
                meta = clause_meta("PPE_HARDHAT")
                sev = "CRITICAL" if (in_danger_zone or machinery) else "HIGH"
                risk_score = max(risk_score, 84.0 if sev == "CRITICAL" else 68.0)
                violations.append({
                    "rule_code": "PPE_HARDHAT",
                    "severity": sev,
                    "alert_kind": "VIOLATION",
                    "track_id": tid,
                    "zone_name": zones[0]["name"] if zones else "Work Zone",
                    "tti_seconds": None,
                    "title": "Missing Hard Hat Detected",
                    "description": f"Personnel ({tid}) detected without mandatory head protection" + (" inside active hazard zone." if in_danger_zone else "."),
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

            if require_vest and rule_enabled("PPE_VEST") and p.get("has_vest") is False:
                meta = clause_meta("PPE_VEST")
                risk_score = max(risk_score, 52.0)
                violations.append({
                    "rule_code": "PPE_VEST",
                    "severity": "MEDIUM",
                    "alert_kind": "VIOLATION",
                    "track_id": tid,
                    "zone_name": zones[0]["name"] if zones else "Work Zone",
                    "tti_seconds": None,
                    "title": "High-Visibility Vest Not Detected",
                    "description": f"Personnel ({tid}) missing high-visibility outer vest near vehicle corridor.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

            if rule_enabled("PPE_EYE") and p.get("has_eye_ppe") is False:
                meta = clause_meta("PPE_EYE")
                risk_score = max(risk_score, 64.0)
                violations.append({
                    "rule_code": "PPE_EYE",
                    "severity": "HIGH",
                    "alert_kind": "VIOLATION",
                    "track_id": tid,
                    "zone_name": zones[0]["name"] if zones else "Work Zone",
                    "tti_seconds": None,
                    "title": "Eye / Face Protection Missing",
                    "description": f"Personnel ({tid}) lacks ANSI/EN safety eyewear or face shield in hazard area.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

            if rule_enabled("PPE_GLOVES") and p.get("has_gloves") is False:
                meta = clause_meta("PPE_GLOVES")
                risk_score = max(risk_score, 54.0)
                violations.append({
                    "rule_code": "PPE_GLOVES",
                    "severity": "MEDIUM",
                    "alert_kind": "VIOLATION",
                    "track_id": tid,
                    "zone_name": zones[0]["name"] if zones else "Work Zone",
                    "tti_seconds": None,
                    "title": "Protective Hand Gloves Missing",
                    "description": f"Personnel ({tid}) handling task without required cut/chemical/clinical gloves.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

            if rule_enabled("PPE_RESPIRATOR") and p.get("has_respirator") is False:
                meta = clause_meta("PPE_RESPIRATOR")
                risk_score = max(risk_score, 74.0)
                violations.append({
                    "rule_code": "PPE_RESPIRATOR",
                    "severity": "HIGH",
                    "alert_kind": "VIOLATION",
                    "track_id": tid,
                    "zone_name": zones[0]["name"] if zones else "Work Zone",
                    "tti_seconds": None,
                    "title": "Respiratory Protection Missing",
                    "description": f"Personnel ({tid}) detected without required respirator/N95 protection in fume or airborne risk zone.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

            if rule_enabled("PPE_HARNESS") and p.get("has_harness") is False:
                meta = clause_meta("PPE_HARNESS")
                risk_score = max(risk_score, 88.0)
                violations.append({
                    "rule_code": "PPE_HARNESS",
                    "severity": "CRITICAL",
                    "alert_kind": "VIOLATION",
                    "track_id": tid,
                    "zone_name": zones[0]["name"] if zones else "Elevated Work Zone",
                    "tti_seconds": None,
                    "title": "Fall Arrest Harness / Lanyard Missing",
                    "description": f"Personnel ({tid}) working at elevation without verified full-body fall arrest harness.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

            if require_fr_ppe and rule_enabled("OG_FR_PPE") and p.get("has_fr_ppe") is False:
                meta = clause_meta("OG_FR_PPE")
                risk_score = max(risk_score, 76.0)
                violations.append({
                    "rule_code": "OG_FR_PPE",
                    "severity": "HIGH",
                    "alert_kind": "VIOLATION",
                    "track_id": tid,
                    "zone_name": zones[0]["name"] if zones else "Process Manifold",
                    "tti_seconds": None,
                    "title": "Flame-Resistant (FR) PPE Non-Compliance",
                    "description": f"Operator ({tid}) inside hydrocarbon unit lacking verified flame-resistant coveralls.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

            if require_clinical_ppe and rule_enabled("HC_CLINICAL_PPE") and p.get("has_clinical_ppe") is False:
                meta = clause_meta("HC_CLINICAL_PPE")
                risk_score = max(risk_score, 72.0)
                violations.append({
                    "rule_code": "HC_CLINICAL_PPE",
                    "severity": "HIGH",
                    "alert_kind": "VIOLATION",
                    "track_id": tid,
                    "zone_name": zones[0]["name"] if zones else "Clinical Isolation",
                    "tti_seconds": None,
                    "title": "Clinical Mask / Isolation PPE Missing",
                    "description": f"Staff member ({tid}) detected near sterile isolation threshold without required clinical mask/gloves.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

        # 2. Environmental, Oil & Gas, Healthcare, Hot-Work & Housekeeping Hazards
        if rule_enabled("HOTWORK_SPARK") and sparks:
            meta = clause_meta("HOTWORK_SPARK")
            for sp in sparks:
                risk_score = max(risk_score, 74.0)
                violations.append({
                    "rule_code": "HOTWORK_SPARK",
                    "severity": "HIGH",
                    "alert_kind": "VIOLATION",
                    "track_id": sp.get("track_id"),
                    "zone_name": zones[0]["name"] if zones else "Hot-Work Cell",
                    "tti_seconds": None,
                    "title": "Unshielded Arc / Spark Hazard Detected",
                    "description": "High-luminosity hot-work spark dispersion detected beyond curtain shield buffer.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

        if rule_enabled("OG_GAS_VAPOR") and gas_plumes:
            meta = clause_meta("OG_GAS_VAPOR")
            for gp in gas_plumes:
                risk_score = max(risk_score, 90.0)
                violations.append({
                    "rule_code": "OG_GAS_VAPOR",
                    "severity": "CRITICAL",
                    "alert_kind": "VIOLATION",
                    "track_id": gp.get("track_id"),
                    "zone_name": zones[0]["name"] if zones else "Process Manifold",
                    "tti_seconds": None,
                    "title": "Hydrocarbon Vapor / Gas Plume Detected",
                    "description": "Visible vapor release plume detected at process manifold flange; PSM isolation required.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

        if rule_enabled("HC_BIOHAZARD_SPILL") and bio_spills:
            meta = clause_meta("HC_BIOHAZARD_SPILL")
            for bs in bio_spills:
                risk_score = max(risk_score, 78.0)
                violations.append({
                    "rule_code": "HC_BIOHAZARD_SPILL",
                    "severity": "HIGH",
                    "alert_kind": "VIOLATION",
                    "track_id": bs.get("track_id"),
                    "zone_name": zones[0]["name"] if zones else "Clinical Corridor",
                    "tti_seconds": None,
                    "title": "Biohazard Spill / Uncontained Fluid Detected",
                    "description": "Uncontained biological spill anomaly detected on corridor floor near waste station.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

        if rule_enabled("ENV_SPILL_RUNOFF") and chem_spills:
            meta = clause_meta("ENV_SPILL_RUNOFF")
            for cs in chem_spills:
                risk_score = max(risk_score, 88.0)
                violations.append({
                    "rule_code": "ENV_SPILL_RUNOFF",
                    "severity": "CRITICAL",
                    "alert_kind": "VIOLATION",
                    "track_id": cs.get("track_id"),
                    "zone_name": zones[0]["name"] if zones else "Containment Yard",
                    "tti_seconds": None,
                    "title": "Chemical / Oil Spill Near Stormwater Drain",
                    "description": "Liquid sheen / chemical release detected outside primary drum containment boundary.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

        if rule_enabled("ENV_EMISSION_SMOKE") and smoke_plumes:
            meta = clause_meta("ENV_EMISSION_SMOKE")
            for sm in smoke_plumes:
                risk_score = max(risk_score, 76.0)
                violations.append({
                    "rule_code": "ENV_EMISSION_SMOKE",
                    "severity": "HIGH",
                    "alert_kind": "VIOLATION",
                    "track_id": sm.get("track_id"),
                    "zone_name": zones[0]["name"] if zones else "Containment Yard",
                    "tti_seconds": None,
                    "title": "Fugitive Smoke / Emission Plume Detected",
                    "description": "Abnormal particulate or fugitive vapor plume detected above tank/yard perimeter.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

        if rule_enabled("HOUSEKEEPING_OBST") and blocked_exits:
            meta = clause_meta("HOUSEKEEPING_OBST")
            for be in blocked_exits:
                risk_score = max(risk_score, 70.0)
                violations.append({
                    "rule_code": "HOUSEKEEPING_OBST",
                    "severity": "HIGH",
                    "alert_kind": "VIOLATION",
                    "track_id": be.get("track_id"),
                    "zone_name": zones[0]["name"] if zones else "Egress Corridor",
                    "tti_seconds": None,
                    "title": "Blocked Emergency Egress / Fire Exit",
                    "description": "Obstruction detected inside designated egress corridor or emergency exit clearance.",
                    "standard_framework": meta["framework_id"],
                    "violation_category": meta["category"],
                    "regulatory_ref": meta["standard"],
                    "remediation": meta["remediation"],
                })

        # 3. Determine consolidated Risk State
        if any(v["severity"] == "CRITICAL" for v in violations) or risk_score >= 85.0:
            risk_state = "CRITICAL"
        elif preemptive_events:
            risk_state = "PREEMPTIVE"
        elif violations or risk_score >= 42.0:
            risk_state = "WATCH"
        else:
            risk_state = "SAFE"

        return {
            "risk_score": round(min(99.0, risk_score), 1),
            "risk_state": risk_state,
            "standard_framework": fw_id,
            "detections": tracked,
            "preemptive_events": preemptive_events,
            "violations": violations,
        }


# Singleton engine shared by live streams and batch media inspection
preemption_engine = PreemptionEngine()
