// #21 floating damage numbers: the player's hits pop a number over the victim's
// screen position; hits within ~300 ms merge into one running total, headshot
// chains turn amber, enemy-fired damage never pops one, and respawn clears.
// Everything runs through page.evaluate with the sim paused. CDP round-trips here
// run ~300 ms each, so every action+assertion pair lives inside ONE synchronous
// evaluate — no timing between steps can drift. Scripted hurts reset bot hp so no
// chain can accidentally kill its victim.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

// Burst a list of [dmg, headshot] hits at the pinned bot and snapshot the float
// box in the same tick, plus the bot's fresh screen projection for position checks.
const BURST_SNAPSHOT = `
  const box = document.getElementById('dmgFloats');
  const els = Array.from(box.children);
  const e0 = els[0];
  const v = window.__bot.pos.clone();
  v.y += 1.6;
  v.project(DEBUG.G.camera);
  return {
    count: els.length,
    text: e0 ? e0.textContent : null,
    crit: e0 ? e0.classList.contains('crit') : null,
    left: e0 ? parseFloat(e0.style.left) : NaN,
    top: e0 ? parseFloat(e0.style.top) : NaN,
    texts: els.map(el => el.textContent),
    px: (v.x * .5 + .5) * window.innerWidth,
    py: (-v.y * .5 + .5) * window.innerHeight,
    z: v.z,
  };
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

    // Boot an offline match, deploy, pause the world. Pin the player facing -z and
    // drop one enemy bot straight ahead so every scripted hit projects into view.
    // The camera is posed by hand because paused frames never re-run updatePlayer.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      const p = DEBUG.player.pos;
      DEBUG.player.yaw = 0;
      DEBUG.G.camera.position.set(p.x, p.y + eyeHeight(), p.z);
      DEBUG.G.camera.rotation.set(0, 0, 0);
      DEBUG.G.camera.updateMatrixWorld(true);
      const bot = DEBUG.G.bots.find(b => b.team !== DEBUG.player.team);
      window.__bot = bot;
      // Paused sim never runs the spawn routine, so bring this one to life by hand.
      bot.alive = true;
      bot.pos.set(p.x, p.y, p.z - 8);
      bot.spawnProtectT = 0;
      DEBUG.G.state = 'paused';
    });

    const burst = hits => page.evaluate(new Function('hits', `
      window.__bot.hp = 100;
      for (const [dmg, headshot] of hits) window.__bot.hurt(dmg, DEBUG.player, 'RIFLE', !!headshot, true);
      ${BURST_SNAPSHOT}
    `), hits);

    // Burst merge: two hits inside the 300 ms window collapse into a single float
    // reading the combined total, placed over the bot's projected screen spot.
    let s = await burst([[25, false], [20, false]]);
    assert.strictEqual(s.count, 1, 'burst did not merge into one float: ' + JSON.stringify(s));
    assert.strictEqual(s.text, '45', 'merged total wrong: ' + JSON.stringify(s));
    assert.strictEqual(s.crit, false, 'plain hits must not go crit');
    assert.ok(s.z >= -1 && s.z <= 1, 'pinned bot not in frustum — check setup');
    assert.ok(Math.abs(s.left - s.px) <= 2 && Math.abs(s.top - s.py) <= 2,
      'float not over the victim: ' + JSON.stringify(s));

    // Wait out the first float's life (it must also be gone from the merge record's
    // reach), then a fresh burst with a headshot mid-chain: one amber float.
    // The removal timer fires at +1000 ms; keep a fat margin so a loaded machine
    // can't still have the old float on screen when this burst asserts.
    await page.waitForTimeout(1600);
    s = await burst([[30, false], [20, true]]);
    assert.strictEqual(s.count, 1, 'second burst did not start clean: ' + JSON.stringify(s));
    assert.strictEqual(s.text, '50', 'second merged total wrong: ' + JSON.stringify(s));
    assert.ok(s.crit, 'headshot chain did not go crit');

    // One evaluate, three facts at once: enemy fire adds no float; a player hit
    // past the merge window adds its own (not an extension of the old chain);
    // and the box ends up holding both numbers when the old one is still up.
    await page.waitForTimeout(400); // guarantee we are past the 300 ms merge window
    const mixed = await page.evaluate(() => {
      const box = document.getElementById('dmgFloats');
      const before = box.children.length;
      const shooter = DEBUG.G.bots.find(b => b.team !== DEBUG.player.team && b !== window.__bot);
      window.__bot.hp = 100;
      window.__bot.hurt(25, shooter, 'RIFLE', false, true); // enemy shoots the pinned bot
      const afterEnemy = box.children.length;
      window.__bot.hp = 100;
      window.__bot.hurt(10, DEBUG.player, 'RIFLE', false, true);
      return { before, afterEnemy, count: box.children.length, texts: Array.from(box.children).map(el => el.textContent) };
    });
    assert.strictEqual(mixed.afterEnemy, mixed.before, 'enemy damage spawned a float');
    assert.strictEqual(mixed.count, mixed.before + 1, 'post-window hit did not spawn its own float');
    assert.ok(mixed.texts.includes('10'), 'new float does not read the fresh total: ' + JSON.stringify(mixed));

    // Numbers fade and clean up on their own clock — no respawn required.
    await page.waitForTimeout(1600);
    const cleaned = await page.evaluate(() => document.getElementById('dmgFloats').children.length);
    assert.strictEqual(cleaned, 0, 'floats never cleaned up');

    // A fresh float survives until the next deploy wipes it: die, then respawn.
    s = await burst([[12, false]]);
    assert.strictEqual(s.count, 1, 'no float to clear on respawn');
    const death = await page.evaluate(() => {
      DEBUG.player.hp = 100;
      DEBUG.G.state = 'playing';
      const p = DEBUG.player.pos;
      damagePlayer(999, { pos: new p.constructor(p.x, p.y, p.z + 6), team: 'enemy' }, 'RIFLE', false, true);
      // killcam is up in this same tick: any in-flight numbers must be hidden
      // under the replay chrome, not floating over the cinematic
      const floatDisplay = getComputedStyle(document.getElementById('dmgFloats')).display;
      if (DEBUG.G.state === 'killcam') finishKillCam(null, 'RIFLE');
      return { state: DEBUG.G.state, floatDisplay };
    });
    assert.strictEqual(death.state, 'dead', 'lethal hit did not kill the player');
    assert.strictEqual(death.floatDisplay, 'none', 'damage floats show through the killcam chrome');

    const post = await page.evaluate(() => {
      DEBUG.player.respawnT = 0;
      MAIN.deploy();
      return {
        state: DEBUG.G.state, alive: DEBUG.player.alive,
        floats: document.getElementById('dmgFloats').children.length,
      };
    });
    assert.strictEqual(post.state, 'playing');
    assert.ok(post.alive);
    assert.strictEqual(post.floats, 0, 'respawn left stale damage numbers on the HUD');

    assert.deepStrictEqual(errors, []);
    console.log('Floating damage numbers passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });