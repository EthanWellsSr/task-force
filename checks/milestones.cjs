// Score pressure milestones (#14): in team play each team announces once —
// "AT THE HALF MARK" past half the score limit, then "WITHIN 10 OF THE LIMIT"
// inside ten of it — via the streak banner and reward feed. A rematch re-arms
// both; FFA and Gun Game stay silent. The feed caps its entries, so every
// announcement is recorded through a rewardFeed wrapper instead of being read
// back from the DOM (same trick checks/endgame.cjs uses for the audio sting).
// Run with the same Chrome and Playwright environment as checks/offline.cjs.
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

    // Record every reward-feed line for the whole session.
    await page.evaluate(() => {
      window.__feed = [];
      const orig = UI.rewardFeed.bind(UI);
      UI.rewardFeed = (text, tone) => { window.__feed.push(text); return orig(text, tone); };
    });
    const feedOf = () => page.evaluate(() => window.__feed.slice());

    // Both tiers, in order, exactly once each. Limit 30: half = 15, close = 20.
    const tdm = await page.evaluate(() => {
      UI.settings.scoreLimit = 30;
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      const { G } = DEBUG;
      const sp = G.bots.filter(b => b.team === 'sp'), tf = G.bots.filter(b => b.team === 'tf');
      const pump = n => { for (let i = 0; i < n; i++) registerKill(sp[i % sp.length], tf[i % tf.length], 'AK-47', false); };
      const banner = () => {
        const el = document.getElementById('streakBanner');
        return { text: el.textContent, shown: !el.classList.contains('hidden') };
      };
      pump(15); // score 15 = exactly half
      const atHalf = { milestone: G.scoreMilestones.sp, banner: banner() };
      pump(4);  // score 19: still below the close call
      const beforeClose = window.__feed.filter(t => t.includes('WITHIN 10')).length;
      registerKill(sp[0], tf[0], 'AK-47', false); // score 20 = within 10
      const atClose = { milestone: G.scoreMilestones.sp, banner: banner() };
      pump(3); // score 23: past both tiers, no re-announcements
      return {
        atHalf, beforeClose, atClose,
        halfFeed: window.__feed.filter(t => t === 'SPETSNAZ — AT THE HALF MARK').length,
        closeFeed: window.__feed.filter(t => t === 'SPETSNAZ — WITHIN 10 OF THE LIMIT').length,
        tfMilestone: G.scoreMilestones.tf || 0,
      };
    });
    assert.strictEqual(tdm.atHalf.milestone, 1, 'No half-mark milestone at exactly half the limit');
    assert.ok(tdm.atHalf.banner.shown && tdm.atHalf.banner.text === 'SPETSNAZ — AT THE HALF MARK',
      'Banner did not show the half-mark call: ' + JSON.stringify(tdm.atHalf.banner));
    assert.strictEqual(tdm.beforeClose, 0, 'A close-call fired before the threshold');
    assert.strictEqual(tdm.atClose.milestone, 2, 'No close milestone at goal minus ten');
    assert.ok(tdm.atClose.banner.shown && tdm.atClose.banner.text === 'SPETSNAZ — WITHIN 10 OF THE LIMIT',
      'Banner did not show the close call: ' + JSON.stringify(tdm.atClose.banner));
    const feed = await feedOf();
    assert.strictEqual(feed.filter(t => t === 'SPETSNAZ — AT THE HALF MARK').length, 1, 'Half mark announced other than once');
    assert.strictEqual(feed.filter(t => t === 'SPETSNAZ — WITHIN 10 OF THE LIMIT').length, 1, 'Close call announced other than once');
    assert.strictEqual(tdm.tfMilestone, 0, 'The other team announced without earning it');

    // A rematch re-arms the ledger and announces again.
    await page.evaluate(() => { window.__feed.length = 0; });
    const rearm = await page.evaluate(() => {
      MAIN.rematch();
      const cleared = Object.keys(DEBUG.G.scoreMilestones).length;
      const feedAfterReset = document.getElementById('rewardFeed').textContent;
      const { G } = DEBUG;
      const sp = G.bots.filter(b => b.team === 'sp'), tf = G.bots.filter(b => b.team === 'tf');
      for (let i = 0; i < 15; i++) registerKill(sp[i % sp.length], tf[i % tf.length], 'AK-47', false);
      return { cleared, feedAfterReset, milestone: G.scoreMilestones.sp };
    });
    assert.strictEqual(rearm.cleared, 0, 'Milestone ledger survived the rematch');
    assert.strictEqual(rearm.feedAfterReset, '', 'Reward feed survived the rematch');
    assert.strictEqual(rearm.milestone, 1, 'The rematch did not re-arm milestones');
    const rearmed = await feedOf();
    assert.strictEqual(rearmed.filter(t => t === 'SPETSNAZ — AT THE HALF MARK').length, 1,
      'The rematch did not announce the half mark again');

    // FFA and Gun Game: no friendly teams to pressure — silence.
    await page.evaluate(() => { window.__feed.length = 0; });
    for (const modeId of ['ffa', 'gungame']) {
      const quiet = await page.evaluate((modeId) => {
        MAIN.startMatch('freightlock', modeId);
        MAIN.deploy();
        const { G } = DEBUG;
        for (let i = 0; i < 20; i++) {
          const a = G.bots[i % G.bots.length], b = G.bots[(i + 3) % G.bots.length];
          if (a !== b) registerKill(a, b, 'MP5K', false);
        }
        return Object.keys(G.scoreMilestones).length;
      }, modeId);
      assert.strictEqual(quiet, 0, modeId + ' announced a milestone');
    }
    const quietFeed = await feedOf();
    assert.ok(!quietFeed.some(t => /HALF MARK|WITHIN 10/.test(t)), 'FFA/Gun Game put a pressure line in the reward feed');

    assert.deepStrictEqual(errors, []);
    console.log('Score pressure milestones passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });