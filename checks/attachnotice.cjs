// #49 mid-match attachment unlock notice: a player kill that steps the gun's
// running XP past a weapon-track reward threshold earns exactly one amber feed
// line naming the part — below-threshold scoring stays quiet, a second kill on
// an already-crossed row never repeats, camo rows announce too, bot kills stay
// completely inert (no XP bank, no notice), and a fresh match re-arms the
// once-per-row guarantee. Every phase drives the real registerKill path with a
// seeded profile baseline; Profile.onMatchStart() keeps each phase's live XP
// delta independent.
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
    const url = pathToFileURL(path.resolve(__dirname,'../index.html')).href;
    await page.goto(url);

    // Bootstrap one paused TDM match and wrap the reward feed so every line is
    // observable. The pass-through keeps the real DOM rendering intact.
    await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      DEBUG.G.state = 'paused';
      window._rfLines = [];
      const orig = UI.rewardFeed.bind(UI);
      UI.rewardFeed = (text, tone) => { window._rfLines.push({ text, tone: tone || '' }); return orig(text, tone); };
    });

    // Shared helpers live in the page so each phase can seed + kill cheaply.
    await page.evaluate(() => {
      window.__seedWeaponXp = (key, xp) => {
        const p = Profile.load();
        p.weaponSpecificXp[key] = xp;
        Profile.save(p);
      };
      window.__unlocks = () => window._rfLines.filter(l => /UNLOCKED/.test(l.text));
    });

    // Phase 1 — below threshold: 2300 XP + a kill lands at 2400, still inside
    // the L2 band. The XP banks but no notice fires.
    const p1 = await page.evaluate(() => {
      window._rfLines.length = 0;
      Profile.onMatchStart();
      window.__seedWeaponXp('f2000', 2300);
      const bot = DEBUG.G.combatants.find(c => !c.isPlayer && c.team !== player.team);
      registerKill(player, bot, 'FN F2000', false);
      return { unlocks: window.__unlocks(), delta: Profile.MatchWeaponXP.byWeapon.f2000 || 0 };
    });
    assert.deepStrictEqual(p1.unlocks, [], 'below-threshold kill fired an unlock notice');
    assert.strictEqual(p1.delta, 100, 'kill XP did not bank into MatchWeaponXP');

    // Phase 2 — crossing L3 (2500) earns exactly one FOREGRIP line; the very
    // next kill on the same gun re-detects the crossed row and must stay put.
    const p2 = await page.evaluate(() => {
      window._rfLines.length = 0;
      Profile.onMatchStart();
      window.__seedWeaponXp('f2000', 2400);
      const bot = DEBUG.G.combatants.find(c => !c.isPlayer && c.team !== player.team);
      registerKill(player, bot, 'FN F2000', false);
      const afterFirst = window.__unlocks();
      registerKill(player, bot, 'FN F2000', false); // +100 more, still L3
      return { afterFirst, total: window.__unlocks() };
    });
    assert.deepStrictEqual(p2.afterFirst, [{ text: 'FOREGRIP UNLOCKED — FN F2000', tone: 'earn' }],
      'crossing notice wrong: ' + JSON.stringify(p2.afterFirst));
    assert.strictEqual(p2.total.length, 1, 'second kill re-announced the crossed row');

    // Phase 3 — camo rows announce through the same path: 6950 + a kill lands
    // at 7050, past L5's DESERT CAMO.
    const p3 = await page.evaluate(() => {
      window._rfLines.length = 0;
      Profile.onMatchStart();
      window.__seedWeaponXp('f2000', 6950);
      const bot = DEBUG.G.combatants.find(c => !c.isPlayer && c.team !== player.team);
      registerKill(player, bot, 'FN F2000', false);
      return window.__unlocks();
    });
    assert.deepStrictEqual(p3, [{ text: 'DESERT CAMO UNLOCKED — FN F2000', tone: 'earn' }],
      'camo crossing notice wrong: ' + JSON.stringify(p3));

    // Phase 4 — bot kills are inert on every axis: registerKill banks no
    // weapon XP for non-players at all, and the notice gate (a second layer
    // behind that) keeps the feed silent regardless.
    const p4 = await page.evaluate(() => {
      window._rfLines.length = 0;
      Profile.onMatchStart();
      window.__seedWeaponXp('m4a1', 2300);
      const enemy = DEBUG.G.combatants.find(c => !c.isPlayer && c.team !== player.team);
      const ally = DEBUG.G.combatants.find(c => !c.isPlayer && c.team === player.team);
      registerKill(enemy, ally, 'M4A1', false);
      registerKill(enemy, ally, 'M4A1', false); // would have crossed L3 for a player bank
      return { unlocks: window.__unlocks(), delta: Profile.MatchWeaponXP.byWeapon.m4a1 || 0 };
    });
    assert.deepStrictEqual(p4.unlocks, [], 'bot kill fired an unlock notice');
    assert.strictEqual(p4.delta, 0, 'bot kills unexpectedly banked weapon XP');

    // Phase 5 — a fresh match re-arms the seen set: the same crossing that
    // already fired in phase 2 announces again exactly once.
    const p5 = await page.evaluate(() => {
      window.__seedWeaponXp('f2000', 2400);
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.player.spawnProtectT = 1e9;
      DEBUG.G.state = 'paused';
      Profile.onMatchStart(); // belt-and-suspenders: fresh deltas + re-armed commit
      window._rfLines.length = 0;
      const bot = DEBUG.G.combatants.find(c => !c.isPlayer && c.team !== player.team);
      registerKill(player, bot, 'FN F2000', false);
      return window.__unlocks();
    });
    assert.deepStrictEqual(p5, [{ text: 'FOREGRIP UNLOCKED — FN F2000', tone: 'earn' }],
      'rematch did not re-arm the unlock notice: ' + JSON.stringify(p5));

    assert.deepStrictEqual(errors, [], 'console errors: ' + errors.join(' | '));
    console.log('[attachnotice] all assertions passed');
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err); process.exit(1); });