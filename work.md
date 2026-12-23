# TASK FORCE: weapon accuracy

One weapon per session. For that session, be the specialist on that one gun: learn what the real
one looks like, then make the game's version match it. Take the first item in the list. Leave the
other weapons alone.

The first two items are shared parts, not weapons: they get finished first because every gun uses
them. They have their own instructions in the list.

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

## Shared parts

1. Optics (`optics`): the red dot, holo, ACOG and variable scope, plus the snipers' built-in scope.
   Research the real ones. Give each a real housing, mount, lenses and reticle, with clear glass
   you can aim through. Keep the reticles on the exact point of aim, and the zoom and handling
   numbers the same. Check each optic on at least one gun from every class, from the hip and aiming.
2. Camo patterns (`camos`): every camo in `VM_CAMOS`. Each one must look like its name (tiger has
   stripes, digital has pixels, hex has hexagons, and so on) instead of blotches or one flat color.
   Get the colors, pattern size and finish right, with no stretching or smearing. Keep gold
   pattern-free. Check each camo on at least a rifle, a pistol and a sniper.

## Weapons

### Assault rifles
3. M4A1 (`m4a1`)
4. FN SCAR-H (`scar`)
5. AK-47 (`ak47`)
6. Remington ACR (`acr`)
7. Tavor TAR-21 (`tar21`)
8. FAMAS (`famas`)
9. FN FAL (`fal`)
10. FN F2000 (`f2000`)

### SMGs
11. HK MP5K (`mp5k`)
12. HK UMP45 (`ump45`)
13. KRISS Vector (`vector`)
14. FN P90 (`p90`)
15. MAC-10 (`mac10`)

### LMGs
16. RPD (`rpd`)
17. M240 (`m240`)
18. HK MG4 (`mg4`)
19. M60E4 (`m60`)

### Shotguns
20. Remington 870 MCS (`r870`)
21. Atchisson AA-12 (`aa12`)
22. Franchi SPAS-12 (`spas12`)

### Sniper and marksman rifles
23. CheyTac M200 Intervention (`intervention`)
24. Barrett M82 (`barrett`)
25. M14 EBR (`m14`)

### Handguns
26. HK USP45 (`usp`)
27. Desert Eagle (`deagle`)
28. Beretta M9 (`m9`)
29. Glock 18 (`g18`)

### Special
30. Crossbow (`crossbow`)
31. Tomahawk (`tomahawk`): no sights, optics or recipe. It is built by `buildAxeViewModel`.
