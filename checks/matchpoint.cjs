// #57 Match-point tag: while a shown scorebar side sits one point from a kill
// limit (value === goal - 1 and the match is still live), that side's segment
// carries an amber "MATCH POINT" chip; crossing or lowering clears it, a
// changed goal re-evaluates against the new number, and gun game's ladder
// never shows one. Scores are driven through G.scores directly — the win check
// only fires from combat.js kill awards, so the match stays live above any
// limit we set here. Text-only chip, so reduced motion needs no path.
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

    const mp = key => page.evaluate(k => {
      const el = document.querySelector('#scorebar .team-score.' + k + ' .mpTag');
      return { hidden: el.classList.contains('hidden'), text: el.textContent };
    }, key);
    const waitMp = (key, shown) => page.waitForFunction(
      ([k, s]) => document.querySelector('#scorebar .team-score.' + k + ' .mpTag')
        .classList.contains('hidden') === !s,
      [key, shown], { timeout: 8000 });

    // Start a TDM match and pin the limit to a small deterministic number.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9; // nothing may kill us mid-check
      UI.settings.scoreLimit = 20; // updateScores re-reads it every frame
    });
    assert.ok((await mp('tf')).hidden && (await mp('sp')).hidden, 'tag lit before match point');

    // One point from the limit raises exactly that side's tag.
    await page.evaluate(() => { G.scores.tf = 19; });
    await waitMp('tf', true);
    assert.equal((await mp('tf')).text, 'MATCH POINT');
    assert.ok((await mp('sp')).hidden, 'the quiet side lit up too');

    // Dropping back below stays dark.
    await page.evaluate(() => { G.scores.tf = 5; });
    await waitMp('tf', false);

    // Both sides can hold it at once (TF and SP both one point down).
    await page.evaluate(() => { G.scores.tf = 19; G.scores.sp = 19; });
    await waitMp('tf', true);
    await waitMp('sp', true);

    // Crossing clears the crossed side's tag while the other keeps holding.
    await page.evaluate(() => { G.scores.sp = 20; });
    await waitMp('sp', false);
    assert.ok(!(await mp('tf')).hidden, 'the still-one-point side lost its tag');

    // A changed goal re-evaluates against the new number.
    await page.evaluate(() => { UI.settings.scoreLimit = 30; });
    await waitMp('tf', false); // 19 is not one point of 30 anymore
    await page.evaluate(() => { UI.settings.scoreLimit = 20; });
    await waitMp('tf', true);

    // Gun game's ladder never shows a match-point tag, however close to the
    // end the leader sits — drive the segment's own score key ('ffa0' for an
    // FFA player) one below GUN_LADDER.length and confirm it stays dark.
    await page.evaluate(() => { MAIN.startMatch('freightlock', 'gungame'); MAIN.deploy(); DEBUG.player.spawnProtectT = 1e9; });
    const ladder = await page.evaluate(() => {
      G.scores.ffa0 = GUN_LADDER.length - 1;
      return GUN_LADDER.length;
    });
    assert.ok(ladder > 2, 'ladder unexpectedly short: ' + ladder);
    await new Promise(r => setTimeout(r, 500));
    assert.ok((await mp('tf')).hidden && (await mp('sp')).hidden,
      'gun game showed a match-point tag');

    assert.deepStrictEqual(errors, [], 'console errors: ' + errors.join(' | '));
    console.log('[matchpoint] all assertions passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });