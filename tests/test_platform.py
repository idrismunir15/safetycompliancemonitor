"""Comprehensive unit and live-server E2E verification suite for multi-industry AegisHSE."""

from __future__ import annotations

import asyncio
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import uuid
from pathlib import Path

from PIL import Image, ImageDraw
import websocket

# Point test process to an isolated temporary SQLite database
TEST_DB = Path(tempfile.gettempdir()) / f"aegis_hse_test_{os.getpid()}.db"
os.environ["AEGIS_DB_PATH"] = str(TEST_DB)

from backend.config import BASE_DIR, SAMPLES_DIR  # noqa: E402
from backend.database import get_conn, init_db, seed_db  # noqa: E402
from backend.services.alert_engine import AlertEngine  # noqa: E402
from backend.services.hse_agent import hse_agent  # noqa: E402
from backend.services.media_generator import ensure_sample_videos  # noqa: E402
from backend.services.preemption_engine import PreemptionEngine  # noqa: E402
from backend.services.stream_manager import StreamManager  # noqa: E402


def _multipart_body(field_name: str, filename: str, content_type: str, file_bytes: bytes, extra_fields: dict[str, str] | None = None) -> tuple[bytes, str]:
    boundary = f"----AegisBoundary{uuid.uuid4().hex[:12]}"
    parts: list[bytes] = []
    if extra_fields:
        for k, v in extra_fields.items():
            parts.append(
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8")
            )
    parts.append(
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field_name}\"; filename=\"{filename}\"\r\n"
        f"Content-Type: {content_type}\r\n\r\n".encode("utf-8")
        + file_bytes
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


class TestAegisUnitAndServices(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if TEST_DB.exists():
            TEST_DB.unlink()
        init_db()
        seed_db()
        ensure_sample_videos()

    @classmethod
    def tearDownClass(cls) -> None:
        for p in (TEST_DB, Path(f"{TEST_DB}-wal"), Path(f"{TEST_DB}-shm")):
            if p.exists():
                p.unlink()

    def test_01_database_seed_and_multi_industry_sites(self) -> None:
        with get_conn() as conn:
            sites = [dict(r) for r in conn.execute("SELECT id, industry, standard_framework FROM sites").fetchall()]
            cams = conn.execute("SELECT id FROM cameras").fetchall()
            rules = conn.execute("SELECT code FROM safety_rules").fetchall()
        industries = {s["industry"] for s in sites}
        frameworks = {s["standard_framework"] for s in sites}
        self.assertTrue({"construction", "oil_gas", "healthcare", "environment", "logistics"}.issubset(industries))
        self.assertTrue({"osha_ansi", "nuprc_nesrea", "who_cdc_ipc", "iso_global"}.issubset(frameworks))
        self.assertEqual(len(cams), 7)
        self.assertGreaterEqual(len(rules), 16)

    def test_02_preemption_kinematics_tti(self) -> None:
        engine = PreemptionEngine()
        zones = [{
            "id": "z1",
            "name": "Crane Swing Zone",
            "type": "exclusion",
            "points": [[0.2, 0.3], [0.5, 0.3], [0.5, 0.7], [0.2, 0.7]],
            "buffer_dist": 0.05,
        }]
        res_approaching = engine.evaluate_frame_risk(
            scope_id="test-cam",
            detections=[{
                "class_name": "person",
                "bbox": [0.60, 0.45, 0.64, 0.60],
                "has_hardhat": True,
                "has_vest": True,
                "track_hint": "W-1",
                "vx": -0.05,
                "vy": 0.0,
            }],
            zones=zones,
            timestamp=10.0,
        )
        self.assertEqual(res_approaching["risk_state"], "PREEMPTIVE")
        self.assertTrue(len(res_approaching["preemptive_events"]) >= 1)
        tti = res_approaching["preemptive_events"][0]["tti_seconds"]
        self.assertGreater(tti, 0.5)
        self.assertLessEqual(tti, 4.5)

        engine.reset_scope("test-cam-safe")
        res_safe = engine.evaluate_frame_risk(
            scope_id="test-cam-safe",
            detections=[{
                "class_name": "person",
                "bbox": [0.70, 0.45, 0.74, 0.60],
                "has_hardhat": True,
                "has_vest": True,
                "track_hint": "W-2",
                "vx": 0.04,
                "vy": 0.0,
            }],
            zones=zones,
            timestamp=10.0,
        )
        self.assertEqual(res_safe["risk_state"], "SAFE")
        self.assertEqual(len(res_safe["preemptive_events"]), 0)

    def test_03_multi_industry_hazards_and_preemption(self) -> None:
        engine = PreemptionEngine()
        # Oil & Gas vapor plume + approaching technician
        og_res = engine.evaluate_frame_risk(
            scope_id="test-og",
            detections=[
                {"class_name": "gas_plume", "bbox": [0.35, 0.45, 0.45, 0.60], "track_hint": "GAS-1"},
                {"class_name": "person", "bbox": [0.58, 0.45, 0.62, 0.65], "has_hardhat": True, "has_fr_ppe": False, "vx": -0.05, "vy": 0.0, "track_hint": "OG-1"},
            ],
            zones=[],
            timestamp=1.0,
            require_hardhat=True,
            require_vest=False,
            require_fr_ppe=True,
        )
        codes = {v["rule_code"] for v in og_res["violations"]}
        self.assertIn("OG_GAS_VAPOR", codes)
        self.assertIn("OG_FR_PPE", codes)
        self.assertTrue(any(e["rule_code"] == "OG_GAS_VAPOR" for e in og_res["preemptive_events"]))

        # Healthcare missing clinical PPE + biohazard spill
        hc_res = engine.evaluate_frame_risk(
            scope_id="test-hc",
            detections=[
                {"class_name": "biohazard_spill", "bbox": [0.30, 0.65, 0.40, 0.75], "track_hint": "BIO-1"},
                {"class_name": "person", "bbox": [0.55, 0.60, 0.60, 0.78], "has_clinical_ppe": False, "vx": -0.04, "vy": 0.0, "track_hint": "CL-1"},
            ],
            zones=[],
            timestamp=1.0,
            require_hardhat=False,
            require_vest=False,
            require_clinical_ppe=True,
        )
        hc_codes = {v["rule_code"] for v in hc_res["violations"]}
        self.assertIn("HC_CLINICAL_PPE", hc_codes)
        self.assertIn("HC_BIOHAZARD_SPILL", hc_codes)
        self.assertTrue(any(e["rule_code"] == "HC_BIOHAZARD_SPILL" for e in hc_res["preemptive_events"]))

    def test_04_alert_deduplication_and_lifecycle(self) -> None:
        eng = AlertEngine()

        async def _run():
            a1 = await eng.emit_alert(
                site_id="site-alpha",
                camera_id="cam-01",
                inspection_id=None,
                rule_code="PPE_HARDHAT",
                severity="HIGH",
                alert_kind="VIOLATION",
                title="Test Hardhat Alert",
                description="First detection",
                zone_name="Bay A",
                cooldown_sec=30,
            )
            a2 = await eng.emit_alert(
                site_id="site-alpha",
                camera_id="cam-01",
                inspection_id=None,
                rule_code="PPE_HARDHAT",
                severity="HIGH",
                alert_kind="VIOLATION",
                title="Test Hardhat Alert",
                description="Duplicate within cooldown",
                zone_name="Bay A",
                cooldown_sec=30,
            )
            self.assertIsNotNone(a1)
            self.assertIsNone(a2)
            self.assertIn("Zone Safety Lead", a1["routed_targets"])

            ack = await eng.update_alert_status(a1["id"], "ACKNOWLEDGED", "Unit Tester")
            self.assertEqual(ack["status"], "ACKNOWLEDGED")
            res = await eng.update_alert_status(a1["id"], "RESOLVED", "Unit Tester")
            self.assertEqual(res["status"], "RESOLVED")

        asyncio.run(_run())

    def test_05_hse_agent_photo_and_video_inspection(self) -> None:
        async def _run():
            img_res = await hse_agent.inspect_media(
                file_path=SAMPLES_DIR / "oil_gas_refinery.jpg",
                media_type="image",
                source_filename="oil_gas_refinery.jpg",
                input_media_url="/media/samples/oil_gas_refinery.jpg",
                site_id="site-oilgas",
                camera_id="cam-03",
                industry="oil_gas",
                create_alerts=False,
            )
            self.assertEqual(img_res["industry"], "oil_gas")
            self.assertGreaterEqual(img_res["compliance_score"], 0.0)
            self.assertIn("Oil, Gas & Petrochemical", img_res["report_markdown"])

            vid_res = await hse_agent.inspect_media(
                file_path=SAMPLES_DIR / "sample_oilgas_leak_preemption.mp4",
                media_type="video",
                source_filename="sample_oilgas_leak_preemption.mp4",
                input_media_url="/media/samples/sample_oilgas_leak_preemption.mp4",
                site_id="site-oilgas",
                camera_id="cam-03",
                industry="oil_gas",
                create_alerts=False,
            )
            self.assertGreater(len(vid_res["timeline"]), 3)
            self.assertGreaterEqual(vid_res["preemptive_count"], 1)
            self.assertIn("NUPRC EGASPIN", vid_res["report_markdown"])

        asyncio.run(_run())

    def test_06_all_seven_normal_cameras_remain_safe(self) -> None:
        async def _run():
            mgr = StreamManager()
            with get_conn() as conn:
                cams = [dict(r) for r in conn.execute(
                    "SELECT c.*, COALESCE(s.industry, 'general') AS industry, "
                    "COALESCE(s.standard_framework, 'osha_ansi') AS standard_framework "
                    "FROM cameras c LEFT JOIN sites s ON c.site_id = s.id ORDER BY c.id"
                ).fetchall()]
                rules_map = {r["code"]: dict(r) for r in conn.execute("SELECT * FROM safety_rules").fetchall()}
            self.assertEqual(len(cams), 7)
            for cam in cams:
                cam["active_scenario"] = "normal"
                pkt = await mgr.process_camera_tick(cam, rules_map)
                self.assertEqual(pkt["risk_state"], "SAFE", f"{cam['id']} should be SAFE in normal mode, got {pkt}")
                self.assertEqual(len(pkt["violations"]), 0, f"{cam['id']} had unexpected violations: {pkt['violations']}")
                self.assertEqual(len(pkt["preemptive_events"]), 0, f"{cam['id']} had unexpected preemptive events: {pkt['preemptive_events']}")

        asyncio.run(_run())

    def test_07_standard_framework_clause_resolution_and_granular_ppe(self) -> None:
        engine = PreemptionEngine()
        dets = [
            {
                "class_name": "person",
                "bbox": [0.40, 0.40, 0.48, 0.72],
                "has_hardhat": True,
                "has_vest": True,
                "has_eye_ppe": False,
                "has_gloves": False,
                "has_respirator": False,
                "has_harness": False,
                "track_hint": "P-GRAN",
            },
            {
                "class_name": "blocked_exit",
                "bbox": [0.75, 0.60, 0.85, 0.85],
                "track_hint": "EXIT-1",
            },
        ]
        res_iso = engine.evaluate_frame_risk(
            scope_id="gran-iso",
            detections=dets,
            zones=[],
            timestamp=1.0,
            standard_framework="iso_global",
        )
        codes = {v["rule_code"] for v in res_iso["violations"]}
        self.assertEqual(codes, {"PPE_EYE", "PPE_GLOVES", "PPE_RESPIRATOR", "PPE_HARNESS", "HOUSEKEEPING_OBST"})
        by_code = {v["rule_code"]: v for v in res_iso["violations"]}
        self.assertIn("ISO 16321", by_code["PPE_EYE"]["regulatory_ref"])
        self.assertEqual(by_code["PPE_EYE"]["standard_framework"], "iso_global")
        self.assertEqual(by_code["PPE_EYE"]["violation_category"], "ppe")
        self.assertEqual(by_code["HOUSEKEEPING_OBST"]["violation_category"], "housekeeping")

        engine.reset_scope("gran-uk")
        res_uk = engine.evaluate_frame_risk(
            scope_id="gran-uk",
            detections=[{"class_name": "person", "bbox": [0.40, 0.40, 0.48, 0.72], "has_harness": False, "track_hint": "P-UK"}],
            zones=[],
            timestamp=1.0,
            standard_framework="uk_hse",
        )
        self.assertIn("Work at Height", res_uk["violations"][0]["regulatory_ref"])



class TestAegisLiveServerE2E(unittest.TestCase):
    PORT = 18124
    BASE_URL = f"http://127.0.0.1:{PORT}"
    WS_URL = f"ws://127.0.0.1:{PORT}/ws/live"
    proc: subprocess.Popen | None = None
    e2e_db = Path(tempfile.gettempdir()) / f"aegis_hse_e2e_{os.getpid()}.db"

    @classmethod
    def setUpClass(cls) -> None:
        if cls.e2e_db.exists():
            cls.e2e_db.unlink()
        env = dict(os.environ)
        env["AEGIS_DB_PATH"] = str(cls.e2e_db)
        cls.proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "backend.app:app", "--host", "127.0.0.1", "--port", str(cls.PORT), "--ws", "wsproto"],
            cwd=str(BASE_DIR),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        deadline = time.time() + 15.0
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(f"{cls.BASE_URL}/api/health", timeout=1.0) as resp:
                    if resp.status == 200:
                        return
            except Exception:
                time.sleep(0.25)
        raise RuntimeError("Live server failed to start in time")

    @classmethod
    def tearDownClass(cls) -> None:
        if cls.proc is not None:
            cls.proc.terminate()
            try:
                cls.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                cls.proc.kill()
            if cls.proc.stdout:
                cls.proc.stdout.close()
            if cls.proc.stderr:
                cls.proc.stderr.close()
        for p in (cls.e2e_db, Path(f"{cls.e2e_db}-wal"), Path(f"{cls.e2e_db}-shm")):
            if p.exists():
                p.unlink()

    def _request_json(self, method: str, path: str, payload: dict | None = None, headers: dict[str, str] | None = None) -> object:
        hdrs = dict(headers or {})
        data = None
        if payload is not None:
            hdrs["Content-Type"] = "application/json"
            data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(f"{self.BASE_URL}{path}", data=data, headers=hdrs, method=method)
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def test_01_industries_sites_and_custom_rules(self) -> None:
        industries = self._request_json("GET", "/api/industries")
        ids = {i["id"] for i in industries}
        self.assertTrue({"construction", "oil_gas", "healthcare", "environment", "logistics", "general"}.issubset(ids))

        # Register custom industry facility (mining)
        site = self._request_json("POST", "/api/sites", {
            "name": "Copper Ridge Mine Pit 2",
            "industry": "mining",
            "facility_type": "Open-Pit Extraction",
            "location": "Atacama Sector",
        })
        self.assertEqual(site["industry"], "mining")

        # Create and delete custom policy
        rule = self._request_json("POST", "/api/rules", {
            "code": "MIN_DUST_MASK",
            "name": "Silica Respirator Compliance",
            "description": "Verify P100 dust respirator compliance near crusher.",
            "regulatory_ref": "MSHA 30 CFR 56.5005",
            "industry": "mining",
            "severity": "HIGH",
        })
        self.assertEqual(rule["code"], "MIN_DUST_MASK")
        deleted = self._request_json("DELETE", f"/api/rules/{rule['id']}")
        self.assertTrue(deleted["deleted"])

    def test_02_multi_industry_scenarios_and_ws_stream(self) -> None:
        # Healthcare clinical PPE breach
        hc_pkt = self._request_json("POST", "/api/cameras/cam-05/scenario", {"scenario": "clinical_ppe_breach"})
        self.assertTrue(any(v["rule_code"] == "HC_CLINICAL_PPE" for v in hc_pkt["violations"]))

        # Environment chemical spill + emission plume
        env_pkt = self._request_json("POST", "/api/cameras/cam-06/scenario", {"scenario": "chemical_spill"})
        self.assertTrue(any(v["rule_code"] == "ENV_SPILL_RUNOFF" for v in env_pkt["violations"]))

        # Oil & Gas vapor leak over live WebSocket
        ws = websocket.create_connection(self.WS_URL, timeout=5)
        try:
            self._request_json("POST", "/api/cameras/cam-03/scenario", {"scenario": "gas_vapor_leak"})
            saw_gas = False
            deadline = time.time() + 5.0
            while time.time() < deadline:
                msg = json.loads(ws.recv())
                if msg.get("type") == "telemetry":
                    for pkt in msg.get("cameras", []):
                        if pkt.get("camera_id") == "cam-03" and pkt.get("preemptive_events"):
                            saw_gas = True
                            break
                if saw_gas:
                    break
            self.assertTrue(saw_gas, "Expected WebSocket PREEMPTIVE gas exposure event on cam-03")
        finally:
            ws.close()

    def test_03_media_inspection_and_scaas_api(self) -> None:
        vid_insp = self._request_json("POST", "/api/inspections/analyze-sample", {
            "sample_id": "sample_oilgas_leak_preemption",
            "site_id": "site-oilgas",
            "industry": "oil_gas",
        })
        self.assertEqual(vid_insp["industry"], "oil_gas")
        self.assertGreater(len(vid_insp["timeline"]), 3)

        # SCaaS external inspect with X-API-Key
        img_bytes = (SAMPLES_DIR / "healthcare_clinical.jpg").read_bytes()
        body, ctype = _multipart_body("file", "healthcare_clinical.jpg", "image/jpeg", img_bytes, {"industry": "healthcare"})
        issued = self._request_json("POST", "/api/api-keys", {"name": "Hospital IPC Bridge", "site_id": "site-healthcare"})
        req = urllib.request.Request(
            f"{self.BASE_URL}/api/v1/inspect",
            data=body,
            headers={"Content-Type": ctype, "X-API-Key": issued["api_key"]},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            res = json.loads(resp.read().decode("utf-8"))
        self.assertEqual(res["industry"], "healthcare")

        chat = self._request_json("POST", "/api/agent/chat", {"message": "Explain applicable API, CDC, and ISO 14001 standards."})
        self.assertIn("ISO 14001", chat["content"])

    def test_04_standards_flagging_and_inspection_recalc(self) -> None:
        stds = self._request_json("GET", "/api/standards")
        fw_ids = {f["id"] for f in stds["frameworks"]}
        self.assertEqual(fw_ids, {"osha_ansi", "iso_global", "iogp_api", "nuprc_nesrea", "uk_hse", "who_cdc_ipc"})
        self.assertIn("PPE_EYE", stds["catalog"])
        self.assertIn("HOUSEKEEPING_OBST", stds["catalog"])

        rules_nuprc = self._request_json("GET", "/api/rules?standard_framework=nuprc_nesrea")
        by_code = {r["code"]: r for r in rules_nuprc}
        self.assertIn("NUPRC", by_code["OG_FR_PPE"]["resolved_standard"])

        patched_site = self._request_json("PATCH", "/api/sites/site-alpha", {"standard_framework": "iso_global"})
        self.assertEqual(patched_site["standard_framework"], "iso_global")
        reverted = self._request_json("PATCH", "/api/sites/site-alpha", {"standard_framework": "osha_ansi"})
        self.assertEqual(reverted["standard_framework"], "osha_ansi")

        insp = self._request_json("POST", "/api/inspections/analyze-sample", {
            "sample_id": "sample_crane_ppe_audit",
            "site_id": "site-alpha",
            "industry": "construction",
            "standard_framework": "uk_hse",
            "create_alerts": False,
        })
        self.assertEqual(insp["standard_framework"], "uk_hse")
        orig_score = insp["compliance_score"]
        orig_findings_count = len(insp["findings"])

        flagged = self._request_json("POST", "/api/alerts/flag", {
            "site_id": "site-alpha",
            "camera_id": "cam-01",
            "inspection_id": insp["id"],
            "violation_category": "ppe",
            "rule_code": "PPE_EYE",
            "standard_framework": "iso_global",
            "severity": "HIGH",
            "title": "Grinding Crew Without Safety Goggles",
            "description": "Operator performing rebar cutting without eye protection.",
            "zone_name": "North Crane Pad",
            "flagged_by": "Lead HSE Auditor",
        })
        self.assertEqual(flagged["alert"]["alert_kind"], "MANUAL_FLAG")
        self.assertEqual(flagged["alert"]["violation_category"], "ppe")
        self.assertEqual(flagged["alert"]["standard_framework"], "iso_global")
        self.assertIn("ISO 16321", flagged["alert"]["regulatory_ref"])
        self.assertIsNotNone(flagged["inspection"])
        self.assertEqual(len(flagged["inspection"]["findings"]), orig_findings_count + 1)
        self.assertLess(flagged["inspection"]["compliance_score"], orig_score)
        self.assertIn("Grinding Crew Without Safety Goggles", flagged["inspection"]["report_markdown"])

        ppe_filtered = self._request_json("GET", "/api/alerts?category=ppe&standard_framework=iso_global")
        self.assertTrue(any(a["id"] == flagged["alert"]["id"] for a in ppe_filtered))

        # Verify overview KPI & CSV export include new fields
        overview = self._request_json("GET", "/api/reports/overview")
        self.assertGreaterEqual(overview["kpis"]["ppe_violations"], 1)
        with urllib.request.urlopen(f"{self.BASE_URL}/api/reports/export?format=csv", timeout=10) as resp:
            csv_header = resp.read().decode("utf-8").splitlines()[0]
        self.assertIn("standard_framework", csv_header)
        self.assertIn("violation_category", csv_header)


if __name__ == "__main__":
    unittest.main(verbosity=2)
