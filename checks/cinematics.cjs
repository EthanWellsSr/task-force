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
          for (const time of [2.6,4,6.2,9,14.8]) {
            while (c.t < time-.0001) updateNukeCine(Math.min(.05,time-c.t));
            renderer.render(scene,camera);
            phases.push(c.cloud ? 'plume' : c.bomb ? 'drop' : 'approach');
            if (!c.cloud) continue;
            const {group,volume,surge} = c.cloud;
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
