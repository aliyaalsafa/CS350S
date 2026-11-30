// Verify failed graph assets leave a usable mode switch, without editing real assets.
// PLAYWRIGHT=/path/to/playwright-core node eval/graph_cells_failure.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');
const origin = process.env.DEMO_ORIGIN ?? 'http://127.0.0.1:8000';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
try {
  for (const failure of ['missing', 'stale']) {
    const context = await browser.newContext(), page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/cells_graph.json', route => route.fulfill(failure === 'missing'
      ? { status: 404, body: 'missing' }
      : { status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, mapSha256: 'wrong' }) }));
    await page.goto(`${origin}/demo/?map=stanford&partition=graph&from=main+quad&to=downtown+palo+alto`);
    await page.waitForFunction(() => /unavailable|do not match/.test(document.getElementById('readout').textContent), null, { timeout: 20000 });
    assert.equal(await page.locator('#balanced').isEnabled(), true);
    await page.locator('#balanced').click();
    await page.waitForFunction(() => !document.getElementById('drive').disabled, null, { timeout: 120000 });
    assert.ok(await page.locator('#ride').getAttribute('d'));
    assert.ok(!(await page.url()).includes('partition=graph'));
    assert.deepEqual(errors, []);
    console.log(`${failure} asset: useful error, balanced-mode recovery, route restored`);
    await context.close();
  }
} finally { await browser.close(); }
