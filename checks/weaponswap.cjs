// #37 weapon-swap tell: when the drawn weapon changes mid-match, #weaponName
// and #ammoCount earn one brief amber highlight (.swapflash, plus a .swapanim
// pulse unless reduced motion). Driven in a paused sim across five phases:
// (1) the opening draw stays silent — deploy never routes through switchWeapon;
// (2) rifle-to-pistol swaps both elements and the highlight self-clears after
// its ~800 ms window; (3) re-selecting the same slot changes nothing; (4) the
// Q keybind path fires the cue through the real keydown handler; (5) reduced
// motion keeps only the color hold, never the animation class. Call counts come
// from a wrapper installed around UI.weaponSwapTell before deploy even runs.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

// The wrapper goes in before deploy so the opening-draw phase can prove the
// real spawn path never fires the tell.
const SETUP = `
  MAIN.startMatch('freightlock', 'tdm');
  window.__swapCalls = 0;
  const origTell = UI.weaponSwapTell.bind(UI);
  UI.weaponSwapTell = function () { window.__swapCalls++; return origTell(); };
  MAIN.deploy();
  DEBUG.player.spawnProtectT = 1e9;
  DEBUG.G.state = 'paused';
`;

// Phase 1 — the opening draw: HUD settles on the primary, no highlight anywhere.
const PHASE_OPENING = `
  UI.updateHud(DEBUG.player, curW().def, curW());
  await new Promise(r => setTimeout(r, 900)); // well past any self-clear window
  const name = document.getElementById('weaponName');
  const count = document.getElementById('ammoCount');
  return { calls: window.__swapCalls, nameFlash: name.classList.contains('swapflash'),
           countFlash: count.classList.contains('swapflash'), nameText: name.textContent };
`;

// Phase 2 — an actual swap: both elements light up immediately, then clear.
const PHASE_SWAP = `
  const p = DEBUG.player;
  p.switchT = 0; // settle any deploy-time switch timer first
  const fromName = document.getElementById('weaponName').textContent;
  DEBUG.switchWeapon(1);
  UI.updateHud(p, curW().def, curW());
  const name = document.getElementById('weaponName');
  const count = document.getElementById('ammoCount');
  const immediate = { calls: window.__swapCalls, toCur: p.cur,
                      nameFlash: name.classList.contains('swapflash'),
                      animFlash: name.classList.contains('swapanim'),
                      countFlash: count.classList.contains('swapflash'),
                      toName: name.textContent };
  await new Promise(r => setTimeout(r, 900)); // past the highlight window
  const settled = { nameFlash: name.classList.contains('swapflash'),
                    countFlash: count.classList.contains('swapflash') };
  return { fromName, immediate, settled };
`;

// Phase 3 — re-selecting the slot already in hand: guard returns, nothing fires.
const PHASE_SAME_SLOT = `
  const before = window.__swapCalls;
  DEBUG.switchWeapon(DEBUG.player.cur);
  return { callsBefore: before, callsAfter: window.__swapCalls };
`;

// Phase 4 — the Q keybind: real keydown path flips to the other slot and tells.
const PHASE_Q_KEY = `
  const p = DEBUG.player;
  p.switchT = 0; // clear any lingering switch timer so Q can act
  const before = window.__swapCalls;
  const fromCur = p.cur;
  DEBUG.G.state = 'playing'; // the key handler only listens while playing
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', bubbles: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ', bubbles: true }));
  DEBUG.G.state = 'paused';
  UI.updateHud(p, curW().def, curW());
  const name = document.getElementById('weaponName');
  return { callsBefore: before, callsAfter: window.__swapCalls, fromCur, toCur: p.cur,
           nameFlash: name.classList.contains('swapflash'), nameText: name.textContent };
`;

// Phase 5 — reduced motion: color hold only, animation class never appears.
const PHASE_RM = `
  const p = DEBUG.player;
  UI.settings.reducedMotion = true;
  p.switchT = 0;
  DEBUG.switchWeapon(1); // currently on slot 0 after the Q phase
  UI.updateHud(p, curW().def, curW());
  const name = document.getElementById('weaponName');
  const count = document.getElementById('ammoCount');
  const out = { nameFlash: name.classList.contains('swapflash'),
                animFlash: name.classList.contains('swapanim') || count.classList.contains('swapanim'),
                countFlash: count.classList.contains('swapflash') };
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

    // Phase 1 — the opening draw stays quiet end to end.
    const o = await EV(PHASE_OPENING);
    assert.strictEqual(o.calls, 0, 'the opening draw fired the swap tell ' + o.calls + ' time(s)');
    assert.strictEqual(o.nameFlash, false, '#weaponName kept a highlight after the opening draw');
    assert.strictEqual(o.countFlash, false, '#ammoCount kept a highlight after the opening draw');
    assert.ok(o.nameText.length > 0, 'the opening HUD never named the starting weapon');

    // Phase 2 — a real swap pulses both elements once and then clears itself.
    const s = await EV(PHASE_SWAP);
    assert.strictEqual(s.immediate.calls, 1, 'rifle-to-pistol fired ' + s.immediate.calls + ' tells, expected 1');
    assert.notStrictEqual(s.immediate.toName, s.fromName, 'the HUD name did not follow the swapped weapon');
    assert.ok(s.immediate.nameFlash, '#weaponName did not light up on the swap');
    assert.ok(s.immediate.countFlash, '#ammoCount did not light up on the swap');
    assert.ok(s.immediate.animFlash, 'the swap animation class was missing under normal motion settings');
    assert.strictEqual(s.settled.nameFlash, false, '#weaponName kept its highlight past the window');
    assert.strictEqual(s.settled.countFlash, false, '#ammoCount kept its highlight past the window');

    // Phase 3 — same-slot re-selection is a no-op for both cue and state.
    const t = await EV(PHASE_SAME_SLOT);
    assert.strictEqual(t.callsAfter, t.callsBefore,
      're-selecting the held slot fired a tell (' + t.callsBefore + ' -> ' + t.callsAfter + ')');

    // Phase 4 — the Q keybind drives the same cue through the real handler.
    const q = await EV(PHASE_Q_KEY);
    assert.strictEqual(q.callsAfter, q.callsBefore + 1, 'the Q keybind did not fire exactly one tell');
    assert.notStrictEqual(q.toCur, q.fromCur, 'Q did not flip to the other slot');
    assert.ok(q.nameFlash, '#weaponName missed the highlight on a Q swap');

    // Phase 5 — reduced motion: amber color hold only.
    const r = await EV(PHASE_RM);
    assert.ok(r.nameFlash, 'reduced motion lost even the color cue on #weaponName');
    assert.ok(r.countFlash, 'reduced motion lost even the color cue on #ammoCount');
    assert.strictEqual(r.animFlash, false, 'reduced motion still ran the swap animation');

    assert.deepStrictEqual(errors, []);
    console.log('Weapon-swap tell passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });