// Optional real-browser integration check. Start the local HTTP server first.
// PLAYWRIGHT=/path/to/playwright-core node eval/demo_smoke.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');
const origin = process.env.DEMO_ORIGIN ?? 'http://127.0.0.1:8000';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
try {
  for (const [map, from, to] of [
    ['stanford', 'main quad', 'downtown palo alto'],
    ['bayarea', 'ferry building', 'oracle park'],
  ]) {
    if (process.env.DEMO_MAP && process.env.DEMO_MAP !== map) continue;
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('crash', () => console.error(`${map}: browser page crashed`));
    await page.addInitScript(() => {
      window.__engineEvents = [];
      const OriginalWorker = window.Worker;
      window.Worker = function (...args) {
        const worker = new OriginalWorker(...args);
        if (String(args[0]).includes('engine.js')) worker.addEventListener('message', ({ data }) => {
          if (['trip', 'tick', 'traffic', 'ready', 'query'].includes(data.type)) window.__engineEvents.push(data);
        });
        return worker;
      };
    });
    const partition = process.env.DEMO_PARTITION ?? 'balanced';
    const params = new URLSearchParams({ map, from, to, partition });
    await page.goto(`${origin}/demo/?${params}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__engineEvents.some(e => e.type === 'trip'), null, { timeout: 120000 });
    const initial = await page.evaluate(() => {
      const events = window.__engineEvents, trip = events.find(e => e.type === 'trip');
      return { found: trip.found, K: +document.getElementById('k').value,
        roads: events.filter(e => e.type === 'query' && e.db === 'roads').length,
        traffic: events.filter(e => e.type === 'query' && e.db === 'traffic').length,
        path: document.getElementById('ride').getAttribute('d') };
    });
    assert.ok(initial.found, `${map}: landmark route exists`);
    assert.equal(initial.roads, initial.K);
    assert.equal(initial.traffic, initial.K);
    assert.equal(await page.locator('#fetched .cell').first().evaluate(e => e.tagName.toLowerCase()), partition === 'graph' ? 'path' : 'rect');
    const clickRoute = async () => {
      const point = await page.evaluate(() => {
        const path = document.getElementById('ride');
        const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(document.getElementById('map').getScreenCTM());
        return { x: p.x, y: p.y };
      });
      await page.mouse.click(point.x, point.y);
    };
    await page.locator('#mode-report').click();
    await clickRoute();
    await page.waitForFunction(() => document.getElementById('update-note').textContent.includes('Reported 6×'), null, { timeout: 10000 });
    assert.ok(await page.locator('#jam').getAttribute('d'));
    await page.waitForFunction(() => document.getElementById('update-note').textContent.includes('Latest traffic received'), null, { timeout: 15000 });
    const checkBeforeClear = await page.evaluate(() => window.__engineEvents.filter(e => e.type === 'trip' && e.check).at(-1).check);
    await page.locator('#clear').click();
    await page.waitForFunction(() => document.getElementById('jam').getAttribute('d') === '', null, { timeout: 10000 });
    await page.waitForFunction(n => window.__engineEvents.some(e => e.type === 'trip' && e.check > n), checkBeforeClear, { timeout: 15000 });
    assert.equal(await page.locator('#ride').getAttribute('d'), initial.path, `${map}: clearing restores the original route`);
    await page.locator('#mode-route').click();
    await page.locator('#drive').click();
    await page.waitForFunction(() => window.__engineEvents.filter(e => e.type === 'tick').length >= 2, null, { timeout: 15000 });
    const counts = await page.evaluate(() => window.__engineEvents.filter(e => e.type === 'tick').map(e => e.queries));
    assert.ok(counts.every(n => n === Math.min(8, initial.K)));
    await page.locator('#drive').click(); // return to an open route
    await page.waitForFunction(() => !document.getElementById('drive').disabled, null, { timeout: 15000 });
    if (map === 'stanford') {
      await page.locator('#grid').click();
      await page.waitForFunction(() => /is-on/.test(document.getElementById('grid').className) && !document.getElementById('drive').disabled, null, { timeout: 120000 });
      await page.locator('#balanced').click();
      await page.waitForFunction(() => /is-on/.test(document.getElementById('balanced').className) && !document.getElementById('drive').disabled, null, { timeout: 120000 });
    }
    if (partition === 'graph') {
      if (map === 'stanford') {
        await page.locator('#graph').click();
        await page.waitForFunction(() => !document.getElementById('drive').disabled, null, { timeout: 120000 });
        const cached = await page.evaluate(() => window.__engineEvents.filter(e => e.type === 'ready').at(-1));
        assert.equal(cached.kind, 'graph'); assert.equal(cached.hintFrom, 'cache');
      }
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__engineEvents.some(e => e.type === 'trip'), null, { timeout: 120000 });
      const ready = await page.evaluate(() => window.__engineEvents.find(e => e.type === 'ready'));
      assert.equal(ready.kind, 'graph'); assert.equal(ready.hintFrom, 'cache'); assert.ok(ready.partitionBytes > 0);
      assert.equal(ready.shapes.paths.length, ready.count);
    }
    if (process.env.DEMO_SCREENSHOT_DIR) {
      mkdirSync(process.env.DEMO_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: join(process.env.DEMO_SCREENSHOT_DIR, `${map}-${partition}.png`) });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth);
    if (process.env.DEMO_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.DEMO_SCREENSHOT_DIR, `${map}-${partition}-mobile.png`) });
    assert.deepEqual(errors, [], `${map}: no browser errors`);
    console.log(`${map}: route, scheduled slowdown/clear, drive budget, ${map === 'stanford' ? 'partition changes, ' : ''}mobile layout passed`);
    await context.close();
  }
} finally {
  await browser.close();
}
