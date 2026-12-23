// #19 controller rumble: taking damage and scoring kills pulse the active
// pad's vibrationActuator with a short dual-rumble. No pad, no actuator, or
// reduced motion make it a silent no-op. Counts playEffect calls against a
// stubbed pad during an offline match run.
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

    // Deploy with a stubbed pad, then shield the player so stray bot fire can't
    // add rumbles outside the scripted events (spawn protect blocks damagePlayer
    // before it ever reaches the rumble hook).
    await page.evaluate(() => {
      window.__rumbles = [];
      const fakePad = {
        connected: true, buttons: [], axes: [],
        vibrationActuator: {
          playEffect(type, params) { window.__rumbles.push({ type, ...params }); },
        },
      };
      navigator.getGamepads = () => [fakePad];
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9; // untouchable while scripted events run
      DEBUG.player.hp = 100;
    });

    const count = () => page.evaluate(() => window.__rumbles.length);
    const last = () => page.evaluate(() => window.__rumbles[window.__rumbles.length - 1]);

    // Hurt pulse: one per damaging hit, scaled by damage.
    let before = await count();
    await page.evaluate(() => { DEBUG.player.hp = 100; damagePlayer(25, null, 'RIFLE', false, true); });
    assert.strictEqual(await count(), before + 1, 'Damage did not rumble the pad');
    let r = await last();
    assert.strictEqual(r.type, 'dual-rumble', 'Wrong effect type: ' + JSON.stringify(r));
    assert.ok(r.strongMagnitude > 0 && r.strongMagnitude <= 1 && r.duration >= 70, 'Bad hurt pulse params: ' + JSON.stringify(r));

    // Kill pulse: one per player kill, a touch stronger deeper in a chain.
    before = await count();
    await page.evaluate(() => {
      const enemy = DEBUG.G.bots.find(b => b.team !== DEBUG.player.team);
      registerKill(DEBUG.player, enemy, 'RIFLE', false);
    });
    assert.strictEqual(await count(), before + 1, 'Player kill did not rumble the pad');
    r = await last();
    assert.ok(r.duration === 130 && r.strongMagnitude >= 0.5, 'Bad kill pulse params: ' + JSON.stringify(r));

    // Reduced motion stays silent.
    before = await count();
    await page.evaluate(() => {
      UI.settings.reducedMotion = true;
      DEBUG.player.hp = 100;
      damagePlayer(10, null, 'RIFLE', false, true);
      UI.settings.reducedMotion = false;
    });
    assert.strictEqual(await count(), before, 'Rumble fired under reduced motion');

    // No pad at all: clean no-op, and the API reports no pulse went out.
    before = await count();
    const returned = await page.evaluate(() => {
      navigator.getGamepads = () => [];
      DEBUG.player.hp = 100;
      damagePlayer(10, null, 'RIFLE', false, true);
      return Gamepad.rumble({ duration: 50 });
    });
    assert.strictEqual(await count(), before, 'Rumble fired without a pad');
    assert.strictEqual(returned, false, 'rumble() should report no pulse without a pad');

    // Pad present but without an actuator: also silent.
    await page.evaluate(() => {
      navigator.getGamepads = () => [{ connected: true, buttons: [], axes: [] }];
    });
    before = await count();
    await page.evaluate(() => { DEBUG.player.hp = 100; damagePlayer(10, null, 'RIFLE', false, true); });
    assert.strictEqual(await count(), before, 'Rumble fired on a pad with no actuator');

    assert.deepStrictEqual(errors, []);
    console.log('Controller rumble passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });