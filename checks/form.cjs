// #17 recent match form: every committed match end stores one entry (map, mode,
// outcome, K/D) in the Profile via localStorage; the end screen renders a compact
// RECENT FORM strip, newest first, capped at five. Entries must survive a rematch
// flow and a full page reload; hand-edited oversize saves get trimmed on load.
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

    // Two committed matches: a forced win with a 3.50 K/D, then a loss at .25.
    const twoMatches = await page.evaluate(() => {
      Profile.reset(); // fresh save so the form starts empty and deterministic
      const strip = () => [...document.getElementById('endForm').children].map(r => r.textContent);
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.kills = 7; DEBUG.player.deaths = 2;
      endMatch(true);
      const afterWin = { rows: strip(), saved: Profile.load().recentForm };
      MAIN.startMatch('derrickdunes', 'tdm');
      MAIN.deploy();
      DEBUG.player.kills = 1; DEBUG.player.deaths = 4;
      endMatch(false);
      return { afterWin, afterLoss: { rows: strip(), saved: Profile.load().recentForm } };
    });
    assert.strictEqual(twoMatches.afterWin.rows.length, 1, 'End screen did not render the form strip');
    assert.ok(twoMatches.afterWin.rows[0].includes('FREIGHTLOCK'), 'Map name missing from the win row');
    assert.ok(twoMatches.afterWin.rows[0].includes('3.50 K/D'), 'K/D missing: ' + twoMatches.afterWin.rows[0]);
    assert.deepStrictEqual(twoMatches.afterWin.saved, [
      { map: 'freightlock', mode: 'tdm', outcome: 'win', kd: 3.5 },
    ]);
    assert.strictEqual(twoMatches.afterLoss.rows.length, 2, 'Second match did not append to the strip');
    assert.ok(twoMatches.afterLoss.rows[0].startsWith('LOSS'), 'Newest entry is not first: ' + twoMatches.afterLoss.rows[0]);
    assert.ok(twoMatches.afterLoss.rows[0].includes('DERRICK DUNES'), 'Newest match missing its map name');
    assert.deepStrictEqual(twoMatches.afterLoss.saved.map(e => e.outcome), ['loss', 'win']);

    // Full reload: entries live in localStorage, and a third committed match
    // shows all three on the strip with the persisted two still below.
    await page.reload();
    const afterReload = await page.evaluate(() => {
      MAIN.startMatch('breachworks', 'tdm');
      MAIN.deploy();
      DEBUG.player.kills = 3; DEBUG.player.deaths = 3;
      endMatch(true);
      return [...document.getElementById('endForm').children].map(r => r.textContent);
    });
    assert.strictEqual(afterReload.length, 3, 'Entries did not persist across reload: ' + afterReload.length);
    assert.ok(afterReload[0].includes('BREACHWORKS'), 'Newest row missing after reload');
    assert.ok(afterReload.some(t => t.includes('DERRICK DUNES')), 'Persisted derrickdunes entry vanished after reload');
    assert.ok(afterReload.some(t => t.includes('FREIGHTLOCK')), 'Persisted freightlock entry vanished after reload');

    // Oversize hand-edited save trims to five on load; normalize keeps entries in
    // array order up to the cap (same first-wins rule as every other field).
    const capped = await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem(Profile.KEY));
      raw.recentForm = Array.from({ length: 8 }, (_, i) => ({ map: 'm' + i, mode: 'tdm', outcome: 'loss', kd: i }));
      localStorage.setItem(Profile.KEY, JSON.stringify(raw));
      const p = Profile.load();
      return { len: p.recentForm.length, first: p.recentForm[0].map, last: p.recentForm[p.recentForm.length - 1].map };
    });
    assert.strictEqual(capped.len, 5, 'Oversize recentForm was not trimmed to five');
    assert.strictEqual(capped.first, 'm0', 'Trim dropped the wrong end of the list');
    assert.strictEqual(capped.last, 'm4', 'Trim stopped at the wrong entry');

    assert.deepStrictEqual(errors, []);
    console.log('Recent match form passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });