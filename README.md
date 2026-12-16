# AegisHSE — Universal Safety & EHS Compliance as a Service (SCaaS)

**AegisHSE (v2.1.0)** is a universal Safety, Health & Environmental Compliance as a Service (SCaaS) platform built for **any industry** — including **Construction**, **Oil & Gas**, **Healthcare**, **Environment & Sustainability**, **Logistics & Manufacturing**, and **custom regulatory sectors**. It pairs an automated **HSE Compliance Agent** for photo/video auditing with live **pre-emptive hazard forecasting** and standard-specific **PPE & operational violation flagging**.

## Supported Industries

- **Construction & Civil (`construction`)**: Hard hats, eye protection, safety gloves, fall-arrest harnesses, high-visibility vests, and crane swing exclusion zones.
- **Oil, Gas & Petrochemical (`oil_gas`)**: Flame-resistant (FR) coveralls, hydrocarbon vapor/gas leak pre-emption, H2S/SCBA respiratory PPE, and hot-work spark containment.
- **Healthcare & Clinical (`healthcare`)**: Clinical mask/gown/glove isolation PPE, biohazard spill & slip pre-emption, and sterile corridor threshold monitoring.
- **Environment & Sustainability (`environment`)**: Chemical/oil spill runoff near stormwater drains, secondary containment bund monitoring, and fugitive smoke/emission plumes.
- **Logistics & Manufacturing (`logistics`)**: Forklift–pedestrian trajectory convergence & TTI pre-emption, egress clearance, and loading dock safety.
- **Universal / Custom Sectors (`general` / custom)**: Register custom facilities (`POST /api/sites`) and custom compliance policies (`POST /api/rules`) in **Settings**.

## Supported Compliance Standard Frameworks & Policies

Every site, inspection, live feed, and violation resolves clauses dynamically against 6 selectable compliance frameworks:

| Framework ID | Regulatory Framework |
|---|---|
| `osha_ansi` | OSHA / ANSI / NFPA (US) |
| `iso_global` | ISO 45001 & ISO 14001 (Global) |
| `iogp_api` | IOGP Life-Saving Rules & API (Oil & Gas) |
| `nuprc_nesrea` | NUPRC EGASPIN / NESREA / Factories Act |
| `uk_hse` | UK HSE / EU EN Standards |
| `who_cdc_ipc` | WHO / CDC Clinical IPC & Joint Commission |

Automated and manual flagging covers **16 compliance policy codes**:
- **PPE Rules**: `PPE_HARDHAT`, `PPE_EYE`, `PPE_GLOVES`, `PPE_RESPIRATOR`, `PPE_VEST`, `PPE_HARNESS`, `OG_FR_PPE`, `HC_CLINICAL_PPE`
- **Operational, Spatial & Environmental Rules**: `PROX_FORKLIFT`, `ZONE_EXCLUSION`, `HOTWORK_SPARK`, `OG_GAS_VAPOR`, `HC_BIOHAZARD_SPILL`, `ENV_SPILL_RUNOFF`, `ENV_EMISSION_SMOKE`, `HOUSEKEEPING_OBST`

## Core Capabilities

- **Live Camera Monitor & Pre-emption Engine (`/ws/live`)**: Computes motion velocity vectors and **Time-to-Intersection (TTI)** against hazard polygons, machinery, spills, and gas plumes, emitting pre-emptive alerts prior to physical breach or impact. Supports built-in sector simulation scenarios, browser webcam ingestion, and RTSP/HTTP camera streams.
- **HSE Media Compliance Agent**: Inspects uploaded or sample photos and MP4/MOV/AVI videos using PyAV keyframe sampling, detects PPE and environmental hazards under the selected framework, deduplicates repeated frame alerts, and generates downloadable Markdown/JSON compliance reports.
- **Human-in-the-Loop Violation Flagging (`POST /api/alerts/flag`)**: Flag PPE or operational violations directly from **Live Monitor** camera cards, **Inspect Media** audits (automatically appending findings, recalculating the compliance score, and updating the Markdown report), or **Alerts Console**, with Category → Policy → Standard Framework → auto-populated Cited Clause resolution.
- **Alert Deduplication, Routing & Reports**: Cooldown-protected alerting routed by severity across HTTPS webhooks, Slack, Microsoft Teams, PA Zone Audio, and shift audit logs, plus CSV/JSON/MD compliance exports.
- **SCaaS REST Integration**: Multi-site API key provisioning (`POST /api/api-keys`) and authenticated media auditing (`POST /api/v1/inspect`).

## Key API Endpoints

- `GET /api/standards` — List compliance standard frameworks and regulatory policy catalog
- `PATCH /api/sites/{site_id}` — Update facility industry profile or active compliance standard framework
- `POST /api/alerts/flag` — Manually flag PPE/operational violations against a chosen regulatory clause
- `POST /api/inspections/analyze` & `POST /api/inspections/analyze-sample` — Run HSE Agent photo/video compliance audits
- `POST /api/v1/inspect` — External authenticated SCaaS inspection endpoint (`X-API-Key`)
- `WS /ws/live` — Real-time camera telemetry, TTI forecasts, and alert dispatch stream

## Repository Structure

```text
├── backend/              # FastAPI app, SQLite schema/seed, routers, and HSE/Vision/Pre-emption services
├── frontend/             # Pure HTML5, Swiss-industrial CSS tokens/components, and Vanilla ES6 modules
├── data/samples/         # Multi-industry sample inspection scenes and H.264 video clips
├── tests/                # Unit and live-server E2E test suite (test_platform.py)
├── requirements.txt      # Python dependencies
└── run.sh                # Local uvicorn startup script
```

## Quick Start

```bash
pip install -r requirements.txt
./run.sh
# or directly:
uvicorn backend.app:app --host 0.0.0.0 --port 8000 --ws wsproto
```

## Running Automated Tests

```bash
python3 -m unittest discover -s tests -v
```