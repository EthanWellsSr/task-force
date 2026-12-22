// #16 bot stuck watchdog: three straight no-progress windows (~3.6 s of wanting
// to move but not moving) escalate past the ordinary unsticks to a hard re-snap
// at the nearest visible waypoint plus a yaw jitter — counted per bot in
// watchdogSnaps. A permanently snagged bot must escalate; normal patrol on all
// six maps must stay near zero snaps (ordinary _unstick already self-heals those).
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

    // A bot pinned in place (position restored every frame) can never make
    // progress — the watchdog must fire instead of jittering forever.
    const escalation = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      const { G } = DEBUG;
      const bot = G.bots[0];
      const home = bot.pos.clone();
      bot.hp = 999; bot.hurt = () => true; // pinned specimen — keep it alive
      let frames = 0;
      for (; frames < 600 && bot.watchdogSnaps === 0; frames++) {
        G.time += 1/30;
        bot.update(1/30);
        bot.pos.copy(home); // permanent snag: the body never goes anywhere
      }
      return { snaps: bot.watchdogSnaps, unstickN: bot.unstickN, frames };
    });
    assert.ok(escalation.snaps >= 1, 'A permanently stuck bot never escalated to a watchdog snap');
    assert.ok(escalation.frames < 600, 'Escalation took the whole simulated window');

    // Normal play across all six maps: ordinary unsticks happen and recover;
    // hard snaps should be near zero everywhere.
    let total = 0, normalTotal = 0;
    for (const map of ['tsartaverns','derrickdunes','freightlock','breachworks','deadlease','chinooksrest']) {
      const r = await page.evaluate((map) => {
        MAIN.startMatch(map, 'tdm');
        MAIN.deploy();
        const oldUn = Bot.prototype._unstick;
        let normal = 0;
        Bot.prototype._unstick = function () { normal++; return oldUn.call(this); };
        const dt = 1/30;
        for (let i = 0; i < 900; i++) { DEBUG.G.time += dt; for (const b of DEBUG.G.bots) b.update(dt); }
        Bot.prototype._unstick = oldUn;
        return { snaps: DEBUG.G.bots.reduce((s, b) => s + (b.watchdogSnaps || 0), 0), normal };
      }, map);
      total += r.snaps; normalTotal += r.normal;
    }
    assert.ok(normalTotal > 0, 'Sanity: ordinary unsticks never fired in 3 minutes of simulated patrol');
    assert.ok(total <= 2, 'Watchdog hard snaps misfired during normal play: ' + total);

    assert.deepStrictEqual(errors, []);
    console.log('Bot stuck watchdog passed. (normal unsticks: ' + normalTotal + ', hard snaps: ' + total + ')');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });