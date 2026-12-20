// Volcanic archipelago world for Ember Courier: islands, a lava volcano,
// runways, delivery beacons, thermal columns and ash zones, all generated
// deterministically from a route seed.

import { mulberry32, clamp, dist2d } from './rng.js';

export const ROUTES = [
  { id: 1, name: 'First Post', sky: 'day', seed: 1101, wind: 2.0, cargoKg: 8, parTime: 150, parScore: 2600, leg: 2600, ash: 0, blurb: 'A short hop to learn the ropes: collect, drop, land.' },
  { id: 2, name: 'Lava Coast', sky: 'sunset', seed: 2202, wind: 3.0, cargoKg: 12, parTime: 190, parScore: 3200, leg: 3400, ash: 0, blurb: 'Skim the volcano coast at golden hour. Ride the thermals.' },
  { id: 3, name: 'Ember Ridge', sky: 'day', seed: 3303, wind: 4.0, cargoKg: 18, parTime: 220, parScore: 3600, leg: 4200, ash: 0, blurb: 'Heavy crates over the ridge. Watch your stall speed.' },
  { id: 4, name: 'Dusk Delivery', sky: 'dusk', seed: 4404, wind: 3.5, cargoKg: 14, parTime: 230, parScore: 3800, leg: 4600, ash: 0, blurb: 'Village lamps below, one last parcel before dark.' },
  { id: 5, name: 'Aurora Mail', sky: 'night', seed: 5505, wind: 3.0, cargoKg: 12, parTime: 240, parScore: 4000, leg: 4800, ash: 0, blurb: 'Night freight under the aurora. Follow the lighthouse.' },
  { id: 6, name: 'Ash Storm', sky: 'ash', seed: 6606, wind: 7.0, cargoKg: 16, parTime: 260, parScore: 4400, leg: 5200, ash: 1, blurb: 'Volcanic ash eats the hull. Thread the gaps, land clean.' },
  { id: 7, name: 'Night Freight', sky: 'night', seed: 7707, wind: 5.0, cargoKg: 22, parTime: 300, parScore: 4800, leg: 6200, ash: 0, blurb: 'The long dark haul. Fuel discipline wins this one.' },
  { id: 8, name: 'Festival Final', sky: 'festival', seed: 8808, wind: 6.0, cargoKg: 20, parTime: 320, parScore: 5400, leg: 6600, ash: 1, blurb: 'Festival night: every system at once, fireworks overhead.' },
];

export const DIFFICULTIES = [
  { id: 'calm', name: 'Calm', mult: 1.0, windScale: 0.7, gustScale: 0.5 },
  { id: 'breezy', name: 'Breezy', mult: 1.5, windScale: 1.0, gustScale: 1.0 },
  { id: 'storm', name: 'Storm', mult: 2.2, windScale: 1.5, gustScale: 1.7 },
];

function islandHeight(isl, x, y) {
  const d = dist2d(x, y, isl.x, isl.y);
  if (d >= isl.r) return 0;
  const t = 1 - d / isl.r;
  const cone = Math.pow(t, 1.6);
  return isl.h * cone;
}

export function buildWorld(route) {
  const rng = mulberry32(route.seed);
  const leg = route.leg;
  const a1 = -0.5 + rng() * 0.5; // bearing home -> pickup
  const a2 = a1 + 0.7 + rng() * 0.6; // pickup -> drop
  const a3 = a2 + 0.8 + rng() * 0.6; // drop -> destination
  const home = { x: 0, y: 0 };
  const pickup = { x: home.x + Math.cos(a1) * leg, y: home.y + Math.sin(a1) * leg };
  const drop = { x: pickup.x + Math.cos(a2) * leg * 0.9, y: pickup.y + Math.sin(a2) * leg * 0.9 };
  const dest = { x: drop.x + Math.cos(a3) * leg * 0.85, y: drop.y + Math.sin(a3) * leg * 0.85 };

  const islands = [];
  const mkIsland = (cx, cy, r, h, kind) => {
    const isl = { x: cx, y: cy, r, h, kind, seed: Math.floor(rng() * 1e9) };
    islands.push(isl);
    return isl;
  };
  const homeIsl = mkIsland(home.x, home.y, 620, 26, 'home');
  const pickupIsl = mkIsland(pickup.x, pickup.y, 540, 30, 'pickup');
  const dropIsl = mkIsland(drop.x, drop.y, 560, 24, 'drop');
  const destIsl = mkIsland(dest.x, dest.y, 640, 28, 'dest');
  // The volcano sits off the second leg so every route flies past the lava.
  const vx = (pickup.x + drop.x) / 2 + (rng() - 0.5) * 500;
  const vy = (pickup.y + drop.y) / 2 + 650 + rng() * 300;
  const volcano = mkIsland(vx, vy, 780, 240, 'volcano');
  // Scenery islands scattered around the course.
  for (let i = 0; i < 7; i++) {
    const cx = (rng() - 0.25) * leg * 2.4;
    const cy = (rng() - 0.4) * leg * 1.8;
    if (dist2d(cx, cy, home.x, home.y) < 900) continue;
    if (dist2d(cx, cy, volcano.x, volcano.y) < 1000) continue;
    mkIsland(cx, cy, 300 + rng() * 380, 14 + rng() * 46, 'scenery');
  }

  const runwayAt = (isl, heading) => ({
    x: isl.x, y: isl.y, heading, length: 520, width: 46, alt: isl.h * 0.92,
  });
  const homeRunway = runwayAt(homeIsl, a1);
  const destRunway = runwayAt(destIsl, a3 + Math.PI);

  const ring = { x: pickup.x, y: pickup.y, alt: pickupIsl.h + 85, r: 70 };
  const dropZone = { x: drop.x + (rng() - 0.5) * 120, y: drop.y + (rng() - 0.5) * 120, r: 90 };

  const thermals = [];
  const thermalSpots = [
    { x: (home.x + pickup.x) / 2, y: (home.y + pickup.y) / 2 },
    { x: volcano.x - 500, y: volcano.y - 350 },
    { x: (drop.x + dest.x) / 2, y: (drop.y + dest.y) / 2 },
    { x: pickup.x + 420, y: pickup.y - 380 },
  ];
  for (const s of thermalSpots) {
    thermals.push({ x: s.x, y: s.y, r: 190 + rng() * 60, top: 420, strength: 5.5 + rng() * 2.5 });
  }

  const ashZones = [];
  if (route.ash) {
    ashZones.push({ x: volcano.x + 300, y: volcano.y - 500, r: 620, altLo: 40, altHi: 300 });
    ashZones.push({ x: (pickup.x + drop.x) / 2 - 300, y: (pickup.y + drop.y) / 2 + 250, r: 520, altLo: 30, altHi: 260 });
  }

  const villages = [
    { x: home.x + 210, y: home.y - 180, seed: Math.floor(rng() * 1e9) },
    { x: drop.x - 190, y: drop.y + 150, seed: Math.floor(rng() * 1e9) },
    { x: dest.x + 170, y: dest.y + 190, seed: Math.floor(rng() * 1e9) },
  ];
  const lighthouse = { x: dest.x - 330, y: dest.y - 260, alt: 34 };

  const world = {
    route, islands, volcano, homeRunway, destRunway, ring, dropZone,
    thermals, ashZones, villages, lighthouse,
    home, pickup, drop, dest,
    windDir: rng() * Math.PI * 2,
  };
  world.terrainH = (x, y) => terrainHeight(world, x, y);
  return world;
}

export function terrainHeight(world, x, y) {
  let h = 0;
  for (const isl of world.islands) {
    const ih = islandHeight(isl, x, y);
    if (ih > h) h = ih;
  }
  // Flatten a plateau under each runway so takeoffs and landings are fair.
  for (const rw of [world.homeRunway, world.destRunway]) {
    const d = dist2d(x, y, rw.x, rw.y);
    if (d < rw.length * 0.75) {
      const t = clamp(1 - d / (rw.length * 0.75), 0, 1);
      h = h * (1 - t) + rw.alt * t;
    }
  }
  return h;
}

export function onRunway(world, x, y) {
  for (const rw of [world.homeRunway, world.destRunway]) {
    const dx = x - rw.x;
    const dy = y - rw.y;
    const along = dx * Math.cos(rw.heading) + dy * Math.sin(rw.heading);
    const across = -dx * Math.sin(rw.heading) + dy * Math.cos(rw.heading);
    if (Math.abs(along) <= rw.length / 2 && Math.abs(across) <= rw.width / 2) {
      return { runway: rw, along, across };
    }
  }
  return null;
}

export function thermalLiftAt(world, x, y, alt) {
  let lift = 0;
  for (const t of world.thermals) {
    if (alt > t.top) continue;
    const d = dist2d(x, y, t.x, t.y);
    if (d < t.r) lift += t.strength * (1 - d / t.r) * (1 - alt / (t.top * 1.6));
  }
  return lift;
}

export function inAsh(world, x, y, alt) {
  for (const z of world.ashZones) {
    if (alt >= z.altLo && alt <= z.altHi && dist2d(x, y, z.x, z.y) < z.r) return true;
  }
  return false;
}
