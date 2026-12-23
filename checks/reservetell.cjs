// #31 zero-reserve ammo tell: when the active weapon's reserve bottoms out,
// #ammoReserve switches from its usual dim gray to amber and pulses once at the
// moment of hitting zero. Bottomless mags, hand-loaded crossbows and throwing
// weapons (tomahawk — retrieval is its reload) are suppressed; any refill that
// brings the reserve back up clears the mark. The HUD is driven directly with
// crafted states in a paused sim.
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
    const url = pathToFileURL(path.resolve(__dirname,'../index.html')).href;
    await page.goto(url);

    const setup = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.G.state = 'paused';
      // push one HUD frame per crafted state, then snapshot the reserve tell
      window.__hud = (def, st) => {
        UI.updateHud(DEBUG.player, def, st);
        const el = document.getElementById('ammoReserve');
        return {
          text: el.textContent,
          dry: el.classList.contains('dry'),
          pulse: el.classList.contains('pulse'),
          color: getComputedStyle(el).color,
        };
      };
      return { weapon: WEAPONS.m9.name, alive: DEBUG.player.alive };
    });
    assert.ok(setup.alive, 'the check sim never deployed a player');

    // Phase 1 — baseline: reserve above zero keeps the plain gray readout.
    const base = await page.evaluate(() => window.__hud(WEAPONS.m9, { def: WEAPONS.m9, mag: 15, reserve: 60 }));
    assert.ok(!base.dry && !base.pulse, 'a stocked reserve was marked dry');
    assert.equal(base.text, '60');
    assert.notEqual(base.color, 'rgb(255, 188, 80)');

    // Phase 2 — the moment of hitting zero: amber class, one pulse, amber color.
    const zero = await page.evaluate(() => window.__hud(WEAPONS.m9, { def: WEAPONS.m9, mag: 15, reserve: 0 }));
    assert.ok(zero.dry, 'the empty reserve lost its amber mark');
    assert.ok(zero.pulse, 'zeroing the reserve did not fire the pulse cue');
    assert.equal(zero.text, '0');
    assert.equal(zero.color, 'rgb(255, 188, 80)', 'the dry reserve is not amber');

    // Phase 3 — suppression: bottomless, hand-loaded and throwing weapons never
    // mark even at a literal zero.
    const sup = await page.evaluate(() => ({
      bottomless: window.__hud(WEAPONS.m9, { def: WEAPONS.m9, mag: 15, reserve: 0, bottomless: true }),
      crossbow: window.__hud(WEAPONS.crossbow, { def: WEAPONS.crossbow, mag: 1, reserve: 0 }),
      tomahawk: window.__hud(WEAPONS.tomahawk, { def: WEAPONS.tomahawk, mag: 1, reserve: 0 }),
    }));
    for (const [kind, snap] of Object.entries(sup)) {
      assert.ok(!snap.dry && !snap.pulse, `the ${kind} case marked an empty reserve dry`);
    }

    // Phase 4 — a resupply clears it: scavenger-style refill back above zero.
    const refill = await page.evaluate(() => window.__hud(WEAPONS.m9, { def: WEAPONS.m9, mag: 15, reserve: 42 }));
    assert.ok(!refill.dry, 'a reserve refill did not clear the amber mark');
    assert.equal(refill.text, '42');

    // Phase 5 — reduced motion keeps the amber class but drops the pulse cue;
    // a fresh zeroing under normal motion re-fires it (edge, not a one-shot).
    const rm = await page.evaluate(() => {
      window.__hud(WEAPONS.m9, { def: WEAPONS.m9, mag: 15, reserve: 7 }); // clear edge first
      UI.settings.reducedMotion = true;
      const zeroed = window.__hud(WEAPONS.m9, { def: WEAPONS.m9, mag: 15, reserve: 0 });
      UI.settings.reducedMotion = false;
      return zeroed;
    });
    assert.ok(rm.dry, 'reduced motion lost the amber class too');
    assert.ok(!rm.pulse, 'reduced motion still animated the pulse');

    // Phase 5b — back to normal: a fresh zeroing pulses again.
    const back = await page.evaluate(() => {
      window.__hud(WEAPONS.m9, { def: WEAPONS.m9, mag: 15, reserve: 7 });
      return window.__hud(WEAPONS.m9, { def: WEAPONS.m9, mag: 15, reserve: 0 });
    });
    assert.ok(back.pulse && back.dry, 'a second zeroing under normal motion did not re-pulse');

    assert.deepStrictEqual(errors, []);
    console.log('Zero-reserve ammo tell passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });