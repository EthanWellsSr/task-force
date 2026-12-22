// Run with node checks/arenas.cjs. Build the actual maps without a renderer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const THREE = require('../js/three.min.js');
const source = ['graphics', 'maps', 'arenas', 'bots'].map(file =>
  fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8')).join('\n');
const { MAPS, losClear, rayWorld, Bot } = new Function('THREE',
  source + '\nreturn { MAPS, losClear, rayWorld, Bot };')(THREE);
const movement = fs.readFileSync(path.join(__dirname,'../js/main.js'),'utf8')
  .split('// ---------- global state')[0];
const {moveEntity,_fitsAt} = new Function('THREE',movement+'\nreturn {moveEntity,_fitsAt};')(THREE);
const at = ([x, z], y) => new THREE.Vector3(x, y, z);
const ESCAPE_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [.707, .707], [-.707, .707], [.707, -.707], [-.707, -.707]];

for (const [id, build] of Object.entries(MAPS)) {
  const boxes = [];
  const { spawns, graph, bounds } = build(new THREE.Scene(), boxes);
  const inside = p => Math.abs(p.x)<=bounds.x-.38 && Math.abs(p.z)<=bounds.z-.38;
  assert(graph.points.every(inside),id+' navigation crosses boundary');
  for(const x of [-1,0,1]) for(const z of [-1,0,1]) {
    if(!x&&!z) continue;
    for(const height of [.6,1.25,1.75]) {
      // Bypass all finite fences at altitude and attempt a very long frame.
      const pos = new THREE.Vector3(0,40,0);
      moveEntity(pos,.38,height,x*200,0,z*200,boxes,.6);
      assert(inside(pos),id+' escaped at altitude');
      assert(!_fitsAt({x:x*bounds.x,z:z*bounds.z},40,.38,height,boxes),id+' vault outside');
      for(let i=0;i<30;i++) moveEntity(pos,.38,height,x*.25,-1.5,z*.25,boxes,.55);
      assert(inside(pos),id+' escaped on descent');
    }
  }
  for (const p of Object.values(spawns).flat()) {
    const hull = new THREE.Box3().setFromCenterAndSize(at(p, .95), new THREE.Vector3(.8, 1.7, .8));
    assert(!boxes.some(box => box.intersectsBox(hull)), id + ' blocked spawn ' + p);
    assert(graph.points.some((q, i) => q.distanceTo(at(p, 0)) < .01 && graph.edges[i].length),
      id + ' disconnected spawn ' + p);
  }
  // Graph sanity sweep: every waypoint must stand on solid ground, let a bot
  // move away from it, and have at least one outgoing edge (a point with none
  // traps any bot that resolves to it — drop-only links are fine as long as the
  // landing spot leads somewhere). The graph must also be weakly connected:
  // an isolated island is a corner bots can never path into.
  const undirected = graph.points.map(() => new Set());
  graph.edges.forEach((list, i) => list.forEach(n => { undirected[i].add(n); undirected[n].add(i); }));
  const seen = new Set([0]), queue = [0];
  while (queue.length) {
    for (const n of undirected[queue.shift()]) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  }
  assert.equal(seen.size, graph.points.length, id + ' nav graph has unreachable islands');
  const down = new THREE.Vector3(0, -1, 0);
  for (let i = 0; i < graph.points.length; i++) {
    const p = graph.points[i];
    assert(graph.edges[i].length, id + ' waypoint ' + i + ' dead-ends with no outgoing edge');
    const ground = rayWorld(at([p.x, p.z], p.y + .2), down, 1.5, boxes);
    assert(ground && Math.abs(ground.point.y - p.y) < .45, id + ' waypoint ' + i + ' floats above ground');
    // A static hull fit rejects benign cases — wall-adjacent cells, low vaultable
    // cover clipping the corner, an eave grazing overhead — that moveEntity's
    // push-out and step-up handle fine. The invariant that matters is escape:
    // from this exact cell, at least one of 8 directions must move a body (the
    // game's own movement, step-up .55). A sealed cell traps every bot.
    let escapes = false;
    for (const [dx, dz] of ESCAPE_DIRS) {
      const q = p.clone();
      moveEntity(q, .38, 1.7, dx * .6, 0, dz * .6, boxes, .55);
      if (q.distanceToSquared(p) > .0025) { escapes = true; break; }
    }
    assert(escapes, id + ' waypoint ' + i + ' is a sealed cell — no direction lets the bot move');
  }
  for (const a of spawns.tf) for (const b of spawns.sp) {
    for (const [from, to] of [[a,b], [b,a]]) {
      for (const y of [1.15, 1.62]) {
        const eye = at(from, 1.62), target = at(to, y);
        const dir = target.clone().sub(eye).normalize();
        const clear = losClear(eye, target, boxes);
        assert.equal(clear, !rayWorld(eye, dir, eye.distanceTo(target) - .01, boxes));
        assert(!clear, id + ' exposed spawn ' + from + ' to ' + to);
      }
    }
  }
  console.log(id, graph.points.length, 'waypoints');
}

// A bot cannot see over a low wall while prone. Once the opponent moves
// out of sight, a flank must still be planned around the last sighting.
const pos = (x, z) => new THREE.Vector3(x, 0, z);
const foe = { alive: true, pos: pos(0, 10) };
const graph = { points: [pos(0,0), pos(1,0), pos(7,0)], edges: [[1], [2], []] };
const wall = new THREE.Box3(pos(-1, 4), new THREE.Vector3(1, 1, 6));
const bot = Object.assign(Object.create(Bot.prototype), {
  pos: pos(0,0), proneAmt: 1, crouchAmt: 0, yaw: 0, reactT: 0,
  skill: { tactics: true, view: 40, react: 150 },
  world: { graph, colliders: [wall], api: { getEnemies: () => [foe], smokeBlocked: () => false } },
});
bot._scanForTarget();
assert.equal(bot.canSee, false);
bot.proneAmt = 0;
bot._scanForTarget();
assert.equal(bot.canSee, true);
foe.pos.set(100, 0, 100);
bot._scanForTarget();
assert.equal(bot.canSee, false);
assert(bot._pickVeteranTactic('flank'));
assert.deepEqual(bot.combatPath, [0, 1, 2]);
assert(!bot._pickVeteranTactic('cover'));
wall.max.set(4, 2, 6);
assert(bot._pickVeteranTactic('cover'));
assert.deepEqual(bot.combatPath, [0, 1, 2]);

// A collision on a combat route should release the bot to strafe away.
bot.strafeDir = 1;
bot._unstick();
assert.equal(bot.combatPath, null);
assert.equal(bot.tacticKind, null);
assert.equal(bot.strafeDir, -1);
assert(bot.tacticT > 0);
