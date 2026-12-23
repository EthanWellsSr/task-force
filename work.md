# TASK FORCE — candidate work items (from the local model, Qwen4)

Scope rules I'm using: single-file or tight edits to existing modules, testable by
opening index.html or running checks/*.cjs, no new toolchains or assets beyond what's
in the repo. Easiest first:

58. Combat record ignores personal bests. The record dialog (showRecord,
    js/ui.js) lists twelve lifetime totals, but since the profile started
    tracking per-match direct-kill and headshot maxima (Profile.bests), no
    screen ever surfaces a single one — your best match ever reads exactly
    like a mediocre one in the only stats view the game has. Add two rows to
    the combat-record grid — 'Best match kills' and 'Best match headshots'
    from Profile.load().bests, zero until a committed match sets a record —
    styled like the existing rows; verify in Playwright that seeded bests
    render on both rows with their numbers, a fresh profile shows zeros, and
    hand-edited junk bests coerce to zero instead of rendering NaN.

59. Armed C4 tell. A remote charge sticks silently once it leaves the hand —
    a throw that lands behind cover gives no live cue that a detonation waits
    on the same key, and C4's help text is a one-time line, not state (#46
    gave the tomahawk an amber THROWN chip beside the ammo block for exactly
    this). While a player-owned remote charge is live (in flight or stuck),
    pin a static amber "C4 ARMED — [detonate]" chip beside the ammo block;
    clear it the instant the charge detonates, despawns with the owner's death
    (P43), or the match resets. Static so reduced motion changes nothing;
    verify in Playwright that throwing C4 raises exactly one chip, detonating
    clears it, dying mid-throw clears it, and an idle loadout stays quiet.

60. Care-package content preview. A friendly crate marks itself on the minimap
    as a gold square, but its contents stay sealed until pickup — claimCarePackage
    (js/streaks.js) is the first place the reward name ever appears, so crossing
    half the map toward an unknown box can land you on ammo when you were hoping
    for a UAV. While any friendly package is within ~30 m, pin one small chip
    beside the streak tag reading "PACKAGE: <reward name>" for the nearest one
    (pkg.reward.name), refreshing as packages are claimed or expire; static text
    so reduced motion changes nothing; verify in Playwright that an injected
    friendly package raises exactly one chip with its reward name, stepping out
    of range or claiming it clears the chip, and enemy-only packages stay quiet.

61. Smoke-in tell. Smoke blocks sight lines past two metres of dense cloud
    (SMOKE_SEE_THROUGH in js/throwables.js) and bots treat that the same way,
    but a player wrapped in their own or an enemy's cloud gets no signal at all —
    crosshair name-IDs fail silently and vision cuts out with nothing explaining
    why. While the player's eye point sits inside any active smoke cloud, pin one
    small static "IN SMOKE" tag near the bottom of the HUD and hide it the moment
    they step out or the cloud dissipates; static text so reduced motion changes
    nothing; verify in Playwright that dropping a synthetic cloud around the
    player raises exactly one tag, stepping out of its radius clears it, and no
    cloud leaves the tag dark.

62. Live accuracy chip during a match. The per-match hit counters are live —
    shotsFired ticks in js/main.js and hits per trigger pull in js/combat.js,
    reset each match by js/matchflow.js — but they only surface afterwards via
    UI.accPct on the scoreboard, so mid-fight a spray that is flying wide gives
    no read at all. While the player has fired at least one shot this match, pin
    one small static chip beside the streak tag reading "ACC <pct>%" from those
    counters, updating as shots land or miss; hide it before the first shot and
    on match reset so a fresh lobby never shows a stale number; text is static
    so reduced motion changes nothing; verify in Playwright that firing four
    rounds with one registered hit raises a chip reading 25%, an untouched player
    stays chip-less, and clearing the counters hides it again.

63. Equipped-perk readout during a match. Perks are picked three-deep on the
    loadout screen (PERKS in js/weapons.js, committed into player.perks) but
    nothing mid-match says which ones are running — ninja's quieter steps,
    hardline's discounted streaks, scavenger's corpse dots all fire invisibly,
    and the only place a loadout ever lists them again is the post-match profile
    card. Pin one small static chip near the vitals block listing the equipped
    perk names (perkById lookups, tier order) for as long as the match runs;
    perks never change mid-match so it can render once at deploy and hide when
    the set empties; text-only so reduced motion needs no path; verify in
    Playwright that committing one perk per tier raises a chip naming all three,
    an empty perk set stays dark, and names map through perkById rather than raw
    ids.

64. Reduced-motion paths for the two infinite HUD pulses. Nearly every animated
    cue already has a reduced-motion story — text-only chips need none, and the
    scorebar and next-streak flashes keep color-only .rm twins when settings.
    reducedMotion is on (ui.js) or prefers-reduced-motion fires (style.css).
    But two animations loop forever with no gate at all: #nukeCountdown's
    nukePulse dips its opacity every second while a nuke is inbound — the most
    important readout in the match, pulsing at the player the whole countdown —
    and #fragDanger.urgent's fragDangerPulse is a hard .28 s steps(2) strobe
    while a grenade closes in. Add house-style .rm twins for both: static text
    for the countdown, a slow gentle dip instead of the fast strobe for the
    danger tag, wired the same way ui.js already adds 'rm' per element under
    settings.reducedMotion; verify in Playwright that with the setting on the
    countdown goes static and the strobe slows to a dip while both states are
    live, and that turning it off restores the original loops.

65. CUAV jam-window readout for the deployer. Buying a Counter-UAV opens a
    15 s window where enemy bots lose all gunfire intel (deployCounterUav
    writes G.jamUntil/jamTeam, js/streaks.js) — the push timing that window
    buys is exactly what a deployer needs to know, yet the only cue is one
    audio sting: #jamTag lights when YOUR comms jam (#56 now counts it down),
    and since bots never deploy streaks your own enemy-side jam gets no readout
    at all. While a jam window is live that does NOT affect you
    (G.jamUntil > G.time and !commsJammed(player)), pin one small amber chip in
    the #streaks block reading "CUAV JAM nS" ticking from G.jamUntil — same
    per-frame slot as the UAV uptime chip, hidden the instant the window lapses
    or your own comms jam (#jamTag owns that readout), and FFA's all-lobby jam
    counts since you deploy into it unharmed; text-only so reduced motion needs
    no path; verify in Playwright that a real KILLSTREAKS.cuav.deploy() raises
    the chip with a plausible countdown, an expired window hides it, your own
    jammed side suppresses it, and a fresh match stays quiet.

66. Team alive-count tell on the scorebar. The scorebar shows each side's
    points but never how many of them are still standing — knowing whether
    you're down to three against five is the difference between pushing and
    holding, yet nothing reads it out anywhere (G.bots carries every bot's
    alive flag and team; only your own vitals speak for themselves). In
    team-play modes pin one small count per segment with the living heads on
    that side — surviving bots plus you while alive — refreshed as kills and
    respawns move it, hiding entirely in FFA and gun game where every
    combatant scores their own line; static text so reduced motion needs no
    path; verify in Playwright that a TDM deploy shows the full roster counts,
    killing or deactivating one bot decrements exactly that side's count while
    the other stays put, your own death drops your side by one, and FFA never
    shows one.


Notes on my odds: items 3, 4, 7 are solid fits for me — mostly reading code,
small targeted edits, verifiable in place. Items 2, 6, 8, 9 need more taste but are doable.
