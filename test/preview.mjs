// Vorschau-Bilder mit Beispieldaten: node test/preview.mjs  → docs/vorschau*.png
// Kartenkacheln kommen aus dem Ordner in TILE_CACHE (fehlende werden mit curl geladen).
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const CACHE = process.env.TILE_CACHE || '/tmp/ha-live-tiles';
mkdirSync(CACHE, { recursive: true });
const card = readFileSync('dist/ha-live-card.js', 'utf8');
const fixture = readFileSync('test/fixture.mjs', 'utf8').replace(/^export /gm, '');
const shots = [
  ['docs/vorschau.png', { dark: false }, null],
  ['docs/vorschau-dunkel.png', { dark: true }, null],
  ['docs/vorschau-detail.png', { dark: false }, 'person.tom'],
];
const browser = await chromium.launch();
for (const [file, opts, detail] of shots) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1024 }, deviceScaleFactor: Number(process.env.DSF || 1), timezoneId: 'Europe/Berlin', locale: 'de-DE' });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && console.log('Browser:', m.text()));
  await page.route('https://tile.openstreetmap.org/**', async (route) => {
    const [z, x, y] = new URL(route.request().url()).pathname.replace('.png', '').split('/').filter(Boolean);
    const f = `${CACHE}/osm-${z}-${x}-${y}.png`;
    if (!existsSync(f)) execFileSync('curl', ['-s', '-f', '-m', '20', '-A', 'ha-live-card-preview/0.1', '-o', f, route.request().url()]);
    await route.fulfill({ path: f, contentType: 'image/png' });
  });
  await page.setContent(`<html><body style="margin:0"><div id="w" style="width:1280px;height:1024px"></div>
    <script>${card}</script><script>${fixture}
    const el = document.createElement('ha-live-card');
    el.setConfig(CONFIG);
    el._now = () => NOW;
    document.getElementById('w').appendChild(el);
    el.hass = makeHass(${JSON.stringify(opts)});
    ${detail ? `setTimeout(() => { el._detail = '${detail}'; el._detailAt = NOW.getTime(); el._queue(); }, 300);` : ''}
    </script></body></html>`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: file });
  await ctx.close();
  console.log(file);
}
await browser.close();
