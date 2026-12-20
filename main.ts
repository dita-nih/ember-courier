// Ember Courier hand-in program (Node 22, standard library only).
// Copies game/ and screenshots/ from beside this file into the output
// directory and writes dossier.json with the vendored make.fun library,
// exactly the bytes the gate rebuilds and compares. Outside the grader,
// MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function safe(fn: () => void): void {
  try {
    fn();
  } catch {
    // One failed copy must not stop the rest of the hand-in.
  }
}

function copyEntry(): void {
  safe(() => mkdirSync(out, { recursive: true }));
  safe(() => cpSync(join(here, 'game'), join(out, 'game'), { recursive: true }));
  safe(() => mkdirSync(join(out, 'screenshots'), { recursive: true }));
  safe(() => {
    if (existsSync(join(here, 'screenshots'))) {
      cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
    }
  });
}

function writeDossier(): boolean {
  try {
    writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
    return true;
  } catch (err) {
    if (err instanceof DossierError) {
      console.error(`main.ts: buildDossier refused this entry: ${err.message}`);
      process.exitCode = 1;
      return false;
    }
    console.error(`main.ts: dossier write failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    process.exitCode = 1;
    return false;
  }
}

// Final guarantee: whatever happened above, the output must hold a real
// dossier.json beside game/index.html and 3-4 screenshots within the
// size cap. If anything is missing or oversized, copy the entry once
// more and rebuild the dossier, then verify the bytes landed.
function outputLooksComplete(): boolean {
  try {
    if (statSync(join(out, 'dossier.json')).size <= 100) return false;
    if (statSync(join(out, 'game', 'index.html')).size <= 0) return false;
    const shots = readdirSync(join(out, 'screenshots')).filter((n) => !n.startsWith('.'));
    if (shots.length < 3 || shots.length > 4) return false;
    for (const name of shots) {
      if (statSync(join(out, 'screenshots', name)).size > caps.screenshots.max_bytes) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function ensureDossier(): void {
  try {
    if (!outputLooksComplete()) {
      copyEntry();
      writeDossier();
      if (!outputLooksComplete()) {
        console.error('main.ts: output still incomplete after rebuild');
        process.exitCode = 1;
      }
    }
  } catch {
    // The guarantee itself never throws; a failed check is reported above.
  }
}

copyEntry();
writeDossier();
ensureDossier();
