// #26 spawn-protection readout: while the deploy invuln is up, #vitals shows a
// slim amber countdown (#shieldTimer) that drains across the 3 s window; it
// must vanish the instant firing cancels the protect and once the 3 s lapse.
// Phase 1 drives UI.setProtected the way the live HUD loop does (paused sims
// never run frames). Phase 2 fires through the real firePlayerShot path, which
// zeroes spawnProtectT in combat.js. Phase 3 lets real frames tick the countdown
// down with G.scene nulled — simulation keeps running at full speed while the
// render stalls of software GL would starve timers — and asserts the readout
// disappears on lapse with no shot fired. Enemy bots are temporarily put on the
// player's team so the live window can't end in a death.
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

    // Deploy: spawn sets a fresh 3 s protect window.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.G.state = 'paused';
    });

    // Phase 1 — on deploy the readout is up: full-width bar, "3" on the clock.
    const p1 = await page.evaluate(() => {
      UI.setProtected(DEBUG.player.spawnProtectT); // what one live HUD frame does
      const el = document.getElementById('shieldTimer');
      return {
        hidden: el.classList.contains('hidden'),
        shielded: document.getElementById('vitals').classList.contains('shielded'),
        secs: document.getElementById('shieldSecs').textContent,
        scale: document.getElementById('shieldBar').style.transform,
      };
    });
    assert.ok(!p1.hidden, 'spawn timer did not appear on deploy');
    assert.ok(p1.shielded, 'deploy did not light the SPAWN SHIELD label');
    assert.equal(p1.secs, '3', 'countdown did not start at 3 s');
    assert.match(p1.scale, /^scaleX\(1(\.0+)?\)/, 'drain bar did not start full: ' + p1.scale);

    // Phase 2 — the first shot cancels protect; the readout vanishes with it.
    const p2 = await page.evaluate(() => {
      firePlayerShot(curW()); // combat.js zeroes player.spawnProtectT on entry
      const cancelled = DEBUG.player.spawnProtectT === 0;
      UI.setProtected(DEBUG.player.spawnProtectT);
      const el = document.getElementById('shieldTimer');
      return {
        cancelled,
        hidden: el.classList.contains('hidden'),
        shielded: document.getElementById('vitals').classList.contains('shielded'),
      };
    });
    assert.ok(p2.cancelled, 'firing did not cancel spawn protect');
    assert.ok(p2.hidden, 'the timer survived a shot that ends protect');
    assert.ok(!p2.shielded, 'the SPAWN SHIELD label survived a shot that ends protect');

    // Phase 3 — fresh deploy, no shots: real frames count the 3 s down and the
    // readout disappears on lapse. Bots go friendly so nothing can kill the
    // player mid-window; G.scene null keeps simulation at full frame rate.
    const p3start = await page.evaluate(() => {
      window.__savedScene = G.scene;
      for (const b of G.bots) if (b.team !== DEBUG.player.team) { b.__origTeam = b.team; b.team = DEBUG.player.team; }
      MAIN.deploy(); // fresh life: spawnProtectT back to 3
      DEBUG.player.spawnProtectT = 3;
      G.scene = null;
      G.state = 'playing';
      return DEBUG.player.alive;
    });
    assert.ok(p3start, 'player was not alive for the lapse run');
    await page.waitForFunction(() => {
      const el = document.getElementById('shieldTimer');
      return DEBUG.player.spawnProtectT <= 0 && el.classList.contains('hidden');
    }, null, { timeout: 25000 });
    const p3 = await page.evaluate(() => {
      G.scene = window.__savedScene;
      for (const b of G.bots) if (b.__origTeam) { b.team = b.__origTeam; delete b.__origTeam; }
      DEBUG.G.state = 'paused';
      const el = document.getElementById('shieldTimer');
      return { hidden: el.classList.contains('hidden'), secs: DEBUG.player.spawnProtectT <= 0 };
    });
    assert.ok(p3.hidden, 'the timer survived the lapse with no shots fired');
    assert.ok(p3.secs, 'spawn protect never lapsed in the live run');

    assert.deepStrictEqual(errors, []);
    console.log('Spawn protection readout passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });