// Ember Courier entry point: screen flow (title demo, briefing, flight,
// pause, results, hangar), the fixed-step game loop, saved progress and
// deterministic screenshot staging for the dossier.

import { ROUTES, DIFFICULTIES, buildWorld } from './world.js';
import { createMission, stepMission, ACHIEVEMENTS } from './mission.js';
import { autopilotInput, runAutopilot, showboatInput } from './autopilot.js';
import { UPGRADES, DT, predictedImpact } from './physics.js';
import { renderPlay, renderTitle, renderBriefing, renderResults, renderHangar, renderPause, VIEW_W, VIEW_H } from './render.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';

const canvas = document.getElementById('game');
canvas.width = VIEW_W;
canvas.height = VIEW_H;
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const input = createInput(canvas);
const audio = createAudio();

function loadSave() {
  try {
    const raw = localStorage.getItem('ember-courier-save');
    if (raw) return JSON.parse(raw);
  } catch (err) { /* fresh save below */ }
  return { coins: 0, upg: { engine: 0, tank: 0, wings: 0 }, best: {}, achievements: [], difficulty: 0 };
}

const save = loadSave();
function persist() {
  try { localStorage.setItem('ember-courier-save', JSON.stringify(save)); } catch (err) { /* private mode */ }
}

const ui = {
  routes: ROUTES,
  selectedRoute: 1,
  difficulty: DIFFICULTIES[save.difficulty] || DIFFICULTIES[0],
  coins: save.coins,
  best: save.best,
  bestTotal: Object.values(save.best).reduce((a, b) => a + b, 0),
  hangarSel: 0,
  tracks: [],
  achievements: save.achievements,
  achievementTotal: ACHIEVEMENTS.length,
};

function refreshTracks() {
  ui.tracks = Object.keys(UPGRADES).map((key) => {
    const level = save.upg[key] || 0;
    return {
      key, name: UPGRADES[key].name, blurb: UPGRADES[key].blurb,
      level, cost: level >= 3 ? null : UPGRADES[key].costs[level],
    };
  });
  ui.coins = save.coins;
  ui.bestTotal = Object.values(save.best).reduce((a, b) => a + b, 0);
}
refreshTracks();

let screen = 'title';
let mission = null;
let demoMission = null;
let tick = 0;
let demoTick = 0;

function startDemo() {
  const world = buildWorld(ROUTES[1]);
  demoMission = createMission(world, save.upg, DIFFICULTIES[0]);
  runAutopilot(demoMission, stepMission, 60 * 26);
}
startDemo();

function startRoute(index) {
  const world = buildWorld(ROUTES[index]);
  mission = createMission(world, save.upg, ui.difficulty);
  screen = 'briefing';
}

function setDifficulty(i) {
  ui.difficulty = DIFFICULTIES[i];
  save.difficulty = i;
  persist();
}

function bankResults() {
  if (!mission || mission.banked) return;
  mission.banked = true;
  save.coins += mission.coins;
  const rid = mission.world.route.id;
  if (!save.best[rid] || mission.score > save.best[rid]) save.best[rid] = mission.score;
  for (const a of mission.achievements) {
    if (!save.achievements.includes(a)) save.achievements.push(a);
  }
  const done = Object.keys(save.best).length;
  if (done >= 8 && !save.achievements.includes('full-house')) save.achievements.push('full-house');
  persist();
  refreshTracks();
}

function updateTitle() {
  demoTick++;
  if (demoMission.finished || demoTick % (60 * 40) === 0) startDemo();
  stepMission(demoMission, demoMission.phase === 'deliver' ? showboatInput(demoMission) : autopilotInput(demoMission));
  if (input.wasPressed('ArrowRight') || input.wasPressed('d')) ui.selectedRoute = (ui.selectedRoute + 1) % ROUTES.length;
  if (input.wasPressed('ArrowLeft') || input.wasPressed('a')) ui.selectedRoute = (ui.selectedRoute + ROUTES.length - 1) % ROUTES.length;
  if (input.wasPressed('ArrowDown')) ui.selectedRoute = (ui.selectedRoute + 4) % ROUTES.length;
  if (input.wasPressed('ArrowUp')) ui.selectedRoute = (ui.selectedRoute + ROUTES.length - 4) % ROUTES.length;
  if (input.wasPressed('1')) setDifficulty(0);
  if (input.wasPressed('2')) setDifficulty(1);
  if (input.wasPressed('3')) setDifficulty(2);
  if (input.wasPressed('h') || input.wasPressed('H')) screen = 'hangar';
  if (input.wasPressed('Enter')) { audio.unlock(); startRoute(ui.selectedRoute); }
  renderTitle(ctx, demoMission, ui, demoTick);
}

function updateHangar() {
  if (input.wasPressed('ArrowDown')) ui.hangarSel = (ui.hangarSel + 1) % ui.tracks.length;
  if (input.wasPressed('ArrowUp')) ui.hangarSel = (ui.hangarSel + ui.tracks.length - 1) % ui.tracks.length;
  if (input.wasPressed('1')) setDifficulty(0);
  if (input.wasPressed('2')) setDifficulty(1);
  if (input.wasPressed('3')) setDifficulty(2);
  if (input.wasPressed('Enter')) {
    const track = ui.tracks[ui.hangarSel];
    if (track.cost !== null && save.coins >= track.cost) {
      save.coins -= track.cost;
      save.upg[track.key] += 1;
      persist();
      refreshTracks();
      audio.perfect();
    } else {
      audio.alarm();
    }
  }
  if (input.wasPressed('Escape') || input.wasPressed('h') || input.wasPressed('H')) screen = 'title';
  renderHangar(ctx, ui, tick);
}

function updateBriefing() {
  if (input.wasPressed('Enter')) { audio.unlock(); screen = 'play'; }
  if (input.wasPressed('Escape')) screen = 'title';
  renderBriefing(ctx, mission, ui, tick);
}

function updatePlay() {
  if (input.wasPressed('p') || input.wasPressed('P') || input.wasPressed('Escape')) {
    screen = 'pause';
    renderPause(ctx, mission, tick);
    return;
  }
  if (input.wasPressed('m') || input.wasPressed('M')) audio.toggleMute();
  const before = mission.messages.length;
  stepMission(mission, input.flightInput());
  tick++;
  audio.update(mission.flight);
  for (let i = before; i < mission.messages.length; i++) {
    const text = mission.messages[i].text;
    if (text.indexOf('COLLECTED') >= 0) audio.pickup();
    else if (text.indexOf('PERFECT') >= 0) audio.perfect();
    else if (text.indexOf('DROP') >= 0) audio.drop();
    else if (text.indexOf('STALL') >= 0) audio.alarm();
  }
  if (mission.finished) {
    bankResults();
    if (mission.landing) audio.thud();
    if (!mission.failed) audio.fanfare();
    screen = 'results';
    renderResults(ctx, mission, ui, tick);
    return;
  }
  renderPlay(ctx, mission, tick);
}

function updatePause() {
  if (input.wasPressed('p') || input.wasPressed('P') || input.wasPressed('Escape')) screen = 'play';
  if (input.wasPressed('r') || input.wasPressed('R')) startRoute(ui.selectedRoute);
  if (input.wasPressed('q') || input.wasPressed('Q')) screen = 'title';
  renderPause(ctx, mission, tick);
}

function updateResults() {
  if (input.wasPressed('Enter')) screen = 'title';
  if (input.wasPressed('r') || input.wasPressed('R')) startRoute(ui.selectedRoute);
  renderResults(ctx, mission, ui, tick);
}

function setStatus(text) {
  if (statusEl) statusEl.textContent = text;
}

function describe(m) {
  const f = m.flight;
  const agl = Math.round(f.alt - m.world.terrainH(f.x, f.y));
  const dV = Math.round(Math.hypot(f.x - m.world.volcano.x, f.y - m.world.volcano.y));
  return `screen=${screen} phase=${m.phase} alt=${Math.round(f.alt)} agl=${agl} spd=${Math.round(f.speed)} bank=${f.bank.toFixed(2)} score=${m.score} combo=${m.combo} dropQ=${m.dropQuality || '-'} dV=${dV} finished=${m.finished} grade=${m.grade || '-'} stars=${m.stars}`;
}

// Deterministic screenshot staging: fly the real simulation with the
// autopilot (and the showboat skim for the cover), score every tick as
// a candidate frame, then freeze the best one. All numbers on screen
// come from the live simulation state at that tick.
function cloneMission(m) {
  return {
    ...m,
    flight: { ...m.flight, events: [] },
    parts: { ...m.parts },
    messages: m.messages.map((x) => ({ ...x })),
    parcel: m.parcel ? { ...m.parcel } : null,
    landing: m.landing ? { ...m.landing } : null,
    achievements: [...m.achievements],
  };
}

function bearingErr(f, x, y) {
  let d = Math.atan2(y - f.y, x - f.x) - f.heading;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

function messageAge(m, needle) {
  for (let i = m.messages.length - 1; i >= 0; i--) {
    if (m.messages[i].text.indexOf(needle) >= 0) return m.flight.tick - m.messages[i].tick;
  }
  return 99999;
}

function stageShot(kind) {
  const routeIndex = kind === 'night' ? 4 : kind === 'win' ? 0 : 1;
  const world = buildWorld(ROUTES[routeIndex]);
  mission = createMission(world, save.upg, DIFFICULTIES[0]);
  ui.selectedRoute = routeIndex;
  let best = null;
  let bestQ = -1e18;
  const consider = (q) => {
    if (q > bestQ) { bestQ = q; best = cloneMission(mission); }
  };
  if (kind === 'cover') {
    runAutopilot(mission, stepMission, 60 * 300, (m) => m.phase === 'deliver');
    for (let i = 0; i < 60 * 170 && !mission.finished; i++) {
      stepMission(mission, showboatInput(mission));
      const f = mission.flight;
      if (mission.phase !== 'deliver' || f.onGround) continue;
      const dV = Math.hypot(f.x - world.volcano.x, f.y - world.volcano.y);
      const brg = bearingErr(f, world.volcano.x, world.volcano.y);
      const nmAge = messageAge(mission, 'NEAR MISS');
      let q = Math.min(mission.score, 2400) / 300;
      if (brg < 0.55) q += 3;
      if (dV > 300 && dV < 720) q += 2.5;
      if (Math.abs(f.bank) > 0.2) q += 2;
      if (f.alt > 70) q += 1.5;
      if (nmAge < 300) q += 1.5;
      q -= brg * 1.2 + Math.abs(dV - 480) / 400;
      consider(q);
    }
    if (best) mission = best;
    screen = 'play';
    renderPlay(ctx, mission, mission.flight.tick);
  } else if (kind === 'drop') {
    // The drop moment: parcel still aboard, predicted impact locked
    // onto the bullseye ahead-below, accuracy readout on the target.
    for (let i = 0; i < 60 * 420 && !mission.finished; i++) {
      stepMission(mission, autopilotInput(mission));
      const f = mission.flight;
      if (mission.phase !== 'deliver' || !f.carrying || f.onGround) continue;
      const impact = predictedImpact(f, world);
      if (impact.dist === null || impact.dist > 16) continue;
      const dDz = Math.hypot(f.x - world.dropZone.x, f.y - world.dropZone.y);
      const brg = bearingErr(f, world.dropZone.x, world.dropZone.y);
      // Bullseye must project inside the frame, below the plane.
      const fwd = dDz + 26;
      const sy = 368 + ((f.alt + 7) - world.terrainH(world.dropZone.x, world.dropZone.y)) / fwd * 620;
      if (brg > 0.32 || sy < 470 || sy > 745) continue;
      let q = (16 - impact.dist) * 0.25;
      if (Math.abs(f.bank) > 0.12) q += 1.5;
      q -= brg * 2 + Math.abs(sy - 630) / 80;
      consider(q);
    }
    if (best) mission = best;
    screen = 'play';
    renderPlay(ctx, mission, mission.flight.tick);
  } else if (kind === 'night') {
    const rw = world.destRunway;
    for (let i = 0; i < 60 * 700 && !mission.finished; i++) {
      stepMission(mission, autopilotInput(mission));
      const f = mission.flight;
      if (mission.phase !== 'land' || mission.landDir === undefined || mission.landDir === null) continue;
      const hx = Math.cos(mission.landDir);
      const hy = Math.sin(mission.landDir);
      const along = (rw.x - hx * 70 - f.x) * hx + (rw.y - hy * 70 - f.y) * hy;
      const across = -(f.x - rw.x) * hy + (f.y - rw.y) * hx;
      const agl = f.alt - world.terrainH(f.x, f.y);
      if (along < 330 || along > 920 || agl < 14 || agl > 85) continue;
      const hdgDiff = bearingErr(f, f.x + hx * 100, f.y + hy * 100);
      // A touch of lateral offset keeps the lit runway visible beside
      // the plane instead of hidden dead behind it.
      let q = -Math.abs(along - 680) / 110 - Math.abs(agl - 42) / 22;
      if (Math.abs(across) > 14 && Math.abs(across) < 85) q += 1.2;
      if (hdgDiff < 0.2) q += 1.5;
      if (mission.onFinal) q += 1;
      consider(q);
    }
    if (best) mission = best;
    screen = 'play';
    renderPlay(ctx, mission, mission.flight.tick);
  } else if (kind === 'win') {
    runAutopilot(mission, stepMission, 60 * 700);
    bankResults();
    screen = 'results';
    renderResults(ctx, mission, ui, mission.flight.tick);
  }
  setStatus(`shot=${kind} ${describe(mission)}`);
  window.__shotReady = true;
}

const params = new URLSearchParams(window.location.search);
const shotKind = params.get('shot');
if (shotKind) {
  stageShot(shotKind);
} else {
  let last = 0;
  let acc = 0;
  const frame = (now) => {
    requestAnimationFrame(frame);
    if (!last) last = now;
    acc += Math.min(100, now - last);
    last = now;
    let steps = 0;
    while (acc >= DT * 1000 && steps < 5) {
      acc -= DT * 1000;
      steps++;
      if (screen === 'title') updateTitle();
      else if (screen === 'hangar') updateHangar();
      else if (screen === 'briefing') updateBriefing();
      else if (screen === 'play') updatePlay();
      else if (screen === 'pause') updatePause();
      else if (screen === 'results') updateResults();
      input.endFrame();
    }
    const active = screen === 'title' ? demoMission : mission;
    if (active) setStatus(describe(active));
  };
  requestAnimationFrame(frame);
}
