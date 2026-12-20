// Ember Courier test suite: flight physics, parcel drops, landing
// grades, a full autopilot mission, fuel exhaustion, determinism,
// source hygiene and the hand-in program's dossier output.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

import { ROUTES, DIFFICULTIES, buildWorld } from '../game/src/world.js';
import { createMission, stepMission } from '../game/src/mission.js';
import { autopilotInput, runAutopilot, showboatInput } from '../game/src/autopilot.js';
import { stepFlight, stallSpeed, evaluateTouchdown, dropQuality, stepParcel, predictedImpact } from '../game/src/physics.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const UPg = { engine: 0, tank: 0, wings: 0 };
let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

function airborneMission(routeIdx) {
  const world = buildWorld(ROUTES[routeIdx]);
  const m = createMission(world, UPg, DIFFICULTIES[0]);
  const f = m.flight;
  f.onGround = false;
  f.x = world.ring.x - 800;
  f.y = world.ring.y;
  f.alt = world.ring.alt + 60;
  f.heading = 0;
  f.speed = 42;
  f.throttle = 0.7;
  m.phase = 'pickup';
  return m;
}

ok('stall: slow and banked stalls, then spins, dive recovers', () => {
  const m = airborneMission(0);
  const f = m.flight;
  f.speed = 9;
  f.bank = 0.7;
  f.alt = 400;
  let sawStall = false;
  let sawSpin = false;
  for (let i = 0; i < 240; i++) {
    stepFlight(f, { pitch: 0.4, bank: 0.8, throttleDelta: 0, throttleSet: 0.2, boost: false, drop: false }, m.world, UPg, DIFFICULTIES[0]);
    if (f.stalled) sawStall = true;
    if (f.spinning) sawSpin = true;
    if (sawStall && sawSpin) break;
  }
  assert.equal(sawStall, true, 'expected a stall');
  assert.equal(sawSpin, true, 'expected a spin when banked in the stall');
  let recovered = false;
  for (let i = 0; i < 900; i++) {
    stepFlight(f, { pitch: -1, bank: 0, throttleDelta: 0, throttleSet: 1, boost: false, drop: false }, m.world, UPg, DIFFICULTIES[0]);
    if (!f.spinning && f.speed > stallSpeed(f, UPg) * 1.18) { recovered = true; break; }
    if (f.crashed) break;
  }
  assert.equal(recovered, true, 'diving should recover from the spin');
});

ok('cargo weight raises stall speed', () => {
  const m = airborneMission(2);
  const f = m.flight;
  f.bank = 0;
  f.carrying = false;
  const clean = stallSpeed(f, UPg);
  f.carrying = true;
  const loaded = stallSpeed(f, UPg);
  assert.ok(loaded > clean + 2, `loaded ${loaded} should exceed clean ${clean}`);
});

ok('drop accuracy: quality bands and a simulated bullseye', () => {
  assert.equal(dropQuality(10), 'PERFECT');
  assert.equal(dropQuality(30), 'GOOD');
  assert.equal(dropQuality(70), 'CLOSE');
  assert.equal(dropQuality(200), 'MISS');
  const world = buildWorld(ROUTES[0]);
  const parcel = {
    x: world.dropZone.x, y: world.dropZone.y,
    alt: world.terrainH(world.dropZone.x, world.dropZone.y) + 90,
    vx: 0, vy: 0, valt: 0, landed: false, dist: null, quality: null,
  };
  for (let i = 0; i < 600 && !parcel.landed; i++) stepParcel(parcel, world);
  assert.equal(parcel.landed, true);
  assert.equal(parcel.quality, 'PERFECT');
  assert.ok(parcel.dist <= 15);
});

ok('predicted impact matches the simulated fall', () => {
  const m = airborneMission(1);
  const f = m.flight;
  f.x = m.world.dropZone.x - 300;
  f.y = m.world.dropZone.y;
  f.alt = m.world.terrainH(f.x, f.y) + 130;
  f.heading = 0;
  f.speed = 36;
  f.carrying = true;
  const impact = predictedImpact(f, m.world);
  assert.ok(impact.dist !== null && impact.dist < 200, `impact dist ${impact.dist}`);
  // The prediction must agree with an actual simulated parcel drop
  // from the same state, metre for metre.
  const parcel = {
    x: f.x, y: f.y, alt: f.alt - 1,
    vx: Math.cos(f.heading) * f.speed + f.windX,
    vy: Math.sin(f.heading) * f.speed + f.windY,
    valt: f.vspeed, landed: false, dist: null, quality: null,
  };
  for (let i = 0; i < 900 && !parcel.landed; i++) stepParcel(parcel, m.world);
  assert.equal(parcel.landed, true);
  assert.ok(Math.abs(parcel.dist - impact.dist) < 2, `simulated ${parcel.dist} vs predicted ${impact.dist}`);
  assert.equal(parcel.quality, impact.quality);
});

ok('landing grade: silk touchdown scores S, slam crashes', () => {
  const world = buildWorld(ROUTES[0]);
  const rw = world.destRunway;
  const gentle = { vspeed: -0.8, speed: 22, bank: 0.02, heading: rw.heading };
  const silk = evaluateTouchdown(gentle, { runway: rw, along: 0, across: 2 });
  assert.equal(silk.crash, false);
  assert.equal(silk.grade, 'S');
  const slam = evaluateTouchdown({ vspeed: -9, speed: 30, bank: 0, heading: rw.heading }, { runway: rw, along: 0, across: 0 });
  assert.equal(slam.crash, true);
  const rough = evaluateTouchdown({ vspeed: -1.5, speed: 18, bank: 0.1, heading: 0 }, null);
  assert.equal(rough.crash, false);
  assert.equal(rough.grade, 'D');
});

ok('full mission: autopilot collects, drops and lands for a top grade', () => {
  const world = buildWorld(ROUTES[0]);
  const m = createMission(world, UPg, DIFFICULTIES[0]);
  runAutopilot(m, stepMission, 60 * 700);
  assert.equal(m.finished, true, `mission should finish (phase=${m.phase})`);
  assert.equal(m.failed, null, `mission should not fail: ${m.failed}`);
  assert.ok(m.ringDist !== null && m.ringDist < 40, `ring closest approach ${m.ringDist}`);
  assert.ok(['PERFECT', 'GOOD'].includes(m.dropQuality), `drop ${m.dropQuality} at ${m.dropDist} m`);
  assert.ok(m.landing && m.landing.onRunway, 'should land on the destination runway');
  assert.ok(['S', 'A'].includes(m.landing.grade), `touchdown grade ${m.landing.grade}`);
  assert.ok(['S', 'A'].includes(m.grade), `mission grade ${m.grade}`);
  assert.ok(m.stars >= 2, `stars ${m.stars}`);
  assert.ok(m.score > 3000, `score ${m.score}`);
  assert.ok(m.coins > 0);
});

ok('volcano route: terrain avoidance clears the cone and lands', () => {
  const world = buildWorld(ROUTES[1]);
  const m = createMission(world, UPg, DIFFICULTIES[0]);
  runAutopilot(m, stepMission, 60 * 700);
  assert.equal(m.finished, true, `mission should finish (phase=${m.phase})`);
  assert.equal(m.failed, null, `mission should not fail: ${m.failed}`);
  assert.ok(['PERFECT', 'GOOD'].includes(m.dropQuality), `drop ${m.dropQuality}`);
  assert.ok(m.landing && m.landing.onRunway, 'should land on the destination runway');
});

ok('night route: autopilot flies the dark final to a landing', () => {
  const world = buildWorld(ROUTES[4]);
  const m = createMission(world, UPg, DIFFICULTIES[0]);
  runAutopilot(m, stepMission, 60 * 700);
  assert.equal(m.finished, true, `mission should finish (phase=${m.phase})`);
  assert.equal(m.failed, null, `mission should not fail: ${m.failed}`);
  assert.ok(['S', 'A'].includes(m.grade), `mission grade ${m.grade}`);
  assert.ok(m.landing && m.landing.onRunway, 'should land on the destination runway');
});

ok('showboat skim: near-miss combo past the volcano, no crash', () => {
  const world = buildWorld(ROUTES[1]);
  const m = createMission(world, UPg, DIFFICULTIES[0]);
  runAutopilot(m, stepMission, 60 * 300, (mm) => mm.phase === 'deliver');
  assert.equal(m.phase, 'deliver');
  let sawCoverFrame = false;
  for (let i = 0; i < 60 * 170 && !m.finished; i++) {
    stepMission(m, showboatInput(m));
    const f = m.flight;
    const dV = Math.hypot(f.x - world.volcano.x, f.y - world.volcano.y);
    if (m.phase === 'deliver' && m.score >= 1350 && dV > 280 && dV < 760 && f.alt > 60) sawCoverFrame = true;
  }
  assert.equal(m.flight.crashed, false, 'showboat must not crash');
  assert.ok(m.parts.nearMiss >= 600, `near-miss points ${m.parts.nearMiss}`);
  assert.ok(sawCoverFrame, 'a cover-worthy frame should occur during the skim');
  assert.ok(['PERFECT', 'GOOD'].includes(m.dropQuality), `drop after skim ${m.dropQuality}`);
});

ok('fuel exhaustion: tank empties and the plane glides down', () => {
  const m = airborneMission(0);
  const f = m.flight;
  f.fuel = 0.4;
  f.alt = 500;
  f.speed = 44;
  for (let i = 0; i < 60 * 20; i++) {
    stepFlight(f, { pitch: 0, bank: 0, throttleDelta: 0, throttleSet: 1, boost: false, drop: false }, m.world, UPg, DIFFICULTIES[0]);
    if (f.fuel <= 0) break;
  }
  assert.equal(f.fuel, 0);
  const speedAtEmpty = f.speed;
  const altAtEmpty = f.alt;
  for (let i = 0; i < 60 * 6; i++) {
    stepFlight(f, { pitch: -0.15, bank: 0, throttleDelta: 0, throttleSet: 1, boost: false, drop: false }, m.world, UPg, DIFFICULTIES[0]);
  }
  assert.ok(f.alt < altAtEmpty, 'glide should descend');
  assert.ok(f.speed <= speedAtEmpty + 6, 'no thrust without fuel');
});

ok('determinism: same seed identical, different seed diverges', () => {
  const run = (routeIdx) => {
    const world = buildWorld(ROUTES[routeIdx]);
    const m = createMission(world, UPg, DIFFICULTIES[0]);
    runAutopilot(m, stepMission, 3000);
    const f = m.flight;
    return [f.x, f.y, f.alt, f.speed, f.heading, f.fuel, m.score].map((v) => v.toFixed(4)).join('|');
  };
  assert.equal(run(1), run(1));
  assert.notEqual(run(1), run(2));
});

ok('source hygiene: no wall clock, no unseeded random, no network', () => {
  const banned = ['Date.now', 'Math.random', 'http://', 'https://', 'fetch(', 'XMLHttpRequest', 'WebSocket'];
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|html|ts)$/.test(e.name)) files.push(p);
    }
  };
  walk(join(repo, 'game'));
  files.push(join(repo, 'main.ts'));
  assert.ok(files.length >= 8);
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const word of banned) {
      assert.ok(!text.includes(word), `${file} must not contain ${word}`);
    }
  }
});

ok('main.ts: identical dossier from a foreign working directory', () => {
  const out1 = mkdtempSync(join(tmpdir(), 'ember-out1-'));
  const out2 = mkdtempSync(join(tmpdir(), 'ember-out2-'));
  const foreign = mkdtempSync(join(tmpdir(), 'ember-cwd-'));
  const t0 = Date.now();
  execFileSync('node', [join(repo, 'main.ts')], { cwd: foreign, env: { ...process.env, MAKEFUN_OUTPUT_DIR: out1 }, stdio: 'pipe' });
  const elapsed = Date.now() - t0;
  execFileSync('node', [join(repo, 'main.ts')], { cwd: foreign, env: { ...process.env, MAKEFUN_OUTPUT_DIR: out2 }, stdio: 'pipe' });
  const d1 = readFileSync(join(out1, 'dossier.json'));
  const d2 = readFileSync(join(out2, 'dossier.json'));
  assert.ok(d1.equals(d2), 'two runs must write identical dossier bytes');
  assert.ok(d1.length <= 1572864, `dossier ${d1.length} bytes over cap`);
  assert.ok(elapsed < 2000, `main.ts took ${elapsed} ms`);
  const indexBytes = statSync(join(out1, 'game', 'index.html')).size;
  assert.ok(indexBytes <= 1048576, 'index.html over 1 MiB');
  const shots = readdirSync(join(out1, 'screenshots')).filter((n) => !n.startsWith('.'));
  assert.ok(shots.length >= 3 && shots.length <= 4, `expected 3-4 screenshots, got ${shots.length}`);
  for (const s of shots) {
    assert.ok(statSync(join(out1, 'screenshots', s)).size <= 262144, `${s} over 256 KiB`);
  }
});

console.log(`\n${passed} tests passed`);
