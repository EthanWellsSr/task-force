// #43 attachment unlock progress chip: locked picker rows used to show a bare
// "LVL n" with no sense of distance. The lock chip now carries a slim amber fill
// measuring how far the weapon's own XP (Profile.weaponSpecificXp) has traveled
// between its current level's threshold and the unlock level's. Driven without a
// match: seed the profile, re-sanitize classes, render the editor, and read the
// rows back across four phases — (a) seeded mid-level reads exact, distinct fills
// per distance (one level vs several) and an unlocked reddot stays clean;
// (b) every locked row in the primary list matches the profile-state formula and
// no unlocked row grows a chip; (c) applying more weapon XP updates the chips —
// the foregrip row unlocks away entirely while the next tier's fill moves;
// (d) reduced motion keeps the bar (static info) and perk rows never grow one.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright-core');

// The default class-0 primary is the f2000 (rank-1 Assault Rifle, unlocked on a
// fresh profile). 1500 XP sits at level 2 — halfway through the step toward its
// LVL 3 threshold (2500) — so foregrip and laser sit at visibly different fills.
const SETUP = `
  const p = Profile.load();
  p.weaponSpecificXp.f2000 = 1500;
  Profile.save(p);
  UI.loadClasses();
  UI.editIdx = 0;
  UI.renderClassEditor();
  return { primary: UI.classes[0].primary, level: Profile.levelFromTotalXp(Profile.weaponSpecificXpOf('f2000')) };
`;

// Phase (a) — the seeded fills read exactly and distinctly. Expected numbers come
// from the raw XP math written out longhand here, not from the app's own helper.
const PHASE_DISTANCES = `
  const rows = [...document.querySelectorAll('#primaryAttach button.pick')].map(r => ({
    name: r.querySelector('strong').textContent,
    locked: r.classList.contains('locked'),
    lockText: (r.querySelector('.pick-lock') || { textContent: '' }).textContent.trim(),
    fill: r.querySelector('.pick-lockbar i') ? parseFloat(r.querySelector('.pick-lockbar i').style.width) : null,
  }));
  const row = n => rows.find(x => x.name === n);
  return { foregrip: row('FOREGRIP'), laser: row('LASER SIGHT'), reddot: row('RED DOT SIGHT') };
`;

// Phase (b) — every row matches the profile-state contract: locked means 'LVL n'
// plus a fill equal to (total - th(level)) / (th(unlock) - th(level)); unlocked
// means no lock chip and no bar at all.
const PHASE_SCAN = `
  const violations = [];
  let lockedSeen = 0, unlockedSeen = 0;
  for (const r of document.querySelectorAll('#primaryAttach button.pick')) {
    const name = r.querySelector('strong').textContent;
    const att = Object.values(ATTACHMENTS).find(a => a.name === name);
    if (!att) continue; // list heads and reticle rows are not attachment picks
    const key = UI.classes[UI.editIdx].primary;
    if (isAttachmentUnlocked(att, key)) {
      unlockedSeen++;
      if (r.classList.contains('locked') || r.querySelector('.pick-lock') || r.querySelector('.pick-lockbar'))
        violations.push(name + ': unlocked row grew a lock chip');
      continue;
    }
    lockedSeen++;
    const total = Profile.weaponSpecificXpOf(key);
    const from = Profile.xpThreshold(Profile.levelFromTotalXp(total));
    const to = Profile.xpThreshold(unlockLevelOf(att));
    const exp = Number((((total - from) / (to - from)) * 100).toFixed(1));
    const chip = r.querySelector('.pick-lock');
    const fillEl = r.querySelector('.pick-lockbar i');
    if (!chip || chip.textContent.trim() !== 'LVL ' + unlockLevelOf(att)) violations.push(name + ': lock text wrong');
    if (!fillEl) { violations.push(name + ': locked row lost its fill bar'); continue; }
    if (Math.abs(parseFloat(fillEl.style.width) - exp) > 0.001)
      violations.push(name + ': fill "' + fillEl.style.width + '" != expected ' + exp);
  }
  return { violations, lockedSeen, unlockedSeen };
`;

// Phase (c) — applying weapon XP updates the chips: 2700 XP is level 3, so the
// foregrip row unlocks away while the LVL 4 laser's fill moves to exactly 10.0%.
const PHASE_APPLY_XP = `
  const p = Profile.load();
  p.weaponSpecificXp.f2000 = 2700;
  Profile.save(p);
  UI.renderClassEditor();
  const rows = [...document.querySelectorAll('#primaryAttach button.pick')].map(r => ({
    name: r.querySelector('strong').textContent,
    locked: r.classList.contains('locked'),
    fill: r.querySelector('.pick-lockbar i') ? parseFloat(r.querySelector('.pick-lockbar i').style.width) : null,
  }));
  const row = n => rows.find(x => x.name === n);
  return { foregrip: row('FOREGRIP'), laser: row('LASER SIGHT'), holo: row('HOLOGRAPHIC SIGHT') };
`;

// Phase (d) — the bar is static info: reduced motion keeps it, and perk rows never
// grow one.
const PHASE_RM_SCOPE = `
  UI.settings.reducedMotion = true;
  UI.renderClassEditor();
  const laser = [...document.querySelectorAll('#primaryAttach button.pick')]
    .find(r => r.querySelector('strong').textContent === 'LASER SIGHT');
  const out = {
    fill: laser ? (laser.querySelector('.pick-lockbar i') ? parseFloat(laser.querySelector('.pick-lockbar i').style.width) : null) : null,
    hasBar: !!(laser && laser.querySelector('.pick-lock.has-bar')),
    perkBars: document.querySelectorAll('#perk1List .pick-lockbar, #perk2List .pick-lockbar, #perk3List .pick-lockbar').length,
  };
  UI.settings.reducedMotion = false;
  return out;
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

    const EV = body => page.evaluate(new Function('return (async () => {' + body + '})()'));

    // Setup — the seeded profile sanitizes to the f2000 at level 2.
    const s = await EV(SETUP);
    assert.strictEqual(s.primary, 'f2000', 'class 0 primary sanitized to "' + s.primary + '" instead of f2000');
    assert.strictEqual(s.level, 2, 'seeded XP read as level ' + s.level + ', expected 2');

    // Phase (a) — distinct distances read exactly; the unlocked reddot stays clean.
    const a = await EV(PHASE_DISTANCES);
    assert.ok(a.foregrip.locked && a.foregrip.lockText === 'LVL 3', 'foregrip chip reads "' + a.foregrip.lockText + '"');
    assert.strictEqual(a.foregrip.fill, Number(((500 / 1500) * 100).toFixed(1)), 'foregrip fill reads ' + a.foregrip.fill + ', expected the halfway-to-L3 value');
    assert.ok(a.laser.locked && a.laser.lockText === 'LVL 4', 'laser chip reads "' + a.laser.lockText + '"');
    assert.strictEqual(a.laser.fill, Number(((500 / 3500) * 100).toFixed(1)), 'laser fill reads ' + a.laser.fill + ', expected the LVL-4 distance value');
    assert.ok(a.laser.fill < a.foregrip.fill, 'a farther unlock did not read shorter than a nearer one');
    assert.ok(!a.reddot.locked && a.reddot.fill === null, 'the unlocked reddot grew a lock chip or bar');

    // Phase (b) — the whole list matches profile state, row for row.
    const b = await EV(PHASE_SCAN);
    assert.ok(b.lockedSeen >= 8 && b.unlockedSeen >= 1, 'scan found only ' + b.lockedSeen + ' locked / ' + b.unlockedSeen + ' unlocked rows');
    assert.deepStrictEqual(b.violations, [], 'lock chips disagree with profile state: ' + b.violations.join('; '));

    // Phase (c) — applied XP moves the chips: foregrip unlocks, laser tracks 10%.
    const c = await EV(PHASE_APPLY_XP);
    assert.ok(!c.foregrip.locked && c.foregrip.fill === null, 'the foregrip row stayed locked after crossing LVL 3');
    assert.ok(c.laser.locked, 'laser lost its lock state at level 3');
    assert.strictEqual(c.laser.fill, Number(((200 / 2000) * 100).toFixed(1)), 'laser fill reads ' + c.laser.fill + ', expected 10.0% into the LVL-4 step');
    assert.strictEqual(c.holo.fill, Number(((200 / 11000) * 100).toFixed(1)), 'holo fill reads ' + c.holo.fill + ', expected the far-L7 value');

    // Phase (d) — static info survives reduced motion; perk rows stay clean.
    const d = await EV(PHASE_RM_SCOPE);
    assert.ok(d.hasBar && d.fill === 10, 'reduced motion dropped the laser fill bar (fill=' + d.fill + ')');
    assert.strictEqual(d.perkBars, 0, 'perk rows grew progress bars (' + d.perkBars + ')');

    assert.deepStrictEqual(errors, []);
    console.log('Attachment unlock progress chip passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });
