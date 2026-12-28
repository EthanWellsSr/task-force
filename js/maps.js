// ============================================================
// Map construction. World collision = list of THREE.Box3.
// Bots navigate a waypoint graph auto-connected by line of sight.
// ============================================================

// Solid box standing at any angle about y. min/max hold its axis-aligned
// envelope, so every quick reject on a plain Box3 still works; `turn` holds
// the true footprint: world = centre + local rotated by yaw.
class TurnedBox extends THREE.Box3 {
  constructor(cx, cz, w, d, yaw, y1, y2) {
    const c = Math.cos(yaw), s = Math.sin(yaw), hw = w / 2, hd = d / 2;
    const ex = Math.abs(hw * c) + Math.abs(hd * s), ez = Math.abs(hw * s) + Math.abs(hd * c);
    super(new THREE.Vector3(cx - ex, y1, cz - ez), new THREE.Vector3(cx + ex, y2, cz + ez));
    this.turn = { cx, cz, hw, hd, c, s, ex, ez,
      local: new THREE.Box3(new THREE.Vector3(-hw, y1, -hd), new THREE.Vector3(hw, y2, hd)) };
  }
  // How deep a square body sits past each face of the box grown by that body.
  // Order: box +x, -x, +z, -z, then the same for the world axes.
  _depths(x, z, half) {
    const { cx, cz, hw, hd, c, s, ex, ez } = this.turn;
    const dx = x - cx, dz = z - cz, a = dx * c - dz * s, b = dx * s + dz * c;
    const r = half * (Math.abs(c) + Math.abs(s));
    return [hw + r - a, hw + r + a, hd + r - b, hd + r + b, ex + half - dx, ex + half + dx, ez + half - dz, ez + half + dz];
  }
  touches(x, z, half) { return this._depths(x, z, half).every(v => v > 1e-4); }
  // Shortest way out, preferring a face the body was outside of beforehand.
  wayOut(x, z, half, from) {
    const { c, s } = this.turn, depths = this._depths(x, z, half);
    const before = from && this._depths(from.x, from.z, half);
    let best = -1;
    for (const strict of [true, false]) {
      depths.forEach((v, i) => {
        if ((!strict || (before && before[i] <= .002)) && (best < 0 || v < depths[best])) best = i;
      });
      if (best >= 0) break;
    }
    const [nx, nz] = [[c, -s], [-c, s], [s, c], [-s, -c], [1, 0], [-1, 0], [0, 1], [0, -1]][best];
    return { nx, nz, depth: depths[best] };
  }
  intersectsBox(box) {
    const half = (box.max.x - box.min.x) / 2;
    return super.intersectsBox(box) && this.touches(box.min.x + half, box.min.z + half, half);
  }
}
const _boxRay = new THREE.Ray();
function rayBox(ray, box, target) {
  if (!box.turn) return ray.intersectBox(box, target);
  const { cx, cz, c, s, local } = box.turn, { origin: o, direction: d } = ray;
  const x = o.x - cx, z = o.z - cz;
  _boxRay.origin.set(x * c - z * s, o.y, x * s + z * c);
  _boxRay.direction.set(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
  const hit = _boxRay.intersectBox(local, target);
  return hit && hit.set(cx + hit.x * c + hit.z * s, hit.y, cz - hit.x * s + hit.z * c);
}

// Shared ray-vs-world helper. Returns nearest hit {dist, point} or null.
const _ray = new THREE.Ray();
const _hitVec = new THREE.Vector3();
function rayWorld(origin, dir, maxDist, colliders) {
  _ray.origin.copy(origin);
  _ray.direction.copy(dir);
  let best = null, bestDist = maxDist;
  for (let i = 0; i < colliders.length; i++) {
    const p = rayBox(_ray, colliders[i], _hitVec);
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
  // Visibility only needs the first obstruction. Reject boxes outside the
  // segment's bounds before testing their exact (possibly rotated) shape.
  _ray.origin.copy(a);
  _ray.direction.copy(_losDir);
  const limit = len - .01;
  if (limit <= 0) return true;
  const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
  const minZ = Math.min(a.z, b.z), maxZ = Math.max(a.z, b.z);
  for (const box of colliders) {
    if (box.max.x < minX || box.min.x > maxX || box.max.z < minZ || box.min.z > maxZ ||
        box.max.y < minY || box.min.y > maxY) continue;
    const hit = rayBox(_ray, box, _hitVec);
    if (hit && hit.distanceToSquared(a) < limit * limit) return false;
  }
  return true;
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
  const heights = Math.abs(a.y - b.y) < 0.5 ? [0, square ? -0.53 : -0.45] : [0];
  for (const dy of heights) {
    if (!_laneClear(a, b, 0, 0, dy, colliders)) return false;
    if (!_laneClear(a, b, px, pz, dy, colliders)) return false;
    if (!_laneClear(a, b, -px, -pz, dy, colliders)) return false;
    // half-lanes catch posts thin enough to stand between the shoulder rays
    if (square && (!_laneClear(a, b, px / 2, pz / 2, dy, colliders) || !_laneClear(a, b, -px / 2, -pz / 2, dy, colliders))) return false;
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
        case 'deck': {
          // Stagger welded plates and wear down the coating around sockets.
          const col=x%128, row=(y+128*Math.floor(x/128))%256;
          const seam=Math.min(col,row,128-col,256-row);
          const socket=Math.hypot(col-16,row-16);
          const wear=weather(x,y,16,32)+grain*.7;
          value=213+grain*.48+weather(x,y,64,64)*.68;
          if (seam===0) value=87;
          else if (seam===1) value=243;
          else if (socket<8) value=socket<5?54:165+grain;
          else if (wear < -34+Math.max(0,12-Math.min(seam,socket-7))) {
            pixels[i]=value;
            pixels[i+1]=value*.57;
            pixels[i+2]=value*.36;
            continue;
          }
          break;
        }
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
    const metal = kind === 'corrugated' || kind === 'enamel' || kind === 'deck';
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
  // Batch non-colliding trim separately from the gameplay hulls. An eighth
  // argument gives a piece an optional [rx, ry, rz] tilt so scattered debris
  // can lie at real angles; callers that omit it keep axis-aligned boxes. A
  // third argument swaps in one finish material for the whole batch, so every
  // plank can carry a wood grain instead of the shared white tint.
  trim(parent, draw, mat = null) {
    const pieces = [];
    draw((x, y, z, w, h, d, color, rot) => pieces.push({ x, y, z, w, h, d, color, rot }));
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), mat || this.mat(0xffffff), pieces.length);
    const matrix = new THREE.Matrix4();
    const quat = new THREE.Quaternion(), euler = new THREE.Euler(), pos = new THREE.Vector3(), scale = new THREE.Vector3();
    pieces.forEach(({ x, y, z, w, h, d, color, rot }, index) => {
      if (rot) matrix.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rot[0], rot[1], rot[2], 'YXZ')), scale.set(w, h, d));
      else matrix.makeScale(w, h, d).setPosition(x, y, z);
      mesh.setMatrixAt(index, matrix);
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
    barrel(cx, cz, color = 0x8a4a35, { block = true } = {}) {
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
    if (block) this.blocker(cx, 0.55, cz, 0.8, 1.1, 0.8);
  }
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
// Stricter form: the ground must rise with the link all the way along, so
// the flank of a staircase never counts as a way up it.
function _slopeBetween(pa, pb, colliders) {
  const hiY = Math.max(pa.y, pb.y);
  for (const t of [.25, .5, .75]) {
    _cbMid.lerpVectors(pa, pb, t);
    const want = _cbMid.y;
    _cbMid.y = hiY + 0.3;
    const hit = rayWorld(_cbMid, _cbDown, hiY + 1.3, colliders);
    if ((hit ? hit.point.y : 0) < want - 0.55) return false;
  }
  return true;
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
      // A seed strictly inside an axis-aligned solid can never host a body —
      // e.g. a stair landing that overshoots into the face of the block it
      // climbs. Turned boxes are skipped: their AABB overstates the shape.
      if (!c.turn && x > c.min.x + 1e-3 && x < c.max.x - 1e-3 &&
          z > c.min.z + 1e-3 && z < c.max.z - 1e-3 &&
          y > c.min.y + 1e-3 && y < c.max.y - 1e-3) { blocked = true; break; }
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
      if (Math.abs(dy) <= 0.55 || (square ? _slopeBetween : _climbable)(pts[i], pts[j], colliders)) {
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
