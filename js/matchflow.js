// matchflow.js - extracted verbatim from js/main.js (lines 5418-5672, lines 6256-6307).
// Loaded before js/main.js in index.html; keep that script order.

// Match-owned resources are not reclaimed by removing an Object3D. The
// camera, cached soldier sections and common material maps span matches.
function releaseSceneObjects(root) {
  const resources = new Set();
  root.traverse(node => {
    if (node.isInstancedMesh) resources.add(node);
    if (node.shadow?.map) resources.add(node.shadow.map);
    if (!node.material || node.material === soldierMaterial) return;
    if (node.geometry && !node.isSprite) resources.add(node.geometry);
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (material === Graphics.flash) continue;
      resources.add(material);
      if (material.aoMap) resources.add(material.aoMap);
      if (material.map && (material.map.isCanvasTexture || node.isSprite)) resources.add(material.map);
    }
  });
  for (const resource of resources) resource.dispose();
}

// Final-minute alarm: fires exactly one audio sting per timed match, the
// instant G.timeLeft crosses into the last 60 s. startMatch re-arms it; the
// HUD's amber pulse is class-driven in ui.js and needs no state here.
let _endgameWarned = false;

function endgameAlarm() {
  if (_endgameWarned || !isFinite(G.timeLeft) || G.timeLeft > 60) return;
  _endgameWarned = true;
  AudioSys.finalMinute();
}

function releaseArena() {
  if (!G.scene) return;
  _cine?.restoreStructures?.();
  G.scene.remove(G.camera);
  G.map?.glassProbe?.dispose();
  G.map?.roomLight?.dispose();
  releaseSceneObjects(G.scene);
  G.renderer.renderLists.dispose();
  G.scene = null;
}

function startMatch(mapId, modeId = 'tdm') {
  // Map selection is still pre-match setup. Reset transient match state now,
  // but do not increment matchesPlayed until the player actually deploys.
  Profile.resetMatch();
  Profile.setMatchDifficulty(UI.settings.enemyDifficulty || UI.settings.difficulty);
  G.matchStarted = false;
  _daringUnlockedThisMatch = false; // fresh match: no Daring David unlock yet
  G.mapId = mapId;
  G.modeId = modeById(modeId).id;
  G.mode = modeById(G.modeId);
  clearCrossbowBolts();
  releaseArena();
  G.colliders = [];
  G.scene = new THREE.Scene();
  G.map = MAPS[mapId](G.scene, G.colliders);
  Graphics.groundShadows(G.scene, G.map.bounds);
  Graphics.batchScenery(G.scene, Math.max(G.map.bounds.x, G.map.bounds.z) > 30 ? 26 : 12);
  if (G.map.rooms) G.map.roomLight = Graphics.lightRooms(G.scene, G.map);
  Graphics.shadeFootings(G.scene);
  G.map.structures = G.scene.children.slice();
  const sun = new THREE.DirectionalLight(G.map.sun.color, G.map.sun.intensity * .78);
  sun.shadow.normalBias = .028;
  sun.shadow.bias = -.00012;
  sun.position.set(...G.map.sun.pos);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const S = Math.max(G.map.bounds.x, G.map.bounds.z) + 8;
  sun.shadow.camera.left = -S; sun.shadow.camera.right = S;
  sun.shadow.camera.top = S; sun.shadow.camera.bottom = -S;
  sun.shadow.camera.far = 150 + S;
  sun.position.multiplyScalar(Math.max(1, S / 34)); // keep long arenas inside the frustum
  G.scene.add(sun);
  G.map.updateSky = Graphics.addSky(G.scene, mapId, sun);
  G.map.updateSigns = Scenery.build(G.scene, mapId, G.map);
  G.scene.fog.near = 9;
  G.scene.fog.far = Math.max(95, G.scene.fog.far * .8);
  G.scene.add(new THREE.HemisphereLight(G.map.hemi.sky, G.map.hemi.ground, G.map.hemi.intensity * .92));

  if (mapId === 'tsartaverns') G.map.glassProbe = Graphics.streetGlass(G.scene,G.renderer,G.map.glassPoint);
  G.scene.add(G.camera);
  G.graph = G.map.graph || buildNavGraph(G.map.waypointSeeds, G.colliders);
  initFxPools(G.scene);
  initGrenadePreview(G.scene);
  buildMinimapBg();

  // combatants
  G.scores = makeModeScores(G.mode);
  G.timeLeft = UI.settings.timeLimit > 0 ? UI.settings.timeLimit : Infinity;
  G.time = 0;
  _endgameWarned = false; // re-arm the final-minute sting for this match
  _killCam = null;
  killCamCleanupVictim();
  _carePackages.length = 0;
  G.hostilePings.length = 0; // #13: teammate-loss blips die with the match
  G.scoreMilestones = {}; // #14: pressure milestones re-arm each match
  UI.hideKillCam();
  player.kills = 0; player.deaths = 0; player.assists = 0;
  player.recentDamagers.length = 0; // #16d
  player._streakKills = 0;
  player._streakAwarded.clear(); // P60: awarded set resets with progress
  player._unlockNoticed = new Set(); // #49: unlock notices re-arm each match
  UI.clearStreakLost(); // #51: a stale loss cue can't leak into a fresh match
  player._bankedStreaks = []; player._streakSel = 0; // locked: the bank dies at match start ONLY
  refreshStreakTag();
  G.uavUntil = 0; // G.time restarts at 0, so a stale value would be a free UAV
  G.jamUntil = 0; G.jamTeam = null; G.jamFrom = null; // P61: same rationale — no jam carries across matches
  AudioSys.stopJammer(); // ...and the drone dies with it
  _napalmDrops.length = 0; // no strikes carry across a rematch
  _throwables.length = 0;  // in-flight grenades die with the old scene
  _tomahawks.length = 0;   // #16c: flying axes + ground pickups die with it too
  _axePickups.length = 0;
  _smokeClouds.length = 0; // active smoke too (sprites rebuild with the pools)
  player.stunT = 0;        // a rematch shakes the stars off
  UI.stunOverlay(0);
  player.flashT = 0;       // P48: and blinks the whiteout off
  UI.updateFlash && UI.updateFlash(0, 1);
  _nukeT = -1;             // nor an in-flight nuke countdown
  _cine = null;            // cinematic props die with the old scene
  UI.setNukeCountdown(null);
  UI.clearNukeFlash();
  player.alive = false;
  G.bots = [];
  player.team = G.mode.structure === 'ffa' ? 'ffa0' : G.mode.teams[0] || 'tf';

  const world = {
    scene: G.scene, colliders: G.colliders, graph: G.graph,
    api: {
      difficulty: UI.settings.enemyDifficulty || UI.settings.difficulty,
      difficultyForTeam: team => {
        if (G.mode && G.mode.structure === 'ffa') return UI.settings.enemyDifficulty || UI.settings.difficulty;
        return team === player.team
          ? (UI.settings.friendlyDifficulty || UI.settings.difficulty)
          : (UI.settings.enemyDifficulty || UI.settings.difficulty);
      },
      pickSpawn, getEnemies, registerKill, noteShot, audioPan, smokeBlocked,
      commsJammed, // P61: hearShot's jam gate
      tracer: fxTracer,
      throwGrenade: spawnBotThrowable, // #16b: bot lobs a frag
      recordDamage,                    // #16d: log a damager for assists
      noteReplayDeath,

      playerPos: () => player.pos,
      playerTeam: player.team,
      playerDamage: damagePlayer,
      matchLive: () => G.state === 'playing' || G.state === 'dead',
      canRespawn: () => !!(G.mode || MODES.tdm).respawn,
      prepareBotSpawn: bot => { if (isGunGameMode()) setBotGunGameWeapon(bot); },
    },
  };
  const n = UI.settings.teamSize;
  if (G.mode.structure === 'ffa') {
    const names = shuffledFfaNames();
    const count = Math.max(1, n * 2 - 1);
      for (let i = 0; i < count; i++) G.bots.push(new Bot(names[i % names.length], 'ffa' + (i + 1), world));
  } else {
    for (const team of G.mode.teams) {
      const names = shuffledBotNames(team);
      const count = team === player.team ? n - 1 : n;
      for (let i = 0; i < count; i++) G.bots.push(new Bot(names[i % names.length], team, world));
    }
  }
  G.combatants = [player, ...G.bots];
  G.map.updateContacts = Graphics.contactShadows(G.scene,G.bots.length+1,G.colliders);
  for (const c of G.combatants) {
    c._replay = [];
    // per-match scoreboard stats reset with every match start/rematch
    c.shotsFired = 0; c.hits = 0; c.dmgDealt = 0; c.dmgTaken = 0; c._weaponKills = {};
    c._killStreakCount = 0; c._lastKillTime = -99; // #15: killer intel dies with the match
  }
  if (isGunGameMode()) {
    for (const c of G.combatants) prepareGunGameCombatant(c);
  }
  syncFfaScores();

  UI.updateModeLabels(G.mode, UI.settings.scoreLimit);
  UI.updateScores(G.mode, G.scores, G.timeLeft, G.combatants);
  document.getElementById('killfeed').innerHTML = '';
  UI.clearRewardFeed();
  UI._sbSortCol = null; // #18: column sort choice lives for the match only
  G.firstBloodKiller = null;
  player._hasKilledMe = false; // revenge ledger is fresh every match

  G.state = 'spawn';
  player.respawnT = 0;
  UI.renderSpawnScreen();
  UI.setRespawnCountdown(0);
  UI.show('spawnScreen');
  // Warm up every shader program while the spawn screen is still up — the
  // scene's own materials plus the phong shapes the gun viewmodel will link
  // at deploy. On a software GL driver, linking all of this on first use
  // blocks the first playing frame for ~2 s; one idle task here beats that
  // freeze at Deploy. Skipped if the player (or a test) already deployed by
  // the time it fires.
  setTimeout(() => { if (G.state === 'spawn') warmViewPrograms(G.scene, G.renderer, G.camera); }, 0);
}

function deploy() {
  if (player.respawnT > 0) return;
  if (!G.matchStarted) {
    Profile.onMatchStart();
    Profile.setMatchDifficulty(UI.settings.enemyDifficulty || UI.settings.difficulty);
    G.matchStarted = true;
    UI.$('btnSpawnBack').classList.add('hidden');
  }
  // Daring David (class 5) is a fixed reward preset: skip sanitize (its curated
  // loadout ignores the normal unlock-level/mount gates) and flag it for the
  // bottomless-magazine Easter egg. If it's selected while still locked, fall
  // back to the first class.
  const daring = UI.selectedClass === DARING_DAVID_INDEX && Profile.daringDavidUnlocked();
  if (UI.selectedClass === DARING_DAVID_INDEX && !daring) UI.selectedClass = 0;
  const cls = daring ? DARING_DAVID : UI.classes[UI.selectedClass];
  if (!daring) sanitizeClassForLevel(cls);
  if (isGunGameMode()) {
    // P75-P77: Gun Game owns the whole loadout. Custom-class perks and
    // streak selections must not leak into forced ladder tiers.
    player.perks = new Set();
    player.equippedStreakIds = [];
  } else {
    player.perks = new Set(cls.perks);
    // P67/P71: the streak loadout is computed AT SPAWN and nowhere else. The
    // class editor may change UI.classes while the player is alive, but already
    // banked rewards and this life's equipped ids remain untouched until deploy.
    player.equippedStreakIds = (cls.killstreaks || [])
      .filter(id => KILLSTREAKS[id] && KILLSTREAKS[id].selectable)
      .slice(0, streakSlotLimit(cls));
    if (!player.equippedStreakIds.length) player.equippedStreakIds = DEFAULT_KILLSTREAK_IDS.slice(0, streakSlotLimit(cls));
    for (const id of KILLSTREAK_ORDER)
      if (KILLSTREAKS[id].special) player.equippedStreakIds.push(id);
  }
  const mkState = slot => {
    // resolved def (base + attachment mods) — every curW().def consumer
    // (fire path, startReload, HUD, viewmodel) reads modified stats from here
    const w = resolveWeaponDef(cls[slot], cls.attachments && cls.attachments[slot],
      cls.attachments && cls.attachments[slot + 'DotColor'],
      cls.attachments && cls.attachments[slot + 'LaserColor'],
      cls.attachments && cls.attachments[slot + 'AcogReticle'],
      daring); // allowAll: the reward preset mounts cross-category attachments
    // SCAVENGER no longer doubles reserve here (#6) — it resupplies off
    // corpses in updateScavenger(); everyone spawns with normal reserve.
    // #32: built through the shared constructor so every re-arm path keeps one
    // state shape, bottomless flag included.
    return weaponStateForKey(cls[slot], { def: w, bottomless: daring });
  };
  if (isGunGameMode()) {
    setPlayerGunGameWeapon();
    // #30: pop any demotion banner queued while the player was down — this is
    // the moment the gun actually changes back on screen.
    if (player._tierBanner) {
      const t = player._tierBanner;
      player._tierBanner = null;
      UI.showTierBanner(t.name, t.kind);
    }
  } else {
    player.weapons = [mkState('primary'), mkState('secondary')];
    player.cur = 0;
  }
  player.reloadT = 0; player.reloadDuration = 0; player.reloadWasEmpty = false;
  player.switchT = 0; player.burstQueue = 0; player.meleeT = 0;
  // #16a: equipment is a per-class pick now — an unequipped slot ('none') is
  // null with a 0 count, so its key no-ops and its HUD counter hides
  player.equip = (!isGunGameMode() && cls.lethal && cls.lethal !== 'none') ? cls.lethal : null;
  player.equipTac = (!isGunGameMode() && cls.tactical && cls.tactical !== 'none') ? cls.tactical : null;
  player.equipLeft = player.equip ? THROWABLES[player.equip].count : 0;
  player.equipTacLeft = player.equipTac ? THROWABLES[player.equipTac].count : 0;
  player.throwT = 0; player.cooking = null; player.cookKind = null; player.cookSlot = null;
  player.stunT = 0;
  player.flashT = 0; // P48: death blinks the whiteout off
  player.recentDamagers.length = 0; // #16d: fresh life, no carried-over damagers
  player.adsAmt = 0; player.adsToggle = false; player.bloom = 0; player.recoilPunch = 0;
  player.hp = 100;
  player.spawnProtectT = 3; // #18a: 3 s of spawn invuln, cancelled by firing/throwing
  player.stamina = 1;
  player.winded = false;
  player.sinceDamage = 99;
  player.vault = null;
  player.forceCrouch = false;
  player.crouched = false;
  player.crouchAmt = 0;
  player.prone = false;
  player.proneAmt = 0;
  player.pos.copy(pickSpawn(player.team));
  player.vel.set(0, 0, 0);
  // Look toward the middle of the arena, wherever this spawn sits.
  player.yaw = Math.atan2(player.pos.x, player.pos.z);
  player.pitch = 0;
  player.alive = true;
  vmRoot.visible = true;
  buildViewModel(curW().def);
  G.state = 'playing';
  UI.show('hud');
  lockPointer();
  UI.clearDamageWedges(); // #20: a fresh life starts with clean chevrons
  UI.clearDamageFloats(); // #21: ... and clean damage numbers
}

// forcedWin (optional): true/false forces the result regardless of score —
// the tactical nuke ends the match as a win for its owner's team.
// On Tsar Taverns every match ends with the test-site nuke going off: the
// result is computed here, then the cinematic plays (cosmetic — no stat
// changes) and hands the held result to finishMatch. A no-op while the
// cinematic is already running (the killstreak nuke's mass kill would
// otherwise trip the score limit mid-scene).
function endMatch(forcedWin) {
  if (G.state === 'end' || G.state === 'nukecine') return;
  const win = modeWinResult(forcedWin);
  if (G.mapId === 'tsartaverns') { startNukeCinematic(win); return; }
  finishMatch(win);
}

// the actual match end: state flip + end screen (win: true/false/null)
function finishMatch(win) {
  if (G.state === 'end') return;
  _killCam = null;
  killCamCleanupVictim();
  restorePlayerViewModel(false);
  UI.hideKillCam();
  G.state = 'end';
  // P6: commit match XP to the profile exactly once per real match end.
  // win: true/false/null (draw). Result object held for the P7 end screen.
  const outcome = win === true ? 'win' : win === false ? 'loss' : 'draw';
  G.lastCommit = Profile.commitMatch(outcome);
  // #17: recent form — one entry per committed match end, newest first
  Profile.recordMatchResult({ map: G.mapId, mode: G.modeId, outcome, kd: player.kills / Math.max(1, player.deaths) });
  document.exitPointerLock && document.exitPointerLock();
  AudioSys.matchEnd(win !== false);
  UI.showEnd(G.mode, win, G.scores, G.combatants, G.lastCommit, _daringUnlockedThisMatch);
}

function quitMatch() {
  // P5/P10: only a live match counts as a quit — this same button is the
  // end screen's "menu", where the match already committed via finishMatch.
  if (G.state === 'playing' || G.state === 'dead' || G.state === 'paused') Profile.onQuit();
  _killCam = null;
  killCamCleanupVictim();
  restorePlayerViewModel(false);
  UI.hideKillCam();
  G.state = 'menu';
  releaseArena();
  document.exitPointerLock && document.exitPointerLock();
  UI.show('menu');
}

function returnToMapSelect() {
  if (G.state !== 'spawn' || G.matchStarted) return false;
  quitMatch();
  return true;
}

function rematch() { startMatch(G.mapId, G.modeId); }
