// #15 killcam intel: dying to an enemy mid-multi-kill or with a banked reward
// adds one amber line to the KILLED BY card ("ON A RAMPAGE" / "HAD ... BANKED");
// a cold killer gets no line, and the whole state dies at match reset.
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

    // A bot on a hot streak kills you: the card reports the multi-kill. The
    // counter is fed by registerKill itself, so two quick frags chain to 2 —
    // and your death registers as the killer's third within the same window.
    const triple = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      const { G, player } = DEBUG;
      const foe = G.bots.find(b => b.team !== player.team);
      const mates = G.bots.filter(b => b.team === player.team);
      registerKill(foe, mates[0], 'MP5K', false);
      registerKill(foe, mates[1], 'M4A1', false); // same 4 s window -> count 2
      player.spawnProtectT = 0;
      player.hp = 999; player.alive = true;
      damagePlayer(999, foe, 'AK-47', false, true, null);
      const inKillCam = G.state === 'killcam';
      finishKillCam(_killCam.killer, _killCam.weaponName); // skip the 4 s replay
      return {
        inKillCam, count: foe._killStreakCount,
        intel: document.getElementById('killedIntel').textContent,
        hidden: document.getElementById('killedIntel').classList.contains('hidden'),
        killedBy: document.getElementById('killedByText').textContent,
      };
    });
    assert.ok(triple.inKillCam, 'Dying to a bot did not start the killcam');
    assert.strictEqual(triple.count, 3, 'registerKill did not chain the bot multi-kill counter');
    assert.ok(!triple.hidden, 'The intel line was hidden on a multi-kill death');
    assert.ok(triple.intel === 'ON A TRIPLE KILL', 'Wrong intel for a 3-kill streak: ' + triple.intel);
    assert.ok(triple.killedBy.includes('AK-47'), 'KILLED BY card lost the weapon name');

    // Rampage tier, staleness gating, banked rewards — straight against the helper.
    const helper = await page.evaluate(() => {
      const G = DEBUG.G;
      const fresh = { _killStreakCount: 5, _lastKillTime: G.time };
      const stale = { _killStreakCount: 5, _lastKillTime: G.time - 10 };
      const banked = { isPlayer: true, _bankedStreaks: [{ name: 'care package' }] };
      return {
        rampage: killerIntelLine(fresh),
        staleKills: killerIntelLine(stale),
        banked: killerIntelLine(banked),
        both: killerIntelLine({ _killStreakCount: 3, _lastKillTime: G.time, isPlayer: true, _bankedStreaks: [{ name: 'UAV' }] }),
      };
    });
    assert.ok(helper.rampage === 'ON A RAMPAGE', 'Missing rampage intel: ' + helper.rampage);
    assert.strictEqual(helper.staleKills, null, 'A streak older than the window still read as hot');
    assert.ok(helper.banked === 'HAD CARE PACKAGE BANKED', 'Banked-streak intel wrong: ' + helper.banked);
    assert.ok(helper.both === 'ON A TRIPLE KILL', 'Hot multi-kill should win over a banked reward');

    // A cold killer gives no line at all — fresh match, the attacker has never
    // fragged; even your death only makes it a lone kill (count 1).
    const cold = await page.evaluate(() => {
      MAIN.rematch();
      MAIN.deploy();
      const { G, player } = DEBUG;
      const foe = G.bots.find(b => b.team !== player.team);
      player.spawnProtectT = 0;
      player.hp = 999; player.alive = true;
      damagePlayer(999, foe, 'AK-47', false, true, null);
      finishKillCam(_killCam.killer, _killCam.weaponName);
      const el = document.getElementById('killedIntel');
      return { count: foe._killStreakCount, hidden: el.classList.contains('hidden'), text: el.textContent };
    });
    assert.strictEqual(cold.count, 1, 'A never-fragged attacker should sit at count 1');
    assert.ok(cold.hidden && cold.text === '', 'A lone-kill attacker still got an intel line: ' + cold.text);

    // Match reset wipes the killer state; a stale counter from last match can't leak.
    const cleared = await page.evaluate(() => {
      MAIN.rematch();
      return DEBUG.G.bots.map(b => ({ count: b._killStreakCount, last: b._lastKillTime }));
    });
    assert.ok(cleared.length > 0 && cleared.every(s => s.count === 0 && s.last === -99),
      'Killer streak state survived a match reset');

    assert.deepStrictEqual(errors, []);
    console.log('Killcam intel line passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });