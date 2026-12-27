// viewmodel.js - extracted verbatim from js/main.js (lines 389-1767).
// Loaded before js/main.js in index.html; keep that script order.
const VM_POS = {
  hip: new THREE.Vector3(0.27, -0.25, -0.52),
  ads: new THREE.Vector3(0, -0.082, -0.38),
};

// Muzzle-flash quad size per weapon class (#15b tuning)
const VM_FLASH = { ar: 0.12, marksman: 0.12, smg: 0.1, lmg: 0.15, sniper: 0.13, shotgun: 0.14, pistol: 0.08, crossbow: 0 };

const VM_RETICLE = {
  reddot: 0.005,
  holoDot: 0.004,
  holoRingInner: 0.0085,
  holoRingOuter: 0.011,
  acogHair: 0.0017,
  acogArm: 0.008,
  acogChevron: 0.010,
  scopeHair: 0.0015,
  scopeArm: 0.010,
};

// Red dot mount points (#9c): rail-top y + mount z per weapon key
// (model-type keys cover the generic fallback bodies). The dot centers
// 0.039 above y; buildViewModel shifts userData.adsPos so it lands on
// screen center at full ADS.
const VM_OPTIC = {
  mac10: { y: .056, z: -.14 }, m60: { y: 0.070, z: -0.18 }, // top of the feed-cover rail teeth
  f2000: { y: 0.056, z: -0.18 },
  crossbow: { y: 0.052, z: -0.18 }, // atop the aluminum scope rails flanking the flight groove
  m4a1: { y: 0.059, z: -0.18 },
  scar: { y: 0.063, z: -0.14 },
  ak47: { y: 0.069, z: -0.24 },
  acr: { y: 0.059, z: -0.20 },
  tar21: { y: 0.058, z: -0.1 },
  famas: { y: 0.066, z: -0.13 },
  fal: { y: 0.04, z: -0.12 },
  mp5k: { y: 0.034, z: -0.1 },
  ump45: { y: 0.045, z: -0.12 },
  vector: { y: 0.047, z: -0.16 },
  p90: { y: 0.064, z: 0.11 },   // rear bridge top behind the mag (the real reflex spot)
  rpd: { y: 0.045, z: -0.12 },
  m240: { y: 0.064, z: -0.16 },   // atop the feed-tray cover plate
  mg4: { y: 0.065, z: -0.16 },   // atop the feed-cover rail plate
  m14: { y: 0.047, z: -0.24 },   // atop the rail teeth over the receiver
  marksman: { y: 0.052, z: -0.22 },
  sniper: { y: 0.052, z: -0.22 },
  spas12: { y: 0.04, z: -0.1 },
  r870: { y: 0.049, z: -0.12 }, // atop the rail teeth
  aa12: { y: 0.045, z: -0.14 }, // atop the receiver's flat top
  intervention: { y: 0.059, z: -0.24 }, // atop the rail teeth
  barrett: { y: 0.061, z: -0.20 },     // atop the rail teeth over the receiver
  ar: { y: 0.0425, z: -0.14 }, smg: { y: 0.045, z: -0.12 },
  lmg: { y: 0.05, z: -0.15 }, shotgun: { y: 0.04, z: -0.12 },
  usp: { y: 0.062, z: -0.09 }, // atop the slide top so optic bases seat on it
  deagle: { y: 0.070, z: -0.12 }, // atop the huge slab slide top
  m9: { y: 0.073, z: -0.11 },   // atop its bolt-on bridge (the open-top slide has no rail)
  g18: { y: 0.062, z: -0.10 },  // atop the flat Glock slide top so optic bases seat on it
  pistol: { y: 0.07, z: -0.1 },
};

// Foregrip mount points (#9d): y = handguard/body underside (grip top), z =
// spot along the fore-end — per weapon because handguard depths/spans differ
// (model-type keys cover the generic fallback bodies). Stats (recoil/bloom
// ×.8) already flow through resolveWeaponDef; this table is visual only.
const VM_GRIP = {
  mac10: { y: -.014, z: -.225 }, m60: { y: -0.037, z: -0.70 }, // handguard underside at the built-in grip
  f2000: { y: -0.036, z: -0.44 },
  m4a1: { y: -0.039, z: -0.5 },
  scar: { y: -0.028, z: -0.44 },
  ak47: { y: -0.043, z: -0.52 },
  acr: { y: -0.044, z: -0.47 },
  tar21: { y: -0.04, z: -0.47 },
  famas: { y: -0.039, z: -0.36 },
  fal: { y: -0.042, z: -0.46 },
  mp5k: { y: -0.055, z: -0.23 },
  ump45: { y: -0.035, z: -0.47 },
  vector: { y: -0.057, z: -0.33 },
  p90: { y: -0.098, z: -0.34 }, // molded underside of the forend (the trigger loop doubles as it)
  rpd: { y: -0.048, z: -0.47 },
  m240: { y: -0.02, z: -0.5 },   // barrel underside just ahead of the trunnion
  mg4: { y: -0.037, z: -0.7 },   // handguard underside ahead of the bipod collar
  m14: { y: -0.043, z: -0.66 }, // under the foreend frame's bottom rail
  spas12: { y: -0.073, z: -0.36 }, // support hand under the ribbed pump forend
  r870: { y: -0.056, z: -0.47 }, // under the pump sleeve
  aa12: { y: -0.048, z: -0.32 }, // receiver belly ahead of the magwell
  intervention: { y: -0.039, z: -0.62 }, // sleeve underside under the folded bipod
  ar: { y: -0.042, z: -0.45 }, smg: { y: -0.045, z: -0.32 },
  lmg: { y: -0.05, z: -0.5 }, marksman: { y: -0.045, z: -0.48 }, shotgun: { y: -0.07, z: -0.42 },
};

// Hand anchors (#10a): trigger-hand fist [y, z] on the pistol grip per
// weapon key (model-type keys cover the generic fallback bodies). The
// support fist derives from VM_GRIP (handguard underside / pump sleeve);
// `sup` overrides it where no grip point exists (pistols: mag well,
// snipers: fore stock) or where the derivation sits wrong (MP5K wraps
// its built-in vertical grip).
const VM_HANDS = {
  mac10: { trig: [-.098, .004] }, m60: { trig: [-0.090, -0.050] },
  m9: { trig:[-.067,-.008], sup:[-.095,.007,'grip'] },
  f2000: { trig: [-0.095, -0.062] },
  m4a1: { trig: [-0.09, -0.05] },
  scar: { trig: [-0.088, -0.02] },
  ak47: { trig: [-0.09, -0.035] },
  acr: { trig: [-0.09, -0.04] },
  tar21: { trig: [-0.088, -0.23] },
  famas: { trig: [-0.092, -0.2] },
  fal: { trig: [-0.086, -0.04] },
  mp5k: { trig: [-0.125, 0.012], sup: [-0.115, -0.23, 'grip'] },
  ump45: { trig: [-0.088, -0.05] },
  vector: { trig: [-0.105, -0.005] },
  p90: { trig: [-0.098, -0.16] }, // fist hangs under the loop/web, finger on the trigger
  rpd: { trig: [-0.088, -0.06] },
  m240: { trig: [-0.088, -0.05] },
  mg4: { trig: [-0.088, -0.05] },
  m14: { trig: [-0.096, -0.008] },   // fist on the raked grip behind the group
  intervention: { trig: [-0.094, 0.01], sup: [-0.055, -0.60] }, // fist on the raked grip, support under the sleeve
  barrett: { trig: [-0.095, -0.015], sup: [-0.060, -0.55] }, // fist on the raked grip, support under the forend
  usp: { trig: [-0.075, -0.01], sup: [-0.105, 0.008, 'grip'] },
  deagle: { trig: [-0.08, 0], sup: [-0.115, 0.015, 'grip'] },
  g18: { trig: [-0.068, 0], sup: [-0.1, 0.012, 'grip'] },
  spas12: { trig: [-0.085, -0.03] },
  r870: { trig: [-0.074, 0.035] }, // fist gripping the raked stock wrist
  aa12: { trig: [-0.088, 0.02] }, // fist on the raked grip
  ar: { trig: [-0.088, -0.06] }, smg: { trig: [-0.09, -0.02] },
  lmg: { trig: [-0.088, -0.05] }, marksman: { trig: [-0.08, -0.08], sup: [-0.055, -0.45] },
  sniper: { trig: [-0.08, -0.08], sup: [-0.055, -0.45] },
  shotgun: { trig: [-0.085, -0.03] }, pistol: { trig: [-0.068, 0], sup: [-0.096, 0.012, 'grip'] },
  crossbow: { trig: [-0.082, 0.0], sup: [-0.070, -0.36] }, // fist on the raked grip, support cups the foregrip
};

// Mag pull (#10b): gun-local travel of the mag part + support hand when
// the reload anim pulls it, with an rx tip so the mag rocks out instead
// of sliding straight. Default suits underslung box mags; the P90's
// top-mounted mag lifts up and back off the rail instead.
const VM_MAG_PULL = {
  p90: { x: 0, y: 0.075, z: 0.15, rx: -0.25 },
  // AK magazines unlatch at the rear, then rock down and forward before
  // clearing the well. The slight side roll keeps the curved body readable.
  ak47: { x: -0.035, y: -0.15, z: -0.085, rx: 0.78, rz: -0.12 },
  default: { x: 0, y: -0.17, z: 0.06, rx: 0.45 },
};

// Camo palettes (#9e): 4 shades dark→light per camo, zero stat effect.
// Gold maps part colors onto its ramp by luminance (camoShade), so recipe-local
// colors (SCAR tan, TAR-21 olive, P90 shell) recolor too — swapping only the
// injected dark/mid/wood would leave those guns bare. Pattern camos instead own
// their whole surface: a per-camo painter (CAMO_PAINT below) draws the pattern's
// real palette into one seamless tile and every base-gun part shows it, while
// `tile` sets how many world meters one tile spans so pattern density stays
// constant across parts of very different sizes. Attachment parts stay black.
const VM_CAMOS = {
  camoDesert:   { shades: [0x4f4530, 0x7d6c48, 0xa38e61, 0xc4ad7e], pattern: true, tile: 0.22 },
  camoWoodland: { shades: [0x1f2b1a, 0x3a4f2e, 0x59683f, 0x7c8656], pattern: true, tile: 0.26 },
  camoUrban:    { shades: [0x25292d, 0x444b52, 0x68717a, 0x9aa3aa], pattern: true, tile: 0.20 },
  camoArctic:   { shades: [0x7d8790, 0xa2acb5, 0xc8d2d9, 0xf0f3f5], pattern: true, tile: 0.18 },
  camoJungle:   { shades: [0x15271b, 0x284a2f, 0x3f6b42, 0x71935c], pattern: true, tile: 0.24 },
  camoDigital:  { shades: [0x2b3134, 0x4a555b, 0x6b797f, 0x93a1a6], pattern: true, tile: 0.10 },
  camoTiger:    { shades: [0x1b1710, 0x6c4518, 0xb56f20, 0xd49a3a], pattern: true, tile: 0.15 },
  camoHex:      { shades: [0x1c2528, 0x365055, 0x5f7d7f, 0x91a6a4], pattern: true, tile: 0.20 },
  camoCarbon:   { shades: [0x111315, 0x25292d, 0x3c4348, 0x5e666b], pattern: true, tile: 0.07,
                  finish: { specular: 0x565c62, shininess: 78 } },
  camoRedline:  { shades: [0x1a1010, 0x3a1c1d, 0x7c2428, 0xd13a3f], pattern: true, tile: 0.15 },
  camoBlueSteel:{ shades: [0x13202d, 0x26415c, 0x3d6790, 0x78a3c4], pattern: true, tile: 0.12,
                  finish: { specular: 0x6e889e, shininess: 84 } },
  camoTopo:     { shades: [0x2c3329, 0x526147, 0x81936e, 0xb8c49a], pattern: true, tile: 0.24 },
  camoSplinter: { shades: [0x22261d, 0x535945, 0x858b6b, 0xb6ba91], pattern: true, tile: 0.18 },
  camoGold:     { shades: [0x7a5714, 0xa87c1e, 0xd2a428, 0xf0c94e], pattern: false,
                  finish: { specular: 0x9c7c2c, shininess: 96 } },
};

// A pair of shared grayscale tiles. Longitudinal tool marks on steel,
// isotropic stippling on injection-molded parts and rubber.
const weaponGrain = new Map();
function finishGrain(molded) {
  if (weaponGrain.has(molded)) return weaponGrain.get(molded);
  const n = 256, data = new Uint8Array(n*n*4);
  let seed = 2731;
  const rand = () => ((seed = Math.imul(seed,1664525)+1013904223 >>> 0) >>> 8)/16777216;
  for (let y=0; y<n; y++) {
    const groove = molded ? 0 : rand()*24;
    for (let x=0; x<n; x++) {
      const i = (y*n+x)*4;
      data[i] = data[i+1] = data[i+2] = 255-groove-rand()*(molded ? 62 : 26);
      data[i+3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data,n,n,THREE.RGBAFormat);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  weaponGrain.set(molded,texture);
  return texture;
}

// One-time shader prewarm for the gun viewmodel's phong program shapes: plain
// furniture (grain map only), molded parts (map + bump), and tinted parts
// (map + vertex colors — most real furniture is vertex-colored, so this shape
// links at deploy otherwise). Deploy builds the first real viewmodel, and
// linking those programs on its first rendered frame stalls ~1 s on software
// GL; warming them during the spawn screen — where warmViewPrograms is
// scheduled from matchflow.js — makes the first playing frame cheap. Colors/
// shininess are uniforms, not shader defines, so any real part color lands on
// these same cached programs.
let _vmWarm = null;
function vmWarmGroup() {
  if (_vmWarm) return _vmWarm;
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(.02, .02, .02);
  // USE_COLOR shapes need a color attribute on the geometry to match real parts
  geo.setAttribute('color', new THREE.BufferAttribute(
    new Float32Array(geo.attributes.position.count * 3).fill(1), 3));
  const plain = new THREE.MeshPhongMaterial({ map: finishGrain(false), specular: 0x42464c, shininess: 48 });
  const molded = new THREE.MeshPhongMaterial({ map: finishGrain(true), bumpMap: finishGrain(true), bumpScale: .0006, specular: 0x1c1d19, shininess: 15 });
  const tinted = new THREE.MeshPhongMaterial({ map: finishGrain(false), vertexColors: true });
  g.add(new THREE.Mesh(geo, plain), new THREE.Mesh(geo, molded), new THREE.Mesh(geo, tinted));
  _vmWarm = g;
  return g;
}
function warmViewPrograms(scene, renderer, camera) {
  const g = vmWarmGroup();
  scene.add(g);
  renderer.compile(scene, camera); // one pass: whole scene + both view shapes
  scene.remove(g);
}

// Longitudinal figure and fine pores in the clear-coated wood furniture.
function stockGrain() {
  if (weaponGrain.has('wood')) return weaponGrain.get('wood');
  const data=new Uint8Array(256*256*4);
  for(let v=0;v<256;v++) for(let u=0;u<256;u++) {
    const i=(v*256+u)*4;
    const arc=Math.sin(u*.018+v*.027)*3.7+Math.cos(u*.037-v*.015)*1.8;
    const ring=v+arc+.58*Math.sin(u*.066+v*.091);
    const pore=Math.sin(u*4.18+v*12.3)*Math.cos(u*.098-v*4.7);
    const value=201+20*Math.sin(ring*.31)+15*Math.sin(ring*1.6)+17*pore
      -41*Math.pow(.5+.5*Math.cos(ring*.89),8);
    data[i]=Math.min(255,value+9); data[i+1]=value; data[i+2]=value-7; data[i+3]=255;
  }
  const texture=new THREE.DataTexture(data,256,256,THREE.RGBAFormat);
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.anisotropy=4;
  texture.needsUpdate=true;
  weaponGrain.set('wood',texture);
  return texture;
}

// Camo pattern painters (#camos): one canvas per camo id, drawn once and cached.
// Each painter fills the tile with the camo's REAL palette colors (not a gray
// mask), so stripes read black-on-tan, pixels stay hard-edged and hexagons keep
// their gaps regardless of which part color sits underneath. Tiles are wrapped
// (every motif near an edge is redrawn shifted by one tile in each axis) so UVs
// beyond [0,1] repeat without seams, and a seeded RNG keeps every painter's
// output deterministic across sessions and machines.
const camoTexCache = new Map();

function camoRng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 8) / 16777216;
}
const camoHash = str => { let h = 9; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 2654435761); return h >>> 0; };
const css = hex => '#' + hex.toString(16).padStart(6, '0');
const mixHex = (a, b, t) => {
  const ar = a >> 16 & 255, ag = a >> 8 & 255, ab = a & 255;
  const br = b >> 16 & 255, bg = b >> 8 & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
};

// Organic splotch: a cluster of overlapping ellipses, the field-camo language.
function camoBlot(ctx, x, y, r, c, rng, lumps = 3) {
  ctx.fillStyle = c;
  for (let k = 0; k < lumps; k++) {
    const a = rng() * Math.PI * 2, d = r * 0.45 * rng();
    ctx.beginPath();
    ctx.ellipse(x + Math.cos(a) * d, y + Math.sin(a) * d,
      r * (0.55 + rng() * 0.5), r * (0.45 + rng() * 0.5), rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Paint fn(ctx, S, sh, rng): draws one seamless tile of size S for shades sh.
const CAMO_PAINT = {
  camoDesert(ctx, S, sh, rng) {
    // Desert tan with bold dark-brown patches: high-contrast blobs plus grit so
    // the pattern still reads on a gun at gameplay distance.
    ctx.fillStyle = css(sh[3]); ctx.fillRect(0, 0, S, S);
    const dark = css(mixHex(sh[1], 0x402e1a, .55));
    for (let i = 0; i < 6; i++) camoBlot(ctx, rng() * S, rng() * S, 48 + rng() * 44, i % 2 ? css(sh[1]) : dark, rng, 5);
    for (let i = 0; i < 9; i++) camoBlot(ctx, rng() * S, rng() * S, 26 + rng() * 30, i % 2 ? css(mixHex(sh[2], sh[1], .4)) : dark, rng, 3);
    ctx.fillStyle = css(sh[0]);
    for (let i = 0; i < 40; i++) { const r = 2 + rng() * 5; ctx.beginPath(); ctx.arc(rng() * S, rng() * S, r, 0, 7); ctx.fill(); }
  },
  camoWoodland(ctx, S, sh, rng) {
    // Classic M81-style woodland: dense clusters of black, brown and green
    // elongated blotches over the mid shade — big shapes that read as splotch
    // masses at distance, with a few leaf blades for texture.
    ctx.fillStyle = css(sh[2]); ctx.fillRect(0, 0, S, S);
    const leaf = (x, y, a, l, w, c) => {
      ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.fillStyle = c;
      ctx.beginPath(); ctx.ellipse(0, 0, l, w, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    };
    const brown = '#4a3a24';
    const cluster = (x, y, r, c) => { // overlapping elongated blobs = one splotch mass
      for (let k = 0; k < 6; k++) {
        const a = rng() * Math.PI, d = r * .55 * rng();
        leaf(x + Math.cos(a) * d, y + Math.sin(a) * d,
          a + (rng() - .5) * .8, r * (.45 + rng() * .55), r * (.22 + rng() * .3), c);
      }
    };
    for (let i = 0; i < 5; i++) cluster(rng() * S, rng() * S, 60 + rng() * 40, css(sh[0]));   // black masses
    for (let i = 0; i < 5; i++) cluster(rng() * S, rng() * S, 48 + rng() * 36, brown);        // brown
    for (let i = 0; i < 6; i++) cluster(rng() * S, rng() * S, 40 + rng() * 34, css(mixHex(sh[0], sh[1], .5))); // dark green
    for (let i = 0; i < 8; i++) cluster(rng() * S, rng() * S, 26 + rng() * 22, i % 2 ? css(sh[3]) : css(mixHex(sh[1], sh[3], .5))); // light greens
    for (let i = 0; i < 14; i++) leaf(rng() * S, rng() * S, rng() * Math.PI, 20 + rng() * 26, 5 + rng() * 7,
      [css(sh[0]), brown, css(mixHex(sh[1], sh[3], .5)), css(sh[3])][rng() * 4 | 0]);        // scattered leaves
  },
  camoUrban(ctx, S, sh, rng) {
    ctx.fillStyle = css(sh[2]); ctx.fillRect(0, 0, S, S);
    const shard = (x, y, r, c) => {
      ctx.fillStyle = c; ctx.beginPath();
      const n = 5 + (rng() * 3 | 0), a0 = rng() * Math.PI * 2;
      for (let k = 0; k < n; k++) {
        const a = a0 + k / n * Math.PI * 2, d = r * (0.45 + rng() * 0.6);
        ctx[k ? 'lineTo' : 'moveTo'](x + Math.cos(a) * d, y + Math.sin(a) * d);
      }
      ctx.closePath(); ctx.fill();
    };
    const cols = [css(sh[1]), css(sh[3]), css(sh[0]), css(sh[2])];
    for (let i = 0; i < 16; i++) shard(rng() * S, rng() * S, 22 + rng() * 38, cols[i % 4 === 2 ? 2 : i % 4]);
    for (let i = 0; i < 22; i++) shard(rng() * S, rng() * S, 5 + rng() * 10, cols[(i + 1) % 4]);
  },
  camoArctic(ctx, S, sh, rng) {
    ctx.fillStyle = css(mixHex(sh[3], 0xffffff, .5)); ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 9; i++) camoBlot(ctx, rng() * S, rng() * S, 26 + rng() * 40, i % 2 ? css(sh[2]) : css(sh[1]), rng, 3);
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = i % 3 ? css(sh[1]) : css(sh[0]);
      ctx.save(); ctx.translate(rng() * S, rng() * S); ctx.rotate(rng() * Math.PI);
      ctx.fillRect(-3 - rng() * 4, -1, 6 + rng() * 8, 2); ctx.restore();
    }
  },
  camoJungle(ctx, S, sh, rng) {
    ctx.fillStyle = css(sh[1]); ctx.fillRect(0, 0, S, S);
    const leafy = (x, y, a, l, w, c) => {
      ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.fillStyle = c;
      ctx.beginPath(); ctx.moveTo(-l, 0);
      ctx.quadraticCurveTo(0, -w, l, 0); ctx.quadraticCurveTo(0, w * .8, -l, 0);
      ctx.fill(); ctx.restore();
    };
    const cols = [css(sh[0]), css(sh[2]), css(sh[3]), '#4a3a24'];
    for (let i = 0; i < 11; i++) {
      const cx = rng() * S, cy = rng() * S;
      for (let k = 0; k < 5; k++) leafy(cx + (rng() - .5) * 40, cy + (rng() - .5) * 40,
        rng() * Math.PI, 18 + rng() * 26, 6 + rng() * 9, cols[k === 3 && i % 4 ? (i + k) % 3 : (i + k) % 4]);
    }
    for (let i = 0; i < 14; i++) camoBlot(ctx, rng() * S, rng() * S, 6 + rng() * 14, cols[(i + 1) % 3], rng, 2);
  },
  camoDigital(ctx, S, sh, rng) {
    // Hard-edged pixel blocks on an 8x8 grid; two smoothing passes grow
    // same-shade clusters so the result reads like ACU pixels, not confetti.
    // Cells stay ~1.5 cm across the tile: real digital camo pixels are that big,
    // and finer just dissolves into gray at gameplay distance.
    const C = S / 8, g = [];
    for (let y = 0; y < 8; y++) { g[y] = []; for (let x = 0; x < 8; x++) g[y][x] = rng() * 4 | 0; }
    for (let pass = 0; pass < 2; pass++) for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const n = [g[y][(x + 7) % 8], g[y][(x + 1) % 8], g[(y + 7) % 8][x], g[(y + 1) % 8][x]];
      if (rng() < .62) g[y][x] = n[rng() * 4 | 0];
    }
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { ctx.fillStyle = css(sh[g[y][x]]); ctx.fillRect(x * C, y * C, C, C); }
  },
  camoTiger(ctx, S, sh, rng) {
    ctx.fillStyle = css(mixHex(sh[3], sh[2], .45)); ctx.fillRect(0, 0, S, S);
    // Wavy near-black stripes at ~tile/4 spacing: cores 1-2 cm wide with tapered
    // ends and a brown shadow fringe; the sine phase is periodic in y so tiles
    // stack. Widths are tile fractions, not fixed pixels, because tiger camo has
    // to read as bold bands at any viewing distance.
    for (let k = 0; k < 4; k++) {
      const x0 = (k + rng() * .35) * S / 4, w = S * (0.07 + rng() * 0.06), ph = rng() * Math.PI * 2;
      const edge = (off, wid, c) => {
        ctx.fillStyle = c; ctx.beginPath();
        for (let y = -8; y <= S + 8; y += 8) {
          const t = y / S * Math.PI * 4 + ph;
          ctx.lineTo(x0 + off + Math.sin(t) * 16, y);
        }
        for (let y = S + 8; y >= -8; y -= 8) {
          const t = y / S * Math.PI * 4 + ph;
          const taper = .55 + .45 * Math.sin(y / S * Math.PI * 2 + ph);
          ctx.lineTo(x0 + off + Math.sin(t) * 16 + wid * taper, y);
        }
        ctx.closePath(); ctx.fill();
      };
      edge(-w * .5 - 8, w * .8, css(mixHex(sh[1], sh[0], .35)));
      edge(0, w, css(sh[0]));
    }
    ctx.fillStyle = css(sh[0]);
    for (let i = 0; i < 20; i++) { const r = 1.5 + rng() * 3; ctx.beginPath(); ctx.arc(rng() * S, rng() * S, r, 0, 7); ctx.fill(); }
  },
  camoHex(ctx, S, sh, rng) {
    // Honeycomb mosaic: pointy-top cells squashed in y just enough that both
    // lattice periods divide the tile (a true hex grid cannot tile a square),
    // dark gaps left by inset fills; cell colors key off column/row mod the
    // period so wrapped copies match exactly.
    const R0 = S / (4 * Math.sqrt(3)), f = 4 * Math.sqrt(3) / 9;
    ctx.save(); ctx.scale(1, f);
    const hw = Math.sqrt(3) * R0, gap = R0 * .16;
    // Cell colors key off column mod 4 and row parity — the two lattice
    // periods — so a cell and its wrapped twin always agree. The picks span all
    // four shades (dark gaps included) so neighbouring hexagons contrast enough
    // to read as a honeycomb instead of one muddy field.
    const lo = rng() < .5 ? 0 : 1, hi = 3 - lo;
    const picks = []; for (let i = 0; i < 8; i++) {
      const r = rng();
      picks[i] = r < .34 ? sh[lo] : r < .68 ? sh[hi] : r < .92 ? sh[(lo + 2) % 4] : sh[(hi + 2) % 4];
    }
    ctx.fillStyle = css(sh[0]); ctx.fillRect(0, -S, S, 3 * S);
    for (let row = -1; row < 14; row++) for (let col = -1; col < 5; col++) {
      const cx = col * hw + (row & 1 ? hw / 2 : 0), cy = row * R0 * 1.5;
      ctx.fillStyle = css(picks[(((col % 4) + 4) % 4) * 2 + (row & 1)]);
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = Math.PI / 2 + k * Math.PI / 3;
        ctx[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * (R0 - gap), cy + Math.sin(a) * (R0 - gap));
      }
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  },
  camoCarbon(ctx, S, sh, rng) {
    // 2/2 twill weave: each strand cell draws a light-to-dark gradient along
    // its own axis and flips axis on the checker parity, giving the woven
    // relief; three full-width sheen bands (periodic in y) keep it from
    // reading flat without breaking the tile seam. Weave cells stay a few mm
    // across (tile is small) so the twill reads as texture, not chess squares.
    const C = S / 16, lo = css(sh[0]), hi = css(mixHex(sh[1], sh[3], .35));
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
      const horiz = (i + j) % 2 === 0;
      const grad = ctx.createLinearGradient(i * C, j * C, horiz ? (i + 1) * C : i * C, horiz ? j * C : (j + 1) * C);
      grad.addColorStop(0, hi); grad.addColorStop(1, lo);
      ctx.fillStyle = grad; ctx.fillRect(i * C, j * C, C, C);
    }
    for (const by of [S * .18, S * .5, S * .82]) {
      const g2 = ctx.createLinearGradient(0, by - S * .09, 0, by + S * .09);
      g2.addColorStop(0, 'rgba(255,255,255,0)'); g2.addColorStop(.5, 'rgba(255,255,255,.08)'); g2.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g2; ctx.fillRect(0, by - S * .09, S, S * .18);
    }
  },
  camoRedline(ctx, S, sh, rng) {
    ctx.fillStyle = css(mixHex(sh[0], 0x141517, .5)); ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 8; i++) camoBlot(ctx, rng() * S, rng() * S, 20 + rng() * 36, css(mixHex(sh[1], sh[0], .4)), rng, 2);
    // Bold red wedge plus two pinstripes riding parallel to it.
    const stripe = (off, w, c) => {
      ctx.fillStyle = c; ctx.beginPath();
      ctx.moveTo(-S * .2 + off, S * 1.2); ctx.lineTo(S * .55 + off, -S * .2);
      ctx.lineTo(S * .55 + off + w, -S * .2); ctx.lineTo(-S * .2 + off + w, S * 1.2);
      ctx.closePath(); ctx.fill();
    };
    stripe(S * .30, S * .10, css(mixHex(sh[2], sh[3], .4)));
    stripe(S * .26, S * .02, css(sh[3]));
    stripe(S * .43, S * .015, css(sh[2]));
    ctx.fillStyle = css(sh[3]);
    for (let i = 0; i < 10; i++) { const r = 1.5 + rng() * 2.5; ctx.beginPath(); ctx.arc(rng() * S, rng() * S, r, 0, 7); ctx.fill(); }
  },
  camoBlueSteel(ctx, S, sh, rng) {
    // Brushed blue metal: hundreds of full-height streaks tile cleanly in x;
    // soft tonal panels and a few bright scratch highlights sit on top.
    ctx.fillStyle = css(sh[0]); ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 320; i++) {
      ctx.strokeStyle = rng() < .5 ? css(sh[1]) : css(sh[2]);
      ctx.globalAlpha = .07 + rng() * .12; ctx.lineWidth = 2 + rng() * 4;
      const x = rng() * S; ctx.beginPath(); ctx.moveTo(x, -4); ctx.lineTo(x + (rng() - .5) * 6, S + 4); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < 5; i++) camoBlot(ctx, rng() * S, rng() * S, 30 + rng() * 50, css(sh[1]), rng, 2);
    ctx.strokeStyle = css(sh[3]); ctx.globalAlpha = .5;
    for (let i = 0; i < 8; i++) { const x = rng() * S, y = rng() * S; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 20 + rng() * 40, y + (rng() - .5) * 8); ctx.stroke(); }
    ctx.globalAlpha = 1;
  },
  camoTopo(ctx, S, sh, rng) {
    // Hypsometric topo: nested irregular elevation rings stroked in brown,
    // bands tinted between shades so the contour read survives at scale.
    ctx.fillStyle = css(sh[3]); ctx.fillRect(0, 0, S, S);
    // One noise path per ring, shared by its tint fill and brown stroke so
    // the contour line always sits exactly on its band edge.
    const trace = (cx, cy, r) => {
      ctx.beginPath();
      for (let k = 0; k <= 16; k++) {
        const a = k / 16 * Math.PI * 2, d = r * (0.75 + rng() * .5);
        ctx[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * d, cy + Math.sin(a) * d);
      }
      ctx.closePath();
    };
    for (let f = 0; f < 6; f++) {
      const cx = rng() * S, cy = rng() * S;
      let r = 90 + rng() * 50;
      while (r > 18) {
        trace(cx, cy, r); // one noise path, filled and stroked as-is
        if (r > 40) { ctx.fillStyle = css(mixHex(sh[2], sh[f % 2 ? 3 : 1], .35)); ctx.fill(); }
        ctx.strokeStyle = '#4a3a26'; ctx.lineWidth = 2; ctx.stroke();
        r *= .72 + rng() * .1;
      }
    }
  },
  camoSplinter(ctx, S, sh, rng) {
    // MARPAT-style: dense field of long sharp angular slivers at random bearings
    // over the mid shade — darks and tans mixed so no shade dominates.
    ctx.fillStyle = css(sh[2]); ctx.fillRect(0, 0, S, S);
    const cols = [css(sh[0]), css(sh[1]), css(sh[3]), css(mixHex(sh[1], sh[0], .5)), css(sh[2])];
    for (let i = 0; i < 110; i++) {
      const x = rng() * S, y = rng() * S, a = rng() * Math.PI, l = 26 + rng() * 84, w = 3.5 + rng() * 9;
      ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.fillStyle = cols[rng() * 5 | 0];
      ctx.beginPath();
      ctx.moveTo(0, -w / 2); ctx.lineTo(l, -w / 4); ctx.lineTo(l * .92, w / 3); ctx.lineTo(-l * .1, w / 2.5);
      ctx.closePath(); ctx.fill(); ctx.restore();
    }
  },
};

// Fine speckle over painted surfaces so the finish grain survives the pattern
// swap (digital stays crisp — its pixels are the point).
function camoSpeckle(ctx, S, rng) {
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = rng() < .5 ? 'rgba(0,0,0,.05)' : 'rgba(255,255,255,.045)';
    ctx.fillRect(rng() * S, rng() * S, 1 + rng(), 1 + rng());
  }
}

function camoTexture(id) {
  if (camoTexCache.has(id)) return camoTexCache.get(id);
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d');
  const sh = VM_CAMOS[id].shades;
  // Paint once normally, then eight edge-continuation passes: motifs clipped
  // at a tile edge must reappear on the opposite side for repeat-wrap. A pass
  // shifted by ±S would repaint the whole canvas with its background fill, so
  // any fillRect that misses the canvas interior is suppressed there — only
  // the slivers of edge-crossing motifs survive into the tile.
  const paint = CAMO_PAINT[id];
  const run = () => paint(ctx, S, sh, camoRng(camoHash(id)));
  if (id !== 'camoDigital') {
    run();
    const orig = ctx.fillRect.bind(ctx);
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      if (!dx && !dy) continue;
      ctx.save(); ctx.translate(dx, dy);
      ctx.fillRect = (x, y, w, h) => {
        const m = ctx.getTransform(); // user rect -> device bbox under translate/scale
        const ax = m.a * x + m.c * y + m.e, ay = m.b * x + m.d * y + m.f;
        const bx = m.a * (x + w) + m.c * (y + h) + m.e, by = m.b * (x + w) + m.d * (y + h) + m.f;
        const ox = Math.max(0, Math.min(ax, bx)), ow = Math.min(S, Math.max(ax, bx)) - ox;
        const oy = Math.max(0, Math.min(ay, by)), oh = Math.min(S, Math.max(ay, by)) - oy;
        if (ow > 0 && oh > 0) orig(x, y, w, h);
      };
      run();
      ctx.restore();
    }
    ctx.fillRect = orig;
  } else run();
  if (id !== 'camoDigital' && id !== 'camoCarbon') camoSpeckle(ctx, S, camoRng(camoHash(id) ^ 7));
  // Upload pixels ourselves instead of handing the canvas to GL: headless
  // software GL has been observed sampling a painted tile as its background
  // average, and ImageData->Uint8Array goes through an independent upload path.
  // DataTexture rows start at the bottom, so write them flipped.
  const src = ctx.getImageData(0, 0, S, S).data;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    const row = src.subarray((S - 1 - y) * S * 4, (S - y) * S * 4);
    data.set(row, y * S * 4);
  }
  const texture = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  camoTexCache.set(id, texture);
  return texture;
}

// Camo UV normalization: box faces map one whole tile across each face, so a
// long barrel and a sight blade would show the pattern at wildly different
// scales. Rescale UVs by each part's real dimensions instead, with a per-part
// offset so adjacent parts never line their wraps up like printed decals.
const camoFrac = v => v - Math.floor(v);
function camoBoxUV(geo, w, h, d, tile, ox, oy) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u, v;
    if (nx >= ny && nx >= nz) { u = pos.getZ(i); v = pos.getY(i); }
    else if (ny >= nz) { u = pos.getX(i); v = pos.getZ(i); }
    else { u = pos.getX(i); v = pos.getY(i); }
    uv.setXY(i, u / tile + ox, v / tile + oy);
  }
}
function camoCylUV(geo, r, l, tile, ox, oy) {
  const uv = geo.attributes.uv, cu = 2 * Math.PI * r / tile, cv = l / tile;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * cu + ox, uv.getY(i) * cv + oy);
}
function camoShellUV(geo, sections, tile, ox, oy) {
  // v already runs 0..1 along the whole section stack; u wraps one ring. Scale
  // both by real meters (mean ellipse perimeter for the wrap).
  const z0 = sections[0][0], z1 = sections[sections.length - 1][0];
  let per = 0;
  for (const s of sections) { const a = s[1] / 2, b = s[2] / 2; per += Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b))); }
  per /= sections.length;
  const uv = geo.attributes.uv, cv = Math.abs(z1 - z0) / tile;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * per / tile + ox, uv.getY(i) * cv + oy);
}


// Map an original part color onto a camo shade ramp by luminance —
// gradient stops, not bands, so within-gun contrast (receiver vs mag vs
// furniture) survives the swap instead of flattening to one shade.
function camoShade(orig, shades) {
  const c = new THREE.Color(orig);
  const l = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  const t = Math.min(1, l / 0.55) * (shades.length - 1);
  const i = Math.min(shades.length - 2, Math.floor(t));
  return new THREE.Color(shades[i]).lerp(new THREE.Color(shades[i + 1]), t - i);
}

// Per-weapon viewmodel recipes: each builds the real gun's silhouette from
// part()/cyl() primitives and returns the muzzle distance (len). Sight line
// stays at local y ~0.06 so the shared VM_POS.ads still centers the irons
// (a mounted optic re-centers via userData.adsPos instead). Iron-sight
// parts go through `s` (not `p`) so an optic can hide them; centerline
// carry-handle / rail parts that would occlude an optic go through `o`;
// a built-in vertical foregrip goes through `u` so the foregrip attachment
// replaces it instead of doubling up (only the MP5K has one); mag parts go
// through `m` so the reload anim (#10b) can pull them — guns whose mag isn't
// a separate visible part (pistol-grip mags, SPAS tube) skip it and only play
// the tilt + hand motion; pump sleeves / bolt handles go through `k` so the
// cycle anim (#10c) can slide them.
// Weapons without a recipe fall back to the generic per-class body below.
const VM_RECIPES = {
    // MAC-10 / Ingram M10: nearly the whole gun is one stamped square-section
    // steel box with controls stuck onto its faces. The tall slotted charging
    // knob rides the top face (its 90-degree turn locks the bolt and doubles as
    // the safety); sights are fixed — a protected post at the muzzle end of the
    // receiver, an ear-shielded aperture peep at the very rear; the short barrel
    // exits bare from the front trunnion under a thread protector; the long
    // straight steel .45 box hangs in its own well just forward of the trigger
    // pack; the stubby raked grip drops from that pack; and the folding wire
    // stock lies stowed down the right flank. Parkerized dark throughout, with
    // slightly brighter steel on the barrel, knob lugs and stock wires.
    mac10({ p, s, m, shell, ring, cyl, dark, mid, black }) {
      const steel = 0x2c2e31, inset = 0x17191c;
      // Receiver: one stamped box, corners softly chamfered like a tube.
      shell(steel, [
        [-0.240, 0.046, 0.058, 0.018],   // front trunnion face
        [-0.224, 0.052, 0.064, 0.020],
        [+0.024, 0.052, 0.064, 0.020],   // main box over the magwell + grip
        [+0.040, 0.042, 0.054, 0.017],   // rear rounding into the end cap
      ]);
      // Bare short barrel out of the trunnion: thread protector ring and dark
      // bore face at the tip (no brake — M10s carry none by default).
      cyl(0.0135, 0.082, mid, 0, 0.014, -0.279);
      cyl(0.0155, 0.016, steel, 0, 0.014, -0.313);
      cyl(0.0085, 0.004, black, 0, 0.014, -0.321);
      // Tall slotted charging knob: two lugs stand in for the drum and its
      // lengthwise slot, on a recessed base plate sunk into the top face.
      p(0.026, 0.010, 0.052, inset, 0, 0.052, -0.085);
      for (const x of [-0.0065, 0.0065]) p(0.010, 0.030, 0.013, steel, x, 0.070, -0.085);
      // Fixed front sight: base pad at the muzzle end of the top face, ears
      // leaning in over a fat blade whose tip sits at the eye line.
      s(0.030, 0.012, 0.052, dark, 0, 0.056, -0.204);
      for (const side of [-1, 1])
        s(0.006, 0.028, 0.013, dark, side * 0.012, 0.069, -0.204).rotation.z = side * -0.10;
      s(0.008, 0.030, 0.009, black, 0, 0.068, -0.204);
      // Fixed rear peep at the very end of the receiver: pedestal, stem, clear
      // aperture and protect ears on either side.
      s(0.030, 0.014, 0.056, dark, 0, 0.056, 0.004);
      s(0.012, 0.020, 0.012, black, 0, 0.070, 0.006);
      ring(0.011, 0.007, black, 0, 0.080, 0.002);
      for (const side of [-1, 1])
        s(0.006, 0.030, 0.012, dark, side * 0.017, 0.072, 0.006);
      // Magwell under the box with the long straight steel .45 body hanging from
      // it — side witness ribs, black floorplate lip and the release lever on the
      // well's left face (mag through `m` so reloads pull it as a unit).
      p(0.042, 0.020, 0.076, dark, 0, -0.018, -0.128);
      m(0.036, 0.094, 0.060, mid, 0, -0.076, -0.128);
      for (const side of [-1, 1])
        m(0.004, 0.082, 0.010, inset, side * 0.0165, -0.074, -0.128);
      m(0.040, 0.013, 0.064, black, 0, -0.129, -0.126);
      p(0.009, 0.016, 0.026, mid, -0.029, -0.024, -0.146);
      // Steel trigger pack under the rear of the box: guard bow with front riser
      // and bottom strap, raked stubby grip, palm shelf. No selector levers —
      // turning the top knob is the safety/lock on this gun.
      p(0.044, 0.052, 0.100, dark, 0, -0.038, -0.010);
      p(0.016, 0.020, 0.014, dark, 0, -0.070, -0.050);
      p(0.030, 0.008, 0.090, dark, 0, -0.080, -0.012);
      p(0.005, 0.024, 0.009, mid, 0, -0.064, -0.038);
      const grip = p(0.034, 0.082, 0.048, dark, 0, -0.100, 0.016);
      grip.rotation.x = -0.20;
      p(0.036, 0.015, 0.046, dark, 0, -0.140, 0.030);
      // Folding wire stock stowed flat down the right flank: slim spring-steel
      // straps on a hinge block at the rear corner, hugging the side wall so they
      // read as thin wires instead of a cage, capped by the butt bar.
      p(0.012, 0.050, 0.026, dark, 0.0285, -0.002, 0.026);
      for (const y of [0.012, -0.028]) {
        p(0.005, 0.005, 0.178, mid, 0.031, y, -0.060);
        p(0.006, 0.006, 0.024, dark, 0.0295, y, -0.040);
      }
      p(0.009, 0.052, 0.013, black, 0.031, -0.008, -0.144);
      return 0.32;
    },
    // M60E4 / Mk 43 MOD 0: stamped steel receiver under a raised feed-cover
    // plate carrying the full-length Picatinny rail, belt slot down its left
    // edge; right-side charging-handle stub; dual-aperture folding peep on the
    // rail's rear end with protective ears and a windage tab. Free-floated
    // barrel out of the front trunnion under a grooved polymer handguard with
    // an integrated vertical foregrip (through `u`) and bipod legs folded back
    // underneath; gas line beneath the barrel ends at a regulator knob; hooded
    // front blade near the muzzle; stepped flash-hider tube at the tip. Raked
    // polymer grip with selector, adjustable tapered buttstock with rubber heel
    // pad, and the lidded belt can on its strap off the left flank tagged
    // through `m` so a reload pulls it away as one.
    m60({ p, u, s, m, ring, shell, cyl, dark, mid, black }) {
      const poly = 0x2a2d30, can = 0x40443b, lid = 0x353931, brass = 0xa98541;
      p(0.086, 0.092, 0.42, dark, 0, -0.002, -0.21);        // receiver y -.048..+.044
      p(0.068, 0.096, 0.10, mid, 0, -0.002, -0.45);         // front trunnion / barrel housing
      for (let i = 0; i < 5; i++)                           // rivet rows down the side plates
        for (const sx of [-1, 1]) p(0.005, 0.007, 0.007, mid, sx * 0.044, -0.028, -0.06 - i * 0.07);
      // Feed-cover top with the full-length rail; teeth along it and the belt
      // slot inset down its left edge where the strip dives into the feed.
      p(0.054, 0.016, 0.34, mid, 0, 0.050, -0.20);
      p(0.044, 0.010, 0.32, dark, 0, 0.061, -0.20);         // rail base plate
      for (let i = 0; i < 6; i++) p(0.046, 0.004, 0.012, black, 0, 0.068, -0.34 + i * 0.055);
      p(0.010, 0.008, 0.26, black, -0.023, 0.057, -0.20);   // belt slot down the left edge
      // Charging handle on the right face: recessed slot with a stub rod and knob.
      p(0.004, 0.012, 0.050, black, 0.044, 0.020, -0.10);
      p(0.030, 0.010, 0.012, mid, 0.052, 0.020, -0.10);
      p(0.012, 0.014, 0.014, dark, 0.066, 0.020, -0.10);
      // Trigger group sunk into the receiver underside: raked polymer grip,
      // guard bow with blade and front riser, selector knob on the left face.
      p(0.042, 0.052, 0.130, dark, 0, -0.052, -0.06);
      const grip = p(0.034, 0.085, 0.052, poly, 0, -0.100, -0.03, true);
      grip.rotation.x = -0.18;
      p(0.006, 0.026, 0.007, mid, 0, -0.088, -0.088);
      p(0.034, 0.010, 0.062, dark, 0, -0.106, -0.078);
      p(0.026, 0.032, 0.008, dark, 0, -0.080, -0.092);
      p(0.010, 0.018, 0.018, mid, -0.046, -0.048, -0.085);
      // Adjustable buttstock: latch block at the receiver joint, tapered shell,
      // rubber heel pad and a thin support strut underneath.
      p(0.014, 0.020, 0.022, mid, -0.030, 0.024, -0.005);
      shell(poly, [
        [0.000, 0.054, 0.080, -0.006],
        [0.070, 0.050, 0.072, -0.010],
        [0.140, 0.046, 0.064, -0.014],
        [0.200, 0.042, 0.056, -0.018],
        [0.230, 0.038, 0.048, -0.022]]);
      p(0.030, 0.062, 0.020, black, 0, -0.020, 0.240).rotation.x = -0.10;
      p(0.010, 0.012, 0.150, dark, 0, -0.056, 0.085, true);
      // Free-floated barrel out of the trunnion collar under the handguard;
      // gas line beneath ends at a regulator knob past the handguard front.
      cyl(0.020, 0.030, dark, 0, 0.004, -0.515);
      cyl(0.016, 0.48, mid, 0, 0.004, -0.72);
      cyl(0.010, 0.26, dark, 0, -0.030, -0.70);
      p(0.014, 0.016, 0.018, mid, 0, -0.046, -0.90);        // regulator knob
      // Grooved polymer handguard with the integrated vertical foregrip hung
      // off its underside (goes through `u` so a foregrip attachment replaces it).
      p(0.062, 0.058, 0.34, poly, 0, -0.008, -0.68, true);
      for (const sx of [-1, 1]) {
        p(0.003, 0.010, 0.24, black, sx * 0.0315, 0.004, -0.68, true);
        p(0.003, 0.010, 0.24, black, sx * 0.0315, -0.016, -0.68, true);
      }
      u(0.028, 0.070, 0.040, poly, 0, -0.066, -0.70, true);
      // Folded bipod: collar under the front section with the legs tucked back
      // alongside the foregrip and foot caps at their rear ends.
      p(0.026, 0.038, 0.046, dark, 0, -0.036, -0.90);
      for (const sx of [-1, 1]) {
        p(0.010, 0.010, 0.20, dark, sx * 0.022, -0.052, -0.78);
        p(0.013, 0.014, 0.016, mid, sx * 0.022, -0.054, -0.67);
      }
      // Gas block around the barrel front, hooded front blade on its pedestal,
      // and the stepped flash-hider tube at the muzzle.
      p(0.024, 0.030, 0.050, dark, 0, 0.004, -0.90);
      p(0.016, 0.028, 0.030, mid, 0, 0.030, -0.88);
      for (const sx of [-1, 1]) s(0.006, 0.032, 0.012, black, sx * 0.011, 0.058, -0.88);
      s(0.016, 0.005, 0.012, black, 0, 0.076, -0.88);       // hood brow
      s(0.006, 0.036, 0.008, black, 0, 0.058, -0.88);       // post, tip +0.076
      cyl(0.017, 0.020, dark, 0, 0.004, -0.955);            // hider base collar
      cyl(0.020, 0.060, black, 0, 0.004, -0.985);           // flash-hider tube
      cyl(0.008, 0.004, black, 0, 0.004, -1.013);           // dark bore face at the tip
      // Folding-leaf rear peep on the rail's rear end: base, protective ears,
      // aperture ring and a windage tab on the left of the base.
      s(0.036, 0.014, 0.050, black, 0, 0.070, -0.02);
      for (const sx of [-1, 1]) s(0.008, 0.028, 0.014, black, sx * 0.020, 0.086, -0.02);
      ring(0.016, 0.010, black, 0, 0.080, -0.023);
      s(0.008, 0.009, 0.015, mid, -0.024, 0.070, -0.02);
      // Belt can hanging off the left flank on its strap: lidded box with the
      // feed neck and brass link stub climbing into the cover's slot; tagged
      // through `m` so the reload pulls the whole unit away as one.
      m(0.012, 0.056, 0.064, dark, -0.046, -0.028, -0.24, true);
      m(0.064, 0.120, 0.140, can, -0.074, -0.090, -0.24);
      m(0.068, 0.020, 0.146, lid, -0.074, -0.022, -0.24, true);
      m(0.016, 0.070, 0.050, dark, -0.034, 0.016, -0.23, true);
      for (let i = 0; i < 5; i++) m(0.010, 0.012, 0.016, brass, -0.047, -0.010 + i * 0.015, -0.235);
      return 1.02;
    },
  // Beretta 92FS / M9: the open-slide icon — a matte-black alloy slide whose
  // top is cut away from mid-slide back to just ahead of the rear sight, so
  // the barrel sits in an open channel and the whole window doubles as the
  // ejection port. Solid deck up front carries the front blade; fine diagonal
  // cocking serrations rake the rear flanks across it. The frame runs a short
  // dust cover under the barrel into the squared-off trigger guard with its
  // long DA blade, takedown lever and small magazine-release button on the
  // left flank, wide ambidextrous safety wings on the tang and the little
  // hammer spur hooked behind it. The near-upright grip wears wraparound dark
  // panels pinned by two screws per side; the aluminum 15-rd mag hangs through
  // m with its floorplate proud at the heel. No slide-stop lever — the empty
  // mag holds the slide (nothing to model there).
  m9({ p, k, s, m, cyl, mid, dark, black }) {
    const steel = 0x2b2e33, inset = 0x16181b, glint = 0x3f434a;
    // Slide: top at .061, bottom .024, full width .047. The window (-.154..-.050)
    // is left open between two full-height side rails; everything slide-borne
    // rides through k so the recoil anim carries it whole.
    k(.047,.037,.078,steel,0,.0425,-.199,true);       // solid front deck to the muzzle ring
    k(.047,.037,.066,steel,0,.0425,-.017,true);       // rear deck carrying the rear sight
    for (const side of [-1, 1])                       // full-height rails across the window
      k(.013,.037,.124,steel,side*.017,.0425,-.098,true);
    // Channel interior: recessed dark floor below the deck tops, then the
    // barrel nested inside with its chamber step and locking-block boss — all
    // frame-held, so they stay put while the slide cycles around them.
    p(.020,.028,.124,0x212429,0,.044,-.098,true);
    cyl(.0088,.170,0x31353a,0,.043,-.146);
    cyl(.0105,.034,glint,0,.045,-.084);
    p(.018,.016,.028,0x2e3136,0,.033,-.075);
    k(.0045,.010,.022,glint,.0222,.054,-.052);        // extractor claw at the window's rear edge
    for (let i = 0; i < 9; i++) {                     // fine diagonal cocking serrations
      const z = .002 - i * .010;
      for (const side of [-1, 1])
        k(.0035,.028,.004,0x202327,side*.0221,.0425,z,true).rotation.x = -.5;
    }
    // Low three-dot irons at the house sight height: front blade on the solid
    // deck near the muzzle ring, twin rear ears framing the notch ahead of the
    // slide tail. Molded matte so grazing sun never flares them.
    s(.013,.007,.020,black,0,.0645,-.216,true);
    s(.006,.015,.010,black,0,.0725,-.216,true);
    s(.004,.004,.002,0xe8ebd5,0,.0760,-.2105);
    s(.030,.008,.024,black,0,.065,-.016,true);
    for (const side of [-1, 1]) {
      s(.009,.014,.020,black,side*.0125,.0735,-.016,true);
      s(.002,.004,.003,0xe8ebd5,side*.0125,.0765,-.0055);
    }
    // Frame: matte slab tucked under the slide with its dust cover running to
    // just short of the muzzle (the exposed barrel shows from below), then the
    // squared-front trigger guard — a vertical riser down to a deep bottom strap
    // that runs back into the grip. Long DA blade hangs in the loop.
    p(.043,.033,.200,steel,0,.008,-.088,true);
    p(.015,.040,.015,steel,0,-.018,-.148,true);
    p(.026,.009,.088,steel,0,-.042,-.104,true);
    p(.007,.042,.012,glint,0,-.018,-.100).rotation.x = -.15;
    // Left-flank controls: takedown lever with its pivot nub and the small
    // magazine-release button at the guard's rear-bottom, both only a sliver proud.
    p(.005,.010,.030,glint,-.0245,.014,-.114,true);
    const tk = cyl(.006,.006,dark,-.0245,.014,-.131);
    tk.rotation.y = Math.PI / 2;
    p(.006,.012,.010,inset,-.0245,.006,-.058,true);
    // Tang behind the slide tail: the wide ambidextrous safety wings stand on
    // its flanks and the little hammer spur hooks down over it at rest. All in
    // near-black steel — only a shade lighter than the frame so they read as
    // controls, not chrome.
    p(.041,.030,.056,steel,0,.008,.036,true);
    for (const side of [-1, 1])
      p(.009,.016,.026,0x34373c,side*.0225,.030,.034,true);
    p(.016,.014,.012,0x34373c,0,.026,.040,true).rotation.x = -.55;
    p(.013,.012,.012,0x34373c,0,.037,.048,true).rotation.x = -.95;
    // Near-upright grip with the wraparound panels: each side a dark matte slab
    // pinned by two screws sitting only a hair proud of it, the frame web
    // showing at the edges.
    const gc = Math.cos(-0.20), gs = Math.sin(-0.20);
    p(.036,.126,.060,steel,0,-.056,.004,true).rotation.x = -.20;
    for (const side of [-1, 1]) {
      p(.0035,.118,.056,0x1d1f22,side*.0195,-.056,.004,true).rotation.x = -.20;
      for (const dy of [.024,-.030]) {
        p(.003,.005,.005,0x2a2d31,side*.0208,-.056 + dy*gc + .006*gs,.004 + dy*gs - .006*gc,true)
          .rotation.x = -.20;
      }
    }
    // Aluminum mag inside the grip through m so a reload drops it whole: body
    // up into the feed area, floorplate lip proud at the heel.
    m(.030,.108,.044,mid,0,-.001,-.007).rotation.x = -.20;
    m(.035,.014,.046,dark,0,-.117,.012).rotation.x = -.20;
    return .24;
  },
  // FN F2000: one-piece charcoal polymer bullpup. The shell steps up from a
  // slim forend to the deep receiver/cheek section and ends in an angled heel
  // with a small rubber pad, so full ADS never parks a wall in screen center.
  // A full-length top rail rides on a spine bridge over the forend; the real
  // backup sights are a hooded adjustable front blade and a fold-down rear
  // aperture plate, both low enough to coexist with the optic housing. The
  // chamber sits at the rear, so spent cases leave through a forward port on
  // the right face, the charging handle folds flat along the left face, and
  // the P90-derived selector disc hangs under the trigger ahead of the STANAG
  // well that feeds from behind the grip.
  f2000({ shell, p, s, m, ring, cyl, dark, mid, black }) {
    const polymer = 0x2e3134, inset = 0x16181b, panel = 0x24272a;
    shell(polymer,[
      [-.575,.046,.056,-.016],   // forend nose: slim and low
      [-.520,.054,.066,-.010],
      [-.430,.058,.074,-.008],   // handguard rising to the receiver
      [-.345,.060,.076,-.006],
    ]);
    shell(polymer,[
      [-.350,.060,.076,-.004],   // forward receiver (bolt housing)
      [-.200,.064,.084,-.004],
      [-.020,.066,.090,-.006],   // deep section over the magwell + cheek swell
      [+.060,.064,.088,-.008],
      [+.105,.054,.078,-.012],   // shoulder tapering to the heel
      [+.122,.034,.054,-.018]]); // angled rear face
    p(.030,.046,.012,black,0,-.016,.124).rotation.x = .28; // rubber heel pad
    // Spine bridging the forend top up to the rail line forward of the receiver,
    // plus the molded step where the removable handguard meets the receiver.
    p(.034,.034,.20,polymer,0,.028,-.46);
    p(.062,.010,.016,inset,0,-.030,-.347);        // forend/receiver parting step
    for (const side of [-1, 1]) {                        // forend grooves + QD socket
      p(.005,.014,.150,inset,side*.0285,-.012,-.455);
      p(.005,.008,.150,panel,side*.0295,-.030,-.455);
      const qd = cyl(.012,.009,mid,side*.030,-.020,-.372);
      qd.rotation.y = Math.PI / 2;
    }
    // Right-face ejection-port cover with its thumb ridge: the chute runs above
    // the barrel and dumps cases forward, so nothing opens on the left or rear.
    p(.006,.036,.088,inset,.030,-.002,-.315);
    p(.004,.012,.022,mid,.0325,.004,-.332);
    // Receiver side panels, takedown pins and the stowed charging handle: a
    // slim folded rod lying in a shallow channel on the left face above the
    // handguard junction, with its release tab at the rear end.
    for (const side of [-1, 1]) {
      p(.004,.040,.150,inset,side*.0305,-.010,-.160);
      for (const z of [-.120,-.260]) {
        const pin = cyl(.005,.004,mid,side*.031,.006,z);
        pin.rotation.y = Math.PI / 2;
      }
    }
    p(.004,.016,.170,inset,-.031,.010,-.360);
    p(.010,.015,.140,0x484c50,-.034,.012,-.350);   // folded rod catches the light
    p(.016,.024,.020,0x484c50,-.036,.014,-.284);   // release tab at its rear end
    // Full-length flat-top rail over the spine and receiver, slot teeth across it.
    p(.042,.014,.64,dark,0,.049,-.27);
    for (let i = 0; i < 27; i++) p(.046,.006,.012,mid,0,.058,-.04-i*.020);
    // Fold-down backup irons: rear aperture ring between molded cheeks on a
    // hinge block at the rail's rear end over the cheek rest; hooded front blade
    // in leaning ears ahead. Irons go through `s` so an optic hides them.
    s(.034,.012,.036,black,0,.062,.030);
    for (const side of [-1, 1]) s(.007,.030,.010,black,side*.0205,.078,.030);
    ring(.017,.012,black,0,.080,.030);
    s(.028,.014,.034,black,0,.062,-.480);
    for (const side of [-1, 1]) s(.006,.032,.014,dark,side*.013,.079,-.480).rotation.z = side*-.12;
    s(.004,.026,.007,black,0,.069,-.480);
    // Controls under the receiver: grip raked back inside its guard bow, the
    // P90-style rotating selector disc below the trigger, and the oversized
    // mag-release buttons both sides of the well in front of the magazine.
    p(.034,.062,.050,polymer,0,-.082,-.062).rotation.x = -.16;
    p(.024,.036,.012,polymer,0,-.062,-.098);   // guard bow front riser
    p(.024,.008,.062,polymer,0,-.079,-.070);   // strap running back to the grip
    p(.006,.030,.010,mid,0,-.058,-.082);       // trigger blade in the loop
    const sel = cyl(.011,.014,mid,0,-.075,-.040);
    sel.rotation.z = Math.PI / 2;
    p(.006,.008,.006,dark,0,-.083,-.040);      // selector indicator nub
    for (const side of [-1, 1]) p(.012,.026,.012,mid,side*.029,-.052,-.028);
    // STANAG in the bullpup well behind the grip: polymer body with feed-rib
    // bands following the reload and a black floorplate lip underhanging it.
    m(.038,.126,.084,mid,0,-.098,.014).rotation.x = -.06;
    for (const side of [-1, 1]) for (const z of [-.020,.014,.048])
      m(.004,.096,.009,dark,side*.018,-.102,z);
    m(.042,.012,.090,black,0,-.166,.016).rotation.x = -.06;
    // Short barrel out of the forend to the upward-angled flash hider, gas
    // regulator wheel on the right and the bayonet lug stub under the joint.
    cyl(.013,.075,mid,0,-.008,-.600);
    p(.012,.016,.020,mid,.024,-.014,-.560);
    cyl(.017,.048,dark,0,-.008,-.658);
    p(.007,.010,.034,black,0,.004,-.652).rotation.x = -.7;  // angled top cut
    for (const side of [-1, 1]) p(.008,.006,.034,black,side*.016,-.008,-.656);
    p(.010,.012,.022,black,0,-.028,-.632);
    return .70;
  },
  // Crossbow: a modern compound hunting bow from the shooter's view — polymer
  // receiver and stock over aluminum scope rails flanking a central flight
  // groove, an aluminum riser at the front carrying two split limbs swept back
  // to eccentric cam wheels, the string drawn to its latch over the bolt nock,
  // a molded foregrip under the fore-end, raked pistol grip with guard and
  // thumb safety. The bolt (a) and bowstring (str) go into their own groups so
  // the reload animation can slide them. Rest pose = string cocked at the latch,
  // bolt seated nock-back on the groove. Optics seat on the rail tops via
  // VM_OPTIC.crossbow; the irons ride s and hide under any optic.
  crossbow({ p, s, ring, a, str, cyl, dark, mid, black }) {
    const limb = 0x33363b, alu = 0x666c74, steel = 0x9aa0a8;
    const shaftC = 0x2e3134, vane = 0xd7d7cf, serv = 0x1e2023;
    // Receiver body with the belly for the foregrip, then the scope deck: two
    // machined aluminum side rails (tops at .052, where VM_OPTIC seats optics)
    // framing a recessed central flight groove the bolt rides in.
    p(0.050, 0.058, 0.56, dark, 0, -0.002, -0.24);     // receiver slab
    p(0.046, 0.016, 0.50, dark, 0, -0.034, -0.24);     // belly under the fore-end
    for (const side of [-1, 1])                        // aluminum scope rails
      p(0.011, 0.012, 0.58, alu, side * 0.023, 0.046, -0.23);
    p(0.034, 0.010, 0.58, mid, 0, 0.036, -0.23);       // machined deck plate between rails
    p(0.020, 0.004, 0.56, black, 0, 0.037, -0.23);     // recessed flight groove floor
    // Riser at the front with limb pockets; split limbs sweep back and out to
    // cam wheels at their tips (disc on a side axis + hub), the bow's tell.
    p(0.054, 0.064, 0.08, alu, 0, 0.006, -0.53);       // riser block
    for (const side of [-1, 1]) {
      p(0.026, 0.048, 0.056, dark, side * 0.034, -0.006, -0.53); // limb pocket
      const arm = p(0.045, 0.016, 0.26, limb, side * 0.15, 0.004, -0.48);
      arm.rotation.y = side * 1.17;                    // flat blade swept back and out
      const cam = cyl(0.028, 0.016, black, side * 0.26, 0.006, -0.42);
      cyl(0.008, 0.028, mid, side * 0.26, 0.006, -0.42); // hub through the wheel
    }
    // Latch claw and roller on the deck behind the drawn string: what catches
    // the loop after the shot and lets it go on the draw.
    p(0.022, 0.018, 0.034, alu, 0, 0.044, -0.125);
    cyl(0.008, 0.026, mid, 0, 0.040, -0.128).rotation.z = Math.PI / 2;
    // Trigger group under the receiver rear: housing, guard bow with blade,
    // thumb safety on the left flank above it.
    p(0.042, 0.052, 0.10, dark, 0, -0.040, -0.010);    // trigger housing
    p(0.016, 0.030, 0.012, dark, 0, -0.078, -0.052);   // guard bow front riser
    p(0.016, 0.008, 0.058, dark, 0, -0.090, -0.048);   // guard bottom strap
    p(0.006, 0.030, 0.010, mid, 0, -0.072, -0.050);    // trigger blade in the loop
    p(0.008, 0.014, 0.026, mid, -0.026, -0.030, -0.030); // thumb safety lever
    // Raked polymer grip with heel flare, then the shoulder stock: wrist,
    // cheek step, butt column with side ribs and a rubber buttpad.
    const grip = p(0.036, 0.098, 0.052, dark, 0, -0.078, 0.030);
    grip.rotation.x = -0.26;
    p(0.040, 0.026, 0.050, dark, 0, -0.124, 0.040);    // heel flare at the bottom
    p(0.042, 0.050, 0.07, dark, 0, -0.020, 0.075);     // stock wrist
    p(0.042, 0.014, 0.06, mid, 0, 0.014, 0.110);       // cheek step on the comb
    p(0.048, 0.064, 0.06, dark, 0, -0.030, 0.125);     // butt column, top below the sight line
    for (const side of [-1, 1])                        // molding ribs on the column
      p(0.004, 0.050, 0.010, black, side * 0.024, -0.030, 0.125);
    p(0.050, 0.070, 0.016, black, 0, -0.030, 0.162).rotation.x = -0.06; // buttpad
    // Molded foregrip slung under the fore-end for the support hand.
    p(0.040, 0.046, 0.17, dark, 0, -0.058, -0.37);
    // Backup irons at house height: hooded-style rear aperture raised so the
    // eye line runs through the middle of the hole, blade front sight with a
    // white dot on its back face. All on s so any optic hides them.
    s(0.026, 0.020, 0.030, dark, 0, 0.050, -0.045);    // rear sight base
    for (const side of [-1, 1])                        // protective ears
      s(0.006, 0.030, 0.012, dark, side * 0.015, 0.073, -0.045);
    ring(0.014, 0.010, black, 0, 0.0745, -0.045);      // peep aperture at the eye line
    s(0.020, 0.014, 0.028, dark, 0, 0.048, -0.475);    // front sight base
    s(0.005, 0.030, 0.008, mid, 0, 0.066, -0.475);     // blade; tip at .081 below the eye line
    s(0.0035, 0.004, 0.002, 0xe8ebd5, 0, 0.077, -0.470); // white aiming dot on the blade back
    // String drawn back to the latch, spanning cam to cam over the bolt nock.
    str(0.53, 0.004, 0.004, serv, 0, 0.046, -0.155);
    // Loaded bolt: charcoal shaft in the groove, nock at the string, three
    // light vanes behind it, steel collar and broadhead blades proud of the
    // riser face at the point.
    a(0.012, 0.012, 0.42, shaftC, 0, 0.034, -0.35);    // bolt shaft
    a(0.016, 0.016, 0.020, black, 0, 0.034, -0.158);   // nock block at the string
    a(0.004, 0.030, 0.05, vane, 0, 0.050, -0.205);     // top vane
    for (const side of [-1, 1])                        // horizontal side vanes
      a(0.030, 0.004, 0.05, vane, 0, 0.034, -0.205);
    a(0.018, 0.018, 0.030, steel, 0, 0.034, -0.565);   // broadhead collar
    p(0.006, 0.044, 0.040, steel, 0, 0.052, -0.600);   // top cutting blade
    for (const side of [-1, 1]) {                      // swept side blades
      const bl = p(0.040, 0.006, 0.040, steel, side * 0.010, 0.034, -0.600);
      bl.rotation.y = side * 1.05;
    }
    a(0.008, 0.008, 0.024, steel, 0, 0.034, -0.628);   // point stub past the blades
    return 0.70;
  },
  m4a1({ p, s, m, shell, ring, cyl, dark, mid, black }) {
    // Upper and lower receiver split at the takedown pin line. The upper
    // carries the rail, ejection port door and forward assist; the lower the
    // magwell, trigger guard, selector and magazine release.
    p(.05,.042,.284,dark,0,.028,-.142);          // upper receiver slab
    p(.051,.052,.284,dark,0,-.017,-.142);        // lower receiver
    p(.053,.004,.28,mid,0,.006,-.142);           // seam line between the two
    p(.054,.036,.107,mid,0,-.044,-.18);          // magazine well
    p(.059,.008,.112,dark,0,-.062,-.18);         // magwell flare at the floorplate line
    p(.004,.026,.075,black,.049,.026,-.100);     // ejection port door (right face)
    const fa = cyl(.010,.024,mid,.052,.028,-.058); fa.rotation.set(0,0,Math.PI/2); // forward assist knob across the right face
    p(.016,.010,.012,mid,0,.032,.004);           // charging handle latch at the rear face
    p(.006,.018,.030,mid,-.052,.008,-.092);      // safety selector lever (left face)
    const mr = cyl(.008,.016,mid,-.028,-.030,-.148); mr.rotation.set(0,0,Math.PI/2); // mag release button (left of the magwell)
    // Full-length flat-top rail, rear face to the handguard joint: the real
    // upper carries rail its whole length, not a stub over mid-receiver.
    p(.045,.012,.44,black,0,.047,-.216);
    for(let i=0;i<20;i++) p(.048,.006,.012,mid,0,.056,-.030-i*.02);
    for (const z of [-.025,-.106,-.247])         // takedown/pivot pins across both faces
      cyl(.006,.108,mid,0,-.014,z).rotation.z=Math.PI/2;
    // Classic M4 round aluminum handguard: one smooth shell from the delta ring
    // to just under the front sight base, no protruding hardware.
    cyl(.016,.17,black,0,.005,-.362);                 // barrel shroud joining upper receiver to the delta ring
    shell(black,[[-.676,.052,.054,.001],[-.664,.064,.066,0],
      [-.520,.066,.068,0],[-.438,.060,.062,0]]);
    cyl(.041,.026,mid,0,0,-.436);                    // delta ring clamping the handguard to the barrel nut
    cyl(.012,.154,mid,0,.005,-.743);                 // exposed barrel ahead of the handguard
    // A2 birdcage flash hider: dark body with three black axial slot lines at
    // the muzzle face reading as the characteristic cut slots, flush crown.
    cyl(.0185,.050,dark,0,.005,-.795);
    p(.006,.008,.036,black,0,.020,-.790);            // slot at the top of the cage
    for(const side of [-1,1])                        // slots on both flanks
      p(.008,.006,.036,black,.0165*side,.005,-.790);
    // Magazine ribs follow the removable magazine throughout reloads.
    m(.038,.139,.085,mid,0,-.105,-.18);         // aluminum STANAG body in the magwell
    m(.042,.011,.092,black,0,-.173,-.18);       // black floorplate with the overhang lip
    m(.018,.018,.014,dark,0,-.166,-.133);       // rear latch nub the magazine release catches
    for(const side of [-1,1]) for(const z of [-.204,-.18,-.156])   // side ribs follow the reload
      m(.004,.098,.009,dark,side*.019,-.115,z);
    cyl(.018,.152,mid,0,.013,.057);                   // buffer tube into the stock
    p(.062,.016,.034,mid,0,.013,.009);                // castle nut endplate at the receiver face
    // Mil-spec 6-position collapsible stock: angular polymer housing over the
    // tube with a squared-off butt column and thin rubber buttpad. The flat
    // top sits near the rail line and the body stays narrow enough that full
    // ADS clears the screen center instead of swallowing it.
    p(.058,.070,.104,dark,0,-.002,.066);              // housing over the tube
    p(.052,.026,.090,dark,0,.042,.078);               // cheekpiece step on the housing top
    p(.050,.030,.052,dark,0,-.045,.052);              // sling shelf under the front housing
    p(.054,.096,.060,dark,0,-.018,.144);              // butt column, taller than the housing
    p(.048,.090,.014,black,0,-.016,.178);             // rubber buttpad on the rear face
    p(.008,.026,.016,mid,-.033,.010,.070);            // position-release lever (left of the tube)
    p(.033,.107,.045,black,0,-.082,-.042,true).rotation.x=-.24;
    p(.012,.009,.081,black,0,-.075,-.099);
    p(.006,.026,.010,mid,0,-.058,-.085);         // trigger blade inside the guard loop
    // Fold-down backup irons for the bare flat-top: a hinge block at the
    // rail's rear end carrying an open aperture — side cheeks and a lower stem
    // frame the peep ring so nothing blocks the view through it, which is what
    // makes the picture usable. The A2 front post sits in its protective ears
    // ahead, tip level with the aperture.
    s(.034,.012,.034,black,0,.058,-.044);   // hinge base seated on the rail
    s(.016,.009,.010,black,0,.0625,-.044); // stem rising from the hinge to the ring
    for(const side of [-1,1])               // protective cheeks flanking the aperture
      s(.007,.030,.010,black,.0205*side,.078,-.044);
    ring(.017,.012,black,0,.080,-.044);     // round peep aperture at the eye line
    for(const side of [-1,1])               // A2 protective ears leaning inward
      s(.006,.052,.014,dark,.014*side,.058,-.668).rotation.z=side*.13;
    s(.036,.025,.026,dark,0,.039,-.668);    // A2 front sight base
    s(.044,.018,.030,dark,0,.027,-.664);    // tapered wrap onto the barrel
    s(.014,.015,.026,black,0,.014,-.660);   // bayonet lug stub under the base
    s(.004,.032,.007,black,0,.066,-.668);   // A2 post; tip at .082 = eye line
    return 0.82;
  },
  // Original fixed-stock Type 3 AK-47: milled receiver, reddish shellacked
  // furniture, ribbed rock-and-lock steel magazine, right-side carrier handle,
  // 800 m tangent rear leaf, and the threaded front post between protective
  // ears. The sight geometry itself produces the ADS picture: an open rear
  // notch framing the centered front post, never a generic aperture ring.
  ak47({ p, s, o, m, k, dark, mid, black, weapon }) {
    const blued = 0x24272a, bluedHi = 0x34383b;
    const shellac = 0x7d351f, shellacDark = 0x562416;

    // Milled Type 3 receiver and smooth top cover. The milled sides are plain
    // steel with only the selector and crosspin bosses — no lightening cuts,
    // which belong to stamped AKM receivers this rifle is not.
    p(0.062, 0.09, 0.46, blued, 0, 0, -0.22);          // milled receiver
    p(0.054, 0.038, 0.36, bluedHi, 0, 0.052, -0.19);   // smooth top cover
    p(0.006, 0.030, 0.072, black, 0.030, 0.004, -0.30); // ejection port door, right side

    // Reddish Soviet shellac furniture: fixed stock, separate pistol grip,
    // lower handguard and the smaller upper gas-tube handguard.
    // Fixed stock shaped like the real thing: a slim wrist at the receiver,
    // a swell into the comb and the angled steel buttplate. The assembly ends
    // by z +0.25 so it never crosses the camera near plane at full ADS, and
    // its profile sinks below the bore line toward the heel — where a real
    // Type 3 stock sits against the cheek — keeping the sight picture clear
    // instead of parking a wood wall in screen center.
    p(0.042, 0.066, 0.13, shellac, 0, -0.020, 0.05);   // wrist neck
    p(0.048, 0.068, 0.13, shellac, 0, -0.023, 0.105);  // mid swell
    p(0.052, 0.072, 0.12, shellac, 0, -0.028, 0.18);   // butt flare, heel drops
    p(0.052, 0.072, 0.02, blued, 0, -0.042, 0.236).rotation.x = -0.12; // steel buttplate
    const grip = p(0.042, 0.105, 0.055, shellacDark, 0, -0.082, -0.035);
    grip.rotation.x = -0.18;
    p(0.068, 0.07, 0.27, shellac, 0, -0.015, -0.52);   // lower handguard
    p(0.046, 0.030, 0.25, shellacDark, 0, 0.017, -0.51); // upper handguard hugging the gas tube

    // Long-stroke gas system, barrel, gas block and original straight muzzle
    // thread protector (no AKM slant brake on a Type 3).
    p(0.027, 0.027, 0.4, bluedHi, 0, 0.018, -0.68);    // gas tube
    p(0.022, 0.022, 0.44, mid, 0, -0.005, -0.77);     // barrel
    p(0.055, 0.075, 0.055, blued, 0, 0.018, -0.69);   // gas block
    p(0.03, 0.03, 0.09, blued, 0, -0.005, -1.025);    // thread protector
    p(0.009, 0.009, 0.64, bluedHi, 0, -0.038, -0.7);  // cleaning rod

    // Strongly curved ribbed stamped-steel 30-round magazine. The sections walk
    // a forward-bowing arc — each leans further forward than the last and its
    // centre steps along that lean — with a black rib band at every joint, so
    // the banana ends with its floorplate angled toward the muzzle like the
    // real thing. A slightly wider steel lip caps the bottom. Extended Mags
    // keeps the agreed 45-round game capacity and continues the arc with a
    // fourth visible lower section.
    const ext = !!(weapon.attachments && weapon.attachments.includes('extmags'));
    let my = -0.076, mz = -0.178;                 // first section at the well mouth
    let tilt = 0;
    for (let i = 0; i < (ext ? 4 : 3); i++) {
      tilt = 0.08 + i * 0.15;                     // each section leans further forward
      const h = 0.07, d = 0.092 - i * 0.004;      // slight taper down the arc
      m(0.05, h, d, blued, 0, my, mz).rotation.x = tilt;
      if (i > 0) m(0.055, 0.010, d - 0.004, black, 0,
        my + 0.024 * Math.cos(tilt), mz + 0.024 * Math.sin(tilt)).rotation.x = tilt; // rib at the joint
      my -= (h - 0.014) * Math.cos(tilt);         // step the centre along the lean
      mz -= (h - 0.014) * Math.sin(tilt);
    }
    m(0.056, 0.013, 0.092 - ((ext ? 4 : 3) - 1) * 0.004 + 0.006, blued, 0,
      my, mz).rotation.x = tilt;                  // floorplate lip under the last section

    // Real controls: the big left-side safety paddle every AK shooter knows,
    // the paddle mag release beside the magazine, and a trigger inside its
    // guard bow. The right side carries only the reciprocating charging
    // handle, which works as a group during an empty reload only.
    p(0.014, 0.028, 0.016, bluedHi, -0.035, -0.010, -0.118); // selector pivot boss
    p(0.006, 0.017, 0.072, bluedHi, -0.040, -0.028, -0.084).rotation.x = 0.25; // safety lever
    p(0.008, 0.030, 0.011, bluedHi, -0.041, -0.043, -0.056); // thumb paddle at its end
    p(0.009, 0.026, 0.028, bluedHi, -0.034, -0.040, -0.150); // mag release paddle
    p(0.013, 0.036, 0.013, bluedHi, 0, -0.060, -0.088);      // trigger blade
    p(0.027, 0.030, 0.009, blued, 0, -0.066, -0.115);        // guard front riser
    p(0.027, 0.008, 0.060, blued, 0, -0.082, -0.085);        // guard bottom bar
    k(0.048, 0.013, 0.017, bluedHi, 0.047, 0.045, -0.12); // carrier/handle arm
    k(0.016, 0.019, 0.023, black, 0.074, 0.048, -0.12);   // charging knob, angled up a touch

    // Type 3 tangent rear sight: forward-mounted leaf, sliding range collar,
    // shallow open notch, battle setting plus eight visible scale ticks.
    s(0.054, 0.012, 0.19, blued, 0, 0.057, -0.365);     // tangent leaf
    s(0.066, 0.022, 0.035, black, 0, 0.064, -0.415);    // range slider
    s(0.018, 0.034, 0.018, black, -0.018, 0.079, -0.275); // rear notch left
    s(0.018, 0.034, 0.018, black, 0.018, 0.079, -0.275);  // rear notch right
    for (let i = 0; i < 8; i++) {
      const z = -0.315 - i * 0.018;
      s(0.012, 0.006, 0.006, bluedHi, i % 2 ? 0.018 : -0.018, 0.066, z);
    }

    // Threaded front post in its windage drum. The two tall ears and their
    // inward-curving caps remain distinct, so the post is never mistaken for
    // a full circular hood in the sight picture.
    s(0.066, 0.026, 0.034, blued, 0, 0.043, -0.885);    // windage drum/base
    s(0.012, 0.066, 0.012, black, 0, 0.071, -0.885);    // threaded post, tip at the ear tops
    const earL = s(0.012, 0.07, 0.018, blued, -0.03, 0.066, -0.885);
    const earR = s(0.012, 0.07, 0.018, blued, 0.03, 0.066, -0.885);
    const capL = s(0.024, 0.012, 0.018, blued, -0.022, 0.098, -0.885);
    const capR = s(0.024, 0.012, 0.018, blued, 0.022, 0.098, -0.885);
    capL.rotation.z = -0.32;
    capR.rotation.z = 0.32;

    // A narrow receiver-cover spine is hidden with the irons whenever the
    // removable optic bridge mounts. It is part of the bare Type 3 silhouette.
    o(0.018, 0.012, 0.3, bluedHi, 0, 0.074, -0.19);
    return 1.07;
  },
  scar({ p, s, m, ring, cyl, dark, mid, black }) {
    // FN SCAR-H / MK 17 MOD 0: matte FDE aluminum-and-polymer body, black
    // controls and furniture. The full-length flat-top rail runs unbroken from
    // the receiver rear over the handguard to the muzzle end; the skeleton
    // side-folding stock and the flip-up sights are what make the silhouette.
    const tan = 0x8e8264, tanDk = 0x6b6149;
    // Upper and lower receiver split at the takedown line, seam between.
    p(0.052, 0.050, 0.30, tan, 0, 0.027, -0.14);     // upper receiver slab
    p(0.050, 0.046, 0.30, tan, 0, -0.019, -0.14);    // lower receiver
    p(0.053, 0.004, 0.29, tanDk, 0, 0.001, -0.14);   // takedown seam line
    p(0.004, 0.028, 0.068, tanDk, 0.028, 0.020, -0.095); // ejection port door (right face)
    p(0.010, 0.013, 0.026, black, -0.029, 0.033, -0.040); // charging handle knob, left rear
    p(0.004, 0.008, 0.095, tanDk, -0.027, 0.031, -0.095); // its rod channel
    for (const side of [-1, 1])                       // ambidextrous fire selector
      p(0.008, 0.013, 0.034, black, side * 0.027, -0.008, -0.062);
    p(0.009, 0.018, 0.022, black, -0.029, -0.030, -0.115); // mag release button (left)
    p(0.007, 0.012, 0.016, black, -0.028, -0.002, -0.140); // bolt catch paddle above it
    // Full-length picatinny top: tan slab with dark cross-slot lines.
    p(0.046, 0.010, 0.59, tan, 0, 0.057, -0.28);
    for (let i = 0; i < 26; i++) p(0.047, 0.004, 0.009, tanDk, 0, 0.063, -0.020 - i * 0.021);
    // Boxy handguard under the rail, forward of the receiver seam.
    p(0.050, 0.046, 0.31, tan, 0, -0.004, -0.44);
    for (const side of [-1, 1])                       // longitudinal relief grooves
      p(0.003, 0.007, 0.26, tanDk, side * 0.0255, -0.014, -0.44);
    p(0.038, 0.034, 0.045, black, 0, 0.004, -0.615);  // gas block collar at the muzzle end
    // Heavier 7.62 barrel and A4-style birdcage flash hider.
    cyl(0.0135, 0.15, mid, 0, 0.008, -0.69);
    cyl(0.019, 0.055, dark, 0, 0.008, -0.795);
    p(0.006, 0.008, 0.040, black, 0, 0.023, -0.790);
    for (const side of [-1, 1]) p(0.008, 0.006, 0.040, black, 0.017 * side, 0.008, -0.790);
    // Straight steel 20-round STANAG-pattern box mag with floorplate lip.
    m(0.038, 0.135, 0.082, black, 0, -0.103, -0.145);
    m(0.042, 0.011, 0.090, dark, 0, -0.176, -0.145);
    m(0.016, 0.016, 0.012, mid, 0, -0.166, -0.108);   // rear latch nub
    for (const side of [-1, 1]) for (const z of [-0.166, -0.145, -0.124])
      m(0.004, 0.096, 0.008, dark, side * 0.019, -0.110, z); // feed-rib lines
    p(0.036, 0.092, 0.050, tan, 0, -0.075, -0.020).rotation.x = -0.26; // raked grip
    p(0.040, 0.018, 0.052, tan, 0, -0.034, -0.008);   // beavertail flare at the top
    p(0.034, 0.010, 0.078, tanDk, 0, -0.052, -0.068); // trigger guard bottom strap
    p(0.006, 0.020, 0.010, black, 0, -0.040, -0.096); // trigger blade
    // Skeleton side-folding stock: hinge housing with latch button, upper arm
    // to the butt column, lower strut leaving two openings between them.
    p(0.046, 0.044, 0.058, tan, 0, 0.010, 0.032);     // hinge housing on the receiver rear
    p(0.016, 0.009, 0.022, black, 0, 0.036, 0.030);   // stock release button on top
    p(0.038, 0.024, 0.150, tan, 0, 0.018, 0.125);     // upper arm back to the butt
    p(0.046, 0.078, 0.042, tan, 0, -0.006, 0.215);    // butt column
    p(0.042, 0.072, 0.013, black, 0, -0.006, 0.240);  // rubber buttpad
    const strut = p(0.030, 0.018, 0.150, tan, 0, -0.024, 0.125);
    strut.rotation.x = 0.10;                          // lower member rising toward the hinge
    p(0.040, 0.016, 0.070, tan, 0, 0.038, 0.095);     // cheek piece step on the arm top
    p(0.012, 0.016, 0.030, black, -0.030, -0.012, 0.030); // stock catch lever at the hinge
    // Flip-up irons seated on the rail: rear aperture peep with protective
    // cheeks at the rail's end, hooded front blade just behind the gas block.
    s(0.032, 0.013, 0.032, black, 0, 0.064, -0.018);  // rear hinge base on the rail
    s(0.016, 0.010, 0.010, black, 0, 0.070, -0.018);  // stem rising to the ring
    for (const side of [-1, 1])                       // cheeks framing the aperture
      s(0.006, 0.028, 0.010, black, side * 0.0205, 0.086, -0.018);
    ring(0.017, 0.012, black, 0, 0.086, -0.018);      // peep aperture at the eye line
    s(0.028, 0.013, 0.034, black, 0, 0.066, -0.585);  // front sight base on the rail
    for (const side of [-1, 1])                       // slim protective ears leaning inward
      s(0.005, 0.032, 0.012, black, side * 0.011, 0.084, -0.585).rotation.z = side * 0.10;
    s(0.004, 0.028, 0.007, dark, 0, 0.070, -0.585);   // hooded blade; tip meets the aperture
    return 0.86;
  },
  // Remington ACR (military carbine): billet aluminium upper under a
  // continuous slotted top rail, the five-sided alloy RAS forend with its own
  // slotted side and bottom rails, polymer lower with every control
  // ambidextrous, Magpul PMag, six-position telescoping stock, MBUS flip-ups.
  acr({ p, s, m, ring, cyl, dark, mid, black }) {
    const alu = 0x2f3237, aluDk = 0x24272b, poly = 0x232529, hi = 0x3a3e44;
    // Upper receiver and the takedown seam into the polymer lower.
    p(0.056, 0.078, 0.28, alu, 0, 0.017, -0.16);
    p(0.0575, 0.004, 0.27, aluDk, 0, -0.020, -0.155);
    p(0.052, 0.052, 0.24, poly, 0, -0.031, -0.14, true);
    // The defining silhouette: one full-length picatinny top, slatted, running
    // from the receiver rear over the forend to its nose.
    p(0.046, 0.012, 0.60, alu, 0, 0.047, -0.30);
    for (let i = 0; i < 29; i++) p(0.048, 0.006, 0.012, aluDk, 0, 0.056, -0.010 - i * 0.020);
    for (const z of [-0.045, -0.130, -0.265])       // takedown/pivot pins across both faces
      cyl(0.0055, 0.062, mid, 0, -0.014, z).rotation.set(0, 0, Math.PI / 2);
    // Wide ejection port on the right with its case-deflector ridge ahead, and
    // the non-reciprocating charging handle: a small SCAR-size knob on the left
    // riding symmetric cut channels on both faces.
    p(0.004, 0.030, 0.090, aluDk, 0.029, 0.020, -0.150);
    p(0.010, 0.040, 0.016, alu, 0.027, 0.020, -0.098);
    p(0.013, 0.017, 0.030, black, -0.030, 0.036, -0.052);
    for (const side of [-1, 1])
      p(0.004, 0.008, 0.110, aluDk, side * 0.0285, 0.036, -0.100);
    // Lower controls: ambidextrous fire selector over the grip, guarded mag
    // release button, and the XM8-style hold-open double levers on the guard bow.
    p(0.010, 0.024, 0.048, hi, -0.027, -0.012, -0.050).rotation.x = 0.18;
    p(0.008, 0.020, 0.030, hi, 0.027, -0.012, -0.050);
    const mr = cyl(0.010, 0.014, mid, -0.027, -0.038, -0.140); mr.rotation.set(0, 0, Math.PI / 2);
    p(0.005, 0.006, 0.036, poly, -0.028, -0.038, -0.140);     // fence bar over the button
    for (const side of [-1, 1]) p(0.007, 0.018, 0.010, hi, side * 0.009, -0.052, -0.112);
    // Trigger and its polymer bow.
    p(0.034, 0.010, 0.080, poly, 0, -0.084, -0.072, true);
    p(0.030, 0.034, 0.010, poly, 0, -0.064, -0.106, true);
    p(0.006, 0.028, 0.010, mid, 0, -0.060, -0.086);
    // Magwell flare and the Magpul PMag: straight polymer body with side witness
    // lines, angled floorplate and the rear latch the release catches.
    p(0.058, 0.008, 0.100, poly, 0, -0.060, -0.170, true);
    m(0.041, 0.132, 0.084, 0x202226, 0, -0.110, -0.170);
    for (const side of [-1, 1]) for (const z of [-0.190, -0.166, -0.142])
      m(0.004, 0.100, 0.008, 0x191b1e, side * 0.021, -0.112, z);
    m(0.045, 0.012, 0.090, black, 0, -0.180, -0.170);
    m(0.016, 0.018, 0.012, mid, 0, -0.140, -0.126);
    // Raked magpul grip with its watertight storage-cap pad on the backstrap.
    p(0.036, 0.098, 0.054, poly, 0, -0.076, -0.028, true).rotation.x = -0.26;
    p(0.040, 0.016, 0.050, poly, 0, -0.034, -0.014, true);
    p(0.030, 0.052, 0.006, hi, 0, -0.082, 0.006);
    // Five-sided alloy RAS forend: narrow slab under the rail with slotted side
    // rails and a bottom rail strip the foregrip hangs from.
    p(0.046, 0.068, 0.30, 0x33373c, 0, -0.002, -0.45);
    p(0.032, 0.008, 0.29, aluDk, 0, -0.040, -0.45);
    for (const side of [-1, 1]) {
      p(0.007, 0.034, 0.29, hi, side * 0.0255, -0.006, -0.45);
      for (let i = 0; i < 13; i++)
        p(0.008, 0.036, 0.006, 0x1d1f22, side * 0.0255, -0.006, -0.318 - i * 0.0215);
    }
    // Gas block with its two-position adjuster nub at the forend nose, free-
    // floated barrel ahead, then the birdcage flash hider at the muzzle.
    p(0.040, 0.032, 0.050, aluDk, 0, 0.022, -0.575);
    p(0.012, 0.016, 0.020, mid, 0.023, 0.024, -0.570);
    cyl(0.012, 0.16, mid, 0, 0.006, -0.68);
    cyl(0.0185, 0.050, aluDk, 0, 0.006, -0.785);
    p(0.006, 0.008, 0.036, black, 0, 0.022, -0.780);
    for (const side of [-1, 1]) p(0.008, 0.006, 0.036, black, side * 0.0165, 0.006, -0.780);
    // Six-position telescoping stock: castle nut endplate, buffer tube, polymer
    // housing with cheek step and butt column, rubber pad, length-of-pull lever.
    p(0.058, 0.016, 0.032, alu, 0, 0.012, 0.004);
    cyl(0.020, 0.150, mid, 0, 0.012, 0.080);
    p(0.054, 0.070, 0.104, poly, 0, -0.006, 0.096, true);
    p(0.048, 0.026, 0.086, poly, 0, 0.036, 0.104, true);
    p(0.050, 0.092, 0.050, poly, 0, -0.016, 0.176, true);
    p(0.044, 0.088, 0.014, black, 0, -0.014, 0.208, true);
    p(0.016, 0.022, 0.044, hi, 0, -0.044, 0.150);
    // MBUS flip-ups folded flat on the rail: rear aperture ring between its
    // protective cheeks at the eye line, hooded front blade in leaning ears at
    // the gas-block joint. Irons go through `s` so an optic hides them.
    s(0.034, 0.012, 0.034, black, 0, 0.065, -0.020, true);
    s(0.016, 0.010, 0.010, black, 0, 0.073, -0.020, true);
    for (const side of [-1, 1]) s(0.007, 0.032, 0.012, black, side * 0.0205, 0.086, -0.020, true);
    ring(0.017, 0.012, black, 0, 0.082, -0.020);
    s(0.030, 0.013, 0.036, black, 0, 0.0655, -0.585, true);
    for (const side of [-1, 1]) s(0.006, 0.034, 0.014, aluDk, side * 0.012, 0.084, -0.585).rotation.z = side * 0.12;
    s(0.004, 0.030, 0.007, black, 0, 0.068, -0.585);
    // Standoff tying the shared laser emitter box to the right side rail.
    p(0.012, 0.034, 0.060, poly, 0.031, -0.036, -0.45, true);
    return 0.81;
  },
  // TAR-21: one-piece molded polymer bullpup. The shell steps up from the
  // slim muzzle nose to the tall receiver so the flat top carries the rail
  // the whole length; the folded blade/aperture BUIS sit at its ends. Left
  // of the nose, the big non-reciprocating charging lever juts up at 10
  // o'clock; behind the magwell sits the ambi bolt paddle and below it the
  // release hook, with the safety levers above the trigger. Short exposed
  // barrel out to a birdcage flash hider; STANAG mag right behind the grip.
  tar21({ p, s, m, shell, ring, cyl, dark, mid, black }) {
    shell(dark,[
      [-.565,.036,.048,-.014],   // muzzle end: slim and low
      [-.520,.048,.062,-.008],   // gas-boss step
      [-.440,.054,.074,-.004],   // handguard rising to the receiver
      [-.360,.058,.084,.000],    // forward receiver (bolt housing)
      [-.150,.060,.086,.002],    // deep section over the magwell
      [+.040,.058,.084,.000],    // buttstock front
      [+.105,.050,.076,-.004],   // shoulder tapering to the heel
      [+.138,.032,.052,-.012]]); // angled rear face
    p(.030,.044,.010,black,0,-.012,.136).rotation.x = .25; // rubber heel pad on the rear face
    // Sight spine bridging the low handguard up to the rail line forward of
    // the receiver, with its sling stud loop under the nose.
    p(.034,.030,.190,dark,0,.038,-.462);
    p(.014,.018,.026,black,0,-.046,-.495);
    // Full-length flat-top rail with slot teeth across the receiver and butt.
    p(.040,.012,.47,dark,0,.052,-.130);
    for (let i = 0; i < 24; i++) p(.044,.006,.012,mid,0,.061,-.02-i*.019);
    // Folded BUIS: rear aperture ring between its protective cheeks on the
    // butt, hooded front blade in leaning ears on the spine. Irons go through
    // `s` so an optic hides them.
    s(.032,.012,.036,black,0,.049,.050,true);
    for (const side of [-1, 1]) s(.007,.032,.012,black,side*.020,.072,.050,true);
    ring(.017,.012,black,0,.078,.050);
    s(.028,.014,.034,black,0,.060,-.500,true);
    for (const side of [-1, 1]) s(.006,.032,.014,dark,side*.012,.079,-.500).rotation.z = side*-.12;
    s(.004,.030,.007,black,0,.070,-.500);
    // Charging lever: stubby root block on the left face at 10 o'clock with
    // the angled arm and cylindrical knob out at its end. Non-reciprocating,
    // so it never slides on its own.
    p(.018,.040,.052,dark,-.032,.014,-.460);
    p(.014,.075,.024,mid,-.056,.052,-.460).rotation.z = .9;
    p(.020,.028,.030,mid,-.085,.075,-.460);
    // Ambidextrous bolt-release paddle across the rear of the magwell, then
    // the safety levers on both faces above the trigger guard line.
    p(.050,.010,.030,mid,0,-.026,.095);
    for (const side of [-1, 1]) p(.014,.010,.036,mid,side*.033,-.014,-.200);
    // Mag-release hook hanging below the well behind the magazine.
    p(.026,.014,.048,black,0,-.050,.035);
    // Right-face ejection-port cover panel just ahead of the magwell.
    p(.005,.034,.080,dark,.0295,-.006,-.080);
    // Grip raked back under the receiver, with the cutlass-style guard bow.
    p(.032,.056,.048,dark,0,-.062,-.235).rotation.x = -.15;
    p(.044,.010,.110,black,0,-.050,-.235);
    // Short exposed barrel out of the nose to the birdcage flash hider: dark
    // body with top and flank slot lines at the muzzle face, flush crown.
    cyl(.012,.08,mid,0,.006,-.570);
    cyl(.019,.050,dark,0,.006,-.645);
    p(.006,.008,.036,black,0,.022,-.643);
    for (const side of [-1, 1]) p(.008,.006,.036,black,side*.017,.006,-.643);
    // STANAG: aluminum-style body in the well with side rib bands following
    // the reload, black floorplate lip overhanging at the bottom.
    m(.038,.128,.086,mid,0,-.100,-.040);
    for (const side of [-1, 1]) for (const z of [-.075,-.040,-.005])
      m(.004,.098,.009,dark,side*.018,-.106,z);
    m(.042,.012,.092,black,0,-.170,-.042);
    return .68;
  },
  famas({ p, s, m, shell, ring, cyl, dark, mid, black }) {
    // FAMAS F1 "Le Clairon": one-piece molded polymer bullpup that steps up from
    // a slim low muzzle nose to the deep butt section, topped by the oversized
    // full-length carry handle that flares wide toward the rear like a bugle's
    // bell. The trigger-shaped charging tab rides on the handle between the two
    // sight stations; folded bipod legs lie flat along both handguard sides;
    // the left face carries an ejection port while a clip-on cheek pad covers
    // the right one. Straight 25-round mag right behind the grip in the bullpup
    // well; short barrel out to a cylindrical flash hider.
    shell(dark,[
      [-.545,.032,.046,-.012],   // muzzle nose: slim and low
      [-.470,.040,.058,-.008],   // handguard section
      [-.360,.048,.068,-.004],   // rear handguard rising to the receiver
      [-.250,.054,.078,.000],    // forward receiver (bolt housing)
      [-.070,.056,.084,.002],    // deep section over the magazine well
      [+.050,.054,.082,.000],    // buttstock front
      [+.105,.046,.070,-.004],   // shoulder tapering to the heel
      [+.135,.028,.048,-.012]]); // angled rear endplate
    p(.030,.048,.010,black,0,-.012,.139).rotation.x = .25; // rubber heel pad on the rear face
    // Oversized carry handle: flat sight top at y .066 (the optic mount line),
    // flaring from a narrow cap over the muzzle to the wide bell at the butt.
    shell(dark,[
      [-.498,.030,.026,.053,.85],
      [-.400,.034,.026,.053,.85],
      [-.180,.042,.026,.053,.85],
      [+.040,.052,.026,.053,.85],
      [+.128,.058,.026,.053,.85]]);
    // Posts tying the raised handle down where the shell falls away beneath it:
    // at the front-sight tower and mid-span, leaving the open bugle gap between.
    p(.028,.034,.032,dark,0,.036,-.470);
    p(.028,.036,.030,dark,0,.036,-.300);
    // Trigger-shaped charging tab on the handle top between the sight stations,
    // its knob angled forward: non-reciprocating and reachable from both sides,
    // it stays behind every mounted optic's envelope so it never blocks one.
    p(.010,.014,.015,black,0,.062,.050);
    p(.009,.010,.022,dark,0,.058,.036).rotation.x = .3;
    // Folded bipod: collar clamped under the fore-end, two legs lying flat along
    // the handguard sides with tips converging just short of the muzzle.
    p(.036,.024,.056,dark,0,-.046,-.420);
    for (const side of [-1, 1]) {
      p(.009,.013,.170,dark,side*.022,-.036,-.500).rotation.y = side*.035;
      p(.012,.016,.030,dark,side*.020,-.040,-.586); // folded foot
      p(.016,.020,.020,mid,side*.020,-.040,-.428);  // hinge lug at the collar
    }
    // Short barrel out of the nose to the cylindrical flash hider: steel body,
    // step ring, dark hider with top and flank slot lines, bayonet stub under
    // the joint.
    cyl(.011,.10,mid,0,-.008,-.590);
    cyl(.0135,.012,mid,0,-.008,-.634);
    cyl(.017,.044,dark,0,-.008,-.660);
    p(.005,.007,.036,black,0,.007,-.660);
    for (const side of [-1, 1]) p(.008,.006,.036,black,side*.016,-.008,-.660);
    p(.011,.013,.026,black,0,-.026,-.640);
    // Controls under the receiver: the fire selector inside the long trigger-
    // guard bow ahead of the trigger, the mag release on the left face beside
    // the well, and the burst-mode tab under the butt behind it.
    p(.018,.010,.026,mid,0,-.045,-.268);
    p(.024,.038,.013,dark,0,-.060,-.293);    // guard bow front riser
    p(.024,.009,.090,dark,0,-.079,-.255);    // strap running back to the grip
    p(.006,.034,.010,mid,0,-.055,-.245);     // trigger blade in the guard loop
    p(.006,.018,.022,mid,-.0295,-.016,.030); // mag release button (left face)
    p(.022,.012,.024,dark,0,-.043,.118);     // burst-mode tab under the butt
    // Left-face ejection port with its latch strip; the right face instead gets
    // the clip-on cheek pad covering the unused port — FAMAS ejects on both
    // sides and the shooter swaps the extractor to suit.
    p(.004,.028,.076,black,-.030,-.006,-.015);
    p(.004,.008,.030,mid,-.030,.012,-.015);
    p(.010,.046,.140,dark,.0295,-.002,.010,true);
    // Grip raked slightly back off the receiver with a flared palm shelf at its
    // base; the trigger-hand anchor stays on this fist point.
    p(.034,.100,.050,dark,0,-.082,-.200,true).rotation.x = -.16;
    p(.036,.018,.044,dark,0,-.126,-.205,true);
    // Straight 25-round mag right behind the grip: box body with side witness
    // ribs following the reload, black floorplate lip overhanging at the bottom.
    m(.041,.124,.078,mid,0,-.096,.058);
    for (const side of [-1, 1]) for (const z of [.034,.058,.082])
      m(.004,.100,.009,dark,side*.020,-.098,z);
    m(.045,.012,.084,black,0,-.164,.057);
    // Irons at the two sight stations on the handle: hooded front post in a
    // tower cap over the muzzle end, rear aperture disc between its protective
    // cheeks at the eye line by the butt. Irons go through `s` so an optic
    // hides them; the bare gun keeps both visible.
    s(.030,.014,.040,black,0,.073,-.470);
    for (const side of [-1, 1])
      s(.006,.026,.014,dark,side*.013,.080,-.470).rotation.z = side*.12;
    s(.005,.020,.007,black,0,.074,-.470);    // front blade; tip at .084 = eye line
    s(.034,.012,.046,black,0,.072,.098);     // rear tower base by the butt
    for (const side of [-1, 1])
      s(.007,.036,.014,dark,side*.019,.088,.098);
    ring(.016,.011,black,0,.084,.098);       // round aperture at the eye line
    return .72;
  },
      fal({ p, s, m, k, shell, ring, cyl, dark, mid, wood }) {
      // FN FAL: one-piece walnut furniture around a pressed-steel receiver that
      // hangs the trigger pack below it; charging handle folds out of a slot on
      // the LEFT side while ejection happens on the right. Ramped aperture rear
      // sight between protective ears up front at the muzzle end; 20-rd steel box
      // mag ahead of the grip; gas cylinder and regulator under the barrel out
      // to a birdcage flash hider with bayonet lug stub beneath it.
      const parker = 0x2e3236, parkHi = 0x3c4045, slot = 0x1a1d20;
      shell(parker,[
        [-.50,.038,.056,-.006],    // receiver nose under the handguard clamp
        [-.44,.046,.070,-.002],
        [-.30,.050,.080, .000],    // full section over magwell and action
        [-.12,.050,.080, .000],
        [+.02,.046,.072,-.006],
        [+.055,.036,.054,-.012]]); // rear rounding into the wood stock line
      for (const z of [-.30, -.44]) // receiver cross-pin bosses peeking off both flats
        p(.008,.008,.012,parkHi,0,.018,z);
      // Right side: ejection port door with its hinge strip and latch notch —
      // the only bright steel the shooter's eye catches on that face.
      p(.005,.034,.076,parkHi,.024,-.016,-.125);
      p(.004,.006,.080,parker,.024,.004,-.125);
      p(.004,.008,.010,slot,.024,-.034,-.157);
      // Left side: charging-handle slot down the receiver edge with the folded
      // rod and knob riding in it; goes through `k` for the cycle anim.
      p(.005,.010,.16,slot,-.024,.030,-.11);
      k(.008,.010,.075,parkHi,-.027,.024,-.095);
      k(.014,.018,.018,mid,-.027,.014,-.062);
      // Hanging steel trigger housing: body, guard bow (riser, strap, blade),
      // cross-bolt safety and auto button on the left face of the pack.
      p(.046,.052,.15,parker,0,-.048,-.02);
      p(.024,.030,.012,dark,0,-.070,-.098);
      p(.022,.008,.075,dark,0,-.086,-.062);
      p(.005,.030,.009,mid,0,-.062,-.066);
      p(.006,.024,.036,parkHi,-.024,-.046,-.060);
      p(.008,.010,.030,mid,-.029,-.048,-.078);
      p(.014,.012,.020,dark,0,-.080,+.020);
      // Mag release paddle on the left beside the well; wood handguard with its
      // steel clamp band at the receiver joint and a reduced nose cap forward.
      p(.007,.026,.034,parkHi,-.024,-.034,-.26);
      p(.047,.054,.36,wood,0,-.016,-.67);
      p(.053,.056,.026,parkHi,0,-.010,-.497);
      p(.036,.042,.06,wood,0,-.018,-.86);
      // Barrel out of the nose cap to the birdcage: gas cylinder slung under it,
      // regulator knob and bayonet lug stub beneath the exposed stretch.
      cyl(.0115,.34,mid,0,.006,-.85);
      cyl(.0085,.14,parker,0,-.012,-.905);
      p(.012,.018,.030,mid,0,-.026,-.955);     // regulator knob block
      p(.007,.012,.045,dark,0,-.020,-.905);    // bayonet lug stub
      cyl(.0195,.060,dark,0,.006,-1.01);       // birdcage hider body
      for (const a of [[0,.0245],[0,-.0245],[.017,0],[-.017,0]])
        p(.008,.008,.036,slot,a[0],.006+a[1],-1.01); // slot lines over the cage
      // Front sight: hooded blade inside two leaning ear wings at the eye line;
      // base clamps over the nose cap junction. Irons via `s` hide under optics.
      s(.034,.024,.050,parker,0,.018,-.88);
      s(.006,.040,.010,slot,0,.060,-.88);      // blade; tip at .080 = eye line
      for (const side of [-1, 1])
        s(.007,.048,.016,parker,side*.018,.058,-.88).rotation.z = side*-.12;
      // Rear sight on the receiver top: a low ramp base with the aperture stem
      // rising behind it, the ring at the eye line flanked by tall ears leaning
      // inward — the FAL's ramp-and-peep picture. Irons via `s` hide under optics.
      s(.034,.016,.072,parker,0,.050,-.048);
      s(.014,.022,.016,parker,0,.066,-.040);   // stem up to the ring plane
      for (const side of [-1, 1])
        s(.007,.040,.014,dark,side*.0145,.080,-.030).rotation.z = side*-.12;
      ring(.016,.010,slot,0,.081,-.030);       // aperture at the eye line
      // 20-rd steel box mag ahead of the grip: body with side witness ribs and a
      // black floorplate lip overhanging at the bottom.
      m(.040,.150,.078,mid,0,-.106,-.335);
      for (const side of [-1, 1]) for (const z of [-.312,-.358])
        m(.004,.120,.008,dark,side*.021,-.106,z);
      m(.044,.012,.084,slot,0,-.178,-.335);
      // One-piece walnut butt behind the pack: slim wrist overlapping into a
      // mid swell and a heel-sinking flare — the sections share their z-ranges
      // so the stock reads continuous and ends by +0.24, never parking a wood
      // wall in screen center at full ADS. Thin comb on top, angled steel plate.
      p(.047,.072,.13,wood,0,-.028,+0.05);     // wrist behind the pack
      p(.047,.070,.13,wood,0,-.032,+0.115);    // mid swell
      p(.047,.064,.10,wood,0,-.040,+0.16);     // flare sinking to the heel, ending in front of the plate
      p(.040,.016,.10,wood,0,+.000,+0.085);    // cheek comb
      // Steel plate tall enough to hide the heel wood behind it from the ADS
      // eye, or the bright beech shows through above the rake as a stuck-out block.
      p(.052,.096,.018,dark,0,-.030,+0.224).rotation.x = -.08;
      return 1.04;
    },
  mp5k({ p, s, u, m, k, shell, cyl, ring, dark, mid, black }) {
    // MP5K: rolled square-section steel tube receiver (shell with a .7 power so
    // corners stay softly round), no handguard at all — the short threaded barrel
    // stub and trunnion cap sit bare out front. The hooded post rides on the
    // trunnion right behind the muzzle; the rotary-drum aperture assembly folds
    // on top of the rear tube. A clamp-held vertical foregrip hangs ahead of the
    // magwell, the 30-rd banana curls out below it, and the steel trigger pack
    // dangles under the rear with its raked grip, ambi selector levers, the
    // non-reciprocating charging handle in its left slot, and the ejection
    // port on the right face. No stock: the tube just ends at its cap.
    const steel = 0x2a2d30;
    shell(steel, [
      [-0.305, 0.041, 0.062, 0.004, 0.7],   // trunnion end: tall and squared
      [-0.225, 0.043, 0.065, 0.004, 0.7],
      [-0.100, 0.043, 0.065, 0.002, 0.7],   // tube over the magwell
      [+0.012, 0.041, 0.061, 0.000, 0.7],
      [+0.032, 0.037, 0.054, -0.002, 0.7], // rear taper to the end cap
    ]);
    p(0.041, 0.058, 0.018, steel, 0, -0.001, 0.036);   // rounded rear end cap
    // Trunnion front block with the barrel exiting: short stub to a plain
    // threaded muzzle face (no brake — K's have none), protector ring at the tip.
    p(0.043, 0.070, 0.056, steel, 0, 0.004, -0.322);
    cyl(0.0115, 0.070, mid, 0, 0.006, -0.367);
    cyl(0.014, 0.018, steel, 0, 0.006, -0.378);
    // Hooded front post on the trunnion top: base plate, two ears leaning in
    // over a fat blade (thin blades vanish at sight distance), tip at the eye
    // line (.081) just behind the muzzle.
    s(0.028, 0.014, 0.050, dark, 0, 0.046, -0.300);
    for (const side of [-1, 1])
      s(0.006, 0.034, 0.014, dark, side * 0.012, 0.063, -0.300).rotation.z = side * -0.10;
    s(0.007, 0.036, 0.008, black, 0, 0.063, -0.300);
    // Rotary drum rear sight: the real drum is a low faceted housing lying on
    // the rear tube top with its aperture at the very back end — from the eye
    // that's just a small notch block, not a tower of clutter.
    s(0.032, 0.014, 0.070, dark, 0, 0.036, -0.005);   // drum housing pad
    s(0.024, 0.014, 0.046, mid, 0, 0.047, -0.008);    // faceted drum body
    s(0.012, 0.012, 0.010, black, 0, 0.067, 0.004);   // low stem under the ring
    ring(0.0115, 0.0080, black, 0, 0.080, 0.002);     // small clear aperture
    for (const side of [-1, 1])
      s(0.005, 0.026, 0.009, dark, side * 0.017, 0.070, 0.004); // protect cheeks
    // Clamp collar + vertical foregrip ahead of the magwell (goes through `u`
    // so the foregrip attachment replaces it), rubber shaft and flared base.
    u(0.036, 0.020, 0.050, dark, 0, -0.040, -0.240);
    // beveled box stands in for the grip shaft (the recipe helpers don't expose
    // a vertical cylinder), tilted a hair forward like the factory grip.
    const fgrip = u(0.033, 0.100, 0.040, steel, 0, -0.098, -0.242);
    fgrip.rotation.x = 0.05;
    p(0.038, 0.018, 0.046, black, 0, -0.147, -0.248);
    // Magwell under the tube with its release button on the left face.
    p(0.040, 0.034, 0.100, dark, 0, -0.046, -0.155);
    p(0.009, 0.014, 0.026, mid, -0.023, -0.036, -0.185);
    // 30-rd banana: upper body in the well, lower half curving forward toward
    // the muzzle, black floorplate lip at the end.
    m(0.035, 0.075, 0.056, mid, 0, -0.108, -0.150);
    const lower = m(0.032, 0.075, 0.050, mid, 0, -0.180, -0.166);
    lower.rotation.x = 0.45;
    m(0.037, 0.012, 0.055, black, 0, -0.220, -0.200);
    // Steel trigger pack under the rear tube: body, guard bow (riser + strap),
    // raked grip with palm shelf, and the selector levers on both faces above
    // the guard line.
    p(0.042, 0.058, 0.130, dark, 0, -0.055, -0.010);
    p(0.016, 0.018, 0.014, dark, 0, -0.072, -0.058);
    p(0.030, 0.008, 0.090, dark, 0, -0.084, -0.026);
    p(0.005, 0.020, 0.009, mid, 0, -0.066, -0.040);
    const grip = p(0.031, 0.080, 0.047, dark, 0, -0.100, 0.030);
    grip.rotation.x = -0.28;
    p(0.033, 0.016, 0.045, dark, 0, -0.142, 0.045);
    for (const side of [-1, 1]) p(0.008, 0.026, 0.030, mid, side * 0.024, -0.058, 0.012);
    // Charging handle: recessed slot down the left tube face with the folded
    // rod and knob riding in it (non-reciprocating; `k` for the cycle anim).
    p(0.005, 0.012, 0.150, black, -0.0235, 0.019, -0.070);
    k(0.006, 0.011, 0.070, mid, -0.026, 0.017, -0.038);
    p(0.011, 0.015, 0.014, mid, -0.026, 0.014, -0.004);
    // Ejection port on the right face with its latch ridge.
    p(0.004, 0.026, 0.070, black, 0.0235, 0.010, -0.185);
    p(0.004, 0.009, 0.026, mid, 0.025, 0.015, -0.200);
    return 0.39;
  },
  ump45({ p, s, m, k, shell, ring, cyl, dark, mid, black }) {
    // HK UMP45: the MP5's boxy cheaper cousin — all-black charcoal polymer
    // body with a full-length Picatinny rail along the receiver top, a slim
    // rectangular forend with side-rail grooves and a bottom QD socket, an
    // MP5-style hanging steel trigger pack with raked grip and ambidextrous
    // selectors, non-reciprocating charging handle in its left slot, open
    // ejection port on the right face and the bolt catch beside the pack.
    // Folding irons ride the rail: hooded front post near the muzzle end,
    // aperture peep with protect cheeks at the rear — both hidden under any
    // optic. The 25-rd .45 box mag is long, straight-ish and tilted a hair
    // forward; behind it the side-folding stock reads as thin steel tubes in
    // a skeleton frame with an angled rubber-padded buttplate.
    const poly = 0x2b2e32, inset = 0x17191c;
    shell(poly, [
      [-0.625, 0.040, 0.046, -0.001],   // forend nose cap
      [-0.585, 0.046, 0.056,  0.000],
      [-0.400, 0.048, 0.058,  0.000],   // forend run under the rail
      [-0.372, 0.054, 0.066, -0.002],   // step up into the receiver
      [-0.310, 0.056, 0.070, -0.003],
      [+0.095, 0.056, 0.070, -0.003],
      [+0.140, 0.048, 0.058, -0.006]]); // rear rounding into the stock hinge
    // Side-rail grooves and a QD socket per face: the real UMP carries rails
    // on both forend flanks (and underneath) for lights/lasers/grips.
    for (const side of [-1, 1]) {
      p(0.004, 0.016, 0.150, inset, side * 0.0245, -0.006, -0.490);
      const qd = cyl(0.011, 0.008, mid, side * 0.0245, -0.014, -0.430);
      qd.rotation.y = Math.PI / 2;
    }
    p(0.030, 0.008, 0.150, inset, 0, -0.031, -0.490);   // bottom rail stub
    // Full-length flat-top rail over the body with slot teeth; smooth stretch
    // forward of the fold-down front sight.
    p(0.042, 0.012, 0.63, black, 0, 0.040, -0.290);
    for (let i = 0; i < 24; i++) p(0.046, 0.006, 0.012, mid, 0, 0.047, -0.030 - i * 0.018);
    // Charging handle in its left-side slot: rod with the knob at its front
    // end riding aft for the cycle anim (non-reciprocating, MP5 style).
    p(0.004, 0.010, 0.160, inset, -0.0295, 0.020, -0.090);
    k(0.007, 0.010, 0.085, mid, -0.031, 0.020, -0.052);
    k(0.013, 0.016, 0.018, mid, -0.032, 0.019, -0.088);
    // Open ejection port on the right face with its bright top edge, and the
    // bolt-catch paddle beside the trigger pack that drops the locked bolt.
    p(0.004, 0.026, 0.072, inset, 0.0295, -0.006, -0.120);
    p(0.005, 0.005, 0.076, mid, 0.030, 0.008, -0.120);
    p(0.006, 0.016, 0.034, mid, -0.029, -0.030, -0.010);
    // MP5-derived hanging trigger pack: housing under the receiver rear,
    // guard bow (riser + strap), raked grip with palm shelf and the big
    // ambidextrous selector levers above the guard on both faces.
    p(0.046, 0.056, 0.140, dark, 0, -0.060, -0.010);
    p(0.022, 0.030, 0.010, dark, 0, -0.072, -0.080);
    p(0.022, 0.008, 0.048, dark, 0, -0.086, -0.058);
    p(0.006, 0.028, 0.009, mid, 0, -0.064, -0.070);
    const grip = p(0.033, 0.086, 0.048, dark, 0, -0.100, -0.010);
    grip.rotation.x = -0.26;
    p(0.036, 0.016, 0.050, dark, 0, -0.140, -0.038);
    for (const side of [-1, 1]) p(0.012, 0.028, 0.014, mid, side * 0.025, -0.046, -0.058);
    // Magwell flare under the receiver with the release button on the left;
    // the long straight .45 box mag hangs from it tilted a hair forward.
    p(0.046, 0.036, 0.120, dark, 0, -0.040, -0.145);
    p(0.050, 0.010, 0.128, inset, 0, -0.056, -0.145);
    p(0.009, 0.020, 0.034, mid, -0.027, -0.044, -0.185);
    m(0.038, 0.150, 0.058, dark, 0, -0.118, -0.150).rotation.x = 0.10;
    for (const side of [-1, 1]) for (const z of [-0.132, -0.168]) {
      m(0.004, 0.120, 0.008, inset, side * 0.0195, -0.118, z).rotation.x = 0.10;
    }
    m(0.042, 0.012, 0.064, black, 0, -0.192, -0.163).rotation.x = 0.10;
    // Short threaded barrel out of the forend nose to a plain protector cap.
    cyl(0.0115, 0.090, mid, 0, -0.002, -0.660);
    cyl(0.0140, 0.050, dark, 0, -0.002, -0.715);
    // Fold-down irons over the rail per the HK spec: a protective front ring
    // with a vertical post near the muzzle end — from the eye that is one clean
    // circle around a single blade, no ears cluttering the aperture. The rear
    // is an aperture peep on folding cheeks at the .08 eye line. Irons via
    // `s`/`ring` so any optic hides them.
    s(0.030, 0.012, 0.048, dark, 0, 0.056, -0.520);    // base block on the rail
    ring(0.0145, 0.0095, black, 0, 0.076, -0.522);     // hood ring around the post
    s(0.006, 0.019, 0.008, black, 0, 0.0715, -0.524);  // vertical post; tip .081
    s(0.034, 0.012, 0.048, black, 0, 0.050, -0.005);
    for (const side of [-1, 1]) s(0.007, 0.030, 0.010, black, side * 0.0205, 0.078, -0.005);
    ring(0.017, 0.012, black, 0, 0.080, -0.005);
    // Side-folding stock: hinge block at the receiver rear, thin upper arm and
    // raked lower strut in a skeleton frame, squared butt column with its
    // angled rubber pad — tubes stay well clear of the sight line at ADS.
    p(0.050, 0.048, 0.030, dark, 0, -0.004, 0.152);
    p(0.006, 0.020, 0.024, mid, -0.026, -0.006, 0.152);   // fold lever tab
    p(0.017, 0.015, 0.190, mid, 0, 0.016, 0.250);         // upper arm
    p(0.015, 0.014, 0.190, mid, 0, -0.038, 0.245).rotation.x = 0.20; // lower strut
    p(0.034, 0.088, 0.020, mid, 0, -0.010, 0.348);        // butt column
    p(0.031, 0.084, 0.014, black, 0, -0.010, 0.362).rotation.x = -0.06; // rubber pad
    return 0.78;
  },
  vector({ p, s, m, k, shell, ring, cyl, dark, mid, black }) {
    // KRISS Vector SMG: boxy anodized upper over a charcoal polymer lower,
    // full-length top rail riding high above the bore (the Super V bolt sinks
    // below the receiver, so the sight line sits well up). Controls cluster on
    // the left front face — folding non-reciprocating charge handle with the
    // bolt catch under it and the mag release forward — ambidextrous safety
    // levers ride high over the trigger, a big ejection window opens on the
    // right, the straight Glock-pattern 30-rd box hangs from its own well ahead
    // of the grip, a short threaded barrel pokes out to a knurled protector,
    // and behind the receiver the side-folding stock reads as skeleton tubes.
    const alu = 0x24262a, poly = 0x2c2f33, inset = 0x17191c;
    shell(alu, [
      [-0.500, 0.046, 0.062, -0.004],  // nose collar around the barrel
      [-0.430, 0.060, 0.084, +0.002],
      [+0.060, 0.060, 0.084, +0.002],  // tall boxy housing over the action
      [+0.120, 0.052, 0.070, -0.002]]);// rear face into the stock hinge
    p(0.058, 0.044, 0.46, poly, 0, -0.030, -0.13);   // polymer lower under the upper
    // Side rail panels on both flanks (tape-switch sections on the real gun) —
    // they also give the laser emitter something to sit against.
    for (const side of [-1, 1]) p(0.008, 0.026, 0.15, inset, side * 0.032, -0.014, -0.31);
    p(0.028, 0.010, 0.13, inset, 0, -0.052, -0.33);  // bottom rail stub for the foregrip
    // Full-length flat-top rail with slot teeth over the housing top.
    p(0.042, 0.010, 0.54, black, 0, 0.047, -0.22);
    for (let i = 0; i < 26; i++) p(0.046, 0.006, 0.012, mid, 0, 0.054, -0.045 - i * 0.0175);
    // Charging handle in its left slot: pivot boss at the rear, folded rod
    // angled forward with the latch tab at its tip (non-reciprocating; `k`).
    p(0.005, 0.012, 0.15, inset, -0.028, 0.020, -0.16);
    p(0.010, 0.014, 0.010, inset, -0.028, 0.020, -0.095);
    k(0.007, 0.010, 0.085, mid, -0.027, 0.020, -0.135);
    p(0.013, 0.016, 0.014, mid, -0.028, 0.019, -0.178);
    p(0.006, 0.018, 0.032, mid, -0.028, 0.002, -0.10);   // bolt catch under it
    p(0.008, 0.015, 0.026, mid, -0.027, -0.024, -0.19);  // mag release forward of the well
    for (const side of [-1, 1])                        // ambi safety over the guard
      p(0.007, 0.011, 0.036, mid, side * 0.028, -0.024, -0.058);
    // Big ejection window on the right with its bright top edge.
    p(0.004, 0.030, 0.085, inset, 0.028, 0.004, -0.145);
    p(0.005, 0.005, 0.080, mid, 0.0285, 0.020, -0.145);
    // Trigger pack under the rear: guard bow, long shoe and a slightly raked
    // grip with palm shelf (selector levers placed above already).
    p(0.046, 0.050, 0.13, poly, 0, -0.070, -0.02);
    p(0.020, 0.026, 0.010, poly, 0, -0.084, -0.072);
    p(0.024, 0.007, 0.066, poly, 0, -0.096, -0.048);
    p(0.005, 0.018, 0.008, mid, 0, -0.084, -0.058);
    const grip = p(0.034, 0.095, 0.050, poly, 0, -0.118, 0.002);
    grip.rotation.x = -0.12;
    p(0.036, 0.016, 0.046, poly, 0, -0.162, 0.016);
    // Magwell flare under the lower with the straight 30-rd Glock-pattern box
    // hanging from it, tilted a hair forward, side witness ribs and a black
    // floorplate lip.
    p(0.046, 0.028, 0.14, poly, 0, -0.050, -0.175);
    m(0.034, 0.142, 0.060, mid, 0, -0.120, -0.178).rotation.x = 0.05;
    for (const side of [-1, 1])
      m(0.004, 0.120, 0.008, inset, side * 0.0165, -0.120, -0.178).rotation.x = 0.05;
    m(0.037, 0.012, 0.068, black, 0, -0.194, -0.172).rotation.x = 0.05;
    // Short threaded barrel out of the nose to a knurled protector cap.
    cyl(0.0125, 0.17, mid, 0, -0.002, -0.565);
    cyl(0.016, 0.034, black, 0, -0.002, -0.640);
    // Fold-down irons per the KRISS/MI spec: low protective front blade near
    // the muzzle end of the rail and a clear aperture peep with protect cheeks
    // at the rear — both hidden under any optic.
    s(0.026, 0.012, 0.046, dark, 0, 0.057, -0.43);
    for (const side of [-1, 1])
      s(0.005, 0.030, 0.012, dark, side * 0.011, 0.072, -0.43).rotation.z = side * -0.08;
    s(0.006, 0.032, 0.008, black, 0, 0.069, -0.432);
    s(0.030, 0.012, 0.046, black, 0, 0.050, -0.010);
    for (const side of [-1, 1])
      s(0.006, 0.028, 0.010, black, side * 0.019, 0.070, -0.008);
    s(0.010, 0.014, 0.010, dark, 0, 0.062, -0.008);
    ring(0.013, 0.0085, black, 0, 0.079, -0.008);
    // Side-folding stock: hinge block with the fold button on the right, thin
    // upper arm and raked lower strut in a skeleton frame, squared butt column
    // with its angled rubber pad — tubes stay clear of the sight line at ADS.
    p(0.052, 0.056, 0.034, poly, 0, -0.008, 0.118);
    p(0.010, 0.014, 0.016, mid, 0.029, -0.010, 0.122);
    p(0.020, 0.015, 0.150, mid, 0, 0.014, 0.200);
    p(0.017, 0.014, 0.146, mid, 0, -0.030, 0.196).rotation.x = 0.18;
          p(0.009, 0.092, 0.014, mid, -0.017, -0.008, 0.284);   // butt frame posts
      p(0.009, 0.092, 0.014, mid, 0.017, -0.008, 0.284);
      p(0.043, 0.011, 0.014, mid, 0, 0.036, 0.284);          // frame bars
      p(0.043, 0.011, 0.014, mid, 0, -0.050, 0.284);
    p(0.024, 0.014, 0.052, poly, 0, 0.027, 0.242);
    p(0.040, 0.104, 0.015, black, 0, -0.007, 0.298).rotation.x = -0.05;
    return 0.66;
  },
  // FN P90: one-piece rounded polymer wedge — no stock, no separate grip. The
  // deep front shell and rear butt shell are bridged by a top spine, bottom
  // strap and web pillar with a recessed dark band between them standing in
  // for the big openings (the trigger loop doubles as the support-hand
  // foregrip, the palm swell behind it is the firing-hand mass). The
  // translucent amber 50-rd mag lies on the top line with its round dividers
  // showing, the ribbed charging handle sits forward of it under the
  // folded-iron housing, and a short chunky stub pokes out to the
  // diagonal-cut slotted compensator at the nose. The raised rear bridge
  // behind the mag is where the standard reflex cluster / game optics mount;
  // folded peep and hooded blade irons hide under any optic.
  p90({ p, s, m, k, shell, ring, cyl, dark, mid, black }) {
    const polymer = 0x33363a, inset = 0x1c1e21, panel = 0x2a2d31, shadow = 0x141619;
    const amber = 0xb08948, amberD = 0x8a6a35;
    // Front shell: deep wedge — the body is nearly as tall as it is long at
    // this end, which is what makes the P90 read as a stubby one-piece.
    shell(polymer, [
      [-0.500, 0.020, 0.048, -0.018],
      [-0.460, 0.030, 0.072, -0.020],
      [-0.400, 0.036, 0.080, -0.022],
      [-0.330, 0.037, 0.082, -0.024],
      [-0.250, 0.036, 0.080, -0.026]]);   // ends at the trigger-loop opening
    // Rear butt shell: deep rounded one-piece rear ending in a small heel.
    shell(polymer, [
      [+0.040, 0.036, 0.080, -0.020],
      [+0.150, 0.038, 0.084, -0.016],
      [+0.220, 0.036, 0.080, -0.018],
      [+0.262, 0.027, 0.058, -0.024]]);
    p(0.046, 0.098, 0.010, inset, 0, -0.014, 0.268).rotation.x = -0.06; // buttplate
    // The waist: a recessed dark band between the two shells stands in for the
    // big loop + thumbhole openings — the trigger hangs in the front one, the
    // web pillar splits them, the palm swell bulges under the rear one.
    p(0.052, 0.084, 0.286, shadow, 0, -0.013, -0.097);    // shadowed opening band
    p(0.062, 0.094, 0.052, polymer, 0, -0.014, -0.118);   // web between the holes
    p(0.062, 0.056, 0.110, polymer, 0, -0.076, 0.000);    // palm swell below thumbhole
    p(0.058, 0.034, 0.300, polymer, 0, 0.046, -0.100);    // top spine over the waist
    p(0.060, 0.040, 0.300, polymer, 0, -0.082, -0.100);   // bottom strap under it
    // Mag channel: side rails on the spine flanking the amber tube. The tube
    // top stays near the top ridge line like the real gun's flush magazine,
    // not towering above it.
    for (const side of [-1, 1]) p(0.007, 0.028, 0.340, panel, side * 0.021, 0.058, -0.108);
    p(0.042, 0.030, 0.026, panel, 0, 0.054, -0.298);     // feed wall under the handle
    p(0.042, 0.028, 0.030, panel, 0, 0.054, 0.032);      // rear follower block
    // Translucent amber tube with round divider bands and a front cap; reload
    // lifts it up and back off the rail (`m` + VM_MAG_PULL.p90). The tube top
    // sits just above the ridge so the sight line passes clear over it.
    m(0.041, 0.036, 0.320, amber, 0, 0.056, -0.128);
    for (let i = 0; i < 6; i++) m(0.042, 0.005, 0.008, amberD, 0, 0.057, -0.262 + i * 0.055);
    m(0.043, 0.032, 0.030, amberD, 0, 0.054, -0.304);    // mag front cap
    // Ribbed charging handle forward of the mag (`k`), window slot just behind.
    p(0.028, 0.020, 0.124, panel, 0, 0.052, -0.345);     // handle housing bridging the nose housing
    k(0.023, 0.012, 0.094, inset, 0, 0.062, -0.345);
    for (let i = 0; i < 6; i++) p(0.024, 0.004, 0.006, mid, 0, 0.069, -0.380 + i * 0.013);
    p(0.024, 0.005, 0.024, black, 0, 0.070, -0.286);     // ejection window slot on the feed wall
    // Low front sight tower carrying the folded hooded blade; both irons via
    // `s`, at the same eye line as the rear peep so the dot sits in the ring.
    p(0.034, 0.036, 0.130, panel, 0, 0.040, -0.408);
    s(0.017, 0.010, 0.024, black, 0, 0.060, -0.412);
    for (const side of [-1, 1])
      s(0.005, 0.016, 0.009, black, side * 0.009, 0.068, -0.412).rotation.z = side * -0.1;
    s(0.004, 0.010, 0.006, dark, 0, 0.069, -0.410);
    s(0.003, 0.004, 0.002, 0xe8ebd5, 0, 0.073, -0.409);
    // Rear bridge: the real gun's folded reflex cluster spot — optic mount
    // here, widened so it reads as a mount block and not a fin. Peep aperture
    // at the house eye line (~0.08) like every other gun in the armory.
    p(0.050, 0.024, 0.130, polymer, 0, 0.054, 0.108);
    s(0.022, 0.012, 0.026, black, 0, 0.070, 0.128);      // peep hinge block
    ring(0.011, 0.007, black, 0, 0.080, 0.126);
    for (const side of [-1, 1])                          // protect cheeks on the peep
      s(0.006, 0.018, 0.009, black, side * 0.014, 0.076, 0.128);
    // Controls in the loop: trigger blade hanging from the spine with the
    // rotary selector disc and indicator nub at its foot.
    p(0.006, 0.075, 0.010, mid, 0, -0.008, -0.200);      // trigger blade in the recess
    const sel = cyl(0.011, 0.013, mid, 0, -0.056, -0.234);
    sel.rotation.z = Math.PI / 2;
    p(0.006, 0.009, 0.006, dark, 0, -0.064, -0.234);     // selector indicator nub
    for (const side of [-1, 1])                          // ambi mag-release buttons
      p(0.008, 0.020, 0.030, mid, side * 0.033, 0.020, -0.090);
    for (const side of [-1, 1]) {                        // QD sling bosses on the flanks
      const qd = cyl(0.009, 0.008, mid, side * 0.034, -0.020, 0.190);
      qd.rotation.y = Math.PI / 2;
      const qd2 = cyl(0.009, 0.008, mid, side * 0.030, -0.052, -0.330);
      qd2.rotation.y = Math.PI / 2;
    }
    // Short chunky stub out of the nose to the diagonal-cut slotted comp.
    cyl(0.016, 0.048, mid, 0, -0.020, -0.516);
    cyl(0.021, 0.040, black, 0, -0.020, -0.556);
    p(0.016, 0.010, 0.034, inset, 0, -0.007, -0.556).rotation.x = 0.5;  // diagonal top cut
    for (const side of [-1, 1]) p(0.005, 0.018, 0.034, inset, side * 0.019, -0.020, -0.556);
    return 0.58;
  },
  rpd({ p, s, m, cyl, magcyl, dark, mid, wood, black }) {
    // RPD - Degtyarev's belt-fed workhorse: a cylindrical receiver sealed by an
    // arched hinged feed cover, the 100-round drum container slung on a
    // dovetail under the action just ahead of the trigger pack, and the wood
    // furniture (fore-end sleeve, steep grip, squared DP-style clubbed butt).
    // The long barrel carries its gas cylinder, stowed folding bipod and a
    // semi-hooded post out front; the tangent rear sight is a sliding notch.
    cyl(0.0175, 0.500, mid, 0, 0.006, -0.600);       // heavy barrel (-0.85..-0.35)
    cyl(0.0290, 0.090, dark, 0, 0.006, -0.365);      // front trunnion collar
    cyl(0.0205, 0.045, dark, 0, 0.006, -0.8275);     // thread protector at the plain muzzle
    cyl(0.0120, 0.004, black, 0, 0.006, -0.848);     // dark bore face flush with the tip
    cyl(0.0125, 0.250, dark, 0, -0.017, -0.675);     // gas cylinder under the bare stretch
    p(0.017, 0.032, 0.034, dark, 0, -0.016, -0.585); // regulator block on the tube
    p(0.009, 0.013, 0.015, mid, -0.021, -0.020, -0.585); // three-position knob, left face
    p(0.026, 0.020, 0.042, dark, 0, -0.030, -0.610); // bipod hinge block
    for (const side of [-1, 1]) {                    // legs folded along the underside
      p(0.009, 0.009, 0.210, mid, side * 0.013, -0.040, -0.720);
      p(0.013, 0.011, 0.015, dark, side * 0.013, -0.043, -0.818);
    }
    // Wood fore-end sleeve clamped between trunnion and gas lugs; its underside
    // keeps the support-hand and foregrip anchors flush.
    p(0.050, 0.046, 0.170, wood, 0, -0.025, -0.480);
    p(0.054, 0.018, 0.026, dark, 0, -0.014, -0.556); // front claw band on the gas lugs
    p(0.052, 0.020, 0.024, dark, 0, -0.012, -0.404); // rear claw at the trunnion
    cyl(0.0240, 0.420, dark, 0, 0.006, -0.120);      // cylindrical receiver tube (-0.33..+0.09), rear tucked under the cover
    p(0.056, 0.038, 0.420, dark, 0, 0.026, -0.110);  // arched hinged feed cover (crown +0.045)
    p(0.044, 0.010, 0.030, mid, 0, 0.047, -0.290);   // front hinge strap across the crown
    p(0.011, 0.015, 0.022, mid, 0.022, 0.046, 0.080);// rear latch tab at the cover's right edge
    p(0.005, 0.006, 0.230, mid, -0.027, -0.004, -0.190); // cleaning rod stowed down the left flank
    for (const z of [-0.110, -0.260])                // its two keeper clips
      p(0.008, 0.011, 0.012, dark, -0.026, -0.004, z);
    p(0.009, 0.011, 0.052, mid, 0.027, -0.013, -0.030); // folding charging handle stowed on the right
    p(0.011, 0.016, 0.016, dark, 0.028, -0.014, 0.002); // folded lever knob at its rear end
    // Trigger pack under the action's rear: blade, guard bow and right-side
    // safety lever; full-auto has no selector.
    p(0.046, 0.052, 0.120, dark, 0, -0.037, -0.020);
    p(0.006, 0.034, 0.009, mid, 0, -0.064, -0.050);
    p(0.028, 0.007, 0.056, dark, 0, -0.088, -0.048); // guard bow strap
    p(0.026, 0.030, 0.007, dark, 0, -0.074, -0.075); // guard front riser
    p(0.007, 0.013, 0.038, mid, 0.026, -0.052, -0.042); // safety lever
    p(0.007, 0.015, 0.013, dark, 0.024, -0.050, -0.060); // safety pivot boss
    const grip = p(0.034, 0.090, 0.050, wood, 0, -0.075, -0.010);
    grip.rotation.x = -0.22;                          // steep rake, bottom into the butt
    // The signature drum: one smooth can on a transverse axis, like the real
    // cartridge-case container seen from the side, with a raised hub disc
    // stepping out of each face; all of it rides `m`/`magcyl` so the reload
    // anim pulls the whole unit out as one piece.
    p(0.042, 0.034, 0.058, dark, 0, -0.026, -0.200);  // dovetail bracket off the tube bottom
    const drum = (...a) => (magcyl || cyl)(...a);      // bot builds pass no tagging variant
    const can = drum(0.046, 0.054, dark, 0, -0.086, -0.200);
    can.rotation.z = Math.PI / 2;                     // axis across the gun like the real drum
    const hub = drum(0.030, 0.064, mid, 0, -0.086, -0.200);
    hub.rotation.z = Math.PI / 2;                     // stepped disc proud of both faces
    m(0.012, 0.030, 0.028, mid, 0, -0.122, -0.234);   // latch tab hugging the can's front curve
    p(0.020, 0.050, 0.044, black, 0, -0.030, -0.232); // belt chute from can top up into the feed
    // Tangent rear sight riveted to the cover: open sliding notch between two
    // uprights, windage knob under a protect position on the left, all `s`.
    s(0.050, 0.011, 0.075, black, 0, 0.050, -0.045);
    for (const side of [-1, 1])
      s(0.009, 0.034, 0.016, black, side * 0.016, 0.063, -0.045); // tops at +0.080
    s(0.011, 0.009, 0.016, mid, -0.021, 0.068, -0.045);            // sliding notch block
    s(0.010, 0.015, 0.015, black, -0.024, 0.052, -0.045);          // windage knob on the left
    // Semi-hooded front post on a pedestal near the muzzle end: ears and brow
    // shield it like the real shroud, tip level with the rear notch top.
    s(0.020, 0.026, 0.044, black, 0, 0.030, -0.700);
    for (const side of [-1, 1])
      s(0.005, 0.039, 0.012, black, side * 0.010, 0.0605, -0.700);
    s(0.017, 0.005, 0.013, black, 0, 0.0825, -0.700); // hood brow bridging the ears
    s(0.007, 0.037, 0.009, black, 0, 0.0615, -0.700); // post, tip +0.080
    // Wood stock: squared DP-style clubbed butt carved as one continuous line -
    // four overlapping sections share a common top edge and flare gradually
    // into the heel, so no seam reads between them from any angle.
    p(0.040, 0.062, 0.100, wood, 0, -0.021, 0.125);   // wrist at the receiver joint
    p(0.043, 0.070, 0.090, wood, 0, -0.025, 0.185);
    p(0.048, 0.084, 0.090, wood, 0, -0.032, 0.245);
    p(0.052, 0.098, 0.100, wood, 0, -0.039, 0.305);   // butt block
    p(0.030, 0.020, 0.050, dark, 0, -0.096, 0.305);   // buffer plug under the heel
    return 0.85;
  },
  // M240 — the heavy: all-steel black, long barrel, boxy hanging ammo box
  // (not the RPD's round drum), folding carry handle on a top rail.
  // M240 / MAG 58: stamped-steel rectangular receiver under a hinged feed-tray
  // cover (belt slot down its left edge), with the 50-rd belt can hanging off
  // the left flank and cases leaving through a dust-covered port on the right.
  // The quick-change barrel runs bare under a thin gas tube that carries the
  // rotary regulator, the folding carry handle stowed flat along the left of
  // the gas line, and a hooded front blade near the muzzle; the rear is the
  // leaf-style aperture peep hinged between ears on the receiver's upper
  // forging. Bipod legs fold back into hooks under the receiver, the charging
  // handle stubs out of the left face, a raked grip with selector sits behind
  // the trigger bow, and a fixed buttstock slots into the reinforced rear.
  m240({ p, s, m, ring, shell, cyl, dark, mid, black }) {
    const can = 0x454a3c, lid = 0x383d31;
    p(0.068, 0.096, 0.50, dark, 0, -0.002, -0.24);   // receiver y -.050..+.046
    p(0.074, 0.100, 0.10, mid, 0, -0.004, -0.53);    // front trunnion / gas-cylinder housing
    for (let i = 0; i < 6; i++) {                    // rivet rows down the side plates
      for (const sx of [-1, 1]) p(0.005, 0.007, 0.007, mid, sx * 0.0355, -0.028, -0.09 - i * 0.062);
    }
    // Hinged feed-tray cover: raised plate, central hinge strap, latch at its
    // front edge and the dark belt slot inset along the left where the belt dives.
    p(0.054, 0.018, 0.34, mid, 0, 0.052, -0.21);
    p(0.012, 0.008, 0.32, dark, 0, 0.063, -0.21);
    p(0.010, 0.006, 0.26, black, -0.024, 0.064, -0.20);
    p(0.018, 0.012, 0.020, mid, 0, 0.052, -0.39);
    // Ejection port on the right face with its spring-loaded dust cover.
    p(0.007, 0.036, 0.110, black, 0.0355, -0.016, -0.28);
    p(0.006, 0.044, 0.120, mid, 0.037, -0.014, -0.28);
    p(0.008, 0.008, 0.120, dark, 0.036, 0.008, -0.28);
    p(0.008, 0.010, 0.012, mid, 0.038, -0.032, -0.24);
    // Charging handle stubbing out of the left face near the trunnion.
    p(0.030, 0.010, 0.012, mid, -0.045, 0.018, -0.47);
    p(0.012, 0.016, 0.016, dark, -0.062, 0.018, -0.47);
    // Barrel under the gas tube, regulator knob at the tube's front end, and
    // the slotted flash suppressor capping the muzzle.
    cyl(0.016, 0.42, mid, 0, 0.006, -0.75);
    cyl(0.013, 0.30, mid, 0, 0.026, -0.73);
    p(0.020, 0.018, 0.024, dark, 0, 0.044, -0.855);
    p(0.006, 0.008, 0.026, mid, 0, 0.056, -0.855);
    cyl(0.020, 0.060, dark, 0, 0.006, -0.96);
    for (const sx of [-1, 1]) p(0.010, 0.030, 0.044, black, sx * 0.0145, 0.006, -0.958);
    // Folding carry handle stowed flat along the left of the gas line: bar plus
    // two clamps bedding it onto the trunnion top and the barrel shoulder.
    p(0.013, 0.012, 0.30, dark, -0.024, 0.058, -0.66);
    p(0.013, 0.024, 0.016, dark, -0.024, 0.044, -0.545);
    p(0.016, 0.030, 0.020, dark, -0.020, 0.038, -0.80);
    // Folded bipod: collar under the barrel front, legs tucked back into hooks
    // along the receiver underside.
    p(0.030, 0.036, 0.055, dark, 0, -0.032, -0.545);
    for (const sx of [-1, 1]) {
      p(0.011, 0.011, 0.10, dark, sx * 0.016, -0.044, -0.50);
      p(0.011, 0.011, 0.28, dark, sx * 0.016, -0.048, -0.30);
      p(0.013, 0.016, 0.020, mid, sx * 0.016, -0.048, -0.15);
    }
    // Trigger group: housing sunk into the receiver underside, raked grip,
    // guard bow with blade, and the selector knob on its left face.
    p(0.042, 0.052, 0.130, dark, 0, -0.052, -0.060);
    p(0.034, 0.085, 0.052, dark, 0, -0.100, -0.030).rotation.x = -0.18;
    p(0.012, 0.048, 0.010, dark, 0, -0.086, -0.108);
    p(0.034, 0.010, 0.062, dark, 0, -0.106, -0.078);
    p(0.006, 0.026, 0.007, mid, 0, -0.088, -0.088);
    p(0.010, 0.018, 0.018, mid, -0.025, -0.048, -0.085);
    // Fixed buttstock swelled into the receiver's rear slot, rubber pad on the heel.
    shell(dark, [
      [0.010, 0.052, 0.088, -0.004],
      [0.070, 0.056, 0.092, -0.006],
      [0.150, 0.048, 0.086, -0.008],
      [0.210, 0.036, 0.066, -0.010]]);
    p(0.030, 0.075, 0.026, black, 0, -0.010, 0.222).rotation.x = -0.1;
    // Belt can hanging off the left flank: strap from the receiver side down to
    // the lidded box, with the belt stub climbing into the cover's left slot.
    m(0.012, 0.060, 0.070, dark, -0.038, -0.028, -0.22);
    m(0.072, 0.130, 0.160, can, -0.076, -0.078, -0.220);
    m(0.078, 0.022, 0.166, lid, -0.076, -0.010, -0.220);
    m(0.020, 0.070, 0.080, dark, -0.040, 0.017, -0.21);
    // Folding-leaf rear peep: base on the upper forging, protective ears, and
    // the aperture ring with its elevation slide nub forward of it.
    s(0.040, 0.016, 0.050, black, 0, 0.052, -0.03);
    for (const sx of [-1, 1]) s(0.008, 0.030, 0.014, black, sx * 0.021, 0.072, -0.03);
    ring(0.016, 0.011, black, 0, 0.076, -0.032);
    s(0.010, 0.008, 0.016, mid, 0, 0.063, -0.052);
    // Hooded front blade on a pedestal above the gas tube near the muzzle.
    p(0.016, 0.016, 0.030, mid, 0, 0.045, -0.78);
    s(0.026, 0.016, 0.034, black, 0, 0.060, -0.78);
    for (const sx of [-1, 1]) s(0.007, 0.030, 0.014, black, sx * 0.014, 0.080, -0.78).rotation.z = sx * -0.12;
    s(0.005, 0.026, 0.008, black, 0, 0.074, -0.78);
    return 0.99;
  },
  // MG4 — HK's belt-fed 5.56 light machine gun: a formed receiver under a
  // hinged feed-tray cover carrying the Picatinny rail, fed from the left off
  // a polymer ammo box with cases dumped out of the floor window; metal
  // charging handle folded flat on the right, quick-change barrel under a
  // stowed folding carry handle, grooved handguard hiding the folded bipod,
  // raked grip with ambidextrous selectors and a hinged polymer buttstock.
  // Bundeswehr green-brown polymer furniture over dark steel.
  mg4({ p, s, m, ring, shell, cyl, dark, mid, black }) {
    const poly = 0x474d3f, can = 0x3e4336, red = 0xb03a2e;
    // Formed receiver with the raised front trunnion housing the barrel mount.
    p(0.060, 0.092, 0.44, dark, 0, -0.002, -0.25);   // receiver y -.048..+.044
    p(0.068, 0.096, 0.10, mid, 0, -0.002, -0.51);    // front trunnion / barrel housing
    for (const sx of [-1, 1])                        // shallow stamped panel grooves
      p(0.004, 0.010, 0.40, mid, sx * 0.0305, 0.026, -0.25, true);
    // Hinged feed-tray cover on top with a full-length Picatinny rail; the
    // belt slot is inset down its left edge where the strip dives into the
    // feed, with the hinge strap at the trunnion end and the latch tab right.
    p(0.056, 0.016, 0.36, mid, 0, 0.050, -0.24);
    p(0.046, 0.010, 0.34, dark, 0, 0.059, -0.24);    // rail base plate
    for (let i = 0; i < 6; i++)                      // rail cross teeth
      p(0.048, 0.004, 0.012, black, 0, 0.066, -0.37 + i * 0.055, true);
    p(0.010, 0.008, 0.28, black, -0.024, 0.058, -0.24, true); // belt slot down the left edge
    p(0.012, 0.008, 0.030, dark, 0, 0.060, -0.40);   // hinge strap at the trunnion end
    p(0.012, 0.014, 0.020, mid, 0.016, 0.058, -0.075); // rear latch tab on the cover's right
    p(0.006, 0.014, 0.008, mid, 0.030, 0.066, -0.10);  // loading-indicator lever...
    p(0.005, 0.005, 0.006, red, 0.030, 0.075, -0.10);  // ...its chambered-round dot
    // Empty cases leave through a window in the receiver floor; a chute cover
    // sits on the right flank where the spent links dump.
    p(0.026, 0.006, 0.09, black, 0, -0.050, -0.19, true);
    p(0.006, 0.026, 0.070, mid, 0.032, -0.026, -0.19, true);
    // Metal charging handle folded flat against the right face of the receiver.
    p(0.010, 0.009, 0.052, mid, 0.036, 0.024, -0.11, true);
    p(0.009, 0.013, 0.016, dark, 0.037, 0.024, -0.085);
    // Quick-change barrel out of the trunnion collar: plain threaded muzzle at
    // the front end and the folding carry handle stowed flat along the top for
    // barrel swaps (rear hinge down on the handguard line, front clamp ahead).
    cyl(0.019, 0.028, dark, 0, 0.010, -0.560);       // trunnion mouth collar
    cyl(0.0145, 0.46, mid, 0, 0.010, -0.77);
    cyl(0.0165, 0.050, dark, 0, 0.010, -0.962);      // thread protector at the muzzle
    cyl(0.011, 0.004, black, 0, 0.010, -0.986);      // dark bore face flush with the tip
    p(0.010, 0.009, 0.26, dark, 0, 0.030, -0.71, true); // stowed carry-handle bar
    p(0.014, 0.020, 0.016, dark, 0, 0.028, -0.835);  // front clamp over the barrel
    p(0.016, 0.034, 0.018, dark, 0, 0.026, -0.575);  // rear hinge on the handguard line
    // Grooved polymer handguard around the middle stretch; the folded bipod
    // hangs off its underside collar with the legs tucked back under the
    // receiver like the real stowed position.
    p(0.056, 0.050, 0.27, poly, 0, -0.012, -0.70);
    for (const sx of [-1, 1]) {
      p(0.003, 0.010, 0.20, dark, sx * 0.0285, 0.002, -0.70, true);   // vent groove rows
      p(0.003, 0.010, 0.20, dark, sx * 0.0285, -0.020, -0.70, true);
    }
    p(0.026, 0.048, 0.044, dark, 0, -0.032, -0.585); // bipod collar under the handguard
    for (const sx of [-1, 1]) {                      // legs folded back along the bottom
      p(0.010, 0.010, 0.220, dark, sx * 0.014, -0.060, -0.46, true);
      p(0.013, 0.014, 0.018, mid, sx * 0.014, -0.062, -0.34, true);   // foot caps
    }
    // Trigger group sunk into the receiver underside: blade, guard bow and
    // the ambidextrous selector levers both sides above it (safe/full-auto).
    p(0.044, 0.050, 0.130, dark, 0, -0.052, -0.040);
    for (const sx of [-1, 1])
      p(0.008, 0.014, 0.024, mid, sx * 0.026, -0.045, -0.030);
    p(0.006, 0.034, 0.009, mid, 0, -0.072, -0.070);  // trigger blade
    p(0.030, 0.008, 0.060, dark, 0, -0.096, -0.064); // guard bow strap
    p(0.026, 0.032, 0.008, dark, 0, -0.080, -0.092); // guard front riser
    const grip = p(0.034, 0.095, 0.052, poly, 0, -0.098, -0.050);
    grip.rotation.x = -0.15;                         // slight rearward rake
    // Hinged polymer buttstock: hinge block with the fold-pin boss on the
    // left, straight tapered stock in shell(), metal pad and thin strut.
    p(0.052, 0.078, 0.050, dark, 0, -0.004, -0.010);
    p(0.014, 0.020, 0.020, mid, -0.030, 0.028, -0.005); // stock hinge pin boss, left
    shell(poly, [
      [0.012, 0.046, 0.078, -0.010, 0.35],
      [0.090, 0.042, 0.070, -0.012, 0.35],
      [0.160, 0.038, 0.064, -0.014, 0.35],
      [0.215, 0.036, 0.060, -0.016, 0.35]]);
    p(0.034, 0.072, 0.024, black, 0, -0.018, 0.226).rotation.x = -0.08; // butt pad
    p(0.010, 0.012, 0.150, dark, 0, -0.056, 0.085, true); // thin rear support strut
    // Folding aperture peep on the rail behind the feed cover: protective
    // ears around the ring, windage tab on the left of the base.
    s(0.038, 0.012, 0.050, black, 0, 0.070, -0.10);
    for (const sx of [-1, 1])
      s(0.008, 0.028, 0.014, black, sx * 0.020, 0.086, -0.10); // ears top +0.100
    ring(0.016, 0.010, black, 0, 0.080, -0.103);
    s(0.008, 0.009, 0.015, mid, -0.024, 0.070, -0.10);        // windage tab on the left
    // Fold-down front post on a pedestal near the muzzle end: ears and brow
    // hood it, tip level with the rear aperture.
    s(0.016, 0.028, 0.030, mid, 0, 0.036, -0.87);
    for (const sx of [-1, 1])
      s(0.006, 0.034, 0.012, black, sx * 0.011, 0.062, -0.87);
    s(0.016, 0.005, 0.012, black, 0, 0.080, -0.87);           // hood brow
    s(0.006, 0.036, 0.008, black, 0, 0.059, -0.87);           // post, tip +0.077
    // Belt box hanging off the left flank on its strap: lidded polymer can
    // with the strip climbing into the cover's slot; tagged through `m` so
    // the reload pulls it away as one unit.
    m(0.012, 0.056, 0.064, dark, -0.036, -0.028, -0.26, true);
    m(0.062, 0.115, 0.140, can, -0.072, -0.088, -0.26);
    m(0.066, 0.020, 0.146, dark, -0.072, -0.022, -0.26, true);
    m(0.018, 0.070, 0.060, dark, -0.028, 0.024, -0.25, true);
    return 0.99;
  },
      // Mk 14 Mod 0 EBR: the M14 action bedded in an aircraft-alloy chassis —
    // phosphate-steel receiver under a full-length toothed top rail, an open
    // four-rail foreend frame with rib rings leaving the heavy match barrel
    // exposed between them out to a birdcage flash hider. The operating rod runs
    // along the barrel's right flank through k so it strokes with the bolt;
    // the 20-round steel box mag tags through m; an M4-style raked polymer grip
    // and a telescoping chassis buttstock with cheek riser, adjustment slots and
    // rubber pad take the wood out of the silhouette. Modified M14 irons — fold-
    // down aperture rear between ears, hooded front blade on the gas-block tower
    // — ride the rail line via s and hide under any optic.
    m14({ p, s, m, k, shell, ring, cyl, dark, mid, black }) {
      const alu = 0x23262a;                    // anodized alloy chassis furniture
      // Receiver: phosphate-steel block y -.051..+.027, z +.02..-.44 with the
      // ejection port recessed into its right flank.
      p(0.052, 0.078, 0.46, dark, 0, -0.012, -0.21, true);    // matte phosphate, no gloss flare
      p(0.005, 0.030, 0.080, black, 0.027, 0.006, -0.30);   // ejection port recess
      // Full-length top rail plate over receiver and foreend, tooth row up to the
      // optic seat at y .047.
      p(0.046, 0.012, 0.80, dark, 0, 0.033, -0.46);
      for (let i = 0; i < 17; i++)
        p(0.044, 0.008, 0.015, dark, 0, 0.043, -0.09 - i * 0.045);
      // Open foreend frame around the barrel ahead of the receiver: solid chassis
      // bands at both ends tied by a bottom rail — the four-rail chassis layout,
      // with an open bay between the bands leaving the barrel visible.
      p(0.050, 0.010, 0.36, alu, 0, -0.038, -0.66);
      for (const z of [-0.50, -0.82])
        p(0.064, 0.076, 0.016, alu, 0, -0.002, z);
      // Heavy match barrel: root collar at the receiver face out to the flash
      // hider — body with three slot rows, crown ring and bore tip.
      cyl(0.020, 0.040, dark, 0, 0.006, -0.46);
      cyl(0.017, 0.56, mid, 0, 0.006, -0.76);
      cyl(0.021, 0.085, dark, 0, 0.006, -1.09);              // flash hider body
      for (const z of [-1.065, -1.095, -1.125])
        for (const sx of [-1, 1])
          p(0.010, 0.034, 0.014, black, sx * 0.018, 0.006, z);
      cyl(0.022, 0.014, dark, 0, 0.006, -1.140);             // crown ring
      // Gas block under the barrel at the front-sight station; operating rod up
      // its right flank, through k so the cycle anim strokes it rearward.
      p(0.024, 0.028, 0.050, dark, 0, -0.016, -0.95);
      k(0.013, 0.015, 0.66, mid, 0.027, 0.013, -0.60);       // rod along the flank
      k(0.016, 0.018, 0.040, mid, 0.029, 0.020, -0.26);      // tail at the receiver
      // 20-round steel box mag with floorplate lip and release paddle on the
      // left of the well; tagged through m so reload pulls it as one.
      m(0.046, 0.150, 0.105, mid, 0, -0.118, -0.27);
      m(0.052, 0.013, 0.112, dark, 0, -0.198, -0.27);
      p(0.008, 0.030, 0.016, mid, -0.029, -0.052, -0.19);    // mag release paddle
      // Trigger group under the rear: housing sunk into the belly, bow with
      // riser and blade, selector lever on the receiver's left flank.
      p(0.044, 0.054, 0.140, dark, 0, -0.062, -0.06);
      p(0.036, 0.010, 0.090, dark, 0, -0.098, -0.055, true);
      p(0.030, 0.024, 0.010, dark, 0, -0.086, -0.092, true);
      p(0.006, 0.028, 0.009, mid, 0, -0.088, -0.062);
      p(0.010, 0.016, 0.022, mid, -0.028, -0.030, -0.05);    // fire selector lever
      // M4-style raked polymer grip behind the trigger group.
      const grip = p(0.034, 0.100, 0.054, dark, 0, -0.102, -0.012);
      grip.rotation.x = -0.16;
      // Telescoping chassis buttstock: exposed alloy tube off the receiver into a
      // flared shell with cheek riser on top, adjustment slots down the sides
      // and a rubber pad raked to the heel.
      p(0.030, 0.034, 0.12, dark, 0, -0.020, 0.05);
      shell(dark, [
        [0.08, 0.038, 0.052, -0.016],
        [0.14, 0.042, 0.062, -0.022],
        [0.20, 0.046, 0.078, -0.030],
        [0.26, 0.042, 0.086, -0.038]]);
      p(0.028, 0.020, 0.100, alu, 0, 0.012, 0.17, true);       // cheek riser, matte polymer
      for (const z of [0.10, 0.13])
        for (const sx of [-1, 1])
          p(0.004, 0.012, 0.024, black, sx * 0.020, -0.018, z); // adjustment slots
      p(0.040, 0.098, 0.022, black, 0, -0.040, 0.276, true).rotation.x = -0.10;   // rubber pad
      // Modified M14 irons on the rail line: folding aperture rear between
      // protective ears with its elevation slide, hooded front blade on the
      // gas-block tower near the muzzle — both hidden under any optic. The
      // aperture straddles the eye line so the hole frames the sight picture.
      s(0.048, 0.014, 0.046, black, 0, 0.052, -0.12, true);   // matte rear sight base
      for (const sx of [-1, 1])
        s(0.008, 0.034, 0.016, black, sx * 0.020, 0.078, -0.12);
      ring(0.014, 0.0065, black, 0, 0.082, -0.123);
      s(0.010, 0.010, 0.014, mid, 0, 0.064, -0.134);         // elevation slide nub
      s(0.026, 0.026, 0.040, black, 0, 0.030, -0.95);        // front pedestal
      for (const sx of [-1, 1])
        s(0.006, 0.034, 0.014, black, sx * 0.013, 0.061, -0.95);
      s(0.006, 0.042, 0.008, dark, 0, 0.064, -0.952);        // blade, tip +.085 above the eye line
      return 1.16;
    },
  // CheyTac M200 Intervention: bolt-action long-range rifle on an angular
  // aluminum chassis with a full-length top rail of teeth; heavy fluted barrel
  // running through the slim bipod sleeve out to the wide multi-slot brake;
  // the .408 box mag just ahead of a Timney-style trigger group; raked grip;
  // retractable tube buttstock with cheek riser, rubber pad and monopod lug;
  // bolt handle works through k so the cycle anim cycles it. The real gun has
  // no mechanical sights at all — optics only, so no irons are built.
  intervention({ p, m, k, shell, cyl, dark, mid, black }) {
    const poly = 0x2c2f34;
    // Receiver: tall angular block y -.051..+.039, z +.03..-.47 with a recessed
    // ejection-port line down its right flank under the bolt.
    p(0.056, 0.090, 0.50, dark, 0, -0.006, -0.22);
    p(0.005, 0.028, 0.070, black, 0.027, 0.010, -0.33);
    // Full-length rail plate with a tooth row up to the optic seat at y .059.
    p(0.052, 0.012, 0.46, dark, 0, 0.045, -0.22);
    for (let i = 0; i < 21; i++)
      p(0.050, 0.008, 0.013, dark, 0, 0.055, 0.005 - i * 0.022);
    // Bolt handle: short arm out of the right receiver flank to a ball knob,
    // tagged through k so the bolt cycle pulls it back as one.
    k(0.052, 0.015, 0.020, mid, 0.058, 0.016, -0.34);
    k(0.021, 0.024, 0.024, dark, 0.086, 0.010, -0.34);
    // Heavy barrel with shallow longitudinal flute grooves on top and flanks,
    // through the slim bipod sleeve below out to the brake root.
    cyl(0.016, 0.44, mid, 0, 0.014, -0.69);
    cyl(0.019, 0.06, dark, 0, 0.014, -0.48);         // barrel-root collar at the receiver face
    p(0.007, 0.005, 0.42, black, 0, 0.028, -0.69);
    for (const sx of [-1, 1])
      p(0.005, 0.007, 0.42, black, sx * 0.015, 0.014, -0.69);
    cyl(0.013, 0.36, dark, 0, -0.026, -0.65);        // bipod sleeve
    p(0.030, 0.030, 0.046, dark, 0, -0.030, -0.76);  // bipod collar at its front
    for (const sx of [-1, 1]) {                      // legs folded back tight under it
      p(0.009, 0.009, 0.150, black, sx * 0.010, -0.042, -0.63);
      p(0.013, 0.013, 0.016, dark, sx * 0.010, -0.042, -0.545);
    }
    // Multi-slot muzzle brake: wide cylinder cut by three stations of radial
    // slots around its perimeter, capped by a crown ring and bore mouth.
    cyl(0.026, 0.115, dark, 0, 0.014, -0.955);
    for (const z of [-0.925, -0.955, -0.985]) {
      for (const sx of [-1, 1])
        p(0.010, 0.024, 0.016, black, sx * 0.023, 0.014, z);
      p(0.018, 0.010, 0.016, black, 0, 0.037, z);
      p(0.018, 0.010, 0.016, black, 0, -0.009, z);
    }
    cyl(0.027, 0.016, dark, 0, 0.014, -1.020);       // crown ring
    cyl(0.012, 0.020, black, 0, 0.014, -1.026);      // bore mouth
    // Detachable .408 box mag just ahead of the trigger group, with a floorplate
    // lip at its base; tagged through m so reload pulls it as one.
    m(0.046, 0.115, 0.140, mid, 0, -0.100, -0.24);
    m(0.052, 0.013, 0.148, dark, 0, -0.163, -0.24);
    p(0.008, 0.018, 0.016, mid, 0.030, -0.058, -0.30); // mag release on the right
    // Trigger group under the rear: housing, bow with riser and blade, and a
    // safety button on the housing's left flank.
    p(0.042, 0.052, 0.130, dark, 0, -0.062, -0.08);
    p(0.036, 0.010, 0.090, poly, 0, -0.098, -0.075, true);
    p(0.030, 0.024, 0.010, poly, 0, -0.082, -0.112, true);
    p(0.006, 0.026, 0.009, mid, 0, -0.088, -0.070);
    p(0.008, 0.016, 0.020, mid, -0.026, -0.055, -0.03);
    // Raked grip behind the trigger group.
    const grip = p(0.036, 0.105, 0.055, dark, 0, -0.102, 0.018);
    grip.rotation.x = -0.20;
    // Retractable tube buttstock: slim neck off the receiver widening to a
    // squared heel, with cheek riser on top, side adjustment slots and a
    // rubber pad plus monopod lug under the toe.
    shell(dark, [
      [0.035, 0.040, 0.056, -0.012],
      [0.085, 0.036, 0.062, -0.016],
      [0.140, 0.042, 0.082, -0.022],
      [0.200, 0.048, 0.096, -0.030],
      [0.250, 0.040, 0.082, -0.038]]);
    p(0.026, 0.022, 0.095, dark, 0, 0.030, 0.140);   // cheek riser
    for (const z of [0.07, 0.10])
      for (const sx of [-1, 1])
        p(0.004, 0.014, 0.026, black, sx * 0.018, -0.014, z); // adjustment slots
    p(0.036, 0.102, 0.022, black, 0, -0.036, 0.268).rotation.x = -0.05; // rubber pad
    p(0.012, 0.026, 0.020, dark, 0, -0.090, 0.235);  // monopod lug under the toe
    return 1.05;
  },
    // Barrett M82A1/M107: recoil-operated .50 BMG on a deep pressed-steel
  // receiver with a full-length toothed top rail running over the vented
  // forend; heavy smooth barrel out of the forend to the huge box brake —
  // two big rounded-square ports per side, crown ring and a protruding bore
  // tube at its front face. Bipod collar under the forend with legs folded
  // back along it; AK-style rock-in 10-round box mag ahead of the trigger
  // group (through m); FIRE/SAFE boss on the housing's left, raked grip;
  // bolt-carrier charging handle rides the right receiver flank through k.
  // Solid tapered buttstock with rubber pad and monopod lug under the toe.
  // Optics-only like the M200 — the built-in fixed scope owns the aim.
  barrett({ p, m, k, shell, cyl, dark, mid, black }) {
    // Receiver: deep steel block y -.063..+.043, z +.09..-.41; magwell boss
    // sunk into its belly where the box mag rocks in behind the release.
    p(0.062, 0.106, 0.50, dark, 0, -0.010, -0.16);
    p(0.054, 0.040, 0.20, dark, 0, -0.062, -0.27);   // magwell housing
    // Full-length rail plate over receiver and forend, tooth row up to the
    // optic seat at y .061.
    p(0.056, 0.013, 0.89, dark, 0, 0.0475, -0.345);
    for (let i = 0; i < 27; i++)
      p(0.052, 0.009, 0.015, dark, 0, 0.0565, 0.08 - i * 0.030);
    // Vented forend ahead of the receiver: staggered rows of oblong cooling
    // slots down each flank, bipod collar under its front with the legs
    // folded back tight along the bottom.
    p(0.056, 0.076, 0.48, dark, 0, 0.002, -0.55);
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 6; i++)
        p(0.008, 0.011, 0.036, black, sx * 0.0285, 0.024, -0.375 - i * 0.062);
      for (let i = 0; i < 5; i++)
        p(0.008, 0.011, 0.036, black, sx * 0.0285, 0.004, -0.406 - i * 0.062);
      p(0.013, 0.014, 0.018, mid, sx * 0.012, -0.055, -0.459); // folded foot caps
    }
    p(0.032, 0.034, 0.050, dark, 0, -0.048, -0.62);  // bipod collar
    for (const sx of [-1, 1]) {                      // legs folded back rearward
      p(0.009, 0.009, 0.170, black, sx * 0.012, -0.054, -0.545);
    }
    // Heavy barrel through a root collar at the forend face, out to the
    // muzzle brake: wide flat-sided block with two big port boxes per side,
    // then the crown ring and protruding bore tube on its front face.
    cyl(0.026, 0.040, dark, 0, 0.008, -0.795);
    cyl(0.021, 0.23, mid, 0, 0.008, -0.93);
    p(0.074, 0.084, 0.160, dark, 0, 0.008, -1.105); // brake body
    for (const z of [-1.065, -1.148])
      for (const sx of [-1, 1])
        p(0.010, 0.050, 0.046, black, sx * 0.034, 0.008, z); // side ports
    cyl(0.027, 0.018, dark, 0, 0.008, -1.195);      // crown ring
    cyl(0.013, 0.026, black, 0, 0.008, -1.217);     // protruding bore tube
    // Rock-in box mag with floorplate lip and a rear release lever on its
    // left; tagged through m so the reload pulls it as one.
    m(0.048, 0.140, 0.155, mid, 0, -0.126, -0.27);
    m(0.054, 0.014, 0.163, dark, 0, -0.201, -0.27);
    p(0.010, 0.030, 0.016, mid, -0.028, -0.090, -0.33);
    // Trigger group under the rear: housing sunk into the belly, guard bow
    // with riser and blade, FIRE/SAFE selector boss on its left flank.
    p(0.044, 0.052, 0.135, dark, 0, -0.075, -0.05);
    p(0.036, 0.010, 0.090, dark, 0, -0.104, -0.060, true);
    p(0.028, 0.026, 0.010, dark, 0, -0.096, -0.100, true);
    p(0.006, 0.030, 0.010, mid, 0, -0.088, -0.070);
    p(0.014, 0.016, 0.020, mid, -0.026, -0.062, -0.035); // FIRE/SAFE boss
    // Raked grip behind the trigger group.
    const grip = p(0.036, 0.108, 0.058, dark, 0, -0.104, 0.018);
    grip.rotation.x = -0.26;
    // Bolt-carrier charging handle: rod along the right receiver flank with
    // its knob aft, through k so the cycle anim slides it rearward per shot.
    k(0.010, 0.012, 0.20, mid, 0.0345, 0.026, -0.16);
    k(0.018, 0.020, 0.034, dark, 0.0345, 0.026, -0.052);
    // Solid tapered buttstock dropping to a squared heel: rubber pad on the
    // rear face and an adjustable-monopod lug under the toe.
    shell(dark, [
      [0.085, 0.052, 0.066, -0.014],
      [0.140, 0.056, 0.074, -0.018],
      [0.200, 0.050, 0.092, -0.026],
      [0.260, 0.044, 0.096, -0.034]]);
    p(0.034, 0.018, 0.100, dark, 0, 0.024, 0.175);   // cheek riser
    p(0.046, 0.100, 0.024, black, 0, -0.038, 0.276).rotation.x = -0.08; // rubber pad
    p(0.012, 0.026, 0.020, dark, 0, -0.095, 0.235);  // monopod lug under the toe
    return 1.22;
  },
  // HK USP45: nitrided-steel slide over a glass-filled polymer frame. The
  // slide is a plain angular block — square crown, flat flanks, diagonal
  // cocking serrations only at the REAR (no front ones), a shallow ejection
  // port and extractor claw on the right face; low three-dot Patridge irons
  // sit at its ends. The frame carries an oversized gloved-hand trigger bow
  // with the ambidextrous mag-release paddles tucked behind it, the long DA
  // trigger blade, the left-side safety/decocker lever and the enlarged rear-
  // extending slide-stop/takedown lever; the dust cover runs forward under the
  // barrel with its universal accessory grooves. The raked grip wears the
  // interchangeable-backstrap seam and swells to a heel where the single-stack
  // 12-rd mag (through m) bottoms on its floorplate, and the external DA/SA
  // hammer rests down as a low spur hugging the tang behind the slide.
  usp({ p, k, s, m, dark, mid, black }) {
    const steel = 0x2c2f33, poly = 0x24262a, inset = 0x17191c;
    // Slide: angular steel block, z +.015..-.222, top at .0625. Serrations and
    // port ride it through k so the recoil anim carries them.
    k(0.044, 0.050, 0.237, steel, 0, 0.0375, -0.1035);
    for (let i = 0; i < 7; i++) {                   // diagonal rear serrations
      const z = 0.006 - i * 0.0135;
      for (const side of [-1, 1])
        k(0.006, 0.036, 0.0055, inset, side * 0.020, 0.0375, z).rotation.x = -0.42;
      if (i < 3) k(0.036, 0.0045, 0.0055, inset, 0, 0.0622, z); // they wrap the crown
    }
    k(0.0045, 0.020, 0.056, inset, 0.0216, 0.043, -0.115);   // ejection port recess
    k(0.004, 0.010, 0.026, 0x3f434a, 0.0218, 0.047, -0.146); // extractor claw + indicator
    // Low three-dot Patridge irons at the slide ends, at house sight height
    // (~.081 tops): slim front blade on a low base, twin rear ears framing
    // the notch, light dots on the shooter-facing faces of both. Molded so the
    // matte finish keeps grazing sun from flaring the edges white.
    s(0.013, 0.008, 0.020, black, 0, 0.0645, -0.196, true);
    s(0.006, 0.016, 0.011, black, 0, 0.073, -0.196, true);
    s(0.004, 0.005, 0.002, 0xe8ebd5, 0, 0.0775, -0.1905);
    s(0.030, 0.008, 0.024, black, 0, 0.0655, -0.004, true);
    for (const side of [-1, 1]) {
      s(0.009, 0.014, 0.020, black, side * 0.0125, 0.0735, -0.004, true);
      s(0.002, 0.004, 0.003, 0xe8ebd5, side * 0.0125, 0.0765, 0.0075);
    }
    // Frame: polymer spine under the slide with the dust cover to the muzzle;
    // shallow accessory grooves down its flanks.
    p(0.041, 0.032, 0.196, poly, 0, -0.004, -0.118, true);
    for (const side of [-1, 1])
      p(0.0035, 0.008, 0.120, inset, side * 0.0214, -0.002, -0.150, true);
    // Oversized trigger bow: front riser from the dust cover down to a deep
    // bottom strap, then back into the grip; the long DA blade hangs in it.
    p(0.016, 0.036, 0.016, poly, 0, -0.030, -0.152, true);
    p(0.026, 0.010, 0.104, poly, 0, -0.048, -0.100, true);
    p(0.007, 0.044, 0.014, 0x33363b, 0, -0.026, -0.104).rotation.x = -0.15;
    // Ambidextrous mag-release paddles just behind the bow, shielded by it.
    for (const side of [-1, 1])
      p(0.008, 0.016, 0.024, inset, side * 0.0235, -0.012, -0.052, true);
    // Left-side controls: safety/decocker lever above the trigger and the
    // enlarged slide-stop/takedown lever extended rearward along the frame.
    p(0.012, 0.016, 0.034, dark, -0.0255, 0.001, -0.062).rotation.x = 0.30;
    p(0.010, 0.010, 0.078, dark, -0.0245, 0.007, -0.048);
    p(0.010, 0.014, 0.022, dark, -0.0245, 0.009, 0.002);
    // Beavertail tang behind the slide tail, flush with the slide underside so
    // no slot opens between them; the DA/SA hammer rests down, its spur a low
    // rear-leaning hook hugging the tang.
    p(0.039, 0.028, 0.046, poly, 0, -0.001, 0.022, true);
    p(0.015, 0.016, 0.010, 0x17191c, 0, 0.012, 0.034, true).rotation.x = -0.7;
    // Raked polymer grip with the backstrap seam across its front strap and a
    // palm swell bulge low on the back face.
    const gc = Math.cos(-0.22), gs = Math.sin(-0.22);
    p(0.036, 0.118, 0.060, poly, 0, -0.055, 0.006, true).rotation.x = -0.22;
    p(0.030, 0.004, 0.004, inset,
      0, -0.055 + 0.030 * gc - 0.031 * gs, 0.006 + 0.030 * gs + 0.031 * gc, true).rotation.x = -0.22;
    p(0.034, 0.052, 0.010, poly,
      0, -0.055 - 0.030 * gc + 0.036 * gs, 0.006 - 0.030 * gs + 0.036 * gc, true).rotation.x = -0.22;
    // Single-stack mag inside the grip through m so a reload drops it whole:
    // steel body up into the feed area, polymer floorplate lip at the heel.
    m(0.028, 0.104, 0.044, mid, 0, -0.060, 0.012).rotation.x = -0.22;
    m(0.033, 0.013, 0.056, black, 0, -0.117, 0.024).rotation.x = -0.22;
    return 0.238;
  },
    // IMI/Magnum Research Desert Eagle Mark VII: the oversized gas-operated
    // magnum hand cannon — a huge rectangular slide with chunky diagonal cocking
    // serrations on the rear flanks, a big right-side ejection port, low rounded
    // irons and an external hammer hooked over the beavertail tang. The steel
    // frame runs a long dust cover to just short of the muzzle (the shared barrel
    // cap shows the exposed crown), carries ambidextrous thumb safeties and a
    // left slide-stop lever, and drops the famously deep stippled grip with its
    // flared magwell; the .50AE box hangs through m.
    deagle({ p, k, s, m, dark, mid, black }) {
      const steel = 0x31353b, frame = 0x2a2d31, inset = 0x16181b;
      // Slide: one huge slab, z +.020..-.248, top at .070. The whole body is
      // molded matte parkerized steel — the wide flat top flares pure white
      // under grazing sun otherwise (the M14 lesson). Serrations, port and
      // extractor ride it through k so the recoil anim carries them.
      k(0.060, 0.062, 0.268, steel, 0, 0.039, -0.114, true);
      for (let i = 0; i < 5; i++) {                   // coarse diagonal serrations — at the
        const z = 0.004 - i * 0.024;                  // hip angle the flank views edge-on,
        for (const side of [-1, 1])                   // so only wide proud bands survive it
          k(0.014, 0.052, 0.005, inset, side * 0.026, 0.039, z, true).rotation.x = -0.45;
      }
      k(0.005, 0.030, 0.060, inset, 0.0298, 0.037, -0.116, true);   // ejection port recess
      k(0.0045, 0.011, 0.030, 0x3f434a, 0.0300, 0.052, -0.148);     // extractor claw
      // Low rounded irons at the house sight height: slim front blade raised so
      // its tip clears the rear ears' eye line like the M14 pattern — aiming then
      // puts a real post in the notch instead of an empty hole — twin rear ears
      // framing it, white dots on the shooter-facing faces of both. Molded so
      // grazing sun never flares them.
      s(0.016, 0.010, 0.024, black, 0, 0.073, -0.230, true);
      s(0.007, 0.018, 0.012, black, 0, 0.083, -0.230, true);
      s(0.004, 0.005, 0.002, 0xe8ebd5, 0, 0.084, -0.2235);
      s(0.034, 0.010, 0.026, black, 0, 0.0725, -0.008, true);
      for (const side of [-1, 1]) {
        s(0.010, 0.013, 0.022, black, side * 0.013, 0.0765, -0.008, true);
        s(0.003, 0.004, 0.002, 0xe8ebd5, side * 0.013, 0.0775, 0.0045);
      }
      // Frame: matte steel dust cover to just short of the muzzle, the big
      // rounded trigger bow with its long single-action blade, and hammer
      // housing under the slide tail. Controls sit on the frame flank below the
      // slide line, only a sliver proud like the real levers.
      p(0.052, 0.022, 0.250, frame, 0, -0.003, -0.117, true);
      p(0.018, 0.040, 0.018, frame, 0, -0.030, -0.156, true);
      p(0.032, 0.013, 0.110, frame, 0, -0.052, -0.100, true);
      p(0.009, 0.052, 0.016, 0x3a3e44, 0, -0.028, -0.104).rotation.x = -0.15;
      // Ambidextrous thumb safeties just above the bow; the slide stop rides the
      // left flank with its thumb pad behind it, both tucked under the slide edge.
      for (const side of [-1, 1])
        p(0.008, 0.013, 0.024, dark, side * 0.027, -0.003, -0.070, true);
      p(0.006, 0.008, 0.075, dark, -0.026, -0.005, -0.052, true);
      p(0.006, 0.011, 0.016, dark, -0.026, -0.004, -0.008, true);
      // Beavertail tang behind the slide tail; the hammer rests down as a low
      // rounded spur hooking back over it.
      p(0.048, 0.030, 0.052, frame, 0, -0.001, 0.022, true);
      p(0.018, 0.016, 0.018, 0x3a3e44, 0, 0.006, 0.030, true).rotation.x = -0.55;
      p(0.014, 0.026, 0.012, 0x3a3e44, 0, 0.020, 0.041, true).rotation.x = -0.95;
      // The huge deep grip: molded stipple down the whole panel, a palm swell
      // bulge low on the back face and a flared magwell heel at the bottom.
      const gc = Math.cos(-0.26), gs = Math.sin(-0.26);
      p(0.044, 0.152, 0.080, frame, 0, -0.070, 0.002, true).rotation.x = -0.26;
      p(0.040, 0.062, 0.012, inset,
        0, -0.070 - 0.035 * gc + 0.045 * gs, 0.002 - 0.035 * gs + 0.045 * gc, true).rotation.x = -0.26;
      p(0.050, 0.020, 0.088, frame, 0, -0.143, 0.0215, true).rotation.x = -0.26;
      // The .50AE box inside the grip through m so a reload drops it whole:
      // steel body up into the feed area, floorplate lip at the heel.
      m(0.036, 0.140, 0.062, mid, 0, -0.078, 0.006).rotation.x = -0.26;
      m(0.044, 0.018, 0.074, black, 0, -0.150, 0.024).rotation.x = -0.26;
      return 0.273;
    },
  // Glock 18 / G18C: the select-fire machine pistol on a slim polymer frame —
  // striker-fired, so there is no hammer or beavertail anywhere and the steel
  // slide rides over the frame with its tail nearly flush. Its tell from any angle
  // is the fire-selector lever jutting from the left flank just above the trigger,
  // plus the ambidextrous mag-release paddles behind the big rounded guard and a
  // small slide-stop tab on the frame line under the slide. Coarse cocking
  // serrations cluster only over the forward flanks of the slide — Glock style,
  // never at the rear like a Beretta. Low three-dot white-dot irons at house
  // height: slim front blade near the muzzle end, twin dovetail ears framing the
  // notch off the slide tail. The upright grip is the polymer slab with its seam
  // over the guard, a low palm swell and a flared heel lip; the extended 33-round
  // stick mag hangs through m with its floorplate proud under the heel, as it sits
  // on the real gun. Matte jet-black steel slide over matte-black molded polymer.
  g18({ p, k, s, m, mid, black }) {
    const steel = 0x24262b, poly = 0x212429, inset = 0x15171a, glint = 0x3c4046;
    // Slide: slim flat-topped slab through k so the recoil anim carries it whole —
    // top .062, bottom .024, z +.014..-.224. Six serration slivers per flank lean
    // across the forward third like the real slide; shallow ejection-port recess
    // with its extractor claw on the right face, hidden from our angle anyway.
    k(0.040, 0.038, 0.238, steel, 0, 0.043, -0.105, true);
    for (let i = 0; i < 6; i++) {
      const z = -0.216 + i * 0.009;
      for (const side of [-1, 1])
        k(0.004, 0.030, 0.005, inset, side * 0.019, 0.043, z, true).rotation.x = -0.28;
    }
    k(0.004, 0.020, 0.054, inset, 0.0196, 0.050, -0.118, true);   // ejection port recess
    k(0.0035, 0.009, 0.022, glint, 0.0197, 0.053, -0.094);        // extractor claw
    // Low three-dot irons at house height (~.0805 tops): slim front blade on a low
    // base near the muzzle end, twin ears framing the notch off the slide tail,
    // white dots on the shooter-facing faces of both. Molded so grazing sun never
    // flares them white.
    s(0.013, 0.007, 0.020, black, 0, 0.0645, -0.206, true);
    s(0.006, 0.015, 0.010, black, 0, 0.0725, -0.206, true);
    s(0.004, 0.004, 0.002, 0xe8ebd5, 0, 0.0760, -0.2005);
    s(0.031, 0.008, 0.025, black, 0, 0.066, -0.008, true);
    for (const side of [-1, 1]) {
      s(0.009, 0.014, 0.020, black, side * 0.0125, 0.0735, -0.008, true);
      s(0.002, 0.004, 0.003, 0xe8ebd5, side * 0.0125, 0.0765, 0.003);
    }
    // Frame: matte polymer slab under the slide with its dust cover ending a hair
    // short of the muzzle face and the backstrap rising just past the slide tail —
    // no hammer housing anywhere. The big rounded trigger guard drops from a front
    // riser to a deep bottom strap running back into the grip; the short curved
    // trigger blade hangs in the loop with only its plunger face showing.
    p(0.037, 0.030, 0.240, poly, 0, 0.009, -0.097, true);         // z +.023..-.217
    p(0.016, 0.034, 0.016, poly, 0, -0.021, -0.146, true);
    p(0.027, 0.010, 0.092, poly, 0, -0.042, -0.100, true);
    p(0.006, 0.036, 0.012, 0x33363b, 0, -0.021, -0.098).rotation.x = -0.15;
    // Left-flank controls: the G18 fire-selector lever above the trigger (its one
    // visual difference from a plain Glock), the ambidextrous mag-release paddles
    // behind the bow and the small slide-stop tab riding under the slide line. No
    // manual safety — this gun has only its trigger blade.
    p(0.003, 0.010, 0.024, glint, -0.0205, 0.006, -0.066, true).rotation.z = 0.18;
    for (const side of [-1, 1])
      p(0.006, 0.014, 0.022, inset, side * 0.0205, -0.002, -0.048, true);
    p(0.003, 0.007, 0.028, glint, -0.0205, 0.016, -0.028, true);  // slide-stop tab
    // Upright polymer grip: seam where the front and back straps meet over the
    // guard, a palm swell low on the back face and the flared heel lip that beds
    // the long mag's baseplate. Rake kept shallow — Glocks stand more upright than
    // a 1911 or a Deagle.
    const gc = Math.cos(-0.18), gs = Math.sin(-0.18);
    p(0.035, 0.112, 0.056, poly, 0, -0.054, -0.004, true).rotation.x = -0.18;
    p(0.030, 0.004, 0.004, inset,
      0, -0.054 + 0.026 * gc + 0.030 * gs, -0.004 + 0.026 * gs - 0.030 * gc, true).rotation.x = -0.18;
    p(0.033, 0.050, 0.010, poly,
      0, -0.054 - 0.026 * gc + 0.030 * gs, -0.004 - 0.026 * gs + 0.030 * gc, true).rotation.x = -0.18;
    p(0.040, 0.018, 0.060, poly, 0, -0.110, 0.008, true).rotation.x = -0.18; // heel flare lip
    // Extended 33-round stick mag inside the grip through m so a reload drops it
    // whole: polymer body up into the feed area and its floorplate + basepad
    // hanging proud under the heel — the long-mag silhouette the G18 is known for.
    m(0.028, 0.146, 0.042, mid, 0, -0.076, 0.002).rotation.x = -0.18;
    m(0.033, 0.020, 0.056, black, 0, -0.156, 0.010).rotation.x = -0.18;
    return 0.24;
  },
    // Franchi SPAS-12: all-black combat shotgun — stamped steel receiver with
    // a folded charging-handle slot along its left top and a stock hinge block
    // at the rear, a huge ribbed polymer pump forend wrapping the mag tube just
    // ahead of it (through k so the cycle anim pulls them as one), and the
    // iconic perforated sheet-metal heat shield shroud over the barrel running
    // to a collar band short of the muzzle. Skeletonized folding steel stock
    // extended behind the hinge with rubber pad and its trademark J-hook;
    // exposed knurled magazine-tube cap and crown at the tip; hooded front
    // blade near the shroud collar and ear-shielded aperture peep on the
    // receiver top, both hidden under any optic.
    spas12({ p, s, k, ring, shell, cyl, dark, mid, black }) {
      const poly = 0x2c2f34;
      // Receiver: flat-topped steel box, y -.032..+.032, z +.06..-.26.
      p(0.054, 0.064, 0.32, dark, 0, 0, -0.10);
      // Folded non-reciprocating charging handle riding a slot down the left top.
      p(0.018, 0.005, 0.14, black, -0.013, 0.0325, -0.15);
      p(0.013, 0.010, 0.040, mid, -0.013, 0.036, -0.095);
      // Stock hinge block at the rear; deployed skeleton arm behind it.
      p(0.042, 0.048, 0.046, dark, 0, -0.004, 0.078);
      shell(dark, [
        [0.096, 0.030, 0.026, -0.014],
        [0.150, 0.028, 0.024, -0.014],
        [0.205, 0.032, 0.042, -0.012],
        [0.240, 0.034, 0.058, -0.010]]);
      for (const sx of [-1, 1])                       // lightening-slot hints on the arm
        for (const z of [0.125, 0.175])
          p(0.006, 0.016, 0.028, black, sx * 0.014, -0.014, z);
      p(0.030, 0.066, 0.022, black, 0, -0.014, 0.253).rotation.x = 0.05; // rubber pad
      p(0.016, 0.046, 0.018, dark, 0, -0.060, 0.236); // J-hook stub under the toe
      p(0.016, 0.014, 0.052, dark, 0, -0.082, 0.214); // hook bar curving forward
      // Trigger group under the rear: housing, bow with blade, cross-bolt safety.
      p(0.044, 0.050, 0.115, dark, 0, -0.056, -0.035);
      p(0.036, 0.009, 0.084, poly, 0, -0.092, -0.028, true);
      p(0.030, 0.028, 0.010, poly, 0, -0.076, -0.058, true);
      p(0.006, 0.028, 0.009, mid, 0, -0.074, -0.018);
      p(0.010, 0.013, 0.030, mid, -0.027, -0.064, -0.048);
      // Raked molded grip with finger grooves on its front strap.
      const grip = p(0.032, 0.096, 0.050, poly, 0, -0.104, 0.028);
      grip.rotation.x = -0.24;
      const gc = Math.cos(-0.24), gs = Math.sin(-0.24);
      for (const yl of [0.012, -0.008, -0.028]) {
        const ridge = p(0.026, 0.007, 0.010, poly,
          0, -0.104 + yl * gc - 0.031 * gs, 0.028 + yl * gs + 0.031 * gc);
        ridge.rotation.x = -0.24;
      }
      // Huge ribbed polymer pump forend wrapping the mag tube right ahead of the
      // receiver — all tagged through k so the cycle anim pulls it back as one.
      k(0.058, 0.074, 0.19, poly, 0, -0.030, -0.35);
      for (const z of [-0.286, -0.310, -0.334, -0.358, -0.382, -0.406, -0.430])
        k(0.061, 0.080, 0.011, poly, 0, -0.030, z);   // dense transverse grip grooves
      // Barrel out of the forend/shroud to a dark crown; mag tube beneath it
      // ending in its knurled cap at the tip.
      cyl(0.0115, 0.47, dark, 0, 0.016, -0.485);          // black barrel to z -.72
      cyl(0.0130, 0.020, black, 0, 0.016, -0.712);        // muzzle crown ring
      cyl(0.0115, 0.45, dark, 0, -0.026, -0.475);         // mag tube
      cyl(0.0165, 0.045, dark, 0, -0.026, -0.695);        // knurled mag cap
      p(0.017, 0.004, 0.040, dark, 0, -0.043, -0.695);  // cap sling lip
      // Perforated sheet-metal heat shield: wide flat-topped box over barrel and
      // tube from just ahead of the forend to a collar band short of the muzzle,
      // with rows of vent-slot hints on its top and flanks.
      p(0.054, 0.086, 0.170, dark, 0, -0.012, -0.535);  // shroud body z -.62..-.45
      for (const z of [-0.492, -0.522, -0.552, -0.582]) {
        p(0.034, 0.004, 0.012, black, 0, 0.0295, z);     // top vent slots, flush
        for (const sx of [-1, 1])
          p(0.004, 0.030, 0.012, black, sx * 0.0285, -0.006, z); // side slots
      }
      p(0.052, 0.070, 0.018, mid, 0, -0.004, -0.630);   // collar band at its front
      // Irons at the eye line, all hidden under any optic: hooded front blade on
      // the collar and an ear-shielded aperture peep on the receiver top.
      s(0.022, 0.012, 0.028, black, 0, 0.035, -0.600);  // front base on the collar
      for (const sx of [-1, 1])
        s(0.005, 0.034, 0.012, black, sx * 0.017, 0.058, -0.600).rotation.z = sx * -0.10; // hood ears, outside the peep window
      s(0.005, 0.040, 0.007, dark, 0, 0.068, -0.602);   // hooded blade, tip inside the aperture
      s(0.034, 0.016, 0.040, black, 0, 0.048, -0.010);  // peep base on receiver top
      for (const sx of [-1, 1])
        s(0.007, 0.028, 0.012, black, sx * 0.021, 0.072, -0.010); // protective ears
      ring(0.0145, 0.010, black, 0, 0.082, -0.013);     // aperture ring
      return 0.72;
    },
    r870({ p, s, k, ring, shell, cyl, dark, mid, black }) {
      const poly = 0x2f3236;
      // Parkerized steel receiver with the MCS top rail: plate over a full-length
      // tooth row, hinged ejection-port cover on the right, floorplate and
      // loading gate under the belly.
      p(0.050, 0.060, 0.31, dark, 0, 0.002, -0.095);    // receiver y -.028..+.032
      p(0.046, 0.010, 0.30, dark, 0, 0.037, -0.095);    // rail plate, top .042
      for (let i = 0; i < 15; i++)                      // teeth to the optic seat
        p(0.048, 0.007, 0.012, dark, 0, 0.0455, 0.036 - i * 0.020);
      p(0.005, 0.030, 0.098, black, 0.0275, 0.008, -0.145);   // port recess line
      p(0.006, 0.032, 0.096, dark, 0.029, 0.008, -0.145);      // hinged dust cover
      p(0.008, 0.008, 0.012, dark, 0.030, 0.026, -0.175);     // hinge nubs
      p(0.054, 0.009, 0.13, dark, 0, -0.031, -0.155);         // floorplate
      p(0.020, 0.005, 0.032, mid, 0, -0.036, -0.205);         // loading-gate door
      // Trigger group under the rear: bow with blade, and the cross-button
      // safety seated on the tang behind it.
      p(0.034, 0.009, 0.082, poly, 0, -0.056, 0.010, true);   // guard bow
      p(0.030, 0.030, 0.010, poly, 0, -0.040, -0.028, true);  // bow front riser
      p(0.006, 0.026, 0.009, mid, 0, -0.044, -0.018);         // trigger blade
      p(0.016, 0.007, 0.030, mid, 0, -0.032, 0.030);          // safety button
      // Cylinder-bore barrel out of the trunnion; the tube runs beneath it to a
      // knurled magazine cap just short of the muzzle crown.
      cyl(0.0125, 0.46, mid, 0, 0.028, -0.49);
      cyl(0.0130, 0.016, dark, 0, 0.028, -0.712);             // muzzle crown
      cyl(0.0115, 0.42, mid, 0, -0.032, -0.46);               // magazine tube
      cyl(0.0155, 0.038, mid, 0, -0.032, -0.655);             // knurled mag cap
      p(0.017, 0.004, 0.040, dark, 0, -0.049, -0.655);        // cap sling lip
      // Ribbed polymer pump sleeve riding the tube on steel action bars — all
      // tagged through k so the cycle anim pulls them as one unit.
      for (const sx of [-1, 1])
        k(0.007, 0.010, 0.105, mid, sx * 0.017, -0.026, -0.30); // action bars
      cyl(0.026, 0.155, poly, 0, -0.030, -0.43);               // pump sleeve
      for (const z of [-0.372, -0.398, -0.424, -0.450, -0.476])
        cyl(0.0275, 0.008, poly, 0, -0.030, z);                // grip ribs
      // One-piece black synthetic buttstock: raked wrist under the receiver,
      // palm swell rising to a squared heel on its rubber pad.
      shell(dark, [
        [0.030, 0.034, 0.052, -0.010],
        [0.070, 0.038, 0.078, -0.026],
        [0.120, 0.042, 0.082, -0.022],
        [0.180, 0.048, 0.094, -0.026],
        [0.235, 0.044, 0.086, -0.028]]);
      p(0.014, 0.084, 0.028, black, 0, -0.028, 0.249).rotation.x = -0.06; // heel pad
      // Ghost-ring rifle sights at the eye line: adjustable peep with protective
      // ears and slide nub on the rail's rear end, hooded front blade near the
      // muzzle — both hidden under any optic.
      s(0.032, 0.014, 0.036, black, 0, 0.056, 0.005);          // peep base on teeth
      for (const sx of [-1, 1])
        s(0.007, 0.032, 0.012, black, sx * 0.019, 0.078, 0.005); // protective ears
      ring(0.0145, 0.010, black, 0, 0.082, 0.003);             // aperture ring
      s(0.008, 0.008, 0.014, mid, 0, 0.066, -0.014);           // windage slide nub
      s(0.024, 0.012, 0.030, black, 0, 0.046, -0.640);         // front base on barrel
      for (const sx of [-1, 1])
        s(0.005, 0.034, 0.012, black, sx * 0.011, 0.070, -0.640).rotation.z = sx * -0.10; // hood ears
      s(0.005, 0.030, 0.007, dark, 0, 0.070, -0.642);          // hooded blade
      return 0.75;
    },
  // Atchisson Assault Shotgun / AA-12: the original full-auto 12 gauge —
  // one long boxy blued receiver with a recessed side plate and a
  // non-reciprocating top charging knob, its integral fixed buttstock
  // flowing straight off the rear without a separate wrist; thin stainless
  // barrel out of a root collar to a plain crown; the 8-round stick mag
  // dropping from the belly just forward of the trigger group with its own
  // floorplate; raked grip with checkered wood side panels; hooded front
  // post near the barrel root and an aperture peep at the rear third.
  aa12({ p, s, m, ring, shell, cyl, dark, mid, wood, black }) {
    const steel = 0x8d9298;
    // Long boxy receiver: flat top for the sights, recessed panel down its
    // left flank. y -.044..+.044, z -.46..+.12.
    p(0.056, 0.088, 0.58, dark, 0, 0, -0.17);
    p(0.005, 0.030, 0.29, black, -0.028, 0.012, -0.17);
    // Non-reciprocating charging knob on the top centerline, mid-receiver.
    p(0.018, 0.018, 0.036, black, 0, 0.053, -0.27);
    // Barrel: root collar stepping down to a thin stainless tube with a dark
    // crown ring flush at the muzzle tip.
    cyl(0.020, 0.060, steel, 0, 0.008, -0.47);
    cyl(0.012, 0.24, steel, 0, 0.008, -0.61);
    cyl(0.0125, 0.020, dark, 0, 0.008, -0.718);
    // 8-round stick mag hanging from the belly with a floorplate lip at its
    // base; release button on the right flank behind the well.
    m(0.048, 0.170, 0.082, mid, 0, -0.129, -0.20);
    m(0.054, 0.014, 0.090, dark, 0, -0.207, -0.20);
    p(0.008, 0.020, 0.016, mid, 0.031, -0.052, -0.14);
    // Trigger group under the rear half: bow with blade and a safety button
    // on the housing's left flank.
    p(0.040, 0.050, 0.130, dark, 0, -0.060, -0.02);
    p(0.034, 0.009, 0.082, black, 0, -0.096, 0.008, true);
    p(0.030, 0.026, 0.010, black, 0, -0.084, -0.026, true);
    p(0.006, 0.026, 0.009, mid, 0, -0.086, -0.016);
    p(0.008, 0.012, 0.020, mid, -0.025, -0.052, 0.02);
    // Raked grip with the checkered wood side panels of the real furniture.
    const grip = p(0.036, 0.105, 0.055, dark, 0, -0.105, 0.045);
    grip.rotation.x = -0.20;
    p(0.005, 0.062, 0.034, wood, -0.019, -0.100, 0.042);
    p(0.005, 0.062, 0.034, wood, 0.019, -0.100, 0.042);
    // Integral buttstock: the receiver section width carrying on and away to
    // a squared heel pad, belly rising toward it like the prototype's solid
    // one-piece butt.
    shell(dark, [
      [0.12, 0.056, 0.088, 0.000],
      [0.17, 0.054, 0.084, -0.003],
      [0.23, 0.050, 0.080, -0.006],
      [0.30, 0.046, 0.084, -0.012]]);
    p(0.030, 0.082, 0.024, black, 0, -0.016, 0.315).rotation.x = -0.06;
    // Irons at the eye line: hooded front post on a pedestal near the barrel
    // root, aperture peep with protective ears and windage nub at the rear
    // third of the top — both hidden under any optic.
    s(0.026, 0.014, 0.034, black, 0, 0.051, -0.35);
    for (const sx of [-1, 1])
      s(0.006, 0.034, 0.012, black, sx * 0.013, 0.072, -0.35).rotation.z = sx * -0.10;
    s(0.005, 0.026, 0.008, dark, 0, 0.069, -0.352);
    s(0.032, 0.014, 0.036, black, 0, 0.051, -0.05);
    for (const sx of [-1, 1])
      s(0.007, 0.032, 0.012, black, sx * 0.019, 0.073, -0.05);
    ring(0.0145, 0.010, black, 0, 0.080, -0.053);
    s(0.008, 0.008, 0.014, mid, 0, 0.062, -0.074);
    return 0.72;
  },
};

// Models own their geometry and materials, but share the flash and camo maps.
let holstering = null;
function disposeWeapon(model) {
  vmRoot.remove(model);
  model.traverse(part => {
    part.geometry?.dispose();
    if (part.material && part.material !== Graphics.flash) part.material.dispose();
  });
}

function releaseViewModel() {
  if (holstering) disposeWeapon(holstering.model);
  if (vmGun) disposeWeapon(vmGun);
  holstering = vmGun = null;
}

function buildViewModel(w, switching = false) {
  if (switching && vmGun && !holstering) {
    holstering = { model:vmGun, position:vmGun.position.clone(), rotation:vmGun.rotation.clone() };
    vmGun.userData.flash.visible = false;
    const laser = vmGun.userData.laser;
    if (laser) laser.beam.visible = laser.dot.visible = false;
  } else releaseViewModel();
  // #16c: the tomahawk is its own held viewmodel (an axe + one fist), built
  // apart from the gun machinery — no sights/mag/attachments. axeBody groups
  // the hatchet so it can hide while the axe is out (thrown, mag 0).
  if (w.model === 'tomahawk') { vmGun = buildAxeViewModel(); vmRoot.add(vmGun); return; }
  const g = new THREE.Group();
  // camo (#9e + #camos): while camoOn, a patterned camo owns the surface —
  // its painted tile at a fixed world size replaces both the shade ramp and
  // the grain map; gold keeps the luminance ramp plus grain. Cleared after
  // the base gun so mounted attachments (optic, foregrip) stay black.
  const camoId = w.attachments && w.attachments.find(id => VM_CAMOS[id]);
  let camoOn = camoId ? VM_CAMOS[camoId] : null;
  // Per-part wrap offsets so neighbouring parts never line their tiles up.
  const camoOff = (x, y, z) => [camoFrac((x + z) * 3.7), camoFrac((y - z) * 2.9)];
  const mat = (c, molded = false) => {
    const material = new THREE.MeshPhongMaterial({
      color: camoOn ? (camoOn.pattern ? 0xffffff : camoShade(c, camoOn.shades)) : c,
      map: camoOn?.pattern ? camoTexture(camoId) : finishGrain(molded),
      specular: molded ? (c === black ? 0x080809 : 0x1c1d19) : 0x42464c,
      shininess: molded ? 15 : 48,
      bumpMap: molded ? finishGrain(true) : null,
      bumpScale: .0006,
    });
    if (camoOn?.finish) { material.specular.setHex(camoOn.finish.specular); material.shininess = camoOn.finish.shininess; }
    return material;
  };
  const shell = (color, sections) => {
    const geometry = Graphics.shell(sections);
    if (camoOn?.pattern) {
      const [ox, oy] = camoOff(sections[0][0], sections[0][3] || 0, 0);
      camoShellUV(geometry, sections, camoOn.tile, ox, oy);
    }
    g.add(new THREE.Mesh(geometry, mat(color, true)));
  };
  const part = (wd, h, d, c, x, y, z, molded = false) => {
    const geometry = Graphics.bevel(wd,h,d);
    if (camoOn?.pattern) { const [ox, oy] = camoOff(x, y, z); camoBoxUV(geometry, wd, h, d, camoOn.tile, ox, oy); }
    const material = mat(c,molded);
    if (!camoOn && (c===wood || c===0x7d351f || c===0x562416)) {
      const {position,normal,uv}=geometry.attributes;
      // Run the grain along the stock or down the grip, including bevels.
      for(let i=0;i<position.count;i++) {
        const a=position.getX(i)/wd, b=position.getY(i)/h, f=position.getZ(i)/d;
        const face=Math.abs(normal.getX(i))>.5;
        uv.setXY(i,.5+(d>h?f:b),.5+(face?(d>h?b:f):a));
      }
      material.map=stockGrain();
      material.color.multiplyScalar(1.13);
      material.specular.setHex(0x2e211a);
      material.shininess=28;
    }
    // Rubbed edges catch light on blued and parkerized parts. Use the
    // bevel normals so broad faces retain their original finish and camo.
    // Painted surfaces wear to base coat, not bright steel, so pattern
    // camos skip the vertex wear.
    const red=c>>16, blue=c&255;
    if (!molded && !camoOn?.pattern && red<105 && Math.abs(red-blue)<18 && Math.min(wd,h,d)>.005) {
      const normal=geometry.attributes.normal;
      const shades=new Float32Array(normal.count*3);
      for(let i=0;i<normal.count;i++) {
        const face=Math.max(Math.abs(normal.getX(i)),Math.abs(normal.getY(i)),Math.abs(normal.getZ(i)));
        const wear=1+(1-face)*(.55+.32*Math.sin(i*13+x*97+y*71+z*52));
        shades.fill(wear,3*i,3*i+3);
      }
      geometry.setAttribute('color',new THREE.BufferAttribute(shades,3));
      material.vertexColors=true;
    }
    const m = new THREE.Mesh(geometry,material);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  // Cylinder helpers apply camo UVs too: u wraps the circumference and v runs
  // the length in real meters so tiles keep one world size on any radius.
  const cylUV = (geometry, r, l, x, y, z) => {
    if (camoOn?.pattern) { const [ox, oy] = camoOff(x, y, z); camoCylUV(geometry, r, l, camoOn.tile, ox, oy); }
  };
  const cyl = (r, l, c, x, y, z) => {
    const geometry = new THREE.CylinderGeometry(r, r, l, 20);
    cylUV(geometry, r, l, x, y, z);
    const m = new THREE.Mesh(geometry, mat(c));
    m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const vcyl = (r, l, c, x, y, z) => {
    const geometry = new THREE.CylinderGeometry(r, r, l, 20);
    cylUV(geometry, r, l, x, y, z);
    const m = new THREE.Mesh(geometry, mat(c));
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const tube = (r, l, c, x, y, z) => {
    const material = mat(c);
    material.side = THREE.DoubleSide;
    const geometry = new THREE.CylinderGeometry(r, r, l, 14, 1, true);
    cylUV(geometry, r, l, x, y, z);
    const m = new THREE.Mesh(geometry, material);
    m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const irons = [];
  const sight = (...a) => { const m = part(...a); irons.push(m); return m; };
  const sightRing = (outer, inner, c, x, y, z) => {
    // Revolve the beveled aperture around the bore, retaining the clear radius.
    const lip = (outer-inner)*.22;
    const profile = [[outer,-.004],[outer,.002],[outer-lip,.003],
      [inner+lip,.003],[inner,.002],[inner,-.004],[outer,-.004]];
    const geo = new THREE.LatheGeometry(profile.map(([r,z])=>new THREE.Vector2(r,z)),40);
    geo.rotateX(Math.PI/2);
    const m = new THREE.Mesh(geo, mat(c));
    m.position.set(x, y, z);
    g.add(m);
    irons.push(m);
    return m;
  };
  const opticObstructions = [];
  const opticClearance = (...a) => { const m = part(...a); opticObstructions.push(m); return m; };
  const builtinGrips = [];
  const ugrip = (...a) => { const m = part(...a); builtinGrips.push(m); return m; };
  const magParts = [];
  const magp = (...a) => { const m = part(...a); magParts.push(m); return m; };
  // Round reload containers (the RPD drum) tag a cylinder instead of a bevel
  // box; the reload pull moves whatever lands in magParts, shape or no shape.
  const magcyl = (...a) => { const m = cyl(...a); magParts.push(m); return m; };
  const cycleParts = [];
  const cyclep = (...a) => { const m = part(...a); cycleParts.push(m); return m; };
  // crossbow: the loaded bolt + the bowstring re-parent into their own groups
  // so updateCameraAndViewmodel can slide/hide them for the per-shot reload.
  const arrowParts = [];
  const arrowp = (...a) => { const m = part(...a); arrowParts.push(m); return m; };
  const stringParts = [];
  const stringp = (...a) => { const m = part(...a); stringParts.push(m); return m; };
  const dark = 0x26282c, mid = 0x3a3d42, wood = 0x6e5637, black = 0x1a1c1f;
  const type = w.model;
  const flashSize = VM_FLASH[type] || 0.12;
  let len = 0.62;
  const recipe = VM_RECIPES[w.key];
  if (recipe) {
    len = recipe({ shell, p: part, s: sight, ring: sightRing, o: opticClearance, u: ugrip,
      m: magp, k: cyclep, a: arrowp, str: stringp, cyl, magcyl, dark, mid, wood, black,
      weapon: w });
  } else if (type === 'ar') {
    part(0.055, 0.085, 0.62, dark, 0, 0, -0.31);
    part(0.03, 0.03, 0.3, mid, 0, 0.005, -0.68);         // barrel
    magp(0.04, 0.14, 0.1, mid, 0, -0.1, -0.2);           // mag
    part(0.05, 0.08, 0.16, dark, 0, -0.01, 0.02);        // stock
    sight(0.014, 0.045, 0.02, dark, 0, 0.062, -0.55);    // front sight
    sight(0.014, 0.04, 0.02, dark, 0, 0.06, -0.12);      // rear sight
    len = 0.83;
  } else if (type === 'smg') {
    part(0.055, 0.09, 0.42, dark, 0, 0, -0.21);
    part(0.028, 0.028, 0.16, mid, 0, 0.008, -0.48);
    magp(0.038, 0.16, 0.08, mid, 0, -0.11, -0.12);
    sight(0.014, 0.04, 0.02, dark, 0, 0.062, -0.38);
    sight(0.014, 0.036, 0.02, dark, 0, 0.058, -0.06);
    len = 0.57;
  } else if (type === 'lmg') {
    part(0.065, 0.1, 0.7, dark, 0, 0, -0.35);
    part(0.034, 0.034, 0.3, mid, 0, 0.005, -0.83);
    magp(0.12, 0.12, 0.1, mid, 0, -0.1, -0.25);          // drum
    part(0.05, 0.08, 0.14, wood, 0, -0.01, 0.04);
    sight(0.014, 0.05, 0.02, dark, 0, 0.07, -0.62);
    len = 0.99;
  } else if (type === 'sniper') {
    part(0.05, 0.075, 0.9, dark, 0, 0, -0.45);
    part(0.026, 0.026, 0.32, mid, 0, 0.006, -1.0);
    part(0.045, 0.09, 0.2, wood, 0, -0.015, 0.05);
    len = 1.17;
  } else if (type === 'shotgun') {
    part(0.05, 0.08, 0.7, dark, 0, 0, -0.35);
    part(0.03, 0.03, 0.24, mid, 0, -0.045, -0.5);        // tube
    cyclep(0.045, 0.05, 0.14, wood, 0, -0.045, -0.42);   // pump
    part(0.05, 0.075, 0.16, wood, 0, -0.005, 0.03);
    sight(0.014, 0.04, 0.02, dark, 0, 0.056, -0.66);
    len = 0.72;
  } else { // pistol
    part(0.04, 0.07, 0.24, dark, 0, 0.03, -0.1);
    part(0.036, 0.13, 0.06, mid, 0, -0.05, -0.02);
    sight(0.012, 0.03, 0.015, dark, 0, 0.078, -0.2);
    len = 0.24;
  }
  camoOn = null; // base gun built — attachments below stay black
  // Optics hide the default irons and move the ADS anchor to the mounted
  // sight. Snipers without an optic get the shared fixed 6x tube; every
  // attachment, including the longer variable scope, replaces that default.
  g.userData.adsPos = VM_POS.ads.clone();
  const opticId = w.attachments && w.attachments.find(id =>
    id === 'reddot' || id === 'holo' || id === 'acog' || id === 'variableScope');
  const mnt = VM_OPTIC[w.key] || VM_OPTIC[type] || { y: 0.045, z: -0.12 };
  // Shared optic furniture: tinted clear glass you look through, plus a
  // collector tagging every mesh the mounted optic adds so checks can find
  // housing/lens/reticle pieces again. Glass draws in the transparent pass
  // without writing depth, so the reticle behind a lens stays visible.
  const opq = [];
  const addOp = m => { m.userData.optic = true; opq.push(m); return m; };
  const opticBox = (...a) => addOp(part(...a));
  const opticVcyl = (r, l, c, x, y, z) => addOp(vcyl(r, l, c, x, y, z));
  const opticTube = (r, l, c, x, y, z) => addOp(tube(r, l, c, x, y, z));
  const opticRing = (outer, inner, c, x, y, z) => {   // lathe rim around the bore
    const lip = (outer - inner) * .22;
    const profile = [[outer,-.004],[outer,.002],[outer-lip,.003],
      [inner+lip,.003],[inner,.002],[inner,-.004],[outer,-.004]];
    const geo = new THREE.LatheGeometry(profile.map(([r,z])=>new THREE.Vector2(r,z)),40);
    geo.rotateX(Math.PI/2);
    g.add(new THREE.Mesh(geo, mat(c)));
    return addOp(g.children[g.children.length-1]);
  };
  const opticCylX = (r, l, c, x, y, z) => {           // cylinder on a side axis
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 20), mat(c));
    m.rotation.z = Math.PI / 2;
    m.position.set(x, y, z);
    g.add(m);
    return addOp(m);
  };
  const opticLens = (r, x, y, z) => {                 // clear coated glass disc
    const m = new THREE.Mesh(new THREE.CircleGeometry(r, 24),
      new THREE.MeshPhongMaterial({ color: 0x8fb6a8, transparent: true, opacity: .17,
        shininess: 130, specular: 0xd6efe6, depthWrite: false, side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.userData.lens = true;
    g.add(m);
    return addOp(m);
  };
  const glow = () => new THREE.MeshBasicMaterial({ color: w.reticleColor || 0xff2020, side: THREE.DoubleSide });

  // Riflescope body shared by the sniper's built-in fixed 6x and the mounted
  // variable scope: stepped objective bell -> main tube -> ocular flare on a
  // ringed rail mount, turrets (real glass has them either way) and a knurled
  // magnification ring only on the variable. The bore stays open (openEnded
  // tubes) so the eyeline runs clear to the reticle.
  const scopeCross = (retY, z) => {
    const material = new THREE.MeshBasicMaterial({ color: 0x090909, side: THREE.DoubleSide });
    const hbar = new THREE.Mesh(new THREE.BoxGeometry(VM_RETICLE.scopeArm, VM_RETICLE.scopeHair, 0.003), material);
    hbar.position.set(0, retY, z);
    g.add(hbar);
    const vbar = new THREE.Mesh(new THREE.BoxGeometry(VM_RETICLE.scopeHair, VM_RETICLE.scopeArm, 0.003), material.clone());
    vbar.position.set(0, retY, z);
    g.add(vbar);
    addOp(hbar);
    addOp(vbar);
    g.userData.reticle = hbar;
  };
  const mountScope = variable => {
    const retY = mnt.y + 0.052;
    const length = variable ? 0.34 : 0.25;
    const centerZ = mnt.z - (variable ? 0.025 : 0);
    const bellR = variable ? 0.040 : 0.036;           // objective diameter steps
    const ocularR = variable ? 0.034 : 0.031;
    opticBox(0.052, 0.012, length * 0.82, black, 0, mnt.y + 0.006, centerZ); // rail base
    for (const dz of [-length * 0.27, length * 0.27]) {
      const z = centerZ + dz;
      opticBox(0.034, 0.016, 0.028, black, 0, mnt.y + 0.014, z); // saddle foot to ring
      opticVcyl(0.007, 0.012, mid, 0, mnt.y + 0.016, z - 0.010); // clamp screw
      opticRing(0.0345, 0.0265, black, 0, retY, z);              // ring band over tube
    }
    const bellZ = centerZ - length * 0.44;
    opticTube(bellR, 0.062, black, 0, retY, bellZ);               // objective bell
    opticRing(bellR + 0.004, bellR - 0.005, black, 0, retY, bellZ - 0.030);
    opticLens(bellR - 0.006, 0, retY, bellZ - 0.027);             // objective glass
    opticTube(0.027, length * 0.62, black, 0, retY, centerZ + length * 0.03); // main tube
    const ocuZ = centerZ + length * 0.44;
    opticTube(ocularR, 0.058, black, 0, retY, ocuZ);              // ocular flare
    opticRing(ocularR + 0.003, ocularR - 0.004, black, 0, retY, ocuZ + 0.028);
    opticLens(ocularR - 0.005, 0, retY, ocuZ + 0.023);            // ocular glass
    if (variable) {
      opticTube(0.033, 0.034, mid, 0, retY, centerZ + length * 0.16); // magnification ring
      for (let i = 0; i < 12; i++) {                                // knurl ridges on it
        const a = i / 12 * Math.PI * 2;
        const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.036, 8), mat(mid));
        ridge.rotation.x = Math.PI / 2;
        ridge.position.set(Math.cos(a) * 0.031, retY + Math.sin(a) * 0.031, centerZ + length * 0.16);
        g.add(ridge);
        addOp(ridge);
      }
    }
    opticVcyl(0.016, 0.030, black, 0, retY + 0.038, centerZ + length * 0.16); // elevation turret
    opticVcyl(0.020, 0.009, mid, 0, retY + 0.056, centerZ + length * 0.16);   // knurled cap
    opticCylX(0.012, 0.030, black, 0.040, retY, centerZ + length * 0.16);     // windage turret
    opticCylX(0.015, 0.008, mid, 0.052, retY, centerZ + length * 0.16);       // its cap
    const lever = opticBox(0.014, 0.010, 0.030, black, -0.020, retY - 0.030, ocuZ - 0.018);
    lever.rotation.x = 0.5;                                               // throw lever under ocular
    scopeCross(retY, centerZ + length * 0.51);
    g.userData.adsPos.y = -retY;
  };

  if (!opticId && w.defaultSight === 'fixedScope') mountScope(false);
  if (opticId) {
    // The original Type 3 has no permanent top rail. Any optic gets a
    // removable black bridge clamped over the receiver cover; bare irons keep
    // the historically correct unmodified silhouette.
    if (w.key === 'm9') {
      // The M9's open-top slide gives an optic nothing to sit on either, so it
      // gets its own removable plate: a black bridge spanning the channel with
      // clamping collars over the solid front and rear decks. Bare irons keep
      // the historically correct open-slide silhouette untouched.
      part(0.050, 0.012, 0.168, black, 0, mnt.y - 0.008, mnt.z);
      for (const dz of [-0.070, 0.070])
        part(0.051, 0.050, 0.026, black, 0, 0.038, mnt.z + dz);
    }
    if (w.key === 'ak47') {
      part(0.064, 0.016, 0.42, black, 0, mnt.y - 0.004, -0.21);
      // Clamp legs bed into the receiver flats (faces at +-0.031) and tie
      // under the bridge plate edges, so nothing floats off the sides.
      part(0.014, 0.075, 0.028, black, -0.036, mnt.y - 0.036, -0.08);
      part(0.014, 0.075, 0.028, black, 0.036, mnt.y - 0.036, -0.08);
    }
    for (const m of irons) m.visible = false;
    for (const m of opticObstructions) m.visible = false;
    let retY;
    if (opticId === 'reddot') {
      // Micro red dot: low tube body seated in a rail cradle, square-edged
      // rims and glass both ends, emitter wedge under the front lens and a
      // side battery turret.
      opticBox(0.038, 0.020, 0.074, black, 0, mnt.y + 0.010, mnt.z);  // rail cradle
      retY = mnt.y + 0.039;
      opticTube(0.0235, 0.066, black, 0, retY, mnt.z);                // body tube
      opticRing(0.027, 0.0185, black, 0, retY, mnt.z - 0.031);        // front rim
      opticRing(0.027, 0.0185, black, 0, retY, mnt.z + 0.031);        // rear rim
      opticLens(0.0185, 0, retY, mnt.z - 0.029);                      // front glass
      opticLens(0.0185, 0, retY, mnt.z + 0.029);                      // rear glass
      opticBox(0.016, 0.012, 0.020, black, 0, retY - 0.014, mnt.z - 0.018); // emitter wedge
      opticCylX(0.0075, 0.010, mid, 0.026, retY + 0.008, mnt.z + 0.008);    // battery turret
      const dot = new THREE.Mesh(new THREE.BoxGeometry(VM_RETICLE.reddot, VM_RETICLE.reddot, 0.004), glow());
      dot.position.set(0, retY, mnt.z);
      g.add(dot);
      addOp(dot);
      g.userData.reticle = dot;
    } else if (opticId === 'acog') {
      // P54: ACOG — closed magnifier silhouette built as an open-eyeline body
      // (solid boxes would black out screen center at ADS): square side plates
      // and a flat top over the bore, objective and ocular steps with glass,
      // the fiber-optic light collector along the top and side turrets — the
      // cues that read TA31. Crosshair or chevron reticle sits on the eyepiece
      // plane, tinted with the same per-class color as the dot/holo.
      opticBox(0.038, 0.012, 0.076, black, 0, mnt.y + 0.006, mnt.z);  // rail base
      retY = mnt.y + 0.043;
      opticBox(0.030, 0.012, 0.030, black, 0, mnt.y + 0.017, mnt.z);  // riser
      opticTube(0.026, 0.150, black, 0, retY, mnt.z);                 // main tube
      opticBox(0.050, 0.010, 0.150, black, 0, retY + 0.024, mnt.z);   // flat top over the bore
      opticBox(0.008, 0.044, 0.150, black, -0.028, retY, mnt.z);      // square side plates
      opticBox(0.008, 0.044, 0.150, black, 0.028, retY, mnt.z);
      opticTube(0.0285, 0.030, black, 0, retY, mnt.z - 0.060);        // objective step
      opticRing(0.032, 0.021, black, 0, retY, mnt.z - 0.073);         // objective collar rim
      opticTube(0.0295, 0.026, black, 0, retY, mnt.z + 0.062);        // ocular step
      opticRing(0.033, 0.021, black, 0, retY, mnt.z + 0.073);         // ocular rim
      opticLens(0.020, 0, retY, mnt.z - 0.070);                       // objective glass
      opticLens(0.020, 0, retY, mnt.z + 0.070);                       // ocular glass
      const fiber = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.006, 0.110),
        new THREE.MeshPhongMaterial({ color: 0x9fd44a, transparent: true, opacity: .85,
          shininess: 90, specular: 0xeaffc0 }));
      fiber.position.set(0, retY + 0.031, mnt.z);                     // fiber light collector
      g.add(fiber);
      addOp(fiber);
      opticCylX(0.008, 0.014, black, -0.030, retY - 0.006, mnt.z + 0.048); // windage cap
      opticVcyl(0.008, 0.012, black, 0.016, retY + 0.030, mnt.z + 0.048);  // elevation cap
      const hair = VM_RETICLE.acogHair;
      const arm = VM_RETICLE.acogArm;
      if (w.acogReticle === 'chevron') {
        for (const sign of [-1, 1]) {
          const ch = new THREE.Mesh(new THREE.BoxGeometry(VM_RETICLE.acogChevron, hair, 0.003), glow());
          ch.position.set(sign * VM_RETICLE.acogChevron * 0.32, retY - 0.002, mnt.z);
          // The inner ends meet above the outer ends: an upright ^ chevron.
          ch.rotation.z = -sign * 0.72;
          g.add(ch);
          addOp(ch);
        }
      } else {
        const hbar = new THREE.Mesh(new THREE.BoxGeometry(arm, hair, 0.003), glow());
        hbar.position.set(0, retY, mnt.z);
        g.add(hbar);
        const vbar = new THREE.Mesh(new THREE.BoxGeometry(hair, arm, 0.003), glow());
        vbar.position.set(0, retY, mnt.z);
        g.add(vbar);
        addOp(hbar);
        addOp(vbar);
        g.userData.reticle = hbar;
      }
    } else if (opticId === 'variableScope') {
      mountScope(true);
      retY = -g.userData.adsPos.y;
    } else {
      // holo: EOTech-style hooded window — boxy body with an electronics bulge
      // under the rear of the sight, glass pane across the open face, and the
      // circle-dot reticle floating in the middle of it.
      opticBox(0.040, 0.012, 0.086, black, 0, mnt.y + 0.006, mnt.z);   // rail base
      retY = mnt.y + 0.046;
      opticBox(0.078, 0.024, 0.056, black, 0, retY - 0.030, mnt.z + 0.014); // electronics bulge
      opticVcyl(0.010, 0.012, mid, 0.030, retY - 0.026, mnt.z + 0.030);     // battery cap
      opticBox(0.010, 0.054, 0.034, black, -0.037, retY, mnt.z);           // window side walls
      opticBox(0.010, 0.054, 0.034, black, 0.037, retY, mnt.z);
      opticBox(0.086, 0.010, 0.040, black, 0, retY + 0.030, mnt.z - 0.004); // hood over the top
      opticBox(0.086, 0.010, 0.016, black, 0, retY + 0.026, mnt.z - 0.026); // hood front lip
      opticLens(0.033, 0, retY, mnt.z - 0.004);                          // window glass
      const ring = new THREE.Mesh(new THREE.RingGeometry(VM_RETICLE.holoRingInner, VM_RETICLE.holoRingOuter, 20), glow());
      ring.position.set(0, retY, mnt.z);
      g.add(ring);
      addOp(ring);
      const dot = new THREE.Mesh(new THREE.BoxGeometry(VM_RETICLE.holoDot, VM_RETICLE.holoDot, 0.003), glow());
      dot.position.set(0, retY, mnt.z);
      g.add(dot);
      addOp(dot);
      g.userData.reticle = dot;
    }
    g.userData.adsPos.y = -retY; // camera-space y=0 at full ADS -> reticle exactly on the aim point
  }
  // Exposed on the mesh for browser-level visual contract checks and replay
  // diagnostics; gameplay still consumes the local arrays directly above.
  g.userData.weaponKey = w.key;
  g.userData.irons = irons;
  g.userData.opticId = opticId || null;
  // foregrip (#9d): vertical grip hung off the handguard underside — collar
  // at the mount, raked shaft, bottom cap. A recipe's built-in grip (MP5K)
  // hides so the mounted one replaces it.
  if (w.attachments && w.attachments.includes('foregrip')) {
    for (const m of builtinGrips) m.visible = false;
    const mnt = VM_GRIP[w.key] || VM_GRIP[type] || { y: -0.045, z: -0.35 };
    part(0.04, 0.014, 0.056, black, 0, mnt.y - 0.007, mnt.z);            // mount collar
    const shaft = part(0.032, 0.1, 0.04, black, 0, mnt.y - 0.062, mnt.z - 0.006);
    shaft.rotation.x = 0.12;                                             // slight forward rake
    part(0.036, 0.014, 0.044, black, 0, mnt.y - 0.115, mnt.z - 0.012);   // flared bottom cap
  }
  // laser (#19c): a small emitter box on the handguard rail plus a bright
  // beam that raycasts to the first wall each frame (updateCameraAndViewmodel
  // sets the length + dot). Mount derives off the foregrip's handguard point
  // — right side of the rail, near barrel height — so no per-gun table.
  if (w.attachments && w.attachments.includes('laser')) {
    const lm = VM_GRIP[w.key] || VM_GRIP[type] || { y: -0.045, z: -0.35 };
    const ex = 0.05, ey = lm.y + 0.052, ez = lm.z + 0.02;      // emitter local pos
    part(0.028, 0.026, 0.055, black, ex, ey, ez);              // rail-mounted housing
    const beamCol = w.laserColor || 0x30ff44;
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.006),
      new THREE.MeshBasicMaterial({ color: beamCol }));
    lens.position.set(ex, ey, ez - 0.03);                      // glowing front lens
    g.add(lens);
    // beam: unit-length cylinder along its Y axis, positioned/oriented/scaled
    // per frame to span emitter → crosshair dot; additive so it reads as light
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 1, 6),
      new THREE.MeshBasicMaterial({ color: beamCol, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false }));
    g.add(beam);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 8),
      new THREE.MeshBasicMaterial({ color: beamCol, transparent: true, opacity: 0.9, depthWrite: false }));
    g.add(dot);
    g.userData.laser = { beam, dot, emit: new THREE.Vector3(ex, ey, ez - 0.03), maxLen: 60 };
  }
  // mag handle (#10b): tagged mag parts re-parent into one group so the
  // reload anim moves them as a unit — rest pose is the zero transform,
  // and the per-gun pull direction rides userData with them. Guns with
  // no tagged mag (pistol-grip mags, tube-fed) get no handle and only
  // play the tilt + hand motion.
  g.userData.magPull = VM_MAG_PULL[w.key] || VM_MAG_PULL.default;
  if (magParts.length) {
    const mg = new THREE.Group();
    g.add(mg);
    for (const pm of magParts) mg.add(pm);
    g.userData.magPart = mg;
  }
  // pump/bolt handle (#10c): tagged cycle parts (pump sleeve, bolt arm +
  // knob) re-parent into one group at zero transform like the mag, so the
  // cycle anim slides them as a unit and rest = identity.
  if (cycleParts.length) {
    const pg = new THREE.Group();
    g.add(pg);
    for (const pm of cycleParts) pg.add(pm);
    if (type === 'pistol') {
      pg.add(...irons);
      g.userData.slide = pg;
      g.userData.slideAge = Infinity;
    } else g.userData.pumpPart = pg;
  }
  if (arrowParts.length) {
    const ag = new THREE.Group();
    g.add(ag);
    for (const pm of arrowParts) ag.add(pm);
    g.userData.arrow = ag;
  }
  if (stringParts.length) {
    const sg = new THREE.Group();
    g.add(sg);
    for (const pm of stringParts) sg.add(pm);
    g.userData.bowString = sg;
  }
  // hands (#10a): gloved arms as children of the gun group, so bob/
  // kick/sprint pose carries them for free. Two hand styles: 'grip'
  // wraps a vertical grip (fingers stacked down the front face), 'cup'
  // cradles the handguard from below (fingers curling up the far side).
  // The sleeve hangs off a wrist pivot GROUP behind the hand, so wrist +
  // cuff + forearm rotate together like a joint — no hand/sleeve gap at
  // any angle. Built after camoOn clears so skin/sleeve never remap;
  // Glove and sleeve shapes use a broader radius than hard surfaces.
  const cloth = color => new THREE.MeshLambertMaterial({ color, map:surfaceGrain });
  const glove = 0x282c2d, fabric = 0x42443e;
  const arm = (hy, hz, style, side, foreYaw, forePitch) => {
    const a = new THREE.Group();
    a.position.set(style === 'grip' ? side * 0.006 : 0, hy, hz);
    const b = (wd, hh, dd, c, px, py, pz) => {
      const m = new THREE.Mesh(Graphics.bevel(wd, hh, dd, 0.37), cloth(c));
      m.position.set(px, py, pz);
      a.add(m);
      return m;
    };
    // Each digit follows a curled path from knuckle to finger pad.
    function finger(r,points) {
      const path = new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));
      const geo = new THREE.TubeGeometry(path,8,r,8,false);
      const {position,normal} = geo.attributes;
      for (let i=0;i<position.count;i++) {
        const u = Math.floor(i/9)/8;
        const taper = u===1 ? 1 : u>.8 ? .23 : 0;
        position.setXYZ(i,position.getX(i)-normal.getX(i)*r*taper,
          position.getY(i)-normal.getY(i)*r*taper,position.getZ(i)-normal.getZ(i)*r*taper);
      }
      a.add(new THREE.Mesh(geo,cloth(fabric)));
    }
    if (style === 'grip') {
      b(.053,.067,.061,glove,side*.003,-.003,.012);
      for (let i=0;i<4;i++) {
        const y = .022-i*.016, z = -.024+i*.001;
        finger(.0086,[[side*.018,y,.002],[side*.027,y,z+.01],
          [side*.017,y,z],[-side*.009,y,z],[-side*.023,y,z+.016]]);
      }
      finger(.011,[[-side*.008,-.008,.024],[-side*.033,.014,.006],
        [-side*.029,.024,-.014],[-side*.015,.025,-.023]]);
    } else {
      b(.062,.043,.076,glove,0,-.009,.004);
      for (let i=0;i<4;i++) {
        const z = -.029+i*.017;
        finger(.009,[[.009,-.014,z],[.031,-.005,z],[.035,.019,z],
          [.031,.033-i*.003,z],[.019,.034-i*.003,z]]);
      }
      finger(.012,[[-.016,-.012,.031],[-.036,.006,.018],
        [-.039,.024,-.007],[-.033,.028,-.032]]);
      b(.014,.029,.045,0x181d1f,-.028,-.008,.013).rotation.x = -.24;
    }
    const wrist = new THREE.Group();                        // joint pivot at the hand's back edge
    wrist.position.set(side * 0.004, -0.01, style === 'grip' ? 0.03 : 0.046);
    wrist.rotation.set(forePitch, foreYaw, side * -0.12);
    a.add(wrist);
    // A single continuous sleeve from the closure band to the elbow. Vary
    // fold depth around the arm instead of drawing rigid rings at the wrist.
    const profile = [[.022,-.018],[.027,.014],[.034,.019],[.035,.052],
      [.031,.062],[.042,.071],[.045,.087],[.038,.106],[.046,.119],
      [.04,.139],[.044,.172],[.049,.201],[.043,.217],[.048,.255],
      [.051,.302],[.05,.352],[.053,.55]];
    const geo = new THREE.LatheGeometry(profile.map(([r,z]) => new THREE.Vector2(r,z)),18);
    const {position,uv} = geo.attributes;
    for (let i=0;i<position.count;i++) {
      const a = uv.getX(i)*Math.PI*2;
      const z = position.getY(i);
      const fold = z>.065 ? Math.sin(a*2+z*37)*.009+Math.cos(a+z*52)*.007 : 0;
      position.setXYZ(i,position.getX(i)*(1+fold*4),z+fold,position.getZ(i)*.93);
      uv.setXY(i,.035+.82*uv.getX(i),.04+z*1.68);
    }
    geo.computeVertexNormals();
    geo.rotateX(Math.PI/2);
    const jacket = new THREE.Mesh(geo,new THREE.MeshLambertMaterial({
      color:0x69785a,map:soldierMaterial.map,
    }));
    wrist.add(jacket);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(.036,.036,.023,18),cloth(glove));
    band.rotation.x = Math.PI/2;
    band.position.z = .038;
    wrist.add(band);
    g.add(a);
    return a;
  };
  const hnd = VM_HANDS[w.key] || VM_HANDS[type] || VM_HANDS.ar;
  g.userData.armTrigger = arm(hnd.trig[0], hnd.trig[1], 'grip', 1, 0.18, 0.66);
  // #10c moves the trigger hand to the bolt handle — rest saved like the
  // support arm's below
  g.userData.armTrigger.userData.rest = g.userData.armTrigger.position.clone();
  const gm = VM_GRIP[w.key] || VM_GRIP[type];
  const sup = (w.attachments && w.attachments.includes('foregrip') && gm)
    ? [gm.y - 0.055, gm.z - 0.005, 'grip']                  // wrap the mounted grip shaft
    : hnd.sup || (gm ? [gm.y - 0.024, gm.z] : [-0.05, -0.4]);
  // #10b/#10c animate the support arm — rest pose saved so the animator
  // can offset from it and snap back
  g.userData.armSupport = arm(sup[0], sup[1], sup[2] || 'cup', -1, -0.58, 0.55);
  g.userData.armSupport.userData.rest = g.userData.armSupport.position.clone();
  // Match attachments, flash and tracer origin to the slide on each pistol.
  const muzzleY = ({ m9:.042, usp:.036, deagle:.040, g18:.043 })[w.key] ?? .005;
  if (w.key === 'usp' || w.key === 'g18' || w.key === 'deagle') {
    cyl(.013,.074,0x31343a,0,muzzleY,-len+.036);
    cyl(.008,.003,0x090a0b,0,muzzleY,-len);
  }
  let muzzleZ = -len, fSize = flashSize;
  if (w.attachments && w.attachments.includes('suppressor')) {
    cyl(0.027, 0.22, 0x17191c, 0, muzzleY, -len - 0.1);  // the can
    cyl(0.017, 0.02, 0x0d0e10, 0, muzzleY, -len - 0.205); // dark bore cap
    muzzleZ = -len - 0.21;
    fSize = flashSize * 0.5;
  } else if (w.attachments && w.attachments.includes('compensator')) {
    // compensator — a stubby ported muzzle brake. Loud, so the flash stays
    // full-size; the vents just push it forward off the ports.
    cyl(0.033, 0.085, 0x26282d, 0, muzzleY, -len - 0.045);       // brake body
    part(0.08, 0.02, 0.052, 0x0e1013, 0, muzzleY + .028, -len - 0.05);  // top vent slot
    part(0.08, 0.02, 0.052, 0x0e1013, 0, muzzleY - .025, -len - 0.05);  // bottom vent slot
    muzzleZ = -len - 0.09;
  }
  // muzzle flash quad
  const flash = new THREE.Mesh(
    new THREE.PlaneGeometry(fSize, fSize),
    Graphics.flash);
  flash.position.set(0, muzzleY, muzzleZ);
  flash.visible = false;
  g.add(flash);
  g.userData.flash = flash;
  g.userData.muzzleLocal = new THREE.Vector3(0, muzzleY, muzzleZ);
  // lowest solid point of the gun relative to its anchor (arms excluded —
  // sleeves lying in the ground read correctly when prone): drives the
  // prone ground clamp in updateCameraAndViewmodel
  {
    const bb = new THREE.Box3();
    const solid = new THREE.Box3().makeEmpty();
    const laser = g.userData.laser;
    let minY = 0;
    for (const c of g.children) {
      if (c === g.userData.armTrigger || c === g.userData.armSupport || c === flash) continue;
      // laser beam/dot are pooled meshes parked at the origin until the
      // per-frame update places them — the unit beam would read as -0.5
      if (laser && (c === laser.beam || c === laser.dot)) continue;
      bb.setFromObject(c);
      solid.union(bb);
      if (bb.min.y < minY) minY = bb.min.y;
    }
    g.userData.vmMinY = minY;
    // Full solid AABB in the gun's local frame — the prone ground clamp
    // transforms its corners to world space to find the muzzle-first low
    // point once the camera pitch tilts the weapon toward the deck.
    g.userData.vmSolidBox = solid;
  }
  g.position.copy(VM_POS.hip);
  vmGun = g;
  vmRoot.add(g);
}

// #16c: held tomahawk viewmodel — a tapered hatchet gripped in one fist.
// The hatchet lives in a userData.axeBody group so updateCameraAndViewmodel
// can hide it while the axe is airborne/on the ground (mag 0), leaving the
// empty hand. Safe with the shared update loop: it carries adsPos +
// muzzleLocal and no magPart/pumpPart/laser, all of which are guarded there.
function buildAxeViewModel() {
  const g = new THREE.Group();
  const axe = buildTomahawkMesh(0);
  axe.rotation.set(.15,.04,-.27);
  g.add(axe);
  g.userData.axeBody = axe;
  const hand = new THREE.Group();
  const glove = new THREE.MeshLambertMaterial({color:0x30332e,map:surfaceGrain});
  function pad(w,h,d,x,y,z) {
    const mesh=new THREE.Mesh(Graphics.bevel(w,h,d,.39),glove);
    mesh.position.set(x,y,z);
    hand.add(mesh);
  }
  pad(.058,.065,.086,.014,-.017,0);
  for(let i=0;i<4;i++) pad(.033,.052,.02,-.015,-.006,-.032+.021*i);
  pad(.054,.026,.034,.004,.019,-.026);
  const sleeve=new THREE.Mesh(Graphics.shell([[.027,.067,.064,-.018],
    [.065,.078,.075,-.018],[.082,.074,.072,-.02],[.10,.092,.09,-.026],
    [.155,.088,.084,-.03],[.27,.107,.106,-.047]]),
    new THREE.MeshLambertMaterial({color:0x69785a,map:soldierMaterial.map}));
  hand.add(sleeve);
  g.add(hand);
  // shared-loop contract: an ADS anchor and a (never-shown) muzzle point
  g.userData.adsPos = new THREE.Vector3(0.04, -0.12, -0.4);
  g.userData.muzzleLocal = new THREE.Vector3(0, 0, -0.4);
  g.position.copy(VM_POS.hip);
  return g;
}
