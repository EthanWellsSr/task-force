// ============================================================
// Main engine: renderer, player controller, gunplay, physics,
// effects, HUD, match flow, game loop.
// ============================================================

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
  firstBloodKiller: null, // first enemy kill of the match; reset in match setup
  hostilePings: [], // #13: enemies who cooked a teammate — last-known-position blips
  scoreMilestones: {}, // #14: per-team pressure milestones announced this match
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

// #32: one state constructor for every re-arm path — Gun Game tiers and test
// fixtures rebuild through here too, so it must be able to carry the bottomless
// flag (Daring David) instead of silently dropping it. opts.def swaps in an
// attachment-resolved def; opts.bottomless threads the unlimited-ammo flag.
function weaponStateForKey(key, opts = {}) {
  const w = opts.def || WEAPONS[key];
  return { def: w, mag: w.mag, reserve: w.reserve, bottomless: !!opts.bottomless };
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
  c._tierBanner = null; // #30: drop any banner queued by a previous match
  G.scores[c.team] = 1;
  if (!c.isPlayer) setBotGunGameWeapon(c);
}

function advanceGunGame(killer, victim, weaponName) {
  // P45: the throwing knife demotes too — all three are humiliation kills
  if (weaponName === 'KNIFE' || weaponName === 'TOMAHAWK' || weaponName === 'THROWING KNIFE') {
    const had = victim.tier || 0;
    victim.tier = Math.max(0, had - 1);
    victim._gunGameComplete = false;
    G.scores[victim.team] = Math.min((victim.tier || 0) + 1, GUN_LADDER.length);
    if (!victim.isPlayer) setBotGunGameWeapon(victim);
    else if (had > 0) {
      // #30: a demoted player isn't rearmed until deploy — queue the banner so
      // it pops at the moment the gun actually changes back.
      victim._tierBanner = { name: WEAPONS[GUN_LADDER[victim.tier]].name, kind: 'down' };
    }
  }
  if ((killer.tier || 0) >= GUN_LADDER.length - 1) {
    killer._gunGameComplete = true;
    G.scores[killer.team] = GUN_LADDER.length;
    if (killer.isPlayer) UI.showTierBanner(WEAPONS[GUN_LADDER[GUN_LADDER.length - 1]].name, 'done');
    return;
  }
  killer.tier = (killer.tier || 0) + 1;
  G.scores[killer.team] = Math.min(killer.tier + 1, GUN_LADDER.length);
  if (killer.isPlayer) {
    setPlayerGunGameWeapon();
    // #30: name the freshly armed tier — amber upgrade callout
    UI.showTierBanner(WEAPONS[GUN_LADDER[killer.tier]].name, 'up');
  } else setBotGunGameWeapon(killer);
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
  checkScoreMilestones();
}

// #14 score pressure milestones — team play only. Once per team per match:
// crossing half the score limit, then closing within 10 of it (the same goal
// the HUD bar fills against). A team that jumps both tiers in one stroke gets
// the closer call alone; startMatch re-arms the whole ledger.
function checkScoreMilestones() {
  const mode = G.mode || MODES.tdm;
  if (mode.structure !== 'teams') return;
  const goal = UI.settings.scoreLimit;
  if (!goal) return;
  for (const team of mode.teams) {
    const score = G.scores[team] || 0;
    const tier = score >= goal - 10 ? 2 : score >= goal / 2 ? 1 : 0;
    if (tier <= (G.scoreMilestones[team] || 0)) continue;
    G.scoreMilestones[team] = tier;
    const label = (mode.teamLabels && mode.teamLabels[team]) || String(team).toUpperCase();
    const text = tier === 2 ? label + ' — WITHIN 10 OF THE LIMIT' : label + ' — AT THE HALF MARK';
    UI.showStreakBanner(text);
    UI.rewardFeed(text);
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
  recoilPunch: 0, // #40: per-shot camera-only rotational kick, decays to zero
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
  // #49: per-match seen set for weapon-track unlock notices — one feed line
  // per row even though the saved XP baseline never moves mid-match
  _unlockNoticed: new Set(),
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
// Fetching program info logs forces a synchronous driver wait on every link.
// On software-GL boxes that alone costs ~1 s of startup stalls; shaders in
// this build are trusted, so a broken one would fail silently rather than
// block the match on a log read it can't act on anyway.
G.renderer.debug.checkShaderErrors = false;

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
  // #54: UAV uptime chip rides this same frame — hidden once the window
  // lapses, swallowed while jammed, and a jam ending mid-UAV hands the
  // window its remainder because uavUntil was never cleared.
  UI.setUavChip(jammed ? 0 : Math.max(0, Math.ceil(G.uavUntil - G.time)));
  // #56: while your comms are jammed the tag counts the window down instead of
  // reading like a fresh deploy; null the moment it lapses resets the strip.
  UI.setJamCountdown(jammed ? G.jamUntil - G.time : null);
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
  // #52: while Scavenger is equipped its resupply targets are legible — an
  // unlooted corpse reads as a small amber dot (looted ones stay dark)
  const scav = player.perks.has('scavenger');
  const half = Math.max(G.map.bounds.x, G.map.bounds.z) + 1;
  const toMap = (x, z) => [(x + half) * mmScale, (z + half) * mmScale];
  mmCtx.clearRect(0, 0, 150, 150);
  mmCtx.drawImage(mmBg, 0, 0);
  for (const b of G.bots) {
    if (!b.alive) {
      if (scav && !b._looted) {
        const [x, y] = toMap(b.pos.x, b.pos.z);
        mmCtx.fillStyle = '#ffb03a';
        mmCtx.beginPath(); mmCtx.arc(x, y, 2, 0, 7); mmCtx.fill();
      }
      continue;
    }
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
  // #13 known-hostile blips: enemies who cooked a teammate keep a red X at
  // their last known spot for the rest of the match (startMatch clears them)
  for (const p of G.hostilePings) {
    const [x, y] = toMap(p.x, p.z);
    mmCtx.strokeStyle = '#ff4436'; mmCtx.lineWidth = 2;
    mmCtx.beginPath();
    mmCtx.moveTo(x - 3, y - 3); mmCtx.lineTo(x + 3, y + 3);
    mmCtx.moveTo(x + 3, y - 3); mmCtx.lineTo(x - 3, y + 3);
    mmCtx.stroke();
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
  // match stats — one shot count per trigger pull (player, bots, crossbow;
  // throwables never route through here, so accuracy stays honest)
  ent.shotsFired = (ent.shotsFired || 0) + 1;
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


function curW() { return player.weapons[player.cur]; }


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
    UI.clearCritical(); // #24: no heartbeat over the pause menu — resume re-arms it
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
  // #37: a mid-match swap earns one amber highlight on the name + ammo block.
  // The opening draw and gun-game rotations never route through here, so they
  // stay quiet by construction.
  UI.weaponSwapTell();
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
    !player.adsHeld && !Gamepad.ads && !firing && !player.crouched && !player.prone;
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
  const adsActive = player.adsHeld || player.adsToggle || Gamepad.ads; // gamepad: LT holds ADS
  const adsTarget = (adsActive && !player.sprinting && player.switchT <= 0 && player.reloadT <= 0) ? 1 : 0;
  const rate = dt / def.adsTime;
  player.adsAmt += THREE.MathUtils.clamp(adsTarget - player.adsAmt, -rate, rate);
  const fovBase = UI.settings.fov;
  if (def.variableZoom && player.adsAmt < 0.05) player.zoomLevel = ZOOM_MIN;
  const effZoom = def.variableZoom ? player.zoomLevel : def.zoom;
  G.camera.fov = THREE.MathUtils.lerp(fovBase, fovBase / effZoom, player.adsAmt);
  G.camera.updateProjectionMatrix();

  // ---- gamepad look (additive): the right stick turns like the mouse
  // would — same sensitivity curve, adsSens blend and stun penalty, applied
  // per frame because pads emit no movement events.
  if (Gamepad.active && (Gamepad.lookX !== 0 || Gamepad.lookY !== 0)) {
    const fovScale = G.camera.fov / UI.settings.fov;
    let s = 4.5 * UI.settings.sens * dt * fovScale; // ~4.5 rad/s at full stick
    s *= 1 + (UI.settings.adsSens - 1) * player.adsAmt;
    if (player.stunT > 0) s *= 0.15; // stunned: look speed heavily slowed
    player.yaw -= Gamepad.lookX * s;
    player.pitch = THREE.MathUtils.clamp(player.pitch - Gamepad.lookY * s, -1.53, 1.53);
  }

  // ---- gamepad reload (additive): X button edge mirrors pressing R
  if (Gamepad.reloadPressed) startReload();

  // ---- movement
  let ix = 0, iz = 0;
  if (UI.actionDown('moveForward', keys)) iz -= 1;
  if (UI.actionDown('moveBack', keys)) iz += 1;
  if (UI.actionDown('moveLeft', keys)) ix -= 1;
  if (UI.actionDown('moveRight', keys)) ix += 1;
  // ---- gamepad movement (additive): the left stick merges into WASD
  // without touching key state, and its deflection scales speed so a half
  // tilt walks instead of sprinting. Keyboard-only input is unaffected.
  let padScale = 1;
  if (Gamepad.active) {
    const mag = Math.hypot(Gamepad.moveX, Gamepad.moveY);
    if (mag > 0) {
      ix += Gamepad.moveX;
      iz += Gamepad.moveY; // stick up is negative Y = forward, matching WASD
      padScale = Math.min(1, mag);
    }
  }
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
  if (padScale < 1) { vx *= padScale; vz *= padScale; } // analog throttle
  player.speedNow = Math.hypot(vx, vz);

  if (player.vault) {
    // assisted mantle through a window: scripted arc, no wall collision
    updateVault(dt);
  } else {
    // gravity & jump
    player.vel.y -= 13 * dt;
    if ((UI.actionDown('jump', keys) || Gamepad.jump) && player.onGround && !player.prone) {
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
      // #36: the fresh magazine just seated — one soft confirmation tick on the
      // round counter. Swaps and weapon changes zero reloadT directly instead of
      // letting it run down, so they never land here and stay quiet.
      UI.reloadDoneTick();
    }
  }

  // ---- firing
  // gamepad adds a second trigger without touching the mouse one: RT held
  // sustains auto/burst fire; its per-frame edge starts semi/pump shots,
  // burst queues, and lobbed throws.
  const padFireHeld = Gamepad.fireHeld, padFirePressed = Gamepad.firePressed;
  if ((firing || padFireHeld) && player.sprinting) player.sprinting = false;
  const canFire = player.reloadT <= 0 && player.switchT <= 0 && player.meleeT <= 0.33 &&
    player.cooking === null; // the trigger hand is holding a live grenade
  if (canFire && player.fireCooldown <= 0 && def.throwWeapon) {
    // #16c: a throw weapon lobs on the trigger edge instead of shooting;
    // an empty hand (already thrown, mag 0) just dry-clicks until retrieved
    if (triggerEdge || padFirePressed) {
      if (w.mag > 0) { throwTomahawk(w); player.fireCooldown = 0.6; }
      else AudioSys.dry();
    }
  } else if (canFire && player.fireCooldown <= 0) {
    let wants = false;
    if (def.mode === 'auto') wants = firing || padFireHeld;
    else if (def.mode === 'burst') {
      if ((triggerEdge || padFirePressed) && player.burstQueue <= 0) player.burstQueue = def.burstCount;
      wants = player.burstQueue > 0;
    } else wants = triggerEdge || padFirePressed; // semi / bolt / pump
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


// ============================================================
// Camera & viewmodel per-frame
// ============================================================
let swayT = 0, cookDip = 0;
const _ss = u => u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u); // clamped smoothstep

// #29: explosion shake state. Blast paths (throwables.js) write a distance-
// scaled kick here; the camera code below decays it over ~300 ms. Reduced
// motion drops the shake entirely at the source.
const _shake = { t: 0, amp: 0 };
function addExplosionShake(dist) {
  if (UI.settings.reducedMotion || dist >= 16) return; // out past the kick radius
  const f = Math.pow(1 - dist / 16, 1.4); // strongest point-blank, fades with range
  _shake.amp = Math.max(f, _shake.amp * (_shake.t / 0.3)); // keep a stronger live shake
  _shake.t = 0.3;
}

function updateCameraAndViewmodel(dt) {
  const def = curW().def;
  swayT += dt;

  let yaw = player.yaw, pitch = player.pitch;
  // #40: the per-shot punch rides the camera only — it decays back to exactly
  // the look baseline (~120 ms), so full-auto feels weighty without ever moving
  // the point of aim like the recoil climb does. Distinct from the _shake below.
  if (player.recoilPunch > 0) {
    player.recoilPunch *= Math.pow(.5, dt / .04);
    if (player.recoilPunch < .0001) player.recoilPunch = 0; // land exactly on baseline
  }
  // Fixed and variable high-power scopes sway; holding the sprint/steady bind
  // while ADS suppresses it. ACOG and low-power optics do not sway.
  if (player.adsAmt > 0.8 && def.scopeOverlay && !UI.actionDown('sprint', keys)) {
    yaw += Math.sin(swayT * 1.7) * 0.0025;
    pitch += Math.sin(swayT * 2.3 + 1) * 0.002;
  }
  G.camera.position.set(player.pos.x, player.pos.y + eyeHeight(), player.pos.z);
  G.camera.rotation.set(pitch + player.recoilPunch, yaw, 0);

  // #29: explosion shake — decaying rotational kick, phases off G.time so the
  // wobble reads as impact rather than a slow drift
  if (_shake.t > 0) {
    _shake.t = Math.max(0, _shake.t - dt);
    const k = _shake.amp * (_shake.t / 0.3); // linear decay from the impact moment
    G.camera.rotation.y += Math.sin(G.time * 97) * 0.055 * k;
    G.camera.rotation.x += Math.sin(G.time * 61 + 2.1) * 0.045 * k;
    G.camera.rotation.z += Math.sin(G.time * 131 + 4.2) * 0.07 * k;
  }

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
      if (bstr) bstr.position.z = THREE.MathUtils.lerp(-0.37, 0, _ss(ct / 0.55)); // forward(released at the riser) → back(cocked at the latch)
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

// #44: count hostiles inside ~25 m with clear line of sight from the eye.
// Two or more visible enemies tighten the crosshair glow and pin an xN chip
// (UI.threatCount); fewer than two reads as quiet, including zero.
const _threatEye = new THREE.Vector3();
function updateCrossThreat() {
  _threatEye.set(player.pos.x, player.pos.y + eyeHeight(), player.pos.z);
  let n = 0;
  for (const b of G.bots) {
    if (!b.alive || b.team === player.team) continue;
    _victimAt.set(b.pos.x, b.pos.y + 1.2, b.pos.z);
    if (_threatEye.distanceToSquared(_victimAt) > 625) continue; // ~25 m sphere
    if (!losClear(_threatEye, _victimAt, G.colliders)) continue;
    n++;
  }
  UI.threatCount(n);
}

function updateTargetName(dt) {
  nameT -= dt;
  if (nameT > 0) return;
  nameT = 0.1;
  const el = document.getElementById('targetName');
  // #35: slim amber shield tag while the targeted bot's spawn invuln is up —
  // it ends when they fire or after the 3 s lapse, so both vanish paths are
  // driven straight off spawnProtectT.
  const shield = document.getElementById('targetShield');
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
    const prot = found.spawnProtectT > 0;
    shield.classList.toggle('hidden', !prot);
    if (prot) shield.textContent = Math.ceil(found.spawnProtectT);
  } else {
    el.classList.add('hidden');
    shield.classList.add('hidden');
  }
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

  // One gamepad poll per frame, independent of match state: edges are then
  // single-frame by construction and never leak across menus or deaths.
  Gamepad.update();

  const live = G.state === 'playing' || G.state === 'dead' || G.state === 'killcam';
  if (live) {
    G.time += dt;
    G.timeLeft -= dt;
    endgameAlarm(); // final-minute sting: once per match as the clock crosses 60 s
    if (G.timeLeft <= 0) { G.timeLeft = 0; endMatch(); }

    // Freeze the world during the killcam — the replay is a fixed window that
    // ended at the fatal shot; live bots must not move on past it (they're
    // hidden by startKillCam, but freezing also stops respawns re-showing them).
    if (G.state !== 'killcam') for (const b of G.bots) b.update(dt);

    if (G.state === 'playing' && player.alive) {
      updatePlayer(dt);
      updateScavenger(); // #6: resupply reserve off corpses
      updateTargetName(dt);
      updateCrossThreat(); // #44: LOS enemy count by the crosshair
    } else UI.threatCount(0); // dead/killcam menus never carry a stale count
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
    UI.updateAxeLocator(axeLocatorInfo()); // #55: rides the pickup state this frame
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
      UI.setProtected(player.spawnProtectT); // #26: seconds, so the HUD can show a drain timer
      if (isGunGameMode()) {
        const tier = player.tier || 0, up = GUN_LADDER[tier + 1];
        UI.updateNextStreak(up ? 'NEXT: ' + WEAPONS[up].name : 'FINAL WEAPON', tier + 1, GUN_LADDER.length);
      } else {
        const next = nextKillstreak();
        UI.updateNextStreak(next && next.name, player._streakKills, next && effKills(next));
      }
    }
    drawMinimap();
    // stun whiteout: fades out over the stun's duration (UI gates the DOM
    // write, so this only costs while stunned). P48 reserves full blind for
    // the flashbang — stun is see-but-can't-act, so its haze peaks at the
    // 0.65 ceiling reduced motion already used instead of pure white.
    UI.stunOverlay(player.alive && player.stunT > 0
      ? Math.min(0.65, 1.3 * player.stunT / player.stunMax) : 0);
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
    if (!G.camera) return; // menu screens: settings persist, camera comes with the match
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
