// Arenas laid out from measured overhead plans. Plan coordinates are the
// pixels of the reference image (u right, v down), which map straight onto
// world +x and +z, so a layout can be checked by laying it over the plan.
class Blueprint {
  constructor(k, u0, v0, scale) {
    Object.assign(this, { k, u0, v0, scale, seeds: [] });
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
      if (hollow) add(0, .02, 0, w - .24, .03, len, 0x4d4131);
    });
    if (quarter) k.markCargo(cx, y + h / 2, cz, !!s, len, hw + (hollow ? .1 : .05));
    if (hollow) for (const z of [-hl - .8, -hl + .5, 0, hl - .5, hl + .8])
      this.seeds.push([cx + z * Math.sin(yaw), cz + z * Math.cos(yaw), y]);
  }

  // Cover the floor with a grid, link it, then drop every node a bot could
  // not both reach from a spawn and return from.
  graph(bounds, spacing, spawns) {
    const grid = [];
    const nx = Math.floor(bounds.x * 2 / spacing), nz = Math.floor(bounds.z * 2 / spacing);
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++)
      grid.push([(i - nx / 2) * spacing, (j - nz / 2) * spacing]);
    const starts = Object.values(spawns).flat();
    const full = buildNavGraph([...starts, ...this.seeds, ...grid], this.k.colliders);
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
