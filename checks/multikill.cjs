// #28 player multi-kill callout: chaining enemy kills within the 4 s window
// pops an amber DOUBLE KILL / TRIPLE KILL banner under the crosshair that
// re-pops with each new label and fades out ~1 s; reduced motion keeps the
// banner away and falls back to the old kill-line streak text. Kills run
// through firePlayerShot into manually spawned bots with the sim paused —
// G.time freezes while paused, so every shot lands inside one streak window
// by construction.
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

    // Page-side helpers: place a target in an open direction, aim and shoot.
    // __killBot revives the bot first (spawn sets its 3 s invuln, which only
    // ticks down in live frames — zero it explicitly), then reports the banner.
    const setup = await page.evaluate(() => {
      window.__placeBot = b => {
        let yaw = 0;
        for (let i = 0; i < 8; i++) {
          const y = i * Math.PI / 4;
          const dir = new THREE.Vector3(-Math.sin(y), 0, -Math.cos(y));
          if (!rayWorld(G.camera.position, dir, 12, G.colliders)) { yaw = y; break; }
        }
        b.pos.set(DEBUG.player.pos.x - Math.sin(yaw) * 8, b.pos.y, DEBUG.player.pos.z - Math.cos(yaw) * 8);
      };
      window.__killBot = b => {
        b.spawn(); // revive if needed...
        b.spawnProtectT = 0; // ...and cancel its spawn invuln by hand
        b.hp = 1;
        window.__placeBot(b);
        const p = DEBUG.player;
        const d = new THREE.Vector3(b.pos.x - G.camera.position.x, (b.pos.y + 1) - G.camera.position.y, b.pos.z - G.camera.position.z);
        p.yaw = Math.atan2(-d.x, -d.z);
        p.pitch = Math.asin(THREE.MathUtils.clamp(d.y / d.length(), -1, 1));
        p.recoilPunch = 0; // chained kills must not inherit the last shot's camera kick (#40)
        updateCameraAndViewmodel(0);
        firePlayerShot(curW());
        const banner = document.getElementById('multiBanner');
        return {
          dead: !b.alive,
          shown: !banner.classList.contains('hidden'),
          pop: banner.classList.contains('pop'),
          text: banner.textContent,
          killMsg: document.getElementById('killMsg').textContent,
        };
      };
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.G.state = 'paused';
      const enemies = G.bots.filter(x => x.team !== DEBUG.player.team);
      if (!enemies.length) return { bots: 0 };
      window.__enemies = enemies;
      return { bots: enemies.length };
    });
    assert.ok(setup.bots >= 1, 'no enemy bots available to chain');
    const kill = i => page.evaluate(n => window.__killBot(window.__enemies[n % window.__enemies.length]), i);

    // Phase 1 — the first kill of the chain: no banner yet (a single kill is
    // not a multi-kill), just the usual "YOU KILLED" line.
    const k1 = await kill(0);
    assert.ok(k1.dead, 'the first scripted kill did not land');
    assert.ok(!k1.shown, 'a lone kill popped the multi-kill banner');
    assert.match(k1.killMsg, /^YOU KILLED /, 'the kill line lost its normal wording');

    // Phase 2 — the second kill pops DOUBLE KILL with the pop styling.
    const k2 = await kill(1);
    assert.ok(k2.shown && k2.pop, 'the chained kill did not pop the banner');
    assert.equal(k2.text, 'DOUBLE KILL!', 'second chain link was not labelled DOUBLE KILL');
    assert.match(k2.killMsg, /^YOU KILLED /, 'the banner stole the victim name from the kill line');

    // Phase 3 — a third chain link updates the same banner to TRIPLE KILL.
    const k3 = await kill(2);
    assert.ok(k3.shown, 'the third chain link did not re-pop the banner');
    assert.equal(k3.text, 'TRIPLE KILL!', 'the label did not update on the third kill');

    // Phase 4 — with no further kills the banner fades away (~1 s). Scene
    // null keeps frames light so its timer runs at full speed.
    await page.evaluate(() => { window.__savedScene = G.scene; G.scene = null; });
    await page.waitForFunction(() => document.getElementById('multiBanner').classList.contains('hidden'), null, { timeout: 8000 });
    await page.evaluate(() => { G.scene = window.__savedScene; });

    // Phase 5 — reduced motion keeps the banner away; the old streak line on
    // #killMsg carries the callout instead (this kill makes it a 4-link chain).
    const k4 = await page.evaluate(() => {
      UI.settings.reducedMotion = true;
      const r = window.__killBot(window.__enemies[0]);
      UI.settings.reducedMotion = false;
      return r;
    });
    assert.ok(k4.dead, 'the reduced-motion kill did not land');
    assert.ok(!k4.shown, 'reduced motion still popped the multi-kill banner');
    assert.match(k4.killMsg, /MULTI KILL/, 'reduced motion lost the chain callout entirely');

    assert.deepStrictEqual(errors, []);
    console.log('Player multi-kill callout passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });