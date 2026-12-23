// #53 bullet-whiz near-miss tell: an enemy miss whose tracer segment passes
// within ~1 m of the player's head plays exactly one directional flyby crack,
// panned by azimuth. The check drives the real Bot._fireShot with forced skill
// values — acc 0 for guaranteed misses, scatter 0 so a miss aims dead at the
// target, acc 1 for a guaranteed hit — and counts AudioSys.bulletWhiz calls
// through a wrapper. All three scenarios run inside ONE page.evaluate so no bot
// AI or frame between evaluates can perturb positions or add stray cues:
//   A) enemy 3 m away aiming at the player's chest → exactly one whiz, panned
//   B) shooter and target both far from the head → segment never approaches, silent
//   C) landed hit (acc 1, close) → damage path owns the feedback, no whiz
// Audio-only by design, so reduced motion needs no path here.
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
    await page.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);

    const res = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      const p = DEBUG.player;
      p.spawnProtectT = 1e9; // nothing may damage us mid-check

      // Bots activate on their own respawn timers (~1-3 sim seconds each, and
      // headless frames tick slowly), so force-spawn the two bots this check
      // needs instead of polling for natural activation. Everything below runs
      // synchronously inside this one evaluate, so no frame can interleave.
      const e = G.bots.find(b => !b.isPlayer && b.team !== p.team);
      const mate = G.bots.find(b => !b.isPlayer && b.team === p.team);
      if (!e || !mate) throw new Error('missing bot casts');
      e.spawn(); mate.spawn();

      // Pin a plain hitscan rifle — bot loadouts vary per run and the
      // throwable branch has no whiz path to measure.
      const rifle = Object.values(WEAPONS).find(w => !w.throwWeapon && !w.pellets);
      if (!rifle) throw new Error('no hitscan weapon in WEAPONS');
      e.weapon = rifle;

      window._bwCount = 0; window._bwPan = null;
      const orig = AudioSys.bulletWhiz.bind(AudioSys);
      AudioSys.bulletWhiz = pan => { window._bwCount++; window._bwPan = pan; return orig(pan); };

      e.skill.acc = 0;   // every shot misses — chance rolls under 0 can't hit
      e.skill.scatter = 0; // a miss aims dead at the target point
      e.blindT = 0;

      // Scenario A — near miss: enemy 3 m out aiming straight at the player's
      // chest, so the tracer stop lands within a metre of the head. The stand
      // spot must have clear line of fire though — a wall between muzzle and
      // chest ends the tracer short and drags the crack point off the head.
      p.yaw = 0;
      const chestV = new THREE.Vector3(p.pos.x, entityChestY(p), p.pos.z);
      let placed = false;
      for (const [ox, oz] of [[3, 0], [-3, 0], [0, 3], [0, -3], [2.1, 2.1], [-2.1, 2.1], [2.1, -2.1], [-2.1, -2.1]]) {
        const cx = p.pos.x + ox, cz = p.pos.z + oz;
        const muzzleV = new THREE.Vector3(cx, p.pos.y + e.bodyHeight() - .25, cz);
        if (losClear(muzzleV, chestV, G.colliders)) {
          e.pos.set(cx, p.pos.y, cz);
          placed = true;
          break;
        }
      }
      if (!placed) throw new Error('no clear line of fire around the player');
      e.target = p;
      e.magLeft = 999;
      e._fireShot();
      const a = { count: window._bwCount, pan: window._bwPan };

      // Scenario B — far miss: both ends of the segment far from the head.
      e.pos.set(p.pos.x + 6, p.pos.y, p.pos.z + 6);
      mate.pos.set(p.pos.x + 20, mate.pos.y, p.pos.z + 20);
      e.target = mate;
      e.magLeft = 999;
      e._fireShot();
      const b = { count: window._bwCount };

      // Scenario C — landed hit: acc 1 at close range always connects as long
      // as the line of fire isn't walled, so losClear is pinned open for this
      // shot (restored right after). The player's hp is inflated so the hit
      // can't end the match mid-check; the damage path (chevrons/floats) owns
      // this feedback, never a whiz.
      const origLos = window.losClear;
      window.losClear = () => true;
      p.hp = 1e6;
      e.pos.set(p.pos.x + 3, p.pos.y, p.pos.z);
      e.skill.acc = 1;
      e.target = p;
      e.magLeft = 999;
      e._fireShot();
      window.losClear = origLos;
      const c = { count: window._bwCount, alive: p.alive };
      return { a, b, c };
    });

    assert.strictEqual(res.a.count, 1, 'near miss fired a different number of whizzes: ' + res.a.count);
    // audioPan scales the unit dot by 0.9, so |pan| can land epsilon past 0.9;
    // the intent is "a number inside the -1..1 stereo range", hence the slack.
    assert.ok(typeof res.a.pan === 'number' && Math.abs(res.a.pan) <= 0.9 + 1e-6,
      'whiz pan missing or out of stereo range: ' + res.a.pan);
    assert.strictEqual(res.b.count, 1, 'far miss fired a whiz: ' + res.b.count);
    assert.strictEqual(res.c.count, 1, 'landed hit doubled up with a whiz: ' + res.c.count);
    assert.ok(res.c.alive, 'the forced hit killed the player despite inflated hp');

    assert.deepStrictEqual(errors, [], 'console errors: ' + errors.join(' | '));
    console.log('[bulletwhiz] all assertions passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });