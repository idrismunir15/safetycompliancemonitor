"""Pydantic v2 request and response schemas for standard-aware AegisHSE APIs."""

from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


class SiteCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    industry: str = Field(default="general", min_length=2, max_length=60)
    standard_framework: str = Field(default="osha_ansi", min_length=2, max_length=60)
    facility_type: str = Field(..., min_length=2, max_length=120)
    location: str = Field(..., min_length=2, max_length=120)
    timezone: str = Field(default="UTC", max_length=64)


class SiteUpdate(BaseModel):
    industry: Optional[str] = None
    standard_framework: Optional[str] = None


class ZoneDef(BaseModel):
    id: str
    name: str
    type: str = "exclusion"
    points: list[list[float]]
    buffer_dist: float = 0.07


class CameraCreate(BaseModel):
    site_id: str = "site-alpha"
    name: str = Field(..., min_length=2, max_length=120)
    zone_name: str = Field(..., min_length=2, max_length=120)
    source_type: Literal["simulated", "rtsp", "http", "webcam"] = "simulated"
    source_uri: str = "/media/samples/crane_yard.jpg"
    fps: float = Field(default=2.0, ge=0.5, le=30.0)
    zones: list[ZoneDef] = Field(default_factory=list)


class CameraUpdate(BaseModel):
    name: Optional[str] = None
    zone_name: Optional[str] = None
    source_type: Optional[Literal["simulated", "rtsp", "http", "webcam"]] = None
    source_uri: Optional[str] = None
    status: Optional[Literal["ONLINE", "PAUSED", "OFFLINE"]] = None
    zones: Optional[list[ZoneDef]] = None


class ScenarioRequest(BaseModel):
    scenario: Literal[
        "normal",
        "forklift_approach",
        "missing_hardhat",
        "zone_breach",
        "hotwork_hazard",
        "gas_vapor_leak",
        "clinical_ppe_breach",
        "biohazard_spill",
        "chemical_spill",
        "emission_plume",
    ]


class SampleAnalyzeRequest(BaseModel):
    sample_id: str
    site_id: str = "site-alpha"
    camera_id: Optional[str] = None
    industry: Optional[str] = None
    standard_framework: Optional[str] = None
    create_alerts: bool = True


class AlertPatch(BaseModel):
    status: Literal["ACTIVE", "ACKNOWLEDGED", "RESOLVED", "FALSE_POSITIVE"]
    acknowledged_by: Optional[str] = "HSE Operator"


class AlertTestRequest(BaseModel):
    site_id: str = "site-alpha"
    camera_id: Optional[str] = "cam-07"
    severity: Literal["PREEMPTIVE", "CRITICAL", "HIGH", "MEDIUM", "LOW"] = "PREEMPTIVE"
    title: str = "Simulated Pre-emptive Safety Warning"
    description: str = "Manual alert verification triggered from Alerts Console."


class ViolationFlagRequest(BaseModel):
    site_id: str = "site-alpha"
    camera_id: Optional[str] = None
    inspection_id: Optional[str] = None
    violation_category: str = Field(default="ppe", min_length=2, max_length=60)
    rule_code: str = Field(default="PPE_HARDHAT", min_length=2, max_length=60)
    standard_framework: str = Field(default="osha_ansi", min_length=2, max_length=60)
    custom_standard_ref: Optional[str] = Field(default=None, max_length=160)
    severity: Literal["LOW", "MEDIUM", "HIGH", "PREEMPTIVE", "CRITICAL"] = "HIGH"
    title: str = Field(..., min_length=2, max_length=180)
    description: str = Field(..., min_length=2, max_length=600)
    zone_name: str = Field(default="Monitored Zone", min_length=2, max_length=120)
    flagged_by: str = Field(default="HSE Inspector", max_length=100)
    snapshot_url: str = ""


class AlertChannelCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    channel_type: Literal["webhook", "slack", "teams", "pa_audio", "dispatch_log"]
    endpoint_url: str = ""
    min_severity: Literal["LOW", "MEDIUM", "HIGH", "PREEMPTIVE", "CRITICAL"] = "HIGH"
    enabled: bool = True


class AlertChannelUpdate(BaseModel):
    name: Optional[str] = None
    endpoint_url: Optional[str] = None
    min_severity: Optional[Literal["LOW", "MEDIUM", "HIGH", "PREEMPTIVE", "CRITICAL"]] = None
    enabled: Optional[bool] = None


class SafetyRuleCreate(BaseModel):
    code: str = Field(..., min_length=2, max_length=48)
    name: str = Field(..., min_length=2, max_length=120)
    description: str = Field(..., min_length=4, max_length=320)
    regulatory_ref: str = Field(..., min_length=2, max_length=120)
    industry: str = Field(default="all", min_length=2, max_length=60)
    category: str = Field(default="general", min_length=2, max_length=60)
    severity: Literal["LOW", "MEDIUM", "HIGH", "PREEMPTIVE", "CRITICAL"] = "HIGH"
    preemptive_threshold_sec: float = Field(default=4.5, ge=1.0, le=12.0)
    cooldown_sec: int = Field(default=25, ge=5, le=300)
    enabled: bool = True


class SafetyRuleUpdate(BaseModel):
    enabled: Optional[bool] = None
    severity: Optional[Literal["LOW", "MEDIUM", "HIGH", "PREEMPTIVE", "CRITICAL"]] = None
    preemptive_threshold_sec: Optional[float] = Field(default=None, ge=1.0, le=12.0)
    cooldown_sec: Optional[int] = Field(default=None, ge=5, le=300)


class ProviderSettingsUpdate(BaseModel):
    active_provider: Optional[Literal["local", "openai", "gemini", "roboflow"]] = None
    openai_api_key: Optional[str] = None
    openai_model: Optional[str] = None
    gemini_api_key: Optional[str] = None
    gemini_model: Optional[str] = None
    roboflow_api_key: Optional[str] = None
    roboflow_model_id: Optional[str] = None
    escalation_timeout_sec: Optional[int] = Field(default=None, ge=15, le=3600)


class ApiKeyCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    site_id: str = "site-alpha"


class AgentChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2500)
    context: dict[str, Any] = Field(default_factory=dict)


class ReportGenerateRequest(BaseModel):
    site_id: Optional[str] = None
    hours: int = Field(default=24, ge=1, le=720)
    title: Optional[str] = None
