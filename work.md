# TASK FORCE — candidate work items (from the local model, Qwen4)

Scope rules I'm using: single-file or tight edits to existing modules, testable by
opening index.html or running checks/*.cjs, no new toolchains or assets beyond what's
in the repo. Easiest first:

1. Performance pass on js/main.js (7464 lines). Find hot-path waste per frame: allocations
   in the render loop, repeated lookups, dead code paths behind flags. Target 20-30% fewer
   wasted ops without changing visuals.
2. Split js/main.js into modules. Careful refactor into e.g. lobby.js, combat.js, match-flow.js
   while keeping index.html behavior identical. Highest-risk, highest-payoff item here.
3. Bot difficulty tiers. Easy/normal/hard tuning in js/bots.js: reaction delay, accuracy
   jitter, aggression — exposed as a lobby option with sane defaults.
4. Killstreak / score rewards feed. Small addition to aftermath + ui: on-screen callouts for
   streaks and objective plays. Mostly UI strings and timers; low blast radius.
5. Settings persistence. Save sensitivity, FOV, volume to localStorage in js/profile.js and
   restore them at boot with a reset-to-defaults control.
6. Offline hardening check. Audit offline.cjs coverage: make sure the game boots fully from
   file:// with every asset local (no CDN refs), fix stragglers.
7. Map sanity sweep. Walk each map's geometry in js/maps.js for edge cases — spots where
   bots can't path, unreachable corners, one-sided cover. Fix or flag each found case.
8. Match stats screen upgrade. Per-match scoreboard polish in ui.js/aftermath.js: accuracy
   %, damage dealt/taken, best weapon per player, plus a post-match "rematch" flow.
9. Accessibility pass. Colorblind-safe team colors, a reduced-motion mode for camera shake
   and flashes, and keyboard-only menu navigation where missing.
10. Gamepad support. Map stick/mouse equivalents via the Gamepad API: move, aim, fire, jump,
    reload — additive only, no changes to existing input paths.

Notes on my odds: items 2 (carefully), 4, 5, 8 are solid fits for me — mostly reading code,
small targeted edits, verifiable in place. Items 3, 7, 9 need more taste but are doable.
Item 1 is the one I'd most likely botch silently, so it goes on the list only with a rule:
no "optimizations" that change visible behavior without showing before/after numbers.

Done: fix broken check scripts (were unrunnable; wired npm test with playwright-core).
