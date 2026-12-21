// Cosmetic particles have their own random sequence and fixed GPU budgets.
const CombatEffects = (() => {
  function sequence(seed) {
    return () => {
      seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
      return seed/4294967296;
    };
  }

  function sparks(scene) {
    const random = sequence(46);
    const capacity = 192;
    const particles = Array.from({length:capacity}, () => ({
      start:new THREE.Vector3(), velocity:new THREE.Vector3(), age:0, duration:0,
    }));
    const geometry = new THREE.BufferGeometry();
    const positions = new THREE.BufferAttribute(new Float32Array(capacity*6),3);
    const colors = new THREE.BufferAttribute(new Float32Array(capacity*6),3);
    geometry.setAttribute('position',positions);
    geometry.setAttribute('color',colors);
    const streaks = new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({
      vertexColors:true, transparent:true, blending:THREE.AdditiveBlending, depthWrite:false,
    }));
    streaks.frustumCulled = false;
    streaks.visible = false;
    scene.add(streaks);
    let cursor = 0;
    function burst(at,normal,count=7,speed=4) {
      for (let i=0;i<count;i++) {
        const p = particles[cursor];
        cursor = (cursor+1)%capacity;
        p.start.copy(at);
        const v = p.velocity;
        v.set(random()-.5,random()-.5,random()-.5);
        // Scatter into the exposed hemisphere, away from the hit face.
        v.addScaledVector(normal,.12-v.dot(normal)+random()*.38);
        v.setLength(speed*(.42+random()*.58));
        p.age = 0;
        p.duration = .1+random()*.18;
      }
    }
    function update(dt) {
      let n = 0;
      for (const p of particles) {
        if (p.age >= p.duration) continue;
        p.age += dt;
        if (p.age >= p.duration) continue;
        const life = 1-p.age/p.duration;
        for (let j=0;j<2;j++) {
          const t = Math.max(0,p.age-j*.025);
          const a = p.start, v = p.velocity;
          positions.setXYZ(n,a.x+t*v.x,a.y+t*(v.y-4.9*t),a.z+t*v.z);
          const heat = j ? .09*life : Math.sqrt(life);
          colors.setXYZ(n++,heat,heat*life*.82,heat*life*.39);
        }
      }
      streaks.visible = n>0;
      if (!n) return;
      geometry.setDrawRange(0,n);
      positions.needsUpdate = colors.needsUpdate = true;
    }
    function clear() {
      for (const p of particles) p.duration = 0;
      streaks.visible = false;
    }
    return { burst, update, clear };
  }
  return { sparks };
})();
