// ============================================================
// UI — menus, create-a-class (localStorage), settings, HUD.
// main.js exposes window.MAIN = { startMatch, deploy, returnToMapSelect,
// resume, quitMatch }.
// ============================================================

const DEFAULT_KEYBINDS = {
  moveForward: 'KeyW',
  moveBack: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  sprint: 'ShiftLeft',
  jump: 'Space',
  crouch: 'KeyC',
  prone: 'KeyZ',
  reload: 'KeyR',
  swapWeapon: 'KeyQ',
  primaryWeapon: 'Digit1',
  secondaryWeapon: 'Digit2',
  melee: 'KeyV',
  lethal: 'KeyF',
  tactical: 'KeyT',
  adsToggle: 'KeyX',
  deployStreak: 'KeyG',
  cycleStreak: 'Digit3',
};

const KEYBIND_ACTIONS = [
  ['moveForward', 'Move Forward'],
  ['moveBack', 'Move Back'],
  ['moveLeft', 'Move Left'],
  ['moveRight', 'Move Right'],
  ['sprint', 'Sprint / Steady Scope'],
  ['jump', 'Jump'],
  ['crouch', 'Crouch'],
  ['prone', 'Prone'],
  ['reload', 'Reload'],
  ['swapWeapon', 'Swap Weapon'],
  ['primaryWeapon', 'Primary Weapon'],
  ['secondaryWeapon', 'Secondary Weapon'],
  ['melee', 'Melee'],
  ['lethal', 'Lethal Equipment'],
  ['tactical', 'Tactical Equipment'],
  ['adsToggle', 'Toggle ADS'],
  ['deployStreak', 'Deploy Killstreak'],
  ['cycleStreak', 'Cycle Killstreak'],
];

const RESERVED_KEY_CODES = new Set(['Tab', 'Escape']);
const KEY_LABELS = {
  ShiftLeft: 'SHIFT', ShiftRight: 'SHIFT',
  ControlLeft: 'CTRL', ControlRight: 'CTRL',
  AltLeft: 'ALT', AltRight: 'ALT',
  Space: 'SPACE',
  Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5',
  Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9', Digit0: '0',
};

function keyLabel(code) {
  if (!code) return '?';
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'NUM ' + code.slice(6);
  return code.replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase();
}

// One-line field notes for the gear lists.
const GEAR_NOTES = {
  frag: 'Hold to cook. Bounces around corners.',
  semtex: 'Sticks to the first thing it touches.',
  c4: 'Throw it, then press again to detonate.',
  claymore: 'Plant it. Trips when enemies cross the front.',
  throwingknife: 'One silent, lethal throw. Walk over it to retrieve.',
  stun: 'Slows aim and movement on impact.',
  smoke: 'Blocks sight lines for 8 seconds.',
  decoy: 'Fakes gunfire to pull enemies away.',
  snapshot: 'Marks nearby enemies for 5 seconds.',
  flashbang: 'Blinds everyone nearby, teammates too. Look away to halve it.',
  uav: 'Shows enemies on the minimap for 20 seconds.',
  cuav: 'Jams enemy comms for 15 seconds.',
  carepackage: 'Drops ammo or a random killstreak.',
  airstrike: 'Drops a line of bombs where you aim.',
  napalm: 'Rains fire on random spots across the map.',
};

const CROSSHAIR_COLORS = { white: '#ffffff', green: '#5dff8a', cyan: '#4fe3ff', yellow: '#ffe45c', magenta: '#ff6cf0' };

// Display & audio defaults — single source of truth for both the initial
// UI.settings values and the options-screen restore-defaults control.
const DEFAULT_DISPLAY = { sens: 1.0, adsSens: 1.0, fov: 80, volume: 0.7, hudScale: 1.0, crossColor: 'white', crossDot: true, reducedMotion: false };

const UI = {
  settings: {
    ...DEFAULT_DISPLAY,
    friendlyDifficulty: 'regular', enemyDifficulty: 'regular',
    difficulty: 'regular',
    teamSize: 6, scoreLimit: 75, timeLimit: 600,
  },
  classes: [],
  editIdx: 0,        // class being edited
  selectedClass: 0,  // class chosen on spawn screen
  selectedMode: 'tdm',
  capturingBind: null,
  _sbSortCol: null, // #18: live scoreboard column sort key; reset at every match start
  _sbArgs: null,    // last [mode, combatants, scores] so header clicks can re-render

  $(id) { return document.getElementById(id); },

  init() {
    this.loadSettings();
    this.loadClasses();
    this.bindMenus();
    this.renderClassEditor();
    this.renderControlHints();
    this.applyCrosshair();
    this.applyHudScale();
    AudioSys.setVolume(this.settings.volume);
    // #18: one delegated listener; header clicks re-render the live board only
    this.$('sbBoards').addEventListener('click', e => {
      const th = e.target.closest('th[data-col]');
      if (!th || !this._sbArgs) return;
      this._sbSortCol = th.dataset.col;
      const [mode, combatants, scores] = this._sbArgs;
      this.renderBoards(this.$('sbBoards'), mode, combatants, scores);
    });
    // cache crosshair line elements so crosshairSpread() avoids per-frame querySelector calls
    this._chT = document.querySelector('.ch-t');
    this._chB = document.querySelector('.ch-b');
    this._chL = document.querySelector('.ch-l');
    this._chR = document.querySelector('.ch-r');
  },

  // ---------- persistence ----------
  loadSettings() {
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem('tf_settings')); } catch (e) {}
    if (stored) Object.assign(this.settings, stored);
    if (!this.settings.friendlyDifficulty) this.settings.friendlyDifficulty = this.settings.difficulty || 'regular';
    if (!this.settings.enemyDifficulty) this.settings.enemyDifficulty = this.settings.difficulty || 'regular';
    this.settings.difficulty = this.settings.enemyDifficulty;
    this.normalizeKeybinds();
    // honor an OS-level motion-reduce preference until the player picks their own in Options
    if (!(stored && 'reducedMotion' in stored) && matchMedia('(prefers-reduced-motion: reduce)').matches)
      this.settings.reducedMotion = true;
  },
  saveSettings() { localStorage.setItem('tf_settings', JSON.stringify(this.settings)); },
  normalizeKeybinds() {
    const src = this.settings.keybinds && typeof this.settings.keybinds === 'object'
      ? this.settings.keybinds : {};
    // Rebuild with a uniqueness guarantee so a hand-edited or corrupted save
    // can never load two actions onto the same key. Pass 1 keeps each valid,
    // non-reserved, not-yet-claimed custom bind; pass 2 fills the rest from the
    // (unique) defaults, skipping any default a custom already took; a final
    // pass gives any still-unbound action its default as a last resort.
    const used = new Set();
    const binds = {};
    const claim = (action, code) => {
      if (typeof code === 'string' && !RESERVED_KEY_CODES.has(code) && !used.has(code)) {
        binds[action] = code; used.add(code); return true;
      }
      return false;
    };
    for (const action in DEFAULT_KEYBINDS) claim(action, src[action]);
    for (const action in DEFAULT_KEYBINDS) if (!binds[action]) claim(action, DEFAULT_KEYBINDS[action]);
    for (const action in DEFAULT_KEYBINDS) if (!binds[action]) binds[action] = DEFAULT_KEYBINDS[action];
    this.settings.keybinds = binds;
  },
  loadClasses() {
    try {
      const c = JSON.parse(localStorage.getItem('tf_classes'));
      // normalizeClass migrates pre-attachment saves (bare weapon keys) in place
      if (Array.isArray(c) && c.length === 5) { this.classes = c.map(c => sanitizeClassForLevel(c)); this.saveClasses(); return; }
    } catch (e) {}
    this.classes = DEFAULT_CLASSES.map(c => sanitizeClassForLevel(JSON.parse(JSON.stringify(c))));
    this.saveClasses();
  },
  saveClasses() { localStorage.setItem('tf_classes', JSON.stringify(this.classes)); },
  sanitizeClassesForProfile() {
    this.classes = this.classes.map(c => sanitizeClassForLevel(c));
    this.saveClasses();
  },

  // ---------- screens ----------
  show(id) {
    for (const s of ['menu', 'classScreen', 'settingsScreen', 'spawnScreen', 'pauseScreen', 'endScreen', 'hud', 'scoreboard'])
      this.$(s).classList.add('hidden');
    if (id === 'menu') this.renderRules();
    if (id === 'pauseScreen') this.renderPauseSettings();
    if (id === 'menu' || id === 'classScreen') this.renderProfileBadge();
    if (id) this.$(id).classList.remove('hidden');
    if (id === 'endScreen') this.$('endLocation').parentElement.scrollTop = 0;
    // keyboard-first: a screen that opens takes focus on its primary action
    const primaryOnShow = { endScreen: 'btnRematch', pauseScreen: 'btnResume' };
    if (primaryOnShow[id]) this.$(primaryOnShow[id]).focus();
  },

  // P8: compact profile badge on the menu + Create-a-Class, e.g.
  // "LVL 7 - SERGEANT   340 / 1750 XP". Re-rendered every time either
  // screen shows, so XP commits / resets / debug changes always reflect.
  renderProfileBadge() {
    const p = Profile.load();
    const pr = Profile.progressToNext(p.xp);
    const xpTxt = pr.needed > 0 ? `${pr.current} / ${pr.needed} XP` : 'MAX LEVEL';
    const txt = `LVL ${p.level} - ${Profile.rankName(p.level)}&nbsp;&nbsp;&nbsp;${xpTxt}`;
    for (const id of ['menuBadge', 'classBadge', 'devBadge']) {
      const el = document.getElementById(id);
      if (el) {
        el.innerHTML = txt;
        el.style.setProperty('--progress', (pr.needed ? 100 * pr.current / pr.needed : 100) + '%');
      }
    }
  },

  // P9: dev/progression testing tools (Options). Every action confirms
  // deliberately, applies via Profile, and re-renders the badges.
  bindDevTools() {
    const apply = (msg, fn) => {
      this.confirm('Change progression', msg, 'APPLY', () => {
        fn();
        this.sanitizeClassesForProfile();
        this.renderProfileBadge();
      });
    };
    this.$('devAddXp').onclick = () => apply('Add 500 XP to your profile?', () => {
      const p = Profile.load();
      p.xp += 500;
      p.level = Profile.levelFromTotalXp(p.xp);
      p.stats.totalXpEarned += 500;
      Profile.save(p);
    });
    this.$('devNearLevel').onclick = () => apply('Set profile to 1 XP before the next level?', () => {
      const p = Profile.load();
      const nextLevel = Math.min(Profile.LEVEL_CAP, p.level + 1);
      p.xp = nextLevel > p.level ? Math.max(0, Profile.xpThreshold(nextLevel) - 1) : Profile.xpThreshold(Profile.LEVEL_CAP);
      p.level = Profile.levelFromTotalXp(p.xp);
      Profile.save(p);
    });
    this.$('devSetL10').onclick = () => apply('Set profile to Level 10? (XP jumps to the L10 threshold)', () => {
      const p = Profile.load();
      p.xp = Profile.xpThreshold(10);
      p.level = 10;
      Profile.save(p);
    });
    this.$('devMaxLevel').onclick = () => apply('Set profile to MAX level (20)?', () => {
      const p = Profile.load();
      p.xp = Profile.xpThreshold(Profile.LEVEL_CAP);
      p.level = Profile.LEVEL_CAP;
      Profile.addMaxWeaponXp(p);
      Profile.save(p);
    });
    this.$('devResetProfile').onclick = () => apply('RESET your profile? Level, XP, and lifetime stats are wiped. This cannot be undone.', () => {
      Profile.reset();
    });
  },

  confirm(title, text, action, onYes) {
    const dialog = this.$('confirm');
    this.$('confirmTitle').textContent = title;
    this.$('confirmText').textContent = text;
    this.$('confirmYes').textContent = action;
    dialog.returnValue = '';
    dialog.onclose = () => {
      AudioSys.uiClick();
      if (dialog.returnValue === 'yes') onYes();
    };
    dialog.showModal();
  },

  showRecord() {
    const { stats, xp, level } = Profile.load();
    this.$('recordRank').textContent = 'LVL ' + level + ' / ' + Profile.rankName(level) + ' / ' + xp.toLocaleString() + ' XP';
    const rows = [
      ['Matches', stats.matchesPlayed], ['Wins', stats.wins],
      ['Losses', stats.losses], ['Quits', stats.quits],
      ['Kills', stats.kills], ['Deaths', stats.deaths],
      ['Assists', stats.assists], ['Headshots', stats.headshots],
      ['Melee kills', stats.meleeKills], ['Killstreak kills', stats.killstreakKills],
      ['Nukes called', stats.nukesCalled], ['Match XP earned', stats.totalXpEarned],
    ];
    const list = this.$('careerStats');
    list.replaceChildren();
    for (const [label, value] of rows) {
      const entry = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = label;
      const count = document.createElement('dd');
      count.textContent = value.toLocaleString();
      entry.append(term, count);
      list.append(entry);
    }
    this.$('record').showModal();
  },

  renderRules() {
    for (const card of document.querySelectorAll('.map-card')) card.classList.toggle('last', card.dataset.map === this.settings.lastMap);
    const { teamSize, scoreLimit, timeLimit, enemyDifficulty } = this.settings;
    const teams = this.selectedMode === 'tdm';
    const size = teams ? teamSize + 'v' + teamSize : teamSize * 2 + ' players';
    const goal = this.selectedMode === 'gungame' ? 'Complete the weapon ladder' : 'First to ' + scoreLimit + ' kills';
    const time = timeLimit ? timeLimit / 60 + ' min' : 'No time limit';
    this.$('matchRules').textContent = [size, goal, time, enemyDifficulty + ' enemies'].join('   /   ');
  },

  bindMenus() {
    this.renderProfileBadge(); // P8: initial render (menu shows at load)
    for (const nav of document.querySelectorAll('.sections')) {
      for (const button of nav.children) {
        button.onclick = () => {
          AudioSys.uiClick();
          if (this.capturingBind) {
            this.capturingBind = null;
            this.renderKeybinds();
            this.$('keybindStatus').textContent = '';
          }
          for (const item of nav.children) {
            item.setAttribute('aria-pressed', item === button);
            this.$(item.getAttribute('aria-controls')).hidden = item !== button;
          }
          if (nav.closest('.class-editor')) { this.renderKitStats(); this.revealSelections(); }
        };
      }
    }
    this.bindDevTools();       // P9: progression dev tools in Options
    document.querySelectorAll('.map-card').forEach(card => {
      card.addEventListener('click', () => {
        AudioSys.uiClick();
        this.settings.lastMap = card.dataset.map;
        this.saveSettings();
        MAIN.startMatch(card.dataset.map, this.selectedMode);
      });
    });
    this.$('btnRandomMap').onclick = () => {
      const cards = [...document.querySelectorAll('.map-card')].filter(card => card.dataset.map !== this.settings.lastMap);
      cards[Math.floor(Math.random() * cards.length)].click();
    };
    this.$('btnEditRules').onclick = () => {
      document.querySelector('[aria-controls="gameOptions"]').click();
      this.renderSettings();
      this.show('settingsScreen');
    };
    for (const mode of document.querySelectorAll('input[name="mode"]')) {
      if (this.settings.mode) mode.checked = mode.value === this.settings.mode;
      if (mode.checked) this.selectedMode = mode.value;
      mode.onchange = () => {
        AudioSys.uiClick();
        this.selectedMode = this.settings.mode = mode.value;
        this.saveSettings();
        this.renderRules();
      };
    }
    this.renderRules();
    this.$('menuBadge').onclick = () => { AudioSys.uiClick(); this.showRecord(); };
    this.$('btnClasses').onclick = () => { AudioSys.uiClick(); this.openClassEditor(); };
    this.$('btnSettings').onclick = () => { AudioSys.uiClick(); this.renderSettings(); this.show('settingsScreen'); };
    this.$('btnPauseSettings').onclick = () => this.$('btnSettings').click();
    this.$('btnClassBack').onclick = () => { AudioSys.uiClick(); this.saveClasses(); this.show(MAIN.inMatch() ? 'spawnScreen' : 'menu'); if (MAIN.inMatch()) this.renderSpawnScreen(); };
    this.$('btnSettingsBack').onclick = () => { AudioSys.uiClick(); this.capturingBind = null; this.show(MAIN.isPaused() ? 'pauseScreen' : 'menu'); };
    this.$('btnSpawnBack').onclick = () => { AudioSys.uiClick(); MAIN.returnToMapSelect(); };
    this.$('btnSpawnEdit').onclick = () => {
      AudioSys.uiClick();
      this.editIdx = Math.min(this.selectedClass, this.classes.length - 1);
      this.openClassEditor();
    };
    this.$('btnDeploy').onclick = () => {
      AudioSys.uiClick();
      if (MAIN.isPaused()) MAIN.resume();
      else MAIN.deploy();
    };
    this.$('btnResume').onclick = () => MAIN.resume();
    this.$('btnChangeClass').onclick = () => {
      AudioSys.uiClick();
      if (this.classes[this.selectedClass]) this.editIdx = this.selectedClass;
      this.openClassEditor();
    };
    this.$('btnQuitMatch').onclick = () => {
      AudioSys.uiClick();
      // P10: deliberate quit — lifetime stats stay, quit recorded, no XP
      const xp = Profile.MatchXP.total;
      this.confirm('Leave match?', 'This counts as a quit and you lose ' +
        (xp ? 'the ' + xp.toLocaleString() + ' XP earned so far.' : 'any match XP.') + ' Your kill stats are kept.',
      'LEAVE MATCH', () => MAIN.quitMatch());
    };
    this.$('btnRematch').onclick = () => { AudioSys.uiClick(); MAIN.rematch(); };
    this.$('btnNextMap').onclick = () => {
      AudioSys.uiClick();
      const map = this.settings.lastMap = this.nextMap(MAIN.matchInfo().mapId);
      this.saveSettings();
      MAIN.startMatch(map, MAIN.matchInfo().modeId);
    };
    this.$('btnEndMenu').onclick = () => { AudioSys.uiClick(); MAIN.quitMatch(); };

    // settings inputs
    const bindRange = (id, key, valId, fmt) => {
      const el = this.$(id);
      el.addEventListener('input', () => {
        this.settings[key] = parseFloat(el.value);
        this.$(valId).textContent = fmt(this.settings[key]);
        this.saveSettings();
        if (key === 'volume') AudioSys.setVolume(this.settings.volume);
        if (key === 'fov') MAIN.applyFov();
        if (key === 'hudScale') this.applyHudScale();
      });
    };
    bindRange('setSens', 'sens', 'setSensVal', v => v.toFixed(1));
    bindRange('setFov', 'fov', 'setFovVal', v => v.toFixed(0));
    bindRange('setVol', 'volume', 'setVolVal', v => Math.round(v * 100) + '%');
    bindRange('setHud', 'hudScale', 'setHudVal', v => Math.round(v * 100) + '%');
    bindRange('setAds', 'adsSens', 'setAdsVal', v => v.toFixed(1));
    for (const [name, color] of Object.entries(CROSSHAIR_COLORS)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.title = name[0].toUpperCase() + name.slice(1);
      chip.setAttribute('aria-label', chip.title + ' crosshair');
      chip.style.background = color;
      chip.onclick = () => { AudioSys.uiClick(); this.settings.crossColor = name; this.saveSettings(); this.applyCrosshair(); };
      this.$('crossColors').append(chip);
    }
    this.$('setCrossDot').onchange = e => { this.settings.crossDot = e.target.checked; this.saveSettings(); this.applyCrosshair(); };
    this.$('setReducedMotion').onchange = e => { this.settings.reducedMotion = e.target.checked; this.saveSettings(); };
    this.$('setFullscreen').onchange = e => {
      const change = e.target.checked ? document.documentElement.requestFullscreen?.() : document.exitFullscreen?.();
      change?.catch?.(() => { this.$('setFullscreen').checked = !!document.fullscreenElement; });
    };
    document.addEventListener('fullscreenchange', () => { this.$('setFullscreen').checked = !!document.fullscreenElement; });
    this.$('btnResetBinds').onclick = () => {
      AudioSys.uiClick();
      this.capturingBind = null;
      this.settings.keybinds = { ...DEFAULT_KEYBINDS };
      this.saveSettings();
      this.renderKeybinds();
      this.renderControlHints();
      this._hudCache.lethalKey = this._hudCache.tacKey = this._hudCache.reload = null;
      this.$('keybindStatus').textContent = 'Default keys restored.';
    };
    // display & audio twin of the keybind reset — match rules and binds
    // are deliberately left alone, everything else snaps back to defaults
    this.$('btnResetDisplay').onclick = () => {
      AudioSys.uiClick();
      Object.assign(this.settings, DEFAULT_DISPLAY);
      this.saveSettings();
      this.renderSettings();
      this.applyCrosshair();
      this.applyHudScale();
      AudioSys.setVolume(this.settings.volume);
      MAIN.applyFov();
    };
    // same settings, reachable mid-match from the pause menu
    bindRange('pauseSens', 'sens', 'pauseSensVal', v => v.toFixed(1));
    bindRange('pauseFov', 'fov', 'pauseFovVal', v => v.toFixed(0));
    bindRange('pauseVol', 'volume', 'pauseVolVal', v => Math.round(v * 100) + '%');
    this.$('setFriendlyDiff').addEventListener('change', e => {
      this.settings.friendlyDifficulty = e.target.value;
      this.saveSettings();
    });
    this.$('setEnemyDiff').addEventListener('change', e => {
      this.settings.enemyDifficulty = e.target.value;
      this.settings.difficulty = e.target.value;
      this.saveSettings();
    });
    this.$('setTeamSize').addEventListener('change', e => { this.settings.teamSize = parseInt(e.target.value); this.saveSettings(); });
    this.$('setScoreLimit').addEventListener('change', e => { this.settings.scoreLimit = parseInt(e.target.value); this.saveSettings(); });
    this.$('setTimeLimit').addEventListener('change', e => { this.settings.timeLimit = parseInt(e.target.value); this.saveSettings(); });

    document.addEventListener('keydown', e => this.captureKeybind(e), true);
    document.addEventListener('keydown', e => {
      if (e.repeat || document.querySelector('dialog[open]')) return;
      if (!this.$('spawnScreen').classList.contains('hidden')) {
        const digit = /^(?:Digit|Numpad)([1-5])$/.exec(e.code);
        const pick = digit && this.$('spawnClasses').querySelectorAll('.spawn-class')[digit[1] - 1];
        if (pick) pick.click();
        // Leave Enter alone on Back and Edit so they still activate normally.
        if (/^(Numpad)?Enter$/.test(e.code) && !e.target.closest?.('.menu-btn')) {
          e.preventDefault();
          if (!this.$('btnDeploy').disabled) this.$('btnDeploy').click();
        }
      }
      // End screen: Enter rematches on the same map/mode - keyboard parity with Deploy
      if (!this.$('endScreen').classList.contains('hidden') && /^(Numpad)?Enter$/.test(e.code)
          && !e.target.closest?.('.menu-btn')) {
        e.preventDefault();
        this.$('btnRematch').click();
      }
      if (e.code !== 'Escape') return;
      if (!this.$('settingsScreen').classList.contains('hidden')) this.$('btnSettingsBack').click();
      else if (!this.$('classScreen').classList.contains('hidden')) this.$('btnClassBack').click();
      else if (MAIN.canReturnToMapSelect()) this.$('btnSpawnBack').click();
    });

    this.$('className').addEventListener('input', e => {
      this.classes[this.editIdx].name = e.target.value.toUpperCase() || 'CUSTOM ' + (this.editIdx + 1);
      this.renderClassSlots();
      this.saveClasses();
    });
  },

  applyHudScale() { this.$('hud').style.setProperty('--hud', this.settings.hudScale); },

  applyCrosshair() {
    const color = CROSSHAIR_COLORS[this.settings.crossColor] || CROSSHAIR_COLORS.white;
    for (const id of ['crosshair', 'crossPreview']) {
      this.$(id).style.setProperty('--cross', color);
      this.$(id).classList.toggle('no-dot', !this.settings.crossDot);
    }
    for (const chip of this.$('crossColors').children) chip.setAttribute('aria-pressed', chip.title.toLowerCase() === this.settings.crossColor);
  },

  renderSettings() {
    const s = this.settings;
    this.$('setAds').value = s.adsSens; this.$('setAdsVal').textContent = s.adsSens.toFixed(1);
    this.$('setHud').value = s.hudScale; this.$('setHudVal').textContent = Math.round(s.hudScale * 100) + '%';
    this.$('setCrossDot').checked = s.crossDot;
    this.$('setReducedMotion').checked = !!s.reducedMotion;
    this.$('setFullscreen').checked = !!document.fullscreenElement;
    this.$('matchNote').textContent = MAIN.inMatch() ? 'Changes here apply to your next match.' : '';
    this.$('setSens').value = s.sens; this.$('setSensVal').textContent = s.sens.toFixed(1);
    this.$('setFov').value = s.fov; this.$('setFovVal').textContent = s.fov.toFixed(0);
    this.$('setVol').value = s.volume; this.$('setVolVal').textContent = Math.round(s.volume * 100) + '%';
    this.$('setFriendlyDiff').value = s.friendlyDifficulty || s.difficulty || 'regular';
    this.$('setEnemyDiff').value = s.enemyDifficulty || s.difficulty || 'regular';
    this.$('setTeamSize').value = String(s.teamSize);
    this.$('setScoreLimit').value = String(s.scoreLimit);
    this.$('setTimeLimit').value = String(s.timeLimit);
    this.renderKeybinds();
    this.renderControlHints();
  },

  renderPauseSettings() {
    const { mapId, mode, score, kills, deaths, streak } = MAIN.matchInfo();
    this.$('pauseLocation').textContent = MAP_NAMES[mapId] + ' / ' + mode.name;
    const cells = [['Score', score], ['Kills', kills], ['Deaths', deaths], ['Streak', streak],
      ['Match XP', Profile.MatchXP.total.toLocaleString()]];
    this.$('pauseStats').replaceChildren(...cells.map(([label, value]) => {
      const cell = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = label;
      const data = document.createElement('dd');
      data.textContent = value;
      cell.append(term, data);
      return cell;
    }));
    const s = this.settings;
    this.$('pauseSens').value = s.sens; this.$('pauseSensVal').textContent = s.sens.toFixed(1);
    this.$('pauseFov').value = s.fov; this.$('pauseFovVal').textContent = s.fov.toFixed(0);
    this.$('pauseVol').value = s.volume; this.$('pauseVolVal').textContent = Math.round(s.volume * 100) + '%';
  },

  codeFor(action) { return this.settings.keybinds[action] || DEFAULT_KEYBINDS[action]; },
  bindLabel(action) { return keyLabel(this.codeFor(action)); },
  actionMatches(action, code) { return this.codeFor(action) === code; },
  actionDown(action, keyState) { return !!keyState[this.codeFor(action)]; },

  // Binds `action` to `code`. Uniqueness is enforced by swapping: any other
  // action already holding `code` takes this action's previous key, so no two
  // actions ever share a code (given the dup-free invariant normalizeKeybinds
  // guarantees on load). Returns the swapped action's display label when a swap
  // happened, '' for a clean bind, or false if the code can't be bound.
  setKeybind(action, code) {
    if (!DEFAULT_KEYBINDS[action] || RESERVED_KEY_CODES.has(code)) return false;
    const oldCode = this.codeFor(action);
    // No early-out when code === oldCode: the list still needs to re-render so
    // the row leaves its "PRESS KEY" capture state and shows the key again.
    const other = Object.keys(DEFAULT_KEYBINDS).find(a => a !== action && this.codeFor(a) === code);
    if (other) this.settings.keybinds[other] = oldCode;
    this.settings.keybinds[action] = code;
    this.saveSettings();
    this.renderKeybinds();
    this.renderControlHints();
    this._hudCache.lethalKey = this._hudCache.tacKey = this._hudCache.reload = null;
    const row = other && KEYBIND_ACTIONS.find(r => r[0] === other);
    return row ? row[1] : '';
  },

  captureKeybind(e) {
    if (!this.capturingBind) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const status = this.$('keybindStatus');
    if (e.code === 'Escape') {
      this.capturingBind = null;
      if (status) status.textContent = 'Rebind canceled.';
      this.renderKeybinds();
      return;
    }
    if (RESERVED_KEY_CODES.has(e.code)) {
      if (status) status.textContent = keyLabel(e.code) + ' is reserved.';
      return;
    }
    // Clear the capture flag BEFORE setKeybind: it re-renders the list, and
    // while capturingBind still points here the row would redraw as "PRESS
    // KEY" and never show the key that was just bound (the old bug — the user
    // had to leave settings and come back for the change to appear).
    const action = this.capturingBind;
    this.capturingBind = null;
    const swapped = this.setKeybind(action, e.code);
    if (status) status.textContent = swapped
      ? keyLabel(e.code) + ' was on ' + swapped + ' — the two were swapped.'
      : 'Bound to ' + keyLabel(e.code) + '.';
  },

  renderKeybinds() {
    const wrap = this.$('keybindList');
    if (!wrap) return;
    wrap.innerHTML = '';
    for (const [action, label] of KEYBIND_ACTIONS) {
      const row = document.createElement('div');
      row.className = 'keybind-row';
      const waiting = this.capturingBind === action;
      row.innerHTML = `<span>${label}</span><button class="keybind-btn${waiting ? ' listening' : ''}">${waiting ? 'PRESS KEY' : this.bindLabel(action)}</button>`;
      row.querySelector('button').onclick = () => {
        AudioSys.uiClick();
        this.capturingBind = action;
        const status = this.$('keybindStatus');
        if (status) status.textContent = 'Press a key for ' + label + '. Esc cancels.';
        this.renderKeybinds();
      };
      wrap.appendChild(row);
    }
  },

  renderControlHints() {
    const k = action => this.bindLabel(action);
    const move = ['moveForward', 'moveLeft', 'moveBack', 'moveRight'].map(k);
    const show = (id, hints) => {
      this.$(id).replaceChildren(...hints.map(([keys, label]) => {
        const hint = document.createElement('span');
        for (const key of keys) {
          const cap = document.createElement('kbd');
          cap.textContent = key;
          hint.append(cap);
        }
        hint.append(label);
        return hint;
      }));
    };
    show('menuControlHint', [[move, 'Move'], [['MOUSE'], 'Aim'], [['LMB'], 'Fire'],
      [['RMB', k('adsToggle')], 'Aim down sights'], [['TAB'], 'Scoreboard']]);
    const ladder = MAIN.inMatch() && !!MAIN.matchInfo().ladder; // Gun Game has no swaps, gear or streaks
    show('spawnControlHint', [
      [move, 'Move'], [[k('sprint')], 'Sprint'], [[k('jump')], 'Jump'], [[k('crouch')], 'Crouch'], [[k('prone')], 'Prone'],
      [['RMB', k('adsToggle')], 'Aim'], [[k('reload')], 'Reload'], [[k('melee')], 'Knife'],
      ...(ladder ? [] : [[[k('swapWeapon')], 'Swap'], [[k('lethal')], 'Lethal'], [[k('tactical')], 'Tactical'], [[k('deployStreak')], 'Use streak'],
      [[k('cycleStreak')], 'Next streak']]), [['TAB'], 'Scores'], [['ESC'], 'Pause'],
    ]);
    const lethal = this.$('lethalLabel');
    if (lethal) lethal.textContent = 'LETHAL [' + this.bindLabel('lethal') + ']';
    const tactical = this.$('tacticalLabel');
    if (tactical) tactical.textContent = 'TACTICAL [' + this.bindLabel('tactical') + ']';
  },

  // ---------- create-a-class ----------
  classCamo(c, slot) {
    const ids = (c.attachments && c.attachments[slot]) || [];
    const id = ids.find(id => ATTACHMENTS[id] && ATTACHMENTS[id].slot === 'camo');
    return id ? ATTACHMENTS[id] : null;
  },

  classCamoLine(c) {
    const primary = this.classCamo(c, 'primary');
    const secondary = this.classCamo(c, 'secondary');
    const parts = [];
    if (primary) parts.push('P: ' + primary.name);
    if (secondary) parts.push('S: ' + secondary.name);
    return parts.length ? parts.join(' / ') : '';
  },

  classStreakLine(c) {
    sanitizeClassForLevel(c);
    return (c.killstreaks || [])
      .map(id => KILLSTREAKS[id] ? KILLSTREAKS[id].name : id)
      .join(' / ');
  },

  renderClassSlots() {
    const wrap = this.$('classSlots');
    wrap.innerHTML = '';
    this.classes.forEach((c, i) => {
      const div = document.createElement('button');
      div.setAttribute('aria-pressed', i === this.editIdx);
      div.className = 'class-slot' + (i === this.editIdx ? ' active' : '');
      const camoLine = this.classCamoLine(c);
      const streakLine = this.classStreakLine(c);
      div.innerHTML = `<div class="cs-name"></div>
        <div class="cs-detail">${WEAPONS[c.primary].name} + ${WEAPONS[c.secondary].name}</div>
        ${streakLine ? `<div class="cs-streaks">${streakLine}</div>` : ''}
        ${camoLine ? `<div class="cs-camo">${camoLine}</div>` : ''}`;
      div.querySelector('.cs-name').textContent = c.name;
      div.onclick = () => { AudioSys.uiClick(); this.editIdx = i; this.renderClassEditor(); };
      wrap.appendChild(div);
    });
  },

  // Rebuilding the lists would drop scroll position and keyboard focus, so
  // carry both across. A different class starts from its own selections.
  renderClassEditor() {
    const screen = this.$('classScreen');
    const lists = [...screen.querySelectorAll('.weapon-list, .attach-list, .perk-list')];
    const scroll = lists.map(list => list.scrollTop);
    const focusList = document.activeElement?.closest?.('.weapon-list, .attach-list, .perk-list, .class-slots');
    const focusIdx = focusList ? [...focusList.querySelectorAll('button')].indexOf(document.activeElement) : -1;
    this.buildClassEditor();
    if (this._shownClass === this.editIdx) lists.forEach((list, i) => { list.scrollTop = scroll[i]; });
    else this.revealSelections();
    this._shownClass = this.editIdx;
    if (focusIdx >= 0) focusList.querySelectorAll('button')[focusIdx]?.focus({ preventScroll: true });
  },

  revealSelections() {
    for (const list of this.$('classScreen').querySelectorAll('.weapon-list, .attach-list')) {
      const picked = list.querySelector('.selected');
      if (picked) list.scrollTop = picked.offsetTop - list.offsetTop - list.clientHeight / 2 + picked.offsetHeight / 2;
    }
  },

  openClassEditor() {
    this.renderClassEditor();
    this.show('classScreen');
    this.revealSelections();
  },

  // Shared row for every pickable item. Locked rows stay focusable so their
  // stats and requirements can still be read.
  pickRow({ name, note = '', tag = '', selected, lock = '', lockFrac = null, kind = '', onPick, onPreview }) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'pick ' + kind + (selected ? ' selected' : '') + (lock ? ' locked' : '');
    row.setAttribute('aria-pressed', !!selected);
    if (lock) row.setAttribute('aria-disabled', 'true');
    const text = document.createElement('span');
    text.className = 'pick-text';
    const title = document.createElement('strong');
    title.textContent = name;
    text.append(title);
    if (note) {
      const small = document.createElement('small');
      small.textContent = note;
      text.append(small);
    }
    const end = document.createElement('span');
    end.className = lock ? 'pick-lock' : 'pick-tag';
    end.textContent = lock || (selected ? 'EQUIPPED' : tag);
    // #43: a locked chip can also carry distance — a slim fill beside the level
    // showing how far this weapon's own XP has traveled toward that unlock.
    // Static info, so reduced motion keeps it like everything else here.
    if (lock && lockFrac !== null) {
      end.classList.add('has-bar');
      const bar = document.createElement('span');
      bar.className = 'pick-lockbar';
      const fill = document.createElement('i');
      fill.style.width = (Math.max(0, Math.min(1, lockFrac)) * 100).toFixed(1) + '%';
      bar.append(fill);
      end.append(bar);
    }
    row.append(text, end);
    if (!lock) row.onclick = () => { AudioSys.uiClick(); onPick(); };
    if (onPreview) row.onmouseenter = row.onfocus = onPreview;
    return row;
  },

  listHead(text, note = '') {
    const head = document.createElement('div');
    head.className = 'attach-cat';
    const label = document.createElement('span');
    label.textContent = text;
    const rank = document.createElement('span');
    rank.textContent = note;
    head.append(label, rank);
    return head;
  },

  // #43: distance-to-unlock fill for a locked attachment row — where this
  // weapon's own XP sits between its current level's threshold and the unlock
  // level's. Locked callers guarantee target > current below the cap, so the
  // span is never zero or inverted; clamped anyway against hand-edited saves.
  attachLockProgressFrac(weaponKey, unlockLevel) {
    const total = Profile.weaponSpecificXpOf(weaponKey);
    const from = Profile.xpThreshold(Profile.levelFromTotalXp(total));
    const to = Profile.xpThreshold(unlockLevel);
    if (to <= from) return 1;
    return Math.max(0, Math.min(1, (total - from) / (to - from)));
  },

  buildClassEditor() {
    const c = this.classes[this.editIdx];
    sanitizeClassForLevel(c);
    this.renderControlHints();
    this.renderClassSlots();
    this.$('className').value = c.name;

    const profileLevel = currentProfileLevel();
    const lockedAccount = def => def && !isUnlocked(def, profileLevel);
    const commit = () => { sanitizeClassForLevel(c); this.saveClasses(); this.renderClassEditor(); };
    // Weapons sit under their category in the order they unlock.
    const mkWeaponList = (elId, slot) => {
      const wrap = this.$(elId);
      wrap.replaceChildren();
      wrap.onmouseleave = () => this.renderKitStats();
      const groups = new Map();
      for (const key in WEAPONS) {
        const w = WEAPONS[key];
        if (w.slot !== slot) continue;
        const group = slot === 'primary' ? w.cat : 'Secondary';
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(key);
      }
      for (const [cat, keys] of groups) {
        const level = slot === 'primary' ? currentWeaponCategoryLevel(cat) : currentSecondaryLevel();
        wrap.append(this.listHead(slot === 'primary' ? cat + 's' : 'Sidearms & specials', 'RANK ' + level));
        keys.sort((x, y) => weaponUnlockLevel(WEAPONS[x]) - weaponUnlockLevel(WEAPONS[y]));
        for (const key of keys) {
          const w = WEAPONS[key];
          wrap.append(this.pickRow({
            name: w.name, tag: slot === 'primary' ? fireModeLabel(w) : w.cat, selected: key === c[slot],
            lock: isWeaponUnlocked(w) ? '' : 'RANK ' + weaponUnlockLevel(w),
            onPick: () => { c[slot] = key; normalizeClass(c); this.saveClasses(); this.renderClassEditor(); },
            onPreview: () => this.renderWeaponStats(key),
          }));
        }
      }
    };
    mkWeaponList('primaryList', 'primary');
    mkWeaponList('secondaryList', 'secondary');

    // attachment picker: per slot-category rows for the equipped weapon,
    // click toggles (picking another in a category swaps it out)
    const mkAttachList = (elId, slot) => {
      const wrap = this.$(elId);
      wrap.replaceChildren();
      wrap.onmouseleave = () => this.renderKitStats();
      const def = WEAPONS[c[slot]];
      const picked = c.attachments[slot];
      const without = cat => picked.filter(id => ATTACHMENTS[id] && ATTACHMENTS[id].slot !== cat);
      const equip = ids => {
        picked.splice(0, picked.length, ...ids);
        this.saveClasses(); this.renderClassEditor();
      };
      for (const cat of ATTACH_SLOTS) {
        const opts = Object.values(ATTACHMENTS).filter(a => a.slot === cat && attachmentAllowed(a, def))
          .sort((x, y) => unlockLevelOf(x) - unlockLevelOf(y));
        if (!opts.length) continue;
        wrap.append(this.listHead(cat, wrap.children.length ? '' : 'WEAPON LVL ' + currentWeaponLevel(c[slot])));
        if (cat === 'optic') {
          wrap.append(this.pickRow({
            name: def.defaultSight === 'fixedScope' ? 'FIXED 6× SCOPE' : 'IRON SIGHTS', tag: 'DEFAULT',
            selected: without('optic').length === picked.length,
            onPick: () => equip(without('optic')),
            onPreview: () => this.renderWeaponStats(c[slot], without('optic')),
          }));
        }
        for (const a of opts) {
          const on = picked.includes(a.id);
          const next = on ? without(cat) : [...without(cat), a.id];
          // #43: locked rows measure the gap — how far this weapon's own XP has
          // traveled toward that unlock level rides in the chip as a slim fill.
          const lockFrac = isAttachmentUnlocked(a, c[slot]) ? null : this.attachLockProgressFrac(c[slot], unlockLevelOf(a));
          wrap.append(this.pickRow({
            name: a.name, note: attachmentDesc(a), selected: on,
            lock: lockFrac === null ? '' : 'LVL ' + unlockLevelOf(a),
            lockFrac,
            onPick: () => equip(next),
            onPreview: () => this.renderWeaponStats(c[slot], on ? picked : next),
          }));
        }
        if (cat === 'optic' && picked.includes('acog')) {
          const row = document.createElement('div');
          row.className = 'reticle-row';
          row.innerHTML = '<span class="reticle-label">ACOG RETICLE</span>';
          const cur = c.attachments[slot + 'AcogReticle'] || 'cross';
          for (const rt of ACOG_RETICLES) {
            const chip = document.createElement('button');
            const isRtLocked = rt.unlockLevel > currentWeaponLevel(c[slot]);
            chip.className = 'reticle-style' + (rt.id === cur ? ' selected' : '') + (isRtLocked ? ' locked' : '');
            chip.textContent = rt.id === 'chevron' ? '^' : '+';
            chip.title = rt.name + (isRtLocked ? ' - WPN LVL ' + rt.unlockLevel : '');
            if (!isRtLocked) chip.onclick = () => {
              AudioSys.uiClick();
              c.attachments[slot + 'AcogReticle'] = rt.id;
              this.saveClasses(); this.renderClassEditor();
            };
            row.appendChild(chip);
          }
          wrap.appendChild(row);
        }
        // reticle color chips (#19b): only while an optic is equipped —
        // one shared pick per weapon, tints mounted optic reticles
        if (cat === 'optic' && picked.some(id => ['reddot', 'holo', 'acog'].includes(id))) {
          const row = document.createElement('div');
          row.className = 'reticle-row';
          row.innerHTML = '<span class="reticle-label">SIGHT COLOR</span>';
          const cur = c.attachments[slot + 'DotColor'] || 'red';
          for (const rc of RETICLE_COLORS) {
            const isColorLocked = !isUnlocked(rc, profileLevel, c[slot]);
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'reticle-chip' + (rc.id === cur ? ' selected' : '') + (isColorLocked ? ' locked' : '');
            chip.style.background = '#' + rc.hex.toString(16).padStart(6, '0');
            chip.title = rc.name + (isColorLocked ? ' - WPN LVL ' + rc.unlockLevel : '');
            if (!isColorLocked) chip.onclick = () => {
              AudioSys.uiClick();
              c.attachments[slot + 'DotColor'] = rc.id;
              this.saveClasses(); this.renderClassEditor();
            };
            row.appendChild(chip);
          }
          wrap.appendChild(row);
        }
        // laser color chips (#19c): only while a laser is equipped, same
        // mechanism as the reticle row
        if (cat === 'laser' && picked.includes('laser')) {
          const row = document.createElement('div');
          row.className = 'reticle-row';
          row.innerHTML = '<span class="reticle-label">LASER COLOR</span>';
          const cur = c.attachments[slot + 'LaserColor'] || 'green';
          for (const lc of LASER_COLORS) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'reticle-chip' + (lc.id === cur ? ' selected' : '');
            chip.style.background = '#' + lc.hex.toString(16).padStart(6, '0');
            chip.title = lc.name;
            chip.onclick = () => {
              AudioSys.uiClick();
              c.attachments[slot + 'LaserColor'] = lc.id;
              this.saveClasses(); this.renderClassEditor();
            };
            row.appendChild(chip);
          }
          wrap.appendChild(row);
        }
      }
    };
    mkAttachList('primaryAttach', 'primary');
    mkAttachList('secondaryAttach', 'secondary');
    this.renderKitStats();

    for (const tier of [1, 2, 3]) {
      this.$('perk' + tier + 'List').replaceChildren(...PERKS[tier].map(p => this.pickRow({
        name: p.name, note: p.desc, kind: 'tall', selected: c.perks[tier - 1] === p.id,
        lock: lockedAccount(p) ? 'LVL ' + unlockLevelOf(p) : '',
        onPick: () => { c.perks[tier - 1] = p.id; commit(); },
      })));
    }

    // #16a: equipment pickers — a per-slot throwable (from THROWABLES) or NONE.
    for (const slot of ['lethal', 'tactical']) {
      const cur = c[slot] || 'none';
      const rows = Object.entries(THROWABLES).filter(([, t]) => t.slot === slot)
        .sort((x, y) => unlockLevelOf(x[1]) - unlockLevelOf(y[1]))
        .map(([id, t]) => this.pickRow({
          name: t.name + (t.count > 1 ? ' ×' + t.count : ''), note: GEAR_NOTES[id], kind: 'tall', selected: id === cur,
          lock: lockedAccount(t) ? 'LVL ' + unlockLevelOf(t) : '',
          onPick: () => { c[slot] = id; commit(); },
        }));
      rows.push(this.pickRow({ name: 'NONE', selected: cur === 'none', onPick: () => { c[slot] = 'none'; commit(); } }));
      this.$(slot + 'List').replaceChildren(...rows);
    }

    // P68/P69: three killstreak slots by default; ARSENAL permits four.
    const slotMax = streakSlotLimit(c);
    const streaks = c.killstreaks || [];
    this.$('streakLabel').textContent = 'KILLSTREAKS (' + streaks.length + '/' + slotMax + ')';
    this.$('streakList').replaceChildren(...KILLSTREAK_ORDER.filter(id => KILLSTREAKS[id]?.selectable).map(id => {
      const ks = KILLSTREAKS[id];
      const kills = Math.max(2, ks.kills - (c.perks.includes('hardline') ? 1 : 0));
      return this.pickRow({
        name: ks.name, note: kills + ' kills · ' + GEAR_NOTES[id], kind: 'tall', selected: streaks.includes(id),
        lock: lockedAccount(ks) ? 'LVL ' + unlockLevelOf(ks) : '',
        onPick: () => {
          const idx = streaks.indexOf(id);
          if (idx >= 0) {
            if (streaks.length > 1) streaks.splice(idx, 1);
          } else {
            if (streaks.length >= slotMax) streaks.shift();
            streaks.push(id);
          }
          commit();
        },
      });
    }));
  },

  renderKitStats() {
    const c = this.classes[this.editIdx];
    this.renderWeaponStats(this.$('secondaryKit').hidden ? c.primary : c.secondary);
  },

  // Bars show the previewed weapon or attachment set; the coloured end marks
  // what would change against the equipped setup.
  renderWeaponStats(key, attachments) {
    const c = this.classes[this.editIdx];
    const slot = WEAPONS[key].slot;
    const equipped = resolveWeaponDef(c[slot], c.attachments[slot]);
    const w = key === c[slot] ? resolveWeaponDef(key, attachments || c.attachments[slot]) : WEAPONS[key];
    const ammo = w.perShotReload ? `${w.mag + w.reserve} ARROW QUIVER` : `${w.mag} RND MAG`;
    const before = weaponStatBars(equipped);
    const pct = v => Math.round(Math.max(0, v) * 100);
    this.$('weaponStats').innerHTML = `<div class="stat-title"><strong>${w.name}</strong>
      <span>${w.cat} &middot; ${fireModeLabel(w)} &middot; ${ammo}</span>
      ${key === c[slot] ? '' : `<em>vs ${equipped.name}</em>`}</div>` +
      weaponStatBars(w).map(([label, val], i) => {
        const now = pct(val), was = pct(before[i][1]), diff = now - was;
        const low = Math.min(now, was);
        return `<div class="stat-row"><div class="s-label">${label}</div>
          <div class="stat-bar"><div style="width:${low}%"></div><i class="${diff > 0 ? 'up' : 'down'}" style="width:${Math.abs(diff)}%"></i></div>
          <span class="s-value ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff ? (diff > 0 ? '+' : '−') + Math.abs(diff) : now}</span></div>`;
      }).join('');
  },

  // ---------- spawn screen ----------
  renderSpawnScreen(deathInfo, intel) {
    this.renderControlHints();
    this.$('btnSpawnBack').classList.toggle('hidden', !MAIN.canReturnToMapSelect());
    this.$('deathInfo').classList.toggle('hidden', !deathInfo);
    this.$('killedByText').textContent = deathInfo || '';
    // #15: extra KILLED BY intel line — the killer's condition when you died
    const el = this.$('killedIntel');
    el.textContent = intel || '';
    el.classList.toggle('hidden', !intel);
    // #51: consume one pending streak-loss tell into the card, exactly once;
    // any other render leaves the line hidden so a streakless death stays quiet
    const lostLine = this.$('streakLostLine');
    if (this._streakLostPending) {
      this.clearStreakLost();
      lostLine.classList.remove('hidden', 'show');
      void lostLine.offsetWidth; // restart the fade for back-to-back deaths
      lostLine.classList.add('show');
    } else {
      lostLine.classList.add('hidden');
      lostLine.classList.remove('show');
    }
    this.$('btnDeploy').textContent = MAIN.isPaused() ? 'RESUME' : 'DEPLOY';
    this.$('spawnTitle').textContent = MAIN.isPaused() ? 'NEXT RESPAWN' :
      deathInfo ? 'CHANGE LOADOUT' : 'CHOOSE LOADOUT';
    const { mapId, mode, ladder, tier } = MAIN.matchInfo();
    this.$('spawnLocation').textContent = [MAP_NAMES[mapId], mode.name].filter(Boolean).join(' / ');
    this.$('spawnBackdrop').className = mapId + '-art';
    const wrap = this.$('spawnClasses');
    wrap.replaceChildren();
    this.$('btnChangeClass').classList.toggle('hidden', !!ladder);
    this.$('btnSpawnEdit').classList.toggle('hidden', !!ladder);
    if (ladder) {
      this.$('spawnTitle').textContent = 'WEAPON LADDER';
      const steps = document.createElement('ol');
      steps.className = 'ladder';
      ladder.forEach((name, i) => {
        const step = document.createElement('li');
        step.textContent = name;
        if (i === tier) step.setAttribute('aria-current', 'step');
        steps.append(step);
      });
      wrap.append(steps);
      return;
    }
    const unlocked = Profile.daringDavidUnlocked();
    if (!unlocked && this.selectedClass === DARING_DAVID_INDEX) this.selectedClass = 0;
    const choices = [...this.classes, DARING_DAVID];
    const list = document.createElement('div');
    const detail = document.createElement('dl');
    detail.setAttribute('aria-live', 'polite');
    wrap.append(list, detail);

    const select = index => {
      this.selectedClass = index;
      Array.from(list.children).forEach((button, i) => button.setAttribute('aria-pressed', i === index));
      const c = choices[index];
      // The fixed reward preset bypasses normal class unlocks and sanitization.
      const equipment = [c.lethal, c.tactical].filter(k => k && k !== 'none' && THROWABLES[k]);
      const attached = slot => (c.attachments?.[slot] || []).filter(id => ATTACHMENTS[id]).map(id => ATTACHMENTS[id].name);
      const rows = [
        ['Primary', [WEAPONS[c.primary].name], attached('primary')],
        ['Secondary', [WEAPONS[c.secondary].name], attached('secondary')],
        ['Perks', c.perks.map(id => perkById(id)?.name || id)],
        ['Equipment', equipment.map(k => THROWABLES[k].name + ' ×' + THROWABLES[k].count)],
        ['Killstreaks', KILLSTREAK_ORDER.filter(k => c.killstreaks.includes(k)).map(k => KILLSTREAKS[k].name)],
      ];
      detail.replaceChildren();
      for (const [label, values, extras] of rows) {
        const term = document.createElement('dt');
        term.textContent = label;
        const desc = document.createElement('dd');
        if (extras) {
          desc.className = 'weapon';
          desc.textContent = values[0];
        }
        for (const value of extras || (values.length ? values : ['None'])) {
          const chip = document.createElement('span');
          chip.className = 'chip';
          chip.textContent = value;
          desc.append(chip);
        }
        detail.append(term, desc);
      }
      this.$('btnSpawnEdit').classList.toggle('hidden', index === DARING_DAVID_INDEX);
    };
    choices.forEach((c, i) => {
      const button = document.createElement('button');
      button.className = 'spawn-class';
      const title = document.createElement('strong');
      title.textContent = c.name;
      const subtitle = document.createElement('span');
      subtitle.textContent = WEAPONS[c.primary].name + ' / ' + WEAPONS[c.secondary].name;
      if (i === DARING_DAVID_INDEX && !unlocked) {
        const progress = Profile.daringDavidProgress();
        button.disabled = true;
        title.textContent += '  ·  LOCKED';
        subtitle.textContent = c.unlockDesc + ' (' + progress.got + '/' + progress.total + ')';
        button.title = 'Remaining: ' + progress.missing.map(m => MAP_NAMES[m] || m).join(', ');
      }
      if (i < this.classes.length) {
        const key = document.createElement('kbd');
        key.textContent = i + 1;
        button.append(key);
      }
      button.append(title, subtitle);
      button.ondblclick = () => this.$('btnDeploy').click();
      button.onclick = () => { AudioSys.uiClick(); select(i); };
      list.append(button);
    });
    select(this.selectedClass);
  },

  setRespawnCountdown(t) {
    const el = this.$('respawnCountdown');
    const btn = this.$('btnDeploy');
    if (t > 0) {
      el.textContent = isFinite(t) ? 'RESPAWN IN ' + Math.ceil(t) : 'WAITING FOR ROUND END';
      btn.disabled = true;
    } else {
      el.textContent = '';
      btn.disabled = false;
    }
  },

  showKillCam(killerName, weaponName, seconds) {
    this.$('killCamKiller').textContent = killerName || 'UNKNOWN';
    this.$('killCamWeapon').textContent = weaponName || '';
    this.updateKillCam(seconds || 0);
    this.hideKillCamYouMarker();
    this.$('killCam').classList.remove('hidden');
    this.$('hud').classList.add('replay');
  },

  updateKillCam(seconds) {
    const el = this.$('killCamTimer');
    if (el) el.textContent = 'RESPAWN IN ' + Math.max(0, Math.ceil(seconds));
  },

  hideKillCam() {
    const el = this.$('killCam');
    if (el) el.classList.add('hidden');
    this.$('hud').classList.remove('replay');
    this.hideKillCamYouMarker();
  },

  updateKillCamYouMarker(x, y, visible) {
    const el = this.$('killCamYouMarker');
    if (!el) return;
    if (!visible) {
      el.classList.add('hidden');
      return;
    }
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.classList.remove('hidden');
  },

  hideKillCamYouMarker() {
    const el = this.$('killCamYouMarker');
    if (el) el.classList.add('hidden');
  },

  // ---------- HUD ----------
  teamClass(team) {
    return team === 'tf' || team === 'sp' ? team : 'ffa';
  },

  killfeed(killerName, killerTeam, victimName, victimTeam, weaponName, headshot, mine) {
    const feed = this.$('killfeed');
    const div = document.createElement('div');
    div.className = 'kf-entry' + (mine ? ' mine' : '');
    // Free-for-all has no team colors, so your own name takes the friendly one.
    const side = (name, team) => name === 'YOU' ? 'tf' : this.teamClass(team);
    div.innerHTML = `<span class="kf-${side(killerName, killerTeam)}">${killerName}</span>
      <span class="kf-weap"> [${weaponName}${headshot ? ' <span class="kf-hs">&#9678;</span>' : ''}] </span>
      <span class="kf-${side(victimName, victimTeam)}">${victimName}</span>`;
    feed.prepend(div);
    while (feed.children.length > 5) feed.removeChild(feed.lastChild);
    setTimeout(() => { div.style.opacity = '0'; }, 4200);
    setTimeout(() => { if (div.parentNode) div.parentNode.removeChild(div); }, 5000);
  },

  // #34: one definition of "low ammo" so the amber tint (#ammoCount.low),
  // the dry-click edge, and the RELOAD prompt all flip on the same round —
  // a quarter of the full mag with a floor of 3 for hand-sized magazines.
  lowAmmoBand(defMag) { return Math.max(3, defMag * 0.2); },

  // Called every frame — only touch the DOM when a value actually changed.
  _hudCache: {},
  updateHud(p, weapon, state) {
    const c = this._hudCache;
    if (c.mag !== state.mag) { c.mag = state.mag; this.$('ammoMag').textContent = state.mag; }
    if (c.reserve !== state.reserve) { c.reserve = state.reserve; this.$('ammoReserve').textContent = state.reserve; }
    // #31: an empty reserve reads as plainly as a full one in dim gray — mark it
    // amber with one soft pulse at the moment of hitting zero. Bottomless mags
    // and hand-loaded guns have no reserve economy to mark, and throwing weapons
    // (tomahawk) reload by retrieval, not by counting rounds.
    const dry = state.reserve <= 0 && !state.bottomless && !weapon.perShotReload && !weapon.throwWeapon;
    if (c.dry !== dry) {
      c.dry = dry;
      const el = this.$('ammoReserve');
      el.classList.toggle('dry', dry);
      el.classList.remove('pulse');
      if (dry && !this.settings.reducedMotion) { void el.offsetWidth; el.classList.add('pulse'); }
    }
    if (c.weapon !== weapon.name) { c.weapon = weapon.name; this.$('weaponName').textContent = weapon.name; }
    const mode = fireModeLabel(weapon);
    if (c.mode !== mode) { c.mode = mode; this.$('fireMode').textContent = mode; }
    const low = state.mag < weapon.mag && state.mag <= this.lowAmmoBand(weapon.mag);
    if (c.low !== low) {
      const droppingUnder = low && !c.low; // false->true edge: the mag just crossed under a quarter
      c.low = low;
      this.$('ammoCount').classList.toggle('low', low);
      // #22: one dry click as the counter drops into the low band. Reload or a
      // weapon swap restores a fresh mag, which clears the edge and re-arms it.
      // Throw weapons and hand-loading crossbows are excluded — their empties
      // already click on the trigger pull itself.
      if (droppingUnder && !weapon.throwWeapon && !weapon.perShotReload) AudioSys.dry();
    }
    // #46: while a thrown axe is out of hand — mag 0 on a throw weapon means
    // exactly that, in flight or waiting to be walked back over — the ammo
    // block carries an amber THROWN chip instead of looking like a plain 0.
    // The retrieval refill sets mag back to 1 and this hides on that frame.
    const thrown = !!weapon.throwWeapon && state.mag === 0;
    if (c.thrown !== thrown) {
      c.thrown = thrown;
      this.$('thrownTag').classList.toggle('hidden', !thrown);
    }
    // #16a: two equipment counters — lethal + tactical. An unequipped
    // (null) slot hides entirely; the kind is part of the cache key so a
    // class change relabels it (frag→none, stun→smoke, etc.)
    const lethalKey = (p.equip || 'none') + ':' + p.equipLeft + ':' + this.codeFor('lethal');
    if (c.lethalKey !== lethalKey) {
      c.lethalKey = lethalKey;
      const el = this.$('grenadeCount');
      if (p.equip) {
        el.textContent = THROWABLES[p.equip].name + ' ×' + p.equipLeft + '  [' + this.bindLabel('lethal') + ']';
        el.classList.toggle('none', p.equipLeft <= 0);
        el.classList.remove('hidden');
      } else el.classList.add('hidden');
    }
    const tacKey = (p.equipTac || 'none') + ':' + p.equipTacLeft + ':' + this.codeFor('tactical');
    if (c.tacKey !== tacKey) {
      c.tacKey = tacKey;
      const el = this.$('tacCount');
      if (p.equipTac) {
        el.textContent = THROWABLES[p.equipTac].name + ' ×' + p.equipTacLeft + '  [' + this.bindLabel('tactical') + ']';
        el.classList.toggle('none', p.equipTacLeft <= 0);
        el.classList.remove('hidden');
      } else el.classList.add('hidden');
    }
    // #39: holding a cookable lethal burns the fuse in hand — while it runs,
    // the line under the counter shows live seconds and an amber drain bar so a
    // late release doesn't eat you. Only kinds that actually burn count here;
    // noCookOff gear holds a fixed fuse from release, so a countdown would lie.
    const cookFuse = p.cookSlot === 'lethal' && p.cooking !== null &&
      THROWABLES[p.cookKind] && !THROWABLES[p.cookKind].noCookOff;
    const fw = this.$('fuseWrap');
    if (cookFuse) {
      const frac = Math.max(0, Math.min(1, p.cooking / THROWABLES[p.cookKind].fuse));
      fw.classList.add('lit');
      if (!this.settings.reducedMotion && !fw.classList.contains('glow')) fw.classList.add('glow');
      this.$('fuseSecs').textContent = Math.max(0, p.cooking).toFixed(1);
      this.$('fuseBar').style.width = (frac * 100).toFixed(1) + '%';
    } else if (fw.classList.contains('lit')) {
      fw.classList.remove('lit', 'glow');
    }
    if (c.hp !== p.hp) {
      c.hp = p.hp;
      this.$('healthValue').textContent = Math.max(0, Math.ceil(p.hp));
      const hb = this.$('healthBar');
      hb.style.width = Math.max(0, p.hp) + '%';
      hb.style.background = p.hp > 55 ? '#80e7c4' : p.hp > 25 ? '#ffbc50' : '#ff735e';
      this.$('vignette').style.opacity = p.hp < 100 ? Math.min(0.9, (100 - p.hp) / 90) * (p.hp < 40 ? 1 : 0.6) : 0;
    }
    // #42: out-of-combat regen heals 42/s once player.sinceDamage passes 4 — in
    // silence, so a retreated player can't tell it from a pickup or perk. While
    // healing runs, tag the health block REGENERATING and fire one soft pulse on
    // the bar at each engagement's threshold crossing; damage or a full heal ends
    // the cue, and reduced motion suppresses both halves outright.
    const healing = p.alive && p.hp > 0 && p.hp < 100 && p.sinceDamage > 4;
    if (c.healing !== healing) {
      c.healing = healing;
      this.$('vitals').classList.toggle('regenerating', healing && !this.settings.reducedMotion);
      if (healing) this.regenStartPulse(); // RM early-returns inside
    }
    // #38: the vitals strip's stamina line had never been wired up — draw it
    // from player.stamina, and mark the exhaustion lockout: amber held while
    // winded, one soft flash at the moment sprint hard-locks out.
    const st = Math.max(0, Math.min(1, p.stamina));
    if (c.stam !== st) { c.stam = st; this.$('sprintBar').style.width = (st * 100).toFixed(1) + '%'; }
    const winded = p.winded;
    if (c.winded !== winded) {
      c.winded = winded;
      this.$('sprintWrap').classList.toggle('locked', winded);
      if (winded) this.sprintLockoutPulse();
    }
    // #24: critical-health warning — under 25% HP a red pulse rides the screen
    // edges and a slow heartbeat loops until healed or killed. Reduced motion
    // drops both cues (the base vignette and the red health bar still carry it).
    const crit = p.alive && p.hp > 0 && p.hp <= 25 && !this.settings.reducedMotion;
    if (c.crit !== crit) {
      c.crit = crit;
      this.$('vignette').classList.toggle('critical', crit);
      if (crit) AudioSys.heartbeatStart(); else AudioSys.heartbeatStop();
    }
    // Live zoom readout belongs only to the adjustable final-tier scope.
    const zoomTxt = (weapon.variableZoom && p.adsAmt > 0.5) ? p.zoomLevel.toFixed(1) + '×' : '';
    if (c.zoom !== zoomTxt) {
      c.zoom = zoomTxt;
      const el = this.$('zoomLevel');
      el.textContent = zoomTxt;
      el.classList.toggle('hidden', !zoomTxt);
    }
  },

  // #24: hard-stop the critical-health cues (death, nuke, match end). The next
  // false->true HP edge re-arms them for a fresh life.
  clearCritical() {
    AudioSys.heartbeatStop();
    this.$('vignette').classList.remove('critical');
    this._hudCache.crit = false;
  },

  // Reload progress, or a prompt when the magazine needs attention.
  updateReload(p, state) {
    const reloading = p.reloadT > 0;
    // #33: per-shot guns (crossbow) hand-load one round at a time — their
    // re-cock gets its own "drawing" tell instead of looking like a magazine swap.
    const drawing = reloading && !!state.def.perShotReload;
    const low = state.mag <= this.lowAmmoBand(state.def.mag) && state.mag < state.def.mag;
    const mode = reloading ? (drawing ? 'DRAWING BOLT' : 'RELOADING') : state.def.perShotReload || state.bottomless ? '' :
      !state.mag && !state.reserve ? 'NO AMMO' : !state.reserve ? '' :
      !state.mag || low ? '[' + this.bindLabel('reload') + ']  RELOAD' : '';
    const c = this._hudCache;
    if (c.reload !== mode) {
      c.reload = mode;
      const el = this.$('reloadHint');
      el.classList.toggle('hidden', !mode);
      el.classList.toggle('active', reloading);
      el.classList.toggle('empty', !reloading && !state.mag);
      el.classList.toggle('draw', drawing);
      this.$('reloadText').textContent = mode;
    }
    if (reloading && p.reloadDuration)
      this.$('reloadBar').style.transform = 'scaleX(' + (1 - p.reloadT / p.reloadDuration).toFixed(3) + ')';
  },

  // Kills toward the next unearned streak on this life (null hides it).
  updateNextStreak(name, kills, needed) {
    const c = this._hudCache, key = name && name + kills + '/' + needed;
    if (c.nextStreak === key) return;
    c.nextStreak = key;
    const el = this.$('nextStreak');
    el.classList.toggle('hidden', !name);
    if (!name) return;
    this.$('nextStreakName').textContent = name;
    this.$('nextStreakCount').textContent = kills + '/' + needed;
    this.$('nextStreakPips').replaceChildren(...Array.from({ length: needed }, (_, i) => {
      const pip = document.createElement('i');
      if (i < kills) pip.className = 'on';
      return pip;
    }));
  },

  // #51: a death zeroed an in-progress killstreak — one brief red tell so the
  // wipe reads instead of silently vanishing. The tag flashes at the moment of
  // death (the killcam keeps the HUD up, so it's usually seen mid-replay);
  // renderSpawnScreen turns the pending flag into the 'STREAK LOST' line on
  // the death card itself, where it fades out while the screen stays up.
  _streakLostPending: false,
  _slFlashT: null,
  streakLost() {
    this._streakLostPending = true;
    const tag = this.$('nextStreak');
    tag.classList.remove('lost', 'rm');
    void tag.offsetWidth; // restart the flash for back-to-back deaths
    tag.classList.add('lost');
    if (this.settings.reducedMotion) tag.classList.add('rm'); // color-only cue
    clearTimeout(this._slFlashT);
    this._slFlashT = setTimeout(() => tag.classList.remove('lost', 'rm'), 800);
  },
  clearStreakLost() { this._streakLostPending = false; },

  // #26: spawn-protection readout — takes seconds remaining (not a boolean);
  // the slim amber block + countdown show while protect is up and vanish the
  // instant it ends, whether by firing or by the 3 s lapse. Driven every frame
  // from main.js with player.spawnProtectT.
  setProtected(secs) {
    const t = secs > 0 ? secs : 0, on = t > 0;
    if (this._hudCache.shield !== on) {
      this._hudCache.shield = on;
      this.$('vitals').classList.toggle('shielded', on);
      this.$('shieldTimer').classList.toggle('hidden', !on);
    }
    if (!on) return;
    // the bar drains left-to-right across the full 3 s window
    const frac = Math.min(1, t / 3);
    this.$('shieldBar').style.transform = 'scaleX(' + frac.toFixed(3) + ')';
    this.$('shieldSecs').textContent = String(Math.ceil(t));
  },

  // #36: a reload just seated its fresh magazine — one brief bright tick on the
  // round counter so "done" lands even if you weren't watching it drain. The
  // self-clearing timeout keeps the class from lingering into the next shot;
  // reduced motion stays fully silent.
  reloadDoneTick() {
    if (this.settings.reducedMotion) return;
    const el = this.$('ammoMag');
    el.classList.remove('tick');
    void el.offsetWidth; // restart the animation on every completion
    el.classList.add('tick');
    clearTimeout(this._reloadTickT);
    this._reloadTickT = setTimeout(() => el.classList.remove('tick'), 450);
  },

  // #37: the drawn weapon just changed mid-match — one brief amber highlight on
  // the name and ammo block so a crosshair-focused eye catches the new gun.
  // Reduced motion keeps only the color hold, never the animation.
  weaponSwapTell() {
    const name = this.$('weaponName'), count = this.$('ammoCount');
    const rm = this.settings.reducedMotion;
    for (const el of [name, count]) {
      el.classList.remove('swapflash', 'swapanim');
      void el.offsetWidth; // restart the highlight on every swap
      el.classList.add('swapflash');
      if (!rm) el.classList.add('swapanim');
    }
    clearTimeout(this._swapT);
    this._swapT = setTimeout(() => {
      name.classList.remove('swapflash', 'swapanim');
      count.classList.remove('swapflash', 'swapanim');
    }, 800);
  },

  // #38: sprint just hard-locked out — one soft flash on the stamina line marks
  // the moment; reduced motion keeps only the amber hold.
  sprintLockoutPulse() {
    if (this.settings.reducedMotion) return;
    const el = this.$('sprintBar');
    el.classList.remove('pulse');
    void el.offsetWidth; // restart the flash on every lockout edge
    el.classList.add('pulse');
  },

  // #42: regen just started (sinceDamage crossed the threshold below full HP) —
  // one brief soft green pulse on the health bar marks the moment; the sustained
  // REGENERATING tag is a class, this only ticks the start. The self-clearing
  // timeout keeps the class from lingering into the next engagement; reduced
  // motion stays fully silent.
  regenStartPulse() {
    if (this.settings.reducedMotion) return;
    const el = this.$('healthBar');
    el.classList.remove('healpulse');
    void el.offsetWidth; // restart the pulse on every threshold crossing
    el.classList.add('healpulse');
    clearTimeout(this._regenPulseT);
    this._regenPulseT = setTimeout(() => el.classList.remove('healpulse'), 550);
  },

  // XP earned in quick succession adds up in one popup beside the crosshair.
  showXp(xp) {
    if (!xp) return;
    const el = this.$('xpPop');
    this._xpSum = (el.classList.contains('hidden') ? 0 : this._xpSum) + xp;
    el.textContent = '+' + this._xpSum;
    el.classList.remove('hidden', 'bump');
    void el.offsetWidth; // restart the bump for each award
    el.classList.add('bump');
    clearTimeout(this._xpT);
    this._xpT = setTimeout(() => el.classList.add('hidden'), 1400);
  },

  updateFragDanger(info) {
    const c = this._hudCache;
    const el = this.$('fragDanger');
    if (!info) {
      if (c.fragDanger !== 'hidden') {
        c.fragDanger = 'hidden';
        el.classList.add('hidden');
        el.classList.remove('urgent');
      }
      return;
    }
    const dist = Math.max(0, Math.round(info.distance));
    const name = info.name || 'FRAG'; // P42: semtex arrows read SEMTEX
    const key = name + ':' + dist + ':' + info.angle.toFixed(2) + ':' + (info.urgent ? 1 : 0);
    if (c.fragDanger === key) return;
    c.fragDanger = key;
    el.style.setProperty('--frag-angle', info.angle.toFixed(3) + 'rad');
    el.querySelector('.frag-label').textContent = name + ' ' + dist + 'm';
    el.classList.toggle('urgent', info.urgent);
    el.classList.remove('hidden');
  },

  // Friendly care-package locator: directional arrow + live distance, styled
  // gold vs the frag danger's red. Mirrors updateFragDanger's cache/DOM gating.
  updateCarePackageLocator(info) {
    const c = this._hudCache;
    const el = this.$('carePkgLoc');
    if (!el) return;
    if (!info) {
      if (c.carePkgLoc !== 'hidden') { c.carePkgLoc = 'hidden'; el.classList.add('hidden'); }
      return;
    }
    const dist = Math.max(0, Math.round(info.distance));
    const key = dist + ':' + info.angle.toFixed(2) + ':' + (info.landed ? 1 : 0);
    if (c.carePkgLoc === key) return;
    c.carePkgLoc = key;
    el.style.setProperty('--care-angle', info.angle.toFixed(3) + 'rad');
    el.querySelector('.care-label').textContent = (info.landed ? 'CARE PKG ' : 'INBOUND ') + dist + 'm';
    el.classList.remove('hidden');
  },

  // #55: tomahawk/knife pickup locator — the care-package locator's arrow +
  // distance language in amber, matching the THROWN chip's state cue.
  updateAxeLocator(info) {
    const c = this._hudCache;
    const el = this.$('axeLoc');
    if (!el) return;
    if (!info) {
      if (c.axeLoc !== 'hidden') { c.axeLoc = 'hidden'; el.classList.add('hidden'); }
      return;
    }
    const dist = Math.max(0, Math.round(info.distance));
    const key = dist + ':' + info.angle.toFixed(2) + ':' + info.kind;
    if (c.axeLoc === key) return;
    c.axeLoc = key;
    el.style.setProperty('--axe-angle', info.angle.toFixed(3) + 'rad');
    el.querySelector('.axe-label').textContent =
      (info.kind === 'knife' ? 'KNIFE ' : 'AXE ') + dist + 'm';
    el.classList.remove('hidden');
  },

  updateModeLabels(mode, scoreLimit) {
    if (!mode) return;
    if (mode.structure === 'ffa') {
      const tfName = document.querySelector('#scorebar .team-score.tf .tname');
      const spName = document.querySelector('#scorebar .team-score.sp .tname');
      if (tfName) tfName.textContent = 'YOU';
      if (spName) spName.textContent = 'LEADER';
      const obj = this.$('objText');
      if (obj) obj.textContent = mode.goalText || `${mode.name} — ${mode.hudGoal || 'FIRST TO'} ${scoreLimit}`;
      return;
    }
    const teams = mode.teams || [];
    const left = teams[0] || 'tf', right = teams[1] || 'sp';
    const labels = mode.teamLabels || {};
    const leftName = labels[left] || left.toUpperCase();
    const rightName = labels[right] || right.toUpperCase();
    const tfName = document.querySelector('#scorebar .team-score.tf .tname');
    const spName = document.querySelector('#scorebar .team-score.sp .tname');
    if (tfName) tfName.textContent = leftName;
    if (spName) spName.textContent = rightName;
    const obj = this.$('objText');
    if (obj) obj.textContent = mode.goalText || `${mode.name} — ${mode.hudGoal || 'FIRST TO'} ${scoreLimit}`;
  },

  updateScores(mode, scores, timeLeft, combatants) {
    const c = this._hudCache;
    let tf, sp;
    if (mode && mode.structure === 'ffa') {
      const ranked = (combatants || []).slice().sort((a, b) =>
        ((scores[b.team] || 0) - (scores[a.team] || 0)) ||
        (b.kills - a.kills) || ((a.deaths || 0) - (b.deaths || 0)) || a.name.localeCompare(b.name));
      const me = (combatants || []).find(x => x.isPlayer);
      tf = me ? scores[me.team] || me.kills || 0 : 0;
      sp = ranked.length ? scores[ranked[0].team] || ranked[0].kills || 0 : 0;
    } else {
      const teams = (mode && mode.teams) || ['tf', 'sp'];
      tf = scores[teams[0]] || 0;
      sp = scores[teams[1]] || 0;
    }
    const goal = mode && mode.scoreSource === 'gunLadder' ? GUN_LADDER.length : this.settings.scoreLimit;
    for (const [key, id, value] of [['tf', 'scoreTF', tf], ['sp', 'scoreSP', sp]]) {
      const scored = c[key] !== undefined && c[key] !== value; // a real award, not the first paint
      if (c[key] === value && c.goal === goal) continue;
      c[key] = value;
      this.$(id).textContent = value;
      this.$(id).parentElement.style.setProperty('--won', Math.min(100, 100 * value / goal) + '%');
      if (scored) this.pulseScore(key); // #27: flash the side that just scored
    }
    c.goal = goal;
    // #57: a shown side sitting one point from a kill limit carries its
    // match-point tag; gun game's ladder never fills against a kill limit,
    // so it stays dark, and crossing the limit clears the tag for good.
    const showMp = goal > 0 && !(mode && mode.scoreSource === 'gunLadder');
    this.setMatchPoint('tf', showMp && tf >= goal - 1 && tf < goal);
    this.setMatchPoint('sp', showMp && sp >= goal - 1 && sp < goal);
    let timer;
    if (!isFinite(timeLeft)) {
      timer = '∞';
    } else {
      const m = Math.floor(Math.max(0, timeLeft) / 60), s = Math.floor(Math.max(0, timeLeft) % 60);
      timer = m + ':' + String(s).padStart(2, '0');
    }
    const tEl = this.$('matchTimer');
    if (c.timer !== timer) { c.timer = timer; tEl.textContent = timer; }
    // final-minute warning: amber while under a minute left, pulsing unless
    // reduced motion is on; .final keeps its stronger red at 30 s and below.
    const warn = isFinite(timeLeft) && timeLeft <= 60;
    tEl.classList.toggle('warn', warn);
    tEl.classList.toggle('pulse', warn && !this.settings.reducedMotion);
    tEl.classList.toggle('final', timeLeft <= 30);
  },

  // #27: one-shot flash on the segment that just scored; reduced motion drops
  // the scale and keeps only the brightness cue (.rm keyframes).
  pulseScore(key) {
    const el = document.querySelector('#scorebar .team-score.' + key);
    if (!el) return;
    el.classList.remove('pulse', 'rm');
    void el.offsetWidth; // restart the flash when scores move in quick succession
    el.classList.add('pulse');
    if (this.settings.reducedMotion) el.classList.add('rm'); // brightness cue only, no scale
  },

  // #57: match-point tag — amber "MATCH POINT" pinned above a scorebar side's
  // segment while that side sits one point from the limit (both sides can hold
  // it in FFA). Cached so the per-frame updateScores tick stays silent.
  setMatchPoint(key, on) {
    const el = document.querySelector('#scorebar .team-score.' + key + ' .mpTag');
    if (!el) return;
    const ck = 'mp' + key;
    const want = !!on;
    if (this._hudCache[ck] === want) return;
    this._hudCache[ck] = want;
    el.classList.toggle('hidden', !want);
  },

  showHitmarker(kill, headshot = false) {
    if (this.settings.reducedMotion) return; // #25: no flash under reduced motion
    const hm = this.$('hitmarker');
    hm.classList.remove('hidden');
    hm.classList.toggle('kill', !!kill);
    hm.classList.toggle('headshot', headshot);
    clearTimeout(this._hmT);
    this._hmT = setTimeout(() => hm.classList.add('hidden'), kill ? 160 : 90);
  },

  showInvulnerableHit() {
    const el = this.$('invulnMarker');
    el.classList.remove('hidden');
    clearTimeout(this._invulnT);
    this._invulnT = setTimeout(() => el.classList.add('hidden'), 120);
  },

  // killstreak announce banner at the top of the screen — earned
  // ("UAV READY — PRESS [G]") and deployed ("UAV ONLINE") both flow through it
  showStreakBanner(text) {
    const el = this.$('streakBanner');
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(this._sbT);
    this._sbT = setTimeout(() => el.classList.add('hidden'), 2500);
  },

  // reward feed under the killfeed — a short-lived log of notable plays:
  // streaks earned/deployed, care packages claimed, revenge kills, first
  // blood. Tones: 'earn' (gold), 'bad' (red), '' = neutral orange accent.
  rewardFeed(text, tone = '') {
    const feed = this.$('rewardFeed');
    if (!feed) return;
    const div = document.createElement('div');
    div.className = 'rf-entry' + (tone ? ' rf-' + tone : '');
    div.textContent = text;
    feed.prepend(div); // newest on top, closest to the action
    while (feed.children.length > 4) feed.removeChild(feed.lastChild);
    setTimeout(() => { div.style.opacity = '0'; }, 3800);
    setTimeout(() => { if (div.parentNode) div.parentNode.removeChild(div); }, 4700);
  },

  clearRewardFeed() {
    const feed = this.$('rewardFeed');
    if (feed) feed.innerHTML = '';
  },

  // Special in-game banner the moment a nuke completes the Daring David unlock.
  // Lives in the HUD, so it clears itself when the nuke cinematic hides the HUD.
  showDaringUnlockBanner() {
    const el = this.$('daringBanner');
    el.innerHTML = 'CLASS UNLOCKED &mdash; DARING DAVID'
      + '<span class="db-sub">Nuke earned on every map on Veteran &middot; new class ready in Choose Loadout</span>';
    el.classList.remove('hidden');
    clearTimeout(this._ddT);
    this._ddT = setTimeout(() => el.classList.add('hidden'), 6000);
  },

  // tactical nuke countdown, big and red under the scorebar (null hides it);
  // called every frame while a nuke is inbound, so gate the DOM write
  _nukeSec: null,
  setNukeCountdown(sec) {
    if (sec === this._nukeSec) return;
    this._nukeSec = sec;
    const el = this.$('nukeCountdown');
    if (sec === null) { el.classList.add('hidden'); return; }
    el.textContent = '☢ TACTICAL NUKE INBOUND — ' + sec + ' ☢';
    el.classList.remove('hidden');
  },

  // stun whiteout: opacity driven per frame while the player is stunned
  // (main loop passes 0 when not — cache gates the DOM write)
  _stunV: 0,
  stunOverlay(v) {
    if (this.settings.reducedMotion) v = Math.min(v, 0.65); // same softening as the flashbang whiteout
    if (v === this._stunV) return;
    this._stunV = v;
    this.$('stunFlash').style.opacity = v;
  },

  // P48: flashbang whiteout. Full white while the remaining blind is above
  // 40% of its rolled duration (the "hold"), then a linear fade-out.
  updateFlash(flashT, flashMaxT) {
    const u = flashMaxT > 0 ? Math.max(0, flashT) / flashMaxT : 0;
    let v = u <= 0 ? 0 : u > 0.4 ? 1 : u / 0.4;
    // reduced motion softens the full-white snap — the state still reads at partial opacity
    if (this.settings.reducedMotion) v = Math.min(v, 0.65);
    if (v === this._flashV) return;
    this._flashV = v;
    this.$('flashWhite').style.opacity = v;
  },

  // detonation whiteout: snap to full white, then fade to reveal the end screen
  nukeFlash() {
    if (this.settings.reducedMotion) { this.clearNukeFlash(); return; } // no whiteout flash under reduced motion
    const el = this.$('nukeFlash');
    el.classList.remove('fade');
    el.classList.add('flash');
    void el.offsetWidth; // commit the full-white frame so the fade transitions from it
    el.classList.remove('flash');
    el.classList.add('fade');
  },
  clearNukeFlash() {
    this.$('nukeFlash').classList.remove('flash', 'fade');
  },

  // banked-killstreak selector under the minimap (null hides it)
  setJammed(on) { this.$('jamTag').classList.toggle('hidden', !on); },
  // #56: the jam tag's plain strip counts the window down while a jam is
  // live — refreshStreakTag only fires on start/end transitions, so the
  // per-frame seconds ride drawMinimap. null (or an expired window) resets
  // the text to the static strip so a fresh deploy never shows a stale count.
  setJamCountdown(sec) {
    const c = this._hudCache;
    if (sec === null || sec <= 0) {
      if (c.jamSec !== null) { c.jamSec = null; this.$('jamTag').textContent = 'COMMS JAMMED'; }
      return;
    }
    const s = Math.max(1, Math.ceil(sec));
    if (c.jamSec === s) return;
    c.jamSec = s;
    this.$('jamTag').textContent = 'COMMS JAMMED ' + s + 'S';
  },

  // #54: UAV uptime chip — amber "UAV nS" countdown while a friendly UAV
  // window is running; passing 0 hides it. Text-only, so reduced motion
  // needs no path.
  setUavChip(sec) {
    const el = this.$('uavChip');
    if (!sec) { el.classList.add('hidden'); return; }
    const text = 'UAV ' + sec + 'S';
    if (el.textContent !== text) el.textContent = text; // once per second, not per frame
    el.classList.remove('hidden');
  },

  setStreakTag(text) {
    const el = this.$('streakTag');
    if (text) {
      el.textContent = text;
      el.classList.remove('hidden');
    } else el.classList.add('hidden');
  },

  showKillMsg(text, streak = false) {
    const el = this.$('killMsg');
    el.textContent = text;
    el.classList.remove('hidden');
    el.classList.toggle('streak', streak);
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
    clearTimeout(this._kmT);
    this._kmT = setTimeout(() => { el.classList.add('hidden'); el.classList.remove('streak'); }, 2000);
  },

  // #28: the player's own chain gets an amber callout under the crosshair;
  // each chained kill re-pops it with the next label before it fades out.
  showMultiBanner(label) {
    const el = this.$('multiBanner');
    el.textContent = label;
    el.classList.remove('hidden', 'pop');
    void el.offsetWidth; // restart the pop for every chained kill
    el.classList.add('pop');
    clearTimeout(this._mbT);
    this._mbT = setTimeout(() => el.classList.add('hidden'), 1050);
  },

  // #30: gun-game tier change callout under the crosshair — amber upgrade,
  // red demotion, gold glow on ladder completion; quiet under reduced motion.
  showTierBanner(name, kind) {
    const el = this.$('tierBanner');
    if (this.settings.reducedMotion) { el.classList.add('hidden'); return; }
    el.textContent = name;
    el.classList.remove('hidden', 'pop', 'down', 'done');
    if (kind === 'down') el.classList.add('down');
    else if (kind === 'done') el.classList.add('done');
    void el.offsetWidth; // restart the pop even on a rapid double change
    el.classList.add('pop');
    clearTimeout(this._tbT);
    this._tbT = setTimeout(() => { el.classList.add('hidden'); el.classList.remove('pop'); }, 1150);
  },

  damageDirection(angle) {
    // #20: one wedge per recent hit direction — stacked (cap three) so hits
    // from different sides stay distinguishable, each fading on its own clock.
    const box = this.$('dmgIndicator');
    while (box.children.length >= 3) box.removeChild(box.firstElementChild);
    const w = document.createElement('div');
    w.className = 'dmgw';
    w.style.transform = `rotate(${angle}rad)`;
    box.appendChild(w);
    w.style.opacity = '0.9';
    setTimeout(() => { w.style.opacity = '0'; }, 350);
    setTimeout(() => { if (w.parentNode) w.parentNode.removeChild(w); }, 950);
  },

  // #20: respawn clears stale hit wedges immediately instead of waiting out fade.
  clearDamageWedges() {
    const box = this.$('dmgIndicator');
    while (box.firstChild) box.removeChild(box.firstChild);
  },

  // #21: damage you deal pops a floating number over the victim's screen position
  // at hit time; hits within ~300 ms merge into one running total, headshot chains
  // turn amber. The position projects once — the number rides its own fade.
  damageFloat(victim, dmg, headshot = false) {
    const box = this.$('dmgFloats');
    if (!box) return;
    const now = performance.now();
    const f = victim._dmgFloat;
    if (f && f.el.parentNode && now - f.t < 300) {
      f.total += dmg; f.t = now;
      f.crit = f.crit || !!headshot; // any headshot in the chain goes amber
      f.el.textContent = Math.round(f.total);
      f.el.classList.toggle('crit', f.crit);
      f.el.style.animation = 'none'; // restart the rise/fade for the merged total
      void f.el.offsetWidth;
      f.el.style.animation = '';
      clearTimeout(f.rmT);
      f.rmT = setTimeout(() => { if (f.el.parentNode) f.el.parentNode.removeChild(f.el); }, 1000);
      return;
    }
    const v = victim.pos.clone();
    v.y += 1.6; // float above the head, not inside the chest
    v.project(G.camera);
    if (v.z < -1 || v.z > 1) return; // behind the camera: nothing worth showing
    const pad = 30;
    const el = document.createElement('div');
    el.className = 'dfloat' + (headshot ? ' crit' : '');
    el.textContent = Math.round(dmg);
    el.style.left = Math.min(Math.max((v.x * .5 + .5) * window.innerWidth, pad), window.innerWidth - pad) + 'px';
    el.style.top = Math.min(Math.max((-v.y * .5 + .5) * window.innerHeight, pad), window.innerHeight - pad) + 'px';
    box.appendChild(el);
    victim._dmgFloat = {
      el, total: dmg, t: now, crit: !!headshot,
      rmT: setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 1000),
    };
  },

  // #21: respawn clears in-flight numbers; stale merge records fail the
  // parentNode guard above and simply spawn fresh next time.
  clearDamageFloats() {
    const box = this.$('dmgFloats');
    while (box.firstChild) box.removeChild(box.firstChild);
  },

  crosshairSpread(px, visible) {
    this._chT.style.transform = `translate(0px,${-px}px)`;
    this._chB.style.transform = `translate(0px,${px}px)`;
    this._chL.style.transform = `translate(${-px}px,0px)`;
    this._chR.style.transform = `translate(${px}px,0px)`;
    this.$('crosshair').style.opacity = visible ? 1 : 0;
  },

  // #44: while 2+ hostiles hold line of sight within ~25 m the crosshair goes
  // amber and a small xN chip pins beside it. The cue is static color/text —
  // nothing pulses or scales — so reduced motion needs no separate path.
  _threatN: -1,
  threatCount(n) {
    if (this._threatN === n) return;
    this._threatN = n;
    const hot = n >= 2;
    this.$('crosshair').classList.toggle('hot', hot);
    const el = this.$('chCount');
    if (hot) { el.textContent = 'x' + n; el.classList.remove('hidden'); }
    else el.classList.add('hidden');
  },

  // Standings best-first, the same order the match result uses.
  ranked(mode, combatants, scores) {
    const ffa = mode && mode.structure === 'ffa';
    return combatants.slice().sort((a, b) =>
      (ffa ? (scores[b.team] || 0) - (scores[a.team] || 0) : 0) ||
      (b.kills - a.kills) || ((a.deaths || 0) - (b.deaths || 0)) || a.name.localeCompare(b.name));
  },

  // #23: the match's most-fragged fighter — kills first, K/D as the tie-break
  // (same convention as the board sorts), name last for determinism. Nobody
  // with at least one kill means no callout at all.
  topFragger(combatants) {
    const all = combatants.slice().sort((a, b) =>
      (b.kills || 0) - (a.kills || 0) ||
      (b.kills || 0) / Math.max(1, b.deaths || 0) - (a.kills || 0) / Math.max(1, a.deaths || 0) ||
      a.name.localeCompare(b.name));
    return all[0] && (all[0].kills || 0) > 0 ? all[0] : null;
  },

  // One table per side, shared by the live scoreboard and the match recap.
  // shared match-stat readouts for the live scoreboard and the end recap
  accPct(c) { return c.shotsFired ? Math.round(100 * (c.hits || 0) / c.shotsFired) + '%' : '&mdash;'; },
  bestGun(c) { // argmax of per-weapon kills; insertion order breaks ties deterministically
    let g = null;
    for (const k in c._weaponKills) if (!g || c._weaponKills[k] > c._weaponKills[g]) g = k;
    return g || '&mdash;';
  },

  // Value of the active #18 sort column for one combatant (0 when unset)
  sbSortVal(c) {
    switch (this._sbSortCol) {
      case 'acc': return c.shotsFired ? c.hits / c.shotsFired : 0;
      case 'k':   return c.kills || 0;
      case 'd':   return c.deaths || 0;
      case 'a':   return c.assists || 0;
      case 'kd':  return (c.kills || 0) / Math.max(1, c.deaths || 0);
      case 'dmg': return c.dmgDealt || 0;
    }
    return 0;
  },

  renderBoards(wrap, mode, combatants, scores, frag = null) {
    const ffa = mode.structure === 'ffa';
    const ladder = mode.scoreSource === 'gunLadder';
    const all = this.ranked(mode, combatants, scores);
    // #23: the match recap hands in its top-fragger explicitly; the live board,
    // which passes no override, keeps badging whoever tops the standings.
    const best = frag || (all[0] && all[0].kills > 0 ? all[0] : null);
    // #18: header clicks re-rank the live board (desc, name tie-break); the
    // match recap always keeps the default standings order.
    const sortKey = wrap.id === 'sbBoards' ? this._sbSortCol : null;
    const sides = ffa ? [[mode.name, 'ffa', '', all]] : mode.teams.map(team =>
      [mode.teamLabels?.[team] || team.toUpperCase(), team, scores[team] || 0, all.filter(c => c.team === team)]);
    wrap.innerHTML = sides.map(([name, cls, score, list]) => {
      if (sortKey) list = list.slice().sort((a, b) => this.sbSortVal(b) - this.sbSortVal(a) || a.name.localeCompare(b.name));
      const ths = [['acc', 'ACC%'], ['k', 'K'], ['d', 'D'], ['a', 'A'], ['kd', 'K/D'], ['dmg', 'DMG']]
        .map(([c, label]) => `<th data-col="${c}"${sortKey === c ? ' class="on"' : ''}>${label}</th>`).join('');
      return `
        <div class="sb-team${ffa ? ' ffa' : ''}"><div class="sb-head ${cls}"><span>${name}</span><span>${score}</span></div>
          <table><thead><tr><th>#</th><th>NAME</th>${ladder ? '<th>TIER</th>' : ''}${ths}</tr></thead>
          <tbody>${list.map((c, i) => `<tr${c.isPlayer ? ' class="me"' : ''}><td>${i + 1}</td>
            <td>${c.name}${c === best ? '<b class="mvp">TOP</b>' : ''}${c.isPlayer ? '<b class="me-tag">YOU</b>' : ''}<small class="sb-gun">${this.bestGun(c)}</small></td>
            ${ladder ? `<td>${scores[c.team] || 0}</td>` : ''}
            <td>${this.accPct(c)}</td><td>${c.kills}</td><td>${c.deaths || 0}</td><td>${c.assists || 0}</td>
            <td>${(c.kills / Math.max(1, c.deaths || 0)).toFixed(2)}</td><td>${Math.round(c.dmgDealt || 0)}</td></tr>`).join('')}</tbody></table></div>`;
    }).join('');
  },

  buildScoreboard(mode, combatants, scores) {
    this._sbArgs = [mode, combatants, scores]; // #18: header clicks re-render from these
    this.$('sbTitle').textContent = MAP_NAMES[MAIN.matchInfo().mapId] + ' / ' + mode.name;
    this.$('sbTitle').parentElement.classList.toggle('narrow', mode.structure === 'ffa');
    this.renderBoards(this.$('sbBoards'), mode, combatants, scores);
  },

  // P7: compact XP recap panel on the end screen. commit is the object
  // returned by Profile.commitMatch (null on double-fire -> panel hidden).
  renderEndXp(commit) {
    const el = this.$('endXp');
    if (!commit) { el.classList.add('hidden'); return; }
    const x = commit.xp, s = commit.stats;
    const lines = [
      ['DIRECT KILLS',    s.kills,           x.directKills],
      ['KILLSTREAK KILLS',s.killstreakKills, x.killstreakKills],
      ['ASSISTS',         s.assists,         x.assists],
      ['HEADSHOT BONUS',  s.headshots,       x.headshots],
      ['MELEE BONUS',     s.meleeKills,      x.meleeKills],
      ['NUKE BONUS',      s.nukesCalled,     x.nukeBonus],
      ['MATCH COMPLETE',  0,                 x.matchComplete],
      ['VICTORY',         0,                 x.matchWin],
    ].filter(l => l[2] > 0);
    const rows = lines.map(l =>
      `<div class="xp-line"><span>${l[0]}${l[1] > 1 ? ' ×' + l[1] : ''}</span><span>+${l[2]}</span></div>`).join('');
    const lvl = commit.leveledUp
      ? `LVL ${commit.oldLevel} → LVL ${commit.newLevel} — ${Profile.rankName(commit.newLevel)}`
      : `LVL ${commit.newLevel} — ${Profile.rankName(commit.newLevel)}`;
    // Unlock summary spans all three progression tracks: account level
    // (perks/throwables/killstreaks), weapon-category level (weapons), and
    // weapon-specific level (attachments/camos/reticles). Weapon and
    // attachment rewards can land without an account level-up, so this runs
    // off the full commit, not just commit.leveledUp.
    const unlocked = unlocksFromCommit(commit);
    if (unlocked.length) this.sanitizeClassesForProfile();
    const unlockRows = unlocked.map(n =>
      `<div class="xp-unlock"><span>UNLOCKED</span>${n}</div>`).join('');
    const pr = commit.progress;
    const pct = pr.needed > 0 ? Math.round(100 * pr.current / pr.needed) : 100;
    el.innerHTML = `
      <div class="xp-lines">${rows}
        <div class="xp-line total"><span>TOTAL XP</span><span>+${x.total}</span></div></div>
      <div class="xp-level${commit.leveledUp ? ' up' : ''}">${lvl}</div>${unlockRows}
      <div class="xp-bar"><div class="xp-fill" style="--to:${pct}%;--from:${commit.leveledUp ? 0 : Math.max(0, pct - (pr.needed ? 100 * x.total / pr.needed : 0))}%"></div></div>
      <div class="xp-progress">${pr.needed > 0 ? pr.current + ' / ' + pr.needed + ' XP' : 'MAX LEVEL'}</div>
`;
    el.classList.remove('hidden');
  },

  nextMap(mapId) {
    const ids = Object.keys(MAP_NAMES);
    return ids[(ids.indexOf(mapId) + 1) % ids.length];
  },

  showEnd(mode, win, scores, combatants, commit, daringUnlocked) {
    this.clearCritical(); // no heartbeat over the results screen (#24)
    const { mapId } = MAIN.matchInfo();
    this.$('endLocation').textContent = [MAP_NAMES[mapId], mode?.name].filter(Boolean).join(' / ');
    this.renderEndXp(commit);
    // Victory-screen reward banner when this match completed the Daring David unlock.
    const dd = this.$('endDaringBanner');
    if (daringUnlocked) {
      dd.innerHTML = 'NEW CLASS UNLOCKED &mdash; DARING DAVID'
        + '<span class="db-sub">You earned a Tactical Nuke on every map on Veteran. The reward class is now in Choose Loadout.</span>';
      dd.classList.remove('hidden');
    } else {
      dd.classList.add('hidden');
    }
    const res = this.$('endResult');
    res.textContent = win === null ? 'DRAW' : win ? 'VICTORY' : 'DEFEAT';
    res.className = win === null ? 'draw' : win ? 'win' : 'lose';
    // #48: level-up callout — only committed matches that lifted career level;
    // the text cue always renders, the pulse class is added off reduced motion.
    const lu = this.$('endLevelUp');
    lu.classList.remove('pulse');
    if (commit && commit.leveledUp) {
      lu.textContent = 'LEVEL UP — LVL ' + commit.oldLevel + ' → LVL ' + commit.newLevel;
      lu.classList.remove('hidden');
      if (!this.settings.reducedMotion) { void lu.offsetWidth; lu.classList.add('pulse'); }
    } else {
      lu.classList.add('hidden');
      lu.textContent = '';
    }
    const me = combatants.find(c => c.isPlayer);
    const all = this.ranked(mode, combatants, scores);
    const place = all.indexOf(me) + 1;
    // #23: TOP FRAG callout under the result, and its badge in the recap board
    const frag = this.topFragger(combatants);
    const tf = this.$('endTopFrag');
    if (frag) { tf.textContent = 'TOP FRAG — ' + frag.name; tf.classList.remove('hidden'); }
    else tf.classList.add('hidden');
    if (mode.structure === 'ffa') {
      const unit = mode.scoreSource === 'gunLadder' ? 'TIER ' : '';
      this.$('endScore').textContent = 'YOU ' + unit + (scores[me.team] || 0) + '  —  LEADER ' + unit + (scores[all[0].team] || 0);
    } else {
      const [left, right] = mode.teams;
      this.$('endScore').textContent = `${mode.teamLabels?.[left] || left}  ${scores[left] || 0}  —  ${scores[right] || 0}  ${mode.teamLabels?.[right] || right}`;
    }
    // #17: recent form strip — the last five committed matches, newest first
    const formEl = this.$('endForm');
    formEl.replaceChildren();
    for (const e of Profile.load().recentForm || []) {
      const row = document.createElement('div');
      row.className = 'rf-row rf-' + e.outcome;
      row.textContent = (e.outcome === 'win' ? 'WIN' : e.outcome === 'loss' ? 'LOSS' : 'DRAW')
        + ' · ' + (MAP_NAMES[e.map] || e.map) + ' / ' + ((MODES[e.mode] || {}).name || e.mode)
        + ' · ' + (+e.kd || 0).toFixed(2) + ' K/D';
      formEl.append(row);
    }
    // #47: recap cells that beat an established personal best carry a static
    // amber BEST chip — text-only, so reduced motion has nothing to suppress.
    const bb = (commit && commit.bestBeats) || {};
    const tagBest = flag => flag ? ' <span class="bestchip">BEST</span>' : '';
    const cells = [['Place', '#' + place], ['Kills', me.kills + tagBest(bb.kills)], ['Deaths', me.deaths], ['Assists', me.assists || 0],
      ['K/D', (me.kills / Math.max(1, me.deaths)).toFixed(2)], ['Headshots', (commit ? commit.stats.headshots : 0) + tagBest(bb.headshots)], ['Accuracy', this.accPct(me)],
      ['Damage Dealt', (me.dmgDealt || 0).toLocaleString()], ['Damage Taken', (me.dmgTaken || 0).toLocaleString()]];
    this.$('endStats').innerHTML = cells.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
    this.renderBoards(this.$('endBoards'), mode, combatants, scores, frag);
    // Rematch says what it replays, so the flow reads as one action, not a mystery button
    this.$('btnRematch').textContent = 'REMATCH - ' + (MAP_NAMES[mapId] || '?') + ' / ' + (mode?.name || '');
    this.$('btnNextMap').textContent = 'NEXT: ' + MAP_NAMES[this.nextMap(mapId)];
    this.show('endScreen');
  },
};
