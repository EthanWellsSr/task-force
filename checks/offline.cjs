// Run with Node and Playwright. No web server is required.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_REQUIRE || 'playwright');

async function checkFileLaunch(browser, root) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
  const cards = page.locator('.map-card');
  assert.strictEqual(await cards.count(), 6);
  const previews = await page.locator('.map-art').evaluateAll(elements => Promise.all(
    elements.map(async element => {
      const url = getComputedStyle(element).backgroundImage.match(/url\("(.+?)"\)/)[1];
      const image = new Image();
      image.src = url;
      await image.decode();
      return url;
    })
  ));
  assert.strictEqual(new Set(previews).size, 6);
  await page.click('#btnSettings');
  await page.selectOption('#setTimeLimit', '300');
  await page.click('[aria-controls="bindOptions"]');
  await page.locator('.keybind-btn').first().click();
  await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('#settingsScreen'));
  await page.keyboard.press('Escape');
  assert.match(await page.innerText('#matchRules'), /5 min/i);
  await page.click('#btnClasses');
  await page.click('[aria-controls="gearKit"]');
  assert.ok(await page.isVisible('#streakList'));
  await page.keyboard.press('Escape');
  await page.click('label:has(input[value="gungame"])');
  await cards.first().click();
  assert.strictEqual(await page.locator('.ladder [aria-current]').count(), 1);
  assert.strictEqual(await page.locator('.spawn-class').count(), 0);
  await page.keyboard.press('Escape');
  await page.click('label:has(input[value="tdm"])');
  await page.setViewportSize({ width: 390, height: 844 });
  await cards.last().click();
  await page.locator('.spawn-class').nth(1).click();
  assert.ok(await page.isVisible('#spawnClasses dd'));
  assert.ok(await page.evaluate(() => {
    const screen = document.getElementById('spawnScreen');
    return screen.scrollWidth <= screen.clientWidth && screen.querySelector("h2").getBoundingClientRect().top + screen.scrollTop >= 0;
  }));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.click('#btnDeploy');
  assert.ok(await page.isVisible('#hud'));
  assert.deepStrictEqual(errors, []);
  await page.close();
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE });
  try {
    await checkFileLaunch(browser, path.resolve(__dirname, '..'));
    console.log('Offline launch and deployment passed.');
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
