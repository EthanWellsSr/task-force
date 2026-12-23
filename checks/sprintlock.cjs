// #38 sprint-exhaustion lockout cue: the vitals stamina line had never been
// wired up, so a hard-locked sprint read as "still regenerating". updateHud now
// draws #sprintBar from player.stamina and marks the exhaustion edge — amber
// .locked on the wrap while winded, one soft .pulse flash at the moment of the
// lockout (reduced motion keeps only the color). Driven in a paused sim across
// five phases: (a) wiring draws 50% for stamina 0.5 and stays quiet; (b) the
// lockout edge fires exactly one pulse and recovery clears it without re-firing;
// (c) a second lockout cycle re-arms with pulse number two; (d) reduced motion
// holds amber but never flashes. Call counts come from a wrapper around
// UI.sprintLockoutPulse installed before the first HUD frame runs.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

// The wrapper goes in before deploy so the opening HUD frame can prove no cue
// fires before stamina has ever bottomed out.
const SETUP = `
  MAIN.startMatch('freightlock', 'tdm');
  window.__pulseCalls = 0;
  const origPulse = UI.sprintLockoutPulse.bind(UI);
  UI.sprintLockoutPulse = function () { window.__pulseCalls++; return origPulse(); };
  MAIN.deploy();
  DEBUG.player.spawnProtectT = 1e9;
  DEBUG.G.state = 'paused';
`;

// Phase (a) — wiring: the bar finally draws, and nothing locks or flashes.
const PHASE_WIRE = `
  const p = DEBUG.player;
  p.stamina = 0.5;
  UI.updateHud(p, curW().def, curW());
  const wrap = document.getElementById('sprintWrap');
  return { width: document.getElementById('sprintBar').style.width, calls: window.__pulseCalls,
           locked: wrap.classList.contains('locked'), pulse: document.getElementById('sprintBar').classList.contains('pulse') };
`;

// Phase (b) — one drain to zero hard-locks the sprint: exactly one flash, and
// regen back past the hysteresis floor clears the lock without another cue.
const PHASE_LOCKOUT = `
  const p = DEBUG.player;
  document.getElementById('sprintBar').classList.remove('pulse'); // known-start state
  p.stamina = 0;
  p.winded = false;
  updatePlayer(0.02); // hysteresis trips: stamina <= 0 -> winded, sprint locked out
  UI.updateHud(p, curW().def, curW());
  const wrap = document.getElementById('sprintWrap');
  const bar = document.getElementById('sprintBar');
  const edge = { calls: window.__pulseCalls, locked: wrap.classList.contains('locked'),
                 pulse: bar.classList.contains('pulse') };
  let guard = 0; // regen: +dt/3 per frame on the ground until stamina >= 0.25
  while (p.winded && guard++ < 400) { updatePlayer(0.1); UI.updateHud(p, curW().def, curW()); }
  return { edge, frames: guard, recovered: !p.winded, stillLocked: wrap.classList.contains('locked'),
           callsAfterRecovery: window.__pulseCalls };
`;

// Phase (c) — the cue re-arms: a fresh lockout cycle fires pulse number two.
const PHASE_REARM = `
  const p = DEBUG.player;
  p.stamina = 0; // winded is false and the cache saw recovery, so this edge must fire again
  updatePlayer(0.02);
  UI.updateHud(p, curW().def, curW());
  const wrap = document.getElementById('sprintWrap');
  return { calls: window.__pulseCalls, locked: wrap.classList.contains('locked'),
           pulse: document.getElementById('sprintBar').classList.contains('pulse') };
`;

// Phase (d) — reduced motion: amber holds, the flash never runs. Recover first
// so this is a real lockout edge, then clear the lingering .pulse left by the
// normal-motion phases before re-arming under RM.
const PHASE_RM = `
  const p = DEBUG.player;
  let guard = 0;
  while (p.winded && guard++ < 400) { updatePlayer(0.1); UI.updateHud(p, curW().def, curW()); }
  document.getElementById('sprintBar').classList.remove('pulse');
  UI.settings.reducedMotion = true;
  p.stamina = 0;
  updatePlayer(0.02);
  UI.updateHud(p, curW().def, curW());
  const wrap = document.getElementById('sprintWrap');
  const out = { calls: window.__pulseCalls, locked: wrap.classList.contains('locked'),
                pulse: document.getElementById('sprintBar').classList.contains('pulse') };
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

    // Phase (a) — the bar draws stamina, and an untouched player stays calm.
    const a = await EV(PHASE_WIRE);
    assert.ok(Math.abs(parseFloat(a.width) - 50) < 0.1, '#sprintBar drew "' + a.width + '" for stamina 0.5');
    assert.strictEqual(a.calls, 0, 'the opening HUD fired ' + a.calls + ' lockout pulses');
    assert.strictEqual(a.locked, false, 'an unwinded player showed the locked class');
    assert.strictEqual(a.pulse, false, 'a flash fired without any exhaustion');

    // Phase (b) — bottoming out fires exactly one flash; recovery never re-fires.
    const b = await EV(PHASE_LOCKOUT);
    assert.ok(b.edge.locked, 'the lockout did not add .locked to #sprintWrap');
    assert.ok(b.edge.pulse, 'the exhaustion edge did not fire the flash');
    assert.strictEqual(b.edge.calls, 1, 'the first lockout fired ' + b.edge.calls + ' pulses, expected 1');
    assert.ok(b.frames > 0 && b.frames < 400, 'recovery never ran within the frame budget (' + b.frames + ')');
    assert.ok(b.recovered, 'stamina regen never lifted the winded flag');
    assert.strictEqual(b.stillLocked, false, '#sprintWrap stayed locked after full recovery');
    assert.strictEqual(b.callsAfterRecovery, 1, 'recovery re-fired a pulse (' + b.edge.calls + ' -> ' + b.callsAfterRecovery + ')');

    // Phase (c) — the cue re-arms for the next lockout cycle.
    const c = await EV(PHASE_REARM);
    assert.strictEqual(c.calls, 2, 'the second lockout fired ' + c.calls + ' pulses total, expected 2');
    assert.ok(c.locked, 'the re-arm did not add .locked back to #sprintWrap');
    assert.ok(c.pulse, 'the re-armed lockout lost its flash');

    // Phase (d) — reduced motion keeps the amber hold but never the animation.
    // Recover first so this is a real lockout edge, then clear the lingering
    // .pulse left by the normal-motion phases before re-arming under RM. The
    // call counter can't speak here: updateHud still calls the pulse method at
    // every edge and reduced motion suppresses inside it — the class assertions
    // below are what prove the flash never ran.
    const d = await EV(PHASE_RM);
    assert.ok(d.locked, 'reduced motion lost even the amber locked class');
    assert.strictEqual(d.pulse, false, 'reduced motion ran the lockout flash anyway');

    assert.deepStrictEqual(errors, []);
    console.log('Sprint-exhaustion lockout cue passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });
