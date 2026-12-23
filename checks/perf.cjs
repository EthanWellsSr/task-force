// Measure frame pacing during a live TDM match with bots.
// Usage: CHROME_EXECUTABLE=/usr/bin/google-chrome-stable \
//        PLAYWRIGHT_REQUIRE=playwright-core node checks/perf.cjs [seconds] [mode]
//   mode "full" (default): real render; report frame + render times.
//   mode "js": renderer.render stubbed to noop; isolates main-thread JS cost,
//   which is what code-level optimizations actually move on this software-GL box.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright');

(async () => {
  const seconds = Number(process.argv[2] || 20);
  const mode = process.argv[3] || 'full';
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
  await page.evaluate(() => { MAIN.startMatch('breachworks', 'tdm'); DEBUG.deploy(); });
  // let the match warm up (bots pathing, effects pooling)
  await page.waitForTimeout(3000);
  const stats = await page.evaluate(async ({ seconds, mode }) => {
    // In "js" mode, stub the renderer so frame pacing reflects main-thread JS
    // only; in "full" mode, time render separately from everything else.
    const G = DEBUG.G;
    let renderMs = 0, frames = 0;
    if (mode === 'js') {
      G.renderer.render = () => {};
    } else {
      const render = G.renderer.render.bind(G.renderer);
      G.renderer.render = (scene, camera) => {
        const t = performance.now();
        render(scene, camera);
        renderMs += performance.now() - t;
        frames++;
      };
    }
    const samples = [];
    const t0 = performance.now();
    await new Promise(resolve => {
      let prev = t0;
      function tick() {
        const now = performance.now();
        samples.push(now - prev);
        prev = now;
        if (now - t0 < seconds * 1000) requestAnimationFrame(tick);
        else resolve();
      }
      requestAnimationFrame(tick);
    });
    const sorted = samples.slice().sort((a, b) => a - b);
    const sum = samples.reduce((a, b) => a + b, 0);
    return {
      mode,
      frames: samples.length,
      meanMs: +(sum / samples.length).toFixed(2),
      p50Ms: +sorted[samples.length >> 1].toFixed(2),
      p95Ms: +sorted[Math.floor(samples.length * 0.95)].toFixed(2),
      fps: +(samples.length / seconds).toFixed(1),
      renderMeanMs: +(renderMs / Math.max(frames, 1)).toFixed(2),
    };
  }, { seconds, mode });
  await browser.close();
  assert.deepEqual(errors, [], 'page errors during perf run');
  console.log('perf ' + JSON.stringify(stats));
})().catch(e => { console.error(e); process.exit(1); });
