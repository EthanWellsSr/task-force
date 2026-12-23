// #54 UAV uptime chip: while G.time < G.uavUntil and comms are not jammed, a
// small amber "UAV nS" countdown sits under the jam-tag slot in the #streaks
// block. The chip rides drawMinimap's per-frame state (main.js), hides on
// expiry, is swallowed by a jam, and reappears with its remainder when a jam
// ends mid-UAV because uavUntil is never cleared. This check drives the real
// KILLSTREAKS.uav.deploy() path for both deploys and flips G.jamTeam/
// G.jamUntil directly (the same fields deployCounterUav writes) for the jam
// scenarios. Text-only cue, so reduced motion needs no path.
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

    const chipState = () => page.evaluate(() => {
      const el = document.getElementById('uavChip');
      return { hidden: el.classList.contains('hidden'), text: el.textContent };
    });
    const waitForHidden = () => page.waitForFunction(
      () => document.getElementById('uavChip').classList.contains('hidden'),
      null, { timeout: 8000 });
    const waitForShown = () => page.waitForFunction(
      () => !document.getElementById('uavChip').classList.contains('hidden'),
      null, { timeout: 8000 });

    // Start a match and deploy; the chip must be dark before any UAV exists.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9; // nothing may kill us mid-check
    });
    let s = await chipState();
    assert.ok(s.hidden, 'chip is visible before any UAV deploy: ' + JSON.stringify(s));

    // Deploy a friendly UAV through the real streak registry → chip raises.
    await page.evaluate(() => KILLSTREAKS.uav.deploy());
    await waitForShown();
    s = await chipState();
    assert.match(s.text, /^UAV 20S$/, 'fresh deploy reads ' + JSON.stringify(s.text));

    // Tick it down: shorten the window and let expiry hide the chip.
    await page.evaluate(() => { G.uavUntil = G.time + 1; });
    await waitForHidden();

    // A second deploy re-arms the count.
    await page.evaluate(() => KILLSTREAKS.uav.deploy());
    await waitForShown();
    s = await chipState();
    assert.ok(!s.hidden && /^UAV \d+S$/.test(s.text),
      'second deploy did not re-arm: ' + JSON.stringify(s));

    // An enemy jam swallows the map while the UAV window is still running.
    const jamLeft = await page.evaluate(() => {
      const p = DEBUG.player;
      G.jamTeam = p.team; // the jam LANDS ON the player's team
      G.jamUntil = G.time + 10;
      return Math.max(0, Math.ceil(G.uavUntil - G.time));
    });
    assert.ok(jamLeft > 2, 'UAV window expired before the jam test could use it: ' + jamLeft);
    await waitForHidden();
    const jamTagUp = await page.evaluate(() =>
      !document.getElementById('jamTag').classList.contains('hidden'));
    assert.ok(jamTagUp, 'the COMMS JAMMED tag did not light while the map was swallowed');

    // Jam lifts mid-UAV → the window's remainder comes back with the chip.
    await page.evaluate(() => { G.jamUntil = 0; });
    await waitForShown();
    s = await chipState();
    assert.match(s.text, /^UAV \d+S$/, 'returned chip reads ' + JSON.stringify(s.text));

    // With no UAV window at all the chip stays dark.
    await page.evaluate(() => { G.uavUntil = 0; });
    await waitForHidden();

    assert.deepStrictEqual(errors, [], 'console errors: ' + errors.join(' | '));
    console.log('[uavchip] all assertions passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });