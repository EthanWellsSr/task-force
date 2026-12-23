// #35 bot spawn-protection tell: while the enemy under the crosshair still has
// spawnProtectT up, a slim amber shield tag appears beside #targetName counting
// the window down; it vanishes through either exit — the bot firing (its own
// _fireShot zeroes the timer) or the 3 s lapse ticking it out in update(). The
// sim stays paused: every phase drives updateTargetName by direct call, and the
// target bot is parked on a verified clear line of sight so the name raycast
// can't drift into a wall. updateTargetName throttles at 0.1 s of accumulated
// dt, and each phase passes dt=1, which always blows through the throttle.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

const AMBER = 'rgb(255, 188, 80)';

// Park the first enemy bot on a spot the camera can actually see: walk outward
// along the flattened view direction until the wall ray clears the distance.
const PARK = `
  const P = DEBUG.player;
  const enemies = DEBUG.G.bots.filter(b => b.team !== P.team);
  if (!enemies.length) throw new Error('no enemy bots in this match');
  for (const b of DEBUG.G.bots) if (b !== enemies[0]) b.alive = false; // lone target
  const bot = enemies[0];
  bot.alive = true;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(G.camera.quaternion);
  dir.y = 0; dir.normalize();
  const origin = G.camera.position.clone();
  let spot = null;
  for (let d = 2; d <= 9; d += 0.5) {
    const wall = rayWorld(origin, dir, d + 1, G.colliders);
    if (!wall || wall.dist > d + 0.6) { spot = origin.clone().addScaledVector(dir, d); break; }
  }
  if (!spot) throw new Error('no clear line of sight from the spawn camera');
  bot.pos.copy(spot);
  if (bot.mesh) bot.mesh.position.copy(spot);
`;

// Read every element the phases care about, in the same tick as the action.
const SNAP = `
  const nameEl = document.getElementById('targetName');
  const shieldEl = document.getElementById('targetShield');
  const tgt = DEBUG.G.bots.find(b => b.team !== DEBUG.player.team && b.alive);
  return {
    name: nameEl.textContent,
    nameHidden: nameEl.classList.contains('hidden'),
    shieldHidden: shieldEl.classList.contains('hidden'),
    shieldText: shieldEl.textContent,
    shieldBg: getComputedStyle(shieldEl).backgroundColor,
    protect: tgt ? tgt.spawnProtectT : null,
  };
`;

const phase = body => `(() => { ${PARK} ${body} ${SNAP} })()`;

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
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9; // the player's own invuln is irrelevant here
      DEBUG.G.state = 'paused';         // no frame loop touching camera or bots
    });

    // Parked and unprotected: name shows, shield does not.
    let s = await page.evaluate(phase(`
      bot.spawnProtectT = 0;
      updateTargetName(1);
    `));
    assert.strictEqual(s.nameHidden, false, 'targeted enemy name did not show');
    assert.ok(s.name.length > 0, 'name element is empty');
    assert.strictEqual(s.shieldHidden, true, 'unprotected bot grew a shield tag');

    // Protection up: amber tag appears beside the name with the live countdown.
    s = await page.evaluate(phase(`
      bot.spawnProtectT = 3;
      updateTargetName(1);
    `));
    assert.strictEqual(s.shieldHidden, false, 'protected bot has no shield tag');
    assert.strictEqual(s.shieldText, '3', 'shield tag does not show the opening second: ' + s.shieldText);
    assert.strictEqual(s.shieldBg, AMBER, 'shield tag is not amber: ' + s.shieldBg);
    assert.strictEqual(s.nameHidden, false, 'protection hid the name too');

    // Exit one — the bot fires. Its own _fireShot zeroes spawnProtectT, and the
    // tag must vanish on the very next HUD pass while the name stays put.
    s = await page.evaluate(phase(`
      bot.target = DEBUG.player;
      bot._fireShot();
      updateTargetName(1);
    `));
    assert.strictEqual(s.protect, 0, '_fireShot did not end spawn protection');
    assert.strictEqual(s.shieldHidden, true, 'shield tag survived the bot firing');
    assert.strictEqual(s.nameHidden, false, 'firing also hid the name');

    // Exit two — the lapse. Let update() tick the window out; re-parked position
    // keeps movement from mattering to the readout.
    s = await page.evaluate(phase(`
      bot.spawnProtectT = 0.4;
      bot.update(1); // one fat frame: the invuln tick runs and drains it
      updateTargetName(1);
    `));
    assert.ok(s.protect <= 0, 'update() did not drain the protection window');
    assert.strictEqual(s.shieldHidden, true, 'shield tag survived the lapse');

    // Looking away: no target under the crosshair clears both elements.
    s = await page.evaluate(phase(`
      bot.spawnProtectT = 3;
      bot.pos.set(0, -200, 0); // nowhere near the view ray anymore
      updateTargetName(1);
    `));
    assert.strictEqual(s.shieldHidden, true, 'shield tag lingered with no target');
    assert.strictEqual(s.nameHidden, true, 'name element lingered with no target');

    assert.deepStrictEqual(errors, []);
    console.log('Bot spawn-protection tell passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });