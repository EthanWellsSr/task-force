// ============================================================
// Map construction. World collision = list of THREE.Box3.
// Bots navigate a waypoint graph auto-connected by line of sight.
// ============================================================

// Shared ray-vs-world helper. Returns nearest hit {dist, point} or null.
const _ray = new THREE.Ray();
const _hitVec = new THREE.Vector3();
function rayWorld(origin, dir, maxDist, colliders) {
  _ray.origin.copy(origin);
  _ray.direction.copy(dir);
  let best = null, bestDist = maxDist;
  for (let i = 0; i < colliders.length; i++) {
    const p = _ray.intersectBox(colliders[i], _hitVec);
    if (p) {
      const d = p.distanceTo(origin);
      if (d < bestDist) { bestDist = d; best = { dist: d, point: p.clone(), box: colliders[i] }; }
    }
  }
  return best;
}

// Segment LOS check (true = clear)
const _losDir = new THREE.Vector3();
function losClear(a, b, colliders) {
  _losDir.subVectors(b, a);
  const len = _losDir.length();
  if (len < 0.001) return true;
  _losDir.divideScalar(len);
  return !rayWorld(a, _losDir, len - 0.01, colliders);
}

// Body-width walkability check: center ray plus two shoulder rays offset
// by the bot's half-width. A zero-width LOS that threads a doorway or a
// rail end at a steep angle is not traversable for a 0.76-wide body —
// nav edges built from it strand bots against the frame.
const _corA = new THREE.Vector3(), _corB = new THREE.Vector3();
function _laneClear(a, b, ox, oz, dy, colliders) {
  _corA.set(a.x + ox, a.y + dy, a.z + oz);
  _corB.set(b.x + ox, b.y + dy, b.z + oz);
  return losClear(_corA, _corB, colliders);
}
function corridorClear(a, b, colliders, square = false) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  // a square hull is wider across its corners than across its faces
  const reach = square && len > 0.001 ? 0.47 * (Math.abs(dx) + Math.abs(dz)) / len : 0.38;
  const px = len < 0.001 ? 0.38 : -dz / len * reach;
  const pz = len < 0.001 ? 0 : dx / len * reach;
  // knee-height pass catches low blockers (rails, sofas, tall crates) that
  // sit below the eye ray but are too tall to step over; skipped on
  // climbing links (stairs), where rays must glide above the rising treads
  const heights = Math.abs(a.y - b.y) < 0.5 ? [0, -0.45] : [0];
  for (const dy of heights) {
    if (!_laneClear(a, b, 0, 0, dy, colliders)) return false;
    if (!_laneClear(a, b, px, pz, dy, colliders)) return false;
    if (!_laneClear(a, b, -px, -pz, dy, colliders)) return false;
  }
  return true;
}

// Shared seamless surface grain. A local seed keeps map visuals stable and
// leaves gameplay randomness alone. Mipmaps soften distant detail.
function makeSurfaceGrain() {
  const size = 512;
  const pixels = new Uint8Array(size * size * 4);
  let seed = 751;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  const field = new Float32Array(size * size);
  for (const [step, strength] of [[64, 34], [16, 24], [4, 20], [1, 44]]) {
    const n = size / step;
    const grid = Float32Array.from({ length:n * n }, random);
    const sample = (x, y) => grid[(x % n) + (y % n) * n];
    for (let y = 0; y < size; y++) {
      const j = Math.floor(y / step), v = y / step - j;
      for (let x = 0; x < size; x++) {
        const i = Math.floor(x / step), u = x / step - i;
        const a = sample(i, j) * (1 - u) + sample(i + 1, j) * u;
        const b = sample(i, j + 1) * (1 - u) + sample(i + 1, j + 1) * u;
        field[y * size + x] += strength * (a * (1 - v) + b * v);
      }
    }
  }
  for (let i = 0; i < field.length; i++) {
    const shade = Math.min(255, 230 + field[i]);
    pixels.fill(shade, i * 4, i * 4 + 3);
    pixels[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
const surfaceGrain = makeSurfaceGrain();

// The same six-meter texture repeat drives seams across neighboring meshes.
const finishes = new Map();
function finishTexture(kind) {
  if (finishes.has(kind)) return finishes.get(kind);
  const { data, width, height } = surfaceGrain.image;
  const pixels = new Uint8ClampedArray(data);
  function weather(x,y,sx,sy) {
    const col = Math.floor(x/sx), row = Math.floor(y/sy);
    const at = (u,v) => data[4*((u*sx)%width+width*((v*sy)%height))]-230;
    const fx = x/sx-col, fy = y/sy-row;
    return (1-fy)*((1-fx)*at(col,row)+fx*at(col+1,row))+
      fy*((1-fx)*at(col,row+1)+fx*at(col+1,row+1));
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const grain = data[i] - 230;
      let value = data[i];
      switch (kind) {
        case 'siding':
          value = 222 + grain * .48 + (y % 16) * 2;
          if (y % 16 === 0) value -= 66;
          break;
        case 'asphalt': {
          const grit = data[((x*131+y*37)%width+width*((y*71+x*23)%height))*4]-230;
          const patch = weather(x,y,64,64);
          value = 211+grain*.68+grit*1.35+patch*.44;
          // Thin irregular fractures break up the aggregate in worn patches.
          const fault = weather(x,y,128,128)+weather(x,y,16,16)*.19+grain*.043;
          if (patch<-3 && Math.abs(fault)<.51) value *= .41;
          if (grit>20 && grain>5) value = 255;
          break;
        }
        case 'stucco': {
          // Aggregate, rain streaks and irregular low patches of exposed brick.
          const patch = weather(x,y,32,32);
          const streak = weather(x,y,4,64);
          const wear = grain*.26+patch*.87+streak*.16 - Math.max(0,64-Math.min(y,height-y))*.23;
          const row = Math.floor(y/16);
          const joint = (x+(row%2)*16)%32;
          if (wear < -23) {
            const mortar = joint<2 || y%16<2;
            const block = Math.floor((x+(row%2)*16)/32);
            value = mortar ? 130 : 183+grain*.6+19*Math.sin(row*71+block*37);
            pixels[i] = value;
            pixels[i+1] = value*(mortar ? 1 : .86);
            pixels[i+2] = value*(mortar ? 1 : .73);
            continue;
          }
          value = 224+grain*.74+streak*.19;
          if (wear < -20) value -= 17;
          break;
        }
        case 'oak': {
          const plank = Math.floor(x/16);
          const crosscut = (y+plank*83)%256;
          const vein = x*2.5+Math.sin(y*Math.PI/64+plank)+grain*.02;
          value = 206 + grain*.48 + Math.sin(plank*17)*20 + Math.sin(vein)*13;
          if (x%16===0 || crosscut===0) value *= .49;
          if (x%16===1) value += 20;
          break;
        }
        case 'tile':
          value = 229 + grain*.36;
          if ((Math.floor(x/32)+Math.floor(y/32))%2) value *= .76;
          if (x%32===0 || y%32===0) value = 142;
          break;
        case 'boards': {
          const board = Math.floor(x/16);
          const bend = Math.sin(y*Math.PI/64+board)*.65;
          value += 17*Math.sin(board*7) + 12*Math.sin(x*2.1+bend);
          if (x%16 === 0) value *= .32;
          if (x%16 === 1) value *= .7;
          if (y > height-24) value *= .75 + .25*(height-y)/24;
          break;
        }
        case 'plywood': {
          const wave = Math.sin(y * Math.PI / 128) + Math.sin(y * Math.PI / 32) * .3;
          value += 14 * Math.sin(x * Math.PI / 4 + wave * 3);
          if (x % 128 < 2 || y % 256 < 2) value *= .63;
          if (x % 128 === 5 && y % 32 === 0) value *= .2;
          break;
        }
        case 'enamel': {
          const streak=weather(x,y,4,64), patch=weather(x,y,32,32);
          const wear=grain*.42+streak*.7+patch*.63;
          value=222+grain*.5+streak*.77+patch*.45;
          if (wear < -20) {
            pixels[i]=value*1.08;
            pixels[i+1]=value*.63;
            pixels[i+2]=value*.39;
            continue;
          }
          break;
        }
        case 'corrugated':
          value += 26*Math.sin(x*Math.PI/8);
          if (y%128 < 2) value *= .65;
          if (x%32 === 4 && y%64 < 2) value *= .32;
          break;
        case 'concrete':
          if (x % 128 < 2 || y % 128 < 2) value *= .72;
          else if (x % 128 === 2 || y % 128 === 2) value += 19;
          break;
        case 'sand':
          value += 10 * Math.sin(y * Math.PI / 8 + 3 * Math.sin(x * Math.PI / 64));
          break;
        case 'grass':
          value += grain * .6 + .65 * (data[(Math.floor(y/4) * width + x)*4] - 230);
          value -= (x % 256 < 128) ? 14 : 0;
          break;
      }
      pixels.fill(value, i, i + 3);
    }
  }
  const texture = surfaceGrain.clone();
  texture.image = { data:new Uint8Array(pixels.buffer), width, height };
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  finishes.set(kind, texture);
  return texture;
}

// Derive a tangent-space normal tile once per finish. Wrap samples at both
// edges so light crosses repeated panels without a border discontinuity.
const reliefMaps = new Map();
function reliefTexture(kind) {
  if (reliefMaps.has(kind)) return reliefMaps.get(kind);
  const diffuse = finishTexture(kind);
  const {width:w,height:h,data} = diffuse.image;
  const pixels = new Uint8Array(data.length);
  const strength = {grass:.002,sand:.002,siding:.003,boards:.0025,
    plywood:.002,concrete:.0025,corrugated:.001}[kind] || .004;
  for (let y=0;y<h;y++) {
    const prev = ((y+h-1)%h)*w, next = ((y+1)%h)*w;
    for (let x=0;x<w;x++) {
      const i = (y*w+x)*4;
      let dx = (data[(y*w+(x+w-1)%w)*4]-data[(y*w+(x+1)%w)*4])*strength;
      const dy = (data[(prev+x)*4]-data[(next+x)*4])*strength;
      if (kind === 'corrugated') dx -= .47*Math.cos(x*Math.PI/8);
      const scale = 127/Math.hypot(dx,dy,1);
      pixels[i] = Math.round(127.5+dx*scale);
      pixels[i+1] = Math.round(127.5+dy*scale);
      pixels[i+2] = Math.round(127.5+scale);
      pixels[i+3] = 255;
    }
  }
  const normal = diffuse.clone();
  normal.image = {data:pixels,width:w,height:h};
  normal.needsUpdate = true;
  reliefMaps.set(kind,normal);
  return normal;
}

// Project each face in world units so adjacent segments join without seams.
function mapBoxGeometry(cx, cy, cz, w, h, d) {
  const geometry = new THREE.BoxGeometry(w, h, d);
  const { position, normal, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = cx + position.getX(i), y = cy + position.getY(i), z = cz + position.getZ(i);
    uv.setXY(i, (normal.getX(i) ? z : x) / 6, (normal.getY(i) ? z : y) / 6);
  }
  return geometry;
}

class MapKit {
  constructor(scene, colliders) {
    this.scene = scene;
    this.colliders = colliders;
    this.windows = []; // vault-through traversal zones, filled by wall()
    this._mats = {};
  }
  finish(kind, ...colors) {
    const metal = kind === 'corrugated' || kind === 'enamel';
    const gloss = metal ? 0x383a3c : kind === 'siding' ? 0x161616 : 0x070706;
    for (const color of colors) {
      if (this._mats[color]?.map === finishTexture(kind)) continue;
      this._mats[color] = new THREE.MeshPhongMaterial({
        color:new THREE.Color(color).multiplyScalar(1.1),
        map:finishTexture(kind), normalMap:reliefTexture(kind),
        shininess:metal ? 36 : 12, specular:gloss,
      });
    }
  }
  mat(color) {
    if (!this._mats[color]) {
      const material = new THREE.MeshLambertMaterial({ color, map:surfaceGrain });
      material.color.multiplyScalar(1.10);
      this._mats[color] = material;
    }
    return this._mats[color];
  }
  // Box centered at (cx, cy, cz)
  box(cx, cy, cz, w, h, d, color, opts = {}) {
    const m = new THREE.Mesh(mapBoxGeometry(cx, cy, cz, w, h, d), this.mat(color));
    m.position.set(cx, cy, cz);
    m.castShadow = opts.shadow !== false;
    m.receiveShadow = true;
    this.scene.add(m);
    if (opts.solid !== false) {
      this.colliders.push(new THREE.Box3(
        new THREE.Vector3(cx - w / 2, cy - h / 2, cz - d / 2),
        new THREE.Vector3(cx + w / 2, cy + h / 2, cz + d / 2)));
    }
    return m;
  }
  // Invisible collider only
  blocker(cx, cy, cz, w, h, d) {
    this.colliders.push(new THREE.Box3(
      new THREE.Vector3(cx - w / 2, cy - h / 2, cz - d / 2),
      new THREE.Vector3(cx + w / 2, cy + h / 2, cz + d / 2)));
  }
  // Wall along 'x' or 'z' from coordinate a1 to a2 at fixed coordinate `at`.
  // openings: [{a, b, bottom (default 0), top (default 2.2)}] in the same axis coords.
  // Base of wall sits at y = y0 (default 0); opening heights are relative to y0.
  wall(axis, a1, a2, at, height, thick, color, openings = [], y0 = 0) {
    const segs = [];
    const ops = openings.slice().sort((p, q) => p.a - q.a);
    let cursor = a1;
    for (const o of ops) {
      if (o.a > cursor) segs.push({ a: cursor, b: o.a, y0: 0, y1: height });
      const bottom = o.bottom !== undefined ? o.bottom : 0;
      const top = o.top !== undefined ? o.top : 2.2;
      // Keep trim outside the clear opening, including the vaultable sill.
      if (thick <= .4 && top - bottom >= 1) {
        const casing = bottom ? 0xe3dece : 0x514b43;
        const frame = (u, v, span, size) => {
          const x = axis === 'x' ? u : at, z = axis === 'x' ? at : u;
          this.box(x, y0 + v, z, axis === 'x' ? span : thick+.064, size,
            axis === 'x' ? thick+.064 : span, casing, { solid:false, shadow:false });
        };
        // Project the return face 3 mm past the wall cut to avoid coplanar
        // depth flicker when viewing a jamb or lintel from inside a doorway.
        for (const u of [o.a-.05,o.b+.05]) frame(u,(top+bottom)/2,.106,top-bottom-.006);
        if (height - top >= .1) frame((o.a+o.b)/2,top+.05,o.b-o.a+.212,.106);
        if (bottom >= .1) frame((o.a+o.b)/2,bottom-.05,o.b-o.a+.212,.106);
      }
      // window-sized openings (raised sill, room for a crouched player)
      // double as vault traversal zones
      if (bottom > 0.4 && top - bottom >= 1.3 && o.b - o.a >= 1.1)
        this.windows.push({ axis, a: o.a, b: o.b, at, sill: y0 + bottom, top: y0 + top });
      if (bottom > 0) segs.push({ a: o.a, b: o.b, y0: 0, y1: bottom });
      if (top < height) segs.push({ a: o.a, b: o.b, y0: top, y1: height });
      cursor = o.b;
    }
    if (cursor < a2) segs.push({ a: cursor, b: a2, y0: 0, y1: height });
    for (const s of segs) {
      const len = s.b - s.a, mid = (s.a + s.b) / 2, h = s.y1 - s.y0, cy = y0 + (s.y0 + s.y1) / 2;
      if (len <= 0.01 || h <= 0.01) continue;
      if (axis === 'x') this.box(mid, cy, at, len, h, thick, color);
      else this.box(at, cy, mid, thick, h, len, color);
    }
  }
  // Batch non-colliding trim separately from the gameplay hulls.
  trim(parent, draw) {
    const pieces = [];
    draw((x, y, z, w, h, d, color) => pieces.push({ x, y, z, w, h, d, color }));
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), this.mat(0xffffff), pieces.length);
    const matrix = new THREE.Matrix4();
    pieces.forEach(({ x, y, z, w, h, d, color }, index) => {
      mesh.setMatrixAt(index, matrix.makeScale(w, h, d).setPosition(x, y, z));
      mesh.setColorAt(index, new THREE.Color(color));
    });
    mesh.receiveShadow = true;
    mesh.userData.trim = parent === this.scene;
    parent.add(mesh);
  }
  // Paint both long faces from one match-local stencil atlas. Keep the
  // backs culled so lettering stays outside walk-through containers.
  markCargo(x,y,z,alongX,length,offset) {
    (this.labels ||= []).push({x,y,z,alongX,length,offset});
  }
  paintCargo() {
    if (!this.labels || typeof document === 'undefined') return;
    const canvas=document.createElement('canvas');
    const cols=4, rows=Math.ceil(this.labels.length/cols);
    canvas.width=512*cols;
    canvas.height=128*rows;
    const ctx=canvas.getContext('2d');
    const xyz=[], uv=[], indices=[];
    this.labels.forEach(({x,y,z,alongX,length,offset},i)=>{
      const col=i%cols, row=Math.floor(i/cols);
      ctx.save();
      ctx.translate(512*col,128*row);
      ctx.fillStyle='#dfd9bd';
      if (this.labels.length<12 || (i*17)%11<5) {
        ctx.font='italic 900 70px Arial';
        ctx.fillText(['MISTRAL','KESTREL','ORBIT','STRATA'][i%4],14,80,320);
        ctx.fillRect(16,91,310,5);
      }
      ctx.font='bold 19px monospace';
      ctx.fillText('TFXU '+(321074+i*917),353,49);
      ctx.fillText('22G1',353,73);
      ctx.fillStyle='#dfa12e';
      for(let n=0;n<3;n++) ctx.fillRect(353+n*22,84,15,12);
      ctx.restore();
      for(const sign of [-1,1]) {
        const base=xyz.length/3;
        for(const [u,v] of [[0,0],[1,0],[1,1],[0,1]]) {
          const span=(u-.5)*Math.min(length*.8,4.65)*sign;
          xyz.push(x+(alongX?span:sign*offset),y+.16+(v-.5)*1.13,z+(alongX?sign*offset:-span));
          uv.push((col+u)/cols,1-(row+1-v)/rows);
        }
        indices.push(base,base+1,base+2,base,base+2,base+3);
      }
    });
    const image=ctx.getImageData(0,0,canvas.width,canvas.height);
    const grain=surfaceGrain.image;
    for(let i=0;i<image.data.length;i+=4) {
      if(grain.data[i%grain.data.length]<212) image.data[i+3]=0;
    }
    ctx.putImageData(image,0,0);
    const map=new THREE.CanvasTexture(canvas);
    map.anisotropy=4;
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh=new THREE.Mesh(geo,new THREE.MeshLambertMaterial({map,alphaTest:.35}));
    mesh.receiveShadow=true;
    this.scene.add(mesh);
  }
  cargo(x, y, z, w, h, d, color) {
    this.finish('enamel',color);
    this.box(x,y,z,w,h,d,color);
    const alongX = w > d;
    const half = Math.max(w,d)/2, side = Math.min(w,d)/2;
    this.markCargo(x,y,z,alongX,half*2,side+.027);
    const dark = new THREE.Color(color).multiplyScalar(.63).getHex();
    this.trim(this.scene, add => {
      const panel = (u,v,t,a,b,c,tint) => alongX
        ? add(x+u,y+v,z+t,a,b,c,tint)
        : add(x+t,y+v,z+u,c,b,a,tint);
      for (const sign of [-1,1]) {
        for (let i=-half+.18; i<half-.1; i+=.31) {
          panel(i,0,sign*side,.09,h-.22,.048,dark);
        }
        for (const edge of [-1,1]) {
          panel(0,edge*(h/2-.06),sign*side,half*2,.12,.09,dark);
          panel(sign*half,edge*(h/2-.06),0,.09,.12,side*2,dark);
          panel(sign*half,0,edge*(side-.065),.1,h,.13,0x35393b);
          for (const offset of [.25,.92]) {
            panel(sign*(half+.046),0,edge*offset,.057,h-.24,.056,0x919695);
            panel(sign*(half+.079),-.52,edge*offset,.046,.073,.31,0x52585d);
          }
        }
        panel(sign*half,0,0,.04,h-.22,.047,0x282d31);
        panel(sign*(half+.023),.57,.625,.025,.33,.414,0xe1c272);
        for (const t of [.47,.56,.65]) panel(sign*(half+.04),t,.625,.02,.023,.32,0x4d4230);
      }
    });
  }
  sandbags(cx,cy,cz,w,h,d,color) {
    this.blocker(cx,cy,cz,w,h,d);
    // A recessed shadow core prevents see-through seams in solid cover.
    this.box(cx,cy,cz,w > d ? w-.12 : w*.44, h-.04, d > w ? d-.12 : d*.44,0x554d3a,{solid:false});
    // Compress the ends of a rounded sack and stagger the seams, clipping
    // half bags at both ends so the stack stays inside the original cover.
    const geo = new THREE.SphereGeometry(.5,12,8);
    const points = geo.attributes.position;
    const round = v => Math.sign(v)*Math.pow(Math.abs(2*v),.42)*.5;
    for (let i=0;i<points.count;i++) {
      const x = round(points.getX(i));
      points.setXYZ(i,x,round(points.getY(i))*(1-.46*x*x),round(points.getZ(i)));
    }
    geo.computeVertexNormals();
    const span = Math.max(w,d), depth = Math.min(w,d);
    const cols = Math.round(span/.72), rows = Math.round(h/.22);
    const bags = new THREE.InstancedMesh(geo,this.mat(0xffffff),rows*cols+Math.floor(rows/2));
    const pose = new THREE.Object3D();
    let index = 0;
    for (let row=0;row<rows;row++) {
      const offset = row%2;
      for (let col=0;col<cols+offset;col++) {
        const left = Math.max(0,col-offset*.5), right = Math.min(cols,col+1-offset*.5);
        const u = span*((left+right)/cols-1)*.5;
        pose.position.set(cx+(w>d?u:0),cy-h/2+(row+.5)*h/rows,cz+(w>d?0:u));
        pose.rotation.y = (w>d ? 0 : Math.PI/2)+Math.sin(index*43)*.032;
        pose.scale.set(span*(right-left)/cols,h/rows*1.07,depth*(.985+.015*Math.cos(index)));
        pose.updateMatrix();
        bags.setMatrixAt(index,pose.matrix);
        bags.setColorAt(index,new THREE.Color(color).multiplyScalar(.92+.09*Math.sin(index*7)));
        index++;
      }
    }
    bags.castShadow = bags.receiveShadow = true;
    this.scene.add(bags);
  }
  car(cx, cz, color, burnt = false) {
    // Preserve the full lower hull and cabin for shots, movement and vaulting.
    this.blocker(cx,.55,cz,1.8,1.1,4.2);
    this.blocker(cx,1.35,cz+.2,1.7,.7,2);
    const trim = 0x272b2c, chrome = burnt ? 0x433e37 : 0x93928a;
    const panel = (x,y,z,w,h,d,tint) =>
      this.box(cx+x,y,cz+z,w,h,d,tint,{solid:false});
    panel(0,.18,0,1.53,.36,3.65,0x101214);
    panel(0,.71,0,1.8,.78,4.2,color);
    const cabin = panel(0,1.37,.2,1.69,.61,2,burnt ? 0x17191b : 0x273640);
    const points = cabin.geometry.attributes.position;
    for (let i=0;i<points.count;i++) {
      if (points.getY(i)>0) points.setZ(i,points.getZ(i)*.71+.07);
    }
    cabin.geometry.computeVertexNormals();
    for (const side of [-1,1]) {
      const x = cx+side*.846;
      this.beam(x,1.08,cz-.8,x,1.67,cz-.44,.068,color,{solid:false});
      this.beam(x,1.08,cz+1.2,x,1.67,cz+.98,.09,color,{solid:false});
    }
    this.trim(this.scene,add => {
      const detail = (x,y,z,w,h,d,c) => add(cx+x,y,cz+z,w,h,d,c);
      detail(0,1.66,.27,1.76,.08,1.49,color);
      detail(0,.83,-2.11,1.05,.33,.048,trim);
      for (let i=0;i<4;i++) detail(0,.71+i*.073,-2.14,.96,.019,.02,chrome);
      detail(0,.81,2.11,.46,.18,.04,0xc4b78c);
      for (const side of [-1,1]) {
        detail(0,.48,side*2.1,1.83,.14,.11,trim);
        detail(0,.52,side*2.15,1.79,.035,.027,chrome);
        detail(side*.71,.85,-2.11,.31,.21,.06,burnt ? 0x222425 : 0xe2d7ae);
        detail(side*.715,.86,2.11,.32,.18,.05,burnt ? 0x2a2220 : 0x94291e);
        detail(side*.847,1.37,.31,.045,.57,.084,trim);
        detail(side*.936,1.16,-.58,.21,.11,.14,trim);
        detail(side*.902,.58,0,.018,.065,4.11,trim);
        detail(side*.899,1.07,0,.021,.024,4.15,chrome);
        for (const z of [-.83,.31,1.09]) detail(side*.901,.77,z,.009,.57,.014,trim);
        for (const z of [.13,.91]) detail(side*.911,.94,z,.03,.043,.17,chrome);
      }
    });
    const wheels = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(1,1,1,20),this.mat(0xffffff),12);
    const pose = new THREE.Object3D();
    pose.rotation.z = Math.PI/2;
    let i = 0;
    for (const side of [-1,1]) for (const z of [-1.32,1.32]) {
      for (const [r,x,tint] of [[.384,.9,0x141719],[.226,.921,chrome],[.13,.934,trim]]) {
        pose.position.set(cx+side*x,.38,cz+z);
        pose.scale.set(r,.125,r);
        pose.updateMatrix();
        wheels.setMatrixAt(i,pose.matrix);
        wheels.setColorAt(i++,new THREE.Color(tint));
      }
    }
    wheels.castShadow = wheels.receiveShadow = true;
    this.scene.add(wheels);
  }
  crate(cx, cz, size = 1.2, color = 0x7a6a4a) {
    this.box(cx, size / 2, cz, size, size, size, color);
    this.trim(this.scene, add => {
      const h = size / 2, rail = size * .085;
      const wood = 0xa4855e, strap = 0x3e403a;
      for (const side of [-1,1]) {
        for (const y of [rail/2, size-rail/2]) {
          add(cx, y, cz+side*h, size, rail, .041, wood);
          add(cx+side*h, y, cz, .041, rail, size, wood);
        }
        for (const sign of [-1,1]) {
          add(cx+side*(h-rail/2), h, cz+sign*h, rail, size, .04, wood);
          add(cx+side*h, h, cz+sign*(h-rail/2), .04, size, rail, wood);
          add(cx+side*h*.56, h, cz+sign*h, .05, size, .052, strap);
          add(cx+side*h, h, cz+sign*h*.56, .052, size, .05, strap);
        }
        add(cx+side*h*.56, size, cz, .05, .022, size, strap);
      }
    });
  }
  beam(ax, ay, az, bx, by, bz, thick, color, opts = {}) {
    const a = new THREE.Vector3(ax, ay, az);
    const b = new THREE.Vector3(bx, by, bz);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 0.01) return null;
    const m = new THREE.Mesh(new THREE.BoxGeometry(thick, len, thick), this.mat(color));
    m.position.copy(mid);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    m.castShadow = opts.shadow !== false;
    m.receiveShadow = true;
    this.scene.add(m);
    return m;
  }
  // Slatted picket fence along 'x' or 'z' from a1 to a2 at fixed `at`.
  // gaps: [{a, b}] (gate openings) in the run axis. Slats are drawn as ONE
  // InstancedMesh per solid segment and every segment contributes exactly
  // ONE collider — per-slat boxes would bloat the collider list that every
  // rayWorld() call walks.
  picketFence(axis, a1, a2, at, color = 0xe6e4da, gaps = []) {
    const H = 1.15, TH = 0.055, SW = 0.09, PITCH = 0.19;
    const segs = [];
    let cur = a1;
    for (const g of gaps.slice().sort((p, q) => p.a - q.a)) {
      if (g.a > cur) segs.push([cur, g.a]);
      cur = Math.max(cur, g.b);
    }
    if (cur < a2) segs.push([cur, a2]);
    const alongX = axis === 'x';
    const geo = alongX ? new THREE.BoxGeometry(SW, H, TH) : new THREE.BoxGeometry(TH, H, SW);
    const m4 = new THREE.Matrix4();
    for (const [s0, s1] of segs) {
      const len = s1 - s0;
      if (len < 0.06) continue;
      const mid = (s0 + s1) / 2;
      const n = Math.max(2, Math.round(len / PITCH));
      const im = new THREE.InstancedMesh(geo, this.mat(color), n);
      for (let i = 0; i < n; i++) {
        const u = s0 + (i + 0.5) * (len / n);
        m4.setPosition(alongX ? u : at, H / 2, alongX ? at : u);
        im.setMatrixAt(i, m4);
      }
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true; im.receiveShadow = true;
      this.scene.add(im);
      // two rails, slightly proud of the slats, no collision of their own
      for (const ry of [0.35, 0.86]) {
        if (alongX) this.box(mid, ry, at, len, 0.09, TH * 1.6, color, { solid: false, shadow: false });
        else this.box(at, ry, mid, TH * 1.6, 0.09, len, color, { solid: false, shadow: false });
      }
      if (alongX) this.blocker(mid, H / 2, at, len, H, 0.16);
      else this.blocker(at, H / 2, mid, 0.16, H, len);
    }
  }
  barrel(cx, cz, color = 0x8a4a35) {
    // Revolve the rolled steel lip and ribs as one continuous drum.
    const profile = [[0,0],[.4,0],[.4,.03],[.383,.046],
      [.383,.31],[.4,.33],[.4,.368],[.383,.383],
      [.383,.71],[.4,.727],[.4,.767],[.383,.781],
      [.383,1.05],[.4,1.067],[.4,1.1],[.366,1.1],[.366,1.077],[0,1.077]];
    const geo = new THREE.LatheGeometry(profile.map(([r,y]) => new THREE.Vector2(r,y)), 24);
    const shades = [];
    for (let i = 0; i < geo.attributes.position.count; i++) {
      const [r,y] = profile[i % profile.length];
      const v = r === .4 ? .46 : y < .1 ? .57 : 1;
      shades.push(v,v,v);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
    const material = this.mat(color).clone();
    material.vertexColors = true;
    const m = new THREE.Mesh(geo, material);
    m.position.set(cx, 0, cz);
    m.castShadow = true; m.receiveShadow = true;
    m.userData.drum = color;
    this.scene.add(m);
    this.blocker(cx, 0.55, cz, 0.8, 1.1, 0.8);
  }
}

// ============================================================
// TSAR TAVERNS — reworked against docs/tsar-taverns-reference.md (#17).
// Compass: +x = north, +z = east (top-down renders +x up, +z right).
// A straight two-lane street runs west-east between the two houses and
// dead-ends both ways: a pink house + lone car close the west end, a
// sandbag/barbed-wire blockade the east. GREEN house north, YELLOW
// house south, offset along the street but still overlapping across it
// so their upstairs windows face each other — the map's signature duel.
// Each house: slatted picket front yard, attached garage opening onto a
// driveway, and THREE ways upstairs (interior stair, exterior stair to
// the rear deck, and a crate-stack climb onto the garage roof and in
// through the upstairs window). Backyards behind each house are the team
// spawns (garden, shed, plus a swing set south).
// Two side lanes run from the backyard gates around to the street ends.
// Point-symmetric about the origin except the street ends and the two
// backyard signature props.
// ============================================================
function buildTsarTaverns(scene, colliders) {
  const k = new MapKit(scene, colliders);
  const W = 28, D = 20; // half extents: x = across the street, z = along it
  const T = 0.3;
  const DESERT = 0xc9a97c, LAWN = 0x567f3c, ASPHALT = 0x5b5e63,
        SIDEWALK = 0x8f8d86, CONCRETE = 0x9b9890, CURB = 0xb0aca2,
        TEAL = 0x4fb3a5, YELLOW = 0xd8c052, PINK = 0xd8a8b8,
        TRIM = 0xf0eee6, GLASS = 0x262a30, POLE = 0x6a5138,
        wood = 0x8a6d4a, hedge = 0x4a6a3a, DIRT = 0x6b4b2e;
  const ns = { solid: false }, nsf = { solid: false, shadow: false };

  scene.background = new THREE.Color(0x9fc4e0);
  scene.fog = new THREE.Fog(0x9fc4e0, 70, 160);

  k.finish('siding', YELLOW, TEAL, PINK);
  for (const color of [GLASS,0x273640]) k.mat(color).userData.glazing = true;
  k.finish('grass', LAWN);
  k.finish('asphalt',ASPHALT);
  k.finish('boards', wood);
  const fC = 0xba8757;
  k.finish('oak',fC,0x7a6248,0x9a7a55);
  k.finish('tile',0xc4b69e);
  k.finish('concrete', SIDEWALK, CONCRETE);
  // ---- ground: desert beyond, lawn inside
  k.box(0, -0.55, 0, 1200, 1, 1200, DESERT, nsf); // extends past the nuke-cutscene fog so the map isn't a floating square
  k.box(0, -0.5, 0, W * 2 + 2, 1, D * 2 + 2, LAWN);
  function disc(x, y, z, r, h, color) {                  // flat cylinder, visual only
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 40), k.mat(color));
    // Match the road projection where the circular turnaround overlaps it.
    const {position,uv,normal} = m.geometry.attributes;
    for (let i=0;i<position.count;i++) {
      if (normal.getY(i)>0) uv.setXY(i,(x+position.getX(i))/6,(z+position.getZ(i))/6);
    }
    m.position.set(x, y, z);
    m.receiveShadow = true;
    scene.add(m);
  }

  // ---- street: straight two lanes the full length, with a turnaround
  // bulb at the west dead end (the only place a cul-de-sac circle belongs)
  const BULBZ = -10.2;
  disc(0, 0.012, BULBZ, 6.2, 0.024, SIDEWALK);
  disc(0, 0.03, BULBZ, 5.45, 0.02, CURB);
  disc(0, 0.03, BULBZ, 5.2, 0.024, ASPHALT);
  k.box(0, 0.03, 0.9, 8.4, 0.024, 30.2, ASPHALT, nsf);   // z: -14.2 .. 16.0
  for (const sx of [-1, 1]) {
    k.box(sx * 4.35, 0.045, 2.4, 0.3, 0.02, 27.2, CURB, nsf);      // z: -11.2 .. 16.0
    k.box(sx * 5.15, 0.012, 2.4, 1.3, 0.024, 27.2, SIDEWALK, nsf);
  }
  for (const z of [-6.5, -3.5, 7.5, 10.5, 13.5])
    k.box(0, 0.05, z, 0.22, 0.02, 1.5, 0xd8c860, nsf);   // centre dashes

  // ---- perimeter fence + invisible walls
  k.wall('z', -D, D, -W, 2.4, T, wood);
  k.wall('z', -D, D, W, 2.4, T, wood);
  k.wall('x', -W, W, -D, 2.4, T, wood);
  k.wall('x', -W, W, D, 2.4, T, wood);
  k.blocker(-W, 5, 0, 0.5, 10, D * 2);
  k.blocker(W, 5, 0, 0.5, 10, D * 2);
  k.blocker(0, 5, -D, W * 2, 10, 0.5);
  k.blocker(0, 5, D, W * 2, 10, 0.5);

  // Point-symmetric builder: s=1 lays out the south/yellow half,
  // s=-1 mirrors it through the origin for the north/green half.
  const xform = s => ({
    wall: (axis, a1, a2, at, h, thick, col, ops = [], y0 = 0) =>
      k.wall(axis, Math.min(s * a1, s * a2), Math.max(s * a1, s * a2), s * at, h, thick, col,
        ops.map(o => ({
          a: Math.min(s * o.a, s * o.b), b: Math.max(s * o.a, s * o.b),
          bottom: o.bottom, top: o.top,
        })), y0),
    box: (cx, cy, cz, w, h, d, col, opts) => k.box(s * cx, cy, s * cz, w, h, d, col, opts),
    blocker: (cx, cy, cz, w, h, d) => k.blocker(s * cx, cy, s * cz, w, h, d),
    picket: (axis, a1, a2, at, col, gaps = []) =>
      k.picketFence(axis, Math.min(s * a1, s * a2), Math.max(s * a1, s * a2), s * at, col,
        gaps.map(g => ({ a: Math.min(s * g.a, s * g.b), b: Math.max(s * g.a, s * g.b) }))),
  });

  // ---- house: footprint x -18..-9.5 (front wall on the street at
  // x=-9.5), z -9..3; attached garage z 3..7.4. Ground floor: living
  // room on the street, kitchen/back room behind. Second storey with
  // street-facing windows, a rear deck and a garage-roof window.
  const H1 = 2.8, H2 = 2.6, TOP = H1 + H2, GROOF = 2.75; // garage roof centre
  function pitchedRoof(x,y,z,half,depth,rise,color,wall) {
    const pitch = Math.atan2(rise,half);
    const run = Math.hypot(half,rise);
    // One solid triangular gable under two sloping roof planes.
    const shape = new THREE.Shape();
    shape.moveTo(-half,0);
    shape.lineTo(half,0);
    shape.lineTo(0,rise);
    shape.closePath();
    const gable = new THREE.ExtrudeGeometry(shape,{depth:depth-.32,bevelEnabled:false});
    const {position,normal,uv} = gable.attributes;
    for (let i=0;i<position.count;i++) {
      uv.setXY(i,(normal.getZ(i) ? position.getX(i) : position.getZ(i))/6,position.getY(i)/6);
    }
    const end = new THREE.Mesh(gable,k.mat(wall));
    end.position.set(x,y,z-depth/2+.16);
    end.castShadow = end.receiveShadow = true;
    scene.add(end);
    for (const side of [-1,1]) {
      const center = x+side*half/2;
      const panel = k.box(center,y+rise/2,z,run+.12,.105,depth,color,ns);
      panel.rotation.z = -side*pitch;
      for (const edge of [-1,1]) {
        const rake = k.box(center,y+rise/2-.05,z+edge*depth/2,run+.16,.158,.105,TRIM,ns);
        rake.rotation.z = -side*pitch;
      }
      k.box(x+side*half,y-.056,z,.17,.155,depth+.11,TRIM,ns);
    }
    k.box(x,y+rise+.04,z,.23,.085,depth+.12,color,ns);
    k.trim(scene,add => {
      for (const edge of [-1,1]) {
        const face = z+edge*(depth/2-.13);
        add(x,y+rise*.38,face,1.04,rise*.46,.1,TRIM);
        for (let i=0;i<4;i++) add(x,y+rise*(.23+i*.093),face+edge*.056,.89,rise*.048,.025,0x4d5351);
      }
    });
  }
  const cushionGeo = new THREE.SphereGeometry(.5,16,12);
  const vertices = cushionGeo.attributes.position;
  const roundEdge = v => Math.sign(v)*Math.pow(Math.abs(2*v),.31)*.5;
  for (let i=0;i<vertices.count;i++) {
    vertices.setXYZ(i,roundEdge(vertices.getX(i)),roundEdge(vertices.getY(i)),roundEdge(vertices.getZ(i)));
  }
  cushionGeo.computeVertexNormals();
  function cushion(s,x,y,z,w,h,d,color,tilt=0) {
    const mesh = new THREE.Mesh(cushionGeo,k.mat(color));
    mesh.position.set(s*x,y,s*z);
    mesh.scale.set(w,h,d);
    mesh.rotation.z = -tilt*s;
    mesh.receiveShadow = mesh.castShadow = true;
    scene.add(mesh);
  }
  function house(s, wallC, innerC, roofC) {
    const t = xform(s);
    const wallStart = scene.children.length;
    // ---- ground floor shell
    t.wall('z', -9, 3, -9.5, H1, T, wallC, [
      { a: -1.4, b: -0.2, top: 2.2 },                   // front door
      { a: -7.0, b: -4.6, bottom: 0.95, top: 2.6 },     // picture window (vaultable)
    ]);
    t.wall('z', -9, 3, -18, H1, T, wallC, [
      { a: -6.0, b: -4.8, top: 2.2 },                   // back door -> backyard spawn
      { a: 0.4, b: 2.0, bottom: 0.95, top: 2.6 },       // kitchen window
    ]);
    // 'x' runs span T/2 past both ends: two wall runs meeting at an L leave
    // an uncovered corner post you could see clean through at a diagonal
    t.wall('x', -18.15, -9.35, -9, H1, T, wallC, [{ a: -16.2, b: -14.4, bottom: 0.95, top: 2.6 }]);
    t.wall('x', -18.15, -9.35, 3, H1, T, wallC, [{ a: -14.6, b: -13.4, top: 2.2 }]); // door -> garage
    t.wall('z', -7.0, 3, -13.5, H1, T, innerC, [{ a: -3.5, b: -2.3, top: 2.2 }]); // kitchen wall
    // ---- second storey
    t.wall('z', -9, 3, -9.5, H2, T, wallC, [
      { a: -7.6, b: -5.6, bottom: 0.9, top: 2.3 },      // the two street windows
      { a: -1.2, b: 0.8, bottom: 0.9, top: 2.3 },       // ...this one faces its twin
    ], H1);
    t.wall('z', -9, 3, -18, H2, T, wallC, [
      { a: -1.0, b: 0.2, top: 2.2 },                    // door out to the rear deck
      { a: -7.2, b: -5.6, bottom: 0.9, top: 2.3 },
    ], H1);
    t.wall('x', -18.15, -9.35, -9, H2, T, wallC, [{ a: -15.8, b: -14.0, bottom: 0.9, top: 2.3 }], H1);
    // sill 0.45 above the upstairs floor = 0.4 above the garage roof:
    // the "climb in through the main window" route (vault zone)
    t.wall('x', -18.15, -9.35, 3, H2, T, wallC, [{ a: -14.4, b: -12.8, bottom: 0.45, top: 2.05 }], H1);
    t.wall('x', -18, -14.0, -5.5, H2, T, innerC, [{ a: -16.4, b: -15.2, top: 2.2 }], H1); // bedroom
    // Skin the inside face of each exterior wall segment. Reusing the cuts
    // preserves the exact door, window and stair clearances on both floors.
    const plaster = s>0 ? 0xe0d5bf : 0xc3d4cf;
    const segments = scene.children.slice(wallStart);
    for (const wall of segments) {
      if (wall.material !== k.mat(wallC)) continue;
      const {width:w,height:h,depth:d} = wall.geometry.parameters;
      const {x,y,z} = wall.position;
      const alongX = d === T;
      const nx = alongX ? 0 : Math.sign(-13.75*s-x);
      const nz = alongX ? Math.sign(-3*s-z) : 0;
      const skin = (cy,height,offset,thickness,tint) =>
        k.box(x+nx*offset,cy,z+nz*offset,alongX?w:thickness,height,alongX?thickness:d,tint,nsf);
      skin(y,h,.155,.014,plaster);
      const bottom = y-h/2;
      if (Math.abs(bottom)<.001 || Math.abs(bottom-H1)<.001)
        skin(bottom+.081,.154,.18,.04,0x7e5d41);
    }
    t.box(-11.55,.006,-3,3.9,.012,11.96,fC,nsf);
    t.box(-15.75,.006,-3,4.5,.012,11.96,0xc4b69e,nsf);
    t.box(-13.75,.006,5.2,8.45,.012,4.4,CONCRETE,nsf);
    t.box(-13.75,2.642,-2.2,8.45,.016,10.4,TRIM,nsf);
    t.box(-16,2.642,-8.2,4,.016,1.6,TRIM,nsf);
    t.box(-13.75,5.19,-3,8.45,.02,12,TRIM,nsf);
    k.mat(0xffefcf).emissive.setHex(0xc7ab83);
    for (const y of [2.54,5.09]) for (const x of [-15.68,-11.58]) {
      for (const z of [-5.85,-.15]) {
        t.box(x,y+.065,z,.51,.072,.51,0x534f47,nsf);
        t.box(x,y,z,.441,.078,.441,0xffefcf,nsf);
      }
    }
    // ---- upstairs floor slab, hole over the staircase
    t.box(-13.75, H1 - 0.075, -2.2, 8.5, 0.15, 10.4, fC);
    t.box(-16.0, H1 - 0.075, -8.2, 4.0, 0.15, 1.6, fC);
    t.box(-11.85, H1 + 0.42, -7.35, 4.7, 0.85, 0.1, innerC); // rail at the hole
    // ---- interior staircase (0.4 m risers: bots follow, stepUp is 0.55).
    // Pulled ~0.4 m off the street wall (x0 was -10.6): the bottom tread used
    // to leave only a sub-body-width slot against the front wall, so there was
    // no room to stand at the foot of the run and start the climb.
    const stairX0 = -11.0;
    for (let i = 0; i < 7; i++)
      t.box(stairX0 - 0.53 * i, 0.2 * (i + 1), -8.225, 0.56, 0.4 * (i + 1), 1.55, 0x7a6248);
    // ---- open-side banister: a stepped guard rail down the room side of the
    // run (the wall side, z -9, is already closed). Sits on the outer lip of
    // each tread ~0.9 m proud and meets the floor-hole rail at the top, so you
    // can't walk off the open edge of the stairs.
    const stairRailC = 0x5a4632;
    for (let i = 0; i < 7; i++) {
      const tread = 0.4 * (i + 1);
      t.box(stairX0 - 0.53 * i, tread + 0.45, -7.52, 0.56, 0.9, 0.12, stairRailC);
    }
    // Keep the stepped guard solid and bridge the posts with a continuous rail.
    k.trim(scene,add => {
      const panel = (x,y,z,w,h,d,tint) => add(x*s,y,z*s,w,h,d,tint);
      for (let i=0;i<7;i++) {
        const x = stairX0-.53*i, y = .4*(i+1);
        panel(x,y-.019,-8.225,.61,.053,1.55,0xaf8252);
        panel(x+.274,y-.215,-8.21,.032,.335,1.41,0xd4c9ac);
        panel(x,(y+.86)*.5,-7.438,.525,y+.84,.024,0xcabda2);
        panel(x+.225,(y+1)*.5,-7.52,.092,y+1,.201,0x604732);
        panel(x+.225,y+.908,-7.52,.125,.048,.219,0xbe9660);
        panel(x,y+.884,-7.52,.535,.048,.17,0x745336);
        if (i<6) panel(x+.225,y+1.005,-7.52,.071,.095,.083,0x65513a);
      }
      panel(-11.85,3.66,-7.35,4.76,.073,.177,0x67452d);
    });
    k.beam(-10.69*s,1.42,-7.52*s,-14.03*s,3.94,-7.52*s,.102,0x734d2c,ns);
    // Retain the stepped collision envelope for the pitched roof.
    t.blocker(-13.75, TOP + .14, -3, 9.9, .28, 13.4);
    t.blocker(-13.75, TOP + .42, -3, 6.6, .28, 13.4);
    t.blocker(-13.75, TOP + .7, -3, 3.4, .28, 13.4);
    pitchedRoof(-13.75*s,TOP,-3*s,4.95,13.4,.88,roofC,wallC);
    t.box(-16.2, TOP + 0.95, -6.5, 0.8, 1.5, 0.8, 0x8a5a4a);
    t.box(-13.75, TOP - 0.1, -3, 10.1, 0.2, 13.6, TRIM, ns);   // fascia
    // ---- white trim: floor band + slim corner boards (not fence posts)
    t.box(-13.75, H1, -9.18, 8.9, 0.34, 0.12, TRIM, ns);
    t.box(-13.75, H1, 3.18, 8.9, 0.34, 0.12, TRIM, ns);
    t.box(-9.32, H1, -3, 0.12, 0.34, 12.4, TRIM, ns);
    t.box(-18.18, H1, -3, 0.12, 0.34, 12.4, TRIM, ns);
    t.box(-9.3, 0.88, -5.8, 0.12, 0.14, 2.7, TRIM, ns);        // picture-window sill
    t.box(-9.3, 2.67, -5.8, 0.12, 0.14, 2.7, TRIM, ns);        // ...and header
    t.box(-9.3, H1 + 0.83, -6.6, 0.12, 0.14, 2.3, TRIM, ns);   // upstairs sills
    t.box(-9.3, H1 + 0.83, -0.2, 0.12, 0.14, 2.3, TRIM, ns);
    // ---- attached garage, opening onto the street; roof is walkable
    t.wall('z', 3, 7.4, -18, H1, T, wallC);
    t.wall('x', -18.15, -9.35, 7.4, H1, T, wallC);
    t.wall('z', 3, 7.4, -9.5, H1, T, wallC, [{ a: 3.7, b: 6.7, top: 2.35 }]); // garage door
    // roof ends inside the rear wall (z 7.5), not overhanging it: the crate
    // climb runs up the outside of that wall (z 7.55..8.55) and a rear eave
    // put a ceiling over the upper steps, head-blocking the route
    t.box(-13.75, GROOF, 5.05, 8.9, 0.2, 4.9, roofC);
    t.box(-13.75, GROOF - 0.03, 5.0, 9.1, 0.12, 5.0, TRIM, ns);   // eave
    // Open shutters leave the full vaultable rectangle clear.
    const shutter = s>0 ? 0x4c605a : 0x455467;
    k.trim(scene,add => {
      const piece = (x,y,z,w,h,d,tint) => add(x*s,y,z*s,w,h,d,tint);
      function shutters(x,y,z,width,height,front) {
        const panel = (u,v,out,w,h,d,tint) => front
          ? piece(x+out,y+v,z+u,d,h,w,tint)
          : piece(x+u,y+v,z-out,w,h,d,tint);
        for (const sign of [-1,1]) {
          const center = sign*(width/2+.37);
          panel(center,0,.055,.45,height+.14,.066,shutter);
          for (const edge of [-1,1]) {
            panel(center+edge*.198,0,.098,.047,height+.14,.045,shutter);
            panel(center,height*.5*edge,.098,.36,.064,.045,shutter);
          }
          for (let i=0;i<12;i++) panel(center,(i-5.5)*(height-.11)/12,.095,.35,.045,.027,0x364443);
        }
        panel(0,height/2+.106,.077,width+.32,.086,.147,TRIM);
        panel(0,-height/2-.073,.09,width+.29,.095,.21,TRIM);
      }
      shutters(-9.35,1.775,-5.8,2.4,1.65,true);
      for (const z of [-6.6,-.2]) shutters(-9.35,4.4,z,2,1.4,true);
      shutters(-15.3,1.775,-9.15,1.8,1.65,false);
      shutters(-14.9,4.4,-9.15,1.8,1.4,false);
      for (const x of [-18.09,-9.41]) {
        piece(x,2.66,-9.1,.218,5.32,.208,TRIM);
        piece(x,4.07,3.09,.218,2.48,.208,TRIM);
      }
      // Front gutter, elbow, downspout and wall straps.
      piece(-8.73,5.31,-3,.163,.138,13.5,0xc9c7b8);
      piece(-9.0,5.17,-8.59,.65,.103,.119,TRIM);
      piece(-8.73,5.225,-8.59,.105,.16,.119,TRIM);
      piece(-9.27,2.64,-8.59,.113,5.05,.119,TRIM);
      for (const y of [.44,2.31,4.72]) piece(-9.26,y,-8.59,.136,.06,.155,0x898e86);
      piece(-9.19,.126,-8.59,.266,.122,.124,TRIM);
      // Recessed entry casing and overhead garage door track.
      for (const z of [-1.5,-.1]) piece(-9.3,1.1,z,.135,2.2,.167,TRIM);
      piece(-9.3,2.298,-.8,.164,.18,1.64,TRIM);
      for (const z of [3.58,6.82]) piece(-9.31,1.18,z,.12,2.36,.22,TRIM);
      piece(-9.31,2.47,5.2,.12,.225,3.46,TRIM);
      for (const z of [3.78,6.62]) piece(-11.3,2.42,z,3.45,.055,.076,0x4f5456);
    });
    // ---- rear deck at second-floor level + exterior staircase down
    // deck + stairs stop at the wall's outer face (x -18.15): wider spans
    // used to punch 0.15 through into the garage/kitchen interiors
    t.box(-19.375, 2.7, -0.15, 2.45, 0.2, 3.7, 0x9a7a55);
    for (const pz of [-1.6, 1.3]) t.box(-20.3, 1.3, pz, 0.16, 2.6, 0.16, 0x9a7a55);
    t.box(-20.55, 3.2, -0.15, 0.1, 0.8, 3.7, TRIM);
    t.box(-19.3, 3.2, -2.0, 2.6, 0.8, 0.1, TRIM);
    for (let i = 0; i < 7; i++)
      t.box(-19.325, 0.2 * (i + 1), 4.9 - 0.52 * i, 2.35, 0.4 * (i + 1), 0.56, 0x7a6248);
    k.beam(s * -20.45, 1.0, s * 4.95, s * -20.45, 3.15, s * 1.65, 0.12, 0x7a6248, ns);
    k.beam(s * -20.45, 0.55, s * 4.95, s * -20.45, 2.45, s * 1.65, 0.08, 0x7a6248, ns);
    // Fit upholstery inside the original cover envelopes. Sink the cushion
    // edges into the frame and retain the solid backing toward the stairs.
    const couch = s>0 ? 0x8a4736 : 0x476676;
    t.blocker(-12.8,.4,-6,1.1,.8,2.2);
    t.box(-12.82,.188,-6,1.01,.345,2.12,0x493124,ns);
    t.box(-13.19,.535,-6,.302,.49,2.18,couch,ns);
    for (const edge of [-1,1]) {
      cushion(s,-12.8,.45,-6+edge*.971,1.105,.68,.262,couch);
      cushion(s,-12.72,.391,-6+edge*.422,.895,.226,.861,couch);
      cushion(s,-13.024,.596,-6+edge*.422,.247,.454,.855,couch,-.19);
    }
    t.box(-17.3,.5,1.4,1,1,2.6,0xb0aca0);
    t.blocker(-17,H1+.3,-6.6,1.5,.6,2);
    t.box(-17,H1+.172,-6.6,1.484,.344,1.985,0x53463a,ns);
    cushion(s,-17,H1+.396,-6.6,1.51,.237,2.01,0xe5dcca);
    cushion(s,-17,H1+.49,-6.38,1.523,.213,1.546,0x50657b);
    for (const x of [-17.36,-16.64]) cushion(s,x,H1+.543,-7.31,.672,.18,.412,0xe6dcc8);
    t.box(-16.8,H1+.35,2,1.4,.7,1.1,0x84765a);
    k.trim(scene,add => {
      for (let i=0;i<3;i++) {
        add(-16.8*s,H1+.135+i*.215,1.443*s,1.32,.194,.04,0x6e513b);
        for (const x of [-17.14,-16.46]) add(x*s,H1+.135+i*.215,1.406*s,.126,.037,.044,0xb29966);
      }
    });
  }
  house(1, YELLOW, 0xcfc7b2, 0x4e4a44);  // yellow house, south (shifted west)
  house(-1, TEAL, 0xcfc7b2, 0x55504a);   // green house, north (shifted east)

  // ---- yards: slatted picket front yard with a gate, driveway onto the
  // street, gated backyard spawn behind the house (one set per half)
  function yard(s) {
    const t = xform(s);
    const roofC = s > 0 ? 0x4e4a44 : 0x55504a;
    // front pickets: ONE collider per run (rayWorld is O(colliders))
    t.picket('z', -9.5, 2.6, -6.5, TRIM, [{ a: -1.35, b: -0.35 }]);   // gate to the walk
    t.picket('x', -9.5, -6.5, -9.5, TRIM);
    // porch: slab, posts, and a header beam — no mid-height rails (they were
    // non-solid and players walked straight through them at the front door)
    t.box(-8.6, 0.05, -0.9, 1.8, 0.1, 3.0, CONCRETE, ns);
    for (const pz of [-2.2, 0.4]) t.box(-7.8, 1.2, pz, 0.16, 2.4, 0.16, TRIM);
    t.box(-7.8, 2.28, -0.9, 0.14, 0.14, 2.8, TRIM, ns);      // porch beam
    t.box(-8.6, 2.5, -0.9, 2.0, 0.16, 3.4, roofC);
    t.box(-8.0, 0.02, -0.85, 3.0, 0.02, 1.2, CONCRETE, nsf); // front walk
    t.box(-6.0, 0.02, -0.85, 1.4, 0.02, 1.2, CONCRETE, nsf);
    t.box(-6.0, 0.5, -2.4, 0.12, 1.0, 0.12, 0x50524f);       // mailbox
    t.box(-6.0, 1.12, -2.4, 0.34, 0.26, 0.55, 0x9a3a30);
    // driveway pad out to the sidewalk
    t.box(-7.65, 0.02, 5.2, 3.7, 0.02, 4.4, SIDEWALK, nsf);
    // "series of climbable objects" -> garage roof -> upstairs window.
    // 0.5 m risers (under stepUp's 0.55, with float slack) so players and
    // bots can both walk the third upstairs route.
    const climb = [[-10.7, 0.5], [-11.65, 1.0], [-12.6, 1.5], [-13.55, 2.0], [-14.5, 2.5]];
    for (let i = 0; i < climb.length; i++)
      t.box(climb[i][0], climb[i][1] / 2, 8.05, 0.95, climb[i][1], 1.0, i % 2 ? 0x6e5e40 : 0x7a6a4a);
    // backyard spawn: deeper board-fenced yard with a gate at each end
    // onto the side lanes
    t.wall('x', -28, -17.85, -10.5, 2.2, T, wood, [{ a: -25.8, b: -24.4 }]);
    t.wall('z', -10.5, -9, -18, 2.2, T, wood);
    t.wall('x', -28, -17.85, 8.8, 2.2, T, wood, [{ a: -24.4, b: -23.0 }]);
    t.wall('z', 7.4, 8.8, -18, 2.2, T, wood);
    // garden plot at the very rear + shed + spawn cover
    t.box(-25.6, 0.03, -7.8, 3.6, 0.06, 3.6, DIRT, nsf);
    for (let i = 0; i < 3; i++) t.box(-25.6, .084, -9.0 + 1.2 * i, 3.2, .055, .4, 0x483224, ns);
    t.box(-26.2, 1.05, -4.65, 1.8, 2.1, 1.7, 0xdad7cc);
    t.box(-26.2, 2.2, -4.65, 2.1, 0.2, 2.0, wood, ns);
    t.box(-25.28, 0.95, -4.65, 0.06, 1.7, 0.7, 0x8a8478, ns);
    k.crate(-23.2*s,-9.6*s,1.2);
    k.crate(-26.2*s,3.2*s,1,0x6e5e40);
    // corner-lawn dressing on the side lane
    t.box(-20.5, 1.45, 14.5, 2.3, 2.5, 5.6, s > 0 ? 0xd8d5c8 : 0xcfd4c4); // camper
    t.box(-20.5, 0.11, 14.5, 2.1, 0.18, 5.4, 0x2a2c30);   // skirt: bottom floats
    // at 0.2 — close the prone-height see/shoot-under gap
    t.box(-19.32, 1.9, 14.5, 0.06, 0.6, 4.2, GLASS, ns);
    t.box(-8.6, 0.85, 12.4, 1.3, 1.7, 3.2, hedge);
    t.box(-13.5, 0.85, 11.0, 3.0, 1.7, 1.2, hedge);
  }
  yard(1);
  yard(-1);

  // ---- backyard signature prop: complete swing set behind the yellow
  // house (south)
  (function swingSet(x, z) {
    const red = 0x9a3a30, chain = 0x3a3a38, seat = 0x2f5f8f;
    for (const sz of [-1.55, 1.55]) {
      k.beam(x - 0.95, 0.05, z + sz, x, 2.05, z + sz, 0.1, red, ns);
      k.beam(x + 0.95, 0.05, z + sz, x, 2.05, z + sz, 0.1, red, ns);
      k.beam(x - 0.72, 0.62, z + sz, x + 0.72, 0.62, z + sz, 0.08, red, ns);
    }
    k.box(x, 2.05, z, 0.14, 0.14, 3.35, red, ns);
    for (const sz of [-0.62, 0.62]) {
      k.beam(x - 0.16, 1.95, z + sz, x - 0.16, 0.52, z + sz, 0.035, chain, ns);
      k.beam(x + 0.16, 1.95, z + sz, x + 0.16, 0.52, z + sz, 0.035, chain, ns);
      k.box(x, 0.44, z + sz, 0.52, 0.07, 0.26, seat, ns);
    }
    k.blocker(x, 1.0, z, 2.0, 2.1, 3.7);
  })(-22.6, 0.6);
  // Derive runs from the cut wall segments so the braces stop at each gate.
  k.trim(scene, add => {
    for (const wall of scene.children) {
      if (wall.material !== k.mat(wood)) continue;
      const { width:w, height:h, depth:d } = wall.geometry.parameters;
      if (Math.min(w,d) !== T) continue;
      const {x,z} = wall.position;
      const length = Math.max(w,d);
      const panel = (u,y,v,a,b,c,tint) => w>d
        ? add(x+u,y,z+v,a,b,c,tint)
        : add(x+v,y,z+u,c,b,a,tint);
      for (const y of [.39,h-.39]) panel(0,y,0,length,.115,T+.07,0x6b5036);
      panel(0,h,0,length,.07,T+.06,0xa07f52);
      const posts = Math.ceil(length/2.8);
      for (let i=0;i<=posts;i++) {
        const u = (i/posts-.5)*(length-.15);
        panel(u,h/2,0,.15,h+.12,T+.12,0x65482e);
        panel(u,h+.076,0,.19,.065,T+.15,0x97754b);
        for (const y of [.39,h-.39]) panel(u,y,0,.038,.038,T+.14,0x38342e);
      }
    }
  });
  // ---- west dead end: pink house, closed, with the lone car in front
  k.box(0, 2.5, -17.4, 15, 5.0, 4.8, PINK);
  k.blocker(0,5.14,-17.4,16.4,.28,5.8);
  k.blocker(0,5.42,-17.4,11,.28,5.8);
  pitchedRoof(0,5,-17.4,8.2,5.8,.72,0x6a6660,PINK);
  k.box(-3.6, 5.8, -17.6, 0.8, 1.4, 0.8, 0x8a5a4a);         // chimney
  k.box(0, 4.9, -14.95, 15.2, 0.24, 0.14, TRIM, ns);        // fascia
  for (const sx of [-4.6, 4.6]) {
    k.box(sx, 1.6, -14.94, 2.2, 1.4, 0.08, GLASS, ns);      // windows
    k.box(sx, 3.7, -14.94, 2.0, 1.2, 0.08, GLASS, ns);
  }
  k.trim(scene, add => {
    for (const x of [-4.6,4.6]) {
      for (const [y,w,h] of [[1.6,2.2,1.4],[3.7,2,1.2]]) {
        for (const side of [-1,1]) {
          add(x+side*w/2,y,-14.88,.1,h,.08,TRIM);
          add(x,y+side*h/2,-14.88,w+.12,.1,.08,TRIM);
          add(x+side*(w/2+.26),y,-14.9,.34,h,.08,0x43484d);
        }
        add(x,y,-14.87,.065,h,.08,TRIM);
        add(x,y,-14.87,w,.065,.08,TRIM);
      }
    }
  });
  k.box(0, 1.15, -14.94, 1.3, 2.3, 0.1, 0x8a3a30, ns);      // front door
  k.box(0, 0.06, -14.4, 2.6, 0.12, 1.2, CONCRETE, ns);      // stoop
  // Closed entry with a divided transom, inset panels and flanking lamps.
  k.box(0,2.67,-14.94,1.36,.55,.09,GLASS,ns);
  k.trim(scene,add => {
    const red = 0xa74937, reveal = 0x672c25, brass = 0xc39c52;
    for (const side of [-1,1]) {
      add(side*.746,1.53,-14.88,.175,2.96,.21,TRIM);
      add(side*.22,2.67,-14.857,.041,.54,.052,TRIM);
      add(side*1.055,1.84,-14.88,.214,.431,.224,0x383330);
      add(side*1.055,1.844,-14.75,.166,.276,.089,0xe0c692);
      add(side*1.055,2.063,-14.825,.285,.079,.324,0x3e3631);
      for (const [y,h] of [[.56,.58],[1.55,.997]]) {
        add(side*.296,y,-14.877,.505,h,.034,reveal);
        add(side*.296,y,-14.853,.431,h-.08,.047,red);
        add(side*.296,y,-14.827,.374,h-.14,.008,0x86312a);
      }
    }
    add(0,2.34,-14.856,1.48,.119,.17,TRIM);
    add(0,3.034,-14.812,1.933,.165,.352,TRIM);
    add(0,3.154,-14.82,2.08,.088,.418,0x6d6259);
    add(.551,1.106,-14.826,.093,.285,.061,brass);
    add(.49,1.11,-14.756,.196,.046,.078,brass);
    add(0,.157,-14.846,1.268,.067,.146,0x4b3e33);
    add(0,.127,-14.406,1.044,.018,.551,0x493c30);
  });
  k.car(-2.6, -12.8, 0xd8d5c8);                              // the lone car

  // ---- east dead end: sandbag + barbed-wire blockade, army truck behind
  k.sandbags(0, 0.55, 16.3, 10.5, 1.1, 1.0, 0x8f8060);
  k.sandbags(-3.4, 0.35, 15.5, 2.2, 0.7, 0.8, 0x8f8060);
  k.sandbags(3.2, 0.35, 15.6, 1.8, 0.7, 0.8, 0x8f8060);
  for (let px = -5; px <= 5; px += 2.5) k.box(px, 0.9, 16.8, 0.1, 1.8, 0.1, 0x4a4a48);
  // The wire and posts are the collision here. A former 13 x 6 m invisible
  // blocker covered the entire barricade, so enemies visible between the
  // strands could not be shot. Keep each visible strand solid and leave the
  // open air between the sandbags/wire clear to hitscan and bot LOS.
  k.box(0, 1.35, 16.8, 11, 0.04, 0.04, 0x3a3a38);
  k.box(0, 1.7, 16.8, 11, 0.04, 0.04, 0x3a3a38);
  k.box(0.5, 1.3, 18.4, 2.4, 2.2, 3.2, 0x4a5240);           // truck behind the wire
  k.box(0.5, 0.11, 18.4, 2.2, 0.18, 3.0, 0x2a2c30);         // skirt: floating bottom
  // The burnt sedan has a shorter wheelbase and a collapsed cabin. Scale
  // the visual assembly while retaining the two original cover volumes.
  k.blocker(0,.5,11,1.8,1,4);
  k.blocker(0,1.25,11.2,1.7,.55,1.9);
  const wreck = new THREE.Group();
  const wreckKit = new MapKit(wreck,[]);
  wreckKit.car(0,0,0x4c3a31,true);
  wreckKit.trim(wreck,add => {
    add(0,1.108,-1.46,1.62,.025,1.18,0x262427);
    for (const side of [-1,1]) {
      for (let i=0;i<5;i++) {
        const z = 1.43+i*.11;
        add(side*.908,.87,z,.022,.39-i*.047,.098,0x312c2a);
      }
      for (const z of [-.64,1.04]) add(side*.856,1.24,z,.023,.19,.075,0x17191b);
    }
  });
  wreck.scale.set(1,1.525/1.7,4/4.2);
  wreck.position.z = 11;
  scene.add(wreck);

  // ---- school bus, angled in the middle of the street
  const busG = new THREE.Group();
  function bpart(x, y, z, w, h, d, color) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), k.mat(color));
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    busG.add(m);
  }
  bpart(0, 1.7, 0, 2.5, 2.4, 8.4, 0xe8b820);        // body
  bpart(0, 3.02, 0, 2.55, 0.2, 8.5, 0xf0eee4);      // white roof
  bpart(0, 1.05, 4.9, 2.3, 1.1, 1.5, 0xe8b820);     // hood
  bpart(0, 0.62, 5.75, 2.3, 0.5, 0.2, 0x3a3d42);    // bumper
  bpart(0, 0.26, 0, 2.3, 0.48, 8.2, 0x22242a);      // undercarriage skirt: closes the
  // ground gap so a prone camera (eye 0.35) can't see under/into the bus
  bpart(0, 0.26, 4.9, 2.2, 0.48, 1.6, 0x22242a);    // ...and under the hood
  bpart(0, 2.32, 4.24, 2.2, 1.0, 0.1, GLASS);       // windshield
  for (const sx of [-1, 1]) {
    bpart(sx * 1.28, 2.35, -0.4, 0.06, 0.85, 6.8, GLASS);
    bpart(sx * 1.28, 0.95, -0.4, 0.06, 0.35, 6.8, 0x1c1e22);
    for (const zw of [-2.9, 2.9]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.3, 12), k.mat(0x1c1e22));
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(sx * 1.15, 0.5, zw);
      wheel.castShadow = true;
      busG.add(wheel);
    }
  }
  const chrome = 0x888e91, gasket = 0x1d232a, headlight = 0xffebae;
  k.trim(busG, add => {
    add(0, 1.21, 5.67, 1.18, .69, .045, gasket);
    for (let j = 0; j < 7; j++) add(0, .949 + j*.09, 5.7, 1.1, .026, .025, chrome);
    add(0, 2.32, 4.31, .06, 1, .04, gasket);
    add(0, 2.71, 4.3, 2.2, .14, .025, 0x485462);
    add(0, 2.24, -4.22, 2.23, .93, .05, GLASS);
    add(0, 1.59, -4.25, .973, 2.16, .06, 0xe8b820);
    add(0, 2.24, -4.3, .81, .86, .05, GLASS);
    add(0, .59, -4.24, 2.54, .24, .1, gasket);
    for (const side of [-1,1]) {
      add(side*.88,1.23,5.675,.42,.31,.06,gasket);
      add(side*.88,1.23,5.713,.34,.21,.03,headlight);
      add(side*.92,1.48,5.668,.23,.09,.05,0xdd651a);
      add(side*1.1,2.9,4.24,.205,.14,.1,0xaa2720);
      add(side*.99,1.14,-4.245,.22,.27,.06,0xbb241b);
      add(side*1.32,2.36,-.4,.025,.034,6.83,chrome);
      for (let i=0; i<=8; i++) add(side*1.32,2.35,-3.8+i*.85,.05,.9,.081,0xd3a321);
      for (const y of [1.25,1.35,1.82]) add(side*1.26,y,0,.045,.061,8.39,gasket);
      add(side*1.26,1.68,3.6,.041,2.16,.9,gasket);
      for (const dz of [-.19,.19]) add(side*1.286,2.23,3.6+dz,.025,.935,.32,0x44505c);
      for (const z of [-2.9,2.9]) add(side*1.31,.5,z,.04,.36,.36,chrome);
    }
  });
  const BUSX = -2.55, BUSZ = 0.7, BUSA = -0.22; // centre + yaw
  busG.position.set(BUSX, 0, BUSZ);
  busG.rotation.y = BUSA;
  scene.add(busG);
  const busSin = Math.sin(BUSA), busCos = Math.cos(BUSA);
  // AABB colliders can't rotate, so hug the yawed hull with thin slabs —
  // a few fat boxes leave stand-in pockets at the staircase corners (players
  // could walk into the windshield at the nose). Slab at local z centre `zc`,
  // half-depth hd, half-width hx, from the ground up to `top`.
  const busSlab = (zc, hd, top, hx) => {
    const wx = hx * busCos + hd * Math.abs(busSin);
    const wz = hx * Math.abs(busSin) + hd * busCos;
    k.blocker(BUSX + zc * busSin, top / 2, BUSZ + zc * busCos, wx * 2, top, wz * 2);
  };
  for (let i = 0; i < 12; i++) busSlab(-3.85 + i * 0.7, 0.36, 3.12, 1.26); // body
  // windshield / cab front — a climbable ledge (top 2.1) instead of a full
  // wall, so the hood is a two-hop route onto the roof: hood (1.24) -> ledge
  // (2.1, one jump) -> roof (3.12, a second jump). Both hops are jumps; there
  // is no walk-up staircase, so bots and casual movement don't drift up.
  busSlab(4.35, 0.2, 2.1, 1.16);
  busSlab(4.5, 0.46, 1.24, 1.16);   // hood — top 1.24 keeps the designed
  busSlab(5.4, 0.46, 1.24, 1.16);   // over-hood shooting lane; + bumper

  // ---- moving truck beside the bus (open cargo hold facing the bus)
  const TRUCKX = 3.0;
  k.box(TRUCKX, 1.85, -1.5, 2.2, 3.0, 6.6, 0xd8d5cc);                   // trailer
  k.box(TRUCKX, 0.185, -1.5, 2.0, 0.33, 6.5, 0x2a2c30);                 // skirt: trailer
  // floor is at 0.35 == prone eye height — close the see-under gap. Solid
  // (footprint strictly inside the trailer's) so sight and fire agree.
  k.box(TRUCKX, 0.11, 3.1, 1.9, 0.18, 2.4, 0x2a2c30);                   // cab skirt
  k.box(TRUCKX, 3.42, -1.5, 2.3, 0.14, 6.7, 0xe8e6df, ns);              // roof cap
  k.box(TRUCKX, 1.85, -4.82, 2.1, 2.8, 0.08, 0xb9b6ad, ns);             // rear doors
  k.box(TRUCKX, 1.15, 3.1, 2.1, 1.9, 2.6, 0xb03028);                    // cab
  k.box(TRUCKX, 2.2, 3.2, 1.9, 0.22, 2.2, 0x8a231e, ns);
  k.box(TRUCKX, 1.75, 4.42, 1.8, 0.7, 0.06, GLASS, ns);
  k.trim(scene, add => {
    add(TRUCKX,.43,4.44,2.16,.22,.14,chrome);
    add(TRUCKX,.95,4.42,1.1,.67,.072,gasket);
    for (let i=0; i<5; i++) add(TRUCKX,.72+i*.11,4.47,1.05,.04,.05,chrome);
    add(TRUCKX,1.75,4.465,.044,.69,.04,gasket);
    add(TRUCKX,1.84,-4.89,.05,2.79,.04,gasket);
    for (const side of [-1,1]) {
      add(TRUCKX+side*.819,.89,4.42,.336,.21,.085,headlight);
      add(TRUCKX+side*1.057,1.76,3.58,.05,.616,1.337,GLASS);
      add(TRUCKX+side*1.107,2.14,-1.5,.046,.31,6.597,0xa02b23);
      add(TRUCKX+side*1.107,1.91,-1.5,.046,.067,6.597,gasket);
      add(TRUCKX+side*.4,1.84,-4.9,.046,2.58,.05,chrome);
      for (let i=0; i<12; i++) add(TRUCKX+side*1.1,1.89,-4.6+i*.56,.033,2.86,.043,chrome);
      for (const z of [-3.9,-.5,3.8]) add(TRUCKX+side*1.16,.45,z,.04,.36,.36,chrome);
    }
  });
  for (const sx of [-1, 1])
    for (const zw of [-3.9, -0.5, 3.8]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.3, 12), k.mat(0x1c1e22));
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(TRUCKX + sx * 1.0, 0.45, zw);
      wheel.castShadow = true;
      scene.add(wheel);
    }

  // ---- street furniture
  function powerPole(x, z) {
    k.box(x, 2.6, z, 0.24, 5.2, 0.24, POLE);
    k.box(x, 4.75, z, 0.16, 0.16, 2.4, POLE, ns);
    k.box(x, 4.35, z, 0.14, 0.5, 0.14, 0x3a3d42, ns);
  }
  powerPole(-6.1, -7.0); powerPole(6.1, 7.0);
  powerPole(-6.1, 9.6); powerPole(6.1, -9.6);
  // Poles face each other across the street. Sample sag in world units so
  // both ends meet their insulators despite the offset between sidewalks.
  const wires = [];
  k.trim(scene, add => {
    for (const end of [-1,1]) for (const offset of [-1,-.43,.43,1]) {
      const z = end*8.3+offset;
      for (const side of [-1,1]) {
        const x = side*6.1;
        add(x,4.92,z-side*1.3,.073,.22,.073,0x4a4844);
        for (const y of [4.9,4.97]) add(x,y,z-side*1.3,.13,.038,.13,0xb3bdb6);
      }
      for (let i=0;i<16;i++) for (const j of [i,i+1]) {
        const t = j/8-1;
        wires.push(6.1*t,5.03-(.56+offset*.12)*(1-t*t),z-t*1.3);
      }
    }
  });
  const cables = new THREE.BufferGeometry();
  cables.setAttribute('position',new THREE.Float32BufferAttribute(wires,3));
  scene.add(new THREE.LineSegments(cables,new THREE.LineBasicMaterial({color:0x303335})));
  function lamp(x, z, armDir) {
    k.box(x, 1.9, z, 0.18, 3.8, 0.18, 0x8a8d90);
    k.box(x + armDir * 0.55, 3.75, z, 1.1, 0.1, 0.12, 0x8a8d90, ns);
    k.box(x + armDir * 1.05, 3.62, z, 0.45, 0.16, 0.3, 0xf0e8c0, ns);
  }
  lamp(5.9, 12.6, -1);
  lamp(-5.9, -4.8, 1);

  // ---- "WELCOME TO TSAR TAVERNS" sign + population counter, by the bulb
  (function sign(x, z) {
    for (const dz of [-1.7, 1.7]) k.box(x, 1.35, z + dz, 0.16, 2.7, 0.16, wood);
    k.box(x, 2.5, z, 0.14, 1.5, 4.0, 0xe8e2cc);            // board
    k.box(x, 1.35, z, 0.12, 0.9, 1.5, 0x2e2f33);           // population counter
  })(-7.6, -13.6);

  // ---- countdown tower on the horizon (visual only, out of bounds west)
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]])
    k.box(-17 + dx * 1.0, 6.7, -26 + dz * 1.0, 0.18, 13.4, 0.18, 0x9096a0, nsf);
  for (const ty of [2.5, 6.5, 10.5, 13.3]) {
    k.box(-17, ty, -26, 2.2, 0.14, 0.14, 0x9096a0, nsf);
    k.box(-17, ty, -26, 0.14, 0.14, 2.2, 0x9096a0, nsf);
  }
  // Cross braces and mounts connect the clock to the tower legs.
  for (const side of [-1,1]) {
    k.box(-17+side,14.1,-26,.18,1.92,.18,0x7c8186,nsf);
    for (let i=0; i<3; i++) {
      const y = 2.5 + i*4;
      k.beam(-18,y,-26+side,-16,y+3.9,-26+side,.09,0x697781,nsf);
      k.beam(-16,y,-26+side,-18,y+3.9,-26+side,.09,0x697781,nsf);
      k.beam(-17+side,y,-27,-17+side,y+3.9,-25,.09,0x697781,nsf);
    }
  }
  k.box(-17, 15.6, -26, 4.4, 2.2, 0.2, 0x2e2f33, nsf);     // countdown board
  k.box(-17, 15.6, -26.12, 3.4, 1.2, 0.06, 0xd83a30, nsf);

  // ---- scattered cover
  k.barrel(-6.3, 13.6); k.barrel(6.3, -13.6);
  k.barrel(-4.9, 6.6); k.barrel(4.9, -6.6);
  k.crate(-9.6, -16.8); k.crate(9.6, 16.8);

  // ---- waypoints: coarse grid + mirrored hand-placed lane/door seeds
  const grid = [];
  for (const x of [-26, -23.5, -20.5, -18.2, -16, -13, -10.7, -7.6, -5, -2.5, 0, 2.5, 5, 7.6, 10.7, 13, 16, 18.2, 20.5, 23.5, 26])
    for (const z of [-18.4, -16, -13, -10, -7, -4, -1.4, 1.4, 4, 7, 10, 13, 16, 18.4])
      grid.push([x, z]);
  const half = [
    [-5.8, -0.85], [-7.4, -0.85],          // front gate out / in
    [-7.6, -6.6], [-7.6, 1.8],             // front-yard corners
    [-8.7, -0.85],                          // porch
    [-10.7, -0.85],                         // inside the front door
    [-11.6, -5.6], [-11.6, 1.4],           // living room (clear of the sofa)
    [-12.9, -2.9], [-14.3, -2.9],          // kitchen doorway
    [-16.2, -1.2], [-15.6, 1.6],           // kitchen
    [-16.8, -5.4], [-19.4, -5.4],          // back door in / out
    [-14.0, 2.3], [-14.0, 3.9],            // house <-> garage door
    [-12.2, 5.5], [-16.2, 5.5],            // garage interior
    [-10.4, 5.4], [-8.3, 5.4],             // garage mouth
    [-6.6, 5.4], [-4.8, 5.4],              // driveway -> street
    [-20.6, -7.4], [-22.4, -2.8], [-22.6, 5.6], // old yard midline
    [-24.6, -7.4], [-26.2, -2.8], [-24.9, 1.2], [-26.0, 5.6], // deeper spawn yard
    [-25.0, -9.5], [-25.0, -11.6],         // backyard west gate
    [-24.0, 7.6], [-24.0, 9.9],            // backyard east gate (staggered)
    [-16.5, 12.0], [-11.0, 14.6],          // south-east side lane
    [-13.0, -11.5], [-9.0, -12.4],         // south-west side lane
    [-4.4, -12.6], [-2.0, -8.6],           // the turnaround bulb
    [-1.6, 8.0], [-1.6, 13.4],             // mid-street lane (bus side)
    [2.2, 8.0], [1.4, -6.4],               // mid-street lane (truck side)
    [-0.2, 14.6],                           // blockade front
    // upstairs — three routes in: interior stair, rear deck stair, roof
    // (stair foot/head shifted -0.4 x with the run that moved off the wall)
    [-10.95, -8.55, 0.4], [-15.0, -8.55, 2.8],
    [-11.6, -6.4, 2.8], [-11.6, -0.2, 2.8], // street-window room
    [-14.6, -6.6, 2.8],                     // hall, clear of the stair rail
    [-15.8, -4.9, 2.8], [-15.8, -6.1, 2.8], // bedroom door out / in
    [-16.5, -8.4, 2.8],                     // bedroom
    [-16.9, -0.4, 2.8],                     // inside the rear-deck door
    [-19.3, -0.4, 2.8], [-19.3, 1.9, 2.8],  // rear deck + head of the stair
    [-19.1, 4.64, 0.4],                     // foot of the rear stair
    [-10.7, 8.5, 0.5], [-11.65, 8.5, 1.0],  // crate-chain climb to the garage roof
    [-12.6, 8.5, 1.5], [-13.55, 8.5, 2.0],
    [-14.5, 8.5, 2.5], [-14.5, 6.7, 2.8],
    [-14.2, 3.2, 2.8], [-14.0, 2.25, 2.8],  // roof -> upstairs window landing
  ];
  const extra = [];
  for (const [x, z, y] of half) extra.push([x, z, y], [-x, -z, y]);

  return {
    name: 'TSAR TAVERNS',
    bounds: { x: W, z: D },
    sun: { color: 0xfff2d8, intensity: 1.0, pos: [30, 45, 20] },
    hemi: { sky: 0xbcd8ec, ground: 0x4e6a3a, intensity: 0.75 },
    spawns: {
      tf: [[-25.0, -6.4], [-26.4, -2.0], [-24.8, 1.4], [-25.6, -9.2], [-26.2, 5.6], [-23.4, -8.2]],
      sp: [[25.0, 6.4], [26.4, 2.0], [24.8, -1.4], [25.6, 9.2], [26.2, -5.6], [23.4, 8.2]],
    },
    waypointSeeds: grid.concat(extra),
    windows: k.windows,
    debugCollisionProbes: [
      { name: 'school_bus_hood_clearance', from: [-4.8, 1.35, -1.2], to: [-0.6, 1.35, 3.8] },
      { name: 'bus_truck_gap', from: [-0.2, 1.15, -3.6], to: [1.6, 1.15, 1.6] },
      { name: 'upstairs_window_lane', from: [-9.2, 3.55, -0.2], to: [9.2, 3.55, 0.2] },
    ],
  };
}

// ============================================================
// DERRICK DUNES — desert oil yard per docs/derrick-dunes-reference.md.
// Compass: +x = north, +z = east (top-down renders +x up). Zones:
// central multi-level tower, Pipeline along the north edge (over/
// under + spur), Oil Derrick NW, Front Gate NE (sp spawn) with the
// Comms Station shed, Red Containers + fuel tank on the east edge,
// Fuel Depot SE with the south barricade CQB pocket, Control Room
// and Maintenance south-center, Generators splitting mid west of
// the tower, Loading Dock SW (tf spawn), Blue Containers mid-west.
// #8b blockout: proportions + masses; #8c tower climb routes; #8d
// detail/cover pass (raised Control Room + slide into the faked-low
// Maintenance basin, generator pipes, dune pipe spur, zone garnish);
// #8e y-aware nav: seeds up the tower routes/platforms, a new derrick
// crate chain + rail gap feeding seeds on the derrick deck and the
// pipeline top.
// ============================================================
function buildDerrickDunes(scene, colliders) {
  const k = new MapKit(scene, colliders);
  const W = 26; // 52×52 m playable square
  const oxide = 0x8a5a3a, DECK = 0x6e4a2e, PIPE = 0x9a7a5a,
        DUNE = 0xa9885a, DUNE2 = 0xb59767, SHED = 0x7a6a55,
        MACHINE = 0x5a5e52, SANDBAG = 0x8f8060;

  scene.background = new THREE.Color(0xdcb887);
  scene.fog = new THREE.Fog(0xdcb887, 70, 150);

  k.finish('sand', 0xc2a36b);
  k.finish('enamel', oxide, DECK, PIPE, MACHINE, 0x7a7a48, 0x8a8a45);
  k.finish('corrugated', SHED);
  k.finish('concrete', 0x8f8878, 0x9c8455, 0x6a5a48);
  // sand: desert plain beyond the dunes, solid slab inside
  k.box(0, -0.55, 0, 1200, 1, 1200, 0xbf9f68, { solid: false, shadow: false }); // fills the nuke-cutscene horizon
  k.box(0, -0.5, 0, W * 2 + 4, 1, W * 2 + 4, 0xc2a36b);

  // ---- perimeter: two-tier sand dunes (low foothill inside, taller
  // crest outside fake a slope) + wrecked-fence posts on the crest;
  // invisible walls do the real containment. The north crest has the
  // Front Gate opening (NE) — visual landmark, blocker keeps it shut.
  for (const s of [-1, 1]) {
    const gateOps = s > 0 ? [{ a: 14, b: 17.5, top: 2.6 }] : [];
    k.wall('z', -W - 3, W + 3, s * (W + 1.4), 3.2, 3.0, DUNE, gateOps); // N/S crest
    k.wall('x', -W - 3, W + 3, s * (W + 1.4), 3.2, 3.0, DUNE);         // E/W crest
    k.wall('z', -W, W, s * (W - 0.5), 1.3, 1.6, DUNE2,
      s > 0 ? [{ a: 13.5, b: 18, top: 1.3 }] : []);                    // foothills
    k.wall('x', -W, W, s * (W - 0.5), 1.3, 1.6, DUNE2);
    k.blocker(s * (W + 0.6), 6, 0, 1, 12, W * 2 + 6);
    k.blocker(0, 6, s * (W + 0.6), W * 2 + 6, 12, 1);
  }
  for (let i = -24; i <= 24; i += 5) {
    if ((i + 24) % 20 === 0) continue; // gaps read as wrecked fence
    for (const s of [-1, 1]) {
      k.box(s * (W + 1.4), 3.75, i, 0.14, 1.1, 0.14, 0x4a4a44, { solid: false });
      k.box(i, 3.75, s * (W + 1.4), 0.14, 1.1, 0.14, 0x4a4a44, { solid: false });
    }
  }
  // Front Gate posts flanking the crest opening
  k.box(W + 1.4, 1.8, 13.6, 0.55, 3.6, 0.55, 0x5c5852);
  k.box(W + 1.4, 1.8, 17.9, 0.55, 3.6, 0.55, 0x5c5852);

  // ---- central tower (#8c): multi-level derrick. Legs to 9.6 m, mid
  // platform at 3.3, railed top platform at 9.6, machinery maze between
  // the legs. Three walkable climb routes, every riser ≤ 0.53 (player
  // and bot step-up both handle ≤ 0.55):
  //   east crate-step chain (from the Red Containers side) -> mid platform,
  //   open stair up the west face: mid platform -> top through the NW
  //   rail gap (the reference's "pathways winding around the tower"),
  //   south exhaust chute: stepped duct, ground -> top (south rail gap).
  for (const [lx, lz] of [[-2.8, -2.8], [2.8, -2.8], [-2.8, 2.8], [2.8, 2.8]])
    k.box(lx, 4.8, lz, 0.55, 9.6, 0.55, oxide);
  k.box(0, 3.3, 0, 6.6, 0.3, 6.6, DECK);            // mid platform
  k.box(0, 9.6, 0, 5.8, 0.3, 5.8, DECK);            // top platform
  k.box(0, 10.05, 2.9, 5.8, 0.6, 0.15, oxide);       // top rails: east full,
  k.box(2.9, 10.05, 0, 0.15, 0.6, 5.8, oxide);       // north full,
  k.box(-0.8, 10.05, -2.9, 4.2, 0.6, 0.15, oxide);   // west (stair gap x 1.3..2.9 —
                                                    // open to the corner, so an
                                                    // arrival onto a leg top self-recovers),
  k.box(-2.9, 10.05, -1.25, 0.15, 0.6, 3.3, oxide);  // south (chute gap z 0.4..2.9)
  // east crate-step chain: ground -> mid platform (risers 0.5, last 0.45)
  for (let i = 0; i < 6; i++) {
    const top = 0.5 * (i + 1);
    k.box(1.2, top / 2, 9.9 - 1.2 * i, 1.2, top, 1.2, i % 2 ? 0x6e5e40 : 0x7a6a4a);
  }
  // west stair: mid platform -> top, a steep open flight hung off the
  // frame on posts. Mount landing and arrival tread both sit between the
  // tower legs (|x| 2.525..3.075, they block a crossing player box), and
  // the landing is a full player-width deep — a sideways mount step onto
  // a tread-deep box can't fit, the next tread up occupies the head space.
  k.box(-1.95, 3.7125, -3.65, 1.1, 0.525, 1.1, DECK);   // mount landing, top 3.975
  for (let i = 2; i <= 11; i++)
    k.box(-1.22 + 0.36 * (i - 2), 3.45 + 0.2625 * i, -3.65, 0.36, 0.525 * i, 1.1, DECK);
  for (const px of [-1.6, 0.2, 1.8])
    k.box(px, 1.725, -3.65, 0.35, 3.45, 0.35, oxide);
  // south exhaust chute: stepped duct from the ground to the top platform;
  // thin non-solid lips along both edges read as the duct walls
  for (let i = 1; i <= 18; i++) {
    const top = 0.53 * i, cx = -3.175 - 0.5 * (18 - i);
    k.box(cx, top / 2, 1.5, 0.5, top, 2.0, oxide);
    k.box(cx, top + 0.2, 0.57, 0.5, 0.4, 0.14, DECK, { solid: false });
    k.box(cx, top + 0.2, 2.43, 0.5, 0.4, 0.14, DECK, { solid: false });
  }
  // Bolted splice plates, deck channels and high-visibility tread edges.
  k.trim(scene, add => {
    const steel=0x48413a, edge=0xbd8532, bolt=0xb3a485, plate=0x774937;
    for (const x of [-2.8,2.8]) for (const z of [-2.8,2.8]) {
      add(x,.14,z,.67,.28,.67,steel);
      for (const side of [-1,1]) {
        add(x+side*.27,4.8,z,.05,9.6,.6,steel);
        add(x,4.8,z+side*.27,.6,9.6,.05,steel);
        for (const y of [.5,2.87,3.71,6.4,9.18]) {
          add(x+side*.299,y,z,.026,.39,.57,plate);
          add(x,y,z+side*.299,.57,.39,.026,plate);
          for (const dx of [-.19,.19]) for (const dy of [-.12,.12]) {
            add(x+side*.317,y+dy,z+dx,.024,.053,.053,bolt);
            add(x+dx,y+dy,z+side*.317,.053,.053,.024,bolt);
          }
        }
      }
    }
    for (const [y,width] of [[3.3,6.6],[9.6,5.8]]) {
      for (const side of [-1,1]) {
        for (const dy of [-.12,.12]) {
          add(0,y+dy,side*width/2,width,.057,.07,dy>0?edge:steel);
          add(side*width/2,y+dy,0,.07,.057,width,dy>0?edge:steel);
        }
        add(0,y-.218,side*2.8,5.6,.14,.23,steel);
        add(side*2.8,y-.218,0,.23,.14,5.6,steel);
      }
    }
    for (let i=0;i<10;i++) {
      const x=-1.22+.36*i, y=4.5+.525*i;
      add(x-.14,y-.03,-3.65,.091,.07,1.12,edge);
      add(x,y-.25,-4.21,.327,.458,.028,steel);
      for (const dx of [-.04,.055,.15]) add(x+dx,y,-3.65,.02,.01,1,steel);
    }
    for (let i=1;i<=18;i++) {
      const x=-3.175-.5*(18-i), y=.53*i;
      for (const z of [.57,2.43]) {
        add(x,y+.398,z,.498,.035,.16,edge);
        add(x-.232,y/2,z,.048,y,.19,steel);
      }
    }
  });
  // under-tower machinery maze — one anchor per quadrant forces doglegs;
  // anything denser pinches the through-lanes under the 0.76 player width
  k.box(1.05, 0.8, -0.8, 1.4, 1.6, 1.5, MACHINE);
  k.box(-1.55, 0.6, 1.1, 1.4, 1.2, 1.6, MACHINE);
  k.box(2.4, 0.7, 2.4, 1.2, 1.4, 1.2, MACHINE);
  k.barrel(-1.2, -1.3);

  // ---- Pipeline: elevated pipe run covering the north edge, playable
  // over and under, with a spur toward the tower (visual cylinders +
  // one box collider each, supports every ~8 m)
  const fittings=[];
  function collar(x,y,z,r,h,axis,color) {
    const turn=new THREE.Euler(axis==='z'?Math.PI/2:0,0,axis==='x'?Math.PI/2:0);
    const matrix=new THREE.Matrix4().compose(new THREE.Vector3(x,y,z),
      new THREE.Quaternion().setFromEuler(turn),new THREE.Vector3(r,h,r));
    fittings.push({matrix,color});
  }
  function pipeRun(cx, cz, len, alongZ) {
    for (const [oy, oa] of [[2.85, -0.45], [2.85, 0.45]]) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, len, 28), k.mat(PIPE));
      if (alongZ) { m.rotation.x = Math.PI / 2; m.position.set(cx + oa, oy, cz); }
      else { m.rotation.z = Math.PI / 2; m.position.set(cx, oy, cz + oa); }
      const count=Math.ceil(len/6);
      for(let i=0;i<=count;i++) {
        const t=(len-.22)*(i/count-.5);
        for(const shift of [-.049,.049]) {
          collar(m.position.x+(alongZ?0:t+shift),oy,m.position.z+(alongZ?t+shift:0),
            .589,.081,alongZ?'z':'x',0x544339);
        }
      }
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
    }
    if (alongZ) k.blocker(cx, 3.0, cz, 2.0, 1.5, len);
    else k.blocker(cx, 3.0, cz, len, 1.5, 2.0);
  }
  pipeRun(21.5, 0, 48, true);                        // main run along the north edge
  pipeRun(14.5, -2, 14, false);                      // spur toward the tower
  pipeRun(24, 8, 5.5, false);                        // spur into the north dune
  for (const pz of [-22, -14, -6, 2, 10, 18])
    k.box(21.5, 1.15, pz, 0.5, 2.3, 0.5, oxide);      // supports (walk-under stays clear)
  for (const px of [11.5, 18])
    k.box(px, 1.15, -2, 0.5, 2.3, 0.5, oxide);
  k.box(24.2, 1.15, 8, 0.5, 2.3, 0.5, oxide);         // dune-spur support

  // ---- Oil Derrick (NW): raised platform with top/ground/under levels.
  // Crate-step chain up the east face (#8e — the platform had no access;
  // same idiom as the tower's east chain, risers 0.5, last 0.35 onto the
  // 3.35 deck), and the pipeline-side rail is split with a gap so the
  // deck steps across onto the pipeline top (3.35 -> 3.75, riser 0.4;
  // the 0.3 m horizontal gap is bridged by the 0.76 body width)
  for (const [lx, lz] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]])
    k.box(17.5 + lx, 1.6, -17.5 + lz, 0.45, 3.2, 0.45, oxide);
  k.box(17.5, 3.2, -17.5, 5.4, 0.3, 5.4, DECK);
  k.box(17.5, 3.65, -20.1, 5.4, 0.6, 0.15, oxide);    // rail on the perimeter faces
  k.box(20.1, 3.65, -19.3, 0.15, 0.6, 1.8, oxide);    // pipeline-side rail, split:
  k.box(20.1, 3.65, -15.7, 0.15, 0.6, 1.8, oxide);    // step-across gap z -18.4..-16.6
  k.box(16.8, 0.75, -16.8, 1.6, 1.5, 1.4, MACHINE);  // machinery underneath
  for (let i = 0; i < 6; i++) {
    const top = 0.5 * (i + 1);
    k.box(16.3, top / 2, -8.2 - 1.2 * i, 1.2, top, 1.2, i % 2 ? 0x6e5e40 : 0x7a6a4a);
  }

  // ---- Comms Station (NE, by the Front Gate): small corrugated shed
  k.wall('z', 9.5, 13, 16.6, 2.5, 0.2, SHED);
  k.wall('z', 9.5, 13, 13.6, 2.5, 0.2, SHED, [{ a: 10.5, b: 11.7, top: 2.1 }]);
  k.wall('x', 13.6, 16.6, 9.5, 2.5, 0.2, SHED);
  k.wall('x', 13.6, 16.6, 13, 2.5, 0.2, SHED);
  k.box(15.1, 2.6, 11.25, 3.6, 0.25, 4.1, 0x5a4a3a);
  k.box(15.1, 3.9, 12.4, 0.16, 2.4, 0.16, 0x8a8d90, { solid: false }); // antenna
  k.box(15.8, 0.4, 12.2, 1.4, 0.8, 0.8, 0x6a5a45);   // radio desk inside

  // ---- Front Gate verticality: stacked boxes inside the NE corner
  k.box(19.3, 0.75, 20.8, 1.5, 1.5, 1.5, 0x7a6a4a);
  k.box(19.3, 1.9, 20.4, 1.3, 1.3, 1.3, 0x6e5e40);

  // ---- Red Containers + fuel tank (east edge): transition lane between
  // Front Gate and Fuel Depot; hosts the tower mid-platform route (#8c)
  k.cargo(4, 1.3, 20.5, 6.5, 2.6, 2.5, 0x8a4a35);
  k.cargo(-2.5, 1.3, 19, 2.5, 2.6, 6, 0x9a4a30);
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 5, 32), k.mat(0x8a8a45));
  tank.rotation.z = Math.PI / 2;
  tank.position.set(1, 1.4, 23);
  tank.castShadow = true; tank.receiveShadow = true;
  scene.add(tank);
  k.blocker(1, 1.4, 23, 5, 2.8, 2.8);

  for (const x of [-1.45,-.43,2.43,3.45]) collar(x,1.4,23,1.425,.088,'x',0x53463c);
  for (const x of [-1.52,3.52]) collar(x,1.4,23,.29,.11,'x',0x53463c);

  // ---- Fuel Depot (SE): vertical tanks + barrier clutter
  for (const [tx, tz] of [[-18, 19.5], [-15.5, 16.5]]) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 3.4, 32), k.mat(0x7a7a48));
    t.position.set(tx, 1.7, tz);
    t.castShadow = true; t.receiveShadow = true;
    for (const y of [.08,1.15,2.25,3.34])
      collar(tx,y,tz,1.73,y<.1?.16:.069,'y',0x464134);
    collar(tx,2.83,tz,1.711,.29,'y',0xb4a075);
    collar(tx,3.44,tz,.46,.09,'y',0x4d4c42);
    collar(tx,3.51,tz,.51,.059,'y',0x766655);
    k.trim(scene,add=>{
      for(const side of [-1,1]){
        add(tx+side*.265,1.76,tz-1.755,.047,3.32,.054,0x413b32);
        for(const y of [.22,1.67,3.21])
          add(tx+side*.265,y,tz-1.69,.051,.057,.19,0x413b32);
      }
      for(let i=0;i<11;i++) add(tx,.25+i*.293,tz-1.76,.53,.036,.04,0xa18c65);
    });
    scene.add(t);
    k.blocker(tx, 1.7, tz, 3.4, 3.4, 3.4);
  }
  const bands=new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,32),
    new THREE.MeshPhongMaterial({specular:0x34312a,shininess:22}),fittings.length);
  fittings.forEach(({matrix,color},index)=>{
    bands.setMatrixAt(index,matrix);
    bands.setColorAt(index,new THREE.Color(color));
  });
  bands.receiveShadow=true;
  scene.add(bands);
  k.box(-20.5, 0.65, 14.5, 2.8, 1.3, 0.9, 0x8a8478);

  // ---- south barricade CQB pocket (between Fuel Depot and Maintenance):
  // the tall scrap barricade is what kills the sightlines through here
  k.box(-19.5, 1.1, 9.5, 3.4, 2.2, 0.9, 0x6a5a45);
  k.sandbags(-21, 0.55, 6, 0.9, 1.1, 3.4, SANDBAG);
  k.sandbags(-22.5, 0.55, 11.5, 0.9, 1.1, 2.6, SANDBAG);
  k.crate(-18, 7, 1.2);

  // ---- Control Room (S-center): extremely small structure dividing
  // Generators from Maintenance, raised on a 1.06 m plinth — the engine
  // floor is clamped at y = 0 (moveEntity), so "Maintenance is low
  // ground" is faked by raising this side of it. Stepped entry from the
  // Generators (north) side, slide chute down the west face into the
  // Maintenance basin; every riser 0.53 (player and bot step-up ≤ 0.55)
  k.box(-11, 0.53, -1.5, 3.2, 1.06, 3.2, 0x6a5a48);            // plinth
  k.wall('z', -2.9, -0.1, -9.6, 2.3, 0.2, SHED, [{ a: -2.1, b: -0.9, top: 2.0 }], 1.06);
  k.wall('z', -2.9, -0.1, -12.4, 2.3, 0.2, SHED, [], 1.06);
  k.wall('x', -12.4, -9.6, -2.9, 2.3, 0.2, SHED, [{ a: -11.8, b: -10.6, top: 1.9 }], 1.06);
  k.wall('x', -12.4, -9.6, -0.1, 2.3, 0.2, SHED, [], 1.06);
  k.box(-11, 3.46, -1.5, 3.2, 0.25, 3.2, 0x5a4a3a);            // roof
  k.box(-12.0, 1.41, -0.7, 0.8, 0.7, 1.0, MACHINE);            // console
  k.box(-9.0, 0.265, -1.5, 0.7, 0.53, 1.2, 0x6a5a48);          // door entry step
  k.box(-11.2, 0.265, -3.6, 1.3, 0.53, 1.1, 0x6a5a48);         // slide tread

  // ---- Maintenance (S-center-west): the reference's low ground. A real
  // below-grade pit is impossible (world floor clamps at y = 0), so the
  // basin is faked: stained slab, steppable 0.45 m concrete lips (below
  // the 0.65 m nav knee ray, so no graph edges are cut) with open entries
  // toward the slide apron (N), the Loading Dock (W) and the CQB lane (E)
  k.box(-17, 0.015, -5.25, 8.0, 0.03, 6.5, 0x9c8455, { solid: false, shadow: false });
  const LIP = 0x8f8878;
  k.wall('z', -8.5, -6.2, -13, 0.45, 0.5, LIP);      // north edge (slide-apron gap)
  k.wall('z', -4.2, -2.0, -13, 0.45, 0.5, LIP);
  k.wall('x', -21, -18.6, -2.0, 0.45, 0.5, LIP);     // east edge (CQB-lane gap)
  k.wall('x', -16.2, -13, -2.0, 0.45, 0.5, LIP);
  k.wall('z', -8.5, -2.0, -21, 0.45, 0.5, LIP);      // south edge
  k.wall('x', -21, -18.8, -8.5, 0.45, 0.5, LIP);     // west edge (dock gap)
  k.wall('x', -16.4, -13, -8.5, 0.45, 0.5, LIP);
  k.crate(-17, -3, 1.3, 0x6e5e40); k.crate(-18.3, -3.6, 1.0, 0x7a6a4a);
  k.crate(-20, -7, 1.2);
  k.barrel(-16, -6.5); k.barrel(-19.8, -3.2, 0x5a6a45);
  // junked pipe on the basin floor (top 0.52: steppable, under the knee ray)
  const jp = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 2.6, 10), k.mat(PIPE));
  jp.rotation.x = Math.PI / 2; jp.position.set(-20.2, 0.26, -5.5);
  jp.castShadow = true; jp.receiveShadow = true;
  scene.add(jp);
  k.blocker(-20.2, 0.26, -5.5, 0.52, 0.52, 2.6);

  // ---- Generators: machinery blocks west of the tower splitting the
  // mid into north and south halves; pipes bridge the 0.6 m slots between
  // blocks (already too narrow to walk) so the split reads as one plant
  const generators = [[.5,-7.5,2.4,2.2,3.2],[-.5,-11,2,1.9,2.6],[1.5,-14,1.8,2,2.2]];
  for (const [x,z,w,h,d] of generators) k.box(x,h/2,z,w,h,d,MACHINE);
  k.trim(scene, add => {
    const dark=0x272b28, rim=0x464942, slat=0x737566, gold=0xc18a37;
    for (const [x,z,w,h,d] of generators) {
      add(x,.1,z,w+.06,.2,d+.06,dark);
      add(x,h-.05,z,w+.07,.1,d+.07,rim);
      for (const side of [-1,1]) {
        const face=(y,dz,height,length,color,offset=.015)=>
          add(x+side*(w/2+offset),y,z+dz,.035,height,length,color);
        for (const end of [-1,1]) face(h/2,end*(d/2-.04),h,.09,rim);
        face(h*.52,-d*.2,h*.65,d*.47,dark);
        for (let n=0;n<13;n++) face(h*(.23+.048*n),-d*.2,.04,d*.46,slat,.04);
        face(h*.52,d*.235,h*.74,d*.34,dark);
        face(h*.52,d*.235,h*.72,d*.326,slat,.026);
        face(h*.52,d*.12,.23,.057,dark,.05);
        face(h*.72,d*.235,.31,.45,rim,.05);
        face(h*.74,d*.235,.123,.33,dark,.07);
        for (let n=0;n<3;n++) face(h*.67,d*.235+(n-1)*.103,.04,.055,
          [0xaf4830,0x96bd82,gold][n],.07);
        const end=z+side*d/2;
        add(x,h*.51,end,w*.8,h*.67,.045,dark);
        for (let n=0;n<14;n++)
          add(x,h*(.21+.046*n),end+side*.034,w*.77,.052,.06,rim);
        add(x,h-.17,end,w-.09,.085,.036,gold);
        for (const sign of [-1,1]) add(x+sign*w*.35,h,z+side*d*.36,.22,.018,.09,dark);
      }
    }
  });
  for (const [gx, gz, gy] of [[0, -9.4, 0.55], [0, -9.4, 1.15], [0.55, -12.6, 0.55], [0.55, -12.6, 1.15]]) {
    const gp = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 2.2, 10), k.mat(PIPE));
    gp.rotation.x = Math.PI / 2; gp.position.set(gx, gy, gz);
    gp.castShadow = true; gp.receiveShadow = true;
    scene.add(gp);
  }
  k.blocker(0, 0.85, -9.4, 0.7, 1.5, 2.2);
  k.blocker(0.55, 0.85, -12.6, 0.7, 1.5, 2.2);

  // ---- tri-level scaffold, SE face of the tower complex ([verify]
  // placement per the reference — recorded as approximate)
  for (const [lx, lz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]])
    k.box(-6 + lx, 1.9, 5.5 + lz, 0.35, 3.8, 0.35, 0x7a6248);
  k.box(-6, 1.7, 5.5, 3.6, 0.2, 3.6, 0x9a7a55);
  k.box(-6, 3.5, 5.5, 3.6, 0.2, 3.6, 0x9a7a55);

  // ---- Loading Dock (tf spawn, SW): container stack + barriers shield
  // the spawn pocket from the map without walling in the spawn points
  k.cargo(-15.5, 1.3, -16, 2.5, 2.6, 6, 0x4a6a8a);
  k.cargo(-15.5, 3.9, -15.2, 2.5, 2.6, 6, 0x5a7a4a);    // stacked second container
  k.cargo(-13.5, 1.3, -21.5, 6, 2.6, 2.5, 0x8a8a45);
  k.sandbags(-12.5, 0.55, -16.5, 0.9, 1.1, 3.2, SANDBAG);
  k.sandbags(-15, 0.55, -11.5, 3.2, 1.1, 0.9, SANDBAG);

  // ---- Blue Containers (mid-west edge): staggered pair forming the
  // short covered dogleg between Oil Derrick and Loading Dock
  k.cargo(3, 1.3, -18.5, 6, 2.6, 2.5, 0x4a6a8a);
  k.cargo(-3, 1.3, -22.3, 6, 2.6, 2.5, 0x3a5a7a);

  // ---- prop garnish (#8d): drums / pallets / tires per zone, placed
  // clear of waypoint seeds, spawn points, and the north under-pipe lane
  function pallet(cx, cz) { k.box(cx, 0.07, cz, 1.2, 0.14, 1.2, 0x8a6f45); }
  function tires(cx, cz) {
    for (let i = 0; i < 3; i++) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.3, 12), k.mat(0x2e2e2c));
      t.position.set(cx + (i % 2 ? 0.05 : -0.04), 0.15 + 0.3 * i, cz + (i % 2 ? -0.05 : 0.04));
      t.castShadow = true; t.receiveShadow = true;
      scene.add(t);
    }
    k.blocker(cx, 0.45, cz, 1.04, 0.9, 1.04);
  }
  k.barrel(6, 8); k.barrel(6.8, 8.8);                // mid / tower surrounds
  k.crate(9, -7, 1.3, 0x6e5e40);
  k.crate(-7, 12, 1.2);
  k.barrel(-9, -12, 0x5a6a45);
  k.crate(12, 3, 1.1, 0x7a5a3a);
  tires(19.3, 18.9);                                 // Front Gate crate-stack clutter
  k.barrel(6.5, 18.6); pallet(7.7, 17.3);            // Red Containers lane
  k.barrel(-14.6, 19.4); k.barrel(-13.8, 18.8);      // Fuel Depot drums
  k.barrel(-15.2, 18.6, 0x5a6a45); pallet(-19.6, 13.2);
  tires(-21.5, 8.2);                                 // south CQB pocket
  pallet(15.0, -14.2); k.barrel(19.2, -15.0);        // Oil Derrick
  pallet(-11.8, -19.0); k.barrel(-10.5, -20.2);      // Loading Dock
  k.barrel(0.2, -17.0, 0x5a6a45);                    // Blue Containers dogleg
  pallet(-15, -7.5);                                 // basin pallet stack
  k.box(-15, 0.59, -7.3, 0.9, 0.9, 0.9, 0x7a6a4a);   // crate on the pallet

  // ---- waypoints: ground grid for the new footprint + lane/door seeds +
  // y-aware seeds (#8e) for the tower levels/climb routes, the derrick
  // deck, and the pipeline top. Elevated seeds sit ON their surface (the
  // graph's test box floats 0.56 above the seed y, clearing the next
  // 0.5/0.53 riser of a chain by design)
  const grid = [];
  for (const x of [-23, -17.5, -11.5, -5.5, 0, 5.5, 11.5, 17.5, 23])
    for (const z of [-23, -17.5, -11.5, -5.5, 0, 5.5, 11.5, 17.5, 23])
      grid.push([x, z]);
  const extra = [
    [20, 15.5], [22, 20],           // Front Gate pocket
    [12.8, 11.1], [15.1, 11.2],     // Comms Station door in/out
    [1, 17], [-2.5, 15],            // Red Containers lane
    [14, -5], [14, 1],              // under the pipeline spur
    [-8.3, -1.5], [-11, -1.5, 1.06], // Control Room door out/in (raised floor)
    [-11.2, -5],                    // slide bottom (Control Room -> basin)
    [-18, -4.8],                    // Maintenance basin
    [-20, 8], [-17, 11],            // south CQB pocket
    [-21.5, -15],                   // Loading Dock west lane
    [0, -20.6],                     // Blue Containers dogleg
    [4.5, -3.5], [-4.5, 3.5],       // tower corners
    // tower east crate chain (crates 0/2/4) -> mid platform arrival; the
    // mid seed links straight to the stair mount landing across the deck
    [1.2, 9.9, 0.5], [1.2, 7.5, 1.5], [1.2, 5.1, 2.5],
    [1.2, 2.2, 3.45],
    [-1.95, -3.65, 3.975],          // west stair mount landing
    [2.02, -3.65, 9.225],           // west stair top tread (one link per flight,
                                    // Tsar Taverns-stair style)
    [1.8, -1.8, 9.75], [-1.8, 1.8, 9.75], // top platform (stair / chute rail gaps)
    [-13.3, 1.5],                   // chute ground apron
    // south chute, columns 1/6/11/16 — each seed sits 0.2 down-slope of
    // its column center: the columns are 0.5 deep vs the 0.76 body, so a
    // centered seed leaves a descending bot's feet propped 0.53 above the
    // node by the next column up, and the Δy<0.5 reach check never fires
    [-11.875, 1.5, 0.53], [-9.375, 1.5, 3.18],
    [-6.875, 1.5, 5.83], [-4.375, 1.5, 8.48],
    [16.3, -8.2, 0.5], [16.3, -11.8, 2.0],      // derrick crate chain (crates 0/3)
    [17.5, -17.5, 3.35], [19.4, -17.5, 3.35],   // derrick deck + rail-gap edge
    [21.5, -17.5, 3.75],            // pipeline top: derrick step-across junction
    [21.5, -22, 3.75], [21.5, -10, 3.75], [21.5, -2, 3.75], // main run
    [21.5, 6, 3.75], [21.5, 13, 3.75], [21.5, 20, 3.75],
    [16, -2, 3.75], [10, -2, 3.75], // tower-spur top (dead-ends short of the tip)
  ];

  k.paintCargo();
  return {
    name: 'DERRICK DUNES',
    bounds: { x: W, z: W },
    sun: { color: 0xffd9a8, intensity: 1.1, pos: [-25, 38, 15] },
    hemi: { sky: 0xe8c8a0, ground: 0x8a6a45, intensity: 0.7 },
    spawns: {
      tf: [[-21.5, -20.5], [-23, -17], [-17.5, -24], [-20, -13], [-13.5, -19], [-23, -23]],
      sp: [[21.5, 20.5], [23, 17], [17.5, 22.5], [19, 13], [13.5, 19], [23, 23]],
    },
    waypointSeeds: grid.concat(extra),
    windows: k.windows,
  };
}

const MAP_NAMES = {
  tsartaverns: 'TSAR TAVERNS',
  derrickdunes: 'DERRICK DUNES',
  freightlock: 'FREIGHTLOCK',
  breachworks: 'BREACHWORKS',
  deadlease: 'DEAD LEASE',
  chinooksrest: "CHINOOK'S REST",
};

const MAPS = {
  tsartaverns: buildTsarTaverns,
  derrickdunes: buildDerrickDunes,
  freightlock: buildFreightlock,
  breachworks: buildBreachworks,
  deadlease: buildDeadLease,
  chinooksrest: buildChinooksRest,
};

// ============================================================
// Waypoint graph — filter seeds that land inside geometry, then
// connect pairs with clear waist-height line of sight.
// Seeds are [x, z] (ground) or [x, z, y] (elevated: stairs, floors).
// Steep links (beyond the 0.55 step-up) are DIRECTED: bidirectional
// only when the terrain under the link rises with it (stairs, chutes,
// crate chains — climbable both ways); open-air links (a clear ray off
// a ledge/pipe to the ground) get the downhill direction only. Before
// this, BFS hop-counts preferred those drop links uphill and bots
// jittered under waypoints they could never reach (#8e).
// ============================================================
const _cbMid = new THREE.Vector3();
const _cbDown = new THREE.Vector3(0, -1, 0);
function _climbable(pa, pb, colliders) {
  const hiY = Math.max(pa.y, pb.y), loY = Math.min(pa.y, pb.y);
  _cbMid.set((pa.x + pb.x) / 2, hiY + 0.3, (pa.z + pb.z) / 2);
  const hit = rayWorld(_cbMid, _cbDown, hiY + 1.3, colliders);
  const ground = hit ? hit.point.y : 0;
  return ground >= (hiY + loY) / 2 - 0.6;
}
function buildNavGraph(seeds, colliders, square = false) {
  const pts = [];
  const testMin = new THREE.Vector3(), testMax = new THREE.Vector3();
  const testBox = new THREE.Box3(testMin, testMax);
  for (const [x, z, y = 0] of seeds) {
    // test box bottom sits above step-up height so climbable ledges
    // (stair treads) don't reject a seed; width matches the bot body
    testMin.set(x - 0.38, y + 0.56, z - 0.38);
    testMax.set(x + 0.38, y + 1.6, z + 0.38);
    let blocked = false;
    for (const c of colliders) {
      if (c.intersectsBox(testBox)) { blocked = true; break; }
    }
    if (!blocked) pts.push(new THREE.Vector3(x, y, z));
  }
  const edges = pts.map(() => []);
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const d = pts[i].distanceTo(pts[j]);
      if (d > 8.6) continue;
      a.copy(pts[i]); a.y += 1.1;
      b.copy(pts[j]); b.y += 1.1;
      if (!corridorClear(a, b, colliders, square)) continue;
      const dy = pts[j].y - pts[i].y;
      if (Math.abs(dy) <= 0.55 || _climbable(pts[i], pts[j], colliders)) {
        edges[i].push(j); edges[j].push(i);
      } else if (dy > 0) {
        edges[j].push(i);              // j higher: drop-only, j -> i
      } else {
        edges[i].push(j);              // i higher: drop-only, i -> j
      }
    }
  }
  return { points: pts, edges };
}

// BFS path between waypoint indices
function navPath(graph, from, to) {
  if (from === to) return [to];
  const prev = new Array(graph.points.length).fill(-1);
  const q = [from];
  prev[from] = from;
  while (q.length) {
    const cur = q.shift();
    for (const n of graph.edges[cur]) {
      if (prev[n] === -1) {
        prev[n] = cur;
        if (n === to) {
          const path = [to];
          let p = to;
          while (p !== from) { p = prev[p]; path.push(p); }
          return path.reverse();
        }
        q.push(n);
      }
    }
  }
  return null;
}

// Up to `max` waypoint indices visible from pos at waist height,
// nearest first. Scans only the closest candidates to bound cost.
const _nwA = new THREE.Vector3(), _nwB = new THREE.Vector3();
function visibleWaypoints(graph, pos, colliders, max = 1) {
  const order = graph.points
    .map((p, i) => [pos.distanceTo(p), i])
    .sort((a, b) => a[0] - b[0]);
  const out = [];
  _nwA.set(pos.x, pos.y + 1.1, pos.z);
  const tries = Math.min(order.length, 16);
  for (let k = 0; k < tries && out.length < max; k++) {
    const i = order[k][1];
    _nwB.copy(graph.points[i]); _nwB.y += 1.1;
    if (corridorClear(_nwA, _nwB, colliders)) out.push(i);
  }
  return out;
}

// With colliders, prefers the nearest waypoint that is visible at waist
// height — a position pushed off the graph (e.g. wall-adjacent) must not
// resolve to a node on the far side of that wall, or every path starts
// from an unreachable node. Falls back to pure distance if nothing among
// the closest candidates is visible.
function nearestWaypoint(graph, pos, colliders) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < graph.points.length; i++) {
    const d = pos.distanceTo(graph.points[i]);
    if (d < bd) { bd = d; best = i; }
  }
  if (!colliders) return best;
  const vis = visibleWaypoints(graph, pos, colliders, 1);
  return vis.length ? vis[0] : best;
}
