/** Precision HiDPI HTML5 Canvas overlay renderer for live CCTV feeds & webcam frames */

function drawDashedPoly(ctx, pts, strokeStyle, fillStyle) {
  if (!pts || pts.length < 3) return;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = strokeStyle;
  ctx.stroke();
  ctx.restore();
}

function drawCornerBrackets(ctx, x, y, bw, bh, color) {
  const c = Math.min(13, Math.max(5, Math.min(bw, bh) * 0.24));
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y + c); ctx.lineTo(x, y); ctx.lineTo(x + c, y);
  ctx.moveTo(x + bw - c, y); ctx.lineTo(x + bw, y); ctx.lineTo(x + bw, y + c);
  ctx.moveTo(x, y + bh - c); ctx.lineTo(x, y + bh); ctx.lineTo(x + c, y + bh);
  ctx.moveTo(x + bw - c, y + bh); ctx.lineTo(x + bw, y + bh); ctx.lineTo(x + bw, y + bh - c);
  ctx.stroke();

  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.24;
  ctx.strokeRect(x, y, bw, bh);
  ctx.restore();
}

function rectsOverlap(a, b) {
  return !(a.x + a.w + 2 < b.x || b.x + b.w + 2 < a.x || a.y + a.h + 2 < b.y || b.y + b.h + 2 < a.y);
}

function drawPill(ctx, viewW, viewH, x, y, text, bgColor, textColor = '#FFFFFF', borderColor = 'rgba(255,255,255,0.16)', placedRects = null) {
  ctx.save();
  ctx.font = '600 10.5px "JetBrains Mono", monospace';
  const padX = 6;
  const h = 18;
  const tw = ctx.measureText(text).width;
  const w = tw + padX * 2;
  const px = Math.max(6, Math.min(viewW - w - 6, x));
  let py = Math.max(36, Math.min(viewH - h - 6, y));

  if (placedRects) {
    let attempts = 0;
    while (attempts < 6 && placedRects.some((r) => rectsOverlap({ x: px, y: py, w, h }, r))) {
      py = py - (h + 3);
      if (py < 36) py = Math.min(viewH - h - 6, y + (h + 3) * (attempts + 1));
      attempts += 1;
    }
    placedRects.push({ x: px, y: py, w, h });
  }

  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(px, py, w, h, 4);
  ctx.fill();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = textColor;
  ctx.fillText(text, px + padX, py + 12.5);
  ctx.restore();
}

export function renderTelemetryOverlay(canvas, packet) {
  if (!canvas || !packet) return;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(320, Math.round(rect.width || 640));
  const h = Math.max(180, Math.round(rect.height || 360));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const backingW = Math.round(w * dpr);
  const backingH = Math.round(h * dpr);
  if (canvas.width !== backingW || canvas.height !== backingH) {
    canvas.width = backingW;
    canvas.height = backingH;
  }

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const placedRects = [];

  // 1. Hazard / Exclusion Zone Polygons
  for (const z of (packet.zones || [])) {
    const pts = (z.points || []).map((p) => [p[0] * w, p[1] * h]);
    const isHot = z.type === 'hotwork';
    const hasBreach = (packet.violations || []).some((v) => v.zone_name === z.name);
    const hasPreempt = (packet.preemptive_events || []).some((v) => v.zone_name === z.name);
    const stroke = hasBreach
      ? 'rgba(239, 68, 68, 0.92)'
      : hasPreempt
      ? 'rgba(245, 158, 11, 0.92)'
      : isHot
      ? 'rgba(240, 106, 50, 0.78)'
      : 'rgba(245, 158, 11, 0.65)';
    const fill = hasBreach
      ? 'rgba(239, 68, 68, 0.16)'
      : hasPreempt
      ? 'rgba(245, 158, 11, 0.14)'
      : 'rgba(245, 158, 11, 0.06)';
    drawDashedPoly(ctx, pts, stroke, fill);
    if (pts.length) {
      drawPill(ctx, w, h, pts[0][0], pts[0][1] - 22, z.name || 'Zone', 'rgba(11, 14, 18, 0.82)', '#FFFFFF', 'rgba(255,255,255,0.16)', placedRects);
    }
  }

  // 2. Pre-emptive Trajectory Vectors + TTI Callouts
  for (const ev of (packet.preemptive_events || [])) {
    const vec = ev.vector;
    if (!vec || vec.length !== 4) continue;
    const x1 = vec[0] * w;
    const y1 = vec[1] * h;
    const x2 = vec[2] * w;
    const y2 = vec[3] * h;

    ctx.save();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    const ang = Math.atan2(y2 - y1, x2 - x1);
    ctx.setLineDash([]);
    ctx.fillStyle = '#FBBF24';
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - 9 * Math.cos(ang - Math.PI / 6), y2 - 9 * Math.sin(ang - Math.PI / 6));
    ctx.lineTo(x2 - 9 * Math.cos(ang + Math.PI / 6), y2 - 9 * Math.sin(ang + Math.PI / 6));
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#F06A32';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x2, y2, 7.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const ttiTxt = ev.tti_seconds != null ? `PRE-EMPTIVE · TTI ${ev.tti_seconds}s` : 'PRE-EMPTIVE';
    drawPill(ctx, w, h, (x1 + x2) * 0.5 - 58, (y1 + y2) * 0.5 - 26, ttiTxt, 'rgba(180, 83, 9, 0.94)', '#FFFBEB', 'rgba(251,191,36,0.45)', placedRects);
  }

  // 3. Entity Detections with HiDPI Corner Brackets
  const violatedIds = new Set((packet.violations || []).map((v) => v.track_id).filter(Boolean));
  const preemptIds = new Set((packet.preemptive_events || []).map((e) => e.track_id).filter(Boolean));
  const hazardClasses = new Set(['spark_hazard', 'gas_plume', 'biohazard_spill', 'chemical_spill', 'smoke_plume']);

  for (const det of (packet.detections || [])) {
    const b = det.bbox || [0, 0, 0, 0];
    const x = b[0] * w;
    const y = b[1] * h;
    const bw = Math.max(12, (b[2] - b[0]) * w);
    const bh = Math.max(12, (b[3] - b[1]) * h);
    const tid = det.track_id;

    let color = '#10B981';
    if (
      violatedIds.has(tid) ||
      (det.class_name === 'person' && (det.has_hardhat === false || det.has_fr_ppe === false || det.has_clinical_ppe === false)) ||
      hazardClasses.has(det.class_name)
    ) {
      color = '#EF4444';
    } else if (preemptIds.has(tid)) {
      color = '#F59E0B';
    } else if (det.class_name === 'forklift' || det.class_name === 'crane') {
      color = '#38BDF8';
    }

    drawCornerBrackets(ctx, x, y, bw, bh, color);

    let label = det.class_name.replaceAll('_', ' ');
    if (det.class_name === 'person') {
      if (det.has_clinical_ppe === false) label = 'Staff · NO CLINICAL PPE';
      else if (det.has_fr_ppe === false) label = 'Operator · NO FR PPE';
      else if (det.has_hardhat === false) label = 'Person · NO HARD HAT';
      else label = 'Personnel · PPE OK';
    }
    if (tid) label = `${tid} · ${label}`;
    drawPill(ctx, w, h, x, y - 22, label, 'rgba(11, 14, 18, 0.86)', '#FFFFFF', 'rgba(255,255,255,0.16)', placedRects);
  }
}
