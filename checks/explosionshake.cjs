// #29 explosion shake: a blast near the player kicks the camera with a
// distance-scaled shake that decays over ~300 ms; out past the kick radius or
// under reduced motion there is no shake at all. Blasts run through the real
// fragDetonate/claymore-det paths via fake throwables (spawn protect keeps the
// player's hp untouched), and the camera function is driven by hand with the
// same dt semantics the render loop uses — deterministic, no pad involved.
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

    // Page-side helpers: fire a blast at an offset from the player, then drive
    // updateCameraAndViewmodel (the exact call the render loop makes) and report
    // whether the camera moved off its aim baseline and where it settled.
    const setup = await page.evaluate(() => {
      window.__blast = dx => {
        fragDetonate({
          pos: new THREE.Vector3(DEBUG.player.pos.x + dx, DEBUG.player.pos.y, DEBUG.player.pos.z),
          def: THROWABLES.frag,
          owner: DEBUG.player,
        });
      };
      window.__drive = (frames, dt) => {
        for (let i = 0; i < frames; i++) { G.time += dt; updateCameraAndViewmodel(dt); }
      };
      window.__deviation = () => {
        const c = G.camera, p = DEBUG.player;
        return Math.abs(c.rotation.z) + Math.abs(c.rotation.y - p.yaw) + Math.abs(c.rotation.x - p.pitch);
      };
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.G.state = 'paused';
      DEBUG.player.spawnProtectT = 1e9; // blasts can't wound the test subject
      updateCameraAndViewmodel(0); // seat the camera on its aim baseline first
      return { hp: DEBUG.player.hp, dev0: window.__deviation() };
    });
    assert.equal(setup.hp, 100);
    assert.ok(setup.dev0 < 1e-9, 'the paused camera was already off its baseline');

    // Phase 1 — a close blast kicks the camera off baseline...
    await page.evaluate(() => window.__blast(2));
    const moved = await page.evaluate(() => {
      for (let i = 0; i < 8; i++) { G.time += 0.017; updateCameraAndViewmodel(0); if (window.__deviation() > 1e-4) return true; }
      return false;
    });
    assert.ok(moved, 'a point-blank blast produced no camera shake');

    // ...and the shake settles back to exactly zero once its ~300 ms is up.
    const settled = await page.evaluate(() => {
      window.__drive(12, 0.05); // 0.6 s of frames — past the decay window
      const c = G.camera, p = DEBUG.player;
      return {
        zero: c.rotation.z === 0 && c.rotation.y === p.yaw && c.rotation.x === p.pitch,
        hp: p.hp, // protect held: no blast damage leaked into the run
      };
    });
    assert.ok(settled.zero, 'the shake did not settle back to the aim baseline');
    assert.equal(settled.hp, 100);

    // Phase 2 — distance scaling: a blast well past the kick radius shakes nothing.
    const far = await page.evaluate(() => {
      window.__blast(30);
      window.__drive(4, 0.017);
      return window.__deviation() < 1e-9;
    });
    assert.ok(far, 'a distant blast still shook the camera');

    // Phase 3 — reduced motion drops the shake entirely, even up close.
    const rm = await page.evaluate(() => {
      UI.settings.reducedMotion = true;
      window.__blast(2);
      window.__drive(6, 0.017);
      const quiet = window.__deviation() < 1e-9;
      UI.settings.reducedMotion = false;
      return quiet;
    });
    assert.ok(rm, 'reduced motion did not suppress the explosion shake');

    assert.deepStrictEqual(errors, []);
    console.log('Explosion shake passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });