/** Dots are screen-space particles (constant pixel size, like a map marker), so nearby places
 * separate as you zoom instead of growing into overlapping discs. Picking is our own screen-space
 * search. What the dots show is a "layer" (radio places or SDR receivers) set by the app; their
 * colours are theme variables. The canvas is transparent: the page background (per theme) shows
 * around the globe.
 */
import { textTone } from './app-theme.mjs';

let landFeatures = null;
const loadLand = () => landFeatures ??= fetch(new URL('assets/land.geojson', document.baseURI))
    .then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
    .then(g => g.features)
    .catch(() => { landFeatures = null; return []; });
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) || 0).join(',');
const tileUrl = (tiles, x, y, level) => tiles.url.replace('{z}', level).replace('{x}', x).replace('{y}', y);
const tileProbes = new Map();
/** One request per imagery source: when it fails the theme falls back to the bundled texture. */
const tilesReachable = tiles => {
    if (!tileProbes.has(tiles.url)) tileProbes.set(tiles.url, fetch(tileUrl(tiles, 0, 0, 0)).then(r => r.ok, () => false));
    return tileProbes.get(tiles.url);
};
const DOT_ALTITUDE = .004;
// Bundled textures (scripts/build_textures.py): WebP where the browser has it, about half the bytes of the JPEG/PNG
// originals for the same look, and the 2048-pixel version where the 4096 one shows nothing more: phone-sized screens
// (the globe is then at most about 700 device pixels across at the default view), little memory, or a GPU that
// would scale it down anyway. Browsers that cannot write WebP get the originals (some can read it: they lose bytes,
// nothing else).
const WEBP = (() => { try { return document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp'); } catch { return false; } })();
export function textureFile(path, { webp = WEBP, small = false } = {}) {
    if (!webp || !/^assets\/textures\/[a-z-]+\.(jpg|png)$/.test(path)) return path;
    return path.replace(/\.(jpg|png)$/, small && !path.includes('topology') ? '-2k.webp' : '.webp');
}
export const smallTextures = ({ screenSide = Math.min(screen.width, screen.height), memory = navigator.deviceMemory, maxTexture = 16384 } = {}) =>
    screenSide <= 500 || (memory !== undefined && memory <= 2) || maxTexture < 4096;
const cssColor = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#ffffff';

const LONG_PRESS_MS = 450;

/**
 * onSelect(item) receives an item of the current layer. onPick({ lat, lng }), if given, receives a point chosen by a
 * long press on the globe, when the finger lifts (so the page acts within that gesture).
 */
export function createGlobe(container, onSelect, onManualInput, { lite = false, onPick = null } = {}) {
    if (typeof globalThis.Globe !== 'function') throw new Error('3D library not loaded');
    // layer: { items, groupOf(item), sizeOf(item) in CSS px, describe(item) for the tooltip, colors: { group: '--css-var' },
    //         pulses?: [{ lat, lng, color: '--css-var' }] rings that keep pulsing (fresh events) }
    let layer = { items: [], groupOf: () => '', sizeOf: () => 5, describe: () => '', colors: {} };
    let dotSets = [], positions = [];
    const world = Globe()(container)
        .backgroundColor('rgba(0,0,0,0)').showAtmosphere(true)
        .particlesList(s => s.list).particleLat('lat').particleLng('lng')
        .particleAltitude(DOT_ALTITUDE).particlesSize(s => s.size).particlesSizeAttenuation(false)
        .enablePointerInteraction(false)
        .ringsData([]).ringLat('lat').ringLng('lng')
        .ringMaxRadius(r => r.radius).ringPropagationSpeed(r => r.speed).ringRepeatPeriod(r => r.period)
        .ringColor(r => t => `rgba(${r.rgb},${Math.sqrt(Math.max(0, 1 - t)) * r.alpha})`)
        .hexPolygonResolution(3).hexPolygonAltitude(.001).hexPolygonsTransitionDuration(0);
    world.pointOfView({ lat: 41.9, lng: 12.5, altitude: 2.2 }, 0);
    world.controls().autoRotate = false; world.controls().autoRotateSpeed = .5;

    // ---------- Battery: draw only while something changes ----------
    // Globe.gl redraws the whole scene every frame, about 60 times a second, even when nothing moves. After a few
    // quiet seconds the loop stops; any view change, touch, wheel, rotation, layer, theme, selection, texture, tile
    // or size change starts it again. Pulsing rings keep a slow frame rate instead of a full stop.
    const IDLE_MS = 4000, RING_FRAME_MS = 125;
    const resume = world.resumeAnimation.bind(world), pause = world.pauseAnimation.bind(world);
    let sleeping = false, idleTimer = null, ringTimer = null, onWake = null;
    const ringing = () => (world.ringsData() || []).length > 0;
    // Decorative CSS loops (reticle, brand dot) rest with the globe: even a slow spin keeps the compositor at 60 fps.
    const idleClass = on => document.documentElement.classList.toggle('globe-idle', on);
    let wokenAt = 0;
    function wake() {
        clearTimeout(idleTimer); wokenAt = performance.now();
        if (sleeping) { sleeping = false; clearInterval(ringTimer); ringTimer = null; idleClass(false); resume(); }
        idleTimer = setTimeout(rest, IDLE_MS);
        onWake?.();
    }
    function rest() {
        if (world.controls().autoRotate || pointers.size || navigation.getSnapshot().mode !== 'idle') { idleTimer = setTimeout(rest, 1000); return; }
        sleeping = true; pause(); idleClass(true);
        // resume() draws one frame at once; pausing right after cancels the next: exactly one frame per tick.
        if (ringing()) ringTimer = setInterval(() => { resume(); pause(); }, RING_FRAME_MS);
    }
    // The page's own pause (hidden tab) and resume go through the same bookkeeping.
    world.pauseAnimation = () => { clearTimeout(idleTimer); clearInterval(ringTimer); ringTimer = null; sleeping = true; pause(); idleClass(true); return world; };
    world.resumeAnimation = () => { wake(); return world; };
    const setView = world.pointOfView.bind(world);
    world.pointOfView = (...args) => { if (args.length) wake(); return setView(...args); };
    const controls = world.controls();
    let autoRotate = controls.autoRotate;
    Object.defineProperty(controls, 'autoRotate', { get: () => autoRotate, set: value => { autoRotate = value; if (value) wake(); }, configurable: true });

    const navigation = QRadioNavigation.create(world, container, { onUserInput: onManualInput, minAltitude: .06 });
    const renderer = world.renderer();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, lite ? 1 : 1.5);
    renderer.setPixelRatio(pixelRatio);
    const small = smallTextures({ maxTexture: renderer.capabilities?.maxTextureSize || 16384 });
    const texture = path => path && textureFile(path, { small });
    // A drawn surface is all there is under the finger, without map tiles over it: the large pictures unless memory is short.
    const smallSurface = (navigator.deviceMemory !== undefined && navigator.deviceMemory <= 4) || (renderer.capabilities?.maxTextureSize || 16384) < 4096;
    // The globe is drawn behind the header and the sheet: the camera's view is offset so the globe's centre (and a
    // selection flown to) sits in the middle of the area left visible, not under the sheet.
    let viewOffset = { x: 0, y: 0 }, offsetTarget = { x: 0, y: 0 }, offsetFrame = 0;
    function applyOffset() {
        const camera = world.camera(), w = container.clientWidth, h = container.clientHeight;
        if (!w || !h) return;
        if (Math.abs(viewOffset.x) < .5 && Math.abs(viewOffset.y) < .5) camera.clearViewOffset();
        else camera.setViewOffset(w, h, viewOffset.x, viewOffset.y, w, h);
        wake?.();
    }
    /** top, bottom, left, right: CSS px of the screen covered by the header, the sheet and a side panel. */
    function setViewInsets({ top = 0, bottom = 0, left = 0, right = 0 } = {}) {
        offsetTarget = { x: Math.round((right - left) / 2), y: Math.round((bottom - top) / 2) };
        cancelAnimationFrame(offsetFrame);
        const from = { ...viewOffset }, start = performance.now();
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const step = now => {
            const k = still ? 1 : Math.min(1, (now - start) / 200), e = 1 - (1 - k) ** 3;
            viewOffset = { x: from.x + (offsetTarget.x - from.x) * e, y: from.y + (offsetTarget.y - from.y) * e };
            applyOffset();
            if (k < 1) offsetFrame = requestAnimationFrame(step);
        };
        offsetFrame = requestAnimationFrame(step);
    }
    const resize = () => { world.width(container.clientWidth).height(container.clientHeight); renderer.setPixelRatio(pixelRatio); applyOffset(); wake?.(); };
    const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(container); resize();

    // Square GL points become round dots with a dark rim, readable on bright city lights and on
    // dark oceans alike (no extra texture or library needed).
    function roundDots(retries = 30) {
        let missing = 0;
        for (const set of dotSets) {
            // The particle layer binds each set to its THREE.Points object once it has built it.
            const o = set.__threeObjParticles;
            if (!o) { missing++; continue; }
            // Drawn after the globe and its map tiles, so the imagery never covers them.
            o.renderOrder = 10;
            if (o.material.userData.round) continue;
            const m = o.material;
            m.userData.round = true; m.depthWrite = false;
            // The particle layer resets `transparent` on every colour update; keep the soft edge.
            Object.defineProperty(m, 'transparent', { get: () => true, set: () => {}, configurable: true });
            m.onBeforeCompile = shader => {
                shader.fragmentShader = shader.fragmentShader.replace('vec4 diffuseColor = vec4( diffuse, opacity );',
                    'vec4 diffuseColor = vec4( diffuse, opacity );\n\tfloat dotDist = length( gl_PointCoord - vec2( 0.5 ) );\n\tif ( dotDist > 0.5 ) discard;\n\tdiffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 0.12, smoothstep( 0.3, 0.4, dotDist ) );\n\tdiffuseColor.a *= 1.0 - smoothstep( 0.44, 0.5, dotDist );');
            };
            m.needsUpdate = true;
            wake();
        }
        // Objects are built on the layer's next update: retry until every set has one.
        if (missing && retries) setTimeout(() => roundDots(retries - 1), 100);
    }
    /** A theme colour on the globe: on a drawn style's own ground (dark under a light app, paper under a dark one) a
     * tone of it that can be seen there. */
    function dotColor(name) {
        const color = cssColor(name);
        return current?.dotsOn && /^#[0-9a-f]{6}$/i.test(color) ? textTone(color, current.dotsOn, 4) : color;
    }
    function applyDotColors() {
        const colors = Object.fromEntries(Object.entries(layer.colors).map(([group, name]) => [group, dotColor(name)]));
        world.particlesColor(s => colors[s.group] || '#ffffff');
        drawRings();
    }
    // The layer's pulses (slow, faint), the selected point's ring (fast, bright) and a picked point's ring, which
    // stays when the layer changes; colours follow the theme.
    let selected = null, picked = null;
    function drawRings() {
        const pulses = (layer.pulses || []).map(p => ({ lat: p.lat, lng: p.lng, radius: 1.4, speed: .9, period: 1900, alpha: .75, rgb: rgb(dotColor(p.color)) }));
        const accent = rgb(dotColor('--accent'));
        world.ringsData([...pulses,
            ...(selected ? [{ ...selected, speed: 2, period: 850, alpha: 1, rgb: accent }] : []),
            ...(picked ? [{ ...picked, radius: 2.4, speed: 1.6, period: 700, alpha: 1, rgb: accent }] : [])]);
        wake();
    }
    /** Rings the chosen point; radius in degrees. */
    function select(lat, lng, radius) { selected = { lat, lng, radius }; drawRings(); }
    /** Rings a point picked for the app (it stays when the layer changes). */
    function markPick(lat, lng) { picked = { lat, lng }; drawRings(); }
    function setLayer(next) {
        layer = next;
        positions = layer.items.map(p => world.getCoords(p.lat, p.lng, 0));
        // One particle set per (group, size): colour and size are per set in Globe.gl.
        const sets = new Map();
        for (const item of layer.items) {
            const group = layer.groupOf(item), size = layer.sizeOf(item), key = `${group}|${size}`;
            if (!sets.has(key)) sets.set(key, { group, size, list: [] });
            sets.get(key).list.push(item);
        }
        dotSets = [...sets.values()];
        selected = null;
        world.particlesData(dotSets);
        wake();
        tooltip.hidden = true;
        applyDotColors();
        roundDots();
    }

    const tooltip = document.getElementById('pointTooltip');
    const radius = world.getGlobeRadius();
    let down = null, hoverTimer = null, hoveredEvent = null;
    const pointers = new Set();
    // One O(n) pick on click / throttled hover, not one raycast per place every frame.
    function nearest(clientX, clientY, threshold = 14) {
        const rect = renderer.domElement.getBoundingClientRect();
        const x = clientX - rect.left, y = clientY - rect.top, camera = world.camera().position;
        const items = layer.items;
        let best = null, bestD = threshold * threshold;
        for (let i = 0; i < items.length; i++) {
            const v = positions[i];
            if (v.x * camera.x + v.y * camera.y + v.z * camera.z <= radius * radius) continue;
            const screen = world.getScreenCoords(items[i].lat, items[i].lng, DOT_ALTITUDE);
            const d = (screen.x - x) ** 2 + (screen.y - y) ** 2;
            if (d < bestD) { bestD = d; best = items[i]; }
        }
        return best;
    }
    let pressTimer = null;
    function pointerDown(e) {
        wake();
        pointers.add(e.pointerId);
        if (pointers.size === 1) down = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
        else if (down) down.moved = true;
        tooltip.hidden = true;
        clearTimeout(pressTimer);
        // A long press without moving picks the point under the finger (sky does not count).
        if (onPick && pointers.size === 1 && e.target.closest?.('#globeViz')) {
            const id = e.pointerId, x = e.clientX, y = e.clientY;
            pressTimer = setTimeout(() => {
                if (!down || down.id !== id || down.moved) return;
                const rect = renderer.domElement.getBoundingClientRect();
                const point = world.toGlobeCoords(x - rect.left, y - rect.top);
                if (!point) return;
                down.pick = { lat: point.lat, lng: point.lng };
                markPick(point.lat, point.lng);
                try { navigator.vibrate?.(15); } catch { /* no vibration */ }
            }, LONG_PRESS_MS);
        }
    }
    function pointerMove(e) {
        if (pointers.size) wake();
        if (down && Math.hypot(e.clientX-down.x, e.clientY-down.y) > 7) { down.moved = true; clearTimeout(pressTimer); }
        if (pointers.size || e.pointerType !== 'mouse' || navigation.getSnapshot().mode !== 'idle' || world.controls().autoRotate) { tooltip.hidden = true; return; }
        hoveredEvent = { x: e.clientX, y: e.clientY };
        if (hoverTimer !== null) return;
        hoverTimer = setTimeout(() => {
            hoverTimer = null;
            if (pointers.size || !hoveredEvent) return;
            const { x, y } = hoveredEvent, place = nearest(x, y, 12);
            tooltip.hidden = !place;
            if (place) {
                tooltip.textContent = layer.describe(place);
                tooltip.style.left = `${Math.min(x + 14, innerWidth - 240)}px`;
                tooltip.style.top = `${Math.max(5, y - 60)}px`;
            }
        }, 100);
    }
    function pointerUp(e) {
        clearTimeout(pressTimer);
        if (down?.id === e.pointerId && down.pick) {
            const point = down.pick;
            pointers.delete(e.pointerId); if (!pointers.size) down = null;
            onPick?.(point);
            return;
        }
        if (down?.id === e.pointerId && !down.moved && pointers.size === 1 && e.target.closest?.('#globeViz')) {
            const place = nearest(e.clientX, e.clientY, e.pointerType === 'touch' ? 22 : 14);
            if (place) onSelect(place);
        }
        pointers.delete(e.pointerId); if (!pointers.size) down = null;
    }
    function clearPointers() { clearTimeout(pressTimer); pointers.clear(); down = null; tooltip.hidden = true; }
    function leave() { tooltip.hidden = true; hoveredEvent = null; }
    const abort = new AbortController(), signal = abort.signal;
    container.addEventListener('pointerdown', pointerDown, { signal, passive: true });
    container.addEventListener('pointermove', pointerMove, { signal, passive: true });
    document.addEventListener('pointerup', pointerUp, { signal });
    document.addEventListener('pointercancel', clearPointers, { signal });
    window.addEventListener('blur', clearPointers, { signal });
    container.addEventListener('pointerleave', leave, { signal });
    container.addEventListener('wheel', wake, { signal, passive: true, capture: true });
    renderer.domElement.addEventListener('webglcontextlost', e => {
        e.preventDefault(); navigation.cancel(); world.pauseAnimation();
        document.dispatchEvent(new CustomEvent('qglobe:context-lost')); // the page shows its notice with Reload
    }, { signal });

    // ---------- Themes ----------
    // Bundled-texture mode: Globe.gl loads a texture asynchronously and then clears the material
    // colour, and an empty image URL does not remove the old texture: both are handled here.
    const material = world.globeMaterial(), Color = material.emissive.constructor;
    // The globe layer (sphere + tile engine) joins the scene after the first update: look it up when needed.
    let globeGroup = null;
    const findGlobeGroup = () => {
        if (!globeGroup) world.scene().traverse(o => { if (o.__globeObjType === 'globe') globeGroup = o; });
        return globeGroup;
    };
    const textures = new Map(), loading = new Set();
    let themeToken = 0, themeId = null, current = null, activeTiles = null, tintTimer = null;
    // The drawn surfaces (js/surface.mjs), loaded with the first style that uses one.
    let surface = null, surfaceWait = null;
    const loadSurface = () => surfaceWait ??= import('./surface.mjs').then(m => surface = m.createSurface({
        world, material, renderer, land: loadLand, wake, file: path => textureFile(path, { small: smallSurface }), small: smallSurface,
        // One frame, without keeping the loop awake: the sun moved a little.
        once: () => { if (sleeping && !document.hidden) { resume(); pause(); } },
        pace: () => autoRotate || pointers.size ? 1 : Math.max(0, Math.min(1, (IDLE_MS - 300 - (performance.now() - wokenAt)) / 1800)),
        onFail: () => { if (current?.surface) setTheme(themeId, current.plain); }
    })).catch(() => { surfaceWait = null; return null; });
    /** Keeps a texture Globe.gl has just put on the material: painting another style meanwhile would lose it. */
    function keepLoaded() {
        const src = material.map?.image?.src;
        for (const path of loading) if (src === new URL(path, document.baseURI).href) { textures.set(path, material.map); loading.delete(path); }
    }
    function paint() {
        keepLoaded();
        const loaded = current.image && !activeTiles ? textures.get(texture(current.image)) : null;
        material.map = loaded || null;
        // Until its imagery arrives a textured theme shows a dark sphere, not a white one.
        material.color = new Color(loaded ? current.tint || '#ffffff' : current.base || '#0a0f18');
        material.needsUpdate = true;
        wake();
    }
    function loadTexture(path) {
        if (textures.has(path) || loading.has(path)) return;
        loading.add(path);
        const started = performance.now();
        world.globeImageUrl(path);
        (function waitForTexture() {
            keepLoaded();
            if (textures.has(path)) {
                paint();
                // Load timing for the measurement scripts: the first bundled texture on the globe.
                try { if (!performance.getEntriesByName('qglobe:texture-ready').length) performance.mark('qglobe:texture-ready'); } catch { /* no timing API */ }
            }
            else if (performance.now() - started < 30000) setTimeout(waitForTexture, 100);
            else { loading.delete(path); paint(); }
        })();
    }
    // Tile mode: each map tile has its own material, created as tiles load while zooming.
    // Their colour is reset on load, so the theme tint is reapplied to new tiles.
    function tintTiles(hex) {
        clearInterval(tintTimer);
        const color = new Color(hex);
        const apply = () => {
            let fresh = false;
            findGlobeGroup()?.traverse(o => {
                const m = o.material;
                if (o.isMesh && m?.map && !(m.color && m.color.equals(color))) { m.color = color.clone(); fresh = true; }
            });
            if (fresh) wake(); // a tile arrived: show it
        };
        apply(); tintTimer = setInterval(apply, 250);
    }
    function useTiles(tiles, tint) {
        endDetail();
        if (activeTiles !== tiles.url) {
            world.globeTileEngineMaxLevel(tiles.maxLevel).globeTileEngineUrl((x, y, level) => tileUrl(tiles, x, y, level));
            world.globeTileEngineClearCache();
            activeTiles = tiles.url;
            // The tile engine only requests tiles when the camera moves: nudge it so the new imagery loads now.
            const pov = world.pointOfView();
            world.pointOfView({ ...pov, altitude: pov.altitude * 1.0001 }, 0);
        }
        tintTiles(tint || '#ffffff');
    }
    // Close up, a style drawn from a picture (live, aurora, neon) gets that picture's map tiles, drawn in the same way
    // (surface.dressTile) over the globe, which stays under them while they arrive. From afar nothing is asked for.
    const DETAIL_IN = .62, DETAIL_OUT = .85;
    let detail = null, detailTimer = null;
    const findEngine = () => { let found = null; findGlobeGroup()?.traverse(o => { if (typeof o.updatePov === 'function') found = o; }); return found; };
    const findSphere = () => { let found = null; findGlobeGroup()?.traverse(o => { if (o.isMesh && o.material === material) found = o; }); return found; };
    function endDetail() {
        if (!detail) return;
        detail = null;
        const engine = findEngine(), sphere = findSphere();
        if (engine) delete engine.add;
        if (sphere) { delete sphere.visible; sphere.visible = true; sphere.scale.setScalar(1); }
        world.globeTileEngineUrl(null); world.globeTileEngineClearCache(); activeTiles = null;
        wake();
    }
    function startDetail(kind, tiles) {
        const engine = findEngine(), sphere = findSphere();
        if (!engine || !sphere) return;
        detail = kind;
        // Globe.gl hides its sphere when it has tiles: here it stays, a hair smaller, so the tiles cover it.
        Object.defineProperty(sphere, 'visible', { get: () => true, set: () => {}, configurable: true });
        sphere.scale.setScalar(.998);
        engine.add = function (...meshes) { for (const o of meshes) if (o.material?.map) surface.dressTile(o.material, kind); wake(); return Object.getPrototypeOf(this).add.apply(this, meshes); };
        activeTiles = null; clearInterval(tintTimer); tintTimer = null;
        world.globeTileEngineMaxLevel(tiles.maxLevel).globeTileEngineUrl((x, y, level) => tileUrl(tiles, x, y, level));
        world.globeTileEngineClearCache();
        activeTiles = `surface:${tiles.url}`;
        const pov = world.pointOfView();
        world.pointOfView({ ...pov, altitude: pov.altitude * 1.0001 }, 0);
    }
    function checkDetail() {
        detailTimer = null;
        const choice = current?.detail, token = themeToken;
        if (!choice || surface?.mode() !== current.surface) return;
        const pov = world.pointOfView(), near = pov.altitude < (detail ? DETAIL_OUT : DETAIL_IN);
        const sun = surface.sunAt(pov), kind = !near ? null : choice.day && sun > (detail === 'day' ? -.05 : .05) ? 'day' : 'night';
        if (kind === detail) return;
        if (!kind) { endDetail(); return; }
        tilesReachable(choice[kind]).then(ok => { if (ok && token === themeToken && kind !== detail) { endDetail(); startDetail(kind, choice[kind]); } });
    }
    onWake = () => { if (current?.detail) detailTimer ??= setTimeout(checkDetail, 250); };
    function useGlobeTexture(theme) {
        endDetail();
        clearInterval(tintTimer); tintTimer = null;
        if (activeTiles) { world.globeTileEngineUrl(null); world.globeTileEngineClearCache(); activeTiles = null; }
        if (theme.image) loadTexture(texture(theme.image));
        paint();
    }
    /** Call after the page colours have switched (applyThemeCss): dot colours are read from them. */
    function setTheme(id, theme) {
        // Solid globe with land geometry avoids textures, bump maps and remote imagery in lite mode.
        if (lite) theme = { ...theme, surface: null, tiles: null, image: null, bump: null, land: theme.land || '#1b5360', landDots: false };
        const token = ++themeToken; themeId = id; current = theme;
        world.atmosphereColor(theme.atmosphere).atmosphereAltitude(theme.atmosphereAltitude).bumpImageUrl(texture(theme.bump) || null);
        wake();
        applyDotColors();
        roundDots();
        if (!theme.surface) surface?.hide();
        if (!theme.tiles) useGlobeTexture(theme);
        else {
            if (!activeTiles) paint();
            tilesReachable(theme.tiles).then(ok => {
                if (token !== themeToken) return;
                if (ok) useTiles(theme.tiles, theme.tint); else useGlobeTexture(theme);
            });
        }
        if (theme.surface) loadSurface().then(s => s?.show(theme.surface, theme, () => token === themeToken)).then(shown => {
            // Its pictures could not be had, or the graphics driver refused it: the style's plain version.
            if (!shown && token === themeToken) setTheme(id, theme.plain);
        });
        if (!theme.land || theme.surface) world.hexPolygonsData([]);
        else loadLand().then(features => {
            if (token !== themeToken) return;
            world.hexPolygonsData(features).hexPolygonColor(() => theme.land)
                .hexPolygonUseDots(Boolean(theme.landDots)).hexPolygonMargin(theme.landDots ? .45 : .22);
            wake();
        });
    }
    /** Lat/lng box of the area in view, or null when the view shows sky or crosses the antimeridian. */
    /** Where the screen point (x, y) of a width x height view meets the globe: the camera's ray, as THREE's
     * Raycaster.setFromCamera builds it, against the globe's sphere. globe.gl's toGlobeCoords raycasts the whole scene
     * instead (the globe's 11,000 triangles and every layer), and viewBounds needs 25 points every second while a live
     * tab (police, cameras) follows the view: seconds of CPU on a phone. Null for the sky. */
    function screenToGlobe(x, y, width, height) {
        const camera = world.camera(), m = camera.matrixWorld.elements, p = camera.projectionMatrixInverse.elements;
        const apply = (e, [a, b, c]) => {
            const w = e[3] * a + e[7] * b + e[11] * c + e[15];
            return [(e[0] * a + e[4] * b + e[8] * c + e[12]) / w, (e[1] * a + e[5] * b + e[9] * c + e[13]) / w, (e[2] * a + e[6] * b + e[10] * c + e[14]) / w];
        };
        const o = [m[12], m[13], m[14]], q = apply(m, apply(p, [x / width * 2 - 1, -(y / height) * 2 + 1, .5]));
        let d = [q[0] - o[0], q[1] - o[1], q[2] - o[2]];
        const len = Math.hypot(...d);
        d = d.map(v => v / len);
        const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2], c = o[0] ** 2 + o[1] ** 2 + o[2] ** 2 - radius * radius, disc = b * b - c;
        if (!(disc >= 0)) return null;
        const t = -b - Math.sqrt(disc);
        if (t < 0) return null;
        const g = world.toGeoCoords({ x: o[0] + t * d[0], y: o[1] + t * d[1], z: o[2] + t * d[2] });
        return { lat: g.lat, lng: g.lng };
    }
    function viewBounds() {
        const rect = renderer.domElement.getBoundingClientRect(), points = [];
        world.camera().updateMatrixWorld(); // a view set just now (a link's) may not have been drawn yet
        for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
            const c = screenToGlobe(rect.width * i / 4, rect.height * j / 4, rect.width, rect.height);
            if (!c) return null;
            points.push(c);
        }
        const lats = points.map(p => p.lat), lngs = points.map(p => p.lng);
        const w = Math.min(...lngs), e = Math.max(...lngs);
        return e - w > 180 ? null : { s: Math.min(...lats), n: Math.max(...lats), w, e };
    }
    return {
        world, navigation, setTheme, setLayer, viewBounds, select, markPick, setViewInsets,
        /** The globe.gl way of viewBounds, for checking that both agree (scripts/test_smoke_browser.mjs). */
        viewBoundsByRaycast() {
            const rect = renderer.domElement.getBoundingClientRect(), points = [];
            for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
                const c = world.toGlobeCoords(rect.width * i / 4, rect.height * j / 4);
                if (!c) return null;
                points.push(c);
            }
            const lats = points.map(p => p.lat), lngs = points.map(p => p.lng);
            const w = Math.min(...lngs), e = Math.max(...lngs);
            return e - w > 180 ? null : { s: Math.min(...lats), n: Math.max(...lats), w, e };
        },
        diagnostics: () => {
            const tileColors = {};
            findGlobeGroup()?.traverse(o => { if (o.isMesh && o.material?.map && o.material.type === 'MeshLambertMaterial') { const k = o.material.color ? `#${o.material.color.getHexString()}` : 'none'; tileColors[k] = (tileColors[k] || 0) + 1; } });
            return { ...navigation.getSnapshot(), viewOffset: { ...offsetTarget }, points: layer.items.length, dotSets: dotSets.length, pixelRatio, theme: themeId, surface: surface?.mode() || null, texture: current?.image ? texture(current.image) : null, tiles: activeTiles ? activeTiles.split('/')[6] : null, detail, tileColors, textured: Boolean(material.map), renderer: renderer.info?.render };
        },
        destroy() { surface?.destroy(); abort.abort(); clearTimeout(hoverTimer); clearTimeout(pressTimer); clearInterval(tintTimer); clearTimeout(detailTimer); resizeObserver.disconnect(); navigation.destroy(); world.pauseAnimation(); renderer.dispose(); },
        /** Frames drawn so far (diagnostics and tests of the idle loop). */
        frames: () => renderer.info?.render?.frame ?? 0
    };
}
