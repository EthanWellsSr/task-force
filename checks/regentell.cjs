// #42 out-of-combat regen tell: HP silently refills at 42/s once sinceDamage passes
// 4, so a retreated player can't tell healing from a pickup. updateHud now tags the
// health block REGENERATING while healing runs and fires one soft pulse on #healthBar
// at each engagement's threshold crossing (reduced motion suppresses both). Driven in
// a paused sim across five phases: (a) damage-fresh player stays silent; (b) crossing
// the 4 s threshold fires exactly one pulse, sustained frames don't re-fire it and the
// tag holds while HP climbs; (c) a hit mid-heal kills the cue without pulsing, then a
// fresh crossing re-arms it as pulse number two — once per engagement; (d) healing
// back to full ends the tag with no extra pulses; (e) reduced motion keeps everything
// quiet. Call counts come from a wrapper around UI.regenStartPulse installed before
// the first HUD frame; under RM the class assertions are what prove suppression, not
// the counter (updateHud still calls the method and it early-returns inside).
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

const SETUP = `
  MAIN.startMatch('freightlock', 'tdm');
  window.__regenCalls = 0;
  const origRegen = UI.regenStartPulse.bind(UI);
  UI.regenStartPulse = function () { window.__regenCalls++; return origRegen(); };
  MAIN.deploy();
  DEBUG.player.spawnProtectT = 1e9;
  DEBUG.G.state = 'paused';
`;

// Phase (a) — just took a hit at half HP: no regen, so no cue of any kind.
const PHASE_FRESH_HIT = `
  const p = DEBUG.player;
  p.hp = 62;
  p.sinceDamage = 0; // combat.js zeroes this on every hit
  UI.updateHud(p, curW().def, curW());
  return { calls: window.__regenCalls, hpText: document.getElementById('healthValue').textContent,
           tag: document.getElementById('vitals').classList.contains('regenerating'),
           pulse: document.getElementById('healthBar').classList.contains('healpulse') };
`;

// Phase (b) — the crossing fires once; real regen frames keep healing alive without
// re-firing it, and the REGENERATING tag rides along while HP climbs.
const PHASE_CROSSING = `
  const p = DEBUG.player;
  p.hp = 62;
  p.sinceDamage = 5.01; // past the 4 s threshold with HP still below full
  UI.updateHud(p, curW().def, curW());
  const edge = { calls: window.__regenCalls,
                  tag: document.getElementById('vitals').classList.contains('regenerating'),
                  pulse: document.getElementById('healthBar').classList.contains('healpulse') };
  let guard = 0; // real updatePlayer frames: regen lifts HP toward full slowly
  while (p.hp < 95 && guard++ < 200) { updatePlayer(0.1); UI.updateHud(p, curW().def, curW()); }
  return { edge, frames: guard, hpNow: p.hp, callsAfterSustain: window.__regenCalls,
           tagDuringSustain: document.getElementById('vitals').classList.contains('regenerating') };
`;

// Phase (c) — a hit mid-heal suppresses the cue with no pulse; the next crossing is
// a new engagement and must fire exactly one more.
const PHASE_HIT_AND_REARM = `
  const p = DEBUG.player;
  p.hp -= 20;         // took damage while regenerating
  p.sinceDamage = 0;  // ...which combat.js does, killing the cue
  UI.updateHud(p, curW().def, curW());
  const afterHit = { calls: window.__regenCalls,
                     tag: document.getElementById('vitals').classList.contains('regenerating') };
  p.sinceDamage = 5.01; // fresh engagement crossing
  UI.updateHud(p, curW().def, curW());
  return { afterHit, rearmed: { calls: window.__regenCalls,
           tag: document.getElementById('vitals').classList.contains('regenerating'),
           pulse: document.getElementById('healthBar').classList.contains('healpulse') } };
`;

// Phase (d) — healing to full ends the cue: the regen clamp lands HP at exactly 100
// and the next HUD frame must drop the tag without any new pulse.
const PHASE_FULL_HEAL = `
  const p = DEBUG.player;
  p.hp = 99.5;
  let guard = 0;
  while (p.hp < 100 && guard++ < 40) { updatePlayer(0.1); UI.updateHud(p, curW().def, curW()); }
  return { frames: guard, hpNow: p.hp, calls: window.__regenCalls,
           tag: document.getElementById('vitals').classList.contains('regenerating'),
           hpText: document.getElementById('healthValue').textContent };
`;

// Phase (e) — reduced motion: the crossing still routes through updateHud and the
// pulse method early-returns inside, so prove it with the classes staying absent.
const PHASE_RM = `
  const p = DEBUG.player;
  document.getElementById('healthBar').classList.remove('healpulse'); // known-start state
  UI.settings.reducedMotion = true;
  p.hp = 62;
  p.sinceDamage = 5.01; // a real false->true edge for the cache
  UI.updateHud(p, curW().def, curW());
  const out = { calls: window.__regenCalls,
                tag: document.getElementById('vitals').classList.contains('regenerating'),
                pulse: document.getElementById('healthBar').classList.contains('healpulse') };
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

    // Phase (a) — damage-fresh at half HP: silent, and the bar still draws.
    const a = await EV(PHASE_FRESH_HIT);
    assert.strictEqual(a.calls, 0, 'the opening HUD fired ' + a.calls + ' regen pulses');
    assert.strictEqual(a.hpText, '62', 'health readout shows "' + a.hpText + '" for hp 62');
    assert.strictEqual(a.tag, false, 'a damaged-fresh player showed the REGENERATING tag');
    assert.strictEqual(a.pulse, false, 'a pulse fired without any regen');

    // Phase (b) — one crossing, one pulse; sustained healing holds the tag and never re-fires.
    const b = await EV(PHASE_CROSSING);
    assert.ok(b.edge.tag, 'crossing the regen threshold did not raise the REGENERATING tag');
    assert.ok(b.edge.pulse, 'the regen crossing did not fire the pulse class');
    assert.strictEqual(b.edge.calls, 1, 'the first crossing fired ' + b.edge.calls + ' pulses, expected 1');
    assert.ok(b.frames > 0 && b.frames < 200, 'regen never lifted HP within the frame budget (' + b.frames + ')');
    assert.ok(b.hpNow >= 95, 'HP stopped climbing at ' + b.hpNow);
    assert.strictEqual(b.callsAfterSustain, 1, 'sustained healing re-fired a pulse (1 -> ' + b.callsAfterSustain + ')');
    assert.ok(b.tagDuringSustain, 'the REGENERATING tag dropped while HP was still healing');

    // Phase (c) — a hit suppresses without pulsing; the next crossing re-arms once.
    const c = await EV(PHASE_HIT_AND_REARM);
    assert.strictEqual(c.afterHit.calls, 1, 'taking a hit mid-heal fired pulse #' + (c.afterHit.calls + 1));
    assert.strictEqual(c.afterHit.tag, false, 'the REGENERATING tag survived taking damage');
    assert.ok(c.rearmed.tag, 'the re-armed engagement lost its tag');
    assert.ok(c.rearmed.pulse, 'the re-armed crossing lost its pulse');
    assert.strictEqual(c.rearmed.calls, 2, 'the second engagement fired ' + c.rearmed.calls + ' pulses total, expected 2');

    // Phase (d) — healed to full ends the cue cleanly.
    const d = await EV(PHASE_FULL_HEAL);
    assert.ok(d.frames > 0 && d.frames < 40, 'regen never reached full HP in budget (' + d.frames + ')');
    assert.strictEqual(d.hpNow, 100, 'HP landed at ' + d.hpNow + ', expected the clamp to 100');
    assert.strictEqual(d.hpText, '100', 'health readout shows "' + d.hpText + '" after healing to full');
    assert.strictEqual(d.tag, false, 'the REGENERATING tag survived healing to full');
    assert.strictEqual(d.calls, 2, 'healing to full fired a pulse (' + d.calls + ' total, expected 2)');

    // Phase (e) — reduced motion stays fully quiet on the same crossing.
    const e = await EV(PHASE_RM);
    assert.strictEqual(e.tag, false, 'reduced motion raised the REGENERATING tag anyway');
    assert.strictEqual(e.pulse, false, 'reduced motion ran the regen pulse anyway');

    assert.deepStrictEqual(errors, []);
    console.log('Out-of-combat regen tell passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });
