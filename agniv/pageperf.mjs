// How fast is the demo page? Loads it in headless Chrome and times startup and interaction.
//
//   python3 -m http.server 8000 --bind 127.0.0.1      (from the repo root)
//   PLAYWRIGHT=/path/to/node_modules/playwright-core node agniv/pageperf.mjs [--map=bayarea] [--runs=3] [--label=baseline] [--path=demo]
//
// Needs playwright-core from any checkout and a local Chrome. Appends one row per run to
// agniv/results/pageperf.csv. Timings are wall-clock on this machine, in milliseconds.
//   firstPaint    first contentful paint
//   streets       the street canvas first holds drawn pixels
//   ready         the page accepts a trip (database and hint built)
//   longTasks     main-thread tasks over 50 ms before `ready`: count, total, longest
//   trip          click origin + destination → route on screen
//   kChange       K slider moved → route on screen
//   zoomFrame     median and worst frame time over 30 wheel-zoom steps
//   panFrame      same over a 30-step drag
//   readyAgain    `ready` on a reload in the same browser profile
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, fallback) => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');
const MAP = arg('map', 'bayarea'), RUNS = +arg('runs', 3), LABEL = arg('label', 'run');
const URL = `http://127.0.0.1:${arg('port', 8000)}/${arg('path', 'demo')}/?map=${MAP}`;
const out = arg('out', join(dirname(fileURLToPath(import.meta.url)), 'results', 'pageperf.csv'));

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const rows = [];
for (let run = 0; run < RUNS; run++) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    window.__perf = { long: [], streets: null, ready: null, mapBytes: null, mapFetchMs: null };
    new PerformanceObserver(list => { for (const e of list.getEntries()) window.__perf.long.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true });
    // Streets on screen. The current page draws them in a worker (streets.js): the first
    // picture it returns for a request made after it received the street data. The old
    // page drew on a 2d canvas, where a drawn pixel can be read back directly.
    const W = window.Worker;
    let want = null, got = false;
    window.Worker = function (...args) {
      const w = new W(...args);
      if (String(args[0]).includes('engine.js')) w.addEventListener('message', ({ data: m }) => {
        // Resources fetched inside a worker are absent from the page's resource
        // timeline. Never mistake a tiny terrain manifest for the road graph.
        if (m.type === 'progress' && m.stage === 'map') window.__perf.mapBytes = m.got;
        if (m.type === 'meta') window.__perf.mapFetchMs = m.mapFetchMs ?? null;
      });
      if (!String(args[0]).includes('streets.js')) return w;
      const post = w.postMessage.bind(w);
      w.postMessage = (m, t) => { if (m.type === 'streets') got = true; else if (m.type === 'draw' && got && want === null) want = m.version; return post(m, t); };
      w.addEventListener('message', e => { if (want !== null && e.data.version >= want) window.__perf.streets ??= performance.now(); });
      return w;
    };
    const tick = () => {
      const p = window.__perf, c = document.getElementById('streets'), r = document.getElementById('readout');
      if (p.streets === null && c && c.width > 300) {
        try { const d = c.getContext('2d').getImageData(0, c.height >> 1, c.width, 1).data; for (let i = 3; i < d.length; i += 4) if (d[i]) { p.streets = performance.now(); break; } } catch {}
      }
      if (p.ready === null && r && /click the map/.test(r.textContent) && !/loading|cutting|building/.test(r.textContent)) p.ready = performance.now();
      if (p.ready === null || p.streets === null) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(URL, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__perf?.ready !== null && window.__perf?.streets !== null, null, { timeout: 120000 });
  const start = await page.evaluate(() => {
    const p = window.__perf, nav = performance.getEntriesByType('navigation')[0];
    const long = p.long.filter(([t]) => t < p.ready);
    return {
      firstPaint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN, domContentLoaded: nav.domContentLoadedEventEnd,
      mapFetchMs: p.mapFetchMs ?? NaN, mapBytes: p.mapBytes ?? NaN,
      streets: p.streets, ready: p.ready, longTasks: long.length, longTotal: long.reduce((a, [, d]) => a + d, 0), longMax: Math.max(0, ...long.map(([, d]) => d)),
    };
  });

  const box = await page.locator('#map').boundingBox(), at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
  const routed = () => page.waitForFunction(() => /stretch|no connection|no route/.test(document.getElementById('readout').textContent), null, { timeout: 60000 });
  // Frame times while input is arriving: time from dispatching an input to the next frame.
  const frames = async step => {
    const times = [];
    for (let i = 0; i < 30; i++) {
      const t = Date.now();
      await step(i);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      times.push(Date.now() - t);
    }
    times.sort((a, b) => a - b);
    return [times[15], times[29]];
  };

  await page.mouse.click(...at(0.42, 0.45));
  let t = Date.now();
  await page.mouse.click(...at(0.58, 0.6));
  await routed();
  const trip = Date.now() - t;

  await page.evaluate(() => { document.getElementById('readout').textContent = ''; });
  t = Date.now();
  await page.evaluate(() => { const k = document.getElementById('k'); k.value = +k.value + 4; k.dispatchEvent(new Event('input', { bubbles: true })); k.dispatchEvent(new Event('change', { bubbles: true })); });
  await routed();
  const kChange = Date.now() - t;

  await page.mouse.move(...at(0.5, 0.5));
  const [zoomMed, zoomMax] = await frames(i => page.mouse.wheel(0, i < 15 ? -120 : 120));
  await page.mouse.move(...at(0.5, 0.5));
  await page.mouse.wheel(0, -600);
  await page.mouse.down();
  const [panMed, panMax] = await frames(i => page.mouse.move(...at(0.5 + (i - 15) * 0.008, 0.5 + (i - 15) * 0.004)));
  await page.mouse.up();

  // A second visit in the same profile: anything the page keeps (the hint) is reused.
  await page.goto(URL, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__perf?.ready !== null && window.__perf?.streets !== null, null, { timeout: 120000 });
  const again = await page.evaluate(() => ({ streetsAgain: window.__perf.streets, readyAgain: window.__perf.ready }));

  rows.push({ label: LABEL, map: MAP, run, ...start, trip, kChange, zoomMed, zoomMax, panMed, panMax, ...again, errors: errors.length });
  if (errors.length) console.log('page errors:', errors.slice(0, 3));
  await context.close();
}
await browser.close();

mkdirSync(dirname(out), { recursive: true });
const cols = Object.keys(rows[0]), fmt = v => (typeof v === 'number' ? Math.round(v) : v);
if (!existsSync(out)) appendFileSync(out, cols.join(',') + '\n');
for (const r of rows) appendFileSync(out, cols.map(c => fmt(r[c])).join(',') + '\n');
const med = k => rows.map(r => r[k]).sort((a, b) => a - b)[rows.length >> 1];
console.log(`${LABEL} ${MAP} (median of ${RUNS}): ` + ['firstPaint', 'mapFetchMs', 'streets', 'ready', 'longTasks', 'longTotal', 'longMax', 'trip', 'kChange', 'zoomMed', 'zoomMax', 'panMed', 'panMax', 'streetsAgain', 'readyAgain'].map(k => `${k} ${Math.round(med(k))}`).join(' · '));
