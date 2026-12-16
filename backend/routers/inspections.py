"""Multi-industry photo & video safety inspection endpoints and built-in sample media catalog."""

from __future__ import annotations

import json
import shutil
import uuid
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, Response, UploadFile

from backend.config import SAMPLES_DIR, UPLOADS_DIR
from backend.database import get_conn
from backend.models import SampleAnalyzeRequest
from backend.services.hse_agent import hse_agent

router = APIRouter(tags=["Media Inspections"])

BUILTIN_SAMPLES = [
    {
        "id": "crane_yard_photo",
        "title": "Construction · Crane Yard",
        "industry": "construction",
        "media_type": "image",
        "filename": "crane_yard.jpg",
        "url": "/media/samples/crane_yard.jpg",
        "camera_id": "cam-01",
        "description": "Gantry crane bay with steel laydown exclusion perimeter and crew PPE audit.",
    },
    {
        "id": "oil_gas_refinery_photo",
        "title": "Oil & Gas · Process Manifold",
        "industry": "oil_gas",
        "media_type": "image",
        "filename": "oil_gas_refinery.jpg",
        "url": "/media/samples/oil_gas_refinery.jpg",
        "camera_id": "cam-03",
        "description": "Hydrocarbon manifold deck with FR coverall verification & containment boundary.",
    },
    {
        "id": "healthcare_clinical_photo",
        "title": "Healthcare · Clinical Anteroom",
        "industry": "healthcare",
        "media_type": "image",
        "filename": "healthcare_clinical.jpg",
        "url": "/media/samples/healthcare_clinical.jpg",
        "camera_id": "cam-05",
        "description": "Hospital isolation corridor with clinical mask/glove verification & biohazard station.",
    },
    {
        "id": "environmental_facility_photo",
        "title": "Environment · Spill Bund Yard",
        "industry": "environment",
        "media_type": "image",
        "filename": "environmental_facility.jpg",
        "url": "/media/samples/environmental_facility.jpg",
        "camera_id": "cam-06",
        "description": "Secondary containment bund & stormwater runoff protection audit.",
    },
    {
        "id": "sample_oilgas_leak_preemption",
        "title": "Oil & Gas · Vapor Leak Video (6s)",
        "industry": "oil_gas",
        "media_type": "video",
        "filename": "sample_oilgas_leak_preemption.mp4",
        "url": "/media/samples/sample_oilgas_leak_preemption.mp4",
        "camera_id": "cam-03",
        "description": "72-frame H.264 clip detecting hydrocarbon vapor plume & pre-emptive operator approach.",
    },
    {
        "id": "sample_forklift_preemption",
        "title": "Logistics · Forklift Video (6s)",
        "industry": "logistics",
        "media_type": "video",
        "filename": "sample_forklift_preemption.mp4",
        "url": "/media/samples/sample_forklift_preemption.mp4",
        "camera_id": "cam-07",
        "description": "72-frame H.264 clip demonstrating converging forklift & pedestrian TTI countdown.",
    },
    {
        "id": "sample_crane_ppe_audit",
        "title": "Construction · Crane PPE Video (6s)",
        "industry": "construction",
        "media_type": "video",
        "filename": "sample_crane_ppe_audit.mp4",
        "url": "/media/samples/sample_crane_ppe_audit.mp4",
        "camera_id": "cam-01",
        "description": "72-frame H.264 clip tracking an unhelmeted worker entering crane drop perimeter.",
    },
]


@router.get("/api/samples")
def list_samples() -> list[dict]:
    return [s for s in BUILTIN_SAMPLES if (SAMPLES_DIR / s["filename"]).exists()]


@router.get("/api/inspections")
def list_inspections(
    site_id: Optional[str] = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
) -> list[dict]:
    with get_conn() as conn:
        if site_id:
            rows = conn.execute(
                "SELECT * FROM inspections WHERE site_id = ? ORDER BY created_at DESC LIMIT ?",
                (site_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM inspections ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["findings"] = json.loads(d.pop("findings_json", "[]"))
        d["timeline"] = json.loads(d.pop("timeline_json", "[]"))
        d["agent_steps"] = json.loads(d.pop("agent_steps_json", "[]"))
        out.append(d)
    return out


@router.get("/api/inspections/{inspection_id}")
def get_inspection(inspection_id: str) -> dict:
    item = hse_agent.get_inspection(inspection_id)
    if not item:
        raise HTTPException(status_code=404, detail="Inspection not found")
    return item


@router.delete("/api/inspections/{inspection_id}")
def delete_inspection(inspection_id: str) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM inspections WHERE id = ?", (inspection_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Inspection not found")
        conn.execute("DELETE FROM inspections WHERE id = ?", (inspection_id,))
    return {"deleted": True, "id": inspection_id}


@router.post("/api/inspections/analyze")
async def analyze_uploaded_media(
    file: UploadFile = File(...),
    site_id: str = Form(default="site-alpha"),
    camera_id: Optional[str] = Form(default=None),
    industry: Optional[str] = Form(default=None),
    standard_framework: Optional[str] = Form(default=None),
    create_alerts: bool = Form(default=True),
) -> dict:
    orig_name = Path(file.filename or "capture.jpg").name
    ext = Path(orig_name).suffix.lower() or ".jpg"
    video_exts = {".mp4", ".mov", ".avi", ".mkv", ".webm"}
    image_exts = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}

    if ext in video_exts or (file.content_type or "").startswith("video/"):
        media_type = "video"
    elif ext in image_exts or (file.content_type or "").startswith("image/"):
        media_type = "image"
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported media format: {ext}")

    stored_name = f"upload_{uuid.uuid4().hex[:10]}{ext}"
    dest = UPLOADS_DIR / stored_name
    with dest.open("wb") as out:
        shutil.copyfileobj(file.file, out)

    try:
        return await hse_agent.inspect_media(
            file_path=dest,
            media_type=media_type,
            source_filename=orig_name,
            input_media_url=f"/media/uploads/{stored_name}",
            site_id=site_id,
            camera_id=camera_id or None,
            industry=industry,
            standard_framework=standard_framework,
            create_alerts=create_alerts,
        )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to analyze media: {exc}")


@router.post("/api/inspections/analyze-sample")
async def analyze_builtin_sample(body: SampleAnalyzeRequest) -> dict:
    sample = next((s for s in BUILTIN_SAMPLES if s["id"] == body.sample_id), None)
    if not sample:
        raise HTTPException(status_code=404, detail="Sample not found")
    path = SAMPLES_DIR / sample["filename"]
    if not path.exists():
        raise HTTPException(status_code=404, detail="Sample media file missing")

    return await hse_agent.inspect_media(
        file_path=path,
        media_type=sample["media_type"],
        source_filename=sample["filename"],
        input_media_url=sample["url"],
        site_id=body.site_id,
        camera_id=body.camera_id or sample.get("camera_id"),
        industry=body.industry or sample.get("industry"),
        standard_framework=body.standard_framework,
        create_alerts=body.create_alerts,
    )


@router.get("/api/inspections/{inspection_id}/report")
def download_inspection_report(
    inspection_id: str,
    format: str = Query(default="md", pattern="^(md|json)$"),
) -> Response:
    item = hse_agent.get_inspection(inspection_id)
    if not item:
        raise HTTPException(status_code=404, detail="Inspection not found")
    if format == "json":
        return Response(
            content=json.dumps(item, indent=2),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{inspection_id}_report.json"'},
        )
    return Response(
        content=item["report_markdown"],
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{inspection_id}_report.md"'},
    )
