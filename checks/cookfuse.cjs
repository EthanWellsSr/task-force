// #39 grenade cook-fuse tell: holding a cookable lethal burns its fuse in hand,
// and until now nothing on screen said how much was left. updateHud now lights a
// reserved line under the lethal counter — live seconds + an amber drain bar —
// while player.cooking runs for a kind that actually burns (noCookOff gear holds
// a fixed fuse from release, so a countdown would lie). Driven in a paused sim
// across four phases: (a) startCooking lights the tell at full fuse and the
// readout tracks updatePlayer's own drain downward; (b) releaseThrow clears it;
// (c) reduced motion keeps the readout but never adds the glow pulse; (d) cooking
// past zero detonates in hand and the tell dies with it. Only frag is cookable
// on [F], so the phases use the real startCooking/releaseThrow path throughout.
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

// Phase (a) — the live fuse: full readout at cook start, then a real drain.
const PHASE_LIVE = `
  const p = DEBUG.player;
  p.equipLeft = 2; // deploy gives two; give this phase its own
  const wrap = document.getElementById('fuseWrap');
  const preLit = wrap.classList.contains('lit');
  DEBUG.G.state = 'playing'; // startCooking only listens while playing
  DEBUG.startCooking('lethal');
  DEBUG.G.state = 'paused';
  UI.updateHud(p, curW().def, curW());
  const started = { lit: wrap.classList.contains('lit'), glow: wrap.classList.contains('glow'),
                    secs: document.getElementById('fuseSecs').textContent,
                    width: parseFloat(document.getElementById('fuseBar').style.width) };
  const samples = [], widths = [];
  let steps = 0; // updatePlayer's own timer block burns the fuse down
  while (p.cooking > 1.5 && steps++ < 20) {
    updatePlayer(0.5);
    UI.updateHud(p, curW().def, curW());
    samples.push(parseFloat(document.getElementById('fuseSecs').textContent));
    widths.push(parseFloat(document.getElementById('fuseBar').style.width));
  }
  return { preLit, started, samples, widths, left: p.equipLeft };
`;

// Phase (b) — the key release throws the cooked fuse and clears the tell.
const PHASE_RELEASE = `
  const p = DEBUG.player;
  DEBUG.releaseThrow('lethal');
  UI.updateHud(p, curW().def, curW());
  const wrap = document.getElementById('fuseWrap');
  return { cooking: p.cooking, lit: wrap.classList.contains('lit'),
           glow: wrap.classList.contains('glow'), left: p.equipLeft };
`;

// Phase (c) — reduced motion: the seconds-and-bar readout stays honest, but the
// glow pulse never runs. Recover first so this is a fresh cook entry.
const PHASE_RM = `
  const p = DEBUG.player;
  UI.settings.reducedMotion = true;
  p.throwT = 0; // burn off the release cooldown so the guard lets us re-cook
  p.equipLeft = 2;
  DEBUG.G.state = 'playing';
  DEBUG.startCooking('lethal');
  DEBUG.G.state = 'paused';
  UI.updateHud(p, curW().def, curW());
  const wrap = document.getElementById('fuseWrap');
  const out = { lit: wrap.classList.contains('lit'), glow: wrap.classList.contains('glow') };
  UI.settings.reducedMotion = false;
  DEBUG.releaseThrow('lethal'); // leave the hand empty for the last phase
  return out;
`;

// Phase (d) — cook-off: nudged past zero it detonates in hand and the tell dies.
// Last on purpose: a self-blast may wound or kill, which ends everything after.
const PHASE_COOKOFF = `
  const p = DEBUG.player;
  p.equipLeft = 2; p.throwT = 0; p.switchT = 0; // clear every guard the entry has
  DEBUG.G.state = 'playing';
  DEBUG.startCooking('lethal');
  DEBUG.G.state = 'paused';
  p.cooking = 0.05; // one nudge from detonation
  updatePlayer(0.1); // the timer block runs it out: it goes off in hand
  UI.updateHud(p, curW().def, curW());
  const wrap = document.getElementById('fuseWrap');
  return { cooking: p.cooking, lit: wrap.classList.contains('lit'),
           glow: wrap.classList.contains('glow') };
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

    // Phase (a) — the fuse tells the truth while it burns.
    const a = await EV(PHASE_LIVE);
    assert.strictEqual(a.preLit, false, '#fuseWrap was already lit before any cook');
    assert.ok(Math.abs(a.started.width - 100) < 0.5, 'a fresh cook drew "' + a.started.width + '%" of fuse');
    assert.strictEqual(a.started.secs, '3.6', 'the fresh cook read "' + a.started.secs + '" instead of the 3.6 s frag fuse');
    assert.ok(a.started.lit, 'starting a cook did not light #fuseWrap');
    assert.ok(a.started.glow, 'a normal-motion cook lost its glow pulse');
    assert.strictEqual(a.left, 1, 'cooking did not spend a lethal');
    assert.ok(a.samples.length >= 2, 'the fuse never drained within the sample budget');
    for (let i = 1; i < a.samples.length; i++) {
      assert.ok(a.samples[i] < a.samples[i-1], 'fuse seconds went ' + a.samples[i-1] + ' -> ' + a.samples[i]);
      assert.ok(a.widths[i] < a.widths[i-1], 'fuse bar grew mid-burn (' + a.widths[i-1] + ' -> ' + a.widths[i] + ')');
    }

    // Phase (b) — releasing throws the live fuse and snuffs the tell.
    const b = await EV(PHASE_RELEASE);
    assert.strictEqual(b.cooking, null, 'releaseThrow left the cooking timer set');
    assert.strictEqual(b.lit, false, '#fuseWrap stayed lit after the throw');
    assert.strictEqual(b.glow, false, '#fuseWrap kept its glow after the throw');

    // Phase (c) — reduced motion keeps the readout, drops the pulse.
    const c = await EV(PHASE_RM);
    assert.ok(c.lit, 'reduced motion hid even the seconds-and-bar readout');
    assert.strictEqual(c.glow, false, 'reduced motion ran the fuse glow anyway');

    // Phase (d) — the in-hand blast takes the tell down with it.
    const d = await EV(PHASE_COOKOFF);
    assert.strictEqual(d.cooking, null, 'the cooked-off grenade left the cooking timer set');
    assert.strictEqual(d.lit, false, '#fuseWrap stayed lit after the cook-off blast');
    assert.strictEqual(d.glow, false, '#fuseWrap kept its glow after the cook-off blast');

    assert.deepStrictEqual(errors, []);
    console.log('Grenade cook-fuse tell passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });
