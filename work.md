# TASK FORCE — candidate work items (from the local model, Qwen4)

New focus for the loop: make the guns read as real hardware instead of
hand-drawn blocks. Every weapon needs a look over — bodies, sights, furniture,
barrels, magazines, and camos. The ten items below are starting candidates,
not an exhaustive list: keep scanning the viewmodel, weapons, bots, and killcam
code for whatever else reads as fake, add what you find to the bottom of the
list, and prune anything that turns out not to matter once a look is done.
Scope rules I'm using: single-file or tight edits to existing modules (mostly
js/viewmodel.js), testable by opening index.html or running checks/*.cjs, no
new toolchains or assets beyond what's in the repo. Easiest first:

(Old candidates 58–66 were HUD/gameplay tells; this pass replaces them with a
full gun-realism sweep, renumbered to continue the sequence.)

67. Iron sight rebuild. Every non-optic gun aims past two thin rectangular
    parts pushed into the `irons` array (e.g. js/viewmodel.js line ~997: a
    single beveled box for the front post and one for the rear), so the
    silhouette reads as furniture chips, not a sight: no aperture geometry, no
    protective ears, front and rear at heights that don't line up into a
    believable sight picture. Give irons actual anatomy — a blade front post
    with a notch cut through it (two prongs on an ear base), a rear aperture
    or notch sighted in along the same axis, both raised to consistent height
    above the receiver with proper overhang depth. Rebuild inside the
    `sight`/`irons` machinery so every existing recipe converts for free;
    verify in Playwright that an iron-sighted weapon carries tagged aperture
    meshes at the expected heights, that a sight-alignment raycast from the
    camera through adsPos passes unobstructed with irons equipped and blocked
    by an optic (existing attachment logic unchanged), and that a full
    `npm test` still passes.

68. Optic housing bodies. Red dot, holo, ACOG, and scopes are currently built
    from bare glowing reticle boxes plus one small emissive "front lens" box
    (js/viewmodel.js ~1083-1147) — the emitter reads as a floating light with
    no tube, no hood, no mount. Give each optic real hardware: a housing tube
    or block body over the receiver (LatheGeometry for round bodies), a mount
    footprint clamped at the VM_OPTIC z, a hood/lens shroud around the front
    element, and ejection-window cutouts where the host gun has an ejection
    port. Keep every reticle's position exact — `userData.adsPos` must stay on
    the aim point — so all existing ADS checks pass untouched; verify in
    Playwright that each optic type adds housing meshes parented under vmGun,
    that adsPos for reddot/holo/acog/scope weapons is unchanged versus before,
    and that a screenshot at full ADS shows the reticle centered inside a
    housing rather than floating beside one.

69. Lens glass discipline. Optic lenses are solid emissive boxes today
    (js/viewmodel.js ~1174: a glowing front lens), which makes every optic
    read as a flashlight bulb aimed at the player. Replace the emissive slab
    with a tinted transparent front element — a thin disc or box in
    MeshPhongMaterial with low opacity, a specular highlight facing the eye,
    and the reticle glow kept separate so only the reticle emits; add a faint
    lens ring around each optic body from item 68's housing. Tint per optic
    family (neutral gray for irons-class optics, amber for ACOG-style) but
    keep total emissive luminance at or below what a red dot shows today so
    bloom does not spike; verify in Playwright that mounted optics expose a
    transparent front mesh with opacity under 0.5 and that the reticle mesh is
    still separately visible, and run checks/attachnotice.cjs plus the full
    suite to confirm nothing regressed.

70. Signature rifle fore-end pass. The standout guns share one flat beveled-box
    handguard each in their VM_RECIPES entry (m4a1, ak47, scar, tar21, acr,
    famas...), which is the single biggest "hand-drawn block" tell on screen —
    real fore-ends have profiles, heat shields, or wrap texture. Give the top
    offenders per-key recipes: M4-style ribbed quad-rail with visible slot
    lines, AK lower handguard with wood grain (the `wood` material path in
    part() already handles stock grain — reuse it), SCAR polymer panels with a
    seam line, TARIQ/ACR smooth shrouds with front-sight tower cutouts. Keep
    VM_GRIP entries valid (support fist anchors to the underside) and lengths
    within recipe `len` so recoil/bloom stats don't shift; verify in Playwright
    that each reworked weapon exposes more than one fore-end mesh, that the
    support hand still grips at its VM_GRIP anchor after a reload animation,
    and that checks/recoilpunch.cjs and checks/weaponswap.cjs pass.

71. Magazine geometry by family. Mags are single mid-gray boxes on every gun
    (magp calls in the recipes), so an AR magazine with no curve reads wrong on
    a curving 5.56 well and a straight AK box floats out of a curved well —
    and nothing shows what's actually feeding. Reshape magParts per family:
    a slight forward curve plus floorplate and witness-hole groove for STANAG
    mags (m4a1, scar, acr...), a properly curved banana for AKs, straight
    boxes only for pistols/SMGs where they belong; add a follower disc visible
    at the top of the well that rides down as rounds are spent and springs up
    on reload (hook into the existing mag cycle — `cycleParts`/reload flow in
    viewmodel.js); verify in Playwright that an AK and an M4 each carry a
    curved mag mesh, that firing empties lowers the follower toward zero, and
    that a completed reload restores it without overlapping the receiver.

72. Ejection ports and brass for cycle guns. Nothing ejects from any weapon —
    the bolt cycles (cycleParts) but no port is cut and no casing ever leaves
    the gun, so even a fully-animated AK feels like a toy hammering into solid
    metal. Cut a dark inset ejection-port rectangle on the right side of each
    cycle-able receiver inside its recipe, then spawn one small tumbling brass
    casing per fired shot for those guns: a tiny cylinder with spin kicked out
    of the port, arcing under the existing battlefx gravity budget and
    despawning within ~1.5 s; gate it on reduced motion (no casings) the same
    way effects.js gates its other spawns; verify in Playwright that firing an
    M4 raises exactly one casing mesh with port-side origin, that casings are
    gone after 2 s, and that a reduced-motion player fires clean.

73. Camo patterns that earn their names. Camos (VM_CAMOS, js/viewmodel.js
    ~142-157) all share one blotchy camoTexture() with four shade-ramp colors,
    so digital looks like woodland, tiger stripes read as random blobs, and
    hex reads as noise — the label is doing all the work. Build real pattern
    maps per camo family inside the texture factory: pixel-block tiles for
    camoDigital, bold vertical/angled stripes for camoTiger, a tessellated
    hex grid for camoHex, topo contour lines for camoTopo, splinter shards for
    camoSplinter; keep the shade-ramp tinting and camoOn routing exactly as-is
    so mounted attachments still stay black. Cache generated canvases per camo
    id like weaponGrain does; verify in Playwright that three distinct camos
    produce pixel-hashes differing by more than a threshold on a shared test
    render, that every existing camo attachment still swaps the gun's shade
    ramp (checks touching attachments pass), and that gold stays pattern-free.

74. Edge wear beyond blued steel. The rubbed-edge treatment (vertexColors wear
    from bevel normals, js/viewmodel.js ~913-926) fires only on dark red/blue
    steel parts; polymer handguards, painted furniture, and mags stay perfect
    forever next to worn barrels, which breaks the material story. Extend wear
    to molded polymer (lighter scuffing amplitude than metal), add muzzle-crown
    abrasion rings where the barrel meets the flash (a thin brighter band via
    vertex colors on the muzzle section of cyl() parts), and let wear scale
    subtly with shots fired this match on heavily-fired guns; keep camo parts
    fully masked by the existing camoOn gate so patterns never get scuffed
    white; verify in Playwright that a polymer-handguard weapon carries a
    vertexColors attribute after a few volleys, that camo-equipped weapons show
    no wear shading change from firing, and that checks/ammoamber.cjs and the
    full suite pass.

75. Barrel profiles and crowns. Barrels are uniform-radius cylinders with a
    flat open end on every gun (cyl()/tube() in the recipes), so snipers have
    pencil barrels that should taper or bull, pistons show no crown at all,
    and DI guns like the M4 have no gas block to tie the front sight to. Per
    class: taper or thicken sniper barrels (LatheGeometry profile over the
    cyl call), add a chamfered darker crown ring at every muzzle face, mount a
    gas block + front-sight base on DI-pattern rifles where the recipe lacks
    one, and keep bore tubes aligned with VM_OPTIC/VM_GRIP z coordinates so
    nothing shifts the sight line; verify in Playwright that barrett/intervention
    expose a barrel mesh wider than 1.2x at mid-length versus before, that each
    rifle shows a gas-block mesh between handguard and muzzle, and that ADS
    alignment checks still pass for every affected weapon key.

76. Stock and furniture realism pass. Stocks are single boxes behind the
    receiver on most guns — no cheek rest, no tube, no skeleton cutouts — so
    ARs should carry a collapsible six-position stock on a buffer tube with a
    latch line, snipers (barrett, intervention) a skeletal chassis or thumbhole
    stock, and pump shotguns (r870, spas12) a heat-shielded fore-end wood.
    Rebuild the stock sections inside each recipe using shell()/part() geometry,
    keep grip-hand VM_HANDS anchors on the pistol-grip part unchanged so
    shooting poses never break, and preserve `len` for swap framing; verify in
    Playwright that m4a1 shows a tube-plus-stock mesh group, barrett shows more
    stock geometry than before, the firing-hand fist still sits at its VM_HANDS
    anchor after deploy, and checks/weaponswap.cjs plus the full suite pass.
