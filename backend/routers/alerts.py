"""Alerts, alert routing channels, delivery audit receipts, and status workflow endpoints."""

from __future__ import annotations

import json
import uuid
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from backend.config import resolve_standard_clause
from backend.database import get_conn, utc_now_iso
from backend.models import AlertChannelCreate, AlertChannelUpdate, AlertPatch, AlertTestRequest, ViolationFlagRequest
from backend.services.alert_engine import alert_engine
from backend.services.hse_agent import hse_agent

router = APIRouter(tags=["Alerts & Routing"])


@router.get("/api/alerts")
def list_alerts(
    site_id: Optional[str] = Query(default=None),
    status: Optional[str] = Query(default=None),
    severity: Optional[str] = Query(default=None),
    alert_kind: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    standard_framework: Optional[str] = Query(default=None),
    limit: int = Query(default=60, ge=1, le=200),
) -> list[dict]:
    clauses = []
    params: list[object] = []
    if site_id:
        clauses.append("site_id = ?")
        params.append(site_id)
    if status:
        clauses.append("status = ?")
        params.append(status.upper())
    if severity:
        clauses.append("severity = ?")
        params.append(severity.upper())
    if alert_kind:
        clauses.append("alert_kind = ?")
        params.append(alert_kind.upper())
    if category:
        clauses.append("LOWER(COALESCE(violation_category, '')) = ?")
        params.append(category.strip().lower())
    if standard_framework:
        clauses.append("LOWER(COALESCE(standard_framework, '')) = ?")
        params.append(standard_framework.strip().lower())

    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    params.append(limit)

    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT * FROM alerts {where} ORDER BY created_at DESC LIMIT ?",
            params,
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["routed_targets"] = json.loads(d.pop("routed_targets_json", "[]"))
        d["escalated"] = bool(d.get("escalated", 0))
        out.append(d)
    return out


@router.get("/api/alerts/channels")
@router.get("/api/alert-channels")
def list_channels() -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM alert_channels ORDER BY created_at ASC").fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["enabled"] = bool(d["enabled"])
        out.append(d)
    return out


@router.post("/api/alert-channels", status_code=201)
def create_channel(body: AlertChannelCreate) -> dict:
    cid = f"ch-{uuid.uuid4().hex[:8]}"
    now = utc_now_iso()
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO alert_channels (id, name, channel_type, endpoint_url, min_severity, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (cid, body.name, body.channel_type, body.endpoint_url, body.min_severity, 1 if body.enabled else 0, now),
        )
        row = dict(conn.execute("SELECT * FROM alert_channels WHERE id = ?", (cid,)).fetchone())
    row["enabled"] = bool(row["enabled"])
    return row


@router.patch("/api/alert-channels/{channel_id}")
def update_channel(channel_id: str, body: AlertChannelUpdate) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM alert_channels WHERE id = ?", (channel_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Alert channel not found")
        fields = []
        vals: list[object] = []
        if body.name is not None:
            fields.append("name = ?")
            vals.append(body.name)
        if body.endpoint_url is not None:
            fields.append("endpoint_url = ?")
            vals.append(body.endpoint_url)
        if body.min_severity is not None:
            fields.append("min_severity = ?")
            vals.append(body.min_severity)
        if body.enabled is not None:
            fields.append("enabled = ?")
            vals.append(1 if body.enabled else 0)
        if fields:
            vals.append(channel_id)
            conn.execute(f"UPDATE alert_channels SET {', '.join(fields)} WHERE id = ?", vals)
        updated = dict(conn.execute("SELECT * FROM alert_channels WHERE id = ?", (channel_id,)).fetchone())
    updated["enabled"] = bool(updated["enabled"])
    return updated


@router.delete("/api/alert-channels/{channel_id}")
def delete_channel(channel_id: str) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM alert_channels WHERE id = ?", (channel_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Alert channel not found")
        conn.execute("DELETE FROM alert_channels WHERE id = ?", (channel_id,))
    return {"deleted": True, "id": channel_id}


@router.post("/api/alert-channels/{channel_id}/test")
async def test_alert_channel(channel_id: str) -> dict:
    res = await alert_engine.test_channel(channel_id)
    if res is None:
        raise HTTPException(status_code=404, detail="Alert channel not found")
    return res


@router.get("/api/alert-deliveries")
def list_deliveries(limit: int = Query(default=40, ge=1, le=200)) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM alert_deliveries ORDER BY delivered_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [dict(r) for r in rows]


