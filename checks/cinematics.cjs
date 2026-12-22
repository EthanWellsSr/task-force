// Run with the same Chrome and Playwright environment as checks/offline.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright');

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE });
  try {
    const page = await browser.newPage({ viewport: {width:960,height:540} });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type()==='error') errors.push(msg.text()); });
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
    for (const id of await page.evaluate(() => Object.keys(MAPS))) {
      for (const win of [true,false]) {
        const result = await page.evaluate(({id,win}) => {
          MAIN.startMatch(id,'tdm');
          const {scene,camera,renderer,colliders,scores} = DEBUG.G;
          const snapshot = () => JSON.stringify([scores,colliders.length,camera.far,scene.fog.near,scene.fog.far]);
          const before = snapshot();
          DEBUG.startNukeCinematic(win);
          const c = DEBUG.cine();
          const phases = [];
          const originals=[];
          const vehicles=[];
          for(const root of DEBUG.G.map.structures) {
            root.traverse(m=>{ if(m.isMesh) originals.push([m,m.material,m.customDepthMaterial]); });
            if(root.userData.vehicleHeight) vehicles.push([root,root.position.clone(),root.quaternion.clone()]);
          }
          let previous=0, displaced=false;
          const cargo=c.diorama.getObjectByName('freightlock-fore-aft-cargo');
          const pumps=c.diorama.userData.oilPumpBeams;
          const valid=(ok,message)=>{if(!ok) throw Error(id+' '+message);};
          for (const time of [2.6,4,6.2,9,14.8]) {
            while (c.t < time-.0001) updateNukeCine(Math.min(.05,time-c.t));
            renderer.render(scene,camera);
            phases.push(c.cloud ? 'plume' : c.bomb ? 'drop' : 'approach');
            if (!c.cloud) continue;
            const {group,volume,surge} = c.cloud;
            const panels=c.diorama.getObjectByName('falling-panels');
            valid(panels.count>=previous && panels.count<=960,'debris budget');
            valid(panels.instanceMatrix.array.every(Number.isFinite),'nonfinite debris');
            previous=panels.count;
            if(vehicles.some(([mesh,start])=>mesh.position.distanceTo(start)>.1)) displaced=true;
            if(time===14.8) {
              valid(previous>0,'no panels released');
              valid(!vehicles.length || displaced,'vehicles stayed still');
              if(cargo) {
                valid(cargo.children.some(m=>!m.visible),'no cargo shifted');
                valid(cargo.children.some(m=>m.visible && m.position.y<3),'bottom cargo lost');
              }
              if(pumps) {
                valid(pumps.some(p=>p.stopT!==undefined),'no pump stopped');
                valid(pumps.some(p=>p.stopT===undefined),'all pumps stopped');
                valid(pumps.every(p=>(p.stopT===undefined)===(p.arrival===undefined)),'wrong pumps stopped');
              }
            }
            if (volume.material.uniforms.age.value !== c.impactT ||
                surge.group.visible !== (c.impactT<8)) throw Error(id+' cloud timing');
            const height = c.cloudHeight*group.scale.y;
            for (const [x,y] of [[0,.01],[0,1.28],[-.52,.82],[.52,.82]]) {
              const point = new THREE.Vector3(x*height,y*height,0).add(group.position).project(camera);
              if (!(Math.max(Math.abs(point.x),Math.abs(point.y),Math.abs(point.z))<=1))
                throw Error(id+' clipped cloud at '+time);
            }
          }
          for(let i=0;i<40 && DEBUG.cine();i++) updateNukeCine(.05);
          valid(originals.every(([m,mat,depth])=>m.material===mat && m.customDepthMaterial===depth),
            'temporary damage material persisted');
          valid(vehicles.every(([m,pos,rot])=>m.position.equals(pos) && m.quaternion.equals(rot)),
            'vehicle pose persisted');
          return { phases, restored:before===snapshot() && DEBUG.G.state==='end' &&
            !DEBUG.cine() && !c.diorama.parent && c.hiddenDioramaObjects.every(o=>o.visible),
            faction:c.planeFaction };
        },{id,win});
        assert.deepEqual(result.phases,['approach','drop','plume','plume','plume']);
        assert.equal(result.restored,true,id+' did not restore scene or scores');
        assert.equal(result.faction,win?'usa':'ussr');
        assert.deepEqual(errors,[]);
        console.log(id,result.faction,'passed');
      }
    }
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });
