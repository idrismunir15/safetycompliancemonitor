"""Alert deduplication, severity-based routing, external webhook dispatch, and escalation."""

from __future__ import annotations

import asyncio
import json
import logging
import time
import urllib.request
import uuid
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

from backend.config import REGULATORY_CATALOG, SEVERITY_ROUTING, resolve_standard_clause
from backend.database import get_conn, utc_now_iso

logger = logging.getLogger(__name__)

SEVERITY_RANK = {
    "LOW": 1,
    "MEDIUM": 2,
    "HIGH": 3,
    "PREEMPTIVE": 3,
    "CRITICAL": 4,
}


def _send_http_webhook(url: str, channel_type: str, alert: dict[str, Any]) -> tuple[str, int, str]:
    """Perform blocking HTTPS POST to webhook/Slack/Teams endpoint (invoked inside thread)."""
    payload: dict[str, Any]
    if channel_type == "slack":
        payload = {
            "text": f"[{alert['severity']}] {alert['title']} ({alert['zone_name']})\n{alert['description']} — {alert.get('regulatory_ref', '')}",
        }
    elif channel_type == "teams":
        payload = {
            "@type": "MessageCard",
            "summary": alert["title"],
            "themeColor": "D95D1E" if alert["severity"] in ("PREEMPTIVE", "CRITICAL") else "0284C7",
            "title": f"[{alert['severity']}] {alert['title']}",
            "text": f"{alert['description']} | Zone: {alert['zone_name']} | Ref: {alert.get('regulatory_ref', '')}",
        }
    else:
        payload = {"event": "aegis_hse.alert", "alert": alert}

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "AegisHSE-AlertRouter/1.0"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return ("DELIVERED", int(resp.status), f"HTTP {resp.status} OK")
    except Exception as exc:
        return ("FAILED", 0, str(exc)[:180])


class AlertEngine:
    """Manages cooldown deduplication, channel routing, persistence, and escalation."""

    def __init__(self) -> None:
        self._cooldown_cache: dict[tuple[str, str, str], float] = {}
        self._broadcaster: Callable[[dict[str, Any]], Awaitable[None]] | None = None

    def set_broadcaster(self, fn: Callable[[dict[str, Any]], Awaitable[None]]) -> None:
        self._broadcaster = fn

    def clear_cooldowns(self) -> None:
        self._cooldown_cache.clear()

    def _get_rule_cooldown(self, rule_code: str) -> int:
        with get_conn() as conn:
            row = conn.execute("SELECT cooldown_sec FROM safety_rules WHERE code = ?", (rule_code,)).fetchone()
            return int(row["cooldown_sec"]) if row else 25

    async def emit_alert(
        self,
        *,
        site_id: str | None,
        camera_id: str | None,
        inspection_id: str | None,
        rule_code: str,
        severity: str,
        alert_kind: str,
        title: str,
        description: str,
        zone_name: str,
        tti_seconds: float | None = None,
        risk_score: float = 65.0,
        regulatory_ref: str = "",
        standard_framework: str = "osha_ansi",
        violation_category: str = "",
        snapshot_url: str = "",
        bypass_cooldown: bool = False,
        cooldown_sec: int | None = None,
    ) -> dict[str, Any] | None:
        """Persist and route an alert if not suppressed by deduplication cooldown."""
        scope_key = camera_id or inspection_id or site_id or "global"
        dedupe_key = (scope_key, rule_code, zone_name)
        now_mono = time.monotonic()

        if not bypass_cooldown:
            cd = cooldown_sec if cooldown_sec is not None else self._get_rule_cooldown(rule_code)
            last_t = self._cooldown_cache.get(dedupe_key)
            if last_t is not None and (now_mono - last_t) < cd:
                return None

        self._cooldown_cache[dedupe_key] = now_mono
        alert_id = f"alt-{uuid.uuid4().hex[:10]}"
        now_iso = utc_now_iso()
        clause = resolve_standard_clause(rule_code, standard_framework, fallback_standard=regulatory_ref)
        reg = regulatory_ref or clause["standard"]
        fw_id = clause["framework_id"]
        vcat = violation_category or clause["category"]
        targets = SEVERITY_ROUTING.get(severity, ["Shift Compliance Log"])

        with get_conn() as conn:
            conn.execute(
                """
                INSERT INTO alerts (
                    id, site_id, camera_id, inspection_id, rule_code, severity, alert_kind,
                    title, description, zone_name, tti_seconds, risk_score, regulatory_ref,
                    standard_framework, violation_category,
                    snapshot_url, routed_targets_json, status, acknowledged_by, escalated,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', NULL, 0, ?, ?)
                """,
                (
                    alert_id,
                    site_id,
                    camera_id,
                    inspection_id,
                    rule_code,
                    severity,
                    alert_kind,
                    title,
                    description,
                    zone_name,
                    tti_seconds,
                    round(float(risk_score), 1),
                    reg,
                    fw_id,
                    vcat,
                    snapshot_url,
                    json.dumps(targets),
                    now_iso,
                    now_iso,
                ),
            )
            channels = conn.execute("SELECT * FROM alert_channels WHERE enabled = 1").fetchall()

        alert_dict = self.get_alert(alert_id)
        if alert_dict is None:
            return None

        # Dispatch to matching enabled channels
        alert_rank = SEVERITY_RANK.get(severity, 2)
        deliveries: list[dict[str, Any]] = []
        for ch in channels:
            ch_rank = SEVERITY_RANK.get(ch["min_severity"], 2)
            if alert_rank < ch_rank:
                continue
            ch_type = ch["channel_type"]
            endpoint = (ch["endpoint_url"] or "").strip()
            if ch_type in ("webhook", "slack", "teams") and endpoint.startswith(("http://", "https://")):
                status_str, code, detail = await asyncio.to_thread(_send_http_webhook, endpoint, ch_type, alert_dict)
            elif ch_type == "pa_audio":
                status_str, code, detail = ("DISPATCHED", 200, f"PA zone warning queued for {zone_name}")
            else:
                status_str, code, detail = ("DELIVERED", 200, f"Recorded to {ch['name']}")

            deliv = {
                "id": f"del-{uuid.uuid4().hex[:8]}",
                "alert_id": alert_id,
                "channel_id": ch["id"],
                "channel_name": ch["name"],
                "channel_type": ch_type,
                "delivery_status": status_str,
                "response_code": code,
                "detail": detail,
                "delivered_at": utc_now_iso(),
            }
            deliveries.append(deliv)

        if deliveries:
            with get_conn() as conn:
                conn.executemany(
                    """
                    INSERT INTO alert_deliveries (
                        id, alert_id, channel_id, channel_name, channel_type,
                        delivery_status, response_code, detail, delivered_at
                    ) VALUES (:id, :alert_id, :channel_id, :channel_name, :channel_type,
                              :delivery_status, :response_code, :detail, :delivered_at)
                    """,
                    deliveries,
                )
        alert_dict["deliveries"] = deliveries

        if self._broadcaster is not None:
            try:
                await self._broadcaster({"type": "alert_created", "alert": alert_dict})
            except Exception as exc:
                logger.debug("WS broadcast failed: %s", exc)

        return alert_dict

    def get_alert(self, alert_id: str) -> dict[str, Any] | None:
        with get_conn() as conn:
            row = conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
            if not row:
                return None
            delivs = conn.execute(
                "SELECT * FROM alert_deliveries WHERE alert_id = ? ORDER BY delivered_at DESC",
                (alert_id,),
            ).fetchall()
        d = dict(row)
        d["routed_targets"] = json.loads(d.pop("routed_targets_json", "[]"))
        d["escalated"] = bool(d.get("escalated", 0))
        d["deliveries"] = [dict(x) for x in delivs]
        return d

    async def update_alert_status(
        self,
        alert_id: str,
        status: str,
        acknowledged_by: str | None = "HSE Operator",
    ) -> dict[str, Any] | None:
        now_iso = utc_now_iso()
        with get_conn() as conn:
            row = conn.execute("SELECT id FROM alerts WHERE id = ?", (alert_id,)).fetchone()
            if not row:
                return None
            conn.execute(
                "UPDATE alerts SET status = ?, acknowledged_by = ?, updated_at = ? WHERE id = ?",
                (status, acknowledged_by, now_iso, alert_id),
            )
        updated = self.get_alert(alert_id)
        if updated and self._broadcaster is not None:
            try:
                await self._broadcaster({"type": "alert_updated", "alert": updated})
            except Exception:
                pass
        return updated

    async def test_channel(self, channel_id: str) -> dict[str, Any] | None:
        with get_conn() as conn:
            ch = conn.execute("SELECT * FROM alert_channels WHERE id = ?", (channel_id,)).fetchone()
            if not ch:
                return None
        sample_alert = {
            "id": f"test-{uuid.uuid4().hex[:6]}",
            "severity": "PREEMPTIVE",
            "title": "Channel Verification Ping",
            "description": "AegisHSE routing test dispatch.",
            "zone_name": "Verification Zone",
            "regulatory_ref": "ISO 45001:2018",
        }
        ch_type = ch["channel_type"]
        endpoint = (ch["endpoint_url"] or "").strip()
        if ch_type in ("webhook", "slack", "teams") and endpoint.startswith(("http://", "https://")):
            status_str, code, detail = await asyncio.to_thread(_send_http_webhook, endpoint, ch_type, sample_alert)
        else:
            status_str, code, detail = ("DISPATCHED", 200, f"Verified internal {ch_type} pipeline")
        return {"channel_id": channel_id, "channel_name": ch["name"], "delivery_status": status_str, "response_code": code, "detail": detail}

    async def run_escalation_monitor(self, stop_event: asyncio.Event) -> None:
        """Periodically escalate unacknowledged CRITICAL alerts past SLA timeout."""
        while not stop_event.is_set():
            try:
                await asyncio.sleep(15.0)
                if stop_event.is_set():
                    break
                with get_conn() as conn:
                    cfg_row = conn.execute("SELECT value_json FROM settings WHERE key = 'provider_config'").fetchone()
                    timeout_sec = 120
                    if cfg_row:
                        timeout_sec = int(json.loads(cfg_row["value_json"]).get("escalation_timeout_sec", 120))
                    active_crit = conn.execute(
                        "SELECT id, created_at FROM alerts WHERE status = 'ACTIVE' AND severity = 'CRITICAL' AND escalated = 0"
                    ).fetchall()
                now_dt = datetime.now(timezone.utc)
                to_escalate: list[str] = []
                for row in active_crit:
                    try:
                        c_dt = datetime.fromisoformat(row["created_at"].replace("Z", "+00:00"))
                        if (now_dt - c_dt).total_seconds() >= timeout_sec:
                            to_escalate.append(row["id"])
                    except Exception:
                        pass
                if to_escalate:
                    now_iso = utc_now_iso()
                    with get_conn() as conn:
                        for aid in to_escalate:
                            conn.execute(
                                "UPDATE alerts SET escalated = 1, updated_at = ? WHERE id = ?",
                                (now_iso, aid),
                            )
                    for aid in to_escalate:
                        updated = self.get_alert(aid)
                        if updated and self._broadcaster is not None:
                            await self._broadcaster({"type": "alert_updated", "alert": updated})
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.warning("Escalation monitor error: %s", exc)


alert_engine = AlertEngine()
