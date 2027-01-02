// The small globes of the app's style strip, taken from the globe itself: assets/globe-styles.webp (one square per style,
// in the order of assets/app.css [data-globe]) and assets/globe-styles-mask.webp (the styles in the app's colour, as a
// mask). Run it again after changing how a style looks (js/surface.mjs, js/themes.mjs), then scripts/build_sw.mjs.
// With Playwright installed:  node scripts/build_style_pictures.mjs   (PLAYWRIGHT_CHROMIUM_EXECUTABLE=<Chrome>)
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './lib/static_server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright', { paths: [process.cwd(), process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES].filter(Boolean) }));
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CELL = 148, SIZE = 600, ALTITUDE = 3.4, VIEW = { lat: 30, lng: 14 };
// Where each style looks best; the others use VIEW.
const VIEWS = { aurora: { lat: 54, lng: -8 }, live: { lat: 26, lng: 30 } };
const COLOURED = ['night', 'day', 'live', 'aurora', 'neon', 'gold', 'synthwave', 'atlas'], SPRITE = ['auto', 'live', 'night', 'day', 'aurora', 'neon', 'gold', 'synthwave', 'atlas'];
const MASKED = ['relief', 'hologram', 'dots'];

const server = await startServer({ root });
const browser = await chromium.launch({ headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
const context = await browser.newContext({ viewport: { width: SIZE, height: SIZE }, deviceScaleFactor: 2, serviceWorkers: 'block', reducedMotion: 'reduce' });
await context.route(url => !url.href.startsWith(server.origin), route => route.abort());
const page = await context.newPage();
// Afternoon in Europe, evening further east: "live" shows both.
await page.addInitScript(() => {
    const start = Date.parse('2026-09-22T14:30:00Z');
    Date.now = () => Math.round(start + performance.now()); // it goes on: the globe's library waits by it
    let make;
    Object.defineProperty(window, 'Globe', { configurable: true, set: v => { make = v; }, get: () => make && ((...a) => { const globe = make(...a); return element => window.pictureWorld = globe(element) || globe; }) });
});
await page.goto(`${server.origin}/?app=1`);
await page.waitForFunction(() => performance.getEntriesByName('qglobe:layer-ready').length > 0, null, { timeout: 90000 });
await page.addStyleTag({ content: 'body > *:not(#globeViz), #globeViz ~ *, body::before { visibility: hidden !important; }' });
// The globe's radius on the picture, from the camera's 50 degree field of view.
const radius = SIZE / 2 * Math.tan(Math.asin(1 / (1 + ALTITUDE))) / Math.tan(25 * Math.PI / 180);
const clip = { x: SIZE / 2 - radius, y: SIZE / 2 - radius, width: radius * 2, height: radius * 2 };
const theme = (background, accent) => page.evaluate(([b, a]) => qglobeApp.setTheme({ v: 1, mode: 'dark', surface: b, surfaceVariant: b, onSurface: '#ffffff', onSurfaceVariant: '#dddddd', accent: a, onAccent: '#000000', outline: '#444444', error: '#ff6b81' }), [background, accent]);
async function picture(id) {
    await page.evaluate(id => { document.getElementById('btnTheme').click(); document.querySelector(`#themeMenu [data-id="${id}"]`).click(); }, id);
    await page.waitForFunction(id => { const d = QRadioGlobe.diagnostics(); return id === 'dots' || (id === 'night' || id === 'day' ? d.textured : d.surface === id); }, id, { timeout: 60000 });
    await page.evaluate(([view, altitude]) => { const w = window.pictureWorld; w.particlesData([]); w.ringsData([]); w.camera().clearViewOffset(); w.pointOfView({ ...view, altitude }, 0); }, [VIEWS[id] || VIEW, ALTITUDE]);
    await page.waitForTimeout(2500);
    return (await page.screenshot({ clip })).toString('base64');
}
const shots = {};
await theme('#05070b', '#00e5ff');
for (const id of COLOURED) shots[id] = await picture(id);
await theme('#000000', '#ffffff');
for (const id of MASKED) shots[id] = await picture(id);
const { colour, mask } = await page.evaluate(async ({ shots, CELL, SPRITE, MASKED }) => {
    const images = {};
    for (const [id, data] of Object.entries(shots)) { const i = new Image(); i.src = `data:image/png;base64,${data}`; await i.decode(); images[id] = i; }
    const canvas = n => { const c = document.createElement('canvas'); c.width = n * CELL; c.height = CELL; const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; return [c, x]; };
    const [a, x] = canvas(SPRITE.length);
    SPRITE.forEach((id, i) => {
        x.filter = id === 'auto' || id === 'night' ? 'brightness(1.7)' : 'none'; // a small picture of a dark globe
        x.drawImage(images[id === 'auto' ? 'night' : id], i * CELL, 0, CELL, CELL);
        // Automatic: night lights and Blue Marble, one half each.
        if (id === 'auto') { x.save(); x.beginPath(); x.moveTo(i * CELL + CELL, 0); x.lineTo(i * CELL + CELL, CELL); x.lineTo(i * CELL, CELL); x.clip(); x.filter = 'none'; x.drawImage(images.day, i * CELL, 0, CELL, CELL); x.restore(); }
    });
    const [b, y] = canvas(MASKED.length);
    MASKED.forEach((id, i) => y.drawImage(images[id], i * CELL, 0, CELL, CELL));
    const pixels = y.getImageData(0, 0, b.width, CELL), d = pixels.data;
    for (let i = 0; i < d.length; i += 4) { const v = Math.min(255, Math.round((d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11) * 1.15)); d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = v; }
    y.putImageData(pixels, 0, 0);
    return { colour: a.toDataURL('image/webp', .84), mask: b.toDataURL('image/webp', .8) };
}, { shots, CELL, SPRITE, MASKED });
for (const [name, url] of [['globe-styles.webp', colour], ['globe-styles-mask.webp', mask]]) {
    const bytes = Buffer.from(url.split(',')[1], 'base64');
    writeFileSync(join(root, 'assets', name), bytes);
    console.log(`assets/${name}: ${bytes.length} bytes`);
}
await browser.close();
process.exit(0);
