// Temporary damage for the end-of-match flyover. Work from world positions
// so wall panels, windows, trim and their shadows move together even when
// the render batches cut across buildings.
const Aftermath = (() => {
  const vertex = `
    vec4 site = vec4(transformed,1.);
    #ifdef USE_INSTANCING
      site = instanceMatrix * site;
    #endif
    site = modelMatrix * site;
    vec2 radial = site.xz - epicenter;
    float dist = length(radial);
    float pulse = smoothstep(0.,.17,front - dist/reach);
    float cell = fract(sin(dot(floor(site.xz/5.),vec2(12.98,78.23))) * 4375.54);
    float loss = pulse * (1.-smoothstep(.32,.81,dist/reach));
    // Retain foundations and leave a broken skyline at the far edge.
    float rise = max(0.,site.y-.15);
    site.y -= rise * loss * (.72+.26*cell);
    site.xz += radial/max(1.,dist) * loss * rise * (.19+.42*cell);
    damage = loss;
    vec4 mvPosition = viewMatrix * site;
    gl_Position = projectionMatrix * mvPosition;
  `;

  function collapse(roots,cloud,front,height) {
    const originals=[], replacements=new Map();
    const uniforms={
      front, reach:{value:height},
      epicenter:{value:new THREE.Vector2(cloud.position.x,cloud.position.z)},
    };
    function deform(shader) {
      Object.assign(shader.uniforms,uniforms);
      shader.vertexShader='uniform vec2 epicenter; uniform float reach,front; varying float damage;\n'
        +shader.vertexShader.replace('#include <project_vertex>',vertex);
    }
    const depth=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
    depth.onBeforeCompile=deform;
    function damaged(source) {
      if (replacements.has(source)) return replacements.get(source);
      const copy=source.clone();
      copy.onBeforeCompile=shader=>{
        deform(shader);
        shader.fragmentShader='varying float damage;\n'+shader.fragmentShader.replace(
          '#include <envmap_fragment>',`#include <envmap_fragment>
          outgoingLight=mix(outgoingLight,vec3(dot(outgoingLight,vec3(.3,.59,.11)))*vec3(.23,.19,.16),damage);`);
      };
      replacements.set(source,copy);
      return copy;
    }
    for(const root of roots) root.traverseVisible(mesh=>{
      const mat=mesh.material;
      if (!mesh.isMesh || !(mat?.isMeshLambertMaterial || mat?.isMeshPhongMaterial)) return;
      originals.push([mesh,mat,mesh.customDepthMaterial]);
      mesh.material=damaged(mat);
      if (mesh.castShadow) mesh.customDepthMaterial=depth;
    });
    return () => {
      for(const [mesh,mat,oldDepth] of originals) {
        mesh.material=mat;
        mesh.customDepthMaterial=oldDepth;
      }
      for(const mat of replacements.values()) mat.dispose();
      depth.dispose();
    };
  }

  // Seed panels from actual wall and roof vertices, including merged scenery.
  // An independent random stream keeps the debris out of gameplay RNG.
  function fragments(roots,origin,height,parent) {
    let seed=7129;
    const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
    const shards=[];
    const point=new THREE.Vector3(), matrix=new THREE.Matrix4();
    const tint=new THREE.Color();
    for(const root of roots) {
      root.updateMatrixWorld(true);
      root.traverseVisible(m=>{
        if (!m.isMesh || !m.material?.color || m.material.transparent) return;
        const {position,color}=m.geometry.attributes;
        if (!position) return;
        const instances=m.isInstancedMesh;
        const count=instances?m.count:position.count;
        for(let i=0;i<count;i+=instances?1:24) {
          if (random()<(instances ? .76 : .22)) continue;
          point.fromBufferAttribute(position,instances?0:i);
          tint.copy(m.material.color);
          if(instances) {
            m.getMatrixAt(i,matrix);
            point.applyMatrix4(matrix);
            if(m.instanceColor) m.getColorAt(i,tint);
          } else if(color) tint.fromBufferAttribute(color,i);
          point.applyMatrix4(m.matrixWorld);
          // A zero or uninitialized instance matrix turns points into NaN; drop them.
          if(!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) continue;
          const dx=point.x-origin.x,dz=point.z-origin.z;
          const distance=Math.hypot(dx,dz);
          if(point.y<1.2 || distance>height*.64 || distance<.1) continue;
          const size=.22+random()*Math.min(2.4,point.y*.3);
          const yaw=Math.atan2(dx,dz)+(random()-.5)*.85;
          const speed=(5+random()*17)*(1.-distance/height);
          const up=2+random()*11;
          shards.push({start:distance/height,age:null,position:point.clone(),
            vx:Math.sin(yaw)*speed,vz:Math.cos(yaw)*speed,up,
            width:size,length:size*(.45+random()),spin:random()*7-3.5,
            land:(up+Math.sqrt(up*up+19.62*(point.y-.22)))/9.81,
            tint:tint.clone().multiplyScalar(.37+.39*random())});
        }
      });
    }
    // Bound the work on the detailed indoor maps without favoring early rooms.
    for(let i=shards.length-1;i>0;i--) {
      const j=Math.floor(random()*(i+1));
      [shards[i],shards[j]]=[shards[j],shards[i]];
    }
    shards.length=Math.min(shards.length,960);
    shards.sort((a,b)=>a.start-b.start);
    const batch=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshLambertMaterial(),shards.length);
    batch.name='falling-panels';
    batch.frustumCulled=false;
    batch.count=0;
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    shards.forEach((s,i)=>batch.setColorAt(i,s.tint));
    parent.add(batch);
    const pose=new THREE.Object3D();
    return (age,front)=>{
      let dirty=false;
      for(let i=0;i<shards.length;i++) {
        const s=shards[i];
        if(s.start>front) break;
        if(s.done) continue;
        if(s.age===null) s.age=age;
        const t=Math.min(age-s.age,s.land);
        const travel=(1-Math.exp(-.85*t))/.85;
        pose.position.copy(s.position);
        pose.position.x+=s.vx*travel;
        pose.position.z+=s.vz*travel;
        pose.position.y+=s.up*t-4.905*t*t;
        pose.scale.set(s.width,.11,s.length);
        const settle=1-THREE.MathUtils.smoothstep(t,s.land-.32,s.land);
        pose.rotation.set(s.spin*t*settle,travel*s.spin,t*settle*3.);
        pose.updateMatrix();
        batch.setMatrixAt(i,pose.matrix);
        batch.count=Math.max(batch.count,i+1);
        dirty=true;
        s.done=t>=s.land;
      }
      if(dirty) batch.instanceMatrix.needsUpdate=true;
    };
  }

  // Move intact silhouettes separately from deformable building batches.
  function vehicles(roots,origin,height) {
    const bodies=roots.filter(o=>o.userData.vehicleHeight).map(mesh=>{
      const position=mesh.position.clone(), rotation=mesh.quaternion.clone();
      const delta=position.clone().sub(origin);
      delta.y=0;
      const start=delta.length()/height;
      const truck=mesh.userData.vehicleHeight>2;
      const direction=delta.normalize();
      const side=new THREE.Vector3(direction.z,0,-direction.x);
      const strength=(truck ? .58 : 1)*Math.max(0,1-start*1.4);
      const local=direction.clone().applyQuaternion(rotation.clone().invert());
      const lever=Math.abs(local.x)*(truck?1.25:.9)+Math.abs(local.z)*(truck?4:2.1);
      return {mesh,position,rotation,start,direction,side,strength,lever};
    });
    const tilt=new THREE.Quaternion();
    function update(age,front) {
      for(const body of bodies) {
        const {mesh,position,rotation,start,direction,side,strength}=body;
        if(front<start || body.done) continue;
        if(body.hit===undefined) body.hit=age;
        const t=age-body.hit;
        const duration=.89*strength;
        const u=Math.min(1,t/Math.max(.01,duration));
        const slide=1-Math.pow(1-Math.min(1,t/1.7),3);
        mesh.position.copy(position).addScaledVector(direction,slide*strength*8);
        mesh.position.y+=4.905*duration*duration*u*(1-u);
        const roll=1.3*strength*Math.sin(u*Math.PI);
        mesh.position.y+=body.lever*Math.sin(roll);
        mesh.quaternion.copy(rotation).premultiply(tilt.setFromAxisAngle(side,roll));
        mesh.rotateY(slide*strength*.65);
        body.done=t>=1.7;
      }
    }
    function restore(){
      for(const b of bodies) {
        b.mesh.position.copy(b.position);
        b.mesh.quaternion.copy(b.rotation);
      }
    }
    return {update,restore};
  }

  // Upper tiers break free first. The bottom tier stays lashed to the deck.
  function cargo(group,origin,height,waterY) {
    const loose=[];
    group.children.forEach((mesh,i)=>{
      const p=mesh.position;
      if(p.y<3) return;
      const side=Math.sign(p.z);
      const distance=Math.hypot(p.x-origin.x,p.z-origin.z);
      const lift=6+p.y*.85+i%4;
      loose.push({mesh,base:p.clone(),start:distance/height,lift,
        vz:side*(11+p.y*.72+i%5),vx:Math.sign(p.x)*(4+i%7),
        spin:side*(.9+(i%9)*.15),splash:(lift+Math.sqrt(lift*lift+19.62*(p.y-waterY)))/9.81});
    });
    return (age,front)=>{
      for(const item of loose) {
        if(item.start>front || !item.mesh.visible) continue;
        if(item.hit===undefined) item.hit=age;
        const t=age-item.hit, {mesh,base,splash}=item;
        const travel=Math.min(t,splash);
        mesh.position.set(base.x+item.vx*travel,
          base.y+item.lift*travel-4.905*travel*travel,base.z+item.vz*travel);
        mesh.rotation.set(item.spin*travel,.26*travel,.32*travel);
        if(t>splash) {
          mesh.position.y-=9*(t-splash);
          if(t>splash+.85) mesh.visible=false;
        }
      }
    };
  }

  // A camera-space veil follows the projected centre of the incandescent
  // cloud. As the fire cools, scattered light gives way to dusty air.
  function atmosphere(parent) {
    const material=new THREE.ShaderMaterial({
      transparent:true,depthTest:false,depthWrite:false,
      uniforms:{age:{value:0},center:{value:new THREE.Vector2()},aspect:{value:1}},
      vertexShader:`
        varying vec2 screen;
        void main() {
          screen=position.xy;
          gl_Position=vec4(screen,0.,1.);
        }`,
      fragmentShader:`
        varying vec2 screen;
        uniform float age,aspect;
        uniform vec2 center;
        void main() {
          vec2 offset=(screen-center)*vec2(aspect,1.);
          float radius=length(offset);
          float glare=exp(-radius*2.35)*exp(-age*.49);
          float smoke=smoothstep(2.,8.,age);
          float vignette=.14*dot(screen,screen);
          vec3 tint=mix(vec3(.06,.047,.043),vec3(.24,.205,.18),smoke);
          float shade=.17+vignette*.67;
          float hot=clamp(glare*1.27,0.,1.);
          float alpha=hot+(1.-hot)*shade;
          vec3 bloom=mix(vec3(1.,.69,.32),vec3(1.,.99,.91),1.-smoothstep(.04,.39,radius));
          gl_FragColor=vec4(mix(tint,bloom,hot/alpha),alpha);
        }`,
    });
    const veil=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
    veil.frustumCulled=false;
    veil.renderOrder=1000;
    parent.add(veil);
    const point=new THREE.Vector3();
    return (age,cloud,height,camera)=>{
      camera.updateMatrixWorld();
      point.copy(cloud.position);
      point.y+=height*cloud.scale.y*(.39+.54*THREE.MathUtils.smoothstep(age,.32,3.7));
      point.project(camera);
      material.uniforms.center.value.set(point.x,point.y);
      material.uniforms.aspect.value=camera.aspect;
      material.uniforms.age.value=age;
    };
  }

  return {collapse,fragments,vehicles,cargo,atmosphere};
})();
