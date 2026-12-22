// Run with node checks/arenas.cjs. Build the actual maps without a renderer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const THREE = require('../js/three.min.js');
const source = ['graphics', 'maps', 'arenas'].map(file =>
  fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8')).join('\n');
const { MAPS, losClear, rayWorld } = new Function('THREE',
  source + '\nreturn { MAPS, losClear, rayWorld };')(THREE);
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
