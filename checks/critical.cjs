// #24 critical health warning: under 25% HP the vignette grows a pulsing red
// edge glow and AudioSys loops a slow heartbeat until healed or killed. The cue
// re-arms per life, goes quiet under reduced motion, and is force-stopped by the
// death path (combat.js) and match end (showEnd). The beat counter spies on the
// thump behind the real start/stop interval; everything runs through
// page.evaluate with the sim paused — no real clicks.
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

    // Spy once — heartbeatStart/Stop stay real, so the interval being counted is
    // the shipped one.
    await page.evaluate(() => {
      window.__beats = 0;
      AudioSys._heartThump = () => { window.__beats++; };
    });

    // Arm: dip under the band and confirm both cues light up.
    const a = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      DEBUG.G.state = 'paused';
      DEBUG.player.hp = 20;
      UI.updateHud(DEBUG.player, curW().def, curW());
      const vig = document.getElementById('vignette');
      return {
        critical: vig.classList.contains('critical'),
        anim: getComputedStyle(vig, '::after').animationName,
        timer: AudioSys._heartTimer !== null,
      };
    });
    assert.ok(a.critical, 'vignette did not take the critical class');
    assert.strictEqual(a.anim, 'critPulse', 'pulse animation missing on the edge glow');
    assert.ok(a.timer, 'heartbeat loop was not started');

    // The loop renders every frame even while paused, and software GL in this
    // headless setup saturates the main thread enough to starve timers — so the
    // scene is dropped for the beat-count window (frames become no-ops) and put
    // back right after.
    const beats0 = await page.evaluate(() => {
      window.__savedScene = G.scene;
      G.scene = null;
      return window.__beats;
    });
    await page.waitForTimeout(2400);
    const beats1 = await page.evaluate(() => {
      G.scene = window.__savedScene;
      return window.__beats;
    });
    assert.ok(beats1 >= beats0 + 1, 'heartbeat loop did not tick again (stuck at ' + beats1 + ')');

    // Heal back over the band: pulse drops and the loop stops dead.
    const b = await page.evaluate(() => {
      DEBUG.player.hp = 60;
      UI.updateHud(DEBUG.player, curW().def, curW());
      return {
        critical: document.getElementById('vignette').classList.contains('critical'),
        timer: AudioSys._heartTimer !== null,
      };
    });
    assert.ok(!b.critical, 'pulse stayed on after healing');
    assert.ok(!b.timer, 'heartbeat survived a heal above the band');
    const beatsAtStop = await page.evaluate(() => window.__beats);
    await page.waitForTimeout(1300);
    assert.strictEqual(await page.evaluate(() => window.__beats), beatsAtStop, 'heartbeat kept beating after being stopped');

    // Re-arm per life: dip again, then die for real — the death path must clear
    // both cues even though updateHud no longer runs once the player is down.
    const c = await page.evaluate(() => {
      DEBUG.player.hp = 12;
      UI.updateHud(DEBUG.player, curW().def, curW());
      const reArmed = document.getElementById('vignette').classList.contains('critical')
        && AudioSys._heartTimer !== null;
      DEBUG.G.state = 'playing'; // damagePlayer refuses outside play
      damagePlayer(999, null, 'RIFLE', false, true);
      if (G.state === 'killcam') finishKillCam(null, 'RIFLE');
      DEBUG.player.respawnT = 0;
      MAIN.deploy();
      DEBUG.G.state = 'paused'; // no live frames between phases — keep the world still
      return {
        reArmed,
        critical: document.getElementById('vignette').classList.contains('critical'),
        timer: AudioSys._heartTimer !== null,
      };
    });
    assert.ok(c.reArmed, 'dipping under the band again did not re-arm the cue');
    assert.ok(!c.critical, 'death left the pulse on');
    assert.ok(!c.timer, 'death left the heartbeat running');

    // Reduced motion: the same dip goes quiet; flipping the setting back re-arms
    // on the next edge (the hp value itself is unchanged).
    const d = await page.evaluate(() => {
      UI.settings.reducedMotion = true;
      DEBUG.player.hp = 15;
      UI.updateHud(DEBUG.player, curW().def, curW());
      const quiet = !document.getElementById('vignette').classList.contains('critical')
        && AudioSys._heartTimer === null;
      UI.settings.reducedMotion = false;
      UI.updateHud(DEBUG.player, curW().def, curW());
      return { quiet, reArmed: document.getElementById('vignette').classList.contains('critical') };
    });
    assert.ok(d.quiet, 'reduced motion did not silence the critical cue');
    assert.ok(d.reArmed, 'turning reduced motion back off did not re-arm the pulse');

    // Pause through the real pointer-lock path: the heartbeat must not ring over
    // the pause menu, and resuming while still critical re-arms both cues.
    const e = await page.evaluate(() => {
      // headless can hold a real pointer lock on the canvas; shadow it away so
      // the dispatched event exercises the handler's real pause branch
      Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: null });
      DEBUG.G.pointerLocked = false;
      DEBUG.G.state = 'playing';
      document.dispatchEvent(new Event('pointerlockchange'));
      const pausedCleared = G.state === 'paused'
        && !document.getElementById('vignette').classList.contains('critical')
        && AudioSys._heartTimer === null;
      MAIN.resume();
      UI.updateHud(DEBUG.player, curW().def, curW()); // hp still 15 — fresh edge
      return { pausedCleared, reArmed: document.getElementById('vignette').classList.contains('critical') };
    });
    assert.ok(e.pausedCleared, 'pausing left the critical cue running');
    assert.ok(e.reArmed, 'resuming while critical did not re-arm the pulse');

    assert.deepStrictEqual(errors, []);
    console.log('Critical health warning passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });