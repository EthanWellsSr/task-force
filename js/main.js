// ============================================================
// Main engine: renderer, player controller, gunplay, physics,
// effects, HUD, match flow, game loop.
// ============================================================

// ---------- shared AABB movement (used by player + bots) ----------
function _boxOverlap(c, pos, halfW, height) {
  return pos.x - halfW < c.max.x - 1e-4 && pos.x + halfW > c.min.x + 1e-4 &&
         pos.y < c.max.y - 1e-4 && pos.y + height > c.min.y + 1e-4 &&
         pos.z - halfW < c.max.z - 1e-4 && pos.z + halfW > c.min.z + 1e-4 &&
         (!c.turn || c.touches(pos.x, pos.z, halfW));
}
// Can the entity stand with its feet at y without intersecting anything?
function _fitsAt(pos, y, halfW, height, colliders) {
  const bounds = colliders.playBounds;
  if (bounds && (Math.abs(pos.x) > bounds.x-halfW || Math.abs(pos.z) > bounds.z-halfW))
    return false;
  const test = { x: pos.x, y, z: pos.z };
  for (const c of colliders) {
    if (c.max.y <= 0.02) continue;
    if (_boxOverlap(c, test, halfW, height)) return false;
  }
  return true;
}
// stepUp > 0 lets the entity vault onto ledges up to that far above its feet
function moveEntity(pos, halfW, height, dx, dy, dz, colliders, stepUp = 0) {
  const eps = 0.001;
  let grounded = false;
  const bounds = colliders.playBounds;
  const limitX = bounds ? bounds.x-halfW : Infinity;
  const limitZ = bounds ? bounds.z-halfW : Infinity;
  pos.x = THREE.MathUtils.clamp(pos.x,-limitX,limitX);
  pos.z = THREE.MathUtils.clamp(pos.z,-limitZ,limitZ);
  const from = { x: pos.x, y: pos.y, z: pos.z };
  if (dx !== 0) {
    pos.x = THREE.MathUtils.clamp(pos.x+dx,-limitX,limitX);
    for (const c of colliders) {
      if (c.max.y <= 0.02 || c.turn) continue;
      if (_boxOverlap(c, pos, halfW, height)) {
        const rise = c.max.y - pos.y;
        if (stepUp > 0 && rise > 0 && rise <= stepUp && _fitsAt(pos, c.max.y + eps, halfW, height, colliders)) {
          pos.y = c.max.y + eps;
          continue;
        }
        pos.x = dx > 0 ? c.min.x - halfW - eps : c.max.x + halfW + eps;
      }
    }
  }
  if (dz !== 0) {
    pos.z = THREE.MathUtils.clamp(pos.z+dz,-limitZ,limitZ);
    for (const c of colliders) {
      if (c.max.y <= 0.02 || c.turn) continue;
      if (_boxOverlap(c, pos, halfW, height)) {
        const rise = c.max.y - pos.y;
        if (stepUp > 0 && rise > 0 && rise <= stepUp && _fitsAt(pos, c.max.y + eps, halfW, height, colliders)) {
          pos.y = c.max.y + eps;
          continue;
        }
        pos.z = dz > 0 ? c.min.z - halfW - eps : c.max.z + halfW + eps;
      }
    }
  }
  // Angled walls push straight out along their face, so a body slides along
  // them. If no spot fits (a tight corner), the body stays where it was.
  let pushed = false;
  if (dx !== 0 || dz !== 0) for (let pass = 0; pass < 4; pass++) {
    let clear = true;
    for (const c of colliders) {
      if (!c.turn || c.max.y <= 0.02 || !_boxOverlap(c, pos, halfW, height)) continue;
      const rise = c.max.y - pos.y;
      if (stepUp > 0 && rise > 0 && rise <= stepUp && _fitsAt(pos, c.max.y + eps, halfW, height, colliders)) {
        pos.y = c.max.y + eps;
        continue;
      }
      const { nx, nz, depth } = c.wayOut(pos.x, pos.z, halfW, from);
      pos.x += nx * (depth + eps); pos.z += nz * (depth + eps);
      clear = false; pushed = true;
    }
    if (clear) break;
  }
  if (Math.abs(pos.x)>limitX || Math.abs(pos.z)>limitZ ||
      (pushed && !_fitsAt(pos, pos.y, halfW, height, colliders))) {
    pos.x = from.x; pos.y = from.y; pos.z = from.z;
  }
  if (dy !== 0) {
    pos.y += dy;
    for (const c of colliders) {
      if (c.max.y <= 0.02) continue;
      if (_boxOverlap(c, pos, halfW, height)) {
        if (dy < 0) { pos.y = c.max.y; grounded = true; }
        else pos.y = c.min.y - height - eps;
      }
    }
  }
  if (pos.y < 0) { pos.y = 0; grounded = true; }
  return grounded;
}

// ---------- global state ----------
const G = {
  state: 'menu',   // menu | spawn | playing | dead | paused | end
  matchStarted: false,
  mapId: null, map: null,
  modeId: 'tdm', mode: null,
  scene: null, camera: null, renderer: null,
  colliders: [], graph: null,
  bots: [], combatants: [],
  scores: { tf: 0, sp: 0 },
  timeLeft: 600, time: 0,
  uavUntil: 0,
  // P61: counter-UAV comms jam. jamTeam = the team the jam LANDED ON
  // ('*' in FFA = everyone but the deployer, resolved via jamFrom since
  // FFA teams are per-combatant). Read through commsJammed(ent).
  jamUntil: 0, jamTeam: null, jamFrom: null,
  pointerLocked: false,
};

const MODES = {
  tdm: {
    id: 'tdm',
    name: 'TEAM DEATHMATCH',
    structure: 'teams',
    teams: ['tf', 'sp'],
    scoreSource: 'teamKills',
    respawn: true,
    roundBased: false,
    hudGoal: 'FIRST TO',
    teamLabels: { tf: 'TASK FORCE', sp: 'SPETSNAZ' },
  },
  ffa: {
    id: 'ffa',
    name: 'FREE-FOR-ALL',
    structure: 'ffa',
    teams: [],
    scoreSource: 'playerKills',
    respawn: true,
    roundBased: false,
    hudGoal: 'FIRST TO',
    teamLabels: {},
  },
  gungame: {
    id: 'gungame',
    name: 'GUN GAME',
    structure: 'ffa',
    teams: [],
    scoreSource: 'gunLadder',
    respawn: true,
    roundBased: false,
    goalText: 'GUN GAME — FINISH THE LADDER',
    teamLabels: {},
  },
};

// P74: the 16-tier ladder (#P73-design): pistols (skill floor rising) →
// shotguns (one-shot rhythm) → SMGs (spray control) → ARs (discipline) →
// LMG (power/pig) → bolt sniper (precision wall) → tomahawk finale.
// Every consumer is length-generic (clamps/length reads), so the array IS
// the ladder. The AK replaces the SCAR stage so the AR band now teaches
// balanced auto → high-recoil auto → semi-auto without growing past 16 tiers.
// Deliberate skips per the audit docs: FAMAS (bot burst path shipped with P25,
// Barrett M82 (semi bot path would out-fire the bolt — lobby-clearing
// sniper bot), M14 EBR (same, plus back-to-back sniper tiers kill flow),
// CROSSBOW (projectile flight + 1-round re-cock; the hitscan bot cadence
// path can't drive it honestly). 'intervention' is the CheyTac.
const GUN_LADDER = ['m9', 'usp', 'deagle', 'g18', 'spas12', 'r870', 'aa12', 'mac10',
  'vector', 'ump45', 'm4a1', 'ak47', 'fal', 'm60', 'intervention', 'tomahawk'];

function modeById(id) {
  return MODES[id] || MODES.tdm;
}

function isGunGameMode(mode = G.mode) {
  return mode && mode.scoreSource === 'gunLadder';
}

function makeModeScores(mode) {
  const scores = {};
  for (const team of mode.teams) scores[team] = 0;
  return scores;
}

function shuffledBotNames(team) {
  const names = BOT_NAMES[team] || BOT_NAMES.sp;
  return names.slice().sort(() => Math.random() - 0.5);
}

function shuffledFfaNames() {
  return [...BOT_NAMES.tf, ...BOT_NAMES.sp].sort(() => Math.random() - 0.5);
}

function syncFfaScores() {
  if (!G.mode || G.mode.structure !== 'ffa') return;
  for (const c of G.combatants) {
    if (isGunGameMode()) G.scores[c.team] = Math.min((c.tier || 0) + 1, GUN_LADDER.length);
    else if (G.scores[c.team] === undefined) G.scores[c.team] = c.kills || 0;
  }
}

function rankedCombatants(combatants) {
  return combatants.slice().sort((a, b) =>
    ((G.scores[b.team] || 0) - (G.scores[a.team] || 0)) ||
    (b.kills - a.kills) || ((a.deaths || 0) - (b.deaths || 0)) || a.name.localeCompare(b.name));
}

function weaponStateForKey(key) {
  const w = WEAPONS[key];
  return { def: w, mag: w.mag, reserve: w.reserve };
}

function gunGameWeaponKey(c) {
  return GUN_LADDER[Math.min(c.tier || 0, GUN_LADDER.length - 1)];
}

function setPlayerGunGameWeapon() {
  player.weapons = [weaponStateForKey(gunGameWeaponKey(player))];
  player.cur = 0;
  player.reloadT = 0; player.reloadDuration = 0; player.reloadWasEmpty = false;
  player.switchT = 0; player.burstQueue = 0; player.fireCooldown = 0;
  player.adsToggle = false;
  if (player.alive) buildViewModel(curW().def);
}

function setBotGunGameWeapon(bot) {
  bot.weapon = WEAPONS[gunGameWeaponKey(bot)];
  if (typeof setSoldierWeapon === 'function') setSoldierWeapon(bot.mesh, bot.weapon.key);
  bot.magLeft = bot.weapon.mag;
  bot.reloadT = 0;
  bot.burstLeft = 0;
  bot.shotT = 0;
  bot.lethal = null;
  bot.grenLeft = 0;
}

function prepareGunGameCombatant(c) {
  c.tier = 0;
  c._gunGameComplete = false;
  G.scores[c.team] = 1;
  if (!c.isPlayer) setBotGunGameWeapon(c);
}

function advanceGunGame(killer, victim, weaponName) {
  // P45: the throwing knife demotes too — all three are humiliation kills
  if (weaponName === 'KNIFE' || weaponName === 'TOMAHAWK' || weaponName === 'THROWING KNIFE') {
    victim.tier = Math.max(0, (victim.tier || 0) - 1);
    victim._gunGameComplete = false;
    G.scores[victim.team] = Math.min((victim.tier || 0) + 1, GUN_LADDER.length);
    if (!victim.isPlayer) setBotGunGameWeapon(victim);
  }
  if ((killer.tier || 0) >= GUN_LADDER.length - 1) {
    killer._gunGameComplete = true;
    G.scores[killer.team] = GUN_LADDER.length;
    return;
  }
  killer.tier = (killer.tier || 0) + 1;
  G.scores[killer.team] = Math.min(killer.tier + 1, GUN_LADDER.length);
  if (killer.isPlayer) setPlayerGunGameWeapon();
  else setBotGunGameWeapon(killer);
}

function addModeKillScore(killer, victim, weaponName) {
  const mode = G.mode || MODES.tdm;
  if (!killer || killer.team === victim.team) return;
  if (mode.scoreSource === 'gunLadder') {
    if (STREAK_WEAPON_NAMES.has(weaponName || '')) return; // P66: streak kills never advance Gun Game tiers
    advanceGunGame(killer, victim, weaponName || '');
  } else if (mode.scoreSource === 'teamKills' || mode.scoreSource === 'playerKills') {
    G.scores[killer.team] = (G.scores[killer.team] || 0) + 1;
  }
}

function modeScoreLimitReached() {
  const mode = G.mode || MODES.tdm;
  if (isGunGameMode(mode)) return G.combatants.some(c => c._gunGameComplete);
  const keys = mode.structure === 'ffa' ? Object.keys(G.scores) : mode.teams;
  return keys.some(team => (G.scores[team] || 0) >= UI.settings.scoreLimit);
}

function modeWinResult(forcedWin) {
  if (forcedWin !== undefined) return forcedWin;
  const mode = G.mode || MODES.tdm;
  const teams = mode.teams;
  if (mode.structure === 'teams' && teams.length === 2) {
    const a = G.scores[teams[0]] || 0;
    const b = G.scores[teams[1]] || 0;
    if (a === b) return null;
    return (G.scores[player.team] || 0) > (G.scores[player.team === teams[0] ? teams[1] : teams[0]] || 0);
  }
  if (mode.structure === 'ffa') {
    if (isGunGameMode(mode)) {
      const winner = G.combatants.find(c => c._gunGameComplete);
      if (winner) return winner === player;
      // timer expiry with no completed ladder: the tier leader takes it
      // (documented fallback); a tie at the top including the player is a draw
      const ranked = G.combatants.slice().sort((a, b) => (b.tier || 0) - (a.tier || 0));
      if (!ranked.length) return null;
      const topTier = ranked[0].tier || 0;
      const tiedTop = ranked.filter(c => (c.tier || 0) === topTier);
      if (tiedTop.length > 1 && tiedTop.includes(player)) return null;
      return ranked[0] === player;
    }
    const ranked = rankedCombatants(G.combatants);
    if (!ranked.length) return null;
    const top = ranked[0].kills;
    const tiedTop = ranked.filter(c => c.kills === top);
    if (tiedTop.length > 1 && tiedTop.includes(player)) return null;
    return ranked[0] === player;
  }
  return null;
}

G.mode = MODES.tdm;

const player = {
  isPlayer: true, name: 'YOU', team: 'tf',
  pos: new THREE.Vector3(), vel: new THREE.Vector3(),
  yaw: 0, pitch: 0,
  hp: 100, alive: false, kills: 0, deaths: 0, assists: 0,
  recentDamagers: [], // #16d: who's chipped me this engagement (assist source)
  crouched: false, crouchAmt: 0,
  prone: false, proneAmt: 0,
  stamina: 1, sprinting: false, winded: false,
  perks: new Set(),
  weapons: [], cur: 0,
  reloadT: 0, reloadDuration: 0, reloadWasEmpty: false,
  switchT: 0, fireCooldown: 0, burstQueue: 0,
  adsHeld: false, adsToggle: false, adsAmt: 0, bloom: 0,
  zoomLevel: 4, // live variable-scope zoom (x), reset to 4x on each ADS entry
  meleeT: 0, sinceDamage: 99, respawnT: 0, spawnProtectT: 0,
  speedNow: 0, onGround: true,
  airVX: 0, airVZ: 0, airSpeedCap: 0, // #18d: horizontal momentum preserved through a jump
  vault: null, forceCrouch: false,
  lastShotTime: -99,
  _stepT: 0, _killStreakCount: 0, _lastKillTime: -99, _streakKills: 0,
  _bankedStreaks: [], _streakSel: 0,
  // P60: per-life awarded set (>= trigger needs it — see registerKill) +
  // the streak loadout, computed at spawn in deploy() and nowhere else
  _streakAwarded: new Set(), equippedStreakIds: [],
  // #16a: one lethal ([F]) + one tactical ([T]) equipment, chosen per class
  // (either can be null = NONE). Set from the class in deploy().
  equip: 'frag', equipLeft: 0, equipTac: 'stun', equipTacLeft: 0,
  throwT: 0, cooking: null, cookKind: null, cookSlot: null,
  stunT: 0, stunMax: 1,
  flashT: 0, flashMaxT: 1, // P48: whiteout timer + its applied duration
};

const keys = {};
let firing = false, triggerEdge = false;

// Final-tier variable optic range/step. Fixed sniper scopes stay at 6x.
const ZOOM_MIN = 4, ZOOM_MAX = 8, ZOOM_STEP = 0.5;

const BOT_NAMES = {
  tf: ['HAVOC', 'FLINT', 'JESTER', 'MUSTANG', 'TALON', 'RATTLER', 'ONYX', 'DRIFTER', 'SABLE', 'VANDAL', 'CUTTER'],
  sp: ['GRIGORI', 'ANATOLY', 'VIKTOR', 'KIRIL', 'LEV', 'OLEG', 'SASHA', 'DMITRI', 'BORIS', 'ANDREI', 'PAVEL'],
};

// ============================================================
// Renderer / camera / viewmodel setup
// ============================================================
const canvas = document.getElementById('game');
G.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
G.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
G.renderer.setSize(window.innerWidth, window.innerHeight);
G.renderer.shadowMap.enabled = true;
G.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

G.camera = new THREE.PerspectiveCamera(80, window.innerWidth / window.innerHeight, 0.06, 300);
G.camera.rotation.order = 'YXZ';

window.addEventListener('resize', () => {
  G.renderer.setSize(window.innerWidth, window.innerHeight);
  G.camera.aspect = window.innerWidth / window.innerHeight;
  G.camera.updateProjectionMatrix();
});

// viewmodel (gun) attached to the camera
const vmRoot = new THREE.Group();
G.camera.add(vmRoot);
let vmGun = null, vmMuzzle = new THREE.Vector3();
const _vmCorner = new THREE.Vector3(); // scratch: prone ground-clamp corner probe
const _laserOrigin = new THREE.Vector3(), _laserDir = new THREE.Vector3();
const _laserPt = new THREE.Vector3(), _laserMid = new THREE.Vector3(), _laserSeg = new THREE.Vector3();
const _laserUpY = new THREE.Vector3(0, 1, 0);
let vmKick = 0, bobPhase = 0;
const muzzleLight = new THREE.PointLight(0xffc070, 0, 9);
muzzleLight.position.set(0.12, -0.12, -0.9);
G.camera.add(muzzleLight);

const VM_POS = {
  hip: new THREE.Vector3(0.27, -0.25, -0.52),
  ads: new THREE.Vector3(0, -0.082, -0.38),
};

// Muzzle-flash quad size per weapon class (#15b tuning)
const VM_FLASH = { ar: 0.12, marksman: 0.12, smg: 0.1, lmg: 0.15, sniper: 0.13, shotgun: 0.14, pistol: 0.08, crossbow: 0 };

const VM_RETICLE = {
  reddot: 0.005,
  holoDot: 0.004,
  holoRingInner: 0.0085,
  holoRingOuter: 0.011,
  acogHair: 0.0017,
  acogArm: 0.008,
  acogChevron: 0.010,
  scopeHair: 0.0015,
  scopeArm: 0.010,
};

// Red dot mount points (#9c): rail-top y + mount z per weapon key
// (model-type keys cover the generic fallback bodies). The dot centers
// 0.039 above y; buildViewModel shifts userData.adsPos so it lands on
// screen center at full ADS.
const VM_OPTIC = {
  mac10: { y:.064, z:-.118 }, m60: { y:.063, z:-.176 },
  f2000: { y: 0.056, z: -0.18 },
  crossbow: { y: 0.065, z: -0.16 },
  m4a1: { y: 0.059, z: -0.18 },
  scar: { y: 0.055, z: -0.14 },
  ak47: { y: 0.069, z: -0.24 },
  acr: { y: 0.041, z: -0.16 },
  tar21: { y: 0.048, z: -0.1 },
  famas: { y: 0.066, z: -0.13 },
  fal: { y: 0.04, z: -0.12 },
  mp5k: { y: 0.043, z: -0.1 },
  ump45: { y: 0.045, z: -0.12 },
  vector: { y: 0.05, z: -0.15 },
  p90: { y: 0.052, z: -0.18 },
  rpd: { y: 0.045, z: -0.15 },
  m240: { y: 0.05, z: -0.16 },
  mg4: { y: 0.046, z: -0.14 },
  m14: { y: 0.052, z: -0.22 },
  marksman: { y: 0.052, z: -0.22 },
  sniper: { y: 0.052, z: -0.22 },
  spas12: { y: 0.04, z: -0.1 },
  r870: { y: 0.038, z: -0.1 },
  aa12: { y: 0.05, z: -0.14 },
  ar: { y: 0.0425, z: -0.14 }, smg: { y: 0.045, z: -0.12 },
  lmg: { y: 0.05, z: -0.15 }, shotgun: { y: 0.04, z: -0.12 },
  pistol: { y: 0.07, z: -0.1 },
};

// Foregrip mount points (#9d): y = handguard/body underside (grip top), z =
// spot along the fore-end — per weapon because handguard depths/spans differ
// (model-type keys cover the generic fallback bodies). Stats (recoil/bloom
// ×.8) already flow through resolveWeaponDef; this table is visual only.
const VM_GRIP = {
  mac10: { y:-.04, z:-.211 }, m60: { y:-.06, z:-.51 },
  f2000: { y: -0.07, z: -0.46 },
  m4a1: { y: -0.039, z: -0.5 },
  scar: { y: -0.045, z: -0.42 },
  ak47: { y: -0.043, z: -0.52 },
  acr: { y: -0.043, z: -0.47 },
  tar21: { y: -0.066, z: -0.5 },
  famas: { y: -0.045, z: -0.36 },
  fal: { y: -0.042, z: -0.46 },
  mp5k: { y: -0.055, z: -0.23 },
  ump45: { y: -0.045, z: -0.3 },
  vector: { y: -0.088, z: -0.33 },
  p90: { y: -0.07, z: -0.3 },
  rpd: { y: -0.042, z: -0.47 },
  m240: { y: -0.045, z: -0.5 },
  mg4: { y: -0.05, z: -0.5 },
  m14: { y: -0.045, z: -0.48 },
  spas12: { y: -0.054, z: -0.4 },
  r870: { y: -0.054, z: -0.42 },
  aa12: { y: -0.04, z: -0.36 },
  ar: { y: -0.042, z: -0.45 }, smg: { y: -0.045, z: -0.32 },
  lmg: { y: -0.05, z: -0.5 }, marksman: { y: -0.045, z: -0.48 }, shotgun: { y: -0.07, z: -0.42 },
};

// Hand anchors (#10a): trigger-hand fist [y, z] on the pistol grip per
// weapon key (model-type keys cover the generic fallback bodies). The
// support fist derives from VM_GRIP (handguard underside / pump sleeve);
// `sup` overrides it where no grip point exists (pistols: mag well,
// snipers: fore stock) or where the derivation sits wrong (MP5K wraps
// its built-in vertical grip).
const VM_HANDS = {
  mac10: { trig:[-.087,-.044] }, m60: { trig:[-.086,-.066] },
  m9: { trig:[-.067,-.008], sup:[-.095,.007,'grip'] },
  f2000: { trig: [-0.088, -0.266] },
  m4a1: { trig: [-0.09, -0.05] },
  scar: { trig: [-0.088, -0.02] },
  ak47: { trig: [-0.09, -0.035] },
  acr: { trig: [-0.09, -0.04] },
  tar21: { trig: [-0.088, -0.24] },
  famas: { trig: [-0.092, -0.2] },
  fal: { trig: [-0.086, -0.04] },
  mp5k: { trig: [-0.072, -0.02], sup: [-0.115, -0.23, 'grip'] },
  ump45: { trig: [-0.088, -0.05] },
  vector: { trig: [-0.105, -0.03] },
  p90: { trig: [-0.105, -0.2] },
  rpd: { trig: [-0.088, -0.06] },
  m240: { trig: [-0.088, -0.05] },
  mg4: { trig: [-0.088, -0.05] },
  intervention: { trig: [-0.092, -0.1], sup: [-0.052, -0.45] },
  barrett: { trig: [-0.092, -0.04], sup: [-0.062, -0.5] },
  usp: { trig: [-0.075, -0.01], sup: [-0.105, 0.008, 'grip'] },
  deagle: { trig: [-0.08, 0], sup: [-0.115, 0.015, 'grip'] },
  g18: { trig: [-0.068, 0], sup: [-0.1, 0.012, 'grip'] },
  spas12: { trig: [-0.085, -0.03] },
  r870: { trig: [-0.085, -0.02] },
  aa12: { trig: [-0.09, 0.04] },
  ar: { trig: [-0.088, -0.06] }, smg: { trig: [-0.09, -0.02] },
  lmg: { trig: [-0.088, -0.05] }, marksman: { trig: [-0.08, -0.08], sup: [-0.055, -0.45] },
  sniper: { trig: [-0.08, -0.08], sup: [-0.055, -0.45] },
  shotgun: { trig: [-0.085, -0.03] }, pistol: { trig: [-0.068, 0], sup: [-0.096, 0.012, 'grip'] },
  crossbow: { trig: [-0.078, -0.02], sup: [-0.02, -0.42] }, // grip hand rear, support cups the fore-rail
};

// Mag pull (#10b): gun-local travel of the mag part + support hand when
// the reload anim pulls it, with an rx tip so the mag rocks out instead
// of sliding straight. Default suits underslung box mags; the P90's
// top-mounted mag lifts up and back off the rail instead.
const VM_MAG_PULL = {
  p90: { x: 0, y: 0.075, z: 0.15, rx: -0.25 },
  // AK magazines unlatch at the rear, then rock down and forward before
  // clearing the well. The slight side roll keeps the curved body readable.
  ak47: { x: -0.035, y: -0.15, z: -0.085, rx: 0.78, rz: -0.12 },
  default: { x: 0, y: -0.17, z: 0.06, rx: 0.45 },
};

// Camo palettes (#9e): 4 shades dark→light per camo, zero stat effect.
// A part's original color maps onto the ramp by luminance (camoShade), so
// recipe-local colors (SCAR tan, TAR-21 olive, P90 shell) recolor too —
// swapping only the injected dark/mid/wood would leave those guns bare.
// pattern camos multiply a shared grayscale blotch CanvasTexture into the
// Lambert color; gold is a flat swap. Attachment parts stay black.
const VM_CAMOS = {
  camoDesert:   { shades: [0x4f4530, 0x7d6c48, 0xa38e61, 0xc4ad7e], pattern: true },
  camoWoodland: { shades: [0x1f2b1a, 0x3a4f2e, 0x59683f, 0x7c8656], pattern: true },
  camoUrban:    { shades: [0x25292d, 0x444b52, 0x68717a, 0x9aa3aa], pattern: true },
  camoArctic:   { shades: [0x7d8790, 0xa2acb5, 0xc8d2d9, 0xf0f3f5], pattern: true },
  camoJungle:   { shades: [0x15271b, 0x284a2f, 0x3f6b42, 0x71935c], pattern: true },
  camoDigital:  { shades: [0x2b3134, 0x4a555b, 0x6b797f, 0x93a1a6], pattern: true },
  camoTiger:    { shades: [0x1b1710, 0x6c4518, 0xb56f20, 0xd49a3a], pattern: true },
  camoHex:      { shades: [0x1c2528, 0x365055, 0x5f7d7f, 0x91a6a4], pattern: true },
  camoCarbon:   { shades: [0x111315, 0x25292d, 0x3c4348, 0x5e666b], pattern: true },
  camoRedline:  { shades: [0x1a1010, 0x3a1c1d, 0x7c2428, 0xd13a3f], pattern: true },
  camoBlueSteel:{ shades: [0x13202d, 0x26415c, 0x3d6790, 0x78a3c4], pattern: true },
  camoTopo:     { shades: [0x2c3329, 0x526147, 0x81936e, 0xb8c49a], pattern: true },
  camoSplinter: { shades: [0x22261d, 0x535945, 0x858b6b, 0xb6ba91], pattern: true },
  camoGold:     { shades: [0x7a5714, 0xa87c1e, 0xd2a428, 0xf0c94e], pattern: false },
};

// A pair of shared grayscale tiles. Longitudinal tool marks on steel,
// isotropic stippling on injection-molded parts and rubber.
const weaponGrain = new Map();
function finishGrain(molded) {
  if (weaponGrain.has(molded)) return weaponGrain.get(molded);
  const n = 256, data = new Uint8Array(n*n*4);
  let seed = 2731;
  const rand = () => ((seed = Math.imul(seed,1664525)+1013904223 >>> 0) >>> 8)/16777216;
  for (let y=0; y<n; y++) {
    const groove = molded ? 0 : rand()*24;
    for (let x=0; x<n; x++) {
      const i = (y*n+x)*4;
      data[i] = data[i+1] = data[i+2] = 255-groove-rand()*(molded ? 62 : 26);
      data[i+3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data,n,n,THREE.RGBAFormat);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  weaponGrain.set(molded,texture);
  return texture;
}

// Longitudinal figure and fine pores in the clear-coated wood furniture.
function stockGrain() {
  if (weaponGrain.has('wood')) return weaponGrain.get('wood');
  const data=new Uint8Array(256*256*4);
  for(let v=0;v<256;v++) for(let u=0;u<256;u++) {
    const i=(v*256+u)*4;
    const arc=Math.sin(u*.018+v*.027)*3.7+Math.cos(u*.037-v*.015)*1.8;
    const ring=v+arc+.58*Math.sin(u*.066+v*.091);
    const pore=Math.sin(u*4.18+v*12.3)*Math.cos(u*.098-v*4.7);
    const value=201+20*Math.sin(ring*.31)+15*Math.sin(ring*1.6)+17*pore
      -41*Math.pow(.5+.5*Math.cos(ring*.89),8);
    data[i]=Math.min(255,value+9); data[i+1]=value; data[i+2]=value-7; data[i+3]=255;
  }
  const texture=new THREE.DataTexture(data,256,256,THREE.RGBAFormat);
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.anisotropy=4;
  texture.needsUpdate=true;
  weaponGrain.set('wood',texture);
  return texture;
}

// Shared blotch overlay for pattern camos — white base so the Lambert
// color shows through, gray ellipses darken into camo splotches. Box UVs
// stretch it per face, so splotch scale varies per part like real wraps.
let _camoTex = null;
function camoTexture() {
  if (_camoTex) return _camoTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 64, 64);
  const blots = [
    [9, 11, 12, 7, '#a0a0a0'], [34, 5, 10, 8, '#c4c4c4'], [55, 14, 11, 9, '#adadad'],
    [20, 30, 9, 11, '#b8b8b8'], [45, 34, 13, 8, '#9c9c9c'], [4, 44, 8, 9, '#c0c0c0'],
    [26, 52, 12, 8, '#a6a6a6'], [54, 54, 9, 10, '#bcbcbc'], [40, 20, 6, 6, '#949494'],
  ];
  for (const [x, y, rx, ry, c] of blots) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  _camoTex = new THREE.CanvasTexture(cv);
  return _camoTex;
}

// Map an original part color onto a camo shade ramp by luminance —
// gradient stops, not bands, so within-gun contrast (receiver vs mag vs
// furniture) survives the swap instead of flattening to one shade.
function camoShade(orig, shades) {
  const c = new THREE.Color(orig);
  const l = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  const t = Math.min(1, l / 0.55) * (shades.length - 1);
  const i = Math.min(shades.length - 2, Math.floor(t));
  return new THREE.Color(shades[i]).lerp(new THREE.Color(shades[i + 1]), t - i);
}

// Per-weapon viewmodel recipes: each builds the real gun's silhouette from
// part()/cyl() primitives and returns the muzzle distance (len). Sight line
// stays at local y ~0.06 so the shared VM_POS.ads still centers the irons
// (a mounted optic re-centers via userData.adsPos instead). Iron-sight
// parts go through `s` (not `p`) so an optic can hide them; centerline
// carry-handle / rail parts that would occlude an optic go through `o`;
// a built-in vertical foregrip goes through `u` so the foregrip attachment
// replaces it instead of doubling up (only the MP5K has one); mag parts go
// through `m` so the reload anim (#10b) can pull them — guns whose mag isn't
// a separate visible part (pistol-grip mags, SPAS tube, Vector mag-in-grip)
// skip it and only play the tilt + hand motion; pump sleeves / bolt handles
// go through `k` so the cycle anim (#10c) can slide them.
// Weapons without a recipe fall back to the generic per-class body below.
const VM_RECIPES = {
  mac10({ p, m, s, ring, cyl, black, mid, dark }) {
    // Compact stamped body with a wire stock and exposed charging knob.
    p(.073,.085,.293,dark,0,.004,-.106);
    p(.069,.035,.2,mid,0,-.044,-.078);
    p(.05,.112,.074,black,0,-.083,-.044);
    m(.036,.089,.057,mid,0,-.167,-.044);
    m(.04,.009,.063,black,0,-.211,-.044);
    cyl(.018,.078,mid,0,.006,-.285);
    for (let i=0; i<5; i++) cyl(.019,.004,black,0,.006,-.293-i*.007);
    for (const side of [-1,1]) {
      cyl(.005,.24,mid,.03*side,-.029,.057);
      p(.006,.049,.013,black,.03*side,-.052,.174);
      p(.006,.044,.026,mid,.026*side,.054,.018);
      s(.005,.042,.026,black,.024*side,.063,-.233);
    }
    p(.068,.012,.014,dark,0,-.076,.174);
    p(.016,.004,.143,black,0,.047,-.127);
    p(.033,.016,.024,mid,0,.055,-.078);
    s(.047,.011,.021,black,0,.054,.018);
    ring(.021,.013,black,0,.082,.018);
    s(.004,.035,.007,mid,0,.0645,-.233);
    return .324;
  },
  m60({ p, m, s, ring, cyl, dark, mid, black }) {
    const canvas = 0x5e6345;
    p(.093,.088,.399,dark,0,-.008,-.186);
    p(.066,.081,.138,black,0,-.025,.059);
    p(.072,.094,.021,mid,0,-.026,.131);
    p(.099,.024,.269,mid,0,.039,-.193);
    p(.063,.009,.228,dark,0,.054,-.198);
    for (let i=0; i<10; i++) p(.054,.006,.009,mid,0,.06,-.101-i*.02);
    p(.046,.119,.072,black,0,-.083,-.066);
    cyl(.023,.623,mid,0,.005,-.662);
    cyl(.015,.445,dark,0,-.037,-.572);
    p(.081,.073,.286,black,0,-.021,-.51);
    for (let i=0; i<10; i++) p(.086,.078,.009,dark,0,-.021,-.39-i*.027);
    cyl(.031,.059,black,0,.005,-.741);
    cyl(.026,.083,black,0,.005,-.956);
    m(.16,.145,.132,canvas,-.048,-.113,-.226);
    m(.168,.021,.14,0x404837,-.048,-.058,-.226);
    for (let i=0; i<7; i++) {
      const a = i*.238;
      const x = -.046-.071*Math.sin(a), y = -.06+.071*Math.cos(a);
      cyl(.009,.076,0xaf8446,x,y,-.235);
      cyl(.01,.018,black,x,y,-.223);
    }
    s(.052,.02,.037,black,0,.047,-.023);
    ring(.02,.013,black,0,.082,-.023);
    s(.006,.054,.008,mid,0,.055,-.743);
    for (const side of [-1,1]) {
      s(.005,.06,.02,dark,side*.022,.058,-.743);
      s(.008,.04,.021,mid,side*.019,.063,-.023);
    }
    return .998;
  },
  m9({ p, k, s, m, cyl, mid, dark, black }) {
    // Open slide, grooved grip and contrasting sight dots.
    p(.047,.035,.211,mid,0,.008,-.087);
    k(.048,.038,.089,dark,0,.042,-.023);
    cyl(.014,.173,0x636970,0,.042,-.154);
    k(.047,.039,.027,dark,0,.041,-.209);
    p(.042,.12,.066,black,0,-.052,-.008).rotation.x = -.19;
    m(.041,.012,.061,mid,0,-.112,.004);
    for (const side of [-1,1]) {
      k(.009,.031,.15,dark,side*.019,.039,-.134);
      for (let i=0; i<6; i++) k(.004,.027,.003,mid,side*.024,.041,-.005-i*.006);
      s(.012,.024,.019,black,side*.014,.069,.002);
      s(.005,.005,.002,0xe8ebd5,side*.014,.076,.012);
    }
    s(.007,.021,.014,black,0,.0715,-.208);
    s(.004,.005,.002,0xffd88d,0,.079,-.2);
    return .24;
  },
  f2000({ shell, p, s, m, ring, cyl, dark, mid, black }) {
    const polymer = 0x555849, inset = 0x34372f;
    // Enclosed bullpup stock, separate cheekpiece and rubber butt pad.
    shell(polymer,[
      [-.305,.061,.075,-.006],[-.276,.085,.098,-.014],
      [-.226,.089,.108,-.018],[-.168,.092,.128,-.028],
      [-.06,.094,.126,-.027],[.025,.094,.115,-.021],
      [.095,.096,.13,-.029],[.108,.093,.126,-.029],
    ]);
    shell(black,[[.102,.094,.126,-.029],[.107,.098,.13,-.029],
      [.123,.098,.13,-.029],[.134,.091,.123,-.029],[.137,.081,.112,-.029]]);
    shell(inset,[[-.133,.049,.014,.031],[-.09,.078,.025,.03],
      [.073,.085,.036,.027],[.101,.08,.032,.026],[.11,.07,.023,.024]]);
    shell(polymer,[[-.572,.049,.046,.003],[-.56,.072,.071,-.002],
      [-.48,.079,.079,-.004],[-.322,.082,.078,-.003],[-.245,.08,.074,-.002]]);
    shell(inset,[[-.57,.05,.038,-.023],[-.547,.081,.055,-.032],
      [-.452,.086,.074,-.037],[-.399,.079,.07,-.036],[-.355,.05,.045,-.027]]);
    for(let i=-5;i<=5;i++)
      p(.075-.0014*i*i,.004,.003,black,0,-.029+i*.009,.137,true);
    p(.046,.095,.056,inset,0,-.078,-.266).rotation.x = -.18;
    p(.035,.026,.145,polymer,0,-.112,-.325);
    p(.036,.088,.037,polymer,0,-.079,-.386).rotation.x = .25;
    m(.046,.118,.087,mid,0,-.115,-.112);
    m(.052,.016,.092,black,0,-.171,-.112);
    // Slotted rail, left charging handle, recessed panels and receiver pins.
    p(.052,.017,.43,black,0,.041,-.295);
    for (let i = 0; i < 19; i++) p(.048,.007,.012,mid,0,.052,-.094-i*.022);
    p(.006,.018,.184,black,-.04,.009,-.396);
    p(.042,.016,.028,mid,-.055,.01,-.336);
    for (const side of [-1,1]) {
      p(.004,.042,.16,inset,.046*side,-.022,-.045);
      for (let i = 0; i < 6; i++) p(.006,.019,.009,black,.04*side,-.023,-.42-i*.021);
      for (const z of [.067,-.156,-.238]) {
        const pin = cyl(.006,.005,mid,.046*side,.008,z);
        pin.rotation.y = Math.PI / 2;
      }
    }
    cyl(.019,.125,dark,0,.005,-.609);
    cyl(.022,.058,black,0,.005,-.667);
    for (let i = 0; i < 3; i++) cyl(.023,.005,mid,0,.005,-.648-i*.014);
    s(.04,.018,.022,black,0,.061,-.111);
    ring(.021,.015,black,0,.082,-.111);
    for (const side of [-1,1]) {
      s(.007,.017,.018,mid,side*.018,.066,-.111);
      s(.002,.002,.001,0xe8ddb6,side*.018,.082,-.1078);
    }
    s(.003,.004,.001,0xe7b665,0,.0795,-.493);
    s(.004,.029,.009,black,0,.0675,-.498);
    for (const side of [-1,1]) s(.005,.04,.014,dark,.018*side,.071,-.498);
    return .696;
  },
  // Crossbow: stock + grip + receiver toward the camera, a flight rail the bolt
  // rides forward on, and a bow (riser + two limbs + tip caps) at the front.
  // The bolt (a) and bowstring (str) go into their own groups so the reload
  // animation can slide/hide them. Rest pose = string cocked (drawn back), bolt
  // loaded on the rail.
  crossbow({ p, s, o, a, str, dark, mid, wood, black }) {
    const limb = 0x2a2c30, steel = 0x8a8f98, shaftC = 0x7a6a48, fletch = 0xbb3b2f;
    p(0.05, 0.05, 0.17, wood, 0, -0.008, 0.055);       // shoulder stock
    p(0.05, 0.055, 0.12, dark, 0, 0.006, -0.055);      // receiver / trigger housing
    p(0.032, 0.08, 0.045, black, 0, -0.062, -0.02);    // pistol grip
    p(0.016, 0.026, 0.02, mid, 0, -0.02, -0.078);      // trigger-guard nub
    p(0.03, 0.03, 0.6, dark, 0, 0.03, -0.34);          // flight rail
    o(0.013, 0.016, 0.6, mid, 0, 0.052, -0.34);        // top groove rib (clear under optics)
    s(0.012, 0.03, 0.02, dark, 0, 0.067, -0.55);       // front iron sight
    s(0.022, 0.025, 0.02, dark, 0, 0.0695, -0.11);     // rear iron sight
    p(0.055, 0.062, 0.05, mid, 0, 0.03, -0.6);         // front riser (limb mount)
    p(0.3, 0.024, 0.03, limb, -0.16, 0.032, -0.6);     // left limb
    p(0.3, 0.024, 0.03, limb, 0.16, 0.032, -0.6);      // right limb
    p(0.028, 0.032, 0.03, black, -0.305, 0.032, -0.6); // left tip cap
    p(0.028, 0.032, 0.03, black, 0.305, 0.032, -0.6);  // right tip cap
    str(0.64, 0.006, 0.006, black, 0, 0.052, -0.34);   // bowstring (cocked over the latch)
    a(0.011, 0.011, 0.34, shaftC, 0, 0.052, -0.5);     // bolt shaft
    a(0.03, 0.03, 0.055, steel, 0, 0.052, -0.69);      // broadhead tip
    a(0.004, 0.032, 0.05, fletch, 0, 0.068, -0.35);    // top fletch
    a(0.032, 0.004, 0.05, fletch, 0, 0.052, -0.35);    // side fletch
    return 0.72;
  },
  m4a1({ p, s, m, shell, ring, cyl, dark, mid, black }) {
    // Split the upper and lower receiver at the takedown pin line.
    cyl(.027,.43,dark,0,.016,-.219);
    p(.051,.052,.284,dark,0,-.017,-.142);
    p(.054,.036,.107,mid,0,-.044,-.18);
    p(.059,.008,.112,dark,0,-.062,-.18);
    p(.045,.012,.35,black,0,.047,-.257);
    for(let i=0;i<17;i++) p(.048,.006,.012,mid,0,.056,-.092-i*.02);
    p(.076,.012,.02,black,0,.034,-.014);
    p(.016,.023,.045,mid,-.03,.003,-.122);
    for (const z of [-.025,-.106,-.247])
      cyl(.006,.057,mid,0,-.014,z).rotation.y=Math.PI/2;
    shell(black,[[-.676,.052,.055,.002],[-.662,.063,.067,.001],
      [-.451,.073,.077,0],[-.427,.065,.067,0]]);
    for(let i=0;i<12;i++) cyl(.034+i*.00045,.008,dark,0,0,-.655+i*.017);
    cyl(.041,.026,mid,0,0,-.436);
    cyl(.012,.154,mid,0,.005,-.743);
    cyl(.017,.046,black,0,.005,-.797);
    for(let i=0;i<3;i++) cyl(.018,.003,mid,0,.005,-.779-i*.014);
    // Magazine ribs follow the removable magazine throughout reloads.
    m(.038,.139,.085,mid,0,-.105,-.18);
    m(.042,.011,.092,black,0,-.173,-.18);
    for(const side of [-1,1]) for(const z of [-.204,-.18,-.156])
      m(.004,.098,.009,dark,side*.019,-.115,z);
    cyl(.018,.152,mid,0,.013,.057);
    shell(dark,[[.026,.037,.036,.013],[.04,.05,.053,.009],
      [.128,.054,.058,.007],[.152,.049,.055,.005]]);
    shell(black,[[.119,.041,.073,-.008],[.14,.052,.114,-.026],
      [.159,.054,.116,-.026],[.166,.048,.11,-.026]]);
    p(.027,.024,.095,dark,0,-.041,.092).rotation.x=.38;
    p(.033,.107,.045,black,0,-.082,-.042,true).rotation.x=-.24;
    p(.012,.009,.081,black,0,-.075,-.099);
    s(.04,.014,.04,black,0,.061,-.118);
    ring(.019,.013,black,0,.082,-.118);
    for(const side of [-1,1]) {
      s(.007,.028,.024,mid,.02*side,.071,-.118);
      s(.006,.052,.014,dark,.014*side,.058,-.668).rotation.z=side*.13;
    }
    s(.036,.025,.026,dark,0,.039,-.668);
    s(.004,.032,.007,black,0,.066,-.668);
    return 0.82;
  },
  // Original fixed-stock Type 3 AK-47: milled receiver, reddish shellacked
  // furniture, ribbed rock-and-lock steel magazine, right-side carrier handle,
  // 800 m tangent rear leaf, and the threaded front post between protective
  // ears. The sight geometry itself produces the ADS picture: an open rear
  // notch framing the centered front post, never a generic aperture ring.
  ak47({ p, s, o, m, k, dark, mid, black, weapon }) {
    const blued = 0x24272a, bluedHi = 0x34383b;
    const shellac = 0x7d351f, shellacDark = 0x562416;

    // Milled receiver and smooth Type 3 top cover. Thin dark side insets read
    // as the characteristic slanted lightening cuts without turning the solid
    // low-poly receiver into a modern stamped AKM shell.
    p(0.062, 0.09, 0.46, blued, 0, 0, -0.22);          // milled receiver
    p(0.054, 0.038, 0.36, bluedHi, 0, 0.052, -0.19);   // smooth top cover
    const cutL = p(0.008, 0.035, 0.19, black, -0.059, 0.004, -0.22);
    const cutR = p(0.008, 0.035, 0.19, black, 0.059, 0.004, -0.22);
    cutL.rotation.x = cutR.rotation.x = -0.08;

    // Reddish Soviet shellac furniture: fixed stock, separate pistol grip,
    // lower handguard and the smaller upper gas-tube handguard.
    p(0.056, 0.095, 0.3, shellac, 0, -0.008, 0.15);    // fixed wood stock
    p(0.058, 0.088, 0.045, shellacDark, 0, -0.005, 0.31); // steel buttplate edge
    const grip = p(0.042, 0.105, 0.055, shellacDark, 0, -0.082, -0.035);
    grip.rotation.x = -0.18;
    p(0.068, 0.07, 0.27, shellac, 0, -0.015, -0.52);   // lower handguard
    p(0.052, 0.045, 0.25, shellacDark, 0, 0.045, -0.51); // upper handguard

    // Long-stroke gas system, barrel, gas block and original straight muzzle
    // thread protector (no AKM slant brake on a Type 3).
    p(0.027, 0.027, 0.4, bluedHi, 0, 0.018, -0.68);    // gas tube
    p(0.022, 0.022, 0.44, mid, 0, -0.005, -0.77);     // barrel
    p(0.055, 0.075, 0.055, blued, 0, 0.018, -0.69);   // gas block
    p(0.03, 0.03, 0.09, blued, 0, -0.005, -1.025);    // thread protector
    p(0.009, 0.009, 0.64, bluedHi, 0, -0.038, -0.7);  // cleaning rod

    // Strongly curved ribbed 30-round stamped-steel magazine. Extended Mags
    // keeps the agreed 45-round game capacity and adds a fourth visible lower
    // section so the attachment is not a stat-only change.
    const magSeg = (y, z, rx, h, d) => {
      const seg = m(0.05, h, d, blued, 0, y, z);
      seg.rotation.x = rx;
      return seg;
    };
    magSeg(-0.078, -0.18, 0.05, 0.07, 0.09);
    magSeg(-0.132, -0.19, 0.18, 0.072, 0.088);
    magSeg(-0.185, -0.215, 0.34, 0.07, 0.084);
    for (const y of [-0.11, -0.155, -0.2]) m(0.055, 0.009, 0.088, black, 0, y, -0.205);
    if (weapon.attachments && weapon.attachments.includes('extmags')) {
      magSeg(-0.238, -0.255, 0.48, 0.072, 0.08);
      m(0.055, 0.009, 0.084, black, 0, -0.25, -0.27);
    }

    // Selector and right-side charging handle move as a group only during an
    // empty reload. Tactical reloads leave the chambered round untouched.
    p(0.008, 0.018, 0.22, bluedHi, 0.065, 0.022, -0.16); // selector lever
    k(0.075, 0.014, 0.018, bluedHi, 0.06, 0.045, -0.12); // carrier/handle arm
    k(0.024, 0.022, 0.028, black, 0.096, 0.045, -0.12);  // charging knob

    // Type 3 tangent rear sight: forward-mounted leaf, sliding range collar,
    // shallow open notch, battle setting plus eight visible scale ticks.
    s(0.054, 0.012, 0.19, blued, 0, 0.057, -0.365);     // tangent leaf
    s(0.066, 0.022, 0.035, black, 0, 0.064, -0.415);    // range slider
    s(0.018, 0.034, 0.018, black, -0.018, 0.079, -0.275); // rear notch left
    s(0.018, 0.034, 0.018, black, 0.018, 0.079, -0.275);  // rear notch right
    for (let i = 0; i < 8; i++) {
      const z = -0.315 - i * 0.018;
      s(0.012, 0.006, 0.006, bluedHi, i % 2 ? 0.018 : -0.018, 0.066, z);
    }

    // Threaded front post in its windage drum. The two tall ears and their
    // inward-curving caps remain distinct, so the post is never mistaken for
    // a full circular hood in the sight picture.
    s(0.066, 0.026, 0.034, blued, 0, 0.043, -0.885);    // windage drum/base
    s(0.009, 0.055, 0.012, black, 0, 0.069, -0.885);    // threaded post
    const earL = s(0.012, 0.07, 0.018, blued, -0.03, 0.066, -0.885);
    const earR = s(0.012, 0.07, 0.018, blued, 0.03, 0.066, -0.885);
    const capL = s(0.024, 0.012, 0.018, blued, -0.022, 0.098, -0.885);
    const capR = s(0.024, 0.012, 0.018, blued, 0.022, 0.098, -0.885);
    capL.rotation.z = -0.32;
    capR.rotation.z = 0.32;

    // A narrow receiver-cover spine is hidden with the irons whenever the
    // removable optic bridge mounts. It is part of the bare Type 3 silhouette.
    o(0.018, 0.012, 0.3, bluedHi, 0, 0.074, -0.19);
    return 1.07;
  },
  scar({ p, s, m, black }) {
    const tan = 0x8d7c58, tanDk = 0x6f6248;
    p(0.055, 0.1, 0.56, tan, 0, 0.005, -0.27);       // tall slab receiver
    p(0.026, 0.026, 0.22, black, 0, 0.012, -0.65);   // barrel
    m(0.04, 0.12, 0.085, tanDk, 0, -0.095, -0.16);   // 20-rd box mag
    p(0.05, 0.09, 0.16, tan, 0, 0.005, 0.09);        // wide stock
    p(0.04, 0.028, 0.1, tanDk, 0, 0.062, 0.08);      // cheek riser
    p(0.03, 0.07, 0.035, black, 0, -0.07, -0.02);    // grip
    s(0.014, 0.042, 0.02, black, 0, 0.062, -0.54);   // folding front sight
    s(0.018, 0.034, 0.02, black, 0, 0.058, -0.08);
    return 0.78;
  },
  acr({ p, s, m, dark, mid }) {
    const poly = 0x454a52;
    p(0.055, 0.082, 0.4, poly, 0, 0, -0.22);         // upper
    p(0.06, 0.07, 0.26, dark, 0, -0.008, -0.5);      // wide handguard
    p(0.024, 0.024, 0.16, mid, 0, 0.006, -0.7);      // barrel
    m(0.038, 0.13, 0.09, dark, 0, -0.1, -0.17);      // mag
    p(0.046, 0.085, 0.18, poly, 0, -0.005, 0.08);    // folding stock
    p(0.03, 0.07, 0.035, dark, 0, -0.072, -0.04);    // grip
    s(0.014, 0.042, 0.02, dark, 0, 0.06, -0.56);
    s(0.018, 0.034, 0.02, dark, 0, 0.056, -0.1);
    return 0.78;
  },
  tar21({ p, s, m, dark }) {
    const olive = 0x565e49;
    p(0.06, 0.095, 0.62, olive, 0, 0, -0.19);        // one-piece bullpup body
    p(0.055, 0.075, 0.14, olive, 0, -0.028, -0.53);  // sloped fore-end
    p(0.026, 0.026, 0.16, dark, 0, 0.01, -0.62);     // barrel
    m(0.038, 0.12, 0.08, dark, 0, -0.1, 0.04);       // mag BEHIND the grip
    p(0.03, 0.062, 0.04, dark, 0, -0.072, -0.24);    // grip well forward
    s(0.014, 0.04, 0.02, dark, 0, 0.062, -0.44);
    s(0.018, 0.032, 0.02, dark, 0, 0.058, 0);
    return 0.7;
  },
  famas({ p, s, m, dark, mid }) {
    p(0.055, 0.08, 0.56, dark, 0, -0.005, -0.15);    // bullpup body
    p(0.026, 0.026, 0.26, mid, 0, 0.008, -0.55);     // barrel
    p(0.022, 0.022, 0.46, mid, 0, 0.055, -0.13);     // full-length carry handle
    p(0.016, 0.03, 0.02, mid, 0, 0.038, 0.07);       // handle posts
    p(0.016, 0.03, 0.02, mid, 0, 0.038, -0.33);
    m(0.038, 0.115, 0.075, mid, 0, -0.1, 0.06);      // mag behind grip
    p(0.03, 0.062, 0.04, dark, 0, -0.075, -0.2);     // grip
    s(0.012, 0.03, 0.018, dark, 0, 0.062, -0.34);    // sights at the handle ends
    s(0.014, 0.026, 0.018, dark, 0, 0.06, 0.08);
    return 0.7;
  },
  fal({ p, s, m, dark, mid, wood }) {
    p(0.05, 0.08, 0.5, dark, 0, 0, -0.25);           // long slim receiver
    p(0.022, 0.022, 0.4, mid, 0, 0.008, -0.66);      // slim barrel
    m(0.036, 0.12, 0.085, mid, 0, -0.095, -0.16);    // 20-rd mag
    p(0.05, 0.085, 0.18, wood, 0, -0.005, 0.08);     // wood stock
    p(0.03, 0.068, 0.04, wood, 0, -0.07, -0.04);     // wood grip
    p(0.054, 0.06, 0.18, wood, 0, -0.012, -0.44);    // wood handguard
    s(0.014, 0.05, 0.02, dark, 0, 0.062, -0.78);     // tall front sight
    s(0.016, 0.032, 0.02, dark, 0, 0.055, -0.06);
    return 0.88;
  },
  mp5k({ p, s, u, m, dark, mid }) {
    // MP5K identity: ultra-short front, vertical foregrip, a forward-curling
    // 30-rd banana ahead of the pistol grip, no stock, HK drum rear sight.
    p(0.05, 0.078, 0.34, dark, 0, 0, -0.12);         // slim stubby receiver
    p(0.026, 0.026, 0.06, mid, 0, 0.004, -0.33);     // very short snub barrel
    p(0.055, 0.06, 0.11, mid, 0, -0.03, -0.26);      // fat front handguard
    u(0.036, 0.098, 0.05, dark, 0, -0.108, -0.26);   // built-in vertical foregrip
    m(0.032, 0.092, 0.052, mid, 0, -0.07, -0.12);    // 30-rd banana, upper body...
    const m2 = m(0.03, 0.092, 0.05, mid, 0, -0.162, -0.138); // ...lower half, meeting it
    m2.rotation.x = 0.4;                             // curls forward toward the muzzle
    const grip = p(0.032, 0.076, 0.048, dark, 0, -0.052, -0.005); // pistol grip
    grip.rotation.x = -0.2;                          // raked back
    p(0.044, 0.078, 0.05, dark, 0, 0, 0.055);        // short receiver rear cap (no stock)
    s(0.022, 0.038, 0.024, dark, 0, 0.06, -0.3);     // hooded front sight
    s(0.026, 0.032, 0.024, dark, 0, 0.056, 0.02);    // HK drum rear sight
    return 0.34;
  },
  ump45({ p, s, m, dark }) {
    // UMP45 identity: long flat polymer receiver, a long slightly forward-
    // raked .45 stick mag, and a skeletal side-folding stock (thin strut +
    // buttplate) reading from the over-the-shoulder angle.
    const poly = 0x3d4148;
    p(0.05, 0.084, 0.44, poly, 0, 0, -0.16);         // long flat polymer receiver
    p(0.024, 0.024, 0.12, dark, 0, 0.006, -0.44);    // barrel
    const mag = m(0.034, 0.16, 0.062, dark, 0, -0.12, -0.11); // long .45 stick mag
    mag.rotation.x = 0.16;                            // slight forward rake
    const grip = p(0.032, 0.072, 0.046, dark, 0, -0.055, 0.0); // pistol grip
    grip.rotation.x = -0.16;                          // raked back
    p(0.026, 0.024, 0.19, poly, 0, 0.028, 0.135);    // upper folding-stock strut
    p(0.02, 0.05, 0.02, poly, 0, -0.008, 0.135);     // stock crossbar
    p(0.03, 0.088, 0.026, poly, 0, 0.02, 0.235);     // buttplate
    s(0.013, 0.038, 0.02, dark, 0, 0.06, -0.37);     // front post
    s(0.015, 0.032, 0.02, dark, 0, 0.057, -0.02);    // rear sight
    return 0.5;
  },
  vector({ p, s, dark, mid }) {
    p(0.05, 0.06, 0.42, dark, 0, 0.02, -0.17);       // upper rail/receiver
    p(0.052, 0.085, 0.2, dark, 0, -0.045, -0.27);    // deep recoil housing
    const grip = p(0.036, 0.13, 0.05, mid, 0, -0.095, -0.03); // mag-in-grip
    grip.rotation.x = -0.12;
    p(0.028, 0.045, 0.14, dark, 0, 0.025, 0.06);     // thin stock bar
    p(0.036, 0.06, 0.03, dark, 0, 0.01, 0.13);       // butt pad
    p(0.024, 0.024, 0.07, mid, 0, 0.02, -0.41);      // barrel
    s(0.012, 0.034, 0.018, dark, 0, 0.062, -0.36);
    s(0.014, 0.03, 0.018, dark, 0, 0.058, 0);
    return 0.46;
  },
  p90({ p, s, m, dark }) {
    const shell = 0x3c4038, magc = 0x6a7562;
    p(0.055, 0.09, 0.52, shell, 0, -0.025, -0.11);   // one-piece bullpup shell
    m(0.045, 0.028, 0.36, magc, 0, 0.038, -0.14);    // top-mounted mag
    p(0.05, 0.06, 0.06, shell, 0, 0.03, 0.12);       // humped butt
    p(0.024, 0.024, 0.09, dark, 0, 0.02, -0.41);     // barrel stub
    p(0.04, 0.06, 0.05, shell, 0, -0.095, -0.2);     // trigger-loop grip
    s(0.026, 0.03, 0.05, dark, 0, 0.062, -0.2);      // reflex sight block
    s(0.012, 0.024, 0.016, dark, 0, 0.06, -0.32);
    return 0.46;
  },
  rpd({ p, s, m, dark, mid, wood }) {
    p(0.06, 0.09, 0.5, dark, 0, 0, -0.25);           // receiver
    p(0.028, 0.028, 0.42, mid, 0, 0.008, -0.68);     // long barrel
    m(0.11, 0.11, 0.1, mid, 0, -0.09, -0.22);        // belt drum
    p(0.048, 0.08, 0.16, wood, 0, -0.005, 0.06);     // wood stock
    p(0.03, 0.065, 0.04, wood, 0, -0.07, -0.06);     // wood grip
    p(0.054, 0.055, 0.14, wood, 0, -0.015, -0.47);   // wood handguard
    p(0.012, 0.012, 0.22, dark, 0.02, -0.035, -0.76);  // folded bipod legs
    p(0.012, 0.012, 0.22, dark, -0.02, -0.035, -0.76);
    s(0.014, 0.05, 0.02, dark, 0, 0.065, -0.84);     // tall front sight
    s(0.016, 0.034, 0.02, dark, 0, 0.058, -0.1);
    return 0.9;
  },
  // M240 — the heavy: all-steel black, long barrel, boxy hanging ammo box
  // (not the RPD's round drum), folding carry handle on a top rail.
  m240({ p, s, o, m, dark, mid }) {
    p(0.066, 0.1, 0.56, dark, 0, 0, -0.26);          // heavy receiver
    p(0.034, 0.034, 0.5, mid, 0, 0.006, -0.76);      // long heavy barrel
    p(0.03, 0.05, 0.14, dark, 0, 0.022, -0.56);      // gas tube / bipod collar
    m(0.1, 0.13, 0.15, dark, 0, -0.115, -0.15);      // rectangular ammo box
    p(0.055, 0.02, 0.05, mid, 0, -0.045, -0.15);     // belt feed lip
    o(0.022, 0.05, 0.3, dark, 0, 0.056, -0.28);      // top carry-handle rail
    o(0.03, 0.05, 0.055, dark, 0, 0.084, -0.4);      // folding carry handle
    p(0.05, 0.085, 0.16, dark, 0, -0.005, 0.08);     // solid stock
    p(0.04, 0.06, 0.03, dark, 0, -0.005, 0.18);      // butt pad
    p(0.03, 0.065, 0.04, dark, 0, -0.072, -0.05);    // grip
    p(0.012, 0.012, 0.26, dark, 0.03, -0.04, -0.82); // folded bipod legs
    p(0.012, 0.012, 0.26, dark, -0.03, -0.04, -0.82);
    s(0.014, 0.05, 0.02, dark, 0, 0.066, -0.86);     // tall front sight
    s(0.016, 0.034, 0.02, dark, 0, 0.058, -0.08);    // rear
    return 0.98;
  },
  // MG4 — the fast light one: modern olive polymer, ventilated handguard,
  // smaller plastic ammo box, full-length top rail, skeletal folding stock.
  mg4({ p, s, m, dark, mid }) {
    const poly = 0x4a4d42;
    p(0.058, 0.092, 0.5, poly, 0, 0, -0.23);         // polymer receiver
    p(0.028, 0.028, 0.44, mid, 0, 0.006, -0.7);      // barrel
    p(0.05, 0.05, 0.2, dark, 0, -0.008, -0.5);       // ventilated handguard
    m(0.085, 0.11, 0.12, poly, 0, -0.1, -0.16);      // plastic ammo box
    p(0.02, 0.05, 0.32, dark, 0, 0.056, -0.25);      // full-length top rail
    p(0.046, 0.075, 0.16, poly, 0, -0.005, 0.07);    // folding stock
    p(0.024, 0.03, 0.1, dark, 0, 0.024, 0.1);        // stock strut
    p(0.03, 0.065, 0.04, dark, 0, -0.072, -0.05);    // grip
    p(0.012, 0.012, 0.22, dark, 0.025, -0.038, -0.78); // folded bipod legs
    p(0.012, 0.012, 0.22, dark, -0.025, -0.038, -0.78);
    s(0.014, 0.044, 0.02, dark, 0, 0.06, -0.8);      // front sight
    s(0.016, 0.032, 0.02, dark, 0, 0.056, -0.06);    // rear
    return 0.92;
  },
  // M14/M1A iron-sight silhouette: adjustable rear aperture with flanking
  // windage/elevation knobs, then a narrow front blade protected by ears near
  // the flash suppressor. The center rail clears whenever an optic mounts.
  m14({ p, s, o, m, ring, dark, mid, wood, black }) {
    p(0.052, 0.078, 0.52, dark, 0, 0, -0.25);          // receiver
    p(0.055, 0.062, 0.34, wood, 0, -0.006, -0.62);     // fore stock
    p(0.024, 0.024, 0.34, mid, 0, 0.008, -0.92);       // barrel
    p(0.038, 0.038, 0.1, black, 0, 0.008, -1.13);      // flash suppressor
    p(0.02, 0.018, 0.12, black, 0, 0.008, -1.19);      // suppressor cage
    m(0.04, 0.135, 0.095, mid, 0, -0.105, -0.2);       // 15-round box mag
    p(0.052, 0.082, 0.22, wood, 0, -0.008, 0.12);      // shoulder stock
    p(0.032, 0.07, 0.045, dark, 0, -0.072, -0.02);     // grip
    p(0.018, 0.022, 0.42, mid, 0.026, 0.024, -0.47);   // operating rod
    o(0.046, 0.012, 0.38, black, 0, 0.052, -0.36);     // optic rail

    s(0.054, 0.018, 0.035, black, 0, 0.052, -0.065);   // rear sight base
    s(0.012, 0.028, 0.028, black, -0.027, 0.065, -0.065); // adjustment knobs
    s(0.012, 0.028, 0.028, black, 0.027, 0.065, -0.065);
    ring(0.015, 0.006, black, 0, 0.078, -0.066);        // rear aperture
    s(0.01, 0.036, 0.014, black, 0, 0.071, -1.02);     // front blade
    s(0.009, 0.043, 0.014, black, -0.019, 0.071, -1.02); // protective ears
    s(0.009, 0.043, 0.014, black, 0.019, 0.071, -1.02);
    return 1.2;
  },
  intervention({ p, m, k, dark, mid, black }) {
    p(0.045, 0.07, 0.6, dark, 0, 0, -0.3);           // chassis
    p(0.024, 0.024, 0.46, mid, 0, 0.006, -0.83);     // long fluted barrel
    p(0.04, 0.04, 0.08, dark, 0, 0.006, -1.09);      // muzzle brake
    k(0.055, 0.016, 0.016, mid, 0.048, 0.03, -0.07); // bolt handle arm, right side
    k(0.02, 0.022, 0.022, dark, 0.082, 0.03, -0.07); // bolt knob
    p(0.028, 0.024, 0.22, dark, 0, 0.028, 0.12);     // skeleton stock spine
    p(0.024, 0.02, 0.18, dark, 0, -0.042, 0.13);     // skeleton lower rail
    p(0.034, 0.1, 0.035, dark, 0, -0.005, 0.24);     // butt plate
    p(0.03, 0.07, 0.04, mid, 0, -0.075, -0.1);       // grip
    m(0.034, 0.055, 0.08, mid, 0, -0.06, -0.32);     // box mag
    p(0.012, 0.012, 0.16, dark, 0.02, -0.03, -0.85); // folded bipod
    p(0.012, 0.012, 0.16, dark, -0.02, -0.03, -0.85);
    return 1.15;
  },
  barrett({ p, m, dark, mid, black }) {
    p(0.058, 0.09, 0.72, dark, 0, 0, -0.28);         // thick receiver
    p(0.03, 0.03, 0.3, mid, 0, 0.008, -0.78);        // barrel
    p(0.062, 0.055, 0.14, dark, 0, 0.008, -0.99);    // huge arrow muzzle brake
    p(0.095, 0.035, 0.07, mid, 0, 0.008, -0.97);     // brake side fins
    m(0.042, 0.1, 0.15, mid, 0, -0.095, -0.3);       // long box mag
    p(0.05, 0.09, 0.045, dark, 0, -0.005, 0.1);      // butt pad
    p(0.03, 0.07, 0.04, dark, 0, -0.075, -0.04);     // grip
    p(0.02, 0.05, 0.3, mid, 0, -0.062, -0.55);       // lower spring housing
    return 1.06;
  },
  usp({ p, k, s, dark, mid }) {
    k(0.04, 0.052, 0.25, dark, 0, 0.036, -0.105);    // squared slide
    p(0.038, 0.028, 0.2, mid, 0, 0, -0.1);           // frame w/ rail
    p(0.036, 0.115, 0.06, mid, 0, -0.055, -0.01);    // grip
    p(0.012, 0.01, 0.05, dark, 0, -0.022, -0.16);    // trigger guard
    s(0.012, 0.026, 0.015, dark, 0, 0.075, -0.21);
    s(0.016, 0.024, 0.015, dark, 0, 0.073, -0.01);
    return 0.24;
  },
  deagle({ p, k, s, dark }) {
    const steel = 0x565b63;
    k(0.05, 0.06, 0.31, steel, 0, 0.03, -0.135);     // huge slab slide
    k(0.028, 0.018, 0.3, steel, 0, 0.066, -0.13);    // flat top rib
    p(0.044, 0.03, 0.22, dark, 0, -0.005, -0.1);     // frame
    p(0.04, 0.12, 0.065, dark, 0, -0.062, 0);        // big grip
    p(0.014, 0.012, 0.05, dark, 0, -0.028, -0.17);   // trigger guard
    s(0.012, 0.024, 0.015, dark, 0, 0.085, -0.26);   // sights on the rib
    s(0.018, 0.022, 0.015, dark, 0, 0.083, -0.02);
    return 0.29;
  },
  g18({ p, k, s, m, dark, mid }) {
    const poly = 0x33363b;
    k(0.038, 0.048, 0.22, dark, 0, 0.032, -0.095);   // compact slide
    p(0.036, 0.026, 0.17, poly, 0, -0.002, -0.085);  // frame
    p(0.034, 0.1, 0.055, poly, 0, -0.052, 0);        // grip
    m(0.026, 0.1, 0.038, mid, 0, -0.15, 0.005);      // 33-rd extended mag
    s(0.011, 0.024, 0.014, dark, 0, 0.068, -0.185);
    s(0.014, 0.022, 0.014, dark, 0, 0.066, 0);
    return 0.22;
  },
  spas12({ p, s, k, dark, mid }) {
    const poly = 0x2c2f34;
    p(0.05, 0.08, 0.34, dark, 0, 0, -0.11);          // receiver
    p(0.038, 0.042, 0.42, mid, 0, 0.03, -0.44);      // barrel + heat shield
    p(0.028, 0.028, 0.4, dark, 0, -0.028, -0.43);    // mag tube below
    k(0.05, 0.052, 0.15, poly, 0, -0.028, -0.4);     // pump sleeve
    p(0.026, 0.02, 0.16, mid, 0, 0.035, 0.1);        // folding-stock top bar
    p(0.04, 0.062, 0.03, dark, 0, 0.01, 0.19);       // butt pad
    p(0.03, 0.065, 0.04, dark, 0, -0.068, -0.03);    // grip
    s(0.014, 0.036, 0.02, dark, 0, 0.062, -0.62);
    s(0.016, 0.03, 0.02, dark, 0, 0.058, -0.04);
    return 0.68;
  },
  r870({ p, s, k, dark, mid }) {
    const poly = 0x2f3236;
    p(0.048, 0.075, 0.36, dark, 0, 0, -0.1);         // steel receiver
    p(0.026, 0.026, 0.48, mid, 0, 0.03, -0.5);       // barrel
    p(0.024, 0.024, 0.42, dark, 0, -0.028, -0.47);   // mag tube below
    k(0.05, 0.052, 0.16, poly, 0, -0.028, -0.42);    // pump sleeve
    p(0.042, 0.068, 0.18, poly, 0, -0.002, 0.12);    // synthetic stock
    p(0.04, 0.06, 0.03, dark, 0, 0.002, 0.22);       // butt pad
    p(0.03, 0.065, 0.04, poly, 0, -0.068, -0.02);    // pistol grip
    s(0.012, 0.034, 0.02, dark, 0, 0.06, -0.72);     // bead front post
    s(0.016, 0.03, 0.02, dark, 0, 0.058, -0.03);     // rear notch
    return 0.75;
  },
  aa12({ p, s, m, dark, mid }) {
    const poly = 0x33363a;
    p(0.056, 0.09, 0.6, poly, 0, 0.005, -0.16);      // slab receiver, integral stock line
    p(0.05, 0.075, 0.16, poly, 0, -0.002, 0.2);      // thick butt
    p(0.032, 0.032, 0.2, mid, 0, 0.022, -0.55);      // fat barrel
    m(0.07, 0.1, 0.1, mid, 0, -0.092, -0.16);        // 8-rd drum mag
    p(0.03, 0.065, 0.04, dark, 0, -0.072, 0.04);     // grip behind the drum
    s(0.014, 0.034, 0.02, dark, 0, 0.065, -0.52);    // front sight tower
    s(0.016, 0.03, 0.02, dark, 0, 0.06, -0.04);      // rear tower
    return 0.66;
  },
};

// Models own their geometry and materials, but share the flash and camo maps.
let holstering = null;
function disposeWeapon(model) {
  vmRoot.remove(model);
  model.traverse(part => {
    part.geometry?.dispose();
    if (part.material && part.material !== Graphics.flash) part.material.dispose();
  });
}

function releaseViewModel() {
  if (holstering) disposeWeapon(holstering.model);
  if (vmGun) disposeWeapon(vmGun);
  holstering = vmGun = null;
}

function buildViewModel(w, switching = false) {
  if (switching && vmGun && !holstering) {
    holstering = { model:vmGun, position:vmGun.position.clone(), rotation:vmGun.rotation.clone() };
    vmGun.userData.flash.visible = false;
    const laser = vmGun.userData.laser;
    if (laser) laser.beam.visible = laser.dot.visible = false;
  } else releaseViewModel();
  // #16c: the tomahawk is its own held viewmodel (an axe + one fist), built
  // apart from the gun machinery — no sights/mag/attachments. axeBody groups
  // the hatchet so it can hide while the axe is out (thrown, mag 0).
  if (w.model === 'tomahawk') { vmGun = buildAxeViewModel(); vmRoot.add(vmGun); return; }
  const g = new THREE.Group();
  // camo (#9e): while camoOn, every part color routes through the shade
  // ramp (+ blotch map for pattern camos); cleared after the base gun so
  // mounted attachments (optic, foregrip) keep their black furniture
  const camoId = w.attachments && w.attachments.find(id => VM_CAMOS[id]);
  let camoOn = camoId ? VM_CAMOS[camoId] : null;
  const mat = (c, molded = false) => new THREE.MeshPhongMaterial({
    color: camoOn ? camoShade(c, camoOn.shades) : c,
    map: camoOn?.pattern ? camoTexture() : finishGrain(molded),
    specular: molded ? (c === black ? 0x080809 : 0x1c1d19) : 0x42464c,
    shininess: molded ? 15 : 48,
    bumpMap: molded ? finishGrain(true) : null,
    bumpScale: .0006,
  });
  const shell = (color, sections) => {
    g.add(new THREE.Mesh(Graphics.shell(sections), mat(color, true)));
  };
  const part = (wd, h, d, c, x, y, z, molded = false) => {
    const geometry = Graphics.bevel(wd,h,d);
    const material = mat(c,molded);
    if (!camoOn && (c===wood || c===0x7d351f || c===0x562416)) {
      const {position,normal,uv}=geometry.attributes;
      // Run the grain along the stock or down the grip, including bevels.
      for(let i=0;i<position.count;i++) {
        const a=position.getX(i)/wd, b=position.getY(i)/h, f=position.getZ(i)/d;
        const face=Math.abs(normal.getX(i))>.5;
        uv.setXY(i,.5+(d>h?f:b),.5+(face?(d>h?b:f):a));
      }
      material.map=stockGrain();
      material.color.multiplyScalar(1.13);
      material.specular.setHex(0x2e211a);
      material.shininess=28;
    }
    // Rubbed edges catch light on blued and parkerized parts. Use the
    // bevel normals so broad faces retain their original finish and camo.
    const red=c>>16, blue=c&255;
    if (!molded && red<105 && Math.abs(red-blue)<18 && Math.min(wd,h,d)>.005) {
      const normal=geometry.attributes.normal;
      const shades=new Float32Array(normal.count*3);
      for(let i=0;i<normal.count;i++) {
        const face=Math.max(Math.abs(normal.getX(i)),Math.abs(normal.getY(i)),Math.abs(normal.getZ(i)));
        const wear=1+(1-face)*(.55+.32*Math.sin(i*13+x*97+y*71+z*52));
        shades.fill(wear,3*i,3*i+3);
      }
      geometry.setAttribute('color',new THREE.BufferAttribute(shades,3));
      material.vertexColors=true;
    }
    const m = new THREE.Mesh(geometry,material);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const cyl = (r, l, c, x, y, z) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 20), mat(c));
    m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const vcyl = (r, l, c, x, y, z) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 20), mat(c));
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const tube = (r, l, c, x, y, z) => {
    const material = mat(c);
    material.side = THREE.DoubleSide;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 14, 1, true), material);
    m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const irons = [];
  const sight = (...a) => { const m = part(...a); irons.push(m); return m; };
  const sightRing = (outer, inner, c, x, y, z) => {
    // Revolve the beveled aperture around the bore, retaining the clear radius.
    const lip = (outer-inner)*.22;
    const profile = [[outer,-.004],[outer,.002],[outer-lip,.003],
      [inner+lip,.003],[inner,.002],[inner,-.004],[outer,-.004]];
    const geo = new THREE.LatheGeometry(profile.map(([r,z])=>new THREE.Vector2(r,z)),40);
    geo.rotateX(Math.PI/2);
    const m = new THREE.Mesh(geo, mat(c));
    m.position.set(x, y, z);
    g.add(m);
    irons.push(m);
    return m;
  };
  const opticObstructions = [];
  const opticClearance = (...a) => { const m = part(...a); opticObstructions.push(m); return m; };
  const builtinGrips = [];
  const ugrip = (...a) => { const m = part(...a); builtinGrips.push(m); return m; };
  const magParts = [];
  const magp = (...a) => { const m = part(...a); magParts.push(m); return m; };
  const cycleParts = [];
  const cyclep = (...a) => { const m = part(...a); cycleParts.push(m); return m; };
  // crossbow: the loaded bolt + the bowstring re-parent into their own groups
  // so updateCameraAndViewmodel can slide/hide them for the per-shot reload.
  const arrowParts = [];
  const arrowp = (...a) => { const m = part(...a); arrowParts.push(m); return m; };
  const stringParts = [];
  const stringp = (...a) => { const m = part(...a); stringParts.push(m); return m; };
  const dark = 0x26282c, mid = 0x3a3d42, wood = 0x6e5637, black = 0x1a1c1f;
  const type = w.model;
  const flashSize = VM_FLASH[type] || 0.12;
  let len = 0.62;
  const recipe = VM_RECIPES[w.key];
  if (recipe) {
    len = recipe({ shell, p: part, s: sight, ring: sightRing, o: opticClearance, u: ugrip,
      m: magp, k: cyclep, a: arrowp, str: stringp, cyl, dark, mid, wood, black,
      weapon: w });
  } else if (type === 'ar') {
    part(0.055, 0.085, 0.62, dark, 0, 0, -0.31);
    part(0.03, 0.03, 0.3, mid, 0, 0.005, -0.68);         // barrel
    magp(0.04, 0.14, 0.1, mid, 0, -0.1, -0.2);           // mag
    part(0.05, 0.08, 0.16, dark, 0, -0.01, 0.02);        // stock
    sight(0.014, 0.045, 0.02, dark, 0, 0.062, -0.55);    // front sight
    sight(0.014, 0.04, 0.02, dark, 0, 0.06, -0.12);      // rear sight
    len = 0.83;
  } else if (type === 'smg') {
    part(0.055, 0.09, 0.42, dark, 0, 0, -0.21);
    part(0.028, 0.028, 0.16, mid, 0, 0.008, -0.48);
    magp(0.038, 0.16, 0.08, mid, 0, -0.11, -0.12);
    sight(0.014, 0.04, 0.02, dark, 0, 0.062, -0.38);
    sight(0.014, 0.036, 0.02, dark, 0, 0.058, -0.06);
    len = 0.57;
  } else if (type === 'lmg') {
    part(0.065, 0.1, 0.7, dark, 0, 0, -0.35);
    part(0.034, 0.034, 0.3, mid, 0, 0.005, -0.83);
    magp(0.12, 0.12, 0.1, mid, 0, -0.1, -0.25);          // drum
    part(0.05, 0.08, 0.14, wood, 0, -0.01, 0.04);
    sight(0.014, 0.05, 0.02, dark, 0, 0.07, -0.62);
    len = 0.99;
  } else if (type === 'sniper') {
    part(0.05, 0.075, 0.9, dark, 0, 0, -0.45);
    part(0.026, 0.026, 0.32, mid, 0, 0.006, -1.0);
    part(0.045, 0.09, 0.2, wood, 0, -0.015, 0.05);
    len = 1.17;
  } else if (type === 'shotgun') {
    part(0.05, 0.08, 0.7, dark, 0, 0, -0.35);
    part(0.03, 0.03, 0.24, mid, 0, -0.045, -0.5);        // tube
    cyclep(0.045, 0.05, 0.14, wood, 0, -0.045, -0.42);   // pump
    part(0.05, 0.075, 0.16, wood, 0, -0.005, 0.03);
    sight(0.014, 0.04, 0.02, dark, 0, 0.056, -0.66);
    len = 0.72;
  } else { // pistol
    part(0.04, 0.07, 0.24, dark, 0, 0.03, -0.1);
    part(0.036, 0.13, 0.06, mid, 0, -0.05, -0.02);
    sight(0.012, 0.03, 0.015, dark, 0, 0.078, -0.2);
    len = 0.24;
  }
  camoOn = null; // base gun built — attachments below stay black
  // Optics hide the default irons and move the ADS anchor to the mounted
  // sight. Snipers without an optic get the shared fixed 6x tube; every
  // attachment, including the longer variable scope, replaces that default.
  g.userData.adsPos = VM_POS.ads.clone();
  const opticId = w.attachments && w.attachments.find(id =>
    id === 'reddot' || id === 'holo' || id === 'acog' || id === 'variableScope');
  const mnt = VM_OPTIC[w.key] || VM_OPTIC[type] || { y: 0.045, z: -0.12 };
  const scopeCross = (retY, z) => {
    const material = new THREE.MeshBasicMaterial({ color: 0x090909, side: THREE.DoubleSide });
    const hbar = new THREE.Mesh(new THREE.BoxGeometry(VM_RETICLE.scopeArm, VM_RETICLE.scopeHair, 0.003), material);
    hbar.position.set(0, retY, z);
    g.add(hbar);
    const vbar = new THREE.Mesh(new THREE.BoxGeometry(VM_RETICLE.scopeHair, VM_RETICLE.scopeArm, 0.003), material.clone());
    vbar.position.set(0, retY, z);
    g.add(vbar);
  };
  const mountScope = variable => {
    const retY = mnt.y + 0.052;
    const length = variable ? 0.34 : 0.25;
    const centerZ = mnt.z - (variable ? 0.025 : 0);
    part(0.052, 0.012, 0.13, black, 0, mnt.y + 0.008, centerZ); // rail base
    for (const z of [centerZ - length * 0.27, centerZ + length * 0.27]) {
      part(0.01, 0.052, 0.014, black, -0.022, mnt.y + 0.034, z); // ring legs
      part(0.01, 0.052, 0.014, black, 0.022, mnt.y + 0.034, z);
      tube(0.032, 0.018, black, 0, retY, z);                       // mounting ring
    }
    tube(0.026, length, black, 0, retY, centerZ);                  // hollow main tube
    tube(variable ? 0.04 : 0.036, 0.058, black, 0, retY, centerZ - length * 0.48); // objective bell
    tube(variable ? 0.034 : 0.031, 0.05, black, 0, retY, centerZ + length * 0.48); // eyepiece
    if (variable) {
      vcyl(0.016, 0.05, black, 0, retY + 0.044, centerZ);          // elevation turret
      vcyl(0.021, 0.009, mid, 0, retY + 0.071, centerZ);           // knurled cap
      vcyl(0.013, 0.042, black, 0.045, retY, centerZ);             // windage turret
    }
    scopeCross(retY, centerZ + length * 0.51);
    g.userData.adsPos.y = -retY;
  };

  if (!opticId && w.defaultSight === 'fixedScope') mountScope(false);
  if (opticId) {
    // The original Type 3 has no permanent top rail. Any optic gets a
    // removable black bridge clamped over the receiver cover; bare irons keep
    // the historically correct unmodified silhouette.
    if (w.key === 'ak47') {
      part(0.064, 0.016, 0.42, black, 0, mnt.y - 0.004, -0.21);
      part(0.014, 0.075, 0.028, black, -0.045, mnt.y - 0.036, -0.08);
      part(0.014, 0.075, 0.028, black, 0.045, mnt.y - 0.036, -0.08);
    }
    for (const m of irons) m.visible = false;
    for (const m of opticObstructions) m.visible = false;
    const glow = () => new THREE.MeshBasicMaterial({ color: w.reticleColor || 0xff2020, side: THREE.DoubleSide });
    let retY;
    if (opticId === 'reddot') {
      part(0.04, 0.014, 0.08, black, 0, mnt.y + 0.007, mnt.z);        // rail base
      retY = mnt.y + 0.039;
      part(0.007, 0.05, 0.026, black, -0.0215, retY, mnt.z);          // tube walls
      part(0.007, 0.05, 0.026, black, 0.0215, retY, mnt.z);
      part(0.05, 0.007, 0.026, black, 0, mnt.y + 0.0675, mnt.z);      // tube top
      const dot = new THREE.Mesh(new THREE.BoxGeometry(VM_RETICLE.reddot, VM_RETICLE.reddot, 0.004), glow());
      dot.position.set(0, retY, mnt.z);
      g.add(dot);
    } else if (opticId === 'acog') {
      // P54: ACOG — closed magnifier silhouette built as an open-eyeline
      // frame (solid boxes would black out screen center at ADS): riser,
      // four tube walls, a wider objective-bell collar up front. Crosshair
      // reticle (two thin bars) sits on the eyepiece plane and tints with
      // the same per-class reticle color as the dot/holo.
      part(0.04, 0.014, 0.08, black, 0, mnt.y + 0.007, mnt.z);        // rail base
      retY = mnt.y + 0.043;
      part(0.03, 0.012, 0.03, black, 0, mnt.y + 0.017, mnt.z);        // riser
      part(0.007, 0.042, 0.12, black, -0.0215, retY, mnt.z);          // tube walls
      part(0.007, 0.042, 0.12, black, 0.0215, retY, mnt.z);
      part(0.05, 0.007, 0.12, black, 0, retY + 0.0215, mnt.z);
      part(0.05, 0.007, 0.12, black, 0, retY - 0.0215, mnt.z);
      part(0.008, 0.056, 0.02, black, -0.028, retY, mnt.z - 0.068);   // objective bell collar
      part(0.008, 0.056, 0.02, black, 0.028, retY, mnt.z - 0.068);
      part(0.064, 0.008, 0.02, black, 0, retY + 0.028, mnt.z - 0.068);
      part(0.064, 0.008, 0.02, black, 0, retY - 0.028, mnt.z - 0.068);
      const hair = VM_RETICLE.acogHair;
      const arm = VM_RETICLE.acogArm;
      if (w.acogReticle === 'chevron') {
        for (const sign of [-1, 1]) {
          const ch = new THREE.Mesh(new THREE.BoxGeometry(VM_RETICLE.acogChevron, hair, 0.003), glow());
          ch.position.set(sign * VM_RETICLE.acogChevron * 0.32, retY - 0.002, mnt.z);
          // The inner ends meet above the outer ends: an upright ^ chevron.
          ch.rotation.z = -sign * 0.72;
          g.add(ch);
        }
      } else {
        const hbar = new THREE.Mesh(new THREE.BoxGeometry(arm, hair, 0.003), glow());
        hbar.position.set(0, retY, mnt.z);
        g.add(hbar);
        const vbar = new THREE.Mesh(new THREE.BoxGeometry(hair, arm, 0.003), glow());
        vbar.position.set(0, retY, mnt.z);
        g.add(vbar);
      }
    } else if (opticId === 'variableScope') {
      mountScope(true);
      retY = -g.userData.adsPos.y;
    } else {
      // holo: wide flat open window frame with a circle-dot reticle
      part(0.04, 0.014, 0.08, black, 0, mnt.y + 0.007, mnt.z);        // rail base
      retY = mnt.y + 0.046;
      part(0.008, 0.056, 0.03, black, -0.034, retY, mnt.z);           // window side walls
      part(0.008, 0.056, 0.03, black, 0.034, retY, mnt.z);
      part(0.076, 0.008, 0.03, black, 0, retY + 0.032, mnt.z);        // frame top
      part(0.076, 0.012, 0.04, black, 0, retY - 0.034, mnt.z);        // emitter shelf
      const ring = new THREE.Mesh(new THREE.RingGeometry(VM_RETICLE.holoRingInner, VM_RETICLE.holoRingOuter, 20), glow());
      ring.position.set(0, retY, mnt.z);
      g.add(ring);
      const dot = new THREE.Mesh(new THREE.BoxGeometry(VM_RETICLE.holoDot, VM_RETICLE.holoDot, 0.003), glow());
      dot.position.set(0, retY, mnt.z);
      g.add(dot);
    }
    g.userData.adsPos.y = -retY; // camera-space y=0 at full ADS -> reticle exactly on the aim point
  }
  // Exposed on the mesh for browser-level visual contract checks and replay
  // diagnostics; gameplay still consumes the local arrays directly above.
  g.userData.weaponKey = w.key;
  g.userData.irons = irons;
  g.userData.opticId = opticId || null;
  // foregrip (#9d): vertical grip hung off the handguard underside — collar
  // at the mount, raked shaft, bottom cap. A recipe's built-in grip (MP5K)
  // hides so the mounted one replaces it.
  if (w.attachments && w.attachments.includes('foregrip')) {
    for (const m of builtinGrips) m.visible = false;
    const mnt = VM_GRIP[w.key] || VM_GRIP[type] || { y: -0.045, z: -0.35 };
    part(0.04, 0.014, 0.056, black, 0, mnt.y - 0.007, mnt.z);            // mount collar
    const shaft = part(0.032, 0.1, 0.04, black, 0, mnt.y - 0.062, mnt.z - 0.006);
    shaft.rotation.x = 0.12;                                             // slight forward rake
    part(0.036, 0.014, 0.044, black, 0, mnt.y - 0.115, mnt.z - 0.012);   // flared bottom cap
  }
  // laser (#19c): a small emitter box on the handguard rail plus a bright
  // beam that raycasts to the first wall each frame (updateCameraAndViewmodel
  // sets the length + dot). Mount derives off the foregrip's handguard point
  // — right side of the rail, near barrel height — so no per-gun table.
  if (w.attachments && w.attachments.includes('laser')) {
    const lm = VM_GRIP[w.key] || VM_GRIP[type] || { y: -0.045, z: -0.35 };
    const ex = 0.05, ey = lm.y + 0.052, ez = lm.z + 0.02;      // emitter local pos
    part(0.028, 0.026, 0.055, black, ex, ey, ez);              // rail-mounted housing
    const beamCol = w.laserColor || 0x30ff44;
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.006),
      new THREE.MeshBasicMaterial({ color: beamCol }));
    lens.position.set(ex, ey, ez - 0.03);                      // glowing front lens
    g.add(lens);
    // beam: unit-length cylinder along its Y axis, positioned/oriented/scaled
    // per frame to span emitter → crosshair dot; additive so it reads as light
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 1, 6),
      new THREE.MeshBasicMaterial({ color: beamCol, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false }));
    g.add(beam);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 8),
      new THREE.MeshBasicMaterial({ color: beamCol, transparent: true, opacity: 0.9, depthWrite: false }));
    g.add(dot);
    g.userData.laser = { beam, dot, emit: new THREE.Vector3(ex, ey, ez - 0.03), maxLen: 60 };
  }
  // mag handle (#10b): tagged mag parts re-parent into one group so the
  // reload anim moves them as a unit — rest pose is the zero transform,
  // and the per-gun pull direction rides userData with them. Guns with
  // no tagged mag (pistol-grip mags, tube-fed) get no handle and only
  // play the tilt + hand motion.
  g.userData.magPull = VM_MAG_PULL[w.key] || VM_MAG_PULL.default;
  if (magParts.length) {
    const mg = new THREE.Group();
    g.add(mg);
    for (const pm of magParts) mg.add(pm);
    g.userData.magPart = mg;
  }
  // pump/bolt handle (#10c): tagged cycle parts (pump sleeve, bolt arm +
  // knob) re-parent into one group at zero transform like the mag, so the
  // cycle anim slides them as a unit and rest = identity.
  if (cycleParts.length) {
    const pg = new THREE.Group();
    g.add(pg);
    for (const pm of cycleParts) pg.add(pm);
    if (type === 'pistol') {
      pg.add(...irons);
      g.userData.slide = pg;
      g.userData.slideAge = Infinity;
    } else g.userData.pumpPart = pg;
  }
  if (arrowParts.length) {
    const ag = new THREE.Group();
    g.add(ag);
    for (const pm of arrowParts) ag.add(pm);
    g.userData.arrow = ag;
  }
  if (stringParts.length) {
    const sg = new THREE.Group();
    g.add(sg);
    for (const pm of stringParts) sg.add(pm);
    g.userData.bowString = sg;
  }
  // hands (#10a): gloved arms as children of the gun group, so bob/
  // kick/sprint pose carries them for free. Two hand styles: 'grip'
  // wraps a vertical grip (fingers stacked down the front face), 'cup'
  // cradles the handguard from below (fingers curling up the far side).
  // The sleeve hangs off a wrist pivot GROUP behind the hand, so wrist +
  // cuff + forearm rotate together like a joint — no hand/sleeve gap at
  // any angle. Built after camoOn clears so skin/sleeve never remap;
  // Glove and sleeve shapes use a broader radius than hard surfaces.
  const cloth = color => new THREE.MeshLambertMaterial({ color, map:surfaceGrain });
  const glove = 0x282c2d, fabric = 0x42443e;
  const arm = (hy, hz, style, side, foreYaw, forePitch) => {
    const a = new THREE.Group();
    a.position.set(style === 'grip' ? side * 0.006 : 0, hy, hz);
    const b = (wd, hh, dd, c, px, py, pz) => {
      const m = new THREE.Mesh(Graphics.bevel(wd, hh, dd, 0.37), cloth(c));
      m.position.set(px, py, pz);
      a.add(m);
      return m;
    };
    // Each digit follows a curled path from knuckle to finger pad.
    function finger(r,points) {
      const path = new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));
      const geo = new THREE.TubeGeometry(path,8,r,8,false);
      const {position,normal} = geo.attributes;
      for (let i=0;i<position.count;i++) {
        const u = Math.floor(i/9)/8;
        const taper = u===1 ? 1 : u>.8 ? .23 : 0;
        position.setXYZ(i,position.getX(i)-normal.getX(i)*r*taper,
          position.getY(i)-normal.getY(i)*r*taper,position.getZ(i)-normal.getZ(i)*r*taper);
      }
      a.add(new THREE.Mesh(geo,cloth(fabric)));
    }
    if (style === 'grip') {
      b(.053,.067,.061,glove,side*.003,-.003,.012);
      for (let i=0;i<4;i++) {
        const y = .022-i*.016, z = -.024+i*.001;
        finger(.0086,[[side*.018,y,.002],[side*.027,y,z+.01],
          [side*.017,y,z],[-side*.009,y,z],[-side*.023,y,z+.016]]);
      }
      finger(.011,[[-side*.008,-.008,.024],[-side*.033,.014,.006],
        [-side*.029,.024,-.014],[-side*.015,.025,-.023]]);
    } else {
      b(.062,.043,.076,glove,0,-.009,.004);
      for (let i=0;i<4;i++) {
        const z = -.029+i*.017;
        finger(.009,[[.009,-.014,z],[.031,-.005,z],[.035,.019,z],
          [.031,.033-i*.003,z],[.019,.034-i*.003,z]]);
      }
      finger(.012,[[-.016,-.012,.031],[-.036,.006,.018],
        [-.039,.024,-.007],[-.033,.028,-.032]]);
      b(.014,.029,.045,0x181d1f,-.028,-.008,.013).rotation.x = -.24;
    }
    const wrist = new THREE.Group();                        // joint pivot at the hand's back edge
    wrist.position.set(side * 0.004, -0.01, style === 'grip' ? 0.03 : 0.046);
    wrist.rotation.set(forePitch, foreYaw, side * -0.12);
    a.add(wrist);
    // A single continuous sleeve from the closure band to the elbow. Vary
    // fold depth around the arm instead of drawing rigid rings at the wrist.
    const profile = [[.022,-.018],[.027,.014],[.034,.019],[.035,.052],
      [.031,.062],[.042,.071],[.045,.087],[.038,.106],[.046,.119],
      [.04,.139],[.044,.172],[.049,.201],[.043,.217],[.048,.255],
      [.051,.302],[.05,.352],[.053,.55]];
    const geo = new THREE.LatheGeometry(profile.map(([r,z]) => new THREE.Vector2(r,z)),18);
    const {position,uv} = geo.attributes;
    for (let i=0;i<position.count;i++) {
      const a = uv.getX(i)*Math.PI*2;
      const z = position.getY(i);
      const fold = z>.065 ? Math.sin(a*2+z*37)*.009+Math.cos(a+z*52)*.007 : 0;
      position.setXYZ(i,position.getX(i)*(1+fold*4),z+fold,position.getZ(i)*.93);
      uv.setXY(i,.035+.82*uv.getX(i),.04+z*1.68);
    }
    geo.computeVertexNormals();
    geo.rotateX(Math.PI/2);
    const jacket = new THREE.Mesh(geo,new THREE.MeshLambertMaterial({
      color:0x69785a,map:soldierMaterial.map,
    }));
    wrist.add(jacket);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(.036,.036,.023,18),cloth(glove));
    band.rotation.x = Math.PI/2;
    band.position.z = .038;
    wrist.add(band);
    g.add(a);
    return a;
  };
  const hnd = VM_HANDS[w.key] || VM_HANDS[type] || VM_HANDS.ar;
  g.userData.armTrigger = arm(hnd.trig[0], hnd.trig[1], 'grip', 1, 0.18, 0.66);
  // #10c moves the trigger hand to the bolt handle — rest saved like the
  // support arm's below
  g.userData.armTrigger.userData.rest = g.userData.armTrigger.position.clone();
  const gm = VM_GRIP[w.key] || VM_GRIP[type];
  const sup = (w.attachments && w.attachments.includes('foregrip') && gm)
    ? [gm.y - 0.055, gm.z - 0.005, 'grip']                  // wrap the mounted grip shaft
    : hnd.sup || (gm ? [gm.y - 0.024, gm.z] : [-0.05, -0.4]);
  // #10b/#10c animate the support arm — rest pose saved so the animator
  // can offset from it and snap back
  g.userData.armSupport = arm(sup[0], sup[1], sup[2] || 'cup', -1, -0.58, 0.55);
  g.userData.armSupport.userData.rest = g.userData.armSupport.position.clone();
  // Match attachments, flash and tracer origin to the slide on each pistol.
  const muzzleY = ({ m9:.042, usp:.036, deagle:.03, g18:.032 })[w.key] ?? .005;
  if (w.key === 'usp' || w.key === 'g18' || w.key === 'deagle') {
    cyl(.013,.074,0x31343a,0,muzzleY,-len+.036);
    cyl(.008,.003,0x090a0b,0,muzzleY,-len);
  }
  let muzzleZ = -len, fSize = flashSize;
  if (w.attachments && w.attachments.includes('suppressor')) {
    cyl(0.027, 0.22, 0x17191c, 0, muzzleY, -len - 0.1);  // the can
    cyl(0.017, 0.02, 0x0d0e10, 0, muzzleY, -len - 0.205); // dark bore cap
    muzzleZ = -len - 0.21;
    fSize = flashSize * 0.5;
  } else if (w.attachments && w.attachments.includes('compensator')) {
    // compensator — a stubby ported muzzle brake. Loud, so the flash stays
    // full-size; the vents just push it forward off the ports.
    cyl(0.033, 0.085, 0x26282d, 0, muzzleY, -len - 0.045);       // brake body
    part(0.08, 0.02, 0.052, 0x0e1013, 0, muzzleY + .028, -len - 0.05);  // top vent slot
    part(0.08, 0.02, 0.052, 0x0e1013, 0, muzzleY - .025, -len - 0.05);  // bottom vent slot
    muzzleZ = -len - 0.09;
  }
  // muzzle flash quad
  const flash = new THREE.Mesh(
    new THREE.PlaneGeometry(fSize, fSize),
    Graphics.flash);
  flash.position.set(0, muzzleY, muzzleZ);
  flash.visible = false;
  g.add(flash);
  g.userData.flash = flash;
  g.userData.muzzleLocal = new THREE.Vector3(0, muzzleY, muzzleZ);
  // lowest solid point of the gun relative to its anchor (arms excluded —
  // sleeves lying in the ground read correctly when prone): drives the
  // prone ground clamp in updateCameraAndViewmodel
  {
    const bb = new THREE.Box3();
    const solid = new THREE.Box3().makeEmpty();
    const laser = g.userData.laser;
    let minY = 0;
    for (const c of g.children) {
      if (c === g.userData.armTrigger || c === g.userData.armSupport || c === flash) continue;
      // laser beam/dot are pooled meshes parked at the origin until the
      // per-frame update places them — the unit beam would read as -0.5
      if (laser && (c === laser.beam || c === laser.dot)) continue;
      bb.setFromObject(c);
      solid.union(bb);
      if (bb.min.y < minY) minY = bb.min.y;
    }
    g.userData.vmMinY = minY;
    // Full solid AABB in the gun's local frame — the prone ground clamp
    // transforms its corners to world space to find the muzzle-first low
    // point once the camera pitch tilts the weapon toward the deck.
    g.userData.vmSolidBox = solid;
  }
  g.position.copy(VM_POS.hip);
  vmGun = g;
  vmRoot.add(g);
}

// #16c: held tomahawk viewmodel — a tapered hatchet gripped in one fist.
// The hatchet lives in a userData.axeBody group so updateCameraAndViewmodel
// can hide it while the axe is airborne/on the ground (mag 0), leaving the
// empty hand. Safe with the shared update loop: it carries adsPos +
// muzzleLocal and no magPart/pumpPart/laser, all of which are guarded there.
function buildAxeViewModel() {
  const g = new THREE.Group();
  const axe = buildTomahawkMesh(0);
  axe.rotation.set(.15,.04,-.27);
  g.add(axe);
  g.userData.axeBody = axe;
  const hand = new THREE.Group();
  const glove = new THREE.MeshLambertMaterial({color:0x30332e,map:surfaceGrain});
  function pad(w,h,d,x,y,z) {
    const mesh=new THREE.Mesh(Graphics.bevel(w,h,d,.39),glove);
    mesh.position.set(x,y,z);
    hand.add(mesh);
  }
  pad(.058,.065,.086,.014,-.017,0);
  for(let i=0;i<4;i++) pad(.033,.052,.02,-.015,-.006,-.032+.021*i);
  pad(.054,.026,.034,.004,.019,-.026);
  const sleeve=new THREE.Mesh(Graphics.shell([[.027,.067,.064,-.018],
    [.065,.078,.075,-.018],[.082,.074,.072,-.02],[.10,.092,.09,-.026],
    [.155,.088,.084,-.03],[.27,.107,.106,-.047]]),
    new THREE.MeshLambertMaterial({color:0x69785a,map:soldierMaterial.map}));
  hand.add(sleeve);
  g.add(hand);
  // shared-loop contract: an ADS anchor and a (never-shown) muzzle point
  g.userData.adsPos = new THREE.Vector3(0.04, -0.12, -0.4);
  g.userData.muzzleLocal = new THREE.Vector3(0, 0, -0.4);
  g.position.copy(VM_POS.hip);
  return g;
}

// melee knife viewmodel — built once, shown only during the meleeT swing
const vmKnife = (() => {
  const g = buildKnifeMesh(true);
  const glove = new THREE.MeshLambertMaterial({color:0x313331,map:surfaceGrain});
  function pad(w,h,d,x,y,z) {
    const m=new THREE.Mesh(Graphics.bevel(w,h,d,.38),glove);
    m.position.set(x,y,z);
    g.add(m);
  }
  pad(.055,.062,.085,-.009,-.009,.077);
  for(let i=0;i<4;i++) pad(.045,.031,.019,.008,.016,.042+i*.021);
  pad(.026,.044,.047,-.023,.01,.045);
  const fore = new THREE.Group();
  fore.position.set(0,-.012,.1);
  fore.rotation.set(.32,-.85,0);
  fore.add(new THREE.Mesh(Graphics.shell([[0,.048,.054,0],[.034,.063,.064,0],
    [.062,.079,.075,0],[.089,.071,.068,0],[.115,.085,.092,0],
    [.15,.077,.081,0],[.26,.1,.105,0],[.58,.12,.12,0]]),
    new THREE.MeshLambertMaterial({color:0x626d51,map:soldierMaterial.map})));
  g.add(fore);
  g.visible = false;
  vmRoot.add(g);
  return g;
})();

// stab keyframes (camera-space pos + euler), meleeT-relative: the left fist
// enters from the lower-LEFT, cocks back, then THRUSTS the blade forward while
// crossing to the RIGHT, and retracts down-right. The blade points forward
// (rot.y ~ 0, small ± yaw) the whole time so it reads as a stab, not a slash;
// the thrust is the z push (pulled-back -0.3 -> extended -0.7), the left->right
// is the x sweep (-0.34 -> +0.2)
const KNIFE_POSES = {
  start:  { p: new THREE.Vector3(-0.36, -0.32, -0.42), r: new THREE.Vector3(0.1, 0.5, 0.05) },
  windup: { p: new THREE.Vector3(-0.26, -0.22, -0.4),  r: new THREE.Vector3(0.06, 0.45, 0.05) },
  end:    { p: new THREE.Vector3(0.16, -0.2, -0.72),   r: new THREE.Vector3(0.02, -0.15, -0.05) },
  exit:   { p: new THREE.Vector3(0.3, -0.5, -0.5),     r: new THREE.Vector3(0.15, -0.25, -0.05) },
};
function poseKnife(a, b, u) {
  vmKnife.position.lerpVectors(a.p, b.p, u);
  vmKnife.rotation.set(
    THREE.MathUtils.lerp(a.r.x, b.r.x, u),
    THREE.MathUtils.lerp(a.r.y, b.r.y, u),
    THREE.MathUtils.lerp(a.r.z, b.r.z, u));
}

// ============================================================
// Effects — pooled tracers & impact sparks
// ============================================================
const FX = { tracers: [], sparks: [], fires: [], smokes: [] };

// Reuse one batch for the last 96 impacts. Cosmetic variation uses the
// slot index so firing never changes the random sequence used for spread.
function impactBatch(scene) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.translate(64,64);
  const soot = ctx.createRadialGradient(0,0,10,0,0,62);
  soot.addColorStop(0,'rgba(22,16,12,.92)');
  soot.addColorStop(1,'rgba(22,16,12,0)');
  ctx.fillStyle = soot;
  ctx.fillRect(-64,-64,128,128);
  function chip(radius, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i=0; i<22; i++) {
      const a = Math.PI*i/11;
      const r = radius*(1+.21*Math.sin(i*17));
      ctx.lineTo(r*Math.cos(a),r*Math.sin(a));
    }
    ctx.closePath();
    ctx.fill();
  }
  chip(23,'rgba(222,207,182,.7)');
  chip(17,'#392d27');
  chip(12,'#100e0c');
  const batch = new THREE.InstancedMesh(new THREE.PlaneGeometry(),
    new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(canvas),
      transparent:true, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-1,
      polygonOffsetUnits:-2}),96);
  batch.count = 0;
  scene.add(batch);
  const pose = new THREE.Object3D();
  const normal = new THREE.Vector3(), forward = new THREE.Vector3(0,0,1);
  let slot = 0;
  return ({point,box}) => {
    // Skip narrow trim and edge strikes so the plane never hangs over a corner.
    const size = .085 + .024*Math.sin(slot*5);
    normal.set(0,0,0);
    for (const axis of ['x','y','z']) {
      const low = point[axis]-box.min[axis], high = box.max[axis]-point[axis];
      if (Math.min(low,high)<1e-5) {
        if (normal.lengthSq()) return;
        normal[axis] = low<high ? -1 : 1;
      } else if (Math.min(low,high)<size*.7) return;
    }
    if (!normal.lengthSq()) return;
    FX.streaks.burst(point,normal);
    pose.position.copy(point).addScaledVector(normal,.002);
    pose.quaternion.setFromUnitVectors(forward,normal);
    pose.rotateZ(slot*2.4);
    pose.scale.set(size,size,1);
    pose.updateMatrix();
    batch.setMatrixAt(slot,pose.matrix);
    batch.count = Math.max(batch.count,slot+1);
    batch.instanceMatrix.needsUpdate = true;
    slot = (slot+1)%batch.instanceMatrix.count;
  };
}

function initFxPools(scene) {
  FX.streaks = CombatEffects.sparks(scene);
  FX.dust = CombatEffects.blastDust(scene);
  FX.casings = CombatEffects.casings(scene,G.colliders);
  FX.mark = impactBatch(scene);
  FX.tracers = []; FX.sparks = []; FX.fires = []; FX.smokes = [];
  for (let i = 0; i < 30; i++) {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffdf9a, transparent: true, opacity: 0.85 }));
    line.visible = false;
    line.frustumCulled = false;
    scene.add(line);
    FX.tracers.push({ line, ttl: 0 });
  }
  const cv = document.createElement('canvas');
  cv.width = cv.height = 32;
  const cx = cv.getContext('2d');
  const grad = cx.createRadialGradient(16, 16, 1, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,235,180,1)');
  grad.addColorStop(0.4, 'rgba(255,180,80,0.7)');
  grad.addColorStop(1, 'rgba(255,150,50,0)');
  cx.fillStyle = grad;
  cx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(cv);
  for (let i = 0; i < 20; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.visible = false;
    sp.scale.set(0.3, 0.3, 1);
    scene.add(sp);
    FX.sparks.push({ sp, ttl: 0 });
  }
  // napalm flames: additive fire sprites that linger and flicker
  const fcv = document.createElement('canvas');
  fcv.width = fcv.height = 64;
  const fcx = fcv.getContext('2d');
  const fgrad = fcx.createRadialGradient(32, 32, 2, 32, 32, 32);
  fgrad.addColorStop(0, 'rgba(255,240,170,1)');
  fgrad.addColorStop(0.35, 'rgba(255,140,40,0.85)');
  fgrad.addColorStop(0.7, 'rgba(200,60,20,0.4)');
  fgrad.addColorStop(1, 'rgba(120,30,10,0)');
  fcx.fillStyle = fgrad;
  fcx.fillRect(0, 0, 64, 64);
  const fireTex = new THREE.CanvasTexture(fcv);
  for (let i = 0; i < 40; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: fireTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    sp.visible = false;
    scene.add(sp);
    FX.fires.push({ sp, ttl: 0, max: 1, size: 1, seed: 0 });
  }
  // smoke puffs: soft gray billboards, normal blending so they read opaque
  const scv = document.createElement('canvas');
  scv.width = scv.height = 64;
  const scx = scv.getContext('2d');
  const sgrad = scx.createRadialGradient(32, 32, 4, 32, 32, 32);
  sgrad.addColorStop(0, 'rgba(206,209,205,0.95)');
  sgrad.addColorStop(0.55, 'rgba(186,191,187,0.6)');
  sgrad.addColorStop(1, 'rgba(170,176,171,0)');
  scx.fillStyle = sgrad;
  scx.fillRect(0, 0, 64, 64);
  const smokeTex = new THREE.CanvasTexture(scv);
  for (let i = 0; i < 36; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: smokeTex, transparent: true, depthWrite: false }));
    sp.visible = false;
    scene.add(sp);
    FX.smokes.push({ sp, ttl: 0, max: 1, size: 1, seed: 0 });
  }
}
function fxTracer(from, to) {
  const t = FX.tracers.find(t => t.ttl <= 0) || FX.tracers[0];
  const pos = t.line.geometry.attributes.position.array;
  pos[0] = from.x; pos[1] = from.y; pos[2] = from.z;
  pos[3] = to.x; pos[4] = to.y; pos[5] = to.z;
  t.line.geometry.attributes.position.needsUpdate = true;
  t.line.visible = true;
  t.ttl = 0.055;
}
function fxSpark(at, red, scale = 0.32) {
  const s = FX.sparks.find(s => s.ttl <= 0) || FX.sparks[0];
  s.sp.position.copy(at);
  s.sp.material.color.setHex(red ? 0xd03020 : 0xffffff);
  s.sp.scale.set(scale, scale, 1);
  s.sp.visible = true;
  s.ttl = 0.14;
}
function fxFire(at, ttl, size) {
  const f = FX.fires.find(f => f.ttl <= 0) || FX.fires[0];
  f.sp.position.copy(at);
  f.ttl = f.max = ttl;
  f.size = size;
  f.seed = Math.random() * 10;
  f.sp.visible = true;
}
function fxSmoke(at, ttl, size, tint) {
  const s = FX.smokes.find(s => s.ttl <= 0) || FX.smokes[0];
  s.sp.position.copy(at);
  s.ttl = s.max = ttl;
  s.size = size;
  s.seed = Math.random() * 10;
  s.sp.material.rotation = Math.random() * Math.PI * 2;
  // P62: optional tint (airstrike's red marker smoke) — sprites own their
  // materials, and untinted callers reset to white so pool reuse is clean
  s.sp.material.color.setHex(tint || 0xffffff);
  s.sp.visible = true;
}
// ---- crossbow bolts: real penetrating projectiles. Each bolt carries velocity
// and gravity, sweeps its full movement segment every frame, damages every new
// aligned enemy at full calculated damage, and embeds in the first world wall.
const _crossbowBolts = [];
const _boltRay = new THREE.Ray();
const _boltFrom = new THREE.Vector3();
const _boltStep = new THREE.Vector3();
const _boltDir = new THREE.Vector3();
const _boltNext = new THREE.Vector3();
const _boltLook = new THREE.Vector3();
const _boltImpact = new THREE.Vector3();
const _boltHitVec = new THREE.Vector3();
const _boltBodyBox = new THREE.Box3();
const _boltHeadBox = new THREE.Box3();
const _boltHits = [];
function buildArrowMesh() {
  const g = new THREE.Group();
  const mat = c => new THREE.MeshLambertMaterial({ color: c });
  const box = (w, h, d, c, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c)); m.position.z = z; g.add(m); };
  // built pointing +z (Object3D.lookAt aims a mesh's +z at the target)
  box(0.02, 0.02, 0.5, 0x7a6a48, 0);      // shaft
  box(0.05, 0.05, 0.08, 0x8a8f98, 0.28);  // broadhead tip (front)
  box(0.006, 0.06, 0.09, 0xbb3b2f, -0.22); // fletch (back)
  box(0.06, 0.006, 0.09, 0xbb3b2f, -0.22);
  return g;
}
function removeCrossbowBolt(index) {
  const bolt = _crossbowBolts[index];
  if (!bolt) return;
  if (bolt.mesh.parent) bolt.mesh.parent.remove(bolt.mesh);
  bolt.mesh.traverse(part => {
    if (part.geometry) part.geometry.dispose();
    if (part.material) part.material.dispose();
  });
  _crossbowBolts.splice(index, 1);
}
function clearCrossbowBolts() {
  for (let i = _crossbowBolts.length - 1; i >= 0; i--) removeCrossbowBolt(i);
}
function spawnCrossbowBolt(from, direction, def) {
  if (!G.scene) return;
  const mesh = buildArrowMesh();
  mesh.position.copy(from);
  _boltDir.copy(direction).normalize();
  mesh.lookAt(_boltLook.copy(from).add(_boltDir));
  G.scene.add(mesh);
  _crossbowBolts.push({
    mesh,
    velocity: _boltDir.clone().multiplyScalar(def.projectileSpeed),
    gravity: def.projectileGravity,
    def,
    stoppingPower: player.perks.has('stopping'),
    distance: 0,
    life: 0,
    state: 'flying',
    hitTargets: new Set(),
    killCount: 0,
    collateralShown: false,
  });
}
function crossbowBoltHitboxes(bot) {
  const hitH = typeof bot.hitHeight === 'function' ? bot.hitHeight() : 1.85;
  const headH = THREE.MathUtils.lerp(0.4, 0.22, bot.proneAmt || 0);
  const bodyTop = bot.pos.y + Math.max(0.35, hitH - headH);
  _boltBodyBox.min.set(bot.pos.x - 0.36, bot.pos.y, bot.pos.z - 0.36);
  _boltBodyBox.max.set(bot.pos.x + 0.36, bodyTop, bot.pos.z + 0.36);
  _boltHeadBox.min.set(bot.pos.x - 0.2, bodyTop, bot.pos.z - 0.2);
  _boltHeadBox.max.set(bot.pos.x + 0.2, bot.pos.y + hitH, bot.pos.z + 0.2);
}
function updateCrossbowBolts(dt) {
  for (let i = _crossbowBolts.length - 1; i >= 0; i--) {
    const bolt = _crossbowBolts[i];
    if (bolt.state === 'world') {
      bolt.life += dt;
      if (bolt.life > 2.5) removeCrossbowBolt(i);
      continue;
    }

    bolt.life += dt;
    bolt.velocity.y -= bolt.gravity * dt;
    _boltFrom.copy(bolt.mesh.position);
    _boltStep.copy(bolt.velocity).multiplyScalar(dt);
    const stepDist = _boltStep.length();
    if (stepDist <= 1e-6) continue;
    _boltDir.copy(_boltStep).divideScalar(stepDist);
    _boltNext.copy(_boltFrom).add(_boltStep);

    const wall = rayWorld(_boltFrom, _boltDir, stepDist, G.colliders);
    const wallDist = wall ? wall.dist : stepDist;
    _boltHits.length = 0;
    for (const bot of G.bots) {
      if (!bot.alive || bot.team === player.team || bolt.hitTargets.has(bot)) continue;
      crossbowBoltHitboxes(bot);
      _boltRay.origin.copy(_boltFrom);
      _boltRay.direction.copy(_boltDir);
      let hitDist = Infinity;
      let hitHead = false;
      const headHit = _boltRay.intersectBox(_boltHeadBox, _boltHitVec);
      if (headHit) { hitDist = headHit.distanceTo(_boltFrom); hitHead = true; }
      const bodyHit = _boltRay.intersectBox(_boltBodyBox, _boltHitVec);
      if (bodyHit) {
        const bodyDist = bodyHit.distanceTo(_boltFrom);
        if (bodyDist < hitDist) { hitDist = bodyDist; hitHead = false; }
      }
      if (hitDist <= wallDist && hitDist <= stepDist)
        _boltHits.push({ bot, dist: hitDist, head: hitHead });
    }
    _boltHits.sort((a, b) => a.dist - b.dist);

    for (const hit of _boltHits) {
      bolt.hitTargets.add(hit.bot);
      const traveled = bolt.distance + hit.dist;
      _boltImpact.copy(_boltFrom).addScaledVector(_boltDir, hit.dist);
      const fall = THREE.MathUtils.clamp(
        (traveled - bolt.def.range[0]) / (bolt.def.range[1] - bolt.def.range[0]), 0, 1);
      let dmg = THREE.MathUtils.lerp(bolt.def.dmg, bolt.def.minDmg, fall);
      if (hit.head) dmg *= bolt.def.head;
      if (bolt.stoppingPower) dmg *= 1.25;
      const wasAlive = hit.bot.alive;
      const damaged = hit.bot.hurt(Math.round(dmg), player, bolt.def.name, hit.head);
      fxSpark(_boltImpact, true);
      if (damaged) {
        const killed = wasAlive && !hit.bot.alive;
        if (killed) bolt.killCount++;
        UI.showHitmarker(killed, hit.head);
        if (!killed) AudioSys.hit(false);
      } else {
        UI.showInvulnerableHit();
      }
    }
    if (bolt.def.collateral && bolt.killCount >= 2 && !bolt.collateralShown) {
      bolt.collateralShown = true;
      UI.showKillMsg('COLLATERAL!', true);
    }

    if (wall) {
      bolt.distance += wall.dist;
      bolt.mesh.position.copy(wall.point);
      bolt.mesh.lookAt(_boltLook.copy(wall.point).add(_boltDir));
      bolt.state = 'world';
      bolt.life = 0;
      fxSpark(wall.point, false);
      continue;
    }

    bolt.distance += stepDist;
    bolt.mesh.position.copy(_boltNext);
    bolt.mesh.lookAt(_boltLook.copy(_boltNext).add(bolt.velocity));
    if (bolt.life > 4 || bolt.mesh.position.y < -12) removeCrossbowBolt(i);
  }
}

function fxUpdate(dt) {
  FX.streaks.update(dt);
  FX.dust.update(dt);
  FX.casings.update(dt);
  for (const t of FX.tracers) if (t.ttl > 0) { t.ttl -= dt; if (t.ttl <= 0) t.line.visible = false; }
  for (const s of FX.sparks) if (s.ttl > 0) {
    s.ttl -= dt;
    s.sp.scale.multiplyScalar(Math.pow(.88,dt*60));
    if (s.ttl <= 0) s.sp.visible = false;
  }
  for (const f of FX.fires) if (f.ttl > 0) {
    f.ttl -= dt;
    if (f.ttl <= 0) { f.sp.visible = false; continue; }
    const life = f.ttl / f.max;
    const flick = 0.85 + 0.3 * Math.sin((f.max - f.ttl) * 23 + f.seed);
    const s = f.size * (0.55 + life * 0.45) * flick;
    f.sp.scale.set(s, s * 1.25, 1);
    f.sp.material.opacity = Math.min(1, life * 2.5);
  }
  for (const s of FX.smokes) if (s.ttl > 0) {
    s.ttl -= dt;
    if (s.ttl <= 0) { s.sp.visible = false; continue; }
    const age = s.max - s.ttl;
    // billow up fast, hang, then thin out over the last couple of seconds
    const sc = s.size * (0.35 + 0.65 * Math.min(1, age / 0.9) + age * 0.02);
    s.sp.scale.set(sc, sc, 1);
    s.sp.material.opacity = 0.88 * Math.min(1, age / 0.45) * Math.min(1, s.ttl / 2);
    s.sp.material.rotation += dt * 0.1 * (s.seed > 5 ? 1 : -1);
    s.sp.position.y += dt * 0.05; // lazy drift upward
  }
}

