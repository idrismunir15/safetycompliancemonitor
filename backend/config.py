"""Central configuration, industry profiles, standard frameworks, and regulatory catalog."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

BASE_DIR: Path = Path(__file__).resolve().parent.parent
DATA_DIR: Path = BASE_DIR / "data"
SAMPLES_DIR: Path = DATA_DIR / "samples"
UPLOADS_DIR: Path = DATA_DIR / "uploads"
DB_PATH: Path = Path(os.getenv("AEGIS_DB_PATH", str(DATA_DIR / "aegis_hse.db")))
FRONTEND_DIR: Path = BASE_DIR / "frontend"

DATA_DIR.mkdir(parents=True, exist_ok=True)
SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

APP_NAME = "AegisHSE"
APP_VERSION = "2.1.0"

DEFAULT_PROVIDER_CONFIG = {
    "active_provider": os.getenv("AEGIS_VISION_PROVIDER", "local"),
    "openai_api_key": os.getenv("OPENAI_API_KEY", ""),
    "openai_model": os.getenv("OPENAI_VISION_MODEL", "gpt-4o-mini"),
    "gemini_api_key": os.getenv("GEMINI_API_KEY", ""),
    "gemini_model": os.getenv("GEMINI_VISION_MODEL", "gemini-2.5-flash"),
    "roboflow_api_key": os.getenv("ROBOFLOW_API_KEY", ""),
    "roboflow_model_id": os.getenv("ROBOFLOW_MODEL_ID", "ppe-detection-l80fg/4"),
    "escalation_timeout_sec": int(os.getenv("AEGIS_ESCALATION_TIMEOUT_SEC", "120")),
    "live_tick_sec": float(os.getenv("AEGIS_LIVE_TICK_SEC", "0.5")),
}

STANDARD_FRAMEWORKS: dict[str, dict[str, str]] = {
    "osha_ansi": {
        "id": "osha_ansi",
        "label": "OSHA / ANSI / NFPA (US)",
        "short": "OSHA / ANSI",
        "scope": "US Federal Workplace, Construction & Industrial Standards",
    },
    "iso_global": {
        "id": "iso_global",
        "label": "ISO 45001 & ISO 14001 (Global)",
        "short": "ISO 45001/14001",
        "scope": "International Occupational Health, Safety & Environmental Management",
    },
    "iogp_api": {
        "id": "iogp_api",
        "label": "IOGP Life-Saving Rules & API (Oil & Gas)",
        "short": "IOGP / API",
        "scope": "Upstream, Midstream & Refining Energy Process Safety",
    },
    "nuprc_nesrea": {
        "id": "nuprc_nesrea",
        "label": "NUPRC EGASPIN / NESREA / Factories Act",
        "short": "NUPRC / NESREA",
        "scope": "Nigerian Petroleum, Environmental & Industrial Safety Regulations",
    },
    "uk_hse": {
        "id": "uk_hse",
        "label": "UK HSE / EU EN Standards",
        "short": "UK HSE / EN",
        "scope": "UK Health & Safety Executive & European PPE Directives",
    },
    "who_cdc_ipc": {
        "id": "who_cdc_ipc",
        "label": "WHO / CDC Clinical IPC & Joint Commission",
        "short": "WHO / CDC IPC",
        "scope": "Healthcare Infection Prevention, Biohazard & Clinical Standards",
    },
}

INDUSTRY_PROFILES: dict[str, dict[str, object]] = {
    "construction": {
        "id": "construction",
        "label": "Construction & Civil",
        "default_framework": "osha_ansi",
        "standards": ["OSHA 29 CFR 1926", "ISO 45001:2018", "ANSI/ISEA Z89.1"],
        "vision_focus": "hard hats, eye protection, safety gloves, fall-arrest harnesses, high-visibility vests, crane swing exclusion zones",
        "require_hardhat": True,
        "require_vest": True,
        "require_fr_ppe": False,
        "require_clinical_ppe": False,
        "scenarios": [
            {"id": "normal", "label": "Normal"},
            {"id": "zone_breach", "label": "Zone Breach"},
            {"id": "missing_hardhat", "label": "Missing Hard Hat"},
            {"id": "forklift_approach", "label": "Equipment Approach"},
        ],
    },
    "oil_gas": {
        "id": "oil_gas",
        "label": "Oil, Gas & Petrochemical",
        "default_framework": "nuprc_nesrea",
        "standards": ["IOGP LSR / API RP 75", "NUPRC EGASPIN", "OSHA 29 CFR 1910.119 (PSM)", "NFPA 2112 / 51B"],
        "vision_focus": "flame-resistant coveralls (FR PPE), hard hats, safety glasses, gas monitors, hydrocarbon vapor plumes, hot-work sparks",
        "require_hardhat": True,
        "require_vest": False,
        "require_fr_ppe": True,
        "require_clinical_ppe": False,
        "scenarios": [
            {"id": "normal", "label": "Normal"},
            {"id": "gas_vapor_leak", "label": "Gas / Vapor Leak"},
            {"id": "hotwork_hazard", "label": "Hot-Work Spark"},
            {"id": "zone_breach", "label": "Manifold Breach"},
            {"id": "missing_hardhat", "label": "Missing PPE"},
        ],
    },
    "healthcare": {
        "id": "healthcare",
        "label": "Healthcare & Clinical",
        "default_framework": "who_cdc_ipc",
        "standards": ["CDC / WHO IPC", "OSHA 29 CFR 1910.1030", "Joint Commission EC.02"],
        "vision_focus": "surgical masks/respirators, medical gowns/gloves, sterile isolation thresholds, biohazard waste & spill containment",
        "require_hardhat": False,
        "require_vest": False,
        "require_fr_ppe": False,
        "require_clinical_ppe": True,
        "scenarios": [
            {"id": "normal", "label": "Normal"},
            {"id": "clinical_ppe_breach", "label": "Missing Clinical PPE"},
            {"id": "biohazard_spill", "label": "Biohazard Spill"},
            {"id": "zone_breach", "label": "Isolation Breach"},
        ],
    },
    "environment": {
        "id": "environment",
        "label": "Environment & Sustainability",
        "default_framework": "iso_global",
        "standards": ["ISO 14001:2015", "EPA 40 CFR 112 (SPCC)", "NESREA / EGASPIN"],
        "vision_focus": "chemical or oil spills near stormwater drains, fugitive smoke/dust emission plumes, secondary containment bund breaches, EHS PPE",
        "require_hardhat": True,
        "require_vest": True,
        "require_fr_ppe": False,
        "require_clinical_ppe": False,
        "scenarios": [
            {"id": "normal", "label": "Normal"},
            {"id": "chemical_spill", "label": "Chemical Spill"},
            {"id": "emission_plume", "label": "Emission Plume"},
            {"id": "zone_breach", "label": "Containment Breach"},
        ],
    },
    "logistics": {
        "id": "logistics",
        "label": "Logistics & Manufacturing",
        "default_framework": "osha_ansi",
        "standards": ["OSHA 29 CFR 1910.178(n)", "ANSI/ISEA 107-2020", "ISO 45001:2018"],
        "vision_focus": "forklift & AGV trajectory convergence, pedestrian crosswalk compliance, high-visibility vests, blocked exits, loading dock safety",
        "require_hardhat": False,
        "require_vest": True,
        "require_fr_ppe": False,
        "require_clinical_ppe": False,
        "scenarios": [
            {"id": "normal", "label": "Normal"},
            {"id": "forklift_approach", "label": "Forklift Near-Miss"},
            {"id": "zone_breach", "label": "Lane Breach"},
            {"id": "missing_hardhat", "label": "Missing PPE"},
        ],
    },
    "general": {
        "id": "general",
        "label": "Universal / Custom Industry",
        "default_framework": "iso_global",
        "standards": ["ISO 45001:2018", "ISO 14001:2015", "OSHA General Duty Clause"],
        "vision_focus": "sector-configurable PPE compliance, restricted perimeter intrusion, equipment proximity, spills, smoke/fire, housekeeping",
        "require_hardhat": True,
        "require_vest": True,
        "require_fr_ppe": False,
        "require_clinical_ppe": False,
        "scenarios": [
            {"id": "normal", "label": "Normal"},
            {"id": "zone_breach", "label": "Zone Breach"},
            {"id": "missing_hardhat", "label": "Missing PPE"},
            {"id": "chemical_spill", "label": "Spill / Containment"},
            {"id": "hotwork_hazard", "label": "Ignition / Spark"},
        ],
    },
}

REGULATORY_CATALOG: dict[str, dict[str, Any]] = {
    "PPE_HARDHAT": {
        "category": "ppe",
        "standard": "OSHA 29 CFR 1926.100 / 1910.135",
        "title": "Head Protection (Hard Hat)",
        "remediation": "Require Type I/II Class E/G hard hats across overhead hazard, rigging, and process zones; halt entry until verified.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1926.100 / ANSI Z89.1",
            "iso_global": "ISO 45001:2018 Clause 8.1.2 (Head PPE)",
            "iogp_api": "IOGP Report 459 / API RP 54 Sec. 5.2",
            "nuprc_nesrea": "Factories Act Cap F1 LFN Sec. 47 / NUPRC Safe Ops",
            "uk_hse": "UK PPE at Work Regs 2022 / EN 397",
            "who_cdc_ipc": "WHO Facility Safety / ISO 45001 Head Protection",
        },
    },
    "PPE_EYE": {
        "category": "ppe",
        "standard": "OSHA 29 CFR 1910.133 / ANSI Z87.1",
        "title": "Eye & Face Protection (Goggles / Visor)",
        "remediation": "Mandate ANSI Z87.1 / EN 166 impact or chemical splash eyewear where grinding, fluids, or particulates exist.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1910.133 / ANSI Z87.1",
            "iso_global": "ISO 45001:2018 / ISO 16321 Eye Protection",
            "iogp_api": "API RP 54 Sec. 5.2 / IOGP PPE Standard",
            "nuprc_nesrea": "Factories Act Cap F1 Sec. 48 (Eye Protection)",
            "uk_hse": "UK PPE Regs 2022 / EN 166",
            "who_cdc_ipc": "CDC IPC Splash Visor / OSHA 1910.1030(d)(3)",
        },
    },
    "PPE_GLOVES": {
        "category": "ppe",
        "standard": "OSHA 29 CFR 1910.138 / ANSI ISEA 105",
        "title": "Hand & Arm Protection (Safety Gloves)",
        "remediation": "Enforce task-rated cut, thermal, chemical, or medical nitrile gloves prior to handling hazards.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1910.138 / ANSI/ISEA 105",
            "iso_global": "ISO 45001:2018 / ISO 21420 Hand PPE",
            "iogp_api": "IOGP LSR / API RP 54 Hand Safety",
            "nuprc_nesrea": "Factories Act Cap F1 LFN Sec. 47 (Hand PPE)",
            "uk_hse": "UK PPE Regs 2022 / EN 388 / EN 374",
            "who_cdc_ipc": "WHO Glove Use Guideline / OSHA 1910.1030",
        },
    },
    "PPE_RESPIRATOR": {
        "category": "ppe",
        "standard": "OSHA 29 CFR 1910.134 / NIOSH",
        "title": "Respiratory Protection (N95 / SCBA / Cartridge)",
        "remediation": "Verify fit-tested respirator or SCBA where dust, toxic vapors, H2S, or airborne bio-aerosols are present.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1910.134 / NIOSH 42 CFR 84",
            "iso_global": "ISO 45001:2018 / ISO 16975-1 Respiratory",
            "iogp_api": "API RP 49 / API RP 55 (H2S & SCBA)",
            "nuprc_nesrea": "NUPRC Mineral Oils Safety Regs (MOSR) Reg. 42",
            "uk_hse": "UK COSHH Regs 2002 / EN 149 / EN 136",
            "who_cdc_ipc": "CDC Airborne IPC (N95/FFP2) / WHO IPC",
        },
    },
    "PPE_VEST": {
        "category": "ppe",
        "standard": "ANSI/ISEA 107-2020 Type R Class 2",
        "title": "High-Visibility Apparel",
        "remediation": "Mandate ANSI Class 2/3 retroreflective apparel in vehicle aisles, docks, and outdoor operational yards.",
        "standards_by_framework": {
            "osha_ansi": "ANSI/ISEA 107-2020 / OSHA MUTCD",
            "iso_global": "ISO 20471:2013 High-Visibility Clothing",
            "iogp_api": "IOGP Land Transportation Safety / ISO 20471",
            "nuprc_nesrea": "Factories Act Cap F1 / ISO 20471 Yard Visibility",
            "uk_hse": "UK Workplace Regs / BS EN ISO 20471",
            "who_cdc_ipc": "ISO 20471 Ambulance & Logistics Apron",
        },
    },
    "PPE_HARNESS": {
        "category": "ppe",
        "standard": "OSHA 29 CFR 1926.501 / ANSI Z359",
        "title": "Fall Arrest & Elevated Work",
        "remediation": "Verify full-body harness and 100% tie-off lanyard when operating above 6 ft / 1.8 m unprotected edges.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1926.501 / ANSI Z359.11",
            "iso_global": "ISO 45001:2018 / ISO 10333 Work at Height",
            "iogp_api": "IOGP Life-Saving Rule #10 (Working at Height)",
            "nuprc_nesrea": "NUPRC Safety Guidelines / Factories Act Work at Height",
            "uk_hse": "UK Work at Height Regs 2005 / EN 361",
            "who_cdc_ipc": "Joint Commission Facility Maintenance Height Safety",
        },
    },
    "PROX_FORKLIFT": {
        "category": "proximity",
        "standard": "OSHA 29 CFR 1910.178(n)",
        "title": "Powered Industrial Truck & Equipment Proximity",
        "remediation": "Trigger audible PA zone warning, flash intersection beacons, and enforce 3.5 m minimum pedestrian clearance.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1910.178(n) / ANSI B56.1",
            "iso_global": "ISO 45001:2018 / ISO 3691 Industrial Trucks",
            "iogp_api": "IOGP Life-Saving Rule #7 (Line of Fire)",
            "nuprc_nesrea": "Factories Act Safe Material Handling / ISO 3691",
            "uk_hse": "UK PUWER 1998 / HSE L117 Rider-Operated Trucks",
            "who_cdc_ipc": "Joint Commission Internal Transport Corridor Safety",
        },
    },
    "ZONE_EXCLUSION": {
        "category": "perimeter",
        "standard": "ISO 45001:2018 Clause 8.1.2 / OSHA 1926.1424",
        "title": "Restricted & Exclusion Boundary Pre-emption",
        "remediation": "Clear non-essential personnel outside restricted exclusion perimeter before energizing equipment or operations.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1926.1424 / 1910.147",
            "iso_global": "ISO 45001:2018 Clause 8.1.2 (Exclusion Controls)",
            "iogp_api": "IOGP Life-Saving Rule #7 & #9 (Line of Fire / Safe Lifting)",
            "nuprc_nesrea": "NUPRC MOSR Reg. 27 / Factories Act Sec. 17",
            "uk_hse": "UK LOLER 1998 / CDM Regs 2015",
            "who_cdc_ipc": "CDC Restricted Isolation Zone Protocol",
        },
    },
    "HOTWORK_SPARK": {
        "category": "fire_ignition",
        "standard": "NFPA 51B / OSHA 29 CFR 1910.252",
        "title": "Hot-Work Shielding & Ignition Containment",
        "remediation": "Deploy welding curtains, verify gas-free work permit & fire-watch perimeter, and confirm FR PPE.",
        "standards_by_framework": {
            "osha_ansi": "NFPA 51B / OSHA 29 CFR 1910.252",
            "iso_global": "ISO 45001:2018 Hot-Work Permit Control",
            "iogp_api": "IOGP Life-Saving Rule #6 (Hot Work) / API RP 2009",
            "nuprc_nesrea": "NUPRC EGASPIN / MOSR Hot-Work Permit Regs",
            "uk_hse": "UK DSEAR 2002 / HSE HSG140",
            "who_cdc_ipc": "NFPA 101 Life Safety Hot-Work Fire Watch",
        },
    },
    "OG_FR_PPE": {
        "category": "ppe",
        "standard": "NFPA 2112 / OSHA 29 CFR 1910.132",
        "title": "Flame-Resistant (FR) PPE Compliance",
        "remediation": "Mandate certified FR garments, H2S/LEL personal gas monitor, and eye protection across hydrocarbon units.",
        "standards_by_framework": {
            "osha_ansi": "NFPA 2112 / OSHA 29 CFR 1910.132",
            "iso_global": "ISO 11612 Protective Flame-Resistant Clothing",
            "iogp_api": "API RP 2219 / IOGP Hydrocarbon FR Standard",
            "nuprc_nesrea": "NUPRC Safe Operations / MOSR FR Coveralls",
            "uk_hse": "UK PPE Regs 2022 / EN ISO 11612",
            "who_cdc_ipc": "ISO 11612 Lab & Boiler Flame Protection",
        },
    },
    "OG_GAS_VAPOR": {
        "category": "process_safety",
        "standard": "OSHA 29 CFR 1910.119 (PSM)",
        "title": "Hydrocarbon Vapor & Gas Release Pre-emption",
        "remediation": "Isolate upstream block valve, sound area gas alarm, evacuate downwind personnel, and eliminate ignition sources.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1910.119 (PSM)",
            "iso_global": "ISO 45001 / ISO 14001 Process Containment",
            "iogp_api": "API RP 75 / IOGP Life-Saving Rule #1 (Bypassing Safety Controls)",
            "nuprc_nesrea": "NUPRC EGASPIN Part VIII / Gas Flaring & Leak Prevention",
            "uk_hse": "UK COMAH Regs 2015 / DSEAR",
            "who_cdc_ipc": "OSHA 1910.1450 Lab Chemical Vapor Control",
        },
    },
    "HC_CLINICAL_PPE": {
        "category": "ppe",
        "standard": "CDC IPC / OSHA 29 CFR 1910.1030",
        "title": "Clinical Isolation PPE (Mask, Gown & Gloves)",
        "remediation": "Ensure surgical/N95 mask, isolation gown, and nitrile gloves are donned before crossing clinical isolation threshold.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1910.1030 (Bloodborne Pathogens)",
            "iso_global": "ISO 45001 / ISO 13485 Clinical Protection",
            "iogp_api": "IOGP Health & Medical IPC Protocol",
            "nuprc_nesrea": "NCDC Healthcare IPC Guidelines / Factories Act",
            "uk_hse": "UK Health & Social Care Act IPC / EN 14683",
            "who_cdc_ipc": "CDC Transmission-Based Precautions / WHO IPC",
        },
    },
    "HC_BIOHAZARD_SPILL": {
        "category": "biohazard",
        "standard": "OSHA 1910.1030 / Joint Commission EC.02",
        "title": "Biohazard Spill & Corridor Containment",
        "remediation": "Restrict corridor foot traffic immediately, deploy EPA-registered biohazard spill kit, and notify infection control.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1910.1030(d)(4) Regulated Waste",
            "iso_global": "ISO 45001 / ISO 14001 Bio-Waste Control",
            "iogp_api": "IOGP Medical Emergency & Biohazard Protocol",
            "nuprc_nesrea": "NESREA Healthcare Waste Regs 2009 / NCDC",
            "uk_hse": "UK HTM 07-01 Clinical Waste / COSHH",
            "who_cdc_ipc": "Joint Commission EC.02.02.01 / WHO Bio-Spill",
        },
    },
    "ENV_SPILL_RUNOFF": {
        "category": "environmental",
        "standard": "EPA 40 CFR 112 (SPCC) / ISO 14001",
        "title": "Chemical / Oil Spill & Stormwater Containment",
        "remediation": "Deploy absorbent booms around stormwater drains, secure leaking drum/manifold, and log SPCC containment response.",
        "standards_by_framework": {
            "osha_ansi": "EPA 40 CFR 112 (SPCC) / OSHA 1910.120 HAZWOPER",
            "iso_global": "ISO 14001:2015 Clause 8.2 (Spill Preparedness)",
            "iogp_api": "IPIECA / API Oil Spill Tiered Containment",
            "nuprc_nesrea": "NUPRC EGASPIN Part VIII / NESREA S.I. 29",
            "uk_hse": "UK Environmental Permitting / PPG2 Containment",
            "who_cdc_ipc": "EPA Resource Conservation / Hospital Chemical Spill",
        },
    },
    "ENV_EMISSION_SMOKE": {
        "category": "emissions",
        "standard": "ISO 14001:2015 / Clean Air Act",
        "title": "Fugitive Emission, Smoke & Dust Plume",
        "remediation": "Inspect scrubber/vent integrity, halt dust-generating or venting activity, and verify ambient air monitoring.",
        "standards_by_framework": {
            "osha_ansi": "EPA Clean Air Act 40 CFR 60 / OSHA PEL",
            "iso_global": "ISO 14001:2015 Clause 8.1 (Emissions Control)",
            "iogp_api": "IOGP / API Fugitive Methane & Flare Limits",
            "nuprc_nesrea": "NESREA National Air Quality Regs / NUPRC",
            "uk_hse": "UK Clean Air Act / HSE EH40 WEL",
            "who_cdc_ipc": "WHO Air Quality & Exhaust Isolation",
        },
    },
    "HOUSEKEEPING_OBST": {
        "category": "housekeeping",
        "standard": "OSHA 29 CFR 1910.22 / 1910.37",
        "title": "Blocked Egress, Trip Hazard & Housekeeping",
        "remediation": "Clear emergency egress routes, coil trailing hoses/cables, and keep 36 in (0.9 m) corridor width unobstructed.",
        "standards_by_framework": {
            "osha_ansi": "OSHA 29 CFR 1910.22 / 1910.37 (Egress & Walking)",
            "iso_global": "ISO 45001:2018 Workplace Housekeeping",
            "iogp_api": "IOGP Safe Access & Egress Standard",
            "nuprc_nesrea": "Factories Act Cap F1 Sec. 28 (Safe Means of Access)",
            "uk_hse": "UK Workplace (HSW) Regs 1992 Reg. 12",
            "who_cdc_ipc": "Joint Commission LS.02.01.20 Corridor Clearance",
        },
    },
}

SEVERITY_ROUTING: dict[str, list[str]] = {
    "PREEMPTIVE": ["Floor Supervisor", "PA Zone Audio Chime", "Live Console Banner"],
    "CRITICAL": ["Site HSE Officer", "Emergency Stop Webhook", "Shift Operations Manager", "PA Alarm"],
    "HIGH": ["Zone Safety Lead", "HSE Webhook", "Live Console"],
    "MEDIUM": ["Shift Compliance Log", "Zone Safety Lead"],
    "LOW": ["Shift Compliance Log"],
}


def resolve_standard_clause(
    rule_code: str,
    framework_id: str | None = None,
    fallback_standard: str = "",
) -> dict[str, str]:
    """Resolve the exact standard clause, category, and remediation for a rule under a framework."""
    fw_id = (framework_id or "osha_ansi").strip().lower()
    fw = STANDARD_FRAMEWORKS.get(fw_id) or STANDARD_FRAMEWORKS["osha_ansi"]
    entry = REGULATORY_CATALOG.get(rule_code, {})
    fw_map = entry.get("standards_by_framework") or {}
    clause = fw_map.get(fw["id"]) or entry.get("standard") or fallback_standard or fw["label"]
    return {
        "framework_id": fw["id"],
        "framework_label": fw["label"],
        "standard": str(clause),
        "title": str(entry.get("title") or rule_code),
        "category": str(entry.get("category") or "general"),
        "remediation": str(entry.get("remediation") or "Review site SOP and enforce immediate corrective control."),
    }


def get_industry_profile(industry_id: str | None) -> dict[str, object]:
    """Return industry profile dict, falling back cleanly to 'general' for custom sectors."""
    key = (industry_id or "general").strip().lower()
    if key in INDUSTRY_PROFILES:
        return INDUSTRY_PROFILES[key]
    return {
        **INDUSTRY_PROFILES["general"],
        "id": key,
        "label": industry_id.strip().title() if industry_id else "Universal / Custom Industry",
    }


def mask_secret(value: str) -> str:
    """Return a masked representation of an API key/secret."""
    if not value:
        return ""
    stripped = value.strip()
    if len(stripped) <= 8:
        return "••••••••"
    return f"{stripped[:4]}••••{stripped[-4:]}"
