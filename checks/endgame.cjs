// Endgame timer warning: a timed match crosses into its final minute, fires
// exactly one audio sting and pulses the HUD amber; rematches re-arm it,
// reduced motion keeps the color cue but drops the pulse, and an unlimited
// clock never warns. Run with the same Chrome and Playwright environment as
// checks/offline.cjs.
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

    // Count the sting without playing audio; everything else runs on the real
    // game loop, so the alarm's once-per-match behavior is what gets exercised.
    await page.evaluate(() => {
      window.__stings = 0;
      AudioSys.finalMinute = () => { window.__stings++; };
    });
    const stings = () => page.evaluate(() => window.__stings);
    const timerCls = () => page.evaluate(() => document.getElementById('matchTimer').className);

    // Match 1 — normal settings: crossing the 60 s line warns exactly once.
    await page.evaluate(() => {
      UI.settings.timeLimit = 600;
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
    });
    assert.strictEqual(await stings(), 0, 'A sting fired before the clock hit a minute');
    assert.ok(!(await timerCls()).includes('warn'), 'The HUD warned too early');

    await page.evaluate(() => { DEBUG.G.timeLeft = 59.5; });
    await page.waitForFunction(() => document.getElementById('matchTimer').classList.contains('warn'));
    assert.strictEqual(await stings(), 1, 'No sting fired at the 60 s line');
    await page.waitForTimeout(800); // sit inside the warning band for a few seconds
    assert.strictEqual(await stings(), 1, 'The sting fired more than once per match');
    assert.ok((await timerCls()).includes('pulse'), 'The HUD timer lost its pulse under normal settings');

    // Match 2 — reduced motion: rematch re-arms the alarm; amber stays, pulse goes.
    await page.evaluate(() => { UI.settings.reducedMotion = true; MAIN.rematch(); });
    await page.evaluate(() => { MAIN.deploy(); DEBUG.G.timeLeft = 59.5; });
    await page.waitForFunction(() => window.__stings >= 2);
    assert.strictEqual(await stings(), 2, 'A rematch did not re-arm the sting');
    const cls = await timerCls();
    assert.ok(cls.includes('warn') && !cls.includes('pulse'), 'The pulse survived reduced motion: '+cls);

    // Match 3 — no time limit: an infinite clock never crosses the line.
    await page.evaluate(() => { UI.settings.reducedMotion = false; UI.settings.timeLimit = 0; MAIN.rematch(); });
    await page.evaluate(() => { MAIN.deploy(); });
    await page.waitForTimeout(400);
    assert.strictEqual(await stings(), 2, 'A sting fired in an unlimited match');
    assert.strictEqual(await page.evaluate(() => document.getElementById('matchTimer').textContent), '∞',
      'The HUD did not show the unlimited clock');

    assert.deepStrictEqual(errors, []);
    console.log('Endgame timer warning passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });