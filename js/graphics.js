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
    deadlease: [0x58718b, 0xc3d0d6, 0xe7edf2, 0.4],
    breachworks: [0x4a759e, 0xc6d9e3, 0xfff5df, 0.48],
    chinooksrest: [0x5183ab, 0xf5d6ab, 0xffebc9, 0.51],
  };

  function addSky(scene, mapId, sun) {
    const [top, horizon, light, coverage] = skies[mapId];
    const material = new THREE.ShaderMaterial({
      side:THREE.BackSide, depthWrite:false,
      uniforms:{
        zenith:{ value:new THREE.Color(top) },
        haze:{ value:new THREE.Color(horizon) },
        glow:{ value:new THREE.Color(light) },
        sunDir:{ value:sun.position.clone().normalize() },
        threshold:{ value:coverage },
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
        uniform sampler2D grain;
        float layer(vec2 p) { return texture2D(grain, p / 256.).r; }
        void main() {
          vec3 d = normalize(ray);
          float height = max(d.y, 0.);
          float sun = max(dot(d, sunDir), 0.);
          vec3 sky = mix(haze, zenith, 1. - exp(-3.1 * height));
          vec2 p = d.xz * 3. / (height + .075);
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

  return { addSky, bevel };
})();
