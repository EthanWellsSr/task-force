// #47 end-screen personal-best chips: a recap cell only carries BEST when the
// committed match strictly beat an ESTABLISHED (>0) record — MatchStats direct
// kills / headshots drive both the profile bests and the chip, so streak kills
// never leak into the comparison. The check drives the REAL Profile.commitMatch
// path (seeded localStorage + re-armed deltas), then renders showEnd from each
// returned commit: first-match silence, seeded-record suppression, a single
// kill-only beat, a double beat, a below-record follow-up, and a null-commit
// regression render.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

// DOM facts about the recap grid after a scripted showEnd.
const END_FACTS = `
  const cellFor = label => Array.from(document.querySelectorAll('#endStats div'))
    .find(d => d.querySelector('dt').textContent === label);
  const chipIn = cell => cell ? cell.querySelector('dd .bestchip') : null;
  const kc = cellFor('Kills'), hc = cellFor('Headshots');
  const chip = kc ? kc.querySelector('.bestchip') : null;
  const chipStyle = el => { if (!el) return null; const s = getComputedStyle(el);
    return { color: s.color, animationName: s.animationName }; };
  return {
    totalChips: document.querySelectorAll('#endStats .bestchip').length,
    killsChip: kc ? (kc.querySelector('.bestchip') || {}).textContent || null : null,
    headshotsChip: hc ? !!hc.querySelector('.bestchip') : null,
    killsDdText: kc ? kc.querySelector('dd').textContent.trim() : null,
    chipStyle: chipStyle(chip),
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

    // Bootstrap one paused TDM match; the commit/delta work below is pure
    // Profile state, and showEnd reuses this match's combatants/scores.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      DEBUG.G.state = 'paused';
    });

    // Phase 0 — a brand-new profile establishing its first record stays quiet:
    // bests start at 0, so "beats your best" has nothing to compare against.
    const p0 = await page.evaluate(() => {
      Profile.reset();
      const d = Profile.load();
      if (!(d.bests && d.bests.kills === 0 && d.bests.headshots === 0))
        return { ok: false, why: 'fresh profile has no zeroed bests' };
      Profile.onMatchStart();
      Profile.MatchStats.kills = 7; Profile.MatchStats.headshots = 3;
      const me = DEBUG.G.combatants.find(x => x.isPlayer);
      me.kills = Profile.MatchStats.kills; me.deaths = 0;
      const c = Profile.commitMatch('draw');
      if (!c) return { ok: false, why: 'first commit returned null' };
      return { ok: true, beats: c.bestBeats, bests: Profile.load().bests };
    });
    assert.ok(p0.ok, p0.why || '');
    assert.deepStrictEqual(p0.beats, { kills: false, headshots: false }, 'first match flagged a beat');
    assert.deepStrictEqual(p0.bests, { kills: 7, headshots: 3 }, 'first match did not record its maxima');

    // Phase 1 — seeded higher records suppress the chips, and the commit leaves
    // the stored bests untouched.
    const p1 = await page.evaluate(src => {
      let p = Profile.load();
      p.bests = { kills: 9, headshots: 4 };
      Profile.save(p);
      Profile.onMatchStart();
      Profile.MatchStats.kills = 5; Profile.MatchStats.headshots = 2;
      const me = DEBUG.G.combatants.find(x => x.isPlayer);
      me.kills = Profile.MatchStats.kills; me.deaths = 0;
      const c = Profile.commitMatch('draw');
      if (!c) return { ok: false, why: 'suppressed commit returned null' };
      UI.showEnd(DEBUG.G.mode, true, DEBUG.G.scores, DEBUG.G.combatants, c, false);
      return Object.assign({ ok: true, beats: c.bestBeats, bests: Profile.load().bests }, new Function(src)());
    }, END_FACTS);
    assert.ok(p1.ok, p1.why || '');
    assert.deepStrictEqual(p1.beats, { kills: false, headshots: false }, 'seeded records did not suppress chips');
    assert.deepStrictEqual(p1.bests, { kills: 9, headshots: 4 }, 'below-record commit overwrote bests');
    assert.strictEqual(p1.totalChips, 0, 'chips rendered despite suppressed beats');

    // Phase 2 — killing past the seeded record (12 > 9) earns exactly one chip,
    // on Kills only; headshots fall short of 4. Style + no-animation verified.
    const p2 = await page.evaluate(src => {
      Profile.onMatchStart();
      Profile.MatchStats.kills = 12; Profile.MatchStats.headshots = 3;
      const me = DEBUG.G.combatants.find(x => x.isPlayer);
      me.kills = Profile.MatchStats.kills; me.deaths = 0;
      const c = Profile.commitMatch('win');
      if (!c) return { ok: false, why: 'beat commit returned null' };
      UI.showEnd(DEBUG.G.mode, true, DEBUG.G.scores, DEBUG.G.combatants, c, false);
      return Object.assign({ ok: true, beats: c.bestBeats, bests: Profile.load().bests }, new Function(src)());
    }, END_FACTS);
    assert.ok(p2.ok, p2.why || '');
    assert.deepStrictEqual(p2.beats, { kills: true, headshots: false }, 'wrong beat flags on a single-count beat');
    assert.deepStrictEqual(p2.bests, { kills: 12, headshots: 4 }, 'bests did not take the new maximum');
    assert.strictEqual(p2.totalChips, 1, 'expected exactly one chip, got ' + p2.totalChips);
    assert.strictEqual(p2.killsChip, 'BEST', 'kills cell carries no BEST chip');
    assert.strictEqual(p2.headshotsChip, false, 'headshots chip leaked onto a losing count');
    assert.ok(/^12/.test(p2.killsDdText), 'kills dd lost its value: ' + p2.killsDdText);
    assert.strictEqual(p2.chipStyle.color, 'rgb(255, 188, 80)', 'chip is not the amber token');
    assert.strictEqual(p2.chipStyle.animationName, 'none', 'chip animates under reduced motion rules');

    // Phase 3 — a bigger double beat (kills AND headshots) chips both cells.
    const p3 = await page.evaluate(src => {
      Profile.onMatchStart();
      Profile.MatchStats.kills = 15; Profile.MatchStats.headshots = 6;
      const me = DEBUG.G.combatants.find(x => x.isPlayer);
      me.kills = Profile.MatchStats.kills; me.deaths = 0;
      const c = Profile.commitMatch('loss');
      if (!c) return { ok: false, why: 'double-beat commit returned null' };
      UI.showEnd(DEBUG.G.mode, false, DEBUG.G.scores, DEBUG.G.combatants, c, false);
      return Object.assign({ ok: true, beats: c.bestBeats, bests: Profile.load().bests }, new Function(src)());
    }, END_FACTS);
    assert.ok(p3.ok, p3.why || '');
    assert.deepStrictEqual(p3.beats, { kills: true, headshots: true }, 'double beat misflagged');
    assert.deepStrictEqual(p3.bests, { kills: 15, headshots: 6 }, 'double beat did not store maxima');
    assert.strictEqual(p3.totalChips, 2, 'expected two chips, got ' + p3.totalChips);
    assert.ok(p3.headshotsChip, 'headshots cell lost its chip on a double beat');

    // Phase 4 — the very next match lands below both records: clean recap.
    const p4 = await page.evaluate(src => {
      Profile.onMatchStart();
      Profile.MatchStats.kills = 2; Profile.MatchStats.headshots = 0;
      const me = DEBUG.G.combatants.find(x => x.isPlayer);
      me.kills = Profile.MatchStats.kills; me.deaths = 0;
      const c = Profile.commitMatch('draw');
      if (!c) return { ok: false, why: 'follow-up commit returned null' };
      UI.showEnd(DEBUG.G.mode, true, DEBUG.G.scores, DEBUG.G.combatants, c, false);
      return Object.assign({ ok: true, beats: c.bestBeats }, new Function(src)());
    }, END_FACTS);
    assert.ok(p4.ok, p4.why || '');
    assert.deepStrictEqual(p4.beats, { kills: false, headshots: false }, 'below-record follow-up flagged a beat');
    assert.strictEqual(p4.totalChips, 0, 'chips lingered on a clean follow-up recap');

    // Phase 5 — normalize hygiene: junk bests coerce to zero, never throw; and
    // a null commit (quit-style renders) still paints a chip-free grid.
    const p5 = await page.evaluate(src => {
      const n = Profile.normalize({ bests: { kills: 'x', headshots: -3, junk: 1 } });
      UI.showEnd(DEBUG.G.mode, null, DEBUG.G.scores, DEBUG.G.combatants, null, false);
      return Object.assign({ normBests: n.bests }, new Function(src)());
    }, END_FACTS);
    assert.deepStrictEqual(p5.normBests, { kills: 0, headshots: 0 }, 'normalize did not coerce junk bests');
    assert.strictEqual(p5.totalChips, 0, 'null-commit render produced chips');

    assert.deepStrictEqual(errors, [], 'console errors: ' + errors.join(' | '));
    console.log('[personalbest] all assertions passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });