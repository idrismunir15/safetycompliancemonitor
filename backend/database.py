"""SQLite database initialization, safe migrations, connection helper, and multi-industry seeding."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Iterator

from backend.config import DB_PATH, DEFAULT_PROVIDER_CONFIG


def utc_now_iso(offset_seconds: int = 0) -> str:
    """Return ISO-8601 UTC timestamp string."""
    dt = datetime.now(timezone.utc) + timedelta(seconds=offset_seconds)
    return dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def hash_api_key(raw_key: str) -> str:
    """Hash a raw SCaaS API key using SHA-256."""
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    """Yield a SQLite connection configured with WAL mode and Row factory."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS sites (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    industry TEXT NOT NULL DEFAULT 'general',
    standard_framework TEXT NOT NULL DEFAULT 'osha_ansi',
    facility_type TEXT NOT NULL,
    location TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cameras (
    id TEXT PRIMARY KEY,
    site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    zone_name TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'simulated',
    source_uri TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ONLINE',
    fps REAL NOT NULL DEFAULT 2.0,
    zones_json TEXT NOT NULL DEFAULT '[]',
    active_scenario TEXT NOT NULL DEFAULT 'normal',
    last_risk_score REAL NOT NULL DEFAULT 12.0,
    last_risk_state TEXT NOT NULL DEFAULT 'SAFE',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS safety_rules (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    regulatory_ref TEXT NOT NULL,
    industry TEXT NOT NULL DEFAULT 'all',
    category TEXT NOT NULL DEFAULT 'general',
    severity TEXT NOT NULL,
    preemptive_threshold_sec REAL NOT NULL DEFAULT 4.5,
    cooldown_sec INTEGER NOT NULL DEFAULT 25,
    enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS inspections (
    id TEXT PRIMARY KEY,
    site_id TEXT REFERENCES sites(id) ON DELETE SET NULL,
    camera_id TEXT REFERENCES cameras(id) ON DELETE SET NULL,
    industry TEXT NOT NULL DEFAULT 'general',
    standard_framework TEXT NOT NULL DEFAULT 'osha_ansi',
    media_type TEXT NOT NULL,
    source_filename TEXT NOT NULL,
    input_media_url TEXT NOT NULL,
    annotated_media_url TEXT NOT NULL,
    provider_used TEXT NOT NULL,
    compliance_score REAL NOT NULL,
    risk_state TEXT NOT NULL,
    raw_detections_count INTEGER NOT NULL DEFAULT 0,
    deduped_violations_count INTEGER NOT NULL DEFAULT 0,
    preemptive_count INTEGER NOT NULL DEFAULT 0,
    summary_text TEXT NOT NULL,
    report_markdown TEXT NOT NULL,
    findings_json TEXT NOT NULL DEFAULT '[]',
    timeline_json TEXT NOT NULL DEFAULT '[]',
    agent_steps_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    site_id TEXT REFERENCES sites(id) ON DELETE SET NULL,
    camera_id TEXT REFERENCES cameras(id) ON DELETE SET NULL,
    inspection_id TEXT REFERENCES inspections(id) ON DELETE SET NULL,
    rule_code TEXT NOT NULL,
    severity TEXT NOT NULL,
    alert_kind TEXT NOT NULL DEFAULT 'VIOLATION',
    violation_category TEXT NOT NULL DEFAULT 'general',
    standard_framework TEXT NOT NULL DEFAULT 'osha_ansi',
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    zone_name TEXT NOT NULL,
    tti_seconds REAL,
    risk_score REAL NOT NULL DEFAULT 50.0,
    regulatory_ref TEXT NOT NULL DEFAULT '',
    snapshot_url TEXT NOT NULL DEFAULT '',
    routed_targets_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    acknowledged_by TEXT,
    escalated INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    channel_type TEXT NOT NULL,
    endpoint_url TEXT NOT NULL DEFAULT '',
    min_severity TEXT NOT NULL DEFAULT 'MEDIUM',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_deliveries (
    id TEXT PRIMARY KEY,
    alert_id TEXT NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    channel_id TEXT REFERENCES alert_channels(id) ON DELETE SET NULL,
    channel_name TEXT NOT NULL,
    channel_type TEXT NOT NULL,
    delivery_status TEXT NOT NULL,
    response_code INTEGER,
    detail TEXT NOT NULL DEFAULT '',
    delivered_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    site_id TEXT REFERENCES sites(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    last_used_at TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_messages (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    context_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alerts_status_created ON alerts(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_camera_created ON alerts(camera_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inspections_created ON inspections(created_at DESC);
"""


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    cols = {r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def init_db() -> None:
    """Create database tables and indexes, applying idempotent column migrations if needed."""
    with get_conn() as conn:
        conn.executescript(SCHEMA_SQL)
        _ensure_column(conn, "sites", "industry", "TEXT NOT NULL DEFAULT 'general'")
        _ensure_column(conn, "sites", "standard_framework", "TEXT NOT NULL DEFAULT 'osha_ansi'")
        _ensure_column(conn, "safety_rules", "industry", "TEXT NOT NULL DEFAULT 'all'")
        _ensure_column(conn, "safety_rules", "category", "TEXT NOT NULL DEFAULT 'general'")
        _ensure_column(conn, "inspections", "industry", "TEXT NOT NULL DEFAULT 'general'")
        _ensure_column(conn, "inspections", "standard_framework", "TEXT NOT NULL DEFAULT 'osha_ansi'")
        _ensure_column(conn, "alerts", "violation_category", "TEXT NOT NULL DEFAULT 'general'")
        _ensure_column(conn, "alerts", "standard_framework", "TEXT NOT NULL DEFAULT 'osha_ansi'")


def seed_db() -> None:
    """Seed multi-industry sites with assigned compliance standard frameworks, cameras, 16 rules, and alerts."""
    now = utc_now_iso()
    with get_conn() as conn:
        existing_sites = conn.execute("SELECT COUNT(*) FROM sites").fetchone()[0]
        if existing_sites > 0:
            return

        # 1. Multi-Industry Sites with Standard Frameworks
        sites = [
            ("site-alpha", "Apex Structural — Crane Yard Alpha", "construction", "osha_ansi", "Heavy Civil & Steel Construction", "Houston Industrial Corridor, TX", "America/Chicago", "ACTIVE", now),
            ("site-oilgas", "Delta Energy — Refinery Unit 4", "oil_gas", "nuprc_nesrea", "Upstream / Refining Process Plant", "Port Harcourt Process Terminal", "Africa/Lagos", "ACTIVE", now),
            ("site-healthcare", "St. Jude Regional — Clinical Wing B", "healthcare", "who_cdc_ipc", "Hospital Isolation & Diagnostics", "Boston Medical District, MA", "America/New_York", "ACTIVE", now),
            ("site-environment", "GreenShield EHS — Containment Basin", "environment", "iso_global", "Water Treatment & Chemical Bunding", "Rotterdam Environmental Zone 4", "Europe/Amsterdam", "ACTIVE", now),
            ("site-beta", "Meridian Hub — Automated Depot B", "logistics", "osha_ansi", "High-Bay Logistics & Freight", "Chicago Logistics Park, IL", "America/Chicago", "ACTIVE", now),
        ]
        conn.executemany(
            "INSERT INTO sites (id, name, industry, standard_framework, facility_type, location, timezone, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            sites,
        )

        # 2. Calibrated Multi-Industry Cameras (all strictly SAFE in normal mode)
        cameras = [
            (
                "cam-01",
                "site-alpha",
                "CAM-01 · Overhead Crane Yard",
                "Gantry Crane Bay A",
                "simulated",
                "/media/samples/crane_yard.jpg",
                "ONLINE",
                2.0,
                json.dumps([
                    {
                        "id": "zone-crane-drop",
                        "name": "Crane Swing Exclusion Zone",
                        "type": "exclusion",
                        "points": [[0.14, 0.30], [0.66, 0.28], [0.82, 0.65], [0.18, 0.68]],
                        "buffer_dist": 0.07,
                    }
                ]),
                "normal",
                12.0,
                "SAFE",
                now,
            ),
            (
                "cam-02",
                "site-alpha",
                "CAM-02 · Site Access & Dock Gate",
                "Material Staging Gate 07",
                "simulated",
                "/media/samples/loading_dock.jpg",
                "ONLINE",
                2.0,
                json.dumps([
                    {
                        "id": "zone-dock-apron",
                        "name": "Dock Apron Backing Zone",
                        "type": "exclusion",
                        "points": [[0.23, 0.48], [0.61, 0.46], [0.65, 0.78], [0.27, 0.74]],
                        "buffer_dist": 0.07,
                    }
                ]),
                "normal",
                12.0,
                "SAFE",
                now,
            ),
            (
                "cam-03",
                "site-oilgas",
                "CAM-03 · Refinery Process Manifold",
                "Hydrocarbon Rack Unit 4",
                "simulated",
                "/media/samples/oil_gas_refinery.jpg",
                "ONLINE",
                2.0,
                json.dumps([
                    {
                        "id": "zone-manifold-deck",
                        "name": "Process Manifold Containment",
                        "type": "exclusion",
                        "points": [[0.22, 0.44], [0.58, 0.44], [0.59, 0.80], [0.22, 0.72]],
                        "buffer_dist": 0.06,
                    }
                ]),
                "normal",
                14.0,
                "SAFE",
                now,
            ),
            (
                "cam-04",
                "site-oilgas",
                "CAM-04 · Fabrication & Hot-Work Bay",
                "Hot-Work Cell 2",
                "simulated",
                "/media/samples/welding_bay.jpg",
                "ONLINE",
                2.0,
                json.dumps([
                    {
                        "id": "zone-hotwork",
                        "name": "Gas Manifold & Arc Buffer",
                        "type": "exclusion",
                        "points": [[0.20, 0.45], [0.36, 0.45], [0.36, 0.74], [0.20, 0.74]],
                        "buffer_dist": 0.05,
                    }
                ]),
                "normal",
                14.0,
                "SAFE",
                now,
            ),
            (
                "cam-05",
                "site-healthcare",
                "CAM-05 · Isolation & Lab Anteroom",
                "Clinical Corridor B2",
                "simulated",
                "/media/samples/healthcare_clinical.jpg",
                "ONLINE",
                2.0,
                json.dumps([
                    {
                        "id": "zone-isolation-threshold",
                        "name": "Sterile Isolation Threshold",
                        "type": "exclusion",
                        "points": [[0.12, 0.56], [0.64, 0.58], [0.64, 0.95], [0.16, 0.95]],
                        "buffer_dist": 0.05,
                    }
                ]),
                "normal",
                11.0,
                "SAFE",
                now,
            ),
            (
                "cam-06",
                "site-environment",
                "CAM-06 · Spill Containment Yard",
                "Stormwater & Bund Pad 1",
                "simulated",
                "/media/samples/environmental_facility.jpg",
                "ONLINE",
                2.0,
                json.dumps([
                    {
                        "id": "zone-containment-bund",
                        "name": "Secondary Containment Bund",
                        "type": "exclusion",
                        "points": [[0.13, 0.43], [0.62, 0.39], [0.63, 0.61], [0.25, 0.83]],
                        "buffer_dist": 0.06,
                    }
                ]),
                "normal",
                13.0,
                "SAFE",
                now,
            ),
            (
                "cam-07",
                "site-beta",
                "CAM-07 · Forklift Aisle B4",
                "Logistics Intersection B4",
                "simulated",
                "/media/samples/warehouse_aisle.jpg",
                "ONLINE",
                2.0,
                json.dumps([
                    {
                        "id": "zone-forklift-lane",
                        "name": "Forklift Crossing Box",
                        "type": "machinery_corridor",
                        "points": [[0.31, 0.48], [0.53, 0.46], [0.56, 0.88], [0.28, 0.90]],
                        "buffer_dist": 0.08,
                    }
                ]),
                "normal",
                15.0,
                "SAFE",
                now,
            ),
        ]
        conn.executemany(
            """
            INSERT INTO cameras (
                id, site_id, name, zone_name, source_type, source_uri, status, fps,
                zones_json, active_scenario, last_risk_score, last_risk_state, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            cameras,
        )

        # 3. Granular PPE & Multi-Category Safety Rules (16 policies)
        rules = [
            ("rule-hardhat", "PPE_HARDHAT", "Mandatory Hard Hat Compliance", "Detects personnel in construction, refinery, or field areas without head protection.", "OSHA 29 CFR 1926.100", "construction", "ppe", "HIGH", 3.5, 25, 1),
            ("rule-eye", "PPE_EYE", "Eye & Face Protection (Goggles / Visor)", "Requires ANSI Z87.1 / EN 166 safety glasses or splash visor in mechanical, lab, or chemical zones.", "OSHA 29 CFR 1910.133 / ANSI Z87.1", "all", "ppe", "HIGH", 3.5, 25, 1),
            ("rule-gloves", "PPE_GLOVES", "Hand & Arm Protection (Safety Gloves)", "Verifies cut-resistant, chemical, or clinical nitrile gloves prior to hazard contact.", "OSHA 29 CFR 1910.138 / ANSI ISEA 105", "all", "ppe", "MEDIUM", 3.5, 25, 1),
            ("rule-resp", "PPE_RESPIRATOR", "Respiratory Protection (N95 / SCBA)", "Requires fit-tested N95/FFP2 respirator, cartridge mask, or SCBA in dust, vapor, or airborne IPC zones.", "OSHA 29 CFR 1910.134 / NIOSH", "all", "ppe", "CRITICAL", 4.0, 20, 1),
            ("rule-vest", "PPE_VEST", "High-Visibility Safety Vest", "Requires ANSI Class 2/3 retroreflective apparel in vehicle aisles, docks, and yards.", "ANSI/ISEA 107-2020", "logistics", "ppe", "MEDIUM", 3.5, 30, 1),
            ("rule-harness", "PPE_HARNESS", "Elevated Work Fall Arrest", "Verifies fall-arrest harness & tie-off compliance on scaffolds and elevated platforms.", "OSHA 29 CFR 1926.501", "construction", "ppe", "CRITICAL", 4.0, 20, 1),
            ("rule-forklift", "PROX_FORKLIFT", "Equipment & Pedestrian Trajectory Pre-emption", "Forecasts converging paths between moving vehicles/forklifts and pedestrians before impact.", "OSHA 29 CFR 1910.178(n)", "logistics", "proximity", "PREEMPTIVE", 4.8, 18, 1),
            ("rule-zone", "ZONE_EXCLUSION", "Restricted & Exclusion Boundary Pre-emption", "Detects personnel approaching or crossing restricted hazard, crane, or containment zones.", "ISO 45001:2018 / OSHA 1926.1424", "all", "perimeter", "CRITICAL", 4.5, 20, 1),
            ("rule-hotwork", "HOTWORK_SPARK", "Hot-Work Shielding & Spark Containment", "Monitors arc sparks, open ignition cues, and hot-work safety barriers.", "NFPA 51B / OSHA 1910.252", "oil_gas", "fire_ignition", "HIGH", 4.0, 25, 1),
            ("rule-og-fr", "OG_FR_PPE", "Flame-Resistant (FR) PPE Compliance", "Verifies FR coveralls and personal gas monitor readiness in hydrocarbon process zones.", "NFPA 2112 / OSHA 1910.132", "oil_gas", "ppe", "HIGH", 3.5, 25, 1),
            ("rule-og-gas", "OG_GAS_VAPOR", "Hydrocarbon Vapor & Gas Release Pre-emption", "Detects vapor plumes and warns approaching operators prior to exposure threshold.", "OSHA 29 CFR 1910.119 (PSM)", "oil_gas", "process_safety", "CRITICAL", 5.0, 18, 1),
            ("rule-hc-ppe", "HC_CLINICAL_PPE", "Clinical Isolation PPE (Mask, Gown & Gloves)", "Verifies clinical infection-control PPE before staff cross sterile or isolation zones.", "CDC IPC / OSHA 1910.1030", "healthcare", "ppe", "HIGH", 3.5, 25, 1),
            ("rule-hc-bio", "HC_BIOHAZARD_SPILL", "Biohazard Spill & Corridor Containment", "Detects biological spills or bio-waste breaches and warns approaching personnel.", "OSHA 1910.1030 / Joint Commission", "healthcare", "biohazard", "HIGH", 4.5, 20, 1),
            ("rule-env-spill", "ENV_SPILL_RUNOFF", "Chemical / Oil Spill & Stormwater Containment", "Detects fluid spills near drains or bunds and triggers SPCC environmental alert.", "EPA 40 CFR 112 / ISO 14001", "environment", "environmental", "CRITICAL", 5.0, 18, 1),
            ("rule-env-smoke", "ENV_EMISSION_SMOKE", "Fugitive Emission, Smoke & Dust Plume", "Monitors stack/yard smoke plumes and uncontained fugitive particulates.", "ISO 14001:2015 / Clean Air Act", "environment", "emissions", "HIGH", 4.0, 25, 1),
            ("rule-housekeep", "HOUSEKEEPING_OBST", "Blocked Egress, Trip Hazard & Housekeeping", "Flags obstructed emergency exits, uncoiled hoses, and corridor slip/trip clutter.", "OSHA 29 CFR 1910.22 / 1910.37", "all", "housekeeping", "MEDIUM", 3.5, 30, 1),
        ]
        conn.executemany(
            """
            INSERT INTO safety_rules (
                id, code, name, description, regulatory_ref, industry, category, severity,
                preemptive_threshold_sec, cooldown_sec, enabled
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rules,
        )

        # 4. Alert Channels
        channels = [
            ("ch-webhook", "EHS Operations Webhook", "webhook", "", "HIGH", 1, now),
            ("ch-pa", "Facility PA Audio Announcer", "pa_audio", "", "PREEMPTIVE", 1, now),
            ("ch-dispatch", "Shift Supervisor Dispatch Log", "dispatch_log", "", "MEDIUM", 1, now),
        ]
        conn.executemany(
            "INSERT INTO alert_channels (id, name, channel_type, endpoint_url, min_severity, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            channels,
        )

        # 5. Provider & Engine Settings
        conn.execute(
            "INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)",
            ("provider_config", json.dumps(DEFAULT_PROVIDER_CONFIG), now),
        )

        # 6. Initial SCaaS API Key
        demo_raw_key = "aegis_live_9f8e7d6c5b4a3210fedcba9876543210"
        conn.execute(
            "INSERT INTO api_keys (id, name, key_prefix, key_hash, site_id, status, last_used_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            ("key-default", "Enterprise EHS Gateway", "aegis_live_9f8e", hash_api_key(demo_raw_key), "site-alpha", "ACTIVE", None, now),
        )

        # 7. Seed initial inspection
        seed_inspection_id = "insp-seed-001"
        seed_findings = [
            {
                "id": "find-01",
                "rule_code": "PPE_HARDHAT",
                "severity": "HIGH",
                "alert_kind": "VIOLATION",
                "violation_category": "ppe",
                "standard_framework": "osha_ansi",
                "title": "Hard Hat Non-Compliance — Crane Yard Laydown",
                "description": "1 worker entered steel I-beam laydown perimeter without verifiable hard hat dome coverage.",
                "regulatory_ref": "OSHA 29 CFR 1926.100 / ANSI Z89.1",
                "frame": 14,
                "timestamp_sec": 2.8,
                "confidence": 0.91,
                "zone_name": "Gantry Crane Bay A",
                "remediation": "Issue Class E/G hard hat prior to crane bay entry and brief shift crew.",
            },
            {
                "id": "find-02",
                "rule_code": "ZONE_EXCLUSION",
                "severity": "PREEMPTIVE",
                "alert_kind": "PREEMPTIVE",
                "violation_category": "perimeter",
                "standard_framework": "osha_ansi",
                "title": "Pre-emptive Boundary Approach — Crane Drop Zone",
                "description": "Worker trajectory projected to cross Crane Swing Exclusion Zone within 3.2 seconds.",
                "regulatory_ref": "OSHA 29 CFR 1926.1424 / 1910.147",
                "frame": 28,
                "timestamp_sec": 5.6,
                "confidence": 0.89,
                "tti_seconds": 3.2,
                "zone_name": "Crane Swing Exclusion Zone",
                "remediation": "Sound zone horn and pause trolley travel until worker steps behind yellow perimeter.",
            },
        ]
        seed_report_md = (
            "# AegisHSE Compliance Inspection Report\n\n"
            "- **Industry Profile:** `Construction & Civil` · **Standard Framework:** `OSHA / ANSI / NFPA (US)`\n"
            "- **Source:** `crane_yard.jpg` · **Compliance Score:** `82 / 100` (**WATCH**)\n\n"
            "## Executive Summary\n"
            "Automated HSE inspection of Gantry Crane Bay A verified 2 personnel present with ANSI Class 2 vests. "
            "One pre-emptive exclusion perimeter approach (`TTI 3.2s`) and one head-protection verification warning were flagged.\n\n"
            "## Key Findings & Regulatory Citations\n"
            "1. **[PREEMPTIVE] Crane Swing Exclusion Zone Approach (`TTI 3.2s`)** — *OSHA 29 CFR 1926.1424*\n"
            "2. **[HIGH] Hard Hat Verification Required** — *OSHA 29 CFR 1926.100 / ANSI Z89.1*\n"
        )
        conn.execute(
            """
            INSERT INTO inspections (
                id, site_id, camera_id, industry, standard_framework, media_type, source_filename, input_media_url, annotated_media_url,
                provider_used, compliance_score, risk_state, raw_detections_count, deduped_violations_count,
                preemptive_count, summary_text, report_markdown, findings_json, timeline_json, agent_steps_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                seed_inspection_id,
                "site-alpha",
                "cam-01",
                "construction",
                "osha_ansi",
                "image",
                "crane_yard.jpg",
                "/media/samples/crane_yard.jpg",
                "/media/samples/crane_yard.jpg",
                "local",
                82.0,
                "WATCH",
                5,
                1,
                1,
                "2 personnel detected in Crane Yard; 1 pre-emptive exclusion approach (TTI 3.2s) and 1 PPE verification notice.",
                seed_report_md,
                json.dumps(seed_findings),
                json.dumps([]),
                json.dumps([
                    {"stage": "Media Ingestion", "status": "completed", "detail": "Decoded 960x540 CCTV frame"},
                    {"stage": "Vision & PPE Detection", "status": "completed", "detail": "Detected 2 persons, 2 hi-vis vests, 1 crane structure"},
                    {"stage": "Pre-emptive Risk & Deduplication", "status": "completed", "detail": "Computed TTI 3.2s against Crane Swing Exclusion Zone"},
                    {"stage": "Regulatory Audit & Synthesis", "status": "completed", "detail": "Mapped OSHA 1926.100 & 1926.1424 controls"},
                ]),
                utc_now_iso(-2400),
            ),
        )

        # 8. Seed initial multi-industry alerts tagged with standard frameworks & violation categories
        seed_alerts = [
            (
                "alt-seed-001",
                "site-beta",
                "cam-07",
                None,
                "PROX_FORKLIFT",
                "PREEMPTIVE",
                "PREEMPTIVE",
                "proximity",
                "osha_ansi",
                "Pre-emptive Forklift Crossing Alert (TTI 2.9s)",
                "Pedestrian trajectory converging with Counterbalance Forklift #4 at Logistics Intersection B4.",
                "Forklift Crossing Box",
                2.9,
                74.0,
                "OSHA 29 CFR 1910.178(n) / ANSI B56.1",
                "/media/samples/warehouse_aisle.jpg",
                json.dumps(["Floor Supervisor", "PA Zone Audio Chime", "Live Console Banner"]),
                "ACTIVE",
                None,
                0,
                utc_now_iso(-180),
                utc_now_iso(-180),
            ),
            (
                "alt-seed-002",
                "site-oilgas",
                "cam-04",
                None,
                "HOTWORK_SPARK",
                "HIGH",
                "VIOLATION",
                "fire_ignition",
                "nuprc_nesrea",
                "Unshielded Arc Spark Near Gas Manifold",
                "Elevated arc luminosity detected 0.4 m from south curtain gap at Hot-Work Cell 2.",
                "Gas Manifold & Arc Buffer",
                None,
                68.0,
                "NUPRC EGASPIN / MOSR Hot-Work Permit Regs",
                "/media/samples/welding_bay.jpg",
                json.dumps(["Zone Safety Lead", "HSE Webhook", "Live Console"]),
                "ACTIVE",
                None,
                0,
                utc_now_iso(-920),
                utc_now_iso(-920),
            ),
            (
                "alt-seed-003",
                "site-healthcare",
                "cam-05",
                None,
                "HC_CLINICAL_PPE",
                "HIGH",
                "VIOLATION",
                "ppe",
                "who_cdc_ipc",
                "Isolation Threshold Clinical PPE Verified",
                "Clinician mask & gown check alerted prior to anteroom entry; resolved at scrub station.",
                "Sterile Isolation Threshold",
                None,
                64.0,
                "CDC Transmission-Based Precautions / WHO IPC",
                "/media/samples/healthcare_clinical.jpg",
                json.dumps(["Zone Safety Lead", "Shift Compliance Log"]),
                "RESOLVED",
                "Dr. K. Patel (IPC Lead)",
                0,
                utc_now_iso(-5400),
                utc_now_iso(-5280),
            ),
            (
                "alt-seed-004",
                "site-environment",
                "cam-06",
                None,
                "ENV_SPILL_RUNOFF",
                "CRITICAL",
                "VIOLATION",
                "environmental",
                "iso_global",
                "Minor Drum Valve Drip Contained in Bund",
                "Sheen detected inside concrete secondary containment bund; neutralized before stormwater drain.",
                "Secondary Containment Bund",
                None,
                84.0,
                "ISO 14001:2015 Clause 8.2 (Spill Preparedness)",
                "/media/samples/environmental_facility.jpg",
                json.dumps(["Site HSE Officer", "HSE Webhook", "Shift Compliance Log"]),
                "RESOLVED",
                "A. Lindqvist (EHS)",
                0,
                utc_now_iso(-10800),
                utc_now_iso(-10500),
            ),
        ]
        conn.executemany(
            """
            INSERT INTO alerts (
                id, site_id, camera_id, inspection_id, rule_code, severity, alert_kind,
                violation_category, standard_framework,
                title, description, zone_name, tti_seconds, risk_score, regulatory_ref,
                snapshot_url, routed_targets_json, status, acknowledged_by, escalated,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            seed_alerts,
        )

        # Deliveries
        seed_deliveries = [
            (f"del-{uuid.uuid4().hex[:8]}", "alt-seed-001", "ch-pa", "Facility PA Audio Announcer", "pa_audio", "DISPATCHED", 200, "Zone chime broadcast to Logistics Intersection B4", utc_now_iso(-179)),
            (f"del-{uuid.uuid4().hex[:8]}", "alt-seed-001", "ch-dispatch", "Shift Supervisor Dispatch Log", "dispatch_log", "DELIVERED", 200, "Logged to active shift roster", utc_now_iso(-179)),
            (f"del-{uuid.uuid4().hex[:8]}", "alt-seed-002", "ch-webhook", "EHS Operations Webhook", "webhook", "SIMULATED", 200, "No external webhook URL configured; logged internally", utc_now_iso(-919)),
        ]
        conn.executemany(
            "INSERT INTO alert_deliveries (id, alert_id, channel_id, channel_name, channel_type, delivery_status, response_code, detail, delivered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            seed_deliveries,
        )

        # Initial Agent Copilot Welcome Message
        conn.execute(
            "INSERT INTO agent_messages (id, role, content, context_json, created_at) VALUES (?, ?, ?, ?, ?)",
            (
                "msg-welcome",
                "assistant",
                (
                    "I am the **AegisHSE Compliance Agent** covering **Construction**, **Oil & Gas**, **Healthcare**, "
                    "**Environment**, **Logistics**, and custom industry workflows.\n\n"
                    "Each facility and inspection maps violations directly to your selected standard framework "
                    "(`OSHA/ANSI`, `ISO 45001/14001`, `IOGP/API`, `NUPRC EGASPIN/NESREA`, `UK HSE/EN`, or `WHO/CDC IPC`). "
                    "You can also flag any PPE or operational violation manually from any camera, audit, or the Alerts console."
                ),
                json.dumps({"site_id": None}),
                now,
            ),
        )
