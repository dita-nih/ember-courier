// Autopilot for Ember Courier: flies the real flight model toward the
// current objective. It powers the title-screen demo, the staged
// screenshots and the end-to-end mission test. Terrain-aware altitude,
// predicted-impact drop steering, a glide-slope final approach with a
// vspeed-controlled flare, and a showboat volcano skim that strings
// near-miss combos together for the cover shot.

import { clamp, wrapAngle, dist2d } from './rng.js';
import { predictedImpact, stallSpeed } from './physics.js';

function steerTo(state, tx, ty) {
  const want = Math.atan2(ty - state.y, tx - state.x);
  return wrapAngle(want - state.heading);
}

// Highest terrain the plane will meet soon: samples ahead along the
// nose and toward the target, so a volcano on the leg is climbed over,
// never flown into.
function terrainClearance(f, world, tx, ty) {
  let hi = world.terrainH(f.x, f.y);
  const hx = Math.cos(f.heading);
  const hy = Math.sin(f.heading);
  for (const d of [140, 280, 440, 620]) {
    hi = Math.max(hi, world.terrainH(f.x + hx * d, f.y + hy * d));
  }
  const dx = tx - f.x;
  const dy = ty - f.y;
  const len = Math.hypot(dx, dy) || 1;
  for (const d of [200, 420]) {
    if (d < len) hi = Math.max(hi, world.terrainH(f.x + (dx / len) * d, f.y + (dy / len) * d));
  }
  return hi;
}

export function autopilotInput(mission) {
  const f = mission.flight;
  const world = mission.world;
  const input = { pitch: 0, bank: 0, throttleDelta: 0, throttleSet: null, boost: false, drop: false };
  if (mission.finished || f.crashed) return input;

  const vs = stallSpeed(f, mission.upg);
  let targetSpeed = 42;
  let targetAlt = 170;
  let tx = world.ring.x;
  let ty = world.ring.y;
  let bankLimit = 0.8;
  let finalApproach = false;
  let desiredHeading = null;

  if (mission.phase === 'takeoff') {
    input.throttleSet = 1;
    input.pitch = f.speed > vs * 1.12 ? 0.55 : 0;
    return input;
  }

  if (mission.phase === 'pickup') {
    // Thread the ring centre on the home->ring line: fly to a gate
    // 380 m short of the ring, then ride the centreline through it so
    // the capture sphere is crossed through its middle, not grazed.
    const legDir = Math.atan2(world.ring.y - world.home.y, world.ring.x - world.home.x);
    const lx = Math.cos(legDir);
    const ly = Math.sin(legDir);
    const gateX = world.ring.x - lx * 380;
    const gateY = world.ring.y - ly * 380;
    const dGate = dist2d(f.x, f.y, gateX, gateY);
    const dRing = dist2d(f.x, f.y, world.ring.x, world.ring.y);
    targetAlt = world.ring.alt;
    targetSpeed = dRing < 800 ? 30 : 42;
    bankLimit = 0.85;
    if (dGate > 130 && dRing > 420) {
      tx = gateX; ty = gateY;
    } else {
      const cross = -(f.x - world.ring.x) * ly + (f.y - world.ring.y) * lx;
      const intercept = clamp(Math.atan2(cross, Math.max(160, dRing * 0.5)), -0.45, 0.45);
      desiredHeading = legDir - intercept;
      tx = world.ring.x + lx * 160;
      ty = world.ring.y + ly * 160;
    }
  } else if (mission.phase === 'deliver') {
    tx = world.dropZone.x; ty = world.dropZone.y;
    targetAlt = world.terrainH(tx, ty) + 84;
    targetSpeed = 34;
    const impact = predictedImpact(f, world);
    const impactDist = dist2d(impact.x, impact.y, tx, ty);
    const toTarget = dist2d(f.x, f.y, tx, ty);
    if (f.carrying && toTarget < 950 && (impactDist < 9 || (impactDist < 20 && toTarget < 120))) {
      input.drop = true;
    }
    // Aim the release point: steer so the predicted impact walks to target.
    if (f.carrying) {
      tx = tx - (impact.x - f.x) * 0.92;
      ty = ty - (impact.y - f.y) * 0.92;
    }
  } else if (mission.phase === 'land') {
    const rw = world.destRunway;
    // Land in whichever runway direction the plane is already closest
    // to; the choice is locked for the whole approach.
    if (mission.landDir === undefined || mission.landDir === null) {
      const diff = Math.abs(wrapAngle(rw.heading - f.heading));
      mission.landDir = diff <= Math.PI / 2 ? rw.heading : wrapAngle(rw.heading + Math.PI);
    }
    const dir = mission.landDir;
    const hx = Math.cos(dir);
    const hy = Math.sin(dir);
    // Touchdown aim point, a little before the runway centre.
    const tdx = rw.x - hx * 70;
    const tdy = rw.y - hy * 70;
    const approachDist = 900;
    const ax = rw.x - hx * approachDist;
    const ay = rw.y - hy * approachDist;
    const distToApproach = dist2d(f.x, f.y, ax, ay);
    const distToRunway = dist2d(f.x, f.y, rw.x, rw.y);
    const along = (tdx - f.x) * hx + (tdy - f.y) * hy; // metres to touchdown along track
    const across = -(f.x - rw.x) * hy + (f.y - rw.y) * hx; // lateral offset from centreline
    const agl = f.alt - world.terrainH(f.x, f.y);
    const headingDiff = Math.abs(wrapAngle(dir - f.heading));
    // Go-around: past the touchdown point still high means climb out
    // and re-intercept instead of floating down the far end.
    if (along < -60 && agl > 5) mission.goAround = true;
    if (mission.goAround && distToApproach < 230) mission.goAround = false;
    // Latch final mode once established: crossing the touchdown point
    // must not drop the plane back into intercept mode mid-flare.
    if (!mission.goAround
      && (distToApproach < 230 || (along > 0 && along < 980 && Math.abs(across) < 190 && headingDiff < 0.55))) {
      mission.onFinal = true;
    }
    if (mission.goAround) mission.onFinal = false;
    const onFinal = mission.onFinal && !mission.goAround;
    if (!onFinal) {
      // Intercept the final-approach fix first, wings fairly level.
      tx = ax; ty = ay;
      targetAlt = rw.alt + 68;
      targetSpeed = 30;
      bankLimit = 0.55;
    } else {
      // Centreline guidance: steer a heading that closes the lateral
      // offset smoothly, ride the glide slope, then flare on vspeed.
      finalApproach = true;
      const intercept = clamp(Math.atan2(across, Math.max(90, along * 0.4)), -0.5, 0.5);
      const desiredHeading = dir - intercept;
      input.bank = clamp(wrapAngle(desiredHeading - f.heading) * 1.8, -0.38, 0.38);
      if (f.speed < vs * 1.12) input.bank *= 0.4;
      tx = tdx; ty = tdy;
      targetAlt = rw.alt + clamp(along * 0.075, 0.8, 68);
      targetSpeed = agl < 18 ? 23 : along < 900 ? 24 : 27;
      bankLimit = 0.38;
      // Feedforward the slope's own descent rate so the plane rides the
      // glide slope instead of lagging above it into a go-around.
      const slopeVs = clamp((targetAlt - f.alt) * 0.35 - f.speed * 0.075, -4.6, 2.5);
      const flare = along < 140 && agl < 10;
      const desiredVs = flare ? -0.75 : slopeVs;
      if (flare) input.throttleSet = 0.08;
      const pitchFF = Math.asin(clamp((desiredVs + 1.1) / Math.max(12, f.speed), -0.3, 0.3)) / 0.32;
      input.pitch = clamp(pitchFF + (desiredVs - f.vspeed) * 0.055, -0.5, 0.55);
    }
  }

  // Terrain avoidance everywhere except the last stretch of final.
  if (!finalApproach) {
    targetAlt = Math.max(targetAlt, terrainClearance(f, world, tx, ty) + 52);
  } else {
    const rw = world.destRunway;
    if (dist2d(f.x, f.y, rw.x, rw.y) > 500) {
      targetAlt = Math.max(targetAlt, terrainClearance(f, world, tx, ty) + 26);
    }
  }

  // Heading control through bank, with a stall guard that unloads the
  // wing. On final the centreline guidance above already set the bank.
  if (!finalApproach) {
    const headingErr = desiredHeading !== null
      ? wrapAngle(desiredHeading - f.heading)
      : steerTo(f, tx, ty);
    const gain = mission.phase === 'pickup' ? 1.9 : 1.3;
    let bank = clamp(headingErr * gain, -bankLimit, bankLimit);
    if (f.speed < vs * 1.12) bank *= 0.35;
    input.bank = bank;
  }

  // Altitude control through pitch, with a feedforward term so level
  // flight holds altitude instead of sinking a few metres low.
  if (input.pitch === 0) {
    const altErr = targetAlt - f.alt;
    const desiredVs = clamp(altErr * 0.2, -9.5, 6.5);
    const pitchFF = Math.asin(clamp((desiredVs + 1.1) / Math.max(14, f.speed), -0.32, 0.32)) / 0.32;
    let pitch = clamp(pitchFF + (desiredVs - f.vspeed) * 0.055, -0.72, 0.72);
    if (f.speed < vs * 1.15) pitch = Math.min(pitch, -0.35);
    if (f.spinning) pitch = -0.8;
    input.pitch = pitch;
  }

  // Throttle holds the target speed. On final, cut power hard when
  // fast: gravity feeds speed on the slope, so gentle throttle
  // control never slows the plane to touchdown speed.
  if (input.throttleSet === null) {
    const err = targetSpeed - f.speed;
    input.throttleSet = finalApproach
      ? clamp(0.32 + err * 0.075, 0.02, 1)
      : clamp(0.5 + err * 0.055, 0.06, 1);
    if (f.speed < vs * 1.2) input.throttleSet = 1;
  }
  return input;
}

// Showboat skim: after the pickup, dive to the volcano slope and fly a
// fast terrain-following chord past the crater, banking back toward the
// drop beacon. Real flight model, real near-miss scoring — it is the
// cover-shot flight plan, and the demo flies it too.
export function showboatInput(mission) {
  const f = mission.flight;
  const world = mission.world;
  const input = { pitch: 0, bank: 0, throttleDelta: 0, throttleSet: null, boost: false, drop: false };
  if (mission.finished || f.crashed) return input;
  const v = world.volcano;
  const u = { x: world.drop.x - world.pickup.x, y: world.drop.y - world.pickup.y };
  const ul = Math.hypot(u.x, u.y) || 1;
  u.x /= ul; u.y /= ul;
  const perp = { x: -u.y, y: u.x };
  const side = Math.sign((v.x - world.pickup.x) * perp.x + (v.y - world.pickup.y) * perp.y) || 1;
  // Curved chord past the crater: entry wide, closest pass ~250 m from
  // the axis, exit tighter — the bends keep the plane banked with the
  // volcano and the drop beacon in frame.
  const wp = (along, off) => ({
    x: v.x + u.x * along + perp.x * side * off,
    y: v.y + u.y * along + perp.y * side * off,
  });
  const waypoints = [wp(-780, 430), wp(-450, 260), wp(120, 190), wp(720, 300)];
  const distV = dist2d(f.x, f.y, v.x, v.y);
  const vs = stallSpeed(f, mission.upg);
  const agl = f.alt - world.terrainH(f.x, f.y);

  if (mission.showboatWp === undefined) mission.showboatWp = 0;
  if (mission.showboatWp >= waypoints.length) {
    mission.showboatDone = true;
    return autopilotInput(mission);
  }
  const target = waypoints[mission.showboatWp];
  if (dist2d(f.x, f.y, target.x, target.y) < 130) mission.showboatWp++;

  // Terrain following: aim at the slope 90 m ahead and feedforward the
  // slope's climb rate, holding ~12 m AGL on the pass so the near-miss
  // detector keeps firing; stay higher on the run-in.
  const hx = Math.cos(f.heading);
  const hy = Math.sin(f.heading);
  const tHere = world.terrainH(f.x, f.y);
  const tAhead = world.terrainH(f.x + hx * 90, f.y + hy * 90);
  const tFar = world.terrainH(f.x + hx * 210, f.y + hy * 210);
  const nearSlope = distV < 1500;
  const targetAlt = tAhead + (nearSlope ? 12 : 42);
  const slopeFF = ((tFar - tHere) / 210) * f.speed * 0.6;

  const headingErr = steerTo(f, target.x, target.y);
  let bank = clamp(headingErr * 1.35, -0.72, 0.72);
  if (f.speed < vs * 1.15) bank *= 0.4;
  input.bank = bank;

  const desiredVs = clamp((targetAlt - f.alt) * 0.5 + slopeFF, -11, 11);
  const pitchFF = Math.asin(clamp((desiredVs + 1.1) / Math.max(14, f.speed), -0.32, 0.32)) / 0.32;
  let pitch = clamp(pitchFF + (desiredVs - f.vspeed) * 0.06, -0.72, 0.72);
  if (agl < 7) pitch = Math.max(pitch, 0.55); // never kiss the slope
  if (f.speed < vs * 1.15) pitch = Math.min(pitch, -0.3);
  input.pitch = pitch;

  const targetSpeed = 40;
  input.throttleSet = clamp(0.55 + (targetSpeed - f.speed) * 0.06, 0.1, 1);
  input.boost = f.speed < 38 && agl > 9;
  return input;
}

export function runAutopilot(mission, stepMission, maxSteps, stopWhen) {
  for (let i = 0; i < maxSteps; i++) {
    stepMission(mission, autopilotInput(mission));
    if (stopWhen && stopWhen(mission)) return i + 1;
    if (mission.finished) return i + 1;
  }
  return maxSteps;
}

export function runShowboat(mission, stepMission, maxSteps, stopWhen) {
  for (let i = 0; i < maxSteps; i++) {
    stepMission(mission, showboatInput(mission));
    if (stopWhen && stopWhen(mission)) return i + 1;
    if (mission.finished) return i + 1;
  }
  return maxSteps;
}
