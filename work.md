# TASK FORCE — candidate work items (from the local model, Qwen4)

Scope rules I'm using: single-file or tight edits to existing modules, testable by
opening index.html or running checks/*.cjs, no new toolchains or assets beyond what's
in the repo. Easiest first:

20. Damage-direction HUD chevrons. When hit by an enemy outside your view, arc a
   red wedge toward the attacker's last known position; combat.js keeps a
   recentDamagers ledger but no positions — record the attacker's pos at hit time
   and render fading edge wedges in ui.js that clear on respawn. Verify with a
   Playwright run that gets shot from behind: wedge appears, points rearward, and
   is gone after the next spawn.
21. Floating damage numbers. When a hit lands, pop the damage value above the victim's
   screen position (crits in yellow); merge hits within ~300ms into one total. Wire
   combat.js hit events into a ui.js overlay that projects world positions and clears
   on respawn; verify with Playwright that a burst of shots produces merged floats.
22. Low-ammo amber. When the active magazine drops under roughly a quarter of its size,
    amber-light the ammo counter and play a short dry click once per magazine (re-arm on
    reload or weapon swap); verify Gun Game ladder steps and scavenger pickups don't
    false-trigger it by checking the class in a Playwright run against #ammoBox.
23. End-screen top fragger callout. On the match results screen, badge the row of the
    top fragger (most kills, K/D tie-break) and add one "TOP FRAG — <name>" line to the
    results header; verify in FFA and Gun Game the right combatant wins the badge and
    that it re-picks correctly on rematches.
24. Critical health warning. Below 25% HP, pulse the screen-edge vignette red and loop a
    slow heartbeat thump until healed or killed; re-arm per life, go quiet under reduced
    motion, and verify with a Playwright run that both stop once health regens back up.
25. Hitmarker feedback. When a shot of yours lands damage on an enemy, flash a small
    crosshair hitmarker (solid for the killing blow); fade it within ~300ms and suppress
    under reduced motion; wire combat.js hit/kill events into a ui.js overlay element and
    verify in a Playwright run that firing at a bot lights the marker but missing does not.
26. Spawn protection readout. While the #18a spawn invuln is active, show a slim amber
    shield timer on the HUD; it must vanish the instant firing cancels the protect (same
    rule) and once the 3 s lapse; wire player.spawnProtectT into the ui.js HUD update and
    verify in a Playwright run that the element appears on deploy, hides on first shot, and
    is gone again after a timed run with no shots.
27. Scorebar score pulse. When either team scores, flash that side's scorebar segment
    (brief brightness/scale pulse); reduced motion keeps only the color flash. Verify
    with Playwright by awarding points and watching the matching segment's style change
    on #scorebar without touching the other side.
28. Player multi-kill callout. When the player chains two or more kills within a few
    seconds, pop a brief DOUBLE KILL / TRIPLE KILL banner near the crosshair (amber,
    fades in ~1 s); reuse the per-combatant multi-kill counter from item 15 and stay
    quiet under reduced motion. Verify with Playwright by scripting quick bot kills
    and watching the banner appear, update its label, and clear.
29. Explosion shake. When a grenade, C4, or streak blast goes off near the player,
    kick the camera with a short distance-scaled shake that decays in ~300 ms;
    reduced motion drops it entirely. Wire the blast path in throwables.js into
    a small shake state read by the render loop, and verify in Playwright that
    shaking is non-zero right after a scripted close blast and settles back to
    zero with no pad involvement.

Notes on my odds: items 3, 4, 7 are solid fits for me — mostly reading code,
small targeted edits, verifiable in place. Items 2, 6, 8, 9 need more taste but are doable.
