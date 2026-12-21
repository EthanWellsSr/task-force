// Out-of-bounds scenery is visual only. Keep it separate from the playable
// map and hide it while the cinematic camera uses its own distant landscape.
const Scenery = (() => {
  function randomSequence(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  function ridges(group, mapId, horizon) {
    const desert = mapId === 'derrickdunes' || mapId === 'chinooksrest';
    const random = randomSequence(desert ? 811 : 271);
    const segments = 384;
    const positions = [], colors = [], indices = [];
    for (let layer = 0; layer < 3; layer++) {
      const base = positions.length / 3;
      const radius = 85 + 45 * layer;
      const high = new THREE.Color(desert ? 0xa97952 : 0x4e7080).lerp(horizon, .32 + .18*layer);
      const low = high.clone().lerp(horizon, .57);
      // All harmonics have integer periods to meet at the wraparound seam.
      const phases = Array.from({ length:7 }, () => random()*Math.PI*2);
      for (let i = 0; i < segments; i++) {
        const a = i*2*Math.PI/segments;
        let slope = 0;
        for (let j = 0; j < phases.length; j++) {
          slope += Math.sin(a*(3 << j) + phases[j]) * .047 / (2 ** (j*.6));
        }
        const rise = (.076 + layer*.052 + slope + random()*.01) * (desert ? 1.22 : .85);
        for (let k = 0; k <= 4; k++) {
          const depth = radius * (.72 + k*.07 + random()*.035);
          const y = k === 0 ? -3 : radius * (rise*k/4 + (k === 4 ? 0 : random()*.025));
          positions.push(depth*Math.sin(a), y, depth*Math.cos(a));
          const color = low.clone().lerp(high,k/4).multiplyScalar(.96+random()*.068);
          colors.push(color.r,color.g,color.b);
          if (k === 4) continue;
          const left = base + i*5 + k, right = base + ((i+1)%segments)*5 + k;
          indices.push(left,right,left+1,right,right+1,left+1);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    geo.setIndex(indices);
    group.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      vertexColors:true, side:THREE.DoubleSide, fog:false,
    })));
  }

  function build(scene, mapId) {
    const group = new THREE.Group();
    group.name = 'arena-horizon';
    if (['tsartaverns','derrickdunes','chinooksrest'].includes(mapId)) {
      ridges(group, mapId, scene.fog.color);
    }
    scene.add(group);
  }

  return { build };
})();
