// #46 thrown-axe tell: while the tomahawk slot sits at mag 0 — axe in flight
// or resting as a walk-over pickup — #ammoBox carries an amber THROWN chip so
// the empty hand doesn't read like a plain 0. Retrieval refills the slot and
// the very next HUD frame hides it; a second throw re-arms it. The chip is
// absolutely positioned, so raising it never shifts the ammo block, and it
// carries no animation at all — reduced motion has nothing to suppress.
// Phases 1-3 drive UI.updateHud with crafted states in a paused sim (the
// reservetell pattern). Phase 4 runs the real path: throwTomahawk empties the
// hand, stepped updateTomahawks frames land the axe as a pickup, walking the
// player over it retrieves it and clears the chip, and a re-throw re-arms.
// Phase 5 proves the dry-click on an empty hand still fires (the cue must not
// have touched the trigger path) while the chip stays up.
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

    // Deploy and hand the player a tomahawk slot to experiment on. Bots are
    // dead after deploy, so nothing can shoot back during the live phase.
    const setup = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.G.state = 'paused';
      window.__toma = { def: WEAPONS.tomahawk, mag: 1, reserve: 0 };
      // snapshot of the ammo block geometry with the chip hidden
      const box = document.getElementById('ammoBox').getBoundingClientRect();
      window.__hudToma = (st) => {
        UI.updateHud(DEBUG.player, WEAPONS.tomahawk, st);
        const el = document.getElementById('thrownTag');
        return {
          hidden: el.classList.contains('hidden'),
          text: el.textContent,
          color: getComputedStyle(el).color,
          animation: getComputedStyle(el).animationName,
          boxShift: Math.abs(document.getElementById('ammoBox').getBoundingClientRect().top - window.__tomaBoxTop),
        };
      };
      window.__tomaBoxTop = box.top;
      return { alive: DEBUG.player.alive, hasTomaEl: !!document.getElementById('thrownTag') };
    });
    assert.ok(setup.alive, 'the check sim never deployed a player');
    assert.ok(setup.hasTomaEl, '#thrownTag is missing from the HUD markup');

    // Phase 1 — baseline: a loaded throw weapon shows no chip; a plain gun at
    // mag 0 (an ordinary empty) never raises one either.
    const p1 = await page.evaluate(() => ({
      loaded: window.__hudToma({ def: WEAPONS.tomahawk, mag: 1, reserve: 0 }),
      gunEmpty: (() => {
        UI.updateHud(DEBUG.player, WEAPONS.m9, { def: WEAPONS.m9, mag: 0, reserve: 0 });
        return document.getElementById('thrownTag').classList.contains('hidden');
      })(),
    }));
    assert.ok(p1.loaded.hidden, 'a loaded tomahawk hand was marked THROWN');
    assert.ok(p1.gunEmpty, 'an ordinary empty mag raised the THROWN chip');

    // Phase 2 — the empty throw hand: chip up, amber text, no animation at all
    // (so reduced motion suppresses nothing), and zero layout shift.
    const p2 = await page.evaluate(() => window.__hudToma({ def: WEAPONS.tomahawk, mag: 0, reserve: 0 }));
    assert.ok(!p2.hidden, 'the empty throw hand lost its THROWN chip');
    assert.equal(p2.text, 'THROWN');
    assert.equal(p2.color, 'rgb(255, 188, 80)', 'the THROWN chip is not amber');
    assert.equal(p2.animation, 'none', 'the THROWN chip animates — reduced motion would need a path');
    assert.ok(p2.boxShift < 0.5, 'raising the chip shifted the ammo block layout');

    // Phase 3 — retrieval semantics at the HUD layer: the refill that walks
    // over a landed axe performs (slot.mag back to 1) clears it immediately.
    const p3 = await page.evaluate(() => window.__hudToma({ def: WEAPONS.tomahawk, mag: 1, reserve: 0 }));
    assert.ok(p3.hidden, 'retrieval did not clear the THROWN chip');

    // Phase 4 — the real path end to end. Put the axe slot in the loadout,
    // throw it for real (mag -> 0, axe in flight), step frames until it lands
    // as a pickup, walk onto it, and let retrieval do the rest.
    const p4 = await page.evaluate(async () => {
      DEBUG.player.weapons.push(window.__toma);
      const slot = window.__toma;
      const thrownChip = () => {
        UI.updateHud(DEBUG.player, WEAPONS.tomahawk, slot);
        return !document.getElementById('thrownTag').classList.contains('hidden');
      };
      DEBUG.throwTomahawk(slot);
      if (slot.mag !== 0) return { ok: false, why: 'throwTomahawk did not empty the hand' };
      const chipAfterThrow = thrownChip();
      // step the flight until it sticks somewhere and becomes a pickup
      let landed = false;
      for (let i = 0; i < 600 && !landed; i++) {
        DEBUG.updateTomahawks(1 / 60);
        landed = DEBUG.axePickups().length > 0;
      }
      if (!landed) return { ok: false, why: 'the axe never landed as a pickup' };
      const pk = DEBUG.axePickups()[0];
      // walk onto it: retrieval needs < TOMA_PICKUP_R horizontally and < 2 m vertically
      DEBUG.player.pos.set(pk.pos.x, pk.pos.y, pk.pos.z);
      for (let i = 0; i < 10 && DEBUG.axePickups().length > 0; i++) DEBUG.updateTomahawks(1 / 60);
      const retrieved = slot.mag === 1 && DEBUG.axePickups().length === 0;
      const chipAfterRetrieval = !thrownChip(); // mag is back to 1 -> chip must be down
      // a second throw re-arms the cue on the same slot
      DEBUG.throwTomahawk(slot);
      const chipAfterSecondThrow = thrownChip();
      return { ok: true, chipAfterThrow, retrieved, chipAfterRetrieval, chipAfterSecondThrow };
    });
    assert.ok(p4.ok, p4.why || 'phase 4 failed');
    assert.ok(p4.chipAfterThrow, 'a real throw did not raise the THROWN chip');
    assert.ok(p4.retrieved, 'walking over the landed axe did not retrieve it');
    assert.ok(p4.chipAfterRetrieval, 'retrieval did not clear the THROWN chip');
    assert.ok(p4.chipAfterSecondThrow, 'a second throw did not re-arm the THROWN chip');

    // Phase 5 — dry-click invariance: with the hand empty and the chip up, a
    // real trigger pull on a live frame still clicks (the cue must not have
    // touched the fire path), and the chip stays up through it. Point the
    // active slot at the tomahawk first so the per-frame HUD reads mag 0 too.
    const p5 = await page.evaluate(() => {
      window.__dryCount = 0;
      const origDry = AudioSys.dry.bind(AudioSys);
      AudioSys.dry = (...a) => { window.__dryCount++; return origDry(...a); };
      DEBUG.player.cur = DEBUG.player.weapons.length - 1; // the pushed __toma slot
      DEBUG.player.switchT = 0;
      DEBUG.G.state = 'playing';
      DEBUG.G.pointerLocked = true;
      DEBUG.player.spawnProtectT = 1e9; // nothing lands on us while the frame runs
      return true;
    });
    assert.ok(p5);
    await page.mouse.click(480, 270); // button 0 -> firing + trigger edge
    // The dry click only lands on a live frame that consumes the trigger
    // edge, and this software-GL box can stretch frames past a fixed sleep
    // once the suite has warmed up — wait on the count instead, with the
    // assertion below still owning the verdict if it never arrives.
    await page.waitForFunction(() => window.__dryCount >= 1, null, { timeout: 5000 }).catch(() => {});
    const p5b = await page.evaluate(() => ({
      dry: window.__dryCount,
      chipUp: !document.getElementById('thrownTag').classList.contains('hidden'),
      mag: DEBUG.player.weapons[DEBUG.player.cur].mag,
    }));
    assert.ok(p5b.dry >= 1, 'the empty hand no longer dry-clicks on a trigger pull');
    assert.ok(p5b.chipUp, 'the dry click disturbed the THROWN chip state');
    assert.equal(p5b.mag, 0, 'the dry click somehow loaded the hand');

    assert.deepStrictEqual(errors, []);
    console.log('Tomahawk thrown-state tell passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });