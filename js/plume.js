// Integrate a moving density field in cloud-local coordinates. A shared
// two-channel tile packs adjacent slices of 3D noise for WebGL 1.
const Plume = (() => {
  let tile;
  function noiseTile() {
    if (tile) return tile;
    const pixels = new Uint8Array(256*256*4);
    let seed = 913;
    for (let i=0; i<pixels.length; i+=4) {
      seed = Math.imul(seed,1664525)+1013904223;
      pixels[i] = seed >>> 24;
      pixels[i+3] = 255;
    }
    for (let y=0;y<256;y++) for (let x=0;x<256;x++)
      pixels[4*(y*256+x)+1] = pixels[4*(((y+17)%256)*256+(x+37)%256)];
    tile = new THREE.DataTexture(pixels,256,256,THREE.RGBAFormat);
    tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
    tile.minFilter = tile.magFilter = THREE.LinearFilter;
    tile.needsUpdate = true;
    return tile;
  }

  const noise = `
    uniform sampler2D field;
    uniform float age;
    float noise3(vec3 p) {
      vec3 i=floor(p), f=fract(p);
      f=f*f*(3.-2.*f);
      vec2 pair=texture2D(field,(i.xy+vec2(37.,17.)*i.z+f.xy+.5)/256.).rg;
      return mix(pair.r,pair.g,f.z);
    }
    float billow(vec3 p) {
      return noise3(p)*.53 + noise3(p*2.09)*.27 +
             noise3(p*4.19)*.14 + noise3(p*8.35)*.06;
    }`;

  function build(height,water) {
    const uniforms = { field:{value:noiseTile()}, age:{value:0} };
    uniforms.spray = { value:water ? 1 : 0 };
    // fade scales the whole cloud's opacity; callers looping a single blast
    // (e.g. persistent fire sites) drive it to crossfade, everything else leaves it at 1.
    uniforms.fade = { value:1 };
    const material = new THREE.ShaderMaterial({
      uniforms, transparent:true, depthWrite:false,
      vertexShader:`
        varying vec3 entry, ray;
        void main() {
          entry=position;
          vec4 view=modelViewMatrix*vec4(position,1.);
          ray=view.xyz*mat3(modelViewMatrix);
          gl_Position=projectionMatrix*view;
        }`,
      fragmentShader:noise+`
        uniform float spray;
        uniform float fade;
        varying vec3 entry, ray;
        void main() {
          vec3 dir=normalize(ray);
          vec3 bound=vec3(.72,.71,.72);
          vec3 exitT=(sign(dir)*bound+vec3(0.,.71,0.)-entry)/(dir+1e-6);
          float stepLen=min(exitT.x,min(exitT.y,exitT.z))/48.;
          float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
          vec3 p=entry+dir*stepLen*jitter;
          float lift=smoothstep(.32,3.7,age);
          float cool=smoothstep(1.2,8.4,age);
          float center=mix(.39,.93,lift);
          float spread=smoothstep(1.6,6.8,age);
          float roll=log(1.+age);
          vec4 accum=vec4(0.);
          for(int i=0;i<48;i++) {
            vec3 q=p;
            p+=dir*stepLen;
            q.x-=q.y*q.y*age*.009;
            float r=length(q.xz);
            // The luminous globe lifts clear of the ground before it
            // flattens, entrains a stem and rolls over at the perimeter.
            float cap=length(vec2(r*mix(1.,.67,spread),q.y-center))-mix(.39,.266,lift);
            vec2 rim=vec2(r-mix(.18,.344,spread),q.y-center+.096);
            float curl=length(rim)-.168;
            float stem=r-.079-.047*q.y-.19*exp(-q.y*12.);
            float d=min(min(cap,curl+.4*(1.-lift)),max(stem,q.y-center));
            // Dense fallback rolls outward at the base and trails the faster
            // pressure front. Leave an irregular skirt after the front fades.
            float skirt=length(vec2((r-.19-.17*lift)*.55,q.y-.018))-.093;
            skirt+=.22*(1.-lift)+.15*smoothstep(.49,.69,r);
            if(min(d,skirt)>.15) continue;
            vec3 flow=q*8.;
            flow.y-=roll*1.56;
            float vortex=lift*(1.-smoothstep(.12,.36,length(rim)));
            float phase=age*1.1+rim.x*4.;
            flow.y+=vortex*(sin(phase)*rim.x+cos(phase)*rim.y)*5.;
            flow.xz*=1.+.23*vortex*sin(phase-rim.y*5.);
            float n=mix(.5,billow(flow),.36+.64*lift);
            float density=clamp((.025-d+(n-.5)*.36)*11.,0.,1.);
            float dust=0.;
            if(skirt<.12) {
              float grain=billow(vec3(q.xz*12./(1.+age*.036),q.y*18.-age*.48));
              dust=clamp((.008-skirt+(grain-.5)*.24)*9.,0.,1.);
              dust*=1.-smoothstep(.49,.68,r);
            }
            float cover=dust*(1.-density);
            density+=cover;
            if(density<=.001) continue;
            float a=1.-exp(-density*stepLen*28.);
            float edge=clamp(1.+d*6.,0.,1.);
            float sun=clamp(.28+q.x*.56+(q.y-center)*1.32+(n-.5)*1.82,0.,1.);
            vec3 ash=mix(vec3(.092,.073,.063),vec3(.81,.76,.70),sun);
            ash*=.72+.28*edge;
            float heat=clamp(1.44-abs(q.y-center+.17)*2.65-cool*1.72+(n-.5)*2.3,0.,1.);
            heat=mix(1.23+.63*(n-.5)-.27*edge,heat,lift);
            heat+=max(0.,1.-q.y*4.)*.55*exp(-age*.46);
            vec3 fire=vec3(1.43,.46,.046)*heat+vec3(.46,.58,.74)*pow(heat,5.);
            vec3 color=ash*(1.-.57*heat)+fire;
            vec3 haze=mix(vec3(.36,.285,.217),vec3(.64,.72,.75),spray);
            haze*=.51+q.y*3.1+.49*n;
            color=mix(color,haze,cover/density);
            accum.rgb+=(1.-accum.a)*a*color;
            accum.a+=(1.-accum.a)*a;
            if(accum.a>.986) break;
          }
          if(accum.a<.005) discard;
          gl_FragColor=vec4(accum.rgb/accum.a,accum.a*fade);
        }`,
    });
    const volume = new THREE.Mesh(new THREE.BoxGeometry(1.44,1.42,1.44).translate(0,.71,0),material);
    volume.scale.setScalar(height);
    return volume;
  }
  // Offset layers give the leading edge height when seen from low angles.
  function surge(height, mapId) {
    const water = mapId === 'freightlock';
    const tint = water ? 0xd5eef4 : ['deadlease','breachworks'].includes(mapId) ? 0xaaa69e : 0xd5ae7b;
    const material = new THREE.ShaderMaterial({
      uniforms:{field:{value:noiseTile()}, age:{value:0}, tint:{value:new THREE.Color(tint)}},
      transparent:true, depthWrite:false, side:THREE.DoubleSide,
      vertexShader:`
        varying vec3 v;
        void main() {
          v=position;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:noise+`
        uniform vec3 tint;
        varying vec3 v;
        void main() {
          float r=length(v.xz);
          float wave=.15+.64*(1.-exp(-age*.65));
          if(r>wave+.1) discard;
          float n=billow(vec3(v.xz*18.,v.y*14.-age*.5));
          float edge=r-wave+v.y*.78+(n-.5)*.17;
          float lip=1.-smoothstep(.0,.073,abs(edge));
          float dust=smoothstep(-.55,0.,edge)*(1.-smoothstep(-.08,.04,edge));
          float opacity=(lip*.46+dust*.39)*smoothstep(.19,.73,n);
          opacity*=1.-smoothstep(1.,8.,age);
          gl_FragColor=vec4(tint*(.48+n*.68+lip*.34),opacity);
        }`,
    });
    const group=new THREE.Group();
    const geo=new THREE.PlaneGeometry(1.84,1.84).rotateX(-Math.PI/2);
    for (let i=0;i<5;i++) {
      const layer=new THREE.Mesh(geo.clone().translate(0,.006+i*.012,0),material);
      layer.renderOrder=i+1;
      group.add(layer);
    }
    group.scale.setScalar(height);
    return {group,material};
  }
  // Keep the surface imprint fixed in world space while the cloud rises.
  // The disturbance follows the leading lip of surge(), then cools in place.
  function surface(height,water) {
    const material=new THREE.ShaderMaterial({
      uniforms:{field:{value:noiseTile()},age:{value:0},front:{value:0},sea:{value:water?1:0}},
      transparent:true,depthWrite:false,
      vertexShader:`
        varying vec2 local;
        void main(){
          local=position.xz;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:noise+`
        varying vec2 local;
        uniform float front,sea;
        void main(){
          float r=length(local);
          if(r>front+.08) discard;
          float n=billow(vec3(local*11.,age*sea*.18));
          float streak=billow(vec3(local/(.038+r)*21.,r*5.+age*sea*.47));
          float edge=r+.11*(n-.5)+.082*(streak-.5);
          float band=1.-smoothstep(front-.08,front+.065,edge);
          float fade=1.-smoothstep(.14,.76,edge);
          float hot=exp(-age*.66)*smoothstep(.36,.78,n);
          vec3 soot=vec3(.074,.06,.052)*(.55+streak)+vec3(.91,.26,.04)*hot;
          vec3 foam=vec3(.76,.88,.9)*smoothstep(.22,.69,streak);
          float amount=mix(.84,.54*smoothstep(.25,.63,n),sea);
          gl_FragColor=vec4(mix(soot,foam,sea),band*fade*amount);
        }`,
    });
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(1.86,1.86).rotateX(-Math.PI/2),material);
    mesh.scale.setScalar(height);
    mesh.position.y=water ? -height*.27/42+.08 : .16;
    return mesh;
  }

  function seaMaterial(scale) {
    return new THREE.ShaderMaterial({
      uniforms:{field:{value:noiseTile()},age:{value:0},scale:{value:scale},impact:{value:-1}},
      vertexShader:`
        varying vec3 world;
        void main() {
          vec4 pos=modelMatrix*vec4(position,1.);
          world=pos.xyz;
          gl_Position=projectionMatrix*viewMatrix*pos;
        }`,
      fragmentShader:noise+`
        varying vec3 world;
        uniform float scale,impact;
        void main() {
          vec3 view=normalize(cameraPosition-world);
          vec2 p=world.xz/scale;
          float wave=billow(vec3(p*vec2(.59,2.7)+vec2(.03,.14)*age,age*.09));
          float chop=noise3(vec3(p*vec2(3.,18.),age*.55));
          float detail=1.-smoothstep(9.,68.,distance(cameraPosition,world)/scale);
          float glint=mix(.5,wave,.33+.67*detail)+.29*detail*(chop-.5);
          float band=abs(view.x-.60)+.24*abs(view.y);
          vec3 ocean=mix(vec3(.035,.105,.16),vec3(.23,.38,.44),glint);
          ocean+=vec3(.98,.55,.24)*exp(-band*7.)*smoothstep(.33,.78,glint);
          ocean+=vec3(.3,.36,.36)*smoothstep(.78,.97,glint);
          float reflection=exp(-abs(p.x)*.115-max(0.,-p.y)*.31);
          if(impact>=0.) ocean+=vec3(1.,.42,.11)*reflection*glint*exp(-impact*.41);
          gl_FragColor=vec4(mix(ocean,vec3(.78,.54,.43),.55*pow(1.-view.y,6.)),1.);
        }`,
    });
  }
  return {build,surge,surface,seaMaterial};
})();
