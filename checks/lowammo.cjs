// #34 low-ammo band agreement: the amber tint (#ammoCount.low), the single dry-click
// edge, and the RELOAD prompt must all flip on the same round for every magazine size.
// Before this fix the prompt used a floor-of-1 quarter band while the tint used a
// floor-of-3 band, so small magazines (usp) showed amber one to two rounds before the
// hint ever suggested reloading. This check steps each weapon's mag from full down to
// zero in one paused-sim evaluate per weapon and asserts the three signals agree at
// every round: tint on exactly when the prompt is visible, one click total across the
// whole sweep, landing on the same crossing round for both. The sim stays paused; UI
// functions are driven by direct call and AudioSys.dry is spied on.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

// Sweep one weapon's mag downward, snapshotting tint / clicks / prompt per round.
const SWEEP = `
  DEBUG.player.weapons = [weaponStateForKey(KEY)];
  DEBUG.player.cur = 0;
  DEBUG.player.reloadT = 0;
  const p = DEBUG.player, w = curW();
  window.__clicks = 0;
  const band = UI.lowAmmoBand(w.def.mag);
  const out = [];
  for (let m = w.def.mag; m >= 0; m--) {
    w.mag = m;
    UI.updateHud(p, w.def, w);
    UI.updateReload(p, w);
    out.push({
      mag: m,
      band,
      tint: document.querySelector('#ammoCount').classList.contains('low'),
      clicks: window.__clicks,
      promptHidden: document.getElementById('reloadHint').classList.contains('hidden'),
      promptText: document.getElementById('reloadText').textContent,
    });
  }
  return out;
`;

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

    const EV = body => page.evaluate(new Function(body));
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      window.__clicks = 0;
      AudioSys.dry = function () { window.__clicks++; };
      DEBUG.G.state = 'paused';
    });

    // m9: 15-round mag, band 3 — the rifle/pistol pair that already agreed.
    const sweepWeapon = key => EV(SWEEP.replace('KEY', JSON.stringify(key)));
    for (const [key, full, band] of [['m9',15,3], ['usp',12,3], ['m4a1',30,6]]) {
      const s = await sweepWeapon(key);
      assert.strictEqual(s.length, full + 1, key + ' swept the wrong number of rounds');
      for (const row of s) {
        // The three signals flip together at every round: amber tint on exactly when
        // the RELOAD hint is visible, never before it and never after.
        const expectLow = row.mag < full && row.mag <= band;
        assert.strictEqual(row.tint, expectLow, key + ' mag ' + row.mag + ': tint disagrees with band');
        assert.strictEqual(row.promptHidden === false, expectLow,
          key + ' mag ' + row.mag + ': prompt does not agree with the tint');
      }
      // Exactly one dry click across the whole sweep, on the crossing round itself —
      // the first round where both signals light up (mag drops to exactly the band).
      // Clicks is a cumulative counter, so count increments between consecutive rows.
      let prev = 0; const crossings = [];
      for (const row of s) { if (row.clicks > prev) crossings.push(row); prev = row.clicks; }
      assert.strictEqual(crossings.length, 1, key + ' clicked at more than one round: ' + JSON.stringify(crossings));
      assert.strictEqual(crossings[0].mag, band,
        key + ' did not click on the crossing round: ' + JSON.stringify(crossings[0]));
      // The prompt names a reload on the crossing round.
      assert.ok(crossings[0].promptText.includes('RELOAD'),
        key + ' crossing round has no RELOAD prompt: ' + crossings[0].promptText);
    }

    // usp is the regression case: old code lit the prompt at mag <= 2 while the tint
    // went amber at mag <= 3, so two rounds ran mismatched. Assert the unified edge:
    // at band (3) both are on, one round above neither is.
    const usp = await sweepWeapon('usp');
    assert.ok(usp.find(r => r.mag === 3).promptText.includes('RELOAD'),
      'usp no longer prompts at the amber band');
    assert.strictEqual(usp.find(r => r.mag === 4).tint, false, 'usp tints above its band');
    assert.strictEqual(usp.find(r => r.mag === 4).promptHidden, true, 'usp prompts above its band');

    assert.deepStrictEqual(errors, []);
    console.log('Low-ammo band agreement passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });