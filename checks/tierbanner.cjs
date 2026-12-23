// #30 gun-game tier banner: any ladder change pops a short callout naming the
// new gun under the crosshair — amber upgrade (pop only), red demotion (.down,
// queued until deploy since a demoted player isn't rearmed until then), gold
// glow on ladder completion (.done). Reduced motion keeps it hidden entirely.
// All changes are driven by calling advanceGunGame directly for the player in
// a paused sim; banner text is checked against GUN_LADDER before it clears.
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
      MAIN.startMatch('freightlock', 'gungame');
      MAIN.deploy();
      DEBUG.G.state = 'paused';
      const bot = G.bots.find(b => b.team !== DEBUG.player.team);
      return {
        mode: G.modeId, tier: DEBUG.player.tier, queued: DEBUG.player._tierBanner,
        ladderLen: GUN_LADDER.length, m9Name: WEAPONS[GUN_LADDER[0]].name,
        uspName: WEAPONS[GUN_LADDER[1]].name, topName: WEAPONS[GUN_LADDER[GUN_LADDER.length-1]].name,
        gun: DEBUG.player.weapons[0].def.key, botFound: !!bot,
      };
    });
    assert.equal(setup.mode, 'gungame', 'mode did not resolve to gun game');
    assert.equal(setup.tier, 0, 'match start did not seat the player on tier 0');
    assert.equal(setup.queued, null, 'a stale demotion banner survived match prep');
    assert.ok(setup.botFound, 'no enemy bot available as a ladder victim');

    // Phase 1 — player tier-up: weapon swaps to the next rung and an amber
    // banner pops naming it (no down/done styling).
    const up = await page.evaluate(() => {
      window.__bot = G.bots.find(b => b.team !== DEBUG.player.team);
      advanceGunGame(DEBUG.player, window.__bot, 'RIFLE');
      const el = document.getElementById('tierBanner');
      return {
        tier: DEBUG.player.tier,
        gun: DEBUG.player.weapons[0].def.key,
        hidden: el.classList.contains('hidden'),
        pop: el.classList.contains('pop'),
        down: el.classList.contains('down'),
        done: el.classList.contains('done'),
        text: el.textContent,
        expect: WEAPONS[GUN_LADDER[DEBUG.player.tier]].name,
      };
    });
    assert.equal(up.tier, 1, 'tier-up did not advance the ladder');
    assert.equal(up.gun, 'usp', 'the tier-up weapon was not the second rung');
    assert.ok(!up.hidden && up.pop, 'the upgrade banner did not pop');
    assert.equal(up.text, up.expect, 'banner text does not name the new gun');
    assert.equal(up.expect, setup.uspName);
    assert.ok(!up.down && !up.done, 'upgrade used demotion/completion styling');

    // Phase 2 — knife demotion while down: the banner queues instead of
    // popping (the gun only changes back at deploy), then pops on deploy with
    // red styling. A demotion from tier 0 queues nothing.
    const demo = await page.evaluate(() => {
      // let the phase-1 upgrade banner finish fading before demoting, so this
      // phase can tell a queue from a leftover pop
      const el0 = document.getElementById('tierBanner');
      el0.classList.add('hidden'); el0.classList.remove('pop', 'down', 'done');
      advanceGunGame(G.bots.find(b => b.team !== DEBUG.player.team), DEBUG.player, 'KNIFE');
      const el = document.getElementById('tierBanner');
      const queuedWhileDead = { hidden: el.classList.contains('hidden'), tier: DEBUG.player.tier, flag: DEBUG.player._tierBanner };
      MAIN.deploy(); // rearms at tier 0 and pops the queued banner
      DEBUG.G.state = 'paused';
      return {
        ...queuedWhileDead,
        gun: DEBUG.player.weapons[0].def.key,
        shown: !el.classList.contains('hidden'),
        pop: el.classList.contains('pop'),
        down: el.classList.contains('down'),
        text: el.textContent,
        afterZero: (() => { // demotion at the bottom rung queues nothing
          advanceGunGame(G.bots.find(b => b.team !== DEBUG.player.team), DEBUG.player, 'THROWING KNIFE');
          return { tier: DEBUG.player.tier, flag: DEBUG.player._tierBanner };
        })(),
      };
    });
    assert.equal(demo.tier, 0, 'the knife did not demote the player to rung 0');
    assert.ok(demo.hidden, 'the queued demotion popped before deploy');
    assert.ok(demo.flag && demo.flag.kind === 'down', 'no demotion banner was queued for deploy');
    assert.equal(demo.gun, 'm9', 'deploy did not rearm the player at rung 0');
    assert.ok(demo.shown && demo.pop, 'the deploy did not pop the queued demotion banner');
    assert.ok(demo.down, 'the demotion banner lost its red styling');
    assert.equal(demo.text, setup.m9Name, 'demotion banner does not name the rearmed gun');
    assert.equal(demo.afterZero.tier, 0, 'a tier-0 demotion dropped below rung 0');
    assert.equal(demo.afterZero.flag, null, 'a tier-0 demotion queued a banner it should not show');

    // Phase 3 — the ladder completes: gold styling plus the final weapon name.
    const done = await page.evaluate(() => {
      DEBUG.player.tier = GUN_LADDER.length - 1;
      advanceGunGame(DEBUG.player, G.bots.find(b => b.team !== DEBUG.player.team), 'RIFLE');
      const el = document.getElementById('tierBanner');
      return {
        hidden: el.classList.contains('hidden'), pop: el.classList.contains('pop'),
        down: el.classList.contains('down'), done: el.classList.contains('done'),
        text: el.textContent, complete: DEBUG.player._gunGameComplete,
        expect: WEAPONS[GUN_LADDER[GUN_LADDER.length - 1]].name,
      };
    });
    assert.ok(done.complete, 'the finishing kill did not flag ladder completion');
    assert.ok(!done.hidden && done.pop, 'the completion banner did not pop');
    assert.ok(done.done && !done.down, 'completion lost its special styling');
    assert.equal(done.text, done.expect, 'completion banner does not name the final weapon');

    // Phase 4 — the banner clears itself after the animation window. Scene null
    // keeps frames light so its timer runs at full speed.
    await page.evaluate(() => { window.__savedScene = G.scene; G.scene = null; });
    await page.waitForFunction(() => document.getElementById('tierBanner').classList.contains('hidden'), null, { timeout: 8000 });
    await page.evaluate(() => { G.scene = window.__savedScene; });

    // Phase 5 — reduced motion keeps the banner away even on a tier-up.
    const rm = await page.evaluate(() => {
      UI.settings.reducedMotion = true;
      DEBUG.player.tier = 2;
      advanceGunGame(DEBUG.player, G.bots.find(b => b.team !== DEBUG.player.team), 'RIFLE');
      const el = document.getElementById('tierBanner');
      const snap = { hidden: el.classList.contains('hidden'), pop: el.classList.contains('pop') };
      UI.settings.reducedMotion = false;
      return { snap, tier: DEBUG.player.tier };
    });
    assert.equal(rm.tier, 3, 'reduced motion still advanced the ladder');
    assert.ok(rm.snap.hidden && !rm.snap.pop, 'reduced motion popped the tier banner anyway');

    assert.deepStrictEqual(errors, []);
    console.log('Gun-game tier banner passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });