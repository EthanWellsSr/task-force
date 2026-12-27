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
