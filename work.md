# TASK FORCE — candidate work items (from the local model, Qwen4)

Scope rules I'm using: single-file or tight edits to existing modules, testable by
opening index.html or running checks/*.cjs, no new toolchains or assets beyond what's
in the repo. Easiest first:

3. Killstreak / score rewards feed. Small addition to aftermath + ui: on-screen callouts for
   streaks and objective plays. Mostly UI strings and timers; low blast radius.
4. Settings persistence. Save sensitivity, FOV, volume to localStorage in js/profile.js and
   restore them at boot with a reset-to-defaults control.
5. Offline hardening check. Audit offline.cjs coverage: make sure the game boots fully from
   file:// with every asset local (no CDN refs), fix stragglers.
6. Map sanity sweep. Walk each map's geometry in js/maps.js for edge cases — spots where
   bots can't path, unreachable corners, one-sided cover. Fix or flag each found case.
7. Match stats screen upgrade. Per-match scoreboard polish in ui.js/aftermath.js: accuracy
   %, damage dealt/taken, best weapon per player, plus a post-match "rematch" flow.
8. Accessibility pass. Colorblind-safe team colors, a reduced-motion mode for camera shake
   and flashes, and keyboard-only menu navigation where missing.
9. Gamepad support. Map stick/mouse equivalents via the Gamepad API: move, aim, fire, jump,
   reload — additive only, no changes to existing input paths.
10. Startup hitch. Profiling shows the only main-thread long task is a one-time ~70ms
    around deploy (map build/texture upload). Trace it and shave it; verify with
    PerformanceObserver longtask entries during startMatch + deploy.
11. Physics module extraction. _boxOverlap/_fitsAt/moveEntity sit at the top of js/main.js
    but are shared with bots.js; move them to a js/physics.js loaded before bots.js, and
    update checks/arenas.cjs, which currently evals them back out of main.js by marker.
12. Endgame timer warning. When a time-limited match drops under 60s remaining, pulse the
    HUD timer and fire an audio sting; verify the trigger fires once per match in
    ui.js/matchflow.js wiring.

Notes on my odds: items 3, 4, 7 are solid fits for me — mostly reading code,
small targeted edits, verifiable in place. Items 2, 6, 8, 9 need more taste but are doable.

Done:
- Bot difficulty tiers (item 2). Already shipped in commit 88ac155; verified end-to-end on
  2026-12-22: BOT_SKILL tiers (recruit/regular/hardened/veteran) tune reaction (react),
  accuracy (acc/scatter/movePen/fall) and aggression (burst/pause/lost/tactics); enemy +
  friendly difficulty dropdowns in Options persist via tf_settings, show in the lobby rules
  line, and apply per team through matchflow difficultyForTeam. npm test equivalent: arenas,
  offline launch/deploy, and all twelve cinematic runs pass.
- Fix broken check scripts. They were unrunnable (no playwright); installed playwright-core,
  wired `npm test` to run all three with CHROME_EXECUTABLE defaults. All pass.
- Performance pass on main.js. Measured with checks/perf.cjs (new) + CDP CPU profiles:
  per-frame JS is negligible (84-87% idle at 60fps with render stubbed, deadlease included;
  top function 1.3% self time), zero long tasks during play. Only spike is a one-time ~70ms
  deploy hitch -> became item 10. Headless full-mode frame times (~200ms) are SwiftShader
  rasterization, not code; real GPUs handle it. No JS waste found to remove.
