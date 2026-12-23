// #18 scoreboard column sorting: clicking a stat header re-ranks the live
// board by that column (desc, name tie-break), the choice survives reopening
// the board mid-match, and a new match resets it to default standings.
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

    // deploy() requests pointer lock and headless Chrome grants it; a locked
    // document routes every mouse event to the canvas, so release it before any
    // real clicks. Polling: the grant can land a tick after deploy returns.
    const unlock = async () => {
      let clear = 0;
      for (let i = 0; i < 60 && clear < 2; i++) {
        await page.evaluate(() => { if (document.pointerLockElement) document.exitPointerLock(); });
        await page.waitForTimeout(50);
        clear = (await page.evaluate(() => !!document.pointerLockElement)) ? 0 : clear + 1;
      }
    };

    // Deterministic stats with deliberate ties, then open the live board.
    const data = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.G.state = 'paused'; // freeze the sim so bot stats stay put between steps
      const G = DEBUG.G;
      // kills/deaths/assists/dmg chosen so each column has a distinct winner
      // and at least one cross-name tie for the tie-break check. Keys must match
      // the combatant fields renderBoards actually reads.
      const plan = [
        { kills: 9, deaths: 2, assists: 1, dmgDealt: 900 },  // overall K leader
        { kills: 5, deaths: 7, assists: 4, dmgDealt: 400 },
        { kills: 5, deaths: 3, assists: 0, dmgDealt: 200 },  // ties the next on kills
        { kills: 2, deaths: 9, assists: 6, dmgDealt: 700 },
      ];
      G.combatants.forEach((c, i) => {
        Object.assign(c, plan[i % plan.length]);
        c.shotsFired = 10 + i; c.hits = 3 + i; // ACC% all distinct
        c._weaponKills = {};
      });
      UI.buildScoreboard(G.mode, G.combatants, G.scores);
      UI.$('scoreboard').classList.remove('hidden');
      const rows = i => [...document.querySelectorAll(`#sbBoards .sb-team:nth-child(${i + 1}) tbody tr`)]
        .map(tr => tr.querySelector('td:nth-child(2)').childNodes[0].textContent.trim());
      const teams = G.mode.teams;
      const perTeam = {};
      for (const team of teams) {
        perTeam[team] = G.combatants.filter(c => c.team === team).map(c => ({ name: c.name, ...plan[G.combatants.indexOf(c) % plan.length] }));
      }
      return { rowNames: [rows(0), rows(1)], perTeam };
    });
    await unlock(); // deploy() just re-locked; clear it before clicking

    const checkTable = async (idx, col) => {
      await page.click(`#sbBoards .sb-team:nth-child(${idx + 1}) th[data-col="${col}"]`);
      return page.evaluate(i => [...document.querySelectorAll(`#sbBoards .sb-team:nth-child(${i + 1}) tbody tr`)]
        .map(tr => tr.querySelector('td:nth-child(2)').childNodes[0].textContent.trim()), idx);
    };

    // Click K on both tables: expect kills desc with a name tie-break.
    for (let t = 0; t < 2; t++) {
      const got = await checkTable(t, 'k');
      const names = data.rowNames[t]; // order is irrelevant; compare as sets via sort
      assert.deepEqual([...got].sort(), [...names].sort(), 'Sorting changed the row set on table ' + t);
      for (let i = 1; i < got.length; i++) {
        const a = data.perTeam[Object.keys(data.perTeam)[t]].find(e => e.name === got[i - 1]);
        const b = data.perTeam[Object.keys(data.perTeam)[t]].find(e => e.name === got[i]);
        assert.ok(a.kills > b.kills || (a.kills === b.kills && a.name.localeCompare(b.name) <= 0),
          'K sort wrong at row ' + i + ': ' + JSON.stringify(got));
      }
    }

    // Active marker moved to the clicked column.
    const onCols = await page.evaluate(() => [...document.querySelectorAll('#sbBoards .sb-team:nth-child(1) th.on')].map(th => th.dataset.col));
    assert.deepEqual(onCols, ['k'], 'Active sort marker missing/wrong');

    // Click D: re-ranks by deaths desc; the K marker is replaced.
    const dGot = await checkTable(0, 'd');
    const dList = data.perTeam[Object.keys(data.perTeam)[0]];
    for (let i = 1; i < dGot.length; i++) {
      const a = dList.find(e => e.name === dGot[i - 1]);
      const b = dList.find(e => e.name === dGot[i]);
      assert.ok(a.deaths > b.deaths || (a.deaths === b.deaths && a.name.localeCompare(b.name) <= 0), 'D sort wrong: ' + JSON.stringify(dGot));
    }

    // Reopen the board (as Tab would): the choice persists mid-match.
    await page.evaluate(() => UI.buildScoreboard(DEBUG.G.mode, DEBUG.G.combatants, DEBUG.G.scores));
    const persist = await page.evaluate(() => [...document.querySelectorAll('#sbBoards .sb-team:nth-child(1) th.on')].map(th => th.dataset.col));
    assert.deepEqual(persist, ['d'], 'Sort choice did not survive a reopen');

    // A header without data-col (the # column) is inert.
    const before = await page.evaluate(() => [...document.querySelectorAll('#sbBoards .sb-team:nth-child(1) tbody tr')].map(tr => tr.querySelector('td:nth-child(2)').childNodes[0].textContent.trim()));
    await page.click('#sbBoards .sb-team:nth-child(1) th:first-child');
    const after = await page.evaluate(() => [...document.querySelectorAll('#sbBoards .sb-team:nth-child(1) tbody tr')].map(tr => tr.querySelector('td:nth-child(2)').childNodes[0].textContent.trim()));
    assert.deepEqual(after, before, 'Clicking a non-sortable header changed the order');

    // New match resets to default standings: fresh stats, no sort marker.
    const reset = await page.evaluate(() => {
      MAIN.startMatch('freightlock', 'tdm');
      MAIN.deploy();
      DEBUG.G.state = 'paused';
      if (document.pointerLockElement) document.exitPointerLock();
      UI.buildScoreboard(DEBUG.G.mode, DEBUG.G.combatants, DEBUG.G.scores);
      UI.$('scoreboard').classList.remove('hidden');
      return {
        sort: UI._sbSortCol,
        on: [...document.querySelectorAll('#sbBoards th.on')].length,
        names: [...document.querySelectorAll('#sbBoards .sb-team:nth-child(1) tbody tr')]
          .map(tr => tr.querySelector('td:nth-child(2)').childNodes[0].textContent.trim()),
      };
    });
    assert.strictEqual(reset.sort, null, 'Sort choice survived a new match');
    assert.strictEqual(reset.on, 0, 'A sort marker rendered after the reset');

    assert.deepStrictEqual(errors, []);
    console.log('Scoreboard sorting passed.');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });