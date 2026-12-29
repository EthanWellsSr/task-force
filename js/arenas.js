// Arenas laid out from measured overhead plans. Plan coordinates are the
// pixels of the reference image (u right, v down), which map straight onto
// world +x and +z, so a layout can be checked by laying it over the plan.
const HALF_TURN = Math.PI / 2;
class Blueprint {
  constructor(k, u0, v0, scale) {
    Object.assign(this, { k, u0, v0, scale, seeds: [], lamps: [], rooms: [] });
  }
  x(u) { return (u - this.u0) * this.scale; }
  z(v) { return (v - this.v0) * this.scale; }
  points(list) { return list.map(([u, v]) => [this.x(u), this.z(v)]); }

  // Axis-aligned wall between two plan points. Gaps are
  // [centre in plan px, width in m, bottom, top]; doorways seed both sides.
  wall(u1, v1, u2, v2, h, color, { gaps = [], t = .2, y = 0 } = {}) {
    const alongX = Math.abs(u2 - u1) >= Math.abs(v2 - v1);
    const along = p => alongX ? this.x(p) : this.z(p);
    const at = alongX ? this.z(v1) : this.x(u1);
    const ends = (alongX ? [u1, u2] : [v1, v2]).map(along).sort((a, b) => a - b);
    const openings = gaps.map(([centre, width, bottom = 0, top = 2.2]) => {
      const c = along(centre);
      if (!bottom) for (const side of [-.95, 0, .95])
        this.seeds.push(alongX ? [c, at + side, y] : [at + side, c, y]);
      return { a: c - width / 2, b: c + width / 2, bottom, top };
    });
    // Run corners through each other so joints have no visible notch.
    this.k.wall(alongX ? 'x' : 'z', ends[0] - t / 2, ends[1] + t / 2, at, h, t, color, openings, y);
  }
  // Solid mass filling a plan rectangle.
  block(u1, v1, u2, v2, h, color, { y = 0, ...opts } = {}) {
    return this.k.box(this.x((u1 + u2) / 2), y + h / 2, this.z((v1 + v2) / 2),
      Math.abs(u2 - u1) * this.scale, h, Math.abs(v2 - v1) * this.scale, color, opts);
  }
  // Floor or roof slab with its top at y and an optional metre-space hole.
  slab(x1, z1, x2, z2, y, color, hole, thick = .2) {
    const part = (a, c, b, d) => {
      if (b - a > .02 && d - c > .02)
        this.k.box((a + b) / 2, y - thick / 2, (c + d) / 2, b - a, thick, d - c, color);
    };
    if (!hole) return part(x1, z1, x2, z2);
    const [a, c, b, d] = hole;
    part(x1, z1, x2, c); part(x1, d, x2, z2);
    part(x1, c, a, d); part(b, c, x2, d);
  }
  // Straight flight starting at (x, z) and rising along dir. Every other
  // tread is seeded slightly downhill so a body fits in front of the riser.
  stairs(x, z, dir, count, rise, width, color, y = 0, run = .55) {
    const [dx, dz] = { '+x':[1,0], '-x':[-1,0], '+z':[0,1], '-z':[0,-1] }[dir];
    this.seeds.push([x - dx * .7, z - dz * .7, y]);
    for (let i = 1; i <= count; i++) {
      const u = (i - .5) * run, h = rise * i;
      this.k.box(x + dx * u, y + h / 2, z + dz * u, dx ? run : width, h, dx ? width : run, color);
      if (i % 2 || i === count)
        this.seeds.push([x + dx * (u - .19), z + dz * (u - .19), y + h]);
    }
    const end = count * run + .55;
    this.seeds.push([x + dx * end, z + dz * end, y + rise * count]);
  }
  deck(points, y) { for (const [u, v] of points) this.seeds.push([this.x(u), this.z(v), y]); }

  // Collision for a box yawed about y.
  turned(cx, cz, w, d, yaw, h, y = 0) {
    this.k.colliders.push(new TurnedBox(cx, cz, w, d, yaw, y, y + h));
  }
  // Lay out a structure square to the axes in its own metre frame, then set it
  // down on plan point (u, v) at an angle: meshes, collision, windows, bot
  // seeds and lamps all follow.
  plot(u, v, yaw, build) {
    const cx = this.x(u), cz = this.z(v), c = Math.cos(yaw), s = Math.sin(yaw), world = this.k;
    const kit = Object.create(world, { scene: { value: new THREE.Group() }, colliders: { value: [] }, windows: { value: [] } });
    const plan = new Blueprint(kit, 0, 0, 1);
    const out = (x, z) => [cx + x * c + z * s, cz - x * s + z * c];
    build(kit, plan, out);
    const place = new THREE.Matrix4().makeRotationY(yaw).setPosition(cx, 0, cz), m = new THREE.Matrix4();
    for (const mesh of [...kit.scene.children]) {
      if (mesh.isInstancedMesh) {
        mesh.updateMatrix();
        const base = place.clone().multiply(mesh.matrix);
        for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, m); mesh.setMatrixAt(i, m.premultiply(base)); }
        mesh.position.set(0, 0, 0); mesh.rotation.set(0, 0, 0); mesh.scale.set(1, 1, 1);
        mesh.frustumCulled = false;
      } else mesh.applyMatrix4(place);
      world.scene.add(mesh);
    }
    for (const box of kit.colliders) {
      const own = box.turn, [x, z] = own ? [own.cx, own.cz] : [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2];
      const w = own ? own.hw * 2 : box.max.x - box.min.x, d = own ? own.hd * 2 : box.max.z - box.min.z;
      world.colliders.push(new TurnedBox(...out(x, z), w, d, yaw + (own ? Math.atan2(own.s, own.c) : 0), box.min.y, box.max.y));
    }
    const turn = { cx, cz, c, s };
    for (const w of kit.windows) world.windows.push({ ...w, turn });
    for (const [x, z, y] of plan.seeds) this.seeds.push([...out(x, z), y]);
    for (const [x, y, z] of plan.lamps) { const [a, b] = out(x, z); this.lamps.push([a, y, b]); }
    for (const room of plan.rooms) this.rooms.push([...room.slice(0, 5), turn]);
    return out;
  }
  turnedBox(cx, cz, w, h, d, yaw, color, y = 0) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.k.mat(color));
    mesh.position.set(cx, y + h / 2, cz);
    mesh.rotation.y = yaw;
    mesh.castShadow = mesh.receiveShadow = true;
    this.k.scene.add(mesh);
    this.turned(cx, cz, w, d, yaw, h, y);
    return mesh;
  }

  // Shipping container standing along z before yaw. Hollow ones keep their
  // side walls and a roof, with the doors swung open at both ends.
  container(cx, cz, yaw, color, { hollow = false, len = 6.06, y = 0, h = 2.6 } = {}) {
    const k = this.k, w = 2.44, hw = w / 2, hl = len / 2;
    k.finish('enamel', color);
    const tint = f => new THREE.Color(color).multiplyScalar(f).getHex();
    const group = new THREE.Group();
    group.position.set(cx, y, cz);
    group.rotation.y = yaw;
    k.scene.add(group);
    const quarter = Math.abs(Math.round(yaw / (Math.PI / 2)) - yaw / (Math.PI / 2)) < .001;
    const c = Math.round(Math.cos(yaw)), s = Math.round(Math.sin(yaw));
    const part = (x, yy, z, a, b, d, shade = color) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(a, b, d), k.mat(shade));
      mesh.position.set(x, yy, z);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
      if (quarter) k.blocker(cx + x * c + z * s, y + yy, cz - x * s + z * c, s ? d : a, b, s ? a : d);
      else this.turned(cx + x * Math.cos(yaw) + z * Math.sin(yaw),
        cz - x * Math.sin(yaw) + z * Math.cos(yaw), a, d, yaw, b, y + yy - b / 2);
    };
    if (hollow) {
      for (const side of [-1, 1]) part(side * (hw - .06), h / 2, 0, .12, h, len);
      part(0, h - .07, 0, w - .24, .14, len, tint(.8));
    } else part(0, h / 2, 0, w, h, len);
    k.trim(group, add => {
      const dark = tint(.63), post = 0x2b2f31;
      for (const side of [-1, 1]) {
        for (let z = -hl + .2; z < hl - .1; z += .31) add(side * hw, h / 2, z, .05, h - .24, .09, dark);
        for (const edge of [-1, 1]) {
          add(side * hw, h / 2 + edge * (h / 2 - .06), 0, .1, .12, len, post);
          add(0, h / 2 + edge * (h / 2 - .06), side * hl, w, .12, .1, post);
          add(edge * hw, h / 2, side * hl, .13, h, .13, post);
          if (hollow) {
            const x = edge * (hw + .06);
            add(x, h / 2, side * (hl - .62), .05, h - .3, 1.12, tint(.8));
            for (const z of [.3, .85]) add(x + edge * .045, h / 2, side * (hl - z), .05, h - .3, .05, 0x919695);
          } else for (const x of [.27, .92]) {
            add(edge * x, h / 2, side * (hl + .04), .056, h - .24, .056, 0x919695);
            add(edge * x, h * .32, side * (hl + .07), .3, .07, .05, 0x52585d);
          }
        }
        if (!hollow) {
          add(0, h / 2, side * hl, .05, h - .24, .05, 0x15181a);
          add(.6, h * .72, side * (hl + .02), .4, .32, .025, 0xe1c272);
        }
      }
      if (hollow) {
        // Reflective tape on the jambs distinguishes through routes from sealed stacks.
        for (const end of [-1, 1]) for (const side of [-1, 1]) {
          for (let i = 0; i < 5; i++)
            add(side * hw, h - .28 - i * .19, end * (hl + .071), .115, .17, .015,
              i % 2 ? 0x272927 : 0xffbc39);
        }
        for (let z = -hl + .55; z < hl - .2; z += .62) {
          add(0, h - .16, z, w - .24, .045, .08, dark);
          for (const side of [-1, 1])
            add(side * (hw - .13), h / 2, z, .025, h - .25, .08, dark);
        }
        for (let z = -hl + .3; z < hl; z += .6)
          add(0, .037, z, w - .25, .006, .018, 0x302921);
      }
      if (hollow) add(0, .02, 0, w - .24, .03, len, 0x4d4131);
    });
    if (quarter) k.markCargo(cx, y + h / 2, cz, !!s, len, hw + (hollow ? .1 : .05));
    if (hollow) for (const z of [-hl - .8, -hl + .5, 0, hl - .5, hl + .8])
      this.seeds.push([cx + z * Math.sin(yaw), cz + z * Math.cos(yaw), y]);
  }

  // Boundary wall along a plan polyline, with an unseen barrier above it.
  fence(points, h, color) {
    for (let i = 1; i < points.length; i++) {
      const [u1, v1] = points[i - 1], [u2, v2] = points[i];
      this.wall(u1, v1, u2, v2, h, color, { t: .3 });
      this.k.blocker(this.x((u1 + u2) / 2), h + 5, this.z((v1 + v2) / 2),
        Math.max(.3, Math.abs(this.x(u2) - this.x(u1))), 10, Math.max(.3, Math.abs(this.z(v2) - this.z(v1))));
    }
  }
  // Sealed building with a coping and rows of dead windows on every face.
  mass(u1, v1, u2, v2, h, color) {
    this.block(u1, v1, u2, v2, h, color);
    const x = this.x((u1 + u2) / 2), z = this.z((v1 + v2) / 2);
    const w = Math.abs(u2 - u1) * this.scale, d = Math.abs(v2 - v1) * this.scale;
    this.k.blocker(x, h + 5, z, w, 10, d);
    this.k.trim(this.k.scene, add => this.facade(add, x, z, w, h, d, 0));
  }
  facade(add, x, z, w, h, d, from) {
    add(x, h + .08, z, w + .3, .2, d + .3, 0x55534d);
    add(x, .3, z, w + .06, .6, d + .06, 0x5b5852);
    for (const end of [false, true]) {
      const span = end ? d : w, half = (end ? w : d) / 2, n = Math.floor((span - 1) / 2.6);
      const face = (u, y, off, a, b, c, tint) => end ? add(x + off, y, z + u, c, b, a, tint) : add(x + u, y, z + off, a, b, c, tint);
      for (const s of [-1, 1]) for (let y = 1.9 + from; y < h - .8; y += 2.7) for (let i = 0; i < n; i++) {
        const u = (i - (n - 1) / 2) * 2.6;
        face(u, y, s * (half + .02), 1.4, 1.3, .06, 0x8f897c);
        face(u, y, s * (half + .05), 1.24, 1.14, .04, (i * 7 + Math.round(y)) % 5 ? 0x29323a : 0x5d6a70);
        face(u, y, s * (half + .08), .06, 1.14, .03, 0x8f897c);
        face(u, y - .68, s * (half + .1), 1.55, .08, .22, 0x8f897c);
      }
    }
  }
  // Close the sightline through gaps in the irregular lot walls. Keep
  // every panel outside the playable rectangle, flush with its movement stop.
  boundary(w,d,desert) {
    const body=desert ? 0xb6976d : 0x81847f;
    const coping=desert ? 0x846546 : 0x545c5c;
    const height=desert ? 3.1 : 2.65;
    this.k.finish(desert ? 'stucco' : 'concrete',body);
    const scene=this.k.scene;
    this.k.trim(scene,add=>{
      for(const sign of [-1,1]) for(const alongX of [false,true]) {
        const half=alongX?w:d, stop=alongX?d:w;
        const count=Math.ceil(half*2/3.6);
        const width=half*2/count;
        const position=sign*(stop+.12);
        this.k.box(alongX?0:position,height/2,alongX?position:0,
          alongX?half*2+.48:.24,height,alongX ? .24 : half*2,body,{solid:false});
        const trim=(u,y,a,b,c,color)=>alongX
          ? add(u,y,position,a,b,c,color) : add(position,y,u,c,b,a,color);
        trim(0,height,2*half,.13,.32,coping);
        trim(0,.23,2*half,.45,.29,coping);
        for(let j=0;j<=count;j++) {
          const u=-half+j*width;
          trim(u,height/2,.16,height,.34,coping);
          trim(u,height+.095,.23,.09,.39,body);
          if(!desert && j<count) {
            trim(u,height+.39,.058,.78,.058,0x393d3c);
            for(const dy of [.29,.52,.74]) trim(u+width/2,height+dy,width,.021,.021,0x393d3c);
          }
        }
      }
    });
  }

  // Out-of-bounds blocks: [x, z, width, height, depth] in metres.
  flats(list, colors) {
    list.forEach(([x, z, w, h, d], i) => {
      this.k.finish('stucco', colors[i % colors.length]);
      this.k.box(x, h / 2, z, w, h, d, colors[i % colors.length], { solid: false, shadow: false });
      this.k.trim(this.k.scene, add => this.facade(add, x, z, w, h, d, 2.7));
    });
  }
  waterTower(x, z) {
    this.k.trim(this.k.scene, add => {
      for (const a of [-1.6, 1.6]) for (const b of [-1.6, 1.6]) add(x + a, 6, z + b, .25, 12, .25, 0x4a4f50);
      for (const y of [3, 6, 9]) for (const s of [-1.6, 1.6]) { add(x + s, y, z, .12, .12, 3.2, 0x4a4f50); add(x, y, z + s, 3.2, .12, .12, 0x4a4f50); }
      add(x, 12.1, z, 4.4, .2, 4.4, 0x3d4243);
    });
    for (const [r, h, y] of [[2.2, 3.4, 13.9], [.4, 1.2, 16.3]]) {
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 24), this.k.mat(0x7d6654));
      drum.position.set(x, y, z); this.k.scene.add(drum);
    }
  }
  tank(x, z, len, r, color) {
    const k = this.k;
    k.finish('enamel', color);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 32), k.mat(color));
    body.rotation.x = Math.PI / 2; body.position.set(x, r + .35, z);
    body.castShadow = body.receiveShadow = true;
    k.scene.add(body);
    for (const s of [-1, 1]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(r + .03, r + .03, .12, 32), k.mat(0x4d4d46));
      band.rotation.x = Math.PI / 2; band.position.set(x, r + .35, z + s * len * .3); k.scene.add(band);
      k.box(x, .3, z + s * len * .3, r * 1.7, .6, .35, 0x7c7468, { solid: false });
    }
    k.blocker(x, r + .18, z, r * 2, r * 2 + .35, len);
  }
  wheels(group, list, r, width, { hub = 0x77756c } = {}) {
    const tyre = new THREE.CylinderGeometry(r, r, width, 20).rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(r * .55, r * .55, width + .03, 14).rotateZ(Math.PI / 2);
    for (const [geo, color] of [[tyre, 0x17191a], [hubGeo, hub]]) {
      const set = new THREE.InstancedMesh(geo, this.k.mat(color), list.length);
      list.forEach(([x, z], i) => set.setMatrixAt(i, new THREE.Matrix4().setPosition(x, r, z)));
      set.castShadow = set.receiveShadow = true;
      group.add(set);
    }
  }
  // Canvas-backed cargo truck standing along z before yaw.
  truck(x, z, yaw, color) {
    this.turned(x, z, 2.5, 8, yaw, 2.9);
    const g = new THREE.Group();
    g.userData.vehicleHeight=2.9;
    g.position.set(x, 0, z); g.rotation.y = yaw; this.k.scene.add(g);
    this.k.trim(g, add => {
      add(0, .8, 0, 1.4, .3, 7.8, 0x25282a); add(0, 1.12, 1.2, 2.5, .3, 5.6, 0x4a4a3e);
      add(0, 2.1, 1.2, 2.4, 1.6, 5.5, color); add(0, 1.45, -2.75, 2.3, 1.2, 1.7, 0x4d5748);
      add(0, 2.35, -2.6, 2.1, .8, 1.3, 0x1c2427); add(0, 2.8, -2.6, 2.2, .12, 1.45, 0x4d5748);
      add(0, 1.25, -3.75, 1.9, .9, .5, 0x4d5748); add(0, 1.2, -4.01, 1.3, .55, .04, 0x1c1f20);
      for (let i = 0; i < 5; i++) add(0, 2.12, -1.4 + i * 1.3, 2.5, 1.66, .07, 0x3f463b);
    });
    this.wheels(g, [-2.9, 1.7, 3].flatMap(v => [[-1.08, v], [1.08, v]]), .5, .32);
  }
  cabinet(x, z, w, d, color, h = 1.95, y0 = 0) {
    this.k.box(x, h / 2 + y0, z, w, h, d, color);
    this.k.trim(this.k.scene, add => {
      const alongX = w > d, span = Math.max(w, d), n = Math.round(span / .5);
      for (const s of [-1, 1]) for (let i = 0; i < n; i++) {
        const u = ((i + .5) / n - .5) * span, off = s * (Math.min(w, d) / 2 + .012);
        const at = (du, y, a, b, c, tint) => alongX ? add(x + u + du, y + y0, z + off, a, b, c, tint) : add(x + off, y + y0, z + u + du, c, b, a, tint);
        at(0, h / 2, span / n - .03, h - .1, .03, 0x566661); at(.14, h * .52, .04, .2, .06, 0x202726);
        for (let j = 0; j < 4; j++) at(0, h - .3 - j * .06, .27, .02, .04, 0x262c2a);
      }
    });
  }
  desk(x, z, w, d, computer = false, y0 = 0) {
    const h = .95, k = this.k;
    k.box(x, h / 2 + y0, z, w - .08, h, d - .08, 0x3a332d);
    if (computer) k.box(x, h + .22 + y0, z, .46, .44, .42, 0xb8b09a);
    k.trim(k.scene, add => {
      add(x, h - .03 + y0, z, w, .06, d, 0x8a7558);
      const alongX = w > d, span = Math.max(w, d), off = Math.min(w, d) / 2 - .02;
      for (const s of [-1, 1]) for (const e of [-1, 1]) for (let i = 0; i < 3; i++) {
        const u = e * (span / 2 - .36), y = y0 + .2 + i * .25;
        alongX ? add(x + u, y, z + s * off, .56, .22, .03, 0x79776e) : add(x + s * off, y, z + u, .03, .22, .56, 0x79776e);
      }
      add(x + (alongX ? .55 : .1), h + .01 + y0, z + (alongX ? .1 : .6), .32, .01, .24, 0xd0cab8);
      if (computer) {
        // Face the operator across the short dimension of the desk.
        const detail = (u, y, v, width, height, depth, color) => {
          if (alongX) add(x + u, h + y + y0, z + v, width, height, depth, color);
          else add(x + v, h + y + y0, z - u, depth, height, width, color);
        };
        const face = alongX ? .21 : .23;
        detail(0, .238, face, .38, .31, .024, 0x524f44);
        detail(0, .238, face + .014, .34, .27, .012, 0x17262b);
        detail(.16, .049, face, .025, .014, .012, 0xaacc62);
        for (let i = 0; i < 7; i++)
          detail(0, .16 + i * .03, -face, .29, .012, .015, 0x514e43);
        detail(0, .018, .36, .54, .035, .2, 0xb8b09a);
        for (let i = 0; i < 4; i++)
          detail(0, .04, .3 + i * .04, .49, .013, .029, 0x615f58);
        detail(.34, .022, .35, .075, .044, .12, 0xaaa38e);
      }
    });
  }

  // Straight wall between any two plan points, at whatever angle they make.
  slant(u1, v1, u2, v2, h, t, color, sealed = false) {
    const x1 = this.x(u1), z1 = this.z(v1), x2 = this.x(u2), z2 = this.z(v2);
    const len = Math.hypot(x2 - x1, z2 - z1) + t * .6, yaw = -Math.atan2(z2 - z1, x2 - x1);
    this.turnedBox((x1 + x2) / 2, (z1 + z2) / 2, len, h, t, yaw, color);
    if (sealed) this.turned((x1 + x2) / 2, (z1 + z2) / 2, len, t, yaw, 10, h);
  }
  // Parked car at any angle, with a hull that follows its yaw. opts.burnt turns
  // the paint into a fire-blackened hulk: soot-shaded shell, sagging and torn
  // roof, open window frames over a shadowed cabin and blacked-out lamps. The
  // colliders stay where wheels and body still stand; only the cabin box drops
  // to meet the sagged roofline.
  car(x, z, yaw, color, { burnt = false } = {}) {
    this.turned(x, z, 1.8, 4.2, yaw, 1.05, 0, .55);
    this.turned(x + .15 * Math.sin(yaw), z + .15 * Math.cos(yaw), 1.6, 2, yaw, burnt ? .4 : .65, 1.05, .6);
    const g = new THREE.Group();
    g.userData.vehicleHeight=burnt ? 1.42 : 1.68;
    g.position.set(x, 0, z); g.rotation.y = yaw; this.k.scene.add(g);
    // Seeded per-panel shuffle so neighbouring hulks never read as copies.
    let seed = (Math.imul(Math.round(x * 16), 2654435761) ^ Math.imul(Math.round(z * 16), 40503)) >>> 0;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const soot = [0x28211a, 0x1f1b16, 0x2e261d, 0x181512];
    this.k.trim(g, add => {
      const C = () => burnt ? soot[Math.floor(rnd() * soot.length)] : color;
      add(0, .62, 0, 1.78, .56, 4.16, C()); add(0, .95, -1.35, 1.66, .12, 1.3, C()); add(0, .95, 1.6, 1.66, .12, .84, C());
      if (burnt) {
        // Hollow where the glass was: a shadowed interior box behind open
        // frames, so every side reads into the burnt cabin. The roof folds
        // forward onto the dash with the rear half torn away and hanging off
        // one corner; a buckled hood panel lifts where the fire cooked it.
        add(0, 1.27, .2, 1.36, .58, 1.72, 0x131210);
        add(0, 1.4, -.42, 1.5, .06, .95, C(), [.62, 0, .05]);
        add(.36, 1.34, .78, .9, .05, .6, C(), [.12, .5, .5]);
        add(-.2, .99, -1.32, .72, .05, .86, 0x33291f, [.16, .22, .08]);
        for (const s of [-1, 1]) add(s * .97, .5, .72, .04, .74, 1.16, C(), [s * .3, s * 1.25, s * .12]);
      } else {
        add(0, 1.28, .2, 1.5, .62, 1.86, 0x1d2325); add(0, 1.62, .24, 1.56, .07, 1.5, color);
      }
      for (const s of [-1, 1]) {
        for (const v of [-.66, .22, 1.1])
          burnt && v > .9 ? add(s * .71, 1.24, v, .06, .66, .09, C(), [0, 0, s * .4]) : add(s * .77, 1.28, v, .06, .66, .09, C());
        add(0, .45, s * 2.1, 1.8, .16, .12, burnt ? 0x3a3229 : 0x45433d);
        add(s * .62, .74, -2.09, .32, .18, .05, burnt ? 0x1c1a17 : 0xd8cfaa);
        add(s * .66, .74, 2.09, .28, .18, .05, burnt ? 0x1d1915 : 0x8a2c22);
        add(s * .9, .72, 0, .02, .05, 3.9, burnt ? 0x3b342c : 0x45433d); for (const v of [-.62, .24, 1.05]) add(s * .9, .72, v, .012, .5, .02, burnt ? 0x312a23 : 0x24211d);
      }
      add(0, .7, -2.09, .84, .2, .05, burnt ? 0x1b1814 : 0x24211d);
    });
    this.wheels(g, [-1.35, 1.3].flatMap(v => [[-.83, v], [.83, v]]), .36, .2, { hub: burnt ? 0x2e2a24 : undefined });
  }
  palm(x, z, h) {
    const k = this.k, trunk = new THREE.Mesh(new THREE.CylinderGeometry(.16, .28, h, 10), k.mat(0x7a5f42));
    trunk.position.set(x, h / 2, z); trunk.castShadow = trunk.receiveShadow = true; k.scene.add(trunk);
    k.blocker(x, h / 2, z, .5, h, .5);
    this.crown(x, h - .05, z, 1, 20);
  }
  // One snapped palm: a darkened stump with a splintered top, the torn-off
  // upper section lying in the sand beside it under a crushed tan crown, and
  // fronds scattered at the base. The collider is only the stump.
  deadPalm(x, z) {
    const k = this.k;
    this.fronds();
    if (!this.deadLeafMat)
      this.deadLeafMat = new THREE.MeshLambertMaterial({ color: 0x9c8756, side: THREE.DoubleSide });
    const pose = new THREE.Object3D();
    pose.rotation.order = 'YXZ';
    const stump = new THREE.Mesh(new THREE.CylinderGeometry(.17, .29, 1.7, 10), k.mat(0x584736));
    stump.position.set(x, .85, z); stump.castShadow = stump.receiveShadow = true; k.scene.add(stump);
    // splinters standing on the rim where the trunk tore
    const splint = new THREE.InstancedMesh(new THREE.BoxGeometry(), k.mat(0x6b583f), 7);
    for (let i = 0; i < 7; i++) {
      const a = i * .95 + .4, hgt = .26 + ((i * 37) % 13) / 26;
      pose.position.set(x + Math.cos(a) * .16, 1.64 + hgt / 2, z + Math.sin(a) * .16);
      pose.rotation.set(Math.sin(a) * .35, a, -Math.cos(a) * .35);
      pose.scale.set(.09, hgt, .09);
      pose.updateMatrix(); splint.setMatrixAt(i, pose.matrix);
    }
    splint.castShadow = true; k.scene.add(splint);
    // the broken-off top slants down into open sand with its crown crushed flat
    const ca = Math.cos(.55), sa = Math.sin(.55);
    const top = new THREE.Vector3(x + ca * .12, 1.45, z + sa * .12);
    const end = new THREE.Vector3(x + ca * 3.6, .3, z + sa * 3.6);
    const limb = new THREE.Mesh(new THREE.CylinderGeometry(.12, .21, top.distanceTo(end), 9), k.mat(0x63503a));
    limb.position.copy(top).add(end).multiplyScalar(.5);
    limb.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(top).normalize());
    limb.castShadow = limb.receiveShadow = true; k.scene.add(limb);
    this.crown(end.x, .45, end.z, .85, 14, this.deadLeafMat);
    // dead fronds the break shook loose, lying around the stump
    const scatter = new THREE.InstancedMesh(this.frond, this.deadLeafMat, 6);
    for (let i = 0; i < 6; i++) {
      const b = i * 1.05 + .8, r = 1.4 + ((i * 53) % 9) / 6;
      pose.position.set(x + Math.cos(b) * r, .16 + (i % 3) * .05, z + Math.sin(b) * r);
      pose.rotation.set(0, b + 1.2, .3 + (i % 2) * .25);
      pose.scale.setScalar(.45 + ((i * 29) % 7) / 22);
      pose.updateMatrix(); scatter.setMatrixAt(i, pose.matrix);
    }
    scatter.castShadow = true; scatter.frustumCulled = false; k.scene.add(scatter);
    k.blocker(x, .85, z, .55, 1.7, .5);
  }
  shrub(x, z) { this.crown(x, .05, z, .42, 13); }
  // The frond geometry and leaf material are built once per blueprint and
  // shared by every palm; dead variants pass their own tan material.
  fronds() {
    if (!this.frond) {
      // One arched frond: a stem with overlapping, drooping leaflets.
      const xyz = [], index = [], n = 22;
      const point = i => { const t = i / n; return [2.9 * t, .75 * Math.sin(t * 2.4) - 1.25 * t * t, 0]; };
      for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
        const a = point(i), b = point(i + 1.7), reach = .8 * Math.sin(Math.PI * (.1 + i / n * .86)), base = xyz.length / 3;
        xyz.push(...a, ...b, b[0] + .34, b[1] - .3 * reach - .04, s * reach, a[0] + .2, a[1] - .1 * reach, s * reach * .55);
        index.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
      this.frond = new THREE.BufferGeometry();
      this.frond.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
      this.frond.setIndex(index); this.frond.computeVertexNormals();
      this.leaf = new THREE.MeshLambertMaterial({ color: 0x6d8a44, side: THREE.DoubleSide });
    }
  }
  // A palm crown: `count` fronds arched out from (x, y, z). mat defaults to the
  // shared green leaf material; a dead crown passes its own tan one.
  crown(x, y, z, size, count, mat) {
    this.fronds();
    const crown = new THREE.InstancedMesh(this.frond, mat || this.leaf, count), pose = new THREE.Object3D();
    pose.rotation.order = 'YXZ';
    for (let i = 0; i < count; i++) {
      const tier = i / count;
      pose.position.set(x, y, z); pose.rotation.set(0, i * 2.4, .75 - tier * 1.05); pose.scale.setScalar(size * (.78 + .24 * tier));
      pose.updateMatrix(); crown.setMatrixAt(i, pose.matrix);
    }
    crown.castShadow = true; crown.frustumCulled = false; this.k.scene.add(crown);
  }

  // Cover the floor with a grid, link it, then drop every node a bot could
  // not both reach from a spawn and return from.
  graph(bounds, spacing, spawns) {
    // The scenery floor extends beyond combat space for cinematic flyovers.
    // Movement limits belong to this arena, separate from raycast geometry.
    this.k.colliders.playBounds = bounds;
    const grid = [];
    const nx = Math.floor(bounds.x * 2 / spacing), nz = Math.floor(bounds.z * 2 / spacing);
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++)
      grid.push([(i - nx / 2) * spacing, (j - nz / 2) * spacing]);
    const starts = Object.values(spawns).flat();
    const full = buildNavGraph([...starts, ...this.seeds, ...grid], this.k.colliders, true);
    const back = full.points.map(() => []);
    full.edges.forEach((list, i) => list.forEach(j => back[j].push(i)));
    const flood = edges => {
      const seen = new Set([0]), queue = [0];
      while (queue.length) for (const n of edges[queue.pop()])
        if (!seen.has(n)) { seen.add(n); queue.push(n); }
      return seen;
    };
    const out = flood(full.edges), home = flood(back);
    const keep = full.points.map((_, i) => i).filter(i => out.has(i) && home.has(i));
    const index = new Map(keep.map((old, i) => [old, i]));
    return {
      points: keep.map(i => full.points[i]),
      edges: keep.map(i => full.edges[i].filter(j => index.has(j)).map(j => index.get(j))),
    };
  }
}

// ============================================================
// BREACHWORKS — indoor training range. 33 x 63 m shed: tape line and
// briefing strip at the north end, shooting booths and a berm at the
// south, a raised hut facing each, the climbing tower in the middle.
// ============================================================
function buildBreachworks(scene, colliders) {
  const k = new MapKit(scene, colliders);
  const p = new Blueprint(k, 440.5, 252, .16);
  const W = 16.6, D = 31.7, SHELL = 6.5;
  const STEEL = 0x5b6673, STEEL2 = 0x556070, STEELD = 0x49525c, GLASS = 0x2a3138,
        TRUSS = 0x3f4750, FLOOR = 0x8a857c, PLY = 0xb08a50, PLY2 = 0x9c7a42,
        WOOD = 0x8a6d4a, BOARD = 0x8a8478, SANDBAG = 0x8f8060, CRATE = 0x6f5f3f;
  const ns = { solid: false }, nsf = { solid: false, shadow: false };
  scene.background = new THREE.Color(0x9aa4ae);
  scene.fog = new THREE.Fog(0x9aa4ae, 60, 130);
  k.finish('plywood', PLY, PLY2, WOOD);
  k.finish('corrugated', STEEL, STEEL2);
  k.finish('concrete', FLOOR);
  k.box(0, -.55, 0, 1200, 1, 1200, 0x5f6a52, nsf);
  k.box(0, -.5, 0, W * 2 + 4, 1, D * 2 + 4, FLOOR);

  // ---- shell
  for (const s of [-1, 1]) {
    k.wall('z', -D - .4, D + .4, s * (W + .2), SHELL, .4, STEEL);
    k.wall('x', -W, W, s * (D + .2), SHELL, .4, STEEL2);
    k.blocker(s * (W + .8), 7, 0, 1, 14, D * 2 + 4);
    k.blocker(0, 7, s * (D + .8), W * 2 + 4, 14, 1);
  }
  k.mat(GLASS).emissive.setHex(0x728897);
  k.mat(0xfff7d6).emissive.setHex(0xc5bf9f);
  k.trim(scene, add => {
    for (const s of [-1, 1]) {
      for (const end of [false, true]) {
        const half = end ? W : D, face = end ? D : W;
        const panel = (u, y, v, w, h, d, tint) => end
          ? add(u, y, s * (face - v), w, h, d, tint)
          : add(s * (face - v), y, u, d, h, w, tint);
        panel(0, .45, .04, half * 2, .9, .08, STEELD);
        panel(0, 1, .06, half * 2, .15, .06, 0xeaa843);
        const bays = end ? 4 : 9, width = half * 2 / bays;
        for (let i = 0; i <= bays; i++) panel(-half + i * width, SHELL / 2, .06, .4, SHELL, .14, STEELD);
        for (let i = 0; i < bays; i++) {
          const u = -half + (i + .5) * width;
          panel(u, 4.9, .04, width - 1.6, 1.2, .08, GLASS);
          for (const y of [4.3, 4.9, 5.5]) panel(u, y, .1, width - 1.5, .055, .065, TRUSS);
          for (let j = -2; j <= 2; j++) panel(u + j * (width - 1.6) / 4, 4.9, .1, .055, 1.25, .065, TRUSS);
        }
      }
    }
    // Glazed roof: trusses and purlins only, open to the light.
    for (let i = 0; i <= 9; i++) {
      const z = -D + i * D * 2 / 9;
      add(0, 6.55, z, W * 2, .35, .22, TRUSS);
      if (i < 9) for (const x of [-9, 0, 9]) {
        add(x, 6.05, z + 3.5, .38, .2, 2.8, 0x272e36);
        add(x, 5.94, z + 3.5, .3, .035, 2.6, 0xfff7d6);
      }
    }
    for (const x of [-12, -6, 0, 6, 12]) add(x, 6.8, 0, .16, .2, D * 2, TRUSS);
  });
  k.box(-32, 5, -8, 14, 10, 60, 0x6a7480, nsf);
  k.box(32, 5, 6, 14, 10, 60, 0x707a86, nsf);
  k.box(4, 5, -52, 30, 10, 14, 0x66707c, nsf);

  // ---- partitions, straight from the plan
  const H = 2.7, wall = (a, b, c, d, gaps, h = H) => p.wall(a, b, c, d, h, PLY, { gaps, t: .14 });
  wall(337, 94, 391, 94); wall(488, 94, 544, 94);
  wall(337, 146, 367, 146); wall(380, 146, 416, 146);
  wall(461, 140, 504, 140); wall(518, 122, 518, 157); wall(518, 135, 544, 135);
  wall(360, 172, 360, 200, [], 2.1); wall(360, 184, 390, 184, [], 2.1);
  wall(437, 170, 437, 182, [], 2.1); wall(422, 182, 460, 182, [], 2.1);
  wall(484, 195, 499, 195);
  wall(499, 188, 499, 284, [[207, 1.8, .95, 2.3], [225, 1.5], [262, 1.8, .95, 2.3]]);
  wall(499, 188, 544, 188, [[521, 1.7]]);
  wall(499, 236, 544, 236, [[515, 1.6]]);
  wall(487, 284, 544, 284, [[522, 1.8]]);
  wall(356, 280, 356, 319, [], 2.1);
  wall(408, 318, 430, 318, [], 2.1); wall(430, 318, 430, 328, [], 2.1);
  wall(513, 330, 544, 330);
  wall(337, 347, 398, 347); wall(337, 391, 391, 391);
  wall(398, 352, 398, 380, [], 1.15);
  wall(429, 350, 437, 350); wall(483, 350, 497, 350);
  wall(497, 386, 544, 386);

  // ---- raised huts: solid deck at 2 m, stair in the notch, chest-high
  // screens with a firing port looking down the floor.
  for (const s of [1, -1]) {
    const pu = a => s > 0 ? 416 + a : 483 - a, pv = b => s > 0 ? 110 + b : 386 - b;
    p.block(pu(15), pv(0), pu(45), pv(36), 2, PLY2);
    p.block(pu(0), pv(18), pu(15), pv(36), 2, PLY2);
    p.wall(pu(0), pv(0), pu(0), pv(18), 3, PLY, { t: .14 });
    const rail = (a, b, c, d, h) => p.wall(pu(a), pv(b), pu(c), pv(d), h, PLY, { t: .1, y: 2 });
    rail(15.5, 0, 15.5, 17, 1); rail(15.5, .4, 44.6, .4, 1);
    rail(44.6, .4, 44.6, 35.6, 1);
    rail(.4, 18, .4, 35.6, 1); rail(.4, 35.6, 15, 35.6, 1.9);
    rail(15, 35.6, 31, 35.6, .95); rail(31, 35.6, 44.6, 35.6, 1.9);
    p.stairs(p.x(pu(7.8)), p.z(pv(.5)), s > 0 ? '+z' : '-z', 5, .4, 1.9, WOOD);
    p.deck([[pu(8), pv(27)], [pu(22), pv(27)], [pu(38), pv(27)], [pu(38), pv(9)]], 2);
  }

  // ---- central tower: switchback stair inside four posts up to a deck,
  // railed except on the south side above the landing circle.
  const tx = p.x(436), tz = p.z(243), tw = 1.75, td = 2.4;
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    k.box(tx + sx * (tw + .1), 3, tz + sz * (td + .1), .2, 6, .2, WOOD);
  p.stairs(tx - .85, tz + td, '-z', 6, .4, 1.5, WOOD);
  k.box(tx, 1.2, tz - td + .7, tw * 2, 2.4, 1.4, WOOD);
  p.stairs(tx + .85, tz - .95, '+z', 6, .4, 1.5, WOOD, 2.4);
  k.box(tx + .85, 1.2, tz + .72, 1.5, 2.4, 3.34, WOOD);
  p.seeds.push([tx, tz - td + .7, 2.4]);
  k.box(tx - .85, 4.7, tz, 1.8, .2, td * 2, WOOD);
  k.box(tx + .85, 4.7, tz + td + .55, 1.8, .2, 1.1, WOOD);
  k.box(tx - .85, 4.7, tz + td + .55, 1.8, .2, 1.1, WOOD);
  p.seeds.push([tx + .85, tz + td + .5, 4.8], [tx - .85, tz + td + .4, 4.8], [tx - .85, tz, 4.8], [tx - .85, tz - 1.7, 4.8]);
  k.box(tx - tw, 5.3, tz + .5, .1, 1, td * 2 + 1.1, WOOD);
  k.box(tx - .85, 5.3, tz - td, 1.8, 1, .1, WOOD);
  k.box(tx, 5.3, tz + .1 - td / 2 + .3, .1, 1, td + .4, WOOD);
  k.box(tx + tw, 5.3, tz + td + .55, .1, 1, 1.1, WOOD);
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    k.box(tx + sx * (tw + .1), 6.9, tz + sz * (td + .1), .16, 1.8, .16, WOOD, ns);
  k.box(tx, 7.8, tz, tw * 2 + .8, .14, td * 2 + .8, PLY2, ns);
  const disc = (x, y, z, r, color) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, .02, 36), k.mat(color));
    m.position.set(x, y, z); m.receiveShadow = true; scene.add(m);
  };
  disc(p.x(437), .012, p.z(275), 1.25, 0xb02820);
  disc(p.x(437), .024, p.z(275), .42, 0xd8d4c8);

  // ---- containers, wrecks and stacked cover
  k.cargo(p.x(357.5), 1.3, p.z(222), 6.4, 2.6, 2.45, 0x3d6b64);
  const yaw = -Math.PI / 4, cx = p.x(395), cz = p.z(268.5);
  k.finish('enamel', 0x8a4b34);
  p.turnedBox(cx, cz, 6.1, 2.6, 2.44, yaw, 0x8a4b34);
  const ribs = new THREE.Group();
  ribs.position.set(cx, 0, cz); ribs.rotation.y = yaw;
  k.trim(ribs, add => {
    for (const s of [-1, 1]) {
      for (let x = -2.85; x < 3; x += .32) add(x, 1.3, s * 1.24, .08, 2.3, .06, 0x5d3223);
      for (const y of [.06, 2.54]) add(0, y, s * 1.22, 6.16, .12, .12, 0x2b2f31);
      for (const x of [-3.03, 3.03]) add(x, 1.3, s * 1.18, .12, 2.6, .12, 0x2b2f31);
      for (const z of [-.8, -.3, .3, .8]) add(s * 3.08, 1.3, z, .05, 2.2, .06, 0x919695);
    }
  });
  scene.add(ribs);
  k.car(p.x(406), p.z(209), 0x6a6660, true);
  k.car(p.x(467), p.z(266), 0x5a6a72, true);
  k.crate(p.x(367), p.z(301), 1.2, CRATE); k.crate(p.x(375), p.z(304), 1, CRATE);
  k.crate(p.x(389), p.z(236), 1, CRATE); k.crate(p.x(492), p.z(236), 1, CRATE);
  k.crate(p.x(447), p.z(192), 1.2, CRATE); k.crate(p.x(456), p.z(191), 1, CRATE);
  k.sandbags(p.x(468), .55, p.z(321), 5.6, 1.1, .9, SANDBAG);
  k.sandbags(p.x(486), .55, p.z(300), 2.6, 1.1, .9, SANDBAG);
  p.block(499, 336, 513, 364, .5, WOOD); p.block(484, 336, 499, 346, .5, WOOD);
  k.barrel(p.x(535), p.z(300)); k.barrel(p.x(530), p.z(305));
  k.barrel(p.x(345), p.z(330)); k.barrel(p.x(505), p.z(165));
  k.crate(p.x(372), p.z(120), 1.2, CRATE); k.crate(p.x(345), p.z(118), 1, CRATE);
  k.crate(p.x(372), p.z(370), 1.2, CRATE); k.crate(p.x(350), p.z(362), 1, CRATE);
  for (const u of [512, 536]) k.box(p.x(u), .42, p.z(212), 1.5, .84, .8, WOOD);
  k.box(p.x(520), .42, p.z(262), 2, .84, .9, WOOD);

  // ---- briefing strip: benches and lockers against the end wall
  for (const u of [360, 398, 440, 482, 515]) {
    k.box(p.x(u), .45, p.z(58), 3.6, .9, .8, WOOD);
    k.box(p.x(u), 1.75, p.z(55), 3.6, 1.1, .1, BOARD, ns);
  }
  // ---- shooting range: numbered booths facing the berm
  for (let i = 0; i <= 6; i++) p.block(424 + i * 16 - .4, 399, 424 + i * 16 + .4, 409, 1.5, PLY2);
  for (let i = 0; i < 6; i++) {
    k.box(p.x(432 + i * 16), .5, p.z(409), 2.4, 1, .3, WOOD);
    k.box(p.x(432 + i * 16), .95, p.z(434), 1.1, 1.9, .12, BOARD);
  }
  k.sandbags(p.x(460), .7, p.z(440), 17.6, 1.4, 1.2, SANDBAG);
  p.wall(537, 404, 537, 450, H, PLY, { t: .14 }); p.wall(525, 404, 537, 404, H, PLY, { t: .14 });
  k.trim(scene, add => {
    // Enamel lane plates face the approach from the north (screen right is -x).
    const digits = ['bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg'];
    digits.forEach((digit, i) => {
      const x = p.x(432 + i * 16), z = p.z(409);
      add(x, .59, z - .16, .56, .65, .03, STEELD);
      add(x, .59, z - .18, .5, .59, .02, 0x232729);
      const segments = { a:[0,2], b:[1,1], c:[1,-1], d:[0,-2], e:[-1,-1], f:[-1,1], g:[0,0] };
      for (const key of digit) {
        const [u, v] = segments[key];
        add(x - u * .105, .59 + v * .105, z - .196, u ? .052 : .21, u ? .21 : .052, .015, 0xffda83);
      }
      for (const s of [-1, 1]) {
        add(x + s * 1.2, .008, p.z(421), .055, .01, 3.45, 0xd4b979);
        add(x + s * .99, .59, z - .16, .14, .36, .025, 0xc6a244);
      }
    });
    const stripe = (u1, v1, u2, v2) => {
      const along = Math.abs(u2 - u1) > Math.abs(v2 - v1);
      const n = Math.round((along ? u2 - u1 : v2 - v1) / 3);
      for (let i = 0; i < n; i++) {
        const t = (i + .5) / n;
        add(p.x(u1 + (u2 - u1) * t), .013, p.z(v1 + (v2 - v1) * t),
          along ? .48 : .5, .014, along ? .5 : .48, i % 2 ? 0x292b2c : 0xd8a53a);
      }
    };
    stripe(391, 93, 488, 93); stripe(403, 388, 520, 388); stripe(403, 391, 403, 432);
    // Weapon poster: receiver, barrel, stock, magazine and grip.
    const x = p.x(543.3), z = p.z(262);
    add(x, 1.75, z, .04, 1.3, 2.5, 0xe8e2cc);
    for (const [a, y, l, h, c] of [[0,1.82,.85,.24,0x2e2f33],[.95,1.86,1.05,.08,0x2e2f33],
      [-.85,1.82,.75,.17,0x5a4632],[0,1.56,.2,.3,0x2e2f33],[-.3,1.59,.13,.2,0x5a4632],[0,1.27,1.7,.12,0x8a2b22]])
      add(x - .03, y, z + a, .03, h, l, c);
  });

  const spawns = {
    tf: p.points([[350, 78], [385, 78], [420, 78], [455, 78], [490, 78], [528, 78]]),
    sp: p.points([[350, 420], [380, 425], [412, 418], [440, 422], [472, 422], [518, 422]]),
  };
  k.paintCargo();
  const bounds = { x: W, z: D };
  return {
    name: 'BREACHWORKS', bounds, spawns,
    graph: p.graph(bounds, 2.4, spawns),
    targets: [0, 1, 2, 3, 4, 5].map(i => [p.x(432 + i * 16), 1.1, p.z(434) - .071, Math.PI]),
    sun: { color: 0xf4f0e4, intensity: .9, pos: [20, 40, -15] },
    hemi: { sky: 0xaeb8c4, ground: 0x5a544a, intensity: .85 },
    windows: k.windows,
  };
}

// ============================================================
// FREIGHTLOCK — 32 x 34 m container yard. Four pairs of containers form
// the crossroads, one pair lies against each end wall, and each side wall
// has an upright container with a second one leaned askew behind it.
// ============================================================
function buildFreightlock(scene, colliders) {
  const k = new MapKit(scene, colliders);
  const p = new Blueprint(k, 444.5, 256.5, .16);
  const W = 16.1, D = 16.9, HALF = Math.PI / 2;
  const BLUE = 0x3a5670, GREEN = 0x4a6540, YELL = 0x9c8636, OXIDE = 0x8a4b34,
        GREY = 0x565a5c, TEAL = 0x3d6b64, MAROON = 0x6e3d38;
  const ns = { solid: false }, nsf = { solid: false, shadow: false };
  scene.background = new THREE.Color(0x8f9aa6);
  scene.fog = new THREE.Fog(0x8f9aa6, 55, 120);
  k.finish('deck', 0x777879);
  k.box(0, -.55, 0, 1200, 1, 1200, 0x6f6a60, nsf);
  k.box(0, -.5, 0, W * 2 + 6, 1, D * 2 + 6, 0x777879);
  // Thin paint sits below the open containers' timber floors.
  k.trim(scene,add=>{
    for(const side of [-1,1]) for (const end of [-1,1]) {
      for (const x of [.98,6.38])
        add(side*x,.004,end*4.3,.081,.006,6.54,0xcd9b46);
      for (const z of [1.04,7.56])
        add(side*3.68,.004,end*z,5.4,.006,.081,0xcd9b46);
      for(let i=0;i<8;i++)
        add(side*7.95,.004,end*(.74+i*1.42),.1,.006,.82,0xcac1a8);
    }
  });

  // ---- perimeter: double-stacked, no way out
  const colors = [BLUE, OXIDE, GREEN, YELL, GREY, TEAL, MAROON];
  let n = 0;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) for (const y of [0, 2.6]) {
      p.container(s * (W + 1.22), (i - 2.5) * 6.1, 0, colors[(n += 3) % 7], { y });
      if (i < 5) p.container((i - 2) * 6.1, s * (D + 1.22), HALF, colors[(n += 2) % 7], { y });
    }
    k.blocker(s * (W + .6), 7, 0, 1, 16, D * 2 + 4);
    k.blocker(0, 7, s * (D + .6), W * 2 + 4, 16, 1);
  }

  // ---- the crossroads: 2 x 2 blocks, each a pair standing side by side
  const pair = (u, v, a, b, hollow) => {
    p.container(p.x(u) - 1.24, p.z(v), 0, a, { hollow });
    p.container(p.x(u) + 1.24, p.z(v), 0, b);
  };
  pair(421.5, 229.5, GREEN, OXIDE, true); pair(467, 229.5, BLUE, GREY);
  pair(421.5, 283, MAROON, BLUE); pair(467, 283, TEAL, YELL);
  // ---- end pairs: the inner container of each is open at both ends
  p.container(p.x(439.5), -D + 1.24, HALF, GREY);
  p.container(p.x(439.5), -D + 3.72, HALF, TEAL, { hollow: true });
  p.container(p.x(441), D - 1.24, HALF, GREEN);
  p.container(p.x(441), D - 3.72, HALF, MAROON, { hollow: true });
  // ---- side pairs: one upright and open, one leaned against the wall
  p.container(p.x(381), p.z(254), 0, YELL, { hollow: true });
  p.container(p.x(361), p.z(250), -.44, OXIDE);
  p.container(p.x(510), p.z(256), 0, BLUE, { hollow: true });
  p.container(p.x(529.5), p.z(255), .21, GREEN);

  // ---- scrap in the corners
  k.car(p.x(518), p.z(183), 0x6a6660, true); k.car(p.x(371), p.z(331), 0x5a4a40, true);
  for (const [u, v, c] of [[384, 170], [389, 173], [386, 177, 0x3d5a66], [488, 178], [494, 181],
    [523, 203, 0x3d5a66], [527, 206], [392, 338], [388, 343], [521, 300], [526, 304, 0x3d5a66], [495, 338]])
    k.barrel(p.x(u), p.z(v), c);
  for (const [u, v, size] of [[361, 175, 1.1], [368, 179, .9], [498, 344, 1.1], [505, 341, .9], [396, 166, .9]])
    k.crate(p.x(u), p.z(v), size, 0x6f5f3f);

  const spawns = {
    tf: p.points([[351, 162], [374, 160], [411, 164], [468, 162], [500, 163], [536, 164]]),
    sp: p.points([[351, 351], [371, 353], [411, 350], [470, 351], [505, 352], [537, 351]]),
  };
  k.paintCargo();
  const bounds = { x: W, z: D };
  return {
    name: 'FREIGHTLOCK', bounds, spawns, graph: p.graph(bounds, 1.9, spawns),
    sun: { color: 0xf2f4f8, intensity: 1, pos: [18, 40, -22] },
    hemi: { sky: 0xbcccdc, ground: 0x6a6258, intensity: .8 },
    windows: k.windows,
  };
}

// ============================================================
// DEAD LEASE — 79 x 94 m office block and yard. Pillared warehouse at the
// north, desk wing on the west, a ring of corridors around two sealed
// cores, record rooms on the east, car park beyond them, and a storage
// yard with eight containers and a tank pen to the south.
// ============================================================
function buildDeadLease(scene, colliders) {
  const k = new MapKit(scene, colliders);
  const p = new Blueprint(k, 430, 239.5, .215);
  const W = 40, D = 47.2, H = 3.3, TALL = 5.4;
  const CONC = 0x8a8a84, OFFICE = 0x9aa4b0, INNER = 0xb8b4a8, BRICK = 0x8b6f5e,
        LOCKER = 0x5a6a72, CRATE = 0x6f5f3f, ASPHALT = 0x5b5e63, FLOOR = 0x8a857c,
        ROOF = 0x6d6a63, CEIL = 0xa8a59a, RUST = 0x7a5a48;
  const ns = { solid: false }, nsf = { solid: false, shadow: false };
  scene.background = new THREE.Color(0xa8b0b8);
  scene.fog = new THREE.Fog(0xa8b0b8, 65, 150);
  k.finish('concrete', FLOOR, CONC, 0x7c7468, 0x74716a, ROOF);
  k.finish('asphalt', ASPHALT); k.finish('stucco', OFFICE, INNER, CEIL, BRICK);
  k.finish('corrugated', RUST);
  k.box(0, -.55, 0, 1200, 1, 1200, 0x5f6a52, nsf);
  k.box(0, -.5, 0, W * 2 + 8, 1, D * 2 + 8, ASPHALT);
  const floor = (u1, v1, u2, v2, color) => p.block(u1, v1, u2, v2, .024, color, nsf);
  floor(376, 22, 564, 311, 0x7c7468); floor(309, 57, 376, 311, 0x7c7468); floor(303, 207, 309, 257, 0x7c7468);
  floor(549, 147, 579, 177, 0x7c7468);
  floor(290, 330, 492, 456, 0x74716a);

  // ---- outline of the grounds
  p.fence([[309, 124.5], [246, 124.5], [246, 428]], 2.6, CONC);
  p.fence([[289, 457], [493, 457], [493, 393]], 2.6, CONC);
  p.fence([[549, 354], [614, 354], [614, 149], [579, 149]], 2.6, CONC);
  p.mass(246, 340, 291.5, 361, 6, BRICK); p.mass(246, 361, 281, 412, 6, BRICK);
  p.mass(244.5, 428, 289, 478, 7.5, OFFICE); p.mass(493, 339, 549.5, 393, 6.5, BRICK);

  // ---- outer walls. Windows are vaultable; every plan opening is a door.
  const T = .3, out = (a, b, c, d, gaps, h = H) => p.wall(a, b, c, d, h, OFFICE, { gaps, t: T });
  const win = (c, w = 2.4) => [c, w, .95, 2.5];
  out(376, 22, 564, 22, [], TALL); out(376, 22, 376, 118, [[83.5, 2.3]], TALL);
  out(564, 22, 564, 118, [], TALL); out(564, 118, 564, 148, []);
  out(309, 57, 376, 57, [win(330), win(343)]);
  out(309, 57, 309, 207, [win(106), win(137), win(168)]);
  out(303, 207, 309, 207, []); out(303, 207, 303, 257, [win(232)]);
  out(303, 257, 349, 257, [win(326)]); out(349, 257, 349, 311, [win(284)]);
  out(349, 311, 434, 311, [[357.5, 3.2, 0, 2.7], win(387)]);
  out(491.5, 311, 570, 311, []); out(570, 266, 570, 311, []);
  out(564, 148, 579, 148, []); out(579, 148, 579, 177, []);
  out(549.5, 177, 579, 177, [[560, 1.7]]);
  p.block(550, 230, 559.5, 311, H, OFFICE); p.block(559.5, 266, 569.5, 311, H, OFFICE);
  out(549.5, 177, 549.5, 230, [win(205)]);

  // ---- inner walls
  const wall = (a, b, c, d, gaps, h = H) => p.wall(a, b, c, d, h, INNER, { gaps, t: .16 });
  const door = c => [c, 1.55];
  wall(376, 118, 564, 118, [[532, 3]], TALL);
  wall(309, 90.5, 376, 90.5, [door(328)]); wall(354, 57, 354, 90.5, [door(68)]);
  wall(376, 118, 376, 311, [door(162), [219, 2]]);
  wall(309, 207, 376, 207, [[350, 3.2, 0, 2.6]]);
  wall(376, 147.5, 564, 147.5, [[444, 1.7], [503, 1.8]]);
  wall(398, 147.5, 398, 177, [door(162)]); wall(398, 177, 433, 177, []);
  wall(433, 147.5, 433, 177, [[161, 2.9, 0, 2.6]]);
  p.block(455, 147.5, 485, 177, H, INNER); p.block(485, 147.5, 492, 153, H, INNER); p.block(485, 173, 492, 177, H, INNER);
  p.block(398, 193, 456, 258, H, INNER);
  wall(456, 193, 491.5, 193, [[485.3, 1.75]]); wall(491.5, 193, 491.5, 258, []);
  wall(456, 258, 491.5, 258, [[460.5, 1.65]]);
  p.block(398, 274.5, 433.5, 311, H, INNER);
  wall(433, 274.5, 491.5, 274.5, [[457.8, 2.6, 0, 2.6]]); wall(491.5, 274.5, 491.5, 311, []);
  wall(514.4, 147.5, 514.4, 177, []); wall(514.4, 177, 549.5, 177, [door(535.7)]);
  wall(549.5, 147.5, 549.5, 177, [door(158.5)]);
  wall(514.4, 192.5, 514.4, 311, [door(283.5)]); wall(514.4, 192.5, 549.5, 192.5, [door(535.7)]);
  wall(514.4, 258.4, 549.5, 258.4, [door(539.5)]);
  wall(549.5, 192.5, 549.5, 311, []);

  // ---- pillars, ceilings and lights
  for (const u of [397, 433, 507, 543.5]) for (const v of [44.5, 73, 103])
    k.box(p.x(u), TALL / 2, p.z(v), .75, TALL, .75, INNER);
  const roof = (u1, v1, u2, v2, h) => {
    const a = p.x(u1), b = p.x(u2), c = p.z(v1), d = p.z(v2);
    p.rooms.push([a, c, b, d, h]);
    k.box((a + b) / 2, h + .11, (c + d) / 2, b - a, .22, d - c, CEIL);
    k.box((a + b) / 2, h + .32, (c + d) / 2, b - a + .3, .2, d - c + .3, ROOF, ns);
  };
  roof(376, 22, 564, 118, TALL); roof(376, 118, 564, 177, H); roof(376, 177, 549.5, 311, H);
  roof(309, 57, 376, 207, H); roof(303, 207, 376, 257, H); roof(349, 257, 376, 311, H);
  roof(564, 148, 579, 177, H);
  for (const [a, b, c, d] of [[549.5, 230, 559.5, 311], [559.5, 266, 570, 311]]) p.block(a, b, c, d, .42, ROOF, { y: H, ...ns });
  k.mat(0xfff7d6).emissive.setHex(0xc5bf9f);
  const light = (u, v, h = H, long = 1.8) => {
    k.box(p.x(u), h - .05, p.z(v), long, .1, .34, 0xd5d2c4, nsf);
    k.box(p.x(u), h - .11, p.z(v), long - .12, .04, .24, 0xfff7d6, nsf);
    p.lamps.push([p.x(u), h - .2, p.z(v)]);
  };
  for (const u of [415, 470, 525]) for (const v of [58, 88]) light(u, v, TALL, 3);
  for (const [u, v] of [[342, 74], [330, 118], [355, 118], [330, 150], [355, 150], [342, 185], [325, 232], [358, 232],
    [362, 285], [387, 160], [387, 200], [387, 245], [387, 290], [410, 133], [470, 133], [535, 133], [415, 162],
    [444, 185], [503, 165], [503, 200], [503, 245], [474, 222], [430, 266], [475, 266], [462, 293],
    [532, 162], [564, 162], [532, 215], [532, 243], [532, 285]]) light(u, v);
  // Sawtooth skylights over the warehouse and the desk wing.
  k.trim(scene, add => {
    for (let i = 0; i < 6; i++) add(p.x(391 + i * 31), TALL + .95, p.z(70), 3.4, 1.1, 18, i % 2 ? 0x59646b : 0x657079);
    for (let i = 0; i < 6; i++) add(p.x(342), H + .85, p.z(70 + i * 23), 12, .9, 2.4, i % 2 ? 0x59646b : 0x657079);
  });

  // ---- desk wing, records and the machine floor
  for (const [u, v, long] of [[326, 126], [326, 154], [343, 159, 1], [361, 154], [358, 121, 1], [343, 128, 1], [326, 186], [361, 184]])
    p.desk(p.x(u), p.z(v), long ? 2.3 : 1.05, long ? 1.05 : 2.3, true);
  for (const [u, v, long] of [[320, 230], [335, 229], [365, 234, 1], [318, 247, 1], [362, 278]])
    p.desk(p.x(u), p.z(v), long ? 2.2 : 1, long ? 1 : 2.2);
  p.desk(p.x(320), p.z(74), 1, 2.2, true); p.desk(p.x(366), p.z(80), 1, 2);
  p.desk(p.x(522), p.z(206), 1, 2.2, true); p.desk(p.x(541), p.z(222), 1, 2.2); p.desk(p.x(523), p.z(242), 2.2, 1);
  p.desk(p.x(530), p.z(300), 2.2, 1, true); p.desk(p.x(543), p.z(275), 1, 2);
  p.desk(p.x(408), p.z(154), 1, 2); p.desk(p.x(424), p.z(154), 1, 2);
  for (const [u, v, w, d] of [[482, 232, .5, 4], [468, 210, 3, .5], [440, 124.5, 5, .6], [488, 124.5, 4, .6],
    [394.5, 178, .5, 2.6], [394.5, 236, .5, 3], [511.5, 222, .5, 3], [496, 299, .5, 3]]) p.cabinet(p.x(u), p.z(v), w, d, LOCKER);
  for (const [u, v] of [[460, 63], [485, 63], [460, 94], [486, 94]]) {
    const x = p.x(u), z = p.z(v);
    k.box(x, .75, z, 2.3, 1.5, 2.3, 0x5b625b); k.box(x, 1.75, z, 1.3, .5, 1.3, 0x4b514c);
    k.trim(scene, add => {
      add(x, .08, z, 2.6, .16, 2.6, 0x2d3130); add(x, 1.5, z, 2.4, .08, 2.4, 0x3c423e);
      for (const s of [-1, 1]) for (let i = 0; i < 7; i++) {
        add(x + s * 1.17, .75, z - .9 + i * .3, .05, 1.1, .07, 0x323734);
        add(x - .9 + i * .3, .75, z + s * 1.17, .07, 1.1, .05, 0x323734);
      }
      add(x, 1.75, z + .67, .5, .25, .05, 0xc08a35);
    });
  }
  k.box(p.x(481), .5, p.z(79.5), 9.4, 1, .35, CONC);
  for (const [u, v, s] of [[555, 66, 1.3], [556, 75, 1.2], [554, 84, 1.3], [383, 32, 1.2], [390, 30, 1], [547, 113, 1.1]]) k.crate(p.x(u), p.z(v), s, CRATE);

  // ---- west yard: lean-to, wreck, skip and stacked drums
  p.block(256.5, 151, 283, 195, 2.7, RUST);
  k.trim(scene, add => {
    for (let i = 0; i < 13; i++) add(p.x(257 + i * 2.15), 2.74, p.z(173), .09, .09, 9.6, 0x564034);
    add(p.x(270), 1.2, p.z(195.2), 2.6, 2.3, .06, 0x3b3733);
  });
  p.truck(p.x(291), p.z(298), Math.PI / 2 + .16, 0x56604f);
  p.turnedBox(p.x(273), p.z(250), 2.1, 1.5, 4.4, -.72, 0x5a4a38);
  k.car(p.x(405), p.z(338), 0xb7b4a8); k.car(p.x(592), p.z(196), 0x5a6a72); k.car(p.x(566), p.z(330), 0x6e5a48);
  k.car(p.x(585), p.z(255), 0x6a6660, true);
  const drums = (u, v) => { for (const a of [-.42, .42]) for (const b of [-.42, .42]) k.barrel(p.x(u) + a, p.z(v) + b, a * b > 0 ? 0x4e6572 : 0x8a4a35); };
  drums(304, 168); drums(289, 335); drums(311, 262); drums(372, 262); drums(330, 262); drums(536, 335); drums(484, 420);

  // ---- gated bay in the car park
  p.wall(599.4, 266, 599.4, 311, 2.4, RUST, { gaps: [[288, 3]], t: .08 });
  p.wall(599.4, 266, 613, 266, 2.4, RUST, { t: .08 }); p.wall(599.4, 311, 613, 311, 2.4, RUST, { t: .08 });
  k.crate(p.x(607), p.z(272), 1.3, CRATE); k.crate(p.x(607), p.z(304), 1.2, CRATE);

  // ---- container yard and the tank pen
  const paint = [0x4a6a8a, 0x8a4a35, 0x4f7048, 0x9c8636, 0x8a4a35, 0x565a5c, 0x4a6a8a, 0x3d6b64];
  [[389.5, 377], [407.5, 376], [427.7, 374.5], [466.5, 377], [390.5, 417], [408.5, 417], [429, 415], [467, 414.5]]
    .forEach(([u, v], i) => p.container(p.x(u), p.z(v), 0, paint[i], { hollow: i === 3 || i === 4 }));
  for (const [a, b, c, d, gaps] of [[322, 379, 363, 379], [363, 379, 363, 422, [[400, 1.7, 0, 1]]], [322, 422, 363, 422], [322, 379, 322, 422]])
    p.wall(a, b, c, d, 1, CONC, { gaps, t: .3 });
  for (const u of [334, 351]) p.tank(p.x(u), p.z(400.5), 6.6, 1.15, 0x9b9a8c);
  k.sandbags(p.x(357.5), .5, p.z(318.5), 2.2, 1, .8, 0x8f8060);
  for (const [u, v, s] of [[300, 440, 1.3], [306, 436, 1], [445, 440, 1.2], [372, 444, 1.1], [448, 345, 1.1]]) k.crate(p.x(u), p.z(v), s, CRATE);
  floor(355, 326, 400, 330, 0x4a4a46);

  // ---- beyond the wall: flats, water tower and stacks
  p.flats([[-58, -20, 16, 13, 40], [-56, 30, 14, 10, 26], [60, -8, 16, 15, 44], [58, 40, 18, 11, 24],
    [-24, -66, 34, 12, 16], [26, -68, 30, 16, 16], [-10, 70, 40, 12, 18], [36, 72, 24, 16, 18]], [0x8d8b84, 0x9b8f80, 0x7f868a]);
  p.waterTower(-47, -34); p.waterTower(50, 24);
  for (const [x, z, h] of [[24, -58, 24], [30, -59, 20]]) {
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.25, h, 16), k.mat(BRICK));
    stack.position.set(x, h / 2, z); scene.add(stack);
  }

  p.boundary(W,D,false);
  const spawns = {
    tf: p.points([[388, 52], [415, 34], [448, 40], [470, 34], [520, 36], [552, 48], [415, 90], [522, 90]]),
    sp: p.points([[300, 448], [335, 443], [366, 451], [400, 446], [418, 449], [448, 449], [480, 444], [482, 400]]),
  };
  k.paintCargo();
  const at = (u, v, yaw, ...rest) => [p.x(u), p.z(v), yaw, ...rest];
  const bounds = { x: W, z: D }, S = Math.PI, E = HALF_TURN;
  return {
    name: 'DEAD LEASE', bounds, spawns, graph: p.graph(bounds, 2.7, spawns), rooms: p.rooms, lamps: p.lamps,
    signs: [at(444, 148.2, 0, null, 'EXIT  ↓'), at(357.5, 310, S, null, 'EXIT  ↓'), at(457.8, 273.9, S, null, 'EXIT  ↓'),
      at(560, 176.3, S, null, 'EXIT  ↓'), at(350, 206.2, S, '01', 'ACCOUNTS'), at(376.7, 162, E, '02', 'SALES'),
      at(535.7, 178, 0, '03', 'RECORDS'), at(535.7, 191.8, S, '04', 'ARCHIVE'), at(513.6, 283.5, -E, '05', 'STORAGE'),
      at(532, 118.8, 0, '06', 'PLANT')],
    clock: at(397.4, 225, -E),
    sun: { color: 0xe8e4d8, intensity: .85, pos: [25, 38, 18] },
    hemi: { sky: 0xaab4bc, ground: 0x6a645a, intensity: .95 },
    windows: k.windows,
  };
}

// ============================================================
// CHINOOK'S REST — 106 x 67 m desert town around a downed twin-rotor
// helicopter. The three-level building overlooks the wreck from the east,
// an angled arcade closes the square to the south, walled lanes run along
// both sides, and a palm court fills the far east end.
// ============================================================
function buildChinooksRest(scene, colliders) {
  const k = new MapKit(scene, colliders);
  const p = new Blueprint(k, 437.2, 248, .234);
  const W = 53.4, D = 34.2, H = 3;
  const WALL = 0xb8a070, BLDG = 0xb09876, SHOP = 0xa8905e, YARD = 0x9c8660, ARC = 0xc0ac82,
        RUIN = 0x8f7a5c, CRATE = 0x6f5f3f, OLIVE = 0x5a6248, OLIVE2 = 0x525a42,
        SAND = 0xc9a97c, ROAD = 0x9a8a6c, CEIL = 0xb7a88c, ROOF = 0x9a8562, PLY = 0xb08a50;
  const ns = { solid: false }, nsf = { solid: false, shadow: false };
  scene.background = new THREE.Color(0xdcc49a);
  scene.fog = new THREE.Fog(0xdcc49a, 65, 150);
  k.finish('sand', SAND, 0xb59767, ROAD); k.finish('corrugated', 0x6d7a78, 0x8a5a44);
  k.finish('stucco', WALL, BLDG, SHOP, YARD, ARC, RUIN, CEIL, ROOF);
  k.finish('tile', 0xa39478);
  k.finish('plywood', PLY);
  k.box(0, -.55, 0, 1200, 1, 1200, 0xb08c5f, nsf);
  k.box(0, -.5, 0, W * 2 + 8, 1, D * 2 + 8, SAND);
  const floor = (u1, v1, u2, v2, color, y = .024) => p.block(u1, v1, u2, v2, y, color, nsf);
  floor(326, 150, 348, 344, ROAD, .016); floor(472, 108, 497, 298, ROAD, .016); floor(497, 154, 608, 186, ROAD, .02);
  floor(214, 312, 600, 334, ROAD, .02); floor(579, 186, 608, 334, ROAD, .016);

  const fires = [];
  // Burning facades keep their lit panels and rising embers in separate instanced
  // batches so updateSmoke can breathe colour into them every frame; the char itself
  // rides the ordinary trim batches and never becomes a collider.
  const glows = [], embers = [];
  // Hanging cloth rides its own instanced batch that updateSmoke swings each
  // frame; declared here so the smoke clock can reach it.
  const cloths = [];
  let clothMesh = null;
  // Wind-blown dust sheets ride one instanced batch that updateSmoke drifts
  // along the breeze each frame; declared here so the smoke clock can reach it.
  const dustSheets = [];
  let dustMesh = null, dustFadeAttr = null;
  // Dust motes in the light shafts ride one additive Points batch that updateSmoke
  // drifts inside each opening's volume. Tiny count and no colliders, so the
  // batch adds a single draw call and can never block a doorway or spawn.
  const motes = [];
  let moteMesh = null;
  // The wreck's emergency strobe: unlit red lens that updateSmoke flashes on a
  // hard cycle, dark between. Emissive only — no light source, no collider.
  let beaconLens = null, beaconGlowMat = null;
  const beaconCards = [];
  const _beaconWp = new THREE.Vector3();
  const beaconDim = new THREE.Color(0x3d0f07), beaconHot = new THREE.Color(0xff4526);
  const hash = n => {
    n = (n << 13) ^ n;
    return ((n * (n * n * 15731 + 789221) + 1376312589) & 0x7fffffff) / 0x7fffffff;
  };
  // Flicker palette: each lit panel breathes between a dying-ember tone and the
  // original burn colour; embers cool to red as they climb out of the smoke.
  const glassCold = new THREE.Color(0x5c2410), glassHot = new THREE.Color(0xe8722a);
  const flameCold = new THREE.Color(0x93380f), flameHot = new THREE.Color(0xffb33b);
  const emberBase = new THREE.Color(0xffa63c), emberTip = new THREE.Color(0x6e1c06);
  const _glowC = new THREE.Color(), _embC = new THREE.Color(), _embM = new THREE.Matrix4();
  const _cA = new THREE.Matrix4(), _cB = new THREE.Matrix4(), _cM = new THREE.Matrix4();
  const _dP = new THREE.Vector3(), _dQ = new THREE.Quaternion(), _dE = new THREE.Euler(), _dS = new THREE.Vector3(), _dM = new THREE.Matrix4();
  // The breeze: east with a hair of south — the same drift the wreck's smoke
  // takes (its puffs ran +x four times as fast as +z), so dust and smoke read
  // as one weather system. normalize(4, .8):
  const DUST_WX = .98059, DUST_WZ = .19612, DUST_YAW = Math.atan2(-DUST_WZ, DUST_WX);
  const smokePixels = new Uint8Array(128 * 128 * 4);
  const grain = surfaceGrain.image.data;
  for (let i = 0; i < 128*128; i++) {
    const x = i % 128, y = Math.floor(i/128);
    const radius = Math.hypot(x - 64, y - 64)/64;
    const n = (grain[4*(y*512+x)] - 225)/64;
    const shade = 78 + n*42;
    const opacity = Math.max(0, Math.min(1, (1-radius)*(1.4+n) - .1));
    smokePixels.set([shade,shade-4,shade-8,opacity*255], i*4);
  }
  const smokeMap = new THREE.DataTexture(smokePixels,128,128,THREE.RGBAFormat);
  smokeMap.magFilter = THREE.LinearFilter;
  smokeMap.needsUpdate = true;
  // A burning site is two staggered Plume volumes sharing one burn cycle: while
  // the older column cools and fades out, the younger one ignites and rises, so
  // smoke curls upward and thins instead of cycling eight sprite phases.
  function plume(x,y,z,scale) {
    for (let i = 0; i < 2; i++) {
      const volume = Plume.build(scale*4.5, false);
      volume.position.set(x, y, z);
      scene.add(volume);
      fires.push({ volume, phase: i/2 });
    }
  }
  function updateSmoke(time) {
    for (const { volume, phase } of fires) {
      const age = (time + phase*13) % 13;
      // Stay dark through the pale steam ignition, fade up once the column is
      // glowing, then ease out before the reset; the staggered sibling keeps
      // the site covered across every crossfade.
      const rise = Math.min(1, Math.max(0, (age - 1) / 1.6));
      const fall = Math.min(1, Math.max(0, (13 - age) / 3));
      volume.material.uniforms.age.value = age;
      volume.material.uniforms.fade.value = rise * fall;
    }
    // Lit windows breathe: three detuned sines per panel give an ember flicker
    // that never repeats the same way twice, and embers climb and cool above
    // each burning roofline on the same clock.
    for (let i = 0; i < glows.length; i++) {
      const g = glows[i];
      const n = Math.sin(time*2.3 + g.ph*9) + .6*Math.sin(time*4.1 + g.ph*17 + 1.9)
        + .35*Math.sin(time*7.9 + g.ph*29);
      const b = (n + 1.95) / 3.9;
      _glowC.lerpColors(g.kind ? flameCold : glassCold, g.kind ? flameHot : glassHot, b)
        .multiplyScalar(.8 + .45*b);
      glowMesh.setColorAt(i, _glowC);
    }
    if (glowMesh) glowMesh.instanceColor.needsUpdate = true;
    if (emberMesh) {
      for (let i = 0; i < embers.length; i++) {
        const e = embers[i];
        const t01 = ((time + e.phase) % e.L) / e.L;
        const sc = e.size * (1 - .8*t01);
        _embM.makeScale(sc, sc, sc).setPosition(
          e.x + Math.sin(time*1.3 + e.sway)*.3*t01,
          e.y + t01*e.rise,
          e.z + Math.cos(time*.9 + e.sway + 2)*.22*t01);
        emberMesh.setMatrixAt(i, _embM);
        emberMesh.setColorAt(i, _embC.lerpColors(emberBase, emberTip, t01).multiplyScalar(1 - .5*t01));
      }
      emberMesh.instanceMatrix.needsUpdate = true;
      emberMesh.instanceColor.needsUpdate = true;
    }
    // Sheets swing on the same clock: a slow pendulum about the rope axis plus a
    // faster flutter about vertical, both detuned per cloth so the row never
    // breathes in unison. The pins stay put; only the leaf below them moves.
    if (clothMesh) {
      for (let i = 0; i < cloths.length; i++) {
        const c = cloths[i];
        _cA.makeRotationAxis(c.d, .05 * Math.sin(time * .85 + c.ph) + .028 * Math.sin(time * 2.13 + c.ph * 1.7));
        _cB.makeRotationY(c.psi * Math.sin(time * 1.31 + c.ph * 2.3));
        _cM.makeTranslation(c.x, c.y, c.z);
        _cM.multiply(_cA).multiply(_cB).multiply(c.rest);
        clothMesh.setMatrixAt(i, _cM);
      }
      clothMesh.instanceMatrix.needsUpdate = true;
    }
    // Dust sheets drift downwind on the same clock: a steady glide along the
    // breeze plus a slow lateral wander and yaw wobble, detuned per sheet so
    // no two track in step. Each fades up as it forms upwind and away as it
    // spends itself, so the wrap never pops.
    if (dustMesh) {
      for (let i = 0; i < dustSheets.length; i++) {
        const s = dustSheets[i];
        const t = (time / s.period + s.ph) % 1;
        const wander = Math.sin(time * .4 + s.sw) * s.wa;
        _dQ.setFromEuler(_dE.set(0, DUST_YAW + Math.sin(time * .3 + s.sw) * .05, 0));
        _dM.compose(_dP.set(s.x + DUST_WX * (s.run * t) - DUST_WZ * wander,
          s.y + Math.sin(time * .62 + s.sw) * .07,
          s.z + DUST_WZ * (s.run * t) + DUST_WX * wander), _dQ,
          _dS.set(s.len * (1 + .06 * Math.sin(time * .5 + s.sw)),
            s.h * (1 + .12 * Math.sin(time * .44 + s.sw * 2)), 1));
        dustMesh.setMatrixAt(i, _dM);
        const env = Math.min(1, t / .16) * Math.min(1, (1 - t) / .16);
        dustFadeAttr.array[i] = env * env * (3 - 2 * env);
      }
      dustMesh.instanceMatrix.needsUpdate = true;
      dustFadeAttr.needsUpdate = true;
    }
    // Motes drift on the same clock: each bobs and wanders on its own detuned
    // sines inside the shaft volume it was scattered through, so the air above
    // every light opening stays alive. One buffer upload per frame, ~70 points.
    if (moteMesh) {
      const arr = moteMesh.geometry.attributes.position.array;
      for (let i = 0; i < motes.length; i++) {
        const m = motes[i], a = i * 3;
        arr[a] = m.x + Math.sin(time * m.f1 + m.ph) * m.ax;
        arr[a + 1] = m.y + Math.sin(time * m.f3 + m.ph * 2.1) * m.ay;
        arr[a + 2] = m.z + Math.sin(time * m.f2 + m.ph * 1.3) * m.az;
      }
      moteMesh.geometry.attributes.position.needsUpdate = true;
    }
    // Emergency strobe: a narrow bright flash about every 1.4 s, then dark for
    // the rest of the cycle — an aircraft beacon that outlived its crew.
    if (beaconLens) {
      const c = time % 1.4;
      const b = c < .26 ? Math.pow(Math.sin(Math.PI * c / .26), 2.5) : 0;
      beaconLens.material.color.lerpColors(beaconDim, beaconHot, b);
      if (beaconGlowMat) {
        beaconGlowMat.opacity = b;
        // Stretch the halo with camera range: from the spawn clusters the base
        // card is only a few pixels against the stucco, so grow it until the
        // pulse reads, capped so walking up to the wreck never washes the view.
        if (typeof G !== 'undefined' && G.camera) {
          const d = G.camera.position.distanceTo(beaconLens.getWorldPosition(_beaconWp));
          const s = Math.max(1, Math.min(2.6, d / 28));
          for (const card of beaconCards) card.scale.setScalar(s);
        }
      }
    }
  }
  const TENS = [[-22, -40, 14, 9, 6], [2, -41, 12, 11, 7, true], [22, -46, 16, 14, 8], [44, -40, 14, 9, 8],
    [60, -26, 8, 12, 12], [62, -2, 8, 9, 10, true], [61, 20, 8, 11, 14], [40, 32, 14, 9, 8], [18, 30, 16, 12, 9], [-40, -10, 10, 9, 14, true],
    [-42, -32, 12, 13, 8], [-62, 4, 8, 10, 14], [-62, 26, 8, 12, 12], [-30, 42, 14, 8, 8]];
  // Boarded-window specs gathered inside the tenement pass, then drawn as one
  // instanced batch carrying the plywood finish — no mesh per panel.
  const boards = [];
  // Glass shards littering the sand under every boarded opening ride their own
  // glossy instanced batch (the trim call after the tenement pass draws them).
  const glassShards = [];
  // Local scatter: the shared hash() wraps through 32-bit ints and degenerates
  // at the larger seeds a per-window pick needs.
  const sh = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  k.trim(scene, add => {
    function tenement(x,z,w,h,d,burning=false) {
      const plaster = burning ? 0x514338 : [0xae9981,0xb9afa1,0xa0896f,0xad8971][Math.abs(x+z)%4];
      const frame = burning ? 0x312b28 : 0x806e57;
      add(x,h/2,z,w,h,d,plaster);
      add(x,h,z,w+.24,.24,d+.24,frame);
      add(x-w*.23,h+.47,z,w*.38,.84,d*.57,plaster);
      add(x-w*.23,h+.92,z,w*.39,.09,d*.59,frame);
      add(x+w*.31,h+.79,z,.073,1.65,.073,0x443d34);
      for (const y of [.91,1.31,1.56]) add(x+w*.31,h+y,z,.81,.052,.054,0x443d34);
      for (const face of [0,1]) {
        const length = face ? d : w;
        const sign = (face ? x : z)>0 ? -1 : 1;
        const panel = (u,v,off,a,b,c,tint) => face
          ? add(x+sign*(w/2+off),v,z+u,c,b,a,tint)
          : add(x+u,v,z+sign*(d/2+off),a,b,c,tint);
        const n = Math.max(2,Math.floor(length/2.3));
        for (let y=h-1.53;y>3.45;y-=2.65) {
          panel(0,y-.94,.056,length,.132,.168,frame);
          for (let i=0;i<n;i++) {
            const u = length*((i+.5)/n-.5);
            const hot = burning && (i+Math.floor(y))%3!==0;
            panel(u,y,.036,1.21,1.56,.08,frame);
            if (!hot) panel(u,y,.083,1.05,1.37,.034,(i+Math.floor(y)+x)%3===0?0x535454:0x302e2a);
            else {
              // Lit glass and the flame block under it breathe with the fire, so
              // they live in their own instanced batch instead of the trim.
              glows.push({ x: face ? x+sign*(w/2+.083) : x+u, y, z: face ? z+u : z+sign*(d/2+.083),
                sx: face ? .034 : 1.05, sy: 1.37, sz: face ? 1.05 : .034, kind: 0,
                ph: hash(x*97+z*61+y*13+i*29) });
              glows.push({ x: face ? x+sign*(w/2+.108) : x+u, y: y-.36, z: face ? z+u : z+sign*(d/2+.108),
                sx: face ? .032 : .92, sy: .54, sz: face ? .92 : .032, kind: 1,
                ph: hash(x*97+z*61+y*13+i*29+7) });
            }
            panel(u,y,.123,.065,1.42,.05,frame);
            panel(u,y-.756,.138,1.39,.093,.32,plaster);
            // Board up about a third of the intact windows with one diagonal
            // plywood plank each: freshly nailed, weathered or pried loose off
            // its nails. Specs only — the shared batch below draws them all.
            if (!burning) {
              const s = (x*97 ^ z*61 ^ face*37 ^ Math.round(y*13)*7 ^ i*29)|0;
              if (sh(s+3) < .34) {
                const len = 1.7 + .55*sh(s+17), wide = .24 + .1*sh(s+11);
                const pried = sh(s+31) > .8;
                let ang = (sh(s+23)<.5?-1:1)*(.3 + .6*sh(s+29));
                if (pried) ang += (sh(s+37)-.5)*.6; // pried boards hang at a wilder angle
                const off = .2 + .02*sh(s+41) + (pried ? .06 : 0);
                const cx = face ? x+sign*(w/2+off) : x+u, cz = face ? z+u : z+sign*(d/2+off);
                // Face-0 planks run along x and tilt about z; face-1 planks run
                // along z and tilt about x. Prying tips the top edge off the wall.
                const rot = face ? [ang, 0, pried ? -sign*.2 : 0] : [pried ? sign*.2 : 0, 0, ang];
                const tone = pried ? .6 + .06*sh(s+43) : sh(s+47)<.45 ? 1.0 + .08*sh(s+49) : .76 + .1*sh(s+43);
                boards.push({ x: cx, y, z: cz, w: face ? .05 : len, h: wide, d: face ? len : .05,
                  col: new THREE.Color(tone,tone,tone), rot });
                if (!pried) {
                  // Nail heads near both ends of the plank, set into its outer face.
                  const si = Math.sin(ang), co = Math.cos(ang), ax = co*len*.42, ay = si*len*.42;
                  for (const e of [-1, 1]) for (const v of [-1, 1]) {
                    if (sh(s+53+(e+2)*7+v) > .82) continue; // a head pulled or missing now and then
                    boards.push(face
                      ? { x: cx + e*ax - v*.05*si, y: y + e*ay + v*.05*co, z: cz + sign*.034,
                          w: .035, h: .035, d: .018, col: new THREE.Color(0x241f19) }
                      : { x: cx + sign*.034, y: y - e*ay + v*.05*co, z: cz + e*ax + v*.05*si,
                          w: .018, h: .035, d: .035, col: new THREE.Color(0x241f19) });
                  }
                }
                // Glass under this opening: a scatter of small dark slivers on the
                // sand at the foot of the wall. Pried boards threw more panes; nailed
                // ones still spilled some when the glass gave way behind them. All
                // trim — nothing rises off the ground plane, so no collider, spawn,
                // doorway or graph lane ever feels it.
                const cnt = pried ? 7 + (sh(s+149)*4|0) : 3 + (sh(s+149)*3|0);
                for (let q = 0; q < cnt; q++) {
                  const bounce = sh(s+89+q*5) < .13; // a shard that skated clear of the wall
                  const o = .35 + Math.pow(sh(s+73+q*7), 1.5)*(pried ? 1.4 : 1.0)
                    + (bounce ? .5 + sh(s+91+q)*.6 : 0);
                  const t = (sh(s+77+q*3)-.5)*(len+.9);
                  glassShards.push({
                    x: face ? x + sign*(w/2+o) : x + u + t,
                    y: .015 + sh(s+83+q*11)*.015,
                    z: face ? z + u + t : z + sign*(d/2+o),
                    w: .10 + .16*sh(s+97+q), h: .006 + .008*sh(s+103+q), d: .07 + .12*sh(s+101+q),
                    col: new THREE.Color([0x374249, 0x2f3a38, 0x3e4c52, 0x2b353b][sh(s+127+q)*4|0])
                      .multiplyScalar(.7 + .55*sh(s+131+q)),
                    rot: [(sh(s+157+q)-.5)*.4, sh(s+161+q)*Math.PI, (sh(s+167+q)-.5)*.4],
                  });
                }
              }
            }
            if (burning) {
              // Char banding under each window row: seam-to-seam segments in two
              // soot tones so the line reads broken but continuous, then tapering
              // soot columns running down from every opening, further and darker
              // where the fire behind it burns hottest. All trim, no colliders.
              const s = (x*73856093 ^ z*19349663 ^ i*83492791 ^ Math.floor(y*97))|0;
              panel(u, y-1.1-.05*hash(s+1), .02+.008*hash(s+9), length/n*1.1, .3+.2*hash(s+2), .05,
                hash(s)<.5?0x272019:0x1f1a15);
              const run = hot ? 2+1.5*hash(s+5) : .5+.8*hash(s+5);
              const wTop = .3+.24*hash(s+6), dx = (hash(s+7)-.5)*.3;
              panel(u+dx, y-.84-run*.28, .03, wTop, run*.56, .042, hot?0x201a15:0x2c231b);
              panel(u+dx+(hash(s+8)-.5)*.16, y-.84-run*.78, .03, wTop*.7, run*.44, .04, 0x1d1712);
            }
          }
        }
      }
      if (burning) {
        plume(x,h-.35,z,1.6);
        for (let i=0;i<7;i++) {
          const s = (x*31 ^ z*17 ^ i*101)|0;
          embers.push({ x: x+(hash(s)-.5)*w*1.1, y: h+.05+hash(s+1)*.6, z: z+(hash(s+2)-.5)*d*1.1,
            rise: 2.5+3.5*hash(s+3), L: 4+3*hash(s+4), phase: hash(s+5)*7, sway: hash(s+6)*6.28,
            size: .12+.14*hash(s+7) });
        }
      }
    }
    for (const [x, z, w, h, d, burning] of TENS) tenement(x, z, w, h, d, burning);
  });
  // Every boarded window in town rides one instanced batch with the shared
  // plywood finish material — one plank per opening and no collider anywhere,
  // so spawns, doorways and graph lanes cannot feel it.
  if (boards.length) {
    k.trim(scene, add => { for (const b of boards) add(b.x, b.y, b.z, b.w, b.h, b.d, b.col, b.rot); }, k.mat(PLY));
  }
  // The glass that fell from those boarded openings: one glossy instanced batch
  // of dark slivers lying flat on the sand at each wall foot. Phong specular is
  // what makes them catch the sun where a facet tips into the light; no collider
  // anywhere in it, so nothing walks, shoots or paths around these.
  if (glassShards.length) {
    k.trim(scene, add => { for (const g of glassShards) add(g.x, g.y, g.z, g.w, g.h, g.d, g.col, g.rot); },
      new THREE.MeshPhongMaterial({ color: 0xffffff, shininess: 95, specular: new THREE.Color(0x92a6b8) }));
  }
  // ---- Life on the roofs. Above the parapets the tenements stood empty, but a
  // town that hauled water up and hung washing out would not leave its tops bare:
  // slat tanks on skids with steel hoops, satellite dishes lifted on masts, tarps
  // pinned flat under patch squares, and laundry racks with cloth still clipped to
  // the bar. The burning roofs keep their fire instead — no prop rides a plume.
  // Everything boxy rides one trim batch; tanks and hoops share one InstancedMesh
  // and all dishes a second. No collider of any kind rises off the roofline, so
  // doorways, spawns and graph lanes never feel it and the minimap stays clean.
  {
    const woodT = [0x8a6a48, 0x7c5f42, 0x937455];
    // Tarp tones sit clearly apart from the plaster they lie on: pale dusted
    // canvas, a faded blue tarp and olive drab, so each reads as fabric.
    const tarpT = [0xcfc6b2, 0x7f8d94, 0x8a8a66];
    const clothC = [0x7d8a92, 0xbfae91, 0x6a6e52, 0xcfc8b8, 0x9a5442];
    const tint = (c, f) => new THREE.Color(c).multiplyScalar(f).getHex();
    const bits = [], cyls = [], dishes = [];
    for (let i = 0; i < TENS.length; i++) {
      const [x, z, w, h, d, burning] = TENS[i];
      if (burning) continue; // the fire owns this roof
      const top = h + .12;   // parapet cap top
      const rnd = n => sh(i * 71.3 + n * 13.7);
      // Footprint guard in metres: a new prop may not land squarely on an earlier
      // one, but standing shoulder to shoulder at the parapet is fine clutter.
      const spots = [];
      const free = (px, pz, r) => {
        for (const [sx, sz, sr] of spots) if (Math.hypot(px - sx, pz - sz) < r + sr + .12) return false;
        spots.push([px, pz, r]); return true;
      };
      // Water tank: slat drum on two skids, hoops at the quarter points.
      if (rnd(1) < .62) {
        const r = .6 + .4 * rnd(2), len = 1.3 + .9 * rnd(3);
        const tx = x + (.24 + .06 * rnd(4)) * w, tz = z + (rnd(5) < .5 ? -.18 : .18) * d;
        if (free(tx, tz, r + .3)) {
          const skid = woodT[rnd(6) * 3 | 0];
          for (const s of [-1, 1]) bits.push({ x: tx, y: top + .09, z: tz + s * r * .62, w: r * 1.8, h: .18, d: .26, col: skid });
          cyls.push({ x: tx, y: top + .18 + len / 2, z: tz, r, len, col: woodT[rnd(7) * 3 | 0] });
          for (const f of [.28, .74]) cyls.push({ x: tx, y: top + .18 + len * f, z: tz, r: r + .05, len: .1, col: 0x4d4d46 });
        }
      }
      // Satellite dish on a mast near the parapet, tilted up at the sky.
      if (rnd(8) < .5) {
        const dx = x + (.04 + .2 * rnd(9)) * w, dz = z + (rnd(10) < .5 ? -.34 : .34) * d;
        const r = .36 + .2 * rnd(11);
        if (free(dx, dz, r + .25)) {
          bits.push({ x: dx, y: top + .36, z: dz, w: .09, h: .72, d: .09, col: 0x443d34 });
          bits.push({ x: dx, y: top + .74, z: dz, w: .18, h: .1, d: .18, col: 0x3a352e });
          dishes.push({ x: dx, y: top + .9, z: dz, r, yaw: rnd(12) * Math.PI * 2, tilt: -1.0 - .5 * rnd(13) });
        }
      }
      // Tarp pinned flat over whatever the roof had to hide, with patch squares.
      // Three candidate corners so the sheet lands wherever the roof has room.
      if (rnd(14) < .8) {
        for (const [cu, cv] of [[.24, .30], [.06, -.32], [.32, .08], [.10, .40]]) {
          const u = cu * w + (-.02 + .3 * rnd(15)) * .1 * w, v = cv * d;
          const ex = Math.min(.9 + .7 * rnd(17), w / 2 + .04 - Math.abs(u)), ez = Math.min(.6 + .5 * rnd(18), d / 2 + .04 - Math.abs(v));
          if (ex <= .35 || ez <= .3 || !free(x + u, z + v, Math.max(ex, ez) * .5)) continue;
          const px = x + u, pz = z + v, yaw = (rnd(19) - .5) * .6;
          const base = tarpT[rnd(20) * 3 | 0];
          bits.push({ x: px, y: top + .035, z: pz, w: ex * 2, h: .04, d: ez * 2, col: base, rot: [0, yaw, 0] });
          for (let q = 0; q < 1 + (rnd(21) * 2 | 0); q++) {
            const pw = .3 + .4 * rnd(22 + q), ph = .25 + .3 * rnd(25 + q);
            bits.push({ x: px + (rnd(28 + q) - .5) * ex, y: top + .06, z: pz + (rnd(31 + q) - .5) * ez,
              w: pw, h: .04, d: ph, col: tint(base, rnd(34 + q) < .5 ? .82 : 1.18), rot: [0, yaw, 0] });
          }
          break;
        }
      }
      // Laundry rack along the parapet with faded cloth still on the bar.
      if (rnd(37) < .55) {
        for (const [cu, cv] of [[.28, .28], [.06, -.30], [.10, .40]]) {
          const rx = x + cu * w, rz = z + cv * d;
          if (!free(rx, rz, 1.3)) continue;
          const alongX = w >= d, L = 1.9, post = 0x6f5f3f;
          for (const s of [-1, 1]) bits.push(alongX
            ? { x: rx + s * L / 2, y: top + .75, z: rz, w: .08, h: 1.5, d: .08, col: post }
            : { x: rx, y: top + .75, z: rz + s * L / 2, w: .08, h: 1.5, d: .08, col: post });
          bits.push(alongX
            ? { x: rx, y: top + 1.47, z: rz, w: L, h: .06, d: .06, col: post }
            : { x: rx, y: top + 1.47, z: rz, w: .06, h: .06, d: L, col: post });
          const n = 2 + (rnd(43) * 3 | 0);
          for (let q = 0; q < n; q++) {
            const cl = .5 + .4 * rnd(44 + q), cw = .3 + .18 * rnd(47 + q);
            bits.push(alongX
              ? { x: rx + (q / (n - 1) - .5) * L * .8, y: top + 1.42 - cl / 2, z: rz, w: cw, h: cl, d: .03, col: clothC[(i * 7 + q * 3) % 5] }
              : { x: rx, y: top + 1.42 - cl / 2, z: rz + (q / (n - 1) - .5) * L * .8, w: .03, h: cl, d: cw, col: clothC[(i * 7 + q * 3) % 5] });
          }
        }
      }
    }
    k.trim(scene, add => { for (const b of bits) add(b.x, b.y, b.z, b.w, b.h, b.d, b.col, b.rot); });
    if (cyls.length) {
      const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 20), k.mat(0xffffff), cyls.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p3 = new THREE.Vector3(), s3 = new THREE.Vector3();
      cyls.forEach((c, i) => {
        mesh.setMatrixAt(i, m4.compose(p3.set(c.x, c.y, c.z), q.identity(), s3.set(c.r, c.len, c.r)));
        mesh.setColorAt(i, new THREE.Color(c.col));
      });
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
    }
    if (dishes.length) {
      const geo = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI * .24);
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xa9ada6, side: THREE.DoubleSide }), dishes.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p3 = new THREE.Vector3(), s3 = new THREE.Vector3();
      dishes.forEach((c, i) => {
        mesh.setMatrixAt(i, m4.compose(p3.set(c.x, c.y, c.z), q.setFromEuler(e.set(c.tilt, c.yaw, 0, 'YXZ')), s3.setScalar(c.r)));
      });
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
    }
  }
  // ---- Crash damage on the walls turned down the wreck corridor: the twin-rotor
  // came down a few dozen metres from these tenements and everything facing it —
  // blast, hull strike and spinning blade tips — scored the plaster. Each impact
  // site gets a spall cluster (chips flaked off to expose the darker lath-and-
  // mortar underlayer), a shallow crater dent pressed into the wall with chips
  // heaved around its rim, soot streaks running down from the hit and leaning
  // south-east with the same breeze that carries the wreck's smoke, and faint
  // grime mottling where the runs settle. The burning facades are already charred
  // through, so they take dent scars only — fresh soot there would be invisible.
  // One instanced batch of thin proud boxes: no collider anywhere near it, so no
  // doorway, spawn or graph lane ever feels a thing.
  {
    const dents = [];
    const mixc = (hex, f) => {
      const c = new THREE.Color(hex);
      const cl = v => Math.max(0, Math.min(255, Math.round(v * 255)));
      return cl(c.r * f) << 16 | cl(c.g * f) << 8 | cl(c.b * f);
    };
    // Same plaster tones tenement() picks, so every chip matches its own wall.
    const plasterOf = (x, z) => [0xae9981, 0xb9afa1, 0xa0896f, 0xad8971][Math.abs(x + z) % 4];
    // What shows through when plaster spalls: warm mid-browns of sun-bleached
    // lath and mortar. Clearly darker than the plaster above them, but not
    // near-black — at this lighting anything darker sinks into a hole rather
    // than reading as a different material under the skin.
    const MID = [0x8a7663, 0x7b6956, 0x97826a, 0x837058];
    const DARK = [0x66543f, 0x584838, 0x6f5c46, 0x5e4d3b];
    // put() drops one proud box on a wall face: 'x' faces run along z at a fixed
    // x plane (outward +x), 'z' faces run along x at a fixed z plane (outward +z).
    // `off` is how far the box stands off the wall and `thick` how much material
    // it has — sills, boards and frames all sit up to ~0.3m proud of the plaster,
    // so scorch marks ride at board height while chips stay near the surface.
    const put = (face, plane, u, y, wu, hy, off, thick, col, rot) => dents.push(face === 'x'
      ? { x: plane + off, y, z: u, w: thick, h: hy, d: wu, col, rot }
      : { x: u, y, z: plane + off, w: wu, h: hy, d: thick, col, rot });
    // A soot run: heavy-overlapping tapered segments from just under the hit to
    // the sand, so the column reads as one continuous streak; only the width
    // narrows and a gentle along-wall drift bends it toward the south-east breeze.
    const streak = (face, plane, u0, yTop, seed, scale, plaster) => {
      const span = yTop - .4;
      if (span < .5) return; // hit too low to leave a run worth drawing
      const n = Math.max(2, Math.round(span / .6));
      const w0 = (.24 + .1 * sh(seed)) * scale;
      for (let i = 0; i < n; i++) {
        // Soot doesn't coat evenly: now and then a band of plaster stays clean,
        // so the column stutters instead of reading as one painted bar. The wide
        // segment overlap hides any gap between the segments that do draw.
        if (i > 0 && i < n - 1 && sh(seed + i * 23) < .2) continue;
        const t = i / (n - 1); // 0 at the hit, 1 at the sand
        const y = span * (1 - t) + .16 * t;
        const w = (.22 + .09 * sh(seed)) * scale * (.75 + .5 * sh(seed + i * 11)) * (1 - .6 * t);
        // The run leans with the same south-east breeze that hangs over the wreck:
        // a third of its length in drift, so the column visibly bends as it falls.
        const u = u0 + (sh(seed + i * 7) - .5) * .08 + .3 * t * span;
        const col = [0x6e5d4b, 0x5f503f, 0x514335, 0x453a2e][(sh(seed + i * 13) * 4) | 0];
        // A sliver of in-plane tilt per segment so the column's edges waver like
        // real staining instead of tracing two dead-straight beam lines.
        const jit = (sh(seed + i * 29) - .5) * .22;
        // Nearly flush: where a sill or board crosses the run it occludes a few
        // segments, and that broken column reads far better than a beam hovering.
        put(face, plane, u, y, w, span / n * 2.6, .05 + (sh(seed + i * 3) - .5) * .015, .04, col,
          face === 'x' ? [jit, 0, 0] : [0, 0, jit]);
      }
      // Grime wash where the run settles into the wall foot.
      put(face, plane, u0 + .3, .3, w0 * 3.2, .6, .03, .014, mixc(plaster, .6));
    };
    // One impact: dent core + rim chips + spall satellites + soot. `burnt` swaps
    // the palette for a charred facade and skips the fresh soot entirely.
    const impact = (face, plane, u, y, seed, scale, burnt, plaster) => {
      const rc = .32 * scale;
      // The dent: a shallow mid-tone centre with an offset lobe and one deeper
      // accent, ringed by chips heaved up around the rim so the hit reads as
      // spalled plaster rather than a hole punched through. Chips sit just clear
      // of the wall so sills and boards nearby never swallow them.
      put(face, plane, u, y, rc * 1.8, rc * 1.5, .06, .035, burnt ? 0x241d17 : MID[seed % 4]);
      put(face, plane, u + (sh(seed + 2) - .5) * rc, y - rc * .35, rc * 1.2, rc * .95, .05, .03,
        burnt ? 0x1c1613 : MID[(seed + 1) % 4]);
      put(face, plane, u + (sh(seed + 3) - .5) * rc * .7, y + (sh(seed + 4) - .5) * rc * .5,
        rc * .8, rc * .6, .08, .04, burnt ? 0x17120e : DARK[(seed + 2) % 4]);
      const m = 4 + (sh(seed + 1) * 3 | 0);
      for (let i = 0; i < m; i++) {
        const a = i / m * Math.PI * 2 + sh(seed + 30 + i) * .8;
        const r = rc * (1.2 + .5 * sh(seed + 40 + i));
        const chip = .12 + .2 * sh(seed + 50 + i);
        // Mostly plaster flakes in both tone directions; only the occasional
        // darker chip lets the underlayer show through.
        const col = burnt ? mixc(0x514338, 1.15 + .45 * sh(seed + 60 + i))
          : sh(seed + 60 + i) < .62 ? mixc(plaster, .82 + .42 * sh(seed + 70 + i)) : MID[(seed + i) % 4];
        put(face, plane, u + Math.cos(a) * r, Math.max(.3, y + Math.sin(a) * r * .8), chip * 1.5, chip,
          .08 + .06 * sh(seed + 80 + i), .04, col,
          face === 'x' ? [sh(seed + 90 + i) * .3 - .15, 0, 0] : [0, 0, sh(seed + 90 + i) * .3 - .15]);
      }
      // One or two lifted flakes at the lower rim — plaster peeling outward and
      // hanging for a moment before it falls. They stand off the wall noticeably.
      const fl = 1 + (sh(seed + 5) * 2 | 0);
      for (let i = 0; i < fl; i++) {
        put(face, plane, u + (sh(seed + 6 + i) - .5) * rc * 2.4, y - rc * (1.1 + .5 * sh(seed + 7 + i)),
          .22 + .16 * sh(seed + 8 + i), .09 + .06 * sh(seed + 9 + i), .08, .03,
          burnt ? mixc(0x514338, 1.3) : mixc(plaster, .92 + .16 * sh(seed + 10 + i)),
          face === 'x' ? [(sh(seed + 11 + i) - .5) * .9, 0, 0] : [0, 0, (sh(seed + 11 + i) - .5) * .9]);
      }
      // Spall satellites nearby: underlayer patches with a plaster flap still
      // hanging off one edge — the wall losing skin in waves around the main hit.
      // The scatter stays within about a metre of the hit; blasts spall local,
      // and anything wider reads as confetti pasted across the facade.
      const sp = 1 + Math.round(scale * .8);
      for (let i = 0; i < sp; i++) {
        const pu = u + (sh(seed + 100 + i) - .5) * 2.4 * scale;
        const py = Math.max(.6, y + (sh(seed + 110 + i) - .5) * 1.6 * scale);
        const pw = .28 + .3 * sh(seed + 120 + i), ph = .24 + .26 * sh(seed + 130 + i);
        put(face, plane, pu, py, pw, ph, .05, .03, burnt ? 0x2a221b : MID[(seed + 2 + i) % 4]);
        if (sh(seed + 140 + i) < .6)
          put(face, plane, pu + (sh(seed + 150 + i) - .5) * pw * .6, py + ph * .4, pw * .75, ph * .35, .08, .04,
            burnt ? mixc(0x514338, 1.25) : mixc(plaster, .95 + .15 * sh(seed + 160 + i)),
            face === 'x' ? [.12, 0, (sh(seed + 170 + i) - .5) * .5] : [(sh(seed + 170 + i) - .5) * .5, 0, .12]);
      }
      if (!burnt) {
        const runs = scale >= 1 ? 2 : 1;
        for (let i = 0; i < runs; i++)
          streak(face, plane, u + (i - (runs - 1) / 2) * (.4 + .2 * sh(seed + 200 + i)) * scale,
            y - rc * 1.9, seed + 300 + i * 17, scale, plaster);
        // Faint weathering: small overlapping tone-shifted chips so the blast
        // mottled the plaster around each hit without pasting on rectangles.
        for (let i = 0; i < 3; i++)
          put(face, plane, u + (sh(seed + 400 + i) - .5) * 2.6 * scale, Math.max(.7, y + (sh(seed + 410 + i) - .5) * 1.4),
            .4 + .4 * sh(seed + 420 + i), .3 + .3 * sh(seed + 430 + i), .02, .01,
            mixc(plaster, .93 + .12 * sh(seed + 440 + i)));
      }
    };
    // Site table: [face, plane coordinate, position along the wall, height, seed,
    // scale, burnt?]. Buildings and faces chosen by hand so every cluster sits on
    // plaster looking down the corridor at the wreck — #1 south face plus the
    // north end of its east face, #11 east face with one wrap round the corner,
    // and #10 (already burning) dent scars only. Chip heights dodge the window
    // bands; soot runs ride over sills and boards on their way to the sand, like
    // real blast staining running across a boarded opening.
    const P1 = plasterOf(-22, -40), P11 = plasterOf(-42, -32);
    impact('z', -37, -16.6, 2.4, 11, 1.25, false, P1);   // #1 south face, crash-side corner
    impact('z', -37, -19.4, 5.7, 23, .8, false, P1);     // #1 south face, between windows
    impact('z', -37, -15.4, 1.9, 37, .7, false, P1);     // #1 south face, low east end
    impact('x', -15, -41.8, 3.6, 51, .95, false, P1);    // #1 east face, north corner wrap
    impact('x', -15, -38.2, 5.7, 67, .6, false, P1);     // #1 east face, small high hit
    impact('x', -36, -29.2, 4.9, 79, 1.15, false, P11);  // #11 east face, main hit
    impact('x', -36, -32.0, 7.6, 83, .8, false, P11);    // #11 east face, high streaking run
    impact('x', -36, -30.4, 2.2, 97, .7, false, P11);    // #11 east face, low chip cluster
    impact('z', -28, -37.6, 2.3, 103, .75, false, P11);  // #11 south corner wrap
    impact('x', -35, -7.6, 6.1, 113, .9, true, 0);       // #10 (burning) dent only
    impact('x', -35, -12.6, 3.3, 127, .8, true, 0);      // #10 dent at the base band
    impact('x', -35, -4.4, 2.6, 139, .6, true, 0);       // #10 small dent
    k.trim(scene, add => { for (const d of dents) add(d.x, d.y, d.z, d.w, d.h, d.d, d.col, d.rot); });
  }
  // The lit panels and rising embers get their own instanced batches so that
  // updateSmoke can breathe colour into them each frame. They are not trim, cast
  // no shadows and never join the collider list or the nav graph.
  let glowMesh = null, emberMesh = null;
  if (glows.length) {
    glowMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), k.mat(0xffffff), glows.length);
    const m = new THREE.Matrix4();
    for (let i = 0; i < glows.length; i++) {
      const g = glows[i];
      m.makeScale(g.sx, g.sy, g.sz).setPosition(g.x, g.y, g.z);
      glowMesh.setMatrixAt(i, m);
      glowMesh.setColorAt(i, new THREE.Color(0xd35c23));
    }
    glowMesh.frustumCulled = false;
    scene.add(glowMesh);
  }
  if (embers.length) {
    emberMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), k.mat(0xffffff), embers.length);
    for (let i = 0; i < embers.length; i++) emberMesh.setColorAt(i, new THREE.Color(0xffa63c));
    emberMesh.frustumCulled = false;
    scene.add(emberMesh);
  }

  // ---- clotheslines: twine strung wall-to-wall across every alley notch in the
  // tenement ring and down the gaps of both side rows, sheets still pinned to
  // them. The residents left mid-departure; from inside town the lines read
  // against the sky notches over the 3.1 m boundary. Ropes and pegs ride one
  // merged vertex-colored mesh and the cloth an instanced batch updateSmoke
  // swings, so the whole scatter costs two draw calls and zero colliders: every
  // anchor sits proud of a wall face in open air, the lowest pin stays above
  // head height after sag, and no graph lane passes under any span.
  {
    // [anchor on the first wall face, anchor on the second, cloth count]; each
    // anchor sits just clear of a window band so the rope reads as tied between
    // storeys rather than across glass.
    const LINES = [
      [[-14.9, 5.9, -40.0], [-4.1, 5.5, -41.2], 4],   // north notch A-B
      [[8.1, 5.6, -41.0], [13.9, 6.0, -44.6], 2],     // north notch B-C
      [[30.1, 6.0, -44.5], [36.9, 5.6, -42.0], 3],    // north notch C-D
      [[55.9, 6.5, -20.5], [57.9, 6.3, -6.5], 4],     // east column gap E-F
      [[57.9, 6.1, 6.0], [56.9, 5.5, 13.5], 2],       // east column gap F-G
      [[-57.9, 6.9, 10.5], [-57.9, 6.8, 20.5], 3],    // west column gap L-M
      [[-40.0, 6.1, -17.1], [-41.0, 4.9, -27.9], 4],  // interior alley J-K
      [[26.1, 6.5, 29.5], [32.9, 6.1, 31.0], 2],      // south notch I-H
    ];
    let seed = 815;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const up = new THREE.Vector3(0, 1, 0);
    const parts = [];
    const col = new THREE.Color();
    for (const [A, B, n] of LINES) {
      const d = new THREE.Vector3(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
      const span = d.length();
      d.normalize();
      const sag = Math.min(.5, .045 * span) + rnd() * .06;
      // Point on the parabola: endpoints exact, midspan pulled down by 4*sag.
      const P = t => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t - sag * 4 * t * (1 - t), A[2] + (B[2] - A[2]) * t];
      // Parabolic twine with the same ring construction as utility conductors.
      const N = 18, RAD = 4, ROPE = .024;
      const pos = [], idx = [];
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const a = P(Math.max(0, i - 1) / N), b = P(Math.min(N, i + 1) / N);
        const dy = b[1] - a[1], dz = b[2] - a[2], tl = Math.hypot(dy, dz) || 1;
        const by = -dz / tl, bz = dy / tl;
        for (let j = 0; j < RAD; j++) {
          const th = Math.PI * 2 * j / RAD;
          pos.push(A[0] + (B[0] - A[0]) * t + ROPE * Math.cos(th),
            A[1] + (B[1] - A[1]) * t - sag * 4 * t * (1 - t) + ROPE * Math.sin(th) * by,
            A[2] + (B[2] - A[2]) * t + ROPE * Math.sin(th) * bz);
        }
      }
      for (let i = 0; i < N; i++) for (let j = 0; j < RAD; j++) {
        const r0 = i * RAD + j, r1 = i * RAD + (j + 1) % RAD;
        idx.push(r0, r0 + RAD, r1 + RAD, r0, r1 + RAD, r1);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      parts.push({ g: geo, c: 0x635542 });
      // Sheets pinned along the line, hanging straight down from their pin.
      for (let i = 0; i < n; i++) {
        const t = Math.min(.9, Math.max(.1, (i + .5) / n + (rnd() - .5) * .14));
        const [x, y, z] = P(t);
        cloths.push({ x, y: y - .02, z, ph: rnd() * 6.28, psi: .04 + rnd() * .05, d,
          rest: new THREE.Matrix4().makeBasis(d, up, new THREE.Vector3().crossVectors(d, up).normalize())
            .multiply(new THREE.Matrix4().makeScale(.65 + rnd() * .6, 1.0 + rnd() * .7, 1)) });
        parts.push({ g: new THREE.BoxGeometry(.055, .12, .04)
          .applyMatrix4(new THREE.Matrix4().makeRotationY(Math.atan2(-d.z, d.x)).setPosition(x, y + .03, z)), c: 0x4a3826 });
      }
    }
    // Merge the tubes and pegs into one mesh carrying vertex colors.
    const mp = [], mn = [], mc = [], mi = [];
    let vc = 0;
    for (const { g, c } of parts) {
      col.setHex(c);
      const pa = g.attributes.position.array, na = g.attributes.normal.array, ga = g.index.array;
      for (let i = 0; i < pa.length; i += 3) {
        mp.push(pa[i], pa[i + 1], pa[i + 2]); mn.push(na[i], na[i + 1], na[i + 2]);
        mc.push(col.r, col.g, col.b);
      }
      for (let i = 0; i < ga.length; i++) mi.push(ga[i] + vc);
      vc += pa.length / 3;
    }
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(mp, 3));
    lineGeo.setAttribute('normal', new THREE.Float32BufferAttribute(mn, 3));
    lineGeo.setAttribute('color', new THREE.Float32BufferAttribute(mc, 3));
    lineGeo.setIndex(mi);
    const lineMesh = new THREE.Mesh(lineGeo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    lineMesh.name = 'laundry-lines';
    // Ropes are too thin to shadow anything real; casting them drops hairline
    // bands on the cloth underneath every pin.
    lineMesh.castShadow = false;
    scene.add(lineMesh);
    // Cloth shading built from plain arrays so headless map checks can build it
    // too: fold streaks down the grain, creases across it, a sun-bleached top
    // and a wind-torn hem cut out by alpha test.
    const TW = 48, TH = 64, texPx = new Uint8Array(TW * TH * 4);
    for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) {
      const u = x / (TW - 1), v = y / (TH - 1);
      let s = .8 + .09 * Math.sin(u * Math.PI * 5 + .7) + .05 * Math.sin(u * 11 + 2.1) + .04 * Math.sin(v * 26 + u * 3);
      if (y % 9 === 4) s *= .9;
      if (v < .1) s *= 1.1;
      const hem = .84 + .13 * sh(x * 7 + 3);
      if (v > hem - .16) s *= .82;
      // Clamp: the bleach boost can push s past 1.0 and raw bytes would wrap
      // mod 256 into near-black blue texels along the top edge of every sheet.
      const lum = Math.min(255, s * 250 | 0), bleached = Math.min(255, s * 244 | 0);
      texPx.set([lum, lum, bleached, v > hem ? 0 : 255], (y * TW + x) * 4);
    }
    const clothTex = new THREE.DataTexture(texPx, TW, TH, THREE.RGBAFormat);
    // flipY brings texel row 0 (v=1, the rope end of the quad) to the top of
    // each sheet, so the torn hem cuts out along the bottom edge.
    clothTex.flipY = true;
    clothTex.magFilter = THREE.LinearFilter;
    clothTex.needsUpdate = true;
    const FABRIC = [0xb9b3a4, 0x9aa8b2, 0xb08a5a, 0x7d8a6a, 0xc2b7a0, 0x9c5a44];
    clothMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).translate(0, -.5, 0),
      new THREE.MeshLambertMaterial({ map: clothTex, side: THREE.DoubleSide, alphaTest: .4 }), cloths.length);
    for (let i = 0; i < cloths.length; i++) {
      const c = cloths[i];
      clothMesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(c.x, c.y, c.z).multiply(c.rest));
      clothMesh.setColorAt(i, new THREE.Color(FABRIC[i % FABRIC.length]).multiplyScalar(.9 + .25 * sh(i * 13 + 5)));
    }
    // Instances stretch far past the unit quad's bounds and this build culls an
    // InstancedMesh by its base geometry alone, so keep it on screen always.
    clothMesh.frustumCulled = false;
    clothMesh.receiveShadow = true;
    scene.add(clothMesh);
  }

  // ---- the wreck: forward fuselage pointing north, tail torn away behind it
  const wreck = (u, v, dir) => {
    const g = new THREE.Group();
    g.position.set(p.x(u), 0, p.z(v)); g.rotation.y = dir;
    scene.add(g);
    return g;
  };
  // One rotor blade as a lofted airfoil instead of a plain slab: the section
  // washes out in pitch from root to tip, the chord tapers, and the last
  // stretch rounds off rather than ending in a square cut. bend folds the
  // outer span down so a broken blade can lie on the sand. Origin sits at the
  // root with +x running out toward the tip; the result is a geometry ready
  // to be rotated around the mast and merged with its siblings.
  const rotorBlade = (len, rootC, tipC, thick, { twist = .07, bend = 0 } = {}) => {
    const R = 13, M = 10, hp = Math.PI / 2;
    const pos = [], idx = [];
    // Centerline and its slope: straight until the fold takes hold past
    // mid-span, then curving down harder as it goes.
    const at = t => {
      const s = Math.max(0, (t - .34) / .66);
      return [t * len, -bend * Math.pow(s, 1.7),
        bend ? -Math.atan(bend * 1.7 * Math.pow(s, .7) / (.66 * len)) : 0];
    };
    for (let i = 0; i < R; i++) {
      const t = i / (R - 1), [cx, cy, ca] = at(t);
      const u = Math.min(1, Math.max(0, (t - .86) / .14));
      const sc = Math.cos(u * hp); // rounded-off tip only in the last stretch
      const hc = (rootC + (tipC - rootC) * t) / 2 * sc;
      const ht = thick / 2 * (1 - .25 * t) * sc;
      const th = twist * (1 - t) - .03 * t, ct = Math.cos(th), st = Math.sin(th);
      for (let j = 0; j < M; j++) {
        const ph = hp * 2 * j / M, sy = Math.sin(ph), cz = Math.cos(ph);
        // Flat-ish faces with rounded leading and trailing edges, spun by the
        // pitch washout about the span, then laid onto the folded centerline.
        const yl = sy * ht * (.5 + .5 * Math.abs(sy)), zl = cz * hc;
        const y = (yl * ct - zl * st), z = (yl * st + zl * ct);
        pos.push(cx - y * Math.sin(ca), cy + y * Math.cos(ca), z);
      }
    }
    // Stitch the rings with both triangles of each cell wound outward along
    // the root-to-tip diagonal, then cap both ends so nothing shows an open cut.
    for (let i = 0; i < R - 1; i++)
      for (let j = 0; j < M; j++) {
        const a = i * M + j, b = i * M + (j + 1) % M;
        idx.push(a, b + M, b, a, a + M, b + M);
      }
    const capRoot = pos.length / 3;
    pos.push(...at(0).slice(0, 2), 0);
    for (let j = 0; j < M; j++) idx.push(capRoot, (j + 1) % M, j);
    const capTip = pos.length / 3;
    pos.push(...at(1).slice(0, 2), 0);
    const last = (R - 1) * M;
    for (let j = 0; j < M; j++) idx.push(capTip, last + (j + 1) % M, last + j);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };
  // Weld the blades of one hub into a single mesh so three of them cost one
  // draw call instead of three.
  const weldBlades = (geos, color) => {
    const p = [], n = [], I = [];
    for (const g of geos) {
      const off = p.length / 3;
      p.push(...g.attributes.position.array);
      n.push(...g.attributes.normal.array);
      for (const i of g.index.array) I.push(i + off);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    geo.setIndex(I);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, k.mat(color));
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };
  // ---- airframe paint. The hulls are bevelled boxes of flat colour; a real
  // transport helicopter carries unit flash, stencils and riveted seams, so
  // each flank gets one canvas stencil laid as a cut-out quad across the flat
  // middle band — pale squadron stripe with a faded star roundel, serial and
  // door stencils, chipped through by the shared surface grain the same way
  // cargo lettering weathers. Panel seams and belly rivets ride the trim
  // batches beside them; neither adds a collider or a shadow.
  const hullMark = (group, w, h, cy, zOff, side, draw) => {
    if (typeof document === 'undefined') return; // headless map checks have no canvas
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = Math.round(1024 * h / w);
    const ctx = canvas.getContext('2d');
    draw(ctx, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const grain = surfaceGrain.image.data;
    for (let i = 0; i < img.data.length; i += 4) {
      if (grain[i % grain.length] < 214) img.data[i + 3] = 0;
    }
    ctx.putImageData(img, 0, 0);
    const map = new THREE.CanvasTexture(canvas);
    map.anisotropy = 4;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshLambertMaterial({ map, alphaTest: .35 }));
    face.position.set(0, cy, side * zOff);
    face.rotation.y = side > 0 ? 0 : Math.PI;
    group.add(face);
  };
  const PALE = '#b5ae96', INK = '#31362a';
  // Five-point star inside a worn ring: the squadron mark, sun-bleached.
  const roundel = (ctx, x, y, r) => {
    ctx.strokeStyle = PALE;
    ctx.lineWidth = r * .22;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = PALE;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * .38 : r * .82;
      if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath(); ctx.fill();
  };
  // Faded squadron flash running the flank: pale band with dark pinstripes
  // and a sand-coloured unit block toward the tail end of the stripe.
  const stripe = (ctx, w, h, from, to) => {
    const top = h * .42, band = h * .3;
    ctx.fillStyle = '#3d4236';
    ctx.fillRect(from, top - h * .05, to - from, h * .04);
    ctx.fillRect(from, top + band + h * .01, to - from, h * .04);
    ctx.fillStyle = PALE;
    ctx.fillRect(from, top, to - from, band);
    ctx.fillStyle = '#a59061';
    ctx.fillRect(to - w * .12, top + h * .03, w * .11, band - h * .06);
  };
  const paintNose = (ctx, w, h) => {
    stripe(ctx, w, h, w * .02, w * .97);
    roundel(ctx, w * .16, h * .57, h * .34);
    ctx.fillStyle = PALE;
    ctx.font = 'bold 24px monospace';
    ctx.fillText('NO STEP', w * .03, h * .2);
    ctx.fillText('RESCUE', w * .36, h * .2);
    ctx.fillStyle = INK;
    ctx.font = 'bold 46px monospace';
    ctx.fillText('TFXU 470219', w * .52, h * .86);
  };
  const paintTail = (ctx, w, h) => {
    // The tear shears this section's paint away at the forward end: a ragged
    // notch out of the stripe before the grain pass gets it.
    stripe(ctx, w, h, 0, w * .97);
    ctx.globalCompositeOperation = 'destination-out';
    let seed = 61;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let y = 0; y <= h; y += h / 9) ctx.lineTo(w * (.05 + rnd() * .09), y);
    ctx.lineTo(0, h);
    ctx.closePath(); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    roundel(ctx, w * .17, h * .57, h * .26);
    ctx.fillStyle = PALE;
    ctx.font = 'bold 30px monospace';
    ctx.fillText('RESCUE', w * .34, h * .2);
    ctx.fillStyle = INK;
    ctx.font = 'bold 68px monospace';
    ctx.fillText('TFXU 470219', w * .3, h * .87);
  };
  {
    const HLEN = 7.7, g = wreck(389.4, 201.5, -1.349);
    const add = (w, h, d, x, y, z, color) => {
      const m = new THREE.Mesh(Graphics.bevel(w, h, d, .31), k.mat(color));
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      g.add(m); return m;
    };
    add(7.6, 2.42, 2.8, .2, 1.27, 0, OLIVE);
    // Cockpit tub: a short solid lower band; the canopy cage above it is built
    // from sharp trim so nothing floats around the bevelled rounding below.
    add(1.67, .95, 2.32, -3.68, .56, 0, OLIVE2);
    add(4.6,.68,1.6,.4,2.45,0,0x4a523c);
    add(1.5,1.3,1.3,3.32,2.5,0,OLIVE2);
    add(.9,.65,.9,-2.6,2.62,0,0x3a4034);
    const tube = (r,len,x,y,z,color) => {
      const part = new THREE.Mesh(new THREE.CylinderGeometry(r,r,len,24), k.mat(color));
      part.position.set(x,y,z);
      part.receiveShadow = true;
      g.add(part);
      return part;
    };
    for (const side of [-1,1]) {
      for (const x of [-2.56,-1.84,.17,.97,1.77,2.57]) {
        tube(.246,.072,x,1.54,1.39*side,0x252921).rotation.x = Math.PI/2;
        tube(.191,.074,x,1.54,1.405*side,0x172229).rotation.x = Math.PI/2;
      }
      add(1.08,1.57,.07,-.91,1.15,side*1.4,0x313832);
      add(.86,1.43,.07,-.91,1.15,side*1.41,0x15191c);
      add(2.83,.64,.51,1.46,.48,side*1.29,OLIVE2);
      tube(.33,1.6,2.83,2.36,.825*side,0x494c40).rotation.z = Math.PI/2;
      tube(.256,.13,2,2.36,.825*side,0x191e1e).rotation.z = Math.PI/2;
      for (const x of [-2.64,2.75]) {
        tube(.32,.245,x,.31,side*1.226,0x171b1a).rotation.x = Math.PI/2;
        tube(.147,.251,x,.31,side*1.23,0x525649).rotation.x = Math.PI/2;
      }
    }
    k.trim(g, panel => {
      for (const side of [-1,1]) {
        panel(1.46,.96,side*1.405,3.45,.046,.028,0x363c2d);
        panel(-.91,1.96,side*1.405,1.52,.066,.05,0x282e23);
        for (let i=0; i<25; i++) panel(-3+i*.263,1.07,side*1.413,.031,.031,.03,0x2c3327);
        for (let i=0; i<7; i++) panel(3.12+i*.073,1.53,side*1.4,.044,.25,.03,0x242b21);
        // Frame stations down the flank and a rivet seam hugging the belly
        // curve below the paint band; both stay proud of the decal plane.
        for (const x of [-2.85,-1.75,-.65,.45,1.55,2.65]) panel(x,1.27,side*1.432,.034,.84,.022,0x2c3327);
        for (let i=0; i<12; i++) panel(-2.9+i*.53,.3,side*1.19,.032,.032,.042,0x2c3327);
      }
      // Cockpit cage: corner posts and rails carry the glazing above a solid
      // lower fuselage band, so the interior reads through clear panes from
      // every side while staying inside the old block footprint.
      const FABRIC = 0x83936e, FRAME = 0x252921;
      panel(-3.72,1.08,0,1.60,.07,2.30,0x3a4038);           // cabin floor
      for (const px of [-4.44,-3.02]) for (const side of [-1,1])
        panel(px,1.53,side*1.10,.09,1.06,.09,FRAME);        // corner posts
      for (const side of [-1,1]) {
        panel(-3.72,1.30,side*1.14,1.50,.24,.07,OLIVE2);    // opaque sill band under the glass
        panel(-3.72,2.06,side*1.11,1.50,.05,.06,FRAME);     // torn-roof rim rail
        panel(-3.90,1.17,side*.55,.62,.12,.48,FABRIC);      // seat cushion
        panel(-3.60,1.50,side*.55,.07,.62,.44,FABRIC,[0,0,.18]); // reclined back
        panel(-3.55,1.92,side*.55,.06,.10,.30,FABRIC);      // headrest bar
        for (const pz of [.41,.69]) panel(-4.10,1.15,side*pz,.10,.07,.11,0x333931); // rudder pedals
      }
      panel(-4.47,1.19,0,.08,.62,2.30,OLIVE2);              // solid nose skin below the windscreen
      panel(-3.00,1.45,0,.07,.90,2.24,0x2e342c);            // bulkhead at the hull face
      panel(-4.42,1.50,0,.08,.09,2.30,FRAME);               // windscreen sill
      for (const side of [-1,1]) panel(-4.40,1.80,side*1.10,.05,.60,.05,FRAME,[0,0,-.22]); // mullions
      panel(-4.30,2.09,0,.06,.05,2.30,FRAME,[0,0,-.22]);    // windscreen top rail
      panel(-3.02,2.06,0,.09,.05,2.28,FRAME);               // rear rim rail
      // Instrument panel leaning back off the floor; gauges protrude both ways
      // so they read as a cluster through the glazing from any side.
      panel(-3.94,1.45,0,.06,.60,1.86,0x49504a,[0,0,-.30]);
      panel(-3.86,1.72,0,.06,.06,1.90,0x2f352e,[0,0,-.30]); // glare shield
      for (const z of [-.66,-.36,-.06,.24,.54]) panel(-3.92,1.50,z,.12,.08,.08,0x232823,[0,0,-.30]);
      for (const z of [-.51,.39]) panel(-3.91,1.50,z,.12,.13,.16,0x79c096,[0,0,-.30]); // lit screens
      // Control column between the seats with its grip bar.
      panel(-4.02,1.30,0,.05,.40,.05,0x4a5148);
      panel(-4.02,1.52,0,.05,.05,.34,0x4a5148);
    });
    // Transparent glazing: raked windscreen plus side panes. Own material so
    // the opaque trim cache stays clean; glass must not cast shadows.
    const glazing = new THREE.MeshLambertMaterial({ color: 0xbfd4da, transparent: true, opacity: .22, depthWrite: false });
    {
      const ws = new THREE.Mesh(new THREE.BoxGeometry(.03,.60,2.28), glazing);
      ws.position.set(-4.40,1.80,0); ws.rotation.z = -.22; g.add(ws);
      for (const side of [-1,1]) {
        const pane = new THREE.Mesh(new THREE.BoxGeometry(1.44,.60,.02), glazing);
        pane.position.set(-3.72,1.74,side*1.155); g.add(pane);
      }
    }
    for (const side of [-1,1]) hullMark(g, 5.9, .84, 1.27, 1.425, side, paintNose);
    // The aft rotor is still attached to the torn-off tail.
    tube(.16,.52,-2.6,2.91,0,0x313832);
    tube(.375,.16,-2.6,3.1,0,0x272b2d);
    {
      const blades = [], frame = new THREE.Matrix4();
      for (const [ang, bend] of [[.5, 0], [2.6, 0], [4.7, 2.9]]) {
        const geo = rotorBlade(5, .5, .3, .062, { twist: .12, bend });
        // Root on the mast; each blade fans out around it at its own angle.
        frame.makeTranslation(-2.6, 2.98, 0).multiply(new THREE.Matrix4().makeRotationY(ang));
        geo.applyMatrix4(frame);
        blades.push(geo);
      }
      g.add(weldBlades(blades, 0x2e3230));
    }
    p.turned(p.x(389.4), p.z(201.5), HLEN + .5, 2.95, -1.349, 2.6);
    p.turned(p.x(389.8), p.z(203.5), 3.2, 3.6, -1.349, 1.1);
  }
  {
    const g = wreck(397.9, 245.5, -1.234), add = (w, h, d, x, y, z, color) => {
      const m = new THREE.Mesh(Graphics.bevel(w, h, d, .25), k.mat(color));
      m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; g.add(m); return m;
    };
    add(4.8, 2.1, 2.3, 0, 1.05, 0, OLIVE); add(2.6, 1.7, 1, .9, 2.7, 0, OLIVE2); add(.16, 1.8, 2, -2.42, 1, 0, 0x1d211c);
    {
      const blades = [], frame = new THREE.Matrix4();
      for (const a of [.4, 2.5, 4.6]) {
        const geo = rotorBlade(4.7, .42, .26, .058, { twist: .1 });
        // Root under the tail cap; each blade fans out around it at its own angle.
        frame.makeTranslation(.9, 3.46, 0).multiply(new THREE.Matrix4().makeRotationY(a));
        geo.applyMatrix4(frame);
        blades.push(geo);
      }
      // Two snapped-off sections of the same rotor lie in the sand by the tear,
      // their broken ends facing the sheared tail.
      for (const [x, z, yaw] of [[-3.8, 2.1, .9], [-4.6, -1.4, -.5]]) {
        const geo = rotorBlade(1.7, .4, .27, .058);
        frame.makeRotationY(yaw).setPosition(x, .09, z);
        geo.applyMatrix4(frame);
        blades.push(geo);
      }
      g.add(weldBlades(blades, 0x2e3230));
      // Shrapnel from the tear: thin bent strips, crumpled chunks and a couple
      // of long rails fanned over the sand around the broken tail. One trim
      // batch keeps the whole scatter at a single draw call.
      let seed = 11;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      k.trim(g, add => {
        for (let i = 0; i < 36; i++) {
          const r = 1.6 + rnd() * 5.4, a = rnd() * Math.PI * 2;
          let x = -2 + r * Math.cos(a), z = r * Math.sin(a);
          // Keep the strips out from under the hull they peeled off.
          if (Math.abs(z) < 1.5 && x > -2.8 && x < 3) z = (z < 0 ? -1 : 1) * (1.7 + rnd() * 1.6);
          const kind = rnd(), tint = [0x3c423a, 0x454a42, 0x584e3d, 0x2f3530][i % 4];
          if (kind < .5) add(x, .03 + rnd() * .02, z, .5 + rnd() * 1.9, .02 + rnd() * .03, .08 + rnd() * .3, tint);
          else if (kind < .8) { const c = .12 + rnd() * .2; add(x, c / 2, z, c, c, c * (.6 + rnd()), tint); }
          else add(x, .04, z, 1.6 + rnd(), .04, .1, tint);
          // Panel seams down the tail flanks and rivets on their belly curve,
          // riding the same batch as the shrapnel.
          for (const side of [-1,1]) {
            for (const x of [-1.4,-.5,.4]) add(x,1.05,side*1.172,.03,.9,.024,0x2c3327);
            for (let i=0; i<8; i++) add(-1.6+i*.46,.3,side*1.075,.03,.03,.04,0x2c3327);
          }
        }
      });
    }
    for (const side of [-1,1]) hullMark(g, 3.6, .9, 1.05, 1.175, side, paintTail);
    // An emergency strobe outlived its crew: a bent whip antenna staked into the
    // sheared tail carries a dark housing and an unlit red lens that updateSmoke
    // flashes, dark between. The cap alone sat too low — every sp spawn looks
    // through tenement rows at ground level — so the mast lifts the lens to about
    // 6 m, where several spawns in both clusters have clear sight lines. Emissive
    // only: no light source, no collider, and no trim per part beyond a base plate.
    k.trim(g, add => add(.95, 3.6, 0, .34, .2, .34, 0x2a2e27));
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(.042, .058, 2.35, 8), k.mat(0x31352d));
    mast.position.set(.95, 4.68, 0); mast.rotation.z = -.1; g.add(mast);
    beaconLens = new THREE.Mesh(new THREE.SphereGeometry(.08, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0x3d0f07 }));
    beaconLens.position.set(1.07, 6.02, 0);
    g.add(beaconLens);
    if (typeof document !== 'undefined') {
      const cv = document.createElement('canvas'); cv.width = cv.height = 64;
      const cx = cv.getContext('2d'), grad = cx.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,64,30,1)');
      grad.addColorStop(.34, 'rgba(255,48,20,1)');
      grad.addColorStop(.7, 'rgba(255,40,16,.4)');
      grad.addColorStop(1, 'rgba(255,36,14,0)');
      cx.fillStyle = grad; cx.fillRect(0, 0, 64, 64);
      // Solid core with a soft edge so the pulse paints red over stucco and smoke
      // instead of blending into salmon against warm walls. Double-sided because
      // a front-side card vanishes to an edge-on sliver from some halves of the
      // map, which is exactly how the far spawns first saw the beacon.
      beaconGlowMat = new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, opacity: 0,
        side: THREE.DoubleSide });
      // Two crossed cards so one face always shows the gradient; updateSmoke
      // stretches them with camera range so the pulse still reads from the far
      // spawn clusters without flaring up close.
      for (const yaw of [0, Math.PI / 2]) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8), beaconGlowMat);
        m.rotation.y = yaw; m.position.copy(beaconLens.position); g.add(m);
        beaconCards.push(m);
      }
    }
    p.turned(p.x(397.9), p.z(245.5), 4.8, 2.3, -1.234, 2.1); p.turned(p.x(398.7), p.z(248.5), 2.6, 1, -1.234, 1.5, 2);
  }
  // Pooled aviation fuel still burns where the tail sheared off: a low site at
  // ground level licks at the broken end instead of standing in a column, and
  // its scorch splashed outward in a ring that rides the soot batch below.
  const poolUV = [395.6, 239.8];
  plume(p.x(poolUV[0]), .3, p.z(poolUV[1]), 1);
  // Blend soot into the sand with the same grain as the airborne smoke.
  // A single batch follows the wreck, with narrower streaks between impacts.
  const burns = [[386,190,4.2,5,.2], [392,208,4.8,5.8,-.35], [391,224,3.4,4.7,.45],
    [398,245,4.4,5.3,.3], [404,258,2.8,3.9,-.15], [389,218,.7,5,.12], [397,230,.5,6,.26]];
  // The pooled fuel spattered scorch in a ring around its pool: same grain, same
  // batch, so the splash costs no extra draw call.
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2 + (hash(i * 31 + 7) - .5) * .6, r = 11 + hash(i * 17 + 3) * 9;
    burns.push([poolUV[0] + Math.cos(a) * r, poolUV[1] + Math.sin(a) * r,
      1.8 + hash(i * 13 + 5) * 1.2, 1.8 + hash(i * 29 + 11) * 1.2, a + Math.PI / 2]);
  }
  const soot = new THREE.InstancedMesh(new THREE.PlaneGeometry(),
    new THREE.MeshLambertMaterial({ map: smokeMap, color: 0x796b60, transparent: true, depthWrite: false }),
    burns.length);
  const patch = new THREE.Object3D();
  burns.forEach(([u, v, w, d, yaw], i) => {
    patch.position.set(p.x(u), .018, p.z(v));
    patch.rotation.set(-Math.PI / 2, yaw, 0, 'YXZ');
    patch.scale.set(w * 2, d * 2, 1);
    patch.updateMatrix();
    soot.setMatrixAt(i, patch.matrix);
  });
  soot.receiveShadow = true;
  // The patches stretch well past the mesh origin, and this three.js build
  // culls an InstancedMesh by its base geometry's bounding sphere alone — so
  // without this the whole batch pops out of existence whenever the view
  // leaves the map centre. glowMesh and emberMesh disable culling for the
  // same reason.
  soot.frustumCulled = false;
  scene.add(soot);
  // Road strips and the plaza, in world units: five floor() rects plus the tile
  // slab at .05. Grown a touch so quads straddling an edge still clear it.
  // Shared by every decal batch below that has to sit on whichever ground top
  // its segments cross, so nothing sinks into a surface.
  const grown = .25;
  const roads = [[326, 150, 348, 344], [472, 108, 497, 298], [497, 154, 608, 186],
    [214, 312, 600, 334], [579, 186, 608, 334]].map(([u1, v1, u2, v2]) =>
    [p.x(u1) - grown, p.z(v1) - grown, p.x(u2) + grown, p.z(v2) + grown]);
  const plaza = [-6.1, -7.07, 10.6, 4.1];
  const groundY = (x, z) => {
    if (x > plaza[0] && x < plaza[2] && z > plaza[1] && z < plaza[3]) return .06;
    for (const r of roads) if (x > r[0] && x < r[2] && z > r[1] && z < r[3]) return .03;
    return .026;
  };
  // ---- Rotor-wash scour under the forward hub. The nose section came down with
  // its rotor still turning and one blade whipped over onto the sand; the strike
  // dragged a radial pattern out from that impact — darker scuffed grooves
  // pointing away from the hit, thinning to nothing at the rim of the wash. One
  // instanced decal batch: no collider, so the graph never sees it.
  {
    // A local scatter instead of the shared hash(): that one wraps through 32-bit
    // ints, and at these input sizes the cube term overflows into a degenerate
    // pattern — most draws collapse to near-zero and the fan bunched into a blob.
    const sh = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    // Ground contact of the folded blade: rotorBlade(5,...) with bend 2.9 on the
    // hub at local (-2.6, 2.98), yawed 4.7 rad inside the nose wreck frame —
    // same matrix math as Blueprint.plot's out().
    const fold = 4.7;
    const tipX = 5 * Math.cos(fold) - 2.6, tipZ = -5 * Math.sin(fold);
    const yaw = -1.349, cw = Math.cos(yaw), sw = Math.sin(yaw);
    const cx = p.x(389.4) + tipX * cw + tipZ * sw;
    const cz = p.z(201.5) - tipX * sw + tipZ * cw;
    // One soft-edged streak shared by every groove: alpha tapers along the length
    // and across the width, so an instance reads as dragged sand rather than a
    // painted plank. Plain arrays only, so headless map checks can build it too.
    const SW = 64, SH = 32, streakPx = new Uint8Array(SW * SH * 4);
    for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
      const u = (x + .5) / SW, v = (y + .5) / SH;
      streakPx.set([255, 255, 255,
        255 * Math.pow(Math.sin(Math.PI * u), .5) * Math.pow(Math.sin(Math.PI * v), 1.2)],
        (y * SW + x) * 4);
    }
    const streakMap = new THREE.DataTexture(streakPx, SW, SH, THREE.RGBAFormat);
    streakMap.magFilter = streakMap.minFilter = THREE.LinearFilter;
    streakMap.needsUpdate = true;
    const scouredDark = new THREE.Color(0x453221), washed = new THREE.Color(0xc9ae84);
    const _scC = new THREE.Color();
    const NG = 176;
    const scourg = new THREE.InstancedMesh(new THREE.PlaneGeometry(),
      new THREE.MeshLambertMaterial({ map: streakMap, transparent: true, opacity: .8, depthWrite: false }),
      NG + 1);
    for (let i = 0; i < NG; i++) {
      const beta = i / NG * Math.PI * 2 + (sh(i * 97 + 5) - .5) * .9;   // jittered angles
      const r = 1 + 10.5 * Math.pow(sh(i * 31 + 11), 1.3);                // spread into open sand
      const len = Math.min(8, .7 + r * .55 * (.75 + .55 * sh(i * 13 + 3)));
      // Wide churn right at the bite, narrowing to a drag mark at the rim.
      const wide = (.6 + .5 * sh(i * 17 + 7)) * (1 - .45 * Math.min(1, r / 7))
        * (1 + .6 * Math.max(0, 1 - r / 3));
      const dx = Math.cos(beta), dz = Math.sin(beta), lat = (sh(i * 19 + 2) - .5) * .7;
      patch.position.set(cx + dx * (r + len / 2) - dz * lat, .02, cz + dz * (r + len / 2) + dx * lat);
      // Long axis points away from the impact, with a curl of jitter per groove.
      patch.rotation.set(-Math.PI / 2, -beta + (sh(i * 29 + 4) - .5) * .18, 0, 'YXZ');
      patch.scale.set(len, wide, 1);
      patch.updateMatrix();
      scourg.setMatrixAt(i, patch.matrix);
      scourg.setColorAt(i, _scC.copy(scouredDark).lerp(washed, Math.min(1, r / 11))
        .multiplyScalar(.9 + .2 * sh(i * 23 + 19)));
    }
    // The strike itself: churned, darkest sand right where the blade bit in.
    patch.position.set(cx + .3, .021, cz - .2);
    patch.rotation.set(-Math.PI / 2, sh(7) * Math.PI, 0, 'YXZ');
    patch.scale.set(3.2, 2.2, 1);
    patch.updateMatrix();
    scourg.setMatrixAt(NG, patch.matrix);
    scourg.setColorAt(NG, _scC.copy(scouredDark).multiplyScalar(.7));
    scourg.instanceMatrix.needsUpdate = true;
    scourg.instanceColor.needsUpdate = true;
    scourg.receiveShadow = true;
    scourg.frustumCulled = false;
    scourg.name = 'rotorScour';
    scene.add(scourg);
  }
  // ---- Tire tracks leaving town. The last convoys ran for the boundary three
  // ways: west out of the square across the open ground, south down the lane
  // between the arcade and warehouse B1, and east along the lane past the palm
  // court. What they left behind is two-track ruts pressed into the sand that
  // bleach away with distance as the wind takes them, plus the spin-out arcs
  // scrubbed near each mouth out of the square. Decals only — no collider, so
  // the graph never sees it. Each impression sits at its own height above
  // whatever ground it crosses (raw sand, a road strip or the plaza tile) so
  // nothing sinks into a surface top. Plain arrays and a DataTexture, so the
  // headless map checks can build this too.
  {
    const sh = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    // Rut polylines in world units: the west run, the lane south of the square,
    // the east lane. Each starts at the square's edge and fades out before it
    // reaches the boundary buildings.
    const RUTS = [
      [[-5, 1], [-12, 2], [-18, 2.6], [-24, 3], [-30, 5], [-37, 7.5], [-44, 9.5], [-49, 11]],
      [[3, -7], [3.5, -2], [4, 4], [4, 10], [4, 16], [3.5, 18.5]],
      [[9, -2], [15, 2], [22, 5], [29, 8], [36, 10], [43, 11], [49, 11.5]],
    ];
    // Spin-out arcs: center, radius, start angle and sweep (radians). One at the
    // mouth of each run — a wide scrub off the west corner, a turn onto the south
    // lane, and a handbrake arc in the open sand east of the square.
    const ARCS = [
      { cx: -16, cz: 1, r: 2.2, a0: -1.5, a1: .7 },
      { cx: 4, cz: -10.4, r: 1.5, a0: -1.0, a1: 2.6 },
      { cx: 24, cz: 22, r: 3.2, a0: .6, a1: 3.0 },
    ];
    // Tread map: one wheel impression — grooves across the width, grain everywhere,
    // feathered at all four edges so overlapping segments blend instead of showing
    // seams. Near-white rgb; instanceColor carries the scuff-to-wash tint.
    const TW = 64, TH = 32, treadPx = new Uint8Array(TW * TH * 4);
    for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) {
      const u = (x + .5) / TW, v = (y + .5) / TH;
      const g = .8 + .4 * sh(x * 7 + y * 13);                       // sand grain
      const bars = .88 + .12 * Math.cos(u * Math.PI * 8);            // tread blocks
      const a = Math.pow(Math.sin(Math.PI * u), .5) * Math.pow(Math.sin(Math.PI * v), .45)
        * g * bars;
      treadPx.set([255 * g, 255 * g, 255 * g, 255 * a], (y * TW + x) * 4);
    }
    // Smear map for skids: the same tire scrubbed sideways — long soft lobes with a
    // few longitudinal grooves, tapering to nothing at both ends of each stroke.
    const SW = 64, SH = 32, smearPx = new Uint8Array(SW * SH * 4);
    for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
      const u = (x + .5) / SW, v = (y + .5) / SH;
      const g = .82 + .36 * sh(x * 11 + y * 29);
      const grooves = .8 + .3 * Math.pow(Math.sin(v * Math.PI * 5), 2);
      const a = Math.pow(Math.sin(Math.PI * u), .7) * Math.pow(Math.sin(Math.PI * v), .6)
        * g * grooves;
      smearPx.set([255 * g, 255 * g, 255 * g, 255 * a], (y * SW + x) * 4);
    }
    const mkMap = (px, w, h) => {
      const t = new THREE.DataTexture(px, w, h, THREE.RGBAFormat);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.needsUpdate = true;
      return t;
    };
    const treadMap = mkMap(treadPx, TW, TH), smearMap = mkMap(smearPx, SW, SH);
    // Fresh scuff at the square bleaching to wind-blown sand toward the boundary.
    const scuffed = new THREE.Color(0x4a3826), washedC = new THREE.Color(0xc9ae84);
    const _tc = new THREE.Color();
    const ruts = [], skids = [];   // [x, z, yaw, len, wide, color]
    const pushRut = (x, z, yaw, len, wide, fade) => {
      ruts.push([x, z, yaw, len, wide,
        _tc.copy(scuffed).lerp(washedC, fade).multiplyScalar(.85 + .3 * sh(x * 3 + z * 7)).clone()]);
    };
    // Walk a polyline with Catmull-Rom smoothing, dropping two wheel rows per
    // station; fade rises along the run so the far end washes out.
    const cr = (p0, p1, p2, p3, t) => .5 * ((2 * p1 + (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t));
    const runRoute = pts => {
      let total = 0;
      for (let i = 0; i < pts.length - 1; i++)
        total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      let walked = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, z0] = pts[Math.max(0, i - 1)], [x1, z1] = pts[i],
          [x2, z2] = pts[i + 1], [x3, z3] = pts[Math.min(pts.length - 1, i + 2)];
        const segLen = Math.hypot(x2 - x1, z2 - z1);
        const n = Math.max(1, Math.round(segLen / .8));
        for (let k = 0; k < n; k++) {
          const t = k / n;
          const x = cr(x0, x1, x2, x3, t), z = cr(z0, z1, z2, z3, t);
          walked += segLen / n;
          // Tangent from the smoothed curve, wheel rows offset to either side.
          const t2 = Math.min(1, t + .08);
          const dx = cr(x0, x1, x2, x3, t2) - x, dz = cr(z0, z1, z2, z3, t2) - z;
          const inv = 1 / (Math.hypot(dx, dz) || 1);
          const fade = Math.min(1, .25 + walked / total * .95);
          for (const s of [-.8, .8]) {
            pushRut(x - dz * inv * s + (sh(i * 37 + k * 11) - .5) * .06,
              z + dx * inv * s + (sh(i * 41 + k * 13) - .5) * .06,
              Math.atan2(-dz, dx) + (sh(i * 47 + k) - .5) * .05,
              1.15, .38 + .1 * sh(i * 53 + k * 3), fade);
          }
        }
      }
    };
    for (const r of RUTS) runRoute(r);
    // Skid arcs: one wide scrub band per station along the circle, darkest through
    // the middle of the spin and tapering at both ends.
    for (const [ai, arc] of ARCS.entries()) {
      const span = arc.a1 - arc.a0, n = Math.max(4, Math.round(arc.r * Math.abs(span) / .55));
      for (let k = 0; k <= n; k++) {
        const a = arc.a0 + span * k / n, s = k / n;
        const x = arc.cx + Math.cos(a) * arc.r, z = arc.cz + Math.sin(a) * arc.r;
        const dx = -Math.sin(a), dz = Math.cos(a);       // tangent (ccw sweep)
        skids.push([x, z, Math.atan2(-dz, dx), 1.5, 1.3 + .4 * sh(ai * 61 + k),
          _tc.copy(scuffed).lerp(washedC, .55 + .45 * s)
            .multiplyScalar(.75 + .5 * Math.sin(Math.PI * s)).clone()]);
      }
    }
    const place = (list, map, opacity, name) => {
      const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(),
        new THREE.MeshLambertMaterial({ map, transparent: true, opacity, depthWrite: false }),
        list.length);
      list.forEach(([x, z, yaw, len, wide, c], i) => {
        patch.position.set(x, groundY(x, z), z);
        patch.rotation.set(-Math.PI / 2, yaw, 0, 'YXZ');
        patch.scale.set(len, wide, 1);
        patch.updateMatrix();
        m.setMatrixAt(i, patch.matrix);
        m.setColorAt(i, c);
      });
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.needsUpdate = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.name = name;
      scene.add(m);
    };
    place(ruts, treadMap, .85, 'tireRuts');
    place(skids, smearMap, .9, 'tireSkids');
  }
  // ---- Worn paths between destinations. What everyone actually walks — stalls to
  // spawns, cars to doors — presses a slightly different colour of dirt into the
  // ground: trodden narrow where crowds funnel through the same patch and darkest
  // at door and spawn mouths where people stand and wait. The polylines are the
  // map's own nav-graph lanes between those landmarks, traced so every trail
  // follows a route an NPC really takes — including the plaza run's zigzag around
  // the news-stand cluster and planter on the way to the southwest spawn. Decals
  // only, no colliders, so the graph never sees it; each station sits at its own
  // ground height like the tire ruts above. One instanced batch, +1 draw call.
  // Plain arrays and a DataTexture, so the headless map checks can build this too.
  {
    const sh = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    // World-space routes traced from the nav graph: plaza to each spawn, each car
    // to its habitual door, and the side trips between them.
    const ROUTES = [
      [[4.05,-1.35],[-1.35,-4.05],[1.35,-4.05],[-4.05,1.35],[-4.05,6.75],[-12.15,4.05],
       [-20.25,1.35],[-22.95,6.75],[-21.21,14.27],[-28.35,17.55],[-35.85,18.72],[-39.15,17.55]],
      [[4.05,-1.35],[9.45,-4.05],[15.42,-2.34],[22.99,-3.74],[22.95,-1.35],[27.61,-1.25],
       [27.61,.65],[26.27,8.42],[30.93,9.83],[36.45,6.75],[44.55,4.05]],
      [[-31.05,17.55],[-39.15,17.55]],
      [[28.35,-17.55],[28.59,-22.05],[33.75,-20.25],[36.45,-17.55],[39.15,-9.45],
       [39.15,-1.35],[44.55,4.05]],
      [[-22.95,20.25],[-31.05,17.55],[-35.85,18.72],[-36.32,12.81],[-32.10,9.37],
       [-32.10,7.47],[-34.68,5.15],[-40.40,5.62],[-44.02,6.55]],
      [[-22.95,20.25],[-28.35,17.55],[-21.21,14.27],[-25.65,9.45],[-25.32,2.26],
       [-24.86,-5.15],[-29.30,-6.96],[-29.30,-8.86]],
      [[12.15,-9.45],[17.23,-11.70],[9.45,-12.15]],
      [[-14.85,-1.35],[-12.15,1.35],[-20.25,1.35],[-25.65,6.75],[-31.05,4.05],[-32.10,7.47]],
      [[1.35,-1.35],[0.89,-7.81],[-0.75,-12.15],[4.87,-12.15],[4.05,-17.55],[-3.66,-15.91],
       [-9.45,-14.85],[-12.15,-20.25],[-14.09,-22.92]],
      [[1.35,-1.35],[0.89,-7.81],[-0.75,-12.15],[4.87,-12.15],[4.87,-14.05],[6.75,-14.85],
       [5.80,-21.14]],
      [[13.60,3.28],[9.45,-4.05],[4.05,-1.35]],
      [[14.47,-2.34],[9.45,-6.75],[9.07,-12.17],[9.45,-12.15]],
    ];
    // Foot-scuff map for the quads: soft on all four edges so end-to-end overlap
    // blends, mottled grain like the sand itself, and faint drag grooves running
    // along the path. Near-white rgb; instanceColor carries the trodden tint.
    const FW = 64, FH = 32, scuffPx = new Uint8Array(FW * FH * 4);
    for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
      const u = (x + .5) / FW, v = (y + .5) / FH;
      const g = .86 + .28 * sh(x * 7 + y * 13);
      const grooves = .87 + .13 * Math.pow(Math.sin(v * Math.PI * 5), 2);
      const a = Math.pow(Math.sin(Math.PI * u), .7) * Math.pow(Math.sin(Math.PI * v), .8)
        * g * grooves;
      scuffPx.set([255 * g, 255 * g, 255 * g, 255 * a], (y * FW + x) * 4);
    }
    const scuffMap = new THREE.DataTexture(scuffPx, FW, FH, THREE.RGBAFormat);
    scuffMap.magFilter = scuffMap.minFilter = THREE.LinearFilter;
    // Mipmaps keep the grain from aliasing into dots when a trail is viewed from
    // across the square; distant paths blur to a soft trodden band instead.
    scuffMap.generateMipmaps = true;
    scuffMap.minFilter = THREE.LinearMipmapLinearFilter;
    scuffMap.needsUpdate = true;
    // Trodden-earth tints per ground top: a shade darker and browner than the sand,
    // road or tile each trail presses into.
    const sandT = new THREE.Color(0xb8996f), roadT = new THREE.Color(0x8c7e63),
      tileT = new THREE.Color(0x95866c);
    const groundTone = (x, z) => {
      if (x > plaza[0] && x < plaza[2] && z > plaza[1] && z < plaza[3]) return tileT;
      for (const r of roads) if (x > r[0] && x < r[2] && z > r[1] && z < r[3]) return roadT;
      return sandT;
    };
    // How many other routes pass within 2.4 m of a point: the crowd-traffic measure
    // that pinches and darkens the trail where people concentrate.
    const traffic = (ri, x, z) => {
      let c = 0;
      for (let j = 0; j < ROUTES.length; j++) {
        if (j === ri) continue;
        for (const [vx, vz] of ROUTES[j])
          if ((vx - x) * (vx - x) + (vz - z) * (vz - z) < 5.76) c++;
      }
      return Math.min(2, c) / 2;
    };
    const cr = (p0, p1, p2, p3, t) => .5 * ((2 * p1 + (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t));
    const runs = [];   // [x, z, yaw, len, wide, color]
    const _wc = new THREE.Color();
    const runRoute = (ri, pts) => {
      let total = 0;
      for (let i = 0; i < pts.length - 1; i++)
        total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      let walked = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, z0] = pts[Math.max(0, i - 1)], [x1, z1] = pts[i],
          [x2, z2] = pts[i + 1], [x3, z3] = pts[Math.min(pts.length - 1, i + 2)];
        const segLen = Math.hypot(x2 - x1, z2 - z1);
        const n = Math.max(1, Math.round(segLen / .58));
        for (let k = 0; k < n; k++) {
          const t = k / n;
          const x = cr(x0, x1, x2, x3, t), z = cr(z0, z1, z2, z3, t);
          walked += segLen / n;
          // Tangent from the smoothed curve, then a small lateral wander so the
          // trail is never a ruler-straight groove.
          const t2 = Math.min(1, t + .08);
          const dx = cr(x0, x1, x2, x3, t2) - x, dz = cr(z0, z1, z2, z3, t2) - z;
          const inv = 1 / (Math.hypot(dx, dz) || 1);
          const tN = traffic(ri, x, z);
          const off = (sh(i * 37 + k * 11) - .5) * .32;
          const px = x - dz * inv * off, pz = z + dx * inv * off;
          // Within ~2.5 m of either end the trail sits at a mouth and presses down.
          const mouth = Math.max(Math.max(0, 1 - walked / 2.5),
            Math.max(0, 1 - (total - walked) / 2.5));
          runs.push([px, pz, Math.atan2(-dz, dx) + (sh(i * 47 + k) - .5) * .08,
            1.05, (.55 + .26 * sh(i * 41 + k * 13)) * (1 - .16 * tN),
            _wc.copy(groundTone(px, pz))
              .multiplyScalar((.92 + .16 * sh(i * 53 + k * 3))
                * (1 - .3 * tN) * (1 - .2 * mouth)).clone()]);
        }
      }
    };
    for (let ri = 0; ri < ROUTES.length; ri++) runRoute(ri, ROUTES[ri]);
    const worn = new THREE.InstancedMesh(new THREE.PlaneGeometry(),
      new THREE.MeshLambertMaterial({ map: scuffMap, transparent: true, opacity: .72, depthWrite: false }),
      runs.length);
    runs.forEach(([x, z, yaw, len, wide, c], i) => {
      patch.position.set(x, groundY(x, z), z);
      patch.rotation.set(-Math.PI / 2, yaw, 0, 'YXZ');
      patch.scale.set(len, wide, 1);
      patch.updateMatrix();
      worn.setMatrixAt(i, patch.matrix);
      worn.setColorAt(i, c);
    });
    worn.instanceMatrix.needsUpdate = true;
    worn.instanceColor.needsUpdate = true;
    worn.receiveShadow = true;
    worn.frustumCulled = false;
    worn.name = 'wornPaths';
    scene.add(worn);
  }
  plume(p.x(393), 2.6, p.z(222), 1);

  // ---- the debris field: torn skin panels, strut bars, seat fragments and
  // slivers fanned around both wreck groups and strung between them where the
  // helicopter came apart. One trim batch carries every piece at a single draw
  // call; pieces skip any footprint already held by a collider so nothing ends
  // up standing inside a wall or planter. The two cargo containers placed in
  // this block are the only new colliders here, and both sit against the
  // wreckage where they merge with its hull instead of pinching a lane.
  {
    let seed = 29;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const nose = [p.x(389.4), p.z(201.5)], tail = [p.x(397.9), p.z(245.5)];
    const held = (x, z) => colliders.some(c => {
      const min = c.min || c, max = c.max || c;
      if (!min || (max.y ?? 0) < .5) return false;   // ground planes don't count
      return x > min.x - .3 && x < max.x + .3 && z > min.z - .3 && z < max.z + .3;
    });
    const tints = [0x4b523c, 0x525a42, 0x3c423a, 0x2f3530, 0x494c40, 0x383e36,
      0x62665c, 0x6d7168];   // bare alloy where the skin tore away
    // Cargo remnants from the hold: one container blown open south of the nose,
    // one section sheared low against the torn tail. Quarter-turned yaw keeps
    // the cargo stencils on their long faces for paintCargo to letter. Placed
    // before the scatter so its footprints are in colliders and no panel lands
    // inside them.
    p.container(p.x(376.5), p.z(175.8), 0, 0x5f6650, { hollow: true, len: 4.4 });
    p.container(p.x(398.7), p.z(236.9), HALF_TURN, 0x8a5a40, { len: 3.6, h: 1.5 });
    const field = [];
    for (let i = 0; i < 170; i++) {
      const pick = rnd();
      let x, z;
      if (pick < .4) {                                // fan around the nose tear
        const a = rnd() * Math.PI * 2, r = 2.6 + Math.pow(rnd(), .7) * 7.5;
        x = nose[0] + Math.cos(a) * r * .85; z = nose[1] + Math.sin(a) * r;
      } else if (pick < .7) {                         // ring of the sheared tail
        const a = rnd() * Math.PI * 2, r = 2.2 + Math.pow(rnd(), .7) * 6;
        x = tail[0] + Math.cos(a) * r * .85; z = tail[1] + Math.sin(a) * r;
      } else {                                        // the separation path between
        const t = .1 + rnd() * .8, lat = (rnd() * 2 - 1) * (1.6 + rnd() * 4.5);
        x = nose[0] + (tail[0] - nose[0]) * t + lat;
        z = nose[1] + (tail[1] - nose[1]) * t + lat * .25;
      }
      if (held(x, z)) continue;
      field.push([x, z]);
    }
    k.trim(scene, add => {
      for (const [x, z] of field) {
        const tint = tints[Math.floor(rnd() * tints.length)];
        const kind = rnd(), yaw = rnd() * Math.PI;
        if (kind < .34) {                             // hull skin panels
          const w = .6 + rnd() * 1.3, d = 1 + rnd() * 1.6;
          add(x, .05, z, w, .035, d, tint, [(rnd() - .5) * .5, yaw, (rnd() - .5) * .4]);
        } else if (kind < .62) {                      // bent strut and rail bars
          const len = 1.2 + rnd() * 2.2;
          add(x, .07, z, .07 + rnd() * .05, .08, len, tint, [
            (rnd() - .5) * .3, yaw + (rnd() - .5) * .8, (rnd() - .5) * .25]);
        } else if (kind < .78 && field.length > 2) {  // seat fragments in pairs
          const pan = rnd() * Math.PI;
          add(x, .09, z, .5, .06, .48, 0x3f4a3e, [rnd() * .5 - .25, pan, (rnd() - .5) * .3]);
          add(x + Math.sin(pan) * .3, .16, z + Math.cos(pan) * .3, .5, .46, .05, 0x44504a,
            [1.9 + rnd() * .5, pan + Math.PI, (rnd() - .5) * .3]);
        } else {                                      // slivers and crumpled chunks
          const c = .1 + rnd() * .26;
          add(x, c * .4, z, c, c * .7, c * (.7 + rnd()), tint,
            [(rnd() - .5) * .8, rnd() * Math.PI, (rnd() - .5) * .8]);
        }
      }
    });
    k.paintCargo();
  }

  // ---- cargo spilled from the ramp: the forward fuselage tore its stern open
  // on impact, so pallets and crates tumbled out across the sand behind it. One
  // container landed half-open in the spill path with both end doors hanging,
  // strapped crates of varied sizes scattered along the fan toward the open
  // ground east of the wreck, and deck boards, stringers and slat fans fanned
  // from the mouth with the density thickest at the ramp and thinning out as
  // the cargo ran away. Every crate stays under the minimap silhouette height;
  // all colliders sit in open sand clear of doorways, spawns and graph lanes,
  // and one trim batch carries every pallet fragment in a single draw call.
  {
    const mx = p.x(389.4), mz = p.z(201.5);              // forward fuselage plan origin
    const ax = Math.cos(-1.349), az = -Math.sin(-1.349); // its aft (ramp) axis
    let seed = 97;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // Torn-open container: set down across the spill southeast of the mouth so
    // cargo runs out past both ends into the sand.
    p.container(mx + 5.79, mz + 3.48, 1.45, 0x7d6c4e, { hollow: true, len: 4.0 });
    const tints = [0x7a6a4a, 0x6f5f3f, 0x8a7a52, 0x75663f, 0x5c6248];
    // Strapped crates: a cluster hard by the mouth where the load fell first,
    // then a scatter wrapping around the container's west and south flanks;
    // varied sizes, none over the 1.2m minimap silhouette line.
    const crates = [
      [-9.1, -5.4, .9], [-8.5, -6.4, 1.05], [-8.9, -4.4, .8], [-8.1, -5.9, .6],
      [-9.6, -4.4, .7], [-7.9, -6.9, .85], [-7.6, -8.1, .8], [-8.6, -8.4, .95],
      [-4.6, -9.4, .8], [-4.0, -9.3, .7],
    ];
    crates.forEach(([x, z, s], i) => k.crate(x, z, s, tints[i % tints.length]));
    // Pallet debris: boards and stringers fan out of the mouth and bend east
    // into the sand; a couple lean against the hull end while slat clusters
    // mark pallets that collapsed under their own load.
    k.trim(scene, add => {
      const wood = [0x9c8a64, 0x8a7a52, 0x7a6a4a, 0x6b5c3e, 0xa4855e];
      // The container's own footprint and every existing wreck collider are kept
      // clear so no board ends up standing inside a wall or the sheared hold.
      const inCont = (x, z) => {
        const dx = x - (mx + 5.79), dz = z - (mz + 3.48);
        const c = Math.cos(1.45), s = Math.sin(1.45);
        return Math.abs(dx * c - dz * s) < 1.5 && Math.abs(dx * s + dz * c) < 2.35;
      };
      const held = (x, z) => colliders.some(cd => {
        const min = cd.min || cd, max = cd.max || cd;
        if (!min || (max.y ?? 0) < .5) return false;
        return x > min.x - .3 && x < max.x + .3 && z > min.z - .3 && z < max.z + .3;
      });
      for (let i = 0; i < 44; i++) {
        // Fan starts just past the ramp mouth and curves east into the court,
        // bending around the sheared hold instead of through it.
        const s = .8 + (i / 42) * 5.6, bend = Math.pow(s / 6.4, 1.5) * 4.2;
        const cx = mx + ax * (4 + s) + bend, cz = mz + az * (4 + s);
        const jx = (rnd() - .5) * (.6 + bend * 1.7), jz = (rnd() - .5) * (.6 + bend * 1.2);
        if (inCont(cx + jx, cz + jz) || held(cx + jx, cz + jz)) continue;
        const kind = rnd();
        if (kind < .6) {                                  // deck boards lying flat
          const len = 1.3 + rnd() * 1.7, yaw = rnd() * Math.PI;
          add(cx + jx, .045, cz + jz, len, .06, .13 + rnd() * .08, wood[i % wood.length],
            [0, yaw + (rnd() - .5) * .5, (rnd() - .5) * .12]);
        } else if (kind < .85) {                          // stringer blocks
          add(cx + jx, .09, cz + jz, .15 + rnd() * .06, .17, .45 + rnd() * .3,
            wood[i % wood.length], [rnd() * .3 - .15, rnd() * Math.PI, 0]);
        } else {                                          // collapsed slat fans
          const fx = cx + jx, fz = cz + jz, yaw = rnd() * Math.PI;
          for (let s = -2; s <= 2; s++)
            add(fx + Math.cos(yaw) * s * .17, .04, fz + Math.sin(yaw) * s * .17,
              1.15 + rnd() * .5, .05, .11, wood[(i + s + 5) % wood.length],
              [0, yaw + (rnd() - .5) * .25, 0]);
        }
      }
      // Boards propped off the hull cap and the container's west cap and south
      // wall: azimuth orients them in plan, tilt lifts one end, and each centre
      // sits half a board-length above its ground end.
      add(-9.8, .6, -5.8, 2.15, .06, .14, wood[2], [0, 2.03, .59]);
      add(-7.9, .7, -6.9, 1.62, .06, .13, wood[0], [0, -.245, 1.05]);
      add(-5.6, .6, -8.9, 1.5, .07, .15, wood[3], [0, -1.57, .93]);
    });
  }

  // ---- separation trail: the tail sheared off and tumbled away, dragging a
  // path of small wreckage out behind it — peeled skin shards, wire harnesses
  // spooling loose from torn conduit runs, rivet strips popping out of skin
  // seams, one detached landing skid. Density is thickest at the shear end near
  // the nose and thins with distance down the corridor; lateral spread widens
  // as the pieces tumble. Every piece stays flat on the sand and none creates
  // a collider, so the graph routes around the trail untouched, and one trim
  // batch carries it all in a single draw call.
  {
    let seed = 73;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const nose = [p.x(389.4), p.z(201.5)], tail = [p.x(397.9), p.z(245.5)];
    const dx = tail[0] - nose[0], dz = tail[1] - nose[1];
    const yawA = Math.atan2(-dz, dx);            // local +x aims down the shear path
    const held = (x, z) => colliders.some(c => { // skip footprints already taken;
      const min = c.min || c, max = c.max || c;  // exact containment only - small
      if (!min || (max.y ?? 0) < .5) return false; // fragments may brush a prop's edge
      return x > min.x && x < max.x && z > min.z && z < max.z;
    });
    const skin = [0x4b523c, 0x525a42, 0x3c423a, 0x494c40, 0x62665c, 0x6d7168];
    const jacket = [0x23262a, 0x31352f, 0x3d423c, 0x57493a];
    // Candidates thin out toward the tail: pow(1-t) acceptance keeps the tear
    // end dense and lets the far end fade to a handful of stragglers.
    const pieces = [];
    for (let i = 0; i < 300; i++) {
      const t = .04 + rnd() * .92;
      if (rnd() > Math.pow(1 - t, 1.7) * .92 + .06) continue;
      const lat = (rnd() * 2 - 1) * (.8 + 3 * Math.pow(t, .6));
      const x = nose[0] + dx * t - dz / Math.hypot(dx, dz) * lat;
      const z = nose[1] + dz * t + dx / Math.hypot(dx, dz) * lat;
      if (held(x, z)) continue;
      pieces.push([x, z, t]);
    }
    k.trim(scene, add => {
      for (const [x, z, t] of pieces) {
        const shrink = 1 - .45 * t, kind = rnd();
        if (kind < .48) {                          // peeled hull-skin shards
          const w = (.5 + rnd() * .8) * shrink, d = (.35 + rnd() * .6) * shrink;
          add(x, .02 + rnd() * .03, z, w, .03, d, skin[Math.floor(rnd() * skin.length)], [
            (rnd() - .5) * .6, yawA + (rnd() - .5) * 1.2, (rnd() - .5) * .5]);
        } else if (kind < .70) {                   // wire harnesses walking the sand
          let wx = x, wz = z, wyaw = yawA + (rnd() - .5) * 1.6;
          const segs = 6 + Math.floor(rnd() * 7), step = .36 * shrink + .1;
          for (let s2 = 0; s2 < segs; s2++) {
            add(wx, .045, wz, step * .9, .05, .08 * shrink + .02,
              jacket[s2 % jacket.length], [0, wyaw, 0]);
            wx += Math.cos(wyaw) * step; wz += -Math.sin(wyaw) * step;
            wyaw += (rnd() - .5) * .7;             // the run wanders as it drags
          }
          // A frayed conductor end curled up where the harness tore free.
          add(wx, .08, wz, .26, .04, .04, 0x6b6f66, [1.3 + rnd() * .5, wyaw, 0]);
        } else if (kind < .84) {                   // rivet strips peeling from a seam
          const n = 6 + Math.floor(rnd() * 5), ry0 = yawA + (rnd() - .5) * 1.2;
          for (let r2 = 0; r2 < n; r2++) {
            const off = (r2 - n / 2) * .13;
            add(x + Math.cos(ry0) * off, .045, z - Math.sin(ry0) * off,
              .05 * shrink + .02, .05, .05 * shrink + .02,
              r2 % 2 ? 0x6d7168 : 0x595e5a, [0, ry0, 0]);
          }
        } else {                                   // crumpled chunks of skin
          const c = (.08 + rnd() * .18) * shrink;
          add(x, c * .4, z, c, c * .7, c * (.7 + rnd()), skin[Math.floor(rnd() * skin.length)],
            [(rnd() - .5) * .8, rnd() * Math.PI, (rnd() - .5) * .8]);
        }
      }
    });
    // One detached skid, well down the corridor: rails off their cross tubes at
    // a yaw knocked from the path, one rail end kicked up by the impact. Kept
    // under half a meter so nothing reads as an obstacle to a running route.
    const spots = [[.62, -2.3], [.62, 2.3], [.5, -1.5], [.72, -2.9]].map(([st, lat]) => [
      nose[0] + dx * st - dz / Math.hypot(dx, dz) * lat,
      nose[1] + dz * st + dx / Math.hypot(dx, dz) * lat]);
    const [sX0, sZ0] = spots.find(s => !held(s[0], s[1])) || spots[0];
    // Prefer a footprint with clear sand all around so the skid reads as one
    // object instead of disappearing into the scatter it shares the corridor with.
    const clear = (x, z) => [[0, 0], [1.7, 0], [-1.7, 0], [0, 1.7], [0, -1.7]]
      .every(([ax, az]) => !held(x + ax, z + az));
    const spot = spots.find(s => clear(s[0], s[1])) || [sX0, sZ0];
    const [sX, sZ] = spot;
    const syaw = yawA + .5, dirX = Math.cos(syaw), dirZ = -Math.sin(syaw);
    const pxX = Math.sin(syaw), pxZ = Math.cos(syaw);
    // Bare aluminum where the skin tore away: reads against the painted hulls.
    const skT = [0x757a76, 0x636864, 0x82878a];
    k.trim(scene, add => {
      for (const s of [-.55, .55]) {               // two rails, each broken in two
        const ox = pxX * s, oz = pxZ * s;
        add(sX - dirX * .9 + ox, .06, sZ - dirZ * .9 + oz, 1.8, .09, .09, skT[0], [0, syaw, 0]);
        add(sX + dirX * .5 + ox, .14, sZ + dirZ * .5 + oz, .9, .08, .08, skT[1], [0, syaw, .55]);
      }
      add(sX + dirX * .2, .05, sZ + dirZ * .2, 1.4, .07, .07, skT[2], [0, syaw + Math.PI / 2, 0]);
      add(sX - dirX * .6, .05, sZ - dirZ * .6, 1.3, .06, .06, skT[1], [0, syaw + Math.PI / 2, .4]);
    });
  }

  // ---- edge of town: walls between the buildings that close the map
  const edge = (list) => p.fence(list, 3.2, WALL);
  edge([[367, 108], [302.4, 108], [302.4, 171], [299.4, 171], [299.4, 214]]);
  edge([[405, 108], [497, 108]]); edge([[550, 119.7], [584, 119.7]]);
  edge([[651.4, 155.6], [651.4, 175.5], [634, 175.5]]); edge([[634, 213.5], [664, 213.5], [664, 328.5], [625, 328.5]]);
  edge([[379.4, 344.7], [391, 344.7], [391, 368], [410, 368]]); edge([[300.4, 384], [300.4, 390.5], [326, 390.5]]);
  edge([[219, 368.5], [214.3, 368.5], [214.3, 299]]); edge([[245.6, 266], [245.6, 246.2], [299.4, 246.2]]);
  for (const line of [[445.6, 336.7, 454.4, 334.7], [454.4, 334.7, 500.6, 334.7], [500.6, 334.7, 535.6, 337.5],
    [535.6, 337.5, 595, 337.5], [595, 337.5, 625, 328.5]]) p.slant(...line, 3.2, .35, WALL, true);
  p.mass(497.1, 104.7, 549.9, 153, 8.4, BLDG); p.mass(583.6, 119, 651.4, 155.6, 7, SHOP); p.mass(608, 175.5, 633.6, 213.5, 6, ARC);
  p.mass(218.9, 344.2, 256.9, 424, 9, BLDG); p.mass(256.9, 351, 286.9, 370.5, 6, SHOP); p.mass(286.9, 351, 300.4, 384, 6, SHOP);
  p.mass(326, 344.7, 379.4, 396.7, 8, ARC); p.mass(410, 338, 445.6, 368, 6.5, BLDG);
  p.slant(410.5, 330.5, 438, 339, 6.5, 1.2, BLDG);
  p.block(410, 331.5, 425, 338, 6.5, BLDG); p.block(500, 153, 548, 157, .5, YARD);

  // ---- low and yard walls
  const wall = (a, b, c, d, gaps, h = 2.4, color = YARD) => p.wall(a, b, c, d, h, color, { gaps });
  const door = v => [v, 1.6], win = (v, w = 1.7) => [v, w, .95, 2.35];
  wall(353, 163.5, 353, 191.2); wall(353, 198.7, 353, 214.2); wall(335.6, 214.2, 368, 214.2);
  wall(322.4, 206, 322.4, 214); wall(322.4, 262, 322.4, 269);
  wall(360.6, 146, 420.6, 146, [], 3); wall(420.6, 146, 420.6, 161.7, [[153.5, 1.7]]); wall(390.6, 162.5, 425, 162.5);
  wall(459.4, 108, 459.4, 137.5); wall(471.8, 108, 471.8, 161.7, [[141.7, 2.1, 0, 2.4]], 2.7);
  wall(438.6, 153, 454.9, 153, [], 1.3); wall(438.6, 153, 438.6, 161, [], 1.3);
  wall(414, 115, 423, 115, [], 2.4);
  wall(549.9, 149.7, 583.6, 149.7, [[559.4, 2.1, 0, 2.4]], 2.7); wall(608, 155.6, 608, 175.5, [[165.7, 2.4, 0, 2.4]], 2.7);
  wall(245, 299.2, 268.6, 299.2, [[251.8, 1.9]]); wall(271.9, 306.7, 271.9, 318);
  wall(440, 311, 466.9, 311); wall(466.9, 298.5, 466.9, 311, [[304.7, 2, 0, 2.4]], 2.7); wall(466.9, 298.5, 499.4, 298.5);
  p.slant(363.6, 266, 348, 293, 1.2, .3, YARD);
  // yards behind the east block
  wall(514.9, 186.7, 534, 186.7); wall(514.9, 186.7, 514.9, 210.8, [door(198)]); wall(514.9, 210.8, 534, 210.8);
  wall(531.4, 246.7, 569.4, 246.7, [[555.2, 1.9]]);
  wall(569.4, 210.8, 569.4, 266.7, [[224.6, 1.5]]); wall(578.1, 198, 578.1, 266.7);
  p.slant(568.1, 189.2, 578.1, 198, 2.4, .2, YARD); wall(569.4, 266.7, 578.1, 266.7);

  // ---- buildings you can enter
  const lamp = (u, v, y) => {
    const x = p.x(u), z = p.z(v);
    k.box(x, y - .16, z, .26, .2, .26, 0xffe0a0, nsf); k.box(x, y - .04, z, .4, .06, .4, 0x4a3c2c, nsf);
    p.lamps.push([x, y - .2, z]);
  };
  k.mat(0xffe0a0).emissive.setHex(0xd9a552);
  // One storey: [north, south, west, east] openings, roof slab and parapet.
  const storey = (u1, v1, u2, v2, color, sides, { y = 0, h = H, hole, roof = true, parapet = 0 } = {}) => {
    const faces = [[u1, v1, u2, v1], [u1, v2, u2, v2], [u1, v1, u1, v2], [u2, v1, u2, v2]];
    sides.forEach((gaps, i) => { if (gaps) p.wall(...faces[i], h, color, { gaps, y, t: .24 }); });
    if (!roof) return;
    const r = [p.x(u1), p.z(v1), p.x(u2), p.z(v2)];
    p.slab(r[0] - .12, r[1] - .12, r[2] + .12, r[3] + .12, y + h + .02, CEIL, hole, .22);
    const top = y + h - .19; // underside of the slab, so roofs stay unlit
    if (!y) { p.rooms.push([...r, top]); p.block(u1, v1, u2, v2, .03, 0xa39478, nsf); }
    else p.rooms.find(a => a[0] === r[0] && a[1] === r[1])[4] = top;
    if (parapet) faces.forEach(f => p.wall(...f, parapet, color, { y: y + h + .02, t: .24 }));
  };

  // Main building: two floors and a roof over the crash site.
  const mx = p.x(425.6), mz = p.z(161.7), mx2 = p.x(471.9), mz2 = p.z(218.7), F2 = H + .02, F3 = F2 * 2;
  const up = [mx + 1.75, mz + .12, mx + 4.95, mz + 1.7], up2 = [mx2 - 4.95, mz2 - 1.7, mx2 - 1.75, mz2 - .12];
  storey(425.6, 161.7, 471.9, 218.7, BLDG, [[door(462)], [door(441), win(460)], [door(180), win(198), win(210)], [door(196), win(178)]], { hole: up });
  p.stairs(mx + 1.3, mz + .9, '+x', 8, F2 / 8, 1.4, YARD, 0, .45);
  storey(425.6, 161.7, 471.9, 218.7, BLDG, [[win(440)], [win(438), win(449), win(462)], [win(176), win(190), win(204)], [win(172), win(188), win(204)]],
    { y: F2, hole: up2, parapet: .95 });
  p.stairs(mx2 - 1.3, mz2 - .9, '-x', 8, F2 / 8, 1.4, YARD, F2, .45);
  p.wall(425.6, 192, 471.9, 192, H, BLDG, { gaps: [door(434), door(458)] });
  p.wall(425.6, 188, 459, 188, H, BLDG, { gaps: [door(447)], y: F2 }); p.wall(459, 188, 459, 203, H, BLDG, { y: F2 });
  k.box((up[0] + up[2]) / 2 + .1, F2 + .45, up[3] + .06, 3.4, .9, .1, YARD);
  k.box((up2[0] + up2[2]) / 2 - .1, F3 + .45, up2[1] - .06, 3.4, .9, .1, YARD);
  k.box(up2[2] + .06, F3 + .45, (up2[1] + up2[3]) / 2, .1, .9, 1.6, YARD);
  for (const y of [F2, F3]) for (const u of [432, 442, 452, 464]) for (const v of [172, 182, 197, 208]) p.deck([[u, v]], y);
  for (const [u, v] of [[438, 178], [460, 178], [438, 205], [460, 205]]) { lamp(u, v, H - .1); lamp(u, v, F3 - .1); }
  k.box(mx + 7.4, F3 + .5, mz + 3, 1.6, 1, 1.4, 0x7f8580); k.box(mx + 2, F3 + .45, mz2 - 3, 1.4, .9, 1.4, 0x7f8580);

  // North shop, reached from the square and from the back yard.
  storey(367.4, 107, 404.9, 146, SHOP, [[], [door(377), win(392)], [win(126)], [door(134)]], { parapet: .4, h: 3.2 });
  storey(404.9, 115, 414.2, 143, SHOP, [[], [], null, [door(134)]], { h: 2.6 });
  lamp(378, 125, 3.1); lamp(395, 125, 3.1); lamp(409.5, 129, 2.5);
  // Shelled house on the west side: half its roof is gone.
  storey(299.4, 214.2, 335, 261.7, RUIN, [[door(312)], [door(329)], [win(228), win(250)], [door(226), win(247)]], { roof: false });
  p.slab(p.x(299.4), p.z(214.2), p.x(318), p.z(232), H + .02, CEIL); p.slab(p.x(322), p.z(240), p.x(335), p.z(261.7), H + .02, CEIL);
  p.wall(299.4, 238, 318, 238, 2.1, RUIN); p.wall(318, 238, 318, 248, 1.2, RUIN);
  // The shell took the roof off one half and left clean slab edges where it tore
  // away: bent rebar curls out of those broken faces, rubble is heaped under the
  // open half where the missing slab fell, and windblown dust drifts bank against
  // the walls still standing and the two partition stubs. Trim-only — every piece
  // rides an instanced batch with no collider, so the 312/329/226 doorways, the
  // spawns and every graph lane stay open by construction, and nothing here is tall
  // enough to read on the minimap or lift a waypoint off its ground.
  {
    let bs = 87421;
    const rnd = () => ((bs = bs * 16807 % 2147483647) / 2147483647);
    const mix = (hex, f) => {
      const c = v => Math.max(0, Math.min(255, Math.round(v * f)));
      return (c(hex >> 16 & 255) << 16) | (c(hex >> 8 & 255) << 8) | c(hex & 255);
    };
    const REBAR = [0x6b4a30, 0x7c563a, 0x59402e];
    // ---- rebar prongs along the four broken slab edges. Plan-space edge lines:
    // start point, direction along the edge, length in px and the outward normal
    // (plan +u/+v map straight onto world +x/+z) that the prongs lean toward. Each
    // base sits just inside the old slab so the bar appears to tear out of the face.
    const bars = [];
    for (const [start, dir, len, nrm] of [
      [[300.6, 231.4], [1, 0], 16.0, [0, 1]],   // NW slab's south edge
      [[317.3, 215.4], [0, 1], 15.2, [1, 0]],   // NW slab's east edge
      [[322.8, 240.6], [1, 0], 11.2, [0, -1]],  // SE slab's north edge
      [[322.5, 241.0], [0, 1], 19.2, [-1, 0]],  // SE slab's west edge
    ]) {
      const [nx, nz] = nrm;
      for (let d = .6 + rnd() * 2; d < len; d += 2.6 + rnd() * 1.8) {
        if (rnd() < .15) continue; // ragged: some of the mesh simply sheared away
        const bx = p.x(start[0] + dir[0] * d), bz = p.z(start[1] + dir[1] * d);
        const by = H - .08, th = .028 + rnd() * .014, col = REBAR[(rnd() * 3) | 0];
        const push = (x, y, z, l, pitch, tx, tz) => bars.push(
          { x, y, z, w: th, h: l, d: th, col, rot: [pitch, Math.atan2(tx, tz), 0] });
        // First segment climbs out at a slant; the tip keeps curling, either hooking
        // further over the edge or bending back down into the concrete.
        const p1 = .1 + rnd() * .45, l1 = .3 + rnd() * .45;
        push(bx + nx * Math.sin(p1) * l1 / 2, by + Math.cos(p1) * l1 / 2, bz + nz * Math.sin(p1) * l1 / 2,
          l1, p1, nx, nz);
        const ex = bx + nx * Math.sin(p1) * l1, ey = by + Math.cos(p1) * l1, ez = bz + nz * Math.sin(p1) * l1;
        const curl = rnd() < .3 ? -(0.25 + rnd() * .3) : 0.5 + rnd() * 1.1;
        const p2 = Math.max(.06, p1 + curl);
        const side = (rnd() - .5) * 2.4, cs = Math.cos(side), ss = Math.sin(side);
        const tx = nx * cs + nz * ss, tz = -nx * ss + nz * cs; // twist off the face
        const l2 = .1 + rnd() * .2;
        push(ex + tx * Math.sin(p2) * l2 / 2, ey + Math.cos(p2) * l2 / 2, ez + tz * Math.sin(p2) * l2 / 2,
          l2, p2, tx, tz);
      }
    }
    k.trim(scene, add => { for (const b of bars) add(b.x, b.y, b.z, b.w, b.h, b.d, b.col, b.rot); });
    // ---- rubble under the open half. Sampling rejects everything still shaded by
    // an intact slab corner and clears ~2.2 m around each doorway so no threshold
    // gets buried; chips scatter off the broken edges, low mounds heave where
    // fragments landed, and the largest pieces of the lost roof lie flat just
    // outside its old footprint.
    const CONCRETE = [0xa39478, 0x9c8f78, 0x8f7a5c, 0xb0a48e, 0x766652];
    const chips = [];
    const doorPts = [[p.x(312), p.z(214.2)], [p.x(329), p.z(261.7)], [p.x(335), p.z(226)]];
    const openSpot = () => {
      for (let i = 0; i < 48; i++) {
        const u = 300.4 + rnd() * 33.9, v = 215.8 + rnd() * 44.4;
        if ((u > 297.9 && u < 319.5 && v > 212.7 && v < 233.5) ||
            (u > 320.5 && u < 336.5 && v > 238.5 && v < 263.2)) continue; // still under a slab
        const x = p.x(u), z = p.z(v);
        if (doorPts.some(([a, b]) => (x - a) ** 2 + (z - b) ** 2 < 5)) continue;
        return [x, z];
      }
      return null;
    };
    for (let i = 0; i < 46; i++) {
      const s = openSpot(); if (!s) continue;
      const r = rnd(), big = r < .18, med = r < .55;
      const w = big ? .3 + rnd() * .4 : med ? .18 + rnd() * .22 : .07 + rnd() * .1;
      const h = big ? .16 + rnd() * .26 : med ? .1 + rnd() * .14 : .04 + rnd() * .06;
      chips.push({ x: s[0], y: h * (.3 + rnd() * .35), z: s[1], w, h, d: w * (.6 + rnd() * .5),
        col: mix(CONCRETE[(rnd() * 5) | 0], .82 + rnd() * .34),
        rot: [(rnd() - .5) * (big ? .5 : .7), rnd() * Math.PI * 2, (rnd() - .5) * (big ? .5 : .7)] });
    }
    const mounds = [];
    for (let i = 0; i < 8 && mounds.length < 5; i++) {
      const s = openSpot(); if (!s) continue;
      if (mounds.some(m => (m[0] - s[0]) ** 2 + (m[1] - s[1]) ** 2 < 9)) continue;
      mounds.push(s);
    }
    for (const [mx, mz] of mounds) { // rings climbing toward the centre make a settled heap
      const n = 7 + ((rnd() * 6) | 0), rad = .5 + rnd() * .45;
      for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2, rr = rad * Math.sqrt(rnd());
        const w = .12 + rnd() * .26, h = .08 + rnd() * .16;
        chips.push({ x: mx + Math.cos(a) * rr, y: h * (.35 + (1 - rr / rad) * .55), z: mz + Math.sin(a) * rr,
          w, h, d: w * (.6 + rnd() * .6), col: mix(CONCRETE[(rnd() * 5) | 0], .8 + rnd() * .3),
          rot: [(rnd() - .5) * .6, rnd() * Math.PI * 2, (rnd() - .5) * .6] });
      }
    }
    for (const [u, v, w, d] of [[306, 234.8, 1.5, 1], [319.3, 220, 1.1, .85], [327, 238.6, 1, 1.2], [321.2, 247, 1.2, .9]]) {
      chips.push({ x: p.x(u), y: .06, z: p.z(v), w, h: .07, d,
        col: mix(rnd() < .5 ? CEIL : CONCRETE[(rnd() * 5) | 0], .8 + rnd() * .3),
        rot: [.06 + rnd() * .14, rnd() * Math.PI, (rnd() - .5) * .2] });
    }
    k.trim(scene, add => { for (const c of chips) add(c.x, c.y, c.z, c.w, c.h, c.d, c.col, c.rot); });
    // ---- dust drifts banked against the remaining walls: inside faces along all
    // four sides (keeping every doorway clear), plus both flanks of the two stub
    // walls. Low and wide like drifted sand; smaller beds settle on top of each.
    const driftMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: finishTexture('sand') });
    const drifts = [];
    // A drifted bank is not one flat box: a base bed with smaller layers settling
    // on top of it, each yawed a hair off the last and leaning off true, reads as
    // windblown sediment instead of a plank propped against the wall.
    const pile = (cx, cz, len, alongX) => {
      const lean = (rnd() - .5) * .16;
      const bed = (L, D, hh, ox, oz, yaw) => drifts.push({
        x: cx + ox, y: hh / 2, z: cz + oz,
        w: alongX ? L : D, h: hh, d: alongX ? D : L,
        col: mix(SAND, .9 + rnd() * .24), rot: [0, yaw, lean],
      });
      const dep = .7 + rnd() * .5;
      bed(len, dep, .08 + rnd() * .06, 0, 0, (rnd() - .5) * .1);
      if (rnd() < .8) bed(len * (.55 + rnd() * .3), dep * (.55 + rnd() * .2), .04 + rnd() * .05,
        (rnd() - .5) * len * .3, (rnd() - .5) * .14, (rnd() - .5) * .16);
      if (rnd() < .45) bed(len * (.3 + rnd() * .25), dep * .4, .03 + rnd() * .04,
        (rnd() - .5) * len * .4, (rnd() - .5) * .2, (rnd() - .5) * .2);
    };
    const walk = (a0, a1, at, axis, keep) => { // plan coords along the wall; pile centre world `at`
      let a = a0;
      while (a < a1 - 2.5) {
        const len = Math.min(2.5 + rnd() * 4.5, a1 - a);
        if (!keep || keep(a, a + len))
          pile(axis === 'x' ? p.x(a + len / 2) : at, axis === 'x' ? at : p.z(a + len / 2), len * .234, axis === 'x');
        a += len + .3 + rnd() * 2.2; // banks nearly touch so they read as one drift
      }
    };
    walk(300.5, 334, p.z(214.2) + .12 + .4, 'x', (a, b) => b < 307 || a > 317); // north wall, door at 312
    walk(300.5, 334, p.z(261.7) - .12 - .4, 'x', (a, b) => b < 323 || a > 334); // south wall, door at 329
    walk(215.5, 260.5, p.x(299.4) + .12 + .4, 'z');                              // west wall
    walk(215.5, 260.5, p.x(335) - .12 - .4, 'z', (a, b) => b < 221 || a > 231);  // east wall, door at 226
    walk(300, 317, p.z(238) + .12 + .4, 'x');                                    // stub flank, gap side
    walk(300, 317, p.z(238) - .12 - .4, 'x');                                    // stub flank, intact side
    walk(239, 247.5, p.x(318) + .12 + .4, 'z');                                  // stub flank, gap side
    walk(239, 247.5, p.x(318) - .12 - .4, 'z');                                  // stub flank, other side
    k.trim(scene, add => { for (const d of drifts) add(d.x, d.y, d.z, d.w, d.h, d.d, d.col, d.rot); }, driftMat);
  }

  // ---- dust motes in the light shafts. Sunlight that reaches indoors should
  // carry visible dust with it: three volumes — the ground stairwell under the
  // `up` ceiling hole, the sunlit column falling through the `up2` roof opening
  // onto the top-floor landing, and the open half of the shelled house where the
  // missing slab lets the full sky down. The sun sits at [28,42,18], so every
  // metre of drop leans a shaft (-.667, -.429) in (x,z); the volumes shear with
  // it instead of hanging straight. One additive Points batch of ~70 tiny points,
  // no colliders: nothing here can block a doorway, spawn or graph lane, and the
  // minimap never sees it. updateSmoke drifts each mote on slow detuned sines.
  {
    let ms = 913377;
    const rnd = () => ((ms = (ms * 16807) % 2147483647) / 2147483647);
    const moteTint = new THREE.Color(0xffe8c4);
    const add = (x, y, z, bright) => motes.push({
      x, y, z, bright,
      ax: .03 + rnd() * .07, ay: .05 + rnd() * .1, az: .03 + rnd() * .07,
      f1: .22 + rnd() * .3, f2: .18 + rnd() * .26, f3: .16 + rnd() * .24,
      ph: rnd() * 40,
    });
    // Stairwell under `up`: no sky straight above it — the second storey covers
    // this hole — so these read as faint airborne dust around the first flight's
    // lamps rather than a beam. Dimmer, but still catching the eye at head height.
    for (let i = 0; i < 30; i++)
      add(mx + .4 + rnd() * 5.6, .35 + rnd() * (F2 - .8), mz - .6 + rnd() * 2.9, .25 + rnd() * .25);
    // The `up2` shaft: sky opening in the top roof, falling onto the F2 floor.
    // Lerp each mote between the hole's footprint and its sun-sheared shadow,
    // bright — this is the beam that should visibly carry dust.
    for (let i = 0; i < 34; i++) {
      const t = rnd();
      const y = F3 - .25 - t * (F3 - .4 - F2);
      const h = F3 - .25 - y; // metres fallen since the opening
      add(mx2 - 4.95 + 3.2 * t - .667 * h + (rnd() - .5) * .5,
        y,
        mz2 - 1.7 + 1.58 * t - .429 * h + (rnd() - .5) * .5,
        .55 + rnd() * .4);
    }
    // The shelled house: fill the open half's airspace under the missing slab,
    // rejecting the two corners still roofed. Sky-light there reads full strength.
    for (let i = 0; i < 38; i++) {
      const u = 303 + rnd() * 28, v = 218 + rnd() * 40;
      if ((u < 318.4 && v < 232.4) || (u > 321.6 && v > 239.6)) continue;
      add(p.x(u), .3 + rnd() * (H - .55), p.z(v), .4 + rnd() * .45);
    }
    // Bake the scatter into one buffer: warm sun tint per mote with its strength
    // baked into vertex colours, so additive points glow at different levels.
    const pos = new Float32Array(motes.length * 3), col = new Float32Array(motes.length * 3);
    for (let i = 0; i < motes.length; i++) {
      const m = motes[i];
      pos[i * 3] = m.x; pos[i * 3 + 1] = m.y; pos[i * 3 + 2] = m.z;
      col[i * 3] = moteTint.r * m.bright;
      col[i * 3 + 1] = moteTint.g * m.bright;
      col[i * 3 + 2] = moteTint.b * m.bright;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    let sprite = null;
    if (typeof document !== 'undefined') { // headless map checks have no canvas
      const cv = document.createElement('canvas'); cv.width = cv.height = 32;
      const cx = cv.getContext('2d'), grad = cx.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(.5, 'rgba(255,255,255,.6)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      cx.fillStyle = grad; cx.fillRect(0, 0, 32, 32);
      sprite = new THREE.CanvasTexture(cv);
    }
    moteMesh = new THREE.Points(geo, new THREE.PointsMaterial({
      size: .13, map: sprite, transparent: true, opacity: .85, vertexColors: true,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }));
    // The three volumes sit in separate rooms of two buildings; never cull the batch.
    moteMesh.frustumCulled = false;
    moteMesh.name = 'shaftMotes';
    scene.add(moteMesh);
  }
  // West house, its yard hut and the corner store.
  storey(268.6, 284, 315.6, 306.8, BLDG, [[door(300)], [door(282), win(303)], [win(295)], [door(301)]], { parapet: .4 });
  storey(268.6, 262, 283.1, 284, BLDG, [[win(276)], null, [door(272)], [door(271)]], { parapet: .4 });
  p.block(315.6, 278, 323.1, 297.4, 1.1, YARD);
  lamp(281, 295, H - .1); lamp(303, 295, H - .1); lamp(276, 273, H - .1);
  storey(211, 266, 245, 299.2, SHOP, [[], [], [], [door(276), win(290)]], { parapet: .4 }); lamp(228, 282, H - .1);
  storey(350.6, 295, 390.6, 323.7, ARC, [[], [door(380)], [door(309)], [win(315)]], { parapet: .4 }); lamp(361, 310, H - .1); lamp(381, 312, H - .1);
  // Garage house and the L-shaped block with an upper floor over the street.
  storey(533.9, 186.7, 568.1, 210.8, BLDG, [[win(551)], [door(545)], [door(203)], []], { parapet: .4 }); lamp(551, 199, H - .1);
  storey(503.1, 224.7, 531.4, 248, SHOP, [[win(517)], null, [door(238)], [door(232)]], { parapet: .4 }); lamp(517, 237, H - .1);
  const ex = p.x(531.4), ez = p.z(298), eh = [ex - 1.7, ez - 4.95, ex - .12, ez - 1.75];
  storey(499.4, 248, 531.4, 298, SHOP, [[[517, 2]], [win(515)], [door(262), win(280)], [door(282)]], { hole: eh });
  p.stairs(ex - .9, ez - 1.3, '-z', 8, F2 / 8, 1.4, YARD, 0, .45);
  storey(499.4, 248, 531.4, 298, SHOP, [[win(515)], [win(508)], [win(257), win(270), win(284)], [win(256)]], { y: F2, parapet: .5 });
  k.box(eh[0] - .06, F2 + .45, (eh[1] + eh[3]) / 2 + .1, .1, .9, 3.4, YARD);
  p.deck([[506, 256], [517, 256], [527, 256], [506, 268], [517, 268], [506, 281], [517, 281], [506, 292], [517, 292]], F2);
  for (const y of [H - .1, F3 - .1]) { lamp(512, 262, y); lamp(512, 284, y); }
  storey(531.4, 271.7, 545.4, 298, SHOP, [[], [], null, [[284, 2]]]);
  storey(545.4, 266.7, 569.4, 298, SHOP, [[door(552)], [win(557)], null, [door(290)]], { parapet: .3 });
  lamp(538, 285, H - .1); lamp(557, 283, H - .1);

  // ---- sand blown indoors: the drifts that bank against every exterior wall do
  // not stop at the thresholds. What creeps through an opening settles inside too —
  // low beds hugging the interior face of each doorway, drifted dust under the
  // ground-floor windows and mounds around the foot of each straight flight. The
  // `out` convention matches dressDoor: +1/-1 is the exterior side along world z
  // for 'x' walls and x for 'z' walls, so the interior face sits at -out; every
  // heap carries its shoulder a few centimetres into the stucco. All trim-only,
  // one instanced batch, no colliders and nothing near step-up height, so no
  // doorway, spawn or graph lane can feel it and waypoints still ground on the
  // bare floor underneath.
  {
    let ss = 51729;
    const rnd = () => ((ss = ss * 16807 % 2147483647) / 2147483647);
    const mix = hex => {
      const f = .86 + rnd() * .3, c = v => Math.max(0, Math.min(255, Math.round(v * f)));
      return (c(hex >> 16 & 255) << 16) | (c(hex >> 8 & 255) << 8) | c(hex & 255);
    };
    const driftMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: finishTexture('sand') });
    const heaps = [];
    // One settled bed: a low box yawed a hair and leaning off true so it reads as
    // drifted sediment rather than a plank propped in the doorway. The optional
    // base lifts a crest layer onto the bank underneath it.
    const bed = (cx, cz, L, D, hh, alongX, by = 0, yaw = (rnd() - .5) * .14) => heaps.push({
      x: cx, y: by + hh / 2, z: cz, w: alongX ? L : D, h: hh, d: alongX ? D : L,
      col: mix(SAND), rot: [0, yaw, (rnd() - .5) * .08],
    });
    // Heaps against one opening: a bank parallel to the wall inside it with a
    // crest settled on top and a low drift trailing off one end. Doorways get the
    // wide treatment; window sills only catch a little dust that tracks past them.
    const heap = (cAlong, lAcross, axis, w, out, door) => {
      const line = axis === 'x' ? p.z(lAcross) : p.x(lAcross); // wall-plane coordinate
      const along = axis === 'x' ? p.x(cAlong) : p.z(cAlong);  // position along that wall
      const D = door ? .7 + rnd() * .45 : .38 + rnd() * .26;
      const L = door ? w + 1 + rnd() * .9 : w + .3 + rnd() * .5;
      const o = .12 + D * .4, trail = (rnd() - .5) * L * .3; // one end trails the wind
      // The inside of the door is -out: shoulders sit off the wall plane along the
      // normal while the trail runs along the wall itself.
      const at = (d, t) => (axis === 'x' ? [along + t, line + d] : [line + d, along + t]);
      if (door) {
        const h1 = .08 + rnd() * .05; // bank .08-.13 m, crest on top reaches ~.2
        let m = at(-out * o, trail);
        bed(m[0], m[1], L, D, h1, axis === 'x');
        if (rnd() < .85) { const h2 = .04 + rnd() * .04; m = at(-out * o * .95, trail * .7); bed(m[0], m[1], L * (.4 + rnd() * .3), D * .6, h2, axis === 'x', h1); }
        if (rnd() < .35) { m = at(-out * o * .55, -trail); bed(m[0], m[1], L * .3, D * .4, .03 + rnd() * .03, axis === 'x'); }
      } else {
        let m = at(-out * o, trail);
        bed(m[0], m[1], L, D, .04 + rnd() * .025, axis === 'x');
        if (rnd() < .5) { m = at(-out * o * .7, 0); bed(m[0], m[1], w * .45, D * .5, .03 + rnd() * .03, axis === 'x'); }
      }
    };
    // Every exterior doorway of every enterable building. Doors between two indoor
    // spaces get a heap on each side; the bare walk-through gaps count as doors.
    for (const [a, b, ax, w, o] of [
      [462, 161.7, 'x', 1.6, -1], [441, 218.7, 'x', 1.6, 1],          // main building
      [180, 425.6, 'z', 1.6, -1], [196, 471.9, 'z', 1.6, 1],
      [377, 146, 'x', 1.6, 1], [134, 404.9, 'z', 1.6, 1],             // north shop + annex link
      [134, 404.9, 'z', 1.6, -1], [134, 414.2, 'z', 1.6, 1],          // ...and both faces of it
      [312, 214.2, 'x', 1.6, -1], [329, 261.7, 'x', 1.6, 1],          // shelled house
      [226, 335, 'z', 1.6, 1],
      [300, 284, 'x', 1.6, -1], [282, 306.8, 'x', 1.6, 1],            // west house
      [301, 315.6, 'z', 1.6, 1],
      [272, 268.6, 'z', 1.6, -1], [271, 283.1, 'z', 1.6, 1],          // small west house
      [276, 245, 'z', 1.6, 1],                                        // corner store
      [380, 323.7, 'x', 1.6, 1], [309, 350.6, 'z', 1.6, -1],          // arcade block
      [545, 210.8, 'x', 1.6, 1], [203, 533.9, 'z', 1.6, -1],          // garage house
      [238, 503.1, 'z', 1.6, -1], [232, 531.4, 'z', 1.6, 1],          // east shop
      [517, 248, 'x', 2, -1], [262, 499.4, 'z', 1.6, -1],             // L-block ground floor
      [282, 531.4, 'z', 1.6, 1], [282, 531.4, 'z', 1.6, -1],          // ...and the link to K
      [284, 545.4, 'z', 2, 1], [284, 545.4, 'z', 2, -1],           // ...and both faces of the bare gap on to the row houses
      [552, 266.7, 'x', 1.6, -1], [290, 569.4, 'z', 1.6, 1],          // last house on the row
    ]) heap(a, b, ax, w, o, true);
    // Ground-floor windows: dust banks along the interior wall under each sill.
    for (const [a, b, ax, w, o] of [
      [460, 218.7, 'x', 1.7, 1], [198, 425.6, 'z', 1.7, -1], [210, 425.6, 'z', 1.7, -1],
      [178, 471.9, 'z', 1.7, 1],                                       // main building
      [392, 146, 'x', 1.7, 1], [126, 367.4, 'z', 1.7, -1],             // north shop
      [247, 335, 'z', 1.7, 1], [228, 299.4, 'z', 1.7, -1], [250, 299.4, 'z', 1.7, -1], // shelled
      [303, 306.8, 'x', 1.7, 1], [295, 268.6, 'z', 1.7, -1],           // west house
      [276, 262, 'x', 1.7, -1],                                        // small west house
      [290, 245, 'z', 1.7, 1],                                         // corner store
      [315, 390.6, 'z', 1.7, 1],                                       // arcade block
      [551, 186.7, 'x', 1.7, -1],                                      // garage house
      [517, 224.7, 'x', 1.7, -1], [515, 298, 'x', 1.7, 1], [280, 499.4, 'z', 1.7, -1], // L-block
      [557, 298, 'x', 1.7, 1],                                         // last house on the row
    ]) heap(a, b, ax, w, o, false);
    // Mounds around the foot of each straight flight: beds along both flanks and a
    // low apron where the approach meets the floor.
    const stairFoot = (fx, fz, dx, dz) => {
      const px = -dz, pz = dx; // perpendicular to travel
      for (const s of [-1, 1]) {
        if (rnd() < .2) continue;
        const L = .8 + rnd() * .7, D = .5 + rnd() * .35;
        bed(fx - dx * .2 + px * s * (.85 + D * .1), fz - dz * .2 + pz * s * (.85 + D * .1),
          L, D, .06 + rnd() * .07, false, (rnd() - .5) * .5);
      }
      if (rnd() < .7) bed(fx - dx * .8, fz - dz * .8, 1.4 + rnd(), .5 + rnd() * .3,
        .04 + rnd() * .04, dx !== 0, (rnd() - .5) * .3);
    };
    stairFoot(p.x(425.6) + 1.3, p.z(161.7) + .9, 1, 0);   // main building
    stairFoot(p.x(531.4) - .9, p.z(298) - 1.3, 0, -1);    // L-block
    k.trim(scene, add => { for (const h of heaps) add(h.x, h.y, h.z, h.w, h.h, h.d, h.col, h.rot); }, driftMat);
  }

  // ---- door dressings. The gaps were clean voids with a sliver of casing; a
  // sample of doors gets wooden frames and hinge straps, one leaf hangs off its
  // lower hinge at the north shop, another stands open wedged by a crate at the
  // corner store, and the southwest yard gate is boarded shut. Frames, hinges,
  // leaves and the crate ride trim batches with no colliders, so spawns, doorways
  // and graph lanes cannot feel them; only the boarded gate's planks are solid
  // (a blocker across its opening), and the graph probe confirmed every lane
  // survives without that passage.
  const DW = 0x6a543a, DH = 0x2b2622, DLEAF = [0x7c6142, 0x8a7355, 0x6f5a40];
  const dress = [], planks = [];
  // dressDoor(centreAlong, lineAcross, axis, width, out): 'x' walls run along u at
  // plan line v with the opening centred on u; 'z' walls mirror that. `out` is
  // the exterior side (+1/-1) the leaf and straps face.
  function dressDoor(cAlong, lAcross, axis, w, out, { hinges = true, bentHinge = false } = {}) {
    const along = axis === 'x' ? p.x(cAlong) : p.z(cAlong), line = axis === 'x' ? p.z(lAcross) : p.x(lAcross);
    const hw = w / 2;
    const addD = (a, y, b, [sw, sh, sd], col, rot) => axis === 'x'
      ? dress.push({ x: a, y, z: b, w: sw, h: sh, d: sd, col, rot })
      : dress.push({ x: b, y, z: a, w: sd, h: sh, d: sw, col, rot });
    // Jambs and head jamb sit proud of both faces and swallow the old casing.
    for (const s of [-1, 1]) addD(along + s * (hw + .045), 1.17, line, [.09, 2.34, .40], DW);
    addD(along, 2.245, line, [w + .19, .09, .40], DW);
    if (!hinges) return { along, line, out, hw };
    // Hinge straps: dark iron on the exterior face by one jamb. The bent-hinge
    // variant keeps only the lower strap plus an upper one peeled off its screw.
    const hx = along - hw - .03;
    addD(hx, .38, line + out * .215, [.10, .17, .045], DH);
    if (bentHinge) addD(hx, 1.62, line + out * .16, [.10, .17, .045], DH, [out * .9, 0, .5]);
    else addD(hx, 1.72, line + out * .215, [.10, .17, .045], DH);
    return { along, line, out, hw };
  }
  dressDoor(462, 161.7, 'x', 1.6, -1); // main building, crash-square face
  dressDoor(196, 471.9, 'z', 1.6, 1);  // main building east
  const shopD = dressDoor(377, 146, 'x', 1.6, 1, { bentHinge: true });
  dressDoor(276, 245, 'z', 1.6, 1);    // corner store east, by the west spawns
  dressDoor(300, 284, 'x', 1.6, -1);   // west house north
  dressDoor(309, 350.6, 'z', 1.6, -1); // arcade west
  dressDoor(545, 210.8, 'x', 1.6, 1);  // garage house south
  dressDoor(312, 214.2, 'x', 1.6, -1); // shelled house north

  // The shop's door hung off its one surviving lower hinge after the upper
  // pair tore out: bottom edge still on the sand at the jamb, top fallen far
  // out into the lane like a ramp nobody bothered to pull down.
  {
    const { along, line, out } = shopD;
    dress.push({ x: along - .1, y: .89, z: line + out * .62, w: 1.5, h: 2.08, d: .06,
      col: DLEAF[1], rot: [.6, .25, .05] });
  }
  // The corner store's door stands open on its hinges, held by a crate wedged
  // against the free edge: swung out into the street, bottom edge on the sand.
  {
    const along = p.z(276), line = p.x(245), hw = .8;
    // Hinge end sits on the south jamb, free edge swung out into the street at
    // about 110 degrees; the crate is wedged under that free edge.
    dress.push({ x: line + .70, y: 1.06, z: along - hw - .28, w: .06, h: 2.08, d: 1.5,
      col: DLEAF[0], rot: [0, 1.95, 0] });
    // The crate's top corner lands under the door's free edge so the leaf is
    // visibly held open by it instead of just standing near it.
    dress.push({ x: line + 1.22, y: .27, z: along - 1.30, w: .56, h: .54, d: .56, col: CRATE, rot: [0, .35, 0] });
    dress.push({ x: line + 1.22, y: .56, z: along - 1.30, w: .62, h: .05, d: .62, col: DW, rot: [0, .35, 0] });
  }
  // Board the southwest yard gate shut: boards across the opening plus one
  // diagonal brace, and a solid blocker so nobody can walk through it. The probe
  // showed the graph routes every lane around this gate without losing a point.
  {
    const cx = p.x(251.8), cz = p.z(299.2);
    for (let i = 0; i < 6; i++) {
      const tone = .72 + .1 * ((i * 31) % 3);
      planks.push({ x: cx, y: .3 + i * .34, z: cz + .16, w: 2.02, h: .24, d: .05,
        col: new THREE.Color(tone, tone, tone), rot: [((i * 7919) % 5 - 2) * .008, (i % 2 ? 1 : -1) * .035, 0] });
    }
    planks.push({ x: cx, y: 1.2, z: cz + .21, w: 2.3, h: .22, d: .05, col: new THREE.Color(.62, .62, .62), rot: [0, 0, .55] });
    for (const y of [.55, 1.25, 1.95]) for (const s of [-1, 1])
      planks.push({ x: cx + s * .82, y, z: cz + .245, w: .035, h: .035, d: .02, col: new THREE.Color(0x241f19) });
    k.blocker(cx, 1.12, cz, 1.98, 2.24, .44);
  }
  k.trim(scene, add => { for (const d of dress) add(d.x, d.y, d.z, d.w, d.h, d.d, d.col, d.rot); });
  k.trim(scene, add => { for (const b of planks) add(b.x, b.y, b.z, b.w, b.h, b.d, b.col, b.rot); }, k.mat(PLY));


  // ---- interior fit-out: every enterable building gets desks, cabinets and stock racks.
  // Racks are trim-only, so they dress the rooms without ever becoming a collider.
  const TAN = 0x6e6a5c, POST = 0x6b5238;
  const goods = [0xb87a34, 0x7a8f3e, 0xa8452f, 0xc9a548];
  let rs = 987654321, gi = 0;
  const rnd = () => (rs = rs * 16807 % 2147483647) / 2147483647;
  const rackBits = [];
  const rack = (u, v, span, alongX, y0 = 0) => {
    const cx = p.x(u), cz = p.z(v);
    const n = Math.max(2, Math.round(span / 1.2) + 1);
    for (let i = 0; i < n; i++) {
      const t = -span / 2 + span * i / (n - 1);
      if (alongX) rackBits.push([cx + t, y0 + .95, cz, .07, 1.9, .3, POST]);
      else rackBits.push([cx, y0 + .95, cz + t, .3, 1.9, .07, POST]);
    }
    for (const py of [.32, .86, 1.4]) {
      if (alongX) rackBits.push([cx, y0 + py, cz, span, .05, .3, POST]);
      else rackBits.push([cx, y0 + py, cz, .3, .05, span, POST]);
      let at = -span / 2 + .1;
      while (at < span / 2 - .12) {
        if (rnd() < .22) { at += .2 + rnd() * .4; continue; }
        const bw = .16 + rnd() * .24, bh = .18 + rnd() * .26, bd = .22 + rnd() * .05;
        const color = goods[gi++ % 4];
        rackBits.push(alongX
          ? [cx + at + bw / 2, y0 + py + .025 + bh / 2, cz, bw, bh, bd, color]
          : [cx, y0 + py + .025 + bh / 2, cz + at + bw / 2, bd, bh, bw, color]);
        at += bw + .05;
      }
    }
  };
  // Main building, ground floor: computer desks on the north and east walls, a filing run
  // against the partition and stock racks along the west, east and partition walls.
  p.desk(p.x(470), p.z(169), 1, 2.4, true);
  p.desk(p.x(455), p.z(164), 2.4, 1, true);
  p.cabinet(p.x(448), p.z(190.6), 2.6, .5, TAN);
  p.desk(p.x(448), p.z(216.1), 2.2, 1, true);
  p.cabinet(p.x(470), p.z(205), .5, 2.4, OLIVE);
  rack(426.9, 176, 2.6, false);
  rack(470.9, 185, 2.4, false);
  rack(445, 192.4, 3, true);
  // Upper floor: desks against the north and west walls, cabinets along the mid walls.
  p.desk(p.x(431), p.z(164.5), 2.2, 1, true, F2);
  p.desk(p.x(469), p.z(166.5), 1, 1.8, true, F2);
  p.cabinet(p.x(437), p.z(186.3), 2.6, .5, TAN, F2);
  p.desk(p.x(427.5), p.z(210), 1, 2.2, true, F2);
  rack(452, 162.2, 2.4, true, F2);
  rack(427, 197, 2.6, false, F2);
  rack(435, 189.2, 2.6, true, F2);
  // North shop: a counter by the annex door, a computer desk in the north corner and
  // stock racks down the west, south and annex walls.
  p.desk(p.x(401), p.z(120), 1, 2.6);
  p.desk(p.x(372), p.z(111), 1, 1.8, true);
  p.cabinet(p.x(399), p.z(108.1), 2, .5, OLIVE);
  rack(368.4, 116, 2.1, false);
  rack(384.2, 144.1, 1.4, true);
  rack(409.5, 117.2, 1.8, true);
  // Corner store: the counter faces the only door, with a computer desk behind it and
  // stock down the west and south walls.
  p.desk(p.x(236), p.z(269), 1, 2.6);
  p.desk(p.x(214), p.z(280), 1, 2.2, true);
  p.cabinet(p.x(225), p.z(267.6), 2.4, .5, TAN);
  rack(212.1, 291.5, 2.4, false);
  rack(230, 298.1, 5, true);
  // Garage house: a computer desk by the north window, a workbench down the east wall,
  // a cabinet east of the south door and one crate of parts.
  p.desk(p.x(560.7), p.z(190), 2, 1, true);
  p.desk(p.x(566), p.z(203.5), 1, 3);
  p.cabinet(p.x(554.5), p.z(209.3), 2, .5, OLIVE);
  k.crate(p.x(541), p.z(192), 1, CRATE);
  rack(535.2, 192.5, 2.6, false);
  k.trim(scene, add => { for (const b of rackBits) add(b[0], b[1], b[2], b[3], b[4], b[5], b[6]); });

  // ---- angled arcade: a colonnade along the front of a closed block
  const yaw = -Math.atan2(300.5 - 281.7, 443.1 - 375.1), ac = Math.cos(yaw), as = Math.sin(yaw);
  const ax = p.x(406.9), az = p.z(300.1);
  const aw = (x, z) => [ax + x * ac + z * as, az - x * as + z * ac];
  p.turnedBox(ax, az, 16.5, 4.6, 4.3, yaw, ARC, 0, .4);
  for (let i = 0; i < 7; i++) p.turnedBox(...aw(-7.8 + i * 2.6, -5.2), .5, 3, .5, yaw, ARC, 0, 1);
  p.turnedBox(...aw(0, -3.8), 16.5, .3, 3.5, yaw, ARC, 3, .6);
  const arcade = new THREE.Group();
  arcade.position.set(ax, 0, az); arcade.rotation.y = yaw;
  const span = new THREE.Shape();
  span.moveTo(-1.05, .7); span.lineTo(-1.05, 0); span.bezierCurveTo(-.7, .85, .7, .85, 1.05, 0); span.lineTo(1.05, .7); span.closePath();
  const arches = new THREE.InstancedMesh(new THREE.ExtrudeGeometry(span, { depth: .44, bevelEnabled: false, curveSegments: 16 }), k.mat(ARC), 6);
  for (let i = 0; i < 6; i++) arches.setMatrixAt(i, new THREE.Matrix4().setPosition(-6.5 + i * 2.6, 2.32, -5.42));
  arches.castShadow = arches.receiveShadow = true;
  arcade.add(arches);
  k.trim(arcade, add => {
    add(0, 3.36, -5.5, 16.7, .14, .3, 0x92754d); add(0, 4.68, 0, 16.8, .2, 4.6, 0x92754d);
    for (let i = 0; i < 7; i++) { add(-7.8 + i * 2.6, .15, -5.2, .66, .3, .66, 0x907448); add(-7.8 + i * 2.6, 2.3, -5.2, .64, .1, .64, 0x907448); }
    for (let i = 0; i < 6; i++) {
      add(-6.5 + i * 2.6, 1.1, -2.17, 1.1, 2.2, .05, i % 2 ? 0x496764 : 0x62432d); add(-6.5 + i * 2.6, 2.28, -2.2, 1.4, .14, .14, 0x907448);
      add(-6.5 + i * 2.6, 4, -2.17, .9, .7, .05, 0x302e2a);
    }
  });
  scene.add(arcade);
  // ---- tarps strung between the arches: one canvas panel per bay, pegged to the
  // column caps under the arch band and sagging belly-first toward the square; in
  // bay four the wind has torn the lower cloth away and a tail still hangs from the
  // top rope alone. Every tarp vertex stays above head clearance (lowest >= 2.35 m)
  // and nothing here adds a collider, so doorways, spawns and graph lanes are
  // untouched by construction.
  {
    const hasTarpDoc = typeof document !== 'undefined';
    let tarpMat;
    if (hasTarpDoc) {
      // One 1024x256 atlas for both canvas halves: the left is plain sun-bleached
      // weave, the right carries a sewn-in patch and a faded market-stripe remnant
      // along its hem. Canvas y=0 is the cloth's top edge (hem stitches).
      const cv = document.createElement('canvas');
      cv.width = 1024; cv.height = 256;
      const c2 = cv.getContext('2d');
      let ts = 17; // every speckle/streak draws three values from hash(ts++)
      // The square-facing side of the colonnade never sees the sun (it faces away),
      // so the cloth is lit by hemisphere light only: keep the canvas on the bright
      // end and the weathering overlays light, or it reads as a black hole.
      c2.fillStyle = '#c6b491'; c2.fillRect(0, 0, 1024, 256);
      c2.fillStyle = '#cfbd99'; c2.fillRect(512, 0, 512, 256);
      for (let y = 0; y < 256; y += 2) { c2.fillStyle = 'rgba(120,102,70,.05)'; c2.fillRect(0, y, 1024, 1); }
      for (let x = 3; x < 1024; x += 8 + (hash(ts++) * 6 | 0)) // vertical slubs in the weave
        for (let sk = 0; sk < 2; sk++) {
          c2.fillStyle = `rgba(116,98,66,${(.03 + hash(ts++) * .04).toFixed(3)})`;
          c2.fillRect(x, hash(ts++) * 190, 1, 14 + (hash(ts++) * 46 | 0));
        }
      for (let f = 0; f < 9; f++) { // fold shadows running the length of the cloth
        const fx = 20 + f * 115 + (hash(ts++) - .5) * 70, fw = 8 + hash(ts++) * 18;
        c2.fillStyle = 'rgba(112,94,64,.05)'; c2.fillRect(fx, 0, fw, 256);
        c2.fillStyle = 'rgba(238,228,202,.06)'; c2.fillRect(fx + fw, 0, 4, 256);
      }
      // Grey-green weather stains where the rain has run down.
      for (let bl = 0; bl < 14; bl++) {
        c2.fillStyle = `rgba(136,136,110,${(.04 + hash(ts++) * .05).toFixed(3)})`;
        c2.beginPath();
        c2.ellipse(hash(ts++) * 1024, 40 + hash(ts++) * 180, 14 + hash(ts++) * 40, 8 + hash(ts++) * 26, 0, 0, Math.PI * 2);
        c2.fill();
      }
      // Faded market stripes near the bottom of the right half; grime washes over them.
      for (let st = 0; st < 10; st++) {
        c2.fillStyle = st % 2 ? 'rgba(168,92,74,.26)' : 'rgba(92,116,100,.2)';
        c2.fillRect(540 + st * 52, 186, 40, 70);
      }
      const gr = c2.createLinearGradient(0, 150, 0, 256);
      gr.addColorStop(0, 'rgba(96,80,56,0)'); gr.addColorStop(1, 'rgba(92,74,50,.3)');
      c2.fillStyle = gr; c2.fillRect(0, 150, 1024, 106);
      for (let sp = 0; sp < 900; sp++) { // sun-bleach and dirt speckles
        c2.fillStyle = `rgba(${130 + (hash(ts++) * 50 | 0)},${108 + (hash(ts++) * 40 | 0)},${74 + (hash(ts++) * 30 | 0)},${(.04 + hash(ts++) * .07).toFixed(3)})`;
        c2.fillRect(hash(ts++) * 1024, hash(ts++) * 256, 1 + (hash(ts++) * 2 | 0), 1);
      }
      const patch = (px, py, pw, ph, col, tilt) => { // sewn-on cloth with a stitch border
        c2.save(); c2.translate(px + pw / 2, py + ph / 2); c2.rotate(tilt);
        c2.fillStyle = col; c2.fillRect(-pw / 2, -ph / 2, pw, ph);
        c2.strokeStyle = 'rgba(66,52,34,.75)'; c2.lineWidth = 2; c2.setLineDash([7, 6]);
        c2.strokeRect(-pw / 2 + 3, -ph / 2 + 3, pw - 6, ph - 6);
        c2.restore(); c2.setLineDash([]);
      };
      patch(596, 92, 138, 92, '#b3a17d', -.04);
      patch(786, 168, 92, 62, '#bfad86', .05);
      // Two widths of canvas sewn together mid-panel: seam plus stitch rows.
      c2.strokeStyle = 'rgba(70,56,38,.4)'; c2.lineWidth = 1.5;
      for (const sy of [88, 148]) {
        c2.beginPath(); c2.moveTo(0, sy); c2.lineTo(1024, sy); c2.stroke();
        c2.setLineDash([6, 5]);
        c2.beginPath(); c2.moveTo(0, sy + 4); c2.lineTo(1024, sy + 4); c2.stroke();
        c2.setLineDash([]);
      }
      c2.fillStyle = 'rgba(70,56,38,.55)'; c2.fillRect(0, 3, 1024, 2); // top rope hem seam
      c2.strokeStyle = 'rgba(64,52,36,.7)'; c2.lineWidth = 1.5; c2.setLineDash([7, 5]);
      c2.beginPath(); c2.moveTo(0, 10); c2.lineTo(1024, 10); c2.stroke(); c2.setLineDash([]);
      tarpMat = new THREE.MeshLambertMaterial({ map: new THREE.CanvasTexture(cv), side: THREE.DoubleSide, vertexColors: true });
      // The colonnade's square-facing side is permanent shade (the sun never touches
      // this face), so a little emissive stands in for ambient bounce; without it the
      // canvas reads as a black hole from the square.
      tarpMat.emissive.setHex(0x1f1a12);
    } else tarpMat = new THREE.MeshLambertMaterial({ color: 0xc6b491, side: THREE.DoubleSide, vertexColors: true });
    // One merged mesh for all six panels plus the torn tail: 3 rows per column
    // (top rope, middle, bottom hem), quads between adjacent columns.
    const pos = [], uvs = [], ind = [], cols = [];
    const NX = 13, ROWS = 3;
    for (let i = 0; i < 6; i++) {
      const b0 = pos.length / 3; // this bay's first vertex, globally numbered
      const vAt = (j, r) => b0 + j * ROWS + r;
      const x0 = -7.8 + i * 2.6 + .22, x1 = x0 + 2.16; // pegged just inside the column faces
      const yA = 2.84 + (hash(i * 97 + 13) - .5) * .07, yB = 2.84 + (hash(i * 97 + 29) - .5) * .07;
      const sagMid = 2.40 + hash(i * 97 + 41) * .06;   // belly depth of the bottom hem
      const edgeGap = .12 + hash(i * 97 + 53) * .05;   // cloth width where it meets the pegs
      const bow = .05 + hash(i * 97 + 67) * .06;       // outward swell at midspan
      const topSag = .02 + hash(i * 97 + 71) * .03;    // rope dips a hair between pegs
      const flare = .03 + hash(i * 97 + 83) * .05;     // extra outward tilt of the hem
      const torn = i === 3;                            // this bay's lower cloth is gone
      const bayT = .86 + hash(i * 17 + 3) * .24;       // per-bay tone so panels differ
      const uBase = (i % 2 ? .5 : 0) + .05, uSpan = .40;
      const skip = j => torn && j >= 4 && j <= 8;      // the hole left by the tear
      for (let j = 0; j <= NX; j++) {
        const s = j / NX, w4 = 4 * s * (1 - s);
        const x = x0 + (x1 - x0) * s;
        const zc = -5.55 - bow * w4 + (hash(i * 131 + j * 3) - .5) * .02;
        const ty = yA + (yB - yA) * s - topSag * w4;
        let by = (yA - edgeGap) + ((yB - edgeGap) - (yA - edgeGap)) * s
          + (sagMid - ((yA + yB) / 2 - edgeGap)) * w4 + (hash(i * 131 + j * 7) - .5) * .03 * w4;
        if (torn && (j === 3 || j === 10)) by += (hash(991 + j) - .5) * .14; // ragged tear points
        const my = (ty + by) / 2 + (hash(i * 131 + j * 11) - .5) * .04 * w4;
        const vt = bayT * (1 + (hash(i * 131 + j * 5) - .5) * .08);
        pos.push(x, ty, zc, x, my, zc - .01 * w4, x, by, zc - flare * w4);
        const u = uBase + s * uSpan;
        uvs.push(u, .97, u, .52, u, .04);
        cols.push(vt, vt, vt, vt, vt, vt, vt, vt, vt); // one triple per row vertex
      }
      for (let j = 0; j < NX; j++) {
        if (skip(j)) continue;
        for (let r = 0; r < ROWS - 1; r++) {
          const a = vAt(j, r), b = vAt(j + 1, r), c = vAt(j + 1, r + 1), d = vAt(j, r + 1);
          ind.push(a, b, c, a, c, d);
        }
      }
      if (torn) { // the tail: still tacked along the top rope, tip torn and wind-blown
        const base = pos.length / 3, NF = 4;
        for (let kf = 0; kf <= NF; kf++) {
          const s = (5 + kf * (NF - 1) / NF) / NX, w4 = 4 * s * (1 - s);
          const x = x0 + (x1 - x0) * s;
          const zc = -5.55 - bow * w4 + (hash(i * 131 + Math.round(s * NX) * 3) - .5) * .02;
          const ty = yA + (yB - yA) * s - topSag * w4;
          const hang = .14 + hash(701 + i * 23 + kf * 7) * .26;      // ragged tip depth
          const lean = .10 + hash(733 + i * 29 + kf * 5) * .05;      // how far it blows out
          pos.push(x, ty, zc, x, (ty + ty - hang) / 2, zc - lean * .45, x, ty - hang, zc - lean);
          const u = uBase + s * uSpan;
          uvs.push(u, .96, u, .62, u, .30);
          cols.push(bayT, bayT, bayT, bayT, bayT, bayT, bayT, bayT, bayT);
        }
        for (let kf = 0; kf < NF; kf++)
          for (let r = 0; r < ROWS - 1; r++) {
            const a = base + kf * ROWS + r, b = base + (kf + 1) * ROWS + r;
            ind.push(a, b, b + 1, a, b + 1, a + 1);
          }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    geo.setIndex(ind);
    geo.computeVertexNormals();
    const tarpMesh = new THREE.Mesh(geo, tarpMat);
    tarpMesh.castShadow = tarpMesh.receiveShadow = true;
    tarpMesh.userData.tarp = true;
    arcade.add(tarpMesh);
    k.trim(arcade, add => { // the pegs holding every corner down to the columns
      for (let i = 0; i < 6; i++) {
        const yA = 2.84 + (hash(i * 97 + 13) - .5) * .07, yB = 2.84 + (hash(i * 97 + 29) - .5) * .07;
        add(-7.8 + i * 2.6 + .22, yA - .05, -5.52, .09, .12, 0x453a2e);
        add(-7.8 + (i + 1) * 2.6 - .22, yB - .05, -5.52, .09, .12, 0x453a2e);
      }
    });
  }

  // ---- street clutter. The true-flagged cars are burnt hulks — soot-shelled,
  // sagging-roofed cover left behind where people fled; one was abandoned at
  // the southwest crossroads so its hulk plugs the corner where the north-south
  // lane meets the main street. Unflagged cars keep their paint.
  const OCH = 0x8a6a4a, GRY = 0x8a8478, BLU = 0x5d7280;
  for (const [u, v, a, c, burnt] of [[320, 130, -.8, GRY], [365, 240, .45, OCH, true], [512, 171.7, .75, BLU],
    [483, 208, .05, GRY, true], [588, 190.5, .7, OCH], [494.4, 316.7, .9, GRY], [592, 245.5, 0, BLU],
    [478, 269, -.8, OCH, true], [444.4, 250.5, 1.15, GRY], [350, 326, .85, OCH, true]]) p.car(p.x(u), p.z(v), a, c, { burnt });
  for (const [u, v, a] of [[466.9, 246, .25], [432.4, 273, .1], [481.9, 158.5, 1.35], [573, 169.7, -1.1], [568, 164, -.4], [588.6, 291.7, -1.2],
    [575, 306.7, -.35], [577.6, 322.5, 0], [555, 326.2, .6], [534.4, 324.2, .25], [318, 336.7, .4]])
    p.turnedBox(p.x(u), p.z(v), .5, .95, 2.1, -a, 0xa39a88, 0, .45);
  // ---- market stalls: six canopied tables under striped canvas awnings, with
  // goods heaped on every counter and piled at its feet, cargo crates stacked
  // behind the rows and a hand-painted placard on each front. All woodwork and
  // produce ride one trim batch; only the awnings, placards and the arcade
  // notices are separate meshes, so dressing the stalls costs barely more draw
  // calls than the bare boxes did. North of the square the two rows sit in the
  // alleys behind them; at the north end the pair faces the road with a garage
  // wall at its back, so their crates pile at the ends of the row instead.
  const hasDoc = typeof document !== 'undefined';
  const stalls = [[449, 229, 0x3e6a4a, 0, 0], [456, 229, 0xb0433a, 0, .08], [300, 318, 0xb0433a, 0, 0],
    [309, 318, 0x3e6a4a, 0, .08], [548, 180, 0xb0433a, Math.PI, 0], [562, 180, 0x3a5a78, Math.PI, 0]];
  let sSeed = 424242;
  const srnd = () => ((sSeed = sSeed * 16807 % 2147483647) / 2147483647);
  // Striped canvas: cream ground banded with the stall colour down the slope,
  // plus weave lines and sun-bleach specks. One material per awning colour.
  const stripeMats = new Map();
  const stripeMat = hex => {
    if (stripeMats.has(hex)) return stripeMats.get(hex);
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    if (hasDoc) {
      const css = '#' + new THREE.Color(hex).getHexString();
      const canvas = document.createElement('canvas');
      canvas.width = 256; canvas.height = 128;
      const ctx = canvas.getContext('2d');
      for (let i = 0; i < 12; i++) {
        ctx.fillStyle = i % 2 ? '#e4d9bd' : css;
        ctx.fillRect(i * 256 / 12, 0, 256 / 12 + 1, 128);
      }
      for (let y = 0; y < 128; y += 3) { ctx.fillStyle = 'rgba(96,78,54,.07)'; ctx.fillRect(0, y, 256, 1); }
      for (let i = 0; i < 260; i++) {
        ctx.fillStyle = `rgba(122,100,70,${(.04 + srnd() * .07).toFixed(3)})`;
        ctx.fillRect(srnd() * 256, srnd() * 128, 2, 1);
      }
      mat.map = new THREE.CanvasTexture(canvas);
    } else mat.color.setHex(hex);
    stripeMats.set(hex, mat);
    return mat;
  };
  // One sloped canopy with a sagging middle and a valance hanging off the front
  // edge, shared by all six stalls: u runs across the stripes, v down the slope.
  // Front is +z before the stall's own rotation.
  const awnGeo = (() => {
    const rows = [[-.75, 2.5], [-.3, 2.36], [.25, 2.21], [.8, 2.06], [.84, 1.72]], W = 2.44;
    const pos = [], uv = [], idx = [];
    rows.forEach(([z, y], r) => {
      for (const x of [-W / 2, W / 2]) { pos.push(x, y, z); uv.push(x < 0 ? 0 : 1, r / 4); }
    });
    for (let r = 0; r < 4; r++) idx.push(r * 2, r * 2 + 1, r * 2 + 2, r * 2 + 1, r * 2 + 3, r * 2 + 2);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  })();
  const signGeo = new THREE.PlaneGeometry(1.24, .6);
  // Hand-painted placards: cream board, colour border, tilted brush lettering
  // and a price line, weathered with specks and chipped corner nails.
  const signNames = [['FRESH DATES', '5 RIYAL / KG'], ['SPICE BAZAAR', 'WEIGHTS & MEASURES'],
    ['OLIVES IN OIL', 'JARS · BY THE DOZEN'], ['GRAIN & BEANS', 'FRESH MILLED'],
    ['TEA AND SUGAR', 'AND MINT LEAVES'], ['CLOTH AND ROPE', 'MEASURED AT COUNTER']];
  const signTex = i => {
    if (!hasDoc) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#e8ddc0';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = '#7a4a2c';
    ctx.lineWidth = 10;
    ctx.strokeRect(14, 14, 484, 228);
    ctx.translate(256, 118);
    ctx.rotate(-.02);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#8c3a24';
    ctx.font = 'italic bold 58px Georgia';
    ctx.fillText(signNames[i][0], 0, -34, 440);
    ctx.fillStyle = '#3f4a36';
    ctx.font = 'bold 34px Georgia';
    ctx.fillText(signNames[i][1], 0, 44, 420);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let n = 0; n < 140; n++) {
      ctx.fillStyle = `rgba(110,86,58,${(.05 + srnd() * .09).toFixed(3)})`;
      ctx.fillRect(srnd() * 512, srnd() * 256, 3, 2);
    }
    for (const [x, y] of [[20, 20], [488, 20], [20, 232], [488, 232]]) {
      ctx.fillStyle = 'rgba(60,44,30,.5)';
      ctx.fillRect(x - 4, y - 4, 10, 10);
    }
    return new THREE.CanvasTexture(canvas);
  };
  const stallBits = [];
  for (let si = 0; si < stalls.length; si++) {
    const [u, v, c, rot, lift] = stalls[si];
    const px = p.x(u), pz = p.z(v);
    k.box(px, .5, pz, 1.9, 1, .9, 0x8f6a4a);
    // Local stall frame: +z is the open front; a stall turned to face the other
    // way mirrors both axes so goods, sign and awning all turn with it.
    const W2 = (lx, lz) => rot ? [px - lx, pz - lz] : [px + lx, pz + lz];
    const add = (a, b, cc, d, e, f, g) => { const [X, Z] = W2(a, b); stallBits.push([X, cc, Z, d, e, f, g]); };
    // Poles: the rear pair carries the high edge of the slope (raised with any
    // canopy lift so the cloth still meets its poles), the front the low.
    for (const sx of [-1, 1]) {
      add(sx, -.7, (2.5 + lift) / 2, .09, 2.5 + lift, .09, 0x6b4a30);
      add(sx, .7, 1.0, .09, 2.0, .09, 0x6b4a30);
    }
    // Battens across the counter front so the big face reads as joinery.
    for (const bx of [-.6, 0, .6]) add(bx, .47, .5, .1, .96, .04, 0x7a5a3c);
    // Goods on the counter: open crates, trays with their produce proud, sacks
    // stood upright and low heaps, all different shapes and tones.
    const tone = [0xb87a34, 0x7a8f3e, 0xa8452f, 0xc9a548, 0x8a6a3a, 0x6a7f3a];
    for (let i = 0; i < 6; i++) {
      const x = -.78 + i * .31, t = srnd();
      if (t < .34) add(x, 0, 1.14, .28, .28, .5, tone[(i + si) % 6]);
      else if (t < .62) {
        add(x, 0, 1.06, .3, .1, .55, 0x9a7a4a);
        add(x, 0, 1.18, .24, .16, .48, tone[(i + si + 1) % 6]);
      } else if (t < .82) add(x, -.05, 1.21, .22, .42, .3, 0x8f7a50);
      else {
        add(x, .08, 1.07, .3, .14, .34, tone[(i + si) % 6]);
        add(x + .06, -.06, 1.2, .2, .14, .26, tone[(i + si + 2) % 6]);
      }
    }
    // Goods at the feet under the counter: a slatted crate with its contents
    // showing, sacks stacked against a leg and one crate on its side.
    add(-.9, .75, .16, .6, .32, .4, 0x8a6a42);
    add(-.9, .75, .42, .5, .24, .32, tone[(si + 3) % 6]);
    add(.55, -.75, .18, .5, .36, .44, 0x9a8a62);
    add(.62, -.7, .51, .42, .3, .4, 0xb0a078);
    add(1.0, .3, .2, .44, .4, .46, 0x7a6a4a);
    // Placard hung high on two posts so it clears the goods on the counter; the
    // posts and board back ride in the trim batch, only the painted face is a mesh.
    for (const sx of [-.85, .85]) add(sx, .95, 1.15, .06, 2.3, .06, 0x6b4a30);
    add(0, .98, 1.95, 1.3, .66, .05, 0x7a5c3a);
    if (hasDoc) {
      const awn = new THREE.Mesh(awnGeo, stripeMat(c));
      awn.position.set(px, lift, pz);
      awn.rotation.y = rot;
      awn.castShadow = true;
      scene.add(awn);
      const tex = signTex(si);
      if (tex) {
        const [X, Z] = W2(0, 1.04);
        const face = new THREE.Mesh(signGeo, new THREE.MeshLambertMaterial({ map: tex }));
        face.position.set(X, 1.95, Z);
        face.rotation.y = rot;
        scene.add(face);
      }
    }
  }
  k.trim(scene, add => { for (const b of stallBits) add(b[0], b[1], b[2], b[3], b[4], b[5], b[6]); });
  // Cargo crates stacked behind the rows: weathered shipping crates two high at
  // most, so nothing new reads on the minimap or blocks a lane.
  const crateTints = [0x6a7058, 0x8a5a40, 0x586066, 0x7a6a4a];
  let csSeed = 99;
  const cRnd = () => ((csSeed = csSeed * 16807 % 2147483647) / 2147483647);
  const crateStack = (x, z, hs) => {
    let y = 0;
    for (const h of hs) {
      p.container(x, z, (cRnd() - .5) * .14, crateTints[csSeed % 4], { len: .8 + cRnd() * .3, h, y });
      csSeed += 7;
      y += h;
    }
  };
  crateStack(3.6, -5.7, [.58, .5]); crateStack(5.9, -5.5, [.62]);
  crateStack(-31, 14.85, [.58, .5]); crateStack(-28.2, 15.3, [.62]);
  crateStack(23.6, -15.6, [.58, .5]); crateStack(31.5, -15.7, [.58, .5]);
  // ---- paved plaza at the approach: cracked tile over packed sand in front of the
  // main building's south face, tiles missing where feet and wheels wore through,
  // free edges snapped ragged back into raw sand, windblown drifts filling the grout
  // lines. Floor dressing only: two trim batches (tile finish, plain sand), no
  // colliders and nothing tall enough to show on the minimap or ground a waypoint.
  {
    let ps = 51277;
    const prnd = () => ((ps = ps * 16807 % 2147483647) / 2147483647);
    const X0 = -6, X1 = 10.5, Z0 = -6.97, Z1 = 4, PITCH = 1.26, TILE = 1.2, TH = .05;
    const tiles = [], drifts = [];
    const mix = (hex, f) => {
      const c = v => Math.max(0, Math.min(255, Math.round(v * f)));
      return (c(hex >> 16 & 255) << 16) | (c(hex >> 8 & 255) << 8) | c(hex & 255);
    };
    const ncx = Math.floor((X1 - X0) / PITCH), nrz = Math.floor((Z1 - Z0) / PITCH);
    // trim batches use a plain BoxGeometry, whose per-face UVs would squeeze the
    // six-metre tile texture into each slab; clone it at quarter repeat so the
    // paver pattern keeps its true scale and grout lines meet across slabs. White
    // base materials let each instance colour carry the tone on its own.
    const tileTex = finishTexture('tile').clone();
    tileTex.repeat.set(.25, .25);
    const tileRelief = reliefTexture('tile').clone();
    tileRelief.repeat.set(.25, .25);
    const paveMat = new THREE.MeshPhongMaterial({ color: 0xffffff, map: tileTex, normalMap: tileRelief, shininess: 12, specular: 0x070706 });
    const driftMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: finishTexture('sand') });
    const tile = (x, z, w, d, rot) =>
      tiles.push([x, TH / 2 + (prnd() - .5) * .014, z, w, TH, d, mix(0xa39478, .86 + prnd() * .34), rot]);
    for (let ci = 0; ci < ncx; ci++) for (let cj = 0; cj < nrz; cj++) {
      const cx = X0 + PITCH * (ci + .5), cz = Z0 + PITCH * (cj + .5);
      const wx = TILE, wz = TILE;
      let ox = cx, oz = cz;
      const roll = prnd();
      if (roll < .07) { // missing tile: sunken sand shows through the hole
        drifts.push([cx, .017, cz, wx - .26, .034, wz - .26, mix(SAND, .78)]);
        continue;
      }
      const yaw = (prnd() - .5) * .06, tilt = [(prnd() - .5) * .04, 0, (prnd() - .5) * .04];
      if (cj === nrz - 1 || ci === 0 || ci === ncx - 1) { // free edge: slabs snapped short or gone
        if (prnd() < .14) continue;
        if (prnd() < .5) {
          const s = .1 + prnd() * .3;
          if (ci === 0) { ox += s / 2; } else if (ci === ncx - 1) { ox -= s / 2; } else oz += s / 2;
          // two stacked slabs at a slight yaw so the lip reads as blown sand, not a plank
          const lip = (x, z, w, d) => {
            drifts.push([x, .02, z, w, .04, d, mix(SAND, .88 + prnd() * .1), [0, (prnd() - .5) * .1, 0]]);
            drifts.push([x + (prnd() - .5) * .12, .026, z + (prnd() - .5) * .12, w * .6, .052, d * .6, mix(SAND, .94), [0, (prnd() - .5) * .16, 0]]);
          };
          if (ci === 0) lip(ox - wx / 2 - .22, oz, .44, wz + .18);
          else if (ci === ncx - 1) lip(ox + wx / 2 + .22, oz, .44, wz + .18);
          else lip(ox, oz + wz / 2 + .22, wz + .18, .44);
        }
      }
      if (prnd() < .16) { // cracked across one grain into settled fragments
        const alongX = prnd() < .5, n = prnd() < .3 ? 3 : 2;
        for (let q = 0; q < n; q++) {
          const f0 = q / n + .02, f1 = (q + 1) / n - .02;
          if (alongX) tile(ox + (f0 + f1 - 1) / 2 * wx, oz + (prnd() - .5) * .06, (f1 - f0) * wx, wz - .04,
            [tilt[0] + (prnd() - .5) * .05, yaw, tilt[2]]);
          else tile(ox + (prnd() - .5) * .06, oz + (f0 + f1 - 1) / 2 * wz, wx - .04, (f1 - f0) * wz,
            [tilt[0], yaw, tilt[2] + (prnd() - .5) * .05]);
        }
      } else tile(ox, oz, wx, wz, [tilt[0], yaw, tilt[2]]);
    }
    for (let i = 0; i < 12; i++) { // drifts heaped along the grout lines
      const cx = X0 + PITCH * (1 + Math.floor(prnd() * (ncx - 2)) + .5), cz = Z0 + PITCH * (1 + Math.floor(prnd() * (nrz - 2)) + .5);
      if (prnd() < .5) drifts.push([cx, .03, cz + PITCH / 2, PITCH * (1.4 + prnd()), .05, .2, mix(SAND, .86 + prnd() * .18), [0, (prnd() - .5) * .05, 0]]);
      else drifts.push([cx + PITCH / 2, .03, cz, .2, .05, PITCH * (1.4 + prnd()), mix(SAND, .86 + prnd() * .18), [0, (prnd() - .5) * .05, 0]]);
    }
    for (let i = 0; i < 4; i++) { // tiles that rolled off the edge onto the sand
      tile(X0 + .5 + prnd() * (X1 - X0 - 1), Z1 - .4 + prnd() * 1.6, TILE, TILE,
        [(prnd() - .5) * .12, prnd() * Math.PI, (prnd() - .5) * .12]);
    }
    k.trim(scene, add => { for (const t of tiles) add(...t); }, paveMat);
    k.trim(scene, add => { for (const d of drifts) add(...d); }, driftMat);
  }
  // ---- street furniture on the square: benches, two dumpsters, a leaning news
  // stand and four planters dressing the crash-side plaza edge and the sand strip
  // along the arcade front, in the desert palette of the arena constants. The whole
  // kit rides one shadowed instanced batch (a single draw call); every collider
  // stays low - seat height for benches and planters, knee height for the skips -
  // so no doorway, spawn hull or graph lane is pinched and nothing new reads on
  // the minimap.
  {
    let fs = 31337;
    const rnd = () => ((fs = (fs * 16807) % 2147483647) / 2147483647);
    const WOOD = 0x9c7c52, WOODD = 0x6b4a30, IRON = 0x4a4438, STEEL = 0x5a6248,
          PAPER = 0xcfc6ae, RUST = 0x7c4a33, SOIL = 0x6f5a3e, STRAW = 0xb09a62;
    // Tone jitter: repeated slats, ribs and paper sheets sit at slightly
    // different exposures so no two read as one printed copy.
    const tone = (hex, f) => {
      const c = v => Math.max(0, Math.min(255, Math.round(v * f)));
      return (c(hex >> 16 & 255) << 16) | (c(hex >> 8 & 255) << 8) | c(hex & 255);
    };
    const FURN = [];
    // Local metre frame -> world, the same transform plot() lays structures down:
    // a prop's own +x is its long axis, its sitters face local +z.
    const frame = (cx, cz, ry) => {
      const c = Math.cos(ry), s = Math.sin(ry);
      return (lx, y, lz, w, h, d, col, rot = null) => FURN.push({
        x: cx + lx * c + lz * s, y, z: cz - lx * s + lz * c, w, h, d, c: col,
        rot: rot ? [rot[0], ry + (rot[1] || 0), rot[2] || 0] : [0, ry, 0],
      });
    };
    // Axis-aligned hull of a yawed rectangle, for the blockers below.
    const hull = (ry, hl, hd) => {
      const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
      return [c * hl + s * hd, s * hl + c * hd];
    };
    // ---- benches: iron side frames carrying three wood seat slats and two back
    // slats; the west pair faces the wreck line, the arcade pair sits in front of
    // the colonnade with its backs to the columns.
    const bench = (cx, cz, ry) => {
      const F = frame(cx, cz, ry);
      for (const e of [-.84, .84]) {
        F(e, .23, .19, .05, .46, .07, IRON);                       // front leg
        F(e, .49, -.2, .06, .98, .07, tone(IRON, 1.15 + rnd() * .2)); // back post
      }
      F(0, .43, 0, 1.74, .05, .07, IRON);                           // seat rail
      for (let j = 0; j < 3; j++)
        F(0, .475, (j - 1) * .16, 1.86, .05, .13, tone(WOOD, .92 + rnd() * .18));
      for (let j = 0; j < 2; j++)
        F(0, .74 + j * .19, -.27, 1.86, .12, .05, tone(WOOD, .92 + rnd() * .18), [-.1, 0, 0]);
      const [hx, hz] = hull(ry, .95, .3);
      k.blocker(cx, .25, cz, hx * 2, .5, hz * 2);
    };
    bench(-6.9, .9, -Math.PI / 2 + .05); bench(-6.6, -2.1, -Math.PI / 2 - .04);
    bench(-5.2, 5.5, -.71); bench(-11.6, 4.2, -1.84);
    // ---- dumpsters on the crash side: skid runners, a ribbed steel body with a
    // dented lid and rust blooming up from the sand line. The hull stops at knee
    // height so corridor rays glide over it even though the bin blocks bodies.
    const skip = (cx, cz, ry) => {
      const F = frame(cx, cz, ry);
      for (const e of [-.33, .33]) F(0, .06, e, 1.82, .12, .16, IRON);   // skids
      F(0, .53, 0, 1.7, .82, .88, tone(STEEL, .9 + rnd() * .1));          // body
      for (const y of [.27, .47, .67]) for (const e of [-.45, .45])
        F(0, y, e, 1.72, .05, .03, tone(STEEL, .78 + rnd() * .16));       // side ribs
      for (const e of [-.85, .85]) F(e, .45, 0, .03, .6, .74, tone(STEEL, .8 + rnd() * .15));
      F((rnd() - .5) * .08, .97, (rnd() - .5) * .06, 1.78, .06, .92,
        tone(STEEL, 1.04 + rnd() * .1), [.04, 0, .03]);                    // dented lid
      for (let i = 0; i < 6; i++) {                                        // rust blooms
        const side = rnd() < .5 ? -.448 : .448;
        F((rnd() - .5) * 1.5, .18 + rnd() * .58, side, .12 + rnd() * .2,
          .08 + rnd() * .14, .02, tone(RUST, .75 + rnd() * .5), [0, 0, (rnd() - .5) * .3]);
      }
      const [hx, hz] = hull(ry, .93, .48);
      k.blocker(cx, .3, cz, hx * 2, .6, hz * 2);
    };
    skip(-15.8, -4.2, .32); skip(-19.6, -7.6, -.55);
    // ---- the leaning news stand on the soft sand at the crash-side plaza edge:
    // wood sides and a counter, a tilted rack of papers over it, a plank sign hung
    // crooked above, one roof plank slipped off and papers blown loose in front.
    // It has settled into the sand at a tilt with drift mounds packed against its
    // sunk corner; its hull stays low so no corridor ray clips it.
    const kiosk = (cx, cz, ry) => {
      const F0 = frame(cx, cz, ry), lean = -.1;
      // Every piece leans with its height and sinks with its base, so the stand
      // tips into soft sand rather than perching straight on it.
      const F = (lx, y, lz, w, h, d, col, rot = null) =>
        F0(lx, y - .05, lz + lean * y, w, h, d, col, rot ? [rot[0] + lean, rot[1], rot[2]] : [-lean, 0, 0]);
      for (const e of [-.72, .72]) F(e, .62, -.04, .06, 1.24, .6, tone(WOODD, .9 + rnd() * .15));
      F(0, .66, -.31, 1.5, 1.2, .05, tone(WOODD, 1.05 + rnd() * .1));      // back against the wall
      F(0, .92, .1, 1.56, .05, .62, tone(WOOD, .95 + rnd() * .12));        // counter
      F(0, .85, .4, 1.56, .1, .04, WOODD);                                 // counter lip
      F(0, .3, -.04, 1.44, .05, .5, tone(WOODD, 1.1 + rnd() * .1));        // lower shelf
      for (let i = 0; i < 3; i++)                                          // paper stacks on the counter
        F((i - 1) * .5 + (rnd() - .5) * .1, .985 + i * .022, .16, .4, .045 + i * .008, .3,
          tone(PAPER, .9 + rnd() * .15), [0, (rnd() - .5) * .5, 0]);
      F(0, 1.24, -.06, 1.42, .04, .5, tone(WOODD, .95 + rnd() * .1), [.85, 0, 0]); // tilted rack
      for (let r = 0; r < 3; r++) for (let cix = 0; cix < 6; cix++) {       // sheets on the rack
        const t = -.17 + r * .16;
        F((cix - 2.5) * .22 + (rnd() - .5) * .03, 1.24 + Math.cos(.85) * t + .035,
          -.06 + Math.sin(.85) * t, .32, .015, .22, tone(PAPER, .86 + rnd() * .2), [.85, 0, (rnd() - .5) * .06]);
      }
      for (const e of [-.6, .6]) F(e, 1.55, .1, .04, .62, .04, WOODD);     // sign posts
      F(0, 1.8, .1, 1.3, .3, .05, tone(WOODD, 1.1), [0, 0, .05]);          // crooked sign board
      F(.02, 1.8, .135, 1.16, .2, .012, tone(PAPER, 1.05));                // its painted face
      F(.95, .03, .75, 1.3, .05, .24, tone(WOODD, 1.15), [.05, 1.25, .06]); // roof plank slipped off
      for (let i = 0; i < 6; i++)                                          // papers blown loose in front
        F((rnd() - .5) * 1.9, .024, .55 + rnd() * .75, .3, .018, .22,
          tone(PAPER, .88 + rnd() * .18), [rnd() * .08, rnd() * Math.PI, rnd() * .08]);
      F(-.4, .1, .62, .3, .018, .22, tone(PAPER, 1.0), [-1.05, .5, 0]);    // one standing half-up
      F0(-.45, .03, -.6, 1.1, .07, .4, tone(SAND, .8), [0, .1, 0]);        // drifts packed against the sunk corner
      F0(.35, .025, -.68, .7, .06, .34, tone(SAND, .72), [0, -.2, 0]);
      const [hx, hz] = hull(ry, .78, .45);
      k.blocker(cx, .45, cz, hx * 2, .9, hz * 2);
    };
    kiosk(-7.2, -5.8, 1.72);
    // ---- planters: stucco pots with a rim, dry soil and a tuft of wind-straight
    // straw; the one by the west plaza edge has had its straw picked clean.
    const planter = (cx, cz, bare) => {
      FURN.push({ x: cx, y: .2, z: cz, w: .8, h: .4, d: .8, c: tone(BLDG, .92 + rnd() * .1), rot: [0, rnd(), 0] });
      FURN.push({ x: cx, y: .43, z: cz, w: .92, h: .07, d: .92, c: tone(BLDG, 1.1 + rnd() * .08), rot: [0, rnd(), 0] });
      FURN.push({ x: cx, y: .4, z: cz, w: .7, h: .05, d: .7, c: SOIL, rot: [0, rnd(), 0] });
      if (!bare) for (let i = 0; i < 9; i++) {
        const h = .4 + rnd() * .5;
        FURN.push({ x: cx + (rnd() - .5) * .56, y: .42 + h / 2, z: cz + (rnd() - .5) * .56, w: .035, h, d: .035,
          c: tone(STRAW, .75 + rnd() * .45), rot: [(rnd() - .5) * .8, rnd() * Math.PI, (rnd() - .5) * .8] });
      }
      k.blocker(cx, .25, cz, .92, .5, .92);
    };
    planter(-6.6, 3.4, false); planter(7.7, -6.4, false);
    planter(1.6, 3.9, false); planter(-9.2, -4.6, true);
    // One instanced batch for the whole kit: casts and receives shadow like the
    // palm court dressing, and its instance colours carry every wood, steel and
    // paper tone on the shared grain material.
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), k.mat(0xffffff), FURN.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(),
          pv = new THREE.Vector3(), sv = new THREE.Vector3();
    for (let i = 0; i < FURN.length; i++) {
      const f = FURN[i];
      mesh.setMatrixAt(i, m4.compose(pv.set(f.x, f.y, f.z), q.setFromEuler(eu.set(f.rot[0], f.rot[1], f.rot[2], 'YXZ')), sv.set(f.w, f.h, f.d)));
      mesh.setColorAt(i, new THREE.Color(f.c));
    }
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false; // instances span the square; cull on nothing
    scene.add(mesh);
  }
  // ---- arcade notices: weathered paper posted along the colonnade — market
  // days and prices on the shopfront shutters, water rations taped to two
  // column faces and one end of the block, so the walkways read as commerce.
  // Quads parented to the arcade group: no collider and no trim entries.
  const border = (ctx, w, h) => { ctx.strokeStyle = '#6a4a30'; ctx.lineWidth = 8; ctx.strokeRect(14, 14, w - 28, h - 28); };
  const marketSheet = (ctx, w, h) => {
    border(ctx, w, h);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#8c3a24';
    ctx.font = 'italic bold 64px Georgia';
    ctx.fillText('MARKET DAYS', w / 2, h * .24, w - 70);
    ctx.fillStyle = '#3f4a36';
    ctx.font = 'bold 38px Georgia';
    ctx.fillText('THURSDAY & SUNDAY', w / 2, h * .46, w - 90);
    ctx.font = 'italic 32px Georgia';
    ctx.fillText('all stalls open till dusk', w / 2, h * .68, w - 100);
    ctx.strokeStyle = 'rgba(63,74,54,.45)';
    ctx.lineWidth = 3;
    for (const y of [.83, .92]) { ctx.beginPath(); ctx.moveTo(w * .15, h * y); ctx.lineTo(w * .85, h * y); ctx.stroke(); }
  };
  const priceList = (ctx, w, h) => {
    border(ctx, w, h);
    ctx.fillStyle = '#8c3a24';
    ctx.textAlign = 'center';
    ctx.font = 'italic bold 46px Georgia';
    ctx.fillText('THE LIST', w / 2, h * .11, w - 60);
    const rows = [['dates', '5'], ['sugar', '4'], ['tea leaf', '6'], ['salt cake', '2']];
    for (let r = 0; r < rows.length; r++) {
      const [name, price] = rows[r], y = h * (.25 + .18 * r);
      ctx.fillStyle = '#3f4a36';
      ctx.font = 'bold 30px Georgia';
      ctx.textAlign = 'left';
      ctx.fillText(name, w * .15, y);
      const after = w * .15 + ctx.measureText(name).width + 12;
      ctx.strokeStyle = 'rgba(63,74,54,.4)';
      ctx.lineWidth = 3;
      ctx.setLineDash([4, 6]);
      ctx.beginPath(); ctx.moveTo(after, y - 8); ctx.lineTo(w * .85 - 20, y - 8); ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = 'right';
      ctx.fillText(price, w * .85, y);
    }
  };
  const shopHours = (ctx, w, h) => {
    border(ctx, w, h);
    ctx.fillStyle = '#8c3a24';
    ctx.textAlign = 'center';
    ctx.font = 'italic bold 56px Georgia';
    ctx.fillText('OPEN TILL SUNSET', w / 2, h * .42, w - 60);
    ctx.fillStyle = '#3f4a36';
    ctx.font = 'bold 30px Georgia';
    ctx.fillText('cash or barter · no credit after noon', w / 2, h * .74, w - 50);
  };
  const waterNote = (ctx, w, h) => {
    border(ctx, w, h);
    ctx.fillStyle = '#8c3a24';
    ctx.textAlign = 'center';
    ctx.font = 'italic bold 72px Georgia';
    ctx.fillText('WATER', w / 2, h * .26, w - 60);
    ctx.fillStyle = '#3f4a36';
    ctx.font = 'bold 38px Georgia';
    ctx.fillText('DAWN & DUSK', w / 2, h * .5, w - 60);
    ctx.strokeStyle = 'rgba(63,74,54,.45)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 5; i++) {
      ctx.beginPath(); ctx.moveTo(w * .2, h * (.62 + .06 * i)); ctx.lineTo(w * .8, h * (.62 + .06 * i)); ctx.stroke();
    }
  };
  const noteTex = (w, h, paint) => {
    if (!hasDoc) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#e7dcbe';
    ctx.fillRect(0, 0, w, h);
    paint(ctx, w, h);
    for (let i = 0; i < 130; i++) {
      ctx.fillStyle = `rgba(118,94,64,${(.05 + srnd() * .09).toFixed(3)})`;
      ctx.fillRect(srnd() * w, srnd() * h, 3, 2);
    }
    return new THREE.CanvasTexture(canvas);
  };
  const noteGeo = new THREE.PlaneGeometry(1, 1);
  const notice = (tex, x, y, z, rotY, w, h) => {
    if (!tex) return;
    const m = new THREE.Mesh(noteGeo, new THREE.MeshLambertMaterial({ map: tex }));
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    m.scale.set(w, h, 1);
    arcade.add(m);
  };
  const sheet = noteTex(512, 384, marketSheet), list = noteTex(360, 520, priceList);
  const hours = noteTex(512, 336, shopHours), water = noteTex(384, 504, waterNote);
  // Local arcade coords: shop shutters face the colonnade at z=-2.3, columns
  // stand at x=-7.8+i*2.6 with their open-side faces at z=-5.45.
  notice(sheet, -6.5, 1.5, -2.36, Math.PI, .72, .54);
  notice(list, -1.3, 1.62, -2.36, Math.PI, .5, .72);
  notice(hours, 3.9, 1.5, -2.36, Math.PI, .64, .42);
  notice(water, -2.6, 1.6, -5.47, Math.PI, .38, .5);
  notice(water, 5.2, 1.55, -5.47, Math.PI, .38, .5);
  notice(sheet, 8.27, 1.6, -.4, Math.PI / 2, .6, .45);
    // ---- town signs: a timber gate straddling the west end of the main street and
    // hand-painted placards over the shop doors, so the town names itself where
    // people walk in. Posts, boards and cleats ride one trim batch; the only meshes
    // are the painted faces, and nothing here carries a collider.
    {
      const signBits = [];
      const add = (x, y, z, w, h, d, c) => signBits.push([x, y, z, w, h, d, c]);
      // Gate at the junction of the main street and the north-south lane: posts just
      // outside the road edges, plank and cap rail between them, board bottom kept
      // above head height so nobody walks into it.
      const gx = p.x(334), gzN = 14.9, gzS = 20.7;
      for (const gz of [gzN, gzS]) add(gx, 1.5, gz, .2, 3, .2, 0x6b4a30);
      add(gx, 2.55, (gzN + gzS) / 2, .14, .9, gzS - gzN + .2, 0x7a5c3a);
      add(gx, 3.12, (gzN + gzS) / 2, .2, .14, gzS - gzN + .5, 0x6b4a30);
      // Painted faces: weathered planks with the town name in hand lettering, one
      // quad per side of the plank so both ends of the street read it correctly.
      const gateTex = () => {
        if (!hasDoc) return null;
        const canvas = document.createElement('canvas');
        canvas.width = 1024; canvas.height = 168;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#8a6742';
        ctx.fillRect(0, 0, 1024, 168);
        // Plank grain along the board and two dark seams where it was jointed.
        for (let i = 0; i < 90; i++) {
          ctx.strokeStyle = `rgba(74,52,32,${(.06 + srnd() * .1).toFixed(3)})`;
          ctx.lineWidth = 1 + srnd() * 2;
          const y = srnd() * 168;
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1024, y + (srnd() - .5) * 6); ctx.stroke();
        }
        for (const x of [340, 684]) { ctx.fillStyle = 'rgba(58,40,24,.55)'; ctx.fillRect(x, 0, 3, 168); }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.translate(512, 78);
        ctx.rotate(-.012);
        ctx.fillStyle = '#42291a';
        ctx.font = 'bold 84px Georgia';
        ctx.fillText("CHINOOK'S REST", 0, 0, 880);
        ctx.strokeStyle = 'rgba(66,41,26,.5)';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-392, 46); ctx.lineTo(392, 46); ctx.stroke();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        for (let i = 0; i < 120; i++) {
          ctx.fillStyle = `rgba(70,50,32,${(.06 + srnd() * .1).toFixed(3)})`;
          ctx.fillRect(srnd() * 1024, srnd() * 168, 4, 2);
        }
        for (const x of [26, 998]) {
          ctx.fillStyle = 'rgba(40,28,18,.6)';
          ctx.fillRect(x - 5, 73, 10, 10);
        }
        return new THREE.CanvasTexture(canvas);
      };
      const gtex = gateTex();
      if (gtex) {
        for (const [nx, rot] of [[1, Math.PI / 2], [-1, -Math.PI / 2]]) {
          const face = new THREE.Mesh(new THREE.PlaneGeometry(gzS - gzN + .1, .86),
            new THREE.MeshLambertMaterial({ map: gtex }));
          face.position.set(gx + nx * .075, 2.55, (gzN + gzS) / 2);
          face.rotation.y = rot;
          scene.add(face);
        }
      }
      // Shop placards over five doors along the lanes that actually get walked:
      // the corner store by the west spawns, two shops down the east street and
      // three facing the main street or its side lanes. Board on the trim, face a
      // quad only; wall faces sit .12 off the plan line, so board centre .155 out
      // and the painted face a hair proud of it. Width runs along whichever axis
      // the wall is tangent to.
      const shops = [
        { name: 'GENERAL STORES', sub: 'PROVISIONS OF ALL KINDS', x: p.x(245), z: p.z(276), nx: 1 },
        { name: 'BAKERY', sub: 'DATE LOAVES · FLAT BREAD', x: p.x(499.4), z: p.z(262), nx: -1 },
        { name: 'DRY GOODS & TIN', sub: 'HARDWARE AND CLOTH', x: p.x(380), z: p.z(323.7), nz: 1 },
        { name: 'FUEL & OIL', sub: 'LAMP FUEL · GREASE', x: p.x(551), z: p.z(210.8), nz: 1 },
        { name: 'MILL & SALT', sub: 'FLOUR STONE-GROUND', x: p.x(503.1), z: p.z(238), nx: -1 },
      ];
      const placardTex = (name, sub) => {
        if (!hasDoc) return null;
        const canvas = document.createElement('canvas');
        canvas.width = 640; canvas.height = 288;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#e8ddc0';
        ctx.fillRect(0, 0, 640, 288);
        ctx.strokeStyle = '#7a4a2c';
        ctx.lineWidth = 10;
        ctx.strokeRect(16, 16, 608, 256);
        ctx.translate(320, 132);
        ctx.rotate(-.02);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#8c3a24';
        ctx.font = 'italic bold 64px Georgia';
        ctx.fillText(name, 0, -44, 540);
        ctx.fillStyle = '#3f4a36';
        ctx.font = 'bold 36px Georgia';
        ctx.fillText(sub, 0, 48, 520);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        for (let i = 0; i < 130; i++) {
          ctx.fillStyle = `rgba(110,86,58,${(.05 + srnd() * .09).toFixed(3)})`;
          ctx.fillRect(srnd() * 640, srnd() * 288, 3, 2);
        }
        for (const [x, y] of [[24, 24], [616, 24], [24, 264], [616, 264]]) {
          ctx.fillStyle = 'rgba(60,44,30,.5)';
          ctx.fillRect(x - 4, y - 4, 10, 10);
        }
        return new THREE.CanvasTexture(canvas);
      };
      for (const s of shops) {
        const nx = s.nx || 0, nz = s.nz || 0;
        add(s.x + nx * .155, 2.6, s.z + nz * .155, nx ? .07 : 1.8, .8, nz ? .07 : 1.8, 0x7a5c3a);
        if (!hasDoc) continue;
        const face = new THREE.Mesh(new THREE.PlaneGeometry(1.72, .74),
          new THREE.MeshLambertMaterial({ map: placardTex(s.name, s.sub) }));
        face.position.set(s.x + nx * .2, 2.6, s.z + nz * .2);
        face.rotation.y = Math.atan2(nx, nz);
        scene.add(face);
      }
      k.trim(scene, add => { for (const b of signBits) add(b[0], b[1], b[2], b[3], b[4], b[5], b[6]); });
    }
  for (const [u, v, s] of [[338, 153, 1], [309, 178, 1.2], [315, 181, .9], [425, 133, 1.2], [431, 131, 1], [465, 114, 1.1], [573, 131, 1.3], [579, 141, 1.1],
    [640, 164, 1.3], [646, 170, 1], [263, 256, 1.2], [291, 252, 1], [312, 375, 1.2], [320, 383, 1], [401, 360, 1.2], [396, 352, .9], [538, 218, 1.1],
    [562, 240, 1.1], [540, 258, 1.2], [574, 250, 1], [523, 195, 1.1], [306, 222, .9], [444, 170, 1], [466, 212, 1], [507, 230, .9],
    [656, 220, 1.2], [600, 320, 1.1], [620, 220, 1], [308, 252, .8], [386, 116, 1.1], [398, 112, 1], [562, 275, 1.1], [360, 302, 1]]) k.crate(p.x(u), p.z(v), s, CRATE);
  for (const [u, v] of [[329, 185], [331, 188], [382, 270], [430, 236], [474, 224], [604, 182], [642, 224], [220, 340], [404, 262], [346, 334], [486, 300], [525, 214]]) k.barrel(p.x(u), p.z(v));
  // ---- fuel depot in the service yard behind the garage house's FUEL & OIL door
  // and the south shops' back doors: two pale-to-rust cisterns on their cradles,
  // one drum rolled onto its side with the spill still staining the sand beneath,
  // and rust-streaked drums ringed along the walls clear of every doorway lane.
  // Only the standing tanks carry colliders (p.tank blocks them itself); the
  // fallen tank, the decorative drums and every stain are dressing the graph
  // never sees, so no spawn hull, doorway or nav lane can be pinched by them.
  {
    k.finish('enamel', 0x93684e, 0x7c6a58);
    p.tank(p.x(544.9), p.z(227.5), 3.6, 1.0, 0x9b9a8c);
    p.tank(p.x(558.1), p.z(228.3), 3.0, .9, 0x93684e);
    // The rolled cistern: same drum, bands and valve as the standing ones, lying
    // in the sand a shade sunk under its own weight. No collider of any kind.
    const fx = p.x(540.6), fz = p.z(241.2), fyaw = -.55;
    const fg = new THREE.Group();
    fg.position.set(fx, 0, fz); fg.rotation.y = fyaw;
    const fb = new THREE.Mesh(new THREE.CylinderGeometry(.95, .95, 3.4, 28), k.mat(0x7c6a58));
    fb.rotation.z = Math.PI / 2; fb.position.y = .85;
    fb.castShadow = fb.receiveShadow = true;
    fg.add(fb);
    for (const s of [-1.0, 1.0]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(.98, .98, .12, 28), k.mat(0x4d4d46));
      band.rotation.z = Math.PI / 2; band.position.set(s, .85, 0);
      fg.add(band);
    }
    k.trim(fg, add => {
      add(-1.2, 1.78, 0, .16, .4, .16, 0x4d4d46);    // valve stub, still upright
      add(-1.2, 1.99, 0, .34, .06, .06, 0x4d4d46);   // its handle bar
    });
    scene.add(fg);
    // Rust-streaked drums along the north and east walls: decorative only, so
    // each keeps its lathe finish but adds no blocker.
    for (const [u, v, c] of [[553.4, 215.9, 0x8a4a35], [557.3, 216.4, 0x4e6572],
      [561.1, 215.9, 0x7a5a3c], [565.0, 216.4, 0x8a4a35],
      [566.3, 236.9, 0x4e6572], [565.8, 242.0, 0x8a4a35],
      [562.0, 244.2, 0x7a5a3c], [565.8, 244.2, 0x4e6572]])
      k.barrel(p.x(u), p.z(v), c, { block: false });
    // Drip stains as one instanced disc batch: the spill field under the fallen
    // drum, pools under both standing tanks and a weep pool at every drum.
    const stains = [
      [fx + .3, fz + .2, 2.2, 1.5, fyaw], [fx, fz, 1.4, .9, fyaw],
      [p.x(544.9), p.z(227.5), 1.2, 1.9, .3], [p.x(544.9), p.z(223.0), .45, .6, 0],
      [p.x(544.9), p.z(232.1), .45, .6, 0],
      [p.x(558.1), p.z(228.3), 1.0, 1.6, -.2], [p.x(558.1), p.z(226.6), .4, .55, 0],
      [p.x(553.4), p.z(218.6), .4, .55, 0], [p.x(557.3), p.z(219.0), .4, .55, 0],
      [p.x(561.1), p.z(218.6), .4, .55, 0], [p.x(565.0), p.z(219.0), .4, .55, 0],
      [p.x(563.7), p.z(236.9), .4, .55, 0], [p.x(563.2), p.z(242.0), .4, .55, 0],
      [p.x(562.0), p.z(241.6), .4, .55, 0], [p.x(565.8), p.z(241.6), .4, .55, 0],
    ];
    const sim = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0x453627 }), stains.length);
    stains.forEach(([x, z, sx, sz, ry], i) => sim.setMatrixAt(i, new THREE.Matrix4().compose(
      new THREE.Vector3(x, .02 + i * .004, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry),
      new THREE.Vector3(sx, 1, sz))));
    sim.receiveShadow = true; scene.add(sim);
    // Drip streaks weep down the two walls the depot hugs: thin proud boxes on one
    // trim batch, rust under the drums and oil-black where the spill ran.
    k.trim(scene, add => {
      for (const [u, h, c] of [[554.3, 1.6, 0x59351f], [558.6, 1.9, 0x241d16], [562.4, 1.4, 0x59351f]])
        add(p.x(u), h / 2 + .05, p.z(211.3), .08, h, .04, c);
      for (const [u, h, c] of [[562.0, 1.5, 0x59351f], [565.8, 1.7, 0x241d16], [558.3, 1.2, 0x59351f]])
        add(p.x(u), h / 2 + .05, p.z(246.1), .08, h, .04, c);
    });
  }
  k.box(p.x(415), .45, p.z(228), 2, .9, 1.4, 0x9a8a70); k.box(p.x(372), .4, p.z(204), 1.6, .8, 1.3, 0x9a8a70);
  k.sandbags(p.x(610), .5, p.z(300), 3, 1, .8, 0x9a8a62); k.sandbags(p.x(330), .5, p.z(304), 2.6, 1, .8, 0x9a8a62);
  const PALMS = [[611, 227.5, 7], [633.5, 282, 7.6], [618, 303, 6.6], [638, 313, 7.2], [610.6, 260.5, 6.8], [643, 244, 7.4]];
  // the mid-court palm snapped years ago; its cracked planter below tells the same story
  PALMS.forEach(([u, v, h], i) => i === 1 ? p.deadPalm(p.x(u), p.z(v)) : p.palm(p.x(u), p.z(v), h));
  for (const [u, v] of [[617, 236], [628, 262], [646, 292], [626, 312], [640, 262]]) p.shrub(p.x(u), p.z(v));

  // ---- palm court dressing. The far-east court was six palms on bare sand;
  // stone-rimmed planters take their bases, a slatted timber pergola throws shade
  // over the middle of the court with one corner broken and canvas still hung
  // from it, benches sit in that shade around a dry fountain, and the wind has
  // left fronds, planks and pebbles scattered across everything. None of it
  // carries a collider: props are low or strung overhead, so no spawn hull,
  // doorway or graph lane can be pinched by the dressing — same rule as the
  // drifts below.
  {
    let seedC = 20261228;
    const rnd = () => ((seedC = (seedC * 16807) % 2147483647) / 2147483647);
    // Instanced box batch that casts shadows, unlike the plain trim batches.
    const shaded = pieces => {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), k.mat(0xffffff), pieces.length);
      const m = new THREE.Matrix4();
      for (let i = 0; i < pieces.length; i++) {
        const { x, y, z, w, h, d, c, rot } = pieces[i];
        mesh.setMatrixAt(i, rot
          ? m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'YXZ')), new THREE.Vector3(w, h, d))
          : m.makeScale(w, h, d).setPosition(x, y, z));
        mesh.setColorAt(i, new THREE.Color(c));
      }
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
    };
    const WOOD = [], STONE = [];
    const wood = 0x8a7048, wood2 = 0x6e5836, stone = 0xb09c7c, soilC = 0x6f5a3e, stemC = 0x7d6a45;
    // ---- pergola over the middle of the court: four posts, two beams on each
    // axis, slats laid across them with holes where pieces have gone missing.
    const post = (x, z, tilt) => WOOD.push({ x, y: 1.15, z, w: .2, h: 2.3, d: .2, c: wood2, rot: [0, 0, tilt] });
    post(41.2, -.6, .05); post(46.6, -.6, -.03); post(41.2, 5.8, -.04);
    WOOD.push({ x: 46.6, y: .5, z: 5.8, w: .2, h: 1.0, d: .2, c: wood2 });   // stump of the broken SE post
    WOOD.push({ x: 47.9, y: .14, z: 7.0, w: .2, h: 1.5, d: 1.3, c: wood2, rot: [0, .8, 1.45] }); // its fallen top in the sand
    WOOD.push({ x: 43.9, y: 2.32, z: -.6, w: 6.0, h: .16, d: .15, c: wood });  // beams north and south
    WOOD.push({ x: 43.9, y: 2.3, z: 5.8, w: 6.0, h: .16, d: .15, c: wood });
    WOOD.push({ x: 41.2, y: 2.28, z: 2.6, w: .15, h: .15, d: 6.7, c: wood });  // rafters west and east
    WOOD.push({ x: 46.6, y: 2.26, z: 2.6, w: .15, h: .15, d: 6.7, c: wood, rot: [0, 0, .05] });
    for (let z = -.3, i = 0; z < 6.1; z += .58, i++) {                       // slats across the beams
      if (rnd() < .26 || (z > 4.7 && rnd() < .5)) continue;
      WOOD.push({ x: 43.9 + (rnd() - .5) * .2, y: 2.42 + rnd() * .02, z, w: 5.6, h: .06, d: .3, c: i % 2 ? wood : wood2 });
    }
    // ---- benches in the shade, facing each other across the fountain; seat
    // runs along x, dir puts the back on the -z (dir -1) or +z side.
    const bench = (cx, cz, dir) => {
      for (const e of [-.78, .78]) {
        WOOD.push({ x: cx + e, y: .22, z: cz, w: .13, h: .44, d: .42, c: wood2 });
        WOOD.push({ x: cx + e, y: .68, z: cz + dir * .27, w: .1, h: .52, d: .09, c: wood2 });
      }
      for (let j = 0; j < 3; j++)
        WOOD.push({ x: cx, y: .47, z: cz + (j - 1) * .17, w: 1.86, h: .05, d: .15, c: wood });
      for (let j = 0; j < 2; j++)
        WOOD.push({ x: cx, y: .8 + j * .2, z: cz + dir * .3, w: 1.86, h: .11, d: .05, c: wood, rot: [-dir * .12, 0, 0] });
    };
    bench(43.0, -.1, -1); bench(42.9, 5.2, 1);
    // one bench came apart; its slats lie where it fell by the broken post
    WOOD.push({ x: 46.9, y: .06, z: -2.2, w: 1.8, h: .06, d: .16, c: wood, rot: [0, .5, .06] });
    WOOD.push({ x: 46.5, y: .05, z: -2.7, w: 1.86, h: .05, d: .15, c: wood2, rot: [0, 1.2, -.1] });
    WOOD.push({ x: 47.3, y: .2, z: -2.9, w: .13, h: .44, d: .42, c: wood2, rot: [0, .5, .3] });
    // ---- scattered boards and crates' remains around the court edges
    const planks = (x, z, n) => {
      for (let i = 0; i < n; i++) {
        const a = rnd() * 6.28, r = rnd() * .9;
        WOOD.push({ x: x + Math.cos(a) * r, y: .04 + rnd() * .03, z: z + Math.sin(a) * r,
          w: .7 + rnd() * .9, h: .05, d: .12 + rnd() * .06, c: rnd() < .5 ? wood : wood2,
          rot: [(rnd() - .5) * .2, a, (rnd() - .5) * .3] });
      }
    };
    planks(41.6, -1.8, 4); planks(45.9, 6.6, 3); planks(40.0, 8.0, 3); planks(48.8, 6.2, 3);
    // ---- stone-rimmed planters around the palm bases; the one by the south-east
    // palm cracked and spilled its soil when the rim gave way.
    const planter = (x, z, broken) => {
      STONE.push({ x, y: .2, z: z - 1.09, w: 2.34, h: .4, d: .16, c: stone });
      STONE.push({ x, y: .2, z: z + 1.09, w: 2.34, h: .4, d: .16, c: stone });
      if (!broken) STONE.push({ x: x - 1.09, y: .2, z, w: .16, h: .4, d: 2.02, c: stone });
      STONE.push(broken
        ? { x: x + 1.09, y: .09, z: z - .5, w: .16, h: .18, d: 1.0, c: stone }
        : { x: x + 1.09, y: .2, z, w: .16, h: .4, d: 2.02, c: stone });
      STONE.push({ x, y: broken ? .08 : .15, z, w: 1.9, h: broken ? .16 : .3, d: 1.9, c: soilC });
      if (broken) {
        STONE.push({ x: x + 1.7, y: .08, z: z + .5, w: .16, h: .4, d: .8, c: stone, rot: [0, .4, 1.5] }); // fallen rim piece
        for (let i = 0; i < 3; i++)
          WOOD.push({ x: x + 1.9 + rnd() * .8, y: .05, z: z + rnd() * .8 - .2, w: .06, h: .5 + rnd() * .4, d: .06, c: stemC, rot: [rnd() * .6 - .3, rnd() * 6.28, rnd() * .6 - .3] });
      } else {
        // a few dead stems left standing in the untouched soil
        for (let i = 0, n = 2 + Math.floor(rnd() * 2); i < n; i++) {
          const h = .45 + rnd() * .5;
          WOOD.push({ x: x + (rnd() - .5) * 1.5, y: .26 + h / 2, z: z + (rnd() - .5) * 1.5, w: .05, h, d: .05, c: stemC, rot: [(rnd() - .5) * .6, rnd() * 6.28, (rnd() - .5) * .6] });
        }
      }
    };
    // the six palms get planters from the same plan coordinates they were planted at;
    // the second one — by the snapped mid-court palm — cracked and spilled when its rim gave way
    PALMS.forEach(([u, v], i) => planter(p.x(u), p.z(v), i === 1));
    // ---- the dry fountain in the middle of the shade: a stone ring with a dry,
    // stained floor and rubble the wind has blown into it over the years.
    const basinMat = k.mat(0xa9997a).clone();
    basinMat.side = THREE.DoubleSide;
    const basin = new THREE.Mesh(new THREE.LatheGeometry(
      [[0, 0], [1.35, 0], [1.35, .5], [1.05, .5], [1.05, .14], [0, .14]].map(([r, y]) => new THREE.Vector2(r, y)), 28), basinMat);
    basin.position.set(43.2, 0, 2.6);
    basin.castShadow = basin.receiveShadow = true;
    scene.add(basin);
    const stain = new THREE.Mesh(new THREE.CircleGeometry(1.02, 20).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0x75604c }));
    stain.position.set(43.2, .145, 2.6);
    scene.add(stain);
    for (let i = 0; i < 5; i++) {                                    // rubble inside the basin
      const a = rnd() * 6.28, r = rnd() * .75;
      STONE.push({ x: 43.2 + Math.cos(a) * r, y: .18 + rnd() * .08, z: 2.6 + Math.sin(a) * r,
        w: .1 + rnd() * .16, h: .08 + rnd() * .1, d: .1 + rnd() * .14, c: stone, rot: [rnd() * .5 - .25, a, rnd() * .5 - .25] });
    }
    // ---- canvas still hung from the pergola lines: two flags fraying into ragged
    // column ends, bowing slightly where the wind still finds them.
    const cloth = new THREE.MeshLambertMaterial({ color: 0xcbb98f, side: THREE.DoubleSide });
    const sagCloth = (fn, nu, nv) => {
      const pos = [], uv = [], idx = [];
      for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
        pos.push(...fn(i / nu, j / nv)); uv.push(i / nu, j / nv);
      }
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
        const a = i * (nv + 1) + j;
        idx.push(a, a + nv + 1, a + 1, a + 1, a + nv + 1, a + nv + 2);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      return geo;
    };
    const flag = mesh => { mesh.castShadow = true; scene.add(mesh); };
    // east flag hangs from the east rafter; its torn hem stays above head clearance
    // so nobody sprints through it at eye level
    flag(new THREE.Mesh(sagCloth((u, v) => {
      const z = .3 + u * 2.8, len = .12 + .26 * Math.abs(Math.sin(u * 13.7));
      return [46.45 + Math.sin(v * Math.PI) * .09 * Math.sin(u * 7 + 1) + v * v * .05, 2.18 - v * len, z];
    }, 10, 6), cloth));
    // north flag sags under the north beam between its hung ends
    flag(new THREE.Mesh(sagCloth((u, v) => {
      const x = 41.8 + u * 1.6, len = .12 + .24 * Math.abs(Math.sin(u * 11.3 + 2));
      return [x, 2.25 - Math.sin(u * Math.PI) * .07 - v * len, -.42 + Math.sin(v * Math.PI) * .05];
    }, 8, 6), cloth));
    // ---- wind has piled the sand against everything standing in the court
    const domeGeo = new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    const domes = [[40.7, -6.15, 1.5, .3], [42.4, 11.6, 1.3, .26], [47.1, 13.8, 1.3, .26],
      [47.6, 8.7, 1.8, .36], [43.1, 1.35, 1.1, .2], [46.9, -2.0, 1.0, .2], [44.6, 6.9, 1.2, .2], [42.5, 4.5, 1.0, .14]];
    const domeMesh = new THREE.InstancedMesh(domeGeo, k.mat(0xc4a172), domes.length);
    const dm = new THREE.Matrix4();
    for (let i = 0; i < domes.length; i++) {
      const [x, z, rx, h] = domes[i];
      domeMesh.setMatrixAt(i, dm.makeScale(rx, h, rx).setPosition(x, -.03, z));
    }
    domeMesh.receiveShadow = true;
    scene.add(domeMesh);
    // ---- dead fronds fallen from the crowns, lying where the wind dropped them
    const frondDead = p.leaf.clone();
    frondDead.color.setHex(0x9c8756);
    const fallen = new THREE.InstancedMesh(p.frond, frondDead, 18);
    const pose = new THREE.Object3D();
    pose.rotation.order = 'YXZ';
    let fi = 0;
    for (const [u, v] of PALMS) {
      for (let i = 0; i < 3; i++) {
        const a = rnd() * 6.28, r = 1.6 + rnd() * 1.4;
        pose.position.set(p.x(u) + Math.cos(a) * r, .12 + rnd() * .16, p.z(v) + Math.sin(a) * r);
        pose.rotation.set(0, a + (rnd() - .5) * 1.6, -.2 + rnd() * .5);
        pose.scale.setScalar(.38 + rnd() * .2);
        pose.updateMatrix();
        fallen.setMatrixAt(fi++, pose.matrix);
      }
    }
    fallen.castShadow = true; fallen.frustumCulled = false;
    scene.add(fallen);
    // ---- pebbles the wind sorted out of the sand across the whole court
    const pebs = [];
    const pebC = [0x9b8c72, 0x8a7a62, 0xa99a80, 0x6e5f4a];
    for (let i = 0; i < 64; i++) {
      pebs.push({ x: 38.8 + rnd() * 12, y: .02 + rnd() * .04, z: -5.5 + rnd() * 20,
        w: .07 + rnd() * .1, h: .04 + rnd() * .05, d: .07 + rnd() * .1, c: pebC[Math.floor(rnd() * pebC.length)],
        rot: [rnd() * .4 - .2, rnd() * 6.28, rnd() * .4 - .2] });
    }
    // ---- one drum rolled clear of the depot runs and left on its rim
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(.37, .37, 1.05, 18), k.mat(0x8a4a35));
    drum.position.set(39.9, .34, 4.9);
    drum.rotation.order = 'YXZ';
    drum.rotation.set(0, 1.2, Math.PI / 2);
    drum.castShadow = drum.receiveShadow = true;
    scene.add(drum);
    shaded(WOOD); shaded(STONE); shaded(pebs);
  }

  // ---- water tower landmark on the east approach: the tallest thing in town.
  // Sited on open sand between the court palms and the sp spawn strip so its drum
  // rides above every roofline down the street axis from both spawn clusters; the
  // four legs take colliders of their own footprint so nobody walks through the
  // steel, standing clear of every graph lane and seed.
  p.waterTower(47, 4);
  for (const a of [-1.6, 1.6]) for (const b of [-1.6, 1.6])
    k.blocker(47 + a, 6, 4 + b, .25, 12, .25);

    // ---- street lighting: weathered iron lamp posts along the main street's open
  // shoulder, the arcade front and three corners of the crash-side square. Every
  // post merges into one vertex-coloured mesh and every lens into a single
  // emissive one, so the whole streetscape costs two draw calls like the
  // utility poles below.
  // Pure dressing with no colliders — nothing can pinch a doorway, spawn or
  // graph lane — and each post's head is pushed into p.lamps so the interior
  // lighting pass bakes their warm bleed beside every opening without putting
  // light on open sand.
  {
    let seedL = 776103;
    const rnd = () => ((seedL = (seedL * 16807) % 2147483647) / 2147483647);
    const col = new THREE.Color();
    const ironTone = () => { col.setHex(0x4a4438); return col.clone().multiplyScalar(.85 + rnd() * .3).getHex(); };
    // [x, z, arm direction x, arm direction z] per post; the hood hangs 1.2 m out
    // of the shaft in that direction. Street arms reach back over the road from
    // the north shoulder, arcade posts face the plaza and square corners point
    // into the crash site.
    // The west shoulder stays clear: the TF spawn yard owns it from the gate out,
    // so the line starts east of the gate posts and runs to the far end of town.
    const LAMPS = [
      [-9, 13.6, 0, 1], [0, 13.6, 0, 1], [10, 13.6, 0, 1], [24, 13.6, 0, 1],
      [-9.87, 1.71, .27, -.96], [-4.61, 3.16, .27, -.96], [.68, 4.62, .27, -.96],
      [-5.5, -1, -.75, -.67], [-4.5, -9, -.53, -.92], [-23.5, -6, .99, .15],
    ];
    const parts = [];   // iron: collar, tapered shaft, arm, brace and hood
    const lens = [];    // warm glass under each hood
    for (const [x, z, dx, dz] of LAMPS) {
      const yaw = Math.atan2(-dz, dx);            // arm runs along +X before the turn
      const put = (g, lx, ly, lz, c, rz) => {
        if (rz) g.applyMatrix4(new THREE.Matrix4().makeRotationZ(rz));
        g.translate(lx, ly, lz);
        g.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
        g.translate(x, 0, z);
        parts.push({ g, c });
      };
      put(new THREE.BoxGeometry(.34, .24, .34), 0, .12, 0, ironTone());
      put(new THREE.CylinderGeometry(.058, .085, 4.3, 7), 0, 2.39, 0, ironTone());
      put(new THREE.BoxGeometry(1.15, .085, .085), .62, 4.62, 0, ironTone());
      put(new THREE.BoxGeometry(.62, .06, .06), .31, 4.3, 0, ironTone(), -.78);
      put(new THREE.CylinderGeometry(.09, .3, .32, 8), 1.05, 4.42, 0, ironTone());
      const glass = new THREE.BoxGeometry(.2, .14, .2);
      glass.translate(1.05, 4.3, 0);
      glass.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
      glass.translate(x, 0, z);
      lens.push({ g: glass });
      p.lamps.push([x, 4.1, z]);
    }
    // ---- merge the iron batch and the lenses separately: two meshes for every
    // lamp on three streets. The lens mesh carries a flat warm emissive so the
    // heads read as lit even at midday sun, like the indoor lamps above.
    const merge = (list, hex) => {
      const pos = [], nrm = [], vcol = [], idx = [];
      let vc = 0;
      for (const { g, c } of list) {
        col.setHex(c ?? hex);
        const pa = g.attributes.position.array, na = g.attributes.normal.array, ga = g.index.array;
        for (let i = 0; i < pa.length; i += 3) {
          pos.push(pa[i], pa[i + 1], pa[i + 2]); nrm.push(na[i], na[i + 1], na[i + 2]);
          vcol.push(col.r, col.g, col.b);
        }
        for (let i = 0; i < ga.length; i++) idx.push(ga[i] + vc);
        vc += pa.length / 3;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(vcol, 3));
      geo.setIndex(idx);
      return geo;
    };
    const ironMesh = new THREE.Mesh(merge(parts), new THREE.MeshLambertMaterial({ vertexColors: true }));
    ironMesh.name = 'street-iron';
    ironMesh.castShadow = ironMesh.receiveShadow = true;
    scene.add(ironMesh);
    const lampMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    lampMat.emissive.setHex(0x8a5a2c);
    const lensMesh = new THREE.Mesh(merge(lens, 0xffe0a0), lampMat);
    lensMesh.name = 'street-lamps';
    scene.add(lensMesh);
  }

  // ---- utility poles along the two main streets: weathered wooden posts on
  // the open shoulder of each lane, crossarms carrying three sagging
  // conductors per span. Pure dressing like the drifts below — no colliders
  // are added and nothing crosses a building, so no doorway, spawn or graph
  // lane can ever read a pole as an obstacle. Street A gets its poles on the
  // west shoulder (the east one is walled in by cover and vehicles); street B
  // takes the east shoulder, staying north of the cross-street pavement where
  // the shop corners pinch the lane.
  {
    let seedP = 90210;
    const rnd = () => ((seedP = (seedP * 16807) % 2147483647) / 2147483647);
    const col = new THREE.Color();
    // ---- wood batch: every post, arm and fitting merges into one indexed,
    // vertex-colored mesh so the whole streetscape costs a single draw call.
    const parts = [];
    const WOOD_TONES = [0x8d7a5c, 0x9b8a6a, 0x7f6e52];
    const woodTone = () => { col.setHex(WOOD_TONES[Math.floor(rnd() * 3)]); return col.clone().multiplyScalar(.9 + rnd() * .2).getHex(); };
    const ironTone = () => { col.setHex(0x4a4238); return col.clone().multiplyScalar(.85 + rnd() * .3).getHex(); };
    const box = (x, y, z, w, h, d, c, rz) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rz) g.applyMatrix4(new THREE.Matrix4().makeRotationZ(rz));
      g.translate(x, y, z);
      parts.push({ g, c });
    };
    // cone frustum from radius r0 at the base to r1 at the top, height h
    const tubePart = (x, y0, z, r0, r1, h) => {
      const g = new THREE.CylinderGeometry(r1, r0, h, 8);
      g.translate(x, y0 + h / 2, z);
      parts.push({ g, c: woodTone() });
    };
    const OFFS = [-.8, 0, .8];                      // conductor offsets across the crossarm
    const pole = (x, z) => {
      const h = 6.4 + rnd() * .8;                   // lean the heights a little
      tubePart(x, 0, z, .17, .095, h);              // tapered shaft
      box(x, .28, z, .34, .28, .34, ironTone());    // base collar in the sand
      const armY = h - .95;
      box(x, armY, z, 2.3, .15, .13, woodTone());   // crossarm along x
      for (const s of [-1, 1])                      // strut braces up to the arm ends
        box(x + s * .5, armY - .41, z, 1.21, .07, .07, woodTone(), Math.atan2(.68, s));
      tubePart(x, armY + .13, z, .115, .115, .08);  // weathered band above the arm
      const attaches = OFFS.map(o => {              // insulators on the arm...
        tubePart(x + o, armY + .075, z, .06, .042, .13);
        return armY + .24 + (rnd() - .5) * .05;     // ...conductors hung off their tops
      });
      return { h, attaches };
    };
    // ---- conductors: one merged tube mesh for every span on both streets.
    // Each line lies in a plane at constant x, so the ring normal is fixed at
    // (1,0,0) and only the y-z binormal has to rotate with the tangent.
    const wirePos = [], wireIdx = [];
    const RAD = 6, WR = .024;
    const span = (x, ya, za, yb, zb) => {
      const run = Math.abs(zb - za), drop = yb - ya;
      const n = Math.max(8, Math.ceil(Math.hypot(run, drop) / 1.5));
      const sag = Math.min(.75, .045 * run) + rnd() * .06;   // parabolic, never deep
      const base = wirePos.length / 3;
      const P = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        P.push([x, ya + drop * t - sag * 4 * t * (1 - t), za + (zb - za) * t]);
      }
      for (let i = 0; i <= n; i++) for (let j = 0; j <= RAD; j++) {   // ring vertices
        const a = Math.max(0, i - 1), b = Math.min(n, i + 1);         // tangent by central differences
        const dy = P[b][1] - P[a][1], dz = P[b][2] - P[a][2];
        const tl = Math.hypot(dy, dz) || 1;
        const by = -dz / tl, bz = dy / tl;                            // unit binormal in the y-z plane
        const th = Math.PI * 2 * j / RAD;
        wirePos.push(P[i][0] + WR * Math.cos(th), P[i][1] + WR * Math.sin(th) * by, P[i][2] + WR * Math.sin(th) * bz);
      }
      for (let i = 0; i < n; i++) for (let j = 0; j < RAD; j++) {
        const a = base + i * (RAD + 1) + j;
        wireIdx.push(a, a + RAD + 1, a + 1, a + 1, a + RAD + 1, a + RAD + 2);
      }
    };
    const stringLine = (x, zs) => {
      const tops = zs.map(z => ({ z, ...pole(x, z) }));
      for (let i = 0; i + 1 < tops.length; i++)
        for (const o of OFFS)
          span(x + o, tops[i].attaches[o], tops[i].z, tops[i + 1].attaches[o], tops[i + 1].z);
    };
    stringLine(-26.3, [-22, -17, -10.9, -5.2, 6, 14.2, 21.6]);   // street A, west shoulder
    stringLine(14.3, [-13.2, -8.7, -0.5]);                      // street B, east shoulder
    // ---- merge the wood batch into one mesh with vertex colors
    const pos = [], nrm = [], vcol = [], idx = [];
    let vc = 0;
    for (const { g, c } of parts) {
      col.setHex(c);
      const pa = g.attributes.position.array, na = g.attributes.normal.array, ga = g.index.array;
      for (let i = 0; i < pa.length; i += 3) {
        pos.push(pa[i], pa[i + 1], pa[i + 2]); nrm.push(na[i], na[i + 1], na[i + 2]);
        vcol.push(col.r, col.g, col.b);
      }
      for (let i = 0; i < ga.length; i++) idx.push(ga[i] + vc);
      vc += pa.length / 3;
    }
    const woodGeo = new THREE.BufferGeometry();
    woodGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    woodGeo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    woodGeo.setAttribute('color', new THREE.Float32BufferAttribute(vcol, 3));
    woodGeo.setIndex(idx);
    const woodMesh = new THREE.Mesh(woodGeo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    woodMesh.name = 'utility-wood';
    woodMesh.castShadow = woodMesh.receiveShadow = true;
    scene.add(woodMesh);
    // ---- the wires themselves: one more mesh, no shadows (they are too thin
    // to cast anything worth the shadow-map cost)
    const wireGeo = new THREE.BufferGeometry();
    wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wirePos, 3));
    wireGeo.setIndex(wireIdx);
    wireGeo.computeVertexNormals();
    const wireMesh = new THREE.Mesh(wireGeo, new THREE.MeshLambertMaterial({ color: 0x3a342c, side: THREE.DoubleSide }));
    wireMesh.name = 'utility-wires';
    scene.add(wireMesh);
  }

  // ---- sand drifts: wind banks low mounds against every wall — both faces of
  // each tenement row, the inside of the boundary fence and a few deeper piles
  // where the town's corners trap it. One merged mesh, no colliders at all, so
  // no doorway, spawn or graph lane can be sealed by drift; the band beyond the
  // boundary rises with the same displaced-plane approach as Derrick Dunes'
  // horizon dunes. Wind reads from one direction: mounds run along their wall
  // with a shoulder buried in the stucco, feathering out into open sand and
  // carrying downwind ripples along their length.
  {
    let seed = 4711;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const specs = [];
    const drift = (x, z, len, wid, h, yaw) => specs.push({ x, z, len, wid, h, yaw: yaw + (rnd() - .5) * .4, ph: rnd() * 6.28 });
    const faces = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    for (let i = 0; i < TENS.length; i++) {
      const [x, z, w, , d] = TENS[i];
      for (let f = 0; f < 2; f++) {
        const [nx, nz] = faces[(i + f * 3) % 4];
        const span = nz ? w : d;                    // the axis the face runs along
        const len = Math.min(span - .8, 3.5 + rnd() * 5);
        if (len < 1.6) continue;
        const wid = 2.4 + 1.8 * rnd();
        const off = (nz ? d : w) / 2 + wid * .22;   // shoulder buried in the wall face
        drift(x + nx * off, z + nz * off, len, wid, .6 + .5 * rnd(), Math.atan2(nx, nz));
      }
    }
    // Mounds banked against the inside face of every boundary run.
    for (const [nx, nz] of faces) {
      const reach = nz ? W : D;                   // half-length along this wall
      const face = nz ? D : W;                    // distance from centre to the wall
      for (let t = 0; t < 4; t++) {
        const c = (-.8 + .5 * t + rnd() * .2) * (reach - 3);
        const len = 4 + rnd() * 5, wid = 2.2 + 1.6 * rnd();
        drift(nx ? nx * (face - wid * .25) : c, nz ? nz * (face - wid * .25) : c,
          len, wid, .5 + .45 * rnd(), Math.atan2(nx, nz));
      }
    }
    // Deeper piles where the wind would bank hardest: lane mouths and the open
    // corners of the square, kept off the spawn pads and out of the door lines.
    for (const [x, z, len, h] of [[-20, -20, 7, 1.0], [-46, -16, 6, .9], [24, -18, 8, 1.15],
      [20, 22, 7, 1.0], [-30, -14, 6, .9]]) drift(x, z, len, 3 + rnd() * 1.5, h, rnd() * Math.PI);

    const P = [], I = [];
    const R = 15, S = 7;
    for (const { x, z, len, wid, h, yaw, ph } of specs) {
      const base = P.length / 3, c = Math.cos(yaw), s = Math.sin(yaw);
      for (let i = 0; i < R; i++) {
        const a = i / (R - 1) * 2 - 1;
        // Stretch the downwind half so each mound trails a long feathered tail
        // instead of reading as a symmetric lump.
        const e = a * (1 + .55 * Math.max(0, a));
        const taper = Math.pow(1 - a * a, .9);
        for (let j = 0; j < S; j++) {
          const b = j / (S - 1) * 2 - 1;
          // Profile peaks toward the buried wall side and feathers out over the
          // open edge; ripples run downwind along the length of the mound.
          const prof = Math.pow(Math.max(0, 1 - Math.abs(b + .3) / 1.3), .7);
          P.push(x + (e * len / 2 * c + b * wid / 2 * s),
            h * taper * prof * (1 + .26 * Math.sin(a * 7 + ph) + .1 * Math.sin(b * 5 - ph)) - .03,
            z + (-e * len / 2 * s + b * wid / 2 * c));
        }
      }
      for (let i = 0; i < R - 1; i++) for (let j = 0; j < S - 1; j++) {
        const k0 = base + i * S + j;
        I.push(k0, k0 + S + 1, k0 + S, k0, k0 + 1, k0 + S + 1);
      }
    }
    const driftGeo = new THREE.BufferGeometry();
    driftGeo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    driftGeo.setIndex(I);
    driftGeo.computeVertexNormals();
    const driftMesh = new THREE.Mesh(driftGeo, k.mat(0xc4a172));
    driftMesh.receiveShadow = true;
    scene.add(driftMesh);

    // The horizon band: flat under the town's sand sheet, swelling into low
    // dunes just past the boundary wall and fading out before the far ground.
    const band = new THREE.PlaneGeometry(240, 190, 96, 76).rotateX(-Math.PI / 2), bv = band.attributes.position;
    for (let i = 0; i < bv.count; i++) {
      const x = bv.getX(i), z = bv.getZ(i);
      const d = Math.max(Math.abs(x) - 53.7, Math.abs(z) - 34.6);
      const swell = 1.5 + .9 * Math.sin(x * .13 + z * .07) + .6 * Math.sin(z * .21 - x * .05);
      bv.setY(i, d <= 0 ? -.7 : swell * Math.min(1, d / 7) * Math.max(0, Math.min(1, (46 - d) / 30)) - .12);
    }
    band.computeVertexNormals();
    const bandMesh = new THREE.Mesh(band, k.mat(0xc4a172));
    bandMesh.receiveShadow = true;
    scene.add(bandMesh);
  }

  // The abandoned flatbed: slammed nose-first into the bakery's west wall just
  // south of its door, so the bed lies along the yard strip between the burnt
  // hulk and the yard fence with no lane or doorway pinched. Bed open and half
  // empty, pallets tumbled out onto the sand behind it. One turned hull for the
  // whole vehicle; every plank rides instanced trim batches so the town stays
  // in budget.
  {
    const X = 10.5, Z = 9.6, YAW = -1.75, ROLL = .13;
    const PAINT = 0x837f61, PAINT2 = 0x938c6d, RUST = 0x7c4a2e, CHASS = 0x2b2926,
      GLASSC = 0x394143, RAIL = 0x6e6a5c, WOOD = 0xa98957, WOODO = 0x8f7142,
      CRATEC = 0x9a7c4e;
    const g = new THREE.Group();
    g.position.set(X, 0, Z);
    g.rotation.order = 'YZX';
    g.rotation.y = YAW; g.rotation.z = ROLL;
    // Tagged like p.truck/p.car so the nuke cinematic tilts it in the blast
    // instead of scorching it as scenery.
    g.userData.vehicleHeight = 2.7;
    scene.add(g);
    k.trim(g, add => {
      // chassis and running gear shadows
      for (const s of [-1, 1]) add(s * .6, .62, -.05, .14, .22, 7.6, CHASS);
      // nose: bumper, grille slab and bars, hood
      add(0, .78, -3.86, 2.3, .34, .16, RAIL);
      add(0, 1.16, -3.82, 1.9, .5, .1, 0x3a3f41);
      for (let i = 0; i < 4; i++) add(0, .98 + i * .12, -3.76, 1.7, .05, .06, 0x565b5d);
      add(0, 1.02, -3.1, 1.86, .78, 1.5, PAINT);
      add(0, 1.44, -3.1, 1.5, .06, 1.5, PAINT2);
      // cab, raked windshield, roof, mirrors and door seams
      add(0, 1.72, -1.8, 2.16, 1.55, 1.7, PAINT);
      add(0, 1.98, -2.6, 1.8, .9, .05, GLASSC, [-.3, 0, 0]);
      add(0, 2.4, -2.66, 1.9, .07, .07, PAINT);
      add(0, 2.56, -1.85, 2.2, .1, 1.75, PAINT);
      for (const s of [-1, 1]) {
        add(s * 1.16, 2.14, -2.5, .05, .26, .16, RAIL);
        add(s * 1.085, 1.6, -2.35, .03, 1.3, .03, CHASS);
        add(s * 1.085, 1.6, -1.25, .03, 1.3, .03, CHASS);
      }
      // headboard, deck planks, side channels and stakes
      add(0, 1.75, -1.02, 2.3, 1.3, .1, PAINT);
      add(0, 1.6, -.94, 2.2, .9, .04, WOODO);
      for (let i = 0; i < 15; i++) add(0, 1.02, -.85 + i * .3, 2.3, .06, .26, i % 2 ? WOOD : WOODO);
      for (const s of [-1, 1]) add(s * 1.16, .98, 1.3, .1, .26, 4.9, RAIL);
      const posts = [[-1, -.9], [-1, -.1], [-1, .7], [-1, 3.1], [1, -.9], [1, -.1], [1, .7], [1, 1.5], [1, 2.3], [1, 3.1]];
      for (const [s, z] of posts) add(s * 1.16, 1.62, z, .09, 1.2, .09, WOODO);
      add(1.16, 2.16, 1.1, .07, .1, 4.8, WOODO);
      add(-1.16, 2.16, -.5, .07, .1, 2.2, WOODO);
      add(-1.16, 2.16, 2.7, .07, .1, 1.2, WOODO);
      // one stake snapped off and lying across the deck, plus rust weeps
      add(.55, 1.1, .2, .09, .08, 1.3, WOODO, [0, .5, Math.PI / 2]);
      for (const [x, y, z, w, h, d] of [[1.17, .8, 2.4, .02, .5, .3], [-1.17, .7, -.4, .02, .6, .4],
        [1.17, 1.9, -1.05, .02, .4, .3], [-.7, 1.08, 3.4, .5, .02, .3], [.3, 1.08, -.2, .6, .02, .25]])
        add(x, y, z, w, h, d, RUST);
      // cargo left behind: two crates and a pallet stack against the headboard
      add(-.6, 1.53, -.35, .9, .9, .9, CRATEC);
      add(-.6, 1.53, -.35, .94, .07, .94, WOODO);
      add(.55, 1.24, .5, .7, .7, .7, CRATEC, [0, .35, Math.PI / 2]);
      add(0, 1.1, 2.6, 1.2, .07, 1.0, WOODO);
      add(0, 1.18, 2.6, 1.1, .05, .9, WOOD);
    });
    p.wheels(g, [-2.85, 1.9, 3.1].flatMap(v => [[-1.06, v], [1.06, v]]), .5, .34);
    // sand drifted against the dipped side and half-buried wheels; no collider
    k.trim(g, add => {
      for (const [x, y, z, w, h, d] of [[1.7, .2, 1.2, 1.0, .4, 4.4], [1.5, .3, -2.6, .8, .6, 1.6],
        [-1.6, .15, 3.0, .8, .3, 1.8], [0, .12, -4.2, 2.4, .24, .7]])
        add(x, y, z, w, h, d, SAND);
    });
    // the tailgate lies flat on the sand behind the bed, swung off its hinges
    const tg = new THREE.Group();
    tg.position.set(X + Math.sin(YAW) * 4.6, 0, Z + Math.cos(YAW) * 4.6);
    tg.rotation.order = 'YXZ';
    tg.rotation.y = YAW + .5; tg.rotation.x = .12;
    scene.add(tg);
    k.trim(tg, add => {
      for (let i = 0; i < 4; i++) add(0, .08, -.36 + i * .24, 2.3, .05, .2, i % 2 ? WOODO : WOOD);
      add(0, .07, .55, 2.3, .06, .08, RAIL);
    });
    // pallets tumbled off the bed onto the sand at their own angles
    const pallet = (x, z, yaw, tilt) => {
      const pg = new THREE.Group();
      pg.position.set(x, tilt[0] ? .3 : 0, z);
      pg.rotation.order = 'YXZ';
      pg.rotation.y = yaw; pg.rotation.x = tilt[0]; pg.rotation.z = tilt[1];
      scene.add(pg);
      k.trim(pg, add => {
        for (const s of [-1, 1]) {
          add(0, .04, s * .42, 1.2, .08, .1, WOODO);
          add(0, .04, 0, 1.2, .06, .12, WOODO);
        }
        for (let i = 0; i < 5; i++)
          add(0, .1, -.4 + i * .2, 1.2, .035, .15, i % 2 ? WOOD : WOODO);
      });
    };
    pallet(5.9, 7.9, .6, [0, 0]);
    pallet(6.4, 10.4, 2.4, [-1.15, 0]);
    pallet(4.9, 9.6, -.4, [Math.PI * .98, .15]);
    pallet(4.4, 6.9, .35, [0, -.1]);
    // a crate or two spilled with the pallets: one trampled flat on the west
    // side, one left against the bakery wall south of its door for unloading
    k.box(6.6, .3, 7.3, .8, .6, .8, CRATEC, { solid: false });
    k.trim(scene, add => {
      add(6.6, .52, 7.3, .84, .06, .84, WOODO);
      add(12.7, .25, 5.7, .7, .5, .7, CRATEC);
      add(12.7, .43, 5.7, .74, .05, .74, WOODO);
    });
    p.turned(X, Z, 2.7, 8.2, YAW, 2.7);
  }

  // ---- wind-blown dust sheets: a few long, low, semi-transparent quads that
  // stream across the open ground on the same breeze that drifts the wreck's
  // smoke, so the still air gains movement. One instanced batch of unlit
  // ShaderMaterial quads — no additive blending and no colliders, so nothing
  // here can block a doorway, spawn or graph lane. updateSmoke glides each
  // sheet downwind on a slow cycle and fades it up as it forms and away as it
  // spends itself, so the wrap never pops.
  {
    let seed = 73;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // Candidates run west-to-east across open ground: the west approach, the
    // southern drift toward the wreck line, north of the square and the east
    // lanes toward the spawns. Each path is checked against every collider tall
    // enough to stand in front of a ~2 m sheet; blocked or out-of-bounds
    // candidates drop out.
    const spots = [
      [-50, -18, 24, 2.0, 16],  // west approach blowing into town
      [-30, -22, 20, 1.6, 14],  // southern drift toward the wreck line
      [4, 22, 24, 1.8, 18],     // north of the square, over the open ground
      [18, 14, 18, 1.9, 14],    // east lane toward the sp spawns
      [34, 8, 20, 1.5, 18],     // far east, spending itself against the haze
    ];
    const clear = (x, z) => !colliders.some(c => {
      const min = c.min || c, max = c.max || c;
      if (!min || (max.y ?? 0) < .35) return false;   // ground planes don't count
      return x > min.x - .8 && x < max.x + .8 && z > min.z - .8 && z < max.z + .8;
    });
    const sheets = [];
    for (const [x, z, len, h, run] of spots) {
      let ok = Math.abs(x) < W - 2 && Math.abs(z) < D - 2;
      for (let k = 0; k <= 6 && ok; k++) {
        const px = x + DUST_WX * run * k / 6, pz = z + DUST_WZ * run * k / 6;
        if (Math.abs(px) > W - 1.5 || Math.abs(pz) > D - 1.5) ok = false;
        else if (!clear(px, pz)) ok = false;
      }
      if (ok) sheets.push({ x, y: .12 + rnd() * .25, z, len, h, run });
      if (sheets.length >= 6) break;
    }
    if (sheets.length) {
      // Grit texture: the surface grain sampled as thin horizontal bands that
      // stretch along the run, cut by a coarse ribbon noise into variable
      // thickness and a torn upper edge, feathered at both ends so no hard quad
      // edge shows. Row 0 of the data is v=0, the bottom of each quad, so the
      // dust rides densest along its lower edge.
      const TW = 256, TH = 64;
      const texPx = new Uint8Array(TW * TH * 4);
      const rib = [], top = [];
      for (let i = 0; i <= TW / 16; i++) {
        rib.push(.2 + .8 * sh(i * 171 + 9));          // ribbon thickness along the run
        top.push(.35 + .6 * sh(i * 83 + 4));          // torn upper edge height
      }
      for (let y = 0; y < TH; y++) {
        const v = y / (TH - 1);                       // 0 at the sheet's lower edge
        for (let x = 0; x < TW; x++) {
          const u = x / (TW - 1);
          const f = u * TW / 16, i0 = Math.floor(f), fr = f - i0;
          const r = rib[i0] * (1 - fr) + rib[Math.min(i0 + 1, rib.length - 1)] * fr;
          const tp = top[i0] * (1 - fr) + top[Math.min(i0 + 1, top.length - 1)] * fr;
          // grain in thin horizontal bands stretched along the run: two rows of
          // the 128-texel grid per band, every second texel along the run, so
          // the grit reads as wind-combed striations rather than even fog.
          const g = (grain[4 * (((y >> 2) & 31) * 128 + ((x >> 1) & 127))] - 230) / 64;
          // ribbon body, grit mottling and feathered ends multiply into the alpha
          const body = Math.max(0, Math.min(1, r * (tp - v) * 6));
          const ends = Math.max(0, Math.min(1, u / .1)) * Math.max(0, Math.min(1, (1 - u) / .1));
          texPx.set([255, 255, 255,
            Math.max(0, Math.min(1, body * (.35 + .85 * g) * ends)) * 255 | 0], (y * TW + x) * 4);
        }
      }
      const dustTex = new THREE.DataTexture(texPx, TW, TH, THREE.RGBAFormat);
      dustTex.magFilter = THREE.LinearFilter;
      dustTex.needsUpdate = true;
      // Bottom-pivoted quads: the instance matrix places the sheet on its base,
      // and the fade rides an instanced attribute so updateSmoke can breathe
      // each sheet in and out without touching its transform twice.
      const fadeGeo = new THREE.PlaneGeometry(1, 1).translate(0, .5, 0);
      dustFadeAttr = new THREE.InstancedBufferAttribute(new Float32Array(sheets.length), 1);
      dustFadeAttr.setUsage(THREE.DynamicDrawUsage);
      fadeGeo.setAttribute('fade', dustFadeAttr);
      // Unlit haze: sand-tinted, mottled by the grit texture and mixed toward the
      // fog color as it recedes so distant sheets dissolve into the horizon haze
      // instead of hanging as flat slabs.
      const dustMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: {
          map: { value: dustTex },
          tint: { value: new THREE.Color(0xf2dfba) },
          opacity: { value: .7 },
          fogColor: { value: scene.fog.color.clone() },
          fogNear: { value: scene.fog.near },
          fogFar: { value: scene.fog.far },
        },
        vertexShader: `
          attribute float fade;
          varying float vFade, vDist;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vFade = fade;
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vDist = length(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }`,
        fragmentShader: `
          uniform sampler2D map;
          uniform vec3 tint, fogColor;
          uniform float opacity, fogNear, fogFar;
          varying float vFade, vDist;
          varying vec2 vUv;
          void main() {
            float a = texture2D(map, vUv).a * vFade * opacity;
            if (a < .01) discard;
            float f = smoothstep(fogNear, fogFar, vDist);
            gl_FragColor = vec4(mix(tint, fogColor, f), a * (1.0 - f * .85));
          }`,
      });
      dustMesh = new THREE.InstancedMesh(fadeGeo, dustMat, sheets.length);
      // Instances glide far past the unit quad's bounds and this build culls an
      // InstancedMesh by its base geometry alone, so keep it on screen always.
      dustMesh.frustumCulled = false;
      dustMesh.name = 'dustSheets';
      for (const s of sheets) {
        // Fields the smoke clock reads: the cycle period, phase offset and the
        // per-sheet detune seeds for wander, yaw wobble and breathing.
        dustSheets.push(Object.assign(s, {
          period: 30 + rnd() * 16, ph: rnd(), sw: rnd() * 20, wa: 1 + rnd() * 1.2,
        }));
      }
      scene.add(dustMesh);
      updateSmoke(0);   // seed every sheet matrix and fade at phase zero
    }
  }

  p.boundary(W,D,true);
  const spawns = {
    tf: p.points([[221, 334], [233, 311], [262, 334], [284, 328], [260, 285], [289, 270], [308, 370], [313, 350]]),
    sp: p.points([[652, 226], [656, 262], [640, 232], [650, 304], [625, 314], [602, 222], [655, 285], [597, 270]]),
  };
  const bounds = { x: W, z: D };
  return {
    name: "CHINOOK'S REST", updateSmoke, bounds, spawns, graph: p.graph(bounds, 2.7, spawns),
    rooms: p.rooms, lamps: p.lamps, glow: .4,
    sun: { color: 0xffe2b0, intensity: 1.05, pos: [28, 42, 18] },
    hemi: { sky: 0xe8d4ac, ground: 0x9a7a50, intensity: .75 },
    windows: k.windows,
  };
}

// ============================================================
// DERRICK DUNES — 52 x 54 m oil yard. A stacked tower fills the middle with
// four ways up: a long stair from the south, a sloping pipe from the east,
// a step-block and catwalk from the west, and inner flights to the crown.
// A raised pipeline runs down the west side; sheds and tanks ring the yard.
// ============================================================
function buildDerrickDunes(scene, colliders) {
  const k = new MapKit(scene, colliders);
  const p = new Blueprint(k, 457.7, 259.7, .24);
  const W = 26, D = 27;
  const OXIDE = 0x8a5a3a, DECK = 0x6e4a2e, PIPE = 0x9a7a5a, SHED = 0x7a6a55, SHED2 = 0x8a5f45, SHED3 = 0x6b7370,
        MACHINE = 0x5a5e52, CONC = 0x8f8878, DARK = 0x3b3631, EDGE = 0xbd8532, FLOOR = 0x7d7363;
  const nsf = { solid: false, shadow: false };
  scene.background = new THREE.Color(0xdcb887);
  scene.fog = new THREE.Fog(0xdcb887, 70, 150);
  k.finish('sand', 0xc2a36b, 0xbf9f68);
  k.finish('enamel', OXIDE, DECK, PIPE, MACHINE, 0x7a7a48);
  k.finish('corrugated', SHED, SHED2, SHED3);
  k.finish('concrete', CONC, FLOOR);
  k.box(0, -.55, 0, 1200, 1, 1200, 0xbf9f68, nsf);
  k.box(0, -.5, 0, W * 2 + 6, 1, D * 2 + 6, 0xc2a36b);

  // ---- edge of the yard: a sheet fence with wind-blown dunes behind it
  for (const s of [-1, 1]) {
    k.box(s * (W + .1), .8, 0, .2, 1.6, D * 2 + .4, SHED); k.box(0, .8, s * (D + .1), W * 2 + .4, 1.6, .2, SHED);
    k.blocker(s * (W + .3), 7, 0, .6, 14, D * 2 + 2); k.blocker(0, 7, s * (D + .3), W * 2 + 2, 14, .6);
  }
  k.trim(scene, add => {
    for (const s of [-1, 1]) {
      for (let i = -26; i <= 26; i += 3.25) add(s * (W + .1), 1.1, i, .28, 2.2, .14, DARK);
      for (let i = -26; i <= 26; i += 3.25) add(i, 1.1, s * (D + .1), .14, 2.2, .28, DARK);
      for (const y of [1.75, 2.1]) { add(s * (W + .1), y, 0, .05, .05, D * 2, DARK); add(0, y, s * (D + .1), W * 2, .05, .05, DARK); }
    }
  });
  const dunes = new THREE.PlaneGeometry(150, 150, 100, 100).rotateX(-Math.PI / 2), dv = dunes.attributes.position;
  for (let i = 0; i < dv.count; i++) {
    const x = dv.getX(i), z = dv.getZ(i), d = Math.max(Math.abs(x) - W, Math.abs(z) - D) - .5;
    const swell = 2.6 + 1.1 * Math.sin(x * .17 + z * .09) + .8 * Math.sin(z * .23 - x * .07);
    dv.setY(i, d <= 0 ? -.8 : swell * Math.min(1, d / 9) * Math.max(0, Math.min(1, (46 - d) / 26)) - .05);
  }
  dunes.computeVertexNormals();
  const sand = new THREE.Mesh(dunes, k.mat(0xbf9f68)); sand.receiveShadow = true; scene.add(sand);

  // ---- drawing helpers
  const beams = [], up = new THREE.Vector3(0, 1, 0);
  const beam = (a, b, w, color) => {
    const from = new THREE.Vector3(...a), axis = new THREE.Vector3(...b).sub(from), size = new THREE.Vector3(w, axis.length(), w);
    beams.push([new THREE.Matrix4().compose(from.addScaledVector(axis, .5), new THREE.Quaternion().setFromUnitVectors(up, axis.normalize()), size), color]);
  };
  const rings = [];
  // Round pipe along metre points, with flanges every few metres and ball elbows.
  const pipe = (points, r, color = PIPE) => {
    const v = points.map(q => new THREE.Vector3(...q));
    for (let i = 1; i < v.length; i++) {
      const axis = v[i].clone().sub(v[i - 1]), len = axis.length(), n = Math.max(1, Math.round(len / 4.5));
      const turn = new THREE.Quaternion().setFromUnitVectors(up, axis.normalize());
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 28), k.mat(color));
      m.quaternion.copy(turn); m.position.copy(v[i - 1]).addScaledVector(axis, len / 2);
      m.castShadow = m.receiveShadow = true; scene.add(m);
      for (let j = 0; j <= n; j++) rings.push(new THREE.Matrix4().compose(v[i - 1].clone().addScaledVector(axis, len * j / n), turn, new THREE.Vector3(r * 1.07, .16, r * 1.07)));
      if (i < v.length - 1) {
        const elbow = new THREE.Mesh(new THREE.SphereGeometry(r * 1.02, 24, 16), k.mat(color));
        elbow.position.copy(v[i]); elbow.castShadow = true; scene.add(elbow);
      }
    }
  };
  const upright = (x, z, r, h, color, y = 0) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 32), k.mat(color));
    m.position.set(x, y + h / 2, z); m.castShadow = m.receiveShadow = true; scene.add(m);
    for (const f of [.02, .35, .7, .98]) rings.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y + h * f, z), new THREE.Quaternion(), new THREE.Vector3(r * 1.02, .1, r * 1.02)));
    k.blocker(x, y + h / 2, z, r * 1.8, h, r * 1.8);
  };
  // Guard rail between plan points, on a deck at height y.
  const rail = (u1, v1, u2, v2, y) => {
    const a = [p.x(u1), p.z(v1)], b = [p.x(u2), p.z(v2)], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.4));
    k.blocker((a[0] + b[0]) / 2, y + .5, (a[1] + b[1]) / 2, Math.max(.08, Math.abs(b[0] - a[0])), 1, Math.max(.08, Math.abs(b[1] - a[1])));
    for (const h of [.5, .98]) beam([a[0], y + h, a[1]], [b[0], y + h, b[1]], .06, h > .9 ? EDGE : DARK);
    for (let i = 0; i <= n; i++) { const x = a[0] + (b[0] - a[0]) * i / n, z = a[1] + (b[1] - a[1]) * i / n; beam([x, y, z], [x, y + 1, z], .06, DARK); }
  };
  const lamp = (u, v, y) => {
    const x = p.x(u), z = p.z(v);
    k.box(x, y - .12, z, .5, .1, .2, 0xffe0a0, nsf); k.box(x, y - .04, z, .6, .08, .28, DARK, nsf); p.lamps.push([x, y - .2, z]);
  };
  k.mat(0xffe0a0).emissive.setHex(0xd9a552);
  const shed = (u1, v1, u2, v2, h, color, [n, s, w, e], y = 0) => {
    [[u1, v1, u2, v1, n], [u1, v2, u2, v2, s], [u1, v1, u1, v2, w], [u2, v1, u2, v2, e]]
      .forEach(([a, b, c, d, gaps]) => { if (gaps) p.wall(a, b, c, d, h, color, { gaps, y, t: .16 }); });
    const r = [p.x(u1), p.z(v1), p.x(u2), p.z(v2)];
    p.slab(r[0] - .2, r[1] - .2, r[2] + .2, r[3] + .2, y + h + .02, color, null, .16);
    if (!y) p.block(u1, v1, u2, v2, .03, FLOOR, nsf);
    k.trim(scene, add => {
      for (const x of [r[0], r[2]]) for (const z of [r[1], r[3]]) add(x, y + h / 2, z, .24, h, .24, DARK);
      for (const z of [r[1] - .2, r[3] + .2]) add((r[0] + r[2]) / 2, y + h - .06, z, r[2] - r[0] + .4, .2, .06, DARK);
      for (const x of [r[0] - .2, r[2] + .2]) add(x, y + h - .06, (r[1] + r[3]) / 2, .06, .2, r[3] - r[1] + .4, DARK);
    });
    p.rooms.push([...r, y + h - .15]);
    lamp((u1 + u2) / 2, (v1 + v2) / 2, y + h - .14);
  };
  const door = (c, w = 1.5) => [c, w], win = (c, w = 1.6) => [c, w, .95, 2.3];

  // ---- the tower
  const L1 = 3, L2 = 6, L3 = 9;
  const deck = (u1, v1, u2, v2, y, hole) => p.slab(p.x(u1), p.z(v1), p.x(u2), p.z(v2), y, DECK, hole, .24);
  deck(423, 224.3, 495.4, 238.6, L1); deck(423, 238.6, 463, 268.5, L1); deck(473.9, 238.6, 495.4, 264, L1);
  deck(423, 236, 446.4, 241.3, L2); deck(446.4, 236, 463, 255.6, L2);
  const hx = p.x(463), hz = p.z(255.6);
  deck(446.4, 236, 463, 255.6, L3, [hx - 1.25, hz - 3.65, hx - .1, hz - .35]);
  // long stair up from the south, and the flights above it
  p.stairs(p.x(455.3), p.z(311), '-z', 12, .25, 3.4, SHED3, 0, .85);
  p.stairs(p.x(427.2), p.z(264.2), '-z', 10, .3, 1.3, OXIDE, L1, .55);
  p.stairs(hx - .7, hz - .4, '-z', 6, .5, 1, OXIDE, L2, .55);
  // west step-block and catwalk
  p.block(391, 239, 406, 252.6, 2.5, MACHINE); deck(405.6, 243.6, 423, 250.4, L1);
  p.stairs(p.x(398.5), p.z(252.6) + 2.4, '-z', 4, .5, 1.6, CONC, 0, .6);
  // [410,247]/[417,247] sit on the L1 slab (top 3.0) — a 2.5 seed there would
  // float in the .26 m gap under the deck, so only the machine-top point seeds 2.5.
  p.deck([[398.5, 246]], 2.5); p.deck([[410, 247], [417, 247], [426, 247]], L1);
  p.deck([[428, 230], [440, 230], [452, 230], [465, 230], [478, 230], [490, 230], [435, 254], [436, 262], [448, 262], [455, 262], [440, 247]], L1);
  p.deck([[427.2, 238.6], [435, 238.6], [444, 238.6], [451, 241], [451, 250]], L2); p.deck([[450, 240], [450, 251], [458, 238.5]], L3);
  rail(423, 224.3, 453, 224.3, L1); rail(469.3, 224.3, 495.4, 224.3, L1); rail(495.4, 224.3, 495.4, 238.6, L1);
  rail(423, 224.3, 423, 243.6, L1); rail(423, 250.4, 423, 268.5, L1); rail(423, 268.5, 447.6, 268.5, L1);
  rail(463, 238.6, 463, 264.5, L1); rail(463, 238.6, 473.9, 238.6, L1);
  rail(405.6, 243.6, 423, 243.6, L1); rail(405.6, 250.4, 423, 250.4, L1);
  rail(423, 236, 446.4, 236, L2); rail(423, 236, 423, 241.3, L2); rail(430.2, 241.3, 446.4, 241.3, L2);
  rail(446.4, 236, 463, 236, L2); rail(463, 236, 463, 255.6, L2); rail(446.4, 255.6, 463, 255.6, L2); rail(446.4, 241.3, 446.4, 255.6, L2);
  rail(446.4, 236, 463, 236, L3); rail(463, 236, 463, 255.6, L3); rail(446.4, 255.6, 463, 255.6, L3); rail(446.4, 236, 446.4, 255.6, L3);
  rail(457.6, 240.5, 457.6, 254.2, L3);
  // control room on the first deck
  shed(473.9, 238.6, 495.4, 264, 2.7, SHED3, [[door(485)], [win(485)], [win(251)], [win(246), win(257)]], L1);
  p.deck([[485, 244], [485, 251], [479, 258], [490, 258]], L1);
  k.box(p.x(491), L1 + .45, p.z(251), 1, .9, 1.4, MACHINE);
  // frame: legs, braces and the ground-level plant between them
  for (const u of [424, 446.4, 462.5, 494.4]) for (const v of [225.3, 238, 263.5]) {
    const tall = (u === 446.4 || u === 462.5) && v === 238;
    p.block(u - .8, v - .8, u + .8, v + .8, L1 - .24, OXIDE);
    if (tall) p.block(u - .7, 236, u + .7, 237.4, L3 - L1 - .24, OXIDE, { y: L1 });
  }
  for (const u of [446.4, 462.5]) p.block(u - .7, 254.2, u + .7, 255.6, L3 - L1 - .24, OXIDE, { y: L1 });
  const X = [446.4, 462.8].map(u => p.x(u)), Z = [236.2, 255.4].map(v => p.z(v));
  for (const z of Z) {
    beam([X[0], L2, z], [X[1], L3 - .24, z], .1, OXIDE);
    beam([X[1], L2, z], [X[0], L3 - .24, z], .1, OXIDE);
  }
  for (const [y, u1, v1, u2, v2] of [[L1, 423, 224.3, 495.4, 238.6], [L1, 423, 238.6, 463, 268.5], [L2, 446.4, 236, 463, 255.6], [L3, 446.4, 236, 463, 255.6]])
    for (const v of [v1, v2]) beam([p.x(u1), y - .12, p.z(v)], [p.x(u2), y - .12, p.z(v)], .27, DARK);
  p.wall(423, 237, 446.4, 237, L1 - .24, SHED2, { gaps: [door(440, 1.7)] });
  p.wall(446.4, 255.6, 462.5, 255.6, L1 - .24, SHED, { gaps: [door(451, 1.6)] });
  p.block(450, 241, 460, 249, 1.9, MACHINE); p.block(476, 242, 484, 260, 2.1, MACHINE); p.block(426, 257, 434, 263, 1.3, MACHINE);
  p.block(470, 227, 480, 231, 1.5, MACHINE); k.barrel(p.x(430), p.z(230)); k.barrel(p.x(490), p.z(246)); k.barrel(p.x(442), p.z(265));
  k.trim(scene, add => {
    for (const [u, v, w, h, d] of [[455, 245, 2.4, 1.9, 1.92], [480, 251, 1.92, 2.1, 4.32], [398.5, 245.8, 3.6, 2.5, 3.26]]) {
      const x = p.x(u), z = p.z(v);
      for (const s of [-1, 1]) for (let i = 0; i < 9; i++) {
        add(x + s * w / 2, .4 + i * (h - .7) / 9, z, .06, .07, d * .7, 0x737566); add(x, .4 + i * (h - .7) / 9, z + s * d / 2, w * .7, .07, .06, 0x737566);
      }
      add(x, h - .06, z, w + .08, .1, d + .08, DARK); add(x, .1, z, w + .08, .2, d + .08, DARK);
    }
  });
  // crown: mast and flood lamps
  beam([p.x(448), L3, p.z(238)], [p.x(448), L3 + 6, p.z(238)], .14, DARK);
  k.trim(scene, add => {
    const x = p.x(448), z = p.z(238);
    for (const [y, side] of [[L3 + 3, -1], [L3 + 4.6, 1]]) {
      add(x, y, z, 1.8, .09, .09, OXIDE);
      for (const dx of [-.65, .65]) {
        add(x + dx, y, z + side * .16, .72, .54, .26, DARK);
        add(x + dx, y, z + side * .3, .61, .43, .04, 0xffe6ac);
        for (const offset of [-.1, .1])
          add(x + dx, y + offset, z + side * .33, .64, .018, .025, DARK);
      }
    }
    add(x, L3 + 6, z, .28, .12, .28, DARK);
    add(x, L3 + 6.16, z, .18, .22, .18, 0xe33e23);
  });

  // ---- pipes
  const PY = 3.6;
  pipe([[p.x(368.5), PY, p.z(177)], [p.x(368.5), PY, p.z(281)], [p.x(353.3), PY, p.z(308)], [p.x(353.3), PY, p.z(560)]], 1.3);
  k.blocker(p.x(368.5), PY, p.z(229), 2.3, 2.5, 104 * .24); k.blocker(p.x(353.3), PY, p.z(341), 2.3, 2.5, 66 * .24);
  p.turned(p.x(360.9), p.z(294.5), 2.3, 7.8, -Math.atan2(15.2, 27), 2.5, PY - 1.25);
  const mouth = new THREE.Mesh(new THREE.CircleGeometry(1.12, 28), k.mat(0x17140f));
  mouth.rotation.y = Math.PI; mouth.position.set(p.x(368.5), PY, p.z(177) - .09); scene.add(mouth);
  pipe([[p.x(368.5), 3.15, p.z(220.7)], [p.x(446), 3.15, p.z(220.7)]], .82);
  k.blocker(p.x(409), 3.15, p.z(220.7), 68 * .24, 1.6, 1.6);
  for (const v of [184, 212, 240, 268]) for (const s of [-1, 1]) k.box(p.x(368.5) + s * .9, 1.25, p.z(v), .26, 2.5, .4, OXIDE);
  for (const v of [318, 346]) for (const s of [-1, 1]) k.box(p.x(353.3) + s * .9, 1.25, p.z(v), .26, 2.5, .4, OXIDE);
  for (const u of [392, 420]) k.box(p.x(u), 1.2, p.z(220.7), .4, 2.4, .4, OXIDE);
  upright(p.x(447.7), p.z(219.4), 1.1, 5.2, 0x7a7a48);
  // sloping pipe: run up its back onto the first deck
  {
    const a = p.x(522), b = p.x(463), z = p.z(267.7), n = 24, run = (a - b) / n, r = .68;
    const tilt = Math.atan2(L1, a - b), off = r / Math.cos(tilt);
    pipe([[a + .6, -off - .13, z], [b - .1, L1 - off + .02, z]], r, 0xa8835c);
    // highest first: stepping on from the side then lands on the right rung
    for (let i = n - 1; i >= 0; i--) {
      const top = L1 * (i + 1) / n;
      k.blocker(a - run * (i + .5), top - Math.min(top, .9) / 2, z, run + .01, Math.min(top, .9), 1.25);
      if (i % 3 === 1 && (top < .3 || top > 1.25)) p.seeds.push([a - run * (i + .4), z, top]);
    }
    p.seeds.push([a + .8, z, 0], [b - .5, z, L1]);
    for (const u of [476, 494]) { const h = L1 * (522 - u) / 59 - 1.36; if (h > .3) k.box(p.x(u), h / 2, z, .4, h, .5, OXIDE); }
    k.trim(scene, add => { for (let i = 1; i < n; i++) add(a - run * i, L1 * i / n + .03, z, .07, .05, .8, EDGE); });
  }

  // ---- buildings around the yard
  shed(388.9, 174.2, 413.9, 200, 2.9, SHED2, [[win(402)], [door(407)], [win(186)], [door(181)]]);
  p.block(382.5, 194.8, 388.7, 200, 1.2, CONC); k.crate(p.x(393), p.z(179), 1.2); k.barrel(p.x(410), p.z(195));
  shed(431.9, 148, 458.1, 168, 3, SHED, [[], [door(451), win(439)], [door(158)], [door(157)]]);
  p.block(433.7, 168.4, 440.3, 174.8, .9, MACHINE); p.wall(458.1, 168.2, 463.9, 168.2, 1.2, CONC); k.crate(p.x(436), p.z(153), 1.1);
  p.container(p.x(489.3), p.z(156.6), Math.PI / 2, 0x8a4a35, { len: 6.3 }); p.block(496.3, 163, 502.7, 171.4, 1.3, MACHINE);
  // four tanks on a waisted plinth
  p.block(518.7, 165.4, 550.9, 180.4, .4, CONC); p.block(525, 180.4, 544, 187.8, .4, CONC); p.block(518.7, 187.8, 550.9, 202.2, .4, CONC);
  for (const u of [526, 543.6]) for (const v of [172.8, 194.9]) upright(p.x(u), p.z(v), 1.45, 4.2, 0x7a7a48, .4);
  for (const u of [526, 543.6]) pipe([[p.x(u), 3.6, p.z(172.8)], [p.x(u), 3.6, p.z(194.9)]], .2);
  p.deck([[534.8, 176], [534.8, 184], [534.8, 192]], .4);
  // east shed, open to the north
  shed(535.9, 240.4, 565.5, 266.8, 3.1, SHED2, [[[544, 2.8]], [win(545)], [door(260), win(247)], []]);
  p.block(551.9, 220, 565.5, 240.4, 3.1, SHED); k.crate(p.x(560), p.z(247), 1.3); k.crate(p.x(560), p.z(260), 1); k.barrel(p.x(540), p.z(264));
  p.block(541.7, 271.6, 554.5, 280.2, 1.25, MACHINE);
  // pump house and its corner wall
  p.block(474.6, 283, 485.6, 294.8, 2.4, SHED3); p.wall(495, 283, 495, 304.6, 2.3, SHED); p.wall(474.6, 304.6, 495, 304.6, 2.3, SHED);
  // south-west workshop
  shed(364, 310.6, 398.9, 340.6, 3, SHED, [[door(390), win(375)], [door(391)], [win(324)], [door(320), win(332)]]);
  shed(364, 340.6, 380.5, 360.6, 3, SHED, [null, [win(372)], [win(350)], [door(353)]]);
  p.block(380.7, 340.9, 387.3, 347, 1.1, MACHINE); p.block(371, 321, 379, 326, 1, MACHINE); k.crate(p.x(368), p.z(356), 1); k.barrel(p.x(394), p.z(336));
  p.wall(406.3, 346.4, 406.3, 353.4, 1.7, CONC); p.wall(406.3, 354.2, 406.3, 361.6, 1.7, CONC); p.wall(404.5, 362.8, 411.9, 362.8, 1.7, CONC);
  p.container(p.x(444.3), p.z(355.9), Math.PI / 2, 0x9a4a30, { hollow: true, len: 6.5 }); p.container(p.x(444.3), p.z(366.8), Math.PI / 2, 0x4f6a72, { len: 6.5 });
  p.container(p.x(486.3), p.z(351.6), -.81, 0x8a7a45, { len: 5.4 }); p.truck(p.x(543.5), p.z(340), -.447, 0x8a7d5c);
  p.block(349.8, 245.6, 355.7, 251.8, 2, MACHINE);

  // ---- loose cover
  p.wall(477.5, 197, 484.7, 197, 1.3, CONC); p.wall(486, 197, 494.3, 197, 1.3, CONC); p.wall(494.3, 197, 494.3, 204.4, 1.3, CONC);
  p.slant(430.5, 188.6, 433.7, 195, 1.2, .3, CONC); p.slant(527.5, 300, 533, 295, 1.1, .3, CONC); p.slant(534, 294.6, 540.3, 292, 1.1, .3, CONC);
  p.container(p.x(461.1), p.z(210.8), 0, 0x6f5a48, { len: 6.3 });
  for (const [u, v] of [[381, 206], [476, 172], [512, 206], [527, 262], [502, 300], [420, 300], [414, 344], [470, 345], [560, 300], [420, 160]]) k.barrel(p.x(u), p.z(v));
  for (const [u, v, s] of [[505, 235, 1.2], [511, 240, .9], [428, 318, 1.2], [512, 330, 1.1], [385, 280, 1.2], [391, 283, .9], [522, 366, 1.1]]) k.crate(p.x(u), p.z(v), s, 0x6e5e40);
  k.sandbags(p.x(412), .5, p.z(275), 2.8, 1, .8, 0x8f8060); k.sandbags(p.x(520), .5, p.z(222), .8, 1, 2.8, 0x8f8060);

  const steel = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), beams.length);
  beams.forEach(([m, c], i) => { steel.setMatrixAt(i, m); steel.setColorAt(i, new THREE.Color(c)); });
  const bands = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 28), new THREE.MeshLambertMaterial({ color: 0x54433a }), rings.length);
  rings.forEach((m, i) => bands.setMatrixAt(i, m));
  for (const m of [steel, bands]) { m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m); }

  const spawns = {
    tf: p.points([[356, 154], [356, 166], [378, 156], [378, 168], [395, 158], [408, 166], [356, 190], [356, 215]]),
    sp: p.points([[558, 364], [558, 350], [560, 318], [525, 362], [510, 366], [516, 345], [503, 358], [560, 334]]),
  };
  const bounds = { x: W, z: D };
  return {
    name: 'DERRICK DUNES', bounds, spawns, graph: p.graph(bounds, 2.2, spawns), rooms: p.rooms, lamps: p.lamps, glow: .45,
    sun: { color: 0xffe0b0, intensity: 1.05, pos: [-25, 38, 15] },
    hemi: { sky: 0xe8cfa8, ground: 0x9a7a50, intensity: .75 },
    windows: k.windows,
  };
}

// ============================================================
// TSAR TAVERNS — 36 x 84 m test-town cul-de-sac. Two homes face each other
// across a round turnaround, each set at its own angle, with an attached
// garage, a rear balcony and a long back yard where its team spawns. A
// moving van and a school bus split the circle; the road leaves east.
// ============================================================
function buildTsarTaverns(scene, colliders) {
  const k = new MapKit(scene, colliders);
  const p = new Blueprint(k, 430.6, 251.9, .25);
  const W = 18.5, D = 42.5;
  const DESERT = 0xc9a97c, LAWN = 0x567f3c, ASPHALT = 0x5b5e63, SIDEWALK = 0x8f8d86, CONCRETE = 0x9b9890, CURB = 0xb0aca2,
        TEAL = 0x4fb3a5, YELLOW = 0xeacb52, PINK = 0xd8a8b8, TRIM = 0xf0eee6, GLASS = 0x262a30, POLE = 0x6a5138,
        BOARD = 0x8a6d4a, HEDGE = 0x4a6a3a, DIRT = 0x6b4b2e, OAK = 0xba8757, STEP = 0x7a6248, DECKING = 0x9a7a55, INNER = 0xcfc7b2, STEEL = 0x8a8d90;
  const ns = { solid: false }, nsf = { solid: false, shadow: false };
  scene.background = new THREE.Color(0x9fc4e0);
  scene.fog = new THREE.Fog(0x9fc4e0, 80, 180);
  k.finish('siding', YELLOW, TEAL, PINK); k.finish('grass', LAWN, HEDGE); k.finish('asphalt', ASPHALT);
  k.finish('boards', BOARD); k.finish('oak', OAK, STEP, DECKING); k.finish('tile', 0xc4b69e); k.finish('concrete', SIDEWALK, CONCRETE);
  for (const color of [GLASS, 0x273640]) k.mat(color).userData.glazing = true;
  k.mat(0xffefcf).emissive.setHex(0xc7ab83);

  // ---- ground, turnaround and the road out
  k.box(0, -.55, 0, 1200, 1, 1200, DESERT, nsf);
  k.box(0, -.5, 0, W * 2 + 10, 1, D * 2 + 10, LAWN);
  const cx = p.x(444), cz = p.z(248.5);
  const disc = (r, y, color) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, .02, 56), k.mat(color)), { position, uv, normal } = m.geometry.attributes;
    for (let i = 0; i < position.count; i++) if (normal.getY(i) > 0) uv.setXY(i, (cx + position.getX(i)) / 6, (cz + position.getZ(i)) / 6);
    m.position.set(cx, y, cz); m.receiveShadow = true; scene.add(m);
  };
  const strip = (u1, v1, u2, v2, y, color) => p.block(u1, v1, u2, v2, .02, color, { y: y - .01, ...nsf });
  disc(8, .012, SIDEWALK); strip(462, 224, 506, 273, .012, SIDEWALK);
  disc(6.5, .026, CURB); strip(464, 233.6, 506, 260.4, .026, CURB);
  disc(6.25, .04, ASPHALT); strip(462, 234.6, 506, 259.4, .04, ASPHALT);
  for (const u of [476, 484, 492, 500]) strip(u - 2, 246.6, u + 2, 247.4, .056, 0xd8c860);

  // ---- board fence around every yard, following the plan's outline
  const outline = [[442.5, 84.4], [454.3, 129], [446.2, 131.4], [446.7, 133.4], [454.9, 131.2], [474.5, 202.4], [466.3, 204], [470.5, 223], [502.5, 223],
    [501.5, 275], [473.7, 275], [467.5, 298.2], [476.3, 302.8], [455.9, 365], [443.9, 361.8], [439.9, 373.4], [452.7, 378.2], [438.3, 419.4],
    [397.5, 405.6], [403.7, 388.8], [409.1, 389.6], [411.7, 382.2], [408.5, 380], [406.1, 384.2], [395.3, 380.8], [388.5, 394.4], [358.7, 381.8],
    [366.1, 362.6], [372.5, 364.2], [375.9, 355.4], [369.5, 350], [387.4, 305.6], [375, 281.6], [366.6, 251.2], [379.8, 216.4], [374.6, 213.8],
    [381, 197.4], [371.4, 163], [383.4, 158.2], [382.3, 148.4], [369.4, 150.4], [361.4, 126], [402, 114], [400.1, 99.4]];
  outline.forEach(([u1, v1], i) => {
    const [u2, v2] = outline[(i + 1) % outline.length], x1 = p.x(u1), z1 = p.z(v1), x2 = p.x(u2), z2 = p.z(v2);
    const len = Math.hypot(x2 - x1, z2 - z1), yaw = -Math.atan2(z2 - z1, x2 - x1), road = u1 > 500 && u2 > 500;
    const g = new THREE.Group();
    g.position.set((x1 + x2) / 2, 0, (z1 + z2) / 2); g.rotation.y = yaw; scene.add(g);
    p.turned(g.position.x, g.position.z, len + .12, .2, yaw, 12);
    if (road) return;
    const face = new THREE.Mesh(mapBoxGeometry(0, 1.2, 0, len + .12, 2.4, .16), k.mat(BOARD));
    face.position.y = 1.2; face.castShadow = face.receiveShadow = true; g.add(face);
    k.trim(g, add => {
      const posts = Math.max(1, Math.ceil(len / 2.8));
      for (const y of [.39, 2.01]) add(0, y, 0, len, .115, .24, 0x6b5036);
      add(0, 2.4, 0, len + .16, .07, .26, 0xa07f52);
      for (let j = 0; j <= posts; j++) { const x = (j / posts - .5) * len; add(x, 1.22, 0, .15, 2.5, .3, 0x65482e); add(x, 2.49, 0, .2, .06, .34, 0x97754b); }
    });
  });

  // ---- shared house parts
  const gable = (kit, x, y, z, half, depth, rise, roof, wall) => {
    const pitch = Math.atan2(rise, half), run = Math.hypot(half, rise), shape = new THREE.Shape();
    shape.moveTo(-half, 0); shape.lineTo(half, 0); shape.lineTo(0, rise); shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: depth - .32, bevelEnabled: false }), { position, normal, uv } = geo.attributes;
    for (let i = 0; i < position.count; i++) uv.setXY(i, (normal.getZ(i) ? position.getX(i) : position.getZ(i)) / 6, position.getY(i) / 6);
    const end = new THREE.Mesh(geo, kit.mat(wall));
    end.position.set(x, y, z - depth / 2 + .16); end.castShadow = end.receiveShadow = true; kit.scene.add(end);
    for (const side of [-1, 1]) {
      const mid = x + side * half / 2;
      kit.box(mid, y + rise / 2, z, run + .12, .105, depth, roof, ns).rotation.z = -side * pitch;
      for (const edge of [-1, 1]) kit.box(mid, y + rise / 2 - .05, z + edge * depth / 2, run + .16, .158, .105, TRIM, ns).rotation.z = -side * pitch;
      kit.box(x + side * half, y - .056, z, .17, .155, depth + .11, TRIM, ns);
    }
    kit.box(x, y + rise + .04, z, .23, .085, depth + .12, roof, ns);
    kit.trim(kit.scene, add => {
      for (const edge of [-1, 1]) {
        const face = z + edge * (depth / 2 - .13);
        add(x, y + rise * .38, face, 1.04, rise * .46, .1, TRIM);
        for (let i = 0; i < 4; i++) add(x, y + rise * (.23 + i * .093), face + edge * .056, .89, rise * .048, .025, 0x4d5351);
      }
    });
  };

  // A home in its own frame: street front at +z, garage on -x, balcony at -z.
  const HX = 4.15, HZ = 6.1, F = 2.8, H2 = 2.6, TOP = F + H2, prints = [];
  const home = (u, v, yaw, { wall, roof, plaster, couch, shutter, garage: [gx, gz1, gz2], chimney, porch }) => p.plot(u, v, yaw, (kit, plan, out) => {
    const T = .24, box = (...a) => kit.box(...a);
    const w = (x1, z1, x2, z2, gaps, { y = 0, h = F, color = wall, t = T } = {}) => plan.wall(x1, z1, x2, z2, h, color, { gaps, y, t });
    const door = (c, width = 1.3) => [c, width, 0, 2.2], pane = (c, width, lo = .95, hi = 2.45) => [c, width, lo, hi];
    // shell, both floors
    w(-HX, HZ, HX, HZ, [door(-2.3), pane(1.5, 2.4)]);
    w(-HX, -HZ, HX, -HZ, [door(-1.4), pane(2.1, 1.7)]);
    w(-HX, -HZ, -HX, HZ, [door(Math.max(gz1 + 1.4, -3.9)), pane(4.1, 1.6)]);
    w(HX, -HZ, HX, HZ, chimney > -2 ? [pane(4.3, 1.7), pane(-4, 1.7)] : [pane(4.3, 1.7)]);
    const up = { y: F, h: H2 };
    w(-HX, HZ, HX, HZ, [pane(-2, 2, .85, 2.2), pane(2, 2, .85, 2.2)], up);
    w(-HX, -HZ, HX, -HZ, [door(-1.4), pane(2.1, 1.7, .85, 2.2)], up);
    w(-HX, -HZ, -HX, HZ, [pane(Math.max((gz1 + gz2) / 2, -1.4), 1.7, .45, 2.35)], up);
    w(HX, -HZ, HX, HZ, [pane(4.3, 1.6, .85, 2.2)], up);
    // plaster skins inside each exterior wall, cut to the same openings
    for (const m of [...kit.scene.children]) {
      if (m.material !== kit.mat(wall)) continue;
      const { width, height, depth } = m.geometry.parameters, { x, y, z } = m.position, alongX = width > depth || Math.abs(Math.abs(z) - HZ) < .01;
      const nx = alongX ? 0 : -Math.sign(x), nz = alongX ? -Math.sign(z) : 0;
      const skin = (cy, h, off, t, c) => box(x + nx * off, cy, z + nz * off, alongX ? width : t, h, alongX ? t : depth, c, nsf);
      skin(y, height, .125, .014, plaster);
      if (Math.abs(y - height / 2) < .01 || Math.abs(y - height / 2 - F) < .01) skin(y - height / 2 + .08, .15, .14, .04, 0x7e5d41);
    }
    // rooms: living room at the front, kitchen behind; landing and two bedrooms above
    const inner = { color: INNER, t: .16 };
    w(-HX, -1.9, HX, -1.9, [door(-.6, 1.6)], inner);
    w(-HX, 2.6, HX, 2.6, [door(-.6, 1.4)], { ...inner, ...up }); w(-HX, -2.6, HX, -2.6, [door(-.2, 1.4)], { ...inner, ...up });
    box(0, .012, 2.1, HX * 2 - .2, .024, 7.9, OAK, nsf); box(0, .012, -4, HX * 2 - .2, .024, 4, 0xc4b69e, nsf);
    const hole = [2.55, -1.55, HX - .12, 2.25];
    plan.slab(-HX, -HZ, HX, HZ, F, OAK, hole, .15);
    plan.slab(-HX + .1, -HZ + .1, HX - .1, HZ - .1, F - .15, TRIM, hole, .02);
    box(0, TOP - .02, 0, HX * 2, .04, HZ * 2, TRIM, nsf);
    plan.stairs(3.3, 2.2, '-z', 7, F / 7, 1.45, STEP, 0, .53);
    for (let i = 0; i < 7; i++) box(2.5, (F / 7 * (i + 1) + .9) / 2, 2.2 - (i + .5) * .53, .1, F / 7 * (i + 1) + .9, .53, INNER);
    box(2.5, F + .45, .35, .1, .9, 3.8, INNER); box(3.3, F + .45, 2.25, 1.6, .9, .1, INNER);
    kit.trim(kit.scene, add => {
      add(2.5, F + .92, .35, .18, .06, 3.9, 0x67452d);
      for (let i = 0; i < 7; i++) add(3.3, F / 7 * (i + 1) - .02, 2.2 - (i + .5) * .53 + .02, 1.5, .05, .57, 0xaf8252);
    });
    const lamp = (x, y, z) => { box(x, y - .06, z, .51, .07, .51, 0x534f47, nsf); box(x, y - .12, z, .44, .08, .44, 0xffefcf, nsf); plan.lamps.push([x, y - .2, z]); };
    for (const y of [F - .17, TOP - .04]) { lamp(-1, y, 4.4); lamp(-1, y, y > F ? 0 : .8); lamp(0, y, -4.3); }
    plan.rooms.push([-HX, -HZ, HX, HZ, TOP - .05]);
    plan.deck([[-1.5, 4.4], [1.5, 4.4], [-3, 4.4], [-.6, 3.4], [-.6, 1.8], [-2.4, 0], [.8, 0], [-.2, -1.7], [1.6, -2.1], [3.3, -2], [-.2, -3.4], [-1.4, -4.6], [2, -4.4], [-3, Math.max((gz1 + gz2) / 2, -1.4)]], F);
    // roof with a stepped collision envelope
    gable(kit, 0, TOP, 0, HX + .5, HZ * 2 + 1, 1.15, roof, wall);
    for (let i = 0; i < 4; i++) kit.blocker(0, TOP + .15 + i * .29, 0, (HX + .5) * 2 * (1 - i * .25), .29, HZ * 2 + 1);
    // chimney breast on the open side
    box(HX + .5, 3.4, chimney, .8, 6.8, 2.2, 0x8a5a4a);
    box(HX + .5, 7, chimney, .95, .18, 2.35, 0x6d4a3e, ns);
    // garage: door to the drive, door to the house, walkable roof
    w(gx, gz1, -HX, gz1, []); w(gx, gz1, gx, gz2, [pane((gz1 + gz2) / 2, 1.6)]);
    w(gx, gz2, -HX, gz2, [[(gx - HX) / 2, 3.2, 0, 2.35]]);
    const gw = -HX - gx, gc = (gx - HX) / 2, gm = (gz1 + gz2) / 2, gd = gz2 - gz1;
    box(gc, .012, gm, gw, .024, gd, CONCRETE, nsf);
    plan.slab(gx - .2, gz1 - .12, -HX - .12, gz2 + .35, F + .05, roof, null, .2);
    box(gc, F - .06, gz2 + .36, gw + .3, .2, .06, TRIM, ns); box(gx - .2, F - .06, gm + .1, .06, .2, gd + .5, TRIM, ns);
    plan.rooms.push([gx, gz1, -HX, gz2, F - .1]); lamp(gc, F - .15, gm);
    plan.deck([[gc, gm], [-HX - .8, gm]], F + .05);
    box(gx + .55, .5, gz1 + 1.6, .8, 1, 2.2, 0x6e5b45); kit.crate(-HX - .8, gz1 + .9, .9);
    // crates up the back of the garage, then in through the side window
    for (let i = 0; i < 5; i++) {
      const x = -HX - .9 - (4 - i) * .95, top = (i + 1) * .5;
      box(x, top / 2, gz1 - .65, .95, top, 1, i % 2 ? 0x6e5e40 : 0x7a6a4a); plan.seeds.push([x, gz1 - .75, top]);
    }
    plan.seeds.push([-HX - 5.7, gz1 - .75, 0], [-HX - .9, gz1 + .5, F + .05]);
    // rear balcony over the patio, with an outside stair
    const [b1, b2] = porch, bz = -HZ - 3;
    box((b1 + b2) / 2, .03, bz - .6, b2 - b1 + 1.2, .06, 7, CONCRETE, nsf);
    plan.slab(b1, bz, b2, -HZ - .12, F, DECKING, null, .18);
    for (const x of [b1 + .1, b2 - .1]) box(x, F / 2 - .1, bz + .1, .16, F - .2, .16, DECKING);
    plan.stairs(b1 + .7, bz - 3.85, '+z', 7, F / 7, 1.3, STEP, 0, .55);
    const rail = (x, z, a, b) => {
      kit.blocker(x, F + .45, z, a, .9, b);
      kit.trim(kit.scene, add => {
        const long = Math.max(a, b), n = Math.round(long / .3);
        add(x, F + .88, z, a + .03, .07, b + .03, TRIM); add(x, F + .1, z, a, .06, b, TRIM);
        for (let i = 0; i <= n; i++) { const q = (i / n - .5) * (long - .06); add(x + (a > b ? q : 0), F + .48, z + (a > b ? 0 : q), .045, .8, .045, TRIM); }
      });
    };
    rail((b1 + 1.45 + b2) / 2, bz, b2 - b1 - 1.45, .08); rail(b2, bz + 1.45, .08, 2.9); rail(b1, bz + 1.45, .08, 2.9);
    plan.deck([[b1 + .8, bz + .7], [-1.4, bz + 1.6], [b2 - .8, bz + 1.4], [-1.4, -HZ - .8]], F);
    // front step and canopy
    box(-2.3, .06, HZ + .9, 2.4, .12, 1.7, CONCRETE, ns); box(-2.3, 2.62, HZ + .8, 2.6, .14, 1.7, roof, ns);
    for (const x of [-3.4, -1.2]) box(x, 1.28, HZ + 1.5, .14, 2.56, .14, TRIM);
    // furniture
    box(1.6, .4, 3.4, 2.2, .8, .95, couch); box(1.6, .32, 4.75, 1.2, .5, .6, 0x5f4531); box(-3.6, .5, 1.5, .8, 1, 1.9, 0x6b4c34);
    box(HX - .5, .5, -4.4, .75, 1, 2.6, 0xe4e0d4); box(1, .5, -HZ + .5, 1.3, 1, .7, 0xe4e0d4); box(-3.6, .95, -5.5, .8, 1.9, .8, 0xe9e7df); box(.9, .4, -3.6, 1.3, .8, .9, 0x7a5a3c);
    box(-3.1, F + .28, 4.9, 1.6, .56, 1.9, 0x53463a); box(3.4, F + .5, 3.3, .9, 1, .9, 0x84765a); box(3.1, F + .28, -4.9, 1.6, .56, 1.9, 0x53463a); box(-3.6, F + .5, -3.5, .8, 1, 1.2, 0x84765a);
    kit.trim(kit.scene, add => {
      add(1.6, .84, 3.08, 2.3, .34, .3, couch); for (const x of [.55, 2.65]) add(x, .72, 3.4, .28, .34, .98, couch);
      for (const x of [1.1, 2.1]) add(x, .83, 3.55, .94, .1, .62, new THREE.Color(couch).multiplyScalar(1.25).getHex());
      add(HX - .5, 1.02, -4.4, .8, .05, 2.65, 0x5d5a52); add(1, 1.02, -HZ + .5, 1.34, .05, .74, 0x5d5a52); add(1, 1.05, -HZ + .5, .6, .03, .4, 0x272b2c);
      for (const [x, z] of [[-3.1, 4.9], [3.1, -4.9]]) { add(x, F + .6, z, 1.64, .12, 1.94, 0xe5dcca); add(x, F + .64, z * .93, 1.66, .1, 1.4, couch); add(x, F + .7, z + Math.sign(z) * .72, 1.2, .14, .4, 0xf4efe2); }
      // shutters, corner boards, floor band, garage door track
      const flap = (x, y, z, size, sides) => sides ? add(x, y, z, .06, size, .42, shutter) : add(x, y, z, .42, size, .06, shutter);
      const pair = (c, width, y, size, at, sides) => { for (const s of [-1, 1]) { const q = c + s * (width / 2 + .33); flap(sides ? at : q, y, sides ? q : at, size, sides);
        for (let i = 0; i < 9; i++) sides ? add(at, y + (i - 4) * size / 9.5, q, .1, .03, .34, 0x2f3b39) : add(q, y + (i - 4) * size / 9.5, at, .34, .03, .1, 0x2f3b39); } };
      pair(1.5, 2.4, 1.7, 1.6, HZ + .15); for (const x of [-2, 2]) pair(x, 2, F + 1.52, 1.45, HZ + .15); for (const y of [1.7, F + 1.52]) pair(2.1, 1.7, y, 1.5, -HZ - .15);
      pair(4.3, 1.7, 1.7, 1.6, HX + .15, true); pair(4.3, 1.6, F + 1.52, 1.45, HX + .15, true);
      for (const x of [-HX - .04, HX + .04]) for (const z of [-HZ - .04, HZ + .04]) add(x, TOP / 2, z, .2, TOP, .2, TRIM);
      for (const z of [-HZ - .13, HZ + .13]) add(0, F, z, HX * 2, .22, .06, TRIM); add(HX + .13, F, 0, .06, .22, HZ * 2, TRIM);
      add(HX + .32, TOP / 2, HZ - .3, .1, TOP, .1, TRIM);
      for (const x of [gc - 1.7, gc + 1.7]) add(x, 1.18, gz2 + .14, .16, 2.36, .06, TRIM); add(gc, 2.45, gz2 + .14, 3.56, .18, .06, TRIM);
      for (const x of [gc - 1.5, gc + 1.5]) add(x, 2.5, gz2 - 1.6, .055, .055, 3, 0x4f5456);
    });
    prints.push({ at: out(1.2, -1.8), y: 1.65, yaw }, { at: out(-2.6, -1.8), y: 1.65, yaw });
    // drive and front walk
    box(gc, .02, gz2 + 2.6, Math.min(gw, 5.4), .03, 5.2, SIDEWALK, nsf); box(-2.3, .02, HZ + 3, 1.4, .03, 3, CONCRETE, nsf);
  });
  const N = .268, SO = 2.798;
  home(437.2, 185.5, N, { wall: TEAL, roof: 0x55504a, plaster: 0xc3d4cf, couch: 0x476676, shutter: 0x455467, garage: [-11.6, -5.9, .7], chimney: 0, porch: [-3.1, 2.7] });
  home(416.75, 311.6, SO, { wall: YELLOW, roof: 0x4e4a44, plaster: 0xe0d5bf, couch: 0x8a4736, shutter: 0x4c605a, garage: [-9.9, -2.5, 2.7], chimney: -4.1, porch: [-3.4, 2] });

  // ---- school bus and moving van, nose to tail across the turnaround
  const chrome = 0x888e91, gasket = 0x1d232a, headlight = 0xffebae;
  p.plot(458.9, 258.4, -1.31, k => {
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
  }
  p.wheels(busG, [-2.9, 2.9].flatMap(z => [[-1.17, z], [1.17, z]]), .5, .32);
  k.trim(busG, add => {
    // Roof seams and escape hatches are visible from both upstairs windows.
    for (let i = -4; i <= 4; i++) add(0, 3.13, i * .85, 2.48, .027, .045, 0xbcbdb3);
    for (const z of [-1.7, 1.7]) {
      add(0, 3.15, z, .86, .06, .78, gasket);
      add(0, 3.19, z, .79, .055, .71, 0xe3dfd1);
      add(0, 3.22, z + .24, .2, .025, .05, chrome);
    }
    add(0, 1.21, 5.67, 1.18, .69, .045, gasket);
    for (let j = 0; j < 7; j++) add(0, .949 + j*.09, 5.7, 1.1, .026, .025, chrome);
    add(0, 2.32, 4.31, .06, 1, .04, gasket);
    add(0, 2.71, 4.3, 2.2, .14, .025, 0x485462);
    add(0, 2.24, -4.22, 2.23, .93, .05, GLASS);
    add(0, 1.59, -4.25, .973, 2.16, .06, 0xe8b820);
    add(0, 2.24, -4.3, .81, .86, .05, GLASS);
    add(0, .59, -4.24, 2.54, .24, .1, gasket);
    for (const side of [-1,1]) {
      add(side * 1.28, 2.51, 4.17, .36, .045, .045, gasket);
      add(side * 1.45, 2.34, 4.17, .18, .39, .075, gasket);
      add(side * 1.45, 2.34, 4.126, .14, .34, .02, chrome);
      for (const z of [-4.2, 4.2])
        add(side * .72, 3.01, z, .17, .095, .14, 0xed841d);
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
    }
  });
    busG.scale.set(.95, .95, .88); busG.position.z = -.6;
    k.scene.add(busG);
    k.blocker(0, 1.48, -.6, 2.38, 2.96, 7.4); k.blocker(0, 1, 3.25, 2.2, 2, .36); k.blocker(0, .59, 4, 2.2, 1.18, 1.2);
  });
  p.plot(432.4, 241.2, 1.83, k => {
    const TRUCKX = 0, scene = k.scene;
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
      for (const y of [.7, 1.8, 2.9])
        add(TRUCKX + side * .93, y, -4.88, .26, .11, .055, chrome);
      add(TRUCKX + side * .54, 1.23, -4.94, .33, .06, .055, gasket);
      add(TRUCKX + side * .85, .37, -4.84, .26, .12, .08, 0xcd3523);
      add(TRUCKX+side*.819,.89,4.42,.336,.21,.085,headlight);
      add(TRUCKX+side*1.057,1.76,3.58,.05,.616,1.337,GLASS);
      add(TRUCKX+side*1.107,2.14,-1.5,.046,.31,6.597,0xa02b23);
      add(TRUCKX+side*1.107,1.91,-1.5,.046,.067,6.597,gasket);
      add(TRUCKX+side*.4,1.84,-4.9,.046,2.58,.05,chrome);
      for (let i=0; i<12; i++) add(TRUCKX+side*1.1,1.89,-4.6+i*.56,.033,2.86,.043,chrome);
    }
  });
  p.wheels(scene, [-3.9, -.5, 3.8].flatMap(z => [[-1.02, z], [1.02, z]]), .45, .3);

  });
  p.car(p.x(490.9), p.z(244), 0, 0x9a4a3a); p.car(p.x(391.9), p.z(255.8), -1.1, 0xd8d5c8);

  // ---- yards
  const low = (u1, v1, u2, v2, h, t, color) => p.slant(u1, v1, u2, v2, h, t, color);
  // clipped hedge: a solid core under uneven rounded clumps
  const hedge = (u, v, len, h, t, yaw) => p.plot(u, v, yaw, kit => {
    kit.blocker(0, h / 2, 0, len, h, t); kit.box(0, h / 2 - .06, 0, len - .2, h - .12, t * .74, HEDGE, ns);
    const n = Math.round(len / .26), rows = Math.round(h / .26), clumps = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), kit.mat(HEDGE), (n + 1) * (rows + 1));
    const pose = new THREE.Object3D();
    for (let i = 0; i <= n; i++) for (let j = 0; j <= rows; j++) {
      const q = (i * 7 + j * 5) % 9 / 9;
      pose.position.set((i / n - .5) * (len - .1), .12 + j / rows * (h - .16), (q - .5) * .06);
      pose.scale.set(.2 + q * .06, .2 + q * .05, t * (.52 + q * .06)); pose.updateMatrix();
      clumps.setMatrixAt(i * (rows + 1) + j, pose.matrix);
    }
    clumps.castShadow = clumps.receiveShadow = true; kit.scene.add(clumps);
  });
  hedge(425.8, 107.1, 6.2, 1.5, .5, Math.atan2(7.4, 23.8)); low(443.5, 101.4, 447, 101.9, 2, .16, BOARD);
  low(377.9, 207.4, 389.5, 212.4, 1.1, .12, TRIM); low(384.5, 297.4, 391.5, 293.4, 1.1, .12, TRIM); low(411.5, 264.4, 417.9, 274.2, 1.1, .14, TRIM);
  p.turnedBox(p.x(407.1), p.z(118.4), 1.1, 2.1, 2.6, .24, 0xdad7cc); p.turnedBox(p.x(407.1), p.z(118.4), 1.3, .14, 2.8, .24, BOARD, 2.1);
  hedge(455.2, 303.4, 3.2, 1.15, 1.15, Math.PI / 2 - .35);
  // open shelter across the foot of the south yard
  p.plot(420.8, 404.4, -.33, (kit, plan) => {
    plan.wall(-5.3, -2.1, 5.3, -2.1, 2.6, BOARD, { gaps: [[-3.4, 1.9, 0, 2.25], [3.4, 1.9, 0, 2.25]], t: .16 });
    plan.slab(-5.4, -2.5, 5.4, 2.1, 2.75, 0x6a6660, null, .14);
    plan.rooms.push([-5.4, -2.1, 5.4, 2.1, 2.6]); plan.lamps.push([0, 2.4, 0]); kit.box(0, 2.5, 0, .8, .08, .2, 0xffefcf, nsf);
    kit.box(0, .012, 0, 10.6, .024, 4.2, CONCRETE, nsf); kit.box(0, .5, 1.4, 2.6, 1, .7, 0x7a5a3c); kit.crate(-4.6, 1.3, 1); kit.barrel(4.6, 1.3);
  });
  // vegetable bed and swings
  const beds = [];
  p.plot(377, 137, N, (kit, plan, out) => {
    beds.push({ at: out(0, 0), yaw: N }); kit.box(0, .03, 0, 3.6, .06, 3.6, DIRT, nsf);
    for (let i = -1; i < 2; i++) kit.box(0, .084, i * 1.2, 3.2, .055, .4, 0x483224, ns);
  });
  p.plot(424, 376, -.34, kit => {
    const red = 0x9a3a30, chain = 0x3a3a38;
    for (const z of [-1.55, 1.55]) { for (const s of [-1, 1]) kit.beam(s * .95, .05, z, 0, 2.05, z, .1, red, ns); kit.beam(-.72, .62, z, .72, .62, z, .08, red, ns); }
    kit.box(0, 2.05, 0, .14, .14, 3.35, red, ns);
    for (const z of [-.62, .62]) { for (const x of [-.16, .16]) kit.beam(x, 1.95, z, x, .52, z, .035, chain, ns); kit.box(0, .44, z, .52, .07, .26, 0x2f5f8f, ns); }
    for (const z of [-1.55, 1.55]) kit.blocker(0, 1, z, 1.6, 2, .16);
  });
  for (const [u, v, s] of [[448, 112, 1.2], [394, 128, 1.1], [464, 190, 1], [390, 372, 1.2], [446, 384, 1.1], [462, 330, 1], [383, 330, 1], [452, 148, 1]]) k.crate(p.x(u), p.z(v), s);
  for (const [u, v] of [[377, 195], [464, 212], [472, 268], [380, 285], [444, 354], [376, 171], [446, 97]]) k.barrel(p.x(u), p.z(v));
  for (const [u, v, len, yaw] of [[462, 160, 3, N + Math.PI / 2], [384, 348, 3, .35 + Math.PI / 2], [398, 222, 2.6, -.5]]) hedge(u, v, len, 1.3, .8, yaw);

  // ---- street furniture and the welcome sign
  const lampPost = (u, v, dir) => {
    const x = p.x(u), z = p.z(v);
    k.box(x, 1.9, z, .18, 3.8, .18, STEEL); k.blocker(x, 1.9, z, .34, 3.8, .34); k.box(x + dir * .55, 3.75, z, 1.1, .1, .12, STEEL, ns); k.box(x + dir * 1.05, 3.62, z, .45, .16, .3, 0xf0e8c0, ns);
  };
  lampPost(474, 229.5, -1); lampPost(474, 266, -1); lampPost(410, 236, 1);
  for (const [u, v] of [[423, 218], [430, 279]]) { k.box(p.x(u), .5, p.z(v), .12, 1, .12, 0x50524f); k.box(p.x(u), 1.12, p.z(v), .34, .26, .55, 0x9a3a30); }
  const wires = [], poles = [[500.5, 226], [470, 218], [470, 281], [500.5, 272]].map(([u, v]) => [p.x(u), p.z(v)]);
  for (const [x, z] of poles) { k.box(x, 3.1, z, .24, 6.2, .24, POLE); k.blocker(x, 3.1, z, .34, 6.2, .34); k.box(x, 5.75, z, .16, .16, 2.2, POLE, ns); }
  for (const [[x1, z1], [x2, z2]] of [[poles[0], poles[1]], [poles[1], poles[2]], [poles[2], poles[3]]]) for (const o of [-.9, .9])
    for (let i = 0; i < 16; i++) for (const j of [i, i + 1]) { const t = j / 16; wires.push(x1 + (x2 - x1) * t, 5.86 - 2 * t * (1 - t), z1 + (z2 - z1) * t + o); }
  const cables = new THREE.BufferGeometry();
  cables.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
  scene.add(new THREE.LineSegments(cables, new THREE.LineBasicMaterial({ color: 0x303335 })));
  const sign = { u: 385, v: 233, yaw: -.36 };
  p.plot(sign.u, sign.v, sign.yaw, kit => {
    for (const z of [-1.7, 1.7]) kit.box(0, 1.35, z, .16, 2.7, .16, BOARD);
    kit.box(0, 2.5, 0, .14, 1.5, 4, 0xe8e2cc); kit.box(0, 1.35, 0, .12, .9, 1.5, 0x2e2f33);
  });

  // ---- barricade where the road leaves town
  k.sandbags(p.x(499), .55, p.z(247), 1, 1.1, 8.6, 0x8f8060);
  for (const v of [228, 238, 248, 258, 270]) k.box(p.x(502), .9, p.z(v), .1, 1.8, .1, 0x4a4a48);
  for (const y of [1.35, 1.7]) k.box(p.x(502), y, p.z(249), .04, .04, 12.6, 0x3a3a38);
  p.truck(p.x(518), p.z(248), Math.PI / 2, 0x4a5240);

  // ---- the rest of the test town, all out of bounds
  const dummy = (x, z, yaw, w, d, color, stories = 2) => {
    const g = p.plot(x / .25 + p.u0, z / .25 + p.v0, yaw, kit => {
      const h = stories * 2.7;
      kit.box(0, h / 2, 0, w, h, d, color, ns); gable(kit, 0, h, 0, w / 2 + .4, d + .8, 1.1, 0x5a554e, color);
      kit.trim(kit.scene, add => {
        for (const s of [-1, 1]) for (let f = 0; f < stories; f++) for (const x of [-w / 4, w / 4]) {
          add(x, 1.6 + f * 2.7, s * (d / 2 + .02), 1.8, 1.4, .06, TRIM); add(x, 1.6 + f * 2.7, s * (d / 2 + .05), 1.6, 1.2, .05, 0x27303a); add(x, 1.6 + f * 2.7, s * (d / 2 + .08), .06, 1.2, .04, TRIM);
          for (const e of [-1, 1]) { add(s * (w / 2 + .02), 1.6 + f * 2.7, e * d / 4, .06, 1.4, 1.6, TRIM); add(s * (w / 2 + .05), 1.6 + f * 2.7, e * d / 4, .05, 1.2, 1.4, 0x27303a); }
        }
        for (const s of [-1, 1]) for (const e of [-1, 1]) add(s * w / 2, h / 2, e * d / 2, .22, h, .22, TRIM);
        add(0, 1.1, d / 2 + .06, 1.2, 2.2, .1, 0x8a3a30);
      });
    });
    return g;
  };
  dummy(-24, 1, 1.35, 11, 8, PINK); dummy(25, -26, -1.2, 9, 8, YELLOW, 1); dummy(27, 25, -1.9, 10, 8, TEAL); dummy(-27, 24, 1.6, 9, 8, TEAL, 1);
  dummy(-29, -24, 1.2, 10, 8, YELLOW); dummy(-6, -55, .2, 11, 8, PINK, 1); dummy(12, 54, 3, 11, 8, PINK);
  k.trim(scene, add => {
    const x = -20, z = -52;
    for (const a of [-1, 1]) for (const b of [-1, 1]) add(x + a, 7, z + b, .18, 14, .18, 0x9096a0);
    for (const y of [2.5, 6.5, 10.5, 13.8]) for (const s of [-1, 1]) { add(x, y, z + s, 2.2, .14, .14, 0x9096a0); add(x + s, y, z, .14, .14, 2.2, 0x9096a0); }
    add(x, 15.6, z, 4.6, 2.4, .3, 0x2e2f33); add(x, 15.6, z + .18, 3.6, 1.3, .06, 0xd83a30);
  });

  const spawns = {
    tf: p.points([[425, 97], [433, 97], [410, 107], [447, 122], [426, 118], [388, 124], [370, 128], [398, 134]]),
    sp: p.points([[366, 379], [378, 385], [372, 371], [386, 378], [445, 379], [440, 392], [432, 385], [400, 372]]),
  };
  const bounds = { x: W, z: D };
  return {
    name: 'TSAR TAVERNS', bounds, spawns, graph: p.graph(bounds, 2.1, spawns), rooms: p.rooms, lamps: p.lamps, glow: .42,
    prints, beds, sign: { x: p.x(sign.u), z: p.z(sign.v), yaw: sign.yaw }, glassPoint: [cx, 3.6, cz],
    trees: [[466, 98], [484, 150], [490, 190], [508, 205], [512, 295], [490, 325], [478, 372], [466, 410], [380, 418], [345, 400], [348, 345], [356, 300], [350, 200], [352, 165], [342, 118], [378, 92], [420, 66], [452, 70]]
      .map(([u, v], i) => [p.x(u), p.z(v), 8 + i * 5 % 7]),
    sun: { color: 0xfff2d8, intensity: 1, pos: [30, 45, 20] },
    hemi: { sky: 0xbcd8ec, ground: 0x4e6a3a, intensity: .75 },
    windows: k.windows,
  };
}