// ============================================================
// Minimap
// ============================================================
const mmCanvas = document.getElementById('minimap');
const mmCtx = mmCanvas.getContext('2d');
let mmBg = null, mmScale = 1;

function buildMinimapBg() {
  mmBg = document.createElement('canvas');
  mmBg.width = mmBg.height = 150;
  const c = mmBg.getContext('2d');
  c.fillStyle = 'rgba(9,19,29,0.88)';
  c.fillRect(0, 0, 150, 150);
  const half = Math.max(G.map.bounds.x, G.map.bounds.z) + 1;
  mmScale = 150 / (half * 2);
  c.fillStyle = 'rgba(150,200,225,0.12)';
  for (let i = 15; i < 150; i += 15) {
    c.fillRect(i, 0, 1, 150);
    c.fillRect(0, i, 150, 1);
  }
  c.fillStyle = 'rgba(178,206,220,0.55)';
  // one path for all prints: overlapping colliders (the bus hull slabs) must
  // not stack alpha into a darker blotch
  c.beginPath();
  for (const b of G.colliders) {
    const h = b.max.y - b.min.y;
    if (h < 1.2 || b.max.y < 1.2 || b.min.y > 1.8) continue;
    if (b.turn) {
      const { cx, cz, hw, hd, c: cos, s: sin } = b.turn;
      [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].forEach(([u, v], i) =>
        c[i ? 'lineTo' : 'moveTo']((cx + u * cos + v * sin + half) * mmScale, (cz - u * sin + v * cos + half) * mmScale));
      c.closePath();
      continue;
    }
    const x = (b.min.x + half) * mmScale, y = (b.min.z + half) * mmScale;
    c.rect(x, y, (b.max.x - b.min.x) * mmScale, (b.max.z - b.min.z) * mmScale);
  }
  c.fill();
}
let _jamTagShown = false; // P61: tag-line refresh fires on jam start/end transitions
function drawMinimap() {
  if (!mmBg) return;
  // P61: jammed comms — the victim's minimap is static: darkened collider
  // print, per-frame speckle, NO dots (yours or theirs), no player arrow.
  // PRECEDENCE, explicitly: the jam BEATS a running UAV (the counter in
  // Counter-UAV) by suppressing its benefit rather than clearing
  // uavUntil — a jam that ends mid-UAV hands the UAV back its remainder.
  const jammed = commsJammed(player);
  if (jammed !== _jamTagShown) { _jamTagShown = jammed; refreshStreakTag(); }
  if (jammed) {
    mmCtx.clearRect(0, 0, 150, 150);
    mmCtx.globalAlpha = 0.4;
    mmCtx.drawImage(mmBg, 0, 0);
    mmCtx.globalAlpha = 1;
    mmCtx.fillStyle = 'rgba(205,210,200,0.55)';
    for (let i = 0; i < 70; i++) mmCtx.fillRect(Math.random() * 150, Math.random() * 150, 2, 1);
    return;
  }
  const uav = G.time < G.uavUntil;
  const half = Math.max(G.map.bounds.x, G.map.bounds.z) + 1;
  const toMap = (x, z) => [(x + half) * mmScale, (z + half) * mmScale];
  mmCtx.clearRect(0, 0, 150, 150);
  mmCtx.drawImage(mmBg, 0, 0);
  for (const b of G.bots) {
    if (!b.alive) continue;
    const [x, y] = toMap(b.pos.x, b.pos.z);
    if (b.team === player.team) {
      mmCtx.fillStyle = '#67caff';
      mmCtx.beginPath(); mmCtx.arc(x, y, 2.5, 0, 7); mmCtx.fill();
    } else if (uav || G.time - b.lastShotTime < 1.8 || G.time < b.pingedUntil) { // P51: snapshot mark, live-tracking
      mmCtx.fillStyle = '#ff705c';
      mmCtx.beginPath();
      mmCtx.moveTo(x, y - 4); mmCtx.lineTo(x + 4, y);
      mmCtx.lineTo(x, y + 4); mmCtx.lineTo(x - 4, y);
      mmCtx.closePath(); mmCtx.fill();
    }
  }
  // friendly care packages: a gold crate marker at the drop point so you can
  // actually find where it came down (dashed while still parachuting in)
  for (const pkg of _carePackages) {
    if (pkg.ownerTeam !== player.team) continue;
    const [x, y] = toMap(pkg.drop.x, pkg.drop.z);
    mmCtx.strokeStyle = '#1a1508'; mmCtx.lineWidth = 2;
    mmCtx.strokeRect(x - 3.5, y - 3.5, 7, 7);
    mmCtx.fillStyle = pkg.landed ? '#e8c34a' : 'rgba(232,195,74,.55)';
    mmCtx.fillRect(x - 3, y - 3, 6, 6);
    mmCtx.strokeStyle = '#7a5a18'; mmCtx.lineWidth = 1;
    mmCtx.beginPath();
    mmCtx.moveTo(x, y - 3); mmCtx.lineTo(x, y + 3);
    mmCtx.moveTo(x - 3, y); mmCtx.lineTo(x + 3, y);
    mmCtx.stroke();
  }
  if (player.alive) {
    const [x, y] = toMap(player.pos.x, player.pos.z);
    mmCtx.save();
    mmCtx.translate(x, y);
    // Map +Z points down. At yaw zero the camera looks up the map (-Z).
    mmCtx.rotate(-player.yaw);
    const halfFov = Math.atan(Math.tan(G.camera.fov * Math.PI / 360) * G.camera.aspect);
    mmCtx.fillStyle = 'rgba(255,246,216,0.16)';
    mmCtx.beginPath();
    mmCtx.moveTo(0, 0);
    mmCtx.arc(0, 0, 26, -Math.PI / 2 - halfFov, -Math.PI / 2 + halfFov);
    mmCtx.fill();
    mmCtx.fillStyle = '#ffffff';
    mmCtx.beginPath();
    mmCtx.moveTo(0, -7); mmCtx.lineTo(5, 5);
    mmCtx.lineTo(0, 3); mmCtx.lineTo(-5, 5);
    mmCtx.closePath();
    mmCtx.lineWidth = 2; mmCtx.strokeStyle = '#101820';
    mmCtx.stroke(); mmCtx.fill();
    mmCtx.restore();
  }
}

// ============================================================
// Match lifecycle
// ============================================================
function spawnPointsForTeam(team) {
  if (G.mode && G.mode.structure === 'ffa') {
    const pts = [];
    for (const k in G.map.spawns) pts.push(...G.map.spawns[k]);
    return pts;
  }
  return G.map.spawns[team] || G.map.spawns.tf || [];
}

function pickSpawn(team) {
  const pts = spawnPointsForTeam(team);
  const living = G.combatants.filter(c => c.alive);
  const eye = new THREE.Vector3(), chest = new THREE.Vector3();
  let best = null, bestScore = -Infinity;
  for (const [x, z] of pts) {
    chest.set(x, 1.15, z);
    let nearest = 40, mate = 3, exposed = 0, occupied = false;
    for (const c of living) {
      const dx = Math.abs(c.pos.x - x), dz = Math.abs(c.pos.z - z);
      if (c.pos.y < 1.85 && dx < .85 && dz < .85) occupied = true;
      const d = Math.hypot(dx, dz, c.pos.y);
      if (c.team === team) {
        mate = Math.min(mate, d);
        continue;
      }
      nearest = Math.min(nearest, d);
      eye.copy(c.pos);
      eye.y += c.isPlayer ? eyeHeight() : c.bodyHeight() - .1;
      if (losClear(eye, chest, G.colliders)) exposed++;
    }
    // Prefer hard cover, but don't trade a long sightline for a point-blank spawn.
    const score = Math.min(nearest, 24) + Math.random() * 3 - (3 - mate) * 6
      - Math.min(exposed, 3) * 12 - Math.max(0, 6 - nearest) * 10 - (occupied ? 200 : 0);
    if (score > bestScore) { bestScore = score; best = [x, z]; }
  }
  return new THREE.Vector3(best[0], 0, best[1]);
}

function getEnemies(team) {
  return G.combatants.filter(c => c.team !== team);
}

function noteShot(ent) {
  // P55: the firing def — resolved (attachment-modified) for the player,
  // the base weapon for bots (bots don't mount attachments today, so the
  // suppressed branch is live scaffolding on their side)
  const def = ent.isPlayer ? curW().def : ent.weapon;
  const suppressed = !!(def && def.suppressed);
  // P55: a suppressed shot never writes lastShotTime — no 1.8 s red-dot
  // flash on the enemy minimap (player-only scaffolding today: only bots
  // are drawn as enemy dots, and bots don't run suppressors — but the
  // hook is the hook)
  if (!suppressed) ent.lastShotTime = G.time;
  // gunfire is loud: enemy bots within earshot learn the shooter's position
  // (Bot.hearShot halves the radius through walls). Ninja fires quieter.
  let earshot = 25;
  if (ent.isPlayer && ent.perks.has('ninja')) earshot *= 0.6;
  // P55: suppressed fire barely carries — ×0.35 (25 → ~9 m), MULTIPLICATIVE
  // with ninja (→ ~5 m) like every other modifier in this codebase
  if (suppressed) earshot *= 0.35;
  for (const b of G.bots) b.hearShot(ent, earshot);
}

// Stereo pan (-1..1) of a world position from the player's point of view:
// dot of the flat direction-to-source with the camera's right vector
// (right = (cos yaw, -sin yaw), matching the movement basis).
// Scaled to ±0.9 so a source dead to the side keeps a trace in the far ear.
function audioPan(srcPos) {
  const dx = srcPos.x - player.pos.x, dz = srcPos.z - player.pos.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.001) return 0;
  return 0.9 * (dx * Math.cos(player.yaw) - dz * Math.sin(player.yaw)) / d;
}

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

// ---- tactical nuke (#7c): dramatic countdown, then a cinematic — the
// camera pulls out over the map, a bomber crosses the sky and drops the
// bomb, the whiteout fades into a growing mushroom cloud, everyone dies,
// and the match ends as a win for the owner's team, MW2-style.
// Like the other streaks the countdown keeps running through the owner's
// death (updateNuke runs while the match is live) and dies at match end.
const NUKE_COUNTDOWN = 10;
let _nukeT = -1;   // seconds until the cinematic; <0 = none in the air
let _cine = null;  // nuke cinematic state (G.state === 'nukecine')
let _daringUnlockedThisMatch = false; // set when a nuke completes the Daring David unlock; drives the end-screen banner
const _cineCamPos = new THREE.Vector3();
const _cineLook = new THREE.Vector3();

function deployNuke() {
  _nukeT = NUKE_COUNTDOWN;
  AudioSys.nukeSiren();
  Profile.onNukeCalled();        // P5: immediate lifetime stat
  const xpBefore = Profile.MatchXP.total;
  Profile.MatchXP.onNukeCalled(); // P4: flat +1000, no per-kill XP
  UI.showXp(Profile.MatchXP.total - xpBefore);
  // Daring David gate: recording this veteran nuke may complete the unlock. If
  // it's the map that finishes it, celebrate in-game now and flag the end
  // screen to show the reward banner after the match.
  if (Profile.recordNukeMap(G.mapId)) {
    _daringUnlockedThisMatch = true;
    UI.showDaringUnlockBanner();
  }
}

function updateNuke(dt) {
  if (_nukeT < 0) return;
  const prevSec = Math.ceil(_nukeT);
  _nukeT -= dt;
  if (_nukeT <= 0) {
    _nukeT = -1;
    startNukeCinematic();
    return;
  }
  const sec = Math.ceil(_nukeT);
  if (sec !== prevSec) AudioSys.nukeTick();
  UI.setNukeCountdown(sec);
}

// The player is Task Force/USA and the opposing team is Spetsnaz/USSR. A
// player-called tactical nuke therefore uses the caller's faction; the
// Tsar Taverns match-end version uses the side that actually won. FFA keeps
// the same readable convention: player win = USA, opponent win = USSR.
function nukePlaneFactionForResult(endWin) {
  const factionForTeam = team => team === 'sp' ? 'ussr' : 'usa';
  if (endWin === undefined || endWin === true || endWin === null)
    return factionForTeam(player.team);
  if (G.mode && G.mode.structure === 'teams') {
    const winningTeam = G.mode.teams.find(team => team !== player.team);
    return factionForTeam(winningTeam);
  }
  return 'ussr';
}

// WWII four-engine heavy bombers, nose facing +x. These are deliberately
// different silhouettes, not one mesh recolored: USA gets a Silverplate-style
// Boeing B-29; USSR gets a Petlyakov Pe-8. The planes are cinematic-only.
function buildNukePlane(faction = 'usa') {
  const g = new THREE.Group();
  const materials = new Map();
  const mat = (color, opts = {}) => {
    const key = color + ':' + (opts.transparent ? opts.opacity : 'solid') + ':' + (opts.basic ? 'basic' : 'lit');
    if (!materials.has(key)) {
      const Ctor = opts.basic ? THREE.MeshBasicMaterial : THREE.MeshLambertMaterial;
      materials.set(key, new Ctor({
        color,
        transparent: !!opts.transparent,
        opacity: opts.opacity === undefined ? 1 : opts.opacity,
        side: opts.side,
        depthWrite: opts.depthWrite === undefined ? true : opts.depthWrite,
      }));
    }
    return materials.get(key);
  };
  const part = (w, h, d, color, x, y, z, ry = 0, rz = 0, opts) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, opts));
    m.position.set(x, y, z);
    m.rotation.set(0, ry, rz);
    g.add(m);
    return m;
  };
  // CylinderGeometry's local Y axis becomes the aircraft's longitudinal X.
  // radiusRear is at -X; radiusFront is at +X after the rotation.
  const tube = (length, radiusRear, radiusFront, color, x, y, z, segments = 12, opts) => {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(radiusRear, radiusFront, length, segments), mat(color, opts));
    m.rotation.z = Math.PI / 2;
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const flatShape = (points, color, y, opts = {}) => {
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
    shape.closePath();
    const m = new THREE.Mesh(new THREE.ShapeGeometry(shape),
      mat(color, { ...opts, side: THREE.DoubleSide }));
    m.rotation.x = Math.PI / 2;
    m.position.y = y;
    g.add(m);
    return m;
  };
  const verticalShape = (points, color, z = 0, opts = {}) => {
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
    shape.closePath();
    const m = new THREE.Mesh(new THREE.ShapeGeometry(shape),
      mat(color, { ...opts, side: THREE.DoubleSide }));
    m.position.z = z;
    g.add(m);
    return m;
  };
  const star = (x, y, z, outer, color, vertical = false) => {
    const points = [];
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + i * Math.PI / 5;
      const r = i % 2 ? outer * 0.42 : outer;
      points.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    const s = vertical
      ? verticalShape(points, color, z, { basic: true })
      : flatShape(points, color, y, { basic: true });
    if (vertical) s.position.set(x, y, z);
    else {
      s.position.x = x;
      s.position.z = z;
    }
    return s;
  };
  const propeller = (x, y, z, radius) => {
    const pg = new THREE.Group();
    pg.position.set(x, y, z);
    const bladeMat = mat(0x202326);
    const vertical = new THREE.Mesh(new THREE.BoxGeometry(0.06, radius * 2, 0.1), bladeMat);
    const horizontal = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, radius * 2), bladeMat);
    const hub = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), mat(0x303438));
    pg.add(vertical, horizontal, hub);
    g.add(pg);
    g.userData.propellers.push(pg);
  };

  g.userData.propellers = [];
  g.userData.engineCount = 4;
  if (faction === 'ussr') {
    // Petlyakov Pe-8: dark VVS camouflage, tapered mid-mounted wing, long
    // narrow nacelles, angular greenhouse nose, dorsal turret and tall fin.
    const OLIVE = 0x4f5536, OLIVE_DARK = 0x343a29, UNDER = 0x7a8d91;
    const GLASS = 0x607f84, RED = 0xc62026, BLACK = 0x171b1b;
    flatShape([
      [2.0, 0.75], [0.65, 5.4], [-0.65, 8.9], [-1.7, 8.75], [-1.45, 0.95],
      [-2.15, 0.68], [-1.45, -0.95], [-1.7, -8.75], [-0.65, -8.9], [0.65, -5.4],
    ], OLIVE, 0.05);
    flatShape([
      [-4.4, 0.38], [-5.1, 3.45], [-6.15, 3.15], [-5.75, 0.32],
      [-5.75, -0.32], [-6.15, -3.15], [-5.1, -3.45], [-4.4, -0.38],
    ], OLIVE_DARK, 0.15);
    tube(9.8, 0.66, 0.72, OLIVE, -0.25, 0.15, 0, 12);
    tube(2.25, 0.72, 0.15, GLASS, 5.75, 0.12, 0, 10, { transparent: true, opacity: 0.84 });
    tube(1.8, 0.14, 0.6, OLIVE_DARK, -6.05, 0.16, 0, 10);
    // Greenhouse framing stays visible against every map sky.
    for (const x of [5.05, 5.55, 6.05]) part(0.055, 0.86, 1.05, OLIVE_DARK, x, 0.28, 0);
    part(1.25, 0.06, 1.08, OLIVE_DARK, 5.5, 0.35, 0);
    verticalShape([[-5.0, 0.2], [-5.35, 2.75], [-6.45, 2.35], [-6.2, 0.12]], OLIVE_DARK);
    // Pale underside keel is readable during the climb after release.
    part(8.2, 0.08, 0.85, UNDER, -0.1, -0.52, 0);
    for (const z of [-5.65, -2.45, 2.45, 5.65]) {
      tube(3.55, 0.34, 0.44, OLIVE_DARK, 0.2, -0.22, z, 10);
      part(0.18, 0.68, 0.78, BLACK, 1.95, -0.22, z); // AM-35 radiator face
      propeller(2.08, -0.22, z, 0.92);
    }
    const turret = new THREE.Mesh(new THREE.SphereGeometry(0.36, 10, 6), mat(GLASS));
    turret.position.set(-1.75, 0.83, 0);
    g.add(turret);
    star(-0.1, 0.12, 6.7, 0.82, RED);
    star(-0.1, 0.12, -6.7, 0.82, RED);
    star(-5.63, 1.52, 0.015, 0.5, RED, true);
    g.userData.faction = 'ussr';
    g.userData.country = 'USSR';
    g.userData.aircraft = 'Petlyakov Pe-8';
    g.userData.marking = 'Soviet red stars';
  } else {
    // Boeing B-29 Silverplate: bare aluminum, very long high-aspect wing,
    // round glazed nose, four radial nacelles and the large single tail.
    const ALUMINUM = 0xb9c0c2, PANEL = 0x929a9d, DARK = 0x272d31;
    const GLASS = 0x527786, INSIGNIA = 0x173c78, WHITE = 0xf2f0df;
    flatShape([
      [2.25, 0.72], [1.0, 6.15], [-0.15, 9.85], [-1.0, 9.8], [-1.25, 0.92],
      [-2.0, 0.65], [-1.25, -0.92], [-1.0, -9.8], [-0.15, -9.85], [1.0, -6.15],
    ], PANEL, 0.04);
    flatShape([
      [-4.75, 0.38], [-5.25, 3.65], [-6.25, 3.5], [-5.8, 0.3],
      [-5.8, -0.3], [-6.25, -3.5], [-5.25, -3.65], [-4.75, -0.38],
    ], PANEL, 0.13);
    tube(10.6, 0.62, 0.7, ALUMINUM, -0.05, 0.12, 0, 14);
    tube(2.5, 0.7, 0.09, ALUMINUM, 6.5, 0.12, 0, 14);
    tube(1.8, 0.12, 0.58, PANEL, -6.25, 0.14, 0, 10);
    // B-29 wraparound cockpit glazing just aft of the rounded nose.
    part(0.72, 0.38, 1.18, GLASS, 5.45, 0.48, 0);
    part(0.08, 0.43, 1.2, ALUMINUM, 5.45, 0.49, 0);
    part(0.8, 0.08, 1.22, ALUMINUM, 5.45, 0.49, 0);
    verticalShape([[-5.1, 0.18], [-5.45, 2.85], [-6.55, 2.65], [-6.35, 0.1]], PANEL);
    for (const z of [-6.45, -3.25, 3.25, 6.45]) {
      tube(2.75, 0.43, 0.5, PANEL, 0.65, -0.2, z, 12);
      tube(0.28, 0.52, 0.52, DARK, 2.15, -0.2, z, 12); // R-3350 cowling face
      propeller(2.33, -0.2, z, 1.0);
    }
    // Late-war USAAF white star in blue disc on both upper wing panels.
    for (const z of [-7.45, 7.45]) {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.045, 20),
        mat(INSIGNIA, { basic: true }));
      disc.position.set(-0.25, 0.13, z);
      g.add(disc);
      star(-0.25, 0.16, z, 0.68, WHITE);
    }
    // The cinematic sees the bomber mostly in profile, so repeat the period-
    // correct star-and-bar on both aft-fuselage sides instead of relying only
    // on the upper-wing roundels.
    for (const side of [-1, 1]) {
      part(1.75, 0.22, 0.035, WHITE, -3.55, 0.24, side * 0.665, 0, 0,
        { basic: true });
      const sideDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.045, 20),
        mat(INSIGNIA, { basic: true }));
      sideDisc.rotation.x = Math.PI / 2;
      sideDisc.position.set(-3.55, 0.24, side * 0.69);
      g.add(sideDisc);
      star(-3.55, 0.24, side * 0.725, 0.44, WHITE, true);
    }
    // Silverplate aircraft retained the tail gun while deleting most turrets.
    tube(0.45, 0.12, 0.12, DARK, -7.25, 0.15, 0, 8);
    g.userData.faction = 'usa';
    g.userData.country = 'USA';
    g.userData.aircraft = 'Boeing B-29 Superfortress';
    g.userData.marking = 'late-war USAAF star roundels';
  }
  g.name = 'nuke-plane-' + g.userData.faction;
  g.scale.set(1.05, 1.05, 1.05);
  return g;
}

// the bomb itself: fat cylinder-ish body + tail fins, nose facing +x
function buildNukeBomb() {
  const g = new THREE.Group();
  const mat = c => new THREE.MeshLambertMaterial({ color: c });
  const part = (w, h, d, c, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  part(1.8, 0.55, 0.55, 0x33362f, 0, 0, 0);
  part(0.5, 0.4, 0.4, 0x272a24, 1.1, 0, 0);
  part(0.5, 0.14, 1.1, 0x272a24, -0.85, 0, 0); // tail fins
  part(0.5, 1.1, 0.14, 0x272a24, -0.85, 0, 0);
  g.scale.set(2, 2, 2); // twice the size for a heavier, more readable drop
  return g;
}

// Nuclear fireball and mushroom column. Most maps use a compact height based
// on their bounds; large map-specific dioramas can pass a physical scene
// height so the blast, aircraft, and landmark share one scale model.
function buildMushroomCloud(B, sceneHeight = B * 5) {
  const H = sceneHeight;
  const g = new THREE.Group();
  const volume = Plume.build(H,G.mapId==='freightlock');
  g.add(volume);

  const surge = Plume.surge(H,G.mapId);
  g.add(surge.group);
  volume.renderOrder = 6;

  const light = new THREE.PointLight(0xff6b20, 22, H * 4);
  light.position.y = H * 0.23;
  g.add(light);
  return { group: g, light, volume, surge };
}

// Tsar Taverns-only desert dressing for the nuke pull-back: scattered saguaro
// cacti, tumbleweeds, sand-tone dune patches and rock buttes strewn across the
// (now map-sized) desert floor, so the zoomed-out town reads as a small town in
// the middle of nowhere. The ground itself is the map's own enlarged desert
// plane — this only adds props on top of it, so there's no color seam. Cosmetic
// and cinematic-only (no colliders); removed when the cinematic ends.
const NUKE_GROUND_Y = -0.05; // top of the map's -0.55-centred ground box
function buildNukeDiorama(B) {
  const g = new THREE.Group();
  const mat = c => new THREE.MeshLambertMaterial({ color: c });
  const cactus = 0x406b3b, cactusDk = 0x33552f;
  // faint dune patches for texture — sit just above the desert floor
  for (let i = 0; i < 12; i++) {
    const a = Math.random() * Math.PI * 2, r = B * (2.5 + Math.random() * 9);
    const dune = new THREE.Mesh(new THREE.CircleGeometry(B * (1.4 + Math.random() * 2.4), 18), mat(0xbe9c6a));
    dune.rotation.x = -Math.PI / 2;
    dune.position.set(Math.sin(a) * r, NUKE_GROUND_Y + 0.02, Math.cos(a) * r);
    g.add(dune);
  }
  // saguaro cacti: a trunk + up to two arms, scattered outside the town
  const cactusAt = (x, z, s) => {
    const gg = new THREE.Group();
    const bx = (w, h, d, c, px, py, pz) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
      m.position.set(px, py, pz); m.castShadow = true; gg.add(m);
    };
    bx(0.5 * s, 3.2 * s, 0.5 * s, cactus, 0, 1.6 * s, 0);
    if (Math.random() < 0.8) { bx(0.34 * s, 0.85 * s, 0.34 * s, cactusDk, 0.52 * s, 1.4 * s, 0); bx(0.34 * s, 1.1 * s, 0.34 * s, cactus, 0.7 * s, 2.0 * s, 0); }
    if (Math.random() < 0.6) { bx(0.34 * s, 0.8 * s, 0.34 * s, cactusDk, -0.5 * s, 1.7 * s, 0); bx(0.32 * s, 1.0 * s, 0.32 * s, cactus, -0.66 * s, 2.3 * s, 0); }
    gg.position.set(x, NUKE_GROUND_Y, z);
    gg.rotation.y = Math.random() * Math.PI * 2;
    g.add(gg);
  };
  for (let i = 0; i < 54; i++) {
    const a = Math.random() * Math.PI * 2, r = B * (1.7 + Math.random() * 10);
    cactusAt(Math.sin(a) * r, Math.cos(a) * r, 0.8 + Math.random() * 1.1);
  }
  // tumbleweeds: spiky brown wire balls resting near the ground
  for (let i = 0; i < 44; i++) {
    const a = Math.random() * Math.PI * 2, r = B * (1.5 + Math.random() * 10);
    const tw = new THREE.Mesh(new THREE.IcosahedronGeometry(0.4 + Math.random() * 0.45, 0),
      new THREE.MeshBasicMaterial({ color: 0x7a6438, wireframe: true }));
    tw.position.set(Math.sin(a) * r, NUKE_GROUND_Y + 0.42, Math.cos(a) * r);
    g.add(tw);
  }
  Scenery.mesas(g,B,false);
  return g;
}

// Derrick Dunes-only Permian Basin dressing for the nuke pull-back. West
// Texas fields read from the air as a loose checkerboard: caliche service
// roads, individual cleared well pads, many pumpjacks, occasional tank
// batteries and a much smaller number of tall active drilling rigs. The
// roughly 430 m-wide field surrounds (but never covers) the playable yard.
// Cosmetic and cinematic-only; removed with the other nuke props.
function buildDerrickDunesNukeDiorama(B) {
  const g = new THREE.Group();
  g.name = 'derrick-dunes-oil-acreage-diorama';
  const materials = new Map();
  const mat = (c, basic = false) => {
    const key = (basic ? 'b' : 'l') + c;
    if (!materials.has(key)) materials.set(key, basic
      ? new THREE.MeshBasicMaterial({ color: c })
      : new THREE.MeshLambertMaterial({ color: c }));
    return materials.get(key);
  };
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCylinder = new THREE.CylinderGeometry(1, 1, 1, 10);
  const unitSphere = new THREE.SphereGeometry(1, 8, 6);
  const box = (parent, w, h, d, c, x, y, z, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(unitBox, mat(c));
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.rotation.z = rz;
    parent.add(m);
    return m;
  };
  const cylinder = (parent, r, h, c, x, y, z, rz = 0) => {
    const m = new THREE.Mesh(unitCylinder, mat(c));
    m.scale.set(r, h, r);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    parent.add(m);
    return m;
  };
  const beam = (parent, from, to, width, color) => {
    const delta = new THREE.Vector3().subVectors(to, from);
    const m = new THREE.Mesh(unitBox, mat(color));
    m.scale.set(width, delta.length(), width);
    m.position.copy(from).add(to).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    parent.add(m);
    return m;
  };
  const tagged = (name, kind) => {
    const gg = new THREE.Group();
    gg.name = name;
    gg.userData.oilFieldKind = kind;
    g.add(gg);
    return gg;
  };
  // Stable scenery keeps the cinematic composition and test counts fixed.
  let seed = 0x5eED1234;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const CALICHE = 0xa98758, PAD = 0xad8858, PAD_EDGE = 0x987448,
        STEEL = 0x554f46, STEEL_DK = 0x383735, RUST = 0x78472f,
        OXIDE = 0x925a35, TANK = 0xb7ad91, TANK_DK = 0x777267,
        PIPE = 0x625b4f, SCRUB = 0x766d3f;

  // Straight lease roads establish the large checkerboard before the
  // machinery is added. Their inner pair stays outside the perimeter dunes.
  const roadGrid = tagged('derrick-dunes-lease-road-grid', 'lease-roads');
  const roadOffsets = [-8.25, -4.95, -1.65, 1.65, 4.95, 8.25];
  for (const offset of roadOffsets) {
    box(roadGrid, B * 0.18, 0.055, B * 18.8, CALICHE,
      B * offset, NUKE_GROUND_Y + 0.035, 0);
    box(roadGrid, B * 18.8, 0.055, B * 0.18, CALICHE,
      0, NUKE_GROUND_Y + 0.035, B * offset);
  }

  const pumpBeams = [];
  const buildPumpjack = (x, z, scale, yaw, index) => {
    const pad = tagged('derrick-dunes-well-pad-' + index, 'well-pad');
    pad.position.set(x, 0, z);
    pad.rotation.y = yaw * 0.18;
    box(pad, B * 0.72, 0.07, B * 0.58, PAD, 0, NUKE_GROUND_Y + 0.045, 0);
    box(pad, B * 0.6, 0.025, B * 0.48, PAD_EDGE, 0, NUKE_GROUND_Y + 0.085, 0);

    const p = new THREE.Group();
    p.name = 'derrick-dunes-pumpjack-' + index;
    p.userData.oilFieldKind = 'pumpjack';
    p.position.set(x, NUKE_GROUND_Y + 0.1, z);
    p.rotation.y = yaw;
    p.scale.setScalar(scale);
    g.add(p);
    box(p, 4.8, 0.2, 2.5, STEEL_DK, 0, 0.1, 0);
    box(p, 4.4, 0.18, 0.25, STEEL, 0, 0.22, -0.92);
    box(p, 4.4, 0.18, 0.25, STEEL, 0, 0.22, 0.92);
    for (const zz of [-0.72, 0.72]) {
      beam(p, new THREE.Vector3(-1.45, 0.25, zz),
        new THREE.Vector3(-0.35, 4.15, zz), 0.24, STEEL);
      beam(p, new THREE.Vector3(0.7, 0.25, zz),
        new THREE.Vector3(-0.35, 4.15, zz), 0.24, STEEL);
    }
    box(p, 1.15, 0.28, 1.85, STEEL_DK, -0.35, 4.1, 0);
    cylinder(p, 0.58, 1.45, OXIDE, -1.6, 0.82, 0, Math.PI / 2);
    box(p, 1.35, 0.9, 1.15, RUST, -0.45, 0.65, 0);

    const walking = new THREE.Group();
    walking.position.set(-0.35, 4.35, 0);
    const baseRotation = (rand() - 0.5) * 0.2;
    walking.rotation.z = baseRotation;
    p.add(walking);
    box(walking, 5.8, 0.34, 0.48, STEEL_DK, 0.7, 0, 0);
    box(walking, 0.72, 1.6, 1.0, RUST, 3.62, -0.7, 0, 0, -0.18);
    box(walking, 0.14, 3.5, 0.14, PIPE, 3.78, -2.25, 0);
    cylinder(walking, 0.68, 0.5, OXIDE, -2.05, -0.58, 0, Math.PI / 2);
    pumpBeams.push({ group: walking, baseRotation,
      phase: rand() * Math.PI * 2, speed: 0.42 + rand() * 0.2 });
  };

  let pumpjackCount = 0;
  const spacing = B * 1.65;
  for (let ix = -5; ix <= 5; ix++) for (let iz = -5; iz <= 5; iz++) {
    if (Math.abs(ix) <= 1 && Math.abs(iz) <= 1) continue;
    if (rand() > 0.74) continue;
    const x = ix * spacing + (rand() - 0.5) * B * 0.32;
    const z = iz * spacing + (rand() - 0.5) * B * 0.32;
    buildPumpjack(x, z, 0.82 + rand() * 0.42,
      (Math.floor(rand() * 4) * Math.PI / 2) + (rand() - 0.5) * 0.18,
      ++pumpjackCount);
  }

  const buildRig = (x, z, scale, yaw, index) => {
    const rig = tagged('derrick-dunes-drilling-rig-' + index, 'drilling-rig');
    rig.position.set(x, NUKE_GROUND_Y + 0.08, z);
    rig.rotation.y = yaw;
    rig.scale.setScalar(scale);
    box(rig, 13, 0.15, 11, PAD, 0, 0.03, 0);
    box(rig, 8.5, 1.25, 7.5, STEEL_DK, 0, 0.7, 0);
    const H = 23, base = 3.8, top = 0.58;
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      beam(rig, new THREE.Vector3(sx * base, 1.25, sz * base),
        new THREE.Vector3(sx * top, H, sz * top), 0.28, OXIDE);
    for (const y of [5.5, 10.8, 16.2, 21.5]) {
      const r = base + (top - base) * ((y - 1.25) / (H - 1.25));
      box(rig, r * 2, 0.22, 0.25, STEEL, 0, y, -r);
      box(rig, r * 2, 0.22, 0.25, STEEL, 0, y, r);
      box(rig, 0.25, 0.22, r * 2, STEEL, -r, y, 0);
      box(rig, 0.25, 0.22, r * 2, STEEL, r, y, 0);
    }
    for (const side of [-1, 1]) {
      beam(rig, new THREE.Vector3(-base, 1.4, side * base),
        new THREE.Vector3(2.25, 10.8, side * 2.25), 0.16, STEEL_DK);
      beam(rig, new THREE.Vector3(base, 1.4, side * base),
        new THREE.Vector3(-2.25, 10.8, side * 2.25), 0.16, STEEL_DK);
      beam(rig, new THREE.Vector3(side * base, 1.4, -base),
        new THREE.Vector3(side * 2.25, 10.8, 2.25), 0.16, STEEL_DK);
      beam(rig, new THREE.Vector3(side * base, 1.4, base),
        new THREE.Vector3(side * 2.25, 10.8, -2.25), 0.16, STEEL_DK);
    }
    box(rig, 2.1, 0.6, 2.1, RUST, 0, H + 0.2, 0);
    box(rig, 0.28, 3.2, 0.28, STEEL_DK, 0, H + 2.0, 0);
    box(rig, 4.8, 2.7, 3.4, 0x6f6658, -6.2, 1.4, 1.8);
    box(rig, 5.6, 0.7, 1.6, PIPE, 5.3, 0.45, -2.6);
  };
  const rigSites = [
    [-8.4, -6.6], [-7.3, 6.9], [7.8, -7.5], [8.5, 5.5],
    [-4.0, -8.6], [4.7, 8.4], [-8.7, 1.7], [8.8, -1.6],
  ];
  rigSites.forEach((site, i) => buildRig(B * site[0], B * site[1],
    0.9 + (i % 3) * 0.1, (i % 4) * Math.PI / 2 + 0.08 * (i % 2), i + 1));

  const buildTankBattery = (x, z, yaw, count, index) => {
    const tanks = tagged('derrick-dunes-tank-battery-' + index, 'tank-battery');
    tanks.position.set(x, NUKE_GROUND_Y + 0.08, z);
    tanks.rotation.y = yaw;
    box(tanks, 11.5, 0.12, 8.5, PAD, 0, 0.02, 0);
    for (let i = 0; i < count; i++) {
      const tx = (i % 2) * 4.5 - 2.25;
      const tz = Math.floor(i / 2) * 4.0 - (count > 2 ? 1.9 : 0);
      cylinder(tanks, 1.75, 3.8, TANK, tx, 2.0, tz);
      cylinder(tanks, 1.82, 0.18, TANK_DK, tx, 3.95, tz);
      box(tanks, 0.14, 4.1, 0.14, STEEL_DK, tx + 1.85, 2.05, tz);
    }
    box(tanks, 8.2, 0.24, 0.24, PIPE, 0, 0.55, -3.0);
    for (let i = 0; i < count; i++)
      box(tanks, 0.2, 0.85, 0.2, PIPE, (i % 2) * 4.5 - 2.25, 0.78,
        Math.floor(i / 2) * 4.0 - (count > 2 ? 1.9 : 0));
  };
  const tankSites = [
    [-6.6, -3.2], [-3.2, -6.6], [3.3, -6.4], [6.6, -3.3],
    [-6.5, 3.4], [-3.2, 6.5], [3.4, 6.7], [6.5, 3.2],
  ];
  tankSites.forEach((site, i) => buildTankBattery(B * site[0], B * site[1],
    (i % 4) * Math.PI / 2, 3 + (i % 2), i + 1));

  const flareSites = [[-7.8, -4.8], [7.6, 7.0], [-5.5, 8.2], [8.1, -5.0], [5.2, 5.8]];
  flareSites.forEach((site, i) => {
    const flare = tagged('derrick-dunes-flare-stack-' + (i + 1), 'flare-stack');
    flare.position.set(B * site[0], NUKE_GROUND_Y + 0.08, B * site[1]);
    cylinder(flare, 0.22, 12 + i % 3, STEEL_DK, 0, 6 + (i % 3) * 0.5, 0);
    box(flare, 1.7, 0.18, 1.7, STEEL, 0, 10.5, 0);
    const flame = new THREE.Mesh(unitSphere, mat(0xff7b24, true));
    flame.scale.set(0.65, 1.35, 0.65);
    flame.position.y = 12.4 + i % 3;
    flare.add(flame);
  });

  // Sparse scrub and utility lines keep the acreage rural instead of
  // reading as one continuous industrial slab.
  const details = tagged('derrick-dunes-oil-field-details', 'field-details');
  for (let i = 0; i < 70; i++) {
    const x = (rand() - 0.5) * B * 18.5;
    const z = (rand() - 0.5) * B * 18.5;
    if (Math.abs(x) < B * 1.4 && Math.abs(z) < B * 1.4) continue;
    const scrub = new THREE.Mesh(unitSphere, mat(SCRUB));
    const s = 0.25 + rand() * 0.45;
    scrub.scale.set(s * 1.8, s, s * 1.4);
    scrub.position.set(x, NUKE_GROUND_Y + s * 0.45, z);
    details.add(scrub);
  }
  for (let i = -8; i <= 8; i++) {
    const z = i * B * 0.95;
    cylinder(details, 0.09, 5.5, STEEL_DK, B * 9.05, 2.7, z);
    box(details, 2.5, 0.12, 0.12, STEEL_DK, B * 9.05, 5.35, z);
  }

  Scenery.mesas(g,B,true);
  g.userData.oilAcreage = {
    pumpjacks: pumpjackCount,
    drillingRigs: rigSites.length,
    tankBatteries: tankSites.length,
    flareStacks: flareSites.length,
    fieldWidthMeters: Math.round(B * 16.5),
  };
  g.userData.oilPumpBeams = pumpBeams;
  return g;
}

// Freightlock-only open-ocean dressing for the nuke pull-back. The playable
// yard is the midships cargo deck of one full-sized freighter; ISO container
// stacks, the bridge, bow, hull, wake, and uninterrupted water establish its
// scale without adding gameplay collision. Removed with the other nuke props.
function buildFreightlockNukeDiorama(B) {
  const g = new THREE.Group();
  g.name = 'freightlock-open-ocean-freighter-diorama';
  const materials = new Map();
  const mat = c => {
    if (!materials.has(c)) materials.set(c, new THREE.MeshLambertMaterial({ color: c }));
    return materials.get(c);
  };
  const box = (parent, w, h, d, c, x, y, z, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.rotation.z = rz;
    parent.add(m);
    return m;
  };
  const flat = (parent, points, c, y) => {
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
    shape.closePath();
    const flatMaterial = mat(c).clone();
    flatMaterial.side = THREE.DoubleSide;
    const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), flatMaterial);
    m.rotation.x = Math.PI / 2;
    m.position.y = y;
    parent.add(m);
    return m;
  };
  const hullShell = (parent, topPoints, topY, bottomPoints, bottomY, c) => {
    const positions = [];
    for (let i = 0; i < topPoints.length; i++) {
      const n = (i + 1) % topPoints.length;
      const a = topPoints[i], b = topPoints[n], c0 = bottomPoints[n], d = bottomPoints[i];
      positions.push(
        a[0], topY, a[1], b[0], topY, b[1], c0[0], bottomY, c0[1],
        a[0], topY, a[1], c0[0], bottomY, c0[1], d[0], bottomY, d[1]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const shellMaterial = mat(c).clone();
    shellMaterial.side = THREE.DoubleSide;
    const m = new THREE.Mesh(geometry, shellMaterial);
    parent.add(m);
    return m;
  };
  const tagGroup = (name, kind) => {
    const gg = new THREE.Group();
    gg.name = name;
    gg.userData.freighterKind = kind;
    g.add(gg);
    return gg;
  };

  const WATER = 0x244e65, WATER_HI = 0x6f9eaa,
        FOAM = 0xb8ced0, HULL_RED = 0x713d35,
        BOOT = 0x151e24, DECK = 0x515b5c, DECK_LINE = 0xc2ae67,
        RAIL = 0x272d30, CABIN = 0xd4d1c1, GLASS = 0x335a68,
        FUNNEL = 0xb48748, FUNNEL_TOP = 0x262b2c;
  const containerColors = [0x315d78, 0x934936, 0x4f7048, 0xa1833e, 0x5c6265, 0x6d4140, 0x47716d];
  const shipLength = B * 18;        // ~279 m on Freightlock
  const shipBeam = B * 3.25;        // ~50 m: the 29 m yard fits at midships
  const bowLength = B * 2.25;
  const oceanSpan = Math.max(8000, B * 500);
  const waterY = -B * 0.27;         // ~4.2 m below the cargo deck
  const deckY = 0.08;

  // The oversized Freightlock horizon slab is hidden while this diorama is
  // active, allowing a real waterline several metres below the unchanged map.
  const ocean = tagGroup('freightlock-open-ocean', 'open-ocean');
  const oceanSurface = new THREE.Mesh(
    new THREE.BoxGeometry(oceanSpan, 0.04, oceanSpan),
    Plume.seaMaterial(B));
  g.userData.sea = oceanSurface.material.uniforms;
  oceanSurface.position.set(0, waterY - 0.02, 0);
  ocean.add(oceanSurface);
  let waveCount = 0;
  for (let i = 0; i < 68; i++) {
    const x = ((i * 47) % 113 - 56) * B * 0.62;
    const z = ((i * 71) % 127 - 63) * B * 0.56;
    if (Math.abs(x) < shipLength * 0.55 && Math.abs(z) < shipBeam * 0.72) continue;
    const len = B * (0.32 + (i % 6) * 0.11);
    box(ocean, len, 0.012, 0.055, i % 4 ? WATER_HI : FOAM,
      x, waterY + 0.008, z, (i % 5 - 2) * 0.035);
    waveCount++;
  }

  // Sunset backdrop and a physical sun disc low over the port bow. Both use
  // unlit materials so the sun remains readable through cinematic fog.
  const sky = tagGroup('freightlock-sunset-horizon', 'sunset-sky');
  const skyGeometry = new THREE.CylinderGeometry(B * 100, B * 100, oceanSpan, 64, 16, true);
  const skyPosition = skyGeometry.attributes.position;
  const skyColors = [];
  const horizonColor = new THREE.Color(0xe49a68);
  const zenithColor = new THREE.Color(0x53697d);
  for (let i = 0; i < skyPosition.count; i++) {
    const aboveHorizon = skyPosition.getY(i) + oceanSpan / 2;
    const t = THREE.MathUtils.clamp(aboveHorizon / (B * 90), 0, 1);
    const color = horizonColor.clone().lerp(zenithColor, t);
    skyColors.push(color.r, color.g, color.b);
  }
  skyGeometry.setAttribute('color', new THREE.Float32BufferAttribute(skyColors, 3));
  const skyPanel = new THREE.Mesh(skyGeometry, new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, fog: false, depthWrite: false,
  }));
  skyPanel.position.set(0, waterY + oceanSpan / 2, 0);
  skyPanel.renderOrder = -2;
  sky.add(skyPanel);

  const sun = tagGroup('freightlock-horizon-sun', 'horizon-sun');
  const sunPosition = new THREE.Vector3(-B * 75, waterY + B * 3.6, -B * 95);
  const halo = new THREE.Mesh(new THREE.SphereGeometry(B * 5.3, 24, 16),
    new THREE.MeshBasicMaterial({
      color: 0xffa64f, transparent: true, opacity: 0.18,
      fog: false, depthWrite: false,
    }));
  halo.position.copy(sunPosition);
  sun.add(halo);
  const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(B * 3.35, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xffd47a, fog: false }));
  sunDisc.position.copy(sunPosition);
  sun.add(sunDisc);
  const sunsetLight = new THREE.DirectionalLight(0xffad69, 0.5);
  sunsetLight.position.set(-1, 0.35, -1);
  sun.add(sunsetLight);

  const hull = tagGroup('freightlock-mid-ocean-freighter', 'freighter');
  const hullOutline = [
    [-shipLength / 2, 0],
    [-shipLength / 2 + bowLength, -shipBeam / 2],
    [shipLength * 0.43, -shipBeam / 2],
    [shipLength / 2, -shipBeam * 0.36],
    [shipLength / 2, shipBeam * 0.36],
    [shipLength * 0.43, shipBeam / 2],
    [-shipLength / 2 + bowLength, shipBeam / 2],
  ];
  const deckInset = 1.15;
  const deckOutline = [
    [-shipLength / 2 + deckInset, 0],
    [-shipLength / 2 + bowLength + deckInset, -shipBeam / 2 + deckInset],
    [shipLength * 0.425, -shipBeam / 2 + deckInset],
    [shipLength / 2 - deckInset, -shipBeam * 0.34],
    [shipLength / 2 - deckInset, shipBeam * 0.34],
    [shipLength * 0.425, shipBeam / 2 - deckInset],
    [-shipLength / 2 + bowLength + deckInset, shipBeam / 2 - deckInset],
  ];
  const waterlineOutline = hullOutline.map(p => [p[0] * 0.985, p[1] * 0.92]);
  const keelOutline = hullOutline.map(p => [p[0] * 0.94, p[1] * 0.68]);
  hullShell(hull, hullOutline, deckY - 0.02,
    waterlineOutline, waterY + 0.28, HULL_RED);
  hullShell(hull, waterlineOutline, waterY + 0.28,
    keelOutline, waterY - B * 0.22, BOOT);
  flat(hull, hullOutline, HULL_RED, deckY - 0.025);
  flat(hull, deckOutline, DECK, deckY);

  // Foam along both shoulders and a broad wake at the stern make the vessel
  // read as isolated and underway rather than berthed beside an unseen quay.
  const wake = tagGroup('freightlock-freighter-wake', 'wake');
  for (const side of [-1, 1]) {
    box(wake, shipLength * 0.78, 0.018, 0.24, FOAM,
      shipLength * 0.055, waterY + 0.018, side * (shipBeam / 2 + 0.38), 0, side * 0.004);
    for (let i = 0; i < 7; i++) {
      const x = shipLength / 2 + B * (0.75 + i * 0.72);
      box(wake, B * (0.72 + i * 0.22), 0.016, 0.16, i % 2 ? WATER_HI : FOAM,
        x, waterY + 0.018, side * B * (0.25 + i * 0.12), side * (0.03 + i * 0.012));
    }
  }

  // The 32×34 m Freightlock arena occupies the clearly marked
  // midships deck. Cargo remains fore and aft so the map is never occluded.
  const deckMarks = tagGroup('freightlock-midships-deck-markings', 'midships-map');
  const mapHalfX = B + 2.4, mapHalfZ = B + 3.2;
  for (const x of [-mapHalfX, mapHalfX])
    box(deckMarks, 0.16, 0.025, mapHalfZ * 2, DECK_LINE, x, deckY + 0.018, 0);
  for (const z of [-mapHalfZ, mapHalfZ])
    box(deckMarks, mapHalfX * 2, 0.025, 0.16, DECK_LINE, 0, deckY + 0.018, z);
  for (const side of [-1, 1])
    box(deckMarks, B * 1.1, 0.022, 0.08, DECK_LINE,
      side * B * 0.68, deckY + 0.017, 0);

  let cargoContainerCount = 0;
  const containerGeo = new THREE.BoxGeometry(12.2, 2.6, 2.45);
  const addContainer = (parent, x, tier, z, color) => {
    const m = new THREE.Mesh(containerGeo, mat(color));
    m.position.set(x, deckY + 1.3 + tier * 2.62, z);
    parent.add(m);
    cargoContainerCount++;
    return m;
  };
  const cargo = tagGroup('freightlock-fore-aft-cargo', 'cargo-stacks');
  const laneZ = [-18.0, -12.0, -6.0, 6.0, 12.0, 18.0];
  const cargoRanges = [
    { start: -shipLength * 0.34, bays: 7 },
    { start: B * 2.35, bays: 4 },
  ];
  for (let section = 0; section < cargoRanges.length; section++) {
    const range = cargoRanges[section];
    for (let bay = 0; bay < range.bays; bay++) {
      for (let lane = 0; lane < laneZ.length; lane++) {
        const tiers = 2 + ((bay + lane + section) % 3);
        for (let tier = 0; tier < tiers; tier++) {
          addContainer(cargo, range.start + bay * 12.65, tier, laneZ[lane],
            containerColors[(bay * 2 + lane + tier + section) % containerColors.length]);
        }
      }
    }
  }

  // Aft island: layered white superstructure, dark bridge glazing, twin
  // funnels, radar, and mast. It is intentionally outside the combat yard.
  const island = tagGroup('freightlock-freighter-superstructure', 'superstructure');
  const islandX = shipLength * 0.365;
  box(island, B * 1.7, B * 0.55, shipBeam * 0.78, CABIN,
    islandX, B * 0.275 + deckY, 0);
  box(island, B * 1.25, B * 0.48, shipBeam * 0.66, CABIN,
    islandX + B * 0.12, B * 0.79 + deckY, 0);
  box(island, B * 0.92, B * 0.38, shipBeam * 0.72, CABIN,
    islandX - B * 0.02, B * 1.22 + deckY, 0);
  for (const side of [-1, 1])
    box(island, B * 0.78, B * 0.16, 0.12, GLASS,
      islandX - B * 0.03, B * 1.32 + deckY, side * shipBeam * 0.365);
  for (const z of [-B * 0.38, B * 0.38]) {
    box(island, B * 0.32, B * 0.72, B * 0.32, FUNNEL,
      islandX + B * 0.2, B * 1.72 + deckY, z);
    box(island, B * 0.35, B * 0.18, B * 0.35, FUNNEL_TOP,
      islandX + B * 0.2, B * 2.12 + deckY, z);
  }
  box(island, 0.16, B * 1.8, 0.16, RAIL,
    islandX - B * 0.34, B * 2.05 + deckY, 0);
  box(island, B * 0.75, 0.1, 0.1, RAIL,
    islandX - B * 0.34, B * 2.78 + deckY, 0);
  const radar = new THREE.Mesh(new THREE.SphereGeometry(B * 0.15, 10, 6), mat(CABIN));
  radar.scale.y = 0.35;
  radar.position.set(islandX - B * 0.34, B * 2.65 + deckY, 0);
  island.add(radar);

  // Heavy perimeter rails keep the silhouette legible from the final camera.
  for (const side of [-1, 1]) {
    box(hull, shipLength * 0.78, 0.18, 0.14, RAIL,
      shipLength * 0.04, deckY + 0.16, side * (shipBeam / 2 - 1.0));
    for (let i = 0; i < 18; i++)
      box(hull, 0.1, 0.55, 0.1, RAIL,
        -shipLength * 0.36 + i * shipLength * 0.043,
        deckY + 0.28, side * (shipBeam / 2 - 1.0));
  }

  g.userData.freighter = {
    setting: 'open-ocean',
    mapPosition: 'midships',
    lengthMeters: Math.round(shipLength),
    beamMeters: Math.round(shipBeam),
    oceanSpanMeters: Math.round(oceanSpan),
    cargoContainers: cargoContainerCount,
    waveStreaks: waveCount,
    playableDeckMeters: Math.round(B * 2),
    freeboardMeters: Number((deckY - waterY).toFixed(1)),
    sunOnHorizon: true,
  };
  return g;
}

// endWin (optional): when set (true/false/null), this is the end-of-match
// Tsar Taverns nuke — cosmetic, and the held result is shown afterwards.
// When omitted it's the killstreak nuke: everyone dies, owner's team wins.
function startNukeCinematic(endWin) {
  G.state = 'nukecine';
  UI.setNukeCountdown(null);
  UI.show(null); // no HUD, no menus — the world is the whole screen
  document.exitPointerLock && document.exitPointerLock();
  if (vmGun) vmGun.visible = false;
  vmKnife.visible = false;
  document.getElementById('scopeOverlay').classList.add('hidden');
  G.camera.fov = UI.settings.fov; // undo any ADS zoom
  G.camera.updateProjectionMatrix();
  const B = Math.max(G.map.bounds.x, G.map.bounds.z);
  const span = B * 2.6;
  const freightlockOcean = G.mapId === 'freightlock';
  const planeFaction = nukePlaneFactionForResult(endWin);
  const plane = buildNukePlane(planeFaction);
  // Freightlock's ship is modeled in metres. The aircraft meshes are authored
  // at roughly half scale, so 2.05 makes the B-29 about 29 m long with a 42 m
  // wingspan (and gives the Pe-8 its comparable real-world silhouette).
  if (freightlockOcean) plane.scale.setScalar(2.05);
  const planeStartX = freightlockOcean ? -B * 9 : -span;
  const planeAltitude = freightlockOcean ? B * 4 : B * 1.5;
  plane.position.set(planeStartX, planeAltitude, -B * 0.4);
  G.scene.add(plane);
  const hiddenDioramaObjects = [];
  const horizon = G.scene.getObjectByName("arena-horizon");
  if (horizon) { horizon.visible = false; hiddenDioramaObjects.push(horizon); }
  if (freightlockOcean) {
    for (const child of G.scene.children) {
      if (!child.visible || !child.geometry) continue;
      const size = new THREE.Box3().setFromObject(child).getSize(new THREE.Vector3());
      const isHorizonGround = child.name === 'freightlock-horizon-ground'
        || (size.x >= 1000 && size.z >= 1000 && child.position.y < 0);
      if (!isHorizonGround) continue;
      child.visible = false;
      hiddenDioramaObjects.push(child);
    }
  }
  // Map-specific cinematic dressing turns the enlarged ground plane into a
  // horizon without extending the playable collision meshes.
  let diorama = null;
  if (G.mapId === 'tsartaverns') {
    diorama = buildNukeDiorama(B);
    G.scene.add(diorama);
  } else if (G.mapId === 'derrickdunes') {
    diorama = buildDerrickDunesNukeDiorama(B);
    G.scene.add(diorama);
  } else if (G.mapId === 'freightlock') {
    diorama = buildFreightlockNukeDiorama(B);
    G.scene.add(diorama);
  }
  if (!diorama) {
    diorama = Scenery.district(B,G.mapId);
    G.scene.add(diorama);
  }
  const planeSize = new THREE.Box3().setFromObject(plane).getSize(new THREE.Vector3());
  const cloudHeight = B * (freightlockOcean ? 42 : 5);
  _cine = {
    t: 0, B, diorama, cloudHeight, hiddenDioramaObjects,
    // Track alongside the bomber before revealing the arena. Starting above
    // the skyline avoids intersecting rooms when the caller is indoors.
    chaseOffset: new THREE.Vector3(-.53,.26,.76).multiplyScalar(planeSize.z),
    chaseTarget: new THREE.Vector3(),
    camTo: freightlockOcean
      ? new THREE.Vector3(0, B * 3.7, B * 7.2)
      : new THREE.Vector3(0, B * 1.15, B * 2.3),
    lookTo: freightlockOcean
      ? new THREE.Vector3(0, B * 0.35, 0)
      : new THREE.Vector3(0, 4, 0),
    // Freightlock's final camera contains the complete ~280 m ship and a
    // ~650 m nuclear column whose cap is more than twice the ship's length.
    camFar: freightlockOcean
      ? new THREE.Vector3(0, B * 45, B * 55)
      : new THREE.Vector3(0, B * 2.9, B * 4.7),
    lookFar: freightlockOcean
      ? new THREE.Vector3(0, B * 20, 0)
      : new THREE.Vector3(0, B * 2.3, 0),
    plane, planeFaction,
    planeSpeed: freightlockOcean ? B * 2.9 : span / 3.2,
    planeSize, freightlockOcean, dropped: false,
    bomb: null, bombT: 0, dropY: 0,
    cloud: null, impactT: -1,
    fogNear: G.scene.fog.near, fogFar: G.scene.fog.far,
    camFarPlane: G.camera.far,
    endWin,
  };
  // the pull-back vantage sits inside the gameplay fog band and near the
  // 300 far plane — push both out for the show, restored at finish
  G.scene.fog.near = B * (freightlockOcean ? 80 : 7);
  G.scene.fog.far = B * (freightlockOcean ? 150 : 16);
  G.camera.far = B * (freightlockOcean ? 170 : 18);
  G.camera.updateProjectionMatrix();
  AudioSys.nukePlane();
}

function nukeImpact(x, z) {
  const c = _cine;
  c.impactT = 0;
  UI.nukeFlash();
  AudioSys.nukeBlast();
  const cloud = buildMushroomCloud(c.B, c.cloudHeight);
  cloud.group.position.set(x, 0, z);
  cloud.group.scale.set(0.05, 0.05, 0.05);
  G.scene.add(cloud.group);
  c.cloud = cloud;
  c.surface = Plume.surface(c.cloudHeight,c.freightlockOcean);
  c.surface.position.x=x;
  c.surface.position.z=z;
  c.diorama.add(c.surface);
  c.vehicles=Aftermath.vehicles(G.map.structures,cloud.group.position,c.cloudHeight);
  const structures=G.map.structures.filter(o=>!o.userData.vehicleHeight);
  if (c.diorama.name.endsWith('-district')) structures.push(c.diorama);
  for(const pump of c.diorama.userData.oilPumpBeams || []) {
    const base=pump.group.parent;
    const distance=base.position.distanceTo(cloud.group.position)/c.cloudHeight;
    if(distance>.79) continue;
    structures.push(base);
    pump.arrival=distance;
  }
  if (c.freightlockOcean) {
    structures.push(c.diorama.getObjectByName('freightlock-freighter-superstructure'));
    c.updateCargo=Aftermath.cargo(c.diorama.getObjectByName('freightlock-fore-aft-cargo'),
      cloud.group.position,c.cloudHeight,-c.B*.27);
  }
  c.restoreStructures=Aftermath.collapse(structures,cloud.group,
    c.surface.material.uniforms.front,c.cloudHeight);
  c.atmosphere=Aftermath.atmosphere(c.diorama);
  c.updateShards=Aftermath.fragments(structures,cloud.group.position,c.cloudHeight,c.diorama);
  for (let i = 0; i < 12; i++) { // burning ground around the zero point
    const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * c.B * 0.45;
    _burnAt.set(x + Math.sin(a) * r, 0.6, z + Math.cos(a) * r);
    fxFire(_burnAt, 3 + Math.random() * 2, 2 + Math.random() * 2);
  }
  if (c.endWin !== undefined) {
    // end-of-match nuke: purely cosmetic — bots flop for the camera, but
    // the scoreboard is already decided and must not change
    for (const b of G.bots) {
      if (!b.alive) continue;
      b.alive = false;
      b.deathAnimT = 2.2;
    }
    return;
  }
  // killstreak nuke — everyone dies for real: enemies credit the owner
  // (score + killfeed), teammates die uncredited — no friendly kills
  for (const b of G.bots) {
    if (!b.alive) continue;
    // nuke kills through spawn invuln by design (#18a) — bypassProtect = true
    b.hurt(9999, b.team !== player.team ? player : null, 'TACTICAL NUKE', false, true);
  }
  // the owner dies too (damagePlayer would show the respawn screen
  // mid-cinematic, so just record the death directly)
  if (player.alive) {
    player.alive = false;
    player.hp = 0;
    player.deaths++;
    Profile.onDeath(); // P5: dying to your own nuke is still a death
    player._killStreakCount = 0;
    player._streakKills = 0;
    player._streakAwarded.clear(); // P60: dying to your own nuke resets the awarded set too
  }
}

function cloudGrowth(age) {
  return .05+.95*(1-Math.pow(1-Math.min(1,age/6.5),3));
}

function updateNukeCine(dt) {
  const c = _cine;
  if (!c) return;
  c.t += dt;

  if (c.diorama?.userData.sea) {
    const sea = c.diorama.userData.sea;
    sea.age.value = c.t;
    sea.impact.value = c.impactT;
  }

  // Derrick Dunes' walking beams nod slowly and out of phase, like an active
  // field rather than a grid of static props.
  if (c.diorama && c.diorama.userData.oilPumpBeams) {
    for (const pump of c.diorama.userData.oilPumpBeams) {
      if (pump.arrival !== undefined && c.surface.material.uniforms.front.value>=pump.arrival) {
        if (pump.stopT===undefined) {
          pump.stopT=c.t;
          pump.stopAngle=pump.group.rotation.z;
        }
        const t=c.t-pump.stopT;
        pump.group.rotation.z=pump.stopAngle-.51*(1-Math.exp(-4*t)*Math.cos(11*t));
      } else {
        pump.group.rotation.z=pump.baseRotation+Math.sin(c.t*pump.speed+pump.phase)*.14;
      }
    }
  }

  // camera: smoothstep glide out to the drop vantage, then after impact a
  // second, much longer pull-back that tracks the cloud's growth (plus
  // impact shake)
  const u = Math.min(1, c.t / 2.2), e = u * u * (3 - 2 * u);
  c.chaseTarget.copy(c.plane.position);
  c.chaseTarget.x += dt*c.planeSpeed;
  _cineCamPos.copy(c.chaseTarget).add(c.chaseOffset).lerp(c.camTo,e);
  _cineLook.lerpVectors(c.chaseTarget,c.lookTo,e);
  if (c.impactT >= 0) {
    const age = c.impactT;
    const growth = cloudGrowth(age);
    // Match the fast initial rise and leave space for the crown at narrow FOVs.
    const pull = growth + (1-growth)*Math.min(1,age/10.5);
    _cineCamPos.lerpVectors(c.camTo,c.camFar,pull);
    _cineLook.lerpVectors(c.lookTo,c.lookFar,pull);
    const center = c.cloud.group.position;
    _cineLook.y = Math.max(_cineLook.y,c.cloudHeight*growth*.61);
    _cineLook.x = center.x*pull;
    _cineLook.z = center.z*pull;
    const halfFov = THREE.MathUtils.degToRad(G.camera.fov*.5);
    const limit = Math.min(halfFov,Math.atan(Math.tan(halfFov)*G.camera.aspect));
    const fit = c.cloudHeight*growth*.77/Math.sin(limit);
    if (_cineCamPos.distanceTo(_cineLook)<fit)
      _cineCamPos.sub(_cineLook).setLength(fit).add(_cineLook);
    // Damped camera impulse with continuous phase, independent of frame rate.
    const kick = c.B*.058*Math.exp(-age*1.55);
    _cineCamPos.x += Math.sin(age*22)*kick;
    _cineCamPos.y += Math.sin(age*29)*kick;
    _cineCamPos.z += Math.cos(age*17)*kick*.5;
  }
  G.camera.position.copy(_cineCamPos);
  G.camera.lookAt(_cineLook);

  // bomber: straight run, releases over the middle, climbs away after
  for (const prop of c.plane.userData.propellers) prop.rotation.x += dt * 21;
  c.plane.position.x += c.planeSpeed * dt;
  if (c.dropped) {
    const climb = THREE.MathUtils.smoothstep(c.t-c.releaseT,0,1.3);
    c.plane.rotation.z = Math.atan2(2.5,c.planeSpeed)*climb;
    c.plane.rotation.x = -.18*climb;
    c.plane.position.y += dt*2.5*climb;
  }
  if (!c.dropped && c.plane.position.x >= -c.B * 0.25) {
    c.dropped = true;
    c.releaseT = c.t;
    c.bomb = buildNukeBomb();
    c.bomb.position.copy(c.plane.position);
    c.bomb.position.y -= 1.4;
    c.dropY = c.bomb.position.y;
    G.scene.add(c.bomb);
    c.bombT = 0;
    AudioSys.incoming(0, 0);
  }
  if (c.bomb) {
    c.bombT += dt;
    const f = Math.min(1, c.bombT / 1.7);
    c.bomb.position.y = c.dropY * (1 - f * f); // accelerating fall
    c.bomb.position.x += c.planeSpeed * 0.35 * (1 - f) * dt; // carried speed bleeds off
    c.bomb.rotation.z = -f * 1.2; // noses over as it falls
    if (f >= 1) {
      const bx = c.bomb.position.x, bz = c.bomb.position.z;
      G.scene.remove(c.bomb);
      releaseSceneObjects(c.bomb);
      c.bomb = null;
      nukeImpact(bx, bz);
    }
  }

  // after impact: the cloud swells while the flash fades, then match end
  if (c.impactT >= 0) {
    c.impactT += dt;
    const s = cloudGrowth(c.impactT);
    c.cloud.group.scale.set(s, s, s);
    const front=s*(.15+.64*(1-Math.exp(-c.impactT*.65)));
    c.atmosphere(c.impactT,c.cloud.group,c.cloudHeight,G.camera);
    c.updateShards(c.impactT,front);
    c.vehicles.update(c.impactT,front);
    c.updateCargo?.(c.impactT,front);
    c.surface.material.uniforms.front.value=front;
    c.surface.material.uniforms.age.value=c.impactT;
    c.cloud.volume.material.uniforms.age.value = c.impactT;
    c.cloud.surge.material.uniforms.age.value = c.impactT;
    c.cloud.surge.group.visible = c.impactT < 8;
    c.cloud.light.intensity = 8*Math.exp(-c.impactT*1.2) + 1.25*Math.exp(-c.impactT*.34);
    for (const b of G.bots) if (!b.alive) b.update(dt); // death anims play out
    if (c.impactT >= 10.5) {
      G.scene.fog.near = c.fogNear;
      G.scene.fog.far = c.fogFar;
      G.camera.far = c.camFarPlane;
      G.camera.updateProjectionMatrix();
      c.vehicles.restore();
      c.restoreStructures();
      for (const child of c.hiddenDioramaObjects) child.visible = true;
      if (c.diorama) {
        G.scene.remove(c.diorama);
        releaseSceneObjects(c.diorama);
      }
      // end-of-match nuke shows the held result; the killstreak nuke
      // wins for the owner's team no matter the score
      const win = c.endWin !== undefined ? c.endWin : true;
      _cine = null;
      finishMatch(win);
    }
  }
}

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
const KILLCAM_DUR = 4.0;
let _killCam = null;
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
  Graphics.hatchet((geo,color,x=0,y=0,z=0)=>{
    const material=new THREE.MeshPhongMaterial({color,map:finishGrain(false),
      specular:color===0xbec8ce?0x81888b:0x202122,shininess:35});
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
  AudioSys.explosion(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(_blastAt));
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
  AudioSys.explosion(Math.hypot(p.x - player.pos.x, p.z - player.pos.z), audioPan(_blastAt));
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
  refreshStreakTag();
}

// #16d: log an enemy hit on the victim (assist source). Only enemy damage
// is recorded — friendly fire and self-damage never earn an assist. One
// entry per attacker, its time refreshed on each new hit.
const ASSIST_WINDOW = 5; // seconds of "current engagement" (~the regen delay)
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

function addWeaponCategoryXpForKill(weaponName, headshot) {
  const def = weaponDefForKillName(weaponName);
  if (!def || !def.cat) return;
  let xp = Profile.XP_EARN.directKill;
  if (headshot) xp += Profile.XP_EARN.headshotBonus;
  if (weaponName === 'TOMAHAWK') xp += Profile.XP_EARN.meleeBonus;
  Profile.MatchWeaponXP.add(def.cat, Profile.scaledMatchXp(xp), def.key);
}

function registerKill(killer, victim, weaponName, headshot) {
  const xpBefore = Profile.MatchXP.total;
  if (killer && killer.team !== victim.team) {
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
    addModeKillScore(killer, victim, weaponName);
    UI.killfeed(killer.name, killer.team, victim.name, victim.team, weaponName, headshot,
      killer.isPlayer || victim.isPlayer);
    if (killer.isPlayer) {
      AudioSys.hit(true);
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
        addWeaponCategoryXpForKill(weaponName, headshot);
      }
      // kill streak tracking (resets if more than 4 s between kills)
      const STREAK_WINDOW = 4.0;
      if (G.time - killer._lastKillTime <= STREAK_WINDOW) {
        killer._killStreakCount++;
      } else {
        killer._killStreakCount = 1;
      }
      killer._lastKillTime = G.time;
      const streakLabels = [null, null, 'DOUBLE KILL!', 'TRIPLE KILL!', 'MULTI KILL!', 'RAMPAGE!', 'UNSTOPPABLE!'];
      const streakMsg = streakLabels[Math.min(killer._killStreakCount, streakLabels.length - 1)];
      const hsTag = headshot ? 'HEADSHOT! ' : '';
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
      if (streakMsg) {
        UI.showKillMsg(hsTag + streakMsg, true);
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
  _killCam = null;
  killCamCleanupVictim();
  _carePackages.length = 0;
  UI.hideKillCam();
  player.kills = 0; player.deaths = 0; player.assists = 0;
  player.recentDamagers.length = 0; // #16d
  player._streakKills = 0;
  player._streakAwarded.clear(); // P60: awarded set resets with progress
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
  for (const c of G.combatants) c._replay = [];
  if (isGunGameMode()) {
    for (const c of G.combatants) prepareGunGameCombatant(c);
  }
  syncFfaScores();

  UI.updateModeLabels(G.mode, UI.settings.scoreLimit);
  UI.updateScores(G.mode, G.scores, G.timeLeft, G.combatants);
  document.getElementById('killfeed').innerHTML = '';

  G.state = 'spawn';
  player.respawnT = 0;
  UI.renderSpawnScreen();
  UI.setRespawnCountdown(0);
  UI.show('spawnScreen');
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
    // bottomless: Daring David's hidden unlimited-ammo Easter egg (see fire path)
    return { def: w, mag: w.mag, reserve: w.reserve, bottomless: daring };
  };
  if (isGunGameMode()) {
    setPlayerGunGameWeapon();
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
  player.adsAmt = 0; player.adsToggle = false; player.bloom = 0;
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
}

function curW() { return player.weapons[player.cur]; }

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
  _killCam = null;
  killCamCleanupVictim();
  restorePlayerViewModel(true);
  MAIN.applyFov();
  UI.hideKillCam();
  G.state = 'dead';
  player.respawnT = (G.mode || MODES.tdm).respawn ? 1.0 : Infinity;
  document.exitPointerLock && document.exitPointerLock();
  UI.renderSpawnScreen(`KILLED BY ${attacker ? attacker.name : '?'}  [${weaponName}]`);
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

function damagePlayer(dmg, attacker, weaponName, headshot, bypassProtect, shot) {
  if (!player.alive || G.state !== 'playing') return;
  if (player.spawnProtectT > 0 && !bypassProtect) return; // #18a spawn invuln
  player.hp -= dmg;
  player.sinceDamage = 0;
  recordDamage(player, attacker); // #16d
  AudioSys.hurt();
  if (attacker) {
    const worldAng = Math.atan2(attacker.pos.x - player.pos.x, attacker.pos.z - player.pos.z);
    let rel = worldAng - (player.yaw + Math.PI);
    UI.damageDirection(-rel);
  }
  if (player.hp <= 0) {
    player.hp = 0;
    player.alive = false;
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
    player._killStreakCount = 0; // reset streak on death
    player._streakKills = 0;     // streak progress resets; banked rewards survive death
    player._streakAwarded.clear(); // P60: a fresh life can earn everything again
    Profile.onDeath();           // P5: immediate lifetime stat
    if (attacker) attacker.kills++;
    registerKill(attacker, player, weaponName, headshot);
    // that kill may have ended the match (or started the Tsar Taverns
    // end-of-match nuke) — don't clobber the state with 'dead'
    if (G.state === 'end' || G.state === 'nukecine') return;
    if (!startKillCam(attacker, weaponName, shot)) {
      G.state = 'dead';
      player.respawnT = (G.mode || MODES.tdm).respawn ? 3.5 : Infinity;
      document.exitPointerLock && document.exitPointerLock();
      UI.renderSpawnScreen(`KILLED BY ${attacker ? attacker.name : '?'}  [${weaponName}]`);
      UI.show('spawnScreen');
    }
  }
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
  G.lastCommit = Profile.commitMatch(win === true ? 'win' : win === false ? 'loss' : 'draw');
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

// ============================================================
// Input
// ============================================================
function lockPointer() {
  // requestPointerLock returns a promise in modern Chrome — a denied lock
  // (rapid re-lock after Esc, automation) rejects and would log an unhandled
  // WrongDocumentError/SecurityError; swallow both forms
  try {
    const p = canvas.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  } catch (e) {}
}

document.addEventListener('pointerlockchange', () => {
  G.pointerLocked = document.pointerLockElement === canvas;
  if (!G.pointerLocked && G.state === 'playing') {
    G.state = 'paused';
    UI.show('pauseScreen');
  }
});

canvas.addEventListener('click', () => {
  if (G.state === 'playing' && !G.pointerLocked) lockPointer();
});

document.addEventListener('mousemove', e => {
  if (!G.pointerLocked || (G.state !== 'playing')) return;
  const fovScale = G.camera.fov / UI.settings.fov;
  let s = 0.0021 * UI.settings.sens * fovScale;
  s *= 1 + (UI.settings.adsSens - 1) * player.adsAmt;
  if (player.stunT > 0) s *= 0.15; // stunned: look speed heavily slowed
  player.yaw -= e.movementX * s;
  player.pitch -= e.movementY * s;
  player.pitch = THREE.MathUtils.clamp(player.pitch, -1.53, 1.53);
});

document.addEventListener('mousedown', e => {
  AudioSys.ensure();
  if (G.state !== 'playing' || !G.pointerLocked) return;
  if (e.button === 0) { firing = true; triggerEdge = true; }
  if (e.button === 2) player.adsHeld = true;
});
document.addEventListener('mouseup', e => {
  if (e.button === 0) firing = false;
  if (e.button === 2) player.adsHeld = false;
});
document.addEventListener('contextmenu', e => e.preventDefault());

// Mouse-wheel adjustment belongs only to the final-tier variable scope. It
// spans 4x-8x and resets to 4x whenever the player leaves ADS.
document.addEventListener('wheel', e => {
  if (!G.pointerLocked || G.state !== 'playing') return;
  e.preventDefault();
  const def = curW().def;
  if (!def.variableZoom || player.adsAmt < 0.5) return;
  const step = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
  player.zoomLevel = THREE.MathUtils.clamp(player.zoomLevel + step, ZOOM_MIN, ZOOM_MAX);
}, { passive: false });

document.addEventListener('keydown', e => {
  if (e.code === 'Tab' && (G.state === 'playing' || G.state === 'dead')) {
    e.preventDefault();
    if (e.repeat) return;
    UI.buildScoreboard(G.mode, G.combatants, G.scores);
    UI.$('scoreboard').classList.remove('hidden');
  }
  if (e.repeat) return;
  keys[e.code] = true;
  if (G.state !== 'playing') return;
  if (UI.actionMatches('reload', e.code)) startReload();
  if (UI.actionMatches('crouch', e.code)) toggleCrouch();
  if (UI.actionMatches('prone', e.code)) toggleProne();
  if (UI.actionMatches('swapWeapon', e.code)) switchWeapon(player.cur === 0 ? 1 : 0);
  if (UI.actionMatches('primaryWeapon', e.code)) switchWeapon(0);
  if (UI.actionMatches('secondaryWeapon', e.code)) switchWeapon(1);
  if (UI.actionMatches('melee', e.code)) tryMelee();
  if (UI.actionMatches('lethal', e.code)) {
    // P43: a placed C4 fires on the same key; otherwise pin out as usual
    if (!detonateRemoteCharges()) startCooking('lethal');
  }
  if (UI.actionMatches('tactical', e.code)) startCooking('tactical'); // tactical (stun/smoke), same mechanics
  if (UI.actionMatches('adsToggle', e.code)) player.adsToggle = !player.adsToggle;
  if (UI.actionMatches('deployStreak', e.code)) deployKillstreak();
  if (UI.actionMatches('cycleStreak', e.code)) cycleKillstreak();
});
document.addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code === 'Tab') UI.$('scoreboard').classList.add('hidden');
  if (UI.actionMatches('lethal', e.code)) releaseThrow('lethal');
  if (UI.actionMatches('tactical', e.code)) releaseThrow('tactical');
});
// Losing window focus never fires keyup/mouseup, so held inputs would stick
// (e.g. alt-tab while holding W = infinite auto-run). Clear everything on blur.
window.addEventListener('blur', () => {
  for (const k in keys) keys[k] = false;
  firing = false;
  releaseThrow(); // focus loss eats the keyup — a cooking grenade leaves now
  player.adsHeld = false;
  UI.$('scoreboard').classList.add('hidden');
});

function toggleCrouch() {
  // from prone, C rises one stance to crouch (needs crouch-height headroom)
  if (player.prone) {
    if (!_fitsAt(player.pos, player.pos.y, 0.38, 1.25, G.colliders)) return;
    player.prone = false;
    player.crouched = true;
    return;
  }
  if (player.crouched) {
    // need headroom to stand
    if (!_fitsAt(player.pos, player.pos.y, 0.38, 1.75, G.colliders)) return;
  }
  player.crouched = !player.crouched;
}

function toggleProne() {
  if (player.prone) {
    // stand straight up from prone — needs full standing headroom
    if (!_fitsAt(player.pos, player.pos.y, 0.38, 1.75, G.colliders)) return;
    player.prone = false;
  } else {
    // drop to the deck; prone supersedes crouch and always fits (lowest profile)
    player.prone = true;
    player.crouched = false;
  }
}

function switchWeapon(idx) {
  if (isGunGameMode() || idx < 0 || idx >= player.weapons.length) return;
  if (idx === player.cur || player.switchT > 0) return;
  player.cur = idx;
  player.switchT = 0.4;
  player.reloadT = 0;
  player.reloadDuration = 0;
  player.reloadWasEmpty = false;
  player.burstQueue = 0;
  player.adsToggle = false;
  buildViewModel(curW().def, true);
}

function startReload() {
  const w = curW();
  if (player.reloadT > 0 || player.switchT > 0) return;
  if (w.mag >= w.def.mag || w.reserve <= 0) return;
  player.reloadWasEmpty = w.mag <= 0;
  const baseDuration = player.reloadWasEmpty && w.def.reloadEmpty
    ? w.def.reloadEmpty
    : w.def.reload;
  player.reloadDuration = baseDuration * (player.perks.has('soh') ? 0.5 : 1);
  player.reloadT = player.reloadDuration;
  player.burstQueue = 0;
  AudioSys.reload(w.def.reloadProfile, player.reloadWasEmpty, player.reloadDuration);
}

function tryMelee() {
  if (player.meleeT > 0) return;
  player.meleeT = 0.6;
  const range = player.perks.has('commando') ? 3.2 : 1.9;
  const fwd = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  for (const b of G.bots) {
    if (!b.alive || b.team === player.team) continue;
    if (Math.abs(b.pos.y - player.pos.y) > 1.8) continue; // no knifing through floors
    const to = b.pos.clone().sub(player.pos); to.y = 0;
    const d = to.length();
    if (d > range) continue;
    to.normalize();
    if (to.dot(fwd) < 0.5) continue;
    b.hurt(135, player, 'KNIFE', false);
    UI.showHitmarker(true);
    AudioSys.hit(false);
    break;
  }
}

// ============================================================
// Player update
// ============================================================
// eye glides standing → crouch, then further down to a prone deck line (~0.35 m).
// The two amounts are mutually exclusive targets (going prone drives crouchAmt→0),
// so the nested lerp reads cleanly through the crouch↔prone transition.
function eyeHeight() {
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.62, 1.12, player.crouchAmt), 0.35, player.proneAmt);
}

// ---- window vaulting: airborne movement into a window opening gets
// carried through with a short assisted mantle instead of a wall hit.
// vx/vz are the current input velocities in world units/s.
function tryStartVault(vx, vz) {
  const wins = G.map && G.map.windows;
  if (!wins || !wins.length) return;
  const at = player.pos;
  for (const wz of wins) {
    // Windows in an angled building are described in that building's frame.
    const { cx, cz, c, s } = wz.turn || { cx: 0, cz: 0, c: 1, s: 0 };
    const p = { x: (at.x - cx) * c - (at.z - cz) * s, y: at.y, z: (at.x - cx) * s + (at.z - cz) * c };
    const mx = vx * c - vz * s, mz = vx * s + vz * c;
    const alongX = wz.axis === 'x'; // wall spans x, crossing moves along z
    const span = alongX ? p.x : p.z;
    const perp = alongX ? p.z : p.x;
    const vperp = alongX ? mz : mx;
    if (span < wz.a + 0.35 || span > wz.b - 0.35) continue;
    if (Math.abs(perp - wz.at) > 0.85) continue;
    if (p.y < wz.sill - 0.95 || p.y > wz.sill + 0.6) continue;
    const side = perp > wz.at ? 1 : -1;
    if (vperp * -side < 1.0) continue;  // must be moving into the opening
    // steer the crossing onto a lane clear of the frame, exit past the wall
    const lane = THREE.MathUtils.clamp(span, wz.a + 0.45, wz.b - 0.45);
    const exit = wz.at - side * 0.8;
    const ex = alongX ? lane : exit, ez = alongX ? exit : lane;
    const landX = cx + ex * c + ez * s, landZ = cz - ex * s + ez * c;
    if (!_fitsAt({ x: landX, z: landZ }, wz.sill + 0.12, 0.38, 1.25, G.colliders)) continue; // no room to land
    player.vault = {
      t: 0, dur: 0.42,
      sx: at.x, sy: at.y, sz: at.z,
      ex: landX,
      ey: wz.sill + 0.12,
      ez: landZ,
    };
    player.vel.y = 0;
    player.onGround = false;
    return;
  }
}

function updateVault(dt) {
  const v = player.vault;
  v.t += dt;
  const u = Math.min(1, v.t / v.dur);
  const e = u * u * (3 - 2 * u);
  player.pos.x = THREE.MathUtils.lerp(v.sx, v.ex, e);
  player.pos.z = THREE.MathUtils.lerp(v.sz, v.ez, e);
  // feet clear the sill early in the crossing, then hold
  const uy = Math.min(1, u / 0.6);
  player.pos.y = THREE.MathUtils.lerp(v.sy, v.ey, uy * uy * (3 - 2 * uy));
  if (u >= 1) {
    player.vault = null;
    player.forceCrouch = true; // stay low until there's headroom to stand
    player.vel.y = 0;
  }
}

// SCAVENGER (#6): while alive with the perk, passing within ~1.2 m of any
// corpse (enemy or teammate) that hasn't been looted yet tops up reserve ammo
// on both guns — capped at each def's max reserve. Each body resupplies once
// (`_looted`, cleared on respawn). The tomahawk slot refills off its own
// ground pickup, so it's skipped here.
const SCAV_R = 1.2;
function updateScavenger() {
  if (!player.alive || !player.perks.has('scavenger')) return;
  for (const b of G.bots) {
    if (b.alive || b._looted) continue;
    if (Math.abs(b.pos.y - player.pos.y) > 2) continue; // don't loot through floors
    if (Math.hypot(b.pos.x - player.pos.x, b.pos.z - player.pos.z) > SCAV_R) continue;
    b._looted = true;
    let gained = false;
    for (const wp of player.weapons) {
      if (wp.def.throwWeapon) continue;
      const max = wp.def.reserve;
      if (wp.reserve >= max) continue;
      wp.reserve = Math.min(max, wp.reserve + Math.ceil(wp.def.mag * 1.5)); // ~1.5 mags
      gained = true;
    }
    if (gained) { UI.showKillMsg('+AMMO', false); AudioSys.reload(); }
  }
}

function updatePlayer(dt) {
  const w = curW();
  const def = w.def;

  // ---- spawn invulnerability (#18a): count down the 3 s window
  if (player.spawnProtectT > 0) player.spawnProtectT -= dt;

  // ---- crouch smoothing (vaulting forces a low profile; after a vault
  // the player stays low until there is headroom to stand)
  if (player.forceCrouch && _fitsAt(player.pos, player.pos.y, 0.38, 1.75, G.colliders))
    player.forceCrouch = false;
  const lowWant = (player.crouched || player.vault || player.forceCrouch) ? 1 : 0;
  player.crouchAmt += (lowWant - player.crouchAmt) * Math.min(1, dt * (player.vault ? 14 : 10));
  // prone is a third stance below crouch; slightly slower to drop/rise than crouch
  const proneWant = player.prone ? 1 : 0;
  player.proneAmt += (proneWant - player.proneAmt) * Math.min(1, dt * 8);

  // ---- sprint & stamina (sprinting breaks an ADS toggle)
  // hysteresis: exhaustion locks sprint until stamina recovers past 0.25,
  // otherwise the drain/regen pair re-arms the gate every frame and sprint
  // flickers on/off forever at stamina 0
  if (player.stamina <= 0) player.winded = true;
  else if (player.stamina >= 0.25) player.winded = false;
  const wantSprint = UI.actionDown('sprint', keys) && UI.actionDown('moveForward', keys) &&
    !player.adsHeld && !firing && !player.crouched && !player.prone;
  // #18d: sprint can only start/stop on the ground — the state is then frozen
  // through the jump so a sprint-jump stays fast and a walk-jump can't flip
  // into a sprint mid-air (the ×1.42 speed only bakes in at takeoff)
  if (player.onGround) {
    if (wantSprint && (!player.winded || player.perks.has('marathon'))) {
      player.sprinting = true;
      player.adsToggle = false;
      if (!player.perks.has('marathon')) player.stamina = Math.max(0, player.stamina - dt / 4.5);
    } else {
      player.sprinting = false;
      player.stamina = Math.min(1, player.stamina + dt / 3);
    }
  } else {
    // airborne: sprint frozen at its takeoff value; stamina trickles back
    player.stamina = Math.min(1, player.stamina + dt / 3);
  }

  // ---- ADS amount (hold RMB or toggle with X). Reloading lowers the gun
  // out of ADS (COD-style) so the #10b reload roll never fights the sight
  // line; a held RMB re-aims the moment reloadT runs out.
  const adsActive = player.adsHeld || player.adsToggle;
  const adsTarget = (adsActive && !player.sprinting && player.switchT <= 0 && player.reloadT <= 0) ? 1 : 0;
  const rate = dt / def.adsTime;
  player.adsAmt += THREE.MathUtils.clamp(adsTarget - player.adsAmt, -rate, rate);
  const fovBase = UI.settings.fov;
  if (def.variableZoom && player.adsAmt < 0.05) player.zoomLevel = ZOOM_MIN;
  const effZoom = def.variableZoom ? player.zoomLevel : def.zoom;
  G.camera.fov = THREE.MathUtils.lerp(fovBase, fovBase / effZoom, player.adsAmt);
  G.camera.updateProjectionMatrix();

  // ---- movement
  let ix = 0, iz = 0;
  if (UI.actionDown('moveForward', keys)) iz -= 1;
  if (UI.actionDown('moveBack', keys)) iz += 1;
  if (UI.actionDown('moveLeft', keys)) ix -= 1;
  if (UI.actionDown('moveRight', keys)) ix += 1;
  const ilen = Math.hypot(ix, iz);
  let speed = 5.2 * def.speed;
  if (player.perks.has('lightweight')) speed *= 1.08;
  if (player.sprinting) speed *= 1.42;
  if (player.proneAmt > 0.5) speed *= 0.35;
  else if (player.crouchAmt > 0.5) speed *= 0.55;
  else if (player.adsAmt > 0.5) speed *= 0.6;
  if (player.stunT > 0) speed *= 0.4; // stunned: legs barely answer

  // rotate input (x = right, z = back) into world space:
  // forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw)
  let vx = 0, vz = 0;
  if (ilen > 0) {
    const nx = ix / ilen, nz = iz / ilen;
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    const rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
    vx = (rx * nx - fx * nz) * speed;
    vz = (rz * nx - fz * nz) * speed;
  }
  player.speedNow = Math.hypot(vx, vz);

  if (player.vault) {
    // assisted mantle through a window: scripted arc, no wall collision
    updateVault(dt);
  } else {
    // gravity & jump
    player.vel.y -= 13 * dt;
    if (UI.actionDown('jump', keys) && player.onGround && !player.prone) {
      player.vel.y = 5.5;
      player.onGround = false;
    }
    // #18d: horizontal velocity actually applied this frame. On the ground the
    // keys drive it directly (full authority) and we keep a takeoff snapshot
    // fresh every grounded frame — so the moment you leave the ground (jump OR
    // walk off a ledge) that momentum is preserved. Airborne, it carries: zero
    // input coasts (no mid-air stop), input only *steers* the arc at low
    // authority and can never push speed past the takeoff cap.
    let mvx, mvz;
    if (player.onGround) {
      mvx = vx; mvz = vz;
      player.airVX = vx; player.airVZ = vz; player.airSpeedCap = Math.hypot(vx, vz);
    } else {
      if (ilen > 0) {
        const k = Math.min(1, 2.0 * dt); // ~air-steer authority toward the wanted dir
        player.airVX += (vx - player.airVX) * k;
        player.airVZ += (vz - player.airVZ) * k;
        const m = Math.hypot(player.airVX, player.airVZ);
        if (m > player.airSpeedCap) {
          player.airVX = player.airVX / m * player.airSpeedCap;
          player.airVZ = player.airVZ / m * player.airSpeedCap;
        }
      }
      mvx = player.airVX; mvz = player.airVZ;
    }
    player.speedNow = Math.hypot(mvx, mvz);
    const height = THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.75, 1.25, player.crouchAmt), 0.6, player.proneAmt);
    // step assist: on the ground it climbs low ledges; mid-jump it vaults crate tops
    const stepUp = player.onGround ? 0.55 : (player.vel.y > -3 ? 0.6 : 0);
    player.onGround = moveEntity(player.pos, 0.38, height, mvx * dt, player.vel.y * dt, mvz * dt, G.colliders, stepUp);
    if (player.onGround && player.vel.y < 0) {
      if (vmGun && player.vel.y < -3) {
        vmGun.userData.landingSpeed = Math.min(1,(-player.vel.y-3)/6);
        vmGun.userData.landingAge = 0;
      }
      player.vel.y = 0;
    }
    // airborne movement into a window opening starts an assisted vault
    if (!player.onGround) tryStartVault(mvx, mvz);
  }

  // ---- footstep audio
  if (player.onGround && player.speedNow > 0.5 && !player.vault) {
    const stepInterval = player.sprinting ? 0.33 : 0.50;
    player._stepT -= dt;
    if (player._stepT <= 0) {
      player._stepT = stepInterval;
      // Ninja: silent footsteps
      if (!player.perks.has('ninja')) AudioSys.footstep(player.sprinting);
    }
  } else if (!player.onGround) {
    player._stepT = 0; // reset so first step after landing plays immediately
  }

  // ---- health regen
  player.sinceDamage += dt;
  if (player.sinceDamage > 4 && player.hp < 100 && player.hp > 0) {
    player.hp = Math.min(100, player.hp + 42 * dt);
    // healed to full: the engagement's over, so those hits can't assist (#16d)
    if (player.hp >= 100) player.recentDamagers.length = 0;
  }

  // ---- timers
  if (player.switchT > 0) player.switchT -= dt;
  if (player.meleeT > 0) player.meleeT -= dt;
  if (player.throwT > 0) player.throwT -= dt;
  if (player.stunT > 0) player.stunT -= dt;
  if (player.flashT > 0) player.flashT -= dt; // P48
  if (player.cooking !== null && !THROWABLES[player.cookKind].noCookOff) {
    player.cooking -= dt;
    if (player.cooking <= 0) { // cooked too long: it goes off in hand
      const cdef = THROWABLES[player.cookKind];
      player.cooking = null;
      cdef.detonate({ def: cdef, pos: player.pos.clone() });
    }
  }
  if (player.fireCooldown > 0) player.fireCooldown -= dt;
  // Recover half the remaining spread every 90 ms, independent of frame rate.
  player.bloom *= Math.pow(.5, dt / .09);
  if (player.bloom < .00001) player.bloom = 0;
  if (player.reloadT > 0) {
    player.reloadT -= dt;
    if (player.reloadT <= 0) {
      const need = def.mag - w.mag;
      const take = Math.min(need, w.reserve);
      w.mag += take;
      w.reserve -= take;
    }
  }

  // ---- firing
  if (firing && player.sprinting) player.sprinting = false;
  const canFire = player.reloadT <= 0 && player.switchT <= 0 && player.meleeT <= 0.33 &&
    player.cooking === null; // the trigger hand is holding a live grenade
  if (canFire && player.fireCooldown <= 0 && def.throwWeapon) {
    // #16c: a throw weapon lobs on the trigger edge instead of shooting;
    // an empty hand (already thrown, mag 0) just dry-clicks until retrieved
    if (triggerEdge) {
      if (w.mag > 0) { throwTomahawk(w); player.fireCooldown = 0.6; }
      else AudioSys.dry();
    }
  } else if (canFire && player.fireCooldown <= 0) {
    let wants = false;
    if (def.mode === 'auto') wants = firing;
    else if (def.mode === 'burst') {
      if (triggerEdge && player.burstQueue <= 0) player.burstQueue = def.burstCount;
      wants = player.burstQueue > 0;
    } else wants = triggerEdge; // semi / bolt / pump
    if (wants) {
      if (w.mag <= 0) {
        AudioSys.dry();
        startReload();
        firing = false;
      } else {
        firePlayerShot(w);
        if (def.mode === 'burst') {
          player.burstQueue--;
          player.fireCooldown = player.burstQueue > 0 ? 60 / def.rpm : def.burstDelay;
        } else if (def.mode === 'pump') {
          player.fireCooldown = def.pumpTime;
        } else {
          player.fireCooldown = 60 / def.rpm;
        }
        // A crossbow carries one loaded bolt. Start drawing the next arrow
        // from its quiver immediately so every shot is followed by the
        // visible hand-load instead of behaving like a detachable magazine.
        if (def.perShotReload && w.mag <= 0 && w.reserve > 0) startReload();
      }
    }
  }
  triggerEdge = false;

  // auto-reload on empty mag after a beat
  if (w.mag <= 0 && player.reloadT <= 0 && w.reserve > 0 && player.fireCooldown <= 0) startReload();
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
    UI.showHitmarker(anyKill, anyHeadshot);
    if (!anyKill) AudioSys.hit(false);
  } else if (protectedHit) {
    UI.showInvulnerableHit();
  }
  // #18f: a single penetrating shot that drops two or more enemies is a
  // collateral — a cheap flourish over the normal killfeed/streak callouts
  if (penetrates && killCount >= 2) UI.showKillMsg('COLLATERAL!', true);
}

// ============================================================
// Camera & viewmodel per-frame
// ============================================================
let swayT = 0, cookDip = 0;
const _ss = u => u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u); // clamped smoothstep

function updateCameraAndViewmodel(dt) {
  const def = curW().def;
  swayT += dt;

  let yaw = player.yaw, pitch = player.pitch;
  // Fixed and variable high-power scopes sway; holding the sprint/steady bind
  // while ADS suppresses it. ACOG and low-power optics do not sway.
  if (player.adsAmt > 0.8 && def.scopeOverlay && !UI.actionDown('sprint', keys)) {
    yaw += Math.sin(swayT * 1.7) * 0.0025;
    pitch += Math.sin(swayT * 2.3 + 1) * 0.002;
  }
  G.camera.position.set(player.pos.x, player.pos.y + eyeHeight(), player.pos.z);
  G.camera.rotation.set(pitch, yaw, 0);

  // melee: quick-swap to the knife and slash across the screen — pure lerp
  // keyframes off meleeT; the knife hides exactly when canFire's melee gate
  // (meleeT <= 0.33) reopens, so the gun is never hidden while fireable.
  // The whole 0.6 s swing is these same thresholds scaled from the old 0.9 s.
  const melee = player.meleeT > 0.33;
  vmKnife.visible = melee;
  if (melee) {
    const t = player.meleeT;
    if (t > 0.53) poseKnife(KNIFE_POSES.start, KNIFE_POSES.windup, (0.6 - t) / 0.07);
    else if (t > 0.41) {
      const u = (0.53 - t) / 0.12;
      poseKnife(KNIFE_POSES.windup, KNIFE_POSES.end, u * u * (3 - 2 * u));
    } else poseKnife(KNIFE_POSES.end, KNIFE_POSES.exit, (0.41 - t) / 0.08);
  }

  // viewmodel position: hip <-> ads, bob, kick
  if (vmGun) {
    // #16c: the held hatchet vanishes while it's airborne/on the ground
    // (mag 0), leaving the empty throwing hand until it's retrieved
    if (vmGun.userData.axeBody) vmGun.userData.axeBody.visible = curW().mag > 0;
    const target = new THREE.Vector3().lerpVectors(VM_POS.hip, vmGun.userData.adsPos || VM_POS.ads, player.adsAmt);
    // Ease into the carry pose and follow the same cadence as footsteps.
    // Suppress inertia at the sights and clear the barrel immediately on fire.
    const motion = vmGun.userData;
    const moving = player.onGround && !player.vault ? Math.min(1,player.speedNow/3) : 0;
    const blend = 1-Math.exp(-dt*16);
    motion.walk = THREE.MathUtils.lerp(motion.walk || 0,moving,blend);
    motion.run = THREE.MathUtils.lerp(motion.run || 0,player.sprinting ? 1 : 0,blend);
    if (firing || player.reloadT > 0) motion.run = 0;
    const carry = motion.run*(1-player.adsAmt);
    const stride = motion.walk*(1-player.adsAmt);
    bobPhase += dt*Math.PI/THREE.MathUtils.lerp(.50,.33,carry)*motion.walk;
    const swing = Math.sin(bobPhase)*stride;
    const step = Math.cos(2*bobPhase)*stride;
    target.x += swing*(.011+.014*carry);
    target.y += step*(.006+.008*carry);
    target.z += carry*.043;
    // A damped response to downward impact velocity, evaluated in seconds.
    let landing = 0;
    if (motion.landingAge < .46) {
      motion.landingAge += dt;
      const t = motion.landingAge;
      landing = Math.sin(23*t)*Math.exp(-10*t)*motion.landingSpeed*(1-player.adsAmt);
      target.y -= landing*.105;
    }
    vmKick = Math.max(0, vmKick - dt * 7);
    target.z += vmKick * 0.05;
    // Prone hip fire pulls the gun in; the ground clamp below (not a fixed
    // dip) sets its height. The ADS anchor is calibrated so optic reticles
    // sit at camera center, so ADS fades the pull-in out.
    const proneHipAmt = player.proneAmt * (1 - player.adsAmt);
    if (proneHipAmt > 0.001) target.z += proneHipAmt * 0.03;
    // grenade: the gun holds dipped down-right while cooking, and the
    // release plays the same dip as a quick lob swing
    cookDip += ((player.cooking !== null ? 1 : 0) - cookDip) * Math.min(1, dt * 10);
    let dip = cookDip;
    if (player.throwT > 0) {
      const u = 1 - player.throwT / 0.55;
      dip = Math.max(dip, Math.sin(Math.min(1, u * 1.15) * Math.PI));
    }
    if (dip > 0.001) {
      target.x += dip * 0.16;
      target.y -= dip * 0.2;
    }
    // reload (#10b): three lerp phases off the reloadT countdown,
    // normalized to the live reload duration so Sleight of Hand plays
    // the same anim at double speed. Phase 1 the gun rolls magwell-to-
    // camera while the support hand pulls the mag down/out, phase 2 the
    // hand seats the fresh mag, phase 3 racks the charging handle
    // (quick z-jerk toward the camera).
    const isCrossbow = def.model === 'crossbow';
    const isAk = def.key === 'ak47';
    const liveReloadDuration = player.reloadDuration ||
      (def.reload * (player.perks.has('soh') ? 0.5 : 1));
    let rTilt = 0, rOut = 0, rRack = 0, crossbowReloadT = -1;
    if (player.reloadT > 0) {
      const t = 1 - player.reloadT / liveReloadDuration;
      if (isCrossbow) {
        crossbowReloadT = THREE.MathUtils.clamp(t, 0, 1);
      } else {
        rTilt = _ss(t / 0.22) - _ss((t - 0.55) / 0.24);   // roll out, hold, roll back
        rOut = _ss(t / 0.3) - _ss((t - 0.38) / 0.3);      // mag out 0→0.3, back in by 0.68
        // The AK does not lock open on empty. Its handle is worked only after
        // an empty-mag change; a tactical reload leaves the live chamber alone.
        if (!isAk || player.reloadWasEmpty) {
          // Pistols release their own slide instead of moving the whole gun.
          if (!vmGun.userData.slide)
            rRack = _ss((t - 0.8) / 0.09) - _ss((t - 0.9) / 0.09);
        }
      }
    }
    // pump/bolt cycle (#10c): for pump/bolt weapons fireCooldown IS the
    // cycle window (pumpTime / 60÷rpm), so the anim normalizes against it
    // like reload does against reloadT. Pump: the tagged sleeve slides
    // back then forward with the support hand riding it. Bolt: the
    // trigger hand leaves the grip, works the handle back/forward while
    // the gun rolls its right side up into view, then returns. Reload
    // owns the arms when both would run (R during a cycle); the switchT
    // gate keeps a residual fireCooldown from the PREVIOUS gun (it's
    // per-player) from playing a cycle tail on a freshly switched one.
    let pOut = 0, bReach = 0;
    const boltMode = def.mode === 'bolt' && !isCrossbow; // the crossbow re-cocks its own way (below)
    if (player.reloadT <= 0 && player.switchT <= 0 && player.fireCooldown > 0 &&
        (def.mode === 'pump' || boltMode)) {
      const ct = 1 - player.fireCooldown / (boltMode ? 60 / def.rpm : def.pumpTime);
      if (boltMode) {
        bReach = _ss((ct - 0.06) / 0.16) - _ss((ct - 0.76) / 0.18); // hand to the bolt, home at the end
        pOut = _ss((ct - 0.28) / 0.16) - _ss((ct - 0.5) / 0.16);    // bolt back 0.28–0.44, forward 0.5–0.66
      } else {
        pOut = _ss((ct - 0.18) / 0.24) - _ss((ct - 0.58) / 0.3);    // back 0.18–0.42, forward 0.58–0.88
      }
    }
    target.x -= rTilt * 0.035;
    target.y -= rTilt * 0.05 + bReach * 0.02;
    target.z += rRack * 0.05;
    const mag = vmGun.userData.magPart, pull = vmGun.userData.magPull;
    if (mag) {
      mag.position.set(pull.x * rOut, pull.y * rOut, pull.z * rOut);
      mag.rotation.x = pull.rx * rOut;
      mag.rotation.z = (pull.rz || 0) * rOut;
    }
    const mechanism = vmGun.userData;
    if (mechanism.spent && pOut > .55) {
      FX.casings.eject(vmGun,def);
      mechanism.spent = false;
    }
    if (mechanism.slide) {
      // Slide and iron sights recoil together. On empty, hold open until
      // the fresh magazine seats. The barrel and frame stay in the grip.
      const age = mechanism.slideAge;
      const cycle = Math.min(.095, 60/def.rpm);
      const progress = (age + Math.min(dt*.5,cycle*.28))/cycle;
      const open = _ss(progress/.28);
      const closed = curW().mag > 0 ? _ss((progress-.28)/.72)
        : player.reloadT > 0 ? _ss((.28-player.reloadT/liveReloadDuration)/.1) : 0;
      mechanism.slide.position.z = .043*open*(1-closed);
      mechanism.slideAge += dt;
    }
    const cyc = vmGun.userData.pumpPart;
    if (cyc) cyc.position.z = isAk ? rRack * 0.09 : pOut * (boltMode ? 0.06 : 0.075);
    // crossbow reload: after each shot the string snaps forward (released), then
    // re-cocks (draws back) while a fresh bolt slides onto the rail and seats.
    // The crossbow's per-shot reload timer drives the complete sequence.
    if (isCrossbow) {
      let ct; // 0 = just fired (string forward, no bolt) → 1 = ready (cocked + loaded)
      if (player.reloadT > 0) ct = 1 - player.reloadT / liveReloadDuration;
      else if (!def.perShotReload && player.fireCooldown > 0 && player.switchT <= 0) ct = 1 - player.fireCooldown / (60 / def.rpm);
      else ct = 1; // idle & ready
      ct = THREE.MathUtils.clamp(ct, 0, 1);
      const bstr = vmGun.userData.bowString;
      if (bstr) bstr.position.z = THREE.MathUtils.lerp(-0.26, 0, _ss(ct / 0.55)); // forward(released) → back(cocked)
      const arrow = vmGun.userData.arrow;
      if (arrow) {
        if (crossbowReloadT >= 0) {
          // The bolt appears beside the hand after it reaches the quiver,
          // then follows the hand up and forward until it seats on the rail.
          const seat = _ss((crossbowReloadT - 0.32) / 0.5);
          arrow.position.set(
            THREE.MathUtils.lerp(-0.18, 0, seat),
            THREE.MathUtils.lerp(-0.25, 0, seat),
            THREE.MathUtils.lerp(0.35, 0, seat));
          arrow.visible = crossbowReloadT > 0.28;
        } else {
          arrow.position.set(0, 0, THREE.MathUtils.lerp(0.13, 0, _ss((ct - 0.5) / 0.4)));
          arrow.visible = ct > 0.44 && curW().mag > 0;
        }
      }
    }
    const armS = vmGun.userData.armSupport;
    if (armS && armS.userData.rest) {
      const rest = armS.userData.rest;
      if (isCrossbow && crossbowReloadT >= 0) {
        // Reach down-left to the quiver, carry the arrow alongside the hand
        // to the flight rail, then release it and return to the fore-rail.
        const grab = _ss(crossbowReloadT / 0.24);
        const carry = _ss((crossbowReloadT - 0.32) / 0.5);
        const release = _ss((crossbowReloadT - 0.82) / 0.16);
        const qx = THREE.MathUtils.lerp(0, -0.18, grab);
        const qy = THREE.MathUtils.lerp(0, -0.22, grab);
        const qz = THREE.MathUtils.lerp(0, 0.18, grab);
        const sx = THREE.MathUtils.lerp(qx, -0.06, carry);
        const sy = THREE.MathUtils.lerp(qy, 0.1, carry);
        const sz = THREE.MathUtils.lerp(qz, -0.06, carry);
        armS.position.set(
          rest.x + THREE.MathUtils.lerp(sx, 0, release),
          rest.y + THREE.MathUtils.lerp(sy, 0, release),
          rest.z + THREE.MathUtils.lerp(sz, 0, release));
      } else {
        armS.position.set(
          rest.x + pull.x * rOut + (isAk ? rRack * 0.1 : 0),
          rest.y + pull.y * rOut + rRack * (isAk ? 0.11 : 0.05),
          // rack slides the support hand back to the receiver (~z −0.06);
          // hands already at/behind it (pistols) stay put
          rest.z + pull.z * rOut + rRack * Math.max(0, -0.06 - rest.z) +
            (boltMode ? 0 : pOut * 0.075));
      }
    }
    const armT = vmGun.userData.armTrigger;
    if (armT && armT.userData.rest) {
      const rt = armT.userData.rest;
      // bolt work: fist up/right to the handle, ride the pull, back home
      armT.position.set(
        rt.x + bReach * 0.07,
        rt.y + bReach * 0.115,
        rt.z + bReach * 0.04 + (boltMode ? pOut * 0.06 : 0));
    }
    // while the knife is out the gun hides lowered, so the return lerp
    // reads as re-raising it (past the clamp — hiding in the ground is fine)
    if (melee) target.y -= 0.3;
    vmGun.position.lerp(target, Math.min(1, dt * 16));
    // pump yank tips the muzzle up a touch (bolt pOut skips it — the
    // gun holds still while only the hand works the handle)
    vmGun.rotation.x = vmKick * 0.09 - carry*.42 - landing*.135 + step*.009 - dip * 0.25 + rTilt * 0.12 - rRack * 0.08 + (boltMode ? 0 : pOut * 0.05);
    vmGun.rotation.y = carry*.46 + swing*.012;
    // roll is negative (top-to-the-right) so the magwell swings toward
    // the camera instead of hiding behind the receiver; bolt work rolls
    // positive so the right-side handle comes up into view
    vmGun.rotation.z = carry*.24 + swing*.028 + dip * 0.5 - rTilt * 0.42 + bReach * 0.18 + (isAk ? rRack * 0.18 : 0);
    // The logical weapon switches immediately. Release its predecessor as
    // soon as it drops out of sight, then settle the new grip before firing.
    if (holstering) {
      const { model, position, rotation } = holstering;
      const down = _ss((.4-player.switchT)/.16);
      model.visible = !melee;
      model.position.copy(position);
      model.position.y -= down*.43;
      model.rotation.copy(rotation);
      model.rotation.x -= down*.84;
      model.rotation.z -= down*.28;
      if (down >= 1) {
        disposeWeapon(model);
        holstering = null;
      }
    }
    const draw = _ss(player.switchT/.24);
    if (draw && !melee) vmGun.position.y = target.y - draw*.4;
    vmGun.rotation.x -= draw*.74;
    vmGun.rotation.z += draw*.31;
    // Prone ground recognition: with the low prone eye (0.35), the camera
    // pitch tilts the weapon muzzle-first into the deck and it sinks through
    // the surface the player lies on. Pose the gun first, then measure its
    // lowest solid corner in world space and lift it back onto that surface so
    // it rests on the ground instead of merging with it. Skipped for the knife
    // hide (gun deliberately buried) and faded out with ADS so the calibrated
    // reticle anchor always wins. Standing/crouch eye heights never bind.
    const solidBox = vmGun.userData.vmSolidBox;
    if (solidBox && !melee && player.adsAmt < 0.999) {
      G.camera.updateMatrixWorld(true);
      let lowY = Infinity;
      for (let xi = 0; xi < 2; xi++)
        for (let yi = 0; yi < 2; yi++)
          for (let zi = 0; zi < 2; zi++) {
            _vmCorner.set(xi ? solidBox.max.x : solidBox.min.x,
                          yi ? solidBox.max.y : solidBox.min.y,
                          zi ? solidBox.max.z : solidBox.min.z)
              .applyMatrix4(vmGun.matrixWorld);
            if (_vmCorner.y < lowY) lowY = _vmCorner.y;
          }
      const restY = player.pos.y + 0.02;
      if (lowY < restY) {
        // convert the world-space deficit into a local-Y lift (the camera
        // pitch shrinks how much local Y maps to world Y); clamp the divisor
        // so a near-straight-down look can't blow the lift up
        const cp = Math.max(0.4, Math.cos(player.pitch));
        vmGun.position.y += ((restY - lowY) / cp) * (1 - player.adsAmt);
      }
    }
    // laser (#19c): each frame land the dot on the crosshair's world point
    // and converge the beam onto it from the offset emitter. Hidden at ADS
    // (COD-style) so it never clutters the sight, and while sprinting (the
    // gun swings off-axis, so the beam would shoot off-screen); one ray/
    // frame, pooled meshes, no allocations here.
    const laser = vmGun.userData.laser;
    if (laser) {
      const show = player.adsAmt < 0.5 && !player.sprinting && player.switchT <= 0;
      laser.beam.visible = laser.dot.visible = show;
      if (show) {
        vmGun.updateWorldMatrix(true, false);
        // aim along the CROSSHAIR, not the barrel: same origin/direction the
        // fire path uses (camera center, no spread), so the dot lands exactly
        // on the reticle's world point. The beam then converges to that point
        // from the offset emitter — like a real zeroed laser.
        _laserOrigin.copy(G.camera.position);
        G.camera.getWorldDirection(_laserDir);
        const hit = rayWorld(_laserOrigin, _laserDir, laser.maxLen, G.colliders);
        if (hit) _laserPt.copy(hit.point);
        else _laserPt.copy(_laserOrigin).addScaledVector(_laserDir, laser.maxLen);
        laser.dot.visible = !!hit; // no dot when the ray reaches open sky
        // world hit point → gun-local (beam + dot are children of the gun),
        // so the dot stays pinned to the crosshair even as the gun bobs/sways
        vmGun.worldToLocal(_laserPt);
        laser.dot.position.copy(_laserPt);
        // beam spans emitter → dot: sit at the midpoint, length = separation,
        // Y axis rotated to point from the emitter at the dot
        _laserMid.addVectors(laser.emit, _laserPt).multiplyScalar(0.5);
        laser.beam.position.copy(_laserMid);
        _laserSeg.subVectors(_laserPt, laser.emit);
        const len = _laserSeg.length();
        laser.beam.scale.set(1, len, 1);
        if (len > 1e-5) laser.beam.quaternion.setFromUnitVectors(_laserUpY, _laserSeg.divideScalar(len));
      }
    }
    // hide gun when fully scoped
    const scoped = player.adsAmt > 0.85 && def.scopeOverlay;
    vmGun.visible = !scoped && !melee && !holstering;
    document.getElementById('scopeOverlay').classList.toggle('hidden', !scoped);
  }
  // Advance in match time. A delayed browser timer could extinguish a
  // subsequent shot or the flash on a newly equipped weapon.
  const shot = vmGun?.userData;
  if (shot?.flashTime > 0) {
    vmGun.updateMatrix();
    muzzleLight.position.copy(shot.muzzleLocal).applyMatrix4(vmGun.matrix);
    muzzleLight.intensity = (def.suppressed ? .32 : 1.4)*shot.flashTime/.045;
    shot.flashTime = Math.max(0,shot.flashTime-dt);
  } else {
    if (shot?.flash) shot.flash.visible = false;
    muzzleLight.intensity = 0;
  }
}

// enemy name under crosshair
let nameT = 0;
function updateTargetName(dt) {
  nameT -= dt;
  if (nameT > 0) return;
  nameT = 0.1;
  const el = document.getElementById('targetName');
  const dir = G.camera.getWorldDirection(_shotDir);
  const origin = G.camera.position;
  const wall = rayWorld(origin, dir, 90, G.colliders);
  const maxT = wall ? wall.dist : 90;
  let found = null;
  for (const b of G.bots) {
    if (!b.alive || b.team === player.team) continue;
    _bodyBox.min.set(b.pos.x - 0.45, b.pos.y, b.pos.z - 0.45);
    _bodyBox.max.set(b.pos.x + 0.45, b.pos.y + 1.85, b.pos.z + 0.45);
    _ray.origin.copy(origin); _ray.direction.copy(dir);
    const h = _ray.intersectBox(_bodyBox, _hitVec);
    if (h && h.distanceTo(origin) < maxT) {
      _victimAt.set(b.pos.x, b.pos.y + 1.2, b.pos.z);
      if (smokeBlocked(origin, _victimAt)) continue; // can't ID through smoke
      found = b; break;
    }
  }
  if (found) {
    el.textContent = found.name;
    el.classList.remove('hidden');
  } else el.classList.add('hidden');
}

// ============================================================
// Main loop
// ============================================================
let lastT = performance.now();
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  let dt = Math.min(0.033, (now - lastT) / 1000);
  lastT = now;

  const live = G.state === 'playing' || G.state === 'dead' || G.state === 'killcam';
  if (live) {
    G.time += dt;
    G.timeLeft -= dt;
    if (G.timeLeft <= 0) { G.timeLeft = 0; endMatch(); }

    // Freeze the world during the killcam — the replay is a fixed window that
    // ended at the fatal shot; live bots must not move on past it (they're
    // hidden by startKillCam, but freezing also stops respawns re-showing them).
    if (G.state !== 'killcam') for (const b of G.bots) b.update(dt);

    if (G.state === 'playing' && player.alive) {
      updatePlayer(dt);
      updateScavenger(); // #6: resupply reserve off corpses
      updateTargetName(dt);
    }
    if (G.state === 'playing') recordReplayFrames(dt);
    if (G.state === 'dead') {
      player.respawnT -= dt;
      UI.setRespawnCountdown(player.respawnT);
    }
    if (G.state === 'killcam') updateKillCam(dt);

    fxUpdate(dt);
    updateCrossbowBolts(dt);
    updateThrowables(dt);
    UI.updateFragDanger(fragDangerInfo());
    UI.updateCarePackageLocator(carePackageLocatorInfo());
    updateGrenadePreview();
    updateTomahawks(dt); // #16c
    updateSmokeClouds(dt);
    updateCarePackages(dt);
    updateNapalm(dt);
    updateNuke(dt);

    // HUD
    if (player.alive) {
      UI.updateHud(player, curW().def, curW());
      UI.updateScores(G.mode, G.scores, G.timeLeft, G.combatants);
      const spreadPx = Math.tan(currentSpread() + 0.004) /
        Math.tan(THREE.MathUtils.degToRad(G.camera.fov / 2)) * (window.innerHeight / 2);
      UI.crosshairSpread(6 + spreadPx, player.adsAmt < 0.5 && !player.sprinting);
      UI.updateReload(player, curW());
      UI.setProtected(player.spawnProtectT > 0);
      if (isGunGameMode()) {
        const tier = player.tier || 0, up = GUN_LADDER[tier + 1];
        UI.updateNextStreak(up ? 'NEXT: ' + WEAPONS[up].name : 'FINAL WEAPON', tier + 1, GUN_LADDER.length);
      } else {
        const next = nextKillstreak();
        UI.updateNextStreak(next && next.name, player._streakKills, next && effKills(next));
      }
    }
    drawMinimap();
    // stun whiteout: snaps to full, fades out over the stun's duration
    // (UI gates the DOM write, so this only costs while stunned)
    UI.stunOverlay(player.alive && player.stunT > 0
      ? Math.min(1, 1.3 * player.stunT / player.stunMax) : 0);
    // P48: flash whiteout — the #flashWhite overlay + opacity shaping is
    // the UI lane's half. Contract: UI.updateFlash(flashT, flashMaxT)
    // every frame (raw seconds; 0 when unflashed/dead so it self-clears);
    // suggested shape: opaque white while flashT/flashMaxT > 0.4 (the
    // ~60% hold), then fade to 0. Guarded so mechanics ship first.
    UI.updateFlash && UI.updateFlash(player.alive ? Math.max(0, player.flashT) : 0, player.flashMaxT);
  } else if (G.state === 'nukecine') {
    // nuke cinematic: the world freezes, the camera belongs to the show
    fxUpdate(dt);
    updateNukeCine(dt);
  }

  if (G.scene) {
    if ((player.alive || G.state === 'dead') && G.state !== 'nukecine')
      updateCameraAndViewmodel(live ? dt : 0);
    G.map?.updateContacts?.(G.bots,_killCamVictim);
    G.map?.updateSky?.(G.time);
    G.map?.updateSigns?.(G.timeLeft, G.combatants);
    G.map?.updateSmoke?.(G.time);
    G.renderer.render(G.scene, G.camera);
  }
}

// ============================================================
// Public API for the UI layer
// ============================================================
window.MAIN = {
  startMatch, deploy, quitMatch, returnToMapSelect, rematch,
  matchInfo: () => ({
    mapId: G.mapId, mode: G.mode, modeId: G.modeId,
    ladder: isGunGameMode() ? GUN_LADDER.map(key => WEAPONS[key].name) : null,
    tier: player.tier || 0,
    kills: player.kills, deaths: player.deaths, streak: player._streakKills || 0,
    score: document.getElementById('scoreTF').textContent + ' – ' + document.getElementById('scoreSP').textContent,
  }),
  isPaused: () => G.state === 'paused',
  inMatch: () => G.state !== 'menu',
  canReturnToMapSelect: () => G.state === 'spawn' && !G.matchStarted,
  resume() {
    if (G.state !== 'paused') return;
    G.state = 'playing';
    UI.show('hud');
    lockPointer();
  },
  applyFov() {
    G.camera.fov = UI.settings.fov;
    G.camera.updateProjectionMatrix();
  },
};

window.DEBUG = { G, player, startMatch, deploy, cine: () => _cine,
  startNukeCinematic, buildNukePlane, nukePlaneFactionForResult,
  nukeT: v => v === undefined ? _nukeT : (_nukeT = v),
  killCam: () => _killCam,
  carePackages: () => _carePackages, chooseCarePackageReward,
  throwables: () => _throwables, throwEquipment, startCooking, releaseThrow,
  grenadePreview: () => _grenadePreview,
  spawnBotThrowable, // #16b
  tomahawks: () => _tomahawks, axePickups: () => _axePickups, throwTomahawk, // #16c
  updateTomahawks, switchWeapon, curW,
  crossbowBolts: () => _crossbowBolts, updateCrossbowBolts,
  smokeClouds: () => _smokeClouds, smokeBlocked };

UI.init();
UI.show('menu');
loop();
