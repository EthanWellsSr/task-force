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
  // Blast dust is separate from persistent smoke grenades. A new detonation
  // can reuse this pool without evicting any gameplay smoke.
  function blastDust(scene) {
    const random = sequence(17);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    for (let i=0;i<205;i++) {
      const a = random()*2*Math.PI, r = random()*42;
      const x = 64+r*Math.cos(a), y = 64+r*Math.sin(a);
      const gradient = ctx.createRadialGradient(x,y,0,x,y,5+random()*14);
      const shade = Math.floor(244-y*.74+random()*12);
      gradient.addColorStop(0,'rgba('+shade+','+shade+','+shade+',.54)');
      gradient.addColorStop(1,'rgba(200,200,200,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x-22,y-22,44,44);
    }
    const map = new THREE.CanvasTexture(canvas);
    const pool = Array.from({length:24}, () => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({map,depthWrite:false}));
      sprite.visible = false;
      scene.add(sprite);
      return {sprite,start:new THREE.Vector3(),spread:new THREE.Vector3()};
    });
    let cursor = 0;
    function burst(at) {
      for (let i=0;i<12;i++) {
        const puff = pool[cursor];
        cursor = (cursor+1)%pool.length;
        const angle = i*2.4+random()*.34;
        const distance = i<8 ? 1.3+random()*.64 : random()*.65;
        puff.start.copy(at);
        puff.spread.set(Math.cos(angle)*distance,i<8 ? .09 : .5+random(),Math.sin(angle)*distance);
        puff.age = 0;
        puff.life = .68+random()*.52;
        puff.size = 1.45+random()*.95;
        puff.sprite.visible = true;
        puff.sprite.material.rotation = random()-.5;
        puff.sprite.material.opacity = 0;
        puff.sprite.material.color.setHex(i<8 ? 0xb29b7e : 0x524940);
      }
    }
    function update(dt) {
      for (const puff of pool) {
        const s = puff.sprite;
        if (!s.visible) continue;
        puff.age += dt;
        const t = puff.age/puff.life;
        if (t>=1) { s.visible = false; continue; }
        s.position.copy(puff.start).addScaledVector(puff.spread,1-Math.exp(-6*t));
        s.position.y += .5*t;
        s.scale.setScalar(puff.size*(.25+Math.sqrt(t)));
        s.material.opacity = .75*Math.min(1,t*5)*(1-t*t);
        s.material.rotation += dt*.26;
      }
    }
    function clear() {
      for (const puff of pool) puff.sprite.visible = false;
    }
    return { burst, update, clear };
  }
  return { sparks, blastDust };
})();
