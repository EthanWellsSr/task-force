// #22 low-ammo amber: the counter turns amber as the active magazine drops under a
// quarter of its size and plays exactly one dry click on that crossing; reload or a
// weapon swap re-arms the edge. Gun Game ladder steps and scavenger resupply never
// false-trigger it, and per-shot-loading crossbows stay silent (their trigger-pull
// dry-click belongs to main.js). The sim stays paused: every phase drives updateHud
// by direct call inside one evaluate — CDP round-trips here run ~300 ms — and
// AudioSys.dry is spied on so clicks are counted, not heard.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

// Snapshot of everything the phases assert, read in the same tick as the action.
const SNAP = `
  const countEl = document.querySelector('#ammoBox #ammoCount');
  return {
    clicks: window.__clicks,
    lowClass: countEl.classList.contains('low'),
    magColor: getComputedStyle(document.getElementById('ammoMag')).color,
    mag: curW().mag,
    defMag: curW().def.mag,
    reserve: curW().reserve,
  };
`;

// Drop the live magazine under the low band (a quarter of size, floored at 3) and
// run one HUD pass over it.
const DROP_UNDER = `
  const wm = curW();
  wm.mag = Math.max(1, Math.min(Math.round(wm.def.mag * 0.2), wm.def.mag - 1));
  UI.updateHud(DEBUG.player, wm.def, wm);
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

    // Strings with `return` need a function body, same trick as the other checks.
    const EV = body => page.evaluate(new Function(body));

    // Boot an offline match, deploy, then spy on the dry-click cue. The original
    // loadout stays reachable for the scavenger phase's restore.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      window.__origWeapons = DEBUG.player.weapons;
      window.__clicks = 0;
      AudioSys.dry = function () { window.__clicks++; };
      DEBUG.G.state = 'paused';
    });

    // Baseline: fresh full magazine — no amber, no click.
    let s = await EV(`UI.updateHud(DEBUG.player, curW().def, curW()); ${SNAP}`);
    assert.strictEqual(s.lowClass, false, 'full magazine went low');
    assert.strictEqual(s.clicks, 0, 'baseline clicked');
    assert.notStrictEqual(s.magColor, 'rgb(255, 188, 80)', 'full magazine is already amber');

    // Cross under the quarter mark: amber number + exactly one dry click.
    s = await EV(`${DROP_UNDER} ${SNAP}`);
    assert.ok(s.mag > 0 && s.mag < s.defMag, 'setup did not leave a partial mag: ' + JSON.stringify(s));
    assert.strictEqual(s.lowClass, true, 'dropping under a quarter did not go low');
    assert.strictEqual(s.clicks, 1, 'crossing under should click once, not zero or many');
    assert.strictEqual(s.magColor, 'rgb(255, 188, 80)', 'low ammo is not amber: ' + s.magColor);

    // Hovering below the line stays silent — one cue per magazine, not per frame.
    s = await EV(`UI.updateHud(DEBUG.player, curW().def, curW()); UI.updateHud(DEBUG.player, curW().def, curW()); ${SNAP}`);
    assert.strictEqual(s.clicks, 1, 'holding below the line clicked again');
    assert.strictEqual(s.lowClass, true, 'low class fell off while still low');

    // A reload fills the mag back up: no click on the refill, and the edge re-arms —
    // one more drop clicks once more.
    s = await EV(`curW().mag = curW().def.mag; UI.updateHud(DEBUG.player, curW().def, curW()); ${SNAP}`);
    assert.strictEqual(s.lowClass, false, 'full mag after reload still low');
    assert.strictEqual(s.clicks, 1, 'refilling the mag clicked');
    s = await EV(`${DROP_UNDER} ${SNAP}`);
    assert.strictEqual(s.clicks, 2, 'reload did not re-arm the cue');
    assert.strictEqual(s.lowClass, true);

    // Gun Game ladder step: tier up and swap onto a fresh full-mag ladder weapon.
    // Arriving low-ammo-free must not false-trigger even though the old gun sat low.
    s = await EV(`
      DEBUG.player.tier = (DEBUG.player.tier || 0) + 1;
      setPlayerGunGameWeapon();
      UI.updateHud(DEBUG.player, curW().def, curW());
      ${SNAP}
    `);
    assert.strictEqual(s.clicks, 2, 'ladder step false-triggered the cue');
    assert.strictEqual(s.lowClass, false, 'fresh ladder weapon shows as low');
    assert.strictEqual(s.mag, s.defMag, 'ladder swap did not hand out a full mag');

    // Per-shot-load exclusion: an emptied crossbow must not add a second sound —
    // its dry-click already fires on the trigger pull in main.js.
    s = await EV(`
      DEBUG.player.weapons = [weaponStateForKey('crossbow')];
      DEBUG.player.cur = 0;
      curW().mag = 0;
      UI.updateHud(DEBUG.player, curW().def, curW());
      ${SNAP}
    `);
    assert.strictEqual(s.clicks, 2, 'empty crossbow clicked through the low band');

    // Scavenger resupply tops up reserve only: passing a corpse must not click or
    // change the band on a weapon already sitting under the line.
    const scav = await EV(`
      DEBUG.player.weapons = window.__origWeapons;
      DEBUG.player.cur = 0;
      DEBUG.player.perks.add('scavenger');
      const wm = curW();
      wm.reserve = 0; // force a gainable top-up on the restored rifle
      UI.updateHud(DEBUG.player, wm.def, wm);
      const beforeClicks = window.__clicks;
      const beforeLow = document.querySelector('#ammoBox #ammoCount').classList.contains('low');
      const bot = DEBUG.G.bots[0];
      bot.alive = false;
      bot._looted = false;
      const p = DEBUG.player.pos;
      bot.pos.set(p.x + 0.5, p.y, p.z); // within SCAV_R and the floor check
      updateScavenger();
      UI.updateHud(DEBUG.player, wm.def, wm);
      return {
        beforeClicks, beforeLow,
        clicks: window.__clicks,
        lowClass: document.querySelector('#ammoBox #ammoCount').classList.contains('low'),
        reserve: curW().reserve,
        looted: bot._looted,
      };
    `);
    assert.ok(scav.looted, 'corpse was not picked up — scavenger setup drifted');
    assert.ok(scav.reserve > 0, 'scavenger did not resupply reserve ammo');
    assert.strictEqual(scav.clicks, scav.beforeClicks, 'scavenger pickup clicked');
    assert.strictEqual(scav.lowClass, scav.beforeLow, 'scavenger pickup changed the low band');

    assert.deepStrictEqual(errors, []);
    console.log('Low-ammo amber passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });