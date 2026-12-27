// throwables.js - extracted verbatim from js/main.js (lines 3925-4081, lines 4084-5247).
// Loaded before js/main.js in index.html; keep that script order.
// ---------- throwables (#6): shared framework for frag/stun/smoke ----------
// One equipment kind per life (player.equip), thrown with [F]. A thrown
// grenade is a small AABB projectile: gravity + axis-separated sweeps
// against the world colliders that reflect instead of stop (bounce), a
// fuse, then the kind's detonate(). Frag is the first kind: radial damage
// with distance falloff, blocked by walls (losClear), COD-style — hurts
// enemies (credited to the thrower) and the thrower (uncredited, so no
// friendly-kill score), never teammates.
// #16a: each throwable carries its loadout `slot` — 'lethal' ([F]) or
// 'tactical' ([T]). A class picks one per slot (or NONE); the tactical slot
// is a real stun-vs-smoke choice. The old always-on third smoke slot is gone.
const THROWABLES = {
  frag: {
    name: 'FRAG', slot: 'lethal', unlockLevel: 1, // P12: starter lethal
    count: 2, fuse: 3.6, radius: 7, dmg: 125, minDmg: 25,
    color: 0x3d4a33, throwSpeed: 15, throwUp: 3.4,
    detonate: fragDetonate,
  },
  // P42: semtex — the sticky lethal. First surface OR combatant contact
  // pins it; stuck to a combatant it rides them and kills through any
  // cover (they're wearing it — fragDetonate handles that up front).
  // noCookOff like the stun: the fuse holds in hand and burns a fixed
  // 2.25 s from release. The trade vs the frag: no cooking and no bounce
  // control, for stick certainty and a slightly tighter blast (r6 vs 7).
  // model: 'semtex' = squat tan body + red arming light, reads vs frag.
  semtex: {
    name: 'SEMTEX', slot: 'lethal', unlockLevel: 15, // P14: provisional table L15
    count: 2, fuse: 2.25, radius: 6, dmg: 125, minDmg: 25,
    sticky: true, noCookOff: true, model: 'semtex',
    color: 0x6f5f38, throwSpeed: 15, throwUp: 3.4,
    detonate: fragDetonate,
  },
  // P43: C4 — the remote charge. Short heavy lob, sticks like the semtex
  // (same sticky path), and its Infinity fuse never burns down: it fires
  // only on the manual trigger — pressing the lethal key again while the
  // charge is out (detonateRemoteCharges on the keydown path). Single
  // charge, despawns with its owner's death. Player-only; bots never
  // place one. model: 'c4' = flat olive slab + antenna.
  c4: {
    name: 'C4', slot: 'lethal', unlockLevel: 8,
    count: 1, fuse: Infinity, radius: 7, dmg: 125, minDmg: 25,
    sticky: true, remote: true, noCookOff: true, model: 'c4',
    color: 0x4a5230, throwSpeed: 9, throwUp: 2.6,
    detonate: fragDetonate,
  },
  // P44: claymore — the placed proximity mine. A stubby toss that plants
  // upright on its first floor rest, facing where the owner aimed at
  // placement. An ENEMY entering the tripRange/60-degree cone in front
  // (LOS-checked) starts the tripDelay beep window — the classic
  // sprint-past counterplay — then a directional blast: frag falloff in
  // the frontal arc only, nothing behind the faceplate. Owner/teammates
  // never trip it. Persists through owner death as area denial; the next
  // placement replaces it (one active per owner). Player-only; bots
  // never place one. model: 'claymore' = slab on prongs, green blink.
  claymore: {
    name: 'CLAYMORE', slot: 'lethal', unlockLevel: 11,
    count: 1, fuse: Infinity, radius: 5, dmg: 125, minDmg: 25,
    plants: true, proximity: true, noCookOff: true, model: 'claymore',
    tripRange: 3.5, tripDot: 0.866, tripDelay: 0.35, // dot = cos(30°) half-angle
    color: 0x55603c, throwSpeed: 4, throwUp: 1.6,
    detonate: claymoreDetonate,
  },
  // P45: throwing knife — the lethal-slot humiliation pick. NOT grenade
  // physics: startCooking short-circuits on def.knife into an instant
  // flat throw that delegates to the tomahawk engine (throwKnife pushes
  // into _tomahawks with kind:'knife') — same per-step body sweep (any
  // direct hit is an instant kill), same stick-on-first-contact, same
  // walk-over ground pickup, which restores this slot's count instead of
  // the tomahawk weapon slot. No fuse, no blast, and it never enters
  // _throwables, so the danger arrow can't see it. dmg/radius here are
  // display-only; the kill is the engine's 9999. Kills demote in Gun
  // Game like KNIFE/TOMAHAWK (it's a humiliation kill).
  throwingknife: {
    name: 'THROWING KNIFE', slot: 'lethal', unlockLevel: 14,
    count: 1, fuse: Infinity, radius: 0, dmg: 135, minDmg: 135,
    knife: true, noCookOff: true,
    color: 0x8a9096, throwSpeed: 27, throwUp: 1.6,
    detonate: null, // never detonates — it never enters _throwables
  },
  // stun: zero damage — anyone caught in the radius with a clear line to
  // the bang is stunned; duration scales with proximity (stunMax at
  // ground zero, stunMin at the edge). Short fuse so it pops near where
  // it lands. Tactical slot: thrown with [T], frags keep [F].
  // noCookOff: a real flashbang can't cook off — the fuse holds while in
  // hand ([T] holds forever) and only burns after release.
  // model: 'flashbang' gives it its own mesh (cylinder, no bulge) so it
  // reads as a stun in flight, not a recolored frag.
  stun: {
    name: 'STUN', slot: 'tactical', unlockLevel: 1, // P12: starter tactical
    count: 2, fuse: 1.8, radius: 8, dmg: 0, minDmg: 0,
    stunMax: 4, stunMin: 1.2, noCookOff: true, model: 'flashbang',
    color: 0x5a6a72, throwSpeed: 17, throwUp: 3.0,
    detonate: stunDetonate,
  },
  // smoke: no damage — the pop spawns a lingering cloud (radius here is
  // the cloud's, not a blast's) that blocks sight lines both ways via
  // smokeBlocked. Own slot on [E]; one per life, it's strong cover.
  smoke: {
    name: 'SMOKE', slot: 'tactical', unlockLevel: 5, // P14: provisional table L5
    count: 1, fuse: 1.5, radius: 4.5, dmg: 0, minDmg: 0,
    smokeDur: 8,
    color: 0x4a5346, throwSpeed: 15, throwUp: 3.2,
    detonate: smokeDetonate,
  },
  // P49: decoy — the misinformation tactical. No blast at all: it lands,
  // arms on its first rest (plants-style, no fuse — Infinity never burns),
  // and for ~8 s emits jittered fake gunshots. Each emit pops a muffled
  // shot sound and calls hearShot(radius 25) on the bots — hearShot's own
  // guards do the rest: engaged bots (this.target set) never re-path off
  // it, un-engaged enemies walk over to investigate a firefight that
  // isn't there. Ends silently and despawns. Player-only; bots never
  // throw tacticals. model: 'decoy' = stubby can + amber blink.
  decoy: {
    name: 'DECOY', slot: 'tactical', unlockLevel: 6,
    count: 1, fuse: Infinity, radius: 0, dmg: 0, minDmg: 0,
    decoy: true, decoyDur: 8, noCookOff: true, model: 'decoy',
    color: 0x6a5c3a, throwSpeed: 15, throwUp: 3.2,
    detonate: null, // never detonates — the emitter branch removes it
  },
  // P51: snapshot — the recon tactical. Pops on a short fuse (cookable,
  // like the smoke) and marks every enemy within 14 m — THROUGH WALLS,
  // radius-only, no LOS gate (documented balance decision: the ball IS
  // the lever, a whiffed throw reveals nobody) — as live minimap dots
  // for pingDur seconds (drawMinimap reads b.pos each frame, so the
  // marks track movement). Victims learn nothing but the pop's sound;
  // bots don't read minimaps, so the ignorance is symmetric. Player-only;
  // bots never throw tacticals. Distinct teal body, default silhouette.
  snapshot: {
    name: 'SNAPSHOT', slot: 'tactical', unlockLevel: 9,
    count: 1, fuse: 1.5, radius: 14, dmg: 0, minDmg: 0,
    pingDur: 5,
    color: 0x3e6a6e, throwSpeed: 15, throwUp: 3.2,
    detonate: snapDetonate,
  },
  // P48: flashbang — blinds instead of freezes (the stun distinction:
  // stun = crowd control, see-but-can't-act; flash = denial of
  // information, act-but-can't-see). Same LOS'd blastFactor rule as the
  // stun (radius 9), duration lerp(flashMax..flashMin) by proximity,
  // then FACING-GATED: eyes on the bang take it all, looking away halves
  // it, and smoke between bang and victim blocks it outright (smoke
  // counters flash). Victims keep full movement and look speed — the
  // punishment is whiteout + accuracy, not legs. noCookOff like the
  // stun: real flashbangs don't cook. model: 'ninebang' = brighter
  // twin-band cylinder so it reads apart from the stun in flight.
  flashbang: {
    name: 'FLASHBANG', slot: 'tactical', unlockLevel: 12,
    count: 1, fuse: 1.6, radius: 9, dmg: 0, minDmg: 0,
    flashMax: 3.5, flashMin: 0.8, noCookOff: true, model: 'ninebang',
    color: 0x878e96, throwSpeed: 17, throwUp: 3.0,
    detonate: flashDetonate,
  },
};
const GREN_R = 0.08, GREN_H = 0.16, GREN_BOUNCE = 0.42;
const GREN_GRAVITY = 13;
const GREN_STEP_BOUNCED = 1, GREN_STEP_REST = 2;
const GREN_PREVIEW_DT = 1 / 60, GREN_PREVIEW_POINTS = 64;
const GREN_PREVIEW_ARC_SKIP = 0.08;
const GREN_THROW_FORWARD = 0.28, GREN_THROW_RIGHT = 0.34;
const _throwables = [];
const _blastAt = new THREE.Vector3();
const _victimAt = new THREE.Vector3();
const _fragDangerForward = new THREE.Vector3();
const _fragDangerRight = new THREE.Vector3();
const _fragDangerDelta = new THREE.Vector3();
let _grenadePreview = null;
const _grenPreviewPos = new THREE.Vector3();
const _grenPreviewVel = new THREE.Vector3();
const _grenPreviewDir = new THREE.Vector3();
const _grenThrowRight = new THREE.Vector3();
const _grenWorldUp = new THREE.Vector3(0, 1, 0);

// Branched on the def's model, not a kind check (defs carry behavior):
// default is the frag/smoke sphere-and-cap silhouette; 'flashbang' is the
// stun's — straight cylinder body, lighter band, dark top cap.
function buildGrenadeMesh(def) {
  const g = new THREE.Group();
  if (def.model === 'claymore') {
    // "FRONT TOWARD ENEMY": slab on splayed prongs, green ready blink on
    // the face. Local +z is the watched direction (rotation.y = facingYaw).
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.08, 0.03),
      new THREE.MeshLambertMaterial({ color: def.color }));
    body.position.y = 0.1;
    g.add(body);
    for (const s of [-1, 1]) {
      const prong = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.1, 5),
        new THREE.MeshLambertMaterial({ color: 0x2c3128 }));
      prong.position.set(s * 0.045, 0.045, 0);
      prong.rotation.z = s * 0.35;
      g.add(prong);
    }
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.012, 5, 4),
      new THREE.MeshBasicMaterial({ color: 0x46ff58 }));
    light.position.set(0, 0.125, 0.018);
    g.add(light);
    g.userData.blinkLight = light;
    return g;
  }
  if (def.model === 'c4') {
    // flat olive slab + antenna — reads as a planted charge, not a grenade
    const slab = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.055, 0.11),
      new THREE.MeshLambertMaterial({ color: def.color }));
    slab.position.y = 0.03;
    g.add(slab);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.09, 5),
      new THREE.MeshLambertMaterial({ color: 0x22261f }));
    ant.position.set(0.055, 0.1, 0.03);
    g.add(ant);
    return g;
  }
  if (def.model === 'semtex') {
    // squat puck + always-bright red arming light — sticky, not a frag
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6),
      new THREE.MeshLambertMaterial({ color: def.color }));
    body.scale.y = 0.85;
    body.position.y = 0.07;
    g.add(body);
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.024, 6, 5),
      new THREE.MeshBasicMaterial({ color: 0xff2e1f }));
    light.position.y = 0.135;
    g.add(light);
    return g;
  }
  if (def.model === 'decoy') {
    // stubby can + amber status light (blinks while emitting) — smaller
    // than the stun's cylinder so it reads as a gadget, not a grenade
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.11, 10),
      new THREE.MeshLambertMaterial({ color: def.color }));
    body.position.y = 0.055;
    g.add(body);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.025, 10),
      new THREE.MeshLambertMaterial({ color: 0x33382c }));
    cap.position.y = 0.115;
    g.add(cap);
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 5),
      new THREE.MeshBasicMaterial({ color: 0xffb03a }));
    light.position.y = 0.14;
    g.add(light);
    g.userData.blinkLight = light;
    return g;
  }
  if (def.model === 'ninebang') {
    // P48: brighter steel cylinder with TWIN dark vent bands — twin bands
    // vs the stun's single light one is the in-flight tell
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.17, 10),
      new THREE.MeshLambertMaterial({ color: def.color }));
    body.position.y = 0.085;
    g.add(body);
    for (const y of [0.06, 0.115]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.051, 0.051, 0.028, 10),
        new THREE.MeshLambertMaterial({ color: 0x2b3036 }));
      band.position.y = y;
      g.add(band);
    }
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 8),
      new THREE.MeshLambertMaterial({ color: 0x1f2429 }));
    cap.position.y = 0.19;
    g.add(cap);
    return g;
  }
  if (def.model === 'flashbang') {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.16, 10),
      new THREE.MeshLambertMaterial({ color: def.color }));
    body.position.y = 0.08;
    g.add(body);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.053, 0.053, 0.035, 10),
      new THREE.MeshLambertMaterial({ color: 0x9fb2c0 }));
    band.position.y = 0.11;
    g.add(band);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.045, 8),
      new THREE.MeshLambertMaterial({ color: 0x2f363c }));
    cap.position.y = 0.182;
    g.add(cap);
    return g;
  }
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6),
    new THREE.MeshLambertMaterial({ color: def.color }));
  body.scale.y = 1.25;
  body.position.y = 0.08;
  g.add(body);
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.05, 0.045),
    new THREE.MeshLambertMaterial({ color: 0x707668 }));
  cap.position.y = 0.17;
  g.add(cap);
  return g;
}

// Throwable replay is captured independently from the live mesh because the
// live grenade is removed before its blast can start a kill cam. Frames are
// time-based like combatant replay, so bounces and rests survive frame-rate
// changes and the kill cam can begin at the real release instead of inventing
// a straight projectile path after the fact.
function recordThrowableReplayFrame(t, at = G.time) {
  if (!t || !t.pos || !t.mesh) return;
  if (!t.replay) t.replay = [];
  const frame = {
    t: at,
    x: t.pos.x, y: t.pos.y, z: t.pos.z,
    rx: t.mesh.rotation.x, ry: t.mesh.rotation.y, rz: t.mesh.rotation.z,
  };
  const last = t.replay[t.replay.length - 1];
  if (last && Math.abs(last.t - at) < 1e-5) t.replay[t.replay.length - 1] = frame;
  else t.replay.push(frame);
  const minT = G.time - KILLCAM_BUFFER;
  while (t.replay.length && t.replay[0].t < minT) t.replay.shift();
}

function beginThrowableReplay(t) {
  t.thrownT = G.time;
  t.replay = [];
  recordThrowableReplayFrame(t, G.time);
  return t;
}

function throwableReplayEvent(t) {
  recordThrowableReplayFrame(t, G.time);
  return {
    kind: 'throwable',
    throwableDef: t.def,
    thrownT: t.thrownT === undefined ? G.time : t.thrownT,
    explodedT: G.time,
    trajectory: (t.replay || []).map(f => Object.assign({}, f)),
    aim: t.pos.clone(),
    explosion: t.pos.clone(),
  };
}

function initGrenadePreview(scene) {
  const group = new THREE.Group();
  group.visible = false;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.43, 40),
    new THREE.MeshBasicMaterial({
      color: 0x9eff8c, transparent: true, opacity: 0.88,
      depthWrite: false, side: THREE.DoubleSide,
    }));
  ring.rotation.x = -Math.PI / 2;
  group.add(ring);

  const positions = new Float32Array(GREN_PREVIEW_POINTS * 3);
  const dotsGeo = new THREE.BufferGeometry();
  dotsGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  dotsGeo.setDrawRange(0, 0);
  const dots = new THREE.Points(dotsGeo, new THREE.PointsMaterial({
    color: 0xdfffd6, size: 4.5, transparent: true, opacity: 0.62,
    depthWrite: false, sizeAttenuation: false,
  }));
  group.add(dots);
  scene.add(group);
  _grenadePreview = { group, ring, dots, positions };
}

function setPlayerThrowableLaunch(out, dir) {
  G.camera.getWorldDirection(dir);
  _grenThrowRight.crossVectors(dir, _grenWorldUp);
  if (_grenThrowRight.lengthSq() < 1e-5) _grenThrowRight.set(1, 0, 0);
  else _grenThrowRight.normalize();
  return out.set(player.pos.x, player.pos.y + eyeHeight() - 0.12, player.pos.z)
    .addScaledVector(_grenThrowRight, GREN_THROW_RIGHT)
    .addScaledVector(dir, GREN_THROW_FORWARD);
}

function spawnThrowable(def, fuse, speed, up) {
  const dir = G.camera.getWorldDirection(_shotDir);
  const pos = setPlayerThrowableLaunch(new THREE.Vector3(), dir);
  const vel = new THREE.Vector3().copy(dir).multiplyScalar(speed);
  vel.y += up; // lob arc
  const mesh = buildGrenadeMesh(def);
  mesh.position.copy(pos);
  G.scene.add(mesh);
  const t = beginThrowableReplay({ def, mesh, pos, vel, fuse,
    spin: 5 + Math.random() * 3, sinceBounce: 0 });
  // P44: a planting def remembers the aim direction at placement — the
  // planted mine watches (and blasts) along this horizontal facing
  if (def.plants) {
    const fl = Math.hypot(dir.x, dir.z) || 1;
    t.facingX = dir.x / fl;
    t.facingZ = dir.z / fl;
    t.facingYaw = Math.atan2(t.facingX, t.facingZ);
  }
  _throwables.push(t);
}

// #16b: a bot lobs a throwable at aimPos. Bots don't cook (instant throw),
// so it spawns with the full fuse. A ballistic solve picks the launch
// velocity that lands the grenade near aimPos over a distance-scaled flight
// time; skill-scaled scatter keeps low tiers from being pinpoint mortars.
// owner=bot on the throwable routes credit/damage through fragDetonate.
function spawnBotThrowable(bot, kind, aimPos) {
  const def = THROWABLES[kind];
  if (!def) return;
  const from = new THREE.Vector3(bot.pos.x, bot.pos.y + 1.45, bot.pos.z);
  // scatter grows as accuracy drops (recruits ~±2 m, veterans ~±0.5 m)
  const spread = (1.0 - Math.min(0.9, bot.skill.acc || 0.15)) * 2.2;
  const ax = aimPos.x + (Math.random() - 0.5) * spread;
  const az = aimPos.z + (Math.random() - 0.5) * spread;
  const dx = ax - from.x, dz = az - from.z;
  const D = Math.hypot(dx, dz) || 0.001;
  const T = THREE.MathUtils.clamp(D / 13 + 0.4, 0.55, 1.7); // longer throws hang longer
  const g = 13; // matches updateThrowables gravity
  const vh = D / T;                                   // horizontal speed
  const vy = ((aimPos.y - from.y) + 0.5 * g * T * T) / T; // vertical lob
  const vel = new THREE.Vector3(dx / D * vh, vy, dz / D * vh);
  const mesh = buildGrenadeMesh(def);
  mesh.position.copy(from);
  G.scene.add(mesh);
  bot.lastGrenadeThrowTime = G.time;
  _throwables.push(beginThrowableReplay({ def, mesh, pos: from.clone(), vel, fuse: def.fuse,
    spin: 5 + Math.random() * 3, sinceBounce: 0, owner: bot }));
  AudioSys.throwWhoosh();
}

// COD-style cooking: key down pulls the pin (committed — the grenade is
// spent and its fuse burns in hand), key up throws with the remaining
// fuse. Cook too long and it detonates in hand; dying mid-cook drops it.
// The two slots share one pair of hands — 'lethal' ([F]), 'tactical' ([T])
// — so only one grenade cooks at a time. An empty slot's kind is null, so
// startCooking no-ops on it (THROWABLES[null] is undefined).
const EQUIP_SLOTS = {
  lethal:   { kind: 'equip',    left: 'equipLeft' },
  tactical: { kind: 'equipTac', left: 'equipTacLeft' },
};
function startCooking(slot = 'lethal') {
  if (G.state !== 'playing' || !player.alive) return;
  const fields = EQUIP_SLOTS[slot];
  const kind = player[fields.kind];
  const def = THROWABLES[kind];
  if (!def || player[fields.left] <= 0 || player.cooking !== null) return;
  if (player.throwT > 0 || player.switchT > 0 || player.meleeT > 0.33) return;
  // P45: a knife doesn't cook or lob — it leaves flat on the keydown
  // (throwKnife delegates flight/kill/pickup to the tomahawk engine)
  if (def.knife) {
    player[fields.left]--;
    throwKnife();
    return;
  }
  player[fields.left]--;
  player.cooking = def.fuse;
  player.cookKind = kind;
  player.cookSlot = slot;
  AudioSys.pinPull();
}

// slot given: only the keyup matching the cooking slot throws (releasing
// [T] must not lob a frag cooked on [F]); omitted (blur) throws whatever
function releaseThrow(slot) {
  if (player.cooking === null) return;
  if (slot && slot !== player.cookSlot) return;
  const def = THROWABLES[player.cookKind];
  const fuse = player.cooking;
  player.cooking = null;
  player.spawnProtectT = 0; // #18a: throwing ends spawn invuln immediately
  player.throwT = 0.55; // re-throw cooldown; also drives the viewmodel animation
  // P44: one active claymore per owner — a fresh placement replaces the
  // old one (COD rule; also the only way a mine ever leaves before match
  // end, since claymores persist through their owner's death)
  if (def.proximity) removePlayerProximityMines();
  spawnThrowable(def, fuse, def.throwSpeed, def.throwUp);
  AudioSys.throwWhoosh();
}

// P44 cap sweep, shared by releaseThrow and the dying-mid-cook drop so a
// death-dropped claymore can't sidestep the one-per-owner rule
function removePlayerProximityMines() {
  for (let i = _throwables.length - 1; i >= 0; i--) {
    const o = _throwables[i];
    if (o.def.proximity && (o.owner || player) === player) {
      G.scene.remove(o.mesh);
      _throwables.splice(i, 1);
    }
  }
}

// instant pin-pull + lob in one call (DEBUG / tests)
function throwEquipment(slot = 'lethal') { startCooking(slot); releaseThrow(slot); }

// P43: pressing the lethal key with a live C4 out detonates it instead of
// starting another throw (the keydown path tries this first). Fires every
// player-owned remote charge — in flight or stuck. Player-only mechanic;
// bots never place remote charges. Returns true if anything fired.
function detonateRemoteCharges() {
  let fired = false;
  for (let i = _throwables.length - 1; i >= 0; i--) {
    const t = _throwables[i];
    if (!t.def.remote || (t.owner || player) !== player) continue;
    G.scene.remove(t.mesh);
    _throwables.splice(i, 1);
    t.def.detonate(t);
    fired = true;
  }
  return fired;
}

function settleThrowableBounce(v, dt) {
  let result = 0;
  if (-v.y * GREN_BOUNCE < 1.0) { v.y = 0; result |= GREN_STEP_REST; }
  else { v.y *= -GREN_BOUNCE; result |= GREN_STEP_BOUNCED; }
  v.x *= 0.75; v.z *= 0.75;
  if (result & GREN_STEP_REST) {
    const f = Math.max(0, 1 - 4 * dt);
    v.x *= f; v.z *= f;
  }
  return result;
}

function applyThrowableGroundFriction(v, dt) {
  const f = Math.max(0, 1 - 4 * dt);
  v.x *= f; v.z *= f;
}

function bounceOffTurned(box, p, v) {
  const { nx, nz, depth } = box.wayOut(p.x, p.z, GREN_R), into = v.x * nx + v.z * nz;
  p.x += nx * (depth + 0.001); p.z += nz * (depth + 0.001);
  if (into < 0) { v.x -= (1 + GREN_BOUNCE) * into * nx; v.z -= (1 + GREN_BOUNCE) * into * nz; }
}

