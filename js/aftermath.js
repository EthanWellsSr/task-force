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

  return {collapse,fragments};
})();
