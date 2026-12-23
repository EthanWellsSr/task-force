// #40 firing recoil punch: weapons already climb the point of aim per shot and
// kick the viewmodel, but nothing on screen gave full-auto a short rotational
// weight. updateCameraAndViewmodel now rides a camera-only player.recoilPunch —
// scaled by the weapon's recoil stat at the shot (combat.js), decaying with a
// 40 ms half-life back to exactly the look baseline within ~120 ms, distinct
// from the explosion _shake, and never added under reduced motion. Driven in a
// paused sim across three phases: (a) one shot deviates the camera off the
// baseline by exactly the scaled punch and 400 ms of frames land it back on
// pitch with nothing left over; (b) every fireable weapon in the loadout kicks
// proportionally to its recoil stat — heaviest hardest, lightest softest;
// (c) reduced motion adds no punch at all while the existing aim climb survives.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

const SETUP = `
  MAIN.startMatch('freightlock', 'tdm');
  MAIN.deploy();
  DEBUG.player.spawnProtectT = 1e9;
  DEBUG.G.state = 'paused';
`;

// Phase (a) — the shot kicks, the punch decays, and the camera lands exactly home.
const PHASE_KICK_SETTLE = `
  const p = DEBUG.player;
  p.pitch = 0.4; p.yaw = 0.2; p.recoilPunch = 0; p.adsAmt = 0;
  updateCameraAndViewmodel(0.016); // settle the no-punch baseline first
  const beforePitch = p.pitch;
  const expectPunch = Math.min(.05, curW().def.recoil * 2.2);
  firePlayerShot(curW());
  const afterShot = { punch: p.recoilPunch, expect: expectPunch, climb: p.pitch - beforePitch };
  updateCameraAndViewmodel(0.016);
  const dev = G.camera.rotation.x - p.pitch; // sway off at adsAmt 0, so this is the punch
  for (let i = 0; i < 20; i++) updateCameraAndViewmodel(0.02); // 400 ms: far past ~120 ms
  return { afterShot, dev, settledPunch: p.recoilPunch, camX: G.camera.rotation.x, pitch: p.pitch };
`;

// Phase (b) — every fireable gun punches in proportion to its recoil stat.
const PHASE_SCALE = `
  const p = DEBUG.player;
  const results = [];
  for (const w of p.weapons) {
    if (w.def.throwWeapon) continue; // tomahawk lobs, it never fires a round
    p.recoilPunch = 0;
    firePlayerShot(w);
    results.push({ name: w.def.name, recoil: w.def.recoil, punch: p.recoilPunch });
  }
  return { results };
`;

// Phase (c) — reduced motion: no new kick, but the aim climb and bloom still work.
const PHASE_RM = `
  const p = DEBUG.player;
  UI.settings.reducedMotion = true;
  p.recoilPunch = 0; p.pitch = 0.4;
  const beforePitch = p.pitch;
  firePlayerShot(curW());
  updateCameraAndViewmodel(0.016);
  const out = { punch: p.recoilPunch, dev: G.camera.rotation.x - p.pitch, climbed: p.pitch > beforePitch };
  UI.settings.reducedMotion = false;
  return out;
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

    const EV = body => page.evaluate(new Function('return (async () => {' + body + '})()'));
    await page.evaluate(SETUP);

    // Phase (a) — the punch is real, scaled, and lands exactly back on baseline.
    const a = await EV(PHASE_KICK_SETTLE);
    assert.ok(Math.abs(a.afterShot.punch - a.afterShot.expect) < 1e-9,
      'the shot punched ' + a.afterShot.punch + ' rad instead of the recoil-scaled ' + a.afterShot.expect);
    assert.ok(a.dev > 0.01, 'the camera never deviated off the look baseline (dev ' + a.dev + ')');
    assert.ok(a.afterShot.climb > 0, 'firing stopped climbing the point of aim — existing behavior broke');
    assert.strictEqual(a.settledPunch, 0, 'recoilPunch never reached exactly zero after 400 ms');
    assert.strictEqual(a.camX, a.pitch, 'the camera settled at "' + a.camX + '" instead of the pitch baseline ' + a.pitch);

    // Phase (b) — heavier guns kick harder than light ones.
    const b = await EV(PHASE_SCALE);
    assert.ok(b.results.length >= 2, 'only ' + b.results.length + ' fireable weapon(s) in the loadout');
    for (const r of b.results) {
      assert.ok(Math.abs(r.punch - Math.min(.05, r.recoil * 2.2)) < 1e-9,
        r.name + ' punched ' + r.punch + ' instead of recoil*2.2');
    }
    const sorted = [...b.results].sort((x, y) => x.recoil - y.recoil);
    const lightest = sorted[0], heaviest = sorted[sorted.length - 1];
    assert.ok(heaviest.punch > lightest.punch,
      'the heaviest gun (' + heaviest.name + ') did not kick harder than the lightest (' + lightest.name + ')');

    // Phase (c) — reduced motion strips the punch, keeps everything else.
    const c = await EV(PHASE_RM);
    assert.strictEqual(c.punch, 0, 'reduced motion still added a recoil punch');
    assert.strictEqual(c.dev, 0, 'reduced motion moved the camera off baseline anyway');
    assert.ok(c.climbed, 'reduced motion also removed the existing aim climb — it must survive');

    assert.deepStrictEqual(errors, []);
    console.log('Firing recoil punch passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });
