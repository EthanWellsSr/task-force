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

### SMGs
1. KRISS Vector (`vector`)
2. FN P90 (`p90`)
3. MAC-10 (`mac10`)

### LMGs
4. RPD (`rpd`)
5. M240 (`m240`)
6. HK MG4 (`mg4`)
7. M60E4 (`m60`)

### Shotguns
8. Remington 870 MCS (`r870`)
9. Atchisson AA-12 (`aa12`)
10. Franchi SPAS-12 (`spas12`)

### Sniper and marksman rifles
11. CheyTac M200 Intervention (`intervention`)
12. Barrett M82 (`barrett`)
13. M14 EBR (`m14`)

### Handguns
14. HK USP45 (`usp`)
15. Desert Eagle (`deagle`)
16. Beretta M9 (`m9`)
17. Glock 18 (`g18`)

### Special
18. Crossbow (`crossbow`)
19. Tomahawk (`tomahawk`): no sights, optics or recipe. It is built by `buildAxeViewModel`.
