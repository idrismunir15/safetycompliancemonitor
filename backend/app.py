"""Main FastAPI application entry point for AegisHSE SCaaS Platform."""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.config import APP_NAME, APP_VERSION, FRONTEND_DIR, SAMPLES_DIR, UPLOADS_DIR
from backend.database import init_db, seed_db
from backend.routers import agent, alerts, cameras, inspections, reports, sites
from backend.services.alert_engine import alert_engine
from backend.services.media_generator import ensure_sample_videos
from backend.services.stream_manager import stream_manager

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
logger = logging.getLogger("aegis_hse")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    seed_db()
    ensure_sample_videos()

    stop_event = asyncio.Event()
    stream_task = asyncio.create_task(stream_manager.run_loop(stop_event, tick_sec=0.5))
    escalation_task = asyncio.create_task(alert_engine.run_escalation_monitor(stop_event))
    logger.info("%s v%s started — live telemetry & pre-emption engine active", APP_NAME, APP_VERSION)

    try:
        yield
    finally:
        stop_event.set()
        for t in (stream_task, escalation_task):
            t.cancel()
        await asyncio.gather(stream_task, escalation_task, return_exceptions=True)
        logger.info("%s stopped cleanly", APP_NAME)


app = FastAPI(
    title=f"{APP_NAME} — Industrial Safety Compliance as a Service",
    version=APP_VERSION,
    lifespan=lifespan,
)

# API routers
app.include_router(sites.router)
app.include_router(cameras.router)
app.include_router(inspections.router)
app.include_router(alerts.router)
app.include_router(reports.router)
app.include_router(agent.router)


@app.websocket("/ws/live")
async def websocket_live(ws: WebSocket) -> None:
    await stream_manager.connect_ws(ws)
    try:
        while True:
            # Keep connection alive and tolerate client pings
            await ws.receive_text()
    except WebSocketDisconnect:
        stream_manager.disconnect_ws(ws)
    except Exception:
        stream_manager.disconnect_ws(ws)


# Media and static frontend mounts
SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
FRONTEND_DIR.mkdir(parents=True, exist_ok=True)

app.mount("/media/samples", StaticFiles(directory=str(SAMPLES_DIR)), name="media_samples")
app.mount("/media/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="media_uploads")
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="frontend_static")


@app.get("/", include_in_schema=False)
def serve_index():
    index_path = FRONTEND_DIR / "index.html"
    if not index_path.exists():
        return JSONResponse({"service": APP_NAME, "status": "frontend pending"})
    return FileResponse(str(index_path), media_type="text/html; charset=utf-8")
