// #55 tomahawk pickup locator: while the thrown hand sits empty, one small
// amber chip near the care-package locator names the nearest unretrieved axe
// or knife and its camera-relative bearing. The locator rides the real
// per-frame loop (main.js calls UI.updateAxeLocator(axeLocatorInfo()) right
// after updateTomahawks), so this check keeps a paused sim for the deterministic
// throw/land steps, then flips to live frames to prove the chip raises from
// real pickup state, ranks two pickups by nearest, clears on walk-over
// retrieval, and never shows one with a full hand. Phase B retries bearings
// until the landed axe is far enough from spawn that no stray pickup can be
// accidentally retrieved mid-check.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE });
  try {
    const page = await browser.newPage({ viewport:{width:960,height:540} });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type()==='error') errors.push(msg.text()); });
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);

    const chipState = () => page.evaluate(() => {
      const el = document.getElementById('axeLoc');
      return {
        hidden: el.classList.contains('hidden'),
        text: el.querySelector('.axe-label').textContent,
        angleRad: parseFloat((el.style.getPropertyValue('--axe-angle') || '').replace(/rad$/,'')),
      };
    });
    // On any wait timeout, dump what the HUD actually saw — cheap insurance
    // against a mid-chain slowdown reading as a mystery stall.
    const dump = () => page.evaluate(() => ({
      state: G.state, alive: player.alive, mag: player.weapons[0] ? player.weapons[0].mag : null,
      label: (document.querySelector('#axeLoc .axe-label') || {}).textContent ?? null,
      hidden: document.getElementById('axeLoc').classList.contains('hidden'),
      pickups: _axePickups.map(pk => pk.kind + '@' +
        Math.hypot(pk.pos.x-player.pos.x, pk.pos.z-player.pos.z).toFixed(2) + 'm y=' + pk.pos.y.toFixed(2)),
      pos: [player.pos.x, player.pos.y, player.pos.z].map(v => +v.toFixed(1)),
    }));
    const waitFor = (fn, arg, label) => page.waitForFunction(fn, arg, { timeout: 15000 })
      .catch(async err => {
        throw new Error(label + ' timed out: ' + err.message.split('\n')[0] +
          ' | state=' + JSON.stringify(await dump()));
      });

    // Deploy into TDM freightlock (tomahawk kills would promote gun-game
    // tiers, so no gungame here) and hand the player a tomahawk-only loadout.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.G.state = 'paused';
      player.weapons = [weaponStateForKey('tomahawk')];
      player.cur = 0;
    });

    // Phase A — the chip is pickup-driven: a full hand hides it, and an empty
    // hand with nothing thrown or landed has nothing to point at either.
    const pA = await page.evaluate(() => {
      UI.updateAxeLocator(axeLocatorInfo());
      const fullHand = document.getElementById('axeLoc').classList.contains('hidden');
      player.weapons[0].mag = 0; // empty hand, zero pickups on the ground
      UI.updateAxeLocator(axeLocatorInfo());
      return { hasEl: !!document.getElementById('axeLoc'), fullHand,
        emptyNoPickup: document.getElementById('axeLoc').classList.contains('hidden') };
    });
    assert.ok(pA.hasEl, '#axeLoc is missing from the HUD markup');
    assert.ok(pA.fullHand, 'a full hand showed a locator chip');
    assert.ok(pA.emptyNoPickup, 'an empty hand with no pickups showed a locator chip');

    // Phase B — throw for real, step the paused sim until it sticks as a
    // pickup, and keep it out of retrieval range so nothing reclaims it
    // before the live phase can look at it. Sweep bearings if an unlucky
    // landing would be too close to stand next to.
    const pB = await page.evaluate(() => {
      const slot = player.weapons[0];
      for (let attempt = 0; attempt < 4; attempt++) {
        player.yaw = attempt * Math.PI / 2 + 0.3;
        DEBUG.throwTomahawk(slot);
        if (slot.mag !== 0) return { ok:false, why:'throw did not empty the hand' };
        let landed = false;
        for (let i = 0; i < 900 && !landed; i++) {
          DEBUG.updateTomahawks(1/60);
          landed = _axePickups.length > 0;
        }
        if (!landed) continue; // the floor always catches it — keep looping defensively
        const pk = _axePickups[_axePickups.length - 1];
        const dist = Math.hypot(pk.pos.x - player.pos.x, pk.pos.z - player.pos.z);
        if (dist >= 1.5) { // landed outside retrieval range: aim the camera at it
          player.yaw = Math.atan2(-(pk.pos.x - player.pos.x), -(pk.pos.z - player.pos.z));
          player.pitch = 0;
          return { ok:true, dist };
        }
        slot.mag = 1; // landed too close to be a stable fixture: undo and re-aim
      }
      return { ok:false, why:'no throw produced a pickup safe to stand away from' };
    });
    assert.ok(pB.ok, pB.why || 'phase B never produced a standing-distance pickup');

    // Go live: the locator rides the real frame loop from here on.
    await page.evaluate(() => {
      DEBUG.G.state = 'playing';
      DEBUG.G.pointerLocked = true;
      player.spawnProtectT = 1e9; // nothing may kill us mid-check
    });
    await waitFor(
      () => !document.getElementById('axeLoc').classList.contains('hidden'),
      null, 'the locator chip never raised from the landed pickup');
    const pB2 = await page.evaluate(() => {
      let nearest = Infinity;
      for (const pk of _axePickups)
        nearest = Math.min(nearest, Math.hypot(pk.pos.x-player.pos.x, pk.pos.z-player.pos.z));
      return { nearest };
    });
    let s = await chipState();
    assert.match(s.text, /^AXE \d+m$/, 'the locator label reads ' + JSON.stringify(s.text));
    assert.equal(s.text, 'AXE ' + Math.max(0, Math.round(pB2.nearest)) + 'm',
      'the locator distance is not the nearest pickup: ' + s.text);
    assert.ok(Number.isFinite(s.angleRad) && Math.abs(s.angleRad) < 0.05,
      'aiming straight at the pickup did not yield a ~zero bearing: ' + s.angleRad);

    // Phase C — two pickups on the ground rank by nearest. The player never
    // moves here: a horizontal teleport could land over open air and let
    // gravity drift every distance underfoot. Instead, anything already on
    // the ground gets pushed outward along its own bearing (locator and
    // retrieval both read pk.pos, so this stays coherent), then a fixture
    // lands strictly closer than anything else in the match.
    const pC = await page.evaluate(() => {
      let dmin = Infinity;
      for (const pk of _axePickups)
        dmin = Math.min(dmin, Math.hypot(pk.pos.x-player.pos.x, pk.pos.z-player.pos.z));
      if (dmin < 4) {
        for (const pk of _axePickups) {
          const dx = pk.pos.x - player.pos.x, dz = pk.pos.z - player.pos.z;
          const d = Math.hypot(dx, dz) || 1;
          const nd = d + 5; // push it well outside retrieval and comparison range
          pk.pos.set(player.pos.x + dx / d * nd, pk.pos.y, player.pos.z + dz / d * nd);
          pk.mesh.position.copy(pk.pos);
        }
      }
      dropAxePickup(new THREE.Vector3(player.pos.x + 2.4, player.pos.y, player.pos.z), 'tomahawk');
      const dists = _axePickups.map(pk => Math.hypot(pk.pos.x-player.pos.x, pk.pos.z-player.pos.z))
        .sort((a, b) => a - b);
      return { before: dmin === Infinity ? null : dmin, after: dists[0], count: _axePickups.length };
    });
    assert.ok(Math.abs(pC.after - 2.4) < 0.05 && pC.count >= 2,
      'the fixture did not become the nearest pickup: ' + JSON.stringify(pC));
    const expectedC = 'AXE ' + Math.max(0, Math.round(pC.after)) + 'm';
    await waitFor(t => document.querySelector('#axeLoc .axe-label').textContent === t,
      expectedC, 'the locator never settled on the nearer fixture (' + expectedC + ')');

    // Phase D — walk over the nearest pickup: retrieval refills the hand and
    // clears the chip even though the farther pickup is still out there. The
    // teleport can land inside whatever geometry the fixture rests against, so
    // retrieval is stepped synchronously here (the same physics-free stepping
    // tomahawk.cjs uses): a live frame's collision resolution would eject the
    // player back outside the 1.3 m radius before updateTomahawks saw them.
    const beforeD = pC.count;
    await page.evaluate(() => {
      let best = null, bd = Infinity;
      for (const pk of _axePickups) {
        const d = Math.hypot(pk.pos.x-player.pos.x, pk.pos.z-player.pos.z);
        if (d < bd) { bd = d; best = pk; }
      }
      player.pos.set(best.pos.x, best.pos.y, best.pos.z); // retrieval needs <1.3 m and |dy|<2
      for (let i = 0; i < 30 && player.weapons[0].mag !== 1; i++) DEBUG.updateTomahawks(1/60);
    });
    await page.waitForTimeout(300); // live frames must now keep the chip down
    const pD = await page.evaluate(() => ({
      mag: player.weapons[0].mag,
      pickups: _axePickups.length,
      info: axeLocatorInfo(),
      chipHidden: document.getElementById('axeLoc').classList.contains('hidden'),
    }));
    assert.equal(pD.mag, 1, 'walking over the pickup did not refill the hand');
    assert.equal(pD.pickups, beforeD - 1, 'retrieval did not remove exactly the walked-over pickup');
    assert.equal(pD.info, null, 'a full hand still computed a locator target with pickups left');
    assert.ok(pD.chipHidden, 'the chip stayed up with a full hand and only far pickups left');

    assert.deepStrictEqual(errors, []);
    console.log('#55 Tomahawk pickup locator passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });