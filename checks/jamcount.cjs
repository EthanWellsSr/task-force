// #56 Jam-window countdown: while commsJammed(player) holds, #jamTag stops
// being a static ON/OFF strip and counts the 15 s jam window down — "COMMS
// JAMMED nS" from G.jamUntil — reverting to the plain strip the moment the
// window lapses or the jam lifts. The visibility rides drawMinimap's jam
// start/end transition (refreshStreakTag), while the per-frame seconds ride
// UI.setJamCountdown right behind it. This check flips G.jamTeam/G.jamUntil
// directly (the same fields deployCounterUav writes) for the field scenarios,
// samples a real ticking window in-page, and drives one real
// KILLSTREAKS.cuav.deploy() from the friendly side to prove a friendly-side
// deployer never sees the tag. Text-only cue, so reduced motion needs no path.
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

    const tagState = () => page.evaluate(() => {
      const el = document.getElementById('jamTag');
      return { hidden: el.classList.contains('hidden'), text: el.textContent };
    });
    const waitForHidden = () => page.waitForFunction(
      () => document.getElementById('jamTag').classList.contains('hidden'),
      null, { timeout: 8000 });
    const waitForShown = () => page.waitForFunction(
      () => !document.getElementById('jamTag').classList.contains('hidden'),
      null, { timeout: 8000 });
    // Headless game time runs far slower than wall-clock (clamped dt on a slow
    // renderer), so never wait on real seconds for expiry: drive G.time by hand.
    const waitForCountdown = () => page.waitForFunction(
      () => /^COMMS JAMMED \d+S$/.test(document.getElementById('jamTag').textContent),
      null, { timeout: 8000 });

    // Start a match and deploy; the tag must be dark before any jam exists.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9; // nothing may kill us mid-check
    });
    let s = await tagState();
    assert.ok(s.hidden, 'tag is visible before any jam: ' + JSON.stringify(s));
    assert.equal(s.text, 'COMMS JAMMED', 'idle strip reads ' + JSON.stringify(s.text));

    // (B) A live jam on the player's team lights the tag and counts it down.
    await page.evaluate(() => {
      G.jamUntil = G.time + 15;
      G.jamTeam = DEBUG.player.team;
      G.jamFrom = 'enemy';
    });
    await waitForShown();
    await waitForCountdown(); // first frame may still carry the stale strip text
    s = await tagState();
    assert.match(s.text, /^COMMS JAMMED \d+S$/,
      'jam tag did not take countdown form: ' + JSON.stringify(s));
    const secs = +s.text.replace('COMMS JAMMED ', '').replace('S', '');
    assert.ok(secs <= 15 && secs >= 12,
      'fresh 15 s jam read implausible seconds: ' + JSON.stringify(s));

    // (C) The window actually ticks down and lapses. Shorten the arm, then
    // advance G.time one step per animation frame inside the page so expiry
    // lands after a handful of frames no matter how slow headless renders.
    await page.evaluate(() => { G.jamUntil = G.time + 5; });
    const seq = await page.evaluate(() => new Promise(res => {
      const el = document.getElementById('jamTag');
      const nums = [];
      let steps = 0;
      (function tick() {
        if (el.classList.contains('hidden')) return res({ nums, timedOut: false });
        const m = el.textContent.match(/^COMMS JAMMED (\d+)S$/);
        if (m && nums[nums.length - 1] !== +m[1]) nums.push(+m[1]);
        steps++;
        G.time += 0.9; // drive the jam window forward instead of waiting it out
        if (steps > 40) return res({ nums, timedOut: true });
        requestAnimationFrame(tick);
      })();
    }));
    assert.ok(!seq.timedOut, 'jam window never lapsed: ' + JSON.stringify(seq.nums));
    assert.ok(seq.nums.length >= 3,
      'countdown never sampled more than two values: ' + JSON.stringify(seq.nums));
    for (let i = 1; i < seq.nums.length; i++)
      assert.ok(seq.nums[i] <= seq.nums[i-1], 'countdown went backwards: ' + JSON.stringify(seq.nums));

    // (D) Expired window: tag stays dark and the strip text resets exactly.
    await waitForHidden();
    s = await tagState();
    assert.equal(s.text, 'COMMS JAMMED', 'expired jam left stale text: ' + JSON.stringify(s));
    await new Promise(r => setTimeout(r, 800)); // no re-light without a fresh jam
    s = await tagState();
    assert.ok(s.hidden && s.text === 'COMMS JAMMED',
      'tag came back after expiry: ' + JSON.stringify(s));

    // (E) Re-arm shows a fresh count, then one last lapse resets it.
    await page.evaluate(() => {
      G.jamUntil = G.time + 15;
      G.jamTeam = DEBUG.player.team;
      G.jamFrom = 'enemy';
    });
    await waitForShown();
    s = await tagState();
    assert.match(s.text, /^COMMS JAMMED \d+S$/, 're-armed jam read ' + JSON.stringify(s));
    await page.evaluate(() => { G.jamUntil = 0; });
    await waitForHidden();

    // (F) A real CUAV deploy from the friendly side jams everyone ELSE —
    // the player never sees their own jam.
    await page.evaluate(() => KILLSTREAKS.cuav.deploy());
    const f = await page.evaluate(() => ({
      windowLive: G.jamUntil > G.time,
      playerJammed: commsJammed(DEBUG.player),
    }));
    assert.ok(f.windowLive, 'friendly CUAV deploy did not open a jam window');
    assert.equal(f.playerJammed, false, 'deployer is jammed by their own CUAV');
    await new Promise(r => setTimeout(r, 500));
    s = await tagState();
    assert.ok(s.hidden, 'friendly-side deployer saw the jam tag: ' + JSON.stringify(s));

    assert.deepStrictEqual(errors, [], 'console errors: ' + errors.join(' | '));
    console.log('[jamcount] all assertions passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });