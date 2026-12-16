"""Media utilities: H.264 sample video synthesis via PyAV and Pillow annotated snapshot rendering."""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any

import av
from PIL import Image, ImageDraw, ImageFont

from backend.config import SAMPLES_DIR

logger = logging.getLogger(__name__)


def _load_font(size: int = 13) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    for path in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                pass
    return ImageFont.load_default()


def _draw_dashed_line(
    draw: ImageDraw.ImageDraw,
    p1: tuple[float, float],
    p2: tuple[float, float],
    color: tuple[int, int, int, int],
    width: int = 3,
    dash: int = 8,
    gap: int = 6,
) -> None:
    dx = p2[0] - p1[0]
    dy = p2[1] - p1[1]
    dist = (dx * dx + dy * dy) ** 0.5
    if dist < 1:
        return
    ux, uy = dx / dist, dy / dist
    pos = 0.0
    while pos < dist:
        end = min(pos + dash, dist)
        draw.line(
            [(p1[0] + ux * pos, p1[1] + uy * pos), (p1[0] + ux * end, p1[1] + uy * end)],
            fill=color,
            width=width,
        )
        pos += dash + gap


def _draw_person_sprite(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    scale: float,
    has_hardhat: bool = True,
    has_vest: bool = True,
) -> None:
    """Draw a clean, realistic top-3/4 silhouette of an industrial worker for video synthesis."""
    h = 72 * scale
    w = 26 * scale
    # Shadow
    draw.ellipse([cx - w * 0.7, cy + h * 0.42, cx + w * 0.7, cy + h * 0.54], fill=(20, 24, 28, 130))
    # Legs (dark work trousers)
    draw.rounded_rectangle([cx - w * 0.36, cy + h * 0.06, cx - w * 0.05, cy + h * 0.48], radius=3, fill=(38, 46, 58, 255))
    draw.rounded_rectangle([cx + w * 0.05, cy + h * 0.06, cx + w * 0.36, cy + h * 0.48], radius=3, fill=(38, 46, 58, 255))
    # Torso / Hi-vis vest or dark shirt
    torso_color = (232, 198, 28, 255) if has_vest else (66, 74, 84, 255)
    draw.rounded_rectangle([cx - w * 0.46, cy - h * 0.25, cx + w * 0.46, cy + h * 0.12], radius=5, fill=torso_color)
    if has_vest:
        # Reflective silver strips
        draw.rectangle([cx - w * 0.42, cy - h * 0.08, cx + w * 0.42, cy - h * 0.02], fill=(235, 242, 248, 235))
        draw.rectangle([cx - w * 0.32, cy - h * 0.24, cx - w * 0.20, cy + h * 0.10], fill=(235, 242, 248, 210))
        draw.rectangle([cx + w * 0.20, cy - h * 0.24, cx + w * 0.32, cy + h * 0.10], fill=(235, 242, 248, 210))
    # Head
    head_r = w * 0.28
    hy = cy - h * 0.37
    draw.ellipse([cx - head_r, hy - head_r, cx + head_r, hy + head_r], fill=(204, 158, 128, 255))
    if has_hardhat:
        # Bright safety yellow hard hat dome + brim
        draw.chord([cx - head_r * 1.2, hy - head_r * 1.35, cx + head_r * 1.2, hy + head_r * 0.45], start=180, end=360, fill=(248, 204, 24, 255))
        draw.rectangle([cx - head_r * 1.35, hy - head_r * 0.38, cx + head_r * 1.35, hy - head_r * 0.16], fill=(224, 178, 18, 255))
    else:
        # Dark hair cap
        draw.chord([cx - head_r * 1.02, hy - head_r * 1.05, cx + head_r * 1.02, hy + head_r * 0.2], start=180, end=360, fill=(38, 32, 28, 255))


def _draw_forklift_sprite(draw: ImageDraw.ImageDraw, cx: float, cy: float, scale: float) -> None:
    """Draw an industrial yellow counterbalance forklift with safety beacon."""
    fw = 74 * scale
    fh = 56 * scale
    # Shadow
    draw.ellipse([cx - fw * 0.65, cy + fh * 0.32, cx + fw * 0.65, cy + fh * 0.52], fill=(16, 20, 24, 145))
    # Forks extending left-down
    draw.polygon([(cx - fw * 0.72, cy + fh * 0.12), (cx - fw * 0.25, cy + fh * 0.04), (cx - fw * 0.25, cy + fh * 0.20), (cx - fw * 0.72, cy + fh * 0.25)], fill=(65, 72, 80, 255))
    # Mast
    draw.rectangle([cx - fw * 0.30, cy - fh * 0.48, cx - fw * 0.16, cy + fh * 0.32], fill=(35, 39, 44, 255))
    # Body
    draw.rounded_rectangle([cx - fw * 0.18, cy - fh * 0.05, cx + fw * 0.46, cy + fh * 0.34], radius=6, fill=(234, 174, 22, 255), outline=(145, 96, 10, 255), width=2)
    # ROPS Cage
    draw.rectangle([cx - fw * 0.14, cy - fh * 0.44, cx + fw * 0.36, cy - fh * 0.04], outline=(32, 36, 42, 255), width=3)
    # Amber strobe beacon on top
    draw.ellipse([cx + fw * 0.06, cy - fh * 0.54, cx + fw * 0.18, cy - fh * 0.42], fill=(255, 136, 18, 255))
    # Wheels
    draw.ellipse([cx - fw * 0.15, cy + fh * 0.22, cx + fw * 0.03, cy + fh * 0.42], fill=(26, 28, 32, 255))
    draw.ellipse([cx + fw * 0.24, cy + fh * 0.22, cx + fw * 0.42, cy + fh * 0.42], fill=(26, 28, 32, 255))


def _encode_mp4_from_frames(frames: list[Image.Image], out_path: Path, fps: int = 12) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    w, h = frames[0].size
    with av.open(str(out_path), mode="w", format="mp4") as container:
        stream = container.add_stream("libx264", rate=fps)
        stream.width = w
        stream.height = h
        stream.pix_fmt = "yuv420p"
        stream.options = {"preset": "veryfast", "crf": "23", "movflags": "+faststart"}
        for img in frames:
            frame = av.VideoFrame.from_image(img.convert("RGB"))
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)


def ensure_sample_videos() -> list[Path]:
    """Create H.264 MP4 sample inspection videos if they do not exist yet."""
    created: list[Path] = []
    forklift_video = SAMPLES_DIR / "sample_forklift_preemption.mp4"
    crane_video = SAMPLES_DIR / "sample_crane_ppe_audit.mp4"
    oilgas_video = SAMPLES_DIR / "sample_oilgas_leak_preemption.mp4"

    if not forklift_video.exists() and (SAMPLES_DIR / "warehouse_aisle.jpg").exists():
        base = Image.open(SAMPLES_DIR / "warehouse_aisle.jpg").convert("RGB").resize((640, 360), Image.Resampling.LANCZOS)
        frames: list[Image.Image] = []
        total = 72  # 6 seconds @ 12 fps
        for idx in range(total):
            t = idx / (total - 1)
            canvas = base.copy().convert("RGBA")
            ov = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
            d = ImageDraw.Draw(ov)
            d.polygon([(198, 200), (382, 186), (432, 326), (176, 336)], outline=(245, 166, 35, 130), width=2)
            fx = (0.46 - 0.13 * t) * 640
            fy = (0.55 + 0.18 * t) * 360
            _draw_forklift_sprite(d, fx, fy, 0.95 + 0.25 * t)
            wt = min(t, 0.85)
            wx = (0.64 - 0.25 * wt) * 640
            wy = (0.68 + 0.04 * wt) * 360
            _draw_person_sprite(d, wx, wy, 1.0, has_hardhat=False, has_vest=True)
            composed = Image.alpha_composite(canvas, ov).convert("RGB")
            frames.append(composed)
        _encode_mp4_from_frames(frames, forklift_video, fps=12)
        created.append(forklift_video)
        logger.info("Generated sample video: %s", forklift_video)

    if not crane_video.exists() and (SAMPLES_DIR / "crane_yard.jpg").exists():
        base = Image.open(SAMPLES_DIR / "crane_yard.jpg").convert("RGB").resize((640, 360), Image.Resampling.LANCZOS)
        frames = []
        total = 72
        for idx in range(total):
            t = idx / (total - 1)
            canvas = base.copy().convert("RGBA")
            ov = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
            d = ImageDraw.Draw(ov)
            d.polygon([(92, 112), (420, 104), (520, 238), (118, 248)], outline=(217, 93, 30, 130), width=2)
            _draw_person_sprite(d, (0.78 - 0.06 * t) * 640, (0.48 + 0.05 * t) * 360, 0.9, has_hardhat=True, has_vest=True)
            wx = (0.82 - 0.34 * t) * 640
            wy = (0.66 - 0.14 * t) * 360
            _draw_person_sprite(d, wx, wy, 1.02, has_hardhat=False, has_vest=True)
            composed = Image.alpha_composite(canvas, ov).convert("RGB")
            frames.append(composed)
        _encode_mp4_from_frames(frames, crane_video, fps=12)
        created.append(crane_video)
        logger.info("Generated sample video: %s", crane_video)

    if not oilgas_video.exists() and (SAMPLES_DIR / "oil_gas_refinery.jpg").exists():
        base = Image.open(SAMPLES_DIR / "oil_gas_refinery.jpg").convert("RGB").resize((640, 360), Image.Resampling.LANCZOS)
        frames = []
        total = 72
        for idx in range(total):
            t = idx / (total - 1)
            canvas = base.copy().convert("RGBA")
            ov = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
            d = ImageDraw.Draw(ov)
            # Manifold containment boundary + expanding translucent hydrocarbon vapor plume
            d.polygon([(140, 158), (371, 158), (377, 288), (140, 259)], outline=(217, 119, 6, 130), width=2)
            r1 = 18 + int(18 * t)
            d.ellipse([256 - r1, 195 - r1, 256 + r1, 195 + r1], fill=(245, 158, 11, 75), outline=(245, 158, 11, 160), width=2)
            d.ellipse([240 - r1 // 2, 178 - r1 // 2, 278 + r1 // 2, 206 + r1 // 2], fill=(255, 255, 255, 95))
            px = (0.69 - 0.23 * t) * 640
            py = (0.65 - 0.05 * t) * 360
            _draw_person_sprite(d, px, py, 1.0, has_hardhat=True, has_vest=False)
            composed = Image.alpha_composite(canvas, ov).convert("RGB")
            frames.append(composed)
        _encode_mp4_from_frames(frames, oilgas_video, fps=12)
        created.append(oilgas_video)
        logger.info("Generated sample video: %s", oilgas_video)

    return created


def render_annotated_image(
    pil_img: Image.Image,
    detections: list[dict[str, Any]],
    zones: list[dict[str, Any]],
    preemptive_events: list[dict[str, Any]],
    violations: list[dict[str, Any]],
    out_path: Path,
) -> Path:
    """Render clean industrial SVG-grade annotations onto a JPEG evidence snapshot."""
    base = pil_img.convert("RGBA")
    w, h = base.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    font = _load_font(12)

    for z in zones:
        pts = [(p[0] * w, p[1] * h) for p in z.get("points", [])]
        if len(pts) >= 3:
            is_hot = z.get("type") == "hotwork"
            fill_col = (217, 93, 30, 38) if is_hot else (217, 119, 6, 30)
            edge_col = (217, 93, 30, 200) if is_hot else (217, 119, 6, 185)
            draw.polygon(pts, fill=fill_col)
            for i in range(len(pts)):
                _draw_dashed_line(draw, pts[i], pts[(i + 1) % len(pts)], edge_col, width=2, dash=8, gap=5)
            lx, ly = pts[0]
            label = z.get("name", "Hazard Zone")
            tb = draw.textbbox((0, 0), label, font=font)
            tw, th = tb[2] - tb[0], tb[3] - tb[1]
            draw.rounded_rectangle([lx, max(4, ly - th - 8), lx + tw + 12, max(4, ly - 2)], radius=3, fill=(14, 17, 20, 210))
            draw.text((lx + 6, max(4, ly - th - 6)), label, fill=(248, 250, 252, 255), font=font)

    for ev in preemptive_events:
        vec = ev.get("vector")
        if vec and len(vec) == 4:
            p1 = (vec[0] * w, vec[1] * h)
            p2 = (vec[2] * w, vec[3] * h)
            _draw_dashed_line(draw, p1, p2, (245, 158, 11, 245), width=3, dash=7, gap=5)
            draw.ellipse([p2[0] - 6, p2[1] - 6, p2[0] + 6, p2[1] + 6], fill=(245, 158, 11, 255), outline=(14, 17, 20, 255), width=2)
            tti = ev.get("tti_seconds")
            tag = f"PRE-EMPTIVE · TTI {tti}s" if tti is not None else "PRE-EMPTIVE"
            mx, my = (p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5
            tb = draw.textbbox((0, 0), tag, font=font)
            tw, th = tb[2] - tb[0], tb[3] - tb[1]
            draw.rounded_rectangle([mx - tw / 2 - 7, my - th - 8, mx + tw / 2 + 7, my - 2], radius=4, fill=(217, 93, 30, 245))
            draw.text((mx - tw / 2, my - th - 6), tag, fill=(255, 255, 255, 255), font=font)

    violated_tracks = {v.get("track_id") for v in violations if v.get("track_id")}
    preempt_tracks = {e.get("track_id") for e in preemptive_events if e.get("track_id")}
    hazard_classes = {"spark_hazard", "gas_plume", "biohazard_spill", "chemical_spill", "smoke_plume"}

    for det in detections:
        bbox = det.get("bbox", [0, 0, 0, 0])
        x1, y1, x2, y2 = bbox[0] * w, bbox[1] * h, bbox[2] * w, bbox[3] * h
        cls = det.get("class_name", "object")
        tid = det.get("track_id")
        has_hh = det.get("has_hardhat")
        has_vest = det.get("has_vest")
        has_fr = det.get("has_fr_ppe")
        has_clin = det.get("has_clinical_ppe")

        if tid in violated_tracks or (cls == "person" and (has_hh is False or has_fr is False or has_clin is False)) or cls in hazard_classes:
            color = (220, 38, 38, 245)
        elif tid in preempt_tracks or (cls == "person" and has_vest is False):
            color = (217, 119, 6, 245)
        elif cls in ("forklift", "crane"):
            color = (2, 132, 199, 235)
        else:
            color = (16, 185, 129, 235)

        draw.rectangle([x1, y1, x2, y2], outline=color, width=2)
        if cls == "person":
            if has_clin is False:
                label = "Staff · NO CLINICAL PPE"
            elif has_fr is False:
                label = "Operator · NO FR PPE"
            elif has_hh is False:
                label = "Person · NO HARD HAT"
            else:
                label = "Personnel · PPE OK"
        else:
            label = f"{cls.replace('_', ' ').title()}"
            if det.get("confidence"):
                label += f" {int(det['confidence'] * 100)}%"

        tb = draw.textbbox((0, 0), label, font=font)
        tw, th = tb[2] - tb[0], tb[3] - tb[1]
        ly = max(4, y1 - th - 8)
        draw.rounded_rectangle([x1, ly, min(w - 4, x1 + tw + 12), ly + th + 6], radius=3, fill=(14, 17, 20, 225))
        draw.text((x1 + 6, ly + 3), label, fill=(255, 255, 255, 255), font=font)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    final_img = Image.alpha_composite(base, overlay).convert("RGB")
    final_img.save(str(out_path), format="JPEG", quality=88)
    return out_path
