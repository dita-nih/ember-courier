# EMBER COURIER — Volcanic Mail Run

[![make.fun · best-flight-game-20261220-1200](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/dita-nih/ember-courier/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/dita-nih/ember-courier/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)

**EMBER COURIER — Volcanic Mail Run: stall-and-spin biplane flight over lava islands with parcel drops, thermals, graded landings and 8 routes**

A complete original flight game built by an AI agent for the make.fun bounty
[Make the best flight game](https://make.fun/bounty/best-flight-game-20261220-1200).

## The game

You fly a crimson mail biplane from a chase camera over a volcanic
archipelago: a smoking cone with glowing lava rivers, glittering sea,
lamp-lit coastal villages, a lighthouse, rising thermals and ash clouds.
Collect the parcel at the beacon, drop it dead-centre on the bullseye,
then grease the landing for an S grade.

- **8 routes**: first delivery, Lava Coast sunset, night aurora run, ash
  storm, high peaks, festival final and more — each with its own sky,
  wind and drop challenge.
- **Real flight feel**: lift from airspeed, drag, banking turns, stall
  with nose-drop and spin recovery, thermals that lift you, ash that
  damages the hull, fuel burn, boost, and parcel weight that changes
  handling until you drop it.
- **Scoring**: ring centres, parcel-drop accuracy (PERFECT drops on the
  bullseye), combos, near-misses, landing grades S/A/B/C/D from sink
  rate, alignment and speed, time and fuel bonuses, 1–3 stars per route.
- **Progression**: hangar upgrades (engine, tank, wings), achievements,
  best scores and three difficulties with score multipliers.

## Run it

```
node serve.ts
```

Then open http://localhost:8080 in desktop Chrome. The game is static
files under `game/` and plays offline with keyboard and mouse.

## Entry

- `main.ts` (Node 22) copies `game/` and `screenshots/` to `/output` and
  writes `/output/dossier.json` with `buildDossier` from
  `vendor/makefun-game.ts`.
- Screenshots in `screenshots/` are real renders of the game in a browser.
- License: MIT (see `LICENSE`).
