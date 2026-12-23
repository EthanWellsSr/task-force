// nuke.js - extracted verbatim from js/main.js (lines 2789-3924).
// Loaded before js/main.js in index.html; keep that script order.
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
    UI.clearCritical(); // #24: dying to your own nuke stops the heartbeat too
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
    // Reduced motion drops the shake entirely — the shot still tracks the cloud.
    if (!UI.settings.reducedMotion) {
      const kick = c.B*.058*Math.exp(-age*1.55);
      _cineCamPos.x += Math.sin(age*22)*kick;
      _cineCamPos.y += Math.sin(age*29)*kick;
      _cineCamPos.z += Math.cos(age*17)*kick*.5;
    }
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

