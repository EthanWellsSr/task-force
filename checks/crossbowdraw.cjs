// #33 crossbow draw tell: a fired bolt re-cocks via perShotReload (startReload),
// and during that ~1.2 s window the reload hint now reads DRAWING BOLT in amber
// instead of looking like an ordinary magazine RELOADING swap. The tell clears
// the instant the bolt seats, and never fires for detachable magazines. Driven
// through the real startReload path with crafted weapon states in a paused sim.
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
      window.__hint = () => {
        const el = document.getElementById('reloadHint');
        return {
          hidden: el.classList.contains('hidden'),
          active: el.classList.contains('active'),
          draw: el.classList.contains('draw'),
          text: document.getElementById('reloadText').textContent,
        };
      };
      return { ready: DEBUG.player.alive, cbMag: WEAPONS.crossbow.mag, cbReload: WEAPONS.crossbow.reload };
    });
    assert.ok(setup.ready, 'the check sim never deployed a player');

    // Phase 1 — right after the shot: an empty quiver slot triggers the real
    // startReload, and the hint draws in amber with its own wording.
    const drawn = await page.evaluate(() => {
      const p = DEBUG.player;
      p.perks = new Set(); // no reload-speed perks: durations stay exact
      p.weapons = [weaponStateForKey('crossbow')];
      p.cur = 0;
      const st = p.weapons[0];
      st.mag = 0; // the bolt just flew
      startReload();   // same call the fire path makes at main.js perShotReload
      UI.updateReload(p, st);
      return { reloadT: p.reloadT, hint: window.__hint() };
    });
    assert.ok(drawn.reloadT > 0, 'the fired crossbow never started its re-cock');
    assert.equal(drawn.reloadT, setup.cbReload, 'the draw did not last the weapon reload time');
    assert.ok(!drawn.hint.hidden && drawn.hint.active, 'the drawing state showed no reload indicator');
    assert.equal(drawn.hint.text, 'DRAWING BOLT', 'the crossbow re-cock read as an ordinary reload');
    assert.ok(drawn.hint.draw, 'the drawing state lost its amber styling');

    // Phase 2 — the bolt seats: reloadT hits zero and the tell clears on the spot.
    const seated = await page.evaluate(() => {
      const p = DEBUG.player;
      const st = p.weapons[0];
      p.reloadT = 0; st.mag = 1; st.reserve -= 1;
      UI.updateReload(p, st);
      return window.__hint();
    });
    assert.ok(seated.hidden, 'the draw tell lingered after the bolt was ready');
    assert.ok(!seated.draw && !seated.active, 'stale classes survived a finished draw');

    // Phase 3 — control: an ordinary magazine still reads plain RELOADING, never DRAWING.
    const mag = await page.evaluate(() => {
      const p = DEBUG.player;
      p.weapons = [weaponStateForKey('m4a1')];
      p.cur = 0;
      const st = p.weapons[0];
      st.mag = 4; // low band, needs the prompt
      startReload();
      UI.updateReload(p, st);
      return { reloadT: p.reloadT, hint: window.__hint() };
    });
    assert.ok(mag.reloadT > 0, 'the magazine never started reloading');
    assert.equal(mag.hint.text, 'RELOADING', 'a detachable magazine read as a crossbow draw');
    assert.ok(!mag.hint.draw, 'an ordinary reload picked up the drawing styling');

    // Phase 4 — between shots with a loaded quiver the per-shot suppression
    // still holds: no prompt at all while a bolt is ready.
    const idle = await page.evaluate(() => {
      const p = DEBUG.player;
      p.perks = new Set(); // no reload-speed perks: durations stay exact
      p.weapons = [weaponStateForKey('crossbow')];
      p.cur = 0;
      p.reloadT = 0;
      const st = p.weapons[0];
      st.mag = 1; st.reserve = 24;
      UI.updateReload(p, st);
      return window.__hint();
    });
    assert.ok(idle.hidden, 'an idle crossbow grew a prompt of its own');

    assert.deepStrictEqual(errors, []);
    console.log('Crossbow draw tell passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });