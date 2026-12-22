# TASK FORCE — Browser Team Deathmatch vs Bots

A fast, close-quarters browser FPS with bots. No install, no build step.

### ▶ [Play it here](https://ethanwellssr.github.io/task-force/)

## How to play

**Option 1:** Play in your browser at the link above.

**Option 2:** Double-click `index.html` — it runs straight from the file.

**Option 3:** Serve it locally:

```
cd task-force
python3 -m http.server 8642
```

Then open http://localhost:8642 in Chrome/Safari/Firefox.

Pick a game mode in the lobby, click a map, choose a class, and hit DEPLOY. In Gun Game
the weapon ladder replaces class selection. Click the game once to capture your mouse.
On the loadout screen, `1`-`5` picks a class and `Enter` deploys.

## Controls

| Input | Action |
|---|---|
| WASD | Move |
| Mouse | Aim |
| Left click | Fire |
| X | Aim down sights (toggle) |
| Right click (hold) | Aim down sights (mouse users) |
| Shift + W | Sprint |
| Space | Jump |
| C | Crouch (toggle) |
| Z | Prone (toggle) |
| R | Reload |
| 1 / 2 or Q | Swap weapon |
| V | Melee knife |
| F | Lethal equipment |
| T | Tactical equipment |
| G | Deploy banked killstreak |
| 3 | Cycle banked killstreaks |
| Tab (hold) | Scoreboard |
| Esc | Pause |

## Features

- **Game modes** — Team Deathmatch (Task Force vs Spetsnaz, first to the score limit,
  default 75, or 10 minutes), Free-for-All, and Gun Game (climb the weapon ladder)
- **Progression** — persistent Level 1-20 profile, XP recap, unlock summaries,
  locked Create-a-Class rows, and dev tools for progression testing. Primary weapons
  unlock by ranking up their category, secondaries share one rank, and attachments
  and camos unlock per weapon
- **Create-a-Class** — 5 editable slots (saved in your browser), 29 weapons
  - *Assault rifles:* M4A1, FN SCAR-H, AK-47, Remington ACR, Tavor TAR-21, FAMAS, FN FAL, FN F2000
  - *SMGs:* HK MP5K, HK UMP45, KRISS Vector, FN P90, MAC-10
  - *LMGs:* RPD, M240, HK MG4, M60E4
  - *Shotguns:* Remington 870 MCS, Atchisson AA-12, Franchi SPAS-12
  - *Sniper rifles:* CheyTac M200, Barrett M82
  - *Marksman rifles:* M14 EBR
  - *Sidearms:* HK USP45, Desert Eagle, Beretta M9, Glock 18
  - *Melee:* Tomahawk (throwable)
  - *Special:* Crossbow
  - plus attachments (red dot, holographic, ACOG, variable zoom scope,
    compensator, suppressor, foregrip, quickdraw, laser, extended mags, and camos)
- **Equipment** — lethal choices (frag, Semtex, C4, claymore, throwing knife)
  and tactical choices (stun, smoke, decoy, snapshot, flashbang)
- **Perks** — 3 tiers: Marathon / Sleight of Hand / Scavenger / Arsenal /
  Hardline, Stopping Power / Lightweight / Cold-Blooded, Steady Aim / Ninja /
  Commando
- **Killstreaks** — selectable UAV, Counter-UAV, Care Package, Precision
  Airstrike, Napalm Strike, plus the special Tactical Nuke
- **Bots** — 4 difficulty levels (Options menu), they patrol, hunt, strafe, and use the killfeed like you do
- **Maps** — Tsar Taverns, Derrick Dunes, Freightlock, Breachworks, Dead Lease, and Chinook's Rest
- **Options** — match rules, rebindable keys, separate aiming sensitivity, field of view,
  HUD size, full screen, and crosshair color, all reachable from the pause menu
- Health regen, hitmarkers, headshots, killfeed, minimap (enemies show when they fire),
  fixed and variable scope sway (hold Shift to steady), damage direction indicator

## Local checks

```
node checks/offline.cjs
```

This opens `index.html` straight from the file in headless Chrome with the network off.
It covers the lobby, options, class editor, HUD, pause and match results, plus weapon animations,
soldier poses and GPU memory leaks. No web server is needed.

It requires Node and Playwright. If they aren't found automatically, point to them:

- `PLAYWRIGHT_REQUIRE` - path to the `playwright` module
- `CHROME_EXECUTABLE` - path to a Chrome or Chromium binary

Built with Three.js (bundled locally, MIT licensed). Everything else is hand-rolled vanilla JS.

---

*This is a non-commercial educational project.*
