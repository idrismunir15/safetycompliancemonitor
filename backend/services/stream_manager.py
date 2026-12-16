"""Live camera feed manager, multi-industry scenario kinematics, webcam ingestion, and WebSocket hub."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import math
import time
from pathlib import Path
from typing import Any, AsyncIterator

import av
from fastapi import WebSocket
from PIL import Image, ImageDraw

from backend.config import BASE_DIR, SAMPLES_DIR, get_industry_profile
from backend.database import get_conn, utc_now_iso
from backend.services.alert_engine import alert_engine
from backend.services.media_generator import _draw_dashed_line, _load_font
from backend.services.preemption_engine import preemption_engine
from backend.services.vision_engine import analyze_image

logger = logging.getLogger(__name__)


def _resolve_sample_path(source_uri: str) -> Path | None:
    if source_uri.startswith("/media/samples/"):
        p = SAMPLES_DIR / source_uri.replace("/media/samples/", "", 1)
        return p if p.exists() else None
    p = BASE_DIR / source_uri.lstrip("/")
    return p if p.exists() else None


class StreamManager:
    """Runs live multi-industry camera inspection ticks and manages WebSocket + MJPEG clients."""

    def __init__(self) -> None:
        self._ws_clients: set[WebSocket] = set()
        self._latest_state: dict[str, dict[str, Any]] = {}
        self._latest_jpeg: dict[str, bytes] = {}
        self._scenario_started_at: dict[str, float] = {}
        self._base_images: dict[str, Image.Image] = {}

    async def connect_ws(self, ws: WebSocket) -> None:
        await ws.accept()
        self._ws_clients.add(ws)
        await ws.send_json({
            "type": "telemetry",
            "timestamp": utc_now_iso(),
            "cameras": list(self._latest_state.values()),
        })

    def disconnect_ws(self, ws: WebSocket) -> None:
        self._ws_clients.discard(ws)

    async def broadcast(self, payload: dict[str, Any]) -> None:
        if not self._ws_clients:
            return
        dead: list[WebSocket] = []
        for ws in list(self._ws_clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._ws_clients.discard(ws)

    def get_latest_states(self) -> list[dict[str, Any]]:
        return list(self._latest_state.values())

    def get_camera_state(self, camera_id: str) -> dict[str, Any] | None:
        return self._latest_state.get(camera_id)

    def set_scenario(self, camera_id: str, scenario: str) -> None:
        self._scenario_started_at[camera_id] = time.monotonic()
        preemption_engine.reset_scope(camera_id)
        with get_conn() as conn:
            conn.execute("UPDATE cameras SET active_scenario = ? WHERE id = ?", (scenario, camera_id))

    def _get_base_image(self, cam: dict[str, Any]) -> Image.Image:
        uri = cam["source_uri"]
        if uri in self._base_images:
            return self._base_images[uri]
        path = _resolve_sample_path(uri)
        if path and path.exists():
            with Image.open(path) as im:
                rgb = im.convert("RGB").resize((640, 360), Image.Resampling.LANCZOS)
                self._base_images[uri] = rgb
                return rgb
        return Image.new("RGB", (640, 360), (22, 26, 30))

    def _simulate_entities(self, cam: dict[str, Any], now_mono: float) -> list[dict[str, Any]]:
        """Generate physically coherent entity trajectories per scene & active multi-industry scenario."""
        cid = cam["id"]
        uri = (cam.get("source_uri") or "").lower()
        scenario = cam.get("active_scenario", "normal")
        t0 = self._scenario_started_at.setdefault(cid, now_mono)
        elapsed = now_mono - t0

        # 1. Construction Crane Yard
        if "crane_yard" in uri:
            if scenario == "missing_hardhat":
                cycle = elapsed % 12.0
                prog = min(1.0, cycle / 8.0)
                px, py = 0.80 - 0.14 * prog, 0.44 + 0.14 * prog
                return [
                    {"class_name": "person", "bbox": [round(px - 0.02, 4), round(py - 0.06, 4), round(px + 0.02, 4), round(py + 0.06, 4)], "confidence": 0.93, "has_hardhat": False, "has_vest": True, "track_hint": "W-104", "vx": -0.017, "vy": 0.017},
                    {"class_name": "person", "bbox": [0.818, 0.370, 0.844, 0.460], "confidence": 0.95, "has_hardhat": True, "has_vest": True, "track_hint": "W-102", "vx": 0.0, "vy": 0.0},
                ]
            if scenario == "zone_breach":
                cycle = elapsed % 12.0
                prog = min(1.0, cycle / 7.5)
                px = 0.84 - 0.26 * prog
                py = 0.48 + 0.02 * math.sin(elapsed)
                vx = -0.036 if prog < 0.92 else 0.0
                return [
                    {"class_name": "person", "bbox": [round(px - 0.02, 4), round(py - 0.06, 4), round(px + 0.02, 4), round(py + 0.06, 4)], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "W-105", "vx": vx, "vy": 0.0},
                    {"class_name": "crane", "bbox": [0.045, 0.030, 0.565, 0.165], "confidence": 0.96, "track_hint": "CR-01", "vx": 0.0, "vy": 0.0},
                ]
            if scenario == "forklift_approach":
                cycle = elapsed % 11.0
                p = min(1.0, cycle / 6.5) if cycle < 6.5 else 1.0
                fx, fy = 0.65 - 0.08 * p, 0.62 - 0.06 * p
                wx, wy = 0.81 - 0.12 * p, 0.50 + 0.06 * p
                return [
                    {"class_name": "forklift", "bbox": [round(fx - 0.045, 4), round(fy - 0.06, 4), round(fx + 0.045, 4), round(fy + 0.06, 4)], "confidence": 0.94, "track_hint": "EQ-01", "vx": -0.015 if cycle < 6.5 else 0.0, "vy": -0.010 if cycle < 6.5 else 0.0},
                    {"class_name": "person", "bbox": [round(wx - 0.02, 4), round(wy - 0.06, 4), round(wx + 0.02, 4), round(wy + 0.06, 4)], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "W-101", "vx": -0.032 if cycle < 6.5 else 0.0, "vy": 0.010 if cycle < 6.5 else 0.0},
                ]
            sway = 0.010 * math.sin(elapsed * 0.7)
            return [
                {"class_name": "person", "bbox": [round(0.792 + sway, 4), 0.365, round(0.822 + sway, 4), 0.456], "confidence": 0.95, "has_hardhat": True, "has_vest": True, "track_hint": "W-101", "vx": 0.0, "vy": 0.0},
                {"class_name": "person", "bbox": [0.818, 0.370, 0.844, 0.460], "confidence": 0.93, "has_hardhat": True, "has_vest": True, "track_hint": "W-102", "vx": 0.0, "vy": 0.0},
            ]

        # 2. Oil & Gas Process Refinery
        if "oil_gas_refinery" in uri:
            if scenario == "gas_vapor_leak":
                cycle = elapsed % 11.0
                p = min(1.0, cycle / 6.5) if cycle < 6.5 else 1.0
                px = 0.67 - 0.16 * p
                return [
                    {"class_name": "gas_plume", "bbox": [0.38, 0.46, 0.49, 0.62], "confidence": 0.92, "track_hint": "GAS-01", "vx": 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [round(px - 0.028, 4), 0.50, round(px + 0.028, 4), 0.78], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "has_fr_ppe": True, "track_hint": "OG-01", "vx": -0.036 if cycle < 6.5 else 0.0, "vy": -0.010 if cycle < 6.5 else 0.0},
                    {"class_name": "person", "bbox": [0.672, 0.510, 0.722, 0.770], "confidence": 0.93, "has_hardhat": True, "has_vest": True, "has_fr_ppe": True, "track_hint": "OG-02", "vx": 0.0, "vy": 0.0},
                ]
            if scenario == "hotwork_hazard":
                return [
                    {"class_name": "person", "bbox": [0.605, 0.500, 0.668, 0.785], "confidence": 0.95, "has_hardhat": True, "has_vest": True, "has_fr_ppe": True, "track_hint": "OG-01", "vx": 0.0, "vy": 0.0},
                    {"class_name": "spark_hazard", "bbox": [0.465, 0.535, 0.535, 0.625], "confidence": 0.90, "track_hint": "IGN-01", "vx": 0.0, "vy": 0.0},
                ]
            if scenario == "missing_hardhat":
                return [
                    {"class_name": "person", "bbox": [0.605, 0.500, 0.668, 0.785], "confidence": 0.94, "has_hardhat": False, "has_vest": True, "has_fr_ppe": False, "track_hint": "OG-01", "vx": 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [0.672, 0.510, 0.722, 0.770], "confidence": 0.93, "has_hardhat": True, "has_vest": True, "has_fr_ppe": True, "track_hint": "OG-02", "vx": 0.0, "vy": 0.0},
                ]
            if scenario == "zone_breach":
                cycle = elapsed % 11.0
                p = min(1.0, cycle / 7.0)
                px = 0.64 - 0.19 * p
                return [
                    {"class_name": "person", "bbox": [round(px - 0.028, 4), 0.50, round(px + 0.028, 4), 0.76], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "has_fr_ppe": True, "track_hint": "OG-01", "vx": -0.032 if p < 0.9 else 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [0.672, 0.510, 0.722, 0.770], "confidence": 0.93, "has_hardhat": True, "has_vest": True, "has_fr_ppe": True, "track_hint": "OG-02", "vx": 0.0, "vy": 0.0},
                ]
            return [
                {"class_name": "person", "bbox": [0.605, 0.500, 0.668, 0.785], "confidence": 0.95, "has_hardhat": True, "has_vest": True, "has_fr_ppe": True, "track_hint": "OG-01", "vx": 0.0, "vy": 0.0},
                {"class_name": "person", "bbox": [0.672, 0.510, 0.722, 0.770], "confidence": 0.93, "has_hardhat": True, "has_vest": True, "has_fr_ppe": True, "track_hint": "OG-02", "vx": 0.0, "vy": 0.0},
            ]

        # 3. Healthcare Clinical Isolation Corridor
        if "healthcare_clinical" in uri:
            if scenario == "clinical_ppe_breach":
                return [
                    {"class_name": "person", "bbox": [0.692, 0.375, 0.768, 0.768], "confidence": 0.95, "has_hardhat": True, "has_vest": True, "has_clinical_ppe": False, "track_hint": "CL-01", "vx": 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [0.754, 0.392, 0.846, 0.805], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "has_clinical_ppe": True, "track_hint": "CL-02", "vx": 0.0, "vy": 0.0},
                ]
            if scenario == "biohazard_spill":
                cycle = elapsed % 11.0
                p = min(1.0, cycle / 6.5) if cycle < 6.5 else 1.0
                cx = 0.71 - 0.18 * p
                return [
                    {"class_name": "biohazard_spill", "bbox": [0.36, 0.68, 0.47, 0.78], "confidence": 0.91, "track_hint": "BIO-01", "vx": 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [round(cx - 0.032, 4), 0.42, round(cx + 0.032, 4), 0.78], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "has_clinical_ppe": True, "track_hint": "CL-01", "vx": -0.038 if cycle < 6.5 else 0.0, "vy": 0.015 if cycle < 6.5 else 0.0},
                ]
            if scenario == "zone_breach":
                cycle = elapsed % 11.0
                p = min(1.0, cycle / 7.0)
                cx = 0.71 - 0.21 * p
                return [
                    {"class_name": "person", "bbox": [round(cx - 0.032, 4), 0.42, round(cx + 0.032, 4), 0.79], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "has_clinical_ppe": True, "track_hint": "CL-01", "vx": -0.035 if p < 0.9 else 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [0.754, 0.392, 0.846, 0.805], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "has_clinical_ppe": True, "track_hint": "CL-02", "vx": 0.0, "vy": 0.0},
                ]
            return [
                {"class_name": "person", "bbox": [0.692, 0.375, 0.768, 0.768], "confidence": 0.95, "has_hardhat": True, "has_vest": True, "has_clinical_ppe": True, "track_hint": "CL-01", "vx": 0.0, "vy": 0.0},
                {"class_name": "person", "bbox": [0.754, 0.392, 0.846, 0.805], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "has_clinical_ppe": True, "track_hint": "CL-02", "vx": 0.0, "vy": 0.0},
            ]

        # 4. Environmental Containment & Treatment Yard
        if "environmental_facility" in uri:
            if scenario == "chemical_spill":
                cycle = elapsed % 11.0
                p = min(1.0, cycle / 6.5) if cycle < 6.5 else 1.0
                ex = 0.76 - 0.17 * p
                return [
                    {"class_name": "chemical_spill", "bbox": [0.43, 0.66, 0.55, 0.77], "confidence": 0.92, "track_hint": "SPL-01", "vx": 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [round(ex - 0.03, 4), 0.53, round(ex + 0.03, 4), 0.84], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "ENV-01", "vx": -0.036 if cycle < 6.5 else 0.0, "vy": 0.0},
                ]
            if scenario == "emission_plume":
                return [
                    {"class_name": "smoke_plume", "bbox": [0.24, 0.21, 0.40, 0.42], "confidence": 0.89, "track_hint": "EMS-01", "vx": 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [0.752, 0.530, 0.818, 0.845], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "ENV-01", "vx": 0.0, "vy": 0.0},
                ]
            if scenario == "zone_breach":
                cycle = elapsed % 11.0
                p = min(1.0, cycle / 7.0)
                ex = 0.72 - 0.24 * p
                return [
                    {"class_name": "person", "bbox": [round(ex - 0.03, 4), 0.36, round(ex + 0.03, 4), 0.62], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "ENV-01", "vx": -0.036 if p < 0.9 else 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [0.802, 0.610, 0.896, 0.920], "confidence": 0.95, "has_hardhat": True, "has_vest": True, "track_hint": "ENV-02", "vx": 0.0, "vy": 0.0},
                ]
            return [
                {"class_name": "person", "bbox": [0.752, 0.530, 0.818, 0.845], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "ENV-01", "vx": 0.0, "vy": 0.0},
                {"class_name": "person", "bbox": [0.802, 0.610, 0.896, 0.920], "confidence": 0.95, "has_hardhat": True, "has_vest": True, "track_hint": "ENV-02", "vx": 0.0, "vy": 0.0},
            ]

        # 5. Warehouse / Logistics Forklift Aisle
        if "warehouse_aisle" in uri:
            if scenario == "forklift_approach":
                cycle = elapsed % 11.0
                if cycle < 6.5:
                    p = cycle / 6.5
                    fx, fy = 0.45 - 0.05 * p, 0.54 + 0.12 * p
                    wx, wy = 0.63 - 0.14 * p, 0.67 + 0.02 * p
                    fvx, fvy = -0.014, 0.026
                    wvx, wvy = -0.038, 0.004
                else:
                    fx, fy = 0.40, 0.66
                    wx, wy = 0.52, 0.69
                    fvx, fvy, wvx, wvy = 0.0, 0.0, 0.0, 0.0
                return [
                    {"class_name": "forklift", "bbox": [round(fx - 0.05, 4), round(fy - 0.10, 4), round(fx + 0.05, 4), round(fy + 0.10, 4)], "confidence": 0.95, "track_hint": "FL-04", "vx": fvx, "vy": fvy},
                    {"class_name": "person", "bbox": [round(wx - 0.022, 4), round(wy - 0.09, 4), round(wx + 0.022, 4), round(wy + 0.09, 4)], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "W-201", "vx": wvx, "vy": wvy},
                    {"class_name": "person", "bbox": [0.648, 0.580, 0.686, 0.776], "confidence": 0.91, "has_hardhat": True, "has_vest": True, "track_hint": "W-202", "vx": 0.0, "vy": 0.0},
                ]
            if scenario == "zone_breach":
                return [
                    {"class_name": "forklift", "bbox": [0.395, 0.440, 0.492, 0.672], "confidence": 0.95, "track_hint": "FL-04", "vx": 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [0.460, 0.580, 0.500, 0.760], "confidence": 0.93, "has_hardhat": True, "has_vest": True, "track_hint": "W-201", "vx": -0.01, "vy": 0.0},
                ]
            if scenario == "missing_hardhat":
                return [
                    {"class_name": "forklift", "bbox": [0.395, 0.440, 0.492, 0.672], "confidence": 0.95, "track_hint": "FL-04", "vx": 0.0, "vy": 0.0},
                    {"class_name": "person", "bbox": [0.602, 0.578, 0.642, 0.774], "confidence": 0.93, "has_hardhat": False, "has_vest": False, "track_hint": "W-201", "vx": 0.0, "vy": 0.0},
                ]
            drift = 0.025 * math.sin(elapsed * 0.45)
            return [
                {"class_name": "forklift", "bbox": [0.395, round(0.440 + drift, 4), 0.492, round(0.672 + drift, 4)], "confidence": 0.95, "track_hint": "FL-04", "vx": 0.0, "vy": round(0.011 * math.cos(elapsed * 0.45), 4)},
                {"class_name": "person", "bbox": [0.602, 0.578, 0.642, 0.774], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "W-201", "vx": 0.0, "vy": 0.0},
                {"class_name": "person", "bbox": [0.648, 0.580, 0.686, 0.776], "confidence": 0.92, "has_hardhat": True, "has_vest": True, "track_hint": "W-202", "vx": 0.0, "vy": 0.0},
            ]

        # 6. Welding & Hot-Work Bay
        if "welding_bay" in uri:
            ents = [
                {"class_name": "person", "bbox": [0.422, 0.438, 0.515, 0.790], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "has_fr_ppe": True, "track_hint": "W-301", "vx": 0.0, "vy": 0.0},
                {"class_name": "person", "bbox": [0.576, 0.436, 0.680, 0.775], "confidence": 0.93, "has_hardhat": True, "has_vest": True, "has_fr_ppe": True, "track_hint": "W-302", "vx": 0.0, "vy": 0.0},
            ]
            if scenario == "hotwork_hazard":
                ents.append({"class_name": "spark_hazard", "bbox": [0.492, 0.535, 0.555, 0.625], "confidence": 0.90, "track_hint": "SPK-01", "vx": 0.0, "vy": 0.0})
            elif scenario == "gas_vapor_leak":
                ents.append({"class_name": "gas_plume", "bbox": [0.24, 0.48, 0.34, 0.64], "confidence": 0.89, "track_hint": "GAS-01", "vx": 0.0, "vy": 0.0})
            elif scenario == "missing_hardhat":
                ents[0]["has_hardhat"] = False
                ents[0]["has_fr_ppe"] = False
            elif scenario == "zone_breach":
                ents[0]["bbox"] = [0.275, 0.440, 0.345, 0.680]
                ents[0]["vx"] = -0.025
            return ents

        # 7. Loading Dock / General Gate
        if scenario == "zone_breach":
            return [
                {"class_name": "person", "bbox": [0.560, 0.560, 0.605, 0.740], "confidence": 0.93, "has_hardhat": True, "has_vest": True, "track_hint": "W-401", "vx": -0.025, "vy": 0.0},
                {"class_name": "person", "bbox": [0.758, 0.585, 0.806, 0.778], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "W-402", "vx": 0.0, "vy": 0.0},
            ]
        if scenario == "missing_hardhat":
            return [
                {"class_name": "person", "bbox": [0.735, 0.545, 0.780, 0.720], "confidence": 0.93, "has_hardhat": False, "has_vest": True, "track_hint": "W-401", "vx": 0.0, "vy": 0.0},
                {"class_name": "person", "bbox": [0.758, 0.585, 0.806, 0.778], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "W-402", "vx": 0.0, "vy": 0.0},
            ]
        if scenario == "forklift_approach":
            cycle = elapsed % 11.0
            p = min(1.0, cycle / 6.5) if cycle < 6.5 else 1.0
            return [
                {"class_name": "forklift", "bbox": [round(0.45 + 0.08 * p, 4), 0.58, round(0.55 + 0.08 * p, 4), 0.74], "confidence": 0.94, "track_hint": "FL-02", "vx": 0.024 if cycle < 6.5 else 0.0, "vy": 0.0},
                {"class_name": "person", "bbox": [round(0.75 - 0.14 * p, 4), 0.56, round(0.80 - 0.14 * p, 4), 0.74], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "W-401", "vx": -0.036 if cycle < 6.5 else 0.0, "vy": 0.0},
            ]
        return [
            {"class_name": "person", "bbox": [0.735, 0.545, 0.780, 0.720], "confidence": 0.94, "has_hardhat": True, "has_vest": True, "track_hint": "W-401", "vx": 0.0, "vy": 0.0},
            {"class_name": "person", "bbox": [0.758, 0.585, 0.806, 0.778], "confidence": 0.95, "has_hardhat": True, "has_vest": True, "track_hint": "W-402", "vx": 0.0, "vy": 0.0},
        ]

    async def process_camera_tick(self, cam: dict[str, Any], rules_map: dict[str, dict[str, Any]]) -> dict[str, Any]:
        cid = cam["id"]
        now_mono = time.monotonic()
        zones = json.loads(cam.get("zones_json") or "[]")
        source_type = cam.get("source_type", "simulated")
        industry = cam.get("industry") or "general"
        standard_framework = cam.get("standard_framework") or "osha_ansi"
        prof = get_industry_profile(industry)

        if source_type == "webcam":
            if cid in self._latest_state:
                return self._latest_state[cid]
            return {
                "camera_id": cid,
                "site_id": cam["site_id"],
                "industry": industry,
                "standard_framework": standard_framework,
                "name": cam["name"],
                "zone_name": cam["zone_name"],
                "status": cam["status"],
                "source_type": "webcam",
                "active_scenario": cam.get("active_scenario", "normal"),
                "risk_score": cam.get("last_risk_score", 10.0),
                "risk_state": cam.get("last_risk_state", "SAFE"),
                "zones": zones,
                "detections": [],
                "preemptive_events": [],
                "violations": [],
                "timestamp": utc_now_iso(),
            }

        entities = self._simulate_entities(cam, now_mono)
        eval_res = preemption_engine.evaluate_frame_risk(
            scope_id=cid,
            detections=entities,
            zones=zones,
            rules_by_code=rules_map,
            timestamp=now_mono,
            require_hardhat=bool(prof.get("require_hardhat", True)),
            require_vest=bool(prof.get("require_vest", True)),
            require_fr_ppe=bool(prof.get("require_fr_ppe", False)),
            require_clinical_ppe=bool(prof.get("require_clinical_ppe", False)),
            standard_framework=standard_framework,
        )

        # Render annotated JPEG snapshot in memory for MJPEG & snapshot endpoints
        base_img = self._get_base_image(cam)
        buf = io.BytesIO()
        canvas = base_img.copy().convert("RGBA")
        ov = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        draw = ImageDraw.Draw(ov)
        w, h = canvas.size
        font = _load_font(12)
        for z in zones:
            pts = [(p[0] * w, p[1] * h) for p in z.get("points", [])]
            if len(pts) >= 3:
                draw.polygon(pts, fill=(217, 119, 6, 28))
                for i in range(len(pts)):
                    _draw_dashed_line(draw, pts[i], pts[(i + 1) % len(pts)], (217, 119, 6, 175), width=2)
        for ev in eval_res["preemptive_events"]:
            vec = ev.get("vector")
            if vec:
                p1 = (vec[0] * w, vec[1] * h)
                p2 = (vec[2] * w, vec[3] * h)
                _draw_dashed_line(draw, p1, p2, (245, 158, 11, 240), width=3)
        hazard_classes = {"spark_hazard", "gas_plume", "biohazard_spill", "chemical_spill", "smoke_plume", "blocked_exit"}
        for det in eval_res["detections"]:
            b = det["bbox"]
            is_bad = (
                det.get("has_hardhat") is False
                or det.get("has_vest") is False
                or det.get("has_eye_ppe") is False
                or det.get("has_gloves") is False
                or det.get("has_respirator") is False
                or det.get("has_harness") is False
                or det.get("has_fr_ppe") is False
                or det.get("has_clinical_ppe") is False
                or det["class_name"] in hazard_classes
            )
            col = (220, 38, 38, 240) if is_bad else ((2, 132, 199, 230) if det["class_name"] == "forklift" else (16, 185, 129, 230))
            draw.rectangle([b[0] * w, b[1] * h, b[2] * w, b[3] * h], outline=col, width=2)
            draw.text((b[0] * w + 4, max(4, b[1] * h - 16)), det["class_name"], fill=(255, 255, 255, 255), font=font)
        Image.alpha_composite(canvas, ov).convert("RGB").save(buf, format="JPEG", quality=82)
        self._latest_jpeg[cid] = buf.getvalue()

        if abs(float(cam.get("last_risk_score", 0)) - eval_res["risk_score"]) >= 2.0 or cam.get("last_risk_state") != eval_res["risk_state"]:
            with get_conn() as conn:
                conn.execute(
                    "UPDATE cameras SET last_risk_score = ?, last_risk_state = ? WHERE id = ?",
                    (eval_res["risk_score"], eval_res["risk_state"], cid),
                )

        for item in eval_res["preemptive_events"] + eval_res["violations"]:
            await alert_engine.emit_alert(
                site_id=cam["site_id"],
                camera_id=cid,
                inspection_id=None,
                rule_code=item["rule_code"],
                severity=item["severity"],
                alert_kind=item["alert_kind"],
                title=item["title"],
                description=item["description"],
                zone_name=item.get("zone_name", cam["zone_name"]),
                tti_seconds=item.get("tti_seconds"),
                risk_score=eval_res["risk_score"],
                regulatory_ref=item["regulatory_ref"],
                standard_framework=item.get("standard_framework", standard_framework),
                violation_category=item.get("violation_category", ""),
                snapshot_url=f"/api/cameras/{cid}/snapshot",
            )

        packet = {
            "camera_id": cid,
            "site_id": cam["site_id"],
            "industry": industry,
            "standard_framework": standard_framework,
            "name": cam["name"],
            "zone_name": cam["zone_name"],
            "status": cam["status"],
            "source_type": source_type,
            "source_uri": cam["source_uri"],
            "active_scenario": cam.get("active_scenario", "normal"),
            "risk_score": eval_res["risk_score"],
            "risk_state": eval_res["risk_state"],
            "zones": zones,
            "detections": eval_res["detections"],
            "preemptive_events": eval_res["preemptive_events"],
            "violations": eval_res["violations"],
            "timestamp": utc_now_iso(),
        }
        self._latest_state[cid] = packet
        return packet

    async def ingest_external_frame(self, camera_id: str, jpeg_bytes: bytes, provider_cfg: dict[str, Any]) -> dict[str, Any] | None:
        """Analyze a live pushed frame from browser webcam or remote edge node."""
        with get_conn() as conn:
            cam_row = conn.execute(
                "SELECT c.*, COALESCE(s.industry, 'general') AS industry, "
                "COALESCE(s.standard_framework, 'osha_ansi') AS standard_framework "
                "FROM cameras c LEFT JOIN sites s ON c.site_id = s.id WHERE c.id = ?",
                (camera_id,),
            ).fetchone()
            rules_rows = conn.execute("SELECT * FROM safety_rules").fetchall()
        if not cam_row:
            return None
        cam = dict(cam_row)
        industry = cam.get("industry") or "general"
        standard_framework = cam.get("standard_framework") or "osha_ansi"
        prof = get_industry_profile(industry)
        rules_map = {r["code"]: dict(r) for r in rules_rows}
        zones = json.loads(cam.get("zones_json") or "[]")

        with Image.open(io.BytesIO(jpeg_bytes)) as im:
            pil_img = im.convert("RGB")

        vision = analyze_image(
            pil_img,
            context={"camera_id": camera_id, "industry": industry, "standard_framework": standard_framework},
            provider_cfg=provider_cfg,
        )
        eval_res = preemption_engine.evaluate_frame_risk(
            scope_id=camera_id,
            detections=vision["detections"],
            zones=zones,
            rules_by_code=rules_map,
            timestamp=time.monotonic(),
            require_hardhat=bool(prof.get("require_hardhat", True)),
            require_vest=bool(prof.get("require_vest", True)),
            require_fr_ppe=bool(prof.get("require_fr_ppe", False)),
            require_clinical_ppe=bool(prof.get("require_clinical_ppe", False)),
            standard_framework=standard_framework,
        )
        self._latest_jpeg[camera_id] = jpeg_bytes

        with get_conn() as conn:
            conn.execute(
                "UPDATE cameras SET last_risk_score = ?, last_risk_state = ?, status = 'ONLINE' WHERE id = ?",
                (eval_res["risk_score"], eval_res["risk_state"], camera_id),
            )

        for item in eval_res["preemptive_events"] + eval_res["violations"]:
            await alert_engine.emit_alert(
                site_id=cam["site_id"],
                camera_id=camera_id,
                inspection_id=None,
                rule_code=item["rule_code"],
                severity=item["severity"],
                alert_kind=item["alert_kind"],
                title=item["title"],
                description=item["description"],
                zone_name=item.get("zone_name", cam["zone_name"]),
                tti_seconds=item.get("tti_seconds"),
                risk_score=eval_res["risk_score"],
                regulatory_ref=item["regulatory_ref"],
                standard_framework=item.get("standard_framework", standard_framework),
                violation_category=item.get("violation_category", ""),
                snapshot_url=f"/api/cameras/{camera_id}/snapshot",
            )

        packet = {
            "camera_id": camera_id,
            "site_id": cam["site_id"],
            "industry": industry,
            "standard_framework": standard_framework,
            "name": cam["name"],
            "zone_name": cam["zone_name"],
            "status": "ONLINE",
            "source_type": cam["source_type"],
            "source_uri": cam["source_uri"],
            "active_scenario": cam.get("active_scenario", "normal"),
            "risk_score": eval_res["risk_score"],
            "risk_state": eval_res["risk_state"],
            "zones": zones,
            "detections": eval_res["detections"],
            "preemptive_events": eval_res["preemptive_events"],
            "violations": eval_res["violations"],
            "provider_used": vision["provider_used"],
            "timestamp": utc_now_iso(),
        }
        self._latest_state[camera_id] = packet
        await self.broadcast({"type": "telemetry", "timestamp": packet["timestamp"], "cameras": [packet]})
        return packet

    def probe_external_stream(self, uri: str) -> tuple[bool, str]:
        """Attempt brief PyAV pull of external RTSP/HTTP stream; never hang."""
        try:
            with av.open(uri, timeout=2.0) as container:
                for _ in container.decode(video=0):
                    return (True, "ONLINE")
        except Exception as exc:
            logger.info("External stream %s unreachable (%s); marking OFFLINE cleanly", uri, exc)
        return (False, "OFFLINE")

    def get_camera_snapshot_bytes(self, camera_id: str) -> bytes | None:
        if camera_id in self._latest_jpeg:
            return self._latest_jpeg[camera_id]
        with get_conn() as conn:
            row = conn.execute("SELECT * FROM cameras WHERE id = ?", (camera_id,)).fetchone()
        if not row:
            return None
        img = self._get_base_image(dict(row))
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=85)
        return buf.getvalue()

    async def mjpeg_generator(self, camera_id: str) -> AsyncIterator[bytes]:
        while True:
            jpg = self.get_camera_snapshot_bytes(camera_id)
            if jpg is None:
                break
            yield b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(jpg)).encode("ascii") + b"\r\n\r\n" + jpg + b"\r\n"
            await asyncio.sleep(0.5)

    async def run_loop(self, stop_event: asyncio.Event, tick_sec: float = 0.5) -> None:
        """Main background telemetry loop for all active cameras."""
        alert_engine.set_broadcaster(self.broadcast)
        while not stop_event.is_set():
            try:
                with get_conn() as conn:
                    cams = [dict(r) for r in conn.execute(
                        "SELECT c.*, COALESCE(s.industry, 'general') AS industry, "
                        "COALESCE(s.standard_framework, 'osha_ansi') AS standard_framework "
                        "FROM cameras c LEFT JOIN sites s ON c.site_id = s.id WHERE c.status = 'ONLINE'"
                    ).fetchall()]
                    rules_map = {r["code"]: dict(r) for r in conn.execute("SELECT * FROM safety_rules").fetchall()}

                packets: list[dict[str, Any]] = []
                for cam in cams:
                    pkt = await self.process_camera_tick(cam, rules_map)
                    packets.append(pkt)

                if packets and self._ws_clients:
                    await self.broadcast({
                        "type": "telemetry",
                        "timestamp": utc_now_iso(),
                        "cameras": packets,
                    })
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.warning("StreamManager tick error: %s", exc)

            try:
                await asyncio.wait_for(stop_event.wait(), timeout=tick_sec)
            except asyncio.TimeoutError:
                pass


stream_manager = StreamManager()
