# TASK FORCE — candidate work items (from the local model, Qwen4)

Scope rules I'm using: single-file or tight edits to existing modules, testable by
opening index.html or running checks/*.cjs, no new toolchains or assets beyond what's
in the repo. 10 ideas, easiest first:

1. Fix any broken check scripts. Run `checks/arenas.cjs`, `cinematics.cjs`,
   `offline.cjs` and repair whatever fails. Cheap verification that everything still works.
2. Performance pass on js/main.js (7464 lines). Find hot-path waste per frame: allocations
   in the render loop, repeated lookups, dead code paths behind flags. Target 20-30% fewer
   wasted ops without changing visuals.
3. Split js/main.js into modules. Careful refactor into e.g. lobby.js, combat.js, match-flow.js
   while keeping index.html behavior identical. Highest-risk, highest-payoff item here.
4. Bot difficulty tiers. Easy/normal/hard tuning in js/bots.js: reaction delay, accuracy
   jitter, aggression — exposed as a lobby option with sane defaults.
5. Killstreak / score rewards feed. Small addition to aftermath + ui: on-screen callouts for
   streaks and objective plays. Mostly UI strings and timers; low blast radius.
6. Settings persistence. Save sensitivity, FOV, volume to localStorage in js/profile.js and
   restore them at boot with a reset-to-defaults control.
7. Offline hardening check. Audit offline.cjs coverage: make sure the game boots fully from
   file:// with every asset local (no CDN refs), fix stragglers.
8. Map sanity sweep. Walk each map's geometry in js/maps.js for edge cases — spots where
   bots can't path, unreachable corners, one-sided cover. Fix or flag each found case.
9. Match stats screen upgrade. Per-match scoreboard polish in ui.js/aftermath.js: accuracy
   %, damage dealt/taken, best weapon per player, plus a post-match "rematch" flow.
10. Accessibility pass. Colorblind-safe team colors, a reduced-motion mode for camera shake
    and flashes, and keyboard-only menu navigation where missing.

Notes on my odds: items 1, 3 (carefully), 6, 7, 9 are solid fits for me — mostly reading code,
small targeted edits, verifiable in place. Items 4, 5, 8 need more taste but are doable.
Item 2 is the one I'd most likely botch silently, so it goes on the list only with a rule:
no "optimizations" that change visible behavior without showing before/after numbers.
