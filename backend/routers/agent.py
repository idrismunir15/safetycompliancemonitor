"""Interactive HSE Agent Copilot chat and message history endpoints."""

from __future__ import annotations

import json
from fastapi import APIRouter, Query

from backend.database import get_conn
from backend.models import AgentChatRequest
from backend.services.hse_agent import hse_agent

router = APIRouter(prefix="/api/agent", tags=["HSE Agent Copilot"])


@router.get("/history")
def get_chat_history(limit: int = Query(default=30, ge=1, le=100)) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, role, content, context_json, created_at FROM agent_messages ORDER BY created_at ASC LIMIT ?",
            (limit,),
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["context"] = json.loads(d.pop("context_json", "{}"))
        out.append(d)
    return out


@router.post("/chat")
async def post_agent_chat(body: AgentChatRequest) -> dict:
    return await hse_agent.chat(body.message, context=body.context)
