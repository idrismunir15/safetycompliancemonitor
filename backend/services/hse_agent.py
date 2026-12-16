"""HSE Compliance Agent: multi-industry photo/video audit pipeline, report synthesis, and copilot."""

from __future__ import annotations

import json
import logging
import urllib.request
import uuid
from pathlib import Path
from typing import Any

import av
from PIL import Image

from backend.config import (
    DEFAULT_PROVIDER_CONFIG,
    REGULATORY_CATALOG,
    STANDARD_FRAMEWORKS,
    UPLOADS_DIR,
    get_industry_profile,
    resolve_standard_clause,
)
from backend.database import get_conn, utc_now_iso
from backend.services.alert_engine import alert_engine
from backend.services.media_generator import render_annotated_image
from backend.services.preemption_engine import PreemptionEngine
from backend.services.vision_engine import analyze_image

logger = logging.getLogger(__name__)


def load_provider_config() -> dict[str, Any]:
    with get_conn() as conn:
        row = conn.execute("SELECT value_json FROM settings WHERE key = 'provider_config'").fetchone()
    cfg = dict(DEFAULT_PROVIDER_CONFIG)
    if row:
        try:
            cfg.update(json.loads(row["value_json"]))
        except Exception:
            pass
    return cfg


def _load_rules_map() -> dict[str, dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM safety_rules").fetchall()
    return {r["code"]: dict(r) for r in rows}


def _load_site_profile(site_id: str | None) -> tuple[str, str]:
    if not site_id:
        return ("general", "osha_ansi")
    with get_conn() as conn:
        row = conn.execute("SELECT industry, COALESCE(standard_framework, 'osha_ansi') AS standard_framework FROM sites WHERE id = ?", (site_id,)).fetchone()
    if not row:
        return ("general", "osha_ansi")
    return (str(row["industry"]), str(row["standard_framework"] or "osha_ansi"))


def _load_camera_zones(camera_id: str | None) -> list[dict[str, Any]]:
    if not camera_id:
        return [
            {
                "id": "zone-default",
                "name": "Primary Safety Perimeter",
                "type": "exclusion",
                "points": [[0.22, 0.35], [0.75, 0.35], [0.80, 0.85], [0.20, 0.85]],
                "buffer_dist": 0.06,
            }
        ]
    with get_conn() as conn:
        row = conn.execute("SELECT zones_json FROM cameras WHERE id = ?", (camera_id,)).fetchone()
    if not row:
        return []
    try:
        return json.loads(row["zones_json"])
    except Exception:
        return []


def _synthesize_report_markdown(
    filename: str,
    media_type: str,
    industry: str,
    compliance_score: float,
    risk_state: str,
    provider_used: str,
    raw_detections: int,
    findings: list[dict[str, Any]],
    duration_sec: float | None = None,
    standard_framework: str = "osha_ansi",
) -> str:
    """Synthesize a structured professional EHS Compliance Report tailored to industry & standard framework."""
    preemptive_cnt = sum(1 for f in findings if f.get("alert_kind") == "PREEMPTIVE")
    violation_cnt = len(findings) - preemptive_cnt
    prof = get_industry_profile(industry)
    fw_info = STANDARD_FRAMEWORKS.get(standard_framework, STANDARD_FRAMEWORKS["osha_ansi"])
    standards_str = ", ".join(prof["standards"])  # type: ignore[arg-type]

    lines = [
        "# AegisHSE Compliance Inspection Report",
        "",
        f"- **Industry Profile:** `{prof['label']}` ({standards_str})",
        f"- **Compliance Standard:** `{fw_info['label']}` — {fw_info.get('scope', '')}",
        f"- **Inspected Media:** `{filename}` ({media_type.upper()})"
        + (f" · **Duration:** `{duration_sec:.1f}s`" if duration_sec else ""),
        f"- **Compliance Score:** `{compliance_score:.0f} / 100` (**{risk_state}**)",
        f"- **Vision Engine:** `{provider_used}` · **Raw Detections:** `{raw_detections}` · **Deduplicated Findings:** `{len(findings)}` (`{preemptive_cnt}` pre-emptive, `{violation_cnt}` violations)",
        "",
        "## Executive Summary",
    ]
    if not findings:
        lines.append(
            f"All inspected personnel, equipment, and environmental cues in `{filename}` complied with active "
            f"**{prof['label']}** safety policies under **{fw_info['label']}**. No pre-emptive conflicts or regulatory violations were detected."
        )
    else:
        lines.append(
            f"The HSE Compliance Agent audited `{filename}` against **{prof['label']}** rules ({fw_info['label']}). "
            f"Identified **{preemptive_cnt} pre-emptive hazard vector(s)** and **{violation_cnt} compliance finding(s)**."
        )

    if findings:
        lines.extend(["", "## Key Findings & Regulatory Standards"])
        for idx, f in enumerate(findings, start=1):
            ts_info = f"Frame {f['frame']} ({f['timestamp_sec']}s)" if f.get("frame") is not None else "Manual Flag / Static"
            tti_info = f" · **TTI {f['tti_seconds']}s**" if f.get("tti_seconds") is not None else ""
            cat_info = f" · *Category:* `{f.get('violation_category', 'safety').upper()}`"
            src_info = f" *(Manual Flag by {f['flagged_by']})*" if f.get("alert_kind") == "MANUAL_FLAG" and f.get("flagged_by") else ""
            lines.append(
                f"{idx}. **[{f['severity']}] {f['title']}** ({ts_info}{tti_info}){src_info}  \n"
                f"   *Standard:* `{f['regulatory_ref']}` · *Zone:* {f.get('zone_name', 'Worksite')}{cat_info}  \n"
                f"   {f['description']}"
            )

        lines.extend(["", "## Immediate & Corrective Recommendations"])
        seen_rem: set[str] = set()
        for f in findings:
            rem = f.get("remediation") or REGULATORY_CATALOG.get(f["rule_code"], {}).get("remediation", "")
            if rem and rem not in seen_rem:
                seen_rem.add(rem)
                lines.append(f"- **{f['rule_code']} ({f['regulatory_ref']}):** {rem}")
    else:
        lines.extend([
            "",
            "## Preventive Recommendations",
            "- Maintain routine shift verification and continuous pre-emptive camera telemetry.",
        ])

    return "\n".join(lines)


class HSEAgent:
    """Orchestrates end-to-end multi-industry picture & video auditing and interactive EHS chat."""

    async def inspect_media(
        self,
        *,
        file_path: Path,
        media_type: str,
        source_filename: str,
        input_media_url: str,
        site_id: str = "site-alpha",
        camera_id: str | None = None,
        industry: str | None = None,
        standard_framework: str | None = None,
        create_alerts: bool = True,
    ) -> dict[str, Any]:
        """Run full multi-stage HSE inspection on an uploaded or sample image/video."""
        inspection_id = f"insp-{uuid.uuid4().hex[:10]}"
        provider_cfg = load_provider_config()
        rules_map = _load_rules_map()
        zones = _load_camera_zones(camera_id)

        site_ind, site_fw = _load_site_profile(site_id)
        fname_l = source_filename.lower()
        effective_industry = (industry or "").strip().lower()
        if not effective_industry or effective_industry == "auto":
            if "oil" in fname_l or "refinery" in fname_l or "welding" in fname_l:
                effective_industry = "oil_gas"
            elif "health" in fname_l or "clinical" in fname_l:
                effective_industry = "healthcare"
            elif "env" in fname_l:
                effective_industry = "environment"
            elif "warehouse" in fname_l or "forklift" in fname_l:
                effective_industry = "logistics"
            elif "crane" in fname_l or "loading" in fname_l:
                effective_industry = "construction"
            else:
                effective_industry = site_ind

        req_fw = (standard_framework or "").strip().lower()
        if req_fw in STANDARD_FRAMEWORKS:
            effective_framework = req_fw
        elif site_fw in STANDARD_FRAMEWORKS:
            effective_framework = site_fw
        else:
            effective_framework = "osha_ansi"

        if not camera_id:
            if "forklift" in fname_l or "warehouse" in fname_l:
                zones = _load_camera_zones("cam-07")
            elif "oil" in fname_l or "refinery" in fname_l:
                zones = _load_camera_zones("cam-03")
            elif "health" in fname_l or "clinical" in fname_l:
                zones = _load_camera_zones("cam-05")
            elif "env" in fname_l:
                zones = _load_camera_zones("cam-06")
            elif "crane" in fname_l:
                zones = _load_camera_zones("cam-01")
            elif "welding" in fname_l:
                zones = _load_camera_zones("cam-04")
            elif "loading" in fname_l:
                zones = _load_camera_zones("cam-02")

        prof = get_industry_profile(effective_industry)
        ppe_flags = {
            "require_hardhat": bool(prof.get("require_hardhat", True)),
            "require_vest": bool(prof.get("require_vest", True)),
            "require_fr_ppe": bool(prof.get("require_fr_ppe", False)),
            "require_clinical_ppe": bool(prof.get("require_clinical_ppe", False)),
        }

        if media_type == "video":
            result = await self._inspect_video(
                inspection_id=inspection_id,
                file_path=file_path,
                source_filename=source_filename,
                industry=effective_industry,
                standard_framework=effective_framework,
                zones=zones,
                rules_map=rules_map,
                provider_cfg=provider_cfg,
                ppe_flags=ppe_flags,
            )
        else:
            result = await self._inspect_photo(
                inspection_id=inspection_id,
                file_path=file_path,
                source_filename=source_filename,
                industry=effective_industry,
                standard_framework=effective_framework,
                zones=zones,
                rules_map=rules_map,
                provider_cfg=provider_cfg,
                ppe_flags=ppe_flags,
            )

        now_iso = utc_now_iso()
        findings = result["findings"]
        preemptive_cnt = sum(1 for f in findings if f.get("alert_kind") == "PREEMPTIVE")
        violation_cnt = len(findings) - preemptive_cnt

        with get_conn() as conn:
            conn.execute(
                """
                INSERT INTO inspections (
                    id, site_id, camera_id, industry, standard_framework, media_type, source_filename, input_media_url, annotated_media_url,
                    provider_used, compliance_score, risk_state, raw_detections_count, deduped_violations_count,
                    preemptive_count, summary_text, report_markdown, findings_json, timeline_json, agent_steps_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    inspection_id,
                    site_id,
                    camera_id,
                    effective_industry,
                    effective_framework,
                    media_type,
                    source_filename,
                    input_media_url,
                    result["annotated_media_url"],
                    result["provider_used"],
                    result["compliance_score"],
                    result["risk_state"],
                    result["raw_detections_count"],
                    violation_cnt,
                    preemptive_cnt,
                    result["summary_text"],
                    result["report_markdown"],
                    json.dumps(findings),
                    json.dumps(result["timeline"]),
                    json.dumps(result["agent_steps"]),
                    now_iso,
                ),
            )

        created_alerts: list[dict[str, Any]] = []
        if create_alerts:
            for f in findings:
                if f["severity"] in ("PREEMPTIVE", "CRITICAL", "HIGH"):
                    alt = await alert_engine.emit_alert(
                        site_id=site_id,
                        camera_id=camera_id,
                        inspection_id=inspection_id,
                        rule_code=f["rule_code"],
                        severity=f["severity"],
                        alert_kind=f["alert_kind"],
                        title=f["title"],
                        description=f["description"],
                        zone_name=f.get("zone_name", "Inspected Media"),
                        tti_seconds=f.get("tti_seconds"),
                        risk_score=100.0 - result["compliance_score"] + 20.0,
                        regulatory_ref=f["regulatory_ref"],
                        standard_framework=f.get("standard_framework", effective_framework),
                        violation_category=f.get("violation_category", ""),
                        snapshot_url=f.get("snapshot_url") or result["annotated_media_url"],
                        bypass_cooldown=False,
                        cooldown_sec=10,
                    )
                    if alt:
                        created_alerts.append(alt)

        record = self.get_inspection(inspection_id)
        if record:
            record["created_alerts"] = created_alerts
        return record or {}

    async def _inspect_photo(
        self,
        *,
        inspection_id: str,
        file_path: Path,
        source_filename: str,
        industry: str,
        standard_framework: str,
        zones: list[dict[str, Any]],
        rules_map: dict[str, dict[str, Any]],
        provider_cfg: dict[str, Any],
        ppe_flags: dict[str, bool],
    ) -> dict[str, Any]:
        with Image.open(file_path) as im:
            pil_img = im.convert("RGB")

        vision = analyze_image(
            pil_img,
            context={"filename": source_filename, "industry": industry, "standard_framework": standard_framework},
            provider_cfg=provider_cfg,
        )
        engine = PreemptionEngine()
        eval_res = engine.evaluate_frame_risk(
            scope_id=inspection_id,
            detections=vision["detections"],
            zones=zones,
            rules_by_code=rules_map,
            timestamp=1.0,
            standard_framework=standard_framework,
            **ppe_flags,
        )

        out_name = f"annotated_{inspection_id}.jpg"
        out_path = UPLOADS_DIR / out_name
        render_annotated_image(
            pil_img,
            eval_res["detections"],
            zones,
            eval_res["preemptive_events"],
            eval_res["violations"],
            out_path,
        )
        annotated_url = f"/media/uploads/{out_name}"

        findings: list[dict[str, Any]] = []
        seen_keys: set[tuple[str, str]] = set()
        for item in eval_res["preemptive_events"] + eval_res["violations"]:
            k = (item["rule_code"], item.get("track_id") or "")
            if k in seen_keys:
                continue
            seen_keys.add(k)
            findings.append({
                "id": f"fnd-{uuid.uuid4().hex[:6]}",
                "rule_code": item["rule_code"],
                "severity": item["severity"],
                "alert_kind": item["alert_kind"],
                "title": item["title"],
                "description": item["description"],
                "standard_framework": item.get("standard_framework", standard_framework),
                "violation_category": item.get("violation_category", "safety"),
                "regulatory_ref": item["regulatory_ref"],
                "remediation": item.get("remediation", ""),
                "zone_name": item.get("zone_name", "Worksite"),
                "tti_seconds": item.get("tti_seconds"),
                "frame": 0,
                "timestamp_sec": 0.0,
                "snapshot_url": annotated_url,
            })

        penalty = sum(
            22 if f["severity"] == "CRITICAL" else (16 if f["severity"] in ("PREEMPTIVE", "HIGH") else 9)
            for f in findings
        )
        compliance_score = max(12.0, min(100.0, 100.0 - penalty))
        risk_state = eval_res["risk_state"]
        raw_cnt = len(eval_res["detections"])
        prof = get_industry_profile(industry)
        fw_label = STANDARD_FRAMEWORKS.get(standard_framework, STANDARD_FRAMEWORKS["osha_ansi"])["label"]

        summary_text = (
            f"Inspected {pil_img.width}x{pil_img.height} image ({prof['label']} · {fw_label} · {vision['provider_note']}): "
            f"{raw_cnt} object(s) detected, {len(findings)} compliance finding(s)."
        )
        report_md = _synthesize_report_markdown(
            filename=source_filename,
            media_type="image",
            industry=industry,
            compliance_score=compliance_score,
            risk_state=risk_state,
            provider_used=vision["provider_used"],
            raw_detections=raw_cnt,
            findings=findings,
            standard_framework=standard_framework,
        )
        agent_steps = [
            {"stage": "Media Ingestion", "status": "completed", "detail": f"Decoded {pil_img.width}x{pil_img.height} image ({vision['environment_cues']['lighting_quality']} lighting)"},
            {"stage": "Vision & PPE Detection", "status": "completed", "detail": f"{vision['provider_note']} extracted {raw_cnt} entities in {vision['latency_ms']} ms"},
            {"stage": "Pre-emptive Risk & Geometry", "status": "completed", "detail": f"Evaluated {prof['label']} rules under {fw_label} & {len(zones)} zone(s); {len(eval_res['preemptive_events'])} TTI forecast(s)"},
            {"stage": "Regulatory Audit & Synthesis", "status": "completed", "detail": f"Compliance score {compliance_score:.0f}/100 ({risk_state}); report compiled"},
        ]

        return {
            "annotated_media_url": annotated_url,
            "provider_used": vision["provider_used"],
            "compliance_score": round(compliance_score, 1),
            "risk_state": risk_state,
            "raw_detections_count": raw_cnt,
            "summary_text": summary_text,
            "report_markdown": report_md,
            "findings": findings,
            "timeline": [{
                "frame": 0,
                "timestamp_sec": 0.0,
                "risk_score": eval_res["risk_score"],
                "risk_state": risk_state,
                "detections_count": raw_cnt,
                "snapshot_url": annotated_url,
                "detections": eval_res["detections"],
                "preemptive_events": eval_res["preemptive_events"],
            }],
            "agent_steps": agent_steps,
        }

    async def _inspect_video(
        self,
        *,
        inspection_id: str,
        file_path: Path,
        source_filename: str,
        industry: str,
        standard_framework: str,
        zones: list[dict[str, Any]],
        rules_map: dict[str, dict[str, Any]],
        provider_cfg: dict[str, Any],
        ppe_flags: dict[str, bool],
    ) -> dict[str, Any]:
        decoded_frames: list[tuple[int, float, Image.Image]] = []
        duration_sec = 0.0
        total_frames = 0

        with av.open(str(file_path)) as container:
            vstream = container.streams.video[0]
            fps = float(vstream.average_rate) if vstream.average_rate else 12.0
            all_frames = []
            for idx, frame in enumerate(container.decode(video=0)):
                all_frames.append((idx, frame.to_image().convert("RGB")))
            total_frames = len(all_frames)
            duration_sec = total_frames / max(1.0, fps)
            if total_frames > 0:
                sample_target = min(10, total_frames)
                step = max(1, total_frames // sample_target)
                indices = list(range(0, total_frames, step))[:10]
                for idx in indices:
                    decoded_frames.append((idx, round(idx / max(1.0, fps), 2), all_frames[idx][1]))

        if not decoded_frames:
            raise ValueError("Video stream contained 0 decodable video frames.")

        engine = PreemptionEngine()
        timeline: list[dict[str, Any]] = []
        raw_total = 0
        deduped_findings: dict[tuple[str, str], dict[str, Any]] = {}
        peak_risk = 0.0
        peak_snapshot_url = ""
        provider_used = "local"

        total_sampled = max(1, len(decoded_frames) - 1)
        for s_idx, (frame_idx, ts_sec, pil_img) in enumerate(decoded_frames):
            progress = s_idx / total_sampled
            vision = analyze_image(
                pil_img,
                context={"filename": source_filename, "progress": progress, "industry": industry, "standard_framework": standard_framework},
                provider_cfg=provider_cfg,
            )
            provider_used = vision["provider_used"]
            eval_res = engine.evaluate_frame_risk(
                scope_id=inspection_id,
                detections=vision["detections"],
                zones=zones,
                rules_by_code=rules_map,
                timestamp=ts_sec + 0.1,
                standard_framework=standard_framework,
                **ppe_flags,
            )
            raw_total += len(eval_res["detections"])

            snap_name = f"annotated_{inspection_id}_f{frame_idx:04d}.jpg"
            snap_path = UPLOADS_DIR / snap_name
            render_annotated_image(
                pil_img,
                eval_res["detections"],
                zones,
                eval_res["preemptive_events"],
                eval_res["violations"],
                snap_path,
            )
            snap_url = f"/media/uploads/{snap_name}"

            if eval_res["risk_score"] >= peak_risk or not peak_snapshot_url:
                peak_risk = eval_res["risk_score"]
                peak_snapshot_url = snap_url

            timeline.append({
                "frame": frame_idx,
                "timestamp_sec": ts_sec,
                "risk_score": eval_res["risk_score"],
                "risk_state": eval_res["risk_state"],
                "detections_count": len(eval_res["detections"]),
                "preemptive_count": len(eval_res["preemptive_events"]),
                "violations_count": len(eval_res["violations"]),
                "snapshot_url": snap_url,
            })

            for item in eval_res["preemptive_events"] + eval_res["violations"]:
                k = (item["rule_code"], item.get("track_id") or "")
                existing = deduped_findings.get(k)
                if existing is None:
                    deduped_findings[k] = {
                        "id": f"fnd-{uuid.uuid4().hex[:6]}",
                        "rule_code": item["rule_code"],
                        "severity": item["severity"],
                        "alert_kind": item["alert_kind"],
                        "title": item["title"],
                        "description": item["description"],
                        "standard_framework": item.get("standard_framework", standard_framework),
                        "violation_category": item.get("violation_category", "safety"),
                        "regulatory_ref": item["regulatory_ref"],
                        "remediation": item.get("remediation", ""),
                        "zone_name": item.get("zone_name", "Worksite"),
                        "tti_seconds": item.get("tti_seconds"),
                        "frame": frame_idx,
                        "timestamp_sec": ts_sec,
                        "occurrences": 1,
                        "snapshot_url": snap_url,
                    }
                else:
                    existing["occurrences"] += 1

        findings = list(deduped_findings.values())
        penalty = sum(
            24 if f["severity"] == "CRITICAL" else (18 if f["severity"] in ("PREEMPTIVE", "HIGH") else 10)
            for f in findings
        )
        compliance_score = max(15.0, min(100.0, 100.0 - penalty))

        if any(f["severity"] == "CRITICAL" for f in findings):
            risk_state = "CRITICAL"
        elif any(f["alert_kind"] == "PREEMPTIVE" for f in findings):
            risk_state = "PREEMPTIVE"
        elif findings:
            risk_state = "WATCH"
        else:
            risk_state = "SAFE"

        prof = get_industry_profile(industry)
        fw_label = STANDARD_FRAMEWORKS.get(standard_framework, STANDARD_FRAMEWORKS["osha_ansi"])["label"]
        summary_text = (
            f"Sampled {len(decoded_frames)} keyframes across {total_frames} frames ({duration_sec:.1f}s, {prof['label']} · {fw_label}). "
            f"Deduplicated {raw_total} raw object observations into {len(findings)} unique safety finding(s)."
        )
        report_md = _synthesize_report_markdown(
            filename=source_filename,
            media_type="video",
            industry=industry,
            compliance_score=compliance_score,
            risk_state=risk_state,
            provider_used=provider_used,
            raw_detections=raw_total,
            findings=findings,
            duration_sec=duration_sec,
            standard_framework=standard_framework,
        )
        agent_steps = [
            {"stage": "Media Ingestion", "status": "completed", "detail": f"Decoded {total_frames} video frames ({duration_sec:.1f}s), sampled {len(decoded_frames)} keyframes"},
            {"stage": "Vision & PPE Detection", "status": "completed", "detail": f"Analyzed {len(decoded_frames)} keyframes via {provider_used} ({raw_total} total observations)"},
            {"stage": "Pre-emptive Risk & Deduplication", "status": "completed", "detail": f"Evaluated {prof['label']} rules under {fw_label} & collapsed duplicates into {len(findings)} finding(s)"},
            {"stage": "Regulatory Audit & Synthesis", "status": "completed", "detail": f"Score {compliance_score:.0f}/100 ({risk_state}); frame timeline & compliance report ready"},
        ]

        return {
            "annotated_media_url": peak_snapshot_url,
            "provider_used": provider_used,
            "compliance_score": round(compliance_score, 1),
            "risk_state": risk_state,
            "raw_detections_count": raw_total,
            "summary_text": summary_text,
            "report_markdown": report_md,
            "findings": findings,
            "timeline": timeline,
            "agent_steps": agent_steps,
        }

    def get_inspection(self, inspection_id: str) -> dict[str, Any] | None:
        with get_conn() as conn:
            row = conn.execute("SELECT * FROM inspections WHERE id = ?", (inspection_id,)).fetchone()
        if not row:
            return None
        d = dict(row)
        d["findings"] = json.loads(d.pop("findings_json", "[]"))
        d["timeline"] = json.loads(d.pop("timeline_json", "[]"))
        d["agent_steps"] = json.loads(d.pop("agent_steps_json", "[]"))
        return d

    def append_flagged_finding(self, inspection_id: str, finding: dict[str, Any]) -> dict[str, Any] | None:
        """Append a human-flagged violation to an inspection and recalculate score, state, and Markdown report."""
        with get_conn() as conn:
            row = conn.execute("SELECT * FROM inspections WHERE id = ?", (inspection_id,)).fetchone()
            if not row:
                return None
            rec = dict(row)
            findings = json.loads(rec.get("findings_json") or "[]")
            findings.append(finding)

            preemptive_cnt = sum(1 for f in findings if f.get("alert_kind") == "PREEMPTIVE")
            violation_cnt = len(findings) - preemptive_cnt

            is_video = rec.get("media_type") == "video"
            if is_video:
                penalty = sum(
                    24 if f.get("severity") == "CRITICAL" else (18 if f.get("severity") in ("PREEMPTIVE", "HIGH") else 10)
                    for f in findings
                )
                compliance_score = round(max(15.0, min(100.0, 100.0 - penalty)), 1)
            else:
                penalty = sum(
                    22 if f.get("severity") == "CRITICAL" else (16 if f.get("severity") in ("PREEMPTIVE", "HIGH") else 9)
                    for f in findings
                )
                compliance_score = round(max(12.0, min(100.0, 100.0 - penalty)), 1)

            if any(f.get("severity") == "CRITICAL" for f in findings):
                risk_state = "CRITICAL"
            elif any(f.get("alert_kind") == "PREEMPTIVE" for f in findings):
                risk_state = "PREEMPTIVE"
            elif findings:
                risk_state = "WATCH"
            else:
                risk_state = "SAFE"

            fw_id = rec.get("standard_framework") or finding.get("standard_framework") or "osha_ansi"
            report_md = _synthesize_report_markdown(
                filename=rec.get("source_filename") or "inspection_media",
                media_type=rec.get("media_type") or "image",
                industry=rec.get("industry") or "general",
                compliance_score=compliance_score,
                risk_state=risk_state,
                provider_used=rec.get("provider_used") or "local",
                raw_detections=int(rec.get("raw_detections_count") or 0),
                findings=findings,
                standard_framework=fw_id,
            )

            conn.execute(
                """
                UPDATE inspections
                SET compliance_score = ?, risk_state = ?, deduped_violations_count = ?,
                    preemptive_count = ?, findings_json = ?, report_markdown = ?
                WHERE id = ?
                """,
                (
                    compliance_score,
                    risk_state,
                    violation_cnt,
                    preemptive_cnt,
                    json.dumps(findings),
                    report_md,
                    inspection_id,
                ),
            )
        return self.get_inspection(inspection_id)

    def generate_shift_report(self, site_id: str | None = None, hours: int = 24, title: str | None = None) -> dict[str, Any]:
        """Generate an executive shift compliance report from live DB state."""
        with get_conn() as conn:
            if site_id:
                site = conn.execute("SELECT * FROM sites WHERE id = ?", (site_id,)).fetchone()
                alerts = conn.execute("SELECT * FROM alerts WHERE site_id = ? ORDER BY created_at DESC LIMIT 30", (site_id,)).fetchall()
                insps = conn.execute("SELECT * FROM inspections WHERE site_id = ? ORDER BY created_at DESC LIMIT 20", (site_id,)).fetchall()
                cams = conn.execute("SELECT * FROM cameras WHERE site_id = ?", (site_id,)).fetchall()
            else:
                site = None
                alerts = conn.execute("SELECT * FROM alerts ORDER BY created_at DESC LIMIT 30").fetchall()
                insps = conn.execute("SELECT * FROM inspections ORDER BY created_at DESC LIMIT 20").fetchall()
                cams = conn.execute("SELECT * FROM cameras").fetchall()

        site_label = site["name"] if site else "All Enterprise Sites (Multi-Industry)"
        report_title = title or f"EHS Compliance Shift Audit — {site_label}"
        active_alerts = [a for a in alerts if a["status"] == "ACTIVE"]
        preempt_alerts = [a for a in alerts if a["alert_kind"] == "PREEMPTIVE"]
        resolved_alerts = [a for a in alerts if a["status"] == "RESOLVED"]
        avg_score = (
            sum(float(i["compliance_score"]) for i in insps) / len(insps)
            if insps
            else max(65.0, 96.0 - len(active_alerts) * 6.0)
        )

        by_rule: dict[str, int] = {}
        for a in alerts:
            by_rule[a["rule_code"]] = by_rule.get(a["rule_code"], 0) + 1

        lines = [
            f"# {report_title}",
            "",
            f"**Generated:** `{utc_now_iso()}` · **Window:** Last {hours}h · **Cameras Online:** `{len(cams)}`",
            f"**Overall Compliance Score:** `{avg_score:.1f} / 100` · **Active Alerts:** `{len(active_alerts)}` · **Pre-emptive Interventions:** `{len(preempt_alerts)}` · **Resolved:** `{len(resolved_alerts)}`",
            "",
            "## Executive Operational Summary",
            f"Across {site_label}, continuous EHS monitoring recorded {len(alerts)} total safety/environmental events and {len(insps)} formal media audits. "
            f"Pre-emptive trajectory analysis intercepted {len(preempt_alerts)} converging hazard(s) before physical zone breach, spill exposure, or impact.",
            "",
            "## Breakdown by Safety & Environmental Policy",
        ]
        if by_rule:
            for code, cnt in sorted(by_rule.items(), key=lambda x: -x[1]):
                std = REGULATORY_CATALOG.get(code, {}).get("standard", "ISO 45001 / ISO 14001")
                lines.append(f"- **{code}** (`{std}`): {cnt} event(s)")
        else:
            lines.append("- No rule events recorded in window.")

        if active_alerts:
            lines.extend(["", "## Open Action Items Requiring Sign-Off"])
            for a in active_alerts[:8]:
                lines.append(f"- **[{a['severity']}] {a['title']}** ({a['zone_name']}) — {a['description']}")

        lines.extend([
            "",
            "## Shift Corrective Actions",
            "- Enforce immediate pre-emptive PA audio chime confirmation when pedestrian/equipment or hazard TTI drops below threshold.",
            "- Verify sector-appropriate PPE (hard hats, FR coveralls, clinical isolation PPE, ANSI vests) at zone gates.",
        ])

        return {
            "title": report_title,
            "generated_at": utc_now_iso(),
            "compliance_score": round(avg_score, 1),
            "markdown": "\n".join(lines),
        }

    async def chat(self, message: str, context: dict[str, Any] | None = None) -> dict[str, Any]:
        """Interactive multi-industry EHS Agent Copilot grounded in live DB state."""
        context = context or {}
        with get_conn() as conn:
            conn.execute(
                "INSERT INTO agent_messages (id, role, content, context_json, created_at) VALUES (?, 'user', ?, ?, ?)",
                (f"msg-{uuid.uuid4().hex[:8]}", message, json.dumps(context), utc_now_iso()),
            )
            alerts = [dict(r) for r in conn.execute("SELECT id, severity, alert_kind, title, zone_name, tti_seconds, status, regulatory_ref FROM alerts ORDER BY created_at DESC LIMIT 10").fetchall()]
            cameras = [dict(r) for r in conn.execute(
                "SELECT c.id, c.name, c.zone_name, c.last_risk_score, c.last_risk_state, c.active_scenario, s.industry "
                "FROM cameras c LEFT JOIN sites s ON c.site_id = s.id"
            ).fetchall()]
            inspections = [dict(r) for r in conn.execute("SELECT id, industry, source_filename, compliance_score, risk_state, summary_text FROM inspections ORDER BY created_at DESC LIMIT 5").fetchall()]

        active_alerts = [a for a in alerts if a["status"] == "ACTIVE"]
        cfg = load_provider_config()

        reply_text: str | None = None
        if cfg.get("active_provider") == "openai" and cfg.get("openai_api_key"):
            try:
                sys_prompt = (
                    "You are AegisHSE, a universal Industrial, Oil & Gas, Healthcare, Environmental, and Construction EHS compliance copilot. "
                    "Be concise, practical, cite OSHA/API/CDC/ISO standards accurately, and ground your reply in this live telemetry:\n"
                    f"Cameras: {json.dumps(cameras)}\nActive Alerts: {json.dumps(active_alerts)}\nRecent Audits: {json.dumps(inspections)}"
                )
                payload = {
                    "model": cfg.get("openai_model", "gpt-4o-mini"),
                    "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": message}],
                    "max_tokens": 450,
                }
                req = urllib.request.Request(
                    "https://api.openai.com/v1/chat/completions",
                    data=json.dumps(payload).encode("utf-8"),
                    headers={"Authorization": f"Bearer {cfg['openai_api_key']}", "Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=15) as resp:
                    reply_text = json.loads(resp.read().decode("utf-8"))["choices"][0]["message"]["content"]
            except Exception as exc:
                logger.debug("Copilot OpenAI fallback: %s", exc)

        if reply_text is None:
            reply_text = self._local_copilot_reply(message, cameras, active_alerts, inspections, context)

        msg_id = f"msg-{uuid.uuid4().hex[:8]}"
        now_iso = utc_now_iso()
        with get_conn() as conn:
            conn.execute(
                "INSERT INTO agent_messages (id, role, content, context_json, created_at) VALUES (?, 'assistant', ?, ?, ?)",
                (msg_id, reply_text, json.dumps(context), now_iso),
            )

        return {"id": msg_id, "role": "assistant", "content": reply_text, "created_at": now_iso}

    def _local_copilot_reply(
        self,
        message: str,
        cameras: list[dict[str, Any]],
        active_alerts: list[dict[str, Any]],
        inspections: list[dict[str, Any]],
        context: dict[str, Any],
    ) -> str:
        q = message.lower()
        elevated_cams = [c for c in cameras if c["last_risk_state"] != "SAFE"]

        if "toolbox" in q or "brief" in q or "talk" in q or "huddle" in q:
            top_zone = active_alerts[0]["zone_name"] if active_alerts else "Active Operations Zone"
            return (
                f"### 5-Minute Multi-Sector EHS Huddle — Focus: {top_zone}\n"
                f"1. **Live Telemetry Status:** Active monitoring flagged {len(active_alerts)} open safety/EHS alert(s) across monitored facilities.\n"
                "2. **Construction & Logistics (OSHA 1926.100 / 1910.178):** Confirm Class E/G hard hats, ANSI vests, and maintain eye contact at equipment/forklift crossings.\n"
                "3. **Oil & Gas Process Safety (API RP 75 / OSHA 1910.119):** Verify flame-resistant (FR) coveralls, personal gas monitors, and gas-free permits before hot work.\n"
                "4. **Healthcare & Environment (CDC IPC / ISO 14001 / EPA SPCC):** Don surgical mask/gloves prior to crossing isolation thresholds and keep secondary containment bunds clear of runoff."
            )

        if any(k in q for k in ("1926", "1910", "osha", "iso", "api", "cdc", "epa", "standard", "nfpa")):
            return (
                "### Universal Regulatory Standards Mapped in AegisHSE\n"
                "- **Construction & Logistics:** `OSHA 29 CFR 1926.100 / 1926.501` (Hard Hats & Fall Arrest), `OSHA 1910.178(n)` (Forklift Proximity), `ANSI/ISEA 107` (Hi-Vis).\n"
                "- **Oil & Gas / Process:** `API RP 75` & `OSHA 29 CFR 1910.119 (PSM)` (Vapor/Gas Pre-emption), `NFPA 2112` (FR PPE), `NFPA 51B` (Hot-Work Containment).\n"
                "- **Healthcare & Clinical:** `CDC / WHO IPC` & `OSHA 29 CFR 1910.1030` (Mask/Gown/Glove PPE & Biohazard Spill Containment), `Joint Commission EC.02`.\n"
                "- **Environment & Sustainability:** `ISO 14001:2015` (Fugitive Emissions & EMS), `EPA 40 CFR 112 (SPCC)` (Oil/Chemical Spill & Stormwater Runoff Prevention)."
            )

        wants_inspection = (
            "inspection" in q
            or "audit" in q
            or "video" in q
            or "sample" in q
            or (
                bool(context.get("inspection_id"))
                and context.get("view") == "inspect"
                and not any(w in q for w in ("live", "camera", "active risk", "elevated"))
            )
        )
        if wants_inspection and (context.get("inspection_id") or inspections):
            target = next((i for i in inspections if i["id"] == context.get("inspection_id")), inspections[0] if inspections else None)
            if target:
                return (
                    f"### Media Audit Briefing — `{target['source_filename']}`\n"
                    f"- **Industry:** `{get_industry_profile(target.get('industry')).get('label')}`\n"
                    f"- **Compliance Score:** `{target['compliance_score']:.0f} / 100` (`{target['risk_state']}`)\n"
                    f"- **Agent Summary:** {target['summary_text']}\n"
                    "- **Next Step:** Review the highlighted frames in the timeline and export the Markdown or JSON report for shift sign-off."
                )

        industries_seen = sorted({str(c.get("industry") or "general") for c in cameras})
        lines = [
            "### Live EHS Operations Briefing",
            f"- **Industries Monitored:** `{', '.join(industries_seen)}`",
            f"- **Camera Fleet:** `{len(cameras)}` online (`{len(elevated_cams)}` currently elevated/pre-emptive).",
            f"- **Active Alerts:** `{len(active_alerts)}` open.",
        ]
        if active_alerts:
            lines.append("")
            lines.append("**Top Priority Risks:**")
            for a in active_alerts[:4]:
                tti_str = f" (TTI {a['tti_seconds']}s)" if a.get("tti_seconds") is not None else ""
                lines.append(f"- `[{a['severity']}]` **{a['title']}**{tti_str} in *{a['zone_name']}* — `{a['regulatory_ref']}`")
        else:
            lines.append("- All monitored zones are currently `SAFE` with zero active alerts.")

        if elevated_cams:
            lines.append("")
            lines.append("**Elevated Feeds:** " + ", ".join(f"{c['name']} (`{c['last_risk_state']}`)" for c in elevated_cams))

        lines.append("\n*Tip: Ask for a \"safety huddle\", ask about \"API / CDC / ISO 14001 standards\", or trigger a scenario on any camera.*")
        return "\n".join(lines)


hse_agent = HSEAgent()
