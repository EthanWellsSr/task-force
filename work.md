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
1. **Take "before" screenshots** and list what is wrong compared with the real gun.
2. **Rebuild what is wrong:**
   - **Iron sights:** the right type of front and rear sight for this gun (post, blade, hood, ears,
     notch, aperture), lined up so that aiming gives a clear, usable sight picture. The gun's body
     must not block the view.
   - **Body:** correct silhouette and proportions, with real parts instead of plain boxes.
   - **Magazine, barrel and stock:** correct shape, size and position.
   - **Materials:** the right metal, polymer or wood in the right places.
   - **Optics:** red dot, holo, ACOG and variable scope each sit properly on this gun's mount, with
     nothing floating, sinking in or blocking the reticle.
   - **Camos:** they cover the right parts of this gun and don't stretch or smear.
3. **Take "after" screenshots** from the hip and aiming, with irons, with each optic it accepts and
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

### Assault rifles
1. FN SCAR-H (`scar`)
2. AK-47 (`ak47`)
3. Remington ACR (`acr`)
4. Tavor TAR-21 (`tar21`)
5. FAMAS (`famas`)
6. FN FAL (`fal`)
7. FN F2000 (`f2000`)

### SMGs
8. HK MP5K (`mp5k`)
9. HK UMP45 (`ump45`)
10. KRISS Vector (`vector`)
11. FN P90 (`p90`)
12. MAC-10 (`mac10`)

### LMGs
13. RPD (`rpd`)
14. M240 (`m240`)
15. HK MG4 (`mg4`)
16. M60E4 (`m60`)

### Shotguns
17. Remington 870 MCS (`r870`)
18. Atchisson AA-12 (`aa12`)
19. Franchi SPAS-12 (`spas12`)

### Sniper and marksman rifles
20. CheyTac M200 Intervention (`intervention`)
21. Barrett M82 (`barrett`)
22. M14 EBR (`m14`)

### Handguns
23. HK USP45 (`usp`)
24. Desert Eagle (`deagle`)
25. Beretta M9 (`m9`)
26. Glock 18 (`g18`)

### Special
27. Crossbow (`crossbow`)
28. Tomahawk (`tomahawk`): no sights, optics or recipe. It is built by `buildAxeViewModel`.
