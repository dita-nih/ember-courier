// Flight model for Ember Courier: lift, drag, stall and spin recovery,
// banking turns, throttle and boost, fuel burn, hull damage, wind gusts,
// thermals, cargo weight, parcel ballistics and graded landings.
// Pure simulation: no DOM, no wall clock, fully deterministic per seed.

import { clamp, wrapAngle, gustNoise, dist2d } from './rng.js';
import { onRunway, thermalLiftAt, inAsh } from './world.js';

export const DT = 1 / 60;
const G = 9.81;

export const UPGRADES = {
  engine: { name: 'Engine', costs: [150, 300, 550], blurb: '+12% thrust per level' },
  tank: { name: 'Fuel Tank', costs: [150, 300, 550], blurb: '+30% fuel per level' },
  wings: { name: 'Wings', costs: [150, 300, 550], blurb: '-8% stall speed per level' },
};

export function fuelCapacity(upg) {
  return 100 * (1 + 0.3 * (upg.tank || 0));
}

export function stallSpeed(state, upg) {
  const cargo = state.carrying ? state.cargoKg * 0.22 : 0;
  const base = (16 + cargo) * (1 - 0.08 * (upg.wings || 0));
  const load = 1 / Math.max(0.35, Math.cos(state.bank));
  return base * Math.sqrt(load);
}

export function createFlight(world, upg, difficulty) {
  const rw = world.homeRunway;
  const back = rw.length / 2 - 60;
  return {
    tick: 0,
    x: rw.x - Math.cos(rw.heading) * back,
    y: rw.y - Math.sin(rw.heading) * back,
    alt: rw.alt + 1.2,
    heading: rw.heading,
    speed: 0,
    vspeed: 0,
    bank: 0,
    pitch: 0,
    throttle: 0,
    boost: false,
    fuel: fuelCapacity(upg),
    hull: 100,
    carrying: false,
    cargoKg: world.route.cargoKg,
    onGround: true,
    airborneTicks: 0,
    stalled: false,
    spinning: false,
    spinDir: 1,
    crashed: false,
    landed: null,
    thermal: 0,
    windX: 0,
    windY: 0,
    gust: 0,
    nearMissCooldown: 0,
    events: [],
  };
}

function pushEvent(state, type, data) {
  state.events.push(Object.assign({ type, tick: state.tick }, data || {}));
}

export function stepFlight(state, input, world, upg, difficulty) {
  state.events.length = 0;
  if (state.crashed || state.landed) return state;
  state.tick++;
  const route = world.route;

  // Wind: steady route wind plus seeded gusts, scaled by difficulty.
  const gustAmt = gustNoise(state.tick, route.seed) * 2 - 1;
  state.gust = gustAmt;
  const windSpeed = route.wind * difficulty.windScale * (1 + 0.45 * gustAmt * difficulty.gustScale);
  state.windX = Math.cos(world.windDir) * windSpeed;
  state.windY = Math.sin(world.windDir) * windSpeed;

  // Controls: pitch and bank ease toward the pilot's targets.
  const pitchTarget = clamp(input.pitch, -1, 1) * 0.32;
  const bankTarget = clamp(input.bank, -1, 1) * 0.95;
  const authority = state.stalled ? 0.35 : 1;
  state.pitch += (pitchTarget - state.pitch) * Math.min(1, 3.2 * DT * authority + 0.02);
  state.bank += (bankTarget - state.bank) * Math.min(1, 2.6 * DT * authority + 0.02);
  state.throttle = clamp(state.throttle + clamp(input.throttleDelta, -1, 1) * DT * 0.9, 0, 1);
  if (input.throttleSet !== undefined && input.throttleSet !== null) {
    state.throttle = clamp(input.throttleSet, 0, 1);
  }
  state.boost = !!input.boost && state.fuel > 0;

  // Fuel burn: throttle and boost cost fuel; an empty tank means gliding.
  const burn = (0.05 + state.throttle * 0.34 + (state.boost ? 0.42 : 0)) * DT;
  state.fuel = Math.max(0, state.fuel - burn);
  const engineOn = state.fuel > 0;

  // Thrust versus drag, with climb trading speed for height.
  const thrustMax = 7.2 * (1 + 0.12 * (upg.engine || 0)) * (state.boost ? 1.4 : 1);
  const thrust = engineOn ? state.throttle * thrustMax : 0;
  const load = 1 / Math.max(0.35, Math.cos(state.bank));
  const parasitic = 0.0016 * state.speed * state.speed;
  const induced = state.onGround ? 0 : 14 * load * load / Math.max(6, state.speed);
  const rolling = state.onGround ? 0.6 : 0;
  let accel = thrust - parasitic - induced * 0.055 - rolling;
  if (!state.onGround) accel -= G * Math.sin(state.pitch) * 0.62;
  state.speed = clamp(state.speed + accel * DT, 0, 78);

  const vs = stallSpeed(state, upg);
  const groundH = world.terrainH(state.x, state.y);
  const agl = state.alt - groundH;

  if (state.onGround) {
    state.vspeed = 0;
    state.alt = groundH + 1.2;
    state.airborneTicks = 0;
    if (state.speed > vs * 1.06 && input.pitch > 0.25) {
      state.onGround = false;
      state.airborneTicks = 1;
      state.vspeed = 1.6; // rotation: the wing is already lifting
      pushEvent(state, 'takeoff');
    }
  } else {
    state.airborneTicks++;
    // Stall and spin: too slow for the load factor, the nose drops; banked
    // in a stall the plane spins until the pilot dives for speed.
    const wasStalled = state.stalled;
    state.stalled = state.speed < vs;
    if (state.stalled && !wasStalled) pushEvent(state, 'stall');
    if (state.stalled && Math.abs(state.bank) > 0.42 && !state.spinning) {
      state.spinning = true;
      state.spinDir = state.bank > 0 ? 1 : -1;
      pushEvent(state, 'spin');
    }
    if (state.spinning && state.speed > vs * 1.18) {
      state.spinning = false;
      pushEvent(state, 'spin-recovery');
    }
    state.thermal = thermalLiftAt(world, state.x, state.y, state.alt);
    let vspeed = state.speed * Math.sin(state.pitch) - 1.1 + state.thermal;
    if (state.stalled) vspeed -= 4.5 + (vs - state.speed) * 0.35;
    if (state.spinning) vspeed -= 9;
    state.vspeed = vspeed;
    state.alt += vspeed * DT;
    // Liftoff transition: for the first ticks after rotation the wing is
    // still building pitch, so hold the plane at gear height instead of
    // letting the sink term drag it through the runway.
    if (state.airborneTicks <= 40 && state.alt < groundH + 1.2) {
      state.alt = groundH + 1.2;
      if (state.vspeed < 0) state.vspeed = 0;
    }
    if (state.alt > 900) { state.alt = 900; state.vspeed = Math.min(state.vspeed, 0); }
  }

  // Heading: banking turns the plane; a spin whips it around.
  if (!state.onGround) {
    if (state.spinning) {
      state.heading = wrapAngle(state.heading + state.spinDir * 2.4 * DT);
    } else {
      const turn = G * Math.tan(state.bank) / Math.max(9, state.speed);
      state.heading = wrapAngle(state.heading + clamp(turn, -1.1, 1.1) * DT);
    }
  }

  // Ground track: air velocity plus wind.
  const vx = Math.cos(state.heading) * state.speed + (state.onGround ? 0 : state.windX);
  const vy = Math.sin(state.heading) * state.speed + (state.onGround ? 0 : state.windY);
  state.x += vx * DT;
  state.y += vy * DT;

  // Volcanic ash grinds the hull down.
  if (!state.onGround && inAsh(world, state.x, state.y, state.alt)) {
    state.hull -= 1.7 * DT;
    if (state.tick % 120 === 0) pushEvent(state, 'ash-damage');
  }

  // Near misses reward brave low flying.
  state.nearMissCooldown = Math.max(0, state.nearMissCooldown - DT);
  const newAgl = state.alt - world.terrainH(state.x, state.y);
  if (!state.onGround && newAgl < 13 && newAgl > 1.5 && state.speed > 30 && state.nearMissCooldown <= 0 && !onRunway(world, state.x, state.y)) {
    state.nearMissCooldown = 4;
    pushEvent(state, 'near-miss');
  }

  // Ground contact: a graded landing, a rough arrival, or a crash. The
  // liftoff grace keeps the takeoff tick itself (alt = ground + 1.2)
  // from being read as an instant landing; a genuine slam still counts.
  if (!state.onGround && newAgl <= 1.2 && (state.airborneTicks > 40 || state.vspeed < -4)) {
    state.alt = world.terrainH(state.x, state.y) + 1.2;
    const hit = onRunway(world, state.x, state.y);
    const result = evaluateTouchdown(state, hit);
    if (result.crash) {
      state.crashed = true;
      state.hull = 0;
      pushEvent(state, 'crash', { reason: result.reason });
    } else {
      state.landed = result;
      state.onGround = true;
      state.hull = Math.max(0, state.hull - result.damage);
      pushEvent(state, 'landed', result);
      if (state.hull <= 0) {
        state.crashed = true;
        pushEvent(state, 'crash', { reason: 'Hull gave out on touchdown' });
      }
    }
  }

  if (state.hull <= 0 && !state.crashed) {
    state.crashed = true;
    pushEvent(state, 'crash', { reason: 'Hull destroyed' });
  }
  return state;
}

export function evaluateTouchdown(state, runwayHit) {
  const vs = state.vspeed;
  const speed = state.speed;
  if (runwayHit) {
    const rw = runwayHit.runway;
    const headingDiff = Math.abs(wrapAngle(state.heading - rw.heading));
    const aligned = headingDiff < 0.28 || Math.abs(headingDiff - Math.PI) < 0.28;
    if (!aligned && speed > 18) return { crash: true, reason: 'Landed across the runway' };
    if (vs < -6.5) return { crash: true, reason: 'Slammed into the runway' };
    if (Math.abs(state.bank) > 0.45) return { crash: true, reason: 'Wing dug in on touchdown' };
    const vsScore = clamp(1 - Math.max(0, -vs - 0.6) / 4.5, 0, 1);
    const alignScore = clamp(1 - Math.abs(runwayHit.across) / (rw.width / 2), 0, 1);
    const headScore = clamp(1 - Math.min(headingDiff, Math.abs(headingDiff - Math.PI)) / 0.28, 0, 1);
    const speedScore = clamp(1 - Math.max(0, speed - 26) / 16, 0, 1);
    const quality = vsScore * 0.4 + alignScore * 0.25 + headScore * 0.2 + speedScore * 0.15;
    const damage = vs < -3 ? Math.round((-vs - 3) * 9) : 0;
    return {
      crash: false, onRunway: true, quality, damage,
      vspeed: vs, speed, offset: Math.abs(runwayHit.across), headingDiff,
      grade: gradeFromQuality(quality),
    };
  }
  if (vs > -2.6 && speed < 23 && Math.abs(state.bank) < 0.3) {
    return { crash: false, onRunway: false, quality: 0.22, damage: 24, vspeed: vs, speed, offset: 0, headingDiff: 0, grade: 'D' };
  }
  return { crash: true, reason: 'Flew into the terrain' };
}

export function gradeFromQuality(q) {
  if (q >= 0.9) return 'S';
  if (q >= 0.75) return 'A';
  if (q >= 0.58) return 'B';
  if (q >= 0.4) return 'C';
  return 'D';
}

export function dropParcel(state) {
  if (!state.carrying) return null;
  state.carrying = false;
  return {
    x: state.x, y: state.y, alt: state.alt - 1,
    vx: Math.cos(state.heading) * state.speed + state.windX,
    vy: Math.sin(state.heading) * state.speed + state.windY,
    valt: state.vspeed,
    landed: false, dist: null, quality: null,
  };
}

export function stepParcel(parcel, world) {
  if (!parcel || parcel.landed) return parcel;
  parcel.valt -= G * DT;
  parcel.vx += (0 - parcel.vx) * 0.1 * DT;
  parcel.vy += (0 - parcel.vy) * 0.1 * DT;
  parcel.x += parcel.vx * DT;
  parcel.y += parcel.vy * DT;
  parcel.alt += parcel.valt * DT;
  const ground = world.terrainH(parcel.x, parcel.y);
  if (parcel.alt <= ground) {
    parcel.alt = ground;
    parcel.landed = true;
    parcel.dist = dist2d(parcel.x, parcel.y, world.dropZone.x, world.dropZone.y);
    parcel.quality = dropQuality(parcel.dist);
  }
  return parcel;
}

export function dropQuality(dist) {
  if (dist <= 15) return 'PERFECT';
  if (dist <= 40) return 'GOOD';
  if (dist <= 85) return 'CLOSE';
  return 'MISS';
}

export function predictedImpact(state, world) {
  const p = {
    x: state.x, y: state.y, alt: state.alt - 1,
    vx: Math.cos(state.heading) * state.speed + state.windX,
    vy: Math.sin(state.heading) * state.speed + state.windY,
    valt: state.vspeed, landed: false, dist: null, quality: null,
  };
  for (let i = 0; i < 900 && !p.landed; i++) stepParcel(p, world);
  return p;
}
