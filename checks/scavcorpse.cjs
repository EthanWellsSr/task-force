// #52 scavenger corpse tell: while the Scavenger perk is equipped, every
// unlooted corpse reads as a small amber dot on the minimap (drawMinimap's
// dead-bot branch), looting one removes its dot, and dropping the perk clears
// them all. The check drives the real drawMinimap and samples its exact pixel,
// and loots through the real updateScavenger path rather than poking _looted
// by hand, so a refactor that only moves the drawing still has to keep the
// loot semantics aligned. Jammed comms keep their own no-dots branch — this
// never jams, so the tell is measured against a live minimap.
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

    // One live match, then plant two unlooted enemy corpses a few metres from
    // the player (inside SCAV_R's y band so updateScavenger can reach them).
    const plantedCount = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      const p = DEBUG.player;
      const planted = [];
      let dx = 4, dz = 4;
      const limX = G.map.bounds.x - 2, limZ = G.map.bounds.z - 2;
      for (const b of G.bots) {
        if (b.isPlayer || b.team === p.team || planted.length >= 2) continue;
        b.alive = false; b._looted = false;
        let x = p.pos.x + dx, z = p.pos.z + dz;
        if (x > limX) x -= 2 * dx; if (z > limZ) z -= 2 * dz;
        b.pos.set(x, p.pos.y + 1, z);
        planted.push(b);
        dx += 4; dz += 4; // spread the corpses so one loot can't reach both
      }
      window._scavCorpses = planted;
      // Park the player in the farthest map corner: the FOV cone paints a
      // translucent white wash over nearby pixels, and every amber read below
      // has to stay outside it. Returns the corner separation in minimap px.
      const corners = [[limX, limZ], [limX, -limZ], [-limX, limZ], [-limX, -limZ]];
      let best = corners[0], bd = -1;
      for (const [cx, cz] of corners) {
        const d = Math.min(...planted.map(b => Math.hypot(b.pos.x - cx, b.pos.z - cz)));
        if (d > bd) { bd = d; best = [cx, cz]; }
      }
      p.pos.set(best[0], p.pos.y, best[1]);
      window._scavCorner = { x: best[0], z: best[1] };
      const half = Math.max(G.map.bounds.x, G.map.bounds.z) + 1;
      return { count: planted.length, sepPx: bd * (150 / (half * 2)) };
    });
    assert.strictEqual(plantedCount.count, 2, 'could not plant two enemy corpses');
    assert.ok(plantedCount.sepPx > 40,
      'far corner still inside the FOV cone wash: ' + plantedCount.sepPx.toFixed(1) + 'px');

    // Draw the minimap and read the exact pixel at each corpse's map position.
    // Bots respawn on a ~1-3 s timer, so every helper re-pins the corpses dead
    // first — the check measures the tell, not respawn luck.
    const dots = () => page.evaluate(() => {
      if (!mmBg) throw new Error('minimap background missing');
      for (const b of window._scavCorpses) { b.alive = false; }
      drawMinimap();
      const half = Math.max(G.map.bounds.x, G.map.bounds.z) + 1;
      const s = 150 / (half * 2);
      return window._scavCorpses.map(b => {
        const d = mmCtx.getImageData(
          Math.round((b.pos.x + half) * s), Math.round((b.pos.z + half) * s), 1, 1).data;
        return [d[0], d[1], d[2]];
      });
    });
    const AMBER = [255, 176, 58];

    // Phase 1 — perk not equipped: corpses stay invisible on the minimap.
    assert.ok(!(await page.evaluate(() => DEBUG.player.perks.has('scavenger'))),
      'fresh loadout already has scavenger');
    for (const c of await dots())
      assert.notDeepStrictEqual(c, AMBER, 'corpse dot drawn without the scavenger perk');

    // Phase 2 — equip the perk: both corpses light up amber.
    await page.evaluate(() => { DEBUG.player.perks.add('scavenger'); });
    for (const c of await dots())
      assert.deepStrictEqual(c, AMBER, 'equipped scavenger did not dot every unlooted corpse');

    // Phase 3 — walking over a corpse loots it through the real path and its
    // dot disappears; the second corpse keeps its dot.
    const loot = await page.evaluate(() => {
      const p = DEBUG.player, [a] = window._scavCorpses;
      for (const b of window._scavCorpses) b.alive = false; // respawn-proof the corpses
      p.pos.x = a.pos.x + 0.5; p.pos.z = a.pos.z + 0.5; // inside SCAV_R
      updateScavenger();
      const res = { looted: a._looted, stillFresh: window._scavCorpses[1]._looted };
      // back to the far corner so the untouched corpse's pixel stays clean
      p.pos.set(window._scavCorner.x, p.pos.y, window._scavCorner.z);
      return res;
    });
    assert.ok(loot.looted, 'updateScavenger did not loot the nearby corpse');
    assert.ok(!loot.stillFresh, 'updateScavenger looted a corpse out of range');
    const afterLoot = await dots();
    assert.notDeepStrictEqual(afterLoot[0], AMBER, 'looting a corpse left its dot on the minimap');
    assert.deepStrictEqual(afterLoot[1], AMBER, 'the untouched corpse lost its dot');

    // Phase 4 — dropping the perk clears every dot, even for fresh corpses.
    await page.evaluate(() => {
      DEBUG.player.perks.delete('scavenger');
      window._scavCorpses[1]._looted = false; // make sure it would dot if seen
    });
    for (const c of await dots())
      assert.notDeepStrictEqual(c, AMBER, 'corpse dot survived perk removal');

    assert.deepStrictEqual(errors, [], 'console errors: ' + errors.join(' | '));
    console.log('[scavcorpse] all assertions passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });