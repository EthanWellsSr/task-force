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
  const STEEL = 0x78807d, STEEL2 = 0x767b76, STEELD = 0x434945,
        TRUSS = 0x373933, FLOOR = 0x898478, PLY = 0xc6a26c, PLY2 = 0xab8655,
        WOOD = 0x8a6d4a, BOARD = 0x8a8478, SANDBAG = 0x8f8060, CRATE = 0x6f5f3f;
  const ns = { solid: false }, nsf = { solid: false, shadow: false };
  scene.background = new THREE.Color(0x9aa4ae);
  scene.fog = new THREE.Fog(0x9aa4ae, 60, 130);
  k.finish('plywood', PLY, PLY2, WOOD);
  k.finish('corrugated', STEEL, STEEL2);
  k.finish('concrete', FLOOR);
  k.box(0, -.55, 0, 1200, 1, 1200, 0x5f6a52, nsf);
  k.box(0, -.5, 0, W * 2 + 4, 1, D * 2 + 4, FLOOR);

  // Match-local paint layers. Do not change the shared finishes or draw
  // from gameplay randomness when rebuilding the range.
  function paintLayer(width, height, seed, draw) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    draw(canvas.getContext('2d'), random);
    const map = new THREE.CanvasTexture(canvas);
    map.flipY = false;
    map.anisotropy = 4;
    return map;
  }

  // Copy the base tile before painting. MapKit projects V from world height,
  // so the damp edge stays at floor level even on a cropped wall section.
  function weatherFinish(colours, seed, paint) {
    if (typeof document === 'undefined') return;
    const { width, height, data } = k.mat(colours[0]).map.image;
    const map = paintLayer(width, height, seed, (ctx, random) => {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
      paint(ctx, random);
    });
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    for (const colour of colours) k.mat(colour).map = map;
  }

  weatherFinish([PLY, PLY2, WOOD], 317, (ctx, random) => {
    const grime = ctx.createLinearGradient(0,0,0,74);
    grime.addColorStop(0,'#382816ab');
    grime.addColorStop(1,'#65543700');
    ctx.fillStyle = grime;
    ctx.fillRect(0,0,512,74);
    for (let i = 0; i < 850; i++) {
      ctx.fillStyle = i % 3 ? '#422a1418' : '#fff4c64a';
      ctx.fillRect(random()*512,random()*512,.4+random()*2,random()*55);
    }
    // Small splits and knots run along the veneer grain.
    for (let i = 0; i < 45; i++) {
      const x = 6+random()*500, y = random()*512;
      ctx.strokeStyle = '#512d1866';
      ctx.beginPath();
      ctx.ellipse(x,y,1+random()*2,3+random()*6,0,0,Math.PI*2);
      ctx.stroke();
      ctx.fillStyle = '#462b1d77';
      ctx.fillRect(x-1,y-3,2,6);
      ctx.fillRect(x,y,1,random()*34);
    }
    for (let i = 0; i < 9; i++) {
      const x = random()*512, y = 61+random()*124;
      for (let n = 0; n < 5; n++) {
        const u = x+(random()-.5)*44, v = y+(random()-.5)*38;
        ctx.fillStyle = '#794d2b88';
        ctx.beginPath();
        ctx.arc(u,v,1.5+random()*2,0,Math.PI*2);
        ctx.fill();
        ctx.fillStyle = '#fff6d4';
        ctx.fillRect(u-1,v-2,1,3+random()*6);
        ctx.fillStyle = '#271d15';
        ctx.fillRect(u-1,v-1,2,2);
      }
    }
    // Dust, splinters and old adhesive cling to the lower kick zone.
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = i%4 ? '#37221555' : '#f6ddab88';
      ctx.fillRect(random()*512,random()**2*61,1+random()*4,1+random()*2);
    }
  });

  weatherFinish([STEEL, STEEL2], 810, (ctx, random) => {
    // Fasteners sit four texels into every second rib. Oxide bleeds
    // downwards from the bolt and collects under horizontal laps.
    for (let y = 0; y <= 512; y += 64) {
      for (let x = 4; x < 512; x += 32) {
        if (random() < .49) continue;
        const length = 9 + random()**2 * 96;
        const drip = ctx.createLinearGradient(x,y,x,y-length);
        drip.addColorStop(0, '#682c10ed');
        drip.addColorStop(.22, '#aa48159c');
        drip.addColorStop(1, '#ae642400');
        ctx.fillStyle = drip;
        for (let n = 0; n < 4; n++)
          ctx.fillRect(x + random()*7-4,y,1+random()*2,-length*random());
        ctx.fillStyle = '#34241b';
        ctx.fillRect(x-1,y-1,3,3);
      }
      if (y%128) continue;
      for (let n = 0; n < 115; n++) {
        ctx.fillStyle = n%3 ? '#85371465' : '#65301596';
        ctx.fillRect(random()*512,y+random()*5,random()*9,-random()*9);
      }
    }
    for (let i = 0; i < 84; i++) {
      const x = random()*512, y = random()*512;
      for (let j = 0; j < 16; j++) {
        ctx.fillStyle = j%4 ? '#963a1670' : '#562b19b8';
        ctx.fillRect(x+(random()-.5)*12,y+(random()-.5)*22,1+random()*3,random()*5);
      }
    }
  });

  // Abraded concrete shows pale stone and dark pits where the surface
  // paste has worn off. Keep this tile local to the range floor.
  weatherFinish([FLOOR],329,(ctx,random) => {
    for (let n=0;n<14500;n++) {
      const x = random()*512, y = random()*512;
      const size = .5+random()**4*1.8;
      ctx.fillStyle = n%3 ? '#493f346c' : '#fff7deaa';
      ctx.fillRect(x,y,size,size*.78);
    }
    for (let axis=0;axis<2;axis++) {
      for (let seam=0;seam<512;seam+=128) {
        for (let n=0;n<24;n++) {
          const u = random()*512, run = 1+random()**2*19;
          for (let j=0;j<run;j++) {
            const chip = random()*Math.sin(Math.PI*j/run)*4;
            ctx.fillStyle = '#51473789';
            ctx.fillRect(u+j,seam-chip,1,2+chip*1.7);
            ctx.fillStyle = '#fff2ce9c';
            ctx.fillRect(u+j,seam+2+chip*.7,1,1);
          }
        }
      }
      ctx.translate(512,0);
      ctx.rotate(Math.PI/2);
    }
  });

  // Positions are shared by the floor stains and loose fragments. A local
  // sequence keeps each scatter stable across restarts and graphics checks.
  function scatterSeed(seed) {
    return () => {
      seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
      return seed/4294967296;
    };
  }
  const damagedEdges = [[521,188,false],[515,236,false],[522,284,false],
    [499,225,true],[499,207,true],[499,262,true],[424,110,false],[475,386,false],
    [437,146,false],[460,350,false],[436,182,false],[418,318,false],[390,184,false]];
  const spalls = [];
  const chipRandom = scatterSeed(677);
  for (const [x,z] of p.points([[425,429],[456,431],[478,427],[505,431],
    [450,316],[485,305],[426,267],[462,238],[379,290],[502,199],[530,275],
    [362,150],[395,338],[477,177],[387,221],[514,325],[346,310]])) {
    for (let n=0;n<6;n++) {
      const angle = chipRandom()*Math.PI*2, distance = chipRandom()*1.32;
      spalls.push([x+distance*Math.cos(angle),z+distance*Math.sin(angle),.033+chipRandom()**2*.089]);
    }
  }
  // One draw for all the loose aggregate. The lower facets sit in the slab.
  const chips = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1),k.mat(0xffffff),spalls.length*6);
  const chipPose = new THREE.Object3D();
  spalls.forEach(([x,z,r],i) => {
    for (let n=0;n<6;n++) {
      const t = chipRandom()*Math.PI*2, d = r*(1.1+chipRandom()*4);
      const size = r*(.12+.32*chipRandom());
      chipPose.position.set(x+Math.cos(t)*d,.002,z+Math.sin(t)*d);
      chipPose.rotation.set(0,chipRandom()*Math.PI,0);
      chipPose.scale.set(size,size*.43,size*(.4+chipRandom()*.55));
      chipPose.updateMatrix();
      chips.setMatrixAt(i*6+n,chipPose.matrix);
      chips.setColorAt(i*6+n,new THREE.Color([0x867e6d,0xaaa08c,0x605948,0xb6a98e][n%4]));
    }
  });
  chips.receiveShadow = true;
  chips.frustumCulled = false;
  scene.add(chips);

  if (typeof document !== 'undefined') {
    // Small impact edges need more texels than the hall-wide dust layer.
    const pits = paintLayer(256,256,219,(ctx,random) => {
      for (let n=0;n<16;n++) {
        const x = 32+n%4*64, y = 32+Math.floor(n/4)*64;
        for (const [r,tint] of [[19,'#b3a58d'],[16,'#716452'],[11,'#423a2e'],[6,'#302b25']]) {
          ctx.beginPath();
          ctx.fillStyle = tint;
          for (let j=0;j<17;j++) {
            const a = j*Math.PI*2/17, d = r*(.58+random()*.73);
            ctx.lineTo(x+Math.cos(a)*d,y+Math.sin(a)*d);
          }
          ctx.fill();
        }
        for (let i=0;i<92;i++) {
          ctx.fillStyle = i%3 ? '#443a2b99' : '#ded4b591';
          ctx.fillRect(x+random()*38-19,y+random()*38-19,1+random()*2,2);
        }
      }
    });
    const pockmarks = rangeFaces(pits,face => spalls.forEach(([x,z,r],i) => {
      face(x-r*1.8,0,z+r*1.3,[r*3.6,0,0],[0,0,-r*2.6],i%4/4,Math.floor(i%16/4)/4,.25,.25);
    }));
    pockmarks.alphaTest = .4;
  }

  // World-sized overlay keeps cracks unique and tyre marks under the wrecks.
  if (typeof document !== 'undefined') {
    const map = paintLayer(1024, 2048, 541, (ctx, random) => {
      ctx.translate(512, 1024);
      ctx.scale(30, 30);
      function stain(x, z, radius, colour) {
        const wash = ctx.createRadialGradient(x,z,0,x,z,radius);
        wash.addColorStop(0, colour);
        wash.addColorStop(1, 'rgba(44,35,24,0)');
        ctx.fillStyle = wash;
        ctx.fillRect(x-radius,z-radius,radius*2,radius*2);
      }
      for (let i = 0; i < 420; i++)
        stain((random()-.5)*34, (random()-.5)*64, .2+random()*2.9, '#392d2040');
      for (let i = 0; i < 95; i++) {
        let x = Math.round(random()*20-10)*1.5, z = Math.round(random()*40-20)*1.5;
        const angle = random()*Math.PI*2;
        ctx.beginPath();
        ctx.moveTo(x,z);
        for (let j = 0; j < 19; j++) {
          x += .13*Math.cos(angle) + (random()-.5)*.23;
          z += .13*Math.sin(angle) + (random()-.5)*.23;
          ctx.lineTo(x,z);
        }
        ctx.lineWidth = .065;
        ctx.strokeStyle = '#50433446';
        ctx.stroke();
        ctx.lineWidth = .023;
        ctx.strokeStyle = '#211f1cb0';
        ctx.stroke();
      }
      for (const [x,z] of p.points([[406,209],[467,266]])) {
        stain(x,z,2.2,'#181614ee');
        for (let i = 0; i < 55; i++)
          stain(x+random()*2-1,z+random()*3-1.5,.08+random()*.65,'#201b17a0');
        for (const side of [-1,1]) for (let i = 0; i < 7; i++) {
          ctx.beginPath();
          const u = x+side*.83+i*.028;
          ctx.moveTo(u,z);
          ctx.quadraticCurveTo(u,z+4,u-.7,z+6+random());
          ctx.strokeStyle = '#211f1b42';
          ctx.lineWidth = .02+random()*.025;
          ctx.stroke();
        }
      }
      // Short rubber scuffs collect where the drill turns at the stairs.
      for (const [x,z] of p.points([[424,104],[475,392],[436,273],[521,188],[515,236],[522,284]])) {
        for (let i = 0; i < 90; i++) {
          ctx.save();
          ctx.translate(x+random()*3-1.5,z+random()*3-1.5);
          ctx.rotate(random()*Math.PI);
          ctx.fillStyle = '#241f1850';
          ctx.fillRect(0,0,.05+random()*.28,.015+random()*.045);
          ctx.restore();
        }
      }
      // Slabs vary in age. Saw-cut patches and crumbling edges follow
      // the same 1.5 m joints as the underlying concrete tile.
      for (let i=-11;i<11;i++) for (let j=-21;j<21;j++) {
        const x = i*1.5, z = j*1.5;
        ctx.fillStyle = random()<.5 ? '#30261b11' : '#d6c7aa11';
        ctx.fillRect(x+.026,z+.026,1.45,1.45);
        if (random()>.105) continue;
        const w = .35+random()*.96, d = .21+random()*.61;
        ctx.save();
        ctx.translate(x+.05,z+.05);
        ctx.fillStyle = '#4e4b4259';
        ctx.fillRect(0,0,w,d);
        ctx.lineWidth = .023;
        ctx.strokeStyle = '#302d286e';
        ctx.strokeRect(0,0,w,d);
        for (let n=0;n<106;n++) {
          ctx.fillStyle = n%3 ? '#28241e3b' : '#e0d8bb52';
          ctx.fillRect(random()*w,random()*d,.02+random()*.045,.027);
        }
        ctx.restore();
      }

      for (let lane=0;lane<6;lane++) {
        const x = p.x(432+lane*16), z = p.z(409);
        stain(x,z+.47,1.32,'#29251fd6');
        stain(x-.83,z-.81,.95,'#372919ad');
        for (let j=0;j<120;j++) {
          const offset = (random()-.5)*1.93;
          stain(x+offset,z+random()*2.4-.95,.04+random()*.29,'#2c251d33');
        }
      }
      for (const [u,v,alongZ] of damagedEdges) for (const side of [-1,1]) {
        const x = p.x(u)+(alongZ ? 0 : side*1.18);
        const z = p.z(v)+(alongZ ? side*1.18 : 0);
        stain(x,z,.73,'#99673283');
        for (let n=0;n<115;n++) {
          const angle = random()*Math.PI*2, radius = random()*.6;
          ctx.fillStyle = n%2 ? '#cea36183' : '#4c311954';
          ctx.fillRect(x+Math.cos(angle)*radius,z+Math.sin(angle)*radius,.034,.026);
        }
      }
      for (const [x,z,r] of spalls) stain(x,z,r*3.4,'#30261fa0');
    });
    const wear = new THREE.Mesh(new THREE.PlaneGeometry(1024/30,2048/30),
      new THREE.MeshBasicMaterial({ map, transparent:true, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1 }));
    wear.rotation.x = -Math.PI/2;
    // Plane V increases northward. Match canvas rows to world +Z.
    map.flipY = true;
    scene.add(wear);
  }

  // Batch faces with the same texture without changing collision geometry.
  function rangeFaces(texture, draw, unlit = false) {
    const pos = [], uv = [], indices = [];
    draw((x,y,z,across,along,u,v,du,dv) => {
      const base = pos.length/3;
      for (const [a,b] of [[0,0],[1,0],[1,1],[0,1]]) {
        for (let i=0;i<3;i++) pos.push([x,y,z][i]+across[i]*a+along[i]*b);
        uv.push(u+a*du,v+b*dv);
      }
      indices.push(base,base+1,base+2,base,base+2,base+3);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const Finish = unlit ? THREE.MeshBasicMaterial : THREE.MeshLambertMaterial;
    const material = new Finish({map:texture,side:THREE.DoubleSide,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2});
    const mesh = new THREE.Mesh(geometry,material);
    mesh.receiveShadow = true;
    scene.add(mesh);
    return material;
  }

  // ---- shell
  for (const s of [-1, 1]) {
    k.wall('z', -D - .4, D + .4, s * (W + .2), SHELL, .4, STEEL);
    k.wall('x', -W, W, s * (D + .2), SHELL, .4, STEEL2);
    k.blocker(s * (W + .8), 7, 0, 1, 14, D * 2 + 4);
    k.blocker(0, 7, s * (D + .8), W * 2 + 4, 14, 1);
  }
  // Face each bay into the hall so printed details read correctly from
  // either side. Offsets are measured inward from the collision wall.
  function wallBays(draw) {
    let id = 0;
    for (const sign of [-1,1]) for (const end of [false,true]) {
      const half = end ? W : D, count = end ? 4 : 9, width = 2*half/count;
      for (let i=0;i<count;i++) {
        const mid = -half+(i+.5)*width;
        const panel = (face,bottom,height,offset,span,u,v,du,dv,shift=0) => {
          if (end) face(mid+sign*(span/2-shift),bottom,sign*(D-offset),[-sign*span,0,0],[0,height,0],u,v,du,dv);
          else face(sign*(W-offset),bottom,mid-sign*(span/2-shift),[0,0,sign*span],[0,height,0],u,v,du,dv);
        };
        draw(panel,width,id++);
      }
    }
  }
  if (typeof document !== 'undefined') {
    const skirting = paintLayer(1024,1024,231,(ctx,random) => {
      for (let row=0;row<8;row++) {
        ctx.save();
        ctx.translate(0,row*128);
        ctx.beginPath();
        ctx.rect(0,0,1024,128);
        ctx.clip();
        const grime = ctx.createLinearGradient(0,0,0,128);
        grime.addColorStop(0,'#302921');
        grime.addColorStop(.5,'#55564b');
        grime.addColorStop(1,'#3a413e');
        ctx.fillStyle = grime;
        ctx.fillRect(0,0,1024,128);
        ctx.fillStyle = '#d79a37';
        ctx.fillRect(0,110,1024,18);
        for (let x=0;x<1024;x+=256) {
          ctx.fillStyle = '#242823';
          ctx.fillRect(x,0,3,128);
          for (const u of [x+11,x+245]) for (const y of [14,99]) {
            ctx.fillStyle = '#241d16';
            ctx.fillRect(u-3,y-3,7,7);
            ctx.fillStyle = '#979587';
            ctx.fillRect(u-2,y,5,2);
          }
        }
        for (let n=0;n<3000;n++) {
          const u = random()*1024, v = n%4 ? random()*128 : 110+random()*18;
          ctx.fillStyle = ['#311e146a','#b6b0944b','#4d3422ac'][n%3];
          ctx.fillRect(u,v,random()**4*22+1,random()*3+1);
        }
        for (let n=0;n<3;n++) metalHits(ctx,random,70+random()*880,43+random()*58,6,57,3.2);
        ctx.restore();
      }
    });
    rangeFaces(skirting,face => wallBays((panel,width,id) => {
      panel(face,.004,1.071,.093,width-.39,0,((id*5)%8+.006)/8,1,.988/8);
    }));
  }

  // Keep the roof open from above for aerial cameras. The two continuous
  // roof lights cast bands of daylight across the course.
  const roof = 9.6, bay = D * 2 / 9;
  for (const sign of [-1, 1]) {
    k.box(sign * (W + .2), (roof + SHELL) / 2, 0, .4, roof - SHELL, D * 2, STEEL, ns);
    k.box(0, (roof + SHELL) / 2, sign * (D + .2), W * 2 + .8, roof - SHELL, .4, STEEL2, ns);
  }
  for (const [x, width] of [[-14.3, 4.6], [0, 11], [14.3, 4.6]]) {
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(width, D * 2), k.mat(STEEL));
    // Match the roof rib pitch to the cladding instead of stretching
    // one tile across the entire length of the shed.
    const uv = sheet.geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, (x + uv.getX(i)*width)/6, uv.getY(i)*D/3);

    sheet.rotation.x = Math.PI / 2;
    sheet.position.set(x, roof, 0);
    sheet.castShadow = true;
    sheet.frustumCulled = false;
    scene.add(sheet);
  }
  if (typeof document !== 'undefined') {
    // Each bay occupies one atlas cell. The four-by-two pane boundaries
    // line up with the steel mullions, even on the wider end walls.
    const glass = paintLayer(1536,2080,318,(ctx,random) => {
      for (let id=0;id<26;id++) for (let pane=0;pane<8;pane++) {
        ctx.save();
        ctx.translate((id%2)*768+(pane%4)*192,Math.floor(id/2)*160+Math.floor(pane/4)*80);
        ctx.beginPath();
        ctx.rect(0,0,192,80);
        ctx.clip();
        const shade = ctx.createLinearGradient(0,0,0,80);
        const replacement = random()<.09;
        shade.addColorStop(0,replacement ? '#78817e' : '#6d7876');
        shade.addColorStop(.26,replacement ? '#a5a897' : '#9fb1b5');
        shade.addColorStop(.9,replacement ? '#d2ccaa' : '#c6d8dc');
        shade.addColorStop(1,'#839597');
        ctx.fillStyle = shade;
        ctx.fillRect(0,0,192,80);
        for (let n=0;n<160;n++) {
          ctx.fillStyle = n%3 ? '#37281419' : '#fff4e721';
          ctx.fillRect(random()*192,random()**3*80,1+random()*4,random()**3*42+1);
        }
        for (const x of [0,192]) {
          const dust = ctx.createLinearGradient(x,0,x===0 ? 22 : 170,0);
          dust.addColorStop(0,'#37281793');
          dust.addColorStop(1,'#62533800');
          ctx.fillStyle = dust;
          ctx.fillRect(x===0 ? 0 : 170,0,22,80);
        }
        if (random()<.26) {
          const u = 24+random()*144, v = 16+random()*48;
          for (let ray=0;ray<13;ray++) {
            const angle = (ray+random()*.73)*Math.PI*2/13;
            const r = 9+random()**2*107;
            ctx.beginPath();
            ctx.moveTo(u,v);
            for (let j=1;j<=7;j++)
              ctx.lineTo(u+r*j/7*Math.cos(angle)+random()*4-2,v+r*j/7*Math.sin(angle)+random()*4-2);
            ctx.strokeStyle = ray%3 ? '#354342ab' : '#ffffffdc';
            ctx.lineWidth = .65+random()*.86;
            ctx.stroke();
          }
          ctx.fillStyle = '#e0e5dc';
          ctx.beginPath();
          ctx.arc(u,v,6,0,2*Math.PI);
          ctx.fill();
          ctx.fillStyle = '#353935';
          ctx.beginPath();
          ctx.arc(u,v,3.4,0,2*Math.PI);
          ctx.fill();
        }
        ctx.restore();
      }
    });
    rangeFaces(glass,face => wallBays((panel,width,id) => {
      panel(face,4.3,1.2,.079,width-1.6,(id%2)/2,Math.floor(id/2)/13,.5,1/13);
    }),true);
  }

  if (typeof document !== 'undefined') {
    const wallMarks = paintLayer(1024,1024,816,(ctx,random) => {
      for (let id=0;id<26;id++) {
        const x = id%8*128, y = Math.floor(id/8)*128;
        ctx.save();
        ctx.translate(x,y+128);
        ctx.scale(1,-1);
        ctx.fillStyle = '#e2d5b1';
        ctx.font = '900 88px Arial';
        ctx.textAlign = 'center';
        ctx.fillText(String(id+1).padStart(2,'0'),64,104,114);
        ctx.fillRect(12,115,104,5);
        ctx.globalCompositeOperation = 'destination-out';
        for (let n=0;n<690;n++) ctx.fillRect(random()*124,random()*124,1+random()*4,1+random()*2);
        ctx.restore();
      }
      for (let i=0;i<8;i++) {
        ctx.save();
        ctx.translate(i%4*256,512+Math.floor(i/4)*256);
        ctx.beginPath();
        ctx.rect(0,0,256,256);
        ctx.clip();
        if (i<4) {
          // Backing sheets over failed panes, with a darker bolted border.
          ctx.fillStyle = i%2 ? '#76583a' : '#66553f';
          ctx.fillRect(0,0,256,256);
          for (let n=0;n<750;n++) {
            ctx.fillStyle = n%2 ? '#39251553' : '#d3b57f53';
            ctx.fillRect(random()*256,random()*256,1+random()*70,1+random()*3);
          }
          ctx.strokeStyle = '#3e362b';
          ctx.lineWidth = 16;
          ctx.strokeRect(0,0,256,256);
          for (const x of [14,128,242]) for (const y of [20,236]) {
            ctx.fillStyle = '#282720';
            ctx.fillRect(x-4,y-6,8,12);
          }
        } else {
          metalHits(ctx,random,124,118,11,96,3.3);
        }
        ctx.restore();
      }
    });
    const marks = rangeFaces(wallMarks,face => wallBays((panel,width,id) => {
      panel(face,5.87,1.08,.012,1.08,(id%8)/8,Math.floor(id/8)/8,.125,.125);
      const shift = (id*17%13-6)*.37;
      if (id%3!==0)
        panel(face,1.13+(id%6)*.29,1.24,.012,1.38,(id%4)/4,.75,.25,.25,shift);
      if (id%4!==1) return;
      const cell = (width-1.6)/4, pane = Math.floor(id/4)%4;
      const offset = (pane-1.5)*cell;
      panel(face,4.3+(pane%2)*.6,.6,.094,cell,pane*.25,.5,.25,.25,offset);
    }));
    marks.transparent = true;
    marks.depthWrite = false;
  }
  // Inward-facing roof glazing admits the existing directional light.
  // Only its underside renders, keeping overhead cameras above the roof clear.
  if (typeof document !== 'undefined') {
    const roofGlass = paintLayer(1024,1024,636,(ctx,random) => {
      for (let n=0;n<16;n++) {
        ctx.save();
        ctx.translate(n%4*256,Math.floor(n/4)*256);
        ctx.beginPath();
        ctx.rect(0,0,256,256);
        ctx.clip();
        ctx.fillStyle = n%5 ? '#adb9b666' : '#c3b49788';
        ctx.fillRect(0,0,256,256);
        for (let i=0;i<4;i++) {
          const edge = ctx.createLinearGradient(0,0,0,36);
          edge.addColorStop(0,'#34281dda');
          edge.addColorStop(.3,'#6350396a');
          edge.addColorStop(1,'#6a513100');
          ctx.fillStyle = edge;
          ctx.fillRect(0,0,256,36);
          for (let j=0;j<170;j++) {
            ctx.fillStyle = j%3 ? '#35231533' : '#98826050';
            ctx.fillRect(random()*256,random()**3*27,1+random()*4,1+random()**3*31);
          }
          ctx.translate(256,0);
          ctx.rotate(Math.PI/2);
        }
        for (let j=0;j<120;j++) {
          ctx.fillStyle = j%4 ? '#fffce31c' : '#57463226';
          ctx.fillRect(random()*256,0,1+random()*2,256);
        }
        if (n===3 || n===10) {
          ctx.fillStyle = '#535453ef';
          ctx.fillRect(0,0,256,256);
          for (let j=0;j<256;j+=12) {
            ctx.fillStyle = '#151b1b77';
            ctx.fillRect(j,0,4,256);
            ctx.fillStyle = '#9395888b';
            ctx.fillRect(j+5,0,3,256);
          }
        }
        ctx.restore();
      }
    });
    const glazing = rangeFaces(roofGlass,face => {
      for (const s of [-1,1]) for (let i=0;i<36;i++) for (let j=0;j<4;j++) {
        const tile = (i*7+j*3+(s+1)*5+Math.floor(i/3))%16;
        const x = (s<0 ? -12 : 5.5)+j*1.625;
        face(x,roof-.02,-D+i*bay/4,[1.625,0,0],[0,0,bay/4],
          tile%4*.25,Math.floor(tile/4)*.25,.25,.25);
      }
    },true);
    glazing.transparent = true;
    glazing.depthWrite = false;
    glazing.side = THREE.FrontSide;
  }
  k.trim(scene,add => {
    for (const s of [-1,1]) {
      for (const j of [1,3])
        add(s*(5.5+j*1.625),9.51,0,.068,.115,D*2,TRUSS);
      for (let i=1;i<36;i++) if (i%4)
        add(s*8.75,9.5,-D+i*bay/4,6.5,.125,.065,STEELD);
    }
  });

  // Suspended fluorescent fittings. Static tube colours keep the hall
  // steady during play. Leave the position above the tower canopy vacant.
  function eachFixture(draw) {
    for (let row=0;row<9;row++) for (let col=-1;col<=1;col++) {
      if (row===4 && col===0) continue;
      draw(col*8.75,-D+(row+.5)*bay,row*3+col+1);
    }
  }
  const lamps = new THREE.Group();
  k.trim(lamps, add => eachFixture((x,z,id) => {
    for (const side of [-1,1]) {
      const failed = (id*3+side)%11===0;
      const glow = (id+side)%5===0 ? 0xd2d9ce : 0xfff1cb;
      add(x+side*.095,7.955,z,.077,.065,2.51,failed ? 0x64645c : glow);
    }
  }));
  lamps.children[0].material = new THREE.MeshBasicMaterial();
  lamps.children[0].frustumCulled = false;
  scene.add(lamps);

  k.trim(scene,add => eachFixture((x,z,id) => {
    const housing = id%4 ? 0x424440 : 0x5c4532;
    add(x,8.08,z,.42,.18,2.8,housing);
    add(x,7.988,z,.36,.017,2.57,0x938b73);
    for (const side of [-1,1]) {
      add(x,8.8,z+side,.035,1.32,.035,TRUSS);
      add(x,8.22,z+side,.106,.13,.092,STEELD);
      add(x,7.966,z+side*1.29,.383,.129,.083,0x655a49);
      add(x+side*.18,7.907,z,.026,.029,2.64,TRUSS);
    }
    for (let n=-3;n<=3;n++) {
      if (id%6===1 && n===1) continue;
      add(x,7.892,z+n*.365,.38,.017,.022,0x363739);
    }
  }));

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
        for (let i = 0; i <= bays; i++) panel(-half + i * width, roof / 2, .06, .4, roof, .14, STEELD);
        for (let i = 0; i < bays; i++) {
          const u = -half + (i + .5) * width;
          panel(u, 4.24, .14, width - 1.35, .1, .28, STEELD);
          for (const y of [4.3, 4.9, 5.5]) panel(u, y, .1, width - 1.5, .055, .065, TRUSS);
          for (let j = -2; j <= 2; j++) panel(u + j * (width - 1.6) / 4, 4.9, .1, .055, 1.25, .065, TRUSS);
        }
      }
    }
    for (let i = 0; i <= 9; i++) {
      const z = -D + i * bay;
      for (const y of [8.4, 9.38]) add(0, y, z, W * 2, .18, .22, TRUSS);
      for (const x of [-W + .3, W - .3]) add(x, 8.85, z, .55, 1.4, .3, STEELD);
    }
    for (const x of [-12, -8.75, -5.5, 0, 5.5, 8.75, 12]) add(x, 9.49, 0, .16, .2, D * 2, TRUSS);
  });
  // Patched truss joints and clamped conduit follow the structural bays.
  // Keep the entire run against the shell, above the play space.
  k.trim(scene,add => {
    for (let i=0;i<=9;i++) {
      const z = -D+i*bay;
      for (let j=1;j<20;j++) {
        const x = -W+j*W/10, y = j%2 ? 9.32 : 8.46;
        const plate = (i*7+j)%5===0 ? 0x694331 : 0x484740;
        add(x,y,z,.41,.304,.248,plate);
        for (const s of [-1,1]) add(x+s*.128,y,z,.051,.055,.276,0x8a806a);
      }
      for (const s of [-1,1]) {
        const x = s*(W-.2);
        add(x,8.25,z,.32,.59,.45,0x503e31);
        for (const dy of [-.17,.17]) add(x,8.25+dy,z,.362,.065,.49,0x83735d);
        if (i===0 || i===9) continue;
        add(s*(W-.128),.57,z,.08,1.14,.443,0x383733);
        for (const y of [.22,.85,1.39,4.25,5.48]) {
          add(s*(W-.127),y,z,.106,.166,.43,0x594839);
          for (const side of [-1,1])
            add(s*(W-.185),y,z+side*.146,.03,.047,.047,0x9d9178);
        }
        add(s*(W-.176),1.053,z,.031,.072,.405,0xb38a42);
        add(s*(W-.24),7.35,z,.17,.32,.23,STEELD);
      }
    }
    for (const s of [-1,1]) {
      for (const y of [7.29,7.41]) add(s*(W-.275),y,0,.069,.069,D*2,0x564b40);
      for (let i=0;i<9;i++) {
        const z = -D+(i+.5)*bay;
        add(s*(W-.22),7.35,z,.245,.47,.46,0x444743);
        add(s*(W-.346),7.35,z,.034,.39,.38,0x6f6d62);
        add(s*(W-.22),8.55,z,.057,2.03,.057,0x53493c);
        for (const offset of [-1.64,1.64]) add(s*(W-.158),7.35,z+offset,.332,.25,.05,TRUSS);
      }
    }
  });

  // Alternating diagonal webs share one draw across all ten trusses.
  const webs = new THREE.InstancedMesh(new THREE.BoxGeometry(), k.mat(TRUSS), 200);
  const step = W / 10;
  for (let i = 0; i < webs.count; i++) {
    const m = new THREE.Matrix4().makeRotationZ((i % 2 ? -1 : 1) * Math.atan(.98 / step));
    m.scale(new THREE.Vector3(Math.hypot(step, .98), .095, .12));
    webs.setMatrixAt(i, m.setPosition(-W + (i % 20 + .5) * step, 8.89, -D + Math.floor(i / 20) * bay));
  }
  webs.frustumCulled = false;
  scene.add(webs);
  k.box(-32, 5, -8, 14, 10, 60, 0x6a7480, nsf);
  k.box(32, 5, 6, 14, 10, 60, 0x707a86, nsf);
  k.box(4, 5, -52, 30, 10, 14, 0x66707c, nsf);

  // ---- partitions, straight from the plan
  const H = 2.7, partitions = [], casings = [], cuts = [];
  function wall(a,b,c,d,gaps,h=H) {
    const start = scene.children.length;
    p.wall(a,b,c,d,h,PLY,{gaps,t:.14});
    for (const [u,width,sill=0,top=2.2] of gaps || []) {
      const alongX = b===d;
      const x = p.x(alongX ? u : a), z = p.z(alongX ? b : u);
      const at = (v,y,out) => alongX ? [x+v,y,z+out] : [x+out,y,z+v];
      cuts.push({at,alongX,width,sill,top});
    }
    for (const mesh of scene.children.slice(start)) {
      if (mesh.material === k.mat(PLY)) partitions.push(mesh);
      else casings.push(mesh);
    }
  }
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

  // Work from the cut pieces, not the full wall span. Stop each repair
  // inside the framing battens and never bridge a sill or doorway.
  function eachSheet(draw) {
    const random = scatterSeed(475);
    for (const mesh of partitions) {
      const {width,height,depth} = mesh.geometry.parameters;
      const {x,y,z} = mesh.position;
      const horizontal = width>depth, span = Math.max(width,depth);
      const count = Math.ceil(span/1.6), pitch = (span-.1)/count;
      if (height<.58 || pitch<.51) continue;
      for (let i=0;i<count;i++) {
        const mid = (i+.5-count/2)*pitch;
        const at = (u,v,out) => horizontal ? [x+mid+u,v,z+out] : [x+out,v,z+mid+u];
        const across = w => horizontal ? [w,0,0] : [0,0,w];
        const available = pitch-.13;
        const damage = Math.min(available,.54+random()*.67);
        const centre = (random()-.5)*(available-damage);
        const h = Math.min(damage*.85,height-.31);
        const level = Math.min(y+height/2-.14-h/2,Math.max(y-height/2+.2+h/2,.71+random()*1.19));
        draw({at,across,available,centre,level,damage,h});
      }
    }
  }

  // A dark bore, fractured veneer and pale exit splinters. Both sides
  // of a sheet share hit locations but the exit face loses more wood.
  function plyHit(ctx,random,x,y,r,exit) {
    const scale = exit ? 1.8 : 1;
    const wash = ctx.createRadialGradient(x,y,0,x,y,4*r*scale);
    wash.addColorStop(0,'#371c0996');
    wash.addColorStop(1,'#3d220e00');
    ctx.fillStyle = wash;
    ctx.fillRect(x-4*r*scale,y-4*r*scale,8*r*scale,8*r*scale);
    for (let i=0;i<12;i++) {
      ctx.fillStyle = i%2 ? '#eec17a' : '#72431d';
      ctx.fillRect(x+(random()-.5)*r*3,y-r,random()*r*.7,(random()-.42)*r*8*scale);
    }
    ctx.beginPath();
    for (let i=0;i<13;i++) {
      const a = i*Math.PI*2/13, length = r*(.7+random()*.61);
      ctx.lineTo(x+length*Math.cos(a),y+length*Math.sin(a)*scale);
    }
    ctx.fillStyle = '#211307';
    ctx.fill();
  }
  if (typeof document !== 'undefined') {
    const impacts = paintLayer(1536,1536,814,(ctx,random) => {
      for (let tile=0;tile<18;tile++) {
        const hits = [];
        for (let i=0;i<7+tile%8;i++) {
          const a = random()*Math.PI*2, r = random()*100;
          hits.push([128+Math.cos(a)*r,128+Math.sin(a)*r*.78,2+random()*3.5]);
        }
        for (let side=0;side<2;side++) {
          ctx.save();
          ctx.translate(tile%6*256,(Math.floor(tile/6)+3*side)*256);
          ctx.beginPath();
          ctx.rect(1,1,254,254);
          ctx.clip();
          // Former patch footprints remain visible around newer damage.
          // A separate seed keeps the underlying impact locations fixed.
          if ((tile+side*2)%4===0) {
            const wear = scatterSeed(991+tile);
            ctx.save();
            ctx.translate(118+wear()*20,128);
            ctx.rotate((wear()-.5)*.095);
            const w = 168+wear()*59, h = 124+wear()*86;
            ctx.fillStyle = '#f3cc834a';
            ctx.fillRect(-w/2,-h/2,w,h);
            for (const sign of [-1,1]) {
              for (let j=0;j<82;j++) {
                ctx.fillStyle = j%3 ? '#462a114f' : '#e4c08a72';
                ctx.fillRect(sign*w/2+wear()*4-2,(wear()-.5)*h,wear()*3,wear()*9);
                ctx.fillRect((wear()-.5)*w,sign*h/2+wear()*3-2,wear()*7,wear()*2);
              }
              for (let j=0;j<4;j++) {
                const x = sign*(w/2-9), y = (j/3-.5)*(h-19);
                ctx.fillStyle = '#6b311881';
                ctx.fillRect(x-1.5,y,3,-wear()*21);
                ctx.fillStyle = '#362313';
                ctx.beginPath();
                ctx.arc(x,y,2.6,0,2*Math.PI);
                ctx.fill();
              }
            }
            ctx.restore();
          }

          for (const hit of hits) plyHit(ctx,random,...hit,side);
          ctx.restore();
        }
      }
    });
    const random = scatterSeed(132);
    const scars = rangeFaces(impacts,face => eachSheet(({at,across,centre,level,damage,h}) => {
      const tile = Math.floor(random()*18);
      if (random()<.18) return;
      for (const side of [-1,1])
        face(...at(centre-damage/2,level-h/2,side*.073),across(damage),[0,h,0],
          tile%6/6,Math.floor(tile/6)/6+(side>0 ? .5 : 0),1/6,1/6);
    }));
    scars.transparent = true;
    scars.depthWrite = false;
  }

  // Screw offcuts over some of the damaged areas. Older repairs have
  // acquired a second generation of holes and dark streaks under the screws.
  if (typeof document !== 'undefined') {
    const offcuts = paintLayer(1024,768,428,(ctx,random) => {
      for (let i=0;i<12;i++) {
        ctx.save();
        ctx.translate(i%4*256,Math.floor(i/4)*256);
        ctx.beginPath();
        ctx.rect(0,0,256,256);
        ctx.clip();
        ctx.fillStyle = ['#ae8251','#937049','#c19964','#87613d','#b59562'][i%5];
        ctx.fillRect(0,0,256,256);
        for (let j=0;j<1750;j++) {
          ctx.fillStyle = j%3 ? '#421e0b29' : '#ffe2a846';
          ctx.fillRect(random()*256,random()*256,random()**3*112+2,1+random());
        }
        for (let j=0;j<6;j++) {
          ctx.strokeStyle = '#49240e6c';
          ctx.beginPath();
          ctx.ellipse(random()*256,random()*256,17,4,0,0,2*Math.PI);
          ctx.stroke();
        }
        if (i%3===0) {
          ctx.fillStyle = '#382b1ca6';
          ctx.fillRect(0,125,256,4);
          ctx.fillStyle = '#e6bd82';
          ctx.fillRect(0,129,256,2);
        }
        for (const x of [14,242]) for (const y of [16,92,163,240]) {
          ctx.fillStyle = '#6632116e';
          ctx.fillRect(x-2,y,4,-random()*36);
          ctx.fillStyle = '#352711';
          ctx.beginPath();
          ctx.arc(x,y,5,0,Math.PI*2);
          ctx.fill();
          ctx.fillStyle = '#b6a484';
          ctx.fillRect(x-3,y-2,6,2);
        }
        if (i%3!==1) for (let n=0;n<3+i%5;n++)
          plyHit(ctx,random,49+random()*148,40+random()*166,3+random()*3,false);
        ctx.restore();
      }
    });
    const random = scatterSeed(752);
    k.trim(scene,add => {
      rangeFaces(offcuts,face => eachSheet(({at,across,centre,level,damage,h}) => {
        if (random()>.48) return;
        const side = random()<.5 ? -1 : 1;
        const w = damage*(.56+.4*random()), height = h*(.54+.4*random());
        const tile = Math.floor(random()*12);
        const [dx,,dz] = across(w);
        add(...at(centre,level,side*.084),dx || .028,height,dz || .028,0x5b4026);
        face(...at(centre-w/2,level-height/2,side*.1),across(w),[0,height,0],
          tile%4/4,Math.floor(tile/4)/3,.25,1/3);
      }));
    });
  }

  // Wrap the existing jambs, lintels and sills, including the return faces
  // visible when crossing a threshold. Keep all four doorway cuts intact.
  if (typeof document !== 'undefined') {
    const frameSkin = paintLayer(1024,1024,963,(ctx,random) => {
      for (let row=0;row<8;row++) {
        ctx.save();
        ctx.translate(0,128*row);
        ctx.beginPath();
        ctx.rect(0,0,1024,128);
        ctx.clip();
        ctx.fillStyle = row<4 ? '#67503b' : '#b8ae8b';
        ctx.fillRect(0,0,1024,128);
        for (let i=0;i<2300;i++) {
          ctx.fillStyle = i%3 ? '#37200d3d' : '#f5cc8a64';
          ctx.fillRect(random()*1024,random()*128,random()**3*103,1+random());
        }
        for (let i=0;i<560;i++) {
          const x = random()*1024, edge = i%2 ? 128 : 0;
          const depth = 1+random()**3*25;
          ctx.fillStyle = i%3 ? '#503018ad' : '#d49647';
          ctx.fillRect(x,edge,random()*23,edge ? -depth : depth);
        }
        for (let i=0;i<16;i++) {
          const x = 36+random()*952, y = random()*128;
          plyHit(ctx,random,x,y,3+random()*6,i%3===0);
          ctx.fillStyle = '#381e11ac';
          ctx.fillRect(x,y,random()*80-40,2);
        }
        for (let i=0;i<5;i++) {
          const x = 24+244*i;
          ctx.fillStyle = '#30261c';
          ctx.beginPath();
          ctx.arc(x,64,8,0,2*Math.PI);
          ctx.fill();
          ctx.fillStyle = '#938069';
          ctx.fillRect(x-5,62,10,4);
        }
        ctx.restore();
      }
    });
    const frame = new THREE.MeshLambertMaterial({map:frameSkin});
    casings.forEach((mesh,i) => {
      const isWindow = mesh.material === k.mat(0xe3dece);
      mesh.material = frame;
      const {width,height,depth} = mesh.geometry.parameters;
      const {position,uv} = mesh.geometry.attributes;
      const vertical = height>width && height>depth;
      for (let j=0;j<position.count;j++) {
        const x = position.getX(j)/width, y = position.getY(j)/height, z = position.getZ(j)/depth;
        const u = vertical ? y : width>depth ? x : z;
        const normal = mesh.geometry.attributes.normal;
        const v = vertical ? (normal.getX(j) ? z : x) :
          normal.getY(j) ? (width>depth ? z : x) : y;
        const row = (isWindow ? 4 : 0)+(i+Math.floor(j/4))%4;
        uv.setXY(j,.5+u*.992,(row+.5+v*.96)/8);
      }
    });
  }

  function deckBoards(ctx,random) {
    // Six metres of staggered stock. Replaced boards are lighter than
    // the surrounding wood. Twin rows of rusty nails follow the joists.
    for (let row=0;row<24;row++) {
      ctx.save();
      ctx.translate(0,row*40);
      const joint = 120*(1+Math.floor(random()*7));
      ctx.fillStyle = ['#936f49','#98744d','#886744','#826143','#a37f57'][row%5];
      ctx.fillRect(0,0,960,40);
      ctx.fillStyle = row%7 ? '#35251723' : '#e4c58d62';
      ctx.fillRect(joint,0,960-joint,40);
      for (let n=0;n<410;n++) {
        ctx.fillStyle = n%3 ? '#361d0b20' : '#f8dfae3d';
        ctx.fillRect(random()*960,random()*40,random()**3*138+2,.5+random());
      }
      for (let n=0;n<6;n++) {
        const u = random()*960, v = random()*40;
        ctx.strokeStyle = '#42251178';
        ctx.beginPath();
        ctx.ellipse(u,v,6+random()*9,2+random()*2,0,0,Math.PI*2);
        ctx.stroke();
        ctx.fillStyle = '#41241183';
        ctx.fillRect(u-5,v-1,10,2);
      }
      ctx.fillStyle = '#372616';
      ctx.fillRect(0,0,960,2);
      ctx.fillRect(joint,0,2,40);
      ctx.fillStyle = '#c99d68';
      ctx.fillRect(0,2,960,1);
      for (let u=9;u<960;u+=120) for (const v of [8,32]) {
        ctx.fillStyle = '#4528116a';
        ctx.fillRect(u-3,v-3,6,6);
        ctx.fillStyle = '#292624';
        ctx.fillRect(u-1.5,v-1.5,3,3);
        ctx.fillStyle = '#a89979';
        ctx.fillRect(u-1,v-1,2,1);
      }
      ctx.restore();
    }
    for (let i=0;i<920;i++) {
      ctx.save();
      ctx.translate(random()*960,random()*960);
      ctx.rotate(random()*Math.PI);
      ctx.fillStyle = i%3 ? '#25190f36' : '#f3d5a246';
      ctx.fillRect(0,0,random()*49,1+random()*3);
      ctx.restore();
    }
  }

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

  // Sacrificial boards on either side of the firing slots. These stop
  // below the sightline and leave the clear width of each port unchanged.
  if (typeof document !== 'undefined') {
    const patches = paintLayer(512,1024,239,(ctx,random) => {
      for (let i=0;i<4;i++) {
        ctx.save();
        ctx.translate(0,256*i);
        ctx.beginPath();
        ctx.rect(0,0,512,256);
        ctx.clip();
        ctx.fillStyle = ['#916744','#a5794f','#86603d','#b68a5c'][i];
        ctx.fillRect(0,0,512,256);
        for (let j=0;j<2100;j++) {
          ctx.fillStyle = j%2 ? '#492e1b26' : '#ffdfaa3b';
          ctx.fillRect(random()*512,random()*256,2+random()**3*106,1+random());
        }
        for (const y of [1,85,169,252]) {
          ctx.fillStyle = '#352319';
          ctx.fillRect(0,y,512,3);
          ctx.fillStyle = '#ddae76';
          ctx.fillRect(0,y+3,512,1);
        }
        for (const x of [19,489]) for (const y of [16,67,101,150,187,235]) {
          ctx.fillStyle = '#372413';
          ctx.beginPath();
          ctx.arc(x,y,5,0,Math.PI*2);
          ctx.fill();
          ctx.fillStyle = '#87745c';
          ctx.fillRect(x-3,y-3,6,6);
        }
        // Long chips follow the grain. Concentrate old hits near the port.
        for (let j=0;j<34;j++) {
          const x = 40+random()**2*426, y = 12+random()*233;
          for (let n=0;n<11;n++) {
            ctx.fillStyle = n%2 ? '#e4b372c9' : '#4a2b18ac';
            ctx.fillRect(x-random()*19,y+random()*14-7,random()*41,1+random()*2);
          }
          ctx.fillStyle = '#27190e';
          ctx.beginPath();
          ctx.ellipse(x,y,3+random()*4,2+random()*3,0,0,Math.PI*2);
          ctx.fill();
        }
        ctx.restore();
      }
    });
    rangeFaces(patches,face => {
      for (const s of [-1,1]) {
        const x = p.x(s>0 ? 439 : 460), z = p.z(s>0 ? 145.6 : 350.4);
        for (const side of [-1,1]) for (const front of [-1,1]) {
          const row = (s>0 ? 0 : 2)+(side>0 ? 1 : 0);
          face(x+side*1.39,2.86,z+front*.098,[side*1.75,0,0],[0,.84,0],
            0,row*.25+.002,1,.246);
        }
      }
    });
  }
  k.trim(scene,add => {
    for (const s of [-1,1]) {
      const x = p.x(s>0 ? 439 : 460), z = p.z(s>0 ? 145.6 : 350.4);
      const paint = s>0 ? 0x35545b : 0x8e3924;
      add(x,2.912,z,2.53,.08,.255,0x65462d);
      add(x,2.93,z-s*.119,2.38,.029,.057,0xa88a61);
      add(x,2.78,z-s*.068,2.46,.14,.062,paint);
      for (const side of [-1,1]) {
        add(x+side*2.265,3.28,z,1.76,.849,.19,0x65432a);
        add(x+side*1.335,3.36,z,.094,1.04,.222,0x715238);
        for (const y of [2.95,3.61]) {
          add(x+side*1.34,y,z,.11,.17,.24,0x50493e);
          add(x+side*1.34,y,z,.043,.043,.26,0xa49980);
        }
        add(x+side*1.07,2.76,z,.125,.29,.226,0x504537);
        add(x+side*1.07,2.68,z,.044,.044,.244,0x988463);
      }
    }
  });

  const uprights = [];
  // Frame individual sheets without bridging the doorway and window cuts.
  k.trim(scene, add => {
    for (const mesh of scene.children) {
      if (mesh.material !== k.mat(PLY)) continue;
      const {width, height, depth} = mesh.geometry.parameters;
      const {x, y, z} = mesh.position;
      const alongX = width > depth, span = Math.max(width, depth);
      const batten = (u, v, w, h, extra, tint) => alongX
        ? add(x + u, v, z, w, h, depth + extra, tint)
        : add(x, v, z + u, width + extra, h, w, tint);
      if (span < .3) continue;
      if (height < .6) {
        batten(0,y+height/2-.05,span,.11,.045,0x805d3a);
        continue;
      }
      // The casings already cap the window sills and doorway edges.
      const touches = (u,v) => casings.some(frame => {
        const {x:fx,y:fy,z:fz} = frame.position;
        const {width:w,height:h,depth:d} = frame.geometry.parameters;
        return Math.abs(fx-x-(alongX ? u : 0))<=w/2 &&
          Math.abs(fz-z-(alongX ? 0 : u))<=d/2 && Math.abs(fy-v)<=h/2;
      });
      const underSill = touches(0,y+height/2-.05);
      if (!underSill)
        batten(0, y + height / 2 - .05, span + .008, .11, .045, 0x805d3a);
      if (y - height / 2 < .01) batten(0, .1, span + .012, .2, .05, 0x66513b);
      const sheets = Math.ceil(span / 1.6);
      for (let i = 0; i <= sheets; i++) {
        const u = (i/sheets-.5)*(span-.1);
        if (touches(u,y)) continue;
        const length = height-(underSill ? .11 : .01);
        batten(u,y-(underSill ? .05 : 0),.085,length,.075,0x99764c);
        if (partitions.includes(mesh))
          uprights.push({x:x+(alongX ? u : 0),z:z+(alongX ? 0 : u),alongX,length});
      }
    }
    for (const sign of [-1, 1]) {
      const x = p.x(sign > 0 ? 446 : 453), z = p.z(sign > 0 ? 110 : 386);
      const paint = sign > 0 ? 0x35545b : 0x8e3924;
      for (const y of [.12, 1.95]) add(x, y, z - sign * .01, 4.8, .18, .08, 0x705138);
      for (const offset of [-2.32, 2.32]) {
        add(x + offset, 1, z - sign * .035, .16, 2, .12, 0x896640);
        add(x + offset, 1.45, z - sign * .04, .165, .56, .13, paint);
      }
    }
  });

  // Skin the narrow battens separately so the grain follows the timber
  // and nails line up with the feet and heads of the studs.
  if (typeof document !== 'undefined') {
    const stock = paintLayer(768,1024,462,(ctx,random) => {
      for (let i=0;i<12;i++) {
        ctx.save();
        ctx.translate(64*i,0);
        ctx.beginPath();
        ctx.rect(0,0,64,1024);
        ctx.clip();
        ctx.fillStyle = ['#91673e','#956f49','#735234','#ac8353'][i%4];
        ctx.fillRect(0,0,64,1024);
        for (let j=0;j<1300;j++) {
          ctx.fillStyle = j%3 ? '#35210e2b' : '#f8dfaa46';
          ctx.fillRect(random()*64,random()*1024,1+random(),random()**3*102);
        }
        const dirt = ctx.createLinearGradient(0,0,0,173);
        dirt.addColorStop(0,'#2c1c10d9');
        dirt.addColorStop(1,'#59391900');
        ctx.fillStyle = dirt;
        ctx.fillRect(0,0,64,173);
        for (let j=0;j<75;j++) {
          ctx.fillStyle = j%3 ? '#422309a8' : '#dab478bf';
          ctx.fillRect(j%2 ? 0 : 64,random()*1024,(j%2 ? 1 : -1)*random()*9,random()*31);
        }
        for (let j=0;j<i%5;j++)
          plyHit(ctx,random,random()*52+6,213+random()*573,6+random()*5,false);
        for (const y of [31,87,318,610,892,984]) {
          const x = 20+random()*24;
          ctx.fillStyle = '#552e16ac';
          ctx.fillRect(x-3,y,6,-random()*42);
          ctx.fillStyle = '#291c12';
          ctx.beginPath();
          ctx.ellipse(x,y,6,4,0,0,Math.PI*2);
          ctx.fill();
          ctx.fillStyle = '#b19b77';
          ctx.fillRect(x-3,y,6,2);
        }
        ctx.restore();
      }
    });
    rangeFaces(stock,face => uprights.forEach(({x,z,length,alongX},i) => {
      for (const side of [-1,1]) {
        const offset = side*.108;
        face(x+(alongX ? -.0425 : offset),.005,z+(alongX ? offset : -.0425),
          alongX ? [.085,0,0] : [0,0,.085],[0,length,0],
          ((i*5+side+1)%12+.02)/12,0,.96/12,1);
      }
    }));
  }

  // Only finish freestanding panel ends. The opposite faces at junctions
  // and the inside edges of cut openings already have their own trim.
  if (typeof document !== 'undefined') {
    const edges = paintLayer(512,1024,413,(ctx,random) => {
      for (let i=0;i<4;i++) {
        ctx.save();
        ctx.translate(i*128,0);
        ctx.beginPath();
        ctx.rect(0,0,128,1024);
        ctx.clip();
        ctx.fillStyle = '#926d43';
        ctx.fillRect(0,0,128,1024);
        for (let k=0;k<6;k++) for (const side of [0,1]) {
          ctx.fillStyle = k%2 ? '#76512e' : '#c6a06c';
          ctx.fillRect(side ? 125-k*3 : k*3,0,3,1024);
        }
        for (let j=0;j<1700;j++) {
          ctx.fillStyle = j%3 ? '#49271133' : '#fbe3ac70';
          ctx.fillRect(random()*128,random()*1024,1+random()*2,random()*72);
        }
        for (let j=0;j<7;j++) {
          const x = j%2 ? 119 : 9, y = 44+random()*932;
          plyHit(ctx,random,x,y,7+random()*5,true);
          ctx.fillStyle = '#2c1c10bc';
          ctx.fillRect(x,y,2,random()*114);
        }
        for (const y of [106,471,865]) {
          ctx.fillStyle = '#462e1b';
          ctx.beginPath();
          ctx.ellipse(63,y,9,5,0,0,Math.PI*2);
          ctx.fill();
          ctx.fillStyle = '#ad9c7e';
          ctx.fillRect(58,y,11,3);
        }
        ctx.restore();
      }
    });
    const neighbours = [...partitions,...casings];
    rangeFaces(edges,face => partitions.forEach((mesh,i) => {
      const {width,height,depth} = mesh.geometry.parameters;
      const {x,y,z} = mesh.position;
      if (y-height/2>.01 || height<1) return;
      const alongX = width>depth;
      for (const sign of [-1,1]) {
        const u = x+(alongX ? sign*width/2 : 0);
        const v = z+(alongX ? 0 : sign*depth/2);
        if (Math.abs(u)>=W-.1 || Math.abs(v)>=D-.1) continue;
        if (neighbours.some(other => {
          if (other===mesh) return false;
          const g = other.geometry.parameters;
          return Math.abs(u-other.position.x)<g.width/2+.025 &&
            Math.abs(v-other.position.z)<g.depth/2+.025;
        })) continue;
        const offset = sign*.002;
        face(u+(alongX ? offset : -.07),.2,v+(alongX ? -.07 : offset),
          alongX ? [0,0,.14] : [.14,0,0],[0,height-.305,0],
          ((i+sign+1)%4)*.25,0,.25,1);
      }
    }));
  }

  // Kick boards take boot strikes and damp along the slab. Align their
  // fixings with the battens instead of stretching one strip over the wall.
  if (typeof document !== 'undefined') {
    const kick = paintLayer(768,512,145,(ctx,random) => {
      for (let i=0;i<4;i++) {
        ctx.save();
        ctx.translate(0,i*128);
        ctx.beginPath();
        ctx.rect(0,0,768,128);
        ctx.clip();
        const dirt = ctx.createLinearGradient(0,0,0,128);
        dirt.addColorStop(0,'#352717');
        dirt.addColorStop(.73,i===2 ? '#947349' : '#755335');
        dirt.addColorStop(1,'#866241');
        ctx.fillStyle = dirt;
        ctx.fillRect(0,0,768,128);
        for (let j=0;j<970;j++) {
          ctx.fillStyle = j%2 ? '#2f190b53' : '#c99a6843';
          ctx.fillRect(random()*768,random()*128,random()**2*95,1+random()*2);
        }
        for (let j=0;j<18;j++) {
          ctx.save();
          ctx.translate(random()*768,random()*90);
          ctx.rotate(random()-.5);
          for (let n=0;n<9;n++) {
            ctx.fillStyle = n%4 ? '#221e1987' : '#d6ad76a5';
            ctx.fillRect(random()*44,random()*14,random()*67,1+random()*4);
          }
          ctx.restore();
        }
        for (const x of [24,744]) for (const y of [27,103]) {
          ctx.fillStyle = '#332414';
          ctx.beginPath();
          ctx.arc(x,y,6,0,2*Math.PI);
          ctx.fill();
          ctx.fillStyle = '#958775';
          ctx.fillRect(x-3,y,6,2);
        }
        ctx.restore();
      }
    });
    let row = 0;
    rangeFaces(kick,face => eachSheet(({at,across,available}) => {
      const w = available+.045;
      for (const side of [-1,1])
        face(...at(-w/2,.002,.096*side),across(w),[0,.196,0],0,(row++%4+.01)/4,1,.245);
    }));
  }

  // Hardware stays on the solid side of each cut. Hinge leaves and the
  // empty latch recess remain where the practice doors were stripped.
  function trimCuts(windows,draw) {
    k.trim(scene,add => {
      cuts.forEach(({at,alongX,width,sill,top},i) => {
        if (!!sill!==windows) return;
        const part = (u,y,out,w,h,d,colour) =>
          add(...at(u,y,out),alongX ? w : d,h,alongX ? d : w,colour);
        draw(part,width/2,sill,top,i);
      });
    });
  }
  trimCuts(false,(part,half,sill,top,i) => {
    const hinge = i%2 ? -1 : 1;
    const iron = 0x4c4033, rust = 0x704328, bolt = 0xa89677;
    for (const s of [-1,1]) {
      const edge = s*(half+.065);
      part(edge,.152,0,.112,.298,.226,iron);
      for (const face of [-1,1]) {
        part(edge,.207,face*.117,.032,.032,.014,bolt);
        part(edge,top-.022,face*.115,.108,.363,.032,rust);
        part(s*(half-.033),top+.06,face*.116,.308,.09,.031,iron);
        for (const [u,y] of [[edge,top-.14],[edge,top+.06],[s*(half-.14),top+.06]])
          part(u,y,face*.137,.033,.033,.016,bolt);
      }
      if (s===hinge) {
        for (const y of [.44,1.16,1.89]) {
          part(edge,y,.111,.104,.162,.022,iron);
          for (const dy of [-.045,.045]) for (const du of [-.028,.028])
            part(edge+du,y+dy,.124,.016,.016,.008,0x201e1b);
          part(s*(half+.023),y,.13,.034,.151,.032,rust);
        }
      } else {
        part(edge,1.03,.11,.102,.245,.022,0x817057);
        part(edge,1.03,.123,.052,.104,.007,0x211d19);
        for (const dy of [-.09,.09]) part(edge,1.03+dy,.123,.018,.018,.007,iron);
      }
    }
  });

  // Bolt replacement strips to the wall below the vault sill. Only the
  // printed wear layer reaches the top surface of the original casing.
  trimCuts(true,(part,half,sill,top,i) => {
    const rail = i===0 ? 0x916437 : 0x755132;
    for (const side of [-1,1]) {
      part(0,sill-.161,side*.104,half*2+.21,.11,.062,rail);
      for (const s of [-1,1]) {
        const u = s*(half+.058);
        for (const [y,up] of [[sill-.051,1],[top+.056,-1]]) {
          part(u,y+up*.086,side*.144,.104,.26,.023,0x463c32);
          part(u-s*.116,y,side*.145,.302,.084,.026,0x554538);
          for (const [a,b] of [[u,y],[u,y+up*.176],[u-s*.212,y]])
            part(a,b,side*.163,.034,.034,.018,0xab9975);
        }
        part(s*half*.67,sill-.157,side*.138,.069,.075,.012,0x534739);
        part(s*half*.67,sill-.157,side*.151,.032,.032,.016,0xa39272);
      }
    }
  });
  if (typeof document !== 'undefined') {
    const caps = paintLayer(768,192,687,(ctx,random) => {
      for (let i=0;i<2;i++) {
        ctx.save();
        ctx.translate(0,96*i);
        ctx.fillStyle = i ? '#635039' : '#876241';
        ctx.fillRect(0,0,768,96);
        for (const y of [3,80]) {
          ctx.fillStyle = '#ce9035';
          ctx.fillRect(0,y,768,13);
        }
        for (let n=0;n<2900;n++) {
          const x = (random()+random())*384;
          ctx.fillStyle = ['#28241f91','#e4c48ba5','#694328b5'][n%3];
          ctx.fillRect(x,random()*92,random()**3*41+1,random()*4);
        }
        for (const x of [13,183,583,755]) for (const y of [21,75]) {
          ctx.fillStyle = '#312d28';
          ctx.beginPath();
          ctx.arc(x,y,6,0,Math.PI*2);
          ctx.fill();
          ctx.fillStyle = '#928876';
          ctx.fillRect(x-3,y-2,6,3);
        }
        ctx.restore();
      }
    });
    rangeFaces(caps,face => cuts.filter(cut=>cut.sill).forEach(({at,sill,width,alongX},i) => {
      face(...at(-width/2,sill+.003,-.101),alongX ? [width,0,0] : [0,0,width],
        alongX ? [0,0,.202] : [.202,0,0],0,i*.5+.004,1,.492);
    }));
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
  k.trim(scene, add => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = tx + sx * (tw + .1), z = tz + sz * (td + .1);
      for (const y of [.22, 4.62, 5.91, 7.52]) {
        add(x, y, z, .26, .27, .26, TRUSS);
        for (const dy of [-.07, .07]) add(x, y + dy, z, .055, .055, .28, 0xa9a697);
      }
      for (const y of [1.15, 1.46]) add(x, y, z, .21, .15, .21, 0xe9b343);
    }
    for (const sx of [-1, 1]) {
      add(tx + sx * (tw + .1), 7.67, tz, .19, .18, td * 2 + .8, 0x634a36);
      add(tx + sx * .85, 4.64, tz + td + 1.1, 1.68, .25, .08, TRUSS);
      for (let i = 0; i < 5; i++)
        add(tx + sx * (.2 + .32 * i), 4.64, tz + td + 1.15, .15, .23, .025, 0xe2ad43);
    }
  });
  // Repairs sit against the solid returns below the stairs. Keep the
  // diagonal framing out of the open bays and the drop to the landing mark.
  const braces = [];
  function brace(a,b,width,tint) {
    const delta = new THREE.Vector3(...b).sub(new THREE.Vector3(...a));
    const pose = new THREE.Object3D();
    pose.position.set(...a).addScaledVector(delta,.5);
    pose.scale.set(width,delta.length(),width);
    pose.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize());
    pose.updateMatrix();
    braces.push([pose.matrix,tint]);
  }
  k.trim(scene,add => {
    const oak = 0x715034, patch = 0xa37e52, plate = 0x463e35, bolt = 0x9d927c;
    // Both levels have a bearer under the outside edge. Caps on the
    // plywood guards follow the existing rail lengths including the gap.
    for (const s of [-1,1]) {
      const x = tx+s*1.85, z = tz+s*2.5;
      add(tx,7.62,z,3.8,.19,.18,oak);
      add(tx+s*.85,4.53,tz+2.89,1.68,.14,1.08,oak);
      add(x,7.21,tz,.1,.1,5.02,plate);
      for (const t of [-1,1]) {
        const corner = tz+t*2.5;
        brace([x,6.71,corner],[x,7.59,corner-t*.88],.115,oak);
        brace([x,6.71,corner],[x-s*.89,7.59,corner],.115,oak);
        add(x,6.73,corner,.206,.21,.206,plate);
        add(x,6.73,corner,.23,.051,.051,bolt);
        add(x,.07,corner,.34,.105,.34,plate);
        for (const u of [-.126,.126]) add(x+u,.133,corner,.04,.04,.045,bolt);
      }
    }
    for (const [x,z,w,d] of [[-tw,.5,.15,5.9],[-.85,-td,1.8,.15],
      [0,-.8,.15,2.8],[tw,td+.55,.15,1.1]]) {
      add(tx+x,5.765,tz+z,w,.085,d,patch);
      add(tx+x,4.885,tz+z,w,.16,d,oak);
    }
    for (const v of [-2.24,-1.1,.1,1.3,2.39]) {
      add(tx-.85,4.53,tz+v,1.82,.145,.105,oak);
      add(tx-tw,5.29,tz+v,.16,.89,.095,oak);
      for (const y of [4.99,5.61]) add(tx-tw,y,tz+v,.174,.035,.041,bolt);
    }
    // Braced plywood underneath the return flight and half landing.
    for (const [x,z,span,side] of [[tx,tz-td,3.5,false],[tx+1.6,tz+.72,3.34,true]]) {
      const part = (u,y,out,w,h,d,tint) => side
        ? add(x+out,y,z+u,d,h,w,tint)
        : add(x+u,y,z-out,w,h,d,tint);
      for (const y of [.14,2.28]) part(0,y,.024,span,.19,.067,oak);
      for (const u of [-span/2+.08,0,span/2-.08]) {
        part(u,1.19,.032,.145,2.36,.078,u===0 ? patch : oak);
        for (const y of [.23,2.18]) {
          part(u,y,.078,.165,.32,.026,plate);
          for (const dy of [-.09,.09]) part(u,y+dy,.097,.043,.043,.019,bolt);
        }
      }
      for (const s of [-1,1]) {
        const from = s*(span/2-.17), to = s*.08;
        const point = (u,y) => side ? [x+.014,y,z+u] : [x+u,y,z-.014];
        brace(point(from,.22),point(to,2.19),.096,s>0 ? oak : 0x896540);
      }
    }
    // Trace the outside stringer below the stair noses.
    for (const s of [-1,1]) {
      const x = tx+s*1.615, y = s<0 ? 0 : 2.4;
      const z = tz+(s<0 ? td : -.95);
      brace([x,y+.08,z+s*.1],[x,y+2.2,z+s*3.015],.115,oak);
      for (let i=0;i<6;i++) {
        add(x,y+.12+i*.4,z+s*(.15+i*.55),.14,.047,.047,bolt);
      }
    }
  });
  for (const s of [-1,1])
    brace([tx+.408,1.17,tz+2.396],[tx+.61,1.17+s*.173,tz+2.396],.06,0xe8ad40);
  const framing = new THREE.InstancedMesh(new THREE.BoxGeometry(),k.mat(0xffffff),braces.length);
  braces.forEach(([matrix,tint],i) => {
    framing.setMatrixAt(i,matrix);
    framing.setColorAt(i,new THREE.Color(tint));
  });
  framing.receiveShadow = true;
  framing.userData.trim = true;
  scene.add(framing);

  if (typeof document !== 'undefined') {
    const planks = paintLayer(960,960,414,deckBoards);
    planks.wrapS = planks.wrapT = THREE.RepeatWrapping;
    rangeFaces(planks, face => {
      const deck = (x,y,z,w,d) => face(x,y,z+d,[w,0,0],[0,0,-d],x/6,-(z+d)/6,w/6,d/6);
      // Leave both stair notches clear, including the upper switchback.
      for (const sign of [1,-1]) {
        const x = p.x(sign>0 ? 416 : 438), z = p.z(sign>0 ? 110 : 350);
        deck(x+(sign>0 ? 2.4 : 0),2,z,4.8,5.76);
        deck(x+(sign>0 ? 0 : 4.8),2,z+(sign>0 ? 2.88 : 0),2.4,2.88);
      }
      deck(tx-tw,2.4,tz-td,tw*2,1.4);
      deck(tx-tw,4.8,tz-td,1.8,td*2);
      deck(tx-tw,4.8,tz+td,tw*2,1.1);
    });
  }

  // Boot traffic fans out from the stairhead and gathers at the firing
  // rest. Match the L-shaped floor so no prints float above the stairwell.
  if (typeof document !== 'undefined') {
    const traffic = paintLayer(768,512,774,(ctx,random) => {
      for (let i=0;i<2;i++) {
        ctx.save();
        ctx.translate(0,i*256);
        ctx.beginPath();
        ctx.rect(0,0,768,256);
        ctx.clip();
        ctx.scale(768/7.2,512/5.76);
        for (let n=0;n<190;n++) {
          const t = random(), turn = t*Math.PI/2;
          const x = 1.16+2.57*(1-Math.cos(turn))+(random()-.5)*1.29;
          const z = 1.87*Math.sin(turn)+(random()-.5)*.72;
          ctx.save();
          ctx.translate(x,z);
          ctx.rotate(-turn+(random()-.5)*1.1);
          const rub = ctx.createRadialGradient(0,0,0,0,0,.46);
          rub.addColorStop(0,'#281b1008');
          rub.addColorStop(1,'#261c1100');
          ctx.fillStyle = rub;
          ctx.fillRect(-.46,-.46,.92,.92);
          ctx.fillStyle = n%4 ? '#20181158' : '#dbc49d61';
          for (let j=0;j<8;j++) {
            if (random()<.23 || j===2) continue;
            const half = j<2 ? .037 : .049;
            ctx.fillRect(-half,j*.036-.12,half*2,.018);
          }
          ctx.restore();
        }
        ctx.restore();
      }
    });
    const marks = rangeFaces(traffic,face => {
      for (const s of [1,-1]) {
        const x = p.x(s>0 ? 416 : 483), z = p.z(s>0 ? 110 : 386);
        face(x,2.004,z+s*2.88,[s*7.2,0,0],[0,0,s*2.88],0,s>0 ? 0 : .5,1,.5);
      }
    });
    marks.transparent = true;
    marks.depthWrite = false;
  }

  // Six worn steps share one texture. Each strip folds over the leading
  // edge from the riser to the tread, with the grit worn through in the middle.
  if (typeof document !== 'undefined') {
    const steps = paintLayer(512,1536,186,(ctx,random) => {
      for (let i=0;i<6;i++) {
        ctx.save();
        ctx.translate(0,i*256);
        ctx.fillStyle = ['#755134','#926e49','#7c5d3c'][i%3];
        ctx.fillRect(0,0,512,256);
        ctx.fillStyle = '#35271e';
        ctx.fillRect(0,0,512,9);
        ctx.fillRect(0,171,512,4);
        ctx.fillStyle = '#332f29';
        ctx.fillRect(8,122,496,38);
        ctx.fillStyle = '#dba336';
        ctx.fillRect(0,89,512,31);
        ctx.fillStyle = '#ffcf68';
        ctx.fillRect(0,106,512,4);
        for (let n=0;n<2800;n++) {
          ctx.fillStyle = n%3 ? '#24170e38' : '#f9e0ae45';
          ctx.fillRect(random()*512,random()*256,1+random()**3*92,random()*2);
        }
        for (let n=0;n<1500;n++) {
          const u = 256+(random()+random()-1)*240;
          ctx.fillStyle = n%3 ? '#33251a62' : '#b49267a3';
          ctx.fillRect(u,67+random()*124,1+random()*14,1+random()*5);
        }
        for (const x of [22,490]) for (const y of [29,98,140,234]) {
          ctx.fillStyle = '#382216c2';
          ctx.beginPath();
          ctx.arc(x,y,6,0,Math.PI*2);
          ctx.fill();
          ctx.fillStyle = '#968770';
          ctx.fillRect(x-3,y-3,6,6);
          ctx.fillStyle = '#382c22';
          ctx.fillRect(x-3,y,6,1);
        }
        ctx.restore();
      }
    });
    rangeFaces(steps, face => {
      function flight(x,y,z,sign,width,count,offset) {
        for (let i=0;i<count;i++) {
          const front = z+sign*.55*i, height = y+.4*i;
          const v = ((i+offset)%6)/6;
          const start = x-sign*width/2, across = [sign*width,0,0];
          face(start,height,front,across,[0,.4,0],0,v+.001,1,107/1536);
          face(start,height+.4,front,across,[0,0,sign*.55],0,v+109/1536,1,145/1536);
        }
      }
      flight(tx-.85,0,tz+td,-1,1.5,6,0);
      flight(tx+.85,2.4,tz-.95,1,1.5,6,3);
      flight(p.x(423.8),0,p.z(110.5),1,1.9,5,1);
      flight(p.x(475.2),0,p.z(385.5),-1,1.9,5,4);
    });
  }

  // Stencils face the approach, the turn and the upper deck. Height marks
  // correspond to the actual switchback landings, not the canopy.
  if (typeof document !== 'undefined') {
    const labels = paintLayer(768,768,149,(ctx,random) => {
      for (const [i,title,sub] of [[0,'TOWER 03','ASCENT   /   4.8 M'],
        [1,'TURN  2.4 M','UPPER FLIGHT'],[2,'4.8 M','DROP ZONE']]) {
        ctx.save();
        ctx.translate(0,i*256);
        ctx.fillStyle = i===2 ? '#9f421f' : '#343935';
        ctx.fillRect(0,0,768,256);
        ctx.strokeStyle = '#cbbd93';
        ctx.lineWidth = 5;
        ctx.strokeRect(13,13,742,230);
        ctx.fillStyle = '#e1d2ab';
        ctx.font = '900 110px Arial';
        ctx.fillText(title,44,132,674);
        ctx.fillStyle = '#efb64f';
        ctx.font = 'bold 48px monospace';
        ctx.fillText(sub,48,206);
        for (const x of [29,739]) for (const y of [29,227]) {
          ctx.fillStyle = '#211d19';
          ctx.fillRect(x-9,y-9,18,18);
          ctx.fillStyle = '#a18c74';
          ctx.fillRect(x-5,y-5,10,10);
        }
        for (let n=0;n<3700;n++) {
          ctx.fillStyle = n%3 ? '#27180779' : '#d8b67d51';
          ctx.fillRect(random()*768,random()*256,1+random()**3*18,1+random()*4);
        }
        ctx.restore();
      }
    });
    labels.flipY = true;
    rangeFaces(labels,face => {
      face(tx+.22,1.47,tz+2.402,[1.26,0,0],[0,.42,0],0,.668,1,.33);
      face(tx-1.45,2.405,tz-1.5,[1.05,0,0],[0,0,-.35],0,.335,1,.33);
      face(tx-.28,4.805,tz+2.94,[-1.14,0,0],[0,0,.38],0,.002,1,.33);
    });
  }
  k.trim(scene,add => {
    const z = tz+2.39;
    for (const s of [-1,1]) {
      const x = tx+.85+s*.69;
      add(x,1.2,z+.022,.112,2.4,.081,0x785538);
      add(x,3.55,z-.018,.112,2.3,.081,0x875f3b);
      for (const y of [.24,2.32,4.43]) {
        const out = y>2.4 ? -.018 : .022;
        add(x,y,z+out,.139,.315,.105,0x443a31);
        for (const dy of [-.09,.09]) add(x,y+dy,z+out+.058,.042,.042,.023,0x998267);
      }
    }
    for (const y of [.11,2.38]) add(tx+.85,y,z+.015,1.49,.155,.065,0x60432e);
    // Chipped ladder-style height scale and a left arrow at the entry.
    for (let i=1;i<=11;i++) {
      const w = i%2 ? .11 : .2;
      add(tx+1.46-w/2,i*.2,z+.007,w,.028,.014,0xe2c07c);
    }
    add(tx+.78,1.17,z+.007,.73,.066,.014,0xe8ad40);
  });

  // Thin paint follows the slab. Transparent chips reveal the actual
  // concrete, including its expansion joints and accumulated dirt.
  if (typeof document !== 'undefined') {
    const map = paintLayer(512,512,682,(ctx,random) => {
      for (const [radius,colour] of [[181,'#af3829'],[61,'#ded4b8']]) {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(256,192,radius,0,Math.PI*2);
        ctx.fill();
      }
      ctx.strokeStyle = '#e2cfad';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(256,192,163,0,Math.PI*2);
      ctx.stroke();
      ctx.fillStyle = '#282928';
      ctx.fillRect(0,401,512,98);
      ctx.fillStyle = '#d5a343';
      for (let x = -128; x < 512; x += 128) {
        ctx.beginPath();
        ctx.moveTo(x,401);
        ctx.lineTo(x+64,401);
        ctx.lineTo(x+138,499);
        ctx.lineTo(x+74,499);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 1850; i++) {
        const x = random()*512, y = random()*512;
        for (let n = 0; n < 6; n++)
          ctx.fillRect(x+random()*9,y+random()*6,1+random()*3,1+random()*2);
      }
      for (let i = 0; i < 220; i++) {
        const x = random()*512, y = random()*512;
        ctx.fillRect(x,y,random()*28,1+random()*2);
      }
    });
    map.wrapS = THREE.RepeatWrapping;
    const paint = new THREE.MeshLambertMaterial({
      map, alphaTest:.5, polygonOffset:true, polygonOffsetFactor:-2, polygonOffsetUnits:-2,
    });
    function mark(u,v,length,depth,across,top,bottom,turn = 0) {
      const geometry = new THREE.PlaneGeometry(length,depth);
      const uv = geometry.attributes.uv;
      for (let i = 0; i < uv.count; i++)
        uv.setXY(i,uv.getX(i)*across,(uv.getY(i) ? top : bottom)/512);
      const mesh = new THREE.Mesh(geometry,paint);
      mesh.rotation.x = -Math.PI/2;
      mesh.rotation.z = turn;
      mesh.position.set(p.x(u),0,p.z(v));
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
    mark(437,275,2.5*512/362,2.5*384/362,1,0,384);
    function stripe(u1,v1,u2,v2) {
      const length = Math.hypot(u2-u1,v2-v1)*p.scale;
      mark((u1+u2)/2,(v1+v2)/2,length,.5,length/3.8,403,497,u1===u2 ? -Math.PI/2 : 0);
    }
    stripe(391,93,488,93);
    stripe(403,388,520,388);
    stripe(403,391,403,432);
  }

  // ---- containers, wrecks and stacked cover
  // Fold continuous steel sheets around the original two container hulls.
  // Paint the lettering before the corrosion so it wears with the ribs.
  function rangeContainer(x,z,length,depth,yaw,colour,id) {
    const half = length/2, side = depth/2;
    k.finish('enamel',colour);
    if (yaw) p.turnedBox(x,z,length,2.6,depth,yaw,colour);
    else k.box(x,1.3,z,length,2.6,depth,colour);
    const unit = new THREE.Group();
    unit.position.set(x,0,z);
    unit.rotation.y = yaw;
    scene.add(unit);
    const skin = typeof document === 'undefined' ? surfaceGrain :
      paintLayer(1024,1024,id,(ctx,random) => {
        for (let i=0;i<2;i++) {
          ctx.save();
          ctx.translate(0,(i+1)*512);
          ctx.scale(1,-1);
          ctx.fillStyle = '#'+colour.toString(16);
          ctx.fillRect(0,0,1024,512);
          ctx.fillStyle = '#dfd5b4';
          ctx.font = 'italic 900 114px Arial';
          ctx.fillText(yaw ? 'KESTREL' : 'MISTRAL',85,258,586);
          ctx.fillRect(85,281,589,7);
          ctx.font = 'bold 31px monospace';
          ctx.fillText('TFXU '+id,715,194);
          ctx.fillText('22G1',715,238);
          ctx.fillStyle = '#e0a746';
          for (let n=0;n<3;n++) ctx.fillRect(717+n*33,270,24,18);
          for (let n=0;n<230;n++) {
            const u = random()*1024, v = random()*512, r = 10+random()*90;
            const fade = ctx.createRadialGradient(u,v,0,u,v,r);
            fade.addColorStop(0,n%3 ? '#241b1440' : '#f0d7ae38');
            fade.addColorStop(1,'#46302000');
            ctx.fillStyle = fade;
            ctx.fillRect(u-r,v-r,r*2,r*2);
          }
          for (let n=0;n<370;n++) {
            const u = random()*1024, v = n%4 ? (n%2 ? 508 : 4) : random()*512;
            const run = random()**2*142;
            const rust = ctx.createLinearGradient(u,v,u,v+(v>450 ? -run : run));
            rust.addColorStop(0,'#3a1f12eb');
            rust.addColorStop(.33,'#a14a1cbf');
            rust.addColorStop(1,'#9a391000');
            ctx.fillStyle = rust;
            ctx.fillRect(u,v,1+random()*6,v>450 ? -run : run);
            for (let t=0;t<17;t++) {
              ctx.fillStyle = t%2 ? '#592713bb' : '#bd58279c';
              ctx.fillRect(u+random()*17,v+random()*25-12,random()*8,random()*5);
            }
          }
          for (let n=0;n<20;n++) {
            ctx.fillStyle = '#21160f38';
            ctx.fillRect(n*51.2,0,11,512);
            ctx.fillStyle = '#f3d7aa33';
            ctx.fillRect(n*51.2+17,0,2,512);
          }
          for (let n=0;n<2350;n++) {
            ctx.fillStyle = n%3 ? '#201a14a8' : '#e7ce9f7a';
            ctx.fillRect(random()*1024,random()*512,random()**5*12+1,1+random()*2);
          }
          ctx.restore();
          for (let n=0;n<7;n++)
            metalHits(ctx,random,100+random()*824,i*512+115+random()*245,10,71,3.1);
        }
      });
    const pos = [], uv = [], idx = [];
    for (const s of [-1,1]) {
      const pitch = (length-.18)/20;
      for (let i=0;i<20;i++) {
        const profile = [[0,.008],[.2,.008],[.34,.054],[.78,.054],[.92,.008],[1,.008]];
        for (let j=0;j<profile.length;j++) {
          const [t,rise] = profile[j];
          const u = -.5*length+.09+(i+t)*pitch;
          const base = pos.length/3;
          for (const v of [0,1]) {
            pos.push(u*s,.105+v*2.39,s*(side+rise));
            uv.push((i+t)/20,(s>0 ? .5 : 0)+.002+v*.496);
          }
          if (j) idx.push(base-2,base,base+1,base-2,base+1,base-1);
        }
      }
    }
    const panels = new THREE.BufferGeometry();
    panels.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    panels.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    panels.setIndex(idx);
    panels.computeVertexNormals();
    const sheet = new THREE.Mesh(panels,new THREE.MeshPhongMaterial({map:skin,shininess:9,specular:0x141312}));
    sheet.receiveShadow = true;
    unit.add(sheet);
    if (typeof document !== 'undefined') {
      const doors = paintLayer(512,1024,id+1,(ctx,random) => {
        for (let i=0;i<2;i++) {
          ctx.save();
          ctx.translate(0,512*(i+1));
          ctx.scale(1,-1);
          ctx.fillStyle = '#'+colour.toString(16);
          ctx.fillRect(0,0,512,512);
          // Pressed panels, shipping data and an old inspection plate.
          for (const dx of [0,256]) for (let j=0;j<5;j++) {
            const y = 17+96*j;
            ctx.fillStyle = '#150d085e';
            ctx.fillRect(dx+13,y,230,84);
            ctx.fillStyle = '#efdbb85e';
            ctx.fillRect(dx+13,y+80,230,4);
            ctx.fillStyle = '#'+colour.toString(16);
            ctx.fillRect(dx+17,y+9,222,69);
          }
          ctx.fillStyle = '#eee2be';
          ctx.font = 'bold 21px monospace';
          ctx.fillText('TFXU '+id,325,70,111);
          ctx.fillText('22G1',325,96);
          ctx.font = 'bold 14px monospace';
          for (const [n,text] of ['MAX  30 480 KG','TARE  2 220 KG','NET  28 260 KG','CU.M      33.2'].entries())
            ctx.fillText(text,325,144+n*18);
          ctx.fillStyle = '#d6ad40';
          ctx.fillRect(63,123,114,61);
          ctx.fillStyle = '#251d17';
          ctx.font = 'bold 18px monospace';
          ctx.fillText('CAUTION',80,147);
          ctx.font = 'bold 12px monospace';
          ctx.fillText('HEAVY DOORS',78,168);
          ctx.fillStyle = '#a09b89';
          ctx.fillRect(65,409,113,64);
          ctx.fillStyle = '#353430';
          for (let n=0;n<7;n++) ctx.fillRect(71,416+7*n,65+random()*35,3);
          for (let n=0;n<1400;n++) {
            const u = random()*512, v = random()*512;
            ctx.fillStyle = n%3 ? '#211a1268' : '#dfbd7670';
            ctx.fillRect(u,v,1+random()*6,1+random()*2);
            if (n%4) continue;
            ctx.fillStyle = '#8134118e';
            ctx.fillRect(u,Math.round(v/96)*96+random()*21,random()*6,random()**3*55);
          }
          ctx.restore();
          for (let n=0;n<4;n++)
            metalHits(ctx,random,72+random()*360,i*512+96+random()*277,8,65,3.7);
        }
      });
      const material = new THREE.MeshLambertMaterial({map:doors});
      for (const s of [-1,1]) {
        const geometry = new THREE.PlaneGeometry(depth-.14,2.38);
        const uv = geometry.attributes.uv;
        for (let i=0;i<uv.count;i++) uv.setY(i,(s>0 ? .5 : 0)+.004+uv.getY(i)*.492);
        const door = new THREE.Mesh(geometry,material);
        door.rotation.y = s*Math.PI/2;
        door.position.set(s*(half+.008),1.3,0);
        door.receiveShadow = true;
        unit.add(door);
      }
    }

    const frame = new THREE.Color(colour).multiplyScalar(.61).getHex();
    k.trim(unit,add => {
      for (const s of [-1,1]) {
        for (const y of [.06,2.54]) {
          add(0,y,s*side,length,.12,.14,frame);
          add(s*half,y,0,.1,.12,depth,frame);
        }
        for (const t of [-1,1]) {
          add(s*half,1.3,t*(side-.03),.19,2.6,.19,0x383631);
          for (const y of [.32,.97,1.63,2.28]) {
            add(s*(half+.04),y,t*(side-.184),.072,.105,.186,0x4c4439);
            add(s*(half+.087),y,t*(side-.133),.049,.142,.051,0x87745b);
            add(s*(half+.08),y,t*(side-.24),.016,.028,.028,0xb3a58c);
          }
          for (const y of [.085,2.515]) {
            add(s*half,y,t*(side-.034),.21,.17,.207,0x564b3d);
            add(s*(half+.108),y,t*(side-.034),.009,.079,.104,0x1d1b18);
          }

          for (const offset of [.25,.88]) {
            add(s*(half+.04),1.3,t*offset,.057,2.36,.056,0x81796a);
            for (const y of [.19,.63,1.3,1.94,2.41]) {
              add(s*(half+.044),y,t*offset,.084,.084,.123,0x493d31);
              add(s*(half+.09),y,t*offset,.014,.043,.092,0x8b795d);
            }
            add(s*(half+.052),.79,t*(offset-.105),.074,.157,.084,0x38342f);

            add(s*(half+.079),.78,t*offset,.046,.073,.31,0x52585d);
          }
        }
        add(s*(half+.01),1.3,0,.04,2.4,.048,0x282724);
      }
    });
  }
  rangeContainer(p.x(357.5),p.z(222),6.4,2.45,0,0x3d6b64,321074);
  rangeContainer(p.x(395),p.z(268.5),6.1,2.44,-Math.PI/4,0x8a4b34,615903);

  // Use a light torn edge, a recessed centre and a rusty run below older hits.
  function metalHits(ctx, random, x, y, count, spread, size) {
    for (let i=0;i<count;i++) {
      const angle = random()*Math.PI*2, distance = random()*spread;
      const u = x + Math.cos(angle)*distance, v = y + Math.sin(angle)*distance*.69;
      const r = size*(.55+random());
      const stain = ctx.createRadialGradient(u,v,0,u,v,r*4);
      stain.addColorStop(0,'#180d09');
      stain.addColorStop(.34,'#52220dce');
      stain.addColorStop(1,'#9f421500');
      ctx.fillStyle = stain;
      ctx.fillRect(u-r*4,v-r*4,r*8,r*8);
      ctx.fillStyle = '#91370891';
      ctx.fillRect(u-r*.36,v,r*.63,-random()*r*9);
      ctx.fillStyle = '#ffe2b0';
      ctx.beginPath();
      for (let n=0;n<10;n++) {
        const a = n*Math.PI/5, length = r*(.82+random()*.62);
        ctx.lineTo(u+Math.cos(a)*length,v+Math.sin(a)*length);
      }
      ctx.fill();
      ctx.fillStyle = '#100e0c';
      ctx.beginPath();
      ctx.arc(u,v+r*.17,r*.84,0,Math.PI*2);
      ctx.fill();
    }
  }

  function wreckSkin(variant) {
    if (typeof document === 'undefined') return surfaceGrain;
    return paintLayer(1024,1024,variant+617,(ctx,random) => {
      ctx.fillStyle = '#e2dfd5';
      ctx.fillRect(0,0,1024,1024);
      // Fading, scoured paint and irregular islands of bare oxidised steel.
      for (let i=0;i<680;i++) {
        const x = random()*1024, y = random()*1024, r = 8+random()*96;
        const haze = ctx.createRadialGradient(x,y,0,x,y,r);
        haze.addColorStop(0,i%4 ? '#422b1832' : '#fff5dc82');
        haze.addColorStop(1,'#5d391500');
        ctx.fillStyle = haze;
        ctx.fillRect(x-r,y-r,r*2,r*2);
      }
      for (let i=0;i<410;i++) {
        const x = random()*1024, y = random()*1024;
        for (let n=0;n<43;n++) {
          const a = random()*6.28, r = random()**2*28;
          ctx.fillStyle = ['#c15819b8','#723513ed','#4a2512b0','#f5d7a78c'][n%4];
          ctx.fillRect(x+r*Math.sin(a),y+r*Math.cos(a)*.64,random()*8,random()*4);
        }
      }
      for (const row of [0,256]) {
        ctx.save();
        ctx.translate(0,row);
        const mud = ctx.createLinearGradient(0,28,0,132);
        mud.addColorStop(0,'#341d0bc9');
        mud.addColorStop(1,'#95572a00');
        ctx.fillStyle = mud;
        ctx.fillRect(0,0,1024,132);
        for (let i=0;i<2800;i++) {
          ctx.fillStyle = i%3 ? '#642a10a4' : '#edb46985';
          ctx.fillRect(random()*1024,30+random()**2*77,random()*5,random()*4);
        }
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = '#29231bab';
        ctx.beginPath();
        ctx.moveTo(309,154);
        ctx.lineTo(325,60);
        ctx.lineTo(687,60);
        ctx.lineTo(732,139);
        ctx.moveTo(554,60);
        ctx.lineTo(554,154);
        ctx.moveTo(56,149);
        ctx.lineTo(965,149);
        ctx.stroke();
        for (let i=0;i<5;i++) metalHits(ctx,random,120+random()*790,82+random()*52,7,68,3.8);
        ctx.restore();
      }
      for (const start of [0,512])
        metalHits(ctx,random,start+165+random()*170,880,17,146,4);
      for (const x of [151,520,901]) metalHits(ctx,random,x,620+random()*55,11,96,4.4);
      for (let i=0;i<9000;i++) {
        ctx.fillStyle = i%3 ? '#24140850' : '#fffde1a1';
        ctx.fillRect(random()*1024,random()*1024,random()**5*29+1,1);
      }
      // Reserve two atlas strips for windscreens and side windows.
      // A dark interior backs missing panes because the cabin blocks shots.
      function pane(x,y,w,broken) {
        ctx.save();
        ctx.translate(x,y);
        ctx.beginPath();
        ctx.rect(0,0,w,80);
        ctx.clip();
        const sky = ctx.createLinearGradient(0,0,15,80);
        sky.addColorStop(0,'#151818');
        sky.addColorStop(.65,'#354344');
        sky.addColorStop(1,'#667676');
        ctx.fillStyle = sky;
        ctx.fillRect(0,0,w,80);
        for (let i=0;i<250;i++) {
          ctx.fillStyle = '#e7ead622';
          ctx.fillRect(random()*w,random()*80,1,random()*13);
        }
        for (let i=0;i<(w>300 ? 5 : 2);i++) {
          const u = w*(.09+random()*.82), v = 12+random()*55;
          for (let ray=0;ray<13;ray++) {
            const angle = ray*.48+random()*.31;
            const length = 6+random()**2*91;
            ctx.strokeStyle = ray%3 ? '#cde5e092' : '#edf6e8c9';
            ctx.lineWidth = .4+random()*.9;
            ctx.beginPath();
            ctx.moveTo(u,v);
            for (let n=1;n<=6;n++)
              ctx.lineTo(u+Math.cos(angle)*length*n/6+random()*4-2,
                v+Math.sin(angle)*length*n/10+random()*3-1.5);
            ctx.stroke();
          }
          ctx.fillStyle = '#080907';
          ctx.beginPath();
          ctx.ellipse(u,v,6,3.8,0,0,Math.PI*2);
          ctx.fill();
          ctx.stroke();
        }
        if (broken) {
          ctx.beginPath();
          for (let i=0;i<52;i++) {
            const a = i*Math.PI/26, r = .74+random()*.37;
            ctx.lineTo(w*(.51+.48*r*Math.cos(a)),40+37*r*Math.sin(a));
          }
          ctx.closePath();
          ctx.fillStyle = '#0b0c0b';
          ctx.fill();
          ctx.strokeStyle = '#a4b4ad';
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }
        ctx.strokeStyle = '#0e100f';
        ctx.lineWidth = 6;
        ctx.strokeRect(0,0,w,80);
        ctx.restore();
      }
      for (const y of [160,416]) {
        pane(0,y,510,y===416 && variant<0);
        pane(512,y,254,(y===160)===(variant<0));
        pane(768,y,254,y===416);
      }
    });
  }

  // Wrecks retain the stock two-piece collision hull. Loft the visible
  // sheet metal through longitudinal sections, including the wheel arches.
  function wreck(x, z, colour, variant) {
    k.blocker(x,.55,z,1.8,1.1,4.2);
    k.blocker(x,1.35,z+.2,1.7,.7,2);
    const body = new THREE.Group();
    body.position.set(x,0,z);
    scene.add(body);
    const positions = [], colours = [], uvs = [], indices = [];
    const rubber = 0x202021, iron = 0x50473b, glass = 0x242b2c;
    // Project the two sides, ends and top onto separate strips of one skin.
    function face(a,b,c,d,tint,axis,sign) {
      const base = positions.length/3;
      const rgb = new THREE.Color(tint);
      for (const [u,y,v] of [a,b,c,d]) {
        positions.push(u,y,v);
        if (tint === glass) {
          const start = axis===2 ? 0 : a[2]<0 ? 512 : 768;
          const span = axis===2 ? 510 : 254;
          const right = positions.length/3-base === 2 || positions.length/3-base === 3;
          uvs.push((start+(right ? span-1 : 1))/1024,((sign<0 ? 160 : 416)+(y>1.3 ? 79 : 1))/1024);
          colours.push(1,1,1);
          continue;
        }
        colours.push(rgb.r,rgb.g,rgb.b);
        // Fold pillar coordinates back into the painted part of the strip.
        const height = y>1.1 ? 2.2-y : y;
        if (axis === 0) uvs.push(.5+v*.23,(sign<0 ? 0 : .25)+height*.14);
        if (axis === 1) uvs.push(.5+v*.23,.625+u*.12);
        if (axis === 2) uvs.push((sign<0 ? .25 : .75)+u*.24,.75+height*.14);
      }
      const edge = q => new THREE.Vector3(q[0]-a[0],q[1]-a[1],q[2]-a[2]);
      const order = edge(b).cross(edge(d)).getComponent(axis)*sign >= 0
        ? [0,1,2,0,2,3] : [0,3,2,0,2,1];
      for (const n of order) indices.push(base+n);
    }
    const sections = [-2.1,-2.01,-1.85,-1.76,-1.72,-1.61,-1.47,-1.32,-1.17,-1.03,-.92,-.88,-.8,-.45,-.18,.14,.44,.7,.83];
    sections.push(...sections.slice(0,12).reverse().map(v=>-v));
    function section(v,s) {
      const end = Math.max(0,Math.abs(v)-1.83);
      const wheel = Math.abs(Math.abs(v)-1.32);
      const lip = wheel < .441 ? .35+Math.sqrt(Math.max(0,.44**2-wheel**2)) : .22;
      const height = 1.09-end*.44-Math.max(0,-v-.8)*.055;
      const dent = s===variant ? Math.max(0,1-Math.abs(v+.18)*2.3)*.105 : 0;
      const w = .91-end*.47;
      return [[s*(w-.06),lip,v],[s*(w-dent),Math.max(lip+.04,.57),v],
        [s*(w-.012),height-.1,v],[s*(w-.085),height-.022,v],[s*(w-.19),height,v],
        [0,height+.018+end*.08,v]];
    }
    for (const s of [-1,1]) {
      for (let i=1;i<sections.length;i++) {
        const a = section(sections[i-1],s), b = section(sections[i],s);
        for (let n=0;n<5;n++)
          face(a[n],b[n],b[n+1],a[n+1],colour,n<3 ? 0 : 1,n<3 ? s : 1);
        face(a[0],b[0],[s*.69,b[0][1],b[0][2]],[s*.69,a[0][1],a[0][2]],rubber,1,-1);
      }
      const left = section(2.1*s,-1), right = section(2.1*s,1);
      for (let n=0;n<4;n++)
        face(left[n],right[n],right[n+1],left[n+1],n===0 ? rubber : colour,2,s);
      // Taper the pillars in both directions. Each wreck has a different
      // collapsed roof corner and a different crumple in the doors.
      const sill = (u,t) => [u*.82,1.055,t];
      const roof = (u,t) => [u*.689,1.625-(u===variant && t>.5 ? .082 : 0),t];
      const nose = variant>0 ? -.39 : -.31, tail = variant>0 ? .84 : .94;
      for (const [u,v,l,r,tint] of [[-.89,-.775,nose-.07,nose+.014,colour],
        [-.775,.12,nose+.014,.12,glass],[.12,.215,.12,.215,rubber],
        [.215,1.025,.215,tail-.095,glass],[1.025,1.29,tail-.095,tail+.055,colour]])
        face(sill(s,u),sill(s,v),roof(s,r),roof(s,l),tint,0,s);
      const low = s<0 ? -.89 : 1.29, high = s<0 ? nose-.07 : tail+.055;
      for (const [l,r,tint] of [[-1,-.91,colour],[-.91,.91,glass],[.91,1,colour]])
        face(sill(l,low),sill(r,low),roof(r,high),roof(l,high),tint,2,s);
      // Close the curved edges above the windscreens and boot.
      const crown = t => [0,1.687,t];
      face(roof(-1,high),roof(1,high),crown(high),crown(high),colour,2,s);
      face(left[4],right[4],left[5],left[5],colour,2,s);
      face(roof(s,nose-.07),roof(s,tail+.055),crown(tail+.055),crown(nose-.07),colour,1,1);
    }
    const shell = new THREE.BufferGeometry();
    shell.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    shell.setAttribute('color',new THREE.Float32BufferAttribute(colours,3));
    shell.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
    shell.setIndex(indices);
    shell.computeVertexNormals();
    const metal = new THREE.Mesh(shell,new THREE.MeshPhongMaterial({
      vertexColors:true, map:wreckSkin(variant), specular:0x171513, shininess:14, side:THREE.DoubleSide,
    }));
    metal.castShadow = metal.receiveShadow = true;
    body.add(metal);
    k.box(x,.29,z,1.48,.45,3.91,0x131313,ns);
    k.trim(body, add => {
      add(0,.79,-2.106,.89,.26,.043,rubber);
      // The grille has lost different slats on each wreck.
      for (let i=0;i<5;i++) {
        const gap = i===2 ? .19 : i===2+variant ? .1 : .009;
        for (const side of [-1,1])
          add(side*(.21+gap/2),.685+.047*i,-2.136,.42-gap,.016,.025,iron);
      }
      for (const u of [-.32,-.18,.18,.32]) add(u,.78,-2.13,.017,.244,.022,0x392e23);
      add(0,.74,2.11,.54,.17,.03,0x2a2722);
      for (const s of [-1,1]) {
        add(0,.445,s*2.093,1.64,.155,.145,rubber);
        if (s<0) add(variant*.307,.489,-2.16,.91,.028,.028,iron);
        else add(-variant*.14,.477,2.16,1.08,.028,.028,iron);
        for (const u of [-.202,.202]) {
          add(u,.798,s*2.13,.023,.023,.022,0xa2957c);
          add(u,.686,s*2.13,.022,.022,.022,iron);
        }
        add(s*.605,.768,-2.109,.292,.189,.054,0x181715);
        add(s*.622,.793,2.107,.268,.141,.047,0x241e19);
        for (let i=0;i<6;i++) {
          const u = s*(.52+i*.041);
          if (s===variant || i%3===0)
            add(u,.779,2.138,.037,.077,.023,i<4 ? 0x761e10 : 0x8f4b1a);
          if (i!==2 && i!==3) add(u,.836,2.139,.038,.024,.022,0x58483b);
        }
        // Fragments of the lamp surround and bare plate screws.
        add(s*.737,.771,-2.145,.025,.167,.029,0x655341);
        add(s*.472,.843,-2.146,.022,.038,.012,iron);
        add(s*.219,.74,2.13,.019,.017,.024,0x92866f);
        for (const v of [.008,.798]) add(s*.904,.925,v,.034,.04,.161,iron);
        add(s*.868,.335,0,.042,.084,1.69,rubber);
      }
    });
    // One empty socket and one dulled reflector. Concentric rings use a
    // common mesh so the headlamp detail costs a single draw per wreck.
    const bulbs = new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,16),k.mat(0xffffff),8);
    const lampPose = new THREE.Object3D();
    lampPose.rotation.x = Math.PI/2;
    for (const s of [-1,1]) {
      const reflector = s===variant;
      const rings = [0x534738,0x171715,reflector ? 0x96836a : 0x312923,reflector ? 0x514335 : 0x151410];
      rings.forEach((tint,i) => {
        const r = [.088,.076,.063,.031][i], index = (s+1)*2+i;
        lampPose.scale.set(r,.012,r);
        lampPose.position.set(.59*s,.77,-2.139-i*.009);
        lampPose.updateMatrix();
        bulbs.setMatrixAt(index,lampPose.matrix);
        bulbs.setColorAt(index,new THREE.Color(tint));
      });
      if (s>0) continue;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(.52,.031,.035),k.mat(iron));
      strip.position.set(s*variant*.493,.427,s*2.176);
      strip.rotation.z = -.24*s*variant;
      strip.receiveShadow = true;
      body.add(strip);
    }
    bulbs.receiveShadow = true;
    body.add(bulbs);
    const wheels = new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,24),k.mat(0xffffff),4*15);
    const pose = new THREE.Object3D();
    pose.rotation.z = Math.PI/2;
    let count = 0;
    for (const s of [-1,1]) for (const v of [-1.32,1.32]) {
      function ring(offset, radius, width, tint, dy=0, dz=0) {
        pose.position.set(s*offset,.345+dy,v+dz);
        pose.scale.set(radius,width,radius);
        pose.updateMatrix();
        wheels.setMatrixAt(count,pose.matrix);
        wheels.setColorAt(count++,new THREE.Color(tint));
      }
      ring(.812,.365,.23,0x161617);
      ring(.923,.251,.025,iron);
      ring(.932,.213,.018,0x242120);
      ring(.943,.154,.02,0x554633);
      ring(.958,.069,.035,0x312b24);
      for (let j=0;j<5;j++) {
        const a = 2*Math.PI*j/5+v;
        ring(.954,.036,.009,0x191817,.119*Math.sin(a),.119*Math.cos(a));
        ring(.977,.013,.02,0x837157,.047*Math.sin(a),.047*Math.cos(a));
      }
    }
    wheels.castShadow = wheels.receiveShadow = true;
    body.add(wheels);
  }
  wreck(p.x(406),p.z(209),0xb4a38a,-1);
  wreck(p.x(467),p.z(266),0x839da6,1);
  // The range shares its stack dimensions with MapKit, but owns the cloth.
  // Keep the coarse weave fine enough to fade into the mipmaps at a distance.
  const burlap = typeof document === 'undefined' ? surfaceGrain :
    paintLayer(1024,384,416,(ctx,random) => {
      ctx.fillStyle = '#e9dfbf';
      ctx.fillRect(0,0,1024,384);
      for (let i=0;i<240;i++) {
        const u = random()*1024, v = random()*384, r = 8+random()*58;
        const wash = ctx.createRadialGradient(u,v,0,u,v,r);
        wash.addColorStop(0,i%3 ? '#49392455' : '#fff7da91');
        wash.addColorStop(1,'#59432a00');
        ctx.fillStyle = wash;
        ctx.fillRect(u-r,v-r,r*2,r*2);
      }
      for (let y=0;y<384;y+=4) {
        ctx.fillStyle = '#392c1f5c';
        ctx.fillRect(0,y,1024,1);
        for (let x=0;x<1024;x+=4) {
          ctx.fillStyle = random()<.5 ? '#392e2255' : '#5b493140';
          ctx.fillRect(x,y,1,4);
          ctx.fillStyle = '#fff6d987';
          ctx.fillRect(x+1,y+1,(x+y)%8 ? 1 : 3,(x+y)%8 ? 3 : 1);
        }
      }
      // Folded hem and two offset courses of heavy stitching.
      for (const v of [164,220]) {
        ctx.fillStyle = '#3a2b1c85';
        ctx.fillRect(0,v,1024,4);
        for (let x=0;x<1024;x+=9) {
          ctx.fillStyle = random()<.1 ? '#4b3825' : '#ffedc6';
          ctx.fillRect(x,v,6,2);
        }
      }
    });
  const cloth = new THREE.MeshLambertMaterial({map:burlap});
  // Only a few sacks have split. Half-turns expose a darned face or a
  // frayed hole, while the rest keep the uninterrupted weave.
  const tornCloth = typeof document === 'undefined' ? cloth :
    new THREE.MeshLambertMaterial({map:paintLayer(1024,384,892,(ctx,random) => {
      ctx.drawImage(burlap.image,0,0);
      ctx.save();
      ctx.translate(246,192);
      ctx.rotate(-.09);
      ctx.fillStyle = '#423623';
      ctx.fillRect(-46,-36,98,78);
      ctx.fillStyle = '#999268';
      ctx.fillRect(-45,-35,96,74);
      for (let i=0;i<510;i++) {
        ctx.fillStyle = i%2 ? '#fffad12e' : '#40321936';
        ctx.fillRect(random()*92-44,random()*71-34,2,3);
      }
      ctx.fillStyle = '#eee0b9';
      for (let i=-40;i<=45;i+=8) for (const s of [-1,1]) {
        ctx.fillRect(i,s*32,5,2);
        ctx.fillRect(s*42,i*.72,2,5);
      }
      ctx.restore();
      for (const [x,y,r] of [[735,194,16],[774,173,8],[791,206,6]]) {
        for (let n=0;n<82;n++) {
          const a = random()*Math.PI*2;
          ctx.fillStyle = n%3 ? '#fff2bc' : '#684c2c';
          ctx.fillRect(x+Math.cos(a)*r*1.3,y+Math.sin(a)*r,random()*9-4,random()*13-6);
        }
        ctx.fillStyle = '#372614';
        ctx.beginPath();
        ctx.ellipse(x,y,r*1.27,r,-.3,0,2*Math.PI);
        ctx.fill();
        ctx.fillStyle = '#d7b479';
        for (let n=0;n<70;n++)
          ctx.fillRect(x+(random()-.5)*r*2,y-r*.88-random()**3*41,2,2);
      }
    })});

  function rangeBags(x,y,z,w,h,d,tint) {
    const start = scene.children.length;
    k.sandbags(x,y,z,w,h,d,tint);
    const stack = scene.children.slice(start);
    const core = stack.find(mesh => !mesh.isInstancedMesh);
    core.scale.y = (h-.14)/(h-.04);
    core.material = k.mat(0x453c2c);
    const sacks = stack.find(mesh => mesh.isInstancedMesh);
    sacks.material = cloth;
    const {position,uv} = sacks.geometry.attributes;
    for (let i=0;i<position.count;i++) {
      // Project around the compressed outline instead of stretching the
      // centre of the sphere texture across each broad face.
      const u = position.getX(i), v = position.getY(i), t = position.getZ(i);
      const angle = Math.atan2(t,-u)/(2*Math.PI);
      const around = Math.abs(u)+Math.abs(t)<.001 ? uv.getX(i) :
        uv.getX(i)>.99 ? 1 : angle<0 ? 1+angle : angle;
      uv.setXY(i,around,.5+v*.48+(uv.getY(i)-.5)*.52);
    }
    const pose = new THREE.Object3D(), matrix = new THREE.Matrix4();
    const damaged = new THREE.InstancedMesh(sacks.geometry,tornCloth,Math.ceil(sacks.count/5));
    damaged.castShadow = damaged.receiveShadow = true;
    const spills = [];
    let intact = 0, worn = 0;
    for (let i=0;i<sacks.count;i++) {
      sacks.getMatrixAt(i,matrix);
      matrix.decompose(pose.position,pose.quaternion,pose.scale);
      const level = (pose.position.y-y+h/2)/h;
      pose.rotation.y += Math.sin(13*i+x)>.1 ? Math.PI : 0;
      pose.rotation.z = Math.sin(i*71+z)*.027;
      pose.scale.z *= .965+.032*Math.sin(i*34);
      pose.updateMatrix();
      const split = i%5===Math.floor(2.5+2.45*Math.sin(Math.floor(i/5)*73+x));
      const target = split ? damaged : sacks, index = split ? worn++ : intact++;
      target.setMatrixAt(index,pose.matrix);
      if (split && level<.46) {
        const side = Math.cos(pose.rotation.y)>0 ? -1 : 1;
        spills.push([pose.position.x, z+side*d*.49,side]);
      }
      const fabric = [tint,0xaca17d,0x90896b,0xb9a884,0x9a9174][(i*7+Math.floor(w))%5];
      target.setColorAt(index,new THREE.Color(fabric).multiplyScalar(.72+.35*level+.09*Math.cos(i*74)));
    }
    sacks.count = intact;
    damaged.count = worn;
    scene.add(damaged);
    if (!spills.length) return;
    const grains = new THREE.InstancedMesh(new THREE.SphereGeometry(1,12,6),k.mat(0xffffff),spills.length*24);
    spills.forEach(([u,v,side],i) => {
      for (let n=0;n<24;n++) {
        const t = n/24, a = 2.4*n+u;
        const r = n<6 ? .122-.013*n : .004+.005*Math.abs(Math.sin(a));
        pose.position.set(u+Math.sin(a)*t*.43,.002,v+side*(.045+t*(.24+.13*Math.cos(a))));
        pose.rotation.set(0,a*.1,0);
        pose.scale.set(r,r*.24,r*.81);
        pose.updateMatrix();
        grains.setMatrixAt(i*24+n,pose.matrix);
        grains.setColorAt(i*24+n,new THREE.Color(n%3 ? 0xb39664 : 0xa6895c));
      }
    });
    grains.receiveShadow = true;
    scene.add(grains);
  }

  // Eight crate faces and one unmarked lid share the same texture, so
  // the normal scenery batcher can still combine the boxes by cell.
  const boards = typeof document === 'undefined' ? surfaceGrain :
    paintLayer(1152,1152,217,(ctx,random) => {
      for (let i=0;i<9;i++) {
        ctx.save();
        ctx.translate(i%3*384,Math.floor(i/3)*384);
        ctx.beginPath();
        ctx.rect(0,0,384,384);
        ctx.clip();
        for (let j=0;j<6;j++) {
          ctx.fillStyle = ['#947347','#886640','#9f8256','#77613f'][Math.floor(random()*4)];
          ctx.fillRect(0,j*64,384,64);
          for (let n=0;n<550;n++) {
            ctx.fillStyle = n%3 ? '#3a210e38' : '#f1d59d59';
            ctx.fillRect(random()*384,j*64+random()*64,2+random()**3*105,1);
          }
          ctx.fillStyle = '#2e2116';
          ctx.fillRect(0,j*64,384,3);
          ctx.fillStyle = '#cfab71';
          ctx.fillRect(0,j*64+3,384,1);
        }
        if (i!==8) {
          ctx.fillStyle = i%2 ? '#25271d' : '#e1d7b5';
          ctx.textAlign = 'center';
          ctx.font = '900 52px monospace';
          ctx.fillText(['BW-04','TF 17','B-06','BW-12'][i%4],192,178,158);
          ctx.font = 'bold 20px monospace';
          ctx.fillText(['FIELD KIT','RANGE STORES','TRAINING','RETURN'][i%4],192,219,165);
          ctx.fillRect(111,233,162,4);
          ctx.font = 'bold 15px monospace';
          ctx.fillText('LOT  '+(1263+i*181),192,258);
        }
        for (let n=0;n<2250;n++) {
          ctx.fillStyle = n%2 ? '#301e0e6a' : '#dbc09695';
          ctx.fillRect(random()*384,random()*384,1+random()**4*19,1+random()*2);
        }
        for (let n=0;n<3+i%6;n++) {
          const u = 32+random()*320, v = 38+random()*310;
          for (let j=0;j<18;j++) {
            ctx.fillStyle = j%2 ? '#f2c582' : '#513219';
            ctx.fillRect(u+(random()-.5)*26,v+(random()-.5)*16,random()*24-12,1+random()*2);
          }
          ctx.fillStyle = '#27180e';
          ctx.beginPath();
          ctx.ellipse(u,v,4+random()*5,3+random()*3,0,0,Math.PI*2);
          ctx.fill();
        }
        const dirt = ctx.createLinearGradient(0,258,0,384);
        dirt.addColorStop(0,'#2a1c0e00');
        dirt.addColorStop(1,i===8 ? '#2a1c0e20' : '#2a1c0ee0');
        ctx.fillStyle = dirt;
        ctx.fillRect(0,258,384,126);
        ctx.restore();
      }
    });
  const crateSkin = new THREE.MeshLambertMaterial({map:boards});
  let crateIndex = 0;
  function rangeCrate(x,z,size,tint) {
    const serial = crateIndex++ % 8;
    const box = k.box(x,size/2,z,size,size,size,tint);
    // Recessed grip plates on the ends and dark steel bands across the lid.
    // Keep all hardware in the shared trim batch.
    const half = size/2, rail = size*.085;
    const timber = serial%3 ? 0x84623e : 0x997550;
    const iron = 0x383731, rust = 0x674731, stud = 0x9a8664;
    k.trim(scene,add => {
      for (const s of [-1,1]) {
        for (const end of [false,true]) {
          const face = (u,y,out,w,h,d,c) => end
            ? add(x+s*(half+out),y,z+u,d,h,w,c)
            : add(x+u,y,z+s*(half+out),w,h,d,c);
          for (const y of [rail/2,size-rail/2]) face(0,y,0,size,rail,.04,timber);
          for (const t of [-1,1]) {
            const edge = t*(half-rail/2), band = t*half*.56;
            face(edge,half,0,rail,size-rail*2,.04,timber);
            face(band,half,0,.046,size,.052,iron);
            const y = size*(.27+.025*((serial+t+1)%3));
            face(band,y,.031,.065,.118,.018,rust);
            for (const dy of [-.04,.04]) face(band,y+dy,.042,.061,.014,.009,stud);
            for (const up of [-1,1]) {
              const v = half+up*(half-.065);
              face(t*(half-.055),v,.025,.155,.125,.018,iron);
              face(t*(half-.039),v-up*.057,.027,.09,.099,.02,rust);
              face(edge,v-up*.08,.042,.021,.021,.009,stud);
              face(t*(half-.1),v,.038,.022,.022,.012,stud);
            }
          }
          if (end) {
            face(0,size-.152,.011,.286,.096,.025,iron);
            face(0,size-.15,.027,.195,.052,.01,0x191913);
            face(0,size-.115,.034,.224,.021,.027,0x756551);
          }
        }
        add(x+s*half*.56,size,z,.046,.022,size+.04,iron);
        for (const t of [-1,1])
          add(x+s*(half-.055),size+.007,z+t*(half-.055),.153,.022,.153,iron);
      }
    });

    const {normal,position,uv} = box.geometry.attributes;
    box.material = crateSkin;
    for (let i=0;i<uv.count;i++) {
      const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);
      const u = nx ? -nx*position.getZ(i) : (nz||1)*position.getX(i);
      const v = ny ? position.getZ(i) : -position.getY(i);
      const tile = ny ? 8 : serial;
      uv.setXY(i,(tile%3+.5+.985*u/size)/3,(Math.floor(tile/3)+.5+.985*v/size)/3);
    }
  }

  rangeCrate(p.x(367), p.z(301), 1.2, CRATE); rangeCrate(p.x(375), p.z(304), 1, CRATE);
  rangeCrate(p.x(389), p.z(236), 1, CRATE); rangeCrate(p.x(492), p.z(236), 1, CRATE);
  rangeCrate(p.x(447), p.z(192), 1.2, CRATE); rangeCrate(p.x(456), p.z(191), 1, CRATE);
  rangeBags(p.x(468), .55, p.z(321), 5.6, 1.1, .9, SANDBAG);
  rangeBags(p.x(486), .55, p.z(300), 2.6, 1.1, .9, SANDBAG);
  p.block(499, 336, 513, 364, .5, WOOD); p.block(484, 336, 499, 346, .5, WOOD);
  // Four local skins keep their own paint, serial and damage pattern.
  // Reuse MapKit's lathed shell and collider but bypass the generic drum
  // batch, which assumes identical UVs for every barrel in the scene.
  const drums = typeof document === 'undefined' ? surfaceGrain :
    paintLayer(1024,2304,740,(ctx,random) => {
      for (let i=0;i<4;i++) {
        ctx.save();
        ctx.translate(0,i*512);
        ctx.beginPath();
        ctx.rect(0,0,1024,512);
        ctx.clip();
        const enamel = ['#964631','#5f7268','#88402d','#a35b38'][i];
        ctx.fillStyle = enamel;
        ctx.fillRect(0,0,1024,512);
        ctx.fillStyle = '#c1ac7d';
        ctx.fillRect(0,379,1024,46);
        ctx.fillRect(0,430,1024,7);
        for (const x of [4,345,686]) {
          ctx.save();
          ctx.translate(x,305);
          ctx.scale(1,-1);
          ctx.fillStyle = '#ded0a8';
          ctx.font = 'bold 39px monospace';
          ctx.fillText('BW  '+(81+i),0,39);
          ctx.fillRect(0,49,138,4);
          ctx.font = 'bold 18px monospace';
          ctx.fillText('RANGE STORES',0,78);
          ctx.fillText('EMPTY / 200 L',0,103);
          ctx.restore();
        }
        for (let n=0;n<185;n++) {
          const u = random()*1024, v = random()*512, r = 9+random()*85;
          const wash = ctx.createRadialGradient(u,v,0,u,v,r);
          wash.addColorStop(0,n%3 ? '#25190e80' : '#f8d39778');
          wash.addColorStop(1,'#47210900');
          ctx.fillStyle = wash;
          ctx.fillRect(u-r,v-r,r*2,r*2);
        }
        for (const y of [10,153,347,499]) {
          ctx.fillStyle = '#351f159e';
          ctx.fillRect(0,y-8,1024,17);
          ctx.fillStyle = '#b79469';
          ctx.fillRect(0,y+5,1024,3);
          for (let j=0;j<149;j++) {
            const x = random()*1024, run = 12+random()**3*106;
            const rust = ctx.createLinearGradient(x,y,x,y-run);
            rust.addColorStop(0,'#351e10ef');
            rust.addColorStop(.28,'#95350586');
            rust.addColorStop(1,'#ae421100');
            ctx.fillStyle = rust;
            ctx.fillRect(x,y+random()*10,1+random()*9,-run);
          }
        }
        for (let n=0;n<7200;n++) {
          ctx.fillStyle = ['#311d13ab','#d1aa777a','#a04b1ca8'][n%3];
          ctx.fillRect(random()*1024,random()*512,1+random()**4*13,1+random()*3);
        }
        for (let n=0;n<8;n++)
          metalHits(ctx,random,65+random()*894,70+random()*362,4,63,5.7);
        ctx.restore();
        // The recessed lid needs planar coordinates, separate from the rim.
        ctx.save();
        ctx.translate(128+i*256,2176);
        const lid = ctx.createRadialGradient(0,0,0,0,0,126);
        lid.addColorStop(0,enamel);
        lid.addColorStop(.8,enamel);
        lid.addColorStop(1,'#362012');
        ctx.fillStyle = lid;
        ctx.fillRect(-128,-128,256,256);
        for (let n=0;n<2200;n++) {
          ctx.fillStyle = n%3 ? '#2e180f73' : '#efc89361';
          ctx.fillRect(random()*246-123,random()*246-123,random()*7,random()*3);
        }
        metalHits(ctx,random,-37,34,3,44,4);
        ctx.restore();
      }
    });
  const drumSkin = new THREE.MeshPhongMaterial({map:drums,vertexColors:true,shininess:11,specular:0x242018});
  // Four drums, two plugs each, three concentric layers per plug.
  const fittings = new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,12),k.mat(0xffffff),24);
  fittings.receiveShadow = true;
  fittings.frustumCulled = false;
  scene.add(fittings);

  let drumIndex = 0;
  function rangeDrum(x,z) {
    const i = drumIndex++;
    const start = scene.children.length;
    k.barrel(x,z);
    const drum = scene.children[start];
    delete drum.userData.drum;
    drum.material = drumSkin;
    const {position,uv} = drum.geometry.attributes;
    for (let j=0;j<position.count;j++) {
      const height = position.getY(j)/1.1;
      const u = position.getX(j), v = position.getZ(j);
      if (height>.97 && Math.hypot(u,v)<.37)
        uv.setXY(j,(128+i*256+u*340)/1024,(2176+v*340)/2304);
      else uv.setY(j,(i*512+2+508*height)/2304);
    }
    // Pull the shell inward at two points. Work in local cylindrical
    // coordinates so the seam stays closed and the footprint never grows.
    const angle = i*1.79;
    for (let j=0;j<position.count;j++) {
      const u = position.getX(j), v = position.getZ(j), y = position.getY(j);
      if (y<.04 || y>1.06) continue;
      const a = Math.atan2(u,v)+angle;
      const dent = (bearing,level) => Math.exp(13*(Math.cos(a-bearing)-1)-9*(y-level)**2);
      const scale = 1-.16*dent(-1.73+i*.28,.74)-.085*dent(.25+i*.65,.33);
      position.setXYZ(j,u*scale,y,v*scale);
    }
    drum.geometry.computeVertexNormals();
    for (let plug=0;plug<2;plug++) {
      const radius = plug ? .029 : .054;
      const a = angle+plug*Math.PI+.39;
      const missing = !plug && i===1;
      const tint = [0x482816,0x8a765c,missing ? 0x161411 : 0x564638];
      for (let layer=0;layer<3;layer++) {
        const r = radius*[1,.87,.64][layer], index = i*6+plug*3+layer;
        const m = new THREE.Matrix4().makeScale(r,.007,r);
        m.setPosition(x+.252*Math.sin(a),1.08+.006*layer-(missing && layer===2 ? .004 : 0),z+.252*Math.cos(a));
        fittings.setMatrixAt(index,m);
        fittings.setColorAt(index,new THREE.Color(tint[layer]));
      }
    }

    drum.rotation.y = angle;
  }

  rangeDrum(p.x(535), p.z(300)); rangeDrum(p.x(530), p.z(305));
  rangeDrum(p.x(345), p.z(330)); rangeDrum(p.x(505), p.z(165));
  rangeCrate(p.x(372), p.z(120), 1.2, CRATE); rangeCrate(p.x(345), p.z(118), 1, CRATE);
  rangeCrate(p.x(372), p.z(370), 1.2, CRATE); rangeCrate(p.x(350), p.z(362), 1, CRATE);
  for (const u of [512, 536]) k.box(p.x(u), .42, p.z(212), 1.5, .84, .8, WOOD);
  k.box(p.x(520), .42, p.z(262), 2, .84, .9, WOOD);

  // ---- briefing strip: benches and notice boards against the end wall
  const stations = [360, 398, 440, 482, 515];
  if (typeof document !== 'undefined') {
    // All five boards share one match-owned canvas. Keep headings large
    // enough to pick out from the assembly line.
    const titles = ['ROLL CALL', 'KIT ISSUE', 'RANGE STATUS', 'LANE ROSTER', 'AFTER ACTION'];
    const map = paintLayer(768, 240*stations.length, 123, (ctx, random) => {
      titles.forEach((title,i) => {
        ctx.save();
        ctx.translate(0,i*240);
        ctx.fillStyle = '#263b36';
        ctx.fillRect(0,0,768,240);
        ctx.fillStyle = '#efdfb3';
        ctx.font = 'bold 43px monospace';
        ctx.fillText(title,26,61);
        ctx.fillRect(25,78,434,3);
        ctx.font = 'bold 19px monospace';
        ctx.fillText('TRAINING WING    /    BW–0'+(i+1),26,113);
        ctx.fillStyle = i === 2 ? '#b7492e' : '#536359';
        ctx.fillRect(26,135,364,68);
        ctx.fillStyle = '#fff0c9';
        ctx.font = 'bold 36px monospace';
        ctx.fillText(['SECTION B','CHECKED OUT','RANGE HOT','LANES 01–06','DEBRIEF'][i],43,181);
        for (let j = 0; j < 3; j++) {
          ctx.save();
          ctx.translate(509+j*88,34+random()*39);
          ctx.rotate((random()-.5)*.26);
          ctx.fillStyle = '#131911ac';
          ctx.fillRect(-48,5,115,144);
          ctx.fillStyle = j === 1 ? '#bdad87' : '#dfd8bf';
          ctx.fillRect(-52,0,115,144);
          ctx.fillStyle = '#585748';
          ctx.fillRect(-39,18,68,9);
          for (let n = 0; n < 9; n++) ctx.fillRect(-39,39+n*10,43+random()*48,3);
          ctx.fillStyle = '#9d3220';
          ctx.fillRect(-5,-3,10,11);
          ctx.restore();
        }
        for (let n = 0; n < 1600; n++) {
          ctx.fillStyle = n%2 ? '#f7e6c91a' : '#130f0c26';
          ctx.fillRect(random()*768,random()*240,random()*10,random()*3);
        }
        ctx.restore();
      });
    });
    map.flipY = true;
    const notices = new THREE.MeshLambertMaterial({map});
    stations.forEach((u,i) => {
      const geometry = new THREE.PlaneGeometry(3.49,1.02);
      const uv = geometry.attributes.uv;
      for (let j = 0; j < uv.count; j++)
        uv.setY(j,(stations.length-1-i+uv.getY(j))/stations.length);
      const face = new THREE.Mesh(geometry, notices);
      face.position.set(p.x(u),1.75,p.z(55)+.055);
      face.receiveShadow = true;
      scene.add(face);
    });
  }
  k.trim(scene, add => {
    for (const u of stations) {
      const x = p.x(u), z = p.z(55);
      for (const side of [-1,1]) {
        add(x+side*1.49,1.13,z-.08,.08,2.25,.09,TRUSS);
        add(x+side*1.77,1.75,z+.06,.06,1.11,.05,STEELD);
        add(x,1.75+side*.53,z+.06,3.49,.055,.06,STEELD);
        add(x+side*1.68,1.29,z+.06,.035,.035,.025,0xc2bcaa);
      }
      add(x,1.2,z+.12,2.6,.035,.18,TRUSS);
      add(x-.5,1.23,z+.16,.15,.03,.03,0xdfdac3);
      add(x+.76,1.25,z+.14,.23,.065,.12,0x877559);
    }
  });
  for (const u of stations) {
    k.box(p.x(u), .45, p.z(58), 3.6, .9, .8, WOOD);
    k.box(p.x(u), 1.75, p.z(55), 3.6, 1.1, .1, BOARD, ns);
  }
  // ---- shooting range: numbered booths facing the berm
  for (let i = 0; i <= 6; i++) p.block(424 + i * 16 - .4, 399, 424 + i * 16 + .4, 409, 1.5, PLY2);
  for (let i = 0; i < 6; i++) {
    k.box(p.x(432 + i * 16), .5, p.z(409), 2.4, 1, .3, WOOD);
    k.box(p.x(432 + i * 16), .95, p.z(434), 1.1, 1.9, .12, BOARD);
  }
  rangeBags(p.x(460), .7, p.z(440), 17.6, 1.4, 1.2, SANDBAG);
  p.wall(537, 404, 537, 450, H, PLY, { t: .14 }); p.wall(525, 404, 537, 404, H, PLY, { t: .14 });
  const tears = new THREE.InstancedMesh(new THREE.CircleGeometry(1,8).rotateY(Math.PI),
    new THREE.MeshLambertMaterial(), 6*11*2);
  tears.receiveShadow = true;
  tears.frustumCulled = false;
  scene.add(tears);
  k.trim(scene, add => {
    // Enamel lane plates face the approach from the north (screen right is -x).
    const digits = ['bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg'];
    digits.forEach((digit, i) => {
      const x = p.x(432 + i * 16), z = p.z(409);
      const paper = p.z(434) - .071;
      for (const side of [-1,1]) {
        add(x+side*.37,1.81,paper-.009,.092,.076,.025,TRUSS);
        add(x+side*.37,1.84,paper-.024,.063,.014,.01,0xbab9ad);
      }
      // Each lane has its own old tears and paper repair patches.
      for (let n = 0; n < 14; n++) {
        const angle = n*7.85 + i*1.7 + Math.sin(41*n+i), radius = .029 + .15*Math.sin(n*14+i)**2;
        const u = x + .08*Math.cos(i*3) + radius*Math.cos(angle);
        const v = 1.05 + .09*Math.sin(i*2) + radius*Math.sin(angle);
        if (n >= 11) {
          add(u,v,paper-.005,.042,.034,.006,0x8e815f);
        } else {
          const index = 2*(i*11+n);
          tears.setMatrixAt(index,new THREE.Matrix4().makeScale(.014,.011,1).setPosition(u,v,paper-.003));
          tears.setColorAt(index,new THREE.Color(0xc9b998));
          tears.setMatrixAt(index+1,new THREE.Matrix4().makeScale(.008,.008,1).setPosition(u,v,paper-.005));
          tears.setColorAt(index+1,new THREE.Color(0x151311));
        }
      }
      // Worn bench mats and the steel lip along the firing edge.
      add(x,1.004,z,2.32,.008,.27,0x373b34);
      add(x,.983,z-.158,2.38,.043,.022,STEELD);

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
    // Weapon poster: receiver, barrel, stock, magazine and grip.
    const x = p.x(543.3), z = p.z(262);
    add(x, 1.75, z, .04, 1.3, 2.5, 0xe8e2cc);
    for (const [a, y, l, h, c] of [[0,1.82,.85,.24,0x2e2f33],[.95,1.86,1.05,.08,0x2e2f33],
      [-.85,1.82,.75,.17,0x5a4632],[0,1.56,.2,.3,0x2e2f33],[-.3,1.59,.13,.2,0x5a4632],[0,1.27,1.7,.12,0x8a2b22]])
      add(x - .03, y, z + a, .03, h, l, c);
  });

  // Spent cases stay separate from live ejection effects. Brass piles up
  // beside bench dividers and gets kicked into quieter corners around cover.
  const caseRandom = scatterSeed(958);
  const cases = [];
  for (let lane=0;lane<6;lane++) {
    const x = p.x(432+lane*16), z = p.z(409);
    for (let n=0;n<6;n++) cases.push([x+caseRandom()*1.9-.95,1.015,z+caseRandom()*.19-.095]);
    for (let n=0;n<76;n++) {
      const offset = n<48 ? -.99+caseRandom()**2*.52 : caseRandom()*2.16-1.08;
      cases.push([x+offset,.007,z-.23-caseRandom()*(n<48 ? 1.38 : 2.32)]);
    }
  }
  for (const [x,z] of p.points([[406,223],[458,260],[445,313],[483,295],[494,207],
    [494,262],[509,231],[526,242],[384,180],[429,189],[392,344],[470,329],[365,294]])) {
    for (let n=0;n<29;n++) {
      const angle = caseRandom()*Math.PI*2, r = .09+caseRandom()**2*1.05;
      cases.push([x+Math.cos(angle)*r,.007,z+Math.sin(angle)*r]);
    }
  }
  // The dark open end only needs a coloured cap at this scale.
  const casing = new THREE.CylinderGeometry(.0047,.0068,.05,6);
  const tones = [];
  for (let i=0;i<casing.attributes.position.count;i++) {
    const shade = casing.attributes.normal.getY(i)>.9 ? .14 : 1;
    tones.push(shade,shade,shade);
  }
  casing.setAttribute('color',new THREE.Float32BufferAttribute(tones,3));
  casing.rotateZ(Math.PI/2);
  const brass = new THREE.InstancedMesh(casing,new THREE.MeshPhongMaterial({
    vertexColors:true, specular:0x675637, shininess:21,
  }),cases.length);
  cases.forEach(([x,y,z],i) => {
    const m = new THREE.Matrix4().makeRotationY(caseRandom()*Math.PI*2);
    m.scale(new THREE.Vector3(i%5 ? 1 : .68,1,1));
    brass.setMatrixAt(i,m.setPosition(x,y,z));
    brass.setColorAt(i,new THREE.Color([0x966934,0xba8c43,0x816039,0xd5ac63,0x675136][i%5]));
  });
  brass.receiveShadow = true;
  brass.frustumCulled = false;
  scene.add(brass);

  // Shallow irregular wedges catch the skylight at different angles.
  // One static batch holds glass, paint flakes and splinters.
  const shardRandom = scatterSeed(791);
  const fragments = [];
  function shard(x,z,length,width,thickness,tint) {
    const m = new THREE.Matrix4().makeRotationY(shardRandom()*Math.PI*2);
    m.scale(new THREE.Vector3(length,thickness,width));
    fragments.push([m.setPosition(x,.001,z),tint]);
  }
  for (const [x,z] of p.points([[406,209],[467,266]])) {
    for (const side of [-1,1]) {
      for (let n=0;n<96;n++) {
        const u = x+side*(.88+shardRandom()**2*.84);
        const v = z+.23+(shardRandom()+shardRandom()-1)*1.58;
        const length = .013+shardRandom()**3*.075;
        shard(u,v,length,length*(.35+.54*shardRandom()),.003+shardRandom()*.008,
          [0x719795,0x384d4b,0xb3c7b6,0x4a605d,0x665343][n%5]);
      }
      for (let n=0;n<27;n++) {
        const u = x+side*(.42+shardRandom()*.57);
        const v = z+2.12+shardRandom()**2*.56;
        shard(u,v,.01+shardRandom()*.056,.026,.006,n%3 ? 0x582216 : 0x342c25);
      }
    }
  }
  // Splinters collect along the toe boards and on either side of the
  // doorway jambs. Leave the centre of each entrance mostly swept clear.
  for (const [u,v,alongZ] of damagedEdges) {
    for (const side of [-1,1]) {
      for (let n=0;n<32;n++) {
        const along = side*(.83+(shardRandom()-.26)*.97);
        const off = (.11+shardRandom()**2*.71)*(n%3 ? -1 : 1);
        const length = .024+shardRandom()**3*.18;
        shard(p.x(u)+(alongZ ? off : along),p.z(v)+(alongZ ? along : off),
          length,.008+shardRandom()*.032,.004+shardRandom()*.013,
          [0xa17a46,0x725337,0xc49b64,0x58422e,0x906638][n%5]);
      }
    }
  }

  const shardGeo = new THREE.BufferGeometry();
  shardGeo.setAttribute('position',new THREE.Float32BufferAttribute([
    -.54,0,-.29, .23,0,-.5, .52,0,.13, -.36,0,.46, -.19,1,.02,
  ],3));
  shardGeo.setIndex([0,4,1,1,4,2,2,4,3,3,4,0]);
  shardGeo.computeVertexNormals();
  const debris = new THREE.InstancedMesh(shardGeo,new THREE.MeshPhongMaterial({
    specular:0x414440,shininess:24,flatShading:true,
  }),fragments.length);
  fragments.forEach(([matrix,tint],i) => {
    debris.setMatrixAt(i,matrix);
    debris.setColorAt(i,new THREE.Color(tint));
  });
  debris.receiveShadow = true;
  debris.frustumCulled = false;
  scene.add(debris);

  // Discarded scoring slips stay near the benches. Torn target centres
  // collect around the berm, leaving the approach lines unobscured.
  if (typeof document !== 'undefined') {
    const scraps = paintLayer(512,512,691,(ctx,random) => {
      for (let i=0;i<8;i++) {
        ctx.save();
        ctx.translate(i%4*128,Math.floor(i/4)*256);
        ctx.beginPath();
        ctx.moveTo(5,4);
        ctx.lineTo(120,4);
        for (let j=0;j<26;j++)
          ctx.lineTo(121-j*4.64,239-random()*20-(i<4 ? 0 : j*4.5));
        ctx.closePath();
        ctx.clip();
        ctx.fillStyle = i%2 ? '#c1ae85' : '#dacba5';
        ctx.fillRect(0,0,128,256);
        if (i<4) {
          ctx.fillStyle = '#453b2e';
          ctx.font = 'bold 16px monospace';
          ctx.fillText('BW / 0'+(i+1),18,32);
          for (let row=0;row<10;row++) {
            ctx.fillRect(14,42+row*17,98,2);
            ctx.fillRect(17,46+row*17,random()*60,4);
          }
          ctx.fillRect(80,42,2,154);
        } else {
          ctx.fillStyle = '#383932';
          ctx.fillRect(5,0,116,250);
          ctx.strokeStyle = '#bcaf8d';
          for (let r=12;r<128;r+=16) {
            ctx.beginPath();
            ctx.arc(16+i*8,64,r,0,2*Math.PI);
            ctx.stroke();
          }
          ctx.fillStyle = '#ab4c20';
          ctx.fillRect(8+i*8,56,16,16);
        }
        for (let n=0;n<240;n++) {
          ctx.fillStyle = n%2 ? '#351e1275' : '#e7d8ac69';
          ctx.fillRect(random()*128,random()*230,1+random()*7,2);
        }
        ctx.globalCompositeOperation = 'destination-out';
        for (let n=0;n<8;n++) ctx.fillRect(random()*128,random()*162,5,6);
        ctx.restore();
      }
    });
    const paper = rangeFaces(scraps,face => {
      const random = scatterSeed(918);
      const slip = (x,z,i) => {
        const a = random()*Math.PI*2, w = .105+random()*.121;
        const u = w*Math.cos(a), v = w*Math.sin(a);
        face(x,.004+random()*.003,z,[u,0,v],[2*v,0,-2*u],i%4*.25,Math.floor(i/4)*.5,.25,.5);
      };
      for (let i=0;i<6;i++) {
        const x = p.x(432+16*i);
        if (i%3) slip(x+.35+random()*.31,24.27+random()*.22,i%4);
        for (let j=0;j<3;j++) slip(x+random()*2-.95,28.15+random()*.78,4+(i+j)%4);
      }
      for (const u of stations) {
        slip(p.x(u)+random()*1.3,-30.08,1);
        if (random()<.6) slip(p.x(u)-1.47,-29.87,3);
      }
    });
    paper.alphaTest = .48;
  }

  // One weathered paint atlas for the two stations and their firing ports.
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 1024; canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const positions = [], uvs = [], indices = [];
    function stencil(row, x, y, z, w, face) {
      const base = positions.length / 3;
      for (const [u,v] of [[0,0],[1,0],[1,1],[0,1]]) {
        positions.push(x + face * (u - .5) * w, y + (v - .5) * w / 4, z);
        uvs.push(u, (1 - row + v) / 2);
      }
      indices.push(base,base+1,base+2,base,base+2,base+3);
    }
    for (const row of [0,1]) {
      ctx.save();
      ctx.translate(0, row * 256);
      ctx.fillStyle = row ? '#983e26' : '#30565e';
      ctx.fillRect(6, 8, 1012, 240);
      ctx.fillStyle = '#efe6cf';
      ctx.font = '900 210px Arial';
      ctx.fillText(row ? '02' : '01', 24, 202);
      ctx.fillRect(288, 35, 7, 186);
      ctx.font = 'bold 52px monospace';
      ctx.fillText('BW   /   TRAINING HALL', 332, 85);
      ctx.font = '900 116px Arial';
      ctx.fillText(row ? 'LIVE FIRE' : 'ASSEMBLY', 326, 205, 650);
      ctx.restore();
      const face = row ? 1 : -1;
      stencil(row, p.x(row ? 453 : 446), 1.15, p.z(row ? 386 : 110) + face * .012, 3.75, face);
      stencil(row, p.x(row ? 460 : 439), 1.52, p.z(row ? 350 : 146) - face * .012, 3.3, -face);
    }
    const pixels = ctx.getImageData(0,0,1024,512);
    const grain = surfaceGrain.image.data;
    for (let i = 0; i < pixels.data.length; i += 4)
      if (grain[i % grain.length] < 211) pixels.data[i + 3] = 0;
    ctx.putImageData(pixels,0,0);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs,2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const signs = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({
      map: new THREE.CanvasTexture(canvas), alphaTest: .45,
    }));
    signs.receiveShadow = true;
    scene.add(signs);
  }

  const spawns = {
    tf: p.points([[350, 78], [385, 78], [420, 78], [455, 78], [490, 78], [528, 78]]),
    sp: p.points([[350, 420], [380, 425], [412, 418], [440, 422], [472, 422], [518, 422]]),
  };
  const bounds = { x: W, z: D };
  return {
    name: 'BREACHWORKS', bounds, spawns,
    graph: p.graph(bounds, 2.4, spawns),
    targets: [0, 1, 2, 3, 4, 5].map(i => [p.x(432 + i * 16), 1.1, p.z(434) - .071, Math.PI]),
    sun: { color: 0xffedce, intensity: 1.05, pos: [14, 40, -18] },
    hemi: { sky: 0xcad2d3, ground: 0x817561, intensity: 1.08 },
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
// DEAD LEASE — 79 x 94 m derelict instrument works. Pillared warehouse at
// the north, desk hall and raised loading dock on the west, corridors round
// an open courtyard, records rooms on the east facing a planted car park,
// and an overgrown yard with eight containers and a tank pen to the south.
// ============================================================
function buildDeadLease(scene, colliders) {
  const mix = (a,b,t) => a+(b-a)*t;
  const k = new MapKit(scene, colliders);
  const p = new Blueprint(k, 430, 239.5, .215);
  const W = 40, D = 47.2, H = 3.3, TALL = 5.4;
  const CONC = 0x8a8a84, OFFICE = 0xa19f92, INNER = 0xb8b4a8, BRICK = 0x8b6f5e,
        LOCKER = 0x5a6a72, CRATE = 0x6f5f3f, ASPHALT = 0x5c5a50, FLOOR = 0x8a857c,
        ROOF = 0x6d6a63, CEIL = 0xa8a59a, RUST = 0x7a5a48, ANNEX = 0xaaa594, DOCK = .9, SLAB = 0x98958a;
  const ns = { solid: false }, nsf = { solid: false, shadow: false };
  scene.background = new THREE.Color(0xc3c6bb);
  scene.fog = new THREE.Fog(0xc3c6bb, 60, 165);
  k.finish('concrete', FLOOR, CONC, 0x7c7468, 0x74716a, ROOF);
  k.finish('asphalt', ASPHALT); k.finish('stucco', OFFICE, INNER, CEIL, BRICK);
  k.finish('corrugated', RUST);
  k.box(0, -.55, 0, 1200, 1, 1200, 0x5b5743, nsf);
  k.box(0, -.5, 0, W * 2 + 8, 1, D * 2 + 8, ASPHALT);
  const floor = (u1, v1, u2, v2, color) => p.block(u1, v1, u2, v2, .024, color, nsf);
  function flooring(carpet) {
    const map = surface(512,carpet ? 320 : 402,(ctx,random) => {
      ctx.fillStyle = carpet ? '#393f3d' : '#746e61';
      ctx.fillRect(0,0,512,512);
      const step = carpet ? 64 : 32;
      for (let x=0;x<512;x+=step) for (let y=0;y<512;y+=step) {
        const alternate = ((x+y)/step)%2;
        ctx.fillStyle = carpet ? (alternate ? '#596362' : '#556061') :
          (alternate ? '#969993' : '#848988');
        ctx.fillRect(x+.5,y+.5,step-1,step-1);
        ctx.fillStyle = 'rgba(40,32,24,'+random()*.11+')';
        ctx.fillRect(x,y,step,step);
        if (carpet) {
          ctx.fillStyle = '#1a282b35';
          for (let j=0;j<step;j+=2)
            alternate ? ctx.fillRect(x+j,y,1,step) : ctx.fillRect(x,y+j,step,1);
        }
      }
      for (let n=0;n<38000;n++) {
        ctx.fillStyle = n%3 ? '#2a282336' : '#f7f3df49';
        ctx.fillRect(random()*512,random()*512,random()*2,1);
      }
      // Dust, silt and trodden plaster over most of the pattern.
      for (let n=0;n<230;n++) {
        const x = random()*512, y = random()*512, r = 14+random()*62;
        for (const a of [-512,0,512]) for (const b of [-512,0,512]) {
          if (x+a<-r || x+a>512+r || y+b<-r || y+b>512+r) continue;
          const dust = ctx.createRadialGradient(x+a,y+b,0,x+a,y+b,r), tone = ['#3b372a','#6f6a59','#2a271e','#8f8a78'][n%4];
          dust.addColorStop(0,tone+'5c'); dust.addColorStop(1,tone+'00');
          ctx.fillStyle = dust; ctx.fillRect(x+a-r,y+b-r,2*r,2*r);
        }
      }
      for (let n=0;n<3400;n++) {
        const s = random()**5*8+.7;
        ctx.fillStyle = ['#a9a48f80','#8f8a7690','#3a362ab0','#6b6654a0'][n%4];
        ctx.fillRect(random()*512,random()*512,s,s*(.4+random()*.6));
      }
      for (let n=0;n<14;n++) {
        const x = 48+random()*416, y = 48+random()*416;
        const oil = ctx.createRadialGradient(x,y,3,x,y,45);
        oil.addColorStop(0,'#241f1930');
        oil.addColorStop(1,'#322e2200');
        ctx.fillStyle = oil;
        ctx.fillRect(x-45,y-45,90,90);
      }
      for (let n=0;n<42;n++) {
        ctx.save();
        ctx.translate(random()*512,random()*512);
        ctx.rotate(random()*Math.PI);
        ctx.fillStyle = '#201b1838';
        for (let j=0;j<6;j++) ctx.fillRect(random()*6,j,random()*14,.8);
        ctx.restore();
      }
    },1.25);
    return new THREE.MeshLambertMaterial({map});
  }
  const carpet = flooring(true), vinyl = flooring(false);
  // Oil-black machine-shop slab: poured bays, swept tracks, dust at the edges.
  floor(376, 22, 564, 118, 0x7c7468).material = new THREE.MeshLambertMaterial({map:surface(1024,447,(ctx,random) => {
    ctx.fillStyle = '#8b877b'; ctx.fillRect(0,0,1024,1024);
    const spill = (x,y,r,c) => {
      for (const a of [-1024,0,1024]) for (const b of [-1024,0,1024]) {
        if (x+a<-r || x+a>1024+r || y+b<-r || y+b>1024+r) continue;
        const g = ctx.createRadialGradient(x+a,y+b,r*.15,x+a,y+b,r); g.addColorStop(0,c); g.addColorStop(1,c.slice(0,7)+'00');
        ctx.fillStyle = g; ctx.fillRect(x+a-r,y+b-r,2*r,2*r);
      }
    };
    for (let i=0;i<190;i++) spill(random()*1024,random()*1024,30+random()*130,['#4a463b58','#a29d8d48','#37342b50','#6d624c50'][i%4]);
    for (let i=0;i<7;i++) { const x = random()*1024, y = random()*1024, s = 20+random()*70; for (let j=0;j<16;j++) spill(x+(random()-random())*s,y+(random()-random())*s,s*(.25+random()*.6),'#24211c3c'); }
    for (let i=0;i<30000;i++) { ctx.fillStyle = ['#2f2c2438','#c9c4b233','#5c4a3638'][i%3]; ctx.fillRect(random()*1024,random()*1024,1+random()*2,1+random()*2); }
    for (let i=0;i<1500;i++) { const s = 1+random()**4*7; ctx.fillStyle = i%3 ? '#b2ad9c90' : '#3a362caa'; ctx.fillRect(random()*1024,random()*1024,s,s*.7); }
    ctx.strokeStyle = '#211f1ab0'; ctx.lineWidth = 2.6;
    for (const q of [0,512]) { ctx.beginPath(); ctx.moveTo(q+1,0); ctx.lineTo(q+1,1024); ctx.moveTo(0,q+1); ctx.lineTo(1024,q+1); ctx.stroke(); }
    ctx.lineWidth = 1.2;
    for (let i=0;i<9;i++) { let x = random()*1024, y = random()*1024, a = random()*7; ctx.beginPath(); ctx.moveTo(x,y); for (let j=0;j<22;j++) { a += random()-.5; x += Math.cos(a)*13; y += Math.sin(a)*13; ctx.lineTo(x,y); } ctx.stroke(); }
  },1)});
  floor(376, 118, 564, 177, 0x7c7468).material = vinyl;
  for (const [a, b, c, d] of [[376, 177, 456, 311], [456, 177, 491.5, 193], [456, 258, 491.5, 311], [491.5, 177, 549.5, 311]])
    floor(a, b, c, d, 0x7c7468).material = vinyl;
  floor(549.5, 177, 564, 230, SLAB);
  floor(309, 57, 376, 207, 0x7c7468).material = carpet;
  floor(564, 147, 579, 177, 0x7c7468).material = vinyl;

  // ---- outline of the grounds
  const yards = [[309,124.5,246,124.5,1],[246,124.5,246,428,1],[289,457,493,457,-1],[493,457,493,393,-1],[549,354,614,354,-1],[614,149,579,149,1]];
  for (const [a,b,c,d] of yards) p.fence([[a,b],[c,d]],2.6,CONC);
  // The street side is mesh on a low plinth. Its hull still runs full height.
  p.wall(614,354,614,149,.8,CONC,{t:.3});
  k.blocker(p.x(614),6.8,p.z(251.5),.3,12,205*.215);
  p.mass(246, 340, 291.5, 361, 6, ANNEX); p.mass(246, 361, 281, 412, 6, ANNEX);
  p.mass(244.5, 428, 289, 478, 7.5, OFFICE); p.mass(493, 339, 549.5, 393, 6.5, ANNEX);

  // ---- outer walls. Windows are vaultable; every plan opening is a door.
  // `room` names the side with plaster on it, the other keeps the block facing.
  const T = .3, out = (a, b, c, d, gaps, h = H, room = 0) => {
    const first = scene.children.length, alongX = Math.abs(c - a) >= Math.abs(d - b);
    p.wall(a, b, c, d, h, OFFICE, { gaps, t: T });
    if (!room) return;
    for (const mesh of scene.children.slice(first)) {
      if (mesh.material !== k.mat(OFFICE)) continue;
      const { width, height, depth } = mesh.geometry.parameters, { x, y, z } = mesh.position;
      const off = room * (T / 2 + .006);
      if (alongX) k.box(x, y, z + off, width, height, .012, INNER, nsf);
      else k.box(x + off, y, z, .012, height, depth, INNER, nsf);
    }
  };
  const win = (c, w = 2.4) => [c, w, .95, 2.5];
  out(376, 22, 564, 22, [], TALL); out(376, 22, 376, 118, [[83.5, 2.3]], TALL);
  out(564, 22, 564, 118, [], TALL); out(564, 118, 564, 148, [], H, -1);
  out(309, 57, 376, 57, [win(330), win(343)], H, 1);
  out(309, 57, 309, 207, [win(106), win(137), win(168)], H, 1);
  out(309, 207, 376, 207, [[350, 3.2, 0, 2.6]], H, -1); out(376, 207, 376, 311, [[219, 2]], H, 1);
  out(376, 311, 434, 311, [win(387)], H, -1);
  out(491.5, 311, 549.5, 311, [], H, -1);
  out(564, 148, 579, 148, [], H, 1); out(579, 148, 579, 177, [], H, -1);
  out(549.5, 177, 579, 177, [[560, 1.7]], H, -1);
  out(549.5, 177, 549.5, 311, [win(207, 3), win(240, 3), win(288, 3.4)], H, -1);

  // ---- inner walls
  const wall = (a, b, c, d, gaps, h = H) => p.wall(a, b, c, d, h, INNER, { gaps, t: .16 });
  const door = c => [c, 1.55];
  wall(376, 118, 564, 118, [[532, 3]], TALL);
  wall(309, 90.5, 376, 90.5, [door(328)]); wall(354, 57, 354, 90.5, [door(68)]);
  wall(376, 118, 376, 207, [door(162)]);
  wall(376, 147.5, 564, 147.5, [[444, 1.7], [503, 1.8]]);
  wall(398, 147.5, 398, 177, [door(162)]); wall(398, 177, 433, 177, []);
  wall(433, 147.5, 433, 177, [[161, 2.9, 0, 2.6]]);
  p.block(455, 147.5, 485, 177, H, INNER); p.block(485, 147.5, 492, 153, H, INNER); p.block(485, 173, 492, 177, H, INNER);
  p.block(398, 193, 456, 258, H, INNER);
  wall(456, 193, 491.5, 193, [[485.3, 1.75]]); wall(491.5, 193, 491.5, 258, [win(211), win(240)]);
  wall(456, 258, 491.5, 258, [[460.5, 1.65]]);
  p.block(398, 274.5, 433.5, 311, H, INNER);
  wall(433, 274.5, 491.5, 274.5, [[457.8, 2.6, 0, 2.6]]); wall(491.5, 274.5, 491.5, 311, []);
  wall(514.4, 147.5, 514.4, 177, []); wall(514.4, 177, 549.5, 177, [door(535.7)]);
  wall(549.5, 147.5, 549.5, 177, [door(158.5)]);
  wall(514.4, 192.5, 514.4, 311, [win(241, 2.8), door(283.5), win(299.5, 3)]); wall(514.4, 192.5, 549.5, 192.5, [door(535.7)]);
  wall(514.4, 258.4, 549.5, 258.4, [door(539.5)]);

  // This kit is built per match, so its frame paint can rust with the map.
  k.mat(0xe3dece).color.setHex(0x565349);
  // Fragments still caught in the window channels. Leave the central
  // span clear and use the actual window bounds for both orientations.
  const fragments = [], broken = sequence(631);
  k.trim(scene,add => {
    for (const {axis,a,b,at,sill,top} of k.windows) {
      const alongX = axis==='x', mid = (a+b)/2;
      const point = (u,h,v) => alongX ? [u,h,at+v] : [at+v,h,u];
      const rail = (u,h,v,w,height,depth,tint) =>
        add(...point(u,h,v),alongX?w:depth,height,alongX?depth:w,tint);
      for (const side of [-1,1]) {
        rail(mid,top+.045,side*.187,b-a+.18,.074,.024,0x424746);
        rail(mid,sill-.038,side*.187,b-a+.18,.055,.024,0x565953);
        for (const u of [a-.035,b+.035])
          rail(u,(top+sill)/2,side*.187,.054,top-sill,.024,0x45494a);
        const y = side<0 ? top : sill;
        for (let u=a;u<b;) {
          const end = Math.min(u+.04+broken()*.19,b);
          const nearCorner = u<a+.34 || u>b-.4;
          const h = broken()**2*(nearCorner ? .29 : .086)+.008;
          fragments.push(...point(u,y,0),...point(end,y,0),...point(u+(end-u)*broken(),y+h*side,0));
          u = end;
        }
      }
      if (broken()<.65) {
        rail(mid,top+.06,0,b-a,.09,.16,0x494c46);
        for (let i=0;i<4;i++) {
          const end = b-broken()**2*.96;
          const h = top-.019-i*.046;
          if (i===3) {
            const slat = k.box(...point((a+end)/2,h-.06,0),alongX?end-a:.065,.021,alongX?.065:end-a,0x979587,nsf);
            if (alongX) slat.rotation.z = -.12/(end-a);
            else slat.rotation.x = .12/(end-a);
          } else rail((a+end)/2,h,0,end-a,.021,.065,0x979587);
        }
      }
    }
  });
  const shards = new THREE.BufferGeometry();
  shards.setAttribute('position',new THREE.Float32BufferAttribute(fragments,3));
  shards.computeVertexNormals();
  scene.add(new THREE.Mesh(shards,new THREE.MeshPhongMaterial({color:0x95b4ba,
    emissive:0x162426,side:THREE.DoubleSide,transparent:true,opacity:.69,depthWrite:false})));

  // Weather face over an inner wall. `side` picks the face it covers.
  function clad(u1,v1,u2,v2,side,gaps = [],off = .08,h = H) {
    const alongX = u1!==u2, along = q => alongX ? p.x(q) : p.z(q);
    const at = (alongX ? p.z(v1) : p.x(u1))+side*(off+.007);
    const [a,b] = (alongX ? [u1,u2] : [v1,v2]).map(along);
    const sheet = (s,t,y1,y2) => {
      if (t-s<.01 || y2-y1<.01) return;
      if (alongX) k.box((s+t)/2,(y1+y2)/2,at,t-s,y2-y1,.014,OFFICE,nsf);
      else k.box(at,(y1+y2)/2,(s+t)/2,.014,y2-y1,t-s,OFFICE,nsf);
    };
    let s = a;
    for (const [c,w,bottom = 0,top = 2.2] of gaps) {
      const l = along(c)-w/2, r = l+w;
      sheet(s,l,0,h); sheet(l,r,0,bottom); sheet(l,r,top,h); s = r;
    }
    sheet(s,b,0,h);
  }
  clad(376,118,564,118,-1,[[532,3]],.08,TALL);
  clad(456,193,456,258,1,[],0);
  clad(456,193,491.5,193,1,[[485.3,1.75]]); clad(456,258,491.5,258,-1,[[460.5,1.65]]);
  clad(491.5,193,491.5,258,-1,[win(211),win(240)]);

  // All printed finishes belong to this match. Stable local seeds leave
  // the gameplay random stream alone and keep wear consistent on replay.
  function sequence(seed) {
    return () => {
      seed = (Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296;
    };
  }
  function surface(size,seed,paint,repeat=1) {
    if (typeof document==='undefined') return surfaceGrain;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    paint(canvas.getContext('2d'),sequence(seed));
    const texture = new THREE.CanvasTexture(canvas);
    texture.flipY = false;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeat,repeat);
    texture.anisotropy = 4;
    return texture;
  }
  // The wall UVs are world-aligned, including lintels and short returns.
  // Painted block to window-head height under cast concrete panels. Damp
  // climbs from the ground and rust weeps down from the roof flashing.
  k.mat(OFFICE).map = surface(1024,517,(ctx,random) => {
    const m = 1024/6, head = 14*32;
    ctx.fillStyle = '#d9d5cb';
    ctx.fillRect(0,0,1024,1024);
    for (let row=0;row<14;row++) for (let i=-1;i<16;i++) {
      const x = i*64+(row%2)*32, y = row*32;
      const v = 188+random()*44, bare = random()<.1+.32*Math.max(0,1-row/4);
      ctx.fillStyle = '#77715f';
      ctx.fillRect(x,y,64,32);
      ctx.fillStyle = bare ? `rgb(${v*.78},${v*.72},${v*.63})` : `rgb(${v+14},${v+11},${v-2})`;
      ctx.fillRect(x+2,y+2,61,29);
      ctx.fillStyle = '#fffdf03a';
      ctx.fillRect(x+2,y+28,61,3);
      if (!bare && random()<.42) {
        ctx.fillStyle = `rgb(${v*.76},${v*.71},${v*.62})`;
        for (let j=0;j<14;j++) ctx.fillRect(x+2+random()*48,y+2+random()*22,2+random()*13,2+random()*7);
      }
    }
    // Cast panels with open joints and a drip edge over the blockwork.
    for (let x=0;x<1024;x+=512) {
      ctx.fillStyle = '#4a463b';
      ctx.fillRect(x,head,4,1024-head);
    }
    for (const y of [head,head+11,900]) { ctx.fillStyle = '#5a5547'; ctx.fillRect(0,y,1024,4); }
    ctx.fillStyle = '#efeadd';
    ctx.fillRect(0,head+4,1024,7);
    for (let i=0;i<9000;i++) {
      ctx.fillStyle = i%3 ? '#5a54442e' : '#fffaeb40';
      ctx.fillRect(random()*1024,head+random()*(1024-head),1+random()*4,1+random()*3);
    }
    // Soot and rust runs. Canvas y grows upward on the wall.
    for (const [y,n,reach] of [[4.15*m,84,1.7*m],[6*m,60,2*m],[head,46,1.1*m]]) for (let i=0;i<n;i++) {
      const x = random()*1024, w = 3+random()*24, h = reach*(.2+random()**2);
      const run = ctx.createLinearGradient(0,y,0,y-h), rust = random()<.24;
      run.addColorStop(0,rust ? '#6e3f1fa0' : '#2f2c2378');
      run.addColorStop(1,rust ? '#6e3f1f00' : '#2f2c2300');
      ctx.fillStyle = run;
      ctx.fillRect(x,y-h,w,h);
      ctx.fillRect(x+w*.3,y-h*1.2,w*.25,h*1.2);
    }
    const damp = ctx.createLinearGradient(0,0,0,m*.95);
    damp.addColorStop(0,'#2b2a1ed0'); damp.addColorStop(.3,'#3b3a2a8a'); damp.addColorStop(1,'#46442f00');
    ctx.fillStyle = damp;
    ctx.fillRect(0,0,1024,m);
    for (let i=0;i<380;i++) {
      ctx.fillStyle = ['#3d44264a','#2b2a1e45','#55542f45'][i%3];
      ctx.beginPath();
      ctx.arc(random()*1024,random()**2*m*.9,3+random()*20,0,7);
      ctx.fill();
    }
    for (let i=0;i<9;i++) {
      let x = random()*1024, y = m*(.4+random()*4.6);
      ctx.beginPath(); ctx.moveTo(x,y);
      for (let j=0;j<26;j++) ctx.lineTo(x += random()*16-8,y += random()*11-1);
      ctx.strokeStyle = '#2d2a20b0'; ctx.lineWidth = 1.6; ctx.stroke();
    }
  });

  // Distemper over plaster: celadon dado, a brushed line, bare skim above.
  // Mould creeps down from the slab and paint sheds in curled flakes.
  k.mat(INNER).map = surface(1024,218,(ctx,random) => {
    const m = 1024/6, dado = 1.3*m, plinth = .58*m, head = 3.3*m;
    ctx.fillStyle = '#cbc9bd'; ctx.fillRect(0,0,1024,1024);
    ctx.fillStyle = '#93a68f'; ctx.fillRect(0,0,1024,dado);
    ctx.fillStyle = '#6d8069'; ctx.fillRect(0,dado,1024,5);
    // Below the green the finish is gone, back to bare grey render.
    ctx.fillStyle = '#85847a'; ctx.fillRect(0,0,1024,plinth);
    ctx.fillStyle = '#5b5e52'; ctx.fillRect(0,plinth-3,1024,4);
    for (let x=0;x<1024;x+=2) { const h = (Math.sin(x*.049)+Math.sin(x*.123)+Math.sin(x*.31))*3+random()*5; ctx.fillStyle = '#85847a'; if (h>0) ctx.fillRect(x,plinth,2,h); }
    ctx.fillStyle = '#5c5e53'; ctx.fillRect(0,0,1024,.13*m);
    const blot = (x,y,r,tone,n = 9) => {
      ctx.fillStyle = tone;
      for (const w of [-1024,0,1024]) for (let i=0;i<n;i++) {
        const a = i*2.4, q = r*Math.sqrt(i/n);
        ctx.beginPath(); ctx.ellipse(x+w+Math.cos(a)*q,y+Math.sin(a)*q*.8,r*(.34+.1*(i%3)),r*(.26+.09*(i%4)),a,0,7); ctx.fill();
      }
    };
    // Tidemarks and broad dirt.
    for (let i=0;i<90;i++) {
      const x = random()*1024, y = random()*1024, r = 50+random()*170;
      const g = ctx.createRadialGradient(x,y,0,x,y,r), dark = random()<.6;
      g.addColorStop(0,dark ? '#4f4c3b2c' : '#f5f2e424'); g.addColorStop(1,dark ? '#4f4c3b00' : '#f5f2e400');
      ctx.fillStyle = g; ctx.fillRect(x-r,y-r,2*r,2*r);
    }
    // Shed paint. Periodic noise picks the bare areas, heaviest near the skirting
    // and the slab, and its contour carries a pale torn lip.
    const seed = Array.from({length:4096},random);
    const field = (x,y,n) => {
      const u = x/1024*n, v = y/1024*n, i = Math.floor(u), j = Math.floor(v), s = (u-i)*(u-i)*(3-2*(u-i)), t = (v-j)*(v-j)*(3-2*(v-j));
      const at = (a,b) => seed[((a%n)*61+(b%n)*127+n*17)&4095];
      return (at(i,j)*(1-s)+at(i+1,j)*s)*(1-t)+(at(i,j+1)*(1-s)+at(i+1,j+1)*s)*t;
    };
    const skin = ctx.getImageData(0,0,1024,1024), px = skin.data;
    for (let y=0;y<1024;y++) for (let x=0;x<1024;x++) {
      const h = y/m, n = field(x,y,7)*.5+field(x,y,19)*.25+field(x,y,53)*.15+field(x,y,140)*.1;
      const bare = n-(.655-.1*Math.max(0,1-h/.7)-.07*Math.max(0,1-Math.abs(h-3.3)/.8));
      if (bare<-.012) continue;
      const i = (y*1024+x)*4, g = field(x,y,220)*26;
      if (bare<0) { for (let c=0;c<3;c++) px[i+c] = Math.min(255,px[i+c]*1.16); continue; }
      const deep = bare>.075, brick = deep && (y%22<2 || (x+(Math.floor(y/22)%2)*24)%48<2);
      const tone = brick ? [120,114,100] : deep ? [128,100,80] : bare<.012 ? [84,80,68] : [150,146,132];
      for (let c=0;c<3;c++) px[i+c] = tone[c]-13+g;
    }
    ctx.putImageData(skin,0,0);
    // Mould below the ceiling line, with runs.
    for (const top of [head,1024]) {
      const g = ctx.createLinearGradient(0,top,0,top-.95*m);
      g.addColorStop(0,'#26271fc4'); g.addColorStop(.35,'#3336297a'); g.addColorStop(1,'#3e413200');
      ctx.fillStyle = g; ctx.fillRect(0,top-.95*m,1024,.95*m);
      for (let i=0;i<620;i++) blot(random()*1024,top-random()**2.2*1.15*m,2+random()*11,'#23241c38',5);
      for (let i=0;i<70;i++) {
        const x = random()*1024, h = (.25+random()**2*1.5)*m, w = 3+random()*15;
        const r = ctx.createLinearGradient(0,top,0,top-h);
        r.addColorStop(0,'#25241ba0'); r.addColorStop(1,'#25241b00');
        ctx.fillStyle = r; ctx.fillRect(x,top-h,w,h);
      }
    }
    const foot = ctx.createLinearGradient(0,0,0,.7*m);
    foot.addColorStop(0,'#1f1e17d8'); foot.addColorStop(.4,'#3431256a'); foot.addColorStop(1,'#38352800');
    ctx.fillStyle = foot; ctx.fillRect(0,0,1024,.7*m);
    for (let i=0;i<260;i++) blot(random()*1024,random()**2*.7*m,2+random()*10,'#1f1e1840',5);
    for (let i=0;i<14;i++) {
      let x = random()*1024, y = random()*head, a = 1+random();
      ctx.beginPath(); ctx.moveTo(x,y);
      for (let j=0;j<34;j++) { a += random()*.8-.4; x += Math.cos(a)*9; y += Math.sin(a)*9; ctx.lineTo(x,y); }
      ctx.strokeStyle = '#2b2920b0'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    for (let i=0;i<30000;i++) { ctx.fillStyle = i%2 ? '#3d3a2d30' : '#fbf9ec2b'; ctx.fillRect(random()*1024,random()*1024,1+random()*2,1); }
  });

  const tiles = surface(1024,47,(ctx,random) => {
    ctx.fillStyle = '#585951';
    ctx.fillRect(0,0,1024,1024);
    for (let x=0;x<1024;x+=128) for (let y=0;y<1024;y+=64) {
      ctx.fillStyle = '#dad7c3';
      ctx.fillRect(x+1,y+1,126,62);
      ctx.fillStyle = ['#b7b6a9','#bcbbae','#c2bdb0','#aba99c'][Math.floor(random()*4)];
      ctx.fillRect(x+2,y+2,124,60);
      if (random()<.037) {
        ctx.fillStyle = '#383d3b';
        ctx.fillRect(x+3,y+3,122,58);
        ctx.fillStyle = '#84857b';
        for (let j=6;j<60;j+=5) ctx.fillRect(x+4,y+j,120,2);
      }
    }
    for (let n=0;n<8;n++) {
      const x = 60+random()*904, y = 60+random()*904, r = 13+random()*44;
      ctx.save();
      ctx.translate(x,y);
      ctx.scale(1,.5+random()*.5);
      ctx.beginPath();
      for (let i=0;i<48;i++) {
        const angle = i*Math.PI/24, radius = r*(.75+random()*.23);
        ctx.lineTo(Math.cos(angle)*radius,Math.sin(angle)*radius);
      }
      const stain = ctx.createRadialGradient(0,0,0,0,0,r);
      stain.addColorStop(0,'#573e2240');
      stain.addColorStop(.62,'#83663571');
      stain.addColorStop(.78,'#63472094');
      stain.addColorStop(1,'#97815400');
      ctx.fillStyle = stain;
      ctx.fill();
      ctx.restore();
    }
    for (let n=0;n<56000;n++) {
      ctx.fillStyle = n%3 ? '#38362d62' : '#fffdeb6e';
      ctx.fillRect(random()*1024,random()*1024,1+random(),1);
    }
  },.625);
  const suspended = new THREE.MeshLambertMaterial({map:tiles});

  // ---- pillars, ceilings and lights
  for (const u of [397, 433, 507, 543.5]) for (const v of [44.5, 73, 103])
    k.box(p.x(u), TALL / 2, p.z(v), .75, TALL, .75, SLAB);
  const roof = (u1, v1, u2, v2, h) => {
    const a = p.x(u1), b = p.x(u2), c = p.z(v1), d = p.z(v2);
    p.rooms.push([a, c, b, d, h]);
    const ceiling = k.box((a+b)/2,h+.11,(c+d)/2,b-a,.22,d-c,CEIL);
    ceiling.material = h===TALL ? k.mat(CONC) : suspended;
    k.box((a + b) / 2, h + .32, (c + d) / 2, b - a + .3, .2, d - c + .3, ROOF, ns);
  };
  roof(376, 22, 564, 118, TALL); roof(376, 118, 564, 177, H); roof(376, 177, 456, 311, H);
  roof(456, 177, 491.5, 193, H); roof(456, 258, 491.5, 311, H); roof(491.5, 177, 549.5, 311, H);
  roof(309, 57, 376, 207, H);
  roof(564, 148, 579, 177, H);
  k.mat(0xdceaf0).emissive.setHex(0xc0d1db);
  const fixtures = [];
  const light = (u, v, h = H, long = 1.8) => {
    // Most tubes failed long ago. A few still burn near junctions.
    const live = (u*7+v*3)%5<2 || h>H;
    k.box(p.x(u), h - .05, p.z(v), long, .1, .34, 0x9b998c, nsf);
    k.box(p.x(u), h - .11, p.z(v), long - .12, .04, .24, live ? 0xdceaf0 : 0x77796f, nsf);
    fixtures.push([p.x(u), h - .2, p.z(v)]);
    if (live) p.lamps.push([p.x(u), h - .2, p.z(v)]);
  };
  for (const u of [415, 470, 525]) for (const v of [58, 88]) light(u, v, TALL, 3);
  for (const [u, v] of [[342, 74], [330, 118], [355, 118], [330, 150], [355, 150], [342, 185], [387, 160], [387, 200], [387, 245], [387, 290], [410, 133], [470, 133], [535, 133], [415, 162],
    [444, 185], [503, 165], [503, 200], [503, 245], [430, 266], [475, 266], [462, 293],
    [532, 162], [564, 162], [532, 215], [532, 243], [532, 285]]) light(u, v);
  k.trim(scene,add => {
    for (const [x,y,z] of fixtures) {
      const span = y>H ? 3 : 1.8;
      for (const s of [-1,1])
        add(x,y+.066,z+s*.144,span-.025,.075,.028,0x545952);
      for (let j=1;j<span/.18;j++)
        add(x-span/2+j*.18,y+.068,z,.018,.026,.27,0x666a63);
      add(x,y+.057,z,span-.04,.019,.022,0x5d635f);
    }
    for (const v of [44.5,73,103]) {
      add(p.x(470),TALL-.23,p.z(v),40.3,.45,.39,0x555955);
      add(p.x(470),TALL-.46,p.z(v),40.3,.07,.62,0x3c4342);
    }
  });

  // Recessed-looking light wells under the solid roof. Keep the existing
  // overhead cover, with frosted glazing and chipped steel mullions below.
  const glazing = surface(256,97,(ctx,random) => {
    ctx.fillStyle = '#e9eee9';
    ctx.fillRect(0,0,256,256);
    for (let j=0;j<4;j++) {
      ctx.rotate(Math.PI/2);
      ctx.translate(0,-256);
      const edge = ctx.createLinearGradient(0,0,0,40);
      edge.addColorStop(0,'#3b403890');
      edge.addColorStop(1,'#55626900');
      ctx.fillStyle = edge;
      ctx.fillRect(0,0,256,40);
      ctx.fillStyle = '#35434233';
      for (let i=0;i<360;i++) ctx.fillRect(random()*256,random()**3*50,random()*4,random()*8);
    }
  });
  const skyPane = new THREE.MeshBasicMaterial({map:glazing,color:0xf4f7f2});
  const pane = new THREE.PlaneGeometry(1,1).rotateX(Math.PI/2);
  // Daylight lands as a hard grid with a soft fringe, slid along the sun.
  // A faint shaft joins each opening to its patch.
  const daylight = prints(surface(512,875,(ctx,random) => {
    ctx.clearRect(0,0,512,512);
    const halo = ctx.createRadialGradient(256,256,90,256,256,256);
    halo.addColorStop(0,'#c9d2c640'); halo.addColorStop(1,'#c9d2c600');
    ctx.fillStyle = halo; ctx.fillRect(0,0,512,512);
    ctx.shadowColor = '#fbf6dfcc'; ctx.shadowBlur = 7;
    ctx.fillStyle = '#fbf6dfb0'; ctx.fillRect(84,84,344,344);
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000d';
    for (let i=1;i<4;i++) { ctx.fillRect(84+i*86-6,60,12,392); if (i===2) ctx.fillRect(60,84+i*86-6,392,12); }
    for (let i=0;i<420;i++) { ctx.fillStyle = '#0006'; ctx.fillRect(84+random()*344,84+random()*344,random()*9,random()*6); }
  }));
  const shafts = [], beamTint = [];
  function shaft(x,z,w,d,top,dx,dz) {
    const hw = w/2, hd = d/2, up = [[-hw,-hd],[hw,-hd],[hw,hd],[-hw,hd]];
    for (let i=0;i<4;i++) {
      const [a,b] = up[i], [c,e] = up[(i+1)%4];
      const q = [[x+a,top,z+b,1],[x+c,top,z+e,1],[x+dx+c,.05,z+dz+e,0],[x+dx+a,.05,z+dz+b,0]];
      for (const n of [0,2,1,0,3,2]) { shafts.push(q[n][0],q[n][1],q[n][2]); const v = q[n][3] ? .085 : .018; beamTint.push(v,v*.99,v*.9); }
    }
  }
  k.trim(scene,add => {
    for (const [u,v,h,w,d] of [[342,135,H,6,2],[342,168,H,6,2],[387,221,H,2,5],
      [503,223,H,2,6],[463,286,H,5,2],[416,73,TALL,4,5],[525,73,TALL,4,5]]) {
      const x = p.x(u), z = p.z(v);
      const glass = new THREE.Mesh(pane,skyPane);
      glass.scale.set(w,1,d);
      glass.position.set(x,h-.018,z);
      scene.add(glass);
      const slip = Math.min(.9,w*.18);
      daylight.place(x-slip,.03,z-.6,0,w*1.49,d*1.49,true);
      shaft(x,z,w,d,h-.1,-slip,-.6);
      for (let i=0;i<=w;i++)
        add(x-w/2+i,h-.085,z,.07,.14,d+.08,0x343e41);
      for (let i=0;i<=d;i++)
        add(x,h-.09,z-d/2+i,w+.08,.14,.07,0x485053);
    }
  });

  daylight.finish(true);
  const haze = new THREE.BufferGeometry();
  haze.setAttribute('position',new THREE.Float32BufferAttribute(shafts,3));
  haze.setAttribute('color',new THREE.Float32BufferAttribute(beamTint,3));
  scene.add(new THREE.Mesh(haze,new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,blending:THREE.AdditiveBlending,
    side:THREE.DoubleSide,depthWrite:false,fog:false})));

  // Missing panels and loops of abandoned wiring away from light fixtures.
  const cable = new THREE.MeshLambertMaterial({color:0x211f19});
  const collapse = sequence(194);
  const chipped = new THREE.MeshLambertMaterial({map:tiles,color:0xb2aca0});
  for (const [u,v] of [[352,146],[387,258],[501,185],[472,132],[527,232],[335,109]]) {
    const x = Math.round(p.x(u)/1.2)*1.2+.6, z = Math.round(p.z(v)/.6)*.6+.3;
    k.box(x,H-.021,z,1.17,.036,.57,0x171d1e,nsf);
    k.trim(scene,add => {
      for (const side of [-1,1]) add(x,H-.053,z+side*.29,1.2,.06,.028,0x74736c);
      add(x-.36,H-.064,z,.046,.06,.58,0x474e49);
    });
    // Tear adjacent bays to different depths. Pivot the loose boards
    // about their remaining edge so they meet the grid after rotation.
    const count = v===258 || v===146 ? 4 : v===109 ? 1 : 2;
    for (let i=1;i<=count;i++) {
      const dz = i%2 ? 1 : -1, cz = z+dz*Math.ceil(i/2)*.6;
      k.box(x,H-.021,cz,1.17,.036,.57,0x141919,nsf);
      k.trim(scene,add => {
        add(x,H-.051,cz+dz*.29,1.2,.06,.024,0x706e65);
        add(x+.34,H-.079,cz,.061,.07,.6,0x443830);
        for (const side of [-1,1]) add(x+side*.59,H-.063,cz,.026,.085,.6,0x75746c);
      });
      if (i%2===0 || count===1) {
        const angle = .34+collapse()*.88;
        const board = k.box(x,H-.075-.28*Math.sin(angle),cz+dz*(.28-.28*Math.cos(angle)),
          1.13,.031,.56,CEIL,nsf);
        board.material = chipped;
        board.rotation.x = -dz*angle;
      }
    }
    const lean = .12+collapse()*.17;
    const spar = k.box(x-.58,H-.045-.88*Math.sin(lean),z,.026,.031,1.76,0x979181,nsf);
    spar.rotation.x = lean;
    for (let i=0;i<count*4;i++) {
      const length = .05+collapse()**3*.55;
      const shard = k.box(x+collapse()*1.72-.86,.034+i*.00018,z+collapse()*1.9-.95,
        length,.022,length*(.26+collapse()*.45),CEIL,nsf);
      shard.rotation.y = collapse()*Math.PI;
      shard.material = chipped;
    }
    if (v===109 || v===185) continue;
    const path = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x-.33,H-.04,z),new THREE.Vector3(x-.24,H-.47,z+.07),
      new THREE.Vector3(x+.09,H-.58-(u%4)*.06,z-.03),new THREE.Vector3(x+.4,H-.04,z-.16)]);
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(path,16,.014,5,false),cable));
  }

  // Parapets lift the roofline over the wall heads. Decoration only.
  const parapet = (u1,v1,u2,v2,h = H,rise = .85) => {
    const x1 = p.x(u1), x2 = p.x(u2), z1 = p.z(v1), z2 = p.z(v2), t = .33;
    const w = Math.abs(x2-x1)+t, d = Math.abs(z2-z1)+t, x = (x1+x2)/2, z = (z1+z2)/2;
    k.box(x,h+rise/2,z,w,rise,d,OFFICE,ns);
    k.box(x,h+rise+.05,z,w+.1,.1,d+.1,0x6a675c,ns);
  };
  for (const run of [[376,208,376,311],[376,311,549.5,311],[549.5,177,549.5,311],[549.5,177,579,177],[579,148,579,177],[564,148,579,148],
    [456,193,491.5,193],[456,258,491.5,258],[456,193,456,258],[491.5,193,491.5,258]]) parapet(...run);
  for (const run of [[376,22,564,22],[564,22,564,118],[376,118,564,118],[376,22,376,118]]) parapet(...run,TALL,.7);
  for (const run of [[309,57,376,57],[309,57,309,90]]) parapet(...run,H,.6);

  // Five sheet-metal gables over the desk hall, open to the west yard.
  const sheet = surface(512,87,(ctx,random) => {
    for (let x=0;x<512;x++) {
      const v = 150+62*Math.sin(x*Math.PI/8);
      ctx.fillStyle = `rgb(${v},${v*.97},${v*.9})`; ctx.fillRect(x,0,1,512);
    }
    for (const y of [0,256]) { ctx.fillStyle = '#332d2590'; ctx.fillRect(0,y,512,4); }
    for (let i=0;i<150;i++) {
      const x = random()*512, y = random()*512, h = 30+random()**2*230;
      const g = ctx.createLinearGradient(0,y,0,y+h);
      g.addColorStop(0,random()<.6 ? '#70401fb0' : '#3c382e90'); g.addColorStop(1,'#70401f00');
      ctx.fillStyle = g; ctx.fillRect(x,y,4+random()*26,h);
    }
    for (let i=0;i<9000;i++) { ctx.fillStyle = i%2 ? '#5b361f55' : '#e9e4d42e'; ctx.fillRect(random()*512,random()*512,1+random()*5,1+random()*3); }
  });
  {
    const xyz = [], uv = [], index = [], xa = p.x(309)-.45, xb = p.x(376)+.1, z0 = p.z(90), step = (p.z(207)-z0)/5, up = 1.25, y = H+.42;
    const quad = (...pts) => { const b = xyz.length/3; pts.forEach(([a,c]) => { xyz.push(...a); uv.push(...c); });
      index.push(b,b+1,b+2); if (pts.length>3) index.push(b,b+2,b+3); };
    for (let i=0;i<5;i++) {
      const a = z0+i*step, m = a+step/2, b = a+step, l = Math.hypot(step/2,up);
      quad([[xa,y,a],[xa/3,0]],[[xa,y+up,m],[xa/3,l/3]],[[xb,y+up,m],[xb/3,l/3]],[[xb,y,a],[xb/3,0]]);
      quad([[xa,y+up,m],[xa/3,0]],[[xa,y,b],[xa/3,l/3]],[[xb,y,b],[xb/3,l/3]],[[xb,y+up,m],[xb/3,0]]);
      for (const x of [xa+.3,xb]) quad([[x,y,a],[a/3,0]],[[x,y,b],[b/3,0]],[[x,y+up,m],[m/3,up/3]]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    g.setIndex(index); g.computeVertexNormals();
    const gables = new THREE.Mesh(g,new THREE.MeshLambertMaterial({map:sheet,color:0xb3aea0,side:THREE.DoubleSide}));
    gables.castShadow = gables.receiveShadow = true;
    scene.add(gables);
    k.trim(scene,add => {
      for (let i=0;i<=5;i++) add((xa+xb)/2,y+.02,z0+i*step,xb-xa,.1,.28,0x5b554a);
      for (let i=0;i<5;i++) add((xa+xb)/2,y+up+.03,z0+(i+.5)*step,xb-xa,.07,.3,0x77705f);
      add(xa+.12,y-.04,(z0*2+step*5)/2,.12,.2,step*5,0x4c473d);
    });
  }

  // Rooftop plant near the edges, where it breaks the skyline from the yards.
  k.trim(scene,add => {
    const chiller = (u,v,y,s = 1) => {
      const x = p.x(u), z = p.z(v), w = 1.7*s, h = 1.25*s;
      add(x,y+.15,z,w*.8,.3,w*.8,0x3a3932); add(x,y+.3+h/2,z,w,h,w,0x66756f); add(x,y+.32+h,z,w+.08,.08,w+.08,0x4a544f);
      for (const [a,b] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        add(x+a*w/2,y+.35+h/2,z+b*w/2,a?.03:w*.82,h*.76,a?w*.82:.03,0x23292a);
        for (let i=0;i<7;i++) add(x+a*(w/2+.02),y+.42+i*h*.115,z+b*(w/2+.02),a?.03:w*.8,.035,a?w*.8:.03,0x7d8a83);
        add(x+a*(w/2+.03),y+.35+h/2,z+b*(w/2+.03),a?.03:.07,h*.8,a?.07:.03,0x59655f);
      }
    };
    for (const [u,v,s] of [[386,303,1.1],[409,302,.95],[539,300,1.1],[541,262,.9],[540,199,1.15],[384,236,1],[500,302,1],[448,228,.9]]) chiller(u,v,H+.4,s);
    for (const [u,v,s] of [[390,108,1.2],[550,106,1.2],[552,40,1]]) chiller(u,v,TALL+.4,s);
    // Galvanised duct runs, boxed joints and stub vents.
    const duct = (u1,v1,u2,v2,y = H+.95) => {
      const x1 = p.x(u1), x2 = p.x(u2), z1 = p.z(v1), z2 = p.z(v2), l = Math.hypot(x2-x1,z2-z1), along = x1!==x2;
      add((x1+x2)/2,y,(z1+z2)/2,along?l:.75,.62,along?.75:l,0x7b7a6e);
      for (let i=0;i<=l/1.5;i++) { const t = i*1.5/l; add(x1+(x2-x1)*t,y,z1+(z2-z1)*t,along?.07:.83,.7,along?.83:.07,0x55544a);
        if (i%2) add(x1+(x2-x1)*t,y-.45,z1+(z2-z1)*t,.12,.4,.12,0x3d3b33); }
    };
    duct(539,206,539,292); duct(384,242,384,296); duct(392,303,404,303); duct(516,300,534,300);
    for (const [u,v] of [[420,296],[466,186],[508,284],[522,222],[432,190]]) { add(p.x(u),H+.9,p.z(v),.42,1,.42,0x6d6a5e); add(p.x(u),H+1.45,p.z(v),.7,.12,.7,0x4a473e); }
    // Aerials on the desk hall and over the freight mouth.
    for (const [u,v,h] of [[371,64,4.2],[497,306,3.6],[545,184,3.8]]) {
      const x = p.x(u), z = p.z(v), y = H+.4;
      add(x,y+h/2,z,.06,h,.06,0x38362f);
      for (let i=0;i<5;i++) add(x,y+h-.12-i*.27,z,.035,.035,1.35-i*.17,0x38362f);
      add(x,y+h-.6,z,1.5,.04,.04,0x38362f);
    }
  });

  // Freestanding roof letters facing the car park. Each is a stack of cut-out
  // layers, dark behind and flaked blue enamel in front.
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas'), random = sequence(1986);
    canvas.width = 2048; canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.font = 'italic 900 218px Arial'; ctx.textBaseline = 'middle';
    const word = 'ЭЛЕКТРОПРИБОР', full = ctx.measureText(word).width;
    ctx.save(); ctx.scale(2000/full,1); ctx.fillStyle = '#fff'; ctx.lineWidth = 12; ctx.strokeStyle = '#8b8f8f';
    ctx.fillText(word,10,136); ctx.strokeText(word,10,136); ctx.restore();
    ctx.globalCompositeOperation = 'source-atop';
    for (let i=0;i<5200;i++) { ctx.fillStyle = ['#6b3f22','#a5a79f','#4d3a2b','#d6dad8'][i%4]+(i%3 ? '70' : 'b0'); ctx.fillRect(random()*2048,random()*256,1+random()*12,1+random()*9); }
    for (let i=0;i<160;i++) { ctx.fillStyle = '#5a331b66'; ctx.fillRect(random()*2048,random()*200,2+random()*7,20+random()*90); }
    const map = new THREE.CanvasTexture(canvas);
    map.anisotropy = 4;
    const x = p.x(549.5), z1 = p.z(292), z2 = p.z(200), len = z1-z2;
    for (let i=0;i<7;i++) {
      const front = i===6, layer = new THREE.Mesh(new THREE.PlaneGeometry(len,1.75),
        new THREE.MeshLambertMaterial({map,alphaTest:.5,side:THREE.DoubleSide,color:front ? 0x5d86a6 : 0x33383a}));
      layer.position.set(x-.2+i*.035,H+1.98,(z1+z2)/2);
      layer.rotation.y = Math.PI/2;
      layer.castShadow = front;
      scene.add(layer);
    }
    k.trim(scene,add => {
      for (const y of [H+1.3,H+2.5]) add(x-.3,y,(z1+z2)/2,.06,.06,len,0x3d352c);
      for (let z=z2+.4;z<z1;z+=1.55) { add(x-.3,H+1.7,z,.06,1.8,.06,0x3d352c); add(x-.75,H+1.4,z,.9,.05,.05,0x3d352c); }
    });
  }

  // Collect flat prints sharing a texture into one mesh. Canvas row zero
  // is the top edge of each print. Yaw zero faces south, or up when flat.
  function prints(map,alphaTest=0) {
    const xyz = [], uv = [], indices = [];
    function place(x,y,z,yaw,w,h,flat=false) {
      const c = Math.cos(yaw), s = Math.sin(yaw), base = xyz.length/3;
      for (const [u,v] of [[0,0],[0,1],[1,1],[1,0]]) {
        const a = (u-.5)*w, b = (v-.5)*h;
        xyz.push(x+c*a+(flat?s*b:0),y-(flat?0:b),z-s*a+(flat?c*b:0));
        uv.push(u,v);
      }
      indices.push(base,base+1,base+2,base,base+2,base+3);
    }
    function finish(light=false) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
      g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
      g.setIndex(indices);
      g.computeVertexNormals();
      const material = light ? new THREE.MeshBasicMaterial({map,transparent:true,
        blending:THREE.AdditiveBlending,depthWrite:false}) : new THREE.MeshLambertMaterial({map,alphaTest});
      scene.add(new THREE.Mesh(g,material));
    }
    return {place,finish};
  }
  // A torn plaster edge, exposed aggregate and satellite impacts. Vary
  // the bounding rectangle and the height along each approach.
  const spall = prints(surface(512,104,(ctx,random) => {
    function chip(x,y,r) {
      const edges = Array.from({length:19},() => .45+random()*.65);
      for (const [scale,color] of [[1,'#5e5648'],[.94,'#c4bba5'],[.76,'#605d54'],[.44,'#363531'],[.27,'#1b1a17']]) {
        ctx.beginPath();
        edges.forEach((radius,i) => {
          const a = 2*Math.PI*i/edges.length;
          ctx.lineTo(x+Math.cos(a)*radius*r*scale,y+Math.sin(a)*radius*r*scale);
        });
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
    for (let i=0;i<27;i++) {
      const x = 256+(random()-.5)*400, y = 256+(random()-.5)*226+(x-256)*.42;
      chip(x,y,6+random()*23);
      for (let j=0;j<12;j++) chip(x+random()*80-40,y+random()*80-40,random()*4);
    }
  }),.45);
  const rubble = sequence(514);
  k.trim(scene,add => {
    for (const [u,v,angle,offset] of [[376,151,-1,.08],[376,173,1,.08],[376,231,1,.163],
      [398,200,-1,0],[398,251,-1,0],[419,258,0,0],[456,214,1,0],[514.4,212,-1,.08],
      [514.4,275,-1,.08],[549.5,224,-1,.163],[449,274.5,2,.08],[376,128,1,.08],
      [331,207,2,.163],[366,207,0,.15],[396,311,0,.15],[502,311,0,.15],
      [521,118,0,.08],[541,118,2,.08],[431,22,0,.15],[309,145,-1,.15]]) {
      const yaw = angle*Math.PI/2, c = Math.cos(yaw), s = Math.sin(yaw);
      const x = p.x(u)+s*(offset+.009), z = p.z(v)+c*(offset+.009);
      spall.place(x,1.1+rubble()*.65,z,yaw,1.05+rubble()*1.35,.88+rubble());
      const base = v===311 ? 0 : .024;
      for (let j=0;j<23;j++) {
        const a = rubble()*2.3-1.15, b = .06+rubble()**2*.8, size = .018+rubble()**2*.13;
        add(x+c*a+s*b,base+size*.15,z-s*a+c*b,size,size*.34,size*(.4+rubble()),
          [0x9e9989,0x575753,0xb7b19e,0x6f685c][j%4]);
      }
    }
  });
  spall.finish();

  // Two surviving shift boards and the papers left behind where the
  // remaining frames were stripped from the wall.
  function notices(framed) {
    return prints(surface(512,framed ? 814 : 247,(ctx,random) => {
      if (framed) {
        ctx.fillStyle = '#363430';
        ctx.fillRect(0,0,512,512);
        ctx.fillStyle = '#87735c';
        ctx.fillRect(4,6,504,500);
        ctx.fillStyle = '#554436';
        ctx.fillRect(11,15,490,482);
        ctx.fillStyle = '#c7bfa3';
        ctx.font = 'bold 32px sans-serif';
        ctx.fillText('ДИСПЕТЧЕРСКАЯ',21,58);
        ctx.fillRect(20,70,470,4);
      }
      for (let i=0;i<11;i++) {
        ctx.save();
        ctx.translate(65+i%5*91+random()*14,99+Math.floor(i/5)*155+random()*32);
        ctx.rotate((random()-.5)*.38);
        const h = i===10 ? 49 : 100+random()*69;
        ctx.beginPath();
        ctx.moveTo(-40,0);
        ctx.lineTo(40,0);
        for (let j=40;j>=-40;j-=5)
          ctx.lineTo(j,h-random()*(i%3 ? 3 : 27));
        ctx.closePath();
        ctx.clip();
        ctx.fillStyle = ['#bcb8a7','#b69e79','#899998','#c9ba95'][i%4];
        ctx.fillRect(-40,0,80,h);
        ctx.fillStyle = i%3 ? '#414842' : '#843b2c';
        ctx.fillRect(-33,14,50,7);
        for (let j=34;j<h-6;j+=8) ctx.fillRect(-33,j,23+random()*44,2);
        ctx.fillStyle = '#572319';
        ctx.fillRect(-3,3,6,7);
        ctx.restore();
      }
    }),.48);
  }
  const dispatch = notices(true), remnants = notices(false);
  dispatch.place(p.x(376)-.09,1.86,p.z(129),-Math.PI/2,2.13,1.13);
  dispatch.place(p.x(398)-.012,1.83,p.z(211),-Math.PI/2,2.13,1.13);
  remnants.place(p.x(456)+.012,1.82,p.z(242),Math.PI/2,1.5,.91);
  remnants.place(p.x(514.4)-.09,1.8,p.z(234),-Math.PI/2,1.34,.86);
  remnants.place(p.x(366),1.83,p.z(207)-.166,Math.PI,1.75,.99);
  remnants.place(p.x(444),1.78,p.z(274.5)+.09,0,1.44,.95);
  remnants.place(p.x(527),1.9,p.z(192.5)+.09,0,1.46,1.02);
  dispatch.finish();
  remnants.finish();

  const invoices = prints(surface(256,49,(ctx,random) => {
    ctx.fillStyle = '#aca693';
    ctx.fillRect(0,0,256,256);
    ctx.fillStyle = '#263c3e';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('НАКЛАДНАЯ',15,26);
    ctx.font = '12px monospace';
    ctx.fillText('№ 0481',183,26);
    ctx.fillRect(15,34,226,3);
    for (let j=0;j<12;j++) {
      ctx.fillStyle = '#5c6660';
      ctx.fillRect(15,50+j*12,35+random()*90,3);
      ctx.fillRect(194,50+j*12,44,3);
      ctx.fillStyle = '#ababa0';
      ctx.fillRect(15,57+j*12,224,1);
    }
    ctx.translate(114,217);
    ctx.rotate(-.27);
    ctx.strokeStyle = ctx.fillStyle = '#983d2d';
    ctx.lineWidth = 3;
    ctx.strokeRect(-44,-18,88,28);
    ctx.font = 'bold 19px monospace';
    ctx.fillText('СПИСАНО',-40,2);
  }));
  const clutter = sequence(844);
  function desk(x,z,w,d,computer) {
    p.desk(x,z,w,d,computer);
    const wide = w>d, span = Math.max(w,d), depth = Math.min(w,d);
    const open = clutter()<.68 ? Math.floor(clutter()*12) : -1;
    let drawer = 0;
    k.trim(scene,add => {
      const part = (u,y,v,a,b,c,color) => wide ?
        add(x+u,y,z+v,a,b,c,color) : add(x+v,y,z-u,c,b,a,color);
      for (const end of [-1,1]) for (const side of [-1,1]) {
        for (let i=0;i<3;i++) {
          const u = end*(span/2-.36), v = side*depth/2;
          const slide = drawer++===open ? .14+clutter()*.12 : 0;
          if (slide) {
            const y = .2+i*.25, center = v+side*slide/2;
            part(u,y,v,.552,.218,.01,0x241e19);
            part(u,y,v+side*slide,.56,.22,.028,0x706c61);
            part(u,y-.09,center,.54,.023,slide,0x312e25);
            for (const s of [-1,1]) part(u+s*.26,y-.012,center,.022,.17,slide,0x534a39);
            for (let j=0;j<5;j++) part(u,y-.044+j*.017,center,.44,.015,slide*.85,
              j%2 ? 0x987347 : 0xc9baa2);
          }
          part(u,.23+i*.25,v+side*slide,.19,.054,.029,0x302f2d);
          part(u,.245+i*.25,v+side*(slide+.021),.17,.018,.022,0xa8a28f);
        }
      }
      const u = (wide ? -.69 : .69), folders = 1+Math.floor(clutter()*5);
      for (let j=0;j<folders;j++) {
        const offset = u+clutter()*.055;
        part(offset,.966+j*.035,-.15,.34,.032,.25,0xbfb69c);
        part(offset,.983+j*.035,-.15,.35,.006,.26,[0x956640,0xc39752,0x52675f][j%3]);
      }
      if (computer) {
        for (const s of [-1,1]) for (let j=0;j<9;j++)
          part(s*(wide ? .231 : .211),1.25,-.15+j*.022,.006,.11,.011,0x4a4b42);
        if (clutter()<.6) {
          const tower = wide ? .84 : -.84;
          part(tower,1.16,-.21,.193,.42,.4,0x9e9887);
          part(tower,1.31,-.006,.17,.042,.012,0x484843);
          part(tower,1.25,-.006,.14,.016,.012,0x3b3932);
          for (let i=0;i<6;i++) part(tower,1+i*.016,-.006,.132,.008,.011,0x605f55);
        }
      } else if (clutter()>.35) {
        for (let j=0;j<4;j++) {
          const pos = -.12+j*.078;
          part(pos,1.11,-.24,.073,.32,.26,j===1?0x883c32:0x37494e);
          part(pos,1.16,-.107,.055,.15,.007,0xd0c6a5);
          part(pos,1.04,-.107,.024,.024,.009,0x191d1c);
        }
      }
    });
    invoices.place(x+(wide ? .55 : .1),.967,z+(wide ? .1 : .6),Math.PI/2,.22,.30,true);
    const loose = Math.floor(clutter()**2*10);
    for (let j=0;j<loose;j++) {
      const a = (clutter()-.5)*1.65, b = depth/2+.27+clutter()*.82;
      invoices.place(x+(wide?a:b),.028+j*.0004,z+(wide?b:a),clutter()*6.28,.22,.30,true);
    }
  }

  // Wrecked washroom on the cross corridor: stalls along the north wall,
  // basins opposite, with the through route left clear between them.
  function washroom() {
    const x1 = p.x(398)+.09, x2 = p.x(433)-.09, z1 = p.z(147.5)+.09, z2 = p.z(177)-.09, random = sequence(154);
    const tiled = (seed,floor) => prints(surface(512,seed,(ctx,r) => {
      const n = floor ? 14 : 13, s = 512/n;
      for (let i=0;i<n;i++) for (let j=0;j<n;j++) {
        const gone = !floor && r()<.045+.0032*(n-j)*(n-j)*r();
        if (gone) continue;
        ctx.fillStyle = floor ? ((i+j)&1 ? ['#42463f','#3d413b'][Math.floor(r()*2)] : ['#6d6b60','#666459','#737166'][Math.floor(r()*3)]) : ['#90998c','#878f83','#979d8f'][Math.floor(r()*3)];
        ctx.fillRect(i*s+1,j*s+1,s-2,s-2);
        ctx.fillStyle = '#ffffff30'; if (!floor) ctx.fillRect(i*s+2,j*s+2,s-6,2);
        if (r()<.13) { ctx.strokeStyle = '#33352ec0'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo((i+r())*s,j*s); ctx.lineTo((i+r())*s,(j+.5)*s); ctx.lineTo((i+r())*s,(j+1)*s); ctx.stroke(); }
      }
      ctx.globalCompositeOperation = 'source-atop';
      for (let i=0;i<5200;i++) { ctx.fillStyle = i%3 ? '#28261d58' : '#b9b4a044'; ctx.fillRect(r()*512,r()*512,1+r()**3*6,1+r()*2); }
      for (let i=0;i<44;i++) {
        const x = r()*512, y = r()*512, q = 25+r()*90, g = ctx.createRadialGradient(x,y,0,x,y,q);
        g.addColorStop(0,['#4a3a2468','#2b2f2458','#6b4a2a50'][i%3]); g.addColorStop(1,'#33302600'); ctx.fillStyle = g; ctx.fillRect(x-q,y-q,2*q,2*q);
      }
      for (let i=0;i<30;i++) { ctx.fillStyle = '#6b3f2440'; ctx.fillRect(r()*512,r()*300,2+r()*5,60+r()*190); }
    }),floor ? 0 : .5);
    const wallTile = tiled(931,false), floorTile = tiled(932,true);
    // Lay whole 2 m sheets, trimmed to the run, between floor and picture rail.
    const lay = (a,b,at,alongX,yaw) => {
      const n = Math.max(1,Math.round((b-a)/2)), w = (b-a)/n;
      for (let i=0;i<n;i++) { const c = a+(i+.5)*w; wallTile.place(alongX?c:at,1.02,alongX?at:c,yaw,w,2,false); }
    };
    lay(x1,x2,z1+.012,true,0); lay(x1,x2,z2-.012,true,Math.PI);
    const w = p.z(162), o = p.z(161);
    lay(z1,w-.95,x1+.012,false,Math.PI/2); lay(w+.95,z2,x1+.012,false,Math.PI/2);
    lay(z1,o-1.6,x2-.012,false,-Math.PI/2); lay(o+1.6,z2,x2-.012,false,-Math.PI/2);
    wallTile.finish();
    for (let i=0;i<4;i++) for (let j=0;j<3;j++) floorTile.place(x1+(i+.5)*(x2-x1)/4,.0265,z1+(j+.5)*(z2-z1)/3,0,(x2-x1)/4,(z2-z1)/3,true);
    floorTile.finish();

    const STALL = 1.12, back = z1+1.55, white = new THREE.MeshPhongMaterial({color:0xc6c5b6,map:surfaceGrain,shininess:46,specular:0x3a3a36,side:THREE.DoubleSide});
    const solid = (x,y,z,a,h,d,yaw=0) => { const m = k.box(x,y,z,a,h,d,0x66786f); m.rotation.y = yaw; return m; };
    for (let i=0;i<5;i++) solid(x1+.25+i*STALL,1.13,z1+.76,.045,1.8,1.5);
    const door = (x,z,yaw,lean=0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(.66,1.66,.035),k.mat(0x66786f)); m.position.set(x,1.1,z); m.rotation.set(0,yaw,lean); m.castShadow = m.receiveShadow = true; scene.add(m); };
    k.trim(scene,add => {
      for (let i=0;i<5;i++) { const x = x1+.25+i*STALL; add(x,1.02,back,.07,2.04,.07,0x4b574f); if (i<4) add(x+STALL/2,2.05,back,STALL,.06,.07,0x4b574f); }
    });
    door(x1+.25+.36,back+.03,.06); door(x1+.25+STALL+.12,back+.3,1.32,.05); door(x1+.25+STALL*3+.2,back+.26,1.05,-.08);
    // The third door is on the floor.
    const fallen = new THREE.Mesh(new THREE.BoxGeometry(.66,.035,1.66),k.mat(0x66786f)); fallen.position.set(x1+3.1,.075,back+.75); fallen.rotation.set(.03,.5,0); fallen.castShadow = fallen.receiveShadow = true; scene.add(fallen);

    const v2 = (a,b) => new THREE.Vector2(a,b);
    const pan = new THREE.LatheGeometry([v2(.13,0),v2(.12,.1),v2(.1,.2),v2(.19,.34),v2(.215,.4),v2(.17,.4),v2(.13,.3),v2(0,.24)],20).scale(.86,1,1.12);
    const basin = new THREE.LatheGeometry([v2(.05,-.2),v2(.16,-.17),v2(.25,-.03),v2(.27,.02),v2(.24,.02),v2(.2,-.06),v2(0,-.12)],20).scale(1,1,.8);
    const put = (geometry,x,y,z,rx=0,ry=0,rz=0,material=white) => { const m = new THREE.Mesh(geometry,material); m.position.set(x,y,z); m.rotation.set(rx,ry,rz); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
    for (let i=0;i<4;i++) {
      const x = x1+.25+(i+.5)*STALL;
      if (i===1) put(pan,x+.1,.2,z1+.75,1.45,.4,.2); else put(pan,x,.03,z1+.42);
      if (i!==2) put(new THREE.BoxGeometry(.4,.3,.19),x,1.93,z1+.12,0,0,i===3?.16:0);
      put(new THREE.CylinderGeometry(.018,.018,1.45,8),x,1.12,z1+.06,0,0,0,k.mat(0x5a4636));
    }
    const sinks = [[1.1,0],[2.1,0],[3.1,.32],[4.1,0]];
    for (const [i,[a,tilt]] of sinks.entries()) {
      const x = x1+a;
      if (i!==1) put(basin,x,.84-(tilt?.06:0),z2-.25,tilt*.5,0,tilt);
      else put(basin,x-.15,.14,z2-.62,2.5,.6,0);
      put(new THREE.CylinderGeometry(.022,.022,.6,8),x,.4,z2-.14,0,0,0,k.mat(0x5a4636));
      put(new THREE.CylinderGeometry(.013,.013,.16,8),x,1.05,z2-.1,1.1,0,0,k.mat(0x77766c));
    }
    k.blocker(x1+2.6,.43,z2-.24,3.6,.86,.44);
    k.trim(scene,add => { add(x1+2.6,.18,z2-.07,4.1,.05,.05,0x5a4636); add(x1+2.6,1.26,z2-.05,3.9,.045,.09,0x8a8b80); });
    const glass = prints(surface(256,933,(ctx,r) => {
      const shine = ctx.createLinearGradient(0,0,256,256); shine.addColorStop(0,'#7f8c88'); shine.addColorStop(.5,'#59645f'); shine.addColorStop(1,'#818b83');
      ctx.fillStyle = shine; ctx.fillRect(0,0,256,256);
      for (let i=0;i<500;i++) { ctx.fillStyle = '#2c2c2470'; ctx.fillRect(r()*256,r()*256,r()*7,r()*5); }
      ctx.strokeStyle = '#d6ddd4'; for (let i=0;i<11;i++) { ctx.beginPath(); ctx.moveTo(140,95); ctx.lineTo(140+Math.cos(i*.6)*260,95+Math.sin(i*.6)*260); ctx.stroke(); }
      ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000';
      ctx.beginPath(); ctx.moveTo(256,256); ctx.lineTo(256,120); ctx.lineTo(196,150); ctx.lineTo(140,95); ctx.lineTo(120,190); ctx.lineTo(60,256); ctx.fill();
    }),.5);
    for (const a of [1.1,3.1,4.1]) glass.place(x1+a,1.62,z2-.03,Math.PI,.5,.62);
    glass.finish();
  }

  // ---- desk wing, records and the machine floor
  for (const [u, v, long] of [[326, 126], [326, 154], [343, 159, 1], [361, 154], [358, 121, 1], [343, 128, 1], [326, 186], [361, 184]])
    desk(p.x(u), p.z(v), long ? 2.3 : 1.05, long ? 1.05 : 2.3, true);
  desk(p.x(320), p.z(74), 1, 2.2, true); desk(p.x(366), p.z(80), 1, 2);
  desk(p.x(522), p.z(206), 1, 2.2, true); desk(p.x(541), p.z(222), 1, 2.2); desk(p.x(523), p.z(242), 2.2, 1);
  desk(p.x(530), p.z(300), 2.2, 1, true); desk(p.x(543), p.z(275), 1, 2);
  washroom();
  // Papers blown along the corridors and out of the offices.
  const litter = sequence(4471), floors = [[309,57,376,207],[376,118,564,147],[376,177,398,311],[398,177,514,193],[398,258,491,274],
    [491.5,193,514.4,311],[433,274.5,491.5,311],[514.4,192.5,549.5,311],[398,147.5,455,177],[485,147.5,549.5,177],[376,22,564,118],[376,22,564,118],[376,22,564,118]];
  const clear = (x,z,r) => !colliders.some(c => c.max.y>.1 && c.min.y<.5 && c.min.x<x+r && c.max.x>x-r && c.min.z<z+r && c.max.z>z-r);
  const spot = () => {
    const [a,b,c,d] = floors[Math.floor(litter()*floors.length)];
    // Half of it has drifted against a wall.
    let u = litter(), v = litter();
    if (litter()<.5) { const s = litter()**2*.14, n = litter()<.5 ? s : 1-s; if (litter()<.5) u = n; else v = n; }
    return [p.x(mix(a,c,u)),p.z(mix(b,d,v))];
  };
  for (let i=0;i<235;i++) {
    const [x,z] = spot();
    if (clear(x,z,.2)) invoices.place(x,.027+i*.00006,z,litter()*7,.21,.297,true);
  }
  invoices.finish();
  // Old newspaper: whole spreads, drifted deepest against the walls.
  const press = prints(surface(512,1986,(ctx,random) => {
    ctx.fillStyle = '#8f8b7b'; ctx.fillRect(0,0,512,512);
    ctx.fillStyle = '#6d695b'; ctx.fillRect(254,0,4,512);
    ctx.fillStyle = '#2b2a25'; ctx.font = 'bold 58px serif'; ctx.fillText('ТРУД',22,62); ctx.font = 'bold 30px serif'; ctx.fillText('НА СТРОЙКЕ',282,48,210);
    ctx.fillRect(18,74,222,3); ctx.fillRect(276,62,218,2);
    for (const [x,y,h] of [[18,88,404],[94,88,170],[170,88,404],[276,76,150],[352,250,240],[428,76,416]]) for (let j=0;j<h;j+=7) { ctx.fillStyle = '#35342d99'; ctx.fillRect(x,y+j,58+random()*10,3); }
    for (const [x,y,w,h] of [[94,270,70,96],[352,78,68,140],[276,246,68,110]]) {
      const g = ctx.createLinearGradient(x,y,x+w,y+h); g.addColorStop(0,'#5f5c51'); g.addColorStop(1,'#312f2a'); ctx.fillStyle = g; ctx.fillRect(x,y,w,h);
    }
    for (let i=0;i<40;i++) { const x = random()*512, y = random()*512, r = 20+random()*80, g = ctx.createRadialGradient(x,y,0,x,y,r); g.addColorStop(0,'#4a3f2850'); g.addColorStop(1,'#4a3f2800'); ctx.fillStyle = g; ctx.fillRect(x-r,y-r,2*r,2*r); }
    ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000';
    for (let i=0;i<26;i++) { const a = random()*4|0, t = random()*512, r = 6+random()*26; ctx.beginPath(); ctx.arc(a<2?t:a===2?0:512,a===0?0:a===1?512:t,r,0,7); ctx.fill(); }
  }),.5);
  // Offices and corridors only; the machine shop stays swept bare.
  const shops = floors.length; floors.length -= 3;
  for (let i=0;i<330;i++) {
    const [x,z] = spot(), s = .6+litter()*.35;
    if (clear(x,z,.24)) press.place(x,.0275+i*.00004,z,litter()*7,s,s*.72,true);
  }
  press.finish();
  while (floors.length<shops) floors.push([376,22,564,118]);
  // Fallen plaster, brick ends and tile from the walls and ceilings.
  {
    const bits = [], tint = new THREE.Color();
    for (let i=0;i<3500;i++) {
      const [x,z] = spot(), s = .013+litter()**3*.12;
      if (clear(x,z,s)) bits.push([x,z,s]);
    }
    const chips = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1.15),new THREE.MeshLambertMaterial({map:surfaceGrain}),bits.length);
    const pose = new THREE.Object3D();
    bits.forEach(([x,z,s],i) => {
      pose.position.set(x,.026+s*.3,z); pose.rotation.set(litter()*.5,litter()*7,litter()*.5);
      pose.scale.set(s,s*(.3+litter()*.35),s*(.5+litter()*.6)); pose.updateMatrix();
      chips.setMatrixAt(i,pose.matrix);
      chips.setColorAt(i,tint.setHex([0xb5b2a4,0x8f8c7e,0x6f6c60,0xa7a596,0x7d5440,0x8ea08b][Math.floor(litter()*6)]));
    });
    chips.receiveShadow = true; chips.frustumCulled = false;
    scene.add(chips);
  }

  for (const [u, v, w, d] of [[440, 124.5, 5, .6], [488, 124.5, 4, .6],
    [394.5, 178, .5, 2.6]]) p.cabinet(p.x(u), p.z(v), w, d, LOCKER);
  // Steel racking, with bedding and burst sacks left on the shelves. The
  // hulls match the lockers they replaced.
  function rack(u,v,w,d) {
    const x = p.x(u), z = p.z(v), h = 1.95;
    k.blocker(x,h/2,z,w,h,d);
    k.trim(scene,add => {
      for (const a of [-1,1]) for (const b of [-1,0,1]) add(x+a*(w/2-.025),h/2,z+b*(d/2-.025),.05,h,.05,0x35372f);
      for (const y of [.18,.75,1.32,1.9]) {
        add(x,y,z,w,.035,d-.02,0x4d4e42);
        for (const a of [-1,1]) add(x+a*w/2,y-.03,z,.025,.09,d,0x3a3b32);
      }
      for (let i=0;i<9;i++) {
        const y = [.2,.77,1.34][i%3], l = .28+litter()*.5, t = .1+litter()*.26;
        add(x+litter()*.08-.04,y+t/2,z+(litter()-.5)*(d-.8),w*.8,t,l,[0x6d5f45,0x77725f,0x4c5548,0x8b7a59,0x57483a][i%5]);
      }
    });
    const sack = new THREE.InstancedMesh(new THREE.SphereGeometry(.5,12,8),k.mat(0xffffff),5), pose = new THREE.Object3D();
    for (let i=0;i<5;i++) {
      const y = [.2,.77,1.34,1.92,1.92][i];
      pose.position.set(x,y+.1,z+(litter()-.5)*(d-1)); pose.rotation.set(0,litter()*.5,0);
      pose.scale.set(w*1.02,.24,.75+litter()*.25); pose.updateMatrix();
      sack.setMatrixAt(i,pose.matrix); sack.setColorAt(i,new THREE.Color([0x7d7259,0x656655,0x8a7c5f][i%3]));
    }
    sack.castShadow = sack.receiveShadow = true;
    scene.add(sack);
  }
  // Iron bunks from the works hostel: striped ticking, a pillow, a blanket.
  const ticking = new THREE.MeshLambertMaterial({map:surface(256,88,(ctx,random) => {
    ctx.fillStyle = '#7d8073'; ctx.fillRect(0,0,256,256);
    for (let x=0;x<256;x+=16) { ctx.fillStyle = '#4e5c58'; ctx.fillRect(x,0,5,256); ctx.fillStyle = '#5d5140'; ctx.fillRect(x+9,0,1.5,256); }
    for (let i=0;i<34;i++) { const x = random()*256, y = random()*256, r = 12+random()*50, g = ctx.createRadialGradient(x,y,0,x,y,r); g.addColorStop(0,i%3?'#3a2f1e70':'#6b4a2a66'); g.addColorStop(1,'#3a2f1e00'); ctx.fillStyle = g; ctx.fillRect(x-r,y-r,2*r,2*r); }
  })});
  function bunk(u,v,seed) {
    const x = p.x(u), z = p.z(v), w = .86, d = 2, random = sequence(seed), iron = 0x33382f;
    k.blocker(x,.95,z,w,1.9,d);
    k.trim(scene,add => {
      for (const a of [-1,1]) for (const b of [-1,1]) add(x+a*(w/2-.025),.96,z+b*(d/2-.025),.05,1.92,.05,iron);
      for (const y of [.38,.98,1.56]) {
        for (const a of [-1,1]) add(x+a*(w/2-.025),y,z,.04,.07,d,iron);
        for (const b of [-1,1]) { add(x,y,z+b*(d/2-.025),w,.07,.04,iron); add(x,y+.24,z+b*(d/2-.025),w,.03,.03,iron); }
        for (let i=0;i<7;i++) add(x,y,z-.84+i*.28,w,.015,.03,0x4b4234);
      }
    });
    const lay = (geometry,m,a,y,b,r=0) => { const q = new THREE.Mesh(geometry,m); q.position.set(x+a,y,z+b); q.rotation.y = r; q.castShadow = q.receiveShadow = true; scene.add(q); };
    for (const [i,y] of [.44,1.04,1.62].entries()) {
      lay(Graphics.bevel ? Graphics.bevel(w-.08,.13,1.86) : new THREE.BoxGeometry(w-.08,.13,1.86),ticking,0,y+.05,(random()-.5)*.08,(random()-.5)*.03);
      if (random()<.8) lay(new THREE.SphereGeometry(.5,14,8).scale(.62,.16,.4),k.mat([0x6d5f48,0x7a7460][i%2]),(random()-.5)*.1,y+.17,-.68,(random()-.5)*.4);
      if (i!==1) lay(new THREE.BoxGeometry(w+.02,.05,.75),k.mat([0x4d4a3a,0x3f4a47][i>>1]),0,y+.125,.45+(random()-.5)*.2,(random()-.5)*.05);
    }
  }
  bunk(396,231,41); bunk(396,241.5,42); bunk(494,294,43); bunk(494,304.5,44); rack(546.5,257.5-14,.5,2.4);
  // Ply wardrobes, one door hanging, and spare boards against the wall.
  function wardrobe(u,v,side) {
    const x = p.x(u), z = p.z(v), wood = 0x5f4229;
    k.box(x,1,z,.5,2,1.45,wood);
    k.trim(scene,add => {
      const f = x+side*.26;
      add(x,2.02,z,.56,.05,1.52,0x4a3320); add(x,.05,z,.52,.1,1.47,0x2f2218);
      for (const s of [-1,1]) {
        add(f,1.03,z+s*.355,.03,1.82,.69,s>0?0x6b4a2e:0x5a3d26);
        for (const [y,h] of [[.62,.72],[1.45,.72]]) add(f+side*.012,y,z+s*.355,.02,h,.5,s>0?0x5d3f27:0x4d3420);
        add(f+side*.03,1.05,z+s*.07,.03,.12,.025,0x9a8a63);
      }
    });
  }
  wardrobe(511.4,221,-1); wardrobe(511.4,229,-1);
  for (const [u,v,axis,lean,c] of [[512.8,262,'z',-.13,0x7d6243],[512.6,265,'z',-.17,0x6b5236],[377.5,199,'z',.14,0x7d6243],[440,259.2,'x',.13,0x745a3c],[525,257.4,'x',-.15,0x7d6243]]) {
    const board = k.box(p.x(u),1.03,p.z(v),axis==='z'?.03:1.2,2.05,axis==='z'?1.2:.03,c,ns);
    board.rotation[axis==='z'?'z':'x'] = lean;
  }
  // Framed director, still hung beside the doors.
  const portrait = prints(surface(512,1951,(ctx,random) => {
    ctx.fillStyle = '#241d16'; ctx.fillRect(0,0,512,512);
    ctx.fillStyle = '#b9b5a4'; ctx.fillRect(34,24,444,464);
    ctx.save(); ctx.beginPath(); ctx.rect(76,58,360,396); ctx.clip();
    const back = ctx.createLinearGradient(0,58,0,454); back.addColorStop(0,'#83837a'); back.addColorStop(1,'#55564f');
    ctx.fillStyle = back; ctx.fillRect(76,58,360,396);
    ctx.fillStyle = '#1f201e'; ctx.beginPath(); ctx.ellipse(256,470,190,150,0,0,7); ctx.fill();
    ctx.fillStyle = '#d2cfc1'; ctx.beginPath(); ctx.moveTo(218,318); ctx.lineTo(294,318); ctx.lineTo(262,420); ctx.fill();
    ctx.fillStyle = '#23231f'; ctx.beginPath(); ctx.moveTo(247,330); ctx.lineTo(267,330); ctx.lineTo(262,424); ctx.fill();
    ctx.fillStyle = '#a5a294'; ctx.fillRect(222,268,68,56);
    ctx.beginPath(); ctx.ellipse(256,212,70,92,0,0,7); ctx.fill();
    ctx.fillStyle = '#2a2926'; ctx.beginPath(); ctx.ellipse(256,150,76,46,0,Math.PI,0); ctx.fill(); ctx.fillRect(182,146,18,56); ctx.fillRect(312,146,18,56);
    ctx.fillStyle = '#3b3934'; for (const x of [214,274]) { ctx.fillRect(x,186,30,6); ctx.fillRect(x+6,200,18,8); }
    ctx.fillStyle = '#7d7a6d'; ctx.fillRect(250,206,12,34); ctx.fillRect(232,260,48,6);
    ctx.restore();
    for (let i=0;i<900;i++) { ctx.fillStyle = i%3 ? '#3a352433' : '#e8e4d52b'; ctx.fillRect(random()*512,random()*512,random()*14,random()*9); }
    ctx.strokeStyle = '#ffffff70'; ctx.lineWidth = 2;
    for (let i=0;i<8;i++) { ctx.beginPath(); ctx.moveTo(330,170); ctx.lineTo(330+Math.cos(i*.8)*300,170+Math.sin(i*.8)*300); ctx.stroke(); }
  }));
  portrait.place(p.x(514.4)-.095,1.86,p.z(274.5),-Math.PI/2,.5,.72);
  portrait.place(p.x(376)-.095,1.86,p.z(151),-Math.PI/2,.5,.72);
  portrait.place(p.x(398)-.014,1.86,p.z(199),-Math.PI/2,.5,.72);
  portrait.place(p.x(478),1.86,p.z(274.5)+.095,0,.5,.72);
  portrait.finish();
  // Weathered switchgear. All four cabinets retain their original hulls.
  const meters = prints(surface(512,630,(ctx,random) => {
    ctx.fillStyle = '#363831';
    ctx.fillRect(0,0,512,512);
    ctx.fillStyle = '#827e6a';
    ctx.fillRect(8,10,496,492);
    for (const x of [98,256,414]) {
      ctx.fillStyle = '#262c2c';
      ctx.fillRect(x-70,32,140,234);
      ctx.fillStyle = '#cbc7ac';
      ctx.fillRect(x-62,48,124,199);
      ctx.save();
      ctx.translate(x,228);
      ctx.scale(1,1.8);
      ctx.rotate(-.72);
      for (let j=0;j<=16;j++) {
        ctx.fillStyle = j>12 ? '#9e3020' : '#302e28';
        ctx.fillRect(-1,-82,2,j%4 ? 8 : 15);
        ctx.rotate(.09);
      }
      ctx.rotate(random()*.85-1.3);
      ctx.fillStyle = '#43291f';
      ctx.fillRect(-2,-71,4,72);
      ctx.restore();
      ctx.fillStyle = '#242723';
      ctx.fillRect(x-65,283,130,40);
      for (let y=359;y<482;y+=24) ctx.fillRect(x-64,y,128,12);
    }
    for (let i=0;i<6400;i++) {
      ctx.fillStyle = i%3 ? '#321e1155' : '#d4cfbc40';
      ctx.fillRect(random()*512,random()*512,random()*5,random()*7);
    }
  }));
  const danger = prints(surface(256,92,(ctx,random) => {
    ctx.fillStyle = '#c59a3e';
    ctx.fillRect(0,0,256,256);
    ctx.fillStyle = '#171b18';
    ctx.font = 'bold 60px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('380 В',128,225);
    ctx.beginPath();
    for (const [x,y] of [[119,19],[166,19],[128,74],[169,74],[90,155],[116,97],[87,97]]) ctx.lineTo(x,y);
    ctx.fill();
    for (let i=0;i<460;i++) ctx.clearRect(random()*256,random()*256,random()*6,random()*5);
  }),.45);
  for (const [u,v,tint] of [[460,63,0x5b625b],[485,63,0x556163],[460,94,0x67604f],[486,94,0x454d4a]]) {
    const x = p.x(u), z = p.z(v), side = v===63 ? 1 : -1;
    // Two turned boxes make an octagonal hull round each casing.
    for (const turn of [0,Math.PI/4]) { p.turned(x,z,2.3,.95+.02,turn,1.5); p.turned(x,z,.97,2.3,turn,1.5); p.turned(x,z,1.7,1.7,turn,1.5); }
    p.turned(x,z,1.3,1.3,0,.5,1.5);
    const round = (geometry,y,c) => {
      const m = new THREE.Mesh(geometry,k.mat(c)); m.position.set(x,y,z); m.castShadow = m.receiveShadow = true; scene.add(m);
    };
    round(new THREE.CylinderGeometry(1.17,1.17,1.42,40),.79,tint);
    round(new THREE.CylinderGeometry(1.36,1.42,.16,40),.08,0x2d3130);
    for (const y of [.2,1.46]) round(new THREE.CylinderGeometry(1.24,1.24,.09,40),y,0x3c423e);
    round(new THREE.CylinderGeometry(.66,.72,.46,28),1.73,0x4b514c);
    round(new THREE.CylinderGeometry(.72,.72,.05,28),1.98,0x313531);
    round(new THREE.CylinderGeometry(.16,.2,.2,16),2.08,0x2b2f2d);
    const fins = new THREE.InstancedMesh(new THREE.BoxGeometry(.075,1.15,.09),k.mat(0x363b36),28), bolts = new THREE.InstancedMesh(new THREE.CylinderGeometry(.03,.03,.05,6),k.mat(0x5e5547),24), pose = new THREE.Object3D();
    for (let i=0;i<28;i++) {
      const a = i/28*Math.PI*2, front = Math.cos(a)*side>.9;
      pose.position.set(x+Math.sin(a)*1.19,.83,z+Math.cos(a)*1.19); pose.rotation.set(0,a,0); pose.scale.setScalar(front?.001:1); pose.updateMatrix(); fins.setMatrixAt(i,pose.matrix);
    }
    pose.scale.setScalar(1);
    for (let i=0;i<24;i++) { const a = i/24*Math.PI*2; pose.position.set(x+Math.sin(a)*1.13,1.525,z+Math.cos(a)*1.13); pose.rotation.set(0,a,0); pose.updateMatrix(); bolts.setMatrixAt(i,pose.matrix); }
    fins.castShadow = fins.receiveShadow = true; scene.add(fins,bolts);
    meters.place(x,1.75,z+side*.677,side>0?0:Math.PI,.86,.34);
    danger.place(x,1.04,z+side*1.219,side>0?0:Math.PI,.29,.29);
    k.trim(scene,add => {
      add(x,1.75,z+side*.6,.9,.38,.14,0x222628);
      add(x,.81,z+side*1.12,.78,1.13,.17,0x282d2b);
      add(x,.81,z+side*1.201,.73,1.08,.03,0x71746a);
      for (let i=0;i<7;i++) add(x,.4+i*.048,z+side*1.225,.53,.022,.024,0x313630);
      for (const sign of [-1,1]) {
        for (let j=0;j<3;j++) add(x+sign*.31,.35+j*.44,z+side*1.222,.033,.033,.025,0x292925);
        add(x+sign*.5,1.75,z+side*.663,.064,.065,.032,sign<0?0x812c1d:0x374433);
      }
    });
  }
  meters.finish();
  danger.finish();
  k.box(p.x(481), .5, p.z(79.5), 9.4, 1, .35, CONC);
  // Build anything ground-based, then lift its meshes and hulls onto a deck.
  function raised(y,build) {
    const mesh = scene.children.length, hull = colliders.length;
    build();
    if (!y) return;
    for (const m of scene.children.slice(mesh)) {
      // Trim batches are merged by instance matrix, so lift those directly.
      if (!m.isInstancedMesh) { m.position.y += y; continue; }
      const lift = new THREE.Matrix4();
      for (let i=0;i<m.count;i++) { m.getMatrixAt(i,lift); lift.elements[13] += y; m.setMatrixAt(i,lift); }
    }
    for (const c of colliders.slice(hull)) { c.min.y += y; c.max.y += y; }
  }
  // Board seams and grain follow the crate face UVs. Offset the grain
  // naturally by sampling at each crate's world position.
  k.mat(CRATE).map = surface(512,445,(ctx,random) => {
    for (let y=0;y<512;y+=64) {
      const shade = 197+Math.floor(random()*56);
      ctx.fillStyle = 'rgb('+shade+','+shade+','+(shade-16)+')';
      ctx.fillRect(0,y,512,64);
      ctx.fillStyle = '#241e1b';
      ctx.fillRect(0,y,512,3);
      ctx.fillStyle = '#fff6dc';
      ctx.fillRect(0,y+3,512,2);
      const knot = random()*440+36;
      for (let j=0;j<140;j++) {
        const h = random()*56-28;
        ctx.beginPath();
        for (let x=0;x<=512;x+=4) {
          const curve = Math.exp(-(((x-knot)/33)**2));
          ctx.lineTo(x,y+34+h+Math.sin(x*.035+h)*1.3+Math.sign(h)*curve*(28-Math.abs(h))*.31);
        }
        ctx.strokeStyle = j%3 ? '#34261623' : '#fff4c840';
        ctx.stroke();
      }
      ctx.fillStyle = '#493222ba';
      ctx.beginPath();
      ctx.ellipse(knot,y+34,14,6,0,0,2*Math.PI);
      ctx.fill();
    }
  },4);
  const shippingLabel = prints(surface(256,681,(ctx,random) => {
    ctx.fillStyle = '#c6bfa2';
    ctx.fillRect(0,0,256,256);
    ctx.fillStyle = '#262624';
    ctx.font = 'bold 37px monospace';
    ctx.fillText('ГРУЗ  04',14,46);
    ctx.fillRect(13,59,230,4);
    for (let x=15;x<239;x+=3+random()*5) ctx.fillRect(x,78,1+random()*4,78);
    ctx.font = 'bold 48px sans-serif';
    ctx.fillText('↑↑  85 кг',15,220);
    for (let i=0;i<450;i++) ctx.clearRect(random()*256,random()*256,random()*11,random()*5);
  }),.5);
  function freightCrate(u,v,size,y = 0) {
    const x = p.x(u), z = p.z(v), h = size/2;
    raised(y,() => k.crate(x,z,size,CRATE));
    const yaw = (u+v)%4*Math.PI/2;
    shippingLabel.place(x,y+size+.004,z,yaw,.34,.23,true);
    for (const a of [yaw,yaw+Math.PI])
      shippingLabel.place(x+Math.sin(a)*(h+.006),y+size*.62,z+Math.cos(a)*(h+.006),a,.32,.21);
    raised(y,() => k.trim(scene,add => {
      for (const s of [-1,1]) for (const t of [-1,1]) {
        const dx = s*h*.91, dz = t*h*.91;
        for (const y of [size*.044,size*.956]) {
          add(x+dx,y,z+t*(h+.023),.029,.029,.012,0x3f3427);
          add(x+s*(h+.023),y,z+dz,.012,.029,.029,0x3f3427);
        }
        add(x+s*h*.56,size+.014,z+t*h*.68,.079,.023,.105,0x625d4e);
        add(x+s*h*.56,size+.028,z+t*h*.68,.058,.009,.055,0x393b35);
      }
    }));
  }

  for (const [u, v, s] of [[555, 66, 1.3], [556, 75, 1.2], [554, 84, 1.3], [383, 32, 1.2], [390, 30, 1], [547, 113, 1.1]]) freightCrate(u,v,s);

  // Service runs, chipped column guards and faded warehouse bay numbers.
  const guard = prints(surface(256,63,(ctx,random) => {
    ctx.fillStyle = '#292b28';
    ctx.fillRect(0,0,256,256);
    ctx.fillStyle = '#c59947';
    for (let x=-256;x<256;x+=128) {
      ctx.beginPath();
      ctx.moveTo(x,256); ctx.lineTo(x+256,0);
      ctx.lineTo(x+320,0); ctx.lineTo(x+64,256);
      ctx.fill();
    }
    for (let j=0;j<2400;j++) ctx.clearRect(random()*256,random()*256,random()*6,random()*4);
  }),.42);
  k.trim(scene,add => {
    for (const u of [397,433,507,543.5]) for (const v of [44.5,73,103]) {
      const x = p.x(u), z = p.z(v);
      add(x,.19,z,.84,.36,.84,0x3b4040);
      add(x,1.17,z,.8,.07,.8,0x493c31);
      for (let i=0;i<4;i++) {
        const a = i*Math.PI/2;
        guard.place(x+.382*Math.sin(a),.755,z+.382*Math.cos(a),a,.747,.76);
      }
    }
    for (const v of [44.5,73,103]) {
      add(p.x(470),4.48,p.z(v),40.25,.115,.115,0x5e3a2c);
      for (let u=383;u<564;u+=12) add(p.x(u),4.73,p.z(v),.042,.67,.17,0x383c3b);
    }
    for (const u of [377.6,562.4]) {
      for (let i=0;i<3;i++)
        add(p.x(u),3.58+i*.24,p.z(70),.15,.15,20.55,i===1?0x5a3b2e:0x3f4745);
      for (let v=29;v<118;v+=14)
        add(p.x(u),3.82,p.z(v),.26,.8,.08,0x3c3730);
    }
    for (const u of [450,496]) for (let v=30;v<116;v+=5)
      add(p.x(u),.028,p.z(v),.09,.007,.72,0xa9884c);
  });
  guard.finish();
  for (const [u,n] of [[415,'01'],[470,'02'],[525,'03']]) {
    const stencil = prints(surface(256,u,(ctx,random) => {
      ctx.fillStyle = '#3b4849';
      ctx.font = 'bold 180px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(n,128,200);
      ctx.clearRect(0,130,256,4);
      for (let i=0;i<1900;i++) ctx.clearRect(random()*256,random()*256,random()*6,random()*3);
    }),.4);
    stencil.place(p.x(u),2.82,p.z(22)+.16,0,3.7,3.7);
    stencil.finish();
  }

  // Annex render: cream over a teal storey band, blown off the block in sheets.
  k.mat(ANNEX).map = surface(1024,665,(ctx,random) => {
    const m = 1024/6;
    ctx.fillStyle = '#d2ccb8'; ctx.fillRect(0,0,1024,1024);
    ctx.fillStyle = '#6f9490'; ctx.fillRect(0,0,1024,2.55*m);
    ctx.fillStyle = '#8b897a'; ctx.fillRect(0,2.55*m,1024,.12*m);
    ctx.fillStyle = '#7b786a'; ctx.fillRect(0,0,1024,.5*m);
    for (let i=0;i<150;i++) {
      const x = random()*1024, y = random()*1024, r = 30+random()*130, g = ctx.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,['#3f3d3040','#efe9d62c','#5b574638'][i%3]); g.addColorStop(1,'#77706000'); ctx.fillStyle = g; ctx.fillRect(x-r,y-r,2*r,2*r);
    }
    const shed = (x,y,size) => {
      const path = new Path2D(), n = 26;
      for (let i=0;i<n;i++) { const a = i/n*Math.PI*2, q = size*(.55+random()*.55); path.lineTo(x+Math.cos(a)*q*1.35,y+Math.sin(a)*q); }
      path.closePath();
      ctx.save(); ctx.fillStyle = '#918c7b'; ctx.fill(path); ctx.clip(path);
      for (let b=0;b<1024;b+=32) for (let a=-1;a<17;a++) { ctx.fillStyle = ['#a39c89','#99927f','#aba491'][Math.floor(random()*3)]; ctx.fillRect(a*64+(b/32%2)*32+2,b+2,60,28); }
      ctx.restore(); ctx.strokeStyle = '#eae4d0a0'; ctx.lineWidth = 3; ctx.stroke(path);
    };
    for (let i=0;i<15;i++) shed(60+random()*900,40+random()*930,14+random()**2*85);
    for (let i=0;i<100;i++) {
      const x = random()*1024, h = 60+random()**2*430, top = i%3 ? 1024 : 2.6*m, g = ctx.createLinearGradient(0,top,0,top-h);
      g.addColorStop(0,i%4 ? '#29261d88' : '#6c3f2590'); g.addColorStop(1,'#29261d00'); ctx.fillStyle = g; ctx.fillRect(x,top-h,2+random()*12,h);
    }
    const foot = ctx.createLinearGradient(0,0,0,.9*m); foot.addColorStop(0,'#23241ad0'); foot.addColorStop(1,'#33362600'); ctx.fillStyle = foot; ctx.fillRect(0,0,1024,.9*m);
    for (let i=0;i<20000;i++) { ctx.fillStyle = i%2 ? '#29251c30' : '#f7f1de26'; ctx.fillRect(random()*1024,random()*1024,2,1); }
  });

  // Exposed slab: open joints, damp, moss in the cracks and years of spills.
  k.mat(SLAB).map = surface(1024,391,(ctx,random) => {
    ctx.fillStyle = '#c3beb1';
    ctx.fillRect(0,0,1024,1024);
    for (let i=0;i<150;i++) {
      const x = random()*1024, y = random()*1024, r = 30+random()*150;
      const g = ctx.createRadialGradient(x,y,r*.2,x,y,r);
      g.addColorStop(0,['#3f3b2e42','#efe9d83a','#4a4f3548','#2a272036'][i%4]);
      g.addColorStop(1,'#6b665900');
      ctx.fillStyle = g; ctx.fillRect(x-r,y-r,2*r,2*r);
    }
    for (let i=0;i<36000;i++) {
      ctx.fillStyle = ['#4b473b4a','#fffbee4a','#7772645a'][i%3];
      ctx.fillRect(random()*1024,random()*1024,1+random()*3,1+random()*2);
    }
    for (const a of [0,512]) for (const flip of [false,true]) for (let t=0;t<1024;t+=5) {
      const w = 3+random()*5, o = a+2+random()*3-1.5;
      ctx.fillStyle = random()<.4 ? '#4b5230' : '#37342a';
      flip ? ctx.fillRect(o,t,w,6) : ctx.fillRect(t,o,6,w);
    }
    for (let i=0;i<13;i++) {
      let x = random()*1024, y = random()*1024, a = random()*7;
      for (let j=0;j<60;j++) {
        ctx.fillStyle = j%4 ? '#35322a' : '#545a36';
        ctx.fillRect(x,y,2+random()*2.5,2+random()*2.5);
        a += random()*.9-.45; x += Math.cos(a)*5; y += Math.sin(a)*5;
      }
    }
  });
  // ---- loading dock. An open slab at lorry-bed height wraps the back of the
  // offices, with steps down to the yard, the corridor and the desk hall.
  {
    const x1 = p.x(303), x2 = p.x(349), x3 = p.x(376)-.15, z1 = p.z(207)+.15, z2 = p.z(257), z3 = p.z(311);
    const hall = [p.x(350)-1.6,p.x(350)+1.6,z1+1.35], side = [x3-1.35,p.z(219)-1,p.z(219)+1];
    const slab = (a,c,b,d) => k.box((a+b)/2,DOCK/2,(c+d)/2,b-a,DOCK,d-c,SLAB);
    slab(x1,z1,hall[0],z2); slab(hall[0],hall[2],hall[1],z2); slab(hall[1],z1,side[0],z2);
    slab(side[0],z1,x3,side[1]); slab(side[0],side[2],x3,z2); slab(x2,z2,x3,z3);
    p.stairs(p.x(357.5),z3+1.35,'-z',3,DOCK/3,3.2,SLAB,0,.45);
    p.stairs(p.x(350),z1,'+z',3,DOCK/3,3.2,SLAB,0,.45);
    p.stairs(x3,p.z(219),'-x',3,DOCK/3,2,SLAB,0,.45);
    p.deck([[309,214],[309,232],[309,244],[322,218],[322,234],[321,251],[337,222],[337,238],[340,251],[350,224],[350,240],
      [361,222],[361,238],[361,252],[362,262],[362,276],[362,290],[362,303],[354,280],[354,296],[370,232],[370,262],[370,282],[370,300]],DOCK);
    // Angle-iron nosing, tyre buffers, and a pipe rail beside the steps.
    k.trim(scene,add => {
      const edge = (a,c,b,d) => add((a+b)/2,DOCK-.055,(c+d)/2,Math.max(.05,b-a),.13,Math.max(.05,d-c),0x5b4131);
      edge(x1-.015,z1,x1-.015,z2); edge(x1,z2+.015,x2,z2+.015); edge(x2-.015,z2,x2-.015,z3);
      edge(p.x(357.5)+1.6,z3+.015,x3,z3+.015); edge(x2,z3+.015,p.x(357.5)-1.6,z3+.015);
      for (const x of [-25.6,-22.7,-19.8]) for (const y of [.3,.55]) add(x,y,z2+.1,.72,.21,.2,0x1b1c1b);
      for (const z of [-4.6,-1.4]) for (const y of [.3,.55]) add(x1-.1,y,z,.2,.21,.72,0x1b1c1b);
      const rail = (x,z,l,along) => { for (const y of [.5,1]) add(x,DOCK+y,z,along?l:.05,.05,along?.05:l,0x6d4a34);
        for (let i=0;i<=2;i++) add(x+(along?(i/2-.5)*l:0),DOCK+.5,z+(along?0:(i/2-.5)*l),.055,1,.055,0x59402f); };
      rail(x2+.12,z3-2.6,4.4,false); rail(p.x(357.5)+2.3,z3-.12,1.2,true);
      // Pallets under the stacked freight.
      for (const [u,v] of [[314,216],[333,214.5],[368,292]]) {
        const x = p.x(u), z = p.z(v);
        for (let i=0;i<6;i++) add(x-.62+i*.248,DOCK+.135,z,.19,.03,1.36,0x86745a);
        for (const s of [-.6,0,.6]) add(x,DOCK+.06,z+s,1.4,.12,.1,0x6b5b45);
      }
    });
    freightCrate(314,216,1.2,DOCK+.15); freightCrate(333,214.5,1.1,DOCK+.15); freightCrate(368,292,1.2,DOCK+.15); freightCrate(318.5,222.5,.8,DOCK);
  }

  // Scorched plate: rust bloom over soot, with a little of the old paint left.
  function scorched(seed,base) {
    return new THREE.MeshPhongMaterial({side:THREE.DoubleSide,shininess:7,specular:0x14110f,map:surface(512,seed,(ctx,random) => {
      ctx.fillStyle = base; ctx.fillRect(0,0,512,512);
      const blot = (x,y,r,c) => {
        for (const a of [-512,0,512]) for (const b of [-512,0,512]) {
          if (x+a<-r || x+a>512+r || y+b<-r || y+b>512+r) continue;
          const g = ctx.createRadialGradient(x+a,y+b,0,x+a,y+b,r); g.addColorStop(0,c); g.addColorStop(1,c.slice(0,7)+'00');
          ctx.fillStyle = g; ctx.fillRect(x+a-r,y+b-r,2*r,2*r);
        }
      };
      for (let i=0;i<110;i++) blot(random()*512,random()*512,14+random()*46,['#8a522f3c','#55514940','#6b4a3440','#a09a8c50'][i%4]);
      for (let i=0;i<14;i++) blot(random()*512,random()*512,70+random()*110,'#1a181768');
      // Paint lifts in islands with a bright rust edge.
      for (let i=0;i<150;i++) {
        let x = random()*512, y = random()*512;
        for (let j=0;j<26;j++) {
          x += random()*9-4.5; y += random()*9-4.5;
          ctx.fillStyle = j%4 ? '#6a402bb0' : '#a4643cb0';
          ctx.beginPath(); ctx.arc(x,y,.8+random()*3.4,0,7); ctx.fill();
        }
      }
      for (let i=0;i<7000;i++) {
        ctx.fillStyle = ['#b98a6430','#1a161440','#6d3b2350','#cfc6b228'][i%4];
        const s = .8+random()*1.6; ctx.fillRect(random()*512,random()*512,s,s);
      }
    })});
  }
  // Fuel tanker burnt out beside the dock, barrel split and tyres gone.
  function tanker(x,z,yaw) {
    p.turned(x,z,2.5,8,yaw,2.9);
    const g = new THREE.Group(), random = sequence(298), hide = scorched(611,'#a39c86'), cab = scorched(612,'#54463b');
    g.userData.vehicleHeight = 2.9;
    g.position.set(x,0,z); g.rotation.y = yaw; scene.add(g);
    const add = (geometry,material) => {
      const mesh = new THREE.Mesh(geometry,material);
      mesh.castShadow = mesh.receiveShadow = true; g.add(mesh); return mesh;
    };
    const RINGS = 40, SIDES = 36, xyz = [], uv = [], index = [], burn = [], tone = new THREE.Color(), soot = new THREE.Color(0x211d1a), rust = new THREE.Color(0xa56a44);
    // The rear half of the barrel burst upward on the dock side.
    const torn = (a,t) => Math.hypot((t-.62)*4.4,(a-.62)*1.25)+.09*Math.sin(a*17+t*31)+.07*Math.sin(a*29-t*23);
    for (let i=0;i<=RINGS;i++) for (let j=0;j<=SIDES;j++) {
      const t = i/RINGS, a = j/SIDES*Math.PI*2, near = Math.min(a,Math.PI*2-a), w = torn(a>Math.PI?a-Math.PI*2:a,t);
      const lip = w<.95 ? (.95-w)*.5 : 0, dent = .03*Math.sin(a*3+t*9)+.02*Math.sin(t*37+a*5);
      const end = Math.min(1,.86+Math.min(t,1-t)*4.5), r = (1+lip-dent)*end;
      xyz.push(Math.sin(a)*1.16*r,Math.min(2.86,1.84+Math.cos(a)*.93*r),-.95+t*4.85);
      // Heat blackens the shell around the split, then turns it to bare rust.
      const heat = w+.22*Math.sin(a*5+t*13)+.16*Math.sin(a*11-t*21);
      tone.setHex(0xffffff).lerp(rust,Math.min(1,Math.max(0,(3-heat)/1.3))).lerp(soot,Math.min(1,Math.max(0,(1.9-heat)/1.1))*.92);
      burn.push(tone.r,tone.g,tone.b);
      uv.push(j/SIDES*3,t*2.4);
      if (i<RINGS && j<SIDES && torn((j+.5)/SIDES*Math.PI*2>Math.PI?(j+.5)/SIDES*Math.PI*2-Math.PI*2:(j+.5)/SIDES*Math.PI*2,(i+.5)/RINGS)>.62) {
        const n = i*(SIDES+1)+j; index.push(n,n+SIDES+1,n+1,n+1,n+SIDES+1,n+SIDES+2);
      }
    }
    const barrel = new THREE.BufferGeometry();
    barrel.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
    barrel.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    barrel.setAttribute('color',new THREE.Float32BufferAttribute(burn,3));
    barrel.setIndex(index); barrel.computeVertexNormals();
    const shell = hide.clone(); shell.vertexColors = true;
    add(barrel,shell);
    for (const end of [-.95,3.9]) add(new THREE.SphereGeometry(1,24,8,0,Math.PI*2,0,Math.PI/2).rotateX(end<0?-Math.PI/2:Math.PI/2).scale(.998,.8,.16).translate(0,1.84,end),hide);
    // Cab, drawn as a skeleton: open glass, sprung bonnet, no doors.
    const bar = (a,b,c,w,h,d,rx=0,rz=0) => { const m = add(new THREE.BoxGeometry(w,h,d),cab); m.position.set(a,b,c); m.rotation.set(rx,0,rz); };
    bar(0,1.18,-2.05,2.3,.95,1.5); bar(0,.93,-3.35,1.7,.5,1.15); bar(0,1.33,-3.32,1.62,.06,1.2,.2,.05);
    bar(0,2.55,-2.03,2.2,.07,1.42,0,.025); bar(0,2.1,-1.33,2.2,.95,.06);
    for (const s of [-1,1]) {
      bar(s*1.06,2.1,-2.72,.08,.95,.08,.1); bar(s*1.06,2.1,-2,.07,.95,.07); bar(s*.98,1,-3.3,.42,.12,1.3,.06); bar(s*.98,.78,-3.94,.3,.3,.06);
    }
    bar(0,2.1,-2.75,.06,.92,.06,.1); bar(0,.62,-4,2.34,.24,.14,0,.03); bar(0,1.72,-2.4,1.9,.12,.4); bar(.5,1.6,-1.7,.55,.7,.12,-.2); bar(-.55,1.5,-1.75,.55,.6,.12,-.5);
    for (const s of [-1,1]) bar(s*.45,.68,.1,.16,.24,7.7);
    for (const c of [-.5,.7,1.9,3.1]) bar(0,.86,c,2.1,.16,.16);
    for (const s of [-1,1]) { bar(s*1.12,.95,1.35,.05,.32,4.2); bar(s*.98,.62,.35,.4,.42,1.1); }
    bar(0,2.8,.2,.62,.12,.62); bar(.95,1.6,3.93,.05,1.9,.05); bar(.6,1.6,3.93,.05,1.9,.05);
    for (let i=0;i<6;i++) bar(.775,.85+i*.32,3.93,.34,.04,.04);
    // Rolled seams and the filler hatch on what is left of the shell.
    for (const c of [-.55,.45,3.35]) add(new THREE.TorusGeometry(1,.028,5,40).scale(1.17,.94,1.6).translate(0,1.84,c),cab);
    const rim = new THREE.InstancedMesh(new THREE.CylinderGeometry(.4,.4,.24,18).rotateZ(Math.PI/2),cab,10), pose = new THREE.Object3D();
    let n = 0;
    for (const c of [-3.2,1.75,3]) for (const s of [-1,1]) for (const o of c<0?[0]:[0,.3]) {
      pose.position.set(s*(1.05-o),.4,c); pose.rotation.set(0,c<0?.3:0,0); pose.updateMatrix(); rim.setMatrixAt(n++,pose.matrix);
    }
    rim.castShadow = true; g.add(rim);
  }
  // Open skip, heaped with block, plaster and splintered board.
  function skip(x,z,yaw) {
    p.turned(x,z,2.1,4.4,yaw,1.5);
    const g = new THREE.Group(), random = sequence(250), steel = scorched(613,'#a8863c');
    g.position.set(x,0,z); g.rotation.y = yaw; scene.add(g);
    const bar = (a,b,c,w,h,d,m=steel,r=[0,0,0]) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);
      mesh.position.set(a,b,c); mesh.rotation.set(...r); mesh.castShadow = mesh.receiveShadow = true; g.add(mesh);
    };
    for (const s of [-1,1]) {
      bar(s*.99,.78,0,.06,1.42,3.7);
      bar(0,.8,s*2,2,1.46,.06,steel,[s*.2,0,0]);
      bar(s*1.02,1.47,0,.13,.09,4.35); bar(0,1.47,s*2.14,2.1,.09,.13);
      for (const c of [-1.5,-.5,.5,1.5]) bar(s*1.03,.8,c,.05,1.3,.12);
      for (const c of [-1.1,1.1]) bar(s*1.08,1.1,c,.12,.12,.12);
    }
    bar(0,.14,0,1.9,.12,3.3); bar(0,1.02,0,1.9,.4,3.9,k.mat(0x77705f));
    const heap = new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),k.mat(0xffffff),130), pose = new THREE.Object3D(), tint = new THREE.Color();
    for (let i=0;i<130;i++) {
      const a = random()*1.7-.85, c = random()*3.6-1.8, dome = (1-(a/.95)**2)*(1-(c/2)**2), long = i%9===0;
      pose.position.set(a*(long?.5:1),1.2+dome*.24*random(),c*(long?.6:1));
      pose.rotation.set(random()*.8-.4,random()*7,random()*.8-.4);
      const s = .08+random()*.24;
      long ? pose.scale.set(.13,.03,1.1+random()*.7) : pose.scale.set(s*1.5,s*.7,s);
      pose.updateMatrix(); heap.setMatrixAt(i,pose.matrix);
      heap.setColorAt(i,tint.setHex(long ? 0x7a6142 : [0x9a9788,0x7b4c3a,0x82806f,0xb0ad9e,0x5f5c50][i%5]));
    }
    heap.castShadow = heap.receiveShadow = true; g.add(heap);
  }

  // ---- west yard: lean-to, wreck, skip and stacked drums
  p.block(256.5, 151, 283, 195, 2.7, RUST);
  k.trim(scene, add => {
    for (let i = 0; i < 13; i++) add(p.x(257 + i * 2.15), 2.74, p.z(173), .09, .09, 9.6, 0x564034);
    add(p.x(270), 1.2, p.z(195.2), 2.6, 2.3, .06, 0x3b3733);
  });
  tanker(p.x(291), p.z(298), Math.PI / 2 + .16);
  skip(p.x(273), p.z(250), -.72);
  // Keep the sedan hulls used by bullets, vaults and navigation. Loft
  // the visible bodies through clipped corners and a narrower roofline.
  const patina = surface(512,781,(ctx,random) => {
    ctx.save();
    ctx.scale(1,.5);
    ctx.fillStyle = '#bcb8b0';
    ctx.fillRect(0,0,512,512);
    // Chalked, sun-faded enamel that rusts through in scabs, not in stripes.
    for (let i=0;i<90;i++) {
      const x = random()*512, y = random()*512, r = 25+random()*85, g = ctx.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,['#e6e2d640','#6a645a30','#8a847838'][i%3]); g.addColorStop(1,'#9a948800');
      ctx.fillStyle = g; ctx.fillRect(x-r,y-r,2*r,2*r);
    }
    for (let i=0;i<34;i++) {
      let x = random()*512, y = 512-random()**1.7*470;
      const size = 1.5+random()**2*7;
      for (let j=0;j<34;j++) {
        x += (random()-.5)*size*1.6; y += (random()-.5)*size*1.2;
        ctx.fillStyle = j<20 ? '#6e3d24b0' : '#3b2217a0';
        ctx.beginPath(); ctx.arc(x,y,size*(.25+random()*.6),0,7); ctx.fill();
      }
      ctx.fillStyle = '#6a3a221c'; ctx.fillRect(x-size,y,size*2,20+random()*50);
    }
    const dirt = ctx.createLinearGradient(0,320,0,512);
    dirt.addColorStop(0,'#201a1500');
    dirt.addColorStop(1,'#28221dbb');
    ctx.fillStyle = dirt;
    ctx.fillRect(0,320,512,192);
    for (let i=0;i<9000;i++) {
      ctx.fillStyle = i%2 ? '#44382f26' : '#e3dacc22';
      ctx.fillRect(random()*512,random()*512,1.4,1.4);
    }
    ctx.restore();
    const haze = ctx.createLinearGradient(0,256,0,512);
    haze.addColorStop(0,'#efefef');
    haze.addColorStop(.43,'#aaaaaa');
    haze.addColorStop(.48,'#787878');
    haze.addColorStop(1,'#505050');
    ctx.fillStyle = haze;
    ctx.fillRect(0,256,512,256);
    for (const [x,y] of [[120,339],[182,391],[411,432]]) {
      ctx.fillStyle = '#141515';
      ctx.beginPath();
      ctx.arc(x,y,7,0,Math.PI*2);
      ctx.fill();
      ctx.strokeStyle = '#ffffffa0';
      ctx.lineWidth = 2;
      ctx.stroke();
      for (let i=0;i<13;i++) {
        const a = random()*Math.PI*2;
        ctx.beginPath();
        ctx.moveTo(x,y);
        for (let r=8;r<random()*80+12;r+=8)
          ctx.lineTo(x+r*Math.cos(a)+random()*6,y+r*Math.sin(a)+random()*6);
        ctx.stroke();
      }
    }
  });
  const plates = prints(surface(256,622,ctx => {
    ctx.fillStyle = '#b3ad99';
    ctx.fillRect(0,0,256,256);
    ctx.fillStyle = '#212623';
    ctx.scale(1,2.45);
    ctx.font = 'bold 54px monospace';
    ctx.fillText('К 417 РТ',9,73,238);
  }));
  const bodywork = new THREE.MeshPhongMaterial({map:patina,vertexColors:true,
    side:THREE.DoubleSide,shininess:12,specular:0x171717});
  function sedan(u,v,paint,yaw=0,burnt=false) {
    const x = p.x(u), z = p.z(v), random = sequence(Math.round(u)), built = scene.children.length;
    p.turned(x,z,1.8,4.2,yaw,1.1);
    p.turned(x+.2*Math.sin(yaw),z+.2*Math.cos(yaw),1.7,2,yaw,.7,1);
    const vertices = [], colors = [], uv = [], index = [];
    function panel(a,b,c,d,color,glass=false) {
      const i = vertices.length/3, tint = new THREE.Color(color), start = random();
      vertices.push(...a,...b,...c,...d);
      for (let j=0;j<4;j++) colors.push(tint.r,tint.g,tint.b);
      const row = glass ? .5 : 0;
      uv.push(start,row+.01,start+1,row+.01,start+1,row+.49,start,row+.49);
      index.push(i,i+1,i+2,i,i+2,i+3);
    }
    function ring(y,w,front,rear,cut) {
      return [[-w+cut,y,front],[w-cut,y,front],[w,y,front+cut],[w,y,rear-cut],
        [w-cut,y,rear],[-w+cut,y,rear],[-w,y,rear-cut],[-w,y,front+cut]];
    }
    function shell(top,base,color,glass) {
      for (let i=0;i<8;i++) {
        const j = (i+1)%8;
        panel(top[i],top[j],base[j],base[i],i%2 ? color : glass ?? color,glass && !(i%2));
      }
    }
    const waist = ring(1.02,.87,-2.06,2.05,.15);
    const belt = ring(.87,.91,-2.1,2.1,.14);
    const sill = ring(.33,.84,-2,2,.16);
    const windows = ring(1.06,.85,-.86,1.28,.075);
    const crown = ring(1.63,.716,-.44,.97,.09);
    const roofline = ring(1.69,.66,-.39,.93,.08);
    if (burnt) {
      crown[0][1] -= .13;
      roofline[0][1] -= .13;
      waist[1][1] -= .16;
    }
    shell(belt,sill,paint);
    shell(waist,belt,paint);
    shell(windows,waist,paint);
    shell(crown,windows,paint,burnt ? 0x222321 : 0x3a4a53);
    shell(roofline,crown,paint);
    panel(roofline[0],roofline[1],roofline[4],roofline[5],paint);
    panel(roofline[1],roofline[2],roofline[3],roofline[4],paint);
    panel(roofline[5],roofline[6],roofline[7],roofline[0],paint);
    if (!burnt) plates.place(x+2.131*Math.sin(yaw),.81,z+2.131*Math.cos(yaw),yaw,.49,.16);
    for (const side of [-1,1]) {
      const a = side*.852, b = side*.72;
      panel([b,1.63,.13],[b,1.63,.23],[a,1.06,.25],[a,1.06,.14],0x171918);
      for (const dz of [-.77,.19,1.18])
        panel([side*.877,1.02,dz],[side*.877,1.02,dz+.015],
          [side*.916,.87,dz+.015],[side*.916,.87,dz],0x161712);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    g.setIndex(index);
    g.computeVertexNormals();
    const body = new THREE.Mesh(g,bodywork);
    body.position.set(x,0,z);
    body.castShadow = body.receiveShadow = true;
    scene.add(body);
    const trim = burnt ? 0x37332b : 0x676964;
    k.trim(scene,add => {
      const part = (a,b,c,w,h,d,t) => add(x+a,b,z+c,w,h,d,t);
      part(0,.32,0,1.55,.28,3.63,0x191919);
      for (const side of [-1,1]) {
        part(0,.49,side*2.06,1.69,.16,.19,0x242525);
        part(0,.53,side*2.16,1.64,.035,.025,trim);
        part(side*.598,.8,2.096,.31,.17,.056,burnt ? 0x351f17 : 0x762619);
        part(side*.602,.815,-2.096,.3,.17,.064,burnt ? 0x302b23 : 0xb5ae93);
        part(side*.894,1.125,-.59,.19,.09,.12,0x282928);
        part(side*.893,.66,0,.019,.045,3.98,0x252421);
        for (const dz of [.03,.93]) part(side*.913,.9,dz,.024,.035,.17,trim);
      }
      part(0,.81,2.102,.49,.16,.05,0xb2a791);
      part(0,.81,-2.1,.86,.2,.058,0x141617);
      for (let i=0;i<4;i++) part(0,.74+i*.045,-2.135,.82,.014,.02,trim);
    });
    const wheels = new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,24),k.mat(0xffffff),16);
    const pose = new THREE.Object3D();
    pose.rotation.z = Math.PI/2;
    let i = 0;
    for (const s of [-1,1]) for (const dz of [-1.3,1.3]) {
      for (const [r,offset,t] of [[.435,.846,0x0d1011],[.37,.89,0x1b1b1a],[.213,.918,trim],[.126,.932,0x292724]]) {
        pose.position.set(x+s*offset,r>.4 ? .435 : .365,z+dz);
        pose.scale.set(r,.15,r);
        pose.updateMatrix();
        wheels.setMatrixAt(i,pose.matrix);
        wheels.setColorAt(i++,new THREE.Color(t));
      }
    }
    wheels.castShadow = wheels.receiveShadow = true;
    scene.add(wheels);
    // Everything above is drawn square to the plan. Swing it about the centre.
    const swing = new THREE.Matrix4().makeTranslation(x,0,z).multiply(new THREE.Matrix4().makeRotationY(yaw))
      .multiply(new THREE.Matrix4().makeTranslation(-x,0,-z)), at = new THREE.Matrix4();
    for (const m of scene.children.slice(built)) {
      if (!m.isInstancedMesh) { m.position.applyMatrix4(swing); m.rotation.y = yaw; continue; }
      for (let j=0;j<m.count;j++) { m.getMatrixAt(j,at); m.setMatrixAt(j,at.premultiply(swing)); }
    }
  }
  // Abandoned at angles across the yard, one nosed along the annex, and four
  // left about the car park.
  sedan(316,340,0x7d4c3b,1.86); sedan(361,347,0x7c8a73,1.12); sedan(404,337,0x66735f,.34);
  sedan(452.6,335.5,0xb4b9a4,1.15); sedan(487.2,364,0xb89d52,0);
  sedan(574.4,198,0xaeb8a6,.96); sedan(571.5,218.5,0x8d9ea6,1.5); sedan(602,222,0x744638,1.62);
  sedan(577,250.5,0x524944,2.03,true);
  plates.finish();
  const drumStart = scene.children.length;
  const drums = (u, v, y = 0) => raised(y, () => { for (const a of [-.42, .42]) for (const b of [-.42, .42]) k.barrel(p.x(u) + a, p.z(v) + b, a * b > 0 ? 0x4e6572 : 0x8a4a35); });
  drums(304, 168); drums(289, 335); drums(312, 251, DOCK); drums(330, 251, DOCK); drums(354, 268, DOCK); drums(371.5, 247, DOCK); drums(300, 262); drums(536, 335); drums(484, 420);

  // Keep the shared drum batch. Reproject its lathe by height to avoid
  // stretching a narrow strip of paint across each broad steel panel.
  const drumSkin = surface(512,602,(ctx,random) => {
    ctx.fillStyle = '#deddd8';
    ctx.fillRect(0,0,512,512);
    ctx.save();
    ctx.translate(0,220);
    ctx.scale(1,-1.65);
    for (const x of [28,284]) {
      ctx.fillStyle = '#49453b';
      ctx.fillRect(x,0,138,25);
      ctx.fillStyle = '#fcf8db';
      ctx.font = 'bold 20px monospace';
      ctx.fillText('М-10Г2К',x+8,19);
      ctx.fillStyle = '#332f27';
      ctx.font = 'bold 12px monospace';
      ctx.fillText('200 Л   04-91',x,40);
    }
    ctx.restore();
    for (const y of [16,121,144,269,285,395,411]) {
      for (let i=0;i<62;i++) {
        const x = random()*512;
        for (let j=0;j<21;j++) {
          ctx.fillStyle = j%3 ? '#743d21ab' : '#342a24b0';
          ctx.fillRect(x+random()*19,y+random()*14-7,random()*5,random()*3);
        }
        ctx.fillStyle = '#592b1759';
        ctx.fillRect(x,y,random()*3,-(random()**2)*67);
      }
    }
    for (let j=0;j<12000;j++) {
      ctx.fillStyle = j%2 ? '#2c271e55' : '#fffde659';
      ctx.fillRect(random()*512,random()*512,random()*3,1);
    }
  });
  const drumBodies = scene.children.slice(drumStart).filter(mesh => mesh.userData.drum!==undefined);
  const bungs = new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,8),
    k.mat(0xffffff),drumBodies.length*4);
  const turns = sequence(182);
  drumBodies.forEach((mesh,i) => {
    mesh.material.map = drumSkin;
    const {position,uv} = mesh.geometry.attributes;
    for (let j=0;j<uv.count;j++) {
      const r = Math.hypot(position.getX(j),position.getZ(j));
      uv.setY(j,position.getY(j)>1.07 && r<.37 ? 1-r*.5 : position.getY(j)*.73);
    }
    const angle = turns()*Math.PI*2;
    mesh.rotation.y = angle;
    for (let j=0;j<4;j++) {
      const offset = j<2 ? .245 : -.23, radius = (j<2 ? .061 : .042)*(j%2 ? .67 : 1);
      bungs.setMatrixAt(i*4+j,new THREE.Matrix4().makeScale(radius,.021,radius)
        .setPosition(mesh.position.x+offset*Math.cos(angle),mesh.position.y+1.085+(j%2)*.014,mesh.position.z-offset*Math.sin(angle)));
      bungs.setColorAt(i*4+j,new THREE.Color(j%2 ? 0x746656 : 0x322e2a));
    }
  });
  scene.add(bungs);

  // Broken paint at the parking stops and container aprons.
  const stripe = prints(surface(256,722,(ctx,random) => {
    ctx.fillStyle = '#b8a675';
    ctx.fillRect(0,0,256,256);
    for (let i=0;i<1800;i++)
      ctx.clearRect(random()*256,random()*256,random()*29,random()*3);
  }),.5);
  for (let i=0;i<5;i++) {
    const x = 26.8+i*3.2;
    stripe.place(x,.009,-9,0,.115,5.8,true);
    stripe.place(x,.009,20,0,.115,5.8,true);
  }
  for (const z of [-11.9,22.9]) stripe.place(33.2,.009,z,Math.PI/2,.12,12.8,true);
  stripe.finish();

  const seep = prints(surface(256,47,(ctx,random) => {
    for (let j=0;j<230;j++) {
      const r = random()*random()*83, a = random()*2*Math.PI;
      ctx.fillStyle = j%3 ? '#302e28' : '#252827';
      ctx.beginPath();
      ctx.arc(128+Math.cos(a)*r,128+Math.sin(a)*r,.6+random()**3*14,0,2*Math.PI);
      ctx.fill();
    }
  }),.45);
  for (const [u,v] of [[592,196],[566,330],[585,255],[405,338],[291,298],[273,250]])
    seep.place(p.x(u),v===338 || u===291 ? .034 : .012,p.z(v)-1.8,u,4,3,true);
  seep.finish();

  // Unmown yards. One neutral soil print tiles across the plot while vertex
  // tints turn it from wheel-worn clay to moss, and the same field decides
  // where the long grass stands.
  const soil = surface(1024,728,(ctx,random) => {
    ctx.fillStyle = '#b9b5aa';
    ctx.fillRect(0,0,1024,1024);
    const wrap = (x,y,r,draw) => { for (const a of [-1024,0,1024]) for (const b of [-1024,0,1024])
      if (x+a>-r && x+a<1024+r && y+b>-r && y+b<1024+r) draw(x+a,y+b); };
    for (let i=0;i<420;i++) {
      const r = 14+random()*70, dark = random()<.5;
      wrap(random()*1024,random()*1024,r,(x,y) => {
        const g = ctx.createRadialGradient(x,y,0,x,y,r);
        g.addColorStop(0,dark ? '#4b46392c' : '#efeadb2c'); g.addColorStop(1,dark ? '#4b463900' : '#efeadb00');
        ctx.fillStyle = g; ctx.fillRect(x-r,y-r,2*r,2*r);
      });
    }
    for (let i=0;i<52000;i++) {
      const a = random()*7, l = 2+random()*8, x = random()*1024, y = random()*1024;
      ctx.strokeStyle = ['#46423566','#f7f3e459','#6f6a5866','#2f2c2470'][i%4];
      ctx.lineWidth = .7+random()*1.1;
      ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+Math.cos(a)*l,y+Math.sin(a)*l); ctx.stroke();
    }
    for (let i=0;i<1500;i++) {
      const x = random()*1024, y = random()*1024, r = 1+random()**3*7;
      ctx.fillStyle = '#35322a8c'; ctx.beginPath(); ctx.ellipse(x+r*.3,y+r*.35,r,r*.8,0,0,7); ctx.fill();
      ctx.fillStyle = ['#d8d2c2','#a59f90','#8f897a'][i%3]; ctx.beginPath(); ctx.ellipse(x,y,r,r*.75,0,0,7); ctx.fill();
    }
  });
  const lattice = Array.from({length:4096},sequence(77));
  const fade = t => t*t*(3-2*t);
  function patchy(x,z) {
    const i = Math.floor(x), j = Math.floor(z), s = fade(x-i), t = fade(z-j);
    const at = (a,b) => lattice[((a&63)*64+(b&63))];
    return mix(mix(at(i,j),at(i+1,j),s),mix(at(i,j+1),at(i+1,j+1),s),t);
  }
  const near = (x,z,x1,z1,x2,z2) => {
    const dx = x2-x1, dz = z2-z1, t = Math.max(0,Math.min(1,((x-x1)*dx+(z-z1)*dz)/(dx*dx+dz*dz)));
    return Math.hypot(x-x1-t*dx,z-z1-t*dz);
  };
  // Haul roads and desire lines, in plan points with a half width in metres.
  const routes = [[[270,205],[292,240],2],[[292,240],[270,325],2.4],[[270,325],[330,350],2.6],[[330,350],[440,341],3],
    [[440,341],[485,352],2.6],[[448,345],[448,452],2.5],[[330,350],[308,430],2.2],[[308,430],[370,448],1.8],[[370,448],[480,440],1.8],
    [[357,318],[357,345],2.6],[[462,312],[460,340],4.6],[[399,350],[399,446],.8],[[418,350],[418,446],.8],[[549,325],[485,338],2.6],[[549,325],[545,340],1.8]]
    .map(([a,b,w]) => [p.x(a[0]),p.z(a[1]),p.x(b[0]),p.z(b[1]),w]);
  // 1 on bare earth, 0 in deep grass.
  function worn(x,z) {
    let bare = 0;
    for (const [x1,z1,x2,z2,w] of routes) bare = Math.max(bare,1.12-near(x,z,x1,z1,x2,z2)/w*.62);
    return Math.max(0,Math.min(1,bare+(patchy(x*.45,z*.45)-.5)*1.1+(patchy(x*1.7+9,z*1.7)-.5)*.5));
  }
  function meadow(x1,z1,x2,z2,y,tone = worn) {
    const step = .62, nx = Math.ceil((x2-x1)/step), nz = Math.ceil((z2-z1)/step);
    const xyz = [], uv = [], rgb = [], index = [];
    for (let j=0;j<=nz;j++) for (let i=0;i<=nx;i++) {
      const x = mix(x1,x2,i/nx), z = mix(z1,z2,j/nz), w = tone(x,z), v = .82+.36*patchy(x*.21+4,z*.21);
      xyz.push(x,y,z); uv.push(x/3.4,z/3.4);
      rgb.push(mix(.35,.55,w)*v,mix(.385,.53,w)*v,mix(.225,.44,w)*v);
      if (i<nx && j<nz) { const a = j*(nx+1)+i; index.push(a,a+nx+1,a+1,a+1,a+nx+1,a+nx+2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    g.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
    g.setIndex(index); g.computeVertexNormals();
    // Slab dimensions let the cover footprints darken this floor as well.
    if (y<.1) g.parameters = { width:x2-x1, height:.01, depth:z2-z1 };
    const mesh = new THREE.Mesh(g,new THREE.MeshLambertMaterial({map:soil,vertexColors:true}));
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }
  meadow(p.x(246),p.z(124.5),p.x(309),p.z(207),.011);
  meadow(p.x(246),p.z(207),p.x(376),p.z(311),.011);
  meadow(p.x(246),p.z(311),p.x(549.5),D,.011);

  // The courtyard has gone back to earth around its one dead tree.
  const yard = (x,z) => .75-.55*Math.min(1,near(x,z,p.x(468),p.z(200),p.x(476),p.z(250))/3.4)+(patchy(x*.7,z*.7)-.5)*1.2;
  meadow(p.x(456),p.z(193)+.08,p.x(491.5)-.08,p.z(258)-.08,.03,yard);

  // Grass blades, dense where the soil is unworn and clipped by buildings.
  const weeds = sequence(728), blades = [], bladeTint = [];
  function tuft(x,z,base,tall,count,spread) {
    const dry = weeds();
    for (let i=0;i<count;i++) {
      const a = weeds()*Math.PI*2, dx = Math.cos(a), dz = Math.sin(a), r = weeds()*spread;
      const xx = x+r*dx, zz = z+r*dz, h = tall*(.45+weeds()*.65), w = .008+weeds()*.013, lean = .2+weeds()*.45;
      blades.push(xx-w*dz,base,zz+w*dx, xx+w*dz,base,zz-w*dx, xx+dx*h*lean,base+h,zz+dz*h*lean);
      const t = .75+weeds()*.5, tip = mix(1,1.45,dry);
      bladeTint.push(.12,.14,.06,.12,.14,.06,mix(.33,.55,dry)*t*tip,mix(.38,.51,dry)*t*tip,mix(.2,.32,dry)*t*tip);
    }
  }
  const hull = new THREE.Box3();
  function sow(x1,z1,x2,z2,base,n,tone = worn,scale = 1) {
    const local = colliders.filter(c => c.max.y>base+.25 && c.min.y<base+.5 && c.max.x>x1 && c.min.x<x2 && c.max.z>z1 && c.min.z<z2);
    for (let i=0;i<n;i++) {
      const x = mix(x1,x2,weeds()), z = mix(z1,z2,weeds()), w = tone(x,z);
      if (w>.5+weeds()*.4) continue;
      hull.min.set(x-.12,base+.1,z-.12); hull.max.set(x+.12,base+.6,z+.12);
      if (local.some(c => c.intersectsBox(hull))) continue;
      tuft(x,z,base,(.1+(1-w)*(.1+weeds()*.3))*scale,10+Math.floor(weeds()*12),.24);
    }
  }

  // Birches, half bare. Limbs fork from the stem, and leaf sprays hang off
  // the outer forks only, so the crowns stay thin enough to see sky through.
  const spray = surface(256,911,(ctx,random) => {
    ctx.clearRect(0,0,256,256);
    ctx.strokeStyle = '#4a4031';
    for (let i=0;i<9;i++) {
      const a = random()*7;
      ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(128,128); ctx.lineTo(128+Math.cos(a)*105,128+Math.sin(a)*105); ctx.stroke();
    }
    for (let i=0;i<150;i++) {
      const a = random()*7, r = 18+random()**.6*102, s = 6+random()*6, v = random();
      ctx.save(); ctx.translate(128+Math.cos(a)*r,128+Math.sin(a)*r); ctx.rotate(random()*7);
      ctx.fillStyle = v<.4 ? '#fffbe0' : v<.75 ? '#d5cfa8' : '#a29a74';
      ctx.beginPath(); ctx.moveTo(0,-s); ctx.quadraticCurveTo(s*.8,0,0,s); ctx.quadraticCurveTo(-s*.8,0,0,-s); ctx.fill();
      ctx.restore();
    }
  });
  const limbs = [], sprays = [], grow = sequence(3391), Y = new THREE.Vector3(0,1,0);
  function birch(x,z,height,leaves,y = 0) {
    const autumn = grow();
    const tint = new THREE.Color().setHSL(.115+autumn*.075,.34+grow()*.18,.4+grow()*.1);
    const fork = (from,dir,len,r,depth) => {
      const to = from.clone().addScaledVector(dir,len);
      limbs.push([from,to,r,depth]);
      if (depth<3) {
        const n = depth ? 3 : 2+Math.floor(height*.7);
        for (let i=0;i<n;i++) {
          const t = depth ? .45+.55*(i+1)/n : .3+.68*(i+grow()*.6)/n, a = i*2.4+grow()*1.2;
          const out = new THREE.Vector3(Math.cos(a),.75+grow()*.7,Math.sin(a)).normalize();
          fork(from.clone().lerp(to,t),out.lerp(dir,.25).normalize(),(depth ? len*(.45+grow()*.25) : height*(.3-.17*t+grow()*.06)),r*(depth ? .5 : .55*(1.15-t)),depth+1);
        }
      }
      if (depth>1 && grow()<.72) for (let i=0;i<leaves;i++)
        sprays.push([to.clone().add(new THREE.Vector3(grow()-.5,grow()-.6,grow()-.5).multiplyScalar(height*.15)),height*(.065+grow()*.045),grow()*7,grow()*7,tint,.75+grow()*.45]);
    };
    fork(new THREE.Vector3(x,y-.05,z),new THREE.Vector3(grow()*.12-.06,1,grow()*.12-.06).normalize(),height*.8,.022*height,0);
  }
  function plant() {
    const bark = surface(256,55,(ctx,random) => {
      ctx.fillStyle = '#c9c4b6'; ctx.fillRect(0,0,256,256);
      for (let i=0;i<240;i++) { ctx.fillStyle = i%4 ? '#4b453a8a' : '#2a261fd0'; ctx.fillRect(random()*256,random()*256,6+random()*40,1+random()*4); }
    });
    const wood = new THREE.InstancedMesh(new THREE.CylinderGeometry(.6,1,1,7),new THREE.MeshLambertMaterial({map:bark}),limbs.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    limbs.forEach(([a,b,r,depth],i) => {
      const d = b.clone().sub(a), len = d.length();
      wood.setMatrixAt(i,m.compose(a.clone().lerp(b,.5),q.setFromUnitVectors(Y,d.normalize()),new THREE.Vector3(r,len,r)));
      wood.setColorAt(i,new THREE.Color(depth ? 0x6d6353 : 0xb5afa0));
    });
    wood.castShadow = true; wood.frustumCulled = false;
    scene.add(wood);
    if (!sprays.length) return;
    const crown = new THREE.InstancedMesh(new THREE.PlaneGeometry(2,2),
      new THREE.MeshLambertMaterial({map:spray,alphaTest:.4,side:THREE.DoubleSide,emissive:0x15140c}),sprays.length);
    crown.customDepthMaterial = new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,map:spray,alphaTest:.4,side:THREE.DoubleSide});
    const pose = new THREE.Object3D();
    sprays.forEach(([at,s,a,b,tint,shade],i) => {
      pose.position.copy(at); pose.rotation.set(a,b,0); pose.scale.setScalar(s); pose.updateMatrix();
      crown.setMatrixAt(i,pose.matrix); crown.setColorAt(i,tint.clone().multiplyScalar(shade));
    });
    crown.castShadow = true; crown.frustumCulled = false;
    scene.add(crown);
  }
  // Along the street, behind the walls, and one bare trunk in the courtyard.
  for (const [u,v,h] of [[236,138,9],[229,186,11],[238,236,8.5],[231,292,10.5],[236,338,9],[229,398,11],[330,470,9],[388,476,10.5],[452,469,8.5],
    [517,408,9.5],[545,428,11],[583,372,9],[665,166,10.5],[667,222,9],[664,272,11],[666,322,9.5],[665,372,10],[292,104,9.5],[262,86,11],[322,16,10],[352,20,8.5],[283,34,9],[588,132,10],[604,100,11]])
    birch(p.x(u),p.z(v),h,3);
  birch(p.x(476),p.z(229),6.4,0,.03);
  k.blocker(p.x(476),1.5,p.z(229),.34,3,.34);

  // ---- raised beds: one along the office face, one island in the car park
  const BED = .78;
  function bed(u1,v1,u2,v2) {
    const x1 = p.x(u1), x2 = p.x(u2), z1 = p.z(v1), z2 = p.z(v2), t = .24;
    k.box((x1+x2)/2,BED/2,(z1+z2)/2,x2-x1,BED,z2-z1,SLAB);
    for (const x of [x1+t/2,x2-t/2]) k.box(x,BED+.05,(z1+z2)/2,t,.1,z2-z1,SLAB);
    for (const z of [z1+t/2,z2-t/2]) k.box((x1+x2)/2,BED+.05,z,x2-x1-2*t,.1,t,SLAB);
    meadow(x1+t,z1+t,x2-t,z2-t,BED+.012,() => .12);
    beds.push([x1+t,z1+t,x2-t,z2-t]);
  }
  const beds = [];
  bed(550.3,230,560.5,311); bed(560.5,266,570,311); bed(599.5,266,612.8,311);
  for (const [u,v,h] of [[565.5,279,6.2],[606,276,7.4],[606,299,6.4]]) {
    birch(p.x(u),p.z(v),h,3,BED);
    k.blocker(p.x(u),BED+1.4,p.z(v),.3,2.8,.3);
  }
  freightCrate(607,240,1.3); freightCrate(604,322,1.2);

  // ---- container yard and the tank pen
  const weights = prints(surface(256,293,(ctx,random) => {
    ctx.fillStyle = '#c29c50';
    ctx.fillRect(0,0,256,256);
    ctx.strokeStyle = ctx.fillStyle = '#242420';
    ctx.lineWidth = 4;
    ctx.strokeRect(9,10,238,236);
    ctx.font = 'bold 34px monospace';
    ctx.fillText('22G1',23,52);
    ctx.font = 'bold 24px monospace';
    for (const [i,line] of ['MAX   30480 KG','TARE   2240 KG','NET   28240 KG','VOL    33.2 M³'].entries()) {
      ctx.fillRect(12,66+i*43,233,3);
      ctx.fillText(line,23,97+i*43);
    }
    for (let i=0;i<370;i++) ctx.clearRect(random()*256,random()*256,random()*11,random()*6);
  }),.4);
  function cargoBox(u,v,i) {
    const x = p.x(u), z = p.z(v), hollow = i===3 || i===4;
    p.container(x,z,0,paint[i],{hollow});
    k.trim(scene,add => {
      for (const end of [-1,1]) {
        const face = z+end*3.03;
        if (!hollow) weights.place(x+.6,1.872,face+end*.037,end>0?0:Math.PI,.4,.32);
        for (const s of [-1,1]) {
          for (const y of [.12,2.48]) {
            add(x+s*1.19,y,face,.184,.16,.16,0x3a3a34);
            add(x+s*1.19,y,face+end*.082,.093,.066,.012,0x151718);
          }
          if (hollow) continue;
          for (const y of [.37,1.26,2.23]) {
            add(x+s*1.104,y,face+end*.045,.215,.104,.05,0x5d5c51);
            add(x+s*1.162,y,face+end*.079,.065,.18,.065,0x393831);
          }
          for (const dx of [.27,.92]) {
            const bar = x+s*dx;
            for (const y of [.22,.61,1.48,2.36]) {
              add(bar,y,face+end*.06,.105,.076,.05,0x474843);
              add(bar,y,face+end*.087,.061,.044,.015,0x938675);
            }
            add(bar,.832,face+end*.096,.079,.133,.044,0x33352e);
            add(bar+s*.108,.832,face+end*.104,.042,.08,.027,0x877a65);
          }
          for (let j=0;j<4;j++) {
            const y = .36+j*.55;
            if (s>0 && j===3) continue;
            add(x+s*.598,y,face+end*.011,.51,.042,.029,0x393b37);
          }
        }
      }
    });
  }

  const paint = [0x7b4233, 0x9a8a68, 0x5b6a58, 0x8a7a55, 0x743c2e, 0x67716a, 0x9a8a68, 0x56645c];
  [[389.5, 377], [407.5, 376], [427.7, 374.5], [466.5, 377], [390.5, 417], [408.5, 417], [429, 415], [467, 414.5]]
    .forEach(([u,v],i) => cargoBox(u,v,i));
  weights.finish();
  for (const [a, b, c, d, gaps] of [[322, 379, 363, 379], [363, 379, 363, 422, [[400, 1.7, 0, 1]]], [322, 422, 363, 422], [322, 379, 322, 422]])
    p.wall(a, b, c, d, 1, CONC, { gaps, t: .3 });
  // End-cap hardware stays within the concrete tank pen. Instance the
  // round fittings together, including the oxidized bolts and valve hubs.
  const fittings = [], wheels = [];
  const corrosion = prints(surface(512,378,(ctx,random) => {
    ctx.beginPath();
    ctx.arc(256,256,253,0,Math.PI*2);
    ctx.clip();
    for (let i=0;i<160;i++) {
      const x = random()*512, y = 256+(i%3 ? 1 : -1)*Math.sqrt(x*(512-x));
      for (let n=0;n<40;n++) {
        ctx.fillStyle = n%3 ? '#513724ab' : '#735033cc';
        ctx.fillRect(x+random()*17-8,y+random()*72-47,random()*5,random()*5);
      }
      ctx.fillRect(x,y,random()*4,random()*122);
    }
  }),.45);
  const fuel = prints(surface(256,342,(ctx,random) => {
    ctx.fillStyle = '#8c3221';
    ctx.fillRect(0,0,256,256);
    ctx.strokeStyle = ctx.fillStyle = '#e0d9bc';
    ctx.lineWidth = 5;
    ctx.strokeRect(8,10,240,236);
    ctx.font = 'bold 48px sans-serif';
    ctx.fillText('ДИЗЕЛЬ',23,81,210);
    ctx.fillRect(20,102,216,4);
    ctx.font = 'bold 100px monospace';
    ctx.fillText('1202',19,210,218);
    for (let i=0;i<1350;i++) ctx.clearRect(random()*256,random()*256,random()*7,random()*4);
  }),.5);
  for (const u of [334,351]) {
    const x = p.x(u), z = p.z(400.5);
    p.tank(x,z,6.6,1.15,u===334 ? 0x9b9a8c : 0x858f8b);
    for (const side of [-1,1]) {
      const cap = z+side*3.3;
      const flange = (dx,y,d,r,len,color) => fittings.push([x+dx,y,cap+side*d,r,len,color]);
      flange(0,1.5,0,1.16,.045,0x544e42);
      flange(0,1.5,.027,1.115,.026,0x878577);
      corrosion.place(x,1.5,cap+side*.043,side>0?0:Math.PI,2.22,2.22);
      const off = side*(u===334 ? -.39 : .39);
      flange(off,1.51,.061,.424,.057,0x393c38);
      flange(off,1.51,.092,.316,.036,0x686b62);
      flange(off,1.51,.144,.115,.11,0x3d423e);
      flange(off,1.51,.207,.061,.09,0x732f1f);
      for (let n=0;n<12;n++) {
        const a = n*Math.PI/6;
        flange(off+.366*Math.sin(a),1.51+.366*Math.cos(a),.094,.024,.036,0x958673);
      }
      wheels.push([x+off,1.51,cap+side*.232]);
      fuel.place(x-off,1.71,cap+side*.046,side>0?0:Math.PI,.49,.37);
    }
  }
  fuel.finish();
  corrosion.finish();
  k.trim(scene,add => {
    for (const [x,y,z] of wheels) {
      add(x,y,z,.42,.026,.025,0x8f3724);
      add(x,y,z,.026,.42,.025,0x8f3724);
    }
  });
  const caps = new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,32).rotateX(Math.PI/2),
    k.mat(0xffffff),fittings.length);
  fittings.forEach(([x,y,z,r,d,tint],i) => {
    caps.setMatrixAt(i,new THREE.Matrix4().makeScale(r,r,d).setPosition(x,y,z));
    caps.setColorAt(i,new THREE.Color(tint));
  });
  const valves = new THREE.InstancedMesh(new THREE.TorusGeometry(.21,.024,7,24),k.mat(0x903922),wheels.length);
  wheels.forEach(([x,y,z],i) => valves.setMatrixAt(i,new THREE.Matrix4().makeTranslation(x,y,z)));
  caps.receiveShadow = valves.receiveShadow = true;
  scene.add(caps,valves);
  k.sandbags(p.x(336), .5, p.z(330), 2.2, 1, .8, 0x8f8060);
  for (const [u, v, s] of [[300, 440, 1.3], [306, 436, 1], [445, 440, 1.2], [372, 444, 1.1]]) freightCrate(u,v,s);
  shippingLabel.finish();

  // Loading entrance. Keep the shutter rolled above the opening and
  // both guides on the masonry side of the jambs.
  const faceZ = p.z(311)+.15, left = p.x(434), right = p.x(491.5);
  k.trim(scene,add => {
    const center = (left+right)/2, width = right-left;
    add(center,3.48,faceZ+.04,width+.42,.4,.45,0x343e40);
    for (let i=0;i<5;i++)
      add(center,3.31+i*.077,faceZ+.28,width+.33,.056,.07,0x636863);
    for (const x of [left-.13,right+.13]) {
      add(x,1.66,faceZ+.07,.23,3.32,.16,0x3e4241);
      add(x,1.66,faceZ+.16,.12,3.32,.035,0x766851);
      for (let j=0;j<5;j++)
        add(x,.22+j*.31,faceZ+.18,.216,.14,.04,0xc0933f);
    }
    for (const u of [422,502,536]) {
      add(p.x(u),1.72,faceZ+.103,.15,3.44,.15,0x544c41);
      for (const y of [.28,1.86,3.1])
        add(p.x(u),y,faceZ+.1,.23,.08,.22,0x373e40);
    }
    for (const v of [92,119,155,197]) {
      const x = p.x(309)-.26, z = p.z(v);
      add(x,1.72,z,.15,3.44,.15,0x5c5951);
      for (const y of [.3,1.85,3.06]) add(x,y,z,.24,.08,.25,0x373e40);
    }
    add(p.x(309)-.24,3.32,p.z(132),.22,.17,32.25,0x393f3f);
    for (const v of [106,137,168]) {
      const x = p.x(309)-.21, z = p.z(v);
      add(x,.935,z,.28,.06,2.61,0x525858);
      add(x,2.54,z,.24,.09,2.66,0x414743);
    }
  });
  const loading = prints(surface(512,387,(ctx,random) => {
    ctx.fillStyle = '#3b4240';
    ctx.fillRect(0,0,512,512);
    ctx.fillStyle = '#813c2b';
    ctx.fillRect(4,14,504,484);
    ctx.strokeStyle = ctx.fillStyle = '#d7c9a6';
    ctx.lineWidth = 5;
    ctx.strokeRect(12,35,488,442);
    ctx.translate(256,259);
    ctx.scale(1,3.7);
    ctx.textAlign = 'center';
    ctx.font = 'bold 81px sans-serif';
    ctx.fillText('ПОГРУЗКА',0,29,449);
    ctx.resetTransform();
    for (let j=0;j<3500;j++) {
      ctx.fillStyle = j%2 ? '#40362c77' : '#b89b7244';
      ctx.fillRect(random()*512,random()*512,random()*5,random()*16);
    }
  }));
  loading.place(p.x(410),2.33,faceZ+.018,0,3.55,.87);
  loading.finish();

  // A single non-repeating grime layer follows the freight apron. Draw
  // in metres so tyre widths and the turning radius stay consistent.
  const apronWidth = p.x(492)-p.x(290), apronDepth = p.z(456)-p.z(330);
  const traffic = surface(1024,331,(ctx,random) => {
    ctx.scale(1024/apronWidth,1024/apronDepth);
    ctx.translate(-p.x(290),-p.z(330));
    function tracks(x,z,angle,length,radius) {
      ctx.save();
      ctx.translate(x,z);
      ctx.rotate(angle);
      for (let i=0;i<length;i+=.095) {
        for (const s of [-1,1]) {
          ctx.fillStyle = 'rgba(34,31,27,'+(.11+random()*.23)+')';
          ctx.fillRect(s*.85-.125,0,.25,.108);
          for (let j=0;j<3;j++) ctx.fillRect(s*.85-.1+j*.074,0,.043,.065);
        }
        ctx.translate(0,.095);
        ctx.rotate(.095/radius);
      }
      ctx.restore();
    }
    tracks(7.94,19.55,.06,12,440);
    tracks(-8.7,47,Math.PI+.01,13,280);
    tracks(3.95,23,.01,17,230);
    tracks(-24,47,Math.PI,19,-120);
    tracks(-23,32,Math.PI,14,6.3);
    tracks(-22.5,33,Math.PI,14,6.5);
    tracks(-19,24,-Math.PI/2,22,130);
    tracks(-13,25,-Math.PI/2,15,-8);
    for (const [x,z] of [[-8.5,32.7],[-8.5,42],[7.9,26.5],[7.9,32.5],[-23,34],[-14,33],[-4,42],[0,26]]) {
      for (let n=0;n<38;n++) {
        const a = x+random()*3.4-1.7, b = z+random()*2-1, r = .06+random()*.78;
        const spill = ctx.createRadialGradient(a,b,0,a,b,r);
        spill.addColorStop(0,'#231e1970');
        spill.addColorStop(1,'#28221c00');
        ctx.fillStyle = spill;
        ctx.fillRect(a-r,b-r,2*r,2*r);
      }
    }
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#0004';
    for (let i=0;i<34000;i++) ctx.fillRect(random()*44-30,random()*28+19,.05,.04);
  });
  const tyreWear = new THREE.Mesh(new THREE.PlaneGeometry(apronWidth,apronDepth).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({map:traffic,transparent:true,depthWrite:false}));
  traffic.flipY = true;
  tyreWear.position.set(p.x(391),.022,p.z(393));
  scene.add(tyreWear);

  // Ivy, turning with the birches, up the sheltered brick and block faces.
  {
    const ivy = prints(surface(1024,718,(ctx,random) => {
      ctx.clearRect(0,0,1024,1024);
      ctx.translate(0,1024); ctx.scale(1,-1);
      const tones = ['#39401f','#4b5226','#5d5f2b','#6d5a29','#75402a','#2e361c'];
      const leaf = (x,y,s) => {
        ctx.save(); ctx.translate(x,y); ctx.rotate(random()*7); ctx.fillStyle = tones[Math.floor(random()**1.5*6)];
        ctx.beginPath(); ctx.moveTo(0,-s); ctx.lineTo(s*.35,-s*.3); ctx.lineTo(s,-s*.25); ctx.lineTo(s*.5,s*.3); ctx.lineTo(0,s*.9); ctx.lineTo(-s*.5,s*.3); ctx.lineTo(-s,-s*.25); ctx.lineTo(-s*.35,-s*.3); ctx.fill(); ctx.restore();
      };
      for (let i=0;i<46;i++) {
        const root = 512+(random()-.5)*700;
        let x = root, y = 0, a = Math.PI/2+(random()-.5)*.7;
        const reach = 260+random()*760*(1-Math.abs(root-512)/520);
        while (y<reach && y>=0) {
          const nx = x+Math.cos(a)*11, ny = y+Math.sin(a)*11;
          ctx.strokeStyle = '#3a3122'; ctx.lineWidth = 3.2-2*y/1024; ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(nx,ny); ctx.stroke();
          const thick = 1-y/reach;
          for (let n=0;n<3;n++) if (random()<.35+thick*.6) leaf(x+(random()-.5)*(30+66*thick),y+(random()-.5)*34,6+random()*10);
          x = nx; y = ny; a += (random()-.5)*.6; a += (Math.PI/2-a)*.12;
          if (x<30 || x>994) break;
        }
      }
    }),.45);
    // face centre u,v, yaw, width, height
    for (const [u,v,yaw,w,h,off] of [
      [291.5,350,Math.PI/2,4.2,5.2,.03],[281,392,Math.PI/2,5.4,5.6,.03],[266,340,Math.PI,5,4.8,.03],[289,461,Math.PI/2,5,5,.03],
      [493,366,-Math.PI/2,6,5.4,.03],[522,393,0,6,5.2,.03],[549.5,372,Math.PI/2,5,4.6,.03],
      [476,193,0,3.6,3,.18],[456,226,Math.PI/2,5.2,3.2,.18],[309,190,-Math.PI/2,5,3.2,.27],[309,76,-Math.PI/2,5,3.2,.27],[404,311,0,4.6,3.2,.27],[540,311,0,4.2,3.5,.27],[549.5,303.5,Math.PI/2,3.1,3.5,.27]]) ivy.place(p.x(u)+Math.sin(yaw)*off,h/2,p.z(v)+Math.cos(yaw)*off,yaw,w,h);
    ivy.finish();
  }

  // ---- perimeter: precast diamond panels round the yards, mesh along the street
  function perimeter() {
    // One 3 m panel. Each raised pyramid takes the light on its upper left.
    const panel = surface(512,877,(ctx,random) => {
      ctx.fillStyle = '#a9a799'; ctx.fillRect(0,0,512,512);
      const w = 512/4, h = 470/4;
      ctx.save(); ctx.beginPath(); ctx.rect(14,22,484,474); ctx.clip();
      for (let i=-1;i<5;i++) for (let j=-1;j<9;j++) {
        const x = (i+(j&1 ? .5 : 0)+.5)*w, y = 22+j*h/2;
        for (const [a,b,c] of [[-1,1,'#bebcad'],[1,1,'#9b998b'],[1,-1,'#737166'],[-1,-1,'#8d8b7e']]) {
          ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+a*(w/2-3),y); ctx.lineTo(x,y+b*(h/2-3)); ctx.fill();
        }
      }
      ctx.restore();
      for (let i=0;i<90;i++) {
        const x = random()*512, l = 40+random()**2*400, g = ctx.createLinearGradient(0,512,0,512-l);
        g.addColorStop(0,'#2b2a2160'); g.addColorStop(1,'#2b2a2100');
        ctx.fillStyle = g; ctx.fillRect(x,512-l,2+random()*13,l);
      }
      const damp = ctx.createLinearGradient(0,0,0,150); damp.addColorStop(0,'#272a1cc8'); damp.addColorStop(1,'#33362600');
      ctx.fillStyle = damp; ctx.fillRect(0,0,512,150);
      for (let i=0;i<15000;i++) { ctx.fillStyle = i%2 ? '#1f1e1a28' : '#dedbca26'; ctx.fillRect(random()*512,random()*512,1+random()*2,1+random()*2); }
      for (let i=0;i<9;i++) {
        const x = random()*512, y = random()*512;
        for (let j=0;j<40;j++) { ctx.fillStyle = j%3 ? '#6a675c' : '#8b4e2f'; ctx.fillRect(x+random()*24-12,y+random()*16-8,random()*8,random()*5); }
      }
    });
    if (panel !== surfaceGrain) panel.flipY = true;
    const cast = prints(panel), concrete = 0x8f8d80;
    k.trim(scene,add => {
      // The works' back lots are out of bounds but show from the north windows.
      const back = [[246,28,376,28,1],[246,28,246,124.5,1],[614,22,614,149,-1]];
      for (const [u1,v1,u2,v2,side] of [...yards,...back]) {
        const alongX = v1===v2, from = alongX ? p.x(Math.min(u1,u2)) : p.z(Math.min(v1,v2)), to = alongX ? p.x(Math.max(u1,u2)) : p.z(Math.max(v1,v2));
        const face = alongX ? p.z(v1) : p.x(u1), n = Math.max(1,Math.round((to-from)/3)), w = (to-from)/n;
        const put = (at,y,off,a,h,t,c) => alongX ? add(at,y,face+off,a,h,t,c) : add(face+off,y,at,t,h,a,c);
        for (let i=0;i<=n;i++) {
          const at = from+i*w;
          // No post where a run dies into a building.
          const house = alongX && [309,376,579,549].some(u => Math.abs(at-p.x(u))<.05);
          if (!house) { put(at,1.36,0,.2,2.72,.42,concrete); put(at,.17,0,.62,.34,.62,0x7c7a6e); }
          put(at,2.95,side*-.1,.05,.6,.05,0x3b3c36);
          if (i===n) break;
          for (const s of [-1,1]) {
            const yaw = alongX ? (s>0?0:Math.PI) : s*Math.PI/2, x = alongX ? at+w/2 : face+s*.156, z = alongX ? face+s*.156 : at+w/2;
            cast.place(x,1.31,z,yaw,w-.2,2.58);
          }
          for (const y of [2.85,3.03,3.2]) put(at+w/2,y,side*-.1,w,.014,.014,0x55483a);
        }
      }
    });
    cast.finish();

    // Diamond mesh. Its alpha averages away with distance instead of flickering.
    const mesh = surface(128,41,ctx => {
      ctx.strokeStyle = '#8d8f86'; ctx.lineWidth = 3.4;
      for (let i=-128;i<256;i+=32) for (const s of [-1,1]) { ctx.beginPath(); ctx.moveTo(i,s>0?0:128); ctx.lineTo(i+128,s>0?128:0); ctx.stroke(); }
    },1);
    const z1 = p.z(149), z2 = p.z(354), x = p.x(614), g = new THREE.PlaneGeometry(z2-z1,1.85).rotateY(Math.PI/2);
    const uv = g.attributes.uv; for (let i=0;i<uv.count;i++) uv.setXY(i,uv.getX(i)*(z2-z1)/.36,uv.getY(i)*1.85/.36);
    const net = new THREE.Mesh(g,new THREE.MeshLambertMaterial({map:mesh,transparent:true,depthWrite:false,side:THREE.DoubleSide}));
    net.position.set(x,1.74,(z1+z2)/2); scene.add(net);
    k.trim(scene,add => {
      const n = Math.round((z2-z1)/2.75), w = (z2-z1)/n;
      for (let i=0;i<=n;i++) { add(x,1.75,z1+i*w,.06,1.95,.06,0x5d625b); add(x-.09,2.84,z1+i*w,.035,.34,.035,0x5d625b); }
      for (const y of [.86,2.66]) add(x,y,(z1+z2)/2,.045,.045,z2-z1,0x676c64);
      for (const y of [2.78,2.94]) add(x-.09,y,(z1+z2)/2,.013,.013,z2-z1,0x5c4d3d);
      add(x,.82,(z1+z2)/2,.4,.09,z2-z1,concrete);
    });
  }

  // ---- the street outside, seen through the mesh
  {
    const road = k.box(44.2,-.012,0,7,.03,190,ASPHALT,nsf); road.receiveShadow = true;
    k.box(-45,-.012,20,5.5,.03,190,ASPHALT,nsf);
    k.trim(scene,add => {
      for (const x of [40.55,47.85]) add(x,.06,0,.3,.16,190,0x8f8d82);
      add(49.2,.05,0,2.4,.12,190,0x7d7b71);
      for (let i=-15;i<16;i++) add(44.2,.008,i*6,.12,.006,2.4,0xa6a392);
    });
    // Slab-sided delivery vans with a snub nose, laid up at the far kerb.
    function van(x,z,yaw,colour) {
      const g = new THREE.Group(); g.position.set(x,0,z); g.rotation.y = yaw; scene.add(g);
      const s = new THREE.Shape(), r = .42;
      s.moveTo(-2.15,.42); s.lineTo(2.1,.42); s.lineTo(2.15,1.15); s.lineTo(1.86,1.95); s.quadraticCurveTo(1.76,2.2,1.45,2.2);
      s.lineTo(-1.95,2.2); s.quadraticCurveTo(-2.15,2.2,-2.17,1.95); s.lineTo(-2.15,.42);
      const hull = new THREE.ExtrudeGeometry(s,{depth:1.6,bevelThickness:.16,bevelSize:.1,bevelSegments:3,curveSegments:6}); hull.translate(0,0,-.8); hull.rotateY(Math.PI/2);
      const body = new THREE.Mesh(hull,k.mat(colour)); body.castShadow = body.receiveShadow = true; g.add(body);
      k.trim(g,add => {
        for (const e of [-1,1]) {
          for (const [c,w] of [[-1.25,.75],[-.3,.75],[.6,.75],[1.38,.6]]) add(e*.97,1.68,-c,.012,.5,w,0x20272a);
          add(e*.975,1.12,-.1,.014,.05,4,0x4c5049); add(e*.978,1.3,-.95,.016,1.55,.02,0x34382f); add(e*.978,1.3,-1.72,.016,1.55,.02,0x34382f);
          add(e*.62,.86,-2.27,.24,.24,.03,0xcfcab4); add(e*.45,1.68,2.29,.6,.5,.012,0x20272a);
        }
        add(0,.5,-2.32,1.9,.16,.1,0x3b3d38); add(0,.5,2.32,1.9,.16,.1,0x3b3d38);
        const glass = [0,1.7,-2.13,1.55,.56,.02]; add(...glass,0x20272a);
      });
      p.wheels(g,[[-.82,-1.3],[.82,-1.3],[-.82,1.25],[.82,1.25]],.37,.24);
    }
    van(-43.6,3.5,Math.PI,0xb2ad9b); van(-43.7,33,Math.PI,0x8b8f86); van(46.4,12,0,0x7d8a7c); van(46.4,-15,.03,0x9c988a); van(46.3,34,Math.PI,0x6b7f8a);
    // Concrete lamp standards, and the timber line that feeds the works.
    k.trim(scene,add => {
      for (const z of [-34,-12,10,32]) { add(48.35,3.7,z,.22,7.4,.22,0x8b897d); add(47.5,7.35,z,1.9,.09,.09,0x6c6e68); add(46.7,7.28,z,.62,.13,.26,0x9b9d95); }
      for (const z of [-20,4,28]) { add(-41.5,4.2,z,.24,8.4,.24,0x4b3f31); add(-41.5,7.8,z,1.9,.11,.11,0x4b3f31); add(-41.5,7.2,z,1.4,.1,.1,0x4b3f31);
        for (const o of [-.85,-.35,.35,.85]) add(-41.5+o,7.94,z,.07,.16,.07,0xa7aca2); }
    });
    const wire = [];
    for (const [x,y,stops] of [[-42.35,8,[-44,-20,4,28,52]],[-41.85,8,[-44,-20,4,28,52]],[-41.15,8,[-44,-20,4,28,52]],[-40.65,8,[-44,-20,4,28,52]],[47.7,7.4,[-56,-34,-12,10,32,54]]])
      for (let i=1;i<stops.length;i++) for (let j=0;j<10;j++) for (const t of [j/10,(j+1)/10])
        wire.push(x,y-.75*4*t*(1-t),mix(stops[i-1],stops[i],t));
    const cable = new THREE.BufferGeometry(); cable.setAttribute('position',new THREE.Float32BufferAttribute(wire,3));
    scene.add(new THREE.LineSegments(cable,new THREE.LineBasicMaterial({color:0x23241f})));
  }

  // ---- beyond the wall: flats, water tower and stacks
  p.flats([[-58, -20, 16, 13, 40], [-56, 30, 14, 10, 26], [60, -8, 16, 15, 44], [61, 40, 18, 11, 24],
    [-24, -66, 34, 12, 16], [26, -68, 30, 16, 16], [-10, 70, 40, 12, 18], [36, 72, 24, 16, 18]], [0x8d8b84, 0x9b8f80, 0x7f868a]);
  // The header tank stands on the west annex roof, over the yard.
  {
    const x = p.x(258), z = p.z(352), base = 6.1, tin = scorched(951,'#7f7466');
    const drum = (geometry,y,m = tin) => { const mesh = new THREE.Mesh(geometry,m); mesh.position.set(x,y,z); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); };
    drum(new THREE.CylinderGeometry(1.45,1.45,2.3,30),base+4.35);
    drum(new THREE.ConeGeometry(1.55,.5,30),base+5.75);
    drum(new THREE.CylinderGeometry(1.45,.5,.55,30),base+2.92);
    for (const y of [3.3,4.35,5.4]) drum(new THREE.TorusGeometry(1.46,.03,6,40).rotateX(Math.PI/2),base+y);
    drum(new THREE.CylinderGeometry(.09,.09,2.7,10),base+1.35,k.mat(0x4a3f34));
    k.trim(scene,add => {
      for (const a of [-1.02,1.02]) {
        for (const b of [-1.02,1.02]) add(x+a,base+1.6,z+b,.13,3.2,.13,0x44443b);
        for (const y of [.75,1.9,3.1]) { add(x+a,base+y,z,.07,.07,2.04,0x44443b); add(x,base+y,z+a,2.04,.07,.07,0x44443b); }
      }
      for (const s of [-.17,.17]) add(x+1.53,base+2.8,z+s,.03,5.4,.03,0x3a3a33);
      for (let i=0;i<15;i++) add(x+1.53,base+.3+i*.35,z,.025,.025,.34,0x3a3a33);
    });
  }
  for (const [x, z, h] of [[24, -58, 24], [30, -59, 20]]) {
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.25, h, 16), k.mat(BRICK));
    stack.position.set(x, h / 2, z); scene.add(stack);
  }

  // Yard lamps along the south wall, feeder poles by the building, and the
  // stop sign at the mouth of the car park.
  {
    const wood = 0x554735, pole = (u,v) => { const x = p.x(u), z = p.z(v); k.blocker(x,1.5,z,.26,3,.26); return [x,z]; };
    k.trim(scene,add => {
      for (const [u,v,s] of [[305,451,-1],[355,453,-1],[432,453,-1],[488.5,411,0]]) {
        const [x,z] = pole(u,v);
        add(x,3.4,z,.13,6.8,.13,0x77786f); add(x,.35,z,.24,.7,.24,0x605f55);
        add(x+(s?0:-.55),6.8,z+s*.55,s?.07:1.2,.07,s?1.2:.07,0x77786f); add(x+(s?0:-1.15),6.74,z+s*1.15,s?.3:.6,.13,s?.6:.3,0xa3a59b);
      }
      for (const [u,v] of [[379,319],[551.5,316.5],[493.5,318]]) {
        const [x,z] = pole(u,v);
        add(x,4.1,z,.22,8.2,.22,wood); add(x,.4,z,.235,.8,.235,0xb1ada0);
        add(x,7.6,z,1.8,.1,.1,wood); add(x,7.05,z,1.3,.09,.09,wood);
        for (const o of [-.8,-.4,.4,.8]) add(x+o,7.74,z,.07,.16,.07,0xa7aca2);
        add(x+.25,5.9,z,.36,.85,.36,0x7f8c8a); add(x+.25,6.4,z,.1,.18,.1,0x3a3a34); add(x-.13,2.2,z,.08,.75,.3,0x4b5a62);
      }
      const [x,z] = [p.x(572),p.z(314)];
      add(x,1.05,z,.055,2.1,.055,0x7c7e76);
    });
    const spans = [];
    for (const [a,b] of [[[379,319],[493.5,318]],[[493.5,318],[551.5,316.5]],[[551.5,316.5],[653,318]],[[379,319],[236,337]]]) for (const o of [-.4,.4]) for (let j=0;j<12;j++) for (const t of [j/12,(j+1)/12])
      spans.push(p.x(mix(a[0],b[0],t))+o,7.72-.7*4*t*(1-t),p.z(mix(a[1],b[1],t)));
    const line = new THREE.BufferGeometry(); line.setAttribute('position',new THREE.Float32BufferAttribute(spans,3));
    scene.add(new THREE.LineSegments(line,new THREE.LineBasicMaterial({color:0x23241f})));
    const stop = prints(surface(256,417,(ctx,random) => {
      ctx.clearRect(0,0,256,256);
      const oct = (r,c) => { ctx.fillStyle = c; ctx.beginPath(); for (let i=0;i<8;i++) { const a = Math.PI/8+i*Math.PI/4; ctx.lineTo(128+Math.cos(a)*r,128+Math.sin(a)*r); } ctx.fill(); };
      oct(127,'#d5d0c1'); oct(116,'#96292a');
      ctx.fillStyle = '#e0dccd'; ctx.font = 'bold 74px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('СТОП',128,154,196);
      ctx.globalCompositeOperation = 'source-atop';
      for (let i=0;i<420;i++) { ctx.fillStyle = i%3 ? '#4a302055' : '#d9d0bd30'; ctx.fillRect(random()*256,random()*256,random()*9,random()*12); }
      for (const [a,b] of [[82,92],[187,176]]) { ctx.fillStyle = '#5b351f'; ctx.beginPath(); ctx.arc(a,b,11,0,7); ctx.fill(); ctx.fillStyle = '#12110f'; ctx.beginPath(); ctx.arc(a,b,5,0,7); ctx.fill(); }
    }),.5);
    stop.place(p.x(572),2.15,p.z(314)+.035,.12,.72,.72); stop.place(p.x(572),2.15,p.z(314)-.035,.12+Math.PI,.72,.72);
    stop.finish();
  }

  // Sown once every hull is standing, so nothing grows through cover.
  sow(p.x(246),p.z(126),p.x(307.5),p.z(330),.01,3600);
  sow(p.x(303),p.z(258),p.x(349),p.z(312),.01,1100);
  sow(p.x(282),p.z(318),p.x(494),p.z(456),.01,6400);
  const lot = (x,z) => { if (x<p.x(581) && z<p.z(179)) return 1; const e = Math.min(Math.abs(x-p.x(550)),Math.abs(x-p.x(613)),Math.abs(z-p.z(353)),Math.abs(z-p.z(150)));
    return Math.min(1,e*.55+(patchy(x*.6,z*.6)>.6 ? .3 : .8)); };
  sow(p.x(549.5),p.z(150),p.x(613.5),p.z(353),0,2600,lot);
  sow(p.x(456),p.z(193),p.x(491.5),p.z(258),.03,420,yard);
  for (const [a,b,c,d] of beds) sow(a,b,c,d,BED,Math.round((c-a)*(d-b)*9),() => .1,1.25);
  const grass = new THREE.BufferGeometry();
  grass.setAttribute('position',new THREE.Float32BufferAttribute(blades,3));
  grass.setAttribute('color',new THREE.Float32BufferAttribute(bladeTint,3));
  grass.computeVertexNormals();
  // Light every blade from above. Face normals flicker between sides.
  grass.attributes.normal.array.forEach((_,i,a) => { a[i] = i%3===1 ? 1 : 0; });
  scene.add(new THREE.Mesh(grass,new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide})));

  plant();
  perimeter();
  const spawns = {
    tf: p.points([[388, 52], [415, 34], [448, 40], [470, 34], [520, 36], [552, 48], [415, 90], [522, 90]]),
    sp: p.points([[300, 448], [335, 443], [366, 451], [400, 446], [418, 449], [448, 449], [480, 444], [482, 400]]),
  };
  k.paintCargo();
  const at = (u, v, yaw, ...rest) => [p.x(u), p.z(v), yaw, ...rest];
  const bounds = { x: W, z: D }, S = Math.PI, E = HALF_TURN;
  return {
    name: 'DEAD LEASE', glow: .82, bounds, spawns, graph: p.graph(bounds, 2.7, spawns), rooms: p.rooms, lamps: p.lamps,
    signs: [at(444, 148.2, 0, null, 'ВЫХОД ↓'), at(350, 206.2, S, null, 'ВЫХОД ↓'), at(457.8, 273.9, S, null, 'ВЫХОД ↓'),
      at(560, 176.3, S, null, 'ВЫХОД ↓'), at(375.3, 219, -E, '01', 'БУХГАЛТЕРИЯ'), at(376.7, 162, E, '02', 'КОНТОРА'),
      at(535.7, 178, 0, '03', 'АРХИВ'), at(535.7, 191.8, S, '04', 'КАРТОТЕКА'), at(513.6, 283.5, -E, '05', 'СКЛАД'),
      at(532, 118.8, 0, '06', 'ЦЕХ № 2')],
    clock: at(397.4, 225, -E),
    sun: { color: 0xf8f1df, intensity: 1.26, pos: [25, 38, 18] },
    hemi: { sky: 0xb9bdb2, ground: 0x6a6555, intensity: .84 },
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
