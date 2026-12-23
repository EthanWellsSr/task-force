// #25 hitmarker feedback: a landed shot of yours flashes the crosshair marker
// (red when the blow kills), it self-clears within ~300 ms, and reduced motion
// suppresses it entirely. Everything runs through page.evaluate — no real clicks
// — via the shipped firePlayerShot path, with the sim paused between shots.
// Paused matches never run bot spawns, so the target is spawned by hand and its
// 3 s spawn-invuln (which only ticks down in live frames) is zeroed explicitly.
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

    // Page-side helpers: place the target in an open direction, then aim and
    // shoot through firePlayerShot. Each shot force-hides the marker first so
    // its result belongs only to that trigger pull.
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
      window.__shootAt = (target, dy) => {
        const p = DEBUG.player;
        const d = new THREE.Vector3(target.x - G.camera.position.x, (target.y + dy) - G.camera.position.y, target.z - G.camera.position.z);
        p.yaw = Math.atan2(-d.x, -d.z);
        p.pitch = Math.asin(THREE.MathUtils.clamp(d.y / d.length(), -1, 1));
        p.recoilPunch = 0; // scripted shots must aim exactly: no inherited camera kick (#40)
        updateCameraAndViewmodel(0);
        const hm = document.getElementById('hitmarker');
        hm.classList.add('hidden'); clearTimeout(UI._hmT); // isolate this shot's result
        firePlayerShot(curW());
        return { shown: !hm.classList.contains('hidden'), kill: hm.classList.contains('kill') };
      };
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      DEBUG.G.state = 'paused';
      const b = G.bots.find(x => x.team !== DEBUG.player.team);
      if (!b) return { bot: false };
      b.spawn(); // paused matches never run spawns — drive it by hand
      window.__bot = b;
      return { bot: true };
    });
    assert.ok(setup.bot, 'no enemy bot available to shoot at');

    // Phase 1 — a landed body shot lights the marker (and survives as a non-kill).
    const p1 = await page.evaluate(() => {
      const b = window.__bot;
      b.spawnProtectT = 0;
      b.hp = Math.max(b.hp, 300); // one rifle round must not kill here
      window.__placeBot(b);
      return window.__shootAt(b.pos, 1); // aim at mid-body height
    });
    assert.ok(p1.shown, 'a landed shot did not light the hitmarker');
    assert.ok(!p1.kill, 'a surviving target was badged as a kill');

    // The marker self-clears shortly after — under light frames so timers run.
    await page.evaluate(() => { window.__savedScene = G.scene; G.scene = null; });
    await page.waitForTimeout(500);
    const cleaned = await page.evaluate(() => {
      G.scene = window.__savedScene;
      return document.getElementById('hitmarker').classList.contains('hidden');
    });
    assert.ok(cleaned, 'hitmarker did not self-clear within ~300 ms');

    // Phase 2 — the killing blow shows in its kill styling.
    const p2 = await page.evaluate(() => {
      const b = window.__bot;
      b.spawnProtectT = 0;
      b.hp = 1;
      window.__placeBot(b);
      return window.__shootAt(b.pos, 1);
    });
    assert.ok(p2.shown, 'the killing blow did not light the hitmarker');
    assert.ok(p2.kill, 'the killing blow was not styled as a kill');

    // Phase 3 — a shot into the floor at your own feet lights nothing.
    const p3 = await page.evaluate(() => {
      DEBUG.player.yaw = 0;
      DEBUG.player.pitch = -1.52;
      updateCameraAndViewmodel(0);
      const hm = document.getElementById('hitmarker');
      hm.classList.add('hidden'); clearTimeout(UI._hmT);
      firePlayerShot(curW());
      return !hm.classList.contains('hidden');
    });
    assert.ok(!p3, 'a shot that hit nothing still lit the hitmarker');

    // Phase 4 — reduced motion suppresses the flash even on a landed kill.
    const p4 = await page.evaluate(() => {
      const b = window.__bot;
      b.spawn(); b.spawnProtectT = 0; // fresh life at the map spawn...
      window.__placeBot(b);           // ...then moved back into firing range
      UI.settings.reducedMotion = true;
      const r = window.__shootAt(b.pos, 1);
      UI.settings.reducedMotion = false;
      return r;
    });
    assert.ok(!p4.shown, 'reduced motion did not suppress the hitmarker');

    assert.deepStrictEqual(errors, []);
    console.log('Hitmarker feedback passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });