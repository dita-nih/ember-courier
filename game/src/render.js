// Rendering for Ember Courier: a chase camera behind a big rear-three-
// quarter biplane, projected volcanic islands with glowing lava, beacon
// pillars, a lit runway, and a large-type flight HUD that stays readable
// when the screenshot is shrunk to a thumbnail.

import { clamp, lerp, wrapAngle, hash2, dist2d } from './rng.js';
import { objectiveFor } from './mission.js';
import { predictedImpact, dropQuality } from './physics.js';

export const VIEW_W = 1280;
export const VIEW_H = 800;

const SKIES = {
  day: { top: '#2e6fd8', mid: '#7db8f0', low: '#cfe9ff', sea: '#1d6fb8', seaHi: '#57a8e8', sun: '#fff3b0', night: 0, land: '#3f9e57', landHi: '#79c96f', rock: '#7a6a58' },
  sunset: { top: '#3b2d6e', mid: '#c65d3d', low: '#ffb347', sea: '#274b7a', seaHi: '#e08a4e', sun: '#ffd27a', night: 0.25, land: '#4a7a45', landHi: '#8aa653', rock: '#6e5546' },
  dusk: { top: '#1d2450', mid: '#5a3d7a', low: '#e8845a', sea: '#1c3560', seaHi: '#7a5a8a', sun: '#ffb27a', night: 0.55, land: '#33503c', landHi: '#5a7a52', rock: '#54443c' },
  night: { top: '#050a24', mid: '#0d1d4a', low: '#1d3a6e', sea: '#0a2148', seaHi: '#2a5a9e', sun: '#e8f0ff', night: 1, land: '#1d3329', landHi: '#2f5240', rock: '#3c3630' },
  ash: { top: '#3a3230', mid: '#6e5a4a', low: '#b08a5e', sea: '#33506e', seaHi: '#7a8a9a', sun: '#ffcf8a', night: 0.35, land: '#4a5540', landHi: '#6e7a55', rock: '#5e4c3c' },
  festival: { top: '#0a1038', mid: '#2a2a6e', low: '#7a3d8a', sea: '#122a5e', seaHi: '#4a6ec8', sun: '#ffe8ff', night: 0.9, land: '#24402f', landHi: '#3f6e4a', rock: '#463e36' },
};

function makeCamera(flight) {
  const back = 26;
  return {
    x: flight.x - Math.cos(flight.heading) * back,
    y: flight.y - Math.sin(flight.heading) * back,
    alt: flight.alt + 7,
    heading: flight.heading,
    pitch: flight.pitch,
    bank: flight.bank,
    focal: 620,
  };
}

function project(cam, wx, wy, wz) {
  const dx = wx - cam.x;
  const dy = wy - cam.y;
  const hx = Math.cos(cam.heading);
  const hy = Math.sin(cam.heading);
  const fwd = dx * hx + dy * hy;
  if (fwd < 3) return null;
  const right = -dx * hy + dy * hx;
  const sx = VIEW_W / 2 + (right / fwd) * cam.focal;
  const horizon = VIEW_H * 0.46 - cam.pitch * 260;
  const sy = horizon + ((cam.alt - wz) / fwd) * cam.focal;
  return { x: sx, y: sy, fwd, scale: cam.focal / fwd };
}

function projectRing(cam, cx, cy, r, wz, steps) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const p = project(cam, cx + Math.cos(a) * r, cy + Math.sin(a) * r, wz);
    if (p) pts.push(p);
  }
  return pts;
}

function tracePts(ctx, pts) {
  if (pts.length < 2) return false;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  return true;
}

function drawSky(ctx, world, cam, tick) {
  const sky = SKIES[world.route.sky] || SKIES.day;
  const horizon = VIEW_H * 0.46 - cam.pitch * 260;
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  grad.addColorStop(0, sky.top);
  grad.addColorStop(0.45, sky.mid);
  grad.addColorStop(Math.max(0.5, Math.min(0.75, horizon / VIEW_H)), sky.low);
  grad.addColorStop(1, sky.sea);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  // Sun or moon disc, placed by heading so it parallaxes as you turn.
  const sunAz = 0.8;
  const rel = wrapAngle(sunAz - cam.heading);
  if (Math.abs(rel) < 1.4) {
    const sx = VIEW_W / 2 + Math.tan(rel) * cam.focal * 0.9;
    const sy = horizon - 150 + cam.pitch * 120;
    const glow = ctx.createRadialGradient(sx, sy, 4, sx, sy, 150);
    glow.addColorStop(0, sky.sun);
    glow.addColorStop(0.25, sky.sun + '88');
    glow.addColorStop(1, sky.sun + '00');
    ctx.fillStyle = glow;
    ctx.fillRect(sx - 160, sy - 160, 320, 320);
    ctx.fillStyle = sky.sun;
    ctx.beginPath();
    ctx.arc(sx, sy, sky.night > 0.8 ? 26 : 38, 0, Math.PI * 2);
    ctx.fill();
  }

  if (sky.night > 0.4) {
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 140; i++) {
      const sx = hash2(i, 11, 99) * VIEW_W;
      const sy = hash2(i, 23, 99) * horizon * 0.85;
      const tw = 0.5 + 0.5 * Math.sin(tick * 0.05 + i);
      ctx.globalAlpha = sky.night * (0.35 + 0.65 * tw);
      ctx.fillRect(sx, sy, 2.4, 2.4);
    }
    ctx.globalAlpha = 1;
  }
  if (world.route.sky === 'night' || world.route.sky === 'festival') {
    // Aurora curtains drifting overhead.
    for (let band = 0; band < 3; band++) {
      ctx.beginPath();
      for (let x = 0; x <= VIEW_W; x += 32) {
        const y = 60 + band * 34 + Math.sin(x * 0.004 + tick * 0.008 + band * 1.7) * 26;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = band === 1 ? 'rgba(120,255,190,0.35)' : 'rgba(90,220,255,0.22)';
      ctx.lineWidth = 16 - band * 3;
      ctx.stroke();
    }
  }
  if (world.route.sky === 'festival') {
    // Deterministic festival fireworks.
    for (let i = 0; i < 4; i++) {
      const cycle = (tick + i * 170) % 300;
      if (cycle > 90) continue;
      const cx = 180 + hash2(i, 5, 7) * (VIEW_W - 360);
      const cy = 90 + hash2(i, 9, 7) * 160;
      const r = cycle * 1.5;
      ctx.strokeStyle = ['#ffd166', '#ff7ab0', '#7ae0ff', '#a0ff9a'][i];
      ctx.globalAlpha = 1 - cycle / 90;
      ctx.lineWidth = 3;
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 + i;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r * 0.4, cy + Math.sin(a) * r * 0.4);
        ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }
  // Sea sparkle below the horizon.
  ctx.fillStyle = sky.sea;
  ctx.fillRect(0, horizon, VIEW_W, VIEW_H - horizon);
  ctx.strokeStyle = sky.seaHi;
  ctx.lineWidth = 2;
  for (let i = 0; i < 90; i++) {
    const t = hash2(i, 61, 13);
    const y = horizon + 4 + Math.pow(t, 1.6) * (VIEW_H - horizon - 8);
    const x = hash2(i, 67, 13) * VIEW_W + Math.sin(tick * 0.03 + i * 2.1) * 8 * t;
    const len = 14 + t * 60;
    ctx.globalAlpha = 0.16 + t * 0.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // Sun glitter path: a shimmering band on the water under the sun.
  const sunRel = wrapAngle(0.8 - cam.heading);
  if (Math.abs(sunRel) < 1.2) {
    const gx = VIEW_W / 2 + Math.tan(sunRel) * cam.focal * 0.9;
    ctx.fillStyle = sky.sun;
    for (let i = 0; i < 30; i++) {
      const t = hash2(i, 97, 7);
      const y = horizon + 6 + t * (VIEW_H - horizon - 10);
      const spread = 26 + t * 150;
      const x = gx + (hash2(i, 101, 7) - 0.5) * spread + Math.sin(tick * 0.06 + i * 2.7) * 6;
      ctx.globalAlpha = (sky.night > 0.8 ? 0.35 : 0.5) * (0.4 + 0.6 * t);
      ctx.fillRect(x, y, 10 + t * 30, 2.4);
    }
    ctx.globalAlpha = 1;
  }
  // Distant cloud band drifting with heading parallax.
  ctx.fillStyle = sky.night > 0.5 ? 'rgba(60,80,130,0.5)' : 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 7; i++) {
    const az = i * 0.9 + hash2(i, 55, 3) * 0.5;
    const rel = wrapAngle(az - cam.heading);
    if (Math.abs(rel) > 1.3) continue;
    const x = VIEW_W / 2 + Math.tan(rel) * cam.focal;
    const y = horizon - 120 - hash2(i, 57, 3) * 130;
    const s = 60 + hash2(i, 59, 3) * 90;
    ctx.beginPath();
    ctx.ellipse(x, y, s, s * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawIsland(ctx, world, cam, isl, tick) {
  const sky = SKIES[world.route.sky] || SKIES.day;
  const base = projectRing(cam, isl.x, isl.y, isl.r, 0, 26);
  if (base.length < 4) return;
  // Wide sand rim with a foam edge, then stacked contour terraces.
  const sand = projectRing(cam, isl.x, isl.y, isl.r * 1.07, 0, 26);
  if (tracePts(ctx, sand)) { ctx.fillStyle = '#e8d29a'; ctx.fill(); }
  const foam = projectRing(cam, isl.x, isl.y, isl.r * 1.13, 0, 30);
  if (tracePts(ctx, foam)) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
  if (tracePts(ctx, base)) { ctx.fillStyle = sky.land; ctx.fill(); }
  const levels = 6;
  for (let l = 1; l <= levels; l++) {
    const t = l / levels;
    const r = isl.r * (1 - t * 0.84);
    const h = isl.h * Math.pow(t, 1.5);
    const pts = projectRing(cam, isl.x, isl.y, r, h, 22);
    if (tracePts(ctx, pts)) {
      ctx.fillStyle = isl.kind === 'volcano'
        ? (l > 4 ? '#4a3a30' : l > 2 ? '#5e4a3a' : '#6e5546')
        : (l % 2 ? sky.land : sky.landHi);
      ctx.fill();
    }
  }
  if (isl.kind === 'volcano') {
    drawVolcanoCone(ctx, world, cam, isl);
    drawVolcano(ctx, world, cam, isl, tick);
  } else {
    // Scattered tree and rock texture so slopes never read as one
    // flat colour, even shrunk to a thumbnail.
    for (let i = 0; i < 26; i++) {
      const a = hash2(i, 71, isl.seed) * Math.PI * 2;
      const d = isl.r * (0.15 + hash2(i, 73, isl.seed) * 0.7);
      const wx = isl.x + Math.cos(a) * d;
      const wy = isl.y + Math.sin(a) * d;
      const p = project(cam, wx, wy, world.terrainH(wx, wy) + 2);
      if (!p) continue;
      const s = clamp(p.scale * 5, 1.5, 7);
      ctx.fillStyle = i % 3 ? 'rgba(24,80,36,0.8)' : 'rgba(110,95,80,0.85)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, s, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Village lamps twinkle on the inhabited islands, with halos at night.
  if (isl.kind !== 'volcano' && isl.kind !== 'scenery') {
    for (let i = 0; i < 22; i++) {
      const a = hash2(i, 31, isl.seed) * Math.PI * 2;
      const d = isl.r * (0.22 + hash2(i, 37, isl.seed) * 0.48);
      const wx = isl.x + Math.cos(a) * d;
      const wy = isl.y + Math.sin(a) * d;
      const p = project(cam, wx, wy, world.terrainH(wx, wy) + 3);
      if (!p) continue;
      const s = clamp(p.scale * 3.4, 1.4, 5.5);
      if (sky.night > 0.3) {
        const gr = clamp(p.scale * 16, 4, 22);
        const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, gr);
        glow.addColorStop(0, 'rgba(255,217,138,0.75)');
        glow.addColorStop(1, 'rgba(255,217,138,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(p.x - gr, p.y - gr, gr * 2, gr * 2);
      }
      ctx.fillStyle = '#ffd98a';
      ctx.globalAlpha = sky.night > 0.3 ? 0.98 : 0.4;
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  }
}

// Shaded cone silhouette: triangles from the crater rim to the base
// ring, alternating dark rock tones so the volcano reads as a big
// three-dimensional cone from any approach angle.
function drawVolcanoCone(ctx, world, cam, isl) {
  const crater = project(cam, isl.x, isl.y, isl.h);
  if (!crater) return;
  const rim = projectRing(cam, isl.x, isl.y, isl.r * 0.16, isl.h * 0.97, 20);
  const base = projectRing(cam, isl.x, isl.y, isl.r * 0.99, 1, 26);
  if (rim.length < 6 || base.length < 6) return;
  const n = Math.min(rim.length, base.length);
  for (let i = 0; i < n - 1; i++) {
    ctx.beginPath();
    ctx.moveTo(rim[i].x, rim[i].y);
    ctx.lineTo(base[i].x, base[i].y);
    ctx.lineTo(base[i + 1].x, base[i + 1].y);
    ctx.lineTo(rim[i + 1].x, rim[i + 1].y);
    ctx.closePath();
    ctx.fillStyle = i % 2 ? 'rgba(74,56,44,0.92)' : 'rgba(114,86,64,0.92)';
    ctx.fill();
  }
  // Glowing lava cracks scattered on the cone faces.
  for (let i = 0; i < 18; i++) {
    const a = hash2(i, 83, isl.seed) * Math.PI * 2;
    const d = isl.r * (0.2 + hash2(i, 89, isl.seed) * 0.62);
    const wx = isl.x + Math.cos(a) * d;
    const wy = isl.y + Math.sin(a) * d;
    const p = project(cam, wx, wy, world.terrainH(wx, wy) + 2);
    if (!p) continue;
    ctx.fillStyle = 'rgba(255,122,30,0.85)';
    ctx.beginPath();
    ctx.arc(p.x, p.y, clamp(p.scale * 4.5, 1.2, 6), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawVolcano(ctx, world, cam, isl, tick) {
  const crater = project(cam, isl.x, isl.y, isl.h + 4);
  if (!crater) return;
  const glowR = clamp(crater.scale * 130, 16, 260);
  const glow = ctx.createRadialGradient(crater.x, crater.y, 2, crater.x, crater.y, glowR);
  glow.addColorStop(0, 'rgba(255,224,140,0.98)');
  glow.addColorStop(0.3, 'rgba(255,110,40,0.6)');
  glow.addColorStop(1, 'rgba(255,80,20,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(crater.x - glowR, crater.y - glowR, glowR * 2, glowR * 2);
  // Molten crater lake: a bright disc that reads at thumbnail size.
  const lakeR = clamp(crater.scale * 46, 5, 64);
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.ellipse(crater.x, crater.y, lakeR, lakeR * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ff7a1e';
  ctx.beginPath();
  ctx.ellipse(crater.x, crater.y, lakeR * 0.62, lakeR * 0.26, 0, 0, Math.PI * 2);
  ctx.fill();
  // Three wide lava rivers down different faces of the cone, widths
  // scaled with distance so they stay bold in the frame.
  for (const baseAng of [2.4, 0.5, 4.4]) {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const ang = baseAng + Math.sin(t * 5 + (isl.seed % 7)) * 0.16;
      const r = isl.r * (0.1 + t * 0.86);
      const wx = isl.x + Math.cos(ang) * r;
      const wy = isl.y + Math.sin(ang) * r;
      const p = project(cam, wx, wy, world.terrainH(wx, wy) + 2);
      if (p) pts.push(p);
    }
    if (pts.length > 2) {
      const w0 = clamp(pts[0].scale * 22, 3, 30);
      for (const pass of [{ w: w0 * 1.9, c: 'rgba(255,90,20,0.45)' }, { w: w0, c: '#ff7a1e' }, { w: w0 * 0.42, c: '#ffd166' }]) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = pass.c;
        ctx.lineWidth = pass.w;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
      }
    }
  }
  // Rising embers and a fat smoke plume.
  for (let i = 0; i < 30; i++) {
    const ph = (tick * 0.9 + i * 47) % 200;
    const wx = isl.x + (hash2(i, 41, isl.seed) - 0.5) * 110 + ph * 0.6;
    const wy = isl.y + (hash2(i, 43, isl.seed) - 0.5) * 110;
    const p = project(cam, wx, wy, isl.h + ph * 1.6);
    if (!p) continue;
    ctx.fillStyle = i % 3 ? 'rgba(130,118,112,0.4)' : 'rgba(255,150,50,0.9)';
    ctx.beginPath();
    ctx.arc(p.x, p.y, clamp(p.scale * (7 + ph * 0.16), 1.2, 22), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawRunway(ctx, world, cam, rw, tick, isDest) {
  const corners = [];
  const hx = Math.cos(rw.heading);
  const hy = Math.sin(rw.heading);
  const rx = -hy;
  const ry = hx;
  const L = rw.length / 2;
  const W = rw.width / 2;
  const raw = [
    [rw.x - hx * L - rx * W, rw.y - hy * L - ry * W],
    [rw.x + hx * L - rx * W, rw.y + hy * L - ry * W],
    [rw.x + hx * L + rx * W, rw.y + hy * L + ry * W],
    [rw.x - hx * L + rx * W, rw.y - hy * L + ry * W],
  ];
  for (const [wx, wy] of raw) {
    const p = project(cam, wx, wy, rw.alt + 0.4);
    if (!p) return;
    corners.push(p);
  }
  if (tracePts(ctx, corners)) {
    ctx.fillStyle = '#3a3f46';
    ctx.fill();
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  // Centreline dashes and edge lights.
  for (let i = 0; i <= 10; i++) {
    const t = -L + (i / 10) * rw.length;
    const p = project(cam, rw.x + hx * t, rw.y + hy * t, rw.alt + 0.6);
    if (!p) continue;
    ctx.fillStyle = '#ffffff';
    const s = clamp(p.scale * 7, 1.5, 9);
    ctx.fillRect(p.x - s / 2, p.y - s / 4, s, s / 2);
  }
  for (let i = 0; i <= 12; i++) {
    const t = -L + (i / 12) * rw.length;
    for (const side of [-1, 1]) {
      const p = project(cam, rw.x + hx * t + rx * W * side, rw.y + hy * t + ry * W * side, rw.alt + 1);
      if (!p) continue;
      const blink = isDest ? (Math.sin(tick * 0.12 + i) > 0 ? 1 : 0.4) : 0.8;
      const col = isDest ? `rgba(120,255,170,${blink})` : 'rgba(255,220,150,0.85)';
      const gr = clamp(p.scale * 11, 3, 15);
      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, gr);
      glow.addColorStop(0, col);
      glow.addColorStop(1, 'rgba(120,255,170,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(p.x - gr, p.y - gr, gr * 2, gr * 2);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(p.scale * 3.4, 1.4, 6), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (isDest) {
    // Approach light row running out from the threshold, plus a green
    // threshold bar: the final-approach picture reads at a glance.
    for (let i = 1; i <= 6; i++) {
      const p = project(cam, rw.x - hx * (L + i * 55), rw.y - hy * (L + i * 55), rw.alt + 1.5);
      if (!p) continue;
      const blink = Math.sin(tick * 0.18 - i * 0.9) > 0 ? 1 : 0.35;
      ctx.fillStyle = `rgba(255,250,220,${blink})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(p.scale * 4.2, 1.6, 7), 0, Math.PI * 2);
      ctx.fill();
    }
    const thL = project(cam, rw.x - hx * L - rx * W, rw.y - hy * L - ry * W, rw.alt + 1.2);
    const thR = project(cam, rw.x - hx * L + rx * W, rw.y - hy * L + ry * W, rw.alt + 1.2);
    if (thL && thR) {
      ctx.strokeStyle = '#4dff7a';
      ctx.lineWidth = clamp(thL.scale * 5, 2, 8);
      ctx.beginPath();
      ctx.moveTo(thL.x, thL.y);
      ctx.lineTo(thR.x, thR.y);
      ctx.stroke();
    }
  }
}

function drawBeacon(ctx, cam, x, y, alt, color, tick, label) {
  const top = project(cam, x, y, alt + 340);
  const mid = project(cam, x, y, alt);
  const base = project(cam, x, y, 0);
  if (!mid || !base) return;
  if (top) {
    const grad = ctx.createLinearGradient(0, top.y, 0, base.y);
    grad.addColorStop(0, color + '00');
    grad.addColorStop(0.5, color + '66');
    grad.addColorStop(1, color + 'bb');
    ctx.fillStyle = grad;
    const w = clamp(mid.scale * 44, 7, 78);
    ctx.fillRect(mid.x - w / 2, top.y, w, base.y - top.y);
    // Bright core line down the pillar.
    ctx.fillStyle = color + 'dd';
    ctx.fillRect(mid.x - 1.5, top.y, 3, base.y - top.y);
  }
  // Ground glow pool under the beacon.
  const poolR = clamp(base.scale * 90, 8, 120);
  const pool = ctx.createRadialGradient(base.x, base.y, 2, base.x, base.y, poolR);
  pool.addColorStop(0, color + '88');
  pool.addColorStop(1, color + '00');
  ctx.fillStyle = pool;
  ctx.fillRect(base.x - poolR, base.y - poolR * 0.4, poolR * 2, poolR * 0.8);
  const pulse = 1 + Math.sin(tick * 0.09) * 0.12;
  const ring = projectRing(cam, x, y, 74 * pulse, alt, 28);
  if (tracePts(ctx, ring)) {
    ctx.strokeStyle = color;
    ctx.lineWidth = clamp(mid.scale * 6, 2.5, 10);
    ctx.stroke();
  }
  const fontPx = clamp(mid.scale * 36, 15, 38);
  ctx.font = `900 ${fontPx}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.lineWidth = Math.max(3, fontPx / 8);
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  const ly = mid.y - clamp(mid.scale * 48, 18, 54);
  ctx.strokeText(label, mid.x, ly);
  ctx.fillStyle = color;
  ctx.fillText(label, mid.x, ly);
}

function drawDropZone(ctx, world, cam, tick) {
  const dz = world.dropZone;
  const ground = world.terrainH(dz.x, dz.y);
  // Filled bullseye discs so the target reads instantly at any size.
  for (const [r, c] of [[92, '#d83a2e'], [58, '#f4f6f8'], [24, '#d83a2e']]) {
    const pts = projectRing(cam, dz.x, dz.y, r, ground + 1, 30);
    if (tracePts(ctx, pts)) {
      ctx.fillStyle = c;
      ctx.globalAlpha = 0.92;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  drawBeacon(ctx, cam, dz.x, dz.y, ground + 60, '#ff5a5a', tick, 'DROP');
}

function drawThermals(ctx, world, cam, tick) {
  for (const t of world.thermals) {
    // Translucent column so the lift reads as a place, not just rings.
    const colTop = project(cam, t.x, t.y, t.top);
    const colBase = project(cam, t.x, t.y, 0);
    if (colTop && colBase && colBase.fwd < 3200) {
      const w = clamp(colBase.scale * t.r * 0.9, 6, 150);
      const grad = ctx.createLinearGradient(0, colTop.y, 0, colBase.y);
      grad.addColorStop(0, 'rgba(160,240,255,0)');
      grad.addColorStop(0.7, 'rgba(160,240,255,0.13)');
      grad.addColorStop(1, 'rgba(160,240,255,0.22)');
      ctx.fillStyle = grad;
      ctx.fillRect(colBase.x - w / 2, colTop.y, w, colBase.y - colTop.y);
    }
    for (let i = 0; i < 4; i++) {
      const h = ((tick * 2.4 + i * 70) % 280);
      const pts = projectRing(cam, t.x, t.y, t.r * (0.5 + h / 520), h, 22);
      if (tracePts(ctx, pts)) {
        ctx.strokeStyle = `rgba(170,245,255,${0.5 - h / 800})`;
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }
    }
    // Spiral motes climbing the column.
    for (let i = 0; i < 8; i++) {
      const ph = (tick * 2.6 + i * 55) % 300;
      const a = ph * 0.05 + i * 1.3;
      const p = project(cam, t.x + Math.cos(a) * t.r * 0.45, t.y + Math.sin(a) * t.r * 0.45, ph);
      if (!p) continue;
      ctx.fillStyle = 'rgba(200,250,255,0.85)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(p.scale * 4, 1.2, 5), 0, Math.PI * 2);
      ctx.fill();
    }
    const p = project(cam, t.x, t.y, 130);
    if (p && p.fwd < 2600) {
      ctx.fillStyle = 'rgba(170,245,255,0.95)';
      ctx.font = `800 ${clamp(p.scale * 28, 13, 26)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('THERMAL', p.x, p.y);
    }
  }
}

// World-anchored cloud puffs on a hash grid around the camera: they
// parallax past the plane and give the sky depth at any heading.
function drawClouds(ctx, world, cam, tick) {
  const sky = SKIES[world.route.sky] || SKIES.day;
  const cell = 750;
  const cx0 = Math.floor(cam.x / cell);
  const cy0 = Math.floor(cam.y / cell);
  for (let gx = cx0 - 3; gx <= cx0 + 3; gx++) {
    for (let gy = cy0 - 3; gy <= cy0 + 3; gy++) {
      const h1 = hash2(gx, gy, world.route.seed ^ 0x5eed);
      if (h1 < 0.42) continue;
      const wx = gx * cell + hash2(gx, gy, 31) * cell * 0.7;
      const wy = gy * cell + hash2(gx, gy, 37) * cell * 0.7;
      const alt = 235 + hash2(gx, gy, 41) * 110;
      const p = project(cam, wx, wy, alt);
      if (!p || p.fwd > 4200) continue;
      const base = clamp(p.scale * 150, 8, 210);
      const drift = Math.sin(tick * 0.004 + gx * 1.7 + gy) * 4;
      ctx.fillStyle = sky.night > 0.5 ? 'rgba(70,90,140,0.5)' : 'rgba(255,255,255,0.88)';
      for (const [ox, oy, s] of [[-0.55, 0.12, 0.62], [0, -0.08, 1], [0.55, 0.1, 0.7], [0.18, 0.22, 0.55]]) {
        ctx.beginPath();
        ctx.ellipse(p.x + ox * base + drift, p.y + oy * base * 0.4, base * s, base * s * 0.36, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = sky.night > 0.5 ? 'rgba(40,55,95,0.45)' : 'rgba(190,210,235,0.55)';
      ctx.beginPath();
      ctx.ellipse(p.x + drift, p.y + base * 0.2, base * 0.85, base * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawAsh(ctx, world, cam, tick) {
  for (const z of world.ashZones) {
    for (let i = 0; i < 9; i++) {
      const a = hash2(i, 53, 17) * Math.PI * 2 + tick * 0.0015;
      const d = hash2(i, 59, 17) * z.r * 0.8;
      const p = project(cam, z.x + Math.cos(a) * d, z.y + Math.sin(a) * d, 120 + hash2(i, 61, 17) * 130);
      if (!p) continue;
      ctx.fillStyle = 'rgba(70,62,58,0.4)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(p.scale * 130, 10, 130), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawParcel(ctx, mission, cam) {
  const f = mission.flight;
  if (mission.parcel && mission.parcel.landed) {
    // The delivered crate sitting on the target with a pulsing ring.
    const p = project(cam, mission.parcel.x, mission.parcel.y, mission.parcel.alt + 2);
    if (p) {
      const s = clamp(p.scale * 11, 4, 20);
      ctx.fillStyle = '#c98a3d';
      ctx.fillRect(p.x - s, p.y - s * 1.4, s * 2, s * 1.4);
      ctx.strokeStyle = '#7a4d16';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(p.x - s, p.y - s * 1.4, s * 2, s * 1.4);
      ctx.beginPath();
      ctx.moveTo(p.x - s, p.y - s * 0.7);
      ctx.lineTo(p.x + s, p.y - s * 0.7);
      ctx.moveTo(p.x, p.y - s * 1.4);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.strokeStyle = mission.parcel.quality === 'PERFECT' ? '#7dff8a' : '#ffd166';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, s * 1.9, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  if (mission.parcel && !mission.parcel.landed) {
    const p = project(cam, mission.parcel.x, mission.parcel.y, mission.parcel.alt);
    const g = project(cam, mission.parcel.x, mission.parcel.y, mission.world.terrainH(mission.parcel.x, mission.parcel.y));
    if (g) {
      ctx.strokeStyle = 'rgba(255,90,90,0.95)';
      ctx.lineWidth = 3;
      const s = clamp(g.scale * 16, 5, 22);
      ctx.beginPath();
      ctx.moveTo(g.x - s, g.y - s); ctx.lineTo(g.x + s, g.y + s);
      ctx.moveTo(g.x + s, g.y - s); ctx.lineTo(g.x - s, g.y + s);
      ctx.stroke();
    }
    if (p) {
      const s = clamp(p.scale * 9, 3, 16);
      ctx.fillStyle = '#c98a3d';
      ctx.fillRect(p.x - s, p.y - s, s * 2, s * 2);
      ctx.strokeStyle = '#7a4d16';
      ctx.strokeRect(p.x - s, p.y - s, s * 2, s * 2);
    }
  } else if (mission.phase === 'deliver' && f.carrying && !f.onGround) {
    const impact = predictedImpact(f, mission.world);
    const p = project(cam, impact.x, impact.y, impact.alt + 1);
    // Only show the prediction once it is near the target area; far
    // away it is noise (and a stray MISS label on the cover shot).
    if (p && impact.dist !== null && impact.dist < 130) {
      const q = impact.dist === null ? 'MISS' : dropQuality(impact.dist);
      const col = q === 'PERFECT' ? '#7dff8a' : q === 'GOOD' ? '#a8ff7d' : q === 'CLOSE' ? '#ffd166' : '#ff9a8a';
      ctx.strokeStyle = col;
      ctx.lineWidth = 3.5;
      const s = clamp(p.scale * 18, 6, 26);
      ctx.beginPath();
      ctx.arc(p.x, p.y, s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p.x - s * 1.5, p.y); ctx.lineTo(p.x + s * 1.5, p.y);
      ctx.moveTo(p.x, p.y - s * 1.5); ctx.lineTo(p.x, p.y + s * 1.5);
      ctx.stroke();
      // Live accuracy readout at the predicted impact point.
      const fontPx = clamp(p.scale * 24, 13, 30);
      ctx.font = `900 ${fontPx}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = Math.max(3, fontPx / 8);
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      const label = `IMPACT ${q}`;
      ctx.strokeText(label, p.x, p.y - s - 8);
      ctx.fillStyle = col;
      ctx.fillText(label, p.x, p.y - s - 8);
    }
  }
}

function drawLighthouse(ctx, world, cam, tick) {
  const lh = world.lighthouse;
  const base = project(cam, lh.x, lh.y, world.terrainH(lh.x, lh.y));
  const top = project(cam, lh.x, lh.y, world.terrainH(lh.x, lh.y) + lh.alt);
  if (!base || !top) return;
  ctx.strokeStyle = '#f2f2f2';
  ctx.lineWidth = clamp(base.scale * 7, 2, 9);
  ctx.beginPath();
  ctx.moveTo(base.x, base.y);
  ctx.lineTo(top.x, top.y);
  ctx.stroke();
  ctx.strokeStyle = '#e8453c';
  ctx.beginPath();
  ctx.moveTo(base.x, base.y - (base.y - top.y) * 0.45);
  ctx.lineTo(top.x, top.y + (base.y - top.y) * 0.3);
  ctx.stroke();
  const beamA = tick * 0.02;
  const tip = project(cam, lh.x + Math.cos(beamA) * 700, lh.y + Math.sin(beamA) * 700, world.terrainH(lh.x, lh.y) + lh.alt - 6);
  if (tip) {
    ctx.fillStyle = 'rgba(255,240,170,0.16)';
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(tip.x, tip.y - 14);
    ctx.lineTo(tip.x, tip.y + 14);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath();
  ctx.arc(top.x, top.y, clamp(base.scale * 5, 2, 7), 0, Math.PI * 2);
  ctx.fill();
}

export function drawBiplane(ctx, flight, tick) {
  const cx = VIEW_W / 2;
  const cy = VIEW_H * 0.62 - flight.pitch * 90 + Math.sin(tick * 0.06) * 2.5;
  const roll = flight.bank * 0.82;
  const span = 760; // wingspan on screen: ~59% of frame width
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(roll);

  // Exhaust puffs trailing from the engine.
  for (let i = 0; i < 6; i++) {
    const ph = (tick * 1.4 + i * 26) % 120;
    ctx.fillStyle = flight.hull < 40 ? 'rgba(60,55,52,0.5)' : 'rgba(240,240,240,0.3)';
    ctx.beginPath();
    ctx.arc((i % 2 ? -1 : 1) * (10 + ph * 0.22), 26 + ph * 0.85, 5 + ph * 0.16, 0, Math.PI * 2);
    ctx.fill();
  }

  const wingY = -46;
  const lowerY = 34;
  // Lower wing.
  ctx.fillStyle = '#b8352c';
  ctx.beginPath();
  ctx.moveTo(-span / 2, lowerY + 16);
  ctx.quadraticCurveTo(-span / 4, lowerY - 8, 0, lowerY - 4);
  ctx.quadraticCurveTo(span / 4, lowerY - 8, span / 2, lowerY + 16);
  ctx.lineTo(span / 2 - 14, lowerY + 34);
  ctx.quadraticCurveTo(0, lowerY + 16, -span / 2 + 14, lowerY + 34);
  ctx.closePath();
  ctx.fill();
  // Fuselage tapering toward the nose at centre.
  const body = ctx.createLinearGradient(0, -70, 0, 90);
  body.addColorStop(0, '#e8b23c');
  body.addColorStop(0.5, '#d18a26');
  body.addColorStop(1, '#9a5d16');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-52, 96);
  ctx.quadraticCurveTo(-64, 10, -34, -52);
  ctx.quadraticCurveTo(-16, -76, 0, -78);
  ctx.quadraticCurveTo(16, -76, 34, -52);
  ctx.quadraticCurveTo(64, 10, 52, 96);
  ctx.quadraticCurveTo(0, 112, -52, 96);
  ctx.closePath();
  ctx.fill();
  // Cockpit and pilot.
  ctx.fillStyle = '#4a2f14';
  ctx.beginPath();
  ctx.ellipse(0, 34, 24, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f0c8a0';
  ctx.beginPath();
  ctx.arc(0, 26, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#7a4d16';
  ctx.beginPath();
  ctx.arc(0, 22, 10.5, Math.PI, Math.PI * 2);
  ctx.fill();
  // Struts between the wings.
  ctx.strokeStyle = '#5e3d12';
  ctx.lineWidth = 5;
  for (const sx of [-150, -70, 70, 150]) {
    ctx.beginPath();
    ctx.moveTo(sx, wingY + 10);
    ctx.lineTo(sx * 0.92, lowerY);
    ctx.stroke();
  }
  // Upper wing, the biggest shape on screen.
  const wingGrad = ctx.createLinearGradient(-span / 2, 0, span / 2, 0);
  wingGrad.addColorStop(0, '#8f241e');
  wingGrad.addColorStop(0.5, '#d8452f');
  wingGrad.addColorStop(1, '#8f241e');
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(-span / 2, wingY + 12);
  ctx.quadraticCurveTo(-span / 4, wingY - 26, 0, wingY - 20);
  ctx.quadraticCurveTo(span / 4, wingY - 26, span / 2, wingY + 12);
  ctx.lineTo(span / 2 - 18, wingY + 34);
  ctx.quadraticCurveTo(0, wingY + 12, -span / 2 + 18, wingY + 34);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-span / 2 + 20, wingY + 6);
  ctx.quadraticCurveTo(0, wingY - 16, span / 2 - 20, wingY + 6);
  ctx.stroke();
  // Roundels on the upper wing.
  for (const sx of [-250, 250]) {
    ctx.fillStyle = '#fff3d0';
    ctx.beginPath();
    ctx.arc(sx, wingY + 2, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d8452f';
    ctx.beginPath();
    ctx.arc(sx, wingY + 2, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(sx, wingY + 2, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  // Tailplane and fin, closest to the camera at the bottom.
  ctx.fillStyle = '#b8352c';
  ctx.beginPath();
  ctx.moveTo(-150, 96);
  ctx.quadraticCurveTo(0, 78, 150, 96);
  ctx.lineTo(138, 116);
  ctx.quadraticCurveTo(0, 100, -138, 116);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#d8452f';
  ctx.beginPath();
  ctx.moveTo(-9, 108);
  ctx.quadraticCurveTo(-6, 58, 0, 44);
  ctx.quadraticCurveTo(6, 58, 9, 108);
  ctx.closePath();
  ctx.fill();
  // Mail crate slung under the fuselage, drawn over the fin so its
  // label stays readable.
  if (flight.carrying) {
    ctx.fillStyle = '#c98a3d';
    ctx.fillRect(-32, 54, 64, 36);
    ctx.strokeStyle = '#7a4d16';
    ctx.lineWidth = 3;
    ctx.strokeRect(-32, 54, 64, 36);
    ctx.beginPath();
    ctx.moveTo(-32, 72); ctx.lineTo(32, 72);
    ctx.moveTo(0, 54); ctx.lineTo(0, 90);
    ctx.stroke();
    ctx.fillStyle = '#fff3d0';
    ctx.font = '900 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MAIL', 0, 77);
  }
  // Propeller disc at the nose.
  ctx.fillStyle = 'rgba(230,235,240,0.2)';
  ctx.beginPath();
  ctx.ellipse(0, -72, 58, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(60,50,40,0.55)';
  ctx.lineWidth = 5;
  const pa = tick * 1.9;
  ctx.beginPath();
  ctx.moveTo(Math.cos(pa) * 52, -72 + Math.sin(pa) * 10);
  ctx.lineTo(-Math.cos(pa) * 52, -72 - Math.sin(pa) * 10);
  ctx.stroke();
  ctx.fillStyle = '#5e3d12';
  ctx.beginPath();
  ctx.arc(0, -72, 8, 0, Math.PI * 2);
  ctx.fill();
  // Blinking navigation lights on the wingtips.
  const blink = Math.sin(tick * 0.22) > 0;
  ctx.fillStyle = blink ? '#ff4d4d' : '#7a2020';
  ctx.beginPath(); ctx.arc(-span / 2 + 8, wingY + 16, 7, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = blink ? '#4dff7a' : '#207a3a';
  ctx.beginPath(); ctx.arc(span / 2 - 8, wingY + 16, 7, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function panel(ctx, x, y, w, h) {
  ctx.fillStyle = 'rgba(8,14,28,0.78)';
  ctx.strokeStyle = 'rgba(255,209,102,0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 12);
  ctx.fill();
  ctx.stroke();
}

function bigText(ctx, text, x, y, size, color, align) {
  ctx.font = `900 ${size}px system-ui, sans-serif`;
  ctx.textAlign = align || 'left';
  ctx.lineWidth = Math.max(3, size / 9);
  ctx.strokeStyle = 'rgba(0,0,0,0.65)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function drawHUD(ctx, mission, tick) {
  const f = mission.flight;
  const world = mission.world;
  const obj = objectiveFor(mission);
  const altFt = Math.round(f.alt * 3.281);
  const aglFt = Math.round(Math.max(0, f.alt - world.terrainH(f.x, f.y)) * 3.281);
  const spdKt = Math.round(f.speed * 1.944);
  const hdg = ((Math.round((f.heading * 180) / Math.PI) % 360) + 360) % 360;
  const vsFpm = Math.round(f.vspeed * 196.85);

  // Objective banner across the top.
  panel(ctx, 250, 12, 780, 64);
  bigText(ctx, `ROUTE ${world.route.id} · ${world.route.name.toUpperCase()}`, VIEW_W / 2, 40, 24, '#ffd166', 'center');
  bigText(ctx, `${obj.label} — ${Math.round(obj.dist)} m`, VIEW_W / 2, 68, 21, '#ffffff', 'center');

  // Score, top right.
  panel(ctx, 1052, 12, 216, 64);
  bigText(ctx, 'SCORE', 1160, 36, 16, '#ffd166', 'center');
  bigText(ctx, String(mission.score), 1160, 68, 30, '#ffffff', 'center');

  // Compass strip under the banner.
  panel(ctx, 440, 84, 400, 34);
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let d = -60; d <= 60; d += 15) {
    const deg = (((hdg + d) % 360) + 360) % 360;
    const x = VIEW_W / 2 + d * 3.1;
    ctx.fillStyle = d === 0 ? '#ffd166' : '#cfe4ff';
    const label = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg);
    ctx.fillText(label, x, 108);
  }
  const targetBearing = ((Math.round((Math.atan2(obj.y - f.y, obj.x - f.x) * 180) / Math.PI) % 360) + 360) % 360;
  const relT = ((targetBearing - hdg + 540) % 360) - 180;
  if (Math.abs(relT) <= 60) {
    ctx.fillStyle = '#7dff8a';
    ctx.beginPath();
    const x = VIEW_W / 2 + relT * 3.1;
    ctx.moveTo(x, 88); ctx.lineTo(x - 7, 78); ctx.lineTo(x + 7, 78);
    ctx.closePath();
    ctx.fill();
  }
  bigText(ctx, `${String(hdg).padStart(3, '0')}°`, VIEW_W / 2, 142, 22, '#ffd166', 'center');

  // Left gauges: altitude and vertical speed.
  panel(ctx, 14, 300, 196, 210);
  bigText(ctx, 'ALT', 30, 332, 17, '#ffd166');
  bigText(ctx, `${altFt}`, 30, 376, 42, '#ffffff');
  bigText(ctx, `AGL ${aglFt} ft`, 30, 408, 20, '#cfe4ff');
  bigText(ctx, 'V/S', 30, 440, 17, '#ffd166');
  bigText(ctx, `${vsFpm > 0 ? '+' : ''}${vsFpm}`, 30, 478, 34, vsFpm < -600 ? '#ff7a6e' : '#ffffff');
  bigText(ctx, 'ft/min', 130, 478, 16, '#cfe4ff');

  // Right gauges: speed and throttle.
  panel(ctx, 1070, 300, 196, 210);
  bigText(ctx, 'SPEED', 1086, 332, 17, '#ffd166');
  bigText(ctx, `${spdKt}`, 1086, 376, 42, f.stalled ? '#ff7a6e' : '#ffffff');
  bigText(ctx, 'knots', 1180, 376, 17, '#cfe4ff');
  bigText(ctx, 'THROTTLE', 1086, 414, 17, '#ffd166');
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  ctx.fillRect(1086, 424, 164, 16);
  ctx.fillStyle = f.boost ? '#ff9a3d' : '#7dff8a';
  ctx.fillRect(1086, 424, 164 * f.throttle, 16);
  bigText(ctx, f.boost ? 'BOOST' : `${Math.round(f.throttle * 100)}%`, 1086, 470, 20, '#ffffff');

  // Bottom-left: fuel and hull.
  panel(ctx, 14, 640, 300, 140);
  bigText(ctx, 'FUEL', 30, 672, 17, '#ffd166');
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  ctx.fillRect(30, 680, 268, 18);
  ctx.fillStyle = f.fuel < 20 ? '#ff5a5a' : '#ffd166';
  ctx.fillRect(30, 680, 268 * clamp(f.fuel / 100, 0, 1), 18);
  bigText(ctx, 'HULL', 30, 726, 17, '#ffd166');
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  ctx.fillRect(30, 734, 268, 18);
  ctx.fillStyle = f.hull < 35 ? '#ff5a5a' : '#7dff8a';
  ctx.fillRect(30, 734, 268 * clamp(f.hull / 100, 0, 1), 18);
  bigText(ctx, `${Math.round(f.hull)}%`, 250, 726, 18, '#ffffff');

  // Combo and cargo readouts.
  if (mission.combo > 0) bigText(ctx, `COMBO x${(1 + mission.combo * 0.25).toFixed(2)}`, VIEW_W / 2, 178, 24, '#7dff8a', 'center');
  if (f.carrying) bigText(ctx, `MAIL ABOARD ${mission.world.route.cargoKg} kg — SPACE TO DROP`, VIEW_W / 2, 206, 20, '#ffd166', 'center');
  if (f.thermal > 1.5) bigText(ctx, `THERMAL LIFT +${f.thermal.toFixed(1)} m/s`, VIEW_W / 2, 232, 20, '#a0f0ff', 'center');

  // Centre warning and message stack.
  if (f.stalled && !f.onGround) {
    if (Math.sin(tick * 0.35) > -0.2) bigText(ctx, f.spinning ? 'SPIN! DIVE!' : 'STALL!', VIEW_W / 2, 300, 52, '#ff5a5a', 'center');
  }
  const recent = mission.messages.slice(-3);
  recent.forEach((m, i) => {
    const age = tick - m.tick;
    if (age > 300) return;
    const color = m.kind === 'warn' || m.kind === 'bad' ? '#ff9a8a' : m.kind === 'good' ? '#7dff8a' : '#ffffff';
    bigText(ctx, m.text, VIEW_W / 2, 352 + i * 36, 27, color, 'center');
  });

  drawMinimap(ctx, mission);
}

function drawMinimap(ctx, mission) {
  const world = mission.world;
  const f = mission.flight;
  const cx = 1150;
  const cy = 668;
  const R = 96;
  const range = 5200;
  ctx.fillStyle = 'rgba(8,20,44,0.85)';
  ctx.strokeStyle = 'rgba(255,209,102,0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  const map = (wx, wy) => {
    let mx = cx + ((wx - f.x) / range) * R;
    let my = cy - ((wy - f.y) / range) * R;
    const d = dist2d(mx, my, cx, cy);
    if (d > R - 8) {
      mx = cx + ((mx - cx) / d) * (R - 8);
      my = cy + ((my - cy) / d) * (R - 8);
    }
    return [mx, my];
  };
  for (const isl of world.islands) {
    const [mx, my] = map(isl.x, isl.y);
    ctx.fillStyle = isl.kind === 'volcano' ? '#ff7a1e' : '#3f9e57';
    ctx.beginPath();
    ctx.arc(mx, my, clamp((isl.r / range) * R, 2, 16), 0, Math.PI * 2);
    ctx.fill();
  }
  const marks = [
    [world.ring.x, world.ring.y, '#ffd166', 'R'],
    [world.dropZone.x, world.dropZone.y, '#ff5a5a', 'D'],
    [world.destRunway.x, world.destRunway.y, '#7dff8a', 'L'],
  ];
  ctx.font = '900 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const [wx, wy, color, label] of marks) {
    const [mx, my] = map(wx, wy);
    ctx.fillStyle = color;
    ctx.fillText(label, mx, my + 4);
  }
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-f.heading + Math.PI / 2);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -11); ctx.lineTo(7, 8); ctx.lineTo(-7, 8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  bigText(ctx, 'MAP', cx, cy - R - 8, 15, '#ffd166', 'center');
}

export function renderWorld(ctx, mission, tick) {
  const world = mission.world;
  const f = mission.flight;
  const cam = makeCamera(f);
  ctx.save();
  // Roll the whole world against the bank so turns read instantly.
  ctx.translate(VIEW_W / 2, VIEW_H / 2);
  ctx.rotate(-f.bank * 0.38);
  ctx.translate(-VIEW_W / 2, -VIEW_H / 2);
  drawSky(ctx, world, cam, tick);
  const sorted = [...world.islands].sort((a, b) => dist2d(b.x, b.y, cam.x, cam.y) - dist2d(a.x, a.y, cam.x, cam.y));
  for (const isl of sorted) drawIsland(ctx, world, cam, isl, tick);
  // Ground shadow under the plane: height reads instantly.
  if (!f.onGround) {
    const sh = project(cam, f.x, f.y, world.terrainH(f.x, f.y) + 0.6);
    if (sh) {
      const agl = Math.max(2, f.alt - world.terrainH(f.x, f.y));
      const s = clamp(sh.scale * 26, 4, 60) * clamp(1 - agl / 500, 0.35, 1);
      ctx.fillStyle = 'rgba(10,16,30,0.4)';
      ctx.beginPath();
      ctx.ellipse(sh.x, sh.y, s, s * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  drawClouds(ctx, world, cam, tick);
  drawRunway(ctx, world, cam, world.homeRunway, tick, false);
  drawRunway(ctx, world, cam, world.destRunway, tick, true);
  drawLighthouse(ctx, world, cam, tick);
  drawThermals(ctx, world, cam, tick);
  if (mission.phase === 'pickup' || mission.phase === 'takeoff') {
    drawBeacon(ctx, cam, world.ring.x, world.ring.y, world.ring.alt, '#ffd166', tick, 'COLLECT');
  }
  if (mission.phase === 'deliver' || mission.phase === 'land') drawDropZone(ctx, world, cam, tick);
  if (mission.phase === 'land') {
    drawBeacon(ctx, cam, world.destRunway.x, world.destRunway.y, world.destRunway.alt + 90, '#7dff8a', tick, 'LAND');
  }
  drawParcel(ctx, mission, cam);
  drawAsh(ctx, world, cam, tick);
  ctx.restore();
  drawBiplane(ctx, f, tick);
}

export function renderPlay(ctx, mission, tick) {
  renderWorld(ctx, mission, tick);
  drawHUD(ctx, mission, tick);
}

export function renderTitle(ctx, demoMission, ui, tick) {
  renderWorld(ctx, demoMission, tick);
  ctx.fillStyle = 'rgba(5,10,26,0.55)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  bigText(ctx, 'EMBER COURIER', VIEW_W / 2, 108, 84, '#ffd166', 'center');
  bigText(ctx, 'VOLCANIC MAIL RUN', VIEW_W / 2, 150, 32, '#ff9a3d', 'center');
  bigText(ctx, 'Stall, spin, thermals, parcel drops and graded landings over lava islands', VIEW_W / 2, 184, 20, '#ffffff', 'center');
  // Route cards.
  const routes = ui.routes;
  routes.forEach((r, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = 90 + col * 282;
    const y = 220 + row * 168;
    const selected = ui.selectedRoute === i;
    ctx.fillStyle = selected ? 'rgba(255,160,60,0.92)' : 'rgba(10,18,38,0.85)';
    ctx.strokeStyle = selected ? '#ffffff' : 'rgba(255,209,102,0.5)';
    ctx.lineWidth = selected ? 4 : 2;
    ctx.beginPath();
    ctx.roundRect(x, y, 262, 148, 14);
    ctx.fill();
    ctx.stroke();
    const ink = selected ? '#2a1503' : '#ffffff';
    const sub = selected ? '#5e3d12' : '#ffd166';
    bigText(ctx, `${r.id}. ${r.name.toUpperCase()}`, x + 16, y + 38, 21, ink);
    bigText(ctx, `${r.sky.toUpperCase()} · ${r.cargoKg} kg mail`, x + 16, y + 66, 16, sub);
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    wrapText(ctx, r.blurb, x + 16, y + 90, 232, 17);
    const best = ui.best[r.id];
    bigText(ctx, best ? `BEST ${best}` : 'NOT FLOWN', x + 16, y + 136, 15, sub);
  });
  bigText(ctx, `DIFFICULTY: ${ui.difficulty.name.toUpperCase()} x${ui.difficulty.mult.toFixed(1)}  (keys 1/2/3)`, VIEW_W / 2, 592, 22, '#7dff8a', 'center');
  bigText(ctx, 'ARROWS choose route · ENTER briefing · H hangar', VIEW_W / 2, 630, 20, '#ffffff', 'center');
  bigText(ctx, 'Fly: WASD/arrows or mouse · SHIFT throttle · SPACE drop · F boost', VIEW_W / 2, 660, 18, '#cfe4ff', 'center');
  bigText(ctx, `COINS ${ui.coins} · BEST TOTAL ${ui.bestTotal}`, VIEW_W / 2, 700, 19, '#ffd166', 'center');
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(' ');
  let line = '';
  let yy = y;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, yy);
      line = w;
      yy += lineHeight;
    } else line = test;
  }
  if (line) ctx.fillText(line, x, yy);
}

export function renderBriefing(ctx, mission, ui, tick) {
  renderWorld(ctx, mission, tick);
  ctx.fillStyle = 'rgba(5,10,26,0.62)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const r = mission.world.route;
  panel(ctx, 290, 120, 700, 520);
  bigText(ctx, `ROUTE ${r.id} · ${r.name.toUpperCase()}`, VIEW_W / 2, 190, 40, '#ffd166', 'center');
  bigText(ctx, r.blurb, VIEW_W / 2, 228, 19, '#ffffff', 'center');
  const rows = [
    ['CARGO', `${r.cargoKg} kg — heavier mail raises stall speed`],
    ['WIND', `${r.wind} m/s ${r.ash ? 'with volcanic ash zones' : 'steady'}`],
    ['MISSION', '1 Collect at the gold ring  2 Drop on target  3 Land lit runway'],
    ['PAR', `${r.parTime} s · ${r.parScore} pts for a top grade`],
    ['DIFFICULTY', `${ui.difficulty.name} — score x${ui.difficulty.mult.toFixed(1)}`],
  ];
  rows.forEach(([k, v], i) => {
    bigText(ctx, k, 340, 292 + i * 52, 19, '#ffd166');
    bigText(ctx, v, 500, 292 + i * 52, 19, '#ffffff');
  });
  bigText(ctx, 'ENTER — TAKE OFF', VIEW_W / 2, 580, 30, '#7dff8a', 'center');
  bigText(ctx, 'ESC — back to routes', VIEW_W / 2, 614, 17, '#cfe4ff', 'center');
}

export function renderResults(ctx, mission, ui, tick) {
  renderWorld(ctx, mission, tick);
  ctx.fillStyle = 'rgba(5,10,26,0.6)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  panel(ctx, 240, 70, 800, 660);
  const failed = !!mission.failed;
  bigText(ctx, failed ? 'ROUTE FAILED' : 'MAIL DELIVERED', VIEW_W / 2, 140, 44, failed ? '#ff9a8a' : '#7dff8a', 'center');
  if (mission.failed) bigText(ctx, mission.failed, VIEW_W / 2, 176, 20, '#ffffff', 'center');
  bigText(ctx, mission.grade || 'D', 420, 360, 190, mission.grade === 'S' ? '#ffd166' : '#ffffff', 'center');
  bigText(ctx, 'GRADE', 420, 400, 20, '#ffd166', 'center');
  let stars = '';
  for (let i = 0; i < 3; i++) stars += i < mission.stars ? '★' : '☆';
  bigText(ctx, stars, 420, 452, 44, '#ffd166', 'center');
  const p = mission.parts;
  const rows = [
    ['COLLECT', p.pickup],
    ['DROP', p.drop],
    ['LANDING', p.landing],
    ['TIME BONUS', p.time],
    ['FUEL BONUS', p.fuel],
    ['NEAR MISSES', p.nearMiss],
  ];
  rows.forEach(([k, v], i) => {
    bigText(ctx, k, 560, 250 + i * 42, 20, '#cfe4ff');
    bigText(ctx, String(v), 980, 250 + i * 42, 22, '#ffffff', 'right');
  });
  if (mission.dropQuality) {
    bigText(ctx, `DROP: ${mission.dropQuality} (${Math.round(mission.dropDist)} m)`, 560, 512, 19, '#ffd166');
  }
  if (mission.landing) {
    bigText(ctx, `TOUCHDOWN ${mission.landing.grade} · ${Math.abs(mission.landing.vspeed).toFixed(1)} m/s sink`, 560, 542, 19, '#ffd166');
  }
  bigText(ctx, `TOTAL ${mission.score}`, VIEW_W / 2, 610, 40, '#ffffff', 'center');
  bigText(ctx, `+${mission.coins} COINS · BEST ${ui.best[mission.world.route.id] || mission.score}`, VIEW_W / 2, 648, 20, '#ffd166', 'center');
  bigText(ctx, 'ENTER — routes · R — fly again', VIEW_W / 2, 692, 19, '#7dff8a', 'center');
}

export function renderHangar(ctx, ui, tick) {
  ctx.fillStyle = '#0a1226';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  bigText(ctx, 'HANGAR', VIEW_W / 2, 92, 56, '#ffd166', 'center');
  bigText(ctx, `COINS ${ui.coins}`, VIEW_W / 2, 132, 24, '#ffffff', 'center');
  ui.tracks.forEach((t, i) => {
    const y = 180 + i * 130;
    const selected = ui.hangarSel === i;
    panel(ctx, 240, y, 800, 110);
    if (selected) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(240, y, 800, 110, 12);
      ctx.stroke();
    }
    bigText(ctx, t.name.toUpperCase(), 270, y + 44, 26, '#ffffff');
    bigText(ctx, t.blurb, 270, y + 76, 17, '#cfe4ff');
    let pips = '';
    for (let l = 0; l < 3; l++) pips += l < t.level ? '●' : '○';
    bigText(ctx, pips, 700, y + 52, 30, '#ffd166', 'center');
    bigText(ctx, t.level >= 3 ? 'MAX' : `${t.cost} coins`, 950, y + 52, 22, t.level >= 3 ? '#7dff8a' : '#ffffff', 'center');
  });
  bigText(ctx, `DIFFICULTY ${ui.difficulty.name.toUpperCase()} x${ui.difficulty.mult.toFixed(1)} (1/2/3)`, VIEW_W / 2, 610, 22, '#7dff8a', 'center');
  bigText(ctx, 'UP/DOWN choose · ENTER buy · ESC back', VIEW_W / 2, 648, 19, '#ffffff', 'center');
  bigText(ctx, `ACHIEVEMENTS ${ui.achievements.length}/${ui.achievementTotal}`, VIEW_W / 2, 686, 18, '#ffd166', 'center');
}

export function renderPause(ctx, mission, tick) {
  renderPlay(ctx, mission, tick);
  ctx.fillStyle = 'rgba(5,10,26,0.55)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  bigText(ctx, 'PAUSED', VIEW_W / 2, 360, 64, '#ffd166', 'center');
  bigText(ctx, 'P or ESC — resume · R — restart route · Q — quit to routes', VIEW_W / 2, 410, 20, '#ffffff', 'center');
}
