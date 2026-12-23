// #50 stun whiteout cap: P48 reserves full information denial for the
// flashbang — stun is 'see-but-can't-act', so main.js now feeds UI.stunOverlay
// a haze that peaks at the 0.65 ceiling reduced motion already used instead of
// snapping to pure white. The check runs a live playing match (the overlay is
// only fed from the frame loop), spawns protect keeps the player untouched, and
// three phases pin the contract: while stunned at high remaining time the
// #stunFlash opacity sits at the cap and never crosses it across repeated
// samples; in the fade region it tracks the capped formula below the ceiling;
// and once stunT genuinely expires through real frame decay the overlay reads
// back to zero.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const CAP = 0.65;

async function opacity(page) {
  return page.evaluate(() => parseFloat(document.getElementById('stunFlash').style.opacity || '0'));
}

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

    // Bootstrap a live playing TDM match. Spawn protection outlasts the check,
    // so bots can do everything except land damage on the sample player.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
    });

    // Phase 0 — no stun, no haze: the overlay reads zero before anything is armed.
    assert.strictEqual(await opacity(page), 0, 'stun overlay was not clear at match start');

    // Phase 1 — capped hold. stunT/stunMax sits well above the 1/1.3 pin
    // threshold, so every sample must land exactly on the cap ceiling: visible,
    // but never the pure-white blind the flashbang owns.
    await page.evaluate(() => { const p = DEBUG.player; p.stunMax = 30; p.stunT = 25; });
    for (let i = 0; i < 3; i++) {
      await sleep(150);
      const op = await opacity(page);
      assert.ok(op > CAP - 0.01, 'stun haze did not hold at the cap: got ' + op);
      assert.ok(op <= CAP + 1e-9, 'stun overlay exceeded the cap: got ' + op);
    }

    // Phase 2 — fade region. A short remaining stun puts the shape below the
    // ceiling; the written opacity must still track min(0.65, 1.3*stunT/stunMax)
    // within a few frames of decay.
    await page.evaluate(() => { const p = DEBUG.player; p.stunT = 6; });
    await sleep(200);
    const pair = await page.evaluate(() => ({
      op: parseFloat(document.getElementById('stunFlash').style.opacity || '0'),
      u: Math.min(0.65, 1.3 * DEBUG.player.stunT / DEBUG.player.stunMax),
    }));
    assert.ok(pair.op > 0 && pair.op < CAP - 0.05,
      'fade-region opacity wrong: got ' + pair.op);
    assert.ok(Math.abs(pair.op - pair.u) <= 0.05,
      'opacity drifted from the capped formula: op=' + pair.op + ' u=' + pair.u);

    // Phase 3 — real expiry. Arm a sliver of stun and let frame decay run it
    // out; the loop must feed 0 the moment stunT hits zero.
    await page.evaluate(() => { DEBUG.player.stunT = 0.03; });
    let cleared = false;
    for (let i = 0; i < 40 && !cleared; i++) {
      await sleep(50);
      if ((await opacity(page)) === 0) cleared = true;
    }
    assert.ok(cleared, 'stun overlay never returned to zero after stunT expired');

    assert.deepStrictEqual(errors, [], 'console errors: ' + errors.join(' | '));
    console.log('[stuncap] all assertions passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });