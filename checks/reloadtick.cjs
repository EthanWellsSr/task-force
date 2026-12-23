// #36 reload-complete tell: the instant a reload timer seats its fresh magazine
// (inside updatePlayer's refill block), #ammoMag must earn exactly one bright
// .tick flash — no more, no less. Driven through the real code path in a paused
// sim: phase 1 presses R via a synthetic keydown while the state is briefly
// playing, then drains reloadT with direct updatePlayer calls; phase 2 lets an
// empty mag auto-reload itself (the bottom-of-updatePlayer trigger); phase 3
// shows a mid-reload weapon swap zeroes the timer and stays silent; phase 4
// proves reduced motion suppresses the cue entirely. Counts come from a wrapper
// around UI.reloadDoneTick (deterministic under the paused sim), cross-checked
// against the live .tick class on #ammoMag right after each completion.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

const SETUP = `
  MAIN.startMatch('freightlock', 'tdm');
  MAIN.deploy();
  DEBUG.player.spawnProtectT = 1e9;
  window.__tickCalls = 0;
  const origTick = UI.reloadDoneTick.bind(UI);
  UI.reloadDoneTick = function () { window.__tickCalls++; return origTick(); };
  DEBUG.G.state = 'paused';
`;

// Manual reload via the real keydown handler, then drain the timer through updatePlayer.
const PHASE_MANUAL = `
  const p = DEBUG.player, w = curW();
  w.mag = 5;
  w.reserve = Math.max(w.reserve, 20);
  p.reloadT = 0;
  p.switchT = 0;
  DEBUG.G.state = 'playing'; // the key handler only listens while playing
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR', bubbles: true }));
  const startedT = p.reloadT;
  DEBUG.G.state = 'paused';
  if (!(startedT > 0)) return { err: 'the R press never started a reload' };
  let guard = 0;
  while (p.reloadT > 0 && guard++ < 500) updatePlayer(0.1);
  const el = document.getElementById('ammoMag');
  return { started: true, calls: window.__tickCalls, mag: w.mag, full: w.def.mag,
           classNow: el.classList.contains('tick') };
`;

// Empty mag -> updatePlayer's auto-reload trigger -> one completion.
const PHASE_AUTO = `
  const p = DEBUG.player, w = curW();
  w.mag = 0;
  w.reserve = Math.max(w.reserve, 20);
  p.reloadT = 0;
  p.fireCooldown = 0;
  let guard = 0;
  while (p.reloadT <= 0 && guard++ < 5) updatePlayer(0.05); // the trigger lives in here
  if (!(p.reloadT > 0)) return { err: 'an empty mag never auto-started a reload' };
  while (p.reloadT > 0 && guard++ < 500) updatePlayer(0.1);
  const el = document.getElementById('ammoMag');
  return { calls: window.__tickCalls, mag: w.mag, full: w.def.mag,
           classNow: el.classList.contains('tick') };
`;

// A swap mid-reload zeroes reloadT directly — it can never complete, so no tick.
const PHASE_SWAP = `
  const p = DEBUG.player;
  const old = curW();
  old.mag = 3;
  p.reloadT = 0;
  startReload();
  if (!(p.reloadT > 0)) return { err: 'reload never started for the swap test' };
  const next = (p.cur + 1) % p.weapons.length;
  if (next === p.cur) return { err: 'only one weapon slot exists' };
  const nw = p.weapons[next];
  nw.mag = nw.def.mag; // keep the incoming weapon from auto-reloading mid-test
  p.switchT = 0;
  const beforeCalls = window.__tickCalls;
  DEBUG.switchWeapon(next);
  if (p.reloadT !== 0 || old.mag !== 3) return { err: 'switch did not bypass the reload' };
  let guard = 0;
  while (guard++ < 20) updatePlayer(0.1); // well past any surviving timer
  return { callsBefore: beforeCalls, callsAfter: window.__tickCalls, oldMag: old.mag, curIsNew: p.cur === next };
`;

// Reduced motion: the reload still seats its magazine, but no cue ever appears.
const PHASE_RM = `
  const p = DEBUG.player;
  UI.settings.reducedMotion = true;
  // settle any class left mid-display by an earlier phase — under RM nothing
  // new may appear from here on
  document.getElementById('ammoMag').classList.remove('tick');
  const w = curW();
  if (w.reserve <= 0) return { err: 'current weapon has no reserve to reload from' };
  if (w.mag >= w.def.mag) w.mag = Math.max(1, Math.floor(w.def.mag / 2));
  p.reloadT = 0;
  startReload();
  if (!(p.reloadT > 0)) return { err: 'reload never started under reduced motion' };
  let guard = 0;
  while (p.reloadT > 0 && guard++ < 500) updatePlayer(0.1);
  const el = document.getElementById('ammoMag');
  UI.settings.reducedMotion = false;
  return { calls: window.__tickCalls, classNow: el.classList.contains('tick'),
           mag: w.mag, full: w.def.mag };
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

    // Phase 1 — manual R press: one call, mag back to full, class live right after.
    const m = await EV(PHASE_MANUAL);
    assert.ok(!m.err, 'manual phase: ' + m.err);
    assert.strictEqual(m.started, true);
    assert.strictEqual(m.calls, 1, 'manual reload fired the tick ' + m.calls + ' times, expected exactly 1');
    assert.strictEqual(m.mag, m.full, 'the manual reload did not seat a full magazine');
    assert.ok(m.classNow, '#ammoMag is missing its tick class right after completion');

    // Phase 2 — auto-reload after the mag runs dry: one more call, again exactly.
    const a = await EV(PHASE_AUTO);
    assert.ok(!a.err, 'auto phase: ' + a.err);
    assert.strictEqual(a.calls, 2, 'auto reload changed the tick total to ' + a.calls);
    assert.strictEqual(a.mag, a.full, 'the auto reload did not seat a full magazine');
    assert.ok(a.classNow, '#ammoMag is missing its tick class after the auto reload');

    // Phase 3 — swap mid-reload: silent. The abandoned mag keeps its count.
    const s = await EV(PHASE_SWAP);
    assert.ok(!s.err, 'swap phase: ' + s.err);
    assert.strictEqual(s.callsAfter, s.callsBefore,
      'a weapon swap fired the tick (' + s.callsBefore + ' -> ' + s.callsAfter + ')');
    assert.strictEqual(s.oldMag, 3, 'the swapped-out mag was refilled despite the bypassed reload');
    assert.strictEqual(s.curIsNew, true);

    // Phase 4 — reduced motion: the magazine still seats, but nothing flashes.
    const r = await EV(PHASE_RM);
    assert.ok(!r.err, 'reduced-motion phase: ' + r.err);
    assert.strictEqual(r.classNow, false, '#ammoMag kept a tick class under reduced motion');
    assert.strictEqual(r.mag, r.full, 'the suppressed reload still seated its magazine');

    assert.deepStrictEqual(errors, []);
    console.log('Reload-complete tick passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });