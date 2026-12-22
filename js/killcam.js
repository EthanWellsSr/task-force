// killcam.js - extracted verbatim from js/main.js (lines 4082-4083, lines 5676-6203).
// Loaded before js/main.js in index.html; keep that script order.
const KILLCAM_DUR = 4.0;
let _killCam = null;
const KILLCAM_BUFFER = 5.5;
const KILLCAM_PRE_ROLL = 3.25;
const KILLCAM_POST_ROLL = 0.35;
const KILLCAM_EYE_HEIGHT = 1.62; // killer eye height used by the chase camera anchor
const KILLCAM_CHASE_DIST = 3.15;
const KILLCAM_CHASE_HEIGHT = 0.65;
const KILLCAM_SHOULDER_OFFSET = 0.48;
const KILLCAM_CAM_MARGIN = 0.28; // pull-in gap so the near plane clears a wall the chase cam backs into
let _killCamVictim = null;
let _killCamThrowable = null;
let _killCamHiddenBots = null; // live bot visibility restored after replay
const _killCamMarker = new THREE.Vector3();
const _killCamMuzzle = new THREE.Vector3(); // scratch for the fatal-shot muzzle point
const _killCamForward = new THREE.Vector3();
const _killCamFlatForward = new THREE.Vector3();
const _killCamRight = new THREE.Vector3();
const _killCamEye = new THREE.Vector3();
const _killCamLook = new THREE.Vector3();
const _killCamDesired = new THREE.Vector3(); // uncollided chase-camera target
const _killCamOffset = new THREE.Vector3();  // eye -> desired, for the collision sweep

function killCamCleanupVictim() {
  if (_killCamVictim) {
    if (_killCamVictim.parent) _killCamVictim.parent.remove(_killCamVictim);
    _killCamVictim = null;
  }
  if (_killCamThrowable) {
    if (_killCamThrowable.parent) _killCamThrowable.parent.remove(_killCamThrowable);
    _killCamThrowable = null;
  }
  // Restore live bot meshes after the replay has driven them through their
  // recorded positions.
  if (_killCamHiddenBots) {
    for (const entry of _killCamHiddenBots) {
      const b = entry.bot || entry;
      if (!b || !b.mesh) continue;
      b.mesh.visible = entry.visible !== undefined ? entry.visible : true;
      b.mesh.position.copy(b.pos);
      b.mesh.rotation.set(0, b.yaw || 0, 0);
      if (b.mesh.userData && b.mesh.userData.flash) b.mesh.userData.flash.visible = false;
      if (b.mesh.userData && b.mesh.userData.gun) b.mesh.userData.gun.visible = true;
      if (b.mesh.userData && b.mesh.userData.body) b.mesh.userData.body.rotation.x = 0;
    }
    _killCamHiddenBots = null;
  }
}

function botYawToCameraYaw(yaw) {
  return (yaw || 0) + Math.PI;
}

function cameraAnglesToPoint(origin, target) {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;
  const flat = Math.hypot(dx, dz) || 0.0001;
  return {
    yaw: Math.atan2(-dx, -dz),
    pitch: Math.atan2(dy, flat),
  };
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function cloneReplayFrame(f) {
  return f ? Object.assign({}, f) : null;
}

function mixReplayFrames(a, b, mix) {
  return {
    t: THREE.MathUtils.lerp(a.t, b.t, mix),
    x: THREE.MathUtils.lerp(a.x, b.x, mix),
    y: THREE.MathUtils.lerp(a.y, b.y, mix),
    z: THREE.MathUtils.lerp(a.z, b.z, mix),
    yaw: lerpAngle(a.yaw || 0, b.yaw || 0, mix),
    meshYaw: lerpAngle(a.meshYaw || 0, b.meshYaw || 0, mix),
    pitch: THREE.MathUtils.lerp(a.pitch || 0, b.pitch || 0, mix),
    fov: THREE.MathUtils.lerp(a.fov || UI.settings.fov, b.fov || UI.settings.fov, mix),
    adsAmt: THREE.MathUtils.lerp(a.adsAmt || 0, b.adsAmt || 0, mix),
    speedNow: THREE.MathUtils.lerp(a.speedNow || 0, b.speedNow || 0, mix),
    crouchAmt: THREE.MathUtils.lerp(a.crouchAmt || 0, b.crouchAmt || 0, mix),
    proneAmt: THREE.MathUtils.lerp(a.proneAmt || 0, b.proneAmt || 0, mix),
    sprinting: mix < 0.5 ? !!a.sprinting : !!b.sprinting,
    weaponName: mix < 0.5 ? a.weaponName : b.weaponName,
    flash: mix < 0.5 ? !!a.flash : !!b.flash,
    throwAmt: THREE.MathUtils.lerp(a.throwAmt || 0, b.throwAmt || 0, mix),
    fall: THREE.MathUtils.lerp(a.fall || 0, b.fall || 0, mix),
  };
}

function sampleReplayFrame(replay, replayT) {
  if (!replay || !replay.length) return null;
  if (replayT <= replay[0].t) return cloneReplayFrame(replay[0]);
  const last = replay[replay.length - 1];
  if (replayT >= last.t) return cloneReplayFrame(last);
  for (let i = 1; i < replay.length; i++) {
    if (replay[i].t < replayT) continue;
    const a = replay[i - 1], b = replay[i];
    const span = Math.max(0.0001, b.t - a.t);
    return mixReplayFrames(a, b, THREE.MathUtils.clamp((replayT - a.t) / span, 0, 1));
  }
  return cloneReplayFrame(last);
}

function sampleThrowableReplayFrame(replay, replayT) {
  if (!replay || !replay.length) return null;
  if (replayT <= replay[0].t) return Object.assign({}, replay[0]);
  const last = replay[replay.length - 1];
  if (replayT >= last.t) return Object.assign({}, last);
  for (let i = 1; i < replay.length; i++) {
    if (replay[i].t < replayT) continue;
    const a = replay[i - 1], b = replay[i];
    const span = Math.max(0.0001, b.t - a.t);
    const mix = THREE.MathUtils.clamp((replayT - a.t) / span, 0, 1);
    return {
      t: THREE.MathUtils.lerp(a.t, b.t, mix),
      x: THREE.MathUtils.lerp(a.x, b.x, mix),
      y: THREE.MathUtils.lerp(a.y, b.y, mix),
      z: THREE.MathUtils.lerp(a.z, b.z, mix),
      rx: lerpAngle(a.rx || 0, b.rx || 0, mix),
      ry: lerpAngle(a.ry || 0, b.ry || 0, mix),
      rz: lerpAngle(a.rz || 0, b.rz || 0, mix),
    };
  }
  return Object.assign({}, last);
}

function clearKillCamTransientFx() {
  FX.streaks.clear();
  FX.dust.clear();
  FX.casings.clear();
  for (const t of FX.tracers) { t.ttl = 0; t.line.visible = false; }
  for (const s of FX.sparks) { s.ttl = 0; s.sp.visible = false; }
  for (const f of FX.fires) { f.ttl = 0; f.sp.visible = false; }
  muzzleLight.intensity = 0;
}

function createKillCamThrowable(event) {
  if (!event || !event.throwableDef || !event.trajectory || !event.trajectory.length) return null;
  const mesh = buildGrenadeMesh(event.throwableDef);
  // The real trajectory and rotation are preserved; only the replay proxy is
  // enlarged slightly so a hand-sized frag remains legible from the shoulder
  // camera as it leaves the thrower and crosses the map.
  mesh.scale.setScalar(2.15);
  const highlight = new THREE.Mesh(
    new THREE.SphereGeometry(0.13, 8, 6),
    new THREE.MeshBasicMaterial({
      color: 0xffd35c, wireframe: true, transparent: true, opacity: 0.82,
      depthWrite: false,
    }));
  highlight.position.y = 0.085;
  mesh.add(highlight);
  mesh.visible = false;
  G.scene.add(mesh);
  _killCamThrowable = mesh;
  return {
    mesh,
    replay: event.trajectory.map(f => Object.assign({}, f)),
    explosion: event.explosion.clone(),
    highlight,
    exploded: false,
  };
}

function applyReplayFrameToMesh(mesh, frame, replayT, fall = 0, weaponOverride = null) {
  if (!mesh || !frame) return;
  if (typeof setSoldierWeapon === 'function')
    setSoldierWeapon(mesh, weaponOverride || frame.weaponName);
  fall = Math.max(fall, frame.fall || 0);
  mesh.visible = true;
  mesh.position.set(frame.x, frame.y, frame.z);
  mesh.rotation.set(-Math.PI * 0.5 * fall, frame.meshYaw || 0, 0);
  const ud = mesh.userData || {};
  if (ud.body) {
    poseSoldier(ud, frame.crouchAmt || 0, frame.proneAmt || 0,
      frame.pitch || 0, frame.sprinting, frame.flash ? 1 : 0, frame.adsAmt || 0);
    ud.body.rotation.x = -0.16 * (frame.throwAmt || 0);
  }
  if (ud.gun) ud.gun.visible = (frame.throwAmt || 0) < 0.08;
  const moving = (frame.speedNow || 0) > 0.5 && fall <= 0;
  animateStride(ud, (frame.t || replayT) * (frame.sprinting ? 13 : 9),
    moving ? frame.speedNow : 0, frame.sprinting, frame.crouchAmt || 0, frame.proneAmt || 0);
  if (ud.flash) {
    ud.flash.visible = !!frame.flash;
    if (ud.flash.visible) ud.flash.rotation.z = ((frame.t || replayT) * 31) % (Math.PI * 2);
  }
}

function combatantEyeHeight(ent) {
  if (ent && ent.isPlayer) return eyeHeight();
  return 1.62;
}

function combatantChestPoint(ent) {
  if (!ent) return null;
  const y = typeof entityChestY === 'function' ? entityChestY(ent) : ent.pos.y + 1.2;
  return new THREE.Vector3(ent.pos.x, y, ent.pos.z);
}

function combatantReplayWeapon(ent) {
  if (!ent) return '';
  if (ent.isPlayer) return curW().def.name;
  return ent.weapon ? ent.weapon.name : '';
}

function restorePlayerViewModel(visible = true) {
  if (visible && player.weapons && player.weapons.length) buildViewModel(curW().def);
  else releaseViewModel();
  vmRoot.visible = visible;
  vmKnife.visible = false;
  document.getElementById('scopeOverlay').classList.add('hidden');
}

function replayFrameForCombatant(ent, t = G.time, aimPoint = null) {
  const eye = new THREE.Vector3(ent.pos.x, ent.pos.y + combatantEyeHeight(ent), ent.pos.z);
  let yaw = ent.isPlayer ? (ent.yaw || 0) : botYawToCameraYaw(ent.yaw);
  let pitch = ent.pitch || 0;
  const targetPoint = aimPoint || (!ent.isPlayer && ent.target && ent.target.alive ? combatantChestPoint(ent.target) : null);
  if (targetPoint) {
    const a = cameraAnglesToPoint(eye, targetPoint);
    yaw = a.yaw;
    pitch = a.pitch;
  }
  const throwAge = typeof ent.lastGrenadeThrowTime === 'number'
    ? t - ent.lastGrenadeThrowTime : Infinity;
  return {
    t,
    x: ent.pos.x,
    y: ent.pos.y,
    z: ent.pos.z,
    yaw,
    meshYaw: ent.isPlayer ? (ent.yaw || 0) + Math.PI : (ent.yaw || 0),
    pitch,
    adsAmt: ent.adsAmt || 0,
    fov: ent.isPlayer ? G.camera.fov : UI.settings.fov,
    weaponName: combatantReplayWeapon(ent),
    speedNow: ent.speedNow || 0,
    crouchAmt: ent.crouchAmt || 0,
    proneAmt: ent.proneAmt || 0,
    sprinting: !!ent.sprinting,
    flash: typeof ent.lastShotTime === 'number' && t >= ent.lastShotTime && t - ent.lastShotTime <= 0.08,
    throwAmt: throwAge >= 0 && throwAge <= 0.55 ? Math.sin(throwAge / 0.55 * Math.PI) : 0,
    fall: ent._replayDeathT === undefined ? 0 : _ss((t - ent._replayDeathT) / 0.35),
  };
}

function recordCombatantReplayFrame(ent, t = G.time) {
  if (!ent || !ent.pos) return;
  if (!ent._replay) ent._replay = [];
  ent._replay.push(replayFrameForCombatant(ent, t));
  const minT = G.time - KILLCAM_BUFFER;
  while (ent._replay.length && ent._replay[0].t < minT) ent._replay.shift();
}

function noteReplayDeath(ent) {
  if (!ent || !ent.pos) return;
  ent._replayDeathT = G.time;
  ent._replayDeathUntil = G.time + KILLCAM_BUFFER;
  recordCombatantReplayFrame(ent, G.time);
}

function recordReplayFrames(dt) {
  if (!G.combatants) return;
  for (const ent of G.combatants) {
    if (!ent || !ent.pos) continue;
    if (ent.alive) {
      ent._replayDeathT = undefined;
      ent._replayDeathUntil = undefined;
      recordCombatantReplayFrame(ent);
    } else if (ent._replayDeathUntil !== undefined && G.time <= ent._replayDeathUntil) {
      recordCombatantReplayFrame(ent);
    }
  }
}

function createKillCamVictim() {
  killCamCleanupVictim();
  if (typeof buildSoldierMesh !== 'function' || !G.scene) return null;
  const mesh = buildSoldierMesh(player.team, 'YOU', false, combatantReplayWeapon(player));
  mesh.position.copy(player.pos);
  mesh.rotation.set(0, (player.yaw || 0) + Math.PI, 0);
  poseSoldier(mesh.userData, player.crouchAmt, player.proneAmt, player.pitch, player.sprinting, 0, player.adsAmt);
  animateStride(mesh.userData, 0, 0, false, player.crouchAmt, player.proneAmt);
  mesh.visible = true;
  G.scene.add(mesh);
  _killCamVictim = mesh;
  return mesh;
}

function updateKillCamYouMarker() {
  if (!_killCam || !_killCam.victim) {
    UI.hideKillCamYouMarker();
    return;
  }
  const p = _killCam.victim.position;
  _killCamMarker.set(p.x, p.y + 2.25, p.z).project(G.camera);
  const visible = _killCamMarker.z >= -1 && _killCamMarker.z <= 1;
  const pad = 24;
  const x = THREE.MathUtils.clamp((_killCamMarker.x * 0.5 + 0.5) * window.innerWidth, pad, window.innerWidth - pad);
  const y = THREE.MathUtils.clamp((-_killCamMarker.y * 0.5 + 0.5) * window.innerHeight - 10, pad, window.innerHeight - pad);
  UI.updateKillCamYouMarker(Math.round(x), Math.round(y), visible);
}

function buildLethalReplayFrame(attacker, weaponName, shot) {
  const aimPoint = shot && shot.aim ? shot.aim : combatantChestPoint(player);
  const f = replayFrameForCombatant(attacker, G.time, aimPoint);
  f.weaponName = weaponName || f.weaponName;
  f.lethal = true;
  f.aim = aimPoint ? aimPoint.clone() : null; // where the fatal round landed
  return f;
}

function killCamReplayWindow(attacker, lethalFrame, startT) {
  const replay = combatantReplayWindow(attacker, startT, G.time, lethalFrame);
  return replay;
}

function combatantReplayWindow(ent, startT, endT, finalFrame = null) {
  const replay = ent && ent._replay && ent._replay.length
    ? ent._replay
        .filter(f => f.t >= startT && f.t <= endT)
        .map(f => Object.assign({}, f))
    : [];
  if (!finalFrame) return replay;
  if (!replay.length || replay[replay.length - 1].t < finalFrame.t) replay.push(finalFrame);
  else replay[replay.length - 1] = finalFrame;
  return replay;
}

function buildKillCamActors(attacker, startT, endT, lethalWeaponName) {
  const actors = [];
  for (const b of G.bots || []) {
    if (!b || !b.mesh) continue;
    const deathInWindow = !b.alive && b._replayDeathT !== undefined &&
      b._replayDeathT <= endT && (b._replayDeathUntil || b._replayDeathT) >= startT;
    const finalFrame = deathInWindow ? replayFrameForCombatant(b, endT) : null;
    const replay = combatantReplayWindow(b, startT, endT, finalFrame);
    if (replay.length) actors.push({
      ent: b,
      mesh: b.mesh,
      replay,
      // The killer carries the weapon named by the lethal event throughout
      // the replay. This prevents a later/current loadout or generic mesh from
      // rewriting what the player was actually killed by.
      weaponOverride: b === attacker ? lethalWeaponName : null,
    });
  }
  return actors;
}

function startKillCam(attacker, weaponName, shot) {
  if (!attacker || !attacker.pos || !(G.mode || MODES.tdm).respawn) return false;
  const throwableEvent = shot && shot.kind === 'throwable' ? shot : null;
  const lethalFrame = buildLethalReplayFrame(attacker, weaponName, shot);
  // A bot frag uses its full 3.6-second fuse, slightly longer than the normal
  // firearm pre-roll. Start at the actual release so the throw is never cut.
  const startT = throwableEvent
    ? throwableEvent.thrownT
    : G.time - KILLCAM_PRE_ROLL;
  const replay = killCamReplayWindow(attacker, lethalFrame, startT);
  const endT = lethalFrame.t + KILLCAM_POST_ROLL;
  const victim = createKillCamVictim();
  const victimFinalFrame = replayFrameForCombatant(player, lethalFrame.t);
  const victimReplay = combatantReplayWindow(player, startT, lethalFrame.t, victimFinalFrame);
  const actorWeaponName = throwableEvent ? combatantReplayWeapon(attacker) : weaponName;
  const actors = buildKillCamActors(attacker, startT, lethalFrame.t, actorWeaponName);
  const shotDef = weaponDefForKillName(weaponName) || attacker.weapon || null;
  const melee = !throwableEvent && !!(attacker.weapon && attacker.weapon.melee);
  if (throwableEvent) clearKillCamTransientFx();
  const throwable = createKillCamThrowable(throwableEvent);
  _killCam = {
    t: KILLCAM_DUR,
    elapsed: 0,
    killer: attacker,
    replay,
    actors,
    startT,
    endT,
    lethalT: lethalFrame.t,
    pos: attacker.pos.clone(),
    yaw: lethalFrame.yaw,
    pitch: lethalFrame.pitch,
    weaponName,
    intel: killerIntelLine(attacker), // #15: killer's condition at the fatal moment
    victim,
    victimReplay,
    aim: lethalFrame.aim,                                    // fatal-round impact point
    shotModel: (shotDef && (shotDef.audio || shotDef.model)) || 'ar',
    suppressed: !!(attacker.weapon && attacker.weapon.suppressed),
    melee,
    ballistic: !throwableEvent && !melee && !!(shot && shot.origin && shot.aim),
    throwable,
    shotTimer: 0,                                            // cadence accumulator for the fatal burst
  };
  G.state = 'killcam';
  player.respawnT = KILLCAM_DUR;
  // The replay owns combatant mesh transforms until cleanup. Bots with
  // recorded frames, including the killer, are shown moving through their
  // historical positions; bots without frames stay hidden instead of freezing
  // at their post-kill location.
  _killCamHiddenBots = G.bots.map(b => ({ bot: b, visible: !!(b.mesh && b.mesh.visible) }));
  const replayBots = new Set(actors.map(a => a.ent));
  for (const b of G.bots) if (b.mesh) b.mesh.visible = replayBots.has(b);
  vmRoot.visible = false;
  vmKnife.visible = false;
  document.getElementById('scopeOverlay').classList.add('hidden');
  UI.show('hud');
  UI.showKillCam(attacker.name, weaponName, KILLCAM_DUR);
  return true;
}

function finishKillCam(attacker, weaponName) {
  const intelLine = _killCam ? _killCam.intel : null; // #15: read before the state dies
  _killCam = null;
  killCamCleanupVictim();
  restorePlayerViewModel(true);
  MAIN.applyFov();
  UI.hideKillCam();
  G.state = 'dead';
  player.respawnT = (G.mode || MODES.tdm).respawn ? 1.0 : Infinity;
  document.exitPointerLock && document.exitPointerLock();
  UI.renderSpawnScreen(`KILLED BY ${attacker ? attacker.name : '?'}  [${weaponName}]`, intelLine);
  UI.setRespawnCountdown(player.respawnT);
  UI.show('spawnScreen');
}

function updateKillCam(dt) {
  if (!_killCam) return;
  _killCam.t -= dt;
  _killCam.elapsed += dt;
  const killer = _killCam.killer;
  const replay = _killCam.replay || [];
  const u = THREE.MathUtils.clamp(_killCam.elapsed / KILLCAM_DUR, 0, 1);
  const replayT = THREE.MathUtils.lerp(_killCam.startT, _killCam.endT, u);
  let f = sampleReplayFrame(replay, replayT);
  const victimFrame = sampleReplayFrame(_killCam.victimReplay, replayT);
  if (_killCam.victim && victimFrame) {
    const fall = THREE.MathUtils.clamp((replayT - _killCam.lethalT) / KILLCAM_POST_ROLL, 0, 1);
    applyReplayFrameToMesh(_killCam.victim, victimFrame, replayT, _ss(fall));
  }
  for (const actor of _killCam.actors || [])
    applyReplayFrameToMesh(actor.mesh, sampleReplayFrame(actor.replay, replayT), replayT, 0, actor.weaponOverride);
  const throwable = _killCam.throwable;
  if (throwable) {
    const grenadeFrame = sampleThrowableReplayFrame(throwable.replay, replayT);
    if (grenadeFrame && replayT < _killCam.lethalT) {
      throwable.mesh.visible = true;
      throwable.mesh.position.set(grenadeFrame.x, grenadeFrame.y, grenadeFrame.z);
      throwable.mesh.rotation.set(grenadeFrame.rx || 0, grenadeFrame.ry || 0, grenadeFrame.rz || 0);
      const pulse = 1 + Math.sin(replayT * 18) * 0.12;
      throwable.highlight.scale.setScalar(pulse);
    } else {
      throwable.mesh.visible = false;
    }
    if (!throwable.exploded && replayT >= _killCam.lethalT) {
      throwable.exploded = true;
      playFragExplosionFx(throwable.explosion);
    }
  }
  // Third-person chase replay: place the camera behind the killer's recorded
  // movement while keeping the look point on the replayed victim/fatal impact.
  if (f) {
    const yaw = f.yaw || 0;
    const pitch = f.pitch || 0;
    const cosPitch = Math.cos(pitch);
    _killCamForward.set(-Math.sin(yaw) * cosPitch, Math.sin(pitch), -Math.cos(yaw) * cosPitch).normalize();
    _killCamFlatForward.set(_killCamForward.x, 0, _killCamForward.z);
    if (_killCamFlatForward.lengthSq() < 0.0001) _killCamFlatForward.set(0, 0, -1);
    else _killCamFlatForward.normalize();
    _killCamRight.set(-_killCamFlatForward.z, 0, _killCamFlatForward.x);
    _killCamEye.set(f.x, f.y + KILLCAM_EYE_HEIGHT, f.z);
    if (victimFrame) _killCamLook.set(victimFrame.x, victimFrame.y + 1.2, victimFrame.z);
    else if (_killCam.aim) _killCamLook.copy(_killCam.aim);
    else _killCamLook.copy(_killCamEye).addScaledVector(_killCamForward, 12);
    // Where the chase camera wants to sit: behind the killer, shouldered,
    // raised. Left uncollided this pushes straight through walls, so the
    // "killer's view" ends up staring into geometry — negating the killcam.
    _killCamDesired.copy(_killCamEye)
      .addScaledVector(_killCamFlatForward, -KILLCAM_CHASE_DIST)
      .addScaledVector(_killCamRight, KILLCAM_SHOULDER_OFFSET);
    _killCamDesired.y += KILLCAM_CHASE_HEIGHT;
    // Third-person camera collision: sweep from the killer's eye out to the
    // desired spot and pull the lens in to just short of the nearest surface,
    // so it always stays on the killer's side of any wall.
    _killCamOffset.subVectors(_killCamDesired, _killCamEye);
    const camDist = _killCamOffset.length();
    if (camDist > 1e-4) {
      _killCamOffset.divideScalar(camDist);
      const camHit = rayWorld(_killCamEye, _killCamOffset, camDist, G.colliders);
      const reach = camHit ? Math.max(0, camHit.dist - KILLCAM_CAM_MARGIN) : camDist;
      G.camera.position.copy(_killCamEye).addScaledVector(_killCamOffset, reach);
    } else {
      G.camera.position.copy(_killCamDesired);
    }
    G.camera.lookAt(_killCamLook);
    G.camera.fov = f.fov || UI.settings.fov;
    G.camera.updateProjectionMatrix();
  } else {
    G.camera.position.set(_killCam.pos.x, _killCam.pos.y + KILLCAM_EYE_HEIGHT, _killCam.pos.z);
    G.camera.rotation.set(_killCam.pitch || 0, _killCam.yaw || 0, 0);
  }
  // Replay a fatal firearm shot as a short muzzle-flash + tracer burst. Melee
  // and explosive deaths stay out of this branch; throwables own their actual
  // flight and blast replay above.
  if (_killCam.ballistic && _killCam.aim) {
    _killCam.shotTimer -= dt;
    const inBurst = replayT >= _killCam.lethalT - 0.16 && replayT <= _killCam.lethalT + 0.03;
    if (inBurst && _killCam.shotTimer <= 0) {
      _killCam.shotTimer = 0.06;
      const muzzle = _killCamMuzzle.copy(_killCamEye)
        .addScaledVector(_killCamForward, 0.72)
        .addScaledVector(_killCamRight, 0.12);
      muzzle.y -= 0.12;
      fxTracer(muzzle, _killCam.aim);
      fxSpark(_killCam.aim, false, 0.28);
      muzzleLight.position.set(.12,-.12,-.72);
      muzzleLight.intensity = _killCam.suppressed ? .32 : 1.4;
      AudioSys.shot(_killCam.shotModel, 0, 0, _killCam.suppressed);
    }
  }
  muzzleLight.intensity = Math.max(0, muzzleLight.intensity - dt * 22);
  updateKillCamYouMarker();
  UI.updateKillCam(_killCam.t);
  if (_killCam.t <= 0) finishKillCam(killer, _killCam.weaponName);
}