@router.post("/api/alerts/test", status_code=201)
async def trigger_test_alert(body: AlertTestRequest) -> dict:
    created = await alert_engine.emit_alert(
        site_id=body.site_id,
        camera_id=body.camera_id,
        inspection_id=None,
        rule_code="PROX_FORKLIFT" if body.severity == "PREEMPTIVE" else "ZONE_EXCLUSION",
        severity=body.severity,
        alert_kind="PREEMPTIVE" if body.severity == "PREEMPTIVE" else "VIOLATION",
        title=body.title,
        description=body.description,
        zone_name="Verification Bay",
        tti_seconds=2.8 if body.severity == "PREEMPTIVE" else None,
        risk_score=76.0 if body.severity == "PREEMPTIVE" else 88.0,
        snapshot_url=f"/api/cameras/{body.camera_id}/snapshot" if body.camera_id else "",
        bypass_cooldown=True,
    )
    return created or {}


@router.post("/api/alerts/flag", status_code=201)
async def flag_violation(body: ViolationFlagRequest) -> dict:
    """Manually flag a PPE, operational, or environmental violation against a specific compliance standard."""
    clause = resolve_standard_clause(body.rule_code, body.standard_framework)
    reg_ref = (body.custom_standard_ref or "").strip() or clause["standard"]
    vcat = body.violation_category.strip().lower() or clause["category"]
    fw_id = clause["framework_id"]
    flagged_by = body.flagged_by.strip() or "HSE Inspector"

    snap_url = (body.snapshot_url or "").strip()
    if not snap_url and body.camera_id:
        snap_url = f"/api/cameras/{body.camera_id}/snapshot"
    elif not snap_url and body.inspection_id:
        insp_existing = hse_agent.get_inspection(body.inspection_id)
        if insp_existing:
            snap_url = insp_existing.get("annotated_media_url") or ""

    sev_score = {
        "CRITICAL": 92.0,
        "HIGH": 78.0,
        "PREEMPTIVE": 76.0,
        "MEDIUM": 58.0,
        "LOW": 42.0,
    }.get(body.severity, 72.0)

    full_desc = f"{body.description.strip()} [Flagged by {flagged_by}]"
    created = await alert_engine.emit_alert(
        site_id=body.site_id,
        camera_id=body.camera_id,
        inspection_id=body.inspection_id,
        rule_code=body.rule_code.strip().upper(),
        severity=body.severity,
        alert_kind="MANUAL_FLAG",
        title=body.title.strip(),
        description=full_desc,
        zone_name=body.zone_name.strip(),
        tti_seconds=None,
        risk_score=sev_score,
        regulatory_ref=reg_ref,
        standard_framework=fw_id,
        violation_category=vcat,
        snapshot_url=snap_url,
        bypass_cooldown=True,
    )

    updated_inspection = None
    if body.inspection_id:
        finding_entry = {
            "id": f"flag-{uuid.uuid4().hex[:6]}",
            "rule_code": body.rule_code.strip().upper(),
            "severity": body.severity,
            "alert_kind": "MANUAL_FLAG",
            "title": body.title.strip(),
            "description": body.description.strip(),
            "standard_framework": fw_id,
            "violation_category": vcat,
            "regulatory_ref": reg_ref,
            "remediation": clause.get("remediation", ""),
            "zone_name": body.zone_name.strip(),
            "tti_seconds": None,
            "flagged_by": flagged_by,
            "snapshot_url": snap_url,
        }
        updated_inspection = hse_agent.append_flagged_finding(body.inspection_id, finding_entry)
        if updated_inspection is None:
            raise HTTPException(status_code=404, detail="Referenced inspection not found")

    return {
        **(created or {}),
        "alert": created,
        "inspection": updated_inspection,
    }


@router.get("/api/alerts/{alert_id}")
def get_alert_detail(alert_id: str) -> dict:
    item = alert_engine.get_alert(alert_id)
    if not item:
        raise HTTPException(status_code=404, detail="Alert not found")
    return item


@router.patch("/api/alerts/{alert_id}")
async def patch_alert_status(alert_id: str, body: AlertPatch) -> dict:
    updated = await alert_engine.update_alert_status(
        alert_id=alert_id,
        status=body.status,
        acknowledged_by=body.acknowledged_by,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Alert not found")
    return updated