const _throwFrom = new THREE.Vector3(), _throwNear = [];
// Move in short hops so a fast throw can't skip through a thin wall, against
// only the colliders this step could reach.
function stepThrowableMotion(p, v, dt, colliders) {
  const travel = v.length() * dt, reach = travel + GREN_R + GREN_H + 0.3;
  _throwNear.length = 0;
  for (const c of colliders) {
    if (c.max.x > p.x - reach && c.min.x < p.x + reach && c.max.z > p.z - reach && c.min.z < p.z + reach &&
        c.max.y > p.y - reach && c.min.y < p.y + reach) _throwNear.push(c);
  }
  const hops = Math.min(8, Math.max(1, Math.ceil(travel / 0.07)));
  let result = 0;
  for (let i = 0; i < hops; i++) {
    _throwFrom.copy(p);
    result |= hopThrowable(p, v, dt / hops, _throwNear);
    // wedged between two walls: one pushed it far along the other, so go back
    if (Math.hypot(p.x - _throwFrom.x, p.z - _throwFrom.z) > 0.3) {
      p.copy(_throwFrom);
      v.x *= -GREN_BOUNCE; v.z *= -GREN_BOUNCE;
      result |= GREN_STEP_BOUNCED;
    }
  }
  return result;
}

function hopThrowable(p, v, dt, colliders) {
  let result = 0;
  v.y -= GREN_GRAVITY * dt;
  // resolve out the NEAREST face, not the face behind the velocity: colliders
  // may overlap (e.g. the bus hull slabs), and after the first box flips v a
  // velocity-sign resolve against the second box would eject the grenade out
  // its FAR side — tunneling it through the hull.
  p.x += v.x * dt;
  for (const c of colliders) {
    if (c.max.y <= 0.02) continue;
    if (_boxOverlap(c, p, GREN_R, GREN_H)) {
      if (c.turn) { bounceOffTurned(c, p, v); result |= GREN_STEP_BOUNCED; continue; }
      const lo = c.min.x - GREN_R - 0.001, hi = c.max.x + GREN_R + 0.001;
      if (p.x - lo <= hi - p.x) { p.x = lo; v.x = -Math.abs(v.x) * GREN_BOUNCE; }
      else { p.x = hi; v.x = Math.abs(v.x) * GREN_BOUNCE; }
      result |= GREN_STEP_BOUNCED;
    }
  }
  p.z += v.z * dt;
  for (const c of colliders) {
    if (c.max.y <= 0.02) continue;
    if (_boxOverlap(c, p, GREN_R, GREN_H)) {
      if (c.turn) { bounceOffTurned(c, p, v); result |= GREN_STEP_BOUNCED; continue; }
      const lo = c.min.z - GREN_R - 0.001, hi = c.max.z + GREN_R + 0.001;
      if (p.z - lo <= hi - p.z) { p.z = lo; v.z = -Math.abs(v.z) * GREN_BOUNCE; }
      else { p.z = hi; v.z = Math.abs(v.z) * GREN_BOUNCE; }
      result |= GREN_STEP_BOUNCED;
    }
  }
  const y0 = p.y;
  p.y += v.y * dt;
  for (const c of colliders) {
    if (c.max.y <= 0.02) continue;
    if (_boxOverlap(c, p, GREN_R, GREN_H)) {
      // beside an angled wall rather than above or below it: the next hop slides it out
      if (c.turn && y0 < c.max.y - 0.05 && y0 + GREN_H > c.min.y + 0.05) continue;
      const under = y0 + GREN_H <= c.min.y + 0.02; // came from below, even if another ceiling already turned it
      if (v.y < 0 && !under) { p.y = c.max.y + 0.001; result |= settleThrowableBounce(v, dt); }
      else { p.y = c.min.y - GREN_H - 0.001; if (v.y > 0) v.y *= -GREN_BOUNCE; result |= GREN_STEP_BOUNCED; }
    }
  }
  if (p.y <= 0 && v.y <= 0) {
    p.y = 0;
    if (v.y < 0) result |= settleThrowableBounce(v, dt);
    else { result |= GREN_STEP_REST; applyThrowableGroundFriction(v, dt); }
  }
  return result;
}

function writeGrenadePreviewPoint(gp, pointCount, pos) {
  const j = pointCount * 3;
  gp.positions[j] = pos.x;
  gp.positions[j + 1] = pos.y + 0.025;
  gp.positions[j + 2] = pos.z;
}

function updateGrenadePreview() {
  if (!_grenadePreview) return;
  const gp = _grenadePreview;
  if (G.state !== 'playing' || !player.alive || player.cooking === null) {
    gp.group.visible = false;
    return;
  }
  const def = THROWABLES[player.cookKind];
  if (!def) {
    gp.group.visible = false;
    return;
  }

  setPlayerThrowableLaunch(_grenPreviewPos, _grenPreviewDir);
  _grenPreviewVel.copy(_grenPreviewDir).multiplyScalar(def.throwSpeed);
  _grenPreviewVel.y += def.throwUp;

  let remaining = Math.max(0, player.cooking);
  const maxSteps = Math.min(360, Math.max(0, Math.floor(remaining / GREN_PREVIEW_DT)));
  const sampleEvery = Math.max(1, Math.ceil(maxSteps / (GREN_PREVIEW_POINTS - 1)));
  let pointCount = 0, steps = 0, lastWrite = -1;
  const skipSteps = Math.min(maxSteps, Math.floor(GREN_PREVIEW_ARC_SKIP / GREN_PREVIEW_DT));
  if (skipSteps === 0) {
    writeGrenadePreviewPoint(gp, pointCount++, _grenPreviewPos);
    lastWrite = steps;
  }
  while (remaining > GREN_PREVIEW_DT && steps < 360) {
    remaining -= GREN_PREVIEW_DT;
    steps++;
    const st = stepThrowableMotion(_grenPreviewPos, _grenPreviewVel, GREN_PREVIEW_DT, G.colliders);
    if (steps >= skipSteps && steps % sampleEvery === 0 && pointCount < GREN_PREVIEW_POINTS) {
      writeGrenadePreviewPoint(gp, pointCount++, _grenPreviewPos);
      lastWrite = steps;
    }
    // P42: a sticky pins at first contact — the preview arc stops there.
    // P44: a planting def stops where it would come to rest.
    if (def.sticky && (st & (GREN_STEP_BOUNCED | GREN_STEP_REST))) break;
    if (def.plants && (st & GREN_STEP_REST)) break;
  }
  if (lastWrite !== steps && pointCount < GREN_PREVIEW_POINTS) {
    writeGrenadePreviewPoint(gp, pointCount++, _grenPreviewPos);
  }

  gp.dots.geometry.setDrawRange(0, pointCount);
  gp.dots.geometry.attributes.position.needsUpdate = true;
  gp.ring.position.set(_grenPreviewPos.x, _grenPreviewPos.y + 0.03, _grenPreviewPos.z);
  gp.group.visible = true;
}

function updateThrowables(dt) {
  for (let i = _throwables.length - 1; i >= 0; i--) {
    const t = _throwables[i];
    t.fuse -= dt;
    if (t.fuse <= 0) {
      recordThrowableReplayFrame(t, G.time);
      G.scene.remove(t.mesh);
      _throwables.splice(i, 1);
      t.def.detonate(t);
      continue;
    }
    const p = t.pos, v = t.vel;
    // P42: a stuck semtex skips physics — pinned to a surface, or riding
    // its victim at chest height. A victim who dies mid-ride drops the
    // pin where they fell (stuckTo clears, position freezes).
    if (t.stuck) {
      if (t.stuckTo) {
        if (t.stuckTo.alive) p.set(t.stuckTo.pos.x, t.stuckTo.pos.y + 1.15, t.stuckTo.pos.z);
        else t.stuckTo = null;
      }
      t.mesh.position.copy(p);
      recordThrowableReplayFrame(t, G.time);
      continue;
    }
    // P49: an armed decoy skips physics — blink the amber light and emit
    // jittered fake gunshots on a 0.7–1.2 s timer. Each emit is a muffled
    // pop + a hearShot(25) broadcast; hearShot's own team/alive/!target
    // guards make it enemy-only and never break target acquisition.
    // Timer out: despawn silently (no detonate — there's nothing to blow).
    if (t.decoyActive) {
      const bl = t.mesh.userData.blinkLight;
      if (bl) bl.visible = (G.time % 0.55) < 0.3;
      t.decoyLeft -= dt;
      if (t.decoyLeft <= 0) {
        G.scene.remove(t.mesh);
        _throwables.splice(i, 1);
        continue;
      }
      t.decoyNext -= dt;
      if (t.decoyNext <= 0) {
        t.decoyNext = 0.7 + Math.random() * 0.5;
        const owner = t.owner || player;
        AudioSys.decoyShot(
          Math.hypot(t.pos.x - player.pos.x, t.pos.z - player.pos.z), audioPan(t.pos));
        _blastAt.copy(t.pos);
        for (const b of G.bots) b.hearShot({ pos: _blastAt, team: owner.team }, 25);
      }
      continue;
    }
    // P44: a planted claymore skips physics — blink the ready light, watch
    // the cone, and once tripped burn the short delay then fire
    if (t.planted) {
      const bl = t.mesh.userData.blinkLight;
      if (bl) bl.visible = (G.time % 1.1) < 0.65;
      if (t.tripT !== undefined) {
        t.tripT -= dt;
        if (t.tripT <= 0) {
          G.scene.remove(t.mesh);
          _throwables.splice(i, 1);
          t.def.detonate(t);
        }
        continue;
      }
      const owner = t.owner || player;
      let tripped = null;
      for (const b of G.bots) {
        if (!b.alive || b.team === owner.team) continue;
        if (claymoreSees(t, b.pos)) { tripped = b; break; }
      }
      if (!tripped && owner !== player && player.alive &&
          player.team !== owner.team && claymoreSees(t, player.pos)) tripped = player;
      if (tripped) {
        t.tripT = t.def.tripDelay;
        // the arming click — the audible tell that starts the sprint window
        AudioSys.grenadeBounce(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(p));
      }
      continue;
    }
    t.sinceBounce += dt;
    const step = stepThrowableMotion(p, v, dt, G.colliders);
    // P44: a claymore plants upright on its first floor rest, aimed along
    // the facing captured at placement
    // P49: a decoy arms on its first rest — from here it's a static
    // emitter (branch above). Short randomized lead-in before the first
    // pop so back-to-back throws don't fire in lockstep.
    if (t.def.decoy && (step & GREN_STEP_REST)) {
      t.decoyActive = true;
      t.decoyLeft = t.def.decoyDur;
      t.decoyNext = 0.35 + Math.random() * 0.4;
      v.set(0, 0, 0);
      t.mesh.position.copy(p);
      t.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
      continue;
    }
    if (t.def.plants && (step & GREN_STEP_REST)) {
      t.planted = true;
      v.set(0, 0, 0);
      t.mesh.position.copy(p);
      t.mesh.rotation.set(0, t.facingYaw, 0);
      AudioSys.grenadeBounce(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(p));
      continue;
    }
    // P42: sticky contact — the first combatant OR surface it touches
    // pins it. Combatants are checked as a cylinder around the torso;
    // the thrower can't stick themselves (launch offset starts inside
    // their own cylinder).
    if (t.def.sticky) {
      const owner = t.owner || player;
      let rider = null;
      for (const b of G.bots) {
        // teammates never ride: the stuckTo fast-path pays full damage at
        // detonation, and stickies must honor the no-friendly-fire rule —
        // the grenade pins to the ground beside them instead
        if (!b.alive || b === owner || b.team === owner.team) continue;
        if (Math.hypot(p.x - b.pos.x, p.z - b.pos.z) < 0.5 &&
            p.y > b.pos.y - 0.1 && p.y < b.pos.y + 1.9) { rider = b; break; }
      }
      if (!rider && owner !== player && player.alive &&
          Math.hypot(p.x - player.pos.x, p.z - player.pos.z) < 0.5 &&
          p.y > player.pos.y - 0.1 && p.y < player.pos.y + 1.9) rider = player;
      if (rider || (step & (GREN_STEP_BOUNCED | GREN_STEP_REST))) {
        t.stuck = true;
        t.stuckTo = rider;
        v.set(0, 0, 0);
        // the stick thunk — reuse the bounce foley at the pin point
        AudioSys.grenadeBounce(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(p));
        t.mesh.position.copy(p);
        recordThrowableReplayFrame(t, G.time);
        continue;
      }
    }
    if ((step & GREN_STEP_BOUNCED) && t.sinceBounce > 0.12 && Math.hypot(v.x, v.y, v.z) > 1.2) {
      t.sinceBounce = 0;
      AudioSys.grenadeBounce(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(p));
    }
    t.mesh.position.copy(p);
    if (!(step & GREN_STEP_REST)) {
      t.mesh.rotation.x += t.spin * dt;
      t.mesh.rotation.z += t.spin * 0.6 * dt;
    }
    recordThrowableReplayFrame(t, G.time);
  }
}

// P44: directional proximity check — inside tripRange, within the frontal
// cone (dot vs tripDot = cos of the half-angle), on a similar floor level,
// with a clear line from the mine to the victim's knees-to-chest.
function claymoreSees(t, victimPos) {
  const dx = victimPos.x - t.pos.x, dz = victimPos.z - t.pos.z;
  const d = Math.hypot(dx, dz);
  if (d > t.def.tripRange || Math.abs(victimPos.y - t.pos.y) > 2) return false;
  if (d > 0.001 && (dx * t.facingX + dz * t.facingZ) / d < t.def.tripDot) return false;
  // same ray heights as blastFactor (+0.4 sensor, +1.2 chest) so a trip
  // implies the blast's own LOS — ground clutter can't cause a dud fire
  _blastAt.set(t.pos.x, t.pos.y + 0.4, t.pos.z);
  _victimAt.set(victimPos.x, victimPos.y + 1.2, victimPos.z);
  return losClear(_blastAt, _victimAt, G.colliders);
}

function fragDangerInfo() {
  if (G.state !== 'playing' || !player.alive) return null;
  let best = null;
  for (const t of _throwables) {
    // P42: any live lethal (frag, semtex, future) trips the danger arrow.
    // P43/P44: remote charges AND proximity mines are deliberately
    // EXCLUDED — no fuse means no urgency window for the scan to key on;
    // the counterplay for a planted C4/claymore is spotting it, not an
    // arrow (the claymore's beep-then-boom is its own last warning).
    if (t.def.slot !== 'lethal' || t.def.dmg <= 0 || t.def.remote || t.def.proximity) continue;
    const owner = t.owner || player;
    if (owner === player || owner.team === player.team) continue;
    const f = blastFactor(t.def, t.pos, player.pos);
    if (f < 0) continue;
    const dist = Math.hypot(t.pos.x - player.pos.x, t.pos.z - player.pos.z);
    const fuseUrgency = 1 - THREE.MathUtils.clamp(t.fuse / t.def.fuse, 0, 1);
    const risk = (1 - f) * 0.7 + fuseUrgency * 0.3;
    if (!best || risk > best.risk) best = { throwable: t, distance: dist, fuse: t.fuse, risk };
  }
  if (!best) return null;

  G.camera.getWorldDirection(_fragDangerForward);
  _fragDangerForward.y = 0;
  if (_fragDangerForward.lengthSq() < 1e-5) _fragDangerForward.set(0, 0, -1);
  else _fragDangerForward.normalize();
  _fragDangerRight.crossVectors(_fragDangerForward, _grenWorldUp).normalize();
  _fragDangerDelta.set(
    best.throwable.pos.x - player.pos.x,
    0,
    best.throwable.pos.z - player.pos.z
  );
  if (_fragDangerDelta.lengthSq() < 1e-5) _fragDangerDelta.copy(_fragDangerForward);
  else _fragDangerDelta.normalize();
  const side = _fragDangerDelta.dot(_fragDangerRight);
  const ahead = _fragDangerDelta.dot(_fragDangerForward);
  return {
    angle: Math.atan2(side, ahead),
    distance: best.distance,
    urgent: best.fuse <= 1.1,
    name: best.throwable.def.name, // P42: ui can label SEMTEX vs FRAG
  };
}

// ============================================================
// #16c: Tomahawk — a thrown, retrievable, instant-kill secondary.
// Reuses the grenade integrator's feel (gravity 13, axis sweeps) but sticks
// on first contact instead of bouncing, adds per-step segment-vs-bot hit
// detection (any hit = kill), and drops a ground pickup that the owner walks
// over to reload. `_tomahawks` = in flight, `_axePickups` = resting.
// ============================================================
const _tomahawks = [];
const _axePickups = [];
const TOMA_R = 0.09, TOMA_H = 0.1;   // sweep box half-size (thin blade)
const TOMA_SPEED = 27, TOMA_UP = 1.6; // flatter/faster than a lobbed grenade
const TOMA_PICKUP_R = 1.3;           // walk-over retrieval radius
const _axeRay = new THREE.Ray();
const _axeBox = new THREE.Box3();
const _axeHitPt = new THREE.Vector3();
const _axeStep = new THREE.Vector3();

function buildTomahawkMesh(offset=.14) {
  const g=new THREE.Group();
  Graphics.hatchet((geo,color,x=0,y=0,z=0,opts={})=>{
    const material=new THREE.MeshPhongMaterial({color,map:finishGrain(false),
      specular:opts.wood?0x121314:(opts.edge?0x81888b:0x202122),
      shininess:opts.wood?8:35});
    const part=new THREE.Mesh(geo,material);
    part.position.set(x,y,z+offset);
    part.castShadow=offset!==0;
    g.add(part);
  });
  return g;
}

function throwTomahawk(w) {
  const dir = G.camera.getWorldDirection(_shotDir);
  const pos = new THREE.Vector3(player.pos.x, player.pos.y + eyeHeight() - 0.05, player.pos.z)
    .addScaledVector(dir, 0.4);
  const vel = new THREE.Vector3().copy(dir).multiplyScalar(TOMA_SPEED);
  vel.y += TOMA_UP;
  const mesh = buildTomahawkMesh();
  mesh.position.copy(pos);
  G.scene.add(mesh);
  _tomahawks.push({ mesh, pos, vel, spin: 26 });
  w.mag = 0;                 // it's out of hand now
  player.spawnProtectT = 0;  // throwing ends spawn invuln (like firing)
  player.throwT = 0.55;      // drives the viewmodel throw dip
  AudioSys.throwWhoosh();
}

// Shared blade profile for the melee animation and the retrievable knife.
function buildKnifeMesh(held=false) {
  const g=new THREE.Group();
  function piece(geometry,color,steel=false) {
    const material=new THREE.MeshPhongMaterial({color,map:finishGrain(!steel),
      specular:steel ? 0x929ba1 : 0x141516,shininess:steel ? 65 : 12});
    const part=new THREE.Mesh(geometry,material);
    part.castShadow=!held;
    g.add(part);
  }
  piece(Graphics.shell([[-.227,.0005,.001,.009],[-.196,.004,.017,.007],
    [-.157,.007,.032,.003],[-.113,.008,.036,.002],
    [-.027,.009,.036,.002],[-.006,.01,.031,0]]),0x8b939b,true);
  piece(Graphics.shell([[-.227,.0004,.001,.009],[-.196,.004,.004,-.002],
    [-.157,.007,.005,-.014],[-.113,.008,.005,-.017],
    [-.031,.009,.005,-.017]]),0xdadfe0,true);
  piece(Graphics.bevel(.037,.062,.016),0x41484d,true);
  piece(Graphics.shell([[.006,.021,.031,0],[.028,.028,.038,0],
    [.118,.026,.034,0],[.143,.031,.041,0],[.154,.025,.032,0]]),0x373934);
  for(let i=0;i<6;i++)
    piece(Graphics.bevel(.028,.038,.005).translate(0,0,.037+i*.016),0x232626);
  return g;
}

// P45: the lethal-slot knife throw — same launch/feel as the tomahawk,
// tagged kind:'knife' so the shared engine routes the kill name, pickup
// mesh, and retrieval (equipLeft, not the tomahawk weapon slot) correctly
function throwKnife() {
  const dir = G.camera.getWorldDirection(_shotDir);
  const pos = new THREE.Vector3(player.pos.x, player.pos.y + eyeHeight() - 0.05, player.pos.z)
    .addScaledVector(dir, 0.4);
  const vel = new THREE.Vector3().copy(dir).multiplyScalar(TOMA_SPEED);
  vel.y += TOMA_UP;
  const mesh = buildKnifeMesh();
  mesh.position.copy(pos);
  G.scene.add(mesh);
  _tomahawks.push({ mesh, pos, vel, spin: 26, kind: 'knife' });
  player.spawnProtectT = 0;
  player.throwT = 0.55;
  AudioSys.throwWhoosh();
}

// a landed axe/knife: rests on the ground/wall as a walk-over pickup
function dropAxePickup(at, kind) {
  const mesh = kind === 'knife' ? buildKnifeMesh() : buildTomahawkMesh();
  mesh.position.copy(at);
  // Thickness runs along local X. Lay the broad face down before spinning
  // around world up so the blade and handle stay above the ground.
  mesh.rotation.set(0,Math.random()*Math.PI,Math.PI/2,'YXZ');
  mesh.position.y += kind==='knife' ? .026 : .022;
  G.scene.add(mesh);
  _axePickups.push({ mesh, pos: at.clone(), kind });
}

function updateTomahawks(dt) {
  for (let i = _tomahawks.length - 1; i >= 0; i--) {
    const t = _tomahawks[i], p = t.pos, v = t.vel;
    v.y -= 13 * dt; // grenade gravity
    _axeStep.copy(v).multiplyScalar(dt);
    const stepLen = _axeStep.length();

    // --- in-flight kill: sweep this frame's segment vs enemy body boxes,
    // take the nearest hit. Any contact is lethal (dmg ≫ max hp).
    if (stepLen > 1e-4) {
      _axeRay.origin.copy(p);
      _axeRay.direction.copy(_axeStep).multiplyScalar(1 / stepLen);
      let hitBot = null, hitDist = stepLen;
      for (const b of G.bots) {
        if (!b.alive || b.team === player.team || b.spawnProtectT > 0) continue;
        _axeBox.min.set(b.pos.x - 0.4, b.pos.y, b.pos.z - 0.4);
        _axeBox.max.set(b.pos.x + 0.4, b.pos.y + 1.8, b.pos.z + 0.4);
        if (_axeRay.intersectBox(_axeBox, _axeHitPt)) {
          const d = _axeHitPt.distanceTo(p);
          if (d <= hitDist) { hitDist = d; hitBot = b; }
        }
      }
      if (hitBot) {
        // instant kill; the name drives Gun Game demotion + melee XP
        hitBot.hurt(9999, player, t.kind === 'knife' ? 'THROWING KNIFE' : 'TOMAHAWK', false);
        UI.showHitmarker(true);
        AudioSys.hit(false);
        _axeRay.at(hitDist, _axeHitPt);
        _axeHitPt.y = Math.max(0, _axeHitPt.y);
        G.scene.remove(t.mesh); releaseSceneObjects(t.mesh);
        _tomahawks.splice(i, 1);
        dropAxePickup(_axeHitPt, t.kind); // drops where it struck (retrieve on foot)
        continue;
      }
    }

    // --- integrate + stick on first solid contact (axis sweeps, no bounce)
    let stuck = false;
    p.x += v.x * dt;
    for (const c of G.colliders) {
      if (c.max.y <= 0.02) continue;
      if (!_boxOverlap(c, p, TOMA_R, TOMA_H)) continue;
      if (c.turn) { const o = c.wayOut(p.x, p.z, TOMA_R); p.x += o.nx * (o.depth + 0.001); p.z += o.nz * (o.depth + 0.001); stuck = true; }
      else { p.x = v.x > 0 ? c.min.x - TOMA_R - 0.001 : c.max.x + TOMA_R + 0.001; stuck = true; }
    }
    p.z += v.z * dt;
    for (const c of G.colliders) {
      if (c.max.y <= 0.02) continue;
      if (!_boxOverlap(c, p, TOMA_R, TOMA_H)) continue;
      if (c.turn) { const o = c.wayOut(p.x, p.z, TOMA_R); p.x += o.nx * (o.depth + 0.001); p.z += o.nz * (o.depth + 0.001); stuck = true; }
      else { p.z = v.z > 0 ? c.min.z - TOMA_R - 0.001 : c.max.z + TOMA_R + 0.001; stuck = true; }
    }
    p.y += v.y * dt;
    for (const c of G.colliders) {
      if (c.max.y <= 0.02) continue;
      if (_boxOverlap(c, p, TOMA_R, TOMA_H)) { p.y = v.y < 0 ? c.max.y + 0.001 : c.min.y - TOMA_H - 0.001; stuck = true; }
    }
    if (p.y <= 0 && v.y <= 0) { p.y = 0; stuck = true; }
    t.mesh.position.copy(p);
    t.mesh.rotation.x += t.spin * dt; // end-over-end tumble
    if (stuck) {
      AudioSys.grenadeBounce(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(p));
      G.scene.remove(t.mesh); releaseSceneObjects(t.mesh);
      _tomahawks.splice(i, 1);
      dropAxePickup(p, t.kind);
    }
  }

  // --- retrieval: walk over a landed axe/knife. An axe refills the
  // tomahawk weapon slot; a knife (P45) refills the lethal equip count —
  // and only when the knife is the equipped lethal and not already full.
  if (player.alive) {
    const slot = player.weapons.find(wp => wp.def.throwWeapon);
    for (let i = _axePickups.length - 1; i >= 0; i--) {
      const pk = _axePickups[i];
      if (Math.abs(pk.pos.y - player.pos.y) >= 2 ||
          Math.hypot(pk.pos.x - player.pos.x, pk.pos.z - player.pos.z) >= TOMA_PICKUP_R) continue;
      if (pk.kind === 'knife') {
        if (player.equip !== 'throwingknife' ||
            player.equipLeft >= THROWABLES.throwingknife.count) continue;
        player.equipLeft++;
      } else {
        if (!slot || slot.mag >= 1) continue;
        slot.mag = 1; // back in hand
      }
      G.scene.remove(pk.mesh); releaseSceneObjects(pk.mesh);
      _axePickups.splice(i, 1);
      AudioSys.reload();
      break;
    }
  }
}

// #55: locator for resting axe/knife pickups — the same camera-relative
// bearing-and-distance language as carePackageLocatorInfo, so an axe pinned
// over a roof or behind cover still points the way back to it. Only pickups
// retrieval would actually take count (the gates below mirror the walk-over
// rules exactly), and the nearest of those wins.
function axeLocatorInfo() {
  if (G.state !== 'playing' || !player.alive) return null;
  const slot = player.weapons.find(wp => wp.def.throwWeapon);
  const tomahawkWanted = !!slot && slot.mag < 1;
  const knifeWanted = player.equip === 'throwingknife' &&
    (player.equipLeft || 0) < THROWABLES.throwingknife.count;
  let best = null;
  for (const pk of _axePickups) {
    if (pk.kind === 'knife' ? !knifeWanted : !tomahawkWanted) continue;
    const dist = Math.hypot(pk.pos.x - player.pos.x, pk.pos.z - player.pos.z);
    if (!best || dist < best.dist) best = { pk, dist };
  }
  if (!best) return null;
  G.camera.getWorldDirection(_fragDangerForward);
  _fragDangerForward.y = 0;
  if (_fragDangerForward.lengthSq() < 1e-5) _fragDangerForward.set(0, 0, -1);
  else _fragDangerForward.normalize();
  _fragDangerRight.crossVectors(_fragDangerForward, _grenWorldUp).normalize();
  _fragDangerDelta.set(
    best.pk.pos.x - player.pos.x,
    0,
    best.pk.pos.z - player.pos.z
  );
  if (_fragDangerDelta.lengthSq() < 1e-5) _fragDangerDelta.copy(_fragDangerForward);
  else _fragDangerDelta.normalize();
  return {
    kind: best.pk.kind,
    distance: best.dist,
    angle: Math.atan2(_fragDangerDelta.dot(_fragDangerRight),
      _fragDangerDelta.dot(_fragDangerForward)),
  };
}

// blast center is knee height (+0.4) so table/crate tops don't shadow a
// bot standing right next to them; victims checked at chest height.
// Returns dist/radius (0 = ground zero, 1 = edge), or -1 when out of
// range, more than a floor apart, or behind cover.
function blastFactor(def, at, victimPos) {
  const dist = Math.hypot(victimPos.x - at.x, victimPos.z - at.z);
  if (dist > def.radius || Math.abs(victimPos.y - at.y) > 3.5) return -1;
  _blastAt.set(at.x, at.y + 0.4, at.z);
  _victimAt.set(victimPos.x, victimPos.y + 1.2, victimPos.z);
  if (!losClear(_blastAt, _victimAt, G.colliders)) return -1; // cover protects
  return dist / def.radius;
}

function blastDamage(def, at, victimPos) {
  const f = blastFactor(def, at, victimPos);
  return f < 0 ? 0 : Math.round(THREE.MathUtils.lerp(def.dmg, def.minDmg, f));
}

function playFragExplosionFx(p) {
  _blastAt.set(p.x, p.y + 0.4, p.z);
  FX.dust.burst(_blastAt);
  FX.streaks.burst(_blastAt,_up,72,12);
  fxFire(_blastAt, 0.3, 4);
  for (let i = 0; i < 4; i++) {
    _victimAt.set(p.x + (Math.random() - 0.5) * 1.6, p.y + 0.3 + Math.random() * 0.8,
      p.z + (Math.random() - 0.5) * 1.6);
    fxFire(_victimAt, 0.3 + Math.random() * 0.3, 1.2 + Math.random());
  }
  const dist = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
  addExplosionShake(dist); // #29: distance-scaled camera kick (no-op under reduced motion)
  AudioSys.explosion(dist, audioPan(_blastAt));
}

// #16b: a throwable carries its `owner` (the thrower) so a bot's frag
// credits the bot and can hurt the player. Player throws leave owner unset,
// so it defaults to the player — the original behaviour. The replay event is
// threaded into player damage so a lethal frag shows its real arc/explosion.
function fragDetonate(t) {
  const def = t.def, p = t.pos;
  const owner = t.owner || player;
  const replayEvent = throwableReplayEvent(t);
  // P42: a semtex riding its victim deals full damage through any cover —
  // they're wearing it. Handled up front; the area loops below skip them.
  const stuckTo = t.stuckTo || null;
  playFragExplosionFx(p);
  if (stuckTo === player) {
    if (player.alive) damagePlayer(def.dmg, owner === player ? null : owner,
      def.name, false, false, replayEvent);
  } else if (stuckTo && stuckTo.alive) {
    stuckTo.hurt(def.dmg, stuckTo === owner ? null : owner, def.name, false);
  }
  for (const b of G.bots) {
    if (!b.alive || b === stuckTo) continue; // stuck victim already paid in full
    // teammates are safe, but the frag still hurts the thrower themselves
    if (b.team === owner.team && b !== owner) continue;
    const dmg = blastDamage(def, p, b.pos);
    // a self-blast credits no one (same rule as the player's own frag)
    if (dmg > 0) b.hurt(dmg, b === owner ? null : owner, def.name, false);
  }
  // the player: their own frag hurts them uncredited; an enemy bot's frag
  // hurts and credits the bot through the normal damage path
  if (owner === player) {
    const selfDmg = blastDamage(def, p, player.pos);
    if (selfDmg > 0) damagePlayer(selfDmg, null, def.name, false, false, replayEvent);
  } else if (owner.team !== player.team && stuckTo !== player) {
    const dmg = blastDamage(def, p, player.pos);
    if (dmg > 0) damagePlayer(dmg, owner, def.name, false, false, replayEvent);
  }
  // the blast is loud — enemies within earshot investigate the spot
  _blastAt.set(p.x, p.y + 0.4, p.z); // blastDamage reuses the scratch
  for (const b of G.bots) b.hearShot({ pos: _blastAt, team: owner.team }, 30);
}

// P44: claymore blast — frag-style falloff (blastDamage handles radius,
// height and LOS) but DIRECTIONAL: only victims in front of the faceplate
// (positive dot with the stored facing) take damage; behind takes zero.
// Point-blank (< 0.4 m, e.g. standing on it) always counts as in front.
function claymoreDetonate(t) {
  const def = t.def, p = t.pos;
  const owner = t.owner || player;
  const inFront = (victimPos) => {
    const dx = victimPos.x - p.x, dz = victimPos.z - p.z;
    const d = Math.hypot(dx, dz);
    return d < 0.4 || (dx * t.facingX + dz * t.facingZ) / d > 0;
  };
  _blastAt.set(p.x, p.y + 0.2, p.z);
  fxFire(_blastAt, 0.3, 3.5);
  const dist = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
  addExplosionShake(dist); // #29: directional blast still kicks the camera
  AudioSys.explosion(dist, audioPan(_blastAt));
  for (const b of G.bots) {
    if (!b.alive) continue;
    if (b.team === owner.team && b !== owner) continue; // teammates safe
    if (!inFront(b.pos)) continue;
    const dmg = blastDamage(def, p, b.pos);
    if (dmg > 0) b.hurt(dmg, b === owner ? null : owner, def.name, false);
  }
  // the owner CAN be clipped by their own mine's frontal arc (frag rule:
  // self-damage, uncredited); an enemy's mine credits its owner
  if (owner === player) {
    if (inFront(player.pos)) {
      const selfDmg = blastDamage(def, p, player.pos);
      if (selfDmg > 0) damagePlayer(selfDmg, null, def.name, false);
    }
  } else if (owner.team !== player.team && inFront(player.pos)) {
    const dmg = blastDamage(def, p, player.pos);
    if (dmg > 0) damagePlayer(dmg, owner, def.name, false);
  }
  // the blast is loud — enemies within earshot investigate the spot
  _blastAt.set(p.x, p.y + 0.2, p.z);
  for (const b of G.bots) b.hearShot({ pos: _blastAt, team: owner.team }, 30);
}

// stun (#6): no damage — anyone caught in the radius with a clear line
// to the bang is stunned. COD-style that includes teammates AND the
// thrower (only the player throws grenades, so a stunned teammate is
// always your own fault). Duration scales with proximity.
function stunDetonate(t) {
  const def = t.def, p = t.pos;
  _blastAt.set(p.x, p.y + 0.4, p.z);
  fxSpark(_blastAt, false, 4.5); // white pop, not fire
  AudioSys.stunBang(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(_blastAt));
  for (const b of G.bots) {
    if (!b.alive) continue; // teammates get stunned too
    const f = blastFactor(def, p, b.pos);
    if (f >= 0) b.stun(THREE.MathUtils.lerp(def.stunMax, def.stunMin, f));
  }
  if (player.alive) {
    const f = blastFactor(def, p, player.pos);
    if (f >= 0) stunPlayer(THREE.MathUtils.lerp(def.stunMax, def.stunMin, f));
  }
  // the bang is loud — enemies within earshot investigate the spot
  _blastAt.set(p.x, p.y + 0.4, p.z); // blastFactor reuses the scratch
  for (const b of G.bots) b.hearShot({ pos: _blastAt, team: player.team }, 30);
}

// P51: snapshot pop — pure intel, no blast, no capability effects. Every
// enemy within the def's radius (3-D distance, THROUGH WALLS — no LOS
// gate by design) is marked: b.pingedUntil feeds drawMinimap's enemy-dot
// condition, and since the map reads b.pos live the dot tracks them for
// the full window. Death clears it via spawn() (a respawned bot isn't
// the bot you scanned). The pop is the victims' only tell — a sonar
// chirp, loud enough that nearby enemies come look (hearShot like the
// other tacticals' bangs).
function snapDetonate(t) {
  const def = t.def, p = t.pos;
  const owner = t.owner || player;
  fxSpark(_blastAt.set(p.x, p.y + 0.4, p.z), false, 2.2); // small pale pop
  AudioSys.sonarPing(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(_blastAt));
  for (const b of G.bots) {
    if (!b.alive || b.team === owner.team) continue;
    if (b.pos.distanceTo(p) > def.radius) continue;
    b.pingedUntil = G.time + def.pingDur;
  }
  _blastAt.set(p.x, p.y + 0.4, p.z);
  for (const b of G.bots) b.hearShot({ pos: _blastAt, team: owner.team }, 20);
}

// white flash + heavily slowed look/move; stunMax remembers the applied
// duration so the overlay can fade as a fraction of it
function stunPlayer(dur) {
  if (dur <= player.stunT) return;
  player.stunT = dur;
  player.stunMax = dur;
}

// P48: flashbang pop — blinds instead of freezes. Same LOS'd blastFactor
// rule as the stun (COD-style: teammates and the thrower eat it too),
// with two extra gates the stun doesn't have: smoke between bang and
// victim's eyes blocks it outright (smoke counters flash), and FACING
// scales it — dot(aimDir, toBang) > 0.2 takes the full proximity-lerped
// duration, looking away halves it. Movement and look speed stay whole;
// the whole punishment is vision (blindT/flashT) + accuracy (dazeT).
const FLASH_FACING_DOT = 0.2;
function flashDetonate(t) {
  const def = t.def, p = t.pos;
  _blastAt.set(p.x, p.y + 0.4, p.z);
  fxSpark(_blastAt, false, 6.5); // hard white pop, bigger than the stun's
  AudioSys.flashPop(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(_blastAt));
  const flashDur = (f, facingDot) =>
    THREE.MathUtils.lerp(def.flashMax, def.flashMin, f) * (facingDot > FLASH_FACING_DOT ? 1 : 0.5);
  for (const b of G.bots) {
    if (!b.alive) continue; // teammates get flashed too — your own fault
    const f = blastFactor(def, p, b.pos);
    if (f < 0) continue;
    _blastAt.set(p.x, p.y + 0.4, p.z); // blastFactor reuses the scratch
    _victimAt.set(b.pos.x, b.pos.y + 1.6, b.pos.z);
    if (smokeBlocked(_victimAt, _blastAt)) continue; // pre-smoke counters it
    const dx = p.x - b.pos.x, dz = p.z - b.pos.z, d = Math.hypot(dx, dz) || 1;
    // bot forward = (sin yaw, cos yaw), same convention as spawn()'s yaw
    b.flash(flashDur(f, (Math.sin(b.yaw) * dx + Math.cos(b.yaw) * dz) / d));
  }
  if (player.alive) {
    const f = blastFactor(def, p, player.pos);
    if (f >= 0) {
      _blastAt.set(p.x, p.y + 0.4, p.z);
      _victimAt.set(player.pos.x, player.pos.y + eyeHeight(), player.pos.z);
      if (!smokeBlocked(_victimAt, _blastAt)) {
        const dir = G.camera.getWorldDirection(_shotDir);
        const dx = p.x - player.pos.x, dz = p.z - player.pos.z, d = Math.hypot(dx, dz) || 1;
        flashPlayer(flashDur(f, (dir.x * dx + dir.z * dz) / d));
      }
    }
  }
  // the bang is loud — enemies within earshot investigate the spot
  _blastAt.set(p.x, p.y + 0.4, p.z);
  for (const b of G.bots) b.hearShot({ pos: _blastAt, team: player.team }, 30);
}

// P48: player whiteout — flashMaxT remembers the applied duration so the
// overlay (UI lane's half) can shape hold-then-fade as a fraction of it.
// Look and move speed untouched, unlike the stun. The ear-ring lives and
// dies with the same duration.
function flashPlayer(dur) {
  if (dur <= player.flashT) return;
  player.flashT = dur;
  player.flashMaxT = dur;
  AudioSys.flashRing(dur);
}

// smoke (#6): detonation spawns a lingering cloud that blocks sight lines
// both ways. Blocking is a segment-vs-sphere test (smokeBlocked) run by
// the vision checks — bot target acquisition, bot line of fire, and the
// player's crosshair name — NOT by blast damage or bot hearing: sound
// carries through smoke, and only solid cover protects from a frag.
const _smokeClouds = [];
const SMOKE_SEE_THROUGH = 2.0; // metres of smoke a sight line tolerates —
                               // point-blank inside the cloud you still see shapes

// the blocking sphere swells to full size, holds, then thins out with the
// visuals over the cloud's last moments
function smokeRadius(c) {
  const age = c.max - c.ttl;
  return c.r * Math.min(1, age / 0.7) * Math.min(1, c.ttl / 1.5);
}

// true when the a→b segment passes through more than SMOKE_SEE_THROUGH
// metres of any active cloud (chord length inside the sphere)
function smokeBlocked(a, b) {
  if (!_smokeClouds.length) return false;
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.001) return false;
  for (const c of _smokeClouds) {
    const r = smokeRadius(c);
    if (r <= 0.5) continue; // still blooming / nearly gone
    const cx = c.pos.x - a.x, cy = c.pos.y - a.y, cz = c.pos.z - a.z;
    const t0 = (cx * dx + cy * dy + cz * dz) / len;
    const d2 = cx * cx + cy * cy + cz * cz - t0 * t0;
    if (d2 >= r * r) continue;
    const h = Math.sqrt(r * r - d2);
    if (Math.min(t0 + h, len) - Math.max(t0 - h, 0) > SMOKE_SEE_THROUGH) return true;
  }
  return false;
}

function updateSmokeClouds(dt) {
  for (let i = _smokeClouds.length - 1; i >= 0; i--) {
    const c = _smokeClouds[i];
    c.ttl -= dt;
    if (c.ttl <= 0) _smokeClouds.splice(i, 1);
  }
}

function smokeDetonate(t) {
  const def = t.def, p = t.pos;
  // blocking sphere centered at chest height so it covers standing sight lines
  _smokeClouds.push({ pos: new THREE.Vector3(p.x, p.y + 1.1, p.z),
    r: def.radius, ttl: def.smokeDur, max: def.smokeDur });
  // layered puffs: a dense core plus a low ring around it
  _blastAt.set(p.x, p.y + 1.0, p.z);
  fxSmoke(_blastAt, def.smokeDur, def.radius * 1.5);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    const rr = def.radius * (0.35 + Math.random() * 0.45);
    _victimAt.set(p.x + Math.sin(a) * rr, p.y + 0.4 + Math.random() * 1.6,
      p.z + Math.cos(a) * rr);
    fxSmoke(_victimAt, def.smokeDur * (0.8 + Math.random() * 0.25),
      def.radius * (0.8 + Math.random() * 0.5));
  }
  AudioSys.smokePop(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(p));
  // the pop is audible — nearby enemies come look (quieter than a frag)
  _blastAt.set(p.x, p.y + 0.4, p.z);
  for (const b of G.bots) b.hearShot({ pos: _blastAt, team: player.team }, 20);
}
