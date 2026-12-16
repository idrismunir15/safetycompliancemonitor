"""Sites, industries, provider settings, custom safety policies, SCaaS API keys, and /api/v1/inspect."""

from __future__ import annotations

import json
import secrets
import shutil
import uuid
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, File, Form, Header, HTTPException, Query, UploadFile

from backend.config import INDUSTRY_PROFILES, REGULATORY_CATALOG, STANDARD_FRAMEWORKS, UPLOADS_DIR, mask_secret, resolve_standard_clause
from backend.database import get_conn, hash_api_key, utc_now_iso
from backend.models import ApiKeyCreate, ProviderSettingsUpdate, SafetyRuleCreate, SafetyRuleUpdate, SiteCreate, SiteUpdate
from backend.services.hse_agent import hse_agent, load_provider_config

router = APIRouter(tags=["Platform & SCaaS"])


@router.get("/api/health")
def health_check() -> dict[str, object]:
    with get_conn() as conn:
        sites_cnt = conn.execute("SELECT COUNT(*) FROM sites").fetchone()[0]
        cams_cnt = conn.execute("SELECT COUNT(*) FROM cameras").fetchone()[0]
    cfg = load_provider_config()
    return {
        "status": "ok",
        "service": "AegisHSE",
        "active_provider": cfg.get("active_provider", "local"),
        "sites": sites_cnt,
        "cameras": cams_cnt,
        "industries_supported": len(INDUSTRY_PROFILES),
        "standards_supported": len(STANDARD_FRAMEWORKS),
        "timestamp": utc_now_iso(),
    }


@router.get("/api/industries")
def list_industries() -> list[dict]:
    return list(INDUSTRY_PROFILES.values())


@router.get("/api/standards")
def list_standards() -> dict:
    return {
        "frameworks": list(STANDARD_FRAMEWORKS.values()),
        "catalog": REGULATORY_CATALOG,
    }


@router.get("/api/sites")
def list_sites() -> list[dict]:
    with get_conn() as conn:
        sites = [dict(r) for r in conn.execute("SELECT * FROM sites ORDER BY created_at ASC").fetchall()]
        for s in sites:
            s["standard_framework"] = s.get("standard_framework") or "osha_ansi"
            s["camera_count"] = conn.execute("SELECT COUNT(*) FROM cameras WHERE site_id = ?", (s["id"],)).fetchone()[0]
            s["active_alerts"] = conn.execute(
                "SELECT COUNT(*) FROM alerts WHERE site_id = ? AND status = 'ACTIVE'", (s["id"],)
            ).fetchone()[0]
    return sites


@router.post("/api/sites", status_code=201)
def create_site(body: SiteCreate) -> dict:
    sid = f"site-{uuid.uuid4().hex[:8]}"
    now = utc_now_iso()
    industry = body.industry.strip().lower().replace(" ", "_") or "general"
    fw = body.standard_framework.strip().lower()
    if fw not in STANDARD_FRAMEWORKS:
        fw = "osha_ansi"
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO sites (id, name, industry, standard_framework, facility_type, location, timezone, status, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)",
            (sid, body.name, industry, fw, body.facility_type, body.location, body.timezone, now),
        )
        row = dict(conn.execute("SELECT * FROM sites WHERE id = ?", (sid,)).fetchone())
    row["camera_count"] = 0
    row["active_alerts"] = 0
    return row


@router.patch("/api/sites/{site_id}")
def update_site(site_id: str, body: SiteUpdate) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM sites WHERE id = ?", (site_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Site not found")
        fields: list[str] = []
        vals: list[object] = []
        if body.industry is not None:
            ind = body.industry.strip().lower().replace(" ", "_") or "general"
            fields.append("industry = ?")
            vals.append(ind)
        if body.standard_framework is not None:
            fw = body.standard_framework.strip().lower()
            if fw not in STANDARD_FRAMEWORKS:
                raise HTTPException(status_code=400, detail=f"Unsupported standard_framework '{fw}'")
            fields.append("standard_framework = ?")
            vals.append(fw)
        if fields:
            vals.append(site_id)
            conn.execute(f"UPDATE sites SET {', '.join(fields)} WHERE id = ?", vals)
        updated = dict(conn.execute("SELECT * FROM sites WHERE id = ?", (site_id,)).fetchone())
        updated["camera_count"] = conn.execute("SELECT COUNT(*) FROM cameras WHERE site_id = ?", (site_id,)).fetchone()[0]
        updated["active_alerts"] = conn.execute(
            "SELECT COUNT(*) FROM alerts WHERE site_id = ? AND status = 'ACTIVE'", (site_id,)
        ).fetchone()[0]
    return updated


@router.get("/api/rules")
def list_rules(
    industry: Optional[str] = Query(default=None),
    standard_framework: Optional[str] = Query(default=None),
) -> list[dict]:
    with get_conn() as conn:
        if industry and industry != "all":
            rows = conn.execute(
                "SELECT * FROM safety_rules WHERE industry = ? OR industry = 'all' ORDER BY industry ASC, code ASC",
                (industry.lower(),),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM safety_rules ORDER BY industry ASC, code ASC").fetchall()
    fw_id = standard_framework if standard_framework in STANDARD_FRAMEWORKS else "osha_ansi"
    out = []
    for r in rows:
        d = dict(r)
        d["enabled"] = bool(d["enabled"])
        d["catalog"] = REGULATORY_CATALOG.get(d["code"], {})
        resolved = resolve_standard_clause(d["code"], fw_id, fallback_standard=d["regulatory_ref"])
        d["resolved_standard"] = resolved["standard"]
        d["resolved_framework"] = resolved["framework_id"]
        out.append(d)
    return out


@router.post("/api/rules", status_code=201)
def create_rule(body: SafetyRuleCreate) -> dict:
    rid = f"rule-{uuid.uuid4().hex[:8]}"
    clean_code = body.code.strip().upper().replace(" ", "_")
    ind = body.industry.strip().lower().replace(" ", "_") or "all"
    with get_conn() as conn:
        dup = conn.execute("SELECT id FROM safety_rules WHERE code = ?", (clean_code,)).fetchone()
        if dup:
            raise HTTPException(status_code=409, detail=f"Rule code '{clean_code}' already exists")
        conn.execute(
            """
            INSERT INTO safety_rules (
                id, code, name, description, regulatory_ref, industry, category, severity,
                preemptive_threshold_sec, cooldown_sec, enabled
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                rid,
                clean_code,
                body.name.strip(),
                body.description.strip(),
                body.regulatory_ref.strip(),
                ind,
                body.category.strip().lower(),
                body.severity,
                body.preemptive_threshold_sec,
                body.cooldown_sec,
                1 if body.enabled else 0,
            ),
        )
        created = dict(conn.execute("SELECT * FROM safety_rules WHERE id = ?", (rid,)).fetchone())
    created["enabled"] = bool(created["enabled"])
    return created


@router.patch("/api/rules/{rule_id}")
def update_rule(rule_id: str, body: SafetyRuleUpdate) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM safety_rules WHERE id = ? OR code = ?", (rule_id, rule_id)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Safety rule not found")
        fields = []
        vals: list[object] = []
        if body.enabled is not None:
            fields.append("enabled = ?")
            vals.append(1 if body.enabled else 0)
        if body.severity is not None:
            fields.append("severity = ?")
            vals.append(body.severity)
        if body.preemptive_threshold_sec is not None:
            fields.append("preemptive_threshold_sec = ?")
            vals.append(body.preemptive_threshold_sec)
        if body.cooldown_sec is not None:
            fields.append("cooldown_sec = ?")
            vals.append(body.cooldown_sec)
        if fields:
            vals.append(row["id"])
            conn.execute(f"UPDATE safety_rules SET {', '.join(fields)} WHERE id = ?", vals)
        updated = dict(conn.execute("SELECT * FROM safety_rules WHERE id = ?", (row["id"],)).fetchone())
    updated["enabled"] = bool(updated["enabled"])
    return updated


@router.delete("/api/rules/{rule_id}")
def delete_rule(rule_id: str) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM safety_rules WHERE id = ? OR code = ?", (rule_id, rule_id)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Safety rule not found")
        conn.execute("DELETE FROM safety_rules WHERE id = ?", (row["id"],))
    return {"deleted": True, "id": row["id"]}


@router.get("/api/settings/provider")
def get_provider_settings() -> dict:
    cfg = load_provider_config()
    return {
        "active_provider": cfg.get("active_provider", "local"),
        "openai_model": cfg.get("openai_model", "gpt-4o-mini"),
        "openai_api_key_masked": mask_secret(cfg.get("openai_api_key", "")),
        "has_openai_key": bool(cfg.get("openai_api_key")),
        "gemini_model": cfg.get("gemini_model", "gemini-2.5-flash"),
        "gemini_api_key_masked": mask_secret(cfg.get("gemini_api_key", "")),
        "has_gemini_key": bool(cfg.get("gemini_api_key")),
        "roboflow_model_id": cfg.get("roboflow_model_id", "ppe-detection-l80fg/4"),
        "roboflow_api_key_masked": mask_secret(cfg.get("roboflow_api_key", "")),
        "has_roboflow_key": bool(cfg.get("roboflow_api_key")),
        "escalation_timeout_sec": int(cfg.get("escalation_timeout_sec", 120)),
    }


@router.put("/api/settings/provider")
def update_provider_settings(body: ProviderSettingsUpdate) -> dict:
    cfg = load_provider_config()
    data = body.model_dump(exclude_none=True)
    for k, v in data.items():
        if k.endswith("_api_key") and ("••••" in str(v)):
            continue
        cfg[k] = v

    with get_conn() as conn:
        conn.execute(
            "INSERT INTO settings (key, value_json, updated_at) VALUES ('provider_config', ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
            (json.dumps(cfg), utc_now_iso()),
        )
    return get_provider_settings()


@router.get("/api/api-keys")
def list_api_keys() -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, name, key_prefix, site_id, status, last_used_at, created_at FROM api_keys ORDER BY created_at DESC"
        ).fetchall()
    return [dict(r) for r in rows]


@router.post("/api/api-keys", status_code=201)
def create_api_key(body: ApiKeyCreate) -> dict:
    raw_key = f"aegis_live_{secrets.token_hex(16)}"
    kid = f"key-{uuid.uuid4().hex[:8]}"
    prefix = raw_key[:15]
    now = utc_now_iso()
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO api_keys (id, name, key_prefix, key_hash, site_id, status, last_used_at, created_at) VALUES (?, ?, ?, ?, ?, 'ACTIVE', NULL, ?)",
            (kid, body.name, prefix, hash_api_key(raw_key), body.site_id, now),
        )
    return {
        "id": kid,
        "name": body.name,
        "key_prefix": prefix,
        "site_id": body.site_id,
        "status": "ACTIVE",
        "created_at": now,
        "api_key": raw_key,
    }


@router.delete("/api/api-keys/{key_id}")
def revoke_api_key(key_id: str) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM api_keys WHERE id = ?", (key_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="API key not found")
        conn.execute("UPDATE api_keys SET status = 'REVOKED' WHERE id = ?", (key_id,))
    return {"id": key_id, "status": "REVOKED"}


@router.post("/api/v1/inspect")
async def scaas_external_inspect(
    file: UploadFile = File(...),
    site_id: Optional[str] = Form(default=None),
    camera_id: Optional[str] = Form(default=None),
    industry: Optional[str] = Form(default=None),
    standard_framework: Optional[str] = Form(default=None),
    create_alerts: bool = Form(default=True),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
) -> dict:
    """Public SCaaS inspection endpoint authenticated via X-API-Key header."""
    if not x_api_key:
        raise HTTPException(status_code=401, detail="Missing X-API-Key header")

    key_hash = hash_api_key(x_api_key.strip())
    with get_conn() as conn:
        key_row = conn.execute(
            "SELECT id, site_id, status FROM api_keys WHERE key_hash = ?", (key_hash,)
        ).fetchone()
        if not key_row or key_row["status"] != "ACTIVE":
            raise HTTPException(status_code=401, detail="Invalid or revoked API key")
        conn.execute("UPDATE api_keys SET last_used_at = ? WHERE id = ?", (utc_now_iso(), key_row["id"]))

    effective_site = site_id or key_row["site_id"] or "site-alpha"
    orig_name = Path(file.filename or "upload.jpg").name
    ext = Path(orig_name).suffix.lower() or ".jpg"
    media_type = "video" if ext in (".mp4", ".mov", ".avi", ".mkv", ".webm") else "image"

    stored_name = f"api_{uuid.uuid4().hex[:10]}{ext}"
    dest = UPLOADS_DIR / stored_name
    with dest.open("wb") as out:
        shutil.copyfileobj(file.file, out)

    result = await hse_agent.inspect_media(
        file_path=dest,
        media_type=media_type,
        source_filename=orig_name,
        input_media_url=f"/media/uploads/{stored_name}",
        site_id=effective_site,
        camera_id=camera_id,
        industry=industry,
        standard_framework=standard_framework,
        create_alerts=create_alerts,
    )
    return result
