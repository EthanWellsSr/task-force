// #20 damage-direction chevrons: a hit outside your view stacks a fading red
// wedge in #dmgIndicator aimed at the attacker's position recorded at hit time,
// up to three deep; respawn (deploy) clears them immediately. Everything here
// runs through page.evaluate — no real clicks — and the sim is paused after
// deploy so bot fire can't sneak wedges in. Geometry: yaw=0 faces (-sin,-cos),
// so an attacker at +z is dead behind → combat.js rel=-π → wedge rotate(π).
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

const TAU = Math.PI * 2;
const wrap = a => { const t = a % TAU; return t < 0 ? t + TAU : t; };
const circDist = (a, b) => { const d = Math.abs(wrap(a) - wrap(b)); return Math.min(d, TAU - d); };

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

    // Boot an offline match and deploy, then pause the world so only scripted
    // hits move wedges. Shielded anyway in case a stray frame slips through.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      DEBUG.G.state = 'paused';
    });

    // Wedge snapshot: rotation in rad (wrapped) and inline opacity. damagePlayer
    // only fires while G.state==='playing', so each scripted hit flips to playing
    // and back inside one synchronous evaluate — no rAF frame can slip in between.
    const wedges = () => page.evaluate(() => Array.from(document.getElementById('dmgIndicator').children).map(w => ({
      angle: parseFloat(w.style.transform.match(/rotate\(([-\d.e]+)rad\)/)[1]),
      op: w.style.opacity,
    })));
    const hitFrom = (dx, dz, dmg) => page.evaluate(([x, z, d]) => {
      const was = DEBUG.G.state;
      DEBUG.G.state = 'playing';
      const p = DEBUG.player.pos;
      // startKillCam and friends touch THREE internals, so the fake attacker's
      // pos must be a real Vector3 — same constructor as the player's.
      const V = p.constructor;
      damagePlayer(d, { pos: new V(p.x + x, p.y, p.z + z), team: 'enemy' }, 'RIFLE', false, true);
      if (DEBUG.player.alive) DEBUG.G.state = was; // death branch owns the state when it lands
    }, [dx, dz, dmg]);

    // Hit from dead behind (yaw=0 → forward is -z): one wedge, rotated ~π so it
    // points rearward — the whole point of the feature.
    await page.evaluate(() => { DEBUG.player.yaw = 0; });
    await hitFrom(0, 6, 25);
    let ws = await wedges();
    assert.strictEqual(ws.length, 1, 'hit from behind produced no wedge');
    assert.ok(circDist(ws[0].angle, Math.PI) < 0.05, 'rear wedge not pointed rearward: ' + JSON.stringify(ws));
    assert.strictEqual(ws[0].op, '0.9', 'fresh wedge did not start at full opacity');

    // A side hit stacks as a second, independent wedge (world angle atan2(6,0)=π/2).
    await hitFrom(6, 0, 15);
    ws = await wedges();
    assert.strictEqual(ws.length, 2, 'second hit did not stack a wedge');
    assert.ok(circDist(ws[1].angle, Math.PI / 2) < 0.05, 'side wedge aimed wrong: ' + JSON.stringify(ws));

    // Cap of three: a front hit (rel=0 → rotate 0) plus a repeat rear hit keep the
    // box at three and drop the oldest entry (the first rear wedge).
    await hitFrom(0, -6, 15);
    await hitFrom(0, 6, 15);
    ws = await wedges();
    assert.strictEqual(ws.length, 3, 'cap failed');
    assert.ok(circDist(ws[0].angle, Math.PI / 2) < 0.05, 'oldest wedge not evicted: ' + JSON.stringify(ws));
    assert.ok(circDist(ws[2].angle, Math.PI) < 0.05, 'newest wedge wrong: ' + JSON.stringify(ws));

    // Wedges fade out on their own clock — no respawn required.
    await page.waitForTimeout(1300);
    assert.strictEqual((await wedges()).length, 0, 'faded wedges never cleaned up');

    // The lethal hit lands its own wedge; dying must not clear it early, but the
    // next deploy (respawn) has to wipe whatever is left mid-fade. Killcam needs a
    // real attacker replay path, so run the whole death inside one synchronous
    // evaluate — force-finish the killcam before any frame can play it.
    const death = await page.evaluate(() => {
      DEBUG.player.hp = 100;
      DEBUG.G.state = 'playing';
      const p = DEBUG.player.pos;
      damagePlayer(999, { pos: new p.constructor(p.x, p.y, p.z + 6), team: 'enemy' }, 'RIFLE', false, true);
      if (DEBUG.G.state === 'killcam') finishKillCam(null, 'RIFLE');
      // either outcome leaves a terminal state: 'dead' from the death branch, or
      // 'dead' again after force-finishing the killcam above.
      return { state: DEBUG.G.state, wedges: document.getElementById('dmgIndicator').children.length };
    });
    assert.strictEqual(death.state, 'dead', 'lethal hit did not kill the player');
    assert.ok(death.wedges >= 1, 'lethal hit left no wedge to clear on respawn');

    await page.evaluate(() => { DEBUG.player.respawnT = 0; MAIN.deploy(); });
    const post = await page.evaluate(() => ({
      state: DEBUG.G.state,
      alive: DEBUG.player.alive,
      wedges: document.getElementById('dmgIndicator').children.length,
    }));
    assert.strictEqual(post.state, 'playing', 'respawn did not return to playing');
    assert.ok(post.alive, 'respawned player not alive');
    assert.strictEqual(post.wedges, 0, 'respawn left stale chevrons on the HUD');

    assert.deepStrictEqual(errors, []);
    console.log('Damage-direction chevrons passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });