// The app's drawn globe styles (js/surface.mjs, js/themes.mjs) without a browser: the sun's place, and a style for every
// drawing with its texts, its picture in the strip and what shows where it cannot be drawn.
//   node --test scripts/test_surface.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.location = { search: '?app=1' }; // the app's page: js/native-app.mjs APP_MODE
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(join(root, p), 'utf8');
const { subsolarPoint, sceneVector, SURFACES } = await import('../js/surface.mjs');
const { GLOBE_STYLES } = await import('../js/themes.mjs');

test('the sun is overhead where the almanac says', () => {
    // [UTC, latitude, longitude]: solstices, equinoxes, the equation of time's extremes, other hours of the day.
    for (const [when, lat, lng] of [
        ['2026-06-21T12:00:00Z', 23.44, .47], ['2026-12-21T12:00:00Z', -23.44, -.45], ['2027-03-20T20:25:00Z', 0, -124.4],
        ['2026-11-03T12:00:00Z', -15.0, -4.1], ['2027-02-11T12:00:00Z', -14.1, 3.55], ['2027-01-02T18:00:00Z', -22.9, -89.0], ['2026-08-15T00:00:00Z', 14.1, -178.9]
    ]) {
        const p = subsolarPoint(Date.parse(when)), away = Math.acos(Math.min(1, sceneVector(p).reduce((n, v, i) => n + v * sceneVector({ lat, lng })[i], 0))) * 180 / Math.PI;
        assert.ok(away < .8, `${when}: ${p.lat.toFixed(2)}, ${p.lng.toFixed(2)}, ${away.toFixed(2)} degrees off`);
    }
});
test('places are on the globe as Globe.gl puts them', () => {
    const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} ${b}`));
    near(sceneVector({ lat: 0, lng: 0 }), [0, 0, 1]); near(sceneVector({ lat: 0, lng: 90 }), [1, 0, 0]); near(sceneVector({ lat: 90, lng: 0 }), [0, 1, 0]);
});
test('every drawing has its style and every style its texts and picture', () => {
    assert.deepEqual(GLOBE_STYLES.filter(s => s.surface).map(s => s.surface).sort(), [...SURFACES].sort());
    const css = read('assets/app.css'), en = read('js/i18n/en.mjs'), it = read('js/i18n/it.mjs'), pictures = read('scripts/build_style_pictures.mjs');
    for (const { id, label, note } of GLOBE_STYLES) {
        for (const [name, text] of [['en', en], ['it', it]]) for (const key of [`globeStyle.${id}`, `globeStyle.${id}.note`]) assert.ok(text.includes(`"${key}":`), `${name}: ${key}`);
        assert.ok(label && note && label !== `globeStyle.${id}`, id);
        assert.ok(pictures.includes(`'${id}'`), `${id} in scripts/build_style_pictures.mjs`);
        // The first square of each picture needs no position of its own.
        if (!['auto', 'relief'].includes(id)) assert.match(css, new RegExp(`\\.globe-swatch\\[data-globe="${id}"\\] \\{ --at: \\d; \\}`), id);
    }
});
