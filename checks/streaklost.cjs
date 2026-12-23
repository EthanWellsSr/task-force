// #51 streak-loss tell on death: dying with _streakKills > 0 must fire exactly
// one cue per death — a brief red flash on the #nextStreak tag (color-only with
// an .rm twin under reduced motion) plus a 'STREAK LOST' line that renderSpawn-
// Screen turns into the death card exactly once, fading out on its own. A
// streakless death stays quiet, damage spam during one death can't double-fire,
// and banked rewards survive the wipe untouched. Deaths run through the real
// damagePlayer path. Headless killcam replays don't finish naturally (the repo's
// other death checks force-finish them the same way), so each death is cut short
// with finishKillCam(null, 'RIFLE') — the spawn card renders either way and that
// is what the assertions below read.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

const sleep = ms => new Promise(r => setTimeout(r, ms));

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

    // Bootstrap a live match, wrap the tell so every firing is countable, and
    // seed one banked reward plus spawn protection (bots can't land damage).
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      window._slCount = 0;
      const orig = UI.streakLost.bind(UI);
      UI.streakLost = () => { window._slCount++; return orig(); };
      const p = DEBUG.player;
      if (!p._bankedStreaks.some(b => b.id === 'uav_probe'))
        p._bankedStreaks.push({ id: 'uav_probe', name: 'UAV' });
    });

    const lineState = () => page.evaluate(() => {
      const el = document.getElementById('streakLostLine');
      return {
        hidden: el.classList.contains('hidden'),
        show: el.classList.contains('show'),
        text: el.textContent,
        pending: UI._streakLostPending,
        slCount: window._slCount,
        deathInfoShown: !document.getElementById('deathInfo').classList.contains('hidden'),
      };
    });
    const waitSpawn = async () => {
      for (let i = 0; i < 80; i++) { // KILLCAM_DUR + fade margin
        const vis = await page.evaluate(() => !document.getElementById('spawnScreen').classList.contains('hidden'));
        if (vis) return true;
        await sleep(150);
      }
      return false;
    };
    const revive = async () => {
      for (let i = 0; i < 80; i++) {
        const ready = await page.evaluate(() => {
          if (DEBUG.G.state === 'dead') DEBUG.player.respawnT = 0; // force-finished killcam may leave the countdown idle
          return DEBUG.G.state === 'dead' && DEBUG.player.respawnT <= 0;
        });
        if (ready) break;
        await sleep(150);
      }
      await page.evaluate(() => MAIN.deploy());
      return page.evaluate(() => ({ alive: DEBUG.player.alive, state: DEBUG.G.state }));
    };

    // Phase 1 — streak death: three kills of progress, one kill in hand. The
    // flash lands on the tag synchronously with damagePlayer; spamming damage
    // during the same death must not fire a second cue.
    const p1 = await page.evaluate(() => {
      const p = DEBUG.player;
      const enemy = DEBUG.G.combatants.find(c => !c.isPlayer && c.team !== p.team);
      p._streakKills = 3;
      p.spawnProtectT = 0;
      damagePlayer(250, enemy, 'M4A1', false);
      if (DEBUG.G.state === 'killcam') finishKillCam(null, 'RIFLE');
      damagePlayer(250, enemy, 'M4A1', false); // dead already — guard holds
      return {
        slCount: window._slCount,
        lostClass: document.getElementById('nextStreak').classList.contains('lost'),
        alive: p.alive, deaths: p.deaths,
        bankLen: p._bankedStreaks.length, bankId: p._bankedStreaks[0] && p._bankedStreaks[0].id,
      };
    });
    assert.strictEqual(p1.slCount, 1, 'streak death fired a different number of cues: ' + p1.slCount);
    assert.ok(p1.lostClass, 'streak tag never got the lost flash class');
    assert.strictEqual(p1.alive, false, 'damagePlayer did not kill the player');
    assert.strictEqual(p1.bankLen, 1, 'death disturbed the banked-reward list');
    assert.strictEqual(p1.bankId, 'uav_probe', 'banked reward changed identity');

    assert.ok(await waitSpawn(), 'spawn screen never came up after the streak death');
    const l1 = await lineState();
    assert.ok(l1.deathInfoShown, 'death card was not showing');
    assert.ok(!l1.hidden && l1.show, 'STREAK LOST line never rendered on the card: ' + JSON.stringify(l1));
    assert.strictEqual(l1.text, 'STREAK LOST', 'wrong line text: ' + l1.text);
    assert.strictEqual(l1.pending, false, 'pending tell was not consumed exactly once');
    assert.strictEqual(l1.slCount, 1, 'a second cue fired while waiting on the spawn screen');

    // Phase 2 — streakless death stays quiet. Revive for real, zero the
    // progress, die again: no new cue, and the card renders without the line.
    const r2 = await revive();
    assert.ok(r2.alive && r2.state === 'playing', 'revive failed: ' + JSON.stringify(r2));
    const p3 = await page.evaluate(() => {
      const p = DEBUG.player;
      p._streakKills = 0;
      p.spawnProtectT = 0;
      damagePlayer(250, DEBUG.G.combatants.find(c => !c.isPlayer && c.team !== p.team), 'M4A1', false);
      if (DEBUG.G.state === 'killcam') finishKillCam(null, 'RIFLE');
      return { slCount: window._slCount };
    });
    assert.strictEqual(p3.slCount, 1, 'streakless death fired a cue');
    assert.ok(await waitSpawn(), 'spawn screen never came up after the streakless death');
    const l2 = await lineState();
    assert.ok(l2.hidden && !l2.show, 'streakless death rendered the STREAK LOST line: ' + JSON.stringify(l2));
    assert.strictEqual(l2.slCount, 1, 'cue count moved on a streakless death');

    // Phase 3 — reduced motion keeps the flash color-only (.rm twin) and the
    // card line still renders exactly once per streak death.
    await page.evaluate(() => { UI.settings.reducedMotion = true; });
    const r3 = await revive();
    assert.ok(r3.alive && r3.state === 'playing', 'second revive failed: ' + JSON.stringify(r3));
    const p4 = await page.evaluate(() => {
      const p = DEBUG.player;
      p._streakKills = 2;
      p.spawnProtectT = 0;
      damagePlayer(250, DEBUG.G.combatants.find(c => !c.isPlayer && c.team !== p.team), 'M4A1', false);
      if (DEBUG.G.state === 'killcam') finishKillCam(null, 'RIFLE');
      const tag = document.getElementById('nextStreak');
      return { slCount: window._slCount, lost: tag.classList.contains('lost'), rm: tag.classList.contains('rm') };
    });
    assert.strictEqual(p4.slCount, 2, 'RM streak death cue count wrong: ' + p4.slCount);
    assert.ok(p4.lost && p4.rm, 'RM flash missing its color-only twin class: ' + JSON.stringify(p4));
    assert.ok(await waitSpawn(), 'spawn screen never came up after the RM death');
    const l3 = await lineState();
    assert.ok(!l3.hidden && l3.show, 'RM death card lost the STREAK LOST line: ' + JSON.stringify(l3));

    // Final — across all three deaths the bank never moved.
    const bank = await page.evaluate(() => ({
      len: DEBUG.player._bankedStreaks.length,
      id: DEBUG.player._bankedStreaks[0] && DEBUG.player._bankedStreaks[0].id,
    }));
    assert.deepStrictEqual(bank, { len: 1, id: 'uav_probe' }, 'banked rewards were disturbed');

    assert.deepStrictEqual(errors, [], 'console errors: ' + errors.join(' | '));
    console.log('[streaklost] all assertions passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });