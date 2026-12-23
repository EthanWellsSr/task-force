// combat.js - extracted verbatim from js/main.js (lines 5305-5417, lines 6204-6255, lines 6802-6959).
// Loaded before js/main.js in index.html; keep that script order.

// #16d: log an enemy hit on the victim (assist source). Only enemy damage
// is recorded — friendly fire and self-damage never earn an assist. One
// entry per attacker, its time refreshed on each new hit.
const ASSIST_WINDOW = 5; // seconds of "current engagement" (~the regen delay)
const STREAK_WINDOW = 4.0; // seconds between kills that keeps a multi-kill alive
const STREAK_LABELS = [null, null, 'DOUBLE KILL!', 'TRIPLE KILL!', 'MULTI KILL!', 'RAMPAGE!', 'UNSTOPPABLE!'];

// #15: one-line readout of the killer's condition at the moment you die, for
// the extra line on the KILLED BY card. Mid-multi-kill (fresh streak window)
// wins; otherwise a player killer with an unreaped reward in the bank gets
// called out. Bots never hold rewards, so the bank branch is player-only.
function killerIntelLine(killer) {
  if (!killer) return null;
  const count = killer._killStreakCount || 0;
  if (count >= 2 && G.time - (killer._lastKillTime ?? -99) <= STREAK_WINDOW) {
    const label = STREAK_LABELS[Math.min(count, STREAK_LABELS.length - 1)];
    return 'ON A ' + String(label).replace('!', '');
  }
  if (killer.isPlayer && killer._bankedStreaks && killer._bankedStreaks.length) {
    const ks = killer._bankedStreaks[killer._bankedStreaks.length - 1];
    return 'HAD ' + ks.name.toUpperCase() + ' BANKED';
  }
  return null;
}

function recordDamage(victim, attacker) {
  if (!attacker || attacker === victim || attacker.team === victim.team) return;
  if (!victim.recentDamagers) victim.recentDamagers = [];
  const e = victim.recentDamagers.find(d => d.attacker === attacker);
  if (e) e.t = G.time;
  else victim.recentDamagers.push({ attacker, t: G.time });
}

function weaponDefForKillName(weaponName) {
  for (const key in WEAPONS) if (WEAPONS[key].name === weaponName) return WEAPONS[key];
  return null;
}

function addWeaponCategoryXpForKill(weaponName, headshot, killer) {
  const def = weaponDefForKillName(weaponName);
  if (!def || !def.cat) return;
  let xp = Profile.XP_EARN.directKill;
  if (headshot) xp += Profile.XP_EARN.headshotBonus;
  if (weaponName === 'TOMAHAWK') xp += Profile.XP_EARN.meleeBonus;
  Profile.MatchWeaponXP.add(def.cat, Profile.scaledMatchXp(xp), def.key);
  // #49: the player's own kills also run the live unlock-crossing tell.
  if (killer) noticeWeaponTrackCrossings(def.key, killer);
}

function registerKill(killer, victim, weaponName, headshot) {
  const xpBefore = Profile.MatchXP.total;
  if (killer && killer.team !== victim.team) {
    // first blood — the match's first enemy kill gets its own callout, gold
    // if you took it and red if it cost you. Reset every match in matchflow.
    if (!G.firstBloodKiller) {
      G.firstBloodKiller = killer;
      if (killer.isPlayer) {
        UI.showKillMsg('FIRST BLOOD!', true);
        UI.rewardFeed('FIRST BLOOD — YOU', 'earn');
      } else if (victim.isPlayer) {
        UI.rewardFeed('FIRST BLOOD — LOST TO ' + killer.name, 'bad');
      }
    }
    // #16d: everyone who damaged the victim this engagement (within the
    // window) other than the killer gets an assist; the player gets a ping
    if (victim.recentDamagers) {
      for (const d of victim.recentDamagers) {
        if (d.attacker === killer || G.time - d.t > ASSIST_WINDOW) continue;
        d.attacker.assists = (d.attacker.assists || 0) + 1;
        if (d.attacker.isPlayer) {
          UI.showKillMsg('+ASSIST', false);
          Profile.onAssist();        // P5: immediate lifetime stat
          Profile.MatchXP.onAssist(); // P4: +25 match XP
        }
      }
      victim.recentDamagers.length = 0; // engagement's over
    }
    // #15: multi-kill watch runs for every enemy kill, not just the player's,
    // so the KILLED BY card can report what condition the killer died in.
    if (G.time - (killer._lastKillTime ?? -99) <= STREAK_WINDOW) {
      killer._killStreakCount = (killer._killStreakCount || 0) + 1;
    } else {
      killer._killStreakCount = 1;
    }
    killer._lastKillTime = G.time;
    addModeKillScore(killer, victim, weaponName);
    // match stats — per-weapon kill tally behind the "best gun" readout
    const wk = killer._weaponKills || (killer._weaponKills = {});
    wk[weaponName] = (wk[weaponName] || 0) + 1;
    UI.killfeed(killer.name, killer.team, victim.name, victim.team, weaponName, headshot,
      killer.isPlayer || victim.isPlayer);
    // #13 teammate loss ping — team play only (FFA and Gun Game have no
    // friendly teams to lose): when an enemy cooks one of your own, log the
    // loss and stamp that killer's spot as a known-hostile minimap blip.
    if (!victim.isPlayer && G.mode && G.mode.structure === 'teams' && victim.team === player.team) {
      UI.rewardFeed('COOKED DOWN BY ' + killer.name, 'bad');
      let ping = G.hostilePings.find(p => p.killer === killer);
      if (!ping) { ping = { killer }; G.hostilePings.push(ping); }
      ping.x = killer.pos.x; ping.z = killer.pos.z; // last known wins
    }
    if (killer.isPlayer) {
      AudioSys.hit(true);
      // #19: kill pulse, a touch stronger the deeper the multi-kill chain runs
      Gamepad.rumble({ duration: 130, strong: Math.min(1, 0.5 + 0.15 * ((killer._killStreakCount || 1) - 1)), weak: 0.45 });
      // P4/P5: XP + lifetime stats by kill source. Nuke kills award nothing
      // (the +1000 nuke bonus lands at deployNuke); napalm is a killstreak
      // kill (never a direct kill); melee/headshot bonuses stack on direct.
      if (weaponName === 'TACTICAL NUKE') {
        // no XP, no kill stats — by design
      } else if (STREAK_WEAPON_NAMES.has(weaponName)) {
        // P62: any streak-attributed kill (NAPALM, AIRSTRIKE, future) is
        // a killstreak kill — the nuke was already peeled off above
        Profile.onKillstreakKill();
        Profile.MatchXP.onKillstreakKill();
      } else {
        Profile.onKill();
        Profile.MatchXP.onDirectKill();
        if (headshot) { Profile.onHeadshot(); Profile.MatchXP.onHeadshot(); }
        if (weaponName === 'KNIFE' || weaponName === 'TOMAHAWK' || weaponName === 'THROWING KNIFE') {
          Profile.onMeleeKill();  // P45: knife kills count as melee bonus
          Profile.MatchXP.onMeleeKill();
        }
        addWeaponCategoryXpForKill(weaponName, headshot, killer);
      }
      // #15: the multi-kill counter is maintained above for every enemy kill;
      // this block only decides what to announce on the player's own streak.
      const streakMsg = STREAK_LABELS[Math.min(killer._killStreakCount, STREAK_LABELS.length - 1)];
      const hsTag = headshot ? 'HEADSHOT! ' : '';
      // revenge ledger: _hasKilledMe is set on whoever kills the player (in
      // damagePlayer below), so killing that enemy later reads as a revenge
      const revenge = !!victim._hasKilledMe;
      // killstreak rewards: kills-since-death (not the 4 s multi-kill
      // window above) hitting a threshold banks that reward for manual
      // deploy — announced on its own banner, not in the kill message.
      // P60, per the locked rules: (1) killstreak kills (NAPALM today,
      // AIRSTRIKE tomorrow — STREAK_WEAPON_NAMES) never feed progress,
      // so a 10-streak napalm can't march its owner toward the nuke;
      // (2) the trigger is >= with a per-life awarded set (hardline can
      // drop two streaks onto the same effective number, and === would
      // skip one); (3) a streak already sitting in the bank re-earns
      // NOTHING — no duplicate copy, no substitute reward — but the
      // award still burns for this life (no re-earn after deploying it).
      if (!STREAK_WEAPON_NAMES.has(weaponName)) {
        killer._streakKills++;
        for (const id of killer.equippedStreakIds || []) {
          const ks = KILLSTREAKS[id];
          if (killer._streakAwarded.has(id) || killer._streakKills < effKills(ks)) continue;
          killer._streakAwarded.add(id);
          if (!killer._bankedStreaks.some(b => b.id === id)) earnKillstreak(ks);
        }
      }
      if (revenge) UI.rewardFeed('REVENGE — ' + victim.name, 'earn');
      if (streakMsg && !UI.settings.reducedMotion) {
        // #28: the chain label becomes the amber crosshair banner; the kill
        // line underneath keeps reporting who dropped.
        UI.showMultiBanner(streakMsg);
        UI.showKillMsg(hsTag + 'YOU KILLED ' + victim.name + (revenge ? ' — REVENGE' : ''), false);
      } else if (streakMsg) {
        // no banner under reduced motion — the old line carries it
        UI.showKillMsg(hsTag + streakMsg + (revenge ? ' — REVENGE' : ''), true);
      } else if (revenge) {
        UI.showKillMsg((hsTag || '') + 'REVENGE!', true);
      } else {
        UI.showKillMsg(hsTag + 'YOU KILLED ' + victim.name, false);
      }
    }
  }
  UI.showXp(Profile.MatchXP.total - xpBefore);
  UI.updateScores(G.mode, G.scores, G.timeLeft, G.combatants);
  // (endMatch is a no-op during the nuke cinematic, so the killstreak
  // nuke's mass kill can't trip the score limit mid-scene)
  if (modeScoreLimitReached()) endMatch();
}

function damagePlayer(dmg, attacker, weaponName, headshot, bypassProtect, shot) {
  if (!player.alive || G.state !== 'playing') return;
  if (player.spawnProtectT > 0 && !bypassProtect) return; // #18a spawn invuln
  // match stats — damage taken, and dealt by an enemy hand (grenade splash
  // counts too; accuracy never does)
  player.dmgTaken = (player.dmgTaken || 0) + dmg;
  if (attacker && attacker !== player && attacker.team !== player.team)
    attacker.dmgDealt = (attacker.dmgDealt || 0) + dmg;
  player.hp -= dmg;
  player.sinceDamage = 0;
  recordDamage(player, attacker); // #16d
  AudioSys.hurt();
  // #19: hurt pulse scales with the hit; silent no-op without a pad
  Gamepad.rumble({ duration: 70 + Math.min(220, dmg * 4), strong: Math.min(1, 0.35 + dmg / 60), weak: Math.min(1, 0.2 + dmg / 90) });
  if (attacker) {
    const worldAng = Math.atan2(attacker.pos.x - player.pos.x, attacker.pos.z - player.pos.z);
    let rel = worldAng - (player.yaw + Math.PI);
    UI.damageDirection(-rel);
  }
  if (player.hp <= 0) {
    player.hp = 0;
    player.alive = false;
    UI.clearCritical(); // #24: the heartbeat dies with the player
    player.deaths++;
    if (player.cooking !== null) { // dying mid-cook drops the live grenade
      const cdef = THROWABLES[player.cookKind];
      const fuse = player.cooking;
      player.cooking = null;
      if (cdef.proximity) removePlayerProximityMines(); // P44 cap holds on death-drop too
      spawnThrowable(cdef, fuse, 1.2, 1.2);
    }
    // P43: a dead owner's remote charges despawn — no orphaned C4. This
    // also swallows a mid-cook C4 the drop above just spawned (a fuseless
    // charge with no living trigger hand is a dud, not a hazard).
    for (let i = _throwables.length - 1; i >= 0; i--) {
      const t = _throwables[i];
      if (t.def.remote && (t.owner || player) === player) {
        G.scene.remove(t.mesh);
        _throwables.splice(i, 1);
      }
    }
    const hadStreak = player._streakKills > 0; // #51: did this death wipe progress?
    player._killStreakCount = 0; // reset streak on death
    player._streakKills = 0;     // streak progress resets; banked rewards survive death
    player._streakAwarded.clear(); // P60: a fresh life can earn everything again
    if (hadStreak) UI.streakLost(); // one tell per death, before the card renders
    Profile.onDeath();           // P5: immediate lifetime stat
    if (attacker) attacker.kills++;
    if (attacker) attacker._hasKilledMe = true; // revenge ledger — see registerKill
    registerKill(attacker, player, weaponName, headshot);
    // that kill may have ended the match (or started the Tsar Taverns
    // end-of-match nuke) — don't clobber the state with 'dead'
    if (G.state === 'end' || G.state === 'nukecine') return;
    if (!startKillCam(attacker, weaponName, shot)) {
      G.state = 'dead';
      player.respawnT = (G.mode || MODES.tdm).respawn ? 3.5 : Infinity;
      document.exitPointerLock && document.exitPointerLock();
      UI.renderSpawnScreen(`KILLED BY ${attacker ? attacker.name : '?'}  [${weaponName}]`, killerIntelLine(attacker)); // #15
      UI.show('spawnScreen');
    }
  }
}
function currentSpread() {
  const w = curW().def;
  let hip = w.spreadHip;
  if (player.perks.has('steadyaim')) hip *= 0.65;
  if (player.proneAmt > 0.5) hip *= 0.5;       // deck-steady: tightest hipfire
  else if (player.crouchAmt > 0.5) hip *= 0.8;
  hip *= 1 + Math.min(1, player.speedNow / 6) * 0.6;
  if (!player.onGround) hip *= 2.2;
  let spread = THREE.MathUtils.lerp(hip, w.spreadAds, player.adsAmt);
  const hipBloomScale = THREE.MathUtils.lerp(1.75, 1, player.adsAmt);
  spread += player.bloom * (1 - player.adsAmt * 0.65) * hipBloomScale;
  return spread;
}

const _shotDir = new THREE.Vector3();
const _muzzleWorld = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _right = new THREE.Vector3();
const _realUp = new THREE.Vector3();
const _shotOrigin = new THREE.Vector3();
const _shotEnd = new THREE.Vector3();
const _bodyBox = new THREE.Box3();
const _headBox = new THREE.Box3();
const _sparkPt = new THREE.Vector3();
const _collatHits = []; // #18f: per-pellet list of enemies the shot passes through

function firePlayerShot(w) {
  const def = w.def;
  const isCrossbow = def.model === 'crossbow';
  player.spawnProtectT = 0; // #18a: firing ends spawn invuln immediately
  // Daring David Easter egg: a bottomless magazine never spends a round, so the
  // mag stays full — it never empties, so the auto/manual reload paths (which
  // gate on mag <= 0 / mag < def.mag) never fire. Unlimited ammo, no reload.
  if (!w.bottomless) w.mag--;
  noteShot(player);
  // Crossbow launch has its own report; its reload and world bolt continue
  // independently after this frame.
  if (isCrossbow) AudioSys.bow();
  else AudioSys.shot(def.audio || def.model, 0, 0, def.suppressed); // P55: suppressed defs report the quiet voice

  // muzzle flash — a crossbow has none; the arrow launch is the whole event
  if (!isCrossbow) {
    if (vmGun) {
      if (def.mode === 'pump' || def.mode === 'bolt') vmGun.userData.spent = true;
      else FX.casings.eject(vmGun,def);
      if (vmGun.userData.slide) vmGun.userData.slideAge = 0;
      const fl = vmGun.userData.flash;
      fl.visible = true;
      fl.rotation.z = Math.random() * 3;
      fl.scale.setScalar(0.75 + Math.random() * 0.5);
      vmGun.userData.flashTime = .045;
    }
  }
  vmKick = Math.min(1, vmKick + (isCrossbow ? 0.3 : 0.6));

  // Resolve this round with the spread shown before the trigger pull.
  const spread = currentSpread();
  player.pitch = Math.min(1.53, player.pitch + def.recoil * (.8 + Math.random() * .4));
  player.yaw += def.recoil * 0.35 * (Math.random() - 0.5);
  player.bloom = Math.min(0.05, player.bloom + def.bloom);
  // #40: on top of the aim climb and viewmodel kick, one short camera-only
  // rotational punch — sharp, scaled by the weapon's recoil stat, and gone in
  // ~120 ms instead of moving the point of aim. Reduced motion keeps every
  // existing cue; this layer never runs there.
  if (!UI.settings.reducedMotion) player.recoilPunch = Math.min(.05, player.recoilPunch + def.recoil * 2.2);

  // muzzle world position
  if (vmGun) {
    _muzzleWorld.copy(vmGun.userData.muzzleLocal);
    vmGun.localToWorld(_muzzleWorld);
  } else {
    _muzzleWorld.copy(G.camera.position);
  }

  if (isCrossbow) {
    G.camera.getWorldDirection(_shotDir);
    const s1 = (Math.random() - 0.5) * 2 * spread;
    const s2 = (Math.random() - 0.5) * 2 * spread;
    _right.crossVectors(_shotDir, _up).normalize();
    _realUp.crossVectors(_right, _shotDir).normalize();
    _shotDir.addScaledVector(_right, s1).addScaledVector(_realUp, s2).normalize();
    spawnCrossbowBolt(_muzzleWorld, _shotDir, def);
    return;
  }
  const pellets = def.pellets || 1;
  let anyHit = false, anyHeadshot = false, anyKill = false, protectedHit = false, killCount = 0;
  // Collateral is an explicit weapon capability, independent of optic choice
  // and magnification. Sniper rifles carry it; marksman/other firearms do not.
  const penetrates = !!def.collateral;
  _shotOrigin.copy(G.camera.position);

  for (let p = 0; p < pellets; p++) {
    // direction with spread
    G.camera.getWorldDirection(_shotDir);
    const s1 = (Math.random() - 0.5) * 2 * spread;
    const s2 = (Math.random() - 0.5) * 2 * spread;
    _right.crossVectors(_shotDir, _up).normalize();
    _realUp.crossVectors(_right, _shotDir).normalize();
    _shotDir.addScaledVector(_right, s1).addScaledVector(_realUp, s2).normalize();

    const wall = rayWorld(_shotOrigin, _shotDir, 150, G.colliders);
    const wallDist = wall ? wall.dist : 150;

    // #18f: gather EVERY enemy nearer than the wall, keeping the closer of
    // each bot's head/body box (with its headshot flag), then sort front-to-back
    _collatHits.length = 0;
    for (const b of G.bots) {
      if (!b.alive || b.team === player.team) continue;
      const hitH = typeof b.hitHeight === 'function' ? b.hitHeight() : 1.85;
      const headH = THREE.MathUtils.lerp(0.4, 0.22, b.proneAmt || 0);
      const bodyTop = b.pos.y + Math.max(0.35, hitH - headH);
      _bodyBox.min.set(b.pos.x - 0.36, b.pos.y, b.pos.z - 0.36);
      _bodyBox.max.set(b.pos.x + 0.36, bodyTop, b.pos.z + 0.36);
      _headBox.min.set(b.pos.x - 0.2, bodyTop, b.pos.z - 0.2);
      _headBox.max.set(b.pos.x + 0.2, b.pos.y + hitH, b.pos.z + 0.2);
      _ray.origin.copy(_shotOrigin); _ray.direction.copy(_shotDir);
      let d = Infinity, head = false;
      const hHit = _ray.intersectBox(_headBox, _hitVec);
      if (hHit) { d = hHit.distanceTo(_shotOrigin); head = true; }
      const bHit = _ray.intersectBox(_bodyBox, _hitVec);
      if (bHit) { const bd = bHit.distanceTo(_shotOrigin); if (bd < d) { d = bd; head = false; } }
      if (d < wallDist) _collatHits.push({ bot: b, dist: d, head });
    }
    _collatHits.sort((a, b) => a.dist - b.dist);
    const victims = penetrates ? _collatHits : _collatHits.slice(0, 1);

    // tracer runs to the true stop point: the wall for a through-and-through
    // sniper shot, otherwise the first body (or the wall if the pellet whiffs)
    const stopDist = (penetrates || _collatHits.length === 0) ? wallDist : _collatHits[0].dist;
    const end = _shotEnd.copy(_shotOrigin).addScaledVector(_shotDir, stopDist);
    if (pellets === 1 || p % 2 === 0) fxTracer(_muzzleWorld, end);

    for (const v of victims) {
      const fall = THREE.MathUtils.clamp((v.dist - def.range[0]) / (def.range[1] - def.range[0]), 0, 1);
      let dmg = THREE.MathUtils.lerp(def.dmg, def.minDmg, fall);
      if (v.head) dmg *= def.head;
      if (player.perks.has('stopping')) dmg *= 1.25;
      const wasAlive = v.bot.alive;
      const damaged = v.bot.hurt(Math.round(dmg), player, def.name, v.head);
      _sparkPt.copy(_shotOrigin).addScaledVector(_shotDir, v.dist);
      fxSpark(_sparkPt, true);
      if (damaged) {
        anyHit = true;
        if (v.head) anyHeadshot = true;
        if (wasAlive && !v.bot.alive) { anyKill = true; killCount++; }
      } else protectedHit = true;
    }
    if (victims.length === 0 && wall) {
      fxSpark(end, false);
      FX.mark(wall);
    }
  }

  if (anyHit) {
    player.hits = (player.hits || 0) + 1; // match stats — per trigger pull, not per pellet
    UI.showHitmarker(anyKill, anyHeadshot);
    if (!anyKill) AudioSys.hit(false);
  } else if (protectedHit) {
    UI.showInvulnerableHit();
  }
  // #18f: a single penetrating shot that drops two or more enemies is a
  // collateral — a cheap flourish over the normal killfeed/streak callouts
  if (penetrates && killCount >= 2) UI.showKillMsg('COLLATERAL!', true);
}
