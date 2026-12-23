// streaks.js - extracted verbatim from js/main.js (lines 2361-2788, lines 5248-5304).
// Loaded before js/main.js in index.html; keep that script order.
// ---------- killstreak rewards (COD-style, manual deploy) ----------
// Earned once per life at a kills-since-death threshold, banked (banked
// rewards survive death), cycled with [3] and deployed with [G].
// P60 (#P60-design §1): id-keyed registry (the THROWABLES/MAPS
// convention); KILLSTREAK_ORDER drives UI lists and threshold order.
// selectable = may occupy a class streak slot (P67 wires the picker);
// special = always armed for everyone, never a slot (the nuke).
// weaponName = the kill-attribution tag a DEPLOYED streak's kills carry;
// STREAK_WEAPON_NAMES derives from it and gates streak progress — the
// locked rule "killstreak kills never feed streak progress" (this is the
// P60 bug fix: napalm kills used to march toward the nuke). P61–P65 add
// cuav/carepackage/airstrike defs here; the earn loop is count-agnostic.
const KILLSTREAKS = {
  uav: {
    id: 'uav', name: 'UAV', kills: 5, unlockLevel: 1, // P12: starter streak
    selectable: true, weaponName: null, // reveals — it never kills
    deploy() {
      // 20 s of all living enemies on the minimap (drawMinimap);
      // the UAV keeps flying through the owner's death, COD-style
      G.uavUntil = G.time + 20;
      AudioSys.uav();
    },
  },
  cuav: {
    id: 'cuav', name: 'COUNTER-UAV', kills: 4, unlockLevel: 12, // #P60-design §2: the cheapest slot — it protects, it can't kill
    selectable: true, weaponName: null, // it jams — it never kills
    deploy() { deployCounterUav(); },
  },
  carepackage: {
    id: 'carepackage', name: 'CARE PACKAGE', kills: 6, unlockLevel: 1, // P63: starter streak; no crate physics, immediately banks an existing reward
    selectable: true, weaponName: null, // it grants another streak — it never kills
    deploy() { return deployCarePackage(); },
  },
  airstrike: {
    id: 'airstrike', name: 'PRECISION AIRSTRIKE', kills: 8, unlockLevel: 18, // #P60-design §3
    selectable: true, weaponName: 'AIRSTRIKE', // kill-attribution tag
    deploy() { deployAirstrike(); },
  },
  napalm: {
    id: 'napalm', name: 'NAPALM STRIKE', kills: 10, unlockLevel: 1, // P12: starter streak
    selectable: true, weaponName: 'NAPALM',
    deploy() { deployNapalm(); },
  },
  nuke: {
    id: 'nuke', name: 'TACTICAL NUKE', kills: 25, unlockLevel: 1,
    selectable: false, special: true, // late special, never a class slot
    weaponName: 'TACTICAL NUKE',
    deploy() { deployNuke(); },
  },
};
const KILLSTREAK_ORDER = ['cuav', 'uav', 'carepackage', 'airstrike', 'napalm', 'nuke']; // P61-P63: ladder order 4/5/6/8/10/25
// Kill-source guard set, derived once (locked rule: killstreak kills do
// not count toward streak progress — covers NAPALM today, AIRSTRIKE etc.
// automatically the day their defs land with a weaponName)
const STREAK_WEAPON_NAMES = new Set(
  Object.values(KILLSTREAKS).map(k => k.weaponName).filter(Boolean));

// P60/P70: effective threshold — HARDLINE discounts by one kill (floor 2,
// the sane minimum). Special streaks (nuke) are never "equipped", so
// hardline exempts them by construction.
function effKills(ks) {
  return ks.special ? ks.kills : Math.max(2, ks.kills - (player.perks.has('hardline') ? 1 : 0));
}

// P61: is this entity's comms jammed right now? jamTeam is the team the
// jam LANDED ON; the FFA sentinel '*' means everyone but the deployer
// (jamFrom), since FFA teams are per-combatant strings.
function commsJammed(ent) {
  if (G.time >= G.jamUntil) return false;
  return G.jamTeam === '*' ? ent.team !== G.jamFrom : ent.team === G.jamTeam;
}

// P61: Counter-UAV — nonlethal 15 s comms jam against everyone who isn't
// on the deployer's side. Layer (a), engine flag: the victim team's
// minimap statics out and their UAV benefit dies for the duration
// (scaffolding today — only the player HAS a minimap and bots don't
// deploy streaks). Layer (b), the teeth: jammed bots lose hearShot intel
// (guard in bots.js) — enemies stop converging on your gunfire for 15 s,
// the push window a CUAV buys. Pure information war: no damage, no
// blind, no slow.
const CUAV_DUR = 15;
function deployCounterUav() {
  G.jamUntil = G.time + CUAV_DUR;
  if (G.mode && G.mode.structure === 'teams') {
    G.jamTeam = G.mode.teams.find(t => t !== player.team) || null;
  } else {
    G.jamTeam = '*'; // FFA: the jam lands on the whole lobby but you
  }
  G.jamFrom = player.team;
  AudioSys.jammer(CUAV_DUR);
}

const CARE_PACKAGE_REWARDS = [
  { kind: 'ammo', name: 'AMMO RESUPPLY', weight: 40 },
  { kind: 'streak', id: 'uav', name: 'UAV', weight: 24 },
  { kind: 'streak', id: 'cuav', name: 'COUNTER-UAV', weight: 18 },
  { kind: 'streak', id: 'airstrike', name: 'PRECISION AIRSTRIKE', weight: 10 },
  { kind: 'streak', id: 'napalm', name: 'NAPALM STRIKE', weight: 6 },
];
const _carePackages = [];

function carePackageRewardPool() {
  return CARE_PACKAGE_REWARDS.filter(r => r.kind === 'ammo' || (KILLSTREAKS[r.id] && !KILLSTREAKS[r.id].special && r.id !== 'carepackage'));
}

function chooseCarePackageReward(rand = Math.random()) {
  const pool = carePackageRewardPool();
  const total = pool.reduce((sum, r) => sum + r.weight, 0);
  let pick = rand * total;
  for (const reward of pool) {
    pick -= reward.weight;
    if (pick <= 0) return reward;
  }
  return pool[pool.length - 1] || { kind: 'ammo', name: 'AMMO RESUPPLY', weight: 1 };
}

function carePkgBox(w, h, d, color, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
  m.position.set(x || 0, y || 0, z || 0);
  m.castShadow = true;
  return m;
}

function makeCareHeli() {
  const g = new THREE.Group();
  g.add(carePkgBox(1.8, 0.45, 0.55, 0x273039, 0, 0, 0));
  g.add(carePkgBox(0.35, 0.25, 0.45, 0x1d252b, -1.05, 0.03, 0));
  g.add(carePkgBox(0.9, 0.05, 0.08, 0x111417, -1.55, 0.08, 0));
  g.add(carePkgBox(2.2, 0.035, 0.12, 0x111417, 0, 0.36, 0));
  g.add(carePkgBox(0.12, 0.035, 2.2, 0x111417, 0, 0.37, 0));
  return g;
}

function makeCareCrate() {
  const g = new THREE.Group();
  g.add(carePkgBox(0.9, 0.55, 0.9, 0x53603d, 0, 0.28, 0));
  g.add(carePkgBox(0.96, 0.08, 0.18, 0x303826, 0, 0.58, 0));
  g.add(carePkgBox(0.18, 0.08, 0.96, 0x303826, 0, 0.59, 0));
  // parachute — a canopy dome on four risers above the crate, hidden once the
  // crate lands (drawn separately so the descent reads clearly from any angle)
  const chute = new THREE.Group();
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(1.55, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0xcf5b3a, side: THREE.DoubleSide }));
  canopy.position.y = 3.0;
  canopy.scale.y = 0.5;
  canopy.castShadow = true;
  chute.add(canopy);
  for (const [sx, sz] of [[-0.42, -0.42], [0.42, -0.42], [-0.42, 0.42], [0.42, 0.42]])
    chute.add(carePkgBox(0.035, 2.5, 0.035, 0x241f1a, sx, 1.75, sz)); // risers
  g.add(chute);
  g.userData.chute = chute;
  return g;
}

function carePackageDropPoint() {
  const forward = new THREE.Vector3(Math.sin(player.yaw), 0, Math.cos(player.yaw));
  const p = player.pos.clone().addScaledVector(forward, 5);
  p.x = THREE.MathUtils.clamp(p.x, -G.map.bounds.x + 2, G.map.bounds.x - 2);
  p.z = THREE.MathUtils.clamp(p.z, -G.map.bounds.z + 2, G.map.bounds.z - 2);
  // Land on the nearest reachable spot under open sky, never on a sealed roof
  // or beyond the wall.
  const down = new THREE.Vector3(0, -1, 0), sky = new THREE.Vector3();
  const near = G.graph.points.slice().sort((a, b) => a.distanceToSquared(p) - b.distanceToSquared(p));
  for (const spot of near.slice(0, 250)) {
    const hit = rayWorld(sky.set(spot.x, 40, spot.z), down, 45, G.colliders);
    if (!hit || Math.abs(hit.point.y - spot.y) < .2) return spot.clone();
  }
  return player.pos.clone();
}

function deployCarePackage() {
  const drop = carePackageDropPoint();
  const heli = makeCareHeli();
  const crate = makeCareCrate();
  const side = G.map.bounds.x + 12;
  heli.position.set(-side, drop.y + 9.5, drop.z);
  crate.position.set(drop.x, drop.y + 8.8, drop.z);
  crate.visible = false;
  G.scene.add(heli);
  G.scene.add(crate);
  _carePackages.push({
    drop, heli, crate, t: 0, dropped: false, landed: false,
    reward: chooseCarePackageReward(), owner: player, ownerTeam: player.team,
  });
  AudioSys.carePackage && AudioSys.carePackage();
  return 'CARE PACKAGE INBOUND';
}

function refillEntityAmmo(ent) {
  if (ent.isPlayer) {
    for (const wp of ent.weapons) {
      wp.mag = wp.def.mag;
      wp.reserve = Math.max(wp.reserve, wp.def.reserve);
    }
  } else if (ent.weapon) {
    ent.magLeft = ent.weapon.mag;
    ent.reloadT = 0;
  }
}

function claimCarePackage(pkg, ent) {
  let reward = pkg.reward;
  // P60 one-copy rule: a streak the player already has banked never earns a
  // duplicate — the package degrades to the ammo reward instead (kill-path
  // banking guards at its call site; this is the package path's guard)
  if (ent.isPlayer && reward.id && KILLSTREAKS[reward.id] &&
      player._bankedStreaks.some(b => b.id === reward.id))
    reward = CARE_PACKAGE_REWARDS[0]; // AMMO RESUPPLY
  if (reward.kind === 'ammo') refillEntityAmmo(ent);
  else if (ent.isPlayer && KILLSTREAKS[reward.id]) bankKillstreak(KILLSTREAKS[reward.id], false);
  else ent.lastCarePackageReward = reward.id || reward.kind;
  const claimingTeam = ent.team;
  const ownerTeam = pkg.ownerTeam;
  const claimedByPlayer = ent.isPlayer;
  let prefix = 'PACKAGE SECURED: ';
  if (ent === pkg.owner) prefix = 'CARE PACKAGE: ';
  else if (claimingTeam === ownerTeam) prefix = claimedByPlayer ? 'PACKAGE SECURED: ' : 'TEAMMATE SECURED PACKAGE: ';
  else prefix = 'ENEMY STOLE PACKAGE: ';
  UI.showStreakBanner(prefix + reward.name);
  // the feed keeps the history after the banner fades — a stolen package
  // reads red, everything else neutral
  UI.rewardFeed(prefix + reward.name, prefix === 'ENEMY STOLE PACKAGE: ' ? 'bad' : '');
  G.scene.remove(pkg.heli);
  G.scene.remove(pkg.crate);
  _carePackages.splice(_carePackages.indexOf(pkg), 1);
}

const CARE_FLY_DUR = 7.5;  // slow fly-over (was ~3.2 s) so the drop reads
const CARE_DROP_DUR = 4.5; // slow parachute descent (was ~1.25 s)

function updateCarePackages(dt) {
  for (let i = _carePackages.length - 1; i >= 0; i--) {
    const pkg = _carePackages[i];
    pkg.t += dt;
    const side = G.map.bounds.x + 12;
    const flyT = Math.min(1, pkg.t / CARE_FLY_DUR);
    if (pkg.heli) {
      pkg.heli.position.x = THREE.MathUtils.lerp(-side, side, flyT);
      pkg.heli.position.z = pkg.drop.z + Math.sin(pkg.t * 1.5) * 0.25;
      if (flyT >= 1) { G.scene.remove(pkg.heli); pkg.heli = null; }
    }
    // release the crate the moment the heli is over the drop point (position-
    // based so it fires even if the heli mesh has already flown off)
    const dropFlyT = (pkg.drop.x + side) / (2 * side);
    if (!pkg.dropped && flyT >= dropFlyT) {
      pkg.dropped = true;
      pkg.dropStartT = pkg.t;
      pkg.crate.visible = true;
      pkg.crate.position.set(pkg.drop.x, pkg.drop.y + 8.8, pkg.drop.z);
    }
    if (pkg.dropped && !pkg.landed) {
      const dropT = Math.min(1, (pkg.t - pkg.dropStartT) / CARE_DROP_DUR);
      pkg.crate.position.y = THREE.MathUtils.lerp(pkg.drop.y + 8.8, pkg.drop.y, dropT);
      // gentle sway under the canopy, damped as it settles
      pkg.crate.position.x = pkg.drop.x + Math.sin(pkg.t * 1.3) * 0.4 * (1 - dropT);
      pkg.crate.rotation.z = Math.sin(pkg.t * 1.1) * 0.12 * (1 - dropT);
      if (dropT >= 1) {
        pkg.landed = true;
        pkg.crate.position.set(pkg.drop.x, pkg.drop.y, pkg.drop.z);
        pkg.crate.rotation.z = 0;
        const chute = pkg.crate.userData && pkg.crate.userData.chute;
        if (chute) chute.visible = false; // canopy collapses on landing
      }
    }
    if (!pkg.landed) continue;
    const claimants = [player, ...G.bots].filter(e => e.alive && e.pos.distanceTo(pkg.drop) < 1.35);
    if (claimants.length) claimCarePackage(pkg, claimants[0]);
  }
}

// Nearest friendly care package for the on-screen locator (mirrors
// fragDangerInfo): angle relative to the camera facing + live distance.
function carePackageLocatorInfo() {
  if (G.state !== 'playing' || !player.alive) return null;
  let best = null;
  for (const pkg of _carePackages) {
    if (pkg.ownerTeam !== player.team) continue;
    const dist = Math.hypot(pkg.drop.x - player.pos.x, pkg.drop.z - player.pos.z);
    if (!best || dist < best.dist) best = { pkg, dist };
  }
  if (!best) return null;
  G.camera.getWorldDirection(_fragDangerForward);
  _fragDangerForward.y = 0;
  if (_fragDangerForward.lengthSq() < 1e-5) _fragDangerForward.set(0, 0, -1);
  else _fragDangerForward.normalize();
  _fragDangerRight.crossVectors(_fragDangerForward, _grenWorldUp).normalize();
  _fragDangerDelta.set(best.pkg.drop.x - player.pos.x, 0, best.pkg.drop.z - player.pos.z);
  if (_fragDangerDelta.lengthSq() < 1e-5) _fragDangerDelta.copy(_fragDangerForward);
  else _fragDangerDelta.normalize();
  return {
    angle: Math.atan2(_fragDangerDelta.dot(_fragDangerRight), _fragDangerDelta.dot(_fragDangerForward)),
    distance: best.dist,
    landed: best.pkg.landed,
  };
}

// ---- napalm strike (#7b): random bombardment across the map ----
// Canisters rain down staggered over ~5 s; each impact burns a radius
// with distance falloff, blocked by walls (losClear). Team-safe: only
// enemies of the owner take damage — never the owner or teammates.
// Like the UAV, an in-flight strike keeps falling through the owner's
// death (updateNapalm runs while the match is live, not per-life).
const NAPALM = { count: 16, radius: 6.5, dmg: 155, minDmg: 35 };
const _napalmDrops = [];
const _dropDown = new THREE.Vector3(0, -1, 0);
const _dropProbe = new THREE.Vector3();
const _impactAt = new THREE.Vector3();
const _burnAt = new THREE.Vector3();
const _fallA = new THREE.Vector3();
const _fallB = new THREE.Vector3();

function deployNapalm() {
  const bx = Math.max(2, G.map.bounds.x - 2), bz = Math.max(2, G.map.bounds.z - 2);
  for (let i = 0; i < NAPALM.count; i++) {
    const x = (Math.random() * 2 - 1) * bx;
    const z = (Math.random() * 2 - 1) * bz;
    // land on whatever is under the sky at this point (roofs count)
    _dropProbe.set(x, 40, z);
    const hit = rayWorld(_dropProbe, _dropDown, 40, G.colliders);
    _napalmDrops.push({
      x, y: hit ? hit.point.y : 0, z,
      t: 0.8 + i * 0.27 + Math.random() * 0.2, // staggered impacts
      fall: 0.5, // canister streak visible this long before impact
      whistled: false,
    });
  }
}

function napalmImpact(d) {
  // P62: per-drop overrides — airstrike bombs ride this exact pipeline
  // (same cover rule, same y-band, same team-safety, same spawn-protect
  // behavior via hurt()); only the numbers and the attribution differ
  const radius = d.radius || NAPALM.radius;
  const maxDmg = d.dmg || NAPALM.dmg, minDmg = d.minDmg || NAPALM.minDmg;
  const weaponName = d.weaponName || 'NAPALM';
  _impactAt.set(d.x, d.y + 0.5, d.z);
  // flash + lingering flames
  fxFire(_impactAt, 0.3, 4.5);
  for (let i = 0; i < 5; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.random() * 2.4;
    _burnAt.set(d.x + Math.sin(a) * r, d.y + 0.5 + Math.random() * 0.5, d.z + Math.cos(a) * r);
    fxFire(_burnAt, 2.2 + Math.random() * 1.6, 1.4 + Math.random() * 1.2);
  }
  AudioSys.explosion(Math.hypot(d.x - player.pos.x, d.z - player.pos.z), audioPan(_impactAt));
  for (const b of G.bots) {
    if (!b.alive || b.team === player.team) continue; // team-safe
    const dist = Math.hypot(b.pos.x - d.x, b.pos.z - d.z);
    if (dist > radius || Math.abs(b.pos.y - d.y) > 3.5) continue;
    _burnAt.set(b.pos.x, b.pos.y + 1.2, b.pos.z);
    if (!losClear(_impactAt, _burnAt, G.colliders)) continue; // cover protects
    const dmg = THREE.MathUtils.lerp(maxDmg, minDmg, dist / radius);
    b.hurt(Math.round(dmg), player, weaponName, false);
  }
}

// P62: precision airstrike — a facing-based strafing run (no map-click UI
// exists; the aim ray IS the targeting). The camera ray's ground point,
// clamped 8–30 m out horizontally (sky shots take the far clamp), anchors
// a 5-bomb line along the player's HORIZONTAL facing — 3.5 m spacing,
// centered on the anchor (−7 m … +7 m ≈ a 17 m carpet). A 1.4 s telegraph
// marks the line with red smoke + a flare at the anchor under a jet-flyby
// build, pings enemy bots' hearing at the anchor (they investigate — or
// happen to leave; scripted fleeing is new AI, skipped per the doc), then
// the bombs land in a 0.12 s sequence through the napalm pipeline with
// 'AIRSTRIKE' attribution: killstreak-kill XP, and the P60
// STREAK_WEAPON_NAMES guard keeps its kills out of streak progress.
// Distinct from napalm by construction: one AIMED line landing almost at
// once (threshold 8 buys control) vs 16 random canisters over 5 s (10
// buys chaos). Counterplay: the telegraph, and interiors (LOS rule).
const AIRSTRIKE = { bombs: 5, spacing: 3.5, radius: 5.5, dmg: 155, minDmg: 35, telegraph: 1.4 };
function deployAirstrike() {
  const dir = G.camera.getWorldDirection(_shotDir);
  const fl = Math.hypot(dir.x, dir.z) || 1;
  const fx = dir.x / fl, fz = dir.z / fl;
  _dropProbe.set(player.pos.x, player.pos.y + eyeHeight(), player.pos.z);
  const aim = rayWorld(_dropProbe, dir, 60, G.colliders);
  const dist = aim
    ? THREE.MathUtils.clamp(Math.hypot(aim.point.x - player.pos.x, aim.point.z - player.pos.z), 8, 30)
    : 30; // aimed at the sky: the far clamp
  const ax = player.pos.x + fx * dist, az = player.pos.z + fz * dist;
  for (let i = 0; i < AIRSTRIKE.bombs; i++) {
    const off = (i - (AIRSTRIKE.bombs - 1) / 2) * AIRSTRIKE.spacing;
    const x = ax + fx * off, z = az + fz * off;
    // land on whatever is under the sky at this point (roofs count)
    _dropProbe.set(x, 40, z);
    const ghit = rayWorld(_dropProbe, _dropDown, 40, G.colliders);
    const y = ghit ? ghit.point.y : 0;
    // the mark: red smoke along the line for the telegraph's life
    _impactAt.set(x, y + 0.7, z);
    fxSmoke(_impactAt, AIRSTRIKE.telegraph + 0.5, 1.7, 0xd8402a);
    _napalmDrops.push({
      x, y, z,
      t: AIRSTRIKE.telegraph + i * 0.12, // the strafing sequence
      fall: 0.35,
      whistled: false,
      radius: AIRSTRIKE.radius, dmg: AIRSTRIKE.dmg, minDmg: AIRSTRIKE.minDmg,
      weaponName: 'AIRSTRIKE',
    });
    if (i === Math.floor(AIRSTRIKE.bombs / 2)) fxFire(_impactAt, AIRSTRIKE.telegraph, 1.1); // anchor flare
  }
  // the mark is loud intel — enemies in earshot come look (or leave)
  _blastAt.set(ax, 0.4, az);
  for (const b of G.bots) b.hearShot({ pos: _blastAt, team: player.team }, 25);
  AudioSys.jetInbound();
}

function updateNapalm(dt) {
  for (let i = _napalmDrops.length - 1; i >= 0; i--) {
    const d = _napalmDrops[i];
    d.t -= dt;
    if (d.t <= 0) {
      _napalmDrops.splice(i, 1);
      napalmImpact(d);
    } else if (d.t < d.fall) {
      if (!d.whistled) {
        d.whistled = true;
        AudioSys.incoming(Math.hypot(d.x - player.pos.x, d.z - player.pos.z),
          audioPan(_fallB.set(d.x, d.y, d.z)));
      }
      // canister streak: accelerating in on a fixed diagonal from the sky
      const sx = d.x + 16, sy = d.y + 30, sz = d.z + 11;
      const u = 1 - d.t / d.fall, e = u * u;
      const trail = Math.max(0, e - 0.15);
      _fallA.set(sx + (d.x - sx) * trail, sy + (d.y - sy) * trail, sz + (d.z - sz) * trail);
      _fallB.set(sx + (d.x - sx) * e, sy + (d.y - sy) * e, sz + (d.z - sz) * e);
      fxTracer(_fallA, _fallB);
    }
  }
}


// selector under the minimap: what's banked, what's selected, how to
// deploy. P61: while your comms are jammed the line leads with the
// warning (drawMinimap refreshes this on jam start/end transitions).
function refreshStreakTag() {
  UI.setJammed(commsJammed(player));
  let tag = null;
  const b = player._bankedStreaks;
  if (b.length) {
    tag = b[player._streakSel].name + '  [' + UI.bindLabel('deployStreak') + ']';
    if (b.length > 1) tag += '\n' + (player._streakSel + 1) + ' of ' + b.length + '  ·  next [' + UI.bindLabel('cycleStreak') + ']';
  }
  UI.setStreakTag(tag);
}

function bankKillstreak(ks, announce = true) {
  player._bankedStreaks.push(ks);
  player._streakSel = player._bankedStreaks.length - 1; // select the newest
  if (announce) {
    UI.showStreakBanner(ks.name + ' READY — PRESS [' + UI.bindLabel('deployStreak') + ']');
    UI.rewardFeed(ks.name + ' EARNED', 'earn');
    AudioSys.streakReady();
  }
  refreshStreakTag();
}

function earnKillstreak(ks) {
  bankKillstreak(ks);
}

// The cheapest equipped streak this life has not earned yet.
function nextKillstreak() {
  if (isGunGameMode()) return null;
  let next = null;
  for (const id of player.equippedStreakIds || []) {
    const ks = KILLSTREAKS[id];
    if (!ks || ks.special || player._streakAwarded.has(id)) continue;
    if (!next || effKills(ks) < effKills(next)) next = ks;
  }
  return next;
}

function cycleKillstreak() {
  if (player._bankedStreaks.length < 2) return;
  player._streakSel = (player._streakSel + 1) % player._bankedStreaks.length;
  refreshStreakTag();
}

function deployKillstreak() {
  if (isGunGameMode()) return; // P75-P77: Gun Game is a forced-loadout mode, no class streaks
  const b = player._bankedStreaks;
  if (!b.length) return;
  const ks = b.splice(player._streakSel, 1)[0];
  if (player._streakSel >= b.length) player._streakSel = 0;
  const msg = ks.deploy();
  UI.showStreakBanner(typeof msg === 'string' ? msg : ks.name + ' ONLINE');
  UI.rewardFeed(typeof msg === 'string' ? msg : ks.name + ' ONLINE');
  refreshStreakTag();
}
