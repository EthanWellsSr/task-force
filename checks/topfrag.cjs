// #23 top fragger callout: the match recap badges the fighter with the most kills
// (K/D tie-break) and names them under the result line — even when the standings
// rank a different fighter on top, which Gun Game's tier scores make easy to stage.
// Two full startMatch cycles prove the pick re-makes itself across matches. The
// showEnd calls mirror matchflow's own arguments; the sim stays paused throughout.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

// Same-tick DOM facts about the end screen after a scripted showEnd.
const END_FACTS = `
  const rowFor = name => Array.from(document.querySelectorAll('#endBoards tbody tr'))
    .find(tr => tr.children[1].textContent.startsWith(name));
  const badged = n => { const tr = rowFor(n); return !!tr && !!tr.querySelector('b.mvp'); };
  return {
    topFragHidden: document.getElementById('endTopFrag').classList.contains('hidden'),
    topFragText: document.getElementById('endTopFrag').textContent,
    result: document.getElementById('endResult').textContent,
  };
`;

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

    // Phase 1 — free-for-all. Bot A carries the highest FFA score but only four
    // kills, so standings order would badge A; the frag rule must instead pick C,
    // who ties B on kills and wins the K/D tie-break.
    const p1 = await page.evaluate(src => {
      UI.settings.teamSize = 4; // stable roster size for both phases
      MAIN.startMatch('freightlock', 'ffa');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      DEBUG.G.state = 'paused';
      const cs = DEBUG.G.combatants;
      const me = cs.find(c => c.isPlayer);
      const [a, b, c] = cs.filter(x => !x.isPlayer).slice(0, 3);
      DEBUG.G.scores[a.team] = 99; // standings trap: ranked order puts A on top
      a.kills = 4; a.deaths = 0;
      b.kills = 5; b.deaths = 2;   // tied with C on kills, worse K/D
      c.kills = 5; c.deaths = 1;   // the top fragger
      me.kills = 2; me.deaths = 0;
      UI.showEnd(DEBUG.G.mode, null, DEBUG.G.scores, cs, null, false);
      return Object.assign({ a: a.name, b: b.name, c: c.name, me: me.name }, new Function(src)());
    }, END_FACTS);
    assert.strictEqual(new Set([p1.a, p1.b, p1.c, p1.me]).size, 4, 'bot names collided');
    assert.strictEqual(p1.result, 'DRAW', 'phase 1 did not render a fresh end screen');
    assert.strictEqual(p1.topFragHidden, false, 'top frag callout is hidden');
    assert.strictEqual(p1.topFragText, 'TOP FRAG — ' + p1.c, 'wrong fighter called out: ' + p1.topFragText);

    const badges1 = await page.evaluate(([a, b, c, me]) => {
      const rowFor = name => Array.from(document.querySelectorAll('#endBoards tbody tr'))
        .find(tr => tr.children[1].textContent.startsWith(name));
      const badged = n => { const tr = rowFor(n); return !!tr && !!tr.querySelector('b.mvp'); };
      return { a: badged(a), b: badged(b), c: badged(c), me: badged(me) };
    }, [p1.a, p1.b, p1.c, p1.me]);
    assert.ok(badges1.c, 'the frag winner carries no badge');
    assert.ok(!badges1.a, 'standings leader was badged instead of the fragger');
    assert.ok(!badges1.b && !badges1.me, 'badge leaked onto a non-frag row');

    // Phase 2 — Gun Game rematch on another map. The player tops the ladder score
    // (the ranked-order pick) but a bot has the kill count: the callout must move
    // to that bot and leave the standings leader unbadged.
    const p2 = await page.evaluate(src => {
      MAIN.startMatch('derrickdunes', 'gungame');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      DEBUG.G.state = 'paused';
      const cs = DEBUG.G.combatants;
      const me = cs.find(c => c.isPlayer);
      const [king, runner] = cs.filter(x => !x.isPlayer).slice(0, 2);
      DEBUG.G.scores[me.team] = 9; // ladder leader: the standings-order trap here
      me.kills = 3; me.deaths = 1;
      king.kills = 7; king.deaths = 4;
      runner.kills = 6; runner.deaths = 0;
      UI.showEnd(DEBUG.G.mode, true, DEBUG.G.scores, cs, null, false);
      return Object.assign({ me: me.name, king: king.name, runner: runner.name }, new Function(src)());
    }, END_FACTS);
    assert.strictEqual(new Set([p2.me, p2.king, p2.runner]).size, 3, 'bot names collided');
    assert.strictEqual(p2.result, 'VICTORY', 'phase 2 end screen did not re-render');
    assert.strictEqual(p2.topFragText, 'TOP FRAG — ' + p2.king, 'rematch callout did not re-pick: ' + p2.topFragText);

    const badges2 = await page.evaluate(([me, king, runner]) => {
      const rowFor = name => Array.from(document.querySelectorAll('#endBoards tbody tr'))
        .find(tr => tr.children[1].textContent.startsWith(name));
      const badged = n => { const tr = rowFor(n); return !!tr && !!tr.querySelector('b.mvp'); };
      return { me: badged(me), king: badged(king), runner: badged(runner) };
    }, [p2.me, p2.king, p2.runner]);
    assert.ok(badges2.king, 'the gun game frag king carries no badge');
    assert.ok(!badges2.me, 'ladder leader was badged instead of the fragger');
    assert.ok(!badges2.runner, 'runner-up with fewer kills was badged');

    // A match where nobody scored must drop both the line and any badge entirely.
    const p3 = await page.evaluate(src => {
      for (const c of DEBUG.G.combatants) { c.kills = 0; c.deaths = 0; }
      UI.showEnd(DEBUG.G.mode, true, DEBUG.G.scores, DEBUG.G.combatants, null, false);
      return Object.assign({ anyBadge: !!document.querySelector('#endBoards b.mvp') }, new Function(src)());
    }, END_FACTS);
    assert.strictEqual(p3.topFragHidden, true, 'zero-kill match still shows a callout');
    assert.ok(!p3.anyBadge, 'zero-kill match still badges somebody');

    assert.deepStrictEqual(errors, []);
    console.log('Top fragger callout passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });