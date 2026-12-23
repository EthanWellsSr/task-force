# TASK FORCE: weapon accuracy

One weapon per session. For that session, be the specialist on that one gun: learn what the real
one looks like, then make the game's version match it. Take the first item in the list. Leave the
other weapons alone.

Shared parts are listed before the weapons because every gun uses them;
they have their own instructions in the list.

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

1. Camo patterns (`camos`): every camo in `VM_CAMOS`. Each one must look like its name (tiger has
   stripes, digital has pixels, hex has hexagons, and so on) instead of blotches or one flat color.
   Get the colors, pattern size and finish right, with no stretching or smearing. Keep gold
   pattern-free. Check each camo on at least a rifle, a pistol and a sniper.
   **Status:** the patterns are written and committed. Tiger, digital and hex show correctly on the
   AK-47, and tiger on the M4A1, USP and Barrett, in the test browser and on a real graphics card. The
   "flat gold tiger" problem is gone, so don't debug it again. What's left: look at the other camos
   with shots/shoot.cjs, fix only what looks wrong, run the full npm test, then finish this item.

## Weapons

### Assault rifles
2. M4A1 (`m4a1`)
3. FN SCAR-H (`scar`)
4. AK-47 (`ak47`)
5. Remington ACR (`acr`)
6. Tavor TAR-21 (`tar21`)
7. FAMAS (`famas`)
8. FN FAL (`fal`)
9. FN F2000 (`f2000`)

### SMGs
10. HK MP5K (`mp5k`)
11. HK UMP45 (`ump45`)
12. KRISS Vector (`vector`)
13. FN P90 (`p90`)
14. MAC-10 (`mac10`)

### LMGs
15. RPD (`rpd`)
16. M240 (`m240`)
17. HK MG4 (`mg4`)
18. M60E4 (`m60`)

### Shotguns
19. Remington 870 MCS (`r870`)
20. Atchisson AA-12 (`aa12`)
21. Franchi SPAS-12 (`spas12`)

### Sniper and marksman rifles
22. CheyTac M200 Intervention (`intervention`)
23. Barrett M82 (`barrett`)
24. M14 EBR (`m14`)

### Handguns
25. HK USP45 (`usp`)
26. Desert Eagle (`deagle`)
27. Beretta M9 (`m9`)
28. Glock 18 (`g18`)

### Special
29. Crossbow (`crossbow`)
30. Tomahawk (`tomahawk`): no sights, optics or recipe. It is built by `buildAxeViewModel`.
