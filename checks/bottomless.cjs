// #32 bottomless flag consistency: weaponStateForKey and matchflow's deploy
// builder now share one state constructor, so a bottomless (Daring David) flag
// survives any re-arm rebuild instead of being silently dropped. Verified here
// that the helper carries the flag in all shapes, and that a bottomless state
// rebuilt through it still suppresses the RELOAD prompt while ordinary states
// keep prompting on an empty mag.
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
      return { deployed: DEBUG.player.alive, hadFlag: 'bottomless' in weaponStateForKey('m9') };
    });
    assert.ok(setup.deployed, 'the check sim never deployed a player');

    // Phase 1 — the helper's shapes: plain state is explicitly non-bottomless,
    // the flag threads through when asked, and an opts.def swaps in an
    // attachment-resolved def while still carrying mag/reserve/bottomless.
    const shapes = await page.evaluate(() => {
      const plain = weaponStateForKey('m9');
      const flagged = weaponStateForKey('m9', { bottomless: true });
      const swapped = weaponStateForKey('m9', { def: WEAPONS.crossbow, bottomless: true });
      return {
        plainBottomless: plain.bottomless,
        flaggedBottomless: flagged.bottomless,
        swappedDef: swapped.def.key || swapped.def.model,
        swappedMag: swapped.mag,
        swappedReserve: swapped.reserve,
        swappedBottomless: swapped.bottomless,
        crossbowMag: WEAPONS.crossbow.mag,
      };
    });
    assert.equal(shapes.plainBottomless, false, 'a plain rebuild was bottomless by default');
    assert.equal(shapes.flaggedBottomless, true, 'weaponStateForKey dropped the bottomless flag');
    assert.ok(shapes.swappedBottomless, 'an opts.def rebuild dropped the bottomless flag');
    assert.equal(shapes.swappedMag, shapes.crossbowMag, 'the swapped def did not carry its own mag');

    // Phase 2 — a bottomless state rebuilt through the helper suppresses the
    // reload prompt even with an empty magazine; ordinary states still prompt.
    const prompts = await page.evaluate(() => {
      const readHint = () => ({
        hidden: document.getElementById('reloadHint').classList.contains('hidden'),
        text: document.getElementById('reloadText').textContent,
      });
      // rebuild the player's rifle through the helper the way a re-arm would
      DEBUG.player.weapons = [weaponStateForKey('m4a1', { bottomless: true })];
      DEBUG.player.cur = 0;
      const st = DEBUG.player.weapons[0];
      st.mag = 0; // empty mag — every gun but a bottomless one cries for reload
      UI.updateReload(DEBUG.player, st);
      const bottomless = readHint();
      const plain = weaponStateForKey('m4a1');
      plain.mag = 0; plain.reserve = 30;
      UI.updateReload(DEBUG.player, plain);
      const prompted = readHint();
      const dry = weaponStateForKey('m4a1');
      dry.mag = 0; dry.reserve = 0;
      UI.updateReload(DEBUG.player, dry);
      const noAmmo = readHint();
      return { bottomless, prompted, noAmmo };
    });
    assert.ok(prompts.bottomless.hidden, 'a rebuilt bottomless state still showed a reload prompt');
    assert.equal(prompts.bottomless.text, '');
    assert.ok(!prompts.prompted.hidden && prompts.prompted.text.indexOf('RELOAD') !== -1,
      'an ordinary empty-mag state lost its RELOAD prompt');
    assert.ok(!prompts.noAmmo.hidden && prompts.noAmmo.text === 'NO AMMO',
      'a fully dry state did not read NO AMMO');

    // Phase 3 — the fire path obeys the threaded flag too: firing a rebuilt
    // bottomless state never spends a round, while its plain twin does.
    const spend = await page.evaluate(() => {
      const p = DEBUG.player;
      p.yaw = Math.PI; p.pitch = 1.2; // aim skyward so stray rays hit nothing
      updateCameraAndViewmodel(0);
      const bottomless = weaponStateForKey('m9', { bottomless: true });
      bottomless.mag = 0; // fired from an empty mag: bottomless never spends, even here
      p.weapons = [bottomless]; p.cur = 0;
      firePlayerShot(curW());
      const afterBottomless = curW().mag;
      const plain = weaponStateForKey('m9');
      p.weapons = [plain]; p.cur = 0;
      firePlayerShot(curW());
      return { afterBottomless, afterPlain: plain.mag, m9Mag: WEAPONS.m9.mag };
    });
    assert.equal(spend.afterBottomless, 0, 'a bottomless rebuild spent a round it should never consume');
    assert.equal(spend.afterPlain, spend.m9Mag - 1, 'the plain twin did not spend its round');

    assert.deepStrictEqual(errors, []);
    console.log('Bottomless flag consistency passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });