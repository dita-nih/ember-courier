// Mission flow and scoring for Ember Courier: collect the parcel at the
// beacon ring, drop it on the target, then land at the destination runway.
// Combo multipliers, grades, coins, achievements and the hangar economy.

import { clamp, dist2d } from './rng.js';
import { createFlight, stepFlight, dropParcel, stepParcel, gradeFromQuality, DT } from './physics.js';

export const ACHIEVEMENTS = [
  { id: 'first-flight', name: 'First Flight', desc: 'Complete any route' },
  { id: 'perfect-drop', name: 'Bullseye', desc: 'Land a PERFECT parcel drop' },
  { id: 's-landing', name: 'Silk Touchdown', desc: 'Earn an S landing grade' },
  { id: 'spin-save', name: 'Spin Doctor', desc: 'Recover from a spin' },
  { id: 'thermal-rider', name: 'Thermal Rider', desc: 'Climb 60 m in one thermal' },
  { id: 'ash-runner', name: 'Ash Runner', desc: 'Finish an ash route' },
  { id: 'night-owl', name: 'Night Owl', desc: 'Finish a night route' },
  { id: 'full-house', name: 'Full House', desc: 'Finish all 8 routes' },
];

export function createMission(world, upg, difficulty) {
  return {
    world, upg, difficulty,
    flight: createFlight(world, upg, difficulty),
    phase: 'takeoff', // takeoff -> pickup -> deliver -> land -> done
    parcel: null,
    score: 0,
    combo: 0,
    parts: { pickup: 0, drop: 0, landing: 0, time: 0, fuel: 0, nearMiss: 0 },
    ringDist: null,
    dropDist: null,
    dropQuality: null,
    landing: null,
    grade: null,
    stars: 0,
    coins: 0,
    finished: false,
    failed: null,
    messages: [],
    thermalClimb: 0,
    achievements: [],
    time: 0,
  };
}

function addMessage(mission, text, kind) {
  mission.messages.push({ text, kind: kind || 'info', tick: mission.flight.tick });
  if (mission.messages.length > 6) mission.messages.shift();
}

function award(mission, part, base) {
  const mult = mission.difficulty.mult * (1 + 0.25 * mission.combo);
  const pts = Math.round(base * mult);
  mission.parts[part] += pts;
  mission.score += pts;
  return pts;
}

export function stepMission(mission, input) {
  const f = mission.flight;
  const world = mission.world;
  if (mission.finished) return mission;
  mission.time += DT;

  if (input.drop && mission.phase === 'deliver' && f.carrying && !f.onGround) {
    mission.parcel = dropParcel(f);
    addMessage(mission, 'PARCEL AWAY', 'info');
  }

  stepFlight(f, input, world, mission.upg, mission.difficulty);

  for (const ev of f.events) {
    if (ev.type === 'takeoff') {
      mission.phase = 'pickup';
      addMessage(mission, 'AIRBORNE — COLLECT THE PARCEL', 'info');
    } else if (ev.type === 'stall') {
      addMessage(mission, 'STALL — NOSE DOWN', 'warn');
    } else if (ev.type === 'spin') {
      addMessage(mission, 'SPIN — DIVE TO RECOVER', 'warn');
    } else if (ev.type === 'spin-recovery') {
      addMessage(mission, 'SPIN RECOVERED', 'good');
      unlock(mission, 'spin-save');
    } else if (ev.type === 'near-miss') {
      mission.combo = Math.min(6, mission.combo + 1);
      const pts = award(mission, 'nearMiss', 150);
      addMessage(mission, `NEAR MISS +${pts}`, 'good');
    } else if (ev.type === 'ash-damage') {
      mission.combo = 0;
      addMessage(mission, 'ASH DAMAGE — HULL FALLING', 'warn');
    } else if (ev.type === 'crash') {
      mission.finished = true;
      mission.failed = ev.reason;
      mission.grade = 'F';
      addMessage(mission, 'CRASHED', 'bad');
    } else if (ev.type === 'landed') {
      mission.landing = ev;
      finishMission(mission);
    }
  }

  if (f.thermal > 2.5 && !f.onGround) {
    mission.thermalClimb += f.thermal * DT;
    if (mission.thermalClimb > 60) unlock(mission, 'thermal-rider');
  } else {
    mission.thermalClimb = Math.max(0, mission.thermalClimb - DT * 2);
  }

  if (mission.phase === 'pickup' && !f.onGround) {
    const d3 = Math.sqrt(
      Math.pow(f.x - world.ring.x, 2) + Math.pow(f.y - world.ring.y, 2) + Math.pow(f.alt - world.ring.alt, 2),
    );
    // Score the closest approach through the ring, not the first tick
    // inside its capture sphere: track the minimum distance, then
    // collect once the plane is clearly past the closest point (or has
    // left the sphere after grazing it).
    if (d3 < world.ring.r) {
      mission.ringClosest = mission.ringClosest === null || mission.ringClosest === undefined
        ? d3 : Math.min(mission.ringClosest, d3);
    }
    const closest = mission.ringClosest;
    const passed = closest !== null && closest !== undefined
      && (closest < 16 || d3 > closest + 7 || d3 >= world.ring.r);
    if (passed) {
      mission.ringDist = closest;
      f.carrying = true;
      mission.phase = 'deliver';
      const accuracy = clamp(1 - closest / world.ring.r, 0, 1);
      if (accuracy > 0.6) mission.combo = Math.min(6, mission.combo + 1);
      const pts = award(mission, 'pickup', 300 + Math.round(accuracy * 300));
      addMessage(mission, `PARCEL COLLECTED +${pts}`, 'good');
    }
  }

  if (mission.parcel && !mission.parcel.landed) {
    stepParcel(mission.parcel, world);
    if (mission.parcel.landed) {
      mission.dropDist = mission.parcel.dist;
      mission.dropQuality = mission.parcel.quality;
      const base = mission.parcel.quality === 'PERFECT' ? 1500
        : mission.parcel.quality === 'GOOD' ? 900
        : mission.parcel.quality === 'CLOSE' ? 450 : 100;
      if (mission.parcel.quality === 'PERFECT' || mission.parcel.quality === 'GOOD') {
        mission.combo = Math.min(6, mission.combo + 1);
      }
      if (mission.parcel.quality === 'PERFECT') unlock(mission, 'perfect-drop');
      const pts = award(mission, 'drop', base);
      addMessage(mission, `${mission.parcel.quality} DROP +${pts}`, mission.parcel.quality === 'MISS' ? 'warn' : 'good');
      mission.phase = 'land';
    }
  }

  if (!f.onGround && f.fuel <= 0 && mission.time > 2 && !mission.messages.some((m) => m.text.indexOf('FUEL EMPTY') === 0)) {
    addMessage(mission, 'FUEL EMPTY — GLIDE TO A RUNWAY', 'warn');
  }
  return mission;
}

function unlock(mission, id) {
  if (!mission.achievements.includes(id)) mission.achievements.push(id);
}

export function finishMission(mission) {
  const f = mission.flight;
  const world = mission.world;
  const landing = mission.landing;
  mission.finished = true;
  if (!landing) return;
  const delivered = mission.dropQuality !== null;
  const atDest = landing.onRunway && dist2d(f.x, f.y, world.destRunway.x, world.destRunway.y) < world.destRunway.length;
  if (!delivered || !atDest) {
    mission.failed = !delivered ? 'Landed with the mail still aboard' : 'Landed at the wrong field';
    mission.grade = 'D';
    award(mission, 'landing', 120);
  } else {
    const landingPts = { S: 1000, A: 800, B: 600, C: 400, D: 200 }[landing.grade] || 200;
    award(mission, 'landing', landingPts);
    const timeBonus = Math.max(0, Math.round((world.route.parTime - mission.time) * 5));
    award(mission, 'time', timeBonus);
    award(mission, 'fuel', Math.round(f.fuel * 4));
    if (landing.grade === 'S') unlock(mission, 's-landing');
    if (world.route.ash) unlock(mission, 'ash-runner');
    if (world.route.sky === 'night') unlock(mission, 'night-owl');
    unlock(mission, 'first-flight');
    const ratio = mission.score / (world.route.parScore * mission.difficulty.mult);
    mission.grade = gradeFromQuality(clamp(ratio, 0, 1));
    mission.stars = ratio >= 0.85 ? 3 : ratio >= 0.6 ? 2 : ratio >= 0.35 ? 1 : 0;
  }
  mission.coins = Math.round(mission.score / 25);
}

export function objectiveFor(mission) {
  const world = mission.world;
  const f = mission.flight;
  if (mission.finished) return { label: 'ROUTE COMPLETE', x: f.x, y: f.y, alt: f.alt, dist: 0 };
  if (mission.phase === 'takeoff') return { label: 'TAKE OFF — THROTTLE UP, THEN CLIMB', x: world.ring.x, y: world.ring.y, alt: world.ring.alt, dist: dist2d(f.x, f.y, world.ring.x, world.ring.y) };
  if (mission.phase === 'pickup') return { label: 'FLY THROUGH THE GOLD RING', x: world.ring.x, y: world.ring.y, alt: world.ring.alt, dist: dist2d(f.x, f.y, world.ring.x, world.ring.y) };
  if (mission.phase === 'deliver') return { label: 'DROP THE PARCEL ON THE TARGET', x: world.dropZone.x, y: world.dropZone.y, alt: world.terrainH(world.dropZone.x, world.dropZone.y), dist: dist2d(f.x, f.y, world.dropZone.x, world.dropZone.y) };
  return { label: 'LAND ON THE LIT RUNWAY', x: world.destRunway.x, y: world.destRunway.y, alt: world.destRunway.alt, dist: dist2d(f.x, f.y, world.destRunway.x, world.destRunway.y) };
}
