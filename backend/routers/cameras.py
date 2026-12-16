"""Live multi-industry camera fleet management, snapshots, MJPEG, scenarios, and webcam ingestion."""

from __future__ import annotations

import json
import uuid
from typing import Optional

from fastapi import APIRouter, File, HTTPException, Query, Response, UploadFile
from fastapi.responses import StreamingResponse

from backend.database import get_conn, utc_now_iso
from backend.models import CameraCreate, CameraUpdate, ScenarioRequest
from backend.services.hse_agent import load_provider_config
from backend.services.stream_manager import stream_manager

router = APIRouter(prefix="/api/cameras", tags=["Live Cameras"])


def _serialize_camera(row: dict) -> dict:
    d = dict(row)
    d["industry"] = d.get("industry") or "general"
    d["standard_framework"] = d.get("standard_framework") or "osha_ansi"
    d["zones"] = json.loads(d.pop("zones_json", "[]"))
    live = stream_manager.get_camera_state(d["id"])
    if live:
        d["live"] = live
        d["last_risk_score"] = live["risk_score"]
        d["last_risk_state"] = live["risk_state"]
    return d


@router.get("")
def list_cameras(
    site_id: Optional[str] = Query(default=None),
    industry: Optional[str] = Query(default=None),
) -> list[dict]:
    clauses = []
    params: list[object] = []
    if site_id:
        clauses.append("c.site_id = ?")
        params.append(site_id)
    if industry and industry != "all":
        clauses.append("COALESCE(s.industry, 'general') = ?")
        params.append(industry.lower())
    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""

    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT c.*, COALESCE(s.industry, 'general') AS industry, "
            f"COALESCE(s.standard_framework, 'osha_ansi') AS standard_framework "
            f"FROM cameras c LEFT JOIN sites s ON c.site_id = s.id {where} ORDER BY c.created_at ASC",
            params,
        ).fetchall()
    return [_serialize_camera(dict(r)) for r in rows]


@router.post("", status_code=201)
def create_camera(body: CameraCreate) -> dict:
    cid = f"cam-{uuid.uuid4().hex[:6]}"
    now = utc_now_iso()
    status = "ONLINE"
    if body.source_type in ("rtsp", "http"):
        ok, probed_status = stream_manager.probe_external_stream(body.source_uri)
        status = probed_status if ok else "OFFLINE"

    zones = [z.model_dump() for z in body.zones]
    if not zones:
        zones = [{
            "id": f"zone-{uuid.uuid4().hex[:5]}",
            "name": f"{body.zone_name} Perimeter",
            "type": "exclusion",
            "points": [[0.20, 0.42], [0.55, 0.42], [0.58, 0.80], [0.18, 0.78]],
            "buffer_dist": 0.06,
        }]

    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO cameras (
                id, site_id, name, zone_name, source_type, source_uri, status, fps,
                zones_json, active_scenario, last_risk_score, last_risk_state, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'normal', 10.0, 'SAFE', ?)
            """,
            (
                cid,
                body.site_id,
                body.name,
                body.zone_name,
                body.source_type,
                body.source_uri,
                status,
                body.fps,
                json.dumps(zones),
                now,
            ),
        )
        row = dict(conn.execute(
            "SELECT c.*, COALESCE(s.industry, 'general') AS industry, "
            "COALESCE(s.standard_framework, 'osha_ansi') AS standard_framework "
            "FROM cameras c LEFT JOIN sites s ON c.site_id = s.id WHERE c.id = ?",
            (cid,),
        ).fetchone())
    return _serialize_camera(row)


@router.patch("/{camera_id}")
def update_camera(camera_id: str, body: CameraUpdate) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM cameras WHERE id = ?", (camera_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Camera not found")
        fields = []
        vals: list[object] = []
        if body.name is not None:
            fields.append("name = ?")
            vals.append(body.name)
        if body.zone_name is not None:
            fields.append("zone_name = ?")
            vals.append(body.zone_name)
        if body.source_type is not None:
            fields.append("source_type = ?")
            vals.append(body.source_type)
        if body.source_uri is not None:
            fields.append("source_uri = ?")
            vals.append(body.source_uri)
        if body.status is not None:
            fields.append("status = ?")
            vals.append(body.status)
        if body.zones is not None:
            fields.append("zones_json = ?")
            vals.append(json.dumps([z.model_dump() for z in body.zones]))
        if fields:
            vals.append(camera_id)
            conn.execute(f"UPDATE cameras SET {', '.join(fields)} WHERE id = ?", vals)
        updated = dict(conn.execute(
            "SELECT c.*, COALESCE(s.industry, 'general') AS industry, "
            "COALESCE(s.standard_framework, 'osha_ansi') AS standard_framework "
            "FROM cameras c LEFT JOIN sites s ON c.site_id = s.id WHERE c.id = ?",
            (camera_id,),
        ).fetchone())
    return _serialize_camera(updated)


@router.delete("/{camera_id}")
def delete_camera(camera_id: str) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM cameras WHERE id = ?", (camera_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Camera not found")
        conn.execute("DELETE FROM cameras WHERE id = ?", (camera_id,))
    return {"deleted": True, "id": camera_id}


@router.get("/{camera_id}/snapshot")
def get_snapshot(camera_id: str) -> Response:
    jpg = stream_manager.get_camera_snapshot_bytes(camera_id)
    if jpg is None:
        raise HTTPException(status_code=404, detail="Camera snapshot not found")
    return Response(content=jpg, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@router.get("/{camera_id}/stream")
def get_mjpeg_stream(camera_id: str) -> StreamingResponse:
    jpg = stream_manager.get_camera_snapshot_bytes(camera_id)
    if jpg is None:
        raise HTTPException(status_code=404, detail="Camera not found")
    return StreamingResponse(
        stream_manager.mjpeg_generator(camera_id),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


@router.post("/{camera_id}/scenario")
async def trigger_scenario(camera_id: str, body: ScenarioRequest) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM cameras WHERE id = ?", (camera_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Camera not found")
        rules_map = {r["code"]: dict(r) for r in conn.execute("SELECT * FROM safety_rules").fetchall()}

    stream_manager.set_scenario(camera_id, body.scenario)
    with get_conn() as conn:
        updated_cam = dict(conn.execute(
            "SELECT c.*, COALESCE(s.industry, 'general') AS industry, "
            "COALESCE(s.standard_framework, 'osha_ansi') AS standard_framework "
            "FROM cameras c LEFT JOIN sites s ON c.site_id = s.id WHERE c.id = ?",
            (camera_id,),
        ).fetchone())
    pkt = await stream_manager.process_camera_tick(updated_cam, rules_map)
    await stream_manager.broadcast({"type": "telemetry", "timestamp": pkt["timestamp"], "cameras": [pkt]})
    return pkt


@router.post("/{camera_id}/frame")
async def push_live_frame(camera_id: str, file: UploadFile = File(...)) -> dict:
    """Ingest a live JPEG frame from browser webcam or edge device and run real-time HSE inference."""
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty frame payload")
    cfg = load_provider_config()
    pkt = await stream_manager.ingest_external_frame(camera_id, raw, cfg)
    if pkt is None:
        raise HTTPException(status_code=404, detail="Camera not found")
    return pkt
