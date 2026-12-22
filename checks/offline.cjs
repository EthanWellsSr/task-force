// Run with Node and Playwright. No web server is required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright');

// Static audit: nothing in our own source may reference a remote URL — the
// game must launch from file:// with zero network. Vendored three.min.js is
// exempt (its XHTML namespace strings are identifiers, not fetches).
function assertNoExternalRefs(root) {
  const files = ['index.html', 'css/style.css'].concat(
    fs.readdirSync(path.join(root, 'js')).filter(f => f !== 'three.min.js').map(f => 'js/' + f));
  for (const rel of files) {
    const hit = /https?:\/\/[^\s'"<>)]+/.exec(fs.readFileSync(path.join(root, rel), 'utf8'));
    assert.ok(!hit, rel + ' references a remote URL: ' + (hit && hit[0]));
  }
}

async function checkFileLaunch(browser, root) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // every http(s) request is a regression — the whole point of file:// play
  const remoteRequests = [];
  page.on('request', request => { if (/^https?:/.test(request.url())) remoteRequests.push(request.url()); });
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
  const cards = page.locator('.map-card');
  assert.strictEqual(await cards.count(), 6);
  const previews = await page.locator('.map-art').evaluateAll(elements => Promise.all(
    elements.map(async element => {
      const url = getComputedStyle(element).backgroundImage.match(/url\("(.+?)"\)/)[1];
      const image = new Image();
      image.src = url;
      await image.decode();
      return url;
    })
  ));
  assert.strictEqual(new Set(previews).size, 6);
  await page.click('#btnSettings');
  await page.selectOption('#setTimeLimit', '300');
  await page.click('[aria-controls="bindOptions"]');
  await page.locator('.keybind-btn').first().click();
  await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('#settingsScreen'));
  await page.keyboard.press('Escape');
  assert.match(await page.innerText('#matchRules'), /5 min/i);
  await page.click('#btnClasses');
  await page.click('[aria-controls="gearKit"]');
  assert.ok(await page.isVisible('#streakList'));
  await page.keyboard.press('Escape');
  await page.click('label:has(input[value="gungame"])');
  await cards.first().click();
  assert.strictEqual(await page.locator('.ladder [aria-current]').count(), 1);
  assert.strictEqual(await page.locator('.spawn-class').count(), 0);
  await page.keyboard.press('Escape');
  await page.click('label:has(input[value="tdm"])');
  await page.setViewportSize({ width: 390, height: 844 });
  await cards.last().click();
  await page.locator('.spawn-class').nth(1).click();
  assert.ok(await page.isVisible('#spawnClasses dd'));
  assert.ok(await page.evaluate(() => {
    const screen = document.getElementById('spawnScreen');
    return screen.scrollWidth <= screen.clientWidth && screen.querySelector("h2").getBoundingClientRect().top + screen.scrollTop >= 0;
  }));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.click('#btnDeploy');
  assert.ok(await page.isVisible('#hud'));
  // Sample within one frame to hold the camera and actor poses constant.
  const { weapons, arenas } = await page.evaluate(() => {
    const { G } = DEBUG;
    const memory = () => ({ ...G.renderer.info.memory });
    const render = () => G.renderer.render(G.scene, G.camera);
    const weapons = [], arenas = [];
    for (let i = 0; i < 4; i++) {
      buildViewModel(DEBUG.curW().def);
      render();
      weapons.push(memory());
    }
    MAIN.quitMatch();
    for (let i = 0; i < 3; i++) {
      MAIN.startMatch('deadlease');
      MAIN.deploy();
      G.camera.position.set(-8, 1.6, 2.4);
      G.camera.rotation.set(0, -.4, 0);
      render();
      MAIN.quitMatch();
      arenas.push(memory());
    }
    return { weapons, arenas };
  });
  for (const sample of weapons) assert.deepStrictEqual(sample, weapons[0], 'Weapon rebuild leaked GPU resources');
  for (const sample of arenas) assert.deepStrictEqual(sample, arenas[0], 'Arena teardown leaked GPU resources');
  await checkCombatGraphics(page);
  await checkSoldierRig(page);
  await checkInterface(page);
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(remoteRequests, [], 'Remote request attempted while offline');
  await page.close();
}

async function checkInterface(page) {
  const visible = id => page.locator('#' + id).isVisible();
  // Class rows keep their focus after a pick and never equip locked gear.
  await page.click('#btnClasses');
  await page.click('[aria-controls="perksKit"]');
  const before = await page.evaluate(() => JSON.stringify(UI.classes[0]));
  await page.locator('#perk1List .locked').first().click({ force: true });
  assert.strictEqual(await page.evaluate(() => JSON.stringify(UI.classes[0])), before, 'Locked perk was equipped');
  await page.click('[aria-controls="gearKit"]');
  await page.locator('#lethalList .pick', { hasText: 'NONE' }).click();
  assert.strictEqual(await page.evaluate(() => UI.classes[0].lethal), 'none');
  assert.match(await page.evaluate(() => document.activeElement.innerText), /NONE/);
  await page.keyboard.press('Escape');

  // Pick and deploy by keyboard, then follow a kill through the HUD.
  await page.click('[data-map="freightlock"]');
  await page.keyboard.press('2');
  await page.keyboard.press('Enter');
  assert.ok(await visible('hud'));
  assert.strictEqual(await page.evaluate(() => UI.selectedClass), 1);
  await page.evaluate(() => {
    const { G, player } = DEBUG;
    UI.setKeybind('deployStreak', 'KeyH');
    const foe = G.bots.find(b => b.team !== player.team);
    for (let i = 0; i < 5; i++) registerKill(player, foe, 'MAC-10', false);
  });
  assert.strictEqual(await page.innerText('#xpPop'), '+500');
  assert.match(await page.innerText('#streakBanner'), /\[H\]/, 'Streak prompt ignores the rebound key');

  // Options and the quit prompt both return to the paused match.
  await page.waitForFunction(() => document.pointerLockElement);
  await page.evaluate(() => document.exitPointerLock());
  await page.waitForSelector('#pauseScreen:not(.hidden)');
  await page.click('#btnPauseSettings');
  await page.keyboard.press('Escape');
  await page.click('#btnQuitMatch');
  await page.keyboard.press('Escape');
  assert.ok(await visible('pauseScreen'), 'Cancelled quit left the match');

  await page.evaluate(() => { DEBUG.G.state = 'playing'; endMatch(true); });
  assert.strictEqual(await page.locator('#endBoards tbody tr').count(), 12);
  assert.strictEqual(await page.locator('#endBoards tr.me').count(), 1);
  await page.click('#btnNextMap');
  assert.strictEqual(await page.evaluate(() => DEBUG.G.mapId), 'breachworks');
  await page.evaluate(() => MAIN.quitMatch());
}

async function checkSoldierRig(page) {
  const result = await page.evaluate(() => {
    const actor = buildSoldierMesh('tf','',false,'f2000');
    const rig = actor.userData;
    const bounds = new THREE.Box3(), end = new THREE.Vector3();
    let jointError = 0, penetration = 0, soleGap = 0;
    for (const crouched of [0,1]) {
      for (let i=0;i<=40;i++) {
        const prone = i/40, crouch = crouched*(1-prone);
        poseSoldier(rig,crouch,prone,.42*Math.sin(i),false,i%2);
        animateStride(rig,0,0,false,crouch,prone);
        actor.updateMatrixWorld(true);
        for (const leg of [rig.legL,rig.legR]) {
          penetration = Math.max(penetration,-bounds.setFromObject(leg).min.y);
          soleGap = Math.max(soleGap,bounds.setFromObject(leg.userData.boot).min.y);
        }
        for (const {upper,lower,hand} of rig.arms) {
          for (const [segment,next] of [[upper,lower],[lower,hand]]) {
            end.set(0,-.305,0).applyMatrix4(segment.matrix);
            jointError = Math.max(jointError,end.distanceTo(next.position));
          }
        }
      }
    }
    for (const key of Object.keys(WEAPONS)) {
      setSoldierWeapon(actor,key);
      const model = rig.gun.children[0];
      if (!Number.isFinite(rig.flash.position.z) ||
          !model.geometry.attributes.position.array.every(Number.isFinite))
        throw Error(key+' invalid soldier weapon');
      if (VM_RECIPES[key] && model.geometry !== buildSoldierWeaponMesh(key).children[0].geometry)
        throw Error(key+' weapon geometry was not reused');
      for (const pitch of [-.52,0,.62]) {
        poseSoldier(rig,0,0,pitch,false,1);
        actor.updateMatrixWorld(true);
        for (const {upper,lower,hand} of rig.arms) {
          if (!(upper.scale.y<=1.01 && lower.scale.y<=1.01)) throw Error(key+' arm overextended');
          end.set(0,-.305,0).applyMatrix4(lower.matrix);
          jointError=Math.max(jointError,end.distanceTo(hand.position));
        }
      }
    }
    return {penetration,soleGap,jointError};
  });
  assert.ok(result.penetration < .002,'Leg intersects the floor during stance transition');
  assert.ok(result.soleGap < .01,'Planted boot floats above the floor');
  assert.ok(result.jointError < .001,'Arm separates from the elbow or wrist');
}

async function checkCombatGraphics(page) {
  const results = await page.evaluate(() => {
    MAIN.startMatch('tsartaverns');
    MAIN.deploy();
    const { player, G } = DEBUG;
    player.weapons[1] = weaponStateForKey('m9');
    const old = vmGun;
    switchWeapon(1);
    player.switchT = .32;
    updateCameraAndViewmodel(.016);
    const lowered = old.visible && old.rotation.x < 0 && !vmGun.visible;
    player.switchT = 0;
    updateCameraAndViewmodel(.016);
    const drawn = old.parent === null && vmGun.visible;
    const pistol = DEBUG.curW();
    pistol.mag = 1;
    firePlayerShot(pistol);
    const { slide, flash, muzzleLocal } = vmGun.userData;
    updateCameraAndViewmodel(.03);
    const aligned = flash.visible && muzzleLight.intensity > 0 &&
      muzzleLight.position.distanceTo(muzzleLocal.clone().applyMatrix4(vmGun.matrix)) < 1e-6;
    updateCameraAndViewmodel(.03);
    updateCameraAndViewmodel(.03);
    const locked = slide.position.z > .04 && !flash.visible;
    player.reloadDuration = pistol.def.reload;
    player.reloadT = .1;
    updateCameraAndViewmodel(.016);
    const seated = slide.position.z === 0;
    G.renderer.render(G.scene,G.camera);
    MAIN.quitMatch();

    // A fast-moving case should rebound from a thin wall between frames.
    const scene = new THREE.Scene();
    const wall = new THREE.Box3(new THREE.Vector3(.22,0,-1),new THREE.Vector3(.23,2,1));
    const floor = new THREE.Box3(new THREE.Vector3(-2,-.1,-2),new THREE.Vector3(2,0,2));
    const cases = CombatEffects.casings(scene,[wall,floor]);
    const gun = new THREE.Group();
    gun.position.y = .5;
    cases.eject(gun,pistol.def);
    const batch = scene.children[0], matrix = new THREE.Matrix4();
    let peak = 0, minY = Infinity;
    for (let i=0; i<60; i++) {
      cases.update(1/60);
      batch.getMatrixAt(0,matrix);
      peak = Math.max(peak,matrix.elements[12]);
      minY = Math.min(minY,matrix.elements[13]);
    }
    cases.update(.15);
    const bounced = peak>.2 && peak<.22 && minY>=0 && minY<.02 && !batch.visible;
    releaseSceneObjects(scene);
    return { lowered, drawn, aligned, locked, seated, bounced };
  });
  for (const [name, pass] of Object.entries(results)) assert.ok(pass,'Combat graphics check failed: '+name);
}

async function run() {
  const root = path.resolve(__dirname, '..');
  assertNoExternalRefs(root);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE });
  try {
    await checkFileLaunch(browser, root);
    console.log('Offline launch and deployment passed.');
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
