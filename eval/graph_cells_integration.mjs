// Cross-mode traffic preservation and graph rendering. No application files written.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const origin = process.env.DEMO_ORIGIN ?? 'http://127.0.0.1:8000';
try {
  for (const [map, from, to] of [['stanford', 'main quad', 'downtown palo alto'], ['bayarea', 'ferry building', 'oracle park']]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.__trips = []; window.__ready = []; window.__streetFrames = []; window.__mapWidth = 0;
      const Original = Worker;
      window.Worker = function (...args) {
        const w = new Original(...args);
        if (String(args[0]).includes('engine.js')) w.addEventListener('message', ({ data: m }) => {
          if (m.type === 'trip') window.__trips.push(m);
          if (m.type === 'ready') window.__ready.push(m);
          if (m.type === 'meta') window.__mapWidth = m.width;
        });
        if (String(args[0]).includes('streets.js')) w.addEventListener('message', ({ data: m }) => window.__streetFrames.push(m.rect));
        return w;
      };
    });
    await page.goto(`${origin}/demo/?${new URLSearchParams({ map, from, to, partition: 'graph' })}`);
    const routed = () => page.waitForFunction(() => !document.getElementById('drive').disabled, null, { timeout: 120000 });
    await routed();
    const original = await page.evaluate(() => window.__trips.at(-1)); assert.ok(original.found);
    await page.locator('#mode-report').click();
    const point = await page.evaluate(() => {
      const path = document.getElementById('ride'), p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(document.getElementById('map').getScreenCTM());
      return [p.x, p.y];
    });
    await page.mouse.click(...point);
    await page.waitForFunction(() => document.getElementById('update-note').textContent.includes('Latest traffic received'), null, { timeout: 15000 });
    const congested = await page.evaluate(() => window.__trips.at(-1)), jam = await page.locator('#jam').getAttribute('d');
    assert.ok(jam); assert.ok(congested.bestCost > original.bestCost);
    for (const kind of ['balanced', 'graph']) {
      const before = await page.evaluate(() => window.__ready.length);
      await page.locator(`#${kind}`).click();
      await page.waitForFunction(n => window.__ready.length > n, before, { timeout: 120000 }); await routed();
      const trip = await page.evaluate(() => window.__trips.at(-1));
      assert.ok(trip.found); assert.equal(trip.bestCost, congested.bestCost, 'same server traffic after mode switch');
      assert.equal(await page.locator('#jam').getAttribute('d'), jam);
    }
    await page.locator('#clear').click();
    await page.waitForFunction(() => document.getElementById('update-note').textContent.includes('Latest traffic received'), null, { timeout: 15000 });
    assert.equal((await page.evaluate(() => window.__trips.at(-1))).bestCost, original.bestCost);
    await page.locator('#mode-route').click();
    await page.locator('#zoom-in').click(); await page.locator('#zoom-in').click();
    await page.waitForFunction(() => window.__streetFrames.at(-1)?.[2] < window.__mapWidth, null, { timeout: 15000 });
    const box = await page.locator('#map').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 40, { steps: 8 }); await page.mouse.up();
    const frames = await page.evaluate(() => window.__streetFrames.length);
    await page.locator('#zoom-reset').click();
    await page.waitForFunction(n => window.__streetFrames.length > n && window.__streetFrames.at(-1)[2] === 1.5 * window.__mapWidth, frames, { timeout: 15000 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    if (process.env.DEMO_SCREENSHOT_DIR) {
      mkdirSync(process.env.DEMO_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: `${process.env.DEMO_SCREENSHOT_DIR}/${map}-graph-final.png` });
    }
    assert.deepEqual(errors, []);
    console.log(`${map}: live traffic survives graph/balanced switches; clear restores costs; pan/zoom renders`);
    await context.close();
  }
} finally { await browser.close(); }
