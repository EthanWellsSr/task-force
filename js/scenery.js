// Out-of-bounds scenery is visual only. Keep it separate from the playable
// map and hide it while the cinematic camera uses its own distant landscape.
const Scenery = (() => {
  function randomSequence(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  function ridges(group, mapId, horizon) {
    const desert = mapId === 'derrickdunes' || mapId === 'chinooksrest';
    const random = randomSequence(desert ? 811 : 271);
    const segments = 384;
    const positions = [], colors = [], indices = [];
    for (let layer = 0; layer < 3; layer++) {
      const base = positions.length / 3;
      const radius = 85 + 45 * layer;
      const high = new THREE.Color(desert ? 0xa97952 : 0x4e7080).lerp(horizon, .32 + .18*layer);
      const low = high.clone().lerp(horizon, .57);
      // All harmonics have integer periods to meet at the wraparound seam.
      const phases = Array.from({ length:7 }, () => random()*Math.PI*2);
      for (let i = 0; i < segments; i++) {
        const a = i*2*Math.PI/segments;
        let slope = 0;
        for (let j = 0; j < phases.length; j++) {
          slope += Math.sin(a*(3 << j) + phases[j]) * .047 / (2 ** (j*.6));
        }
        const rise = (.076 + layer*.052 + slope + random()*.01) * (desert ? 1.22 : .85);
        for (let k = 0; k <= 4; k++) {
          const depth = radius * (.72 + k*.07 + random()*.035);
          const y = k === 0 ? -3 : radius * (rise*k/4 + (k === 4 ? 0 : random()*.025));
          positions.push(depth*Math.sin(a), y, depth*Math.cos(a));
          const color = low.clone().lerp(high,k/4).multiplyScalar(.96+random()*.068);
          colors.push(color.r,color.g,color.b);
          if (k === 4) continue;
          const left = base + i*5 + k, right = base + ((i+1)%segments)*5 + k;
          indices.push(left,right,left+1,right,right+1,left+1);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    geo.setIndex(indices);
    group.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      vertexColors:true, side:THREE.DoubleSide, fog:false,
    })));
  }

  // A cutout branch covers many leaves. Crossed instances give the crown
  // volume from the rooftops as well as at street level.
  function leafCluster(random) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d');
    for (let i=0; i<105; i++) {
      const a = random()*Math.PI*2, r = Math.sqrt(random());
      const x = 128 + Math.cos(a)*r*100;
      const y = 128 + Math.sin(a)*r*96;
      const light = 108 + (256-y)*.39 + random()*42;
      for (let j=0; j<32; j++) {
        const v = Math.floor(light + random()*30);
        ctx.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
        ctx.beginPath();
        ctx.ellipse(x+random()*42-21,y+random()*42-21,3,6,random()*3,0,Math.PI*2);
        ctx.fill();
      }
    }
    return new THREE.CanvasTexture(canvas);
  }

  function kitchenGardens(group, beds) {
    // Fold each broad leaf around a central vein, curving the tip back down.
    const leaf = new THREE.PlaneGeometry(1,1,2,5);
    const { position } = leaf.attributes;
    const colors = [];
    for (let i=0;i<position.count;i++) {
      const t = position.getY(i)+.5, x = position.getX(i);
      const width = Math.sin(t*Math.PI)*(.13+t*.17);
      position.setXYZ(i,x*width,.23*Math.sin(t*2.2)+Math.abs(x)*width*.35,t*.24);
      const light = .45+.54*t+(x===0 ? .22 : 0);
      colors.push(light,light,light);
    }
    leaf.computeVertexNormals();
    leaf.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    const plants = new THREE.InstancedMesh(leaf,new THREE.MeshLambertMaterial({
      side:THREE.DoubleSide,vertexColors:true,
    }),beds.length*3*8*8);
    const pose = new THREE.Object3D(), random = randomSequence(125);
    let index = 0;
    for (const {at,yaw} of beds) for (let row=0;row<3;row++) {
      for (let i=0;i<8;i++) {
        const u = -1.4+i*.4, v = (row-1)*1.2+random()*.05;
        pose.position.set(at[0]+u*Math.cos(yaw)+v*Math.sin(yaw),.103,at[1]-u*Math.sin(yaw)+v*Math.cos(yaw));
        for (let j=0;j<8;j++) {
          pose.rotation.set(.28-j*.1,2.4*j+i,0,'YXZ');
          pose.scale.setScalar(.9+random()*.25-j*.038);
          pose.updateMatrix();
          plants.setMatrixAt(index,pose.matrix);
          plants.setColorAt(index++,new THREE.Color().setHSL(.21+random()*.06,.52,.28+j*.036));
        }
      }
    }
    plants.receiveShadow = plants.castShadow = true;
    group.add(plants);
  }

  function grove(group, trees) {
    const random = randomSequence(342);
    const limbs = new THREE.InstancedMesh(new THREE.CylinderGeometry(.55,1,1,7),
      new THREE.MeshLambertMaterial({ color:0x503f30 }), trees.length*10);
    const leaves = new THREE.InstancedMesh(new THREE.PlaneGeometry(),
      new THREE.MeshBasicMaterial({ map:leafCluster(random), alphaTest:.50,
        side:THREE.DoubleSide }), trees.length*27);
    let trunkIndex = 0, leafIndex = 0;
    const transform = new THREE.Object3D();
    const up = new THREE.Vector3(0,1,0);
    function branch(root,tip,radius) {
      const delta = tip.clone().sub(root);
      transform.position.lerpVectors(root,tip,.5);
      transform.scale.set(radius,delta.length(),radius);
      transform.quaternion.setFromUnitVectors(up,delta.normalize());
      transform.updateMatrix();
      limbs.setMatrixAt(trunkIndex++,transform.matrix);
    }
    for (const [x,z,h] of trees) {
      const tint = new THREE.Color().setHSL(.19+random()*.09,.31+random()*.25,.28+random()*.12);
      branch(new THREE.Vector3(x,0,z),new THREE.Vector3(x,h*.9,z),.026*h);
      for (let j=0; j<9; j++) {
        const a = j*2.4 + x;
        const spread = h*(.25-j*.025);
        const tip = new THREE.Vector3(x+Math.sin(a)*spread,h*(.57+j*.048),z+Math.cos(a)*spread);
        branch(new THREE.Vector3(x,h*(.29+j*.05),z),tip,.011*h);
        const scale = h*(.45+random()*.15);
        for (let k=0; k<3; k++) {
          transform.position.copy(tip);
          transform.rotation.set(k === 2 ? 1.28 : random()*.45-.2,a+k*1.57,random()*.4-.2,'YXZ');
          transform.scale.set(scale,scale*.85,1);
          transform.updateMatrix();
          leaves.setMatrixAt(leafIndex,transform.matrix);
          leaves.setColorAt(leafIndex++,tint.clone().multiplyScalar(.77+j*.072));
        }
      }
    }
    group.add(limbs,leaves);
  }

  function placard(group, x, y, z, width, height, yaw, paint) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = Math.round(canvas.width*height/width);
    const ctx = canvas.getContext('2d');
    const map = new THREE.CanvasTexture(canvas);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(width,height),
      new THREE.MeshBasicMaterial({map}));
    face.position.set(x,y,z);
    face.rotation.y = yaw;
    group.add(face);
    function repaint(draw) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      draw(ctx,canvas.width,canvas.height);
      ctx.restore();
      map.needsUpdate = true;
    }
    if (paint) repaint(paint);
    return repaint;
  }

  function framedPrints(group, prints) {
    for (const [n,{at,y,yaw}] of prints.entries()) {
      const side = n%2 ? 1 : -1;
      const random = randomSequence(side>0 ? 49 : 12);
      placard(group,at[0],y,at[1],1.55,.88,yaw,(ctx,w,h) => {
        ctx.fillStyle = '#432e20';
        ctx.fillRect(0,0,w,h);
        ctx.fillStyle = '#b69d71';
        ctx.fillRect(10,10,w-20,h-20);
        ctx.fillStyle = '#d8cdb4';
        ctx.fillRect(14,14,w-28,h-28);
        ctx.beginPath();
        ctx.rect(31,31,w-62,h-62);
        ctx.clip();
        const sky = ctx.createLinearGradient(0,31,0,175);
        sky.addColorStop(0,side>0?'#567d8b':'#946344');
        sky.addColorStop(1,'#f4d9a8');
        ctx.fillStyle = sky;
        ctx.fillRect(0,0,w,h);
        ctx.fillStyle = '#fff0c7';
        ctx.beginPath();
        ctx.arc(side>0?329:145,111,31,0,Math.PI*2);
        ctx.fill();
        for (const [i,color] of ['#a89f82','#788a81','#496666','#243f44'].entries()) {
          const phase = random()*6;
          ctx.fillStyle = color;
          for (let x=30;x<w-30;x++) {
            const y = 124+31*i+24*Math.sin(phase+x*.024)+9*Math.sin(phase+x*.071)+random()*6;
            ctx.fillRect(x,y,1,h-y);
            if (i<2 || random()>.14) continue;
            const size = 7+random()*(i===3 ? 56 : 22);
            ctx.beginPath();
            ctx.moveTo(x-size*.18,y+7);
            ctx.lineTo(x,y-size);
            ctx.lineTo(x+size*.18,y+7);
            ctx.fill();
          }
        }
        ctx.fillStyle = 'rgba(235,225,191,.14)';
        for (let i=0;i<5200;i++) ctx.fillRect(random()*w,random()*h,2,1);
      });
    }
  }

  function tavernSigns(parent, {x:signX,z:signZ,yaw:signYaw}) {
    const group = new THREE.Group();
    group.position.set(signX,0,signZ);
    group.rotation.y = signYaw;
    parent.add(group);
    for (const side of [-1,1]) {
      placard(group,side*.12,2.5,0,3.95,1.46,side*Math.PI/2,(ctx,w,h) => {
        ctx.fillStyle = '#eee5c8';
        ctx.fillRect(0,0,w,h);
        ctx.strokeStyle = '#305163';
        ctx.lineWidth = 5;
        ctx.strokeRect(8,8,w-16,h-16);
        ctx.fillStyle = '#a33b29';
        ctx.font = 'italic bold 35px Georgia';
        ctx.fillText(side<0 ? 'Welcome to' : 'You are leaving',w/2,42);
        ctx.fillStyle = '#234455';
        ctx.font = '900 62px Arial';
        ctx.fillText('TSAR TAVERNS',w/2,106,w-40);
        ctx.font = 'bold 22px monospace';
        ctx.fillText('★    TEST SITE  01    ★',w/2,h-30);
      });
    }
    placard(group,.08,1.35,0,1.47,.86,Math.PI/2,(ctx,w,h) => {
      ctx.fillStyle = '#303537';
      ctx.fillRect(0,0,w,h);
      ctx.fillStyle = '#edc04e';
      ctx.font = '900 68px Arial';
      ctx.fillText('CAUTION',w/2,75);
      ctx.fillStyle = '#f6ecda';
      ctx.font = 'bold 52px monospace';
      ctx.fillText('LIVE RANGE',w/2,158);
      ctx.fillText('BEYOND GATE',w/2,225);
    });
    const clock = placard(parent,-20,15.6,-51.8,4.32,2.12,0);
    const population = placard(group,-.08,1.35,0,1.47,.86,-Math.PI/2);
    let lastTime, lastCount;
    return (time, combatants) => {
      const seconds = Math.floor(Math.max(0,time));
      if (seconds !== lastTime) {
        lastTime = seconds;
        const timer = isFinite(seconds)
          ? Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0') : '∞';
        clock((ctx,w,h) => {
          ctx.fillStyle = '#10151a';
          ctx.fillRect(0,0,w,h);
          ctx.fillStyle = '#ede4cf';
          ctx.font = 'bold 33px monospace';
          ctx.fillText('MATCH TIME', w/2, 42);
          ctx.fillStyle = '#ff623d';
          ctx.shadowBlur = 16;
          ctx.shadowColor = '#ff3f16';
          ctx.font = 'bold 147px monospace';
          ctx.fillText(timer,w/2,h*.63,w-30);
        });
      }
      let count = 0;
      for (const actor of combatants) if (actor.alive) count++;
      if (count !== lastCount) {
        lastCount = count;
        population((ctx,w,h) => {
          ctx.fillStyle = '#191f22';
          ctx.fillRect(0,0,w,h);
          ctx.fillStyle = '#eee5c8';
          ctx.font = 'bold 55px Arial';
          ctx.fillText('POPULATION',w/2,58);
          ctx.fillStyle = '#ffbc40';
          ctx.font = 'bold 174px monospace';
          ctx.fillText(String(count).padStart(2,'0'),w/2,194);
        });
      }
    };
  }

  // Lattice masts sit beyond the playable dunes. All four structures share
  // one instance buffer, including the cable runs and crown platforms.
  function oilField(group) {
    const parts=[];
    const iron=0x493c35, rust=0x91432a, cream=0xcaba90, rail=0xcd8a38;
    const up=new THREE.Vector3(0,1,0);
    for (const [cx,cz,scale] of [[41,24,1.06],[67,-35,.92],[-36,48,.72],[-12,-59,1.2]]) {
      const point=(x,y,z)=>new THREE.Vector3(cx+x*scale,y*scale,cz+z*scale);
      function beam(a,b,width,color,depth=width){
        const axis=b.clone().sub(a);
        const size=new THREE.Vector3(width*scale,axis.length(),depth*scale);
        parts.push([new THREE.Matrix4().compose(a.lerp(b,.5),
          new THREE.Quaternion().setFromUnitVectors(up,axis.normalize()),size),color]);
      }
      function deck(y,width,h,color){
        beam(point(0,y-h/2,0),point(0,y+h/2,0),width,color);
      }
      deck(2,10,4,iron);
      deck(4,11,.5,rust);
      deck(20,5,.42,cream);
      deck(28,3.8,.6,rust);
      deck(29,1.8,1.4,iron);
      for(let face=0;face<4;face++){
        const sign=face<2?1:-1;
        const side=(x,y,z)=>face%2?point(sign*x,y,sign*z):point(sign*z,y,-sign*x);
        const edge=(n,k)=>side(k*(4-n*.38),4+3*n,4-n*.38);
        beam(edge(0,-1),edge(8,-1),.27,iron);
        for(let n=0;n<8;n++){
          const paint=n<5?iron:n===6?cream:rust;
          beam(edge(n,-1),edge(n,1),.17,paint);
          beam(edge(n,-1),edge(n+1,1),.115,paint);
          beam(edge(n,1),edge(n+1,-1),.1,paint);
        }
        beam(side(-1.85,29,1.85),side(1.85,29,1.85),.075,rail);
        beam(side(-1.85,28,1.85),side(-1.85,29,1.85),.09,rail);
        beam(edge(7,-1),side(-10,0,10),.044,iron);
        beam(side(.34,4,.34),side(.34,28,.34),.074,iron);
      }
    }
    const masts=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshLambertMaterial(),parts.length);
    parts.forEach(([matrix,color],i)=>{
      masts.setMatrixAt(i,matrix);
      masts.setColorAt(i,new THREE.Color(color));
    });
    group.add(masts);
  }

  // Shipboard cargo derricks. Keep both jibs and their rigging outside the yard.
  function deckCranes(group) {
    const parts = [];
    const gold = 0xc78839, steel = 0x303841, ivory = 0xe0d8c0;
    const up = new THREE.Vector3(0,1,0);
    for (const side of [-1,1]) {
      const point = (x,y,z) => new THREE.Vector3(side*(x-9),y,side*(z+29));
      function beam(a,b,width,depth,color) {
        const direction = b.clone().sub(a);
        const size = new THREE.Vector3(width,direction.length(),depth);
        const rotation = new THREE.Quaternion().setFromUnitVectors(up,direction.normalize());
        const matrix = new THREE.Matrix4().compose(a.lerp(b,.5),rotation,size);
        parts.push({matrix,color});
      }
      function block(x,y,z,w,h,d,color) {
        beam(point(x,y-h/2,z),point(x,y+h/2,z),w,d,color);
      }
      block(0,5,0,3,10,3,ivory);
      block(0,10,0,4,.65,4,steel);
      block(-1,12,0,5,3.4,3.5,gold);
      for (let i=0;i<7;i++) block(-2.6+i*.4,12,-1.78,.19,1.5,.08,steel);
      block(1,13,-1.8,2.4,2.6,1.6,ivory);
      block(1,13.3,-1.8,2.46,1.55,1.66,steel);
      block(1,14.4,-1.8,2.75,.2,1.95,gold);
      const rise = side === 1 ? .35 : .19;
      const jib = (i,h,z) => point(i*2,11+i*2*rise+h,z);
      for (const z of [-.8,.8]) {
        for (const x of [-3,.6]) beam(point(x,13,z),point(-1,21,z),.38,.38,gold);
        for (const i of [6,11]) beam(point(-1,21,z),jib(i,1.5,z),.075,.075,steel);
        for (const h of [0,1.5]) beam(jib(0,h,z),jib(11,h,z),.26,.26,gold);
        for (let i=0;i<11;i++) {
          beam(jib(i,i%2*1.5,z),jib(i+1,(i+1)%2*1.5,z),.15,.15,gold);
        }
        beam(jib(11,0,z),point(22,9,z*.35),.064,.064,steel);
      }
      block(-1,21,0,.9,.9,2.3,ivory);
      block(22,11.75+22*rise,0,.9,1.95,2.2,ivory);
      block(22,9,0,.82,1.1,.82,steel);
      block(22,8.8,0,.86,.38,.86,gold);
      for (let i=0;i<9;i++) {
        const hook = a => point(22+.41*Math.sin(a),8+.41*Math.cos(a),0);
        beam(hook(i*.56),hook((i+1)*.56),.16,.16,steel);
      }
    }
    const cranes = new THREE.InstancedMesh(new THREE.BoxGeometry(),
      new THREE.MeshLambertMaterial(),parts.length);
    parts.forEach(({matrix,color},i) => {
      cranes.setMatrixAt(i,matrix);
      cranes.setColorAt(i,new THREE.Color(color));
    });
    group.add(cranes);
  }

  function officeSigns(group, map) {
    function sign(x,z,yaw,number,label) {
      placard(group,x,2.58,z,1.66,.37,yaw,(ctx,w,h) => {
        ctx.fillStyle = '#212c31';
        ctx.fillRect(0,0,w,h);
        ctx.fillStyle = number ? '#e9ad48' : '#216549';
        ctx.fillRect(5,5,number ? 108 : w-10,h-10);
        ctx.font = '900 65px Arial';
        if (number) {
          ctx.fillStyle = '#1b2123';
          ctx.fillText(number,58,h/2+3);
        }
        ctx.fillStyle = '#fff5df';
        ctx.fillText(label,number ? 309 : 256,h/2+3,number ? 364 : 470);
      });
    }
    for (const spec of map.signs) sign(...spec);
    // A stopped clock hanging in reception.
    placard(group,map.clock[0],2.3,map.clock[1],.5,.5,map.clock[2],(ctx,w,h) => {
      ctx.fillStyle = '#252c30';
      ctx.fillRect(0,0,w,h);
      ctx.translate(256,256);
      ctx.fillStyle = '#ddd6bf';
      ctx.beginPath();
      ctx.arc(0,0,235,0,Math.PI*2);
      ctx.fill();
      ctx.fillStyle = '#15181c';
      for (let i=0;i<60;i++) {
        ctx.fillRect(-5,-224,10,i%5 ? 15 : 44);
        ctx.rotate(Math.PI/30);
      }
      ctx.rotate(-1.02);
      ctx.fillRect(-14,-126,28,143);
      ctx.rotate(2.22);
      ctx.fillRect(-9,-190,18,205);
    });
  }

  // Paint the paper flush against the actual hit surface, leaving enough
  // clearance for the pooled marks to remain visible on top of the print.
  function rangeTargets(group, targets) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 768;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#c5b995';
    ctx.fillRect(0,0,512,768);
    ctx.strokeStyle = '#544c3f';
    ctx.lineWidth = 4;
    ctx.strokeRect(12,12,488,744);
    ctx.fillStyle = '#262b2e';
    ctx.beginPath();
    ctx.moveTo(66,680);
    ctx.lineTo(66,265);
    ctx.lineTo(192,206);
    ctx.lineTo(177,80);
    ctx.lineTo(216,44);
    ctx.lineTo(296,44);
    ctx.lineTo(335,80);
    ctx.lineTo(320,206);
    ctx.lineTo(446,265);
    ctx.lineTo(446,680);
    ctx.fill();
    ctx.strokeStyle = '#e0d9bf';
    ctx.lineWidth = 3;
    for (let i=1;i<=5;i++) {
      ctx.beginPath();
      ctx.ellipse(256,413,i*34,i*40,0,0,Math.PI*2);
      if (i===1) {
        ctx.fillStyle = '#d05423';
        ctx.fill();
      }
      ctx.stroke();
    }
    ctx.fillStyle = '#383530';
    ctx.font = 'bold 28px monospace';
    ctx.fillText('BW  /  PRACTICE     05',64,730);
    const geometry = new THREE.PlaneGeometry(.94,1.41);
    const material = new THREE.MeshLambertMaterial({map:new THREE.CanvasTexture(canvas)});
    function paper(x,y,z,yaw) {
      const mesh = new THREE.Mesh(geometry,material);
      mesh.position.set(x,y,z);
      mesh.rotation.y = yaw;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    for (const target of targets) paper(...target);
  }

  function build(scene, mapId, map) {
    const group = new THREE.Group();
    group.name = 'arena-horizon';
    if (mapId === 'freightlock') deckCranes(group);
    if (mapId === 'derrickdunes') oilField(group);
    if (['tsartaverns','derrickdunes','chinooksrest'].includes(mapId)) {
      ridges(group, mapId, scene.fog.color);
    }
    if (mapId === 'tsartaverns') {
      framedPrints(group, map.prints);
      kitchenGardens(group, map.beds);
      grove(group, map.trees);
    }
    if (mapId === 'breachworks') {
      rangeTargets(group, map.targets);
      grove(group, [[21,28,10],[22,-24,11],[-21,30,9],[-22,-26,11],[8,38,12],[-9,40,10],[-12,-39,9]]);
    }
    if (mapId === 'deadlease') officeSigns(group, map);
    scene.add(group);
    if (mapId === 'tsartaverns') return tavernSigns(group, map.sign);
  }

  // Aerial-only district. Leave the centre and the flight path of the
  // retreating camera clear. All buildings and street furniture share a draw.
  function district(B,mapId) {
    const group=new THREE.Group();
    group.name=mapId+'-district';
    const random=randomSequence(mapId==='deadlease'?731:319);
    const office=mapId==='deadlease', desert=mapId==='chinooksrest';
    const palette=desert?[0x967854,0xc19768,0xb49371,0xd3ab7a]:
      office?[0x8d8276,0x717b80,0x797879,0x9a928a]:[0x5d696d,0x64655e,0x7c817b];
    const asphalt=desert?0x987959:0x494d4e;
    const roof=desert?0xb49670:0x97968f;
    const glass=desert?0x5d4836:0x394950;
    const kit=new MapKit(group,[]);
    kit.trim(group,add=>{
      const block=(x,y,z,w,h,d,c)=>add(x*B,y*B,z*B,w*B,h*B,d*B,c);
      for(let i=-5;i<=5;i++) {
        const line=i*2.6+1.3;
        block(line,0,0,.21,.002,26,asphalt);
        block(0,-.0005,line,26,.002,.21,asphalt);
        if(!desert) for(let j=-40;j<40;j++) {
          block(line,.002,j*.31,.008,.002,.112,0xc2b79a);
          block(j*.31,.002,line,.112,.002,.008,0xc2b79a);
        }
      }
      for(let i=-5;i<=5;i++) for(let j=-4;j<=3;j++) {
        if(!i&&!j) continue;
        const x=i*2.6,z=j*2.6;
        if(random()<(desert ? .35 : .16)) continue;
        block(x,-.0004,z,2.23,.002,2.23,desert?0xab8862:0x666968);
        const count=desert?3:2;
        for(let u=0;u<count;u++) for(let v=0;v<count;v++) {
          if(random()<.24) continue;
          const a=x+((u+.5)/count-.5)*2,b=z+((v+.5)/count-.5)*2;
          const w=(.55+random()*.4)*2/count,d=(.59+random()*.36)*2/count;
          const floors=1+Math.floor(random()*(office?7:desert?3:2));
          const h=floors*(desert ? .068 : office ? .094 : .17);
          const wall=palette[Math.floor(random()*palette.length)];
          block(a,h/2,b,w,h,d,wall);
          block(a,h,b,w+.013,.021,d+.013,roof);
          block(a+w*.19,h+.04,b-d*.19,w*.27,.07,d*.28,wall);
          block(a,h*.45,b+d*.51,w*.22,h*.9,.012,glass);
          for(let f=0;f<floors;f++) {
            const y=h*(f+.6)/floors;
            block(a,y,b+d*.5,w*.84,.026,.009,glass);
            block(a-Math.sign(a)*w*.5,y,b,.009,.026,d*.76,glass);
          }
          if(!desert) for(let n=0;n<3;n++)
            block(a-w*.34+n*.08,h+.015,b+d*.22,.053,.023,.079,0x525858);
        }
      }
    });
    return group;
  }

  function mesas(group,B,oil) {
    const random=randomSequence(oil?525:731);
    const xyz=[], rgb=[], triangles=[];
    const sides=28;
    const strata=[[0,1.25,0xad805b],[.19,.85,0xbc8d64],[.3,.66,0x985c3c],
      [.42,.61,0x87553c],[.46,.63,0xaf7651],[.88,.52,0xa06946],
      [.94,.54,0x80492e],[1,.49,0xc39162],[1,0,0xc39162]];
    for(let n=0;n<27;n++) {
      const angle=2*Math.PI*(n+random()*.5)/27;
      const distance=B*((oil?11:7)+random()*3);
      const x=Math.sin(angle)*distance,z=Math.cos(angle)*distance;
      const height=B*(.55+random()*1.33);
      const width=B*(.68+random()*1.48);
      const cuts=Array.from({length:sides},()=>.84+random()*.26);
      strata.forEach(([y,r,color],level)=>{
        const tint=new THREE.Color(color);
        const start=xyz.length/3;
        for(let j=0;j<sides;j++) {
          const a=j*2*Math.PI/sides;
          const radius=r*width*cuts[j];
          xyz.push(x+Math.sin(a)*radius,y*height*(1+.032*Math.cos(4*a))-.12,
            z+Math.cos(a)*radius*.72);
          rgb.push(tint.r,tint.g,tint.b);
          if(!level) continue;
          const u=start+j,v=start+(j+1)%sides;
          triangles.push(u-sides,v-sides,u,v-sides,v,u);
        }
      });
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
    geometry.setIndex(triangles);
    geometry.computeVertexNormals();
    group.add(new THREE.Mesh(geometry,new THREE.MeshLambertMaterial({vertexColors:true})));
  }

  return { build, district, mesas };
})();
