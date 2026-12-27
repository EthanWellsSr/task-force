# TASK FORCE: weapon accuracy

One weapon per session. For that session, be the specialist on that one gun: learn what the real
one looks like, then make the game's version match it. Take the first item in the list. Leave the
other weapons alone.

Commit each change on its own and push it right away. Keep going until you think the gun is perfect, then delete it
from the list, commit, push and stop. If `git log` shows an earlier session already started on this
gun, continue from there.

## What to do for a weapon

1. **Research the real gun first.** Find what makes it recognizable from the shooter's view: overall
   shape and proportions, sights, handguard, receiver, magazine, stock, barrel and muzzle, controls,
   materials and colors. Use reference pictures as well as text.
2. **Take "before" screenshots** and list what is wrong compared with the real gun.
3. **Rebuild what is wrong:**
   - **Iron sights:** the right type of front and rear sight for this gun (post, blade, hood, ears,
     notch, aperture), lined up so that aiming gives a clear, usable sight picture. The gun's body
     must not block the view.
   - **Body:** correct silhouette and proportions, with real parts instead of plain boxes.
   - **Magazine, barrel and stock:** correct shape, size and position.
   - **Materials:** the right metal, polymer or wood in the right places.
   - **Optics:** red dot, holo, ACOG and variable scope each sit properly on this gun's mount, with
     nothing floating, sinking in or blocking the reticle.
   - **Camos:** they cover the right parts of this gun and don't stretch or smear.
4. **Take "after" screenshots** from the hip and aiming, with irons, with each optic it accepts and
   with at least two camos. Compare them with the real gun and fix what still looks wrong.
   Repeat until you can't find anything left to fix.

## Where things are

- Each gun is its own recipe in `VM_RECIPES` in js/viewmodel.js, under the key shown in the list. The
  recipe also builds the gun that bots carry, so check that it still looks right there.
- `VM_OPTIC`, `VM_GRIP` and `VM_HANDS` hold each gun's optic mount, foregrip and hand positions. If
  you move a part, update this gun's entries so hands and attachments still meet it.
- Iron sight parts go through `s` so that an optic hides them. Moving magazine parts go through `m`,
  and pump, slide and bolt parts go through `k`, so the animations keep working.
- Shared code (the optic bodies and reticles, camo patterns, `part()`, `cyl()`) affects every gun.
  Only the shared parts sessions change it. Don't change it for one weapon.
- Don't change damage, recoil, fire rate, zoom, or any other handling numbers.

## Weapons

(Empty. The gun loop takes the first item here.)

## CHINOOK'S REST — realism audit

Ten items on making the downed-chopper town read as a real place instead of hand-drawn blocks. All
are procedural: geometry, canvas textures, shaders. No external assets. Every item must keep
`node checks/arenas.cjs` green (spawn clearance, graph connectivity, no boundary escapes, waypoints
grounded, spawn-to-spawn LOS blocked), and `node checks/perf.cjs` stays in budget for anything that
adds meshes or draw calls. New colliders must not block doorways or spawns; the minimap prints every
collider of height 1.2+ (main.js `buildMinimapBg`), so keep new props low or accept the silhouette.

1. **Furnish the enterable buildings.** Zero interior furniture today, verified by grep. Follow the
   Dead Lease pattern (`p.desk(..., computer)`, cabinets and shelves in arenas.js around 838-846) to
   furnish the main two-story building, the north shop, the corner store and the garage house using
   `p.cabinet`, `p.desk` and shelf planks. Rooms exist for the light bake (`lightRooms`), so props
   should sit inside them. Verify in Playwright that rooms still read as furnished and
   `node checks/arenas.cjs` passes.

2. **Replace the crash-site sprite fire with the volumetric Plume.** The forward wreck burns through
   a puff-sprite plume (`plume()` in arenas.js near 960, called at about 393/222 and for each burning
   tenement). js/plume.js already builds real shader volumetrics — it is currently only used by
   nuke.js:272. Swap or supplement the fire plumes at the two wreck groups with Plume volumes so the
   smoke rises, curls and thins instead of cycling eight sprite phases. Watch frame time via
   `node checks/perf.cjs`.

3. **Rebuild the rotor blades.** Both wrecks use plain thin boxes (5.6 x .07 x .42) for blades, which
   is why they read as drawn-on lines. Give each blade a tapered root-to-tip chord, a slight pitch
   twist along its length and a rounded tip; bend one of the forward-wreck blades down onto the sand
   and scatter fragments near the torn tail at about (397.9, 245.5). Keep colliders where they are or
   update them consistently.

4. **Scatter a real debris field around the crash.** Between the forward fuselage (about
   (389.4, 201.5)) and the torn tail there is almost nothing on the ground except soot decals. Add
   scattered panels, strut pieces, seat fragments and cargo remnants using `p.container()` (with its
   cargo markings option) and MapKit `trim` batching so draw calls stay low. Nothing may block the
   graph waypoints or spawn LOS; run `node checks/arenas.cjs`.

5. **Mark the airframe as a real aircraft.** The hull is bevel boxes with flat color. Add unit
   markings, stencils and panel lines to the fuselage via canvas-textured placards on the trim pass —
   tail number, faded squadron roundel or stripe, rivet seams along the belly. Keep it procedural
   (canvas drawing), matching the house style of `placard` in scenery.js.

6. **Charring and embers on the burning tenements.** Three blocks burn with orange glow panels. Add
   charred facade banding under the windows, scorch streaks running down from each opening, and an
   ember flicker driven by the existing `updateSmoke` hook (main.js:1674) so the fire breathes. No new
   colliders above doorway or graph height.

7. **Sand drifts against every wall.** Chinook's Rest is flat sand to the boundary while Derrick
   Dunes has a real dune mesh beyond bounds. Pile low, wind-shaped drifts of sand against tenement
   walls and along the boundary using the same approach as the Derrick Dunes horizon work, plus a
   few deeper drifts inside the town where the wind would bank. Must not seal doorways or block spawn
   LOS — `node checks/arenas.cjs` is the gate.

8. **Dress out the market stalls and arcade.** Six stalls are canopies over plain produce boxes. Add
   striped awnings (canvas texture), more varied goods under the tables, crates stacked behind them
   (`p.container()`), and hand-painted stall signs on placards. Extend into the angled arcade with a
   few wall-mounted notices so the walkways read as commerce, not geometry.

9. **Sign the town.** Dead Lease returns `signs:` and `clock:` entries and scenery.js:495 renders them
   via `officeSigns`. Give Chinook's Rest a gate sign naming CHINOOK'S REST (maps.js:738 holds the
   display name), plus storefront placards on the shop row. Either generalize the scenery.js desert
   branch or build the placards locally in arenas.js — check the consumer before changing shared code.

10. **Enrich the palm court.** The palms and shrubs sit in bare sand. Give them planters, a low shade
    structure, benches and scattered debris consistent with an abandoned town center; keep anything
    walkable-adjacent below collider height or registered carefully so `node checks/arenas.cjs` still
    finds clear lanes between waypoints. Verify the court reads lived-in-but-gone in Playwright.

11. **Burn out some cars.** MapKit's `car()` (maps.js:576) already takes a `burnt` option, and none of
    the ten parked cars at arenas.js:1240-1241 use it. Turn three or four into burnt hulks — blackened
    shell, sagged roof, hollow where glass was — and park one blocking a street corner as cover.
    Colliders must still match the wheels and body; `node checks/arenas.cjs`.

12. **Fuel fire under the torn tail.** The forward wreck burns but the tail group at about (397.9,
    245.5) does not. Add a Plume volume for a pooling fuel fire beneath it plus a scorch decal ring in
    the same style as the `burns` batch at arenas.js:1095-1096, and drive flicker from `updateSmoke`.
    Check `node checks/perf.cjs` with two Plumes running.

13. **Rotor-wash scour marks.** The sand under the forward rotor hub is as clean as everywhere else.
    Add a radial scrape pattern — darker, slightly displaced sand with streaks pointing away from the
    impact — as an InstancedMesh decal batch alongside the soot at arenas.js:1097. Decals only; no
    collider, no graph effect.

14. **Debris trail between fuselage and tail.** The two wreck groups sit about 45 m apart with
    nothing between them but soot. Lay a separation-path trail of small fragments — panel shards,
    wire runs, rivet strips, one detached skid — thinning as distance grows. Keep every fragment
    low or spaced so the graph still routes; `node checks/arenas.cjs`.

15. **Cockpit interior through the glass.** The forward cockpit block at arenas.js:1032 (0x222e34) is
    a solid dark box, so you see nothing through it. Add an instrument panel silhouette, seat frame
    and control column visible behind transparent glazing, matching the existing cabin-tube detail at
    1044-1057. Do not change any collider.

16. **Cargo spilled from the ramp.** The forward fuselage has a cargo area but nothing around it.
    Add pallet fragments, strapped crates (`k.crate` with varied sizes) and one torn-open container
    (`p.container` hollow option) spilling toward the sand near the aft end. Keep doorways, spawns
    and graph lanes clear.

17. **Boarded windows.** Every tenement window is intact glass or hot panel. Board a third of them
    with diagonal plywood planks using the registered `plywood` finish kind — one plank per opening,
    varied angles, some freshly nailed, some pried loose. Batch through trim so no new mesh per panel.

18. **Doors that have seen better days.** Wall gaps are clean voids. Add door frames and hinges to a
    sample of them; hang one door off its lower hinge, wedge another open with a crate, plank one
    doorway shut entirely — but never seal a passage the graph needs. Verify lanes in
    `node checks/arenas.cjs`.

19. **Utility poles and sagging wires.** Two main streets run through town with no poles anywhere.
    Add wooden poles at corners and catenary cables between them (thin tube or line geometry). Visual
    only: no colliders, no mesh intersections with buildings, nothing that reads as an obstacle to
    spawn LOS.

20. **Laundry lines.** Ropes strung between tenement walls with a few cloth rectangles hanging, swaying
    slightly on the `updateSmoke` time so the town still has occupants who left in a hurry. Keep every
    rope above head height and out of graph lanes; no colliders.

21. **Street lighting.** Lamps exist only indoors (`lamp()` at arenas.js:1148-1152). Add exterior lamp
    posts along the square, the main street and the arcade front, pushing positions into `p.lamps` so
    the existing interior-lighting pass picks them up. Check that the extra lamps stay inside budget
    (`node checks/perf.cjs`) and do not create bright pockets that break the even desert look.

22. **A beacon still blinking.** Put a small red emissive strobe on the forward wreck's nose pylon or
    the tail stub, pulsing on `updateSmoke`'s clock — an emergency beacon that outlived its crew. Emissive
    only, no collider, verify it reads from both spawn clusters in Playwright.

23. **Water tower landmark.** `p.waterTower()` (arenas.js:249) exists and Dead Lease uses it twice;
    Chinook's Rest has no vertical landmark besides tenements. Site one on the high east side where its
    silhouette reads from both spawn clusters, legs clear of graph lanes. Expect a taller minimap
    profile — check `buildMinimapBg` still reads the town.

24. **Fuel depot by the garage house.** Group `p.tank()` drums (arenas.js:260) with rust-streaked
    `k.barrel` rows and drip stains into a small depot story near the south shops, one tank on its side
    with a stain field beneath. Colliders only where the tanks stand; barrels can stay decorative.

25. **An abandoned flatbed.** `p.truck()` (arenas.js:285) is unused here. Park one tilted against a wall
    by the south shops, cargo pallets tumbled off the bed onto the sand, bed half-empty. Its collider
    must not pinch any doorway or lane — run `node checks/arenas.cjs`.

26. **Paved plaza at the approach.** The town center is all raw sand and road patches (`floor()` at
    arenas.js:942-944). Lay cracked tile paving in front of the main building using the already
    registered `tile` finish (arenas.js:939), with broken edges, missing tiles and sand drifted between
    them. Floor only — no collider, no height change.

27. **Rebar and rubble in the shelled house.** The half-roofless west house (storey call at
    arenas.js:1189-1191) has clean slab edges where the shell took the roof. Add rebar prongs curling
    out of the broken edges, a rubble pile under the missing half, and dust drifts against the remaining
    walls. Keep the three door gaps (312, 329, 226) passable in `node checks/arenas.cjs`.

28. **Sand blown indoors.** Wind that banks drifts outside should also creep in: low piles against
    interior door thresholds, window sills and stair bases inside the enterable buildings. Keep every
    pile below walkable clearance so waypoints still ground — verify with `node checks/arenas.cjs`.

29. **Tire tracks leaving town.** Skid arcs and two-track ruts in the sand leading from the square
    toward the boundary, fading with distance — the last vehicles out. Canvas-texture decal batch like
    the soot at arenas.js:1097; decals only, no collider.

30. **Wind-blown dust sheets.** A few long, low, semi-transparent quads streaming across open ground in
    one consistent direction (matching the plume drift at arenas.js:973) give the air movement the still
    sprites lack. Instanced, additive-free, perf-checked via `node checks/perf.cjs`.

31. **Dust motes in the light shafts.** Sparse additive points drifting inside the main building's stair
    well (the `up`/`up2` openings at arenas.js:1169-1170) and the shelled house's roofless half — sunlight
    through holes should carry visible dust. Tiny point count so `node checks/perf.cjs` stays flat.

32. **Broken glass at the bases.** Below the boarded or shattered tenement windows from item 17, add
    shard clusters on the ground: small dark triangles catching the sun. Visual only, under collider
    height, batched through trim.

33. **Impact damage on the crash-facing walls.** Walls that faced the helicopter should show it: plaster
    spall patches with darker underlayer, shallow crater dents and soot streaks concentrated on the
    northeast faces of the tenements near the wreck line. Trim-panel decals plus color variation; do not
    thin any collider wall.

34. **Tarps over the arcade.** The angled arcade (arenas.js:1213-1236) has bare columns and arches.
    Stretch sagging tarp canopies between the arches — canvas-textured geometry or curved strips, one
    torn with a flap hanging. Nothing may hang below head clearance in the walkable lane; verify in
    `node checks/arenas.cjs` and Playwright.

35. **Street furniture on the square.** Benches, dumpsters, a leaning news stand and a few planters around
    the crash-side square and arcade front, in the desert palette from arenas.js:931-933. Low colliders or
    purely decorative; lanes between waypoints must survive (`node checks/arenas.cjs`).

36. **Clutter on the tenement roofs.** The tenement tops (roofs added at arenas.js:985-988) are empty.
    Add water tanks, patched tarps, satellite dishes and drying racks — nothing that creates an unreachable
    sealed pocket or alters the graph; confirm roof areas still behave in `node checks/arenas.cjs`.

37. **A dead palm.** One of the six palms near the court (arenas.js:1261) should be broken — snapped trunk,
    fronds scattered on the sand below, stump darkened. Its collider shrinks to the stump; make sure no
    waypoint relied on it for cover by re-running `node checks/arenas.cjs`.

38. **Worn paths between destinations.** Habitual routes should show: slightly different-colored dirt from
    stalls to spawns, from cars to doors, worn narrower where the crowd crossed. Use extra `floor()` patches
    or tinted decals at road level — no geometry, so the graph is untouched by construction.
