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
  function casings(scene,colliders) {
    const random = sequence(91);
    const pool = Array.from({length:28}, () => ({
      position:new THREE.Vector3(), velocity:new THREE.Vector3(), nearby:[], life:0,
    }));
    const batch = new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,9),
      new THREE.MeshPhongMaterial({specular:0xb29a6c,shininess:22}),pool.length*2);
    scene.add(batch);
    batch.visible = false;
    const pose = new THREE.Object3D(), brass = new THREE.Color(0xe8b658);
    const red = new THREE.Color(0x9e3022), base = new THREE.Color(0xac772e);
    let cursor = 0;
    const path = new THREE.Ray(), hit = new THREE.Vector3();
    function eject(gun,def) {
      const p = pool[cursor];
      cursor = (cursor+1)%pool.length;
      const forward = def.key === 'f2000', down = def.key === 'p90';
      const small = def.model === 'pistol' || def.model === 'smg';
      p.shell = def.model === 'shotgun';
      p.radius = p.shell ? .011 : .006;
      p.length = p.shell ? .064 : small ? .024 : .047;
      p.position.set(.044,small ? .038 : .015,forward ? -.46 : small ? -.084 : -.16);
      gun.localToWorld(p.position);
      gun.getWorldQuaternion(pose.quaternion);
      p.velocity.set(down ? .14 : 1.65+random()*.6, down ? -1.4 : 1.25+random()*.65,
        forward ? -1.35 : random()*.55).applyQuaternion(pose.quaternion);
      p.spin = 19+random()*22;
      // Only nearby static cover can be reached in the casing's short life.
      p.nearby.length = 0;
      for (const box of colliders) {
        if (box.distanceToPoint(p.position)<6) p.nearby.push(box);
      }
      p.life = 1.1;
    }
    function update(dt) {
      let count = 0;
      for (const p of pool) {
        if (p.life<=0) continue;
        p.life -= dt;
        if (p.life<=0) continue;
        p.velocity.y -= 9.81*dt;
        path.origin.copy(p.position);
        path.direction.copy(p.velocity).normalize();
        let travel = p.velocity.length()*dt;
        let axis = null, sign = 0;
        for (const box of p.nearby) {
          if (!rayBox(path,box,hit)) continue;
          const distance = hit.distanceTo(p.position);
          if (distance>travel) continue;
          if (box.turn && hit.y<box.max.y-1e-5 && hit.y>box.min.y+1e-5) {
            travel = distance;
            axis = Math.abs(p.velocity.x)>Math.abs(p.velocity.z) ? 'x' : 'z';
            sign = Math.sign(p.velocity[axis]);
            continue;
          }
          for (const key of ['x','y','z']) {
            const side = Math.sign(p.velocity[key]);
            if (!side) continue;
            const face = side>0 ? box.min[key] : box.max[key];
            if (Math.abs(face-hit[key])>1e-5) continue;
            travel = distance;
            axis = key;
            sign = side;
            break;
          }
        }
        p.position.addScaledVector(path.direction,travel);
        if (axis) {
          p.position[axis] -= sign*p.radius;
          p.velocity[axis] *= -.32;
          p.velocity.multiplyScalar(.74);
          p.spin *= .6;
        }
        pose.position.copy(p.position);
        pose.rotation.set(p.spin*p.life,p.life*7,1.3+p.life*12);
        pose.scale.set(p.radius,p.length,p.radius);
        pose.updateMatrix();
        batch.setMatrixAt(count,pose.matrix);
        batch.setColorAt(count++,p.shell ? red : brass);
        pose.translateY(-p.length*.45);
        pose.scale.set(p.radius*1.16,p.length*.17,p.radius*1.16);
        pose.updateMatrix();
        batch.setMatrixAt(count,pose.matrix);
        batch.setColorAt(count++,p.shell ? brass : base);
      }
      batch.visible = count>0;
      batch.count = count;
      if (count) batch.instanceMatrix.needsUpdate = batch.instanceColor.needsUpdate = true;
    }
    function clear() {
      for (const p of pool) p.life = 0;
      batch.visible = false;
    }
    return { eject, update, clear };
  }
  return { sparks, blastDust, casings };
})();
