// Run with node checks/arenas.cjs. Build the actual maps without a renderer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const THREE = require('../js/three.min.js');
const source = ['graphics', 'maps', 'arenas', 'bots'].map(file =>
  fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8')).join('\n');
const { MAPS, losClear, rayWorld, Bot } = new Function('THREE',
  source + '\nreturn { MAPS, losClear, rayWorld, Bot };')(THREE);
const at = ([x, z], y) => new THREE.Vector3(x, y, z);

for (const [id, build] of Object.entries(MAPS)) {
  const boxes = [];
  const { spawns, graph } = build(new THREE.Scene(), boxes);
  for (const p of Object.values(spawns).flat()) {
    const hull = new THREE.Box3().setFromCenterAndSize(at(p, .95), new THREE.Vector3(.8, 1.7, .8));
    assert(!boxes.some(box => box.intersectsBox(hull)), id + ' blocked spawn ' + p);
    assert(graph.points.some((q, i) => q.distanceTo(at(p, 0)) < .01 && graph.edges[i].length),
      id + ' disconnected spawn ' + p);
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
