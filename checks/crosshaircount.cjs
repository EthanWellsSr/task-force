// #44 crosshair enemy-count tell: while 2+ hostiles sit inside ~25 m with
// clear line of sight from the eye, UI.threatCount(n) pins an amber "xN" chip
// beside the crosshair and flips the .hot glow on. The cue is static color/
// text, so reduced motion needs no separate path — both modes read identically.
// Bots are parked by hand with the sim paused; updateCrossThreat() runs on
// demand between phases (the rAF loop only drives it while playing & alive).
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

    // Park bots by hand like the multikill check does, but scan open
    // directions from the player's real eye (the camera is parked at the
    // origin until a frame runs updateCameraAndViewmodel). pickSpawn jitters
    // each deploy with randomness, so an enclosed spawn can leave every yaw
    // blocked — retry up to 12 deploys before giving up.
    const setup = await page.evaluate(() => {
      const eye = () => new THREE.Vector3(DEBUG.player.pos.x, DEBUG.player.pos.y + eyeHeight(), DEBUG.player.pos.z);
      window.__placeBot = (b, yaw, dist) => {
        b.pos.set(eye().x - Math.sin(yaw) * dist, DEBUG.player.pos.y, eye().z - Math.cos(yaw) * dist);
      };
      // first yaw (of 16) whose horizontal sight line stays clear for `dist`
      window.__openYaw = dist => {
        for (let i = 0; i < 16; i++) {
          const y = i * Math.PI / 8;
          if (!rayWorld(eye(), new THREE.Vector3(-Math.sin(y), 0, -Math.cos(y)), dist, G.colliders)) return y;
        }
        return null;
      };
      window.__readCue = () => {
        updateCrossThreat();
        const chip = document.getElementById('chCount');
        return {
          hot: document.getElementById('crosshair').classList.contains('hot'),
          hidden: chip.classList.contains('hidden'),
          text: chip.textContent,
          color: getComputedStyle(chip).color,
        };
      };
      for (let attempt = 0; attempt < 12; attempt++) {
        MAIN.startMatch('freightlock', 'tdm');
        MAIN.deploy();
        DEBUG.player.spawnProtectT = 1e9;
        DEBUG.G.state = 'paused';
        const enemies = G.bots.filter(x => x.team !== DEBUG.player.team);
        if (enemies.length < 2) return { bots: enemies.length };
        // deploy leaves the roster dead; spawn() revives each bot first, then
        // park both along two verified-open corridors at 14 m and 6 m
        const yawA = window.__openYaw(15);
        const yawB = window.__openYaw(8);
        if (yawA === null || yawB === null) continue; // enclosed spawn: retry
        window.__a = enemies[0];
        window.__b = enemies[1];
        window.__a.spawn();
        window.__a.spawnProtectT = 0;
        window.__placeBot(window.__a, yawA, 14);
        window.__b.spawn();
        window.__b.spawnProtectT = 0;
        window.__placeBot(window.__b, yawB, 6);
        return { bots: enemies.length, attempts: attempt + 1 };
      }
      return { bots: G.bots.filter(x => x.team !== DEBUG.player.team).length, open: false };
    });
    assert.ok(setup.bots >= 2 && setup.open !== false, 'fewer than two enemy bots or no open sight line available');

    // Phase 1 — two visible hostiles: amber chip reading x2, hot crosshair.
    const s1 = await page.evaluate(() => window.__readCue());
    assert.ok(s1.hot && !s1.hidden, 'two visible enemies did not light the count cue');
    assert.equal(s1.text, 'x2', 'the pinned chip did not read x2');
    assert.match(s1.color, /^rgb\(255, 188, 80\)/, 'the chip is not amber');

    // Phase 2 — one moves out of range (past the ~25 m sphere): the count drops
    // to a single hostile, which the cue deliberately reads as quiet.
    await page.evaluate(() => {
      const p = DEBUG.player;
      window.__b.pos.set(p.pos.x + 40, p.pos.y, p.pos.z);
    });
    const s2 = await page.evaluate(() => window.__readCue());
    assert.ok(!s2.hot && s2.hidden, 'a lone distant hostile still showed the count cue');

    // Phase 3 — the second one dies too: zero enemies, nothing left to show.
    await page.evaluate(() => { window.__a.alive = false; });
    const s3 = await page.evaluate(() => window.__readCue());
    assert.ok(!s3.hot && s3.hidden, 'zero hostiles did not clear the cue');

    // Phase 4 — both revive and park back in sight: the chip returns at x2,
    // and reduced motion changes nothing (the cue is static color/text by design).
    const s4 = await page.evaluate(() => {
      window.__b.spawn();
      window.__b.spawnProtectT = 0;
      window.__a.spawn();
      window.__a.spawnProtectT = 0;
      window.__a.hp = 100;
      window.__placeBot(window.__a, window.__openYaw(15), 14);
      window.__placeBot(window.__b, window.__openYaw(8), 6);
      UI.settings.reducedMotion = true;
      return window.__readCue();
    });
    assert.ok(s4.hot && !s4.hidden && s4.text === 'x2', 'the cue did not come back under reduced motion');

    // Phase 5 — dead player never carries a stale count into the menus. The
    // live loop's else-branch calls threatCount(0); simulate that transition.
    const s5 = await page.evaluate(() => {
      UI.threatCount(0);
      return {
        hot: document.getElementById('crosshair').classList.contains('hot'),
        hidden: document.getElementById('chCount').classList.contains('hidden'),
      };
    });
    assert.ok(!s5.hot && s5.hidden, 'a cleared threat state kept styling on the crosshair');

    assert.deepStrictEqual(errors, []);
    console.log('Crosshair enemy-count tell passed.');
  } finally {
    await browser.close();
  }
}
run().catch(err => { console.error(err); process.exit(1); });