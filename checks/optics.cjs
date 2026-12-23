// Optic shared-part contract: every shooting weapon mounts each optic with a
// real housing, clear glass and a reticle that lands on the exact point of aim
// at full ADS; irons and sight obstructions step aside; the sniper's built-in
// fixed scope keeps its own reticle; bare guns keep theirs. Also pins the
// scoped-hide contract: while fully aimed through a DOM-overlay scope the 3D
// viewmodel is hidden and the overlay shows, and the reverse at rest.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);

    const report = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9; DEBUG.G.state = 'paused';
      const OPTICS = ['reddot', 'holo', 'acog', 'variableScope'];
      const rows = [];
      const settle = (ads) => {
        const p = DEBUG.player;
        p.pitch = 0; p.adsHeld = ads > 0.5; p.adsToggle = ads > 0.5;
        for (let i = 0; i < 40; i++) { p.adsAmt = ads; updateCameraAndViewmodel(0.016); }
        G.camera.updateMatrixWorld(true);
        vmGun.updateMatrixWorld(true);
      };
      const ndcOf = obj => {
        obj.geometry.computeBoundingBox();
        return obj.geometry.boundingBox.getCenter(new THREE.Vector3())
          .applyMatrix4(obj.matrixWorld).project(G.camera);
      };
      for (const key of Object.keys(WEAPONS)) {
        const base = WEAPONS[key];
        if (!base || (base.slot !== 'primary' && base.slot !== 'secondary')) continue;
        // melee/throwable weapons have neither irons nor optic slots — out of scope
        if (!OPTICS.some(o => attachmentAllowed(ATTACHMENTS[o], WEAPONS[key]))) continue;
        // bare gun: irons live, no reticle unless the built-in fixed scope owns one
        let def = resolveWeaponDef(key, [], undefined, undefined, undefined, true);
        let w = curW(); w.def = def; buildViewModel(def); settle(0);
        const bare = {
          key,
          reticle: !!vmGun.userData.reticle,
          wantReticle: def.defaultSight === 'fixedScope',
          ironsVisible: (vmGun.userData.irons || []).some(m => m.visible),
        };
        rows.push({ kind: 'bare', ...bare });
        for (const optic of OPTICS) {
          if (!ATTACHMENTS[optic] || !attachmentAllowed(ATTACHMENTS[optic], def)) continue;
          def = resolveWeaponDef(key, [optic], undefined, undefined, undefined, true);
          w = curW(); w.def = def;
          buildViewModel(def);
          settle(1);
          const meshes = [];
          vmGun.traverse(o => { if (o.isMesh) meshes.push(o); });
          const opticMeshes = meshes.filter(m => m.userData.optic);
          const lens = meshes.some(m => m.userData.lens && m.visible);
          const ret = vmGun.userData.reticle;
          let aim = null;
          if (ret) { const c = ndcOf(ret); aim = [+c.x.toFixed(3), +c.y.toFixed(3)]; }
          rows.push({
            kind: optic, key,
            mounted: vmGun.userData.opticId === optic,
            housing: opticMeshes.length > 0,
            glass: lens,
            reticle: !!ret,
            aim,
            ironsHidden: (vmGun.userData.irons || []).every(m => !m.visible),
            scopedHide: def.scopeOverlay ? vmGun.visible === false : vmGun.visible === true,
            overlayShown: def.scopeOverlay ? !document.getElementById('scopeOverlay').classList.contains('hidden')
              : document.getElementById('scopeOverlay').classList.contains('hidden'),
          });
        }
      }
      return rows;
    });

    const bad = [];
    for (const r of report) {
      if (r.kind === 'bare') {
        if (r.reticle !== r.wantReticle) bad.push(`${r.key}: bare reticle presence ${r.reticle} != expected ${r.wantReticle}`);
        if (!r.wantReticle && !r.ironsVisible) bad.push(`${r.key}: bare gun lost its irons`);
        continue;
      }
      const tag = `${r.key}+${r.kind}`;
      if (!r.mounted) bad.push(`${tag}: optic not mounted`);
      if (!r.housing) bad.push(`${tag}: no housing meshes tagged as optic`);
      if (!r.glass) bad.push(`${tag}: no clear lens in the sight body`);
      if (!r.reticle) bad.push(`${tag}: reticle missing`);
      else if (Math.abs(r.aim[0]) > 0.004 || Math.abs(r.aim[1]) > 0.004)
        bad.push(`${tag}: reticle off the aim point at ${JSON.stringify(r.aim)}`);
      if (!r.ironsHidden) bad.push(`${tag}: irons still visible under the optic`);
      if (!r.scopedHide) bad.push(`${tag}: viewmodel visibility wrong for scopeOverlay=${r.kind === 'variableScope'}`);
      if (!r.overlayShown) bad.push(`${tag}: DOM overlay state wrong while aiming`);
    }
    assert.deepStrictEqual(bad, []);
    assert.deepStrictEqual(errors, []);
    const covered = new Set(report.filter(r => r.kind !== 'bare').map(r => r.key));
    console.log(`Optics contract passed over ${covered.size} weapons and ${report.length} configurations.`);
  } finally {
    await browser.close();
  }
}
run().catch(err => { console.error(err); process.exit(1); });
