// Teammate loss ping: in team play, an enemy killing a bot teammate drops one
// "COOKED DOWN BY" line into the reward feed and stamps the killer's spot as a
// red X blip on the minimap; repeat kills by the same enemy refresh the blip
// instead of stacking it; match reset clears everything; FFA and Gun Game never
// fire it. Run with the same Chrome and Playwright environment as checks/offline.cjs.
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

    // TDM: one enemy cook logs the loss, stamps a blip; a second cook by the
    // same enemy refreshes it rather than stacking a duplicate.
    const tdm = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      const { G, player } = DEBUG;
      const foe = G.bots.find(b => b.team !== player.team);
      const mates = G.bots.filter(b => b.team === player.team);
      foe.pos.set(4, 0, -6); // deterministic blip coordinates, well inside the map
      registerKill(foe, mates[0], 'AK-47', false);
      const feedAfterFirst = document.getElementById('rewardFeed').textContent;
      const entries = [...document.getElementById('rewardFeed').children].map(e => e.className);
      foe.pos.set(-9, 0, 5);
      registerKill(foe, mates[1], 'M4A1', false); // same killer, new spot
      drawMinimap(); // synchronous redraw with both events on the books
      const ping = G.hostilePings[0];
      const half = Math.max(G.map.bounds.x, G.map.bounds.z) + 1;
      const px = (ping.x + half) * mmScale, py = (ping.z + half) * mmScale;
      const data = mmCtx.getImageData(Math.round(px) - 4, Math.round(py) - 4, 9, 9).data;
      let redX = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] > 200 && data[i + 1] < 100 && data[i + 2] < 95) redX++;
      return {
        foeName: foe.name, pingCount: G.hostilePings.length, refreshed: !!ping && ping.x === -9 && ping.z === 5,
        feedHasLine: feedAfterFirst.includes('COOKED DOWN BY ' + foe.name),
        badTone: entries.some(c => c.includes('rf-bad')), redX,
      };
    });
    assert.ok(tdm.feedHasLine, 'No COOKED DOWN BY line in the reward feed');
    assert.ok(tdm.badTone, 'The loss line did not get the bad tone');
    assert.strictEqual(tdm.pingCount, 1, 'Repeat kills by one enemy stacked duplicate blips');
    assert.ok(tdm.refreshed, 'The blip kept a stale position instead of refreshing');
    assert.ok(tdm.redX >= 3, 'No red X blip rendered on the minimap (found ' + tdm.redX + ' px)');

    // Match reset clears the ledger and the feed.
    const cleared = await page.evaluate(() => {
      MAIN.rematch();
      return { pings: DEBUG.G.hostilePings.length, feed: document.getElementById('rewardFeed').textContent };
    });
    assert.strictEqual(cleared.pings, 0, 'Blips survived a match reset');
    assert.strictEqual(cleared.feed, '', 'The reward feed survived a match reset');

    // FFA and Gun Game have no friendly teams to lose — never fire.
    for (const modeId of ['ffa', 'gungame']) {
      const quiet = await page.evaluate((modeId) => {
        MAIN.startMatch('freightlock', modeId);
        MAIN.deploy();
        const { G } = DEBUG;
        const a = G.bots[0], b = G.bots[1]; // every FFA/Gun Game bot is its own team
        registerKill(a, b, 'MP5K', false);
        drawMinimap();
        return { pings: G.hostilePings.length, feed: document.getElementById('rewardFeed').textContent };
      }, modeId);
      assert.strictEqual(quiet.pings, 0, modeId + ' fired a teammate blip');
      assert.ok(!quiet.feed.includes('COOKED'), modeId + ' fired a COOKED DOWN BY line');
    }

    assert.deepStrictEqual(errors, []);
    console.log('Teammate loss ping passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });