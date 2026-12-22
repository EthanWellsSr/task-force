// battlefx.js - extracted verbatim from js/main.js (lines 1814-2167).
// Loaded before js/main.js in index.html; keep that script order.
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
        player.hits = (player.hits || 0) + 1; // match stats — bolt accuracy (crossbow is player-only)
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
