// ============================================================
// Soldier models + bot AI.
// Bots patrol the waypoint graph, engage on line of sight, fire
// in bursts with skill-based hit chances, and respawn on a timer.
// ============================================================

const TEAM_COLORS = {
  tf: { uniform: 0x5a6248, vest: 0x3a4034, helmet: 0x4a5040, band: 0x4a90d0, skin: 0xc8a080 },
  sp: { uniform: 0x6a564a, vest: 0x453832, helmet: 0x5a3a32, band: 0xd05040, skin: 0xd0aa88 },
};

const FFA_PALETTE = [
  { uniform: 0x5c6b58, vest: 0x394235, helmet: 0x4b5748, band: 0xe8a33d, skin: 0xc8a080 },
  { uniform: 0x4f5e72, vest: 0x303845, helmet: 0x3c4656, band: 0x8ec4f0, skin: 0xd0aa88 },
  { uniform: 0x6f5a52, vest: 0x473936, helmet: 0x5a4944, band: 0xf09a8e, skin: 0xc89270 },
  { uniform: 0x59605f, vest: 0x383d3d, helmet: 0x454c4c, band: 0x9ad08e, skin: 0xd3a57f },
  { uniform: 0x655b75, vest: 0x40384b, helmet: 0x51465f, band: 0xcaa0ff, skin: 0xc8a080 },
  { uniform: 0x706348, vest: 0x473e2f, helmet: 0x5a503b, band: 0xf0d06a, skin: 0xd0aa88 },
];

const BOT_MOVE = {
  standHeight: 1.7,
  crouchHeight: 1.25,
  proneHeight: 0.65,
  standHit: 1.85,
  crouchHit: 1.35,
  proneHit: 0.72,
  sprintMult: 1.35,
  crouchMult: 0.58,
  proneMult: 0.35,
};

// Scratch vectors for the #53 bullet-whiz segment math — reused per shot so
// burst fire doesn't allocate fresh ones each round
const _whizHead = new THREE.Vector3(), _whizSeg = new THREE.Vector3(),
      _whizTmp = new THREE.Vector3(), _whizClosest = new THREE.Vector3();

function entityChestY(ent) {
  if (ent && typeof ent.bodyHeight === 'function') return ent.pos.y + Math.max(0.38, ent.bodyHeight() * 0.68);
  if (ent && typeof ent.proneAmt === 'number') {
    const h = THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.75, 1.25, ent.crouchAmt || 0), 0.6, ent.proneAmt || 0);
    return ent.pos.y + Math.max(0.35, h * 0.68);
  }
  return ent.pos.y + (ent && ent.prone ? 0.45 : ent && ent.crouched ? 0.9 : 1.2);
}

function teamColors(team) {
  if (TEAM_COLORS[team]) return TEAM_COLORS[team];
  let h = 0;
  for (let i = 0; i < team.length; i++) h = (h * 31 + team.charCodeAt(i)) >>> 0;
  return FFA_PALETTE[h % FFA_PALETTE.length];
}

function helmetColorForTeam(team) {
  if (typeof player !== 'undefined' && player.team && team === player.team) return 0x2468d8;
  return 0xc83232;
}

function makeNameSprite(name, color) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 48;
  const cx = cv.getContext('2d');
  cx.font = 'bold 26px Arial';
  cx.textAlign = 'center';
  cx.fillStyle = 'rgba(0,0,0,0.45)';
  const w = cx.measureText(name).width + 16;
  cx.fillRect(128 - w / 2, 6, w, 34);
  cx.fillStyle = color;
  cx.fillText(name, 128, 32);
  const tex = new THREE.CanvasTexture(cv);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  sp.scale.set(1.7, 0.32, 1);
  sp.position.y = 2.05;
  return sp;
}

function soldierWeaponDef(ref) {
  if (!ref || typeof WEAPONS === 'undefined') return null;
  if (WEAPONS[ref]) return WEAPONS[ref];
  for (const key in WEAPONS)
    if (WEAPONS[key].name === ref) return WEAPONS[key];
  return null;
}

// Bake the same base weapon seen in first person into one rigid draw per
// soldier. Recipes rotate some parts after creation, so merge only at the end.
function soldierWeaponBody(def,recipe) {
  const key='weapon/base/'+def.key;
  const mesh=soldierSection(key, (pad,oval,strip,profile,add)=>{
    const pieces=[];
    function piece(geometry,color,x,y,z) {
      const part={geometry,color,x,y,z,rotation:new THREE.Euler()};
      pieces.push(part);
      return part;
    }
    const box=(w,h,d,...args)=>piece(Math.min(w,h,d)>.022
      ? Graphics.bevel(w,h,d) : new THREE.BoxGeometry(w,h,d),...args);
    const cyl=(r,l,...args)=>piece(new THREE.CylinderGeometry(r,r,l,12)
      .rotateX(Math.PI/2),...args);
    const ring=(outer,inner,...args)=>piece(new THREE.TorusGeometry((outer+inner)/2,
      (outer-inner)/2,6,18),...args);
    const shell=(color,sections)=>piece(Graphics.shell(sections),color,0,0,0);
    const black=0x1a1c1f, mid=0x3a3d42;
    const length=recipe({p:box,s:box,m:box,k:box,a:box,str:box,o:box,u:box,
      cyl,ring,shell,black,mid,dark:0x26282c,wood:0x6e5637,weapon:def});
    if(def.defaultSight==='fixedScope') {
      const mount=VM_OPTIC[def.key] || VM_OPTIC[def.model];
      cyl(.026,.25,black,0,mount.y+.052,mount.z);
      for(const side of [-1,1]) {
        box(.019,.054,.022,mid,0,mount.y+.023,mount.z+side*.07);
        cyl(.036,.055,black,0,mount.y+.052,mount.z+side*.12);
      }
    }
    for(const part of pieces) {
      part.geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(part.rotation));
      add(part.geometry,part.color,part.x,part.y,part.z);
    }
    return {muzzle:length};
  });
  mesh.rotation.y=Math.PI;
  return mesh;
}

function buildSoldierWeaponMesh(ref) {
  const def = soldierWeaponDef(ref);
  const key = def ? def.key : '';
  const g = new THREE.Group();
  g.position.set(0, 1.3, 0.55);
  const recipe=typeof VM_RECIPES!=='undefined' && VM_RECIPES[key];
  if(recipe) {
    const mesh=soldierWeaponBody(def,recipe);
    const hands=VM_HANDS[key] || VM_HANDS[def.model];
    const [y,z]=hands.trig;
    // The view camera stretches some rifles lengthwise. Keep the world
    // version within the shoulder-to-grip reach of the rig.
    const scale = def.model==='pistol' ? 1 : def.model==='sniper' ? .9 : .79;
    mesh.scale.z=scale;
    g.position.set(0,1.205-y,.41+z*scale);
    g.add(mesh);
    g.userData.muzzle=g.position.z+mesh.geometry.userData.muzzle*scale;
    const fore=VM_GRIP[key] || VM_GRIP[def.model];
    const [hy,hz]=hands.sup || [fore.y-.018,fore.z];
    // Slide back along a long fore-end rather than stretching the elbow.
    g.userData.supportZ=THREE.MathUtils.clamp(g.position.z-.10-hz*scale,.31,.54);
    g.userData.supportY=g.position.y-1.25+hy;
  } else {
    const model = def?.model || 'ar';
    const length = { pistol:.126, smg:.343, lmg:.622, shotgun:.565, sniper:.76, marksman:.68 }[model] || .5;
    const metal = 0x252b31, black = 0x16181a;
    g.userData.muzzle = g.position.z + length;
    g.add(soldierSection('weapon/' + model, (pad, oval, strip, profile, add) => {
      if (model === 'tomahawk') {
        Graphics.hatchet((geo,color,x=0,y=0,z=0)=>{
          geo.translate(x,y,z).rotateX(Math.PI/2);
          add(geo,color,0,-.095,-.14);
        });
        return;
      }
      if (model === 'pistol') {
        pad(.062,.076,.286,metal,0,.026,-.017);
        pad(.058,.14,.085,black,0,-.051,-.109,.16);
        pad(.032,.017,.036,black,0,.07,-.124);
        return;
      }
      pad(.096,.123,.351,metal,0,.018,-.062);
      pad(.083,.127,.157,black,0,.005,-.286);
      pad(.063,.126,.073,black,0,-.071,-.139,-.2);
      pad(.086,.092,.218,0x394044,0,.01,.157);
      pad(.033,.033,length-.22,black,0,.024,(length+.22)/2);
      pad(.048,.048,.064,metal,0,.024,length-.032);
      pad(.016,.062,.022,black,0,.067,.222);
      if (model === 'sniper' || model === 'marksman') {
        pad(.036,.061,.16,black,0,.089,-.085);
        oval(.08,.08,.384,black,0,.133,-.082);
        pad(.089,.089,.074,metal,0,.133,.073);
      } else if (model === 'crossbow') {
        for (const side of [-1,1]) pad(.42,.04,.04,metal,.186*side,.044,.334,0,0,side*.39);
      } else {
        pad(.04,.031,.054,black,0,.088,-.131);
      }
      if (model === 'lmg') pad(.158,.163,.16,0x4c5139,0,-.105,.047);
      else if (model === 'shotgun') pad(.047,.047,.24,metal,0,-.03,.32);
      else pad(.061,.197,.085,black,0,-.092,.071,-.18);
    }));
  }
  g.userData.compact = def?.model === 'pistol' || def?.model === 'tomahawk';
  g.userData.weaponKey = key;
  return g;
}

function setSoldierWeapon(mesh, ref) {
  if (!mesh || !mesh.userData || !mesh.userData.body) return;
  const def = soldierWeaponDef(ref);
  const key = def ? def.key : '';
  if (mesh.userData.weaponKey === key && mesh.userData.gun) return;
  if (mesh.userData.gun) mesh.userData.weaponMount.remove(mesh.userData.gun);
  const gun = buildSoldierWeaponMesh(ref);
  mesh.userData.weaponMount.add(gun);
  mesh.userData.gun = gun;
  mesh.userData.flash.position.z = gun.userData.muzzle;
  mesh.userData.weaponKey = key;
}

// Merge fixed pieces per joint. Extra armor detail costs no extra draw calls.
const soldierParts = new Map();
// One shared swatch for all faction colors. The white gutter keeps equipment
// untinted when cloth and hard surfaces share an articulated mesh.
function uniformFabric() {
  const size = 256;
  const pixels = new Uint8Array(size*size*4).fill(255);
  let seed = 41;
  const random = () => {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    return seed/4294967296;
  };
  for (let i=0;i<1250;i++) {
    const x = Math.floor(random()*224), y = Math.floor(random()*256);
    const shade = [118,162,194,218][i%4];
    for (let j=0;j<7;j++) {
      const u = x+Math.floor(random()*6)*2, v = y+Math.floor(random()*5)*2;
      for (let row=0;row<4;row++) {
        const start = (u+(v+row)%size*size)*4;
        pixels.fill(shade,start,start+16);
      }
    }
  }
  const texture = new THREE.DataTexture(pixels,size,size,THREE.RGBAFormat);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}
const soldierMaterial = new THREE.MeshLambertMaterial({ vertexColors:true, map:uniformFabric() });
function soldierSection(key, build, fabric) {
  if (!soldierParts.has(key)) {
    const positions = [], normals = [], colors = [], indices = [], uvs = [];
    function add(geo, color, x, y, z, rx = 0, rz = 0, ry = 0) {

      const offset = positions.length / 3;
      const tint = new THREE.Color(color);
      const { position, normal } = geo.attributes;
      const cloth = color === fabric;
      if (cloth) tint.multiplyScalar(1.24);
      for (let i = 0; i < position.count; i++) {
        colors.push(tint.r,tint.g,tint.b);
        if (cloth) {
          const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
          const nx = Math.abs(normal.getX(i)), ny = Math.abs(normal.getY(i));
          const nz = Math.abs(normal.getZ(i));
          // Project before rotation so the patterned sleeve follows the arm.
          uvs.push(.45+(nx>ny && nx>nz ? z : x)*1.35, .5+(ny>nz && ny>nx ? z : y)*1.35);
        } else uvs.push(.972,.5);
      }
      geo.rotateX(rx).rotateZ(rz).rotateY(ry).translate(x, y, z);
      positions.push(...position.array);
      normals.push(...normal.array);
      for (const index of geo.index.array) indices.push(offset + index);
    }
    const pad = (w,h,d,...args) => add(Graphics.bevel(w,h,d,.32), ...args);
    const oval = (w,h,d,...args) => add(new THREE.SphereGeometry(.5,12,8).scale(w,h,d), ...args);
    const strip = (w,h,d,...args) => add(new THREE.BoxGeometry(w,h,d), ...args);
    // Loft elliptical cross sections from bottom to top. Offset each ring
    // independently to shape calves, folded cloth and bent sleeves.
    function profile(rings, color) {
      const xyz = [], triangles = [];
      const sides = 12;
      rings.forEach(([y,rx,rz,z=0,power=1],row) => {
        for (let i=0;i<sides;i++) {
          const angle = i*2*Math.PI/sides;
          const curve=v=>Math.sign(v)*Math.pow(Math.abs(v),power);
          xyz.push(rx*curve(Math.sin(angle)),y,z+rz*curve(Math.cos(angle)));
          if (!row) continue;
          const a = (row-1)*sides+i, b = (row-1)*sides+(i+1)%sides;
          triangles.push(a,b,a+sides,b,b+sides,a+sides);
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
      geo.setIndex(triangles);
      geo.computeVertexNormals();
      add(geo,color,0,0,0);
    }
    const metadata = build(pad, oval, strip, profile, add);
    const geometry = new THREE.BufferGeometry();
    if (metadata) Object.assign(geometry.userData,metadata);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    soldierParts.set(key, geometry);
  }
  const mesh = new THREE.Mesh(soldierParts.get(key), soldierMaterial);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// Solve the elbow in a plane through the shoulder and grip. Both sleeves
// share the elbow endpoint, even while the weapon pitches or recoils.
const armAxis = new THREE.Vector3(0,-1,0);
const reachDir = new THREE.Vector3(), bendDir = new THREE.Vector3(), armSpan = new THREE.Vector3();
function poseArms(ud, prone, recoil) {
  const grip = ud.gun.userData;
  for (const {upper,lower,hand,side} of ud.arms) {
    const support = side < 0;
    if (support) hand.position.set(.022,grip.supportY ?? -.033,
      grip.supportZ ?? (grip.compact ? .345 : .54));
    else hand.position.set(.096,-.045,.31);
    hand.position.applyQuaternion(ud.shoulders.quaternion).add(ud.shoulders.position);
    hand.quaternion.copy(ud.shoulders.quaternion);
    upper.position.copy(ud.shoulders.position);
    upper.position.x = side*.217;
    upper.position.z += recoil*.04;
    reachDir.subVectors(hand.position,upper.position);
    const half = reachDir.length()*.5;
    reachDir.normalize();
    bendDir.set(side*(.52+prone*.69),-1+prone*.84,-.14);
    bendDir.addScaledVector(reachDir,-bendDir.dot(reachDir)).normalize();
    const bend = Math.sqrt(Math.max(0,.305*.305-half*half));
    lower.position.lerpVectors(upper.position,hand.position,.5).addScaledVector(bendDir,bend);
    alignSleeve(upper,lower.position);
    alignSleeve(lower,hand.position);
  }
}
function alignSleeve(sleeve,end) {
  armSpan.subVectors(end,sleeve.position);
  sleeve.scale.y = armSpan.length()/.305;
  sleeve.quaternion.setFromUnitVectors(armAxis,armSpan.normalize());
}

// All joint locations use the hip as their origin. Rotate the chest forward
// on the way down, keeping the head and sight line facing the target.
function poseSoldier(ud, crouch, prone, pitch = 0, sprint = false, recoil = 0, raised = 1) {
  const standingLean = sprint ? .24 : .085;
  const lean = Math.acos(1 - .9*prone) +
    THREE.MathUtils.lerp(standingLean,.41,crouch)*(1-prone);
  // Rise slightly out of a deep squat before extending the legs behind.
  const height = .88 - .42*crouch*Math.pow(1-prone,4);
  const hipY = THREE.MathUtils.lerp(height, .241, prone);
  const hipZ = THREE.MathUtils.lerp(-.04-.155*crouch,-.61,prone);
  const up = Math.cos(lean), forward = Math.sin(lean);
  ud.chest.rotation.x = lean;
  ud.chest.position.set(0,hipY-.675*up,hipZ-.675*forward);
  for (const joint of [ud.legL,ud.legR]) {
    joint.position.y = hipY;
    joint.position.z = hipZ;
  }
  // Bring the cheek to the stock as both arms lift into the sight line.
  // Ease the lift away as the prone pose puts the elbows on the ground.
  const brace = (sprint || ud.weaponKey==='tomahawk') ? 0 : raised*(1-prone);
  ud.head.position.set(.039*brace,hipY+.615*up-.039*brace,hipZ+.615*forward+.038+.025*brace);
  ud.head.rotation.z=-.105*brace;
  ud.shoulders.position.set(0,hipY+.487*up,hipZ+.487*forward);
  const aim = THREE.MathUtils.clamp(pitch,-.52,.62);
  ud.head.rotation.x = -aim*.72;
  if (ud.tag) ud.tag.position.y = THREE.MathUtils.lerp(2.05-.47*crouch,.96,prone);
  ud.shoulders.rotation.x = -aim + (sprint ? .29 : 0) - recoil*.09;
  ud.shoulders.position.y+=.072*brace;
  ud.shoulders.position.z-=recoil*.04+.033*brace;
  poseArms(ud,prone,recoil);
}

// Solve hip and knee angles from each ankle target. The swing foot lifts
// while the other leg bears weight. Counter-rotate boots to keep soles level.
function animateStride(ud, phase, speed, sprint, crouch, prone) {
  if (!ud.legL || !ud.legR) return;
  const motion = Math.min(1, speed / 3) * (1 - prone);
  const reach = motion * (sprint ? .37 : .29) * (1 - .4*crouch);
  const stride = Math.sin(phase) * reach;
  const drop = .025 + stride * stride;
  ud.body.position.y = -drop * (1 - prone);
  for (const side of [-1,1]) {
    const hip = side < 0 ? ud.legL : ud.legR;
    const knee = hip.userData.knee;
    const lift = Math.max(0, side * Math.cos(phase)) * motion * (sprint ? .24 : .14);
    // Set ankle clearance from the pitch of the sole. Solve against hip
    // height throughout the transition so neither toe tunnels underground.
    const toe = prone*Math.PI/2;
    const ankleY = .11*Math.cos(toe)+.193*Math.sin(toe);
    const vertical = hip.position.y + ud.body.position.y - ankleY - lift*(1-.36*crouch);
    const stagger = -.104*(1-motion);
    const planted = (stride+stagger)*side+.04+.155*crouch;
    const plantedHeight = .77-.42*crouch*Math.pow(1-prone,4)-drop-lift*(1-.36*crouch);
    const bend = Math.acos(Math.min(1,Math.hypot(plantedHeight,planted)/.77));
    const start = -Math.atan2(planted,plantedHeight)-bend;
    // Sweep the thigh behind the pelvis, then solve the shin angle from
    // the remaining height. Keep the pad above the floor during the sweep.
    const hipY = hip.position.y+ud.body.position.y;
    let thigh = THREE.MathUtils.lerp(start,1.37,prone);
    if (hipY < .55 && thigh>0) thigh = Math.max(thigh,Math.acos((hipY-.165)/.385));
    const shin = Math.acos(THREE.MathUtils.clamp(vertical/.385-Math.cos(thigh),-1,1));
    hip.rotation.order = 'YXZ';
    hip.rotation.x = thigh;
    hip.rotation.y = -side*prone*.24;
    knee.rotation.x = Math.max(0,shin-thigh);
    hip.userData.boot.rotation.x = toe-hip.rotation.x-knee.rotation.x;
  }
}

function buildSoldierMesh(team, name, showTag, weaponRef = null) {
  const c = teamColors(team), helmet = helmetColorForTeam(team);
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const rubber = 0x1d2024, webbing = 0x323631, trim = 0x777863;
  function leg(side) {
    const joint = soldierSection('thigh/' + c.uniform + '/' + side, (pad,oval,strip,profile) => {
      profile([
        [-.421,0,0],[-.389,.07,.072],[-.35,.085,.09],[-.32,.078,.09],
        [-.29,.094,.105],[-.21,.096,.115],[-.12,.106,.122],
        [-.05,.109,.132,-.013],[.028,.087,.106],[.078,0,0],
      ],c.uniform);
      pad(.043,.153,.154,c.vest,side*.091,-.211,-.012);
      pad(.051,.047,.157,c.uniform,side*.093,-.157,-.012);
      strip(.009,.048,.024,webbing,side*.118,-.18,-.012);
    }, c.uniform);
    const knee = soldierSection('shin/' + c.uniform, (pad,oval,strip,profile) => {
      profile([
        [-.385,0,0],[-.343,.065,.067],[-.30,.085,.083],[-.285,.072,.073],
        [-.26,.082,.084],[-.235,.073,.076],[-.167,.085,.098,-.012],
        [-.109,.088,.103,-.012],[-.046,.08,.084],[.008,.085,.089],[.067,0,0],
      ],c.uniform);
      oval(.158,.184,.092,webbing,0,-.016,.077);
      oval(.121,.14,.062,rubber,0,-.016,.108);
      for (const y of [-.068,.022]) oval(.174,.035,.19,webbing,0,y,0);
    }, c.uniform);
    const boot = soldierSection('boot', (pad,oval,strip,profile) => {
      const leather=0x36322c, sole=0x151617;
      // Roll the toe up while keeping the planted heel at the rig datum.
      profile([[-.11,0,0,.04],[-.11,.071,.144,.04,.56],
        [-.097,.076,.151,.044,.6],[-.079,.076,.151,.044,.6],
        [-.073,.072,.148,.044,.61],[-.07,0,0,.04]],sole);
      profile([[-.079,.072,.148,.044,.61],[-.047,.071,.145,.043,.65],
        [-.021,.068,.128,.032,.71],[.003,.065,.096,.004],
        [.049,.062,.081,-.013],[.075,.07,.082,-.017],
        [.104,.069,.081,-.018],[.122,.057,.064,-.016],[.123,0,0]],leather);
      oval(.138,.073,.108,0x272624,0,-.048,.131);
      oval(.146,.042,.17,rubber,0,.09,-.015);
      for (let i=0;i<5;i++) for(const side of [-1,1]) {
        strip(.079,.008,.009,0x746858,0,.068-i*.017,.068+i*.008,0,side*.22);
        strip(.008,.014,.023,webbing,side*.073,-.094,.11-i*.041);
      }
    });
    knee.position.y = boot.position.y = -.385;
    joint.add(knee);
    knee.add(boot);
    joint.userData = { knee, boot };
    joint.position.set(side*.109,.88,0);
    body.add(joint);
    return joint;
  }
  const legL = leg(-1), legR = leg(1);
  const chest = soldierSection('body/' + c.uniform + '/' + helmet, (pad, oval, strip, profile) => {
    // Pelvis, compressed waist, rib cage and sloping trapezius.
    profile([
      [.66,0,0],[.703,.207,.14,-.018],[.76,.236,.163,-.012],
      [.817,.223,.151],[.887,.205,.14],[.925,.228,.154],
      [.974,.211,.15],[1.17,.246,.173],[1.294,.264,.157],
      [1.339,.238,.132],[1.383,.149,.119,.011],[1.414,.086,.088,.019],[1.44,0,0],
    ],c.uniform);
    profile([
      [.914,0,0],[.927,.21,.177,0,.64],[.965,.232,.19,0,.6],
      [1.172,.247,.196,0,.68],[1.237,.22,.198,0,.64],
      [1.319,.153,.17,0,.7],[1.348,.105,.137],[1.35,0,0],
    ],c.vest);
    profile([[.818,.216,.163],[.824,.24,.18,0,.72],
      [.895,.24,.18,0,.72],[.902,.218,.163]],webbing);
    profile([[.933,0,0,-.197],[.964,.134,.072,-.215,.57],
      [1.036,.163,.082,-.215,.54],[1.236,.157,.081,-.212,.56],
      [1.304,.124,.069,-.207,.69],[1.33,0,0,-.196]],c.vest);
    pad(.28,.22,.069,webbing,0,1.087,-.295);
    for(let i=0;i<4;i++) {
      strip(.156,.015,.012,c.vest,0,1.016+i*.043,-.332);
      strip(.244,.018,.012,webbing,0,1.119+i*.039,.196);
    }
    pad(.155,.058,.014,helmet,0,1.222,-.291);
    for (let i = -1; i <= 1; i++) {
      pad(.106,.166,.075,webbing,i*.119,1.017,.209);
      pad(.101,.053,.017,c.uniform,i*.119,1.065,.245);
    }
    for (const side of [-1,1]) {
      pad(.077,.223,.056,webbing,side*.15,1.274,.167);
      pad(.067,.037,.024,trim,side*.15,1.215,.195);
    }
    // Harness, pack straps and radio stay attached to the rotating chest.
    for (const side of [-1,1]) {
      strip(.046,.354,.025,webbing,side*.095,1.14,-.291);
      strip(.036,.203,.019,trim,side*.095,1.09,-.333);
      strip(.056,.049,.024,rubber,side*.095,1.105,-.345);
      strip(.031,.021,.009,trim,side*.095,1.105,-.36);
      pad(.09,.128,.145,c.vest,side*.252,.864,-.022);
      strip(.018,.069,.154,webbing,side*.295,.874,-.022);
      strip(.04,.082,.017,trim,side*.153,.864,.176);
    }
    for (let i=-1;i<=1;i++) {
      strip(.028,.118,.015,trim,i*.119,1.024,.252);
      strip(.036,.031,.018,rubber,i*.119,1.046,.261);
    }
    pad(.104,.068,.03,trim,0,.862,.185);
    strip(.072,.042,.018,rubber,0,.862,.202);
    pad(.082,.215,.093,webbing,-.184,1.208,-.19);
    strip(.012,.212,.012,rubber,-.188,1.397,-.194,.12);
    pad(.267,.094,.262,c.vest,0,1.367,0);
    oval(.192,.252,.204,webbing,0,1.423,.021);
  }, c.uniform);
  chest.scale.set(.85,.9,.86);
  body.add(chest);
  const shoulders = new THREE.Group();
  const weaponMount = new THREE.Group();
  weaponMount.position.set(.074,-1.25,-.10);
  shoulders.add(weaponMount);
  body.add(shoulders);
  const arms = [-1,1].map(side => {
    const upper = soldierSection('sleeve/'+c.uniform+'/'+helmet, (pad,oval,strip,profile) => {
      profile([
        [-.342,0,0],[-.30,.066,.068],[-.26,.072,.073],[-.24,.064,.07],
        [-.204,.073,.078],[-.135,.08,.086],[-.057,.09,.096],
        [0,.087,.088],[.043,.068,.068],[.073,0,0],
      ],c.uniform);
      oval(.182,.087,.194,helmet,0,-.122,0);
    },c.uniform);
    const lower = soldierSection('forearm/'+c.uniform,(pad,oval,strip,profile) => {
      profile([
        [-.31,0,0],[-.285,.052,.047],[-.232,.052,.055],[-.202,.066,.068],
        [-.182,.057,.06],[-.138,.072,.075],[-.072,.073,.079],
        [-.024,.071,.072],[.017,.064,.063],[.056,0,0],
      ],c.uniform);
      pad(.107,.046,.107,webbing,0,-.25,0);
    },c.uniform);
    const hand = soldierSection('glove/'+side,(pad,oval) => {
      const palm=0x343533, guard=0x464941;
      oval(.088,.089,.096,rubber,0,-.004,-.017);
      if (side<0) {
        // Support palm cups the fore-end, with four fingers along the barrel.
        oval(.087,.059,.114,palm,.022,-.01,.01);
        oval(.038,.083,.056,guard,.003,.035,-.018,-.38);
        for (let i=0;i<4;i++) {
          const z=.046-i*.024, reach=[.065,.074,.069,.054][i];
          oval(reach+.023,.031,.027,palm,.031+reach/2,-.008,z);
          oval(.03,.054,.026,rubber,.026+reach,.011,z,0,-.26);
          oval(.029,.026,.025,guard,.015,-.026,z);
        }
      } else {
        // Stagger knuckles and curl fingertips back around the pistol grip.
        oval(.054,.099,.084,palm,.015,0,.009);
        oval(.034,.041,.084,guard,-.047,.027,.009,-.36);
        for(let i=0;i<4;i++) {
          const y=.032-i*.022, z=[.048,.046,.042,.035][i];
          oval(.035,.029,.047,guard,.016,y,z-.018);
          oval(.072,.026,.032,palm,-.012,y,z);
          oval(.026,.023,.038,rubber,-.041,y,z-.011,0,0,.41);
        }
      }
    });
    body.add(upper,lower,hand);
    return {upper,lower,hand,side};
  });
  const head = new THREE.Group();
  const mask = soldierSection('head/' + helmet, (pad, oval, strip, profile, add) => {
    oval(.298,.377,.313,rubber,0,1.556,.025);
    // Tapered respirator with cheek seams and a ribbed filter.
    oval(.246,.171,.159,0x353b38,0,1.503,.117);
    pad(.102,.078,.04,webbing,0,1.494,.193,.19);
    for (let i=-2;i<=2;i++) strip(.008,.047,.007,0x14181a,.016*i,1.495,.213,.19);
    oval(.333,.123,.234,rubber,0,1.606,.084);
    // Rounded ballistic shell with a tucked lower rim and a raised brow.
    profile([[1.652,0,0],[1.659,.181,.204,.012],[1.692,.192,.216,.01],
      [1.749,.182,.202],[1.799,.147,.171,-.006],
      [1.832,.091,.108,-.009],[1.843,0,0]],helmet);
    profile([[1.649,.176,.202,.012],[1.655,.19,.215,.012],
      [1.669,.191,.217,.012],[1.675,.187,.211,.012]],rubber);
    pad(.145,.071,.037,webbing,0,1.714,-.199,-.16);
    pad(.109,.033,.015,trim,0,1.712,-.218,-.16);
    oval(.045,.065,.048,rubber,0,1.601,.199);
    pad(.076,.089,.045,rubber,0,1.747,.206);
    strip(.044,.041,.012,0x515956,0,1.756,.231);
    for (const side of [-1,1]) {
      const yaw = side*.34;
      add(Graphics.shell([[-.035,.142,.08,0],[0,.158,.098,0],[.023,.144,.09,0]]),
        0x141a1c,side*.073,1.608,.18,0,0,yaw);
      add(Graphics.shell([[0,.126,.069,0],[.013,.122,.066,0],[.017,.095,.053,0]]),
        0x304d5c,side*.081,1.61,.201,0,0,yaw);
      oval(.082,.011,.006,0x84a3ac,side*.084,1.629,.217,0,0,yaw);
      strip(.02,.048,.14,webbing,side*.148,1.612,.104,0,0,-side*.24);
      for (const z of [-.125,.125])
        strip(.042,.014,.085,webbing,side*.112,1.783,z,Math.sign(z)*.65,-side*.45);
      strip(.048,.012,.018,0x676a60,side*.084,1.523,.176,.26,-side*.46,side*.5);
      oval(.071,.17,.135,webbing,side*.16,1.591,.006);
      oval(.044,.13,.108,0x55594a,side*.19,1.591,.006);
      pad(.034,.048,.188,rubber,side*.175,1.7,-.02);
      strip(.018,.12,.026,rubber,side*.197,1.654,.008,0,-side*.14);
      for (let i=-2;i<=2;i++) strip(.012,.024,.012,trim,side*.192,1.7,i*.027-.02);
    }
    // Headset boom follows the jaw as the actor looks up and down.
    strip(.014,.015,.192,rubber,-.176,1.544,.105,.38,0,.19);
    oval(.043,.034,.054,0x0d1012,-.156,1.51,.195);
  });
  mask.position.y = -1.4;
  head.scale.set(.735,.78,.79);
  head.add(mask);
  body.add(head);
  const gun = buildSoldierWeaponMesh(weaponRef);
  weaponMount.add(gun);
  // muzzle flash sprite
  const flash = new THREE.Mesh(
    new THREE.PlaneGeometry(0.4, 0.4),
    Graphics.flash);
  flash.position.set(0, 1.324, gun.userData.muzzle);
  flash.visible = false;
  weaponMount.add(flash);
  const tag = showTag ? makeNameSprite(name, '#7ab4f0') : null;
  if (tag) g.add(tag);
  g.userData = { body, tag, chest, shoulders, weaponMount, arms, head, legL, legR, gun, flash,
    weaponKey: gun.userData.weaponKey };
  poseSoldier(g.userData, 0, 0);
  return g;
}

// Per-tier combat knobs beyond the classic four (acc/react/burst/view),
// all consumed in _fireShot / the burst logic — these used to be flat
// constants shared by every tier:
//   head    — headshot chance per landed hit (×w.head damage)
//   dmg     — global damage multiplier (the old flat ×0.8 nerf; veterans
//             hit for full weapon damage)
//   movePen — hit-chance multiplier vs a fast target (>4 m/s); high tiers
//             track a strafing player instead of whiffing
//   fall    — distance divisor in the hit-chance falloff clamp; bigger
//             stays lethal further out
//   scatter — miss-tracer jitter scale; small = misses read as grazes
//   pause   — burst pause [min,max] seconds (uptime between bursts)
//   lost    — seconds a lost target stays engaged before dropping to patrol
//   tactics — opportunistic cover/flank pathing while in combat
const BOT_SKILL = {
  recruit:  { acc: 0.10, react: 850, burst: [2, 5],  view: 38, head: 0.05, dmg: 0.8, movePen: 0.65, fall: 40, scatter: 1.4, pause: [0.60, 1.40], lost: 2.0 },
  regular:  { acc: 0.17, react: 550, burst: [3, 6],  view: 45, head: 0.10, dmg: 0.8, movePen: 0.72, fall: 45, scatter: 1.0, pause: [0.45, 1.05], lost: 2.5 },
  hardened: { acc: 0.30, react: 300, burst: [5, 9],  view: 55, head: 0.18, dmg: 0.9, movePen: 0.82, fall: 55, scatter: 0.6, pause: [0.30, 0.70], lost: 3.5 },
  veteran:  { acc: 0.60, react: 150, burst: [8, 14], view: 70, head: 0.30, dmg: 1.0, movePen: 0.92, fall: 70, scatter: 0.3, pause: [0.15, 0.40], lost: 5.0, tactics: true },
};

let _botCounter = 0;

class Bot {
  // world: { scene, colliders, graph, api: { registerKill, getEnemies, pickSpawn,
  //          tracer, playerDamage, playerPos, difficulty } }
  constructor(name, team, world) {
    this.name = name;
    this.team = team;
    this.world = world;
    this.isPlayer = false;
    this.pos = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.lastShotTime = -99; // minimap does G.time - lastShotTime; keep it a number pre-first-shot
    this.velY = 0;
    this.onGround = true;
    this.alive = false;
    this.hp = 100;
    this.kills = 0; this.deaths = 0; this.assists = 0;
    this.recentDamagers = []; // #16d: enemy hits this life (assist source)
    this.speedNow = 0;
    this.crouched = false;
    this.prone = false;
    this.sprinting = false;
    this.adsAmt = 0;
    this.crouchAmt = 0;
    this.proneAmt = 0;
    this.stanceT = 0;

    const lo = BOT_LOADOUTS[Math.floor(Math.random() * BOT_LOADOUTS.length)];
    this.weapon = WEAPONS[lo.primary];
    this.magLeft = this.weapon.mag;
    this.reloadT = 0;
    this.lethal = lo.lethal || null; // #16b: throwable pick (frag or none)
    this.grenLeft = 0;   // grenades left this life (reset in spawn)
    this.grenCdT = 0;    // throw cooldown / initial arm delay

    const difficulty = world.api.difficultyForTeam ? world.api.difficultyForTeam(team) : world.api.difficulty;
    const s = BOT_SKILL[difficulty] || BOT_SKILL.regular;
    this.difficulty = difficulty || 'regular';
    const v = 0.8 + Math.random() * 0.4;
    this.skill = { ...s, acc: s.acc * v, react: s.react / v };

    this.mesh = buildSoldierMesh(team, name, team === 'tf', this.weapon.key);
    this.mesh.visible = false;
    world.scene.add(this.mesh);

    // AI state
    this.path = null; this.pathIdx = 0;
    this.target = null;
    this.reactT = 0;
    this.shotT = 0;
    this.burstLeft = 0;
    this.burstPause = 0;
    this.strafeDir = 1; this.strafeT = 0;
    this.lastKnown = null; this.lostT = 0;
    this.canSee = false;
    this.combatPath = null; this.combatPathIdx = 0;
    this.tacticT = 0; this.tacticKind = null;
    this.scanT = Math.random() * 0.15;
    this.stuckT = 0; this.lastPos = new THREE.Vector3();
    this.lastUnstickWp = -1; this.unstickN = 0;
    this.watchdogSnaps = 0; // #16: hard watchdog re-snaps this match (verification counter)
    this.wanderT = 0; this.wanderDir = { x: 0, z: 0 };
    this.respawnT = 1 + Math.random() * 2;
    this.deathAnimT = 0;
    this.walkPhase = Math.random() * 10;
    this.flashT = 0;
    this._stepT = 0;
    this.stunT = 0; // stun grenade: frozen while > 0
    this.dazeT = 0; // ...and accuracy stays blown until this runs out
    this.blindT = 0; // P48 flashbang: whiteout — perceiving nothing while > 0
    this.spawnProtectT = 0; // #18a: spawn invuln window, set on spawn()
  }

  bodyHeight() {
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(BOT_MOVE.standHeight, BOT_MOVE.crouchHeight, this.crouchAmt),
      BOT_MOVE.proneHeight,
      this.proneAmt);
  }

  hitHeight() {
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(BOT_MOVE.standHit, BOT_MOVE.crouchHit, this.crouchAmt),
      BOT_MOVE.proneHit,
      this.proneAmt);
  }

  _canUseHeight(height) {
    return typeof _fitsAt !== 'function' || _fitsAt(this.pos, this.pos.y, 0.38, height, this.world.colliders);
  }

  _setMovementAbility(kind) {
    if (kind === 'prone') {
      this.prone = true;
      this.crouched = false;
      this.sprinting = false;
    } else if (kind === 'crouch') {
      if (!this._canUseHeight(BOT_MOVE.crouchHeight)) return;
      this.prone = false;
      this.crouched = true;
      this.sprinting = false;
    } else {
      if (!this._canUseHeight(BOT_MOVE.standHeight)) return;
      this.prone = false;
      this.crouched = false;
      this.sprinting = kind === 'sprint';
    }
  }

  _updateMovementAbility(dt, moveLen, dist) {
    this.stanceT -= dt;
    let next = 'stand';
    const moving = moveLen > 0.25;
    if (this.target && this.target.alive) {
      const visibleCombat = this.canSee || (this.blindT > 0 && this.lastKnown);
      if (!visibleCombat && this.lastKnown && moving) next = 'sprint';
      else if (this.reloadT > 0.35 || this.tacticKind === 'cover') next = 'crouch';
      else if (visibleCombat && dist > 16 && !moving &&
               (this.weapon.model === 'sniper' || this.weapon.model === 'lmg')) next = 'prone';
      else if (visibleCombat && !moving && dist > 8) next = 'crouch';
      else next = 'stand';
    } else if (this.lastKnown && moving) {
      next = 'sprint';
    }
    if (next !== 'sprint' && this.sprinting) this.sprinting = false;
    if (this.stanceT <= 0 || next === 'sprint' || this.prone || this.crouched) {
      this._setMovementAbility(next);
      this.stanceT = next === 'prone' ? 1.1 : next === 'crouch' ? 0.7 : 0.35;
    }
  }

  _updatePose(dt) {
    const cWant = this.crouched ? 1 : 0;
    const pWant = this.prone ? 1 : 0;
    this.crouchAmt += (cWant - this.crouchAmt) * Math.min(1, dt * 10);
    this.proneAmt += (pWant - this.proneAmt) * Math.min(1, dt * 8);
    const raise = this.canSee && !this.sprinting ? 1 : 0;
    this.adsAmt += (raise-this.adsAmt)*(1-Math.exp(-dt*12));
    poseSoldier(this.mesh.userData, this.crouchAmt, this.proneAmt,
      this.canSee ? this.pitch : 0, this.sprinting, Math.max(0, this.flashT/.05), this.adsAmt);
    this.mesh.userData.botPose = {
      crouched: this.crouched,
      prone: this.prone,
      sprinting: this.sprinting,
      bodyHeight: this.bodyHeight(),
      hitHeight: this.hitHeight(),
    };
  }

  spawn() {
    const p = this.world.api.pickSpawn(this.team);
    this.pos.copy(p);
    // face the map center rather than whatever yaw we died holding
    this.yaw = Math.atan2(-p.x, -p.z);
    this.pitch = 0;
    this.velY = 0;
    this.onGround = true;
    this.crouched = false; this.prone = false; this.sprinting = false;
    this.adsAmt = 0;
    this.crouchAmt = 0; this.proneAmt = 0; this.stanceT = 0;
    this.hp = 100;
    this.alive = true;
    this._looted = false; // #6: fresh corpse can be looted again by SCAVENGER
    if (this.world.api.prepareBotSpawn) this.world.api.prepareBotSpawn(this);
    this.magLeft = this.weapon.mag;
    this.reloadT = 0;
    this.target = null; this.lastKnown = null;
    this.lastShotTime = -99; // don't let a pre-death shot flash our new spot on the minimap
    this.pingedUntil = 0; // P51: a snapshot mark dies with the marked life
    this.path = null; this.combatPath = null; this.tacticKind = null;
    this.mesh.visible = true;
    this.mesh.rotation.set(0, this.yaw, 0);
    this.mesh.position.copy(this.pos);
    this.lastPos.copy(this.pos);
    this.stuckT = 0;
    this.stunT = 0; this.dazeT = 0; this.blindT = 0; // death clears the stars (and the whiteout)
    this.spawnProtectT = 3; // #18a: 3 s spawn invuln, cancelled by firing
    // #16b: one frag per life, with a short arm delay so a bot doesn't lob
    // off the spawn instantly
    this.grenLeft = this.lethal ? 1 : 0;
    this.grenCdT = 3 + Math.random() * 3;
    this.recentDamagers.length = 0; // #16d: fresh life clears assist sources
  }

  // A shot rang out: enemies within earshot learn the shooter's position
  // and go investigate. Walls muffle — a blocked line halves the radius.
  hearShot(shooter, radius) {
    if (!this.alive || shooter === this || shooter.team === this.team) return;
    // P61: jammed comms cut the radio — no lastKnown intel from gunfire
    // or explosions while the jam holds. Eyes still work (the vision
    // loop) and getting shot still reveals the attacker (hurt()).
    if (this.world.api.commsJammed && this.world.api.commsJammed(this)) return;
    const d = this.pos.distanceTo(shooter.pos);
    if (d > radius) return;
    if (d > radius * 0.5) {
      const ear = new THREE.Vector3(this.pos.x, this.pos.y + this.bodyHeight() - .1, this.pos.z);
      const src = new THREE.Vector3(shooter.pos.x, entityChestY(shooter), shooter.pos.z);
      if (!losClear(ear, src, this.world.colliders)) return;
    }
    // re-path only toward a genuinely new position — automatics call this
    // ~10×/s and re-rolling the path every shot would jitter and cost
    const fresh = !this.lastKnown || this.lastKnown.distanceTo(shooter.pos) > 4;
    this.lastKnown = shooter.pos.clone();
    if (fresh && !this.target) this.path = null;
  }

  // A stun grenade got them: aim and movement freeze while stunT runs,
  // and accuracy stays blown (dazeT, see _fireShot) for a beat after
  // they can move again — recovering, not instantly back to laser aim.
  stun(dur) {
    if (!this.alive) return;
    this.stunT = Math.max(this.stunT, dur);
    this.dazeT = Math.max(this.dazeT, dur + 2);
  }

  // P48: a flashbang got them: the world is white. blindT gates the
  // perception scan — no fresh acquisitions, canSee forced false — so an
  // engaged bot keeps its target but falls back to spraying blind at
  // lastKnown; accuracy stays blown (dazeT) while they blink it off.
  // Movement and turning stay whole: flash denies information, not legs.
  flash(dur) {
    if (!this.alive) return;
    this.blindT = Math.max(this.blindT, dur);
    this.dazeT = Math.max(this.dazeT, dur + 2);
  }

  hurt(dmg, attacker, weaponName, headshot, bypassProtect) {
    if (!this.alive) return false;
    if (this.spawnProtectT > 0 && !bypassProtect) return false; // #18a spawn invuln
    // match stats — damage taken, and dealt to a hand on another team
    this.dmgTaken = (this.dmgTaken || 0) + dmg;
    if (attacker && attacker.team !== this.team)
      attacker.dmgDealt = (attacker.dmgDealt || 0) + dmg;
    this.hp -= dmg;
    // #21: only the player's own hits pop numbers — bot-vs-bot chatter would flood it.
    if (attacker && attacker.isPlayer) UI.damageFloat(this, dmg, !!headshot);
    this.world.api.recordDamage(this, attacker); // #16d: assist tracking
    // getting shot reveals the attacker
    if (attacker && attacker.team !== this.team && attacker.alive) {
      this.lastKnown = attacker.pos.clone();
      if (!this.target) this.reactT = this.skill.react * 0.5 / 1000; // react is ms
    }
    if (this.hp <= 0) {
      this.alive = false;
      this.deaths++;
      if (attacker) attacker.kills++;
      this.respawnT = 4;
      this.deathAnimT = 2.2;
      if (this.world.api.noteReplayDeath) this.world.api.noteReplayDeath(this);
      this.world.api.registerKill(attacker, this, weaponName, headshot);
    }
    return true;
  }

  // Close enough to turn for the next waypoint? Corners may only be cut when
  // the way ahead is clear, or a doorway turn runs into the frame.
  _waypointReached(path, idx, dist) {
    const { points } = this.world.graph, wp = points[path[idx]], next = points[path[idx + 1]];
    if (dist >= 0.9 || Math.abs(wp.y - this.pos.y) >= 0.5) return false;
    if (dist < 0.22 || !next) return true;
    return corridorClear(this.pos.clone().setY(this.pos.y + 1.1), next.clone().setY(next.y + 1.1),
      this.world.colliders, true);
  }

  _pickNewPath() {
    const g = this.world.graph;
    if (!g.points.length) return;
    const from = nearestWaypoint(g, this.pos, this.world.colliders);
    let to;
    if (this.lastKnown && Math.random() < 0.75) {
      to = nearestWaypoint(g, this.lastKnown, this.world.colliders);
    } else {
      to = Math.floor(Math.random() * g.points.length);
      // Large arenas: favour the busier of a few random destinations, so
      // patrols drift toward the fight instead of wandering empty rooms.
      if (g.points.length > 450) {
        const heat = i => Math.min(...this.world.api.getEnemies(this.team)
          .filter(e => e.alive).map(e => e.pos.distanceTo(g.points[i])));
        for (let n = 0; n < 3; n++) {
          const other = Math.floor(Math.random() * g.points.length);
          if (heat(other) < heat(to)) to = other;
        }
      }
    }
    const path = navPath(g, from, to);
    this.path = path;
    // walk to the entry waypoint first unless already standing on it —
    // heading straight for the second node can cut through geometry
    this.pathIdx = (path && path.length > 1 && this.pos.distanceTo(g.points[from]) < 1.1) ? 1 : 0;
  }

  _pickVeteranTactic(kind) {
    const g = this.world.graph;
    const targetPos = this.canSee && this.target && this.target.alive ? this.target.pos : this.lastKnown;
    if (!this.skill.tactics || !targetPos || !g.points.length) return false;

    const from = nearestWaypoint(g, this.pos, this.world.colliders);
    const targetChest = new THREE.Vector3(targetPos.x, targetPos.y + 1.2, targetPos.z);
    const botFromTarget = new THREE.Vector2(this.pos.x - targetPos.x, this.pos.z - targetPos.z);
    if (botFromTarget.lengthSq() < 0.001) botFromTarget.set(0, 1);
    botFromTarget.normalize();

    // Search the directed graph once. Limit routes to seven hops, as before.
    const parent = new Int32Array(g.points.length).fill(-1);
    const hops = new Uint8Array(g.points.length);
    const queue = [from];
    parent[from] = from;
    for (let i = 0; i < queue.length; i++) {
      const node = queue[i];
      if (hops[node] === 7) break;
      for (const next of g.edges[node]) {
        if (parent[next] !== -1) continue;
        parent[next] = node;
        hops[next] = hops[node] + 1;
        queue.push(next);
      }
    }

    let best = -1, bestScore = -Infinity;
    const eye = new THREE.Vector3(), rel = new THREE.Vector2();
    for (const i of queue) {
      const p = g.points[i];
      if (i === from || p.y > .75) continue;
      const selfD = this.pos.distanceTo(p), targetD = targetPos.distanceTo(p);
      if (selfD < 2.5 || selfD > 18 || targetD < 4 || targetD > this.skill.view) continue;
      rel.set(p.x - targetPos.x, p.z - targetPos.z).normalize();
      const lateral = Math.abs(botFromTarget.cross(rel));
      if (kind === 'flank' && lateral <= .42) continue;

      eye.set(p.x, p.y + 1.6, p.z);
      const clear = losClear(eye, targetChest, this.world.colliders);
      // Smoke can dissipate during a reload. Require solid cover for a retreat.
      if (kind === 'cover' ? clear : !clear || this.world.api.smokeBlocked(eye, targetChest)) continue;
      const score = (kind === 'cover'
        ? 9 - selfD * .25 + Math.min(targetD, 18) * .08
        : lateral * 8 - selfD * .22) - hops[i] * .2 + Math.random();
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) return false;
    const route = [best];
    while (best !== from) { best = parent[best]; route.push(best); }
    this.combatPath = route.reverse();
    this.combatPathIdx = this.pos.distanceTo(g.points[from]) < 1.1 ? 1 : 0;
    this.tacticKind = kind;
    return true;
  }

  _updateVeteranTactic(dt, dist) {
    if (!this.skill.tactics || !this.target || !this.target.alive) return;
    if (this.combatPath && this.combatPathIdx < this.combatPath.length) return;
    this.combatPath = null; this.tacticKind = null;
    this.tacticT -= dt;
    if (this.tacticT > 0) return;

    const needsCover = this.reloadT > 0.35 || this.hp < 45 || (!this.canSee && this.lastKnown);
    const shouldFlank = this.canSee && dist > 7 && dist < 42 && Math.random() < 0.65;
    if (needsCover && this._pickVeteranTactic('cover')) {
      this.tacticT = 1.0 + Math.random() * 0.6;
    } else if (shouldFlank && this._pickVeteranTactic('flank')) {
      this.tacticT = 2.0 + Math.random() * 1.4;
    } else {
      this.tacticT = 0.7 + Math.random() * 0.8;
    }
  }

  // Stuck against geometry: pull back onto the graph by walking straight
  // at a nearby visible waypoint instead of re-rolling the same path.
  // Rotates among a few candidates because "visible" is a zero-width ray:
  // a snag dead-ahead (post edge, low furniture) can block the body while
  // LOS stays clear, so retrying the same waypoint would loop forever.
  _unstick() {
    this.path = null;
    if (this.target && this.target.alive) {
      // A blocked flank overrides strafing until the route is released.
      this.combatPath = null;
      this.tacticKind = null;
      this.tacticT = .8;
      this.strafeDir *= -1;
      this.strafeT = .8;
      return;
    }
    const g = this.world.graph;
    if (!g.points.length) return;
    if (this.unstickN >= 2) {
      // straight walks at visible waypoints keep clipping the same snag
      // (all candidates can be collinear, e.g. a corridor) — wander a
      // random direction instead until some angle slides the bot free
      const a = Math.random() * Math.PI * 2;
      this.wanderDir = { x: Math.sin(a), z: Math.cos(a) };
      this.wanderT = 0.4 + Math.random() * 0.5;
      return;
    }
    let cands = visibleWaypoints(g, this.pos, this.world.colliders, 4);
    if (cands.length > 1) cands = cands.filter(i => i !== this.lastUnstickWp);
    const wp = cands.length ? cands[Math.floor(Math.random() * cands.length)]
                            : nearestWaypoint(g, this.pos);
    this.lastUnstickWp = wp;
    this.path = [wp];
    this.pathIdx = 0;
  }

  // #16 watchdog escalation: unstickN has counted several straight no-progress
  // windows (each 1.2 s) and the ordinary unsticks haven't freed this bot —
  // re-resolve at the nearest visible waypoint and jitter yaw, so the next
  // move axis differs from the geometry that keeps snagging the body.
  _watchdogSnap() {
    this.watchdogSnaps++;
    const g = this.world.graph;
    if (!g.points.length) return;
    const cands = visibleWaypoints(g, this.pos, this.world.colliders, 4);
    const wp = cands.length ? cands[Math.floor(Math.random() * cands.length)]
                            : nearestWaypoint(g, this.pos, this.world.colliders);
    this.lastUnstickWp = wp;
    this.path = [wp];
    this.pathIdx = 0;
    this.combatPath = null; this.tacticKind = null; this.tacticT = .8;
    this.strafeDir *= -1; this.strafeT = .8;
    this.yaw += (Math.random() - 0.5) * 1.4; // jitter the snag axis
    this.stuckT = 0;
  }

  _scanForTarget() {
    // P48: flashed — perceive nothing. Keep the current target (the
    // engagement survives the blink) but canSee goes false, which routes
    // the combat block to blind-spraying at lastKnown. lostT doesn't
    // grow here: the loss clock starts when the eyes come back.
    if (this.blindT > 0) { this.canSee = false; return; }
    const enemies = this.world.api.getEnemies(this.team);
    let best = null, bestD = Infinity;
    const eye = new THREE.Vector3(this.pos.x, this.pos.y + this.bodyHeight() - .1, this.pos.z);
    const chest = new THREE.Vector3();
    for (const e of enemies) {
      if (!e.alive) continue;
      let view = this.skill.view;
      if (e.isPlayer && e.perks && e.perks.has('coldblooded')) view *= 0.7;
      const d = this.pos.distanceTo(e.pos);
      if (d > view) continue;
      // field of view check (ignored if enemy is very close or hurt us recently)
      const dx = e.pos.x - this.pos.x, dz = e.pos.z - this.pos.z;
      const angTo = Math.atan2(dx, dz);
      let diff = Math.abs(angTo - this.yaw) % (Math.PI * 2);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      const isKnown = this.lastKnown && e.pos.distanceTo(this.lastKnown) < 6;
      if (d > 4 && diff > 1.05 && !isKnown) continue;
      chest.set(e.pos.x, entityChestY(e), e.pos.z);
      if (!losClear(eye, chest, this.world.colliders)) continue;
      if (this.world.api.smokeBlocked(eye, chest)) continue; // smoke is opaque
      if (d < bestD) { bestD = d; best = e; }
    }
    this.canSee = !!best;
    if (best) {
      if (this.target !== best) {
        let react = this.skill.react;
        if (best.isPlayer && best.perks && best.perks.has('ninja')) react *= 1.4;
        this.reactT = Math.max(this.reactT, react / 1000 * (0.75 + Math.random() * 0.5));
        this.combatPath = null;
        this.tacticKind = null;
        this.target = best;
      }
      this.lastKnown = best.pos.clone();
      this.lostT = 0;
    } else if (this.target) {
      this.lostT += 0.15;
      // high tiers hold the engagement on a lost target longer before
      // shrugging and going back to patrol
      if (this.lostT > this.skill.lost) { this.target = null; this.path = null; }
    }
  }

  _fireShot() {
    const w = this.weapon;
    const t = this.target;
    if (!t || !t.alive) return;
    this.spawnProtectT = 0; // #18a: firing ends this bot's spawn invuln
    // P48: a blinded bot shoots at where it LAST SAW the target, not at
    // the live position — every aim/LOS/hit computation below anchors on
    // `tp`. A hit can only land if the target actually stayed near that
    // spot (checked after the roll); otherwise the burst is pure spray.
    const blindAim = this.blindT > 0 && this.lastKnown ? this.lastKnown : null;
    const tp = blindAim || t.pos;
    const dist = this.pos.distanceTo(tp);
    const muzzle = new THREE.Vector3(this.pos.x, this.pos.y + this.bodyHeight() - .25, this.pos.z);

    // hard wall check per shot — a blocked line of fire can never damage;
    // smoke counts (a target lost in smoke gets sprayed at, never hit)
    const chestCheck = new THREE.Vector3(tp.x, entityChestY(t), tp.z);
    const blocked = !losClear(muzzle, chestCheck, this.world.colliders) ||
      this.world.api.smokeBlocked(muzzle, chestCheck);

    // P76: Gun Game's final tomahawk tier is a close-range thrown weapon,
    // not a generic hitscan firearm. Bots must push in and make a risky,
    // readable throw instead of sniping with the axe definition.
    if (w.throwWeapon) {
      if (dist > 11 || blocked) return;
      let chance = this.skill.acc * THREE.MathUtils.clamp(1.15 - dist / 13, 0.08, 0.65);
      if (t.speedNow > 4) chance *= this.skill.movePen;
      if (this.dazeT > 0) chance *= 0.2;
      const hit = Math.random() < chance && (!blindAim || t.pos.distanceTo(blindAim) < 1.5);
      const aim = new THREE.Vector3(tp.x, entityChestY(t), tp.z);
      if (!hit) {
        aim.x += (Math.random() - 0.5) * 2.2;
        aim.y += (Math.random() - 0.25) * 1.2;
        aim.z += (Math.random() - 0.5) * 2.2;
      }
      this.world.api.tracer(muzzle, aim);
      AudioSys.throwWhoosh();
      if (hit) {
        if (t.isPlayer) this.world.api.playerDamage(150, this, w.name, false, false, { origin: muzzle.clone(), aim: aim.clone() });
        else t.hurt(150, this, w.name, false);
      }
      this.magLeft--;
      if (this.magLeft <= 0) {
        this.reloadT = w.reload;
        this.magLeft = w.mag;
        this.burstLeft = 0;
      }
      return;
    }

    // skill roll — falloff distance, moving-target penalty, headshot rate
    // and the damage multiplier all come off the tier (see BOT_SKILL)
    let chance = this.skill.acc * THREE.MathUtils.clamp(1.55 - dist / this.skill.fall, 0.25, 1.2);
    if (t.speedNow > 4) chance *= this.skill.movePen;
    if (t.prone) chance *= 0.55;      // flat on the deck: hardest target
    else if (t.crouched) chance *= 0.85;
    if (w.model === 'sniper') chance *= 1.25;
    if (this.dazeT > 0) chance *= 0.25; // stun aftermath: can barely aim
    const hit = !blocked && Math.random() < chance &&
      (!blindAim || t.pos.distanceTo(blindAim) < 2); // P48: moved off the spot = unhittable while blind

    // damage with falloff
    const fall = THREE.MathUtils.clamp((dist - w.range[0]) / (w.range[1] - w.range[0]), 0, 1);
    let dmg = THREE.MathUtils.lerp(w.dmg, w.minDmg, fall) * this.skill.dmg;
    if (w.pellets) dmg *= w.pellets * 0.5;
    const headshot = hit && Math.random() < this.skill.head;
    if (headshot) dmg *= w.head;

    // tracer: to the chest if hit, offset if missed — high tiers scatter
    // tight, so even their misses crack close (blind spray anchors on tp)
    const aim = new THREE.Vector3(tp.x, entityChestY(t), tp.z);
    if (!hit) {
      const sc = this.skill.scatter;
      aim.x += (Math.random() - 0.5) * 2.4 * sc;
      aim.y += (Math.random() - 0.3) * 1.6 * sc;
      aim.z += (Math.random() - 0.5) * 2.4 * sc;
    }
    const dir = aim.clone().sub(muzzle).normalize();
    this.pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
    const wallHit = rayWorld(muzzle, dir, muzzle.distanceTo(aim) + 2, this.world.colliders);
    const end = (wallHit && wallHit.dist < muzzle.distanceTo(aim) - 0.5) ? wallHit.point : aim;
    this.world.api.tracer(muzzle, end);
    this.flashT = 0.05;

    AudioSys.shot(w.audio || w.model, this.pos.distanceTo(this.world.api.playerPos()),
      this.world.api.audioPan(this.pos), w.suppressed); // P55: scaffolding — bot defs carry no attachments today
    this.world.api.noteShot(this);

    // #53 bullet-whiz: an enemy miss whose tracer cracks within ~1 m of the
    // player's head gets one directional flyby — audio-only (reduced motion
    // needs no path), panned by azimuth, and a landed hit never doubles up.
    if (!hit && this.team !== this.world.api.playerTeam &&
        typeof player !== 'undefined' && player.alive) {
      _whizHead.set(player.pos.x, player.pos.y + eyeHeight(), player.pos.z);
      _whizSeg.copy(end).sub(muzzle);
      let s = 0;
      if (_whizSeg.lengthSq() > 1e-6) {
        _whizTmp.set(_whizHead.x - muzzle.x, _whizHead.y - muzzle.y, _whizHead.z - muzzle.z);
        s = THREE.MathUtils.clamp(_whizTmp.dot(_whizSeg) / _whizSeg.lengthSq(), 0, 1);
      }
      _whizClosest.copy(muzzle).addScaledVector(_whizSeg, s);
      if (_whizClosest.distanceTo(_whizHead) < 1.0)
        AudioSys.bulletWhiz(this.world.api.audioPan(_whizClosest));
    }

    if (hit) {
      this.hits = (this.hits || 0) + 1; // match stats — accuracy numerator
      if (t.isPlayer) this.world.api.playerDamage(Math.round(dmg), this, w.name, headshot, false, { origin: muzzle.clone(), aim: aim.clone() });
      else t.hurt(Math.round(dmg), this, w.name, headshot);
    }

    this.magLeft--;
    if (this.magLeft <= 0) {
      this.reloadT = w.reload; // per-weapon reload, same rule as the player
      this.magLeft = w.mag;
      this.burstLeft = 0;
    }
  }

  update(dt) {
    const ud = this.mesh.userData;

    // ---- dead: play fall anim, wait for respawn
    if (!this.alive) {
      if (this.deathAnimT > 0) {
        this.deathAnimT -= dt;
        this.mesh.rotation.x = Math.max(this.mesh.rotation.x - dt * 7, -Math.PI / 2);
        if (this.deathAnimT <= 0) this.mesh.visible = false;
      }
      this.respawnT -= dt;
      if (this.respawnT <= 0 && this.world.api.matchLive() &&
          (!this.world.api.canRespawn || this.world.api.canRespawn())) this.spawn();
      return;
    }

    // ---- spawn invulnerability (#18a): tick even while stunned so the
    // window can't be extended by getting flashed right off the spawn
    if (this.spawnProtectT > 0) this.spawnProtectT -= dt;

    // ---- stunned: frozen in place — no turning, moving, perceiving or
    // firing; gravity still applies so a stunned bot doesn't hover
    if (this.stunT > 0) {
      this.stunT -= dt;
      this.velY -= 13 * dt;
      this._updatePose(dt);
      this.onGround = moveEntity(this.pos, 0.38, this.bodyHeight(), 0, this.velY * dt, 0,
        this.world.colliders, 0);
      if (this.onGround && this.velY < 0) this.velY = 0;
      this.speedNow = 0;
      if (this.flashT > 0) { this.flashT -= dt; ud.flash.visible = this.flashT > 0; }
      // P53: daze/blind clocks keep running while stunned — the early return
      // below must not extend their real-world duration past the design window
      if (this.dazeT > 0) this.dazeT -= dt;
      if (this.blindT > 0) this.blindT -= dt;
      this.mesh.position.copy(this.pos);
      animateStride(ud, 0, 0, false, this.crouchAmt, this.proneAmt);
      return;
    }
    if (this.dazeT > 0) this.dazeT -= dt;
    if (this.blindT > 0) this.blindT -= dt; // P48: blinking the flash off

    // ---- perception (staggered)
    this.scanT -= dt;
    if (this.scanT <= 0) { this.scanT = 0.15; this._scanForTarget(); }

    if (this.reactT > 0) this.reactT -= dt;
    if (this.reloadT > 0) this.reloadT -= dt;
    if (this.grenCdT > 0) this.grenCdT -= dt; // #16b throw cooldown
    if (this.flashT > 0) { this.flashT -= dt; ud.flash.visible = this.flashT > 0; ud.flash.rotation.z = Math.random() * Math.PI * 2; }

    const w = this.weapon;
    let moveX = 0, moveZ = 0, wantYaw = this.yaw;
    let targetDist = Infinity;

    if (this.target && this.target.alive && (this.canSee || this.lastKnown)) {
      // ---- combat: face target, strafe, fire bursts
      // Keep facing the last sighting when the target breaks line of sight.
      const anchor = this.canSee ? this.target.pos : this.lastKnown;
      const dx = anchor.x - this.pos.x, dz = anchor.z - this.pos.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      targetDist = dist;
      wantYaw = Math.atan2(dx, dz);
      this._updateVeteranTactic(dt, dist);
      // ---- grenade throw (#16b): lob a frag to flush a target holding
      // cover (out of sight but still engaged) or to dislodge a camper at
      // range — never point-blank (self-blast) or across the whole map, and
      // on a long cooldown so it's a threat, not a mortar barrage
      if (this.grenLeft > 0 && this.grenCdT <= 0) {
        const aim = this.canSee ? this.target.pos : this.lastKnown;
        if (aim) {
          const gd = Math.hypot(aim.x - this.pos.x, aim.z - this.pos.z);
          if (gd > 8 && gd < 26 && (!this.canSee || this.target.speedNow < 2)) {
            this.world.api.throwGrenade(this, this.lethal, aim);
            this.spawnProtectT = 0; // throwing ends spawn invuln (like firing)
            this.grenLeft--;
            this.grenCdT = 7 + Math.random() * 4;
          }
        }
      }
      // Veteran tactical movement can temporarily replace the simple strafe:
      // move through a graph path toward cover or a flank, while still facing
      // and firing at the target whenever line of fire is clear.
      if (this.combatPath && this.combatPathIdx < this.combatPath.length) {
        const wp = this.world.graph.points[this.combatPath[this.combatPathIdx]];
        const tx = wp.x - this.pos.x, tz = wp.z - this.pos.z;
        const td = Math.sqrt(tx * tx + tz * tz);
        if (this._waypointReached(this.combatPath, this.combatPathIdx, td)) this.combatPathIdx++;
        else if (td > .001) { moveX = tx / td; moveZ = tz / td; }
        else if (this.onGround) this._unstick();
      } else {
        this.combatPath = null; this.tacticKind = null;
      }
      // strafe unless sniping or following a veteran tactic path
      this.strafeT -= dt;
      if (!this.combatPath) {
        if (this.strafeT <= 0) { this.strafeT = 0.7 + Math.random() * 0.9; this.strafeDir = Math.random() < 0.5 ? -1 : 1; }
      }
      if (!this.combatPath && w.model !== 'sniper' && dist > 4) {
        const px = Math.cos(wantYaw), pz = -Math.sin(wantYaw);
        moveX = px * this.strafeDir * 0.55;
        moveZ = pz * this.strafeDir * 0.55;
        // shotgun bots push in to their falloff range instead of plinking
        const pushDist = w.throwWeapon ? 8 : w.pellets ? 10 : 26;
        if (dist > pushDist) { moveX += Math.sin(wantYaw) * 0.5; moveZ += Math.cos(wantYaw) * 0.5; }
      }
      // firing — only while the target is actually visible (canSee is
      // refreshed by the perception scan; _fireShot re-verifies per shot).
      // P48: a BLINDED bot keeps shooting — blind, at lastKnown (_fireShot
      // re-anchors); suppressive spray is the flash's designed output.
      if (this.reactT <= 0 && this.reloadT <= 0 &&
          (this.canSee || (this.blindT > 0 && this.lastKnown))) {
        this.shotT -= dt;
        if (this.burstLeft <= 0) {
          this.burstPause -= dt;
          if (this.burstPause <= 0) {
            const [bMin, bMax] = this.skill.burst;
            const [pMin, pMax] = this.skill.pause;
            this.burstLeft = w.mode === 'auto' ? bMin + Math.floor(Math.random() * (bMax - bMin + 1))
              : w.mode === 'burst' ? (w.burstCount || 3) : 1;
            this.burstPause = pMin + Math.random() * (pMax - pMin);
            if (w.mode === 'bolt') this.burstPause += 0.9;
            if (w.mode === 'semi') this.burstPause = Math.min(this.burstPause, 0.25 + Math.random() * 0.3);
            if (w.mode === 'burst') this.burstPause = Math.max(this.burstPause, w.burstDelay || 0.19);
          }
        }
        if (this.burstLeft > 0 && this.shotT <= 0) {
          this.shotT = 60 / w.rpm;
          this.burstLeft--;
          this._fireShot();
        }
      }
    } else if (this.wanderT > 0) {
      // ---- unstick wander (see _unstick)
      this.wanderT -= dt;
      moveX = this.wanderDir.x; moveZ = this.wanderDir.z;
      wantYaw = Math.atan2(moveX, moveZ);
    } else {
      // ---- patrol
      if (!this.path || this.pathIdx >= this.path.length) this._pickNewPath();
      if (this.path && this.pathIdx < this.path.length) {
        const wp = this.world.graph.points[this.path[this.pathIdx]];
        const dx = wp.x - this.pos.x, dz = wp.z - this.pos.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        // reached only when at the waypoint's level too — standing under an
        // upstairs node must not count, and a stair node must not register
        // from halfway up the flight (turning early clips the hole rail)
        if (this._waypointReached(this.path, this.pathIdx, d)) this.pathIdx++;
        else if (d > .001) {
          moveX = dx / d; moveZ = dz / d;
          wantYaw = Math.atan2(dx, dz);
        } else if (this.onGround) {
          // Same X/Z, different floor. Replan instead of normalizing a zero vector.
          this.path = null;
        }
      }
      if (this.lastKnown && this.pos.distanceTo(this.lastKnown) < 2.5) this.lastKnown = null;
    }

    // ---- turn smoothly
    let dy = wantYaw - this.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw += THREE.MathUtils.clamp(dy, -8 * dt, 8 * dt);

    // ---- move with collisions (same physics as the player: gravity +
    // step-up so bots climb stairs and low ledges, and fall off edges)
    const len = Math.sqrt(moveX * moveX + moveZ * moveZ);
    this._updateMovementAbility(dt, len, targetDist);
    this._updatePose(dt);
    let speed = 4.6 * ((this.weapon && this.weapon.speed) || 1); // P31: bots pay the weapon mobility tax too
    if (this.sprinting && this.onGround) speed *= BOT_MOVE.sprintMult;
    else if (this.proneAmt > 0.5) speed *= BOT_MOVE.proneMult;
    else if (this.crouchAmt > 0.5) speed *= BOT_MOVE.crouchMult;
    this.speedNow = len * speed;
    let sx = 0, sz = 0;
    if (len > 0.01) {
      // partial-length move vectors (strafing) keep their reduced speed
      sx = (moveX / len) * speed * Math.min(1, len) * dt;
      sz = (moveZ / len) * speed * Math.min(1, len) * dt;
    }
    this.velY -= 13 * dt;
    this.onGround = moveEntity(this.pos, 0.38, this.bodyHeight(), sx, this.velY * dt, sz,
      this.world.colliders, this.onGround ? 0.55 : 0);
    if (this.onGround && this.velY < 0) this.velY = 0;
    if (len > 0.01) {
      // stuck detection while pathing
      this.stuckT += dt;
      if (this.stuckT > 1.2) {
        if (this.pos.distanceTo(this.lastPos) < 0.35) {
          this.unstickN++;
          // #16: a few seconds of straight no-progress means the ordinary
          // unsticks aren't freeing this bot — escalate to the watchdog snap.
          if (this.unstickN >= 3) this._watchdogSnap();
          else this._unstick();
        } else this.unstickN = 0;
        this.lastPos.copy(this.pos);
        this.stuckT = 0;
      }
    }

    // ---- footstep audio: enemy steps only, panned + attenuated, so the
    // player can track unseen hostiles by ear (teammates would be noise)
    if (this.team !== this.world.api.playerTeam && this.onGround && this.speedNow > 0.5) {
      this._stepT -= dt;
      if (this._stepT <= 0) {
        this._stepT = this.sprinting ? 0.33 : this.speedNow > 3.5 ? 0.38 : 0.55;
        AudioSys.footstep(this.sprinting || this.speedNow > 3.5,
          this.pos.distanceTo(this.world.api.playerPos()),
          this.world.api.audioPan(this.pos));
      }
    }

    // ---- animate
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.set(0, this.yaw, 0);
    this.walkPhase += dt * Math.min(13, this.speedNow * 2.2);
    animateStride(ud, this.walkPhase, this.speedNow, this.sprinting, this.crouchAmt, this.proneAmt);
  }
}
