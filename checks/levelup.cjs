// #48 end-screen level-up callout: a committed match that lifts career level
// pins "LEVEL UP — LVL n → m" beside the result, one-shot pulse included; the
// text cue survives reduced motion with the pulse stripped. Every phase drives
// the REAL Profile.commitMatch with seeded career XP so the crossing math is
// production math: single jump, flat below threshold, multi-level jump, RM
// suppression, and a null-commit render that must not leak a stale callout.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

// DOM facts about the end header after a scripted showEnd.
const HEADER_FACTS = `
  const lu = document.getElementById('endLevelUp');
  const s = getComputedStyle(lu);
  const xpLvl = document.querySelector('#endXp .xp-level');
  return {
    hidden: lu.classList.contains('hidden'),
    text: lu.textContent,
    hasPulse: lu.classList.contains('pulse'),
    animationName: s.animationName,
    color: s.color,
    xpLevelText: xpLvl ? xpLvl.textContent : null,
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

    // Bootstrap one paused TDM match for the showEnd renders.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      DEBUG.G.state = 'paused';
    });

    // Phase 1 — 950 XP + a win (350) crosses L2 exactly once: the callout names
    // both levels, carries the pulse (reduced motion off), and the XP recap's
    // own level line agrees on the new rank.
    const p1 = await page.evaluate(([src]) => {
      const p = Profile.load(); p.xp = 950; Profile.save(p);
      Profile.onMatchStart();
      const c = Profile.commitMatch('win');
      if (!c) return { ok: false, why: 'commit returned null' };
      UI.showEnd(DEBUG.G.mode, true, DEBUG.G.scores, DEBUG.G.combatants, c, false);
      return Object.assign({ ok: true, oldLevel: c.oldLevel, newLevel: c.newLevel }, new Function(src)());
    }, [HEADER_FACTS]);
    assert.ok(p1.ok, p1.why || '');
    assert.strictEqual(p1.oldLevel, 1, 'seeded XP did not sit at L1');
    assert.strictEqual(p1.newLevel, 2, 'win from 950 did not cross into L2');
    assert.strictEqual(p1.hidden, false, 'level-up callout is hidden after a level-up');
    assert.strictEqual(p1.text, 'LEVEL UP — LVL 1 → LVL 2', 'wrong callout text: ' + p1.text);
    assert.strictEqual(p1.hasPulse, true, 'pulse class missing with reduced motion off');
    assert.strictEqual(p1.animationName, 'lvlUpPulse', 'pulse animation not applied');
    assert.ok(/LVL 1 → LVL 2/.test(p1.xpLevelText), 'XP recap level line disagrees: ' + p1.xpLevelText);

    // Phase 2 — flat match well below the next threshold stays silent.
    const p2 = await page.evaluate(([src]) => {
      const p = Profile.load(); p.xp = 100; Profile.save(p);
      Profile.onMatchStart();
      const c = Profile.commitMatch('draw'); // +100 complete only
      if (!c) return { ok: false, why: 'commit returned null' };
      UI.showEnd(DEBUG.G.mode, null, DEBUG.G.scores, DEBUG.G.combatants, c, false);
      return Object.assign({ ok: true, leveled: c.leveledUp }, new Function(src)());
    }, [HEADER_FACTS]);
    assert.ok(p2.ok, p2.why || '');
    assert.strictEqual(p2.leveled, false, 'small draw unexpectedly leveled');
    assert.strictEqual(p2.hidden, true, 'callout leaked onto a flat match');
    assert.strictEqual(p2.text, '', 'stale text left behind on a hidden callout');

    // Phase 3 — multi-level jump: two nukes + a win (+2350) from 2200 XP
    // (L2 band) lands at 4550, past the L4 threshold — one commit, two ranks.
    const p3 = await page.evaluate(([src]) => {
      const p = Profile.load(); p.xp = 2200; Profile.save(p);
      Profile.onMatchStart();
      Profile.MatchXP.onNukeCalled(); Profile.MatchXP.onNukeCalled();
      const c = Profile.commitMatch('win');
      if (!c) return { ok: false, why: 'commit returned null' };
      UI.showEnd(DEBUG.G.mode, true, DEBUG.G.scores, DEBUG.G.combatants, c, false);
      return Object.assign({ ok: true, oldLevel: c.oldLevel, newLevel: c.newLevel }, new Function(src)());
    }, [HEADER_FACTS]);
    assert.ok(p3.ok, p3.why || '');
    assert.strictEqual(p3.oldLevel, 2, 'multi-level seed did not sit in the L2 band');
    assert.strictEqual(p3.newLevel, 4, 'double-nuke win did not jump to L4');
    assert.ok(p3.newLevel - p3.oldLevel >= 2, 'expected a multi-level jump');
    assert.strictEqual(p3.text, 'LEVEL UP — LVL ' + p3.oldLevel + ' → LVL ' + p3.newLevel, 'wrong multi-level text: ' + p3.text);

    // Phase 4 — reduced motion keeps the text but drops the pulse entirely.
    const p4 = await page.evaluate(([src]) => {
      UI.settings.reducedMotion = true;
      const p = Profile.load(); p.xp = 950; Profile.save(p);
      Profile.onMatchStart();
      const c = Profile.commitMatch('win');
      if (!c) return { ok: false, why: 'commit returned null' };
      UI.showEnd(DEBUG.G.mode, true, DEBUG.G.scores, DEBUG.G.combatants, c, false);
      const facts = Object.assign({ ok: true }, new Function(src)());
      UI.settings.reducedMotion = false;
      return facts;
    }, [HEADER_FACTS]);
    assert.ok(p4.ok, p4.why || '');
    assert.strictEqual(p4.hidden, false, 'reduced motion swallowed the callout text');
    assert.strictEqual(p4.text, 'LEVEL UP — LVL 1 → LVL 2', 'RM callout text wrong: ' + p4.text);
    assert.strictEqual(p4.hasPulse, false, 'pulse class added under reduced motion');
    assert.strictEqual(p4.animationName, 'none', 'animation ran under reduced motion');

    // Phase 5 — a null-commit render (double-fire / quit-style) must not keep
    // the previous match's callout on screen.
    const p5 = await page.evaluate(([src]) => {
      UI.showEnd(DEBUG.G.mode, true, DEBUG.G.scores, DEBUG.G.combatants, null, false);
      return new Function(src)();
    }, [HEADER_FACTS]);
    assert.strictEqual(p5.hidden, true, 'null-commit render leaked a callout');

    assert.deepStrictEqual(errors, [], 'console errors: ' + errors.join(' | '));
    console.log('[levelup] all assertions passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });