// #27 scorebar score pulse: when a side's score goes up, that side's segment
// flashes (brightness + scale); the other side is untouched; reduced motion
// keeps only the brightness cue (.rm keyframes, no scale). Scores move through
// UI.updateScores — the same call the live HUD loop makes every frame — with
// values handed in directly, so nothing depends on frames or bots.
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

    await page.evaluate(() => {
      window.__seg = k => document.querySelector('#scorebar .team-score.' + k);
      window.__push = () => UI.updateScores(G.mode, G.scores, G.timeLeft, G.combatants);
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.G.state = 'paused';
      window.__push(); // first paint at 0-0 — must not count as a score event
    });

    // Phase 1 — the opening paint writes numbers but flashes nothing.
    const p1 = await page.evaluate(() => ({
      tf: document.getElementById('scoreTF').textContent,
      sp: document.getElementById('scoreSP').textContent,
      tfPulse: window.__seg('tf').classList.contains('pulse'),
      spPulse: window.__seg('sp').classList.contains('pulse'),
    }));
    assert.equal(p1.tf, '0'); assert.equal(p1.sp, '0');
    assert.ok(!p1.tfPulse && !p1.spPulse, 'the first paint pulsed a segment');

    // Phase 2 — TASK FORCE scores: its segment pulses with the full cue; SPETSNAZ stays put.
    const p2 = await page.evaluate(() => {
      G.scores.tf = 3;
      window.__push();
      const tf = window.__seg('tf');
      return {
        text: document.getElementById('scoreTF').textContent,
        pulse: tf.classList.contains('pulse'),
        rm: tf.classList.contains('rm'),
        anim: getComputedStyle(tf).animationName,
        spPulse: window.__seg('sp').classList.contains('pulse'),
      };
    });
    assert.equal(p2.text, '3');
    assert.ok(p2.pulse, 'the scoring side did not pulse');
    assert.ok(!p2.rm, 'a normal award used the reduced-motion variant');
    assert.equal(p2.anim, 'scorePulse', 'pulse class is not wired to scorePulse keyframes');
    assert.ok(!p2.spPulse, 'the other side pulsed too');

    // Phase 3 — SPETSNAZ scores: only its segment pulses. (tf's stale pulse
    // class is cleared first so "not pulsing" means "was not re-pulsed".)
    const p3 = await page.evaluate(() => {
      window.__seg('tf').classList.remove('pulse', 'rm');
      G.scores.sp = 1;
      window.__push();
      return {
        text: document.getElementById('scoreSP').textContent,
        spPulse: window.__seg('sp').classList.contains('pulse'),
        tfPulse: window.__seg('tf').classList.contains('pulse'),
      };
    });
    assert.equal(p3.text, '1');
    assert.ok(p3.spPulse, 'the scoring side did not pulse');
    assert.ok(!p3.tfPulse, 'the non-scoring side pulsed too');

    // Phase 4 — an unchanged score is a no-op: no new flash anywhere.
    const p4 = await page.evaluate(() => {
      window.__seg('sp').classList.remove('pulse', 'rm');
      window.__push(); // same numbers as before
      return { spPulse: window.__seg('sp').classList.contains('pulse'), tfPulse: window.__seg('tf').classList.contains('pulse') };
    });
    assert.ok(!p4.spPulse && !p4.tfPulse, 'an unchanged score still pulsed');

    // Phase 5 — reduced motion keeps a brightness cue only (.rm + scoreFlash).
    const p5 = await page.evaluate(() => {
      UI.settings.reducedMotion = true;
      window.__seg('tf').classList.remove('pulse', 'rm');
      G.scores.tf = 4;
      window.__push();
      const tf = window.__seg('tf');
      const out = { pulse: tf.classList.contains('pulse'), rm: tf.classList.contains('rm'), anim: getComputedStyle(tf).animationName };
      UI.settings.reducedMotion = false;
      return out;
    });
    assert.ok(p5.pulse && p5.rm, 'reduced motion did not take the .rm flash variant');
    assert.equal(p5.anim, 'scoreFlash', 'the .rm variant is not wired to scoreFlash keyframes');

    assert.deepStrictEqual(errors, []);
    console.log('Scorebar score pulse passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });