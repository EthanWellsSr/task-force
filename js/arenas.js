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

  // Collision for a box yawed about y: thin strips across z, each exactly as
  // wide as the rotated footprint inside it, so cover matches what is drawn.
  turned(cx, cz, w, d, yaw, h, y = 0, strip = .3) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const corners = [[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]]
      .map(([a, b]) => [cx + a * c + b * s, cz - a * s + b * c]);
    const low = Math.min(...corners.map(p => p[1])), high = Math.max(...corners.map(p => p[1]));
    const count = Math.max(1, Math.ceil((high - low) / strip)), step = (high - low) / count;
    for (let i = 0; i < count; i++) {
      const a = low + i * step, b = a + step, xs = [];
      corners.forEach((p, j) => {
        const q = corners[(j + 1) % 4];
        if (p[1] >= a && p[1] <= b) xs.push(p[0]);
        for (const z of [a, b])
          if ((p[1] - z) * (q[1] - z) < 0) xs.push(p[0] + (q[0] - p[0]) * (z - p[1]) / (q[1] - p[1]));
      });
      const left = Math.min(...xs), right = Math.max(...xs);
      this.k.blocker((left + right) / 2, y + h / 2, (a + b) / 2, right - left, h, step);
    }
  }
  turnedBox(cx, cz, w, h, d, yaw, color, y = 0, strip = .3) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.k.mat(color));
    mesh.position.set(cx, y + h / 2, cz);
    mesh.rotation.y = yaw;
    mesh.castShadow = mesh.receiveShadow = true;
    this.k.scene.add(mesh);
    this.turned(cx, cz, w, d, yaw, h, y, strip);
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
  wheels(group, list, r, width) {
    const tyre = new THREE.CylinderGeometry(r, r, width, 20).rotateZ(Math.PI / 2);
    const hub = new THREE.CylinderGeometry(r * .55, r * .55, width + .03, 14).rotateZ(Math.PI / 2);
    for (const [geo, color] of [[tyre, 0x17191a], [hub, 0x77756c]]) {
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
  cabinet(x, z, w, d, color, h = 1.95) {
    this.k.box(x, h / 2, z, w, h, d, color);
    this.k.trim(this.k.scene, add => {
      const alongX = w > d, span = Math.max(w, d), n = Math.round(span / .5);
      for (const s of [-1, 1]) for (let i = 0; i < n; i++) {
        const u = ((i + .5) / n - .5) * span, off = s * (Math.min(w, d) / 2 + .012);
        const at = (du, y, a, b, c, tint) => alongX ? add(x + u + du, y, z + off, a, b, c, tint) : add(x + off, y, z + u + du, c, b, a, tint);
        at(0, h / 2, span / n - .03, h - .1, .03, 0x566661); at(.14, h * .52, .04, .2, .06, 0x202726);
        for (let j = 0; j < 4; j++) at(0, h - .3 - j * .06, .27, .02, .04, 0x262c2a);
      }
    });
  }
  desk(x, z, w, d, computer = false) {
    const h = .95, k = this.k;
    k.box(x, h / 2, z, w - .08, h, d - .08, 0x3a332d);
    if (computer) k.box(x, h + .22, z, .46, .44, .42, 0xb8b09a);
    k.trim(k.scene, add => {
      add(x, h - .03, z, w, .06, d, 0x8a7558);
      const alongX = w > d, span = Math.max(w, d), off = Math.min(w, d) / 2 - .02;
      for (const s of [-1, 1]) for (const e of [-1, 1]) for (let i = 0; i < 3; i++) {
        const u = e * (span / 2 - .36), y = .2 + i * .25;
        alongX ? add(x + u, y, z + s * off, .56, .22, .03, 0x79776e) : add(x + s * off, y, z + u, .03, .22, .56, 0x79776e);
      }
      add(x + (alongX ? .55 : .1), h + .01, z + (alongX ? .1 : .6), .32, .01, .24, 0xd0cab8);
      if (computer) { add(x, h + .23, z + .215, .37, .3, .012, 0x17262b); add(x, h + .23, z - .215, .37, .3, .012, 0x17262b); }
    });
  }

  // Straight wall between any two plan points, at whatever angle they make.
  slant(u1, v1, u2, v2, h, t, color, sealed = false) {
    const x1 = this.x(u1), z1 = this.z(v1), x2 = this.x(u2), z2 = this.z(v2);
    const len = Math.hypot(x2 - x1, z2 - z1) + t * .6, yaw = -Math.atan2(z2 - z1, x2 - x1);
    this.turnedBox((x1 + x2) / 2, (z1 + z2) / 2, len, h, t, yaw, color);
    if (sealed) this.turned((x1 + x2) / 2, (z1 + z2) / 2, len, t, yaw, 10, h);
  }
  // Parked car at any angle, burnt out, with a hull that follows its yaw.
  car(x, z, yaw, color) {
    this.turned(x, z, 1.8, 4.2, yaw, 1.05, 0, .55);
    this.turned(x + .15 * Math.sin(yaw), z + .15 * Math.cos(yaw), 1.6, 2, yaw, .65, 1.05, .6);
    const g = new THREE.Group();
    g.position.set(x, 0, z); g.rotation.y = yaw; this.k.scene.add(g);
    this.k.trim(g, add => {
      add(0, .62, 0, 1.78, .56, 4.16, color); add(0, .95, -1.35, 1.66, .12, 1.3, color); add(0, .95, 1.6, 1.66, .12, .84, color);
      add(0, 1.28, .2, 1.5, .62, 1.86, 0x1d2325); add(0, 1.62, .24, 1.56, .07, 1.5, color);
      for (const s of [-1, 1]) {
        for (const v of [-.66, .22, 1.1]) add(s * .77, 1.28, v, .06, .66, .09, color);
        add(0, .45, s * 2.1, 1.8, .16, .12, 0x45433d); add(s * .62, .74, -2.09, .32, .18, .05, 0xd8cfaa); add(s * .66, .74, 2.09, .28, .18, .05, 0x8a2c22);
        add(s * .9, .72, 0, .02, .05, 3.9, 0x45433d); for (const v of [-.62, .24, 1.05]) add(s * .9, .72, v, .012, .5, .02, 0x24211d);
      }
      add(0, .7, -2.09, .84, .2, .05, 0x24211d);
    });
    this.wheels(g, [-1.35, 1.3].flatMap(v => [[-.83, v], [.83, v]]), .36, .2);
  }
  palm(x, z, h) {
    const k = this.k, trunk = new THREE.Mesh(new THREE.CylinderGeometry(.16, .28, h, 10), k.mat(0x7a5f42));
    trunk.position.set(x, h / 2, z); trunk.castShadow = trunk.receiveShadow = true; k.scene.add(trunk);
    k.blocker(x, h / 2, z, .5, h, .5);
    this.crown(x, h - .05, z, 1, 20);
  }
  shrub(x, z) { this.crown(x, .05, z, .42, 13); }
  crown(x, y, z, size, count) {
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
    const crown = new THREE.InstancedMesh(this.frond, this.leaf, count), pose = new THREE.Object3D();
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
  k.finish('concrete', 0x7c766a);
  k.box(0, -.55, 0, 1200, 1, 1200, 0x6f6a60, nsf);
  k.box(0, -.5, 0, W * 2 + 6, 1, D * 2 + 6, 0x7c766a);
  for (const [u, v, w, d] of [[430, 205, 3, 2.2], [500, 300, 2.4, 3], [380, 300, 2.2, 2], [470, 340, 3.2, 1.8]])
    k.box(p.x(u), .015, p.z(v), w, .02, d, 0x5f5a52, nsf);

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
    sp: p.points([[351, 351], [386, 353], [411, 350], [470, 351], [512, 352], [537, 351]]),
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
        SAND = 0xc9a97c, ROAD = 0x9a8a6c, CEIL = 0xb7a88c, ROOF = 0x9a8562;
  const ns = { solid: false }, nsf = { solid: false, shadow: false };
  scene.background = new THREE.Color(0xdcc49a);
  scene.fog = new THREE.Fog(0xdcc49a, 65, 150);
  k.finish('sand', SAND, 0xb59767, ROAD); k.finish('corrugated', 0x6d7a78, 0x8a5a44);
  k.finish('stucco', WALL, BLDG, SHOP, YARD, ARC, RUIN, CEIL, ROOF);
  k.finish('tile', 0xa39478);
  k.box(0, -.55, 0, 1200, 1, 1200, 0xb08c5f, nsf);
  k.box(0, -.5, 0, W * 2 + 8, 1, D * 2 + 8, SAND);
  const floor = (u1, v1, u2, v2, color, y = .024) => p.block(u1, v1, u2, v2, y, color, nsf);
  floor(326, 150, 348, 344, ROAD, .016); floor(472, 108, 497, 298, ROAD, .016); floor(497, 154, 608, 186, ROAD, .02);
  floor(214, 312, 600, 334, ROAD, .02); floor(579, 186, 608, 334, ROAD, .016);

  const plumes = [];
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
  function plume(x,y,z,scale) {
    for (let i = 0; i < 8; i++) {
      const puff = new THREE.Sprite(new THREE.SpriteMaterial({
        map:smokeMap, transparent:true, depthWrite:false,
      }));
      scene.add(puff);
      plumes.push({ puff, x, y, z, scale, phase:i/8 });
    }
  }
  function updateSmoke(time) {
    for (const { puff, x, y, z, scale, phase } of plumes) {
      const age = (time*.13 + phase) % 1;
      const size = scale * (1.6 + age*4);
      puff.position.set(x + scale*age*age*4, y + age*scale*7, z + age*scale*.8);
      puff.scale.set(size,size,1);
      puff.material.rotation = phase*13 + age;
      puff.material.opacity = .65 * Math.min(1,age*10) * (1-age);
    }
  }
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
            panel(u,y,.083,1.05,1.37,.034,hot?0xd35c23:(i+Math.floor(y)+x)%3===0?0x535454:0x302e2a);
            if (hot) panel(u,y-.36,.108,.92,.54,.032,0xffb33b);
            panel(u,y,.123,.065,1.42,.05,frame);
            panel(u,y-.756,.138,1.39,.093,.32,plaster);
          }
        }
      }
      if (burning) plume(x,h-.35,z,1.6);
    }
    for (const [x, z, w, h, d, burning] of [[-22, -40, 14, 9, 6], [2, -41, 12, 11, 7, true], [22, -46, 16, 14, 8], [44, -40, 14, 9, 8],
      [60, -26, 8, 12, 12], [62, -2, 8, 9, 10, true], [61, 20, 8, 11, 14], [40, 32, 14, 9, 8], [18, 30, 16, 12, 9], [-40, -10, 10, 9, 14, true],
      [-42, -32, 12, 13, 8], [-62, 4, 8, 10, 14], [-62, 26, 8, 12, 12], [-30, 42, 14, 8, 8]]) tenement(x, z, w, h, d, burning);
  });

  // ---- the wreck: forward fuselage pointing north, tail torn away behind it
  const wreck = (u, v, dir) => {
    const g = new THREE.Group();
    g.position.set(p.x(u), 0, p.z(v)); g.rotation.y = dir;
    scene.add(g);
    return g;
  };
  {
    const HLEN = 7.7, g = wreck(389.4, 201.5, -1.349);
    const add = (w, h, d, x, y, z, color) => {
      const m = new THREE.Mesh(Graphics.bevel(w, h, d, .31), k.mat(color));
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      g.add(m); return m;
    };
    add(7.6, 2.42, 2.8, .2, 1.27, 0, OLIVE);
    add(1.67, 1.91, 2.32, -3.68, 1.04, 0, OLIVE2);
    add(1.59, 1.01, 2.38, -3.73, 1.59, 0, 0x222e34);
    add(.1, 1.12, 2.39, -3.94, 1.56, 0, OLIVE2).rotation.z = -.22;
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
      }
    });
    for (const [x,y] of [[-2.6,3.1],[3.6,3.35]]) {
      tube(.16,.52,x,y-.19,0,0x313832);
      tube(.375,.16,x,y,0,0x272b2d);
    }
    for (const [hx, hy] of [[-2.6, 3.1], [3.6, 3.35]])     // drooped rotor blades
      for (const ang of [0.5, 2.6, 4.7]) {
        const b = add(5.6, 0.07, 0.42, 0, 0, 0, 0x2e3230);
        b.position.set(hx + 2.6 * Math.cos(ang), hy, -2.6 * Math.sin(ang));
        b.rotation.y = ang;
        b.rotation.z = 0.07;                               // #23k droop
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
    for (const a of [.4, 2.5, 4.6]) {
      const b = add(5.2, .07, .4, .9 + 2.4 * Math.cos(a), 3.62, -2.4 * Math.sin(a), 0x2e3230);
      b.rotation.y = a; b.rotation.z = .08;
    }
    p.turned(p.x(397.9), p.z(245.5), 4.8, 2.3, -1.234, 2.1); p.turned(p.x(398.7), p.z(248.5), 2.6, 1, -1.234, 1.5, 2);
  }
  for (const [u, v, r, y] of [[386, 190, 3.2, .02], [392, 208, 4, .024], [391, 224, 2.8, .028], [398, 245, 3.4, .032], [404, 258, 2, .036]]) {
    const scorch = new THREE.Mesh(new THREE.CircleGeometry(r, 28), k.mat(0x4a4037));
    scorch.rotation.x = -Math.PI / 2; scorch.position.set(p.x(u), y, p.z(v)); scorch.receiveShadow = true; scene.add(scorch);
  }
  plume(p.x(393), 2.6, p.z(222), 1);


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

  // ---- street clutter
  const OCH = 0x8a6a4a, GRY = 0x8a8478, BLU = 0x5d7280;
  for (const [u, v, a, c] of [[320, 130, -.8, GRY], [365, 240, .45, OCH], [512, 171.7, .75, BLU], [480.6, 208, .05, GRY], [588, 190.5, .7, OCH],
    [494.4, 316.7, .9, GRY], [592, 245.5, 0, BLU], [478, 269, -.8, OCH], [444.4, 250.5, 1.15, GRY], [253, 318, .35, OCH]]) p.car(p.x(u), p.z(v), a, c);
  for (const [u, v, a] of [[466.9, 246, .25], [432.4, 273, .1], [481.9, 158.5, 1.35], [573, 169.7, -1.1], [568, 164, -.4], [588.6, 291.7, -1.2],
    [575, 306.7, -.35], [577.6, 322.5, 0], [555, 326.2, .6], [534.4, 324.2, .25], [318, 336.7, .4]])
    p.turnedBox(p.x(u), p.z(v), .5, .95, 2.1, -a, 0xa39a88, 0, .45);
  const stalls = [[449, 229, 0x3e6a4a], [456, 229, 0xb0433a], [300, 318, 0xb0433a], [309, 318, 0x3e6a4a], [548, 180, 0xb0433a], [562, 180, 0x3a5a78]];
  for (const [u, v, c] of stalls) {
    k.box(p.x(u), .5, p.z(v), 1.9, 1, .9, 0x8f6a4a);
    k.trim(scene, add => {
      add(p.x(u), 2.2, p.z(v), 2.2, .07, 1.6, c);
      for (const a of [-1, 1]) for (const b of [-.7, .7]) add(p.x(u) + a, 1.1, p.z(v) + b, .07, 2.2, .07, 0x62432d);
      for (let i = 0; i < 4; i++) add(p.x(u) - .7 + i * .46, 1.1, p.z(v), .36, .2, .6, [0xb87a34, 0x7a8f3e, 0xa8452f, 0xc9a548][i]);
    });
  }
  for (const [u, v, s] of [[338, 153, 1], [309, 178, 1.2], [315, 181, .9], [425, 133, 1.2], [431, 131, 1], [465, 114, 1.1], [573, 131, 1.3], [579, 141, 1.1],
    [640, 164, 1.3], [646, 170, 1], [263, 256, 1.2], [291, 252, 1], [312, 375, 1.2], [320, 383, 1], [401, 360, 1.2], [396, 352, .9], [538, 218, 1.1],
    [562, 240, 1.1], [540, 258, 1.2], [574, 250, 1], [523, 195, 1.1], [306, 222, .9], [444, 170, 1], [466, 212, 1], [507, 230, .9],
    [656, 220, 1.2], [600, 320, 1.1], [620, 220, 1], [308, 252, .8], [386, 116, 1.1], [398, 112, 1], [562, 275, 1.1], [360, 302, 1]]) k.crate(p.x(u), p.z(v), s, CRATE);
  for (const [u, v] of [[329, 185], [331, 188], [382, 270], [430, 236], [474, 192], [604, 182], [642, 224], [220, 340], [404, 262], [346, 334], [486, 300], [525, 214]]) k.barrel(p.x(u), p.z(v));
  k.box(p.x(415), .45, p.z(228), 2, .9, 1.4, 0x9a8a70); k.box(p.x(372), .4, p.z(204), 1.6, .8, 1.3, 0x9a8a70);
  k.sandbags(p.x(610), .5, p.z(300), 3, 1, .8, 0x9a8a62); k.sandbags(p.x(330), .5, p.z(304), 2.6, 1, .8, 0x9a8a62);
  for (const [u, v, h] of [[611, 227.5, 7], [633.5, 282, 7.6], [618, 303, 6.6], [638, 313, 7.2], [610.6, 260.5, 6.8], [643, 244, 7.4]]) p.palm(p.x(u), p.z(v), h);
  for (const [u, v] of [[617, 236], [628, 262], [646, 292], [626, 312], [640, 262]]) p.shrub(p.x(u), p.z(v));

  const spawns = {
    tf: p.points([[221, 334], [233, 311], [262, 334], [284, 328], [260, 285], [289, 270], [308, 370], [313, 350]]),
    sp: p.points([[652, 226], [656, 262], [640, 232], [650, 304], [626, 321], [602, 222], [655, 285], [597, 270]]),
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
  p.deck([[398.5, 246], [410, 247], [417, 247]], 2.5); p.deck([[410, 247], [417, 247], [426, 247]], L1);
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
  for (const y of [L2, L2 + 0]) for (const z of Z) { beam([X[0], y, z], [X[1], y + 2.76, z], .1, OXIDE); beam([X[1], y, z], [X[0], y + 2.76, z], .1, OXIDE); }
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
  for (const y of [L3 + 3, L3 + 4.6]) beam([p.x(448) - .8, y, p.z(238)], [p.x(448) + .8, y, p.z(238)], .07, OXIDE);

  // ---- pipes
  const PY = 3.6;
  pipe([[p.x(368.5), PY, p.z(177)], [p.x(368.5), PY, p.z(281)], [p.x(353.3), PY, p.z(308)], [p.x(353.3), PY, p.z(420)]], 1.3);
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
    for (let i = 0; i < n; i++) {
      const top = L1 * (i + 1) / n;
      k.blocker(a - run * (i + .5), top - Math.min(top, .9) / 2, z, run + .01, Math.min(top, .9), 1.25);
      if (i % 3 === 1) p.seeds.push([a - run * (i + .4), z, top]);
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
