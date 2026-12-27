// Shared rendering helpers. No external files or asynchronous texture loads.
const Graphics = (() => {
  // A repeating noise tile, filtered by the GPU between samples.
  const bytes = new Uint8Array(256 * 256);
  let seed = 921;
  for (let i = 0; i < bytes.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    bytes[i] = seed >>> 24;
  }
  const noise = new THREE.DataTexture(bytes, 256, 256, THREE.LuminanceFormat);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.minFilter = noise.magFilter = THREE.LinearFilter;
  noise.needsUpdate = true;

  const skies = {
    tsartaverns: [0x3075b3, 0xdceaf0, 0xfff6e5, 0.51],
    derrickdunes: [0x6688a8, 0xffcd96, 0xffdfb9, 0.55],
    freightlock: [0x365774, 0xb5c4cc, 0xdde9ef, 0.39],
    deadlease: [0x99a29f, 0xc3c6bb, 0xe0e0d6, 0.22],
    breachworks: [0x4a759e, 0xc6d9e3, 0xfff5df, 0.48],
    chinooksrest: [0x5183ab, 0xf5d6ab, 0xffebc9, 0.51],
  };

  function addSky(scene, mapId, sun) {
    const [top, horizon, light, coverage] = skies[mapId];
    scene.fog.color.setHex(horizon);
    const material = new THREE.ShaderMaterial({
      side:THREE.BackSide, depthWrite:false,
      uniforms:{
        zenith:{ value:new THREE.Color(top) },
        haze:{ value:new THREE.Color(horizon) },
        glow:{ value:new THREE.Color(light) },
        sunDir:{ value:sun.position.clone().normalize() },
        threshold:{ value:coverage },
        wind:{ value:new THREE.Vector2() },
        grain:{ value:noise },
      },
      vertexShader:`
        varying vec3 ray;
        void main() {
          ray = position;
          vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
          gl_Position = clip.xyww;
        }`,
      fragmentShader:`
        varying vec3 ray;
        uniform vec3 zenith, haze, glow, sunDir;
        uniform float threshold;
        uniform vec2 wind;
        uniform sampler2D grain;
        float layer(vec2 p) { return texture2D(grain, p / 256.).r; }
        void main() {
          vec3 d = normalize(ray);
          float height = max(d.y, 0.);
          float sun = max(dot(d, sunDir), 0.);
          vec3 sky = mix(haze, zenith, 1. - exp(-3.1 * height));
          vec2 p = d.xz * 3. / (height + .075) + wind;
          float cloud = .48 * layer(p) + .26 * layer(2.1*p) +
                        .15 * layer(4.3*p) + .075 * layer(9.*p) + .035 * layer(21.*p);
          float density = smoothstep(threshold-.09, threshold+.14, cloud);
          vec3 vapor = mix(glow, haze*.76, smoothstep(.46,.83,cloud));
          sky = mix(sky, vapor, density * smoothstep(.015,.22,height));
          sky += glow * (.22 * pow(sun,6.) + .47 * pow(sun,90.) + smoothstep(.9995,.9999,sun));
          gl_FragColor = vec4(sky, 1.);
        }`,
    });
    const sky = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
    sky.frustumCulled = false;
    sky.renderOrder = -100;
    scene.add(sky);
    // Translate the projected cloud field without moving the sun or horizon.
    // Match time keeps the view stationary while paused.
    const drift = mapId === 'freightlock' ? .044 : .018;
    return seconds => material.uniforms.wind.value.set(seconds*drift,seconds*drift*.31);
  }

  // Keep the original bounding dimensions and face UVs. The outer ring
  // rounds toward the inset core, leaving the center of each face flat.
  function bevel(w, h, d, fraction = 0.18) {
    const radius = Math.min(w, h, d) * fraction;
    const geo = new THREE.BoxGeometry(w, h, d, 3, 3, 3);
    const { position, normal } = geo.attributes;
    const point = new THREE.Vector3(), core = new THREE.Vector3(), direction = new THREE.Vector3();
    const half = new THREE.Vector3(w, h, d).multiplyScalar(0.5);
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      for (const axis of ['x', 'y', 'z']) {
        core[axis] = Math.sign(point[axis]) * (half[axis] - radius);
        if (Math.abs(point[axis]) < half[axis] * 0.8) point[axis] = core[axis];
      }
      direction.subVectors(point, core).normalize();
      point.copy(core).addScaledVector(direction, radius);
      position.setXYZ(i, point.x, point.y, point.z);
      normal.setXYZ(i, direction.x, direction.y, direction.z);
    }
    return geo;
  }

  // Bake the footprint of ground-level cover once per map. Only the indirect
  // light on floor meshes is darkened, so direct sunlight remains directional.
  function groundShadows(scene, bounds) {
    const size = 1024;
    const scale = size / (2 * Math.max(bounds.x, bounds.z) + 8);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#181818';
    ctx.shadowColor = '#000';
    ctx.shadowBlur = scale * .85;
    const floors = [];
    scene.updateMatrixWorld(true);
    scene.traverse(mesh => {
      if (!mesh.isMesh || mesh.isInstancedMesh || !mesh.receiveShadow) return;
      const { width, height, depth, radiusTop } = mesh.geometry.parameters || {};
      if (!height) return;
      // Project the local X/Z plane through the whole hierarchy. This keeps
      // the footprint aligned with scaled vehicles and angled containers.
      const m = mesh.matrixWorld.elements;
      if (Math.abs(m[1]) > .001 || Math.abs(m[9]) > .001) return;
      const half = height * Math.abs(m[5]) / 2;
      if (Math.abs(m[13] + half) < .1 && (width * depth > 1 || radiusTop > 1)) {
        floors.push(mesh);
      } else if (half > .12 && m[13] - half < .15 && (width && depth || radiusTop)) {
        ctx.save();
        ctx.setTransform(m[0], m[2], m[8], m[10], size/2 + m[12]*scale, size/2 + m[14]*scale);
        if (radiusTop) {
          ctx.beginPath();
          ctx.arc(0, 0, radiusTop * scale, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-width/2*scale, -depth/2*scale, width*scale, depth*scale);
        }
        ctx.restore();
      }
    });
    const shadow = new THREE.CanvasTexture(canvas);
    shadow.flipY = false;
    const point = new THREE.Vector3();
    for (const mesh of floors) {
      const position = mesh.geometry.attributes.position;
      const uv = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2);
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
        uv.setXY(i, .5 + point.x*scale/size, .5 + point.z*scale/size);
      }
      mesh.geometry.setAttribute('uv2', uv);
      mesh.material = mesh.material.clone();
      mesh.material.aoMap = shadow;
    }
  }

  // Shade the foot of vertical surfaces. Evaluate height
  // per fragment so tall uninterrupted wall panels have the same falloff.
  function shadeFootings(scene) {
    const materials=new Set();
    scene.traverse(({material})=>{
      if (material?.isMeshLambertMaterial || material?.isMeshPhongMaterial) materials.add(material);
    });
    for(const material of materials) {
      const previous=material.onBeforeCompile;
      const cacheKey=material.customProgramCacheKey()+'/footing';
      material.customProgramCacheKey=()=>cacheKey;
      material.onBeforeCompile=function(shader,renderer) {
        previous.call(this,shader,renderer);
        shader.vertexShader='varying vec2 footing;\n'+shader.vertexShader.replace(
          '#include <project_vertex>',`
          vec4 basePoint=vec4(transformed,1.);
          vec3 baseNormal=objectNormal;
          #ifdef USE_INSTANCING
            basePoint=instanceMatrix*basePoint;
            baseNormal=mat3(instanceMatrix)*baseNormal;
          #endif
          footing=vec2((modelMatrix*basePoint).y,abs(normalize(mat3(modelMatrix)*baseNormal).y));
          #include <project_vertex>`);
        shader.fragmentShader='varying vec2 footing;\n'+shader.fragmentShader.replace(
          '#include <envmap_fragment>',`
          float shelter=(1.-smoothstep(.0,.65,footing.x))*(1.-footing.y);
          outgoingLight*=1.-shelter*vec3(.29,.31,.33);
          #include <envmap_fragment>`);
      };
    }
  }

  // A transparent radial burst replaces the solid yellow plane. Reuse the
  // same material across view models and replays; rotation lives on the mesh.
  function makeFlash() {
    const size = 128;
    const pixels = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      const x = (i % size - 63.5) / 64, y = (Math.floor(i / size) - 63.5) / 64;
      const r = Math.hypot(x,y), a = Math.atan2(y,x);
      const flare = Math.pow(.5 + .5 * Math.cos(7*a + Math.sin(3*a)), 6);
      const strength = Math.exp(-5*r) + Math.max(0, 1-r/(.28 + flare*.68));
      pixels.set([255, 132 + 123 * Math.max(0,1-r*2), 28 + 197 * Math.max(0,1-r*3),
        255 * Math.min(1,strength) * Math.min(1, Math.max(0, 8*(1-r)))], i*4);
    }
    const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return new THREE.MeshBasicMaterial({
      map:texture, transparent:true, blending:THREE.AdditiveBlending,
      depthWrite:false, side:THREE.DoubleSide,
    });
  }

  // Bake ceiling lamps into a small overhead map: red holds brightness, green
  // the ceiling height. Light therefore stops at the walls and the roof.
  function lightRooms(scene, { bounds, rooms, lamps, glow:strength = 1 }) {
    const size = 1024, reach = 2 * Math.max(bounds.x, bounds.z) + 4, scale = size / reach;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, size, size);
    const at = v => Math.round((v + reach/2) * scale); // whole texels, so rooms abut
    ctx.globalCompositeOperation = 'lighter';
    for (const [x1,z1,x2,z2,top,turn] of rooms) {
      ctx.save();
      if (turn) ctx.transform(turn.c,-turn.s,turn.s,turn.c,at(turn.cx)-size/2*(turn.c+turn.s),at(turn.cz)-size/2*(turn.c-turn.s));
      ctx.beginPath();
      ctx.rect(at(x1), at(z1), at(x2)-at(x1), at(z2)-at(z1));
      ctx.clip();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = `rgb(${Math.round(26*strength)},${Math.ceil(top*20)},0)`;
      ctx.fillRect(at(x1), at(z1), at(x2)-at(x1), at(z2)-at(z1));
      ctx.globalCompositeOperation = 'lighter';
      ctx.setTransform(1,0,0,1,0,0);
      for (const [x,y,z] of lamps) {
        const radius = 4.2 + y*.8;
        const glow = ctx.createRadialGradient(at(x),at(z),0,at(x),at(z),radius*scale);
        for (let i=0;i<=8;i++) glow.addColorStop(i/8,`rgba(${Math.round(150*strength*(1-i/8)**1.7)},0,0,1)`);
        ctx.fillStyle = glow;
        ctx.fillRect(at(x-radius),at(z-radius),2*radius*scale,2*radius*scale);
      }
      ctx.restore();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.flipY = false;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    const roomMap = { value:texture }, roomReach = { value:reach };
    function indoorShader(shader) {
      Object.assign(shader.uniforms, { roomMap, roomReach });
      shader.vertexShader = 'varying vec3 roomPoint;\n' + shader.vertexShader.replace(
        '#include <project_vertex>',`
        vec4 roomLocal = vec4(transformed,1.);
        #ifdef USE_INSTANCING
          roomLocal = instanceMatrix * roomLocal;
        #endif
        roomPoint = (modelMatrix * roomLocal).xyz;
        #include <project_vertex>`);
      shader.fragmentShader = 'varying vec3 roomPoint;\nuniform sampler2D roomMap;\nuniform float roomReach;\n'
        + shader.fragmentShader.replace('#include <envmap_fragment>',`
        vec2 roomTexel = texture2D(roomMap, roomPoint.xz/roomReach + .5).rg;
        if (roomPoint.y < roomTexel.g*12.75 + .03)
          outgoingLight += diffuseColor.rgb * vec3(1.,.88,.7) * roomTexel.r;
        #include <envmap_fragment>`);
    }
    scene.traverse(({ material }) => {
      if (material?.isMeshLambertMaterial || material?.isMeshPhongMaterial) material.onBeforeCompile = indoorShader;
    });
    return texture;
  }

  // One transparent batch for both soles and the broader body contact.
  // Check support under each footprint independently, including stairs.
  function contactShadows(scene,capacity,colliders) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(32,32,0,32,32,32);
    grad.addColorStop(0,'rgba(0,0,0,.56)');
    grad.addColorStop(.52,'rgba(0,0,0,.26)');
    grad.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0,0,64,64);
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry().rotateX(-Math.PI/2),
      new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(canvas),
        transparent:true,depthWrite:false,fog:false}),capacity*3);
    mesh.count = 0;
    scene.add(mesh);
    const pose = new THREE.Object3D(), point = new THREE.Vector3();

    function spot(actor,w,d) {
      let y = -Infinity;
      for (const box of colliders) {
        const {min,max} = box;
        if (max.y <= y || Math.abs(max.y-actor.position.y)>.1) continue;
        if (point.x>=min.x && point.x<=max.x && point.z>=min.z && point.z<=max.z
            && (!box.turn || box.touches(point.x,point.z,0))) y=max.y;
      }
      if (!Number.isFinite(y)) return;
      pose.position.set(point.x,y+(y===0 ? .046 : .007),point.z);
      pose.rotation.y = actor.rotation.y;
      pose.scale.set(w,1,d);
      pose.updateMatrix();
      mesh.setMatrixAt(mesh.count++,pose.matrix);
    }
    function project(actor) {
      if (!actor?.visible || actor.rotation.x<-.2) return;
      const {legL,legR,chest} = actor.userData;
      for (const leg of [legL,legR]) {
        point.set(0,-.09,.045);
        leg.userData.boot.localToWorld(point);
        if (point.y-actor.position.y<.13) spot(actor,.37,.56);
      }
      point.set(0,1.07,0);
      chest.localToWorld(point);
      spot(actor,.92,.77+Math.sin(chest.rotation.x)*1.24);
    }
    return (bots,victim) => {
      mesh.count = 0;
      for (const bot of bots) project(bot.mesh);
      project(victim);
      mesh.visible = mesh.count>0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    };
  }

  // Capture the static neighborhood before spawning actors. A single probe
  // serves the tinted glazing, with no extra scene renders during play.
  function streetGlass(scene,renderer,at) {
    const target = new THREE.WebGLCubeRenderTarget(128,{
      generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter,
    });
    const probe = new THREE.CubeCamera(.15,180,target);
    probe.position.set(...at);
    probe.update(renderer,scene);
    scene.traverse(mesh => {
      const mat = mesh.material;
      if (!mat?.userData?.glazing) return;
      mat.envMap = target.texture;
      mat.combine = THREE.MixOperation;
      mat.reflectivity = .37;
      mat.needsUpdate = true;
    });
    return target;
  }

  // Group static scenery in local cells so the camera can still cull distant
  // sections. Preserve UVs and bake each tint into the merged vertex colors.
  function batchScenery(scene, cell = 12) {
    // Trim strips and drums arrive as many small batches; draw them together.
    const trims = new Map(), drums = [];
    for (const mesh of scene.children) {
      if (mesh.userData.trim) {
        if (!trims.has(mesh.material)) trims.set(mesh.material, []);
        trims.get(mesh.material).push(mesh);
      } else if (mesh.userData.drum !== undefined) drums.push(mesh);
    }
    const matrix = new THREE.Matrix4(), color = new THREE.Color();
    for (const [material, group] of trims) {
      const total = group.reduce((sum, mesh) => sum + mesh.count, 0);
      const merged = new THREE.InstancedMesh(group[0].geometry, material, total);
      let index = 0;
      for (const mesh of group) {
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);
          mesh.getColorAt(i, color);
          merged.setMatrixAt(index, matrix);
          merged.setColorAt(index++, color);
        }
        scene.remove(mesh);
      }
      merged.receiveShadow = true;
      merged.frustumCulled = false;
      scene.add(merged);
    }
    if (drums.length) {
      const merged = new THREE.InstancedMesh(drums[0].geometry, drums[0].material.clone(), drums.length);
      merged.material.color.setHex(0xffffff);
      drums.forEach((mesh, i) => {
        mesh.updateMatrix();
        merged.setMatrixAt(i, mesh.matrix);
        merged.setColorAt(i, mesh.material.color);
        scene.remove(mesh);
      });
      merged.castShadow = merged.receiveShadow = true;
      merged.frustumCulled = false;
      scene.add(merged);
    }
    const cells = new Map();
    for (const mesh of scene.children) {
      if (!mesh.isMesh || mesh.isInstancedMesh || mesh.children.length || mesh.name) continue;
      const { geometry, material, position } = mesh;
      if (geometry.type !== 'BoxGeometry' || !geometry.index ||
          !(material.isMeshLambertMaterial || material.isMeshPhongMaterial) ||
          material.aoMap || material.transparent || material.vertexColors || !material.map) continue;
      const { width, depth } = geometry.parameters;
      if (Math.max(width, depth) > 24) continue;
      const key = [Math.floor(position.x/cell), Math.floor(position.z/cell), material.map.id, material.emissive.getHex(),material.userData.glazing,
        mesh.castShadow, mesh.receiveShadow].join('/');
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(mesh);
    }
    for (const group of cells.values()) {
      if (group.length < 3) continue;
      const merged = new THREE.BufferGeometry();
      const indices = [], colors = [], positions = [], normals = [], uvs = [];
      for (const mesh of group) {
        mesh.updateMatrix();
        const geo = mesh.geometry.clone().applyMatrix4(mesh.matrix);
        const offset = positions.length / 3;
        const { position, normal, uv } = geo.attributes;
        const { r,g,b } = mesh.material.color;
        positions.push(...position.array);
        normals.push(...normal.array);
        uvs.push(...uv.array);
        for (let i=0; i<position.count; i++) colors.push(r,g,b);
        for (const i of geo.index.array) indices.push(offset+i);
        scene.remove(mesh);
      }
      merged.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
      merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals,3));
      merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs,2));
      merged.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
      merged.setIndex(indices);
      const first = group[0];
      const material = first.material.clone();
      material.color.setHex(0xffffff);
      material.vertexColors = true;
      const batch = new THREE.Mesh(merged, material);
      batch.castShadow = first.castShadow;
      batch.receiveShadow = first.receiveShadow;
      scene.add(batch);
    }
  }

  // Cross sections advance toward the shooter. Duplicate the UV seam and
  // share its normals so highlights wrap continuously around molded parts.
  function shell(sections) {
    const xyz=[], uv=[], indices=[], n=32, stride=n+1;
    sections.forEach(([z,w,h,y,power=.6],row)=>{
      const curve=v=>Math.sign(v)*Math.abs(v)**power;
      for(let j=0;j<=n;j++){
        const theta=(j%n)*2*Math.PI/n;
        xyz.push(w*.5*curve(Math.cos(theta)), y+h*.5*curve(Math.sin(theta)), z);
        uv.push(j/n,(z-sections[0][0])/(sections[sections.length-1][0]-sections[0][0]));
        if(row && j<n){
          const a=(row-1)*stride+j, b=a+stride;
          indices.push(a,a+1,b,a+1,b+1,b);
        }
      }
    });
    for(const row of [0,sections.length-1]){
      const start=xyz.length/3;
      const [z,w,h,y]=sections[row];
      for(let j=0;j<n;j++){
        const k=3*(row*stride+j);
        xyz.push(xyz[k],xyz[k+1],z);
        uv.push(.5+xyz[k]/w,.5+(xyz[k+1]-y)/h);
        if(j>=2) indices.push(start,start+j-(row?1:0),start+j-(row?0:1));
      }
    }
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const normal=geo.attributes.normal;
    for(let a=0;a<sections.length*stride;a+=stride){
      const v=new THREE.Vector3().fromBufferAttribute(normal,a)
        .add(new THREE.Vector3().fromBufferAttribute(normal,a+n)).normalize();
      for(const i of [a,a+n]) normal.setXYZ(i,v.x,v.y,v.z);
    }
    return geo;
  }

  // Local origin at the grip. The same sections serve the held, thrown,
  // dropped and third-person versions of the hatchet. A forged tomahawk head:
  // eye block over the shaft, bit sweeping up one side with a polished edge
  // band at the tip only, and a hammer poll opposite the eye on the other.
  // `opts` tells material callbacks which finish a part wants ({wood} matte,
  // {edge} polished steel).
  function hatchet(add) {
    const WOOD=0x6d4a2b, CORD=0x3f3527, STEEL=0x3f454b, EDGE=0xa9b2bb;
    // shaft: slim at the head, swelling into the grip where a cord wrap sits.
    add(shell([[-.35,.026,.030,0],[-.24,.027,.031,0],[-.10,.030,.034,0],
      [.02,.034,.037,0],[.075,.036,.039,0]]),WOOD,0,0,0,{wood:1});
    add(shell([[-.085,.038,.041,0],[-.02,.040,.043,0],[.015,.039,.042,0],
      [.030,.036,.039,0]]),CORD,0,0,0,{wood:1});
    for(let i=0;i<4;i++) add(new THREE.CylinderGeometry(.0208,.0208,.014,14)
      .rotateX(Math.PI/2),CORD,0,.001,-.078+i*.013);
    // head: eye block the shaft dives into, poll fused below it, bit above.
    add(bevel(.046,.062,.060),STEEL,0,0,-.335);
    add(bevel(.048,.046,.056),STEEL,0,-.045,-.335);
    // Bit tapers to the edge in both width and thickness like a forged wedge;
    // section centers drift slightly for a shallow cutting belly.
    add(shell([[.014,.056,.058,0,.5],[.055,.044,.050,-.002,.45],
      [.095,.030,.040,-.006,.4],[.130,.014,.026,-.010,.45]])
      .rotateX(-Math.PI/2),STEEL,0,0,-.334);
    // Polished edge: an oversized cap over the last stretch of the bit curve,
    // started tangent to the taper so no crease shows, so its sheen wraps the
    // cheeks and tip instead of hiding inside the steel.
    add(shell([[.104,.028,.040,-.005,.5],[.126,.012,.026,-.010,.6],
      [.142,.001,.012,-.012,.7]])
      .rotateX(-Math.PI/2),EDGE,0,0,-.334,{edge:1});
  }

  return { shadeFootings, hatchet, shell, addSky, streetGlass, lightRooms, contactShadows, bevel, groundShadows, batchScenery, flash:makeFlash() };
})();
