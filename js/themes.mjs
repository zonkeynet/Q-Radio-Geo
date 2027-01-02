// Themes: accent and scenery presets. UI colour roles and dot colours live in assets/app.css under [data-theme].
// Imagery: NASA GIBS map tiles (public domain, no API key), loaded with more detail as you zoom (up to level 8,
// about 600 m per pixel). The bundled NASA textures are the fallback when GIBS is unreachable.
// In the app the page's UI always wears the app's theme ("app": its colours, light or dark, and its title font, from
// window.qglobeApp.setTheme), and the menu offers the globe styles below instead of themes. "daylight" is the light
// theme of the website.
import { t } from './i18n.mjs';
import { APP_MODE } from './native-app.mjs';

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
const NIGHT_TILES = { url: `${GIBS}/VIIRS_CityLights_2012/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg`, maxLevel: 8 };
const DAY_TILES = { url: `${GIBS}/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg`, maxLevel: 8 };
const NIGHT = 'assets/textures/earth-night.jpg', DAY = 'assets/textures/earth-blue-marble.jpg';
const NIGHT_GLOBE = { tiles: NIGHT_TILES, image: NIGHT, atmosphere: '#00ff88', atmosphereAltitude: .13 };
const DAY_GLOBE = { tiles: DAY_TILES, image: DAY, bump: 'assets/textures/earth-topology.png', atmosphere: '#8cc8ff', atmosphereAltitude: .16 };
export const THEMES = Object.freeze((APP_MODE ? [{ id: 'app', globe: NIGHT_GLOBE, light: DAY_GLOBE }] : [
    { id: 'tactical', globe: NIGHT_GLOBE },
    { id: 'satellite', globe: DAY_GLOBE },
    { id: 'daylight', globe: { ...DAY_GLOBE, atmosphere: '#9cc7ff' }, isLight: true },
    { id: 'neon', globe: { tiles: NIGHT_TILES, image: NIGHT, tint: '#ff5ce1', atmosphere: '#ff2bd6', atmosphereAltitude: .18 } },
    { id: 'synthwave', globe: { base: '#1b0638', land: '#b967ff', landDots: true, atmosphere: '#ff6ec7', atmosphereAltitude: .22 } },
    { id: 'netrunner', globe: { base: '#020d0c', land: '#0f8578', atmosphere: '#00ffd5', atmosphereAltitude: .14 } },
    { id: 'replicant', globe: { tiles: DAY_TILES, image: DAY, tint: '#ff9a3c', atmosphere: '#ff7b00', atmosphereAltitude: .17 } }
]).map(theme => Object.freeze({ ...theme, label: t(`theme.${theme.id}`), note: t(`theme.${theme.id}.note`) })));
/**
 * In the app: what the globe itself shows, the only choice the menu offers there. Automatic: night lights with a dark
 * app theme, Blue Marble with a light one; dots: the continents in dots of the app's colour. The others are drawn by
 * js/surface.mjs: `plain` is what shows where it cannot (and `base`/`land` in lite mode, and while it loads); `own`
 * styles have their own colours and sky, the rest wear the app's. Empty on the website.
 */
const drawn = (id, plain, look) => ({ id, surface: id, plain, ...look });
export const GLOBE_STYLES = Object.freeze((APP_MODE ? [
    { id: 'auto' },
    drawn('live', DAY_GLOBE, { detail: { day: DAY_TILES, night: NIGHT_TILES }, own: { ground: '#050b16', base: '#07101f', land: '#2f6b4f', atmosphere: '#63b0ff', atmosphereAltitude: .17 } }),
    { id: 'night', globe: NIGHT_GLOBE },
    { id: 'day', globe: DAY_GLOBE },
    drawn('aurora', NIGHT_GLOBE, { detail: { night: NIGHT_TILES }, own: { ground: '#020c14', base: '#020c14', land: '#17604f', atmosphere: '#3df0a8', atmosphereAltitude: .19 } }),
    drawn('neon', { ...NIGHT_GLOBE, tint: '#ff5ce1' }, { detail: { night: NIGHT_TILES }, own: { ground: '#06020c', base: '#06020c', land: '#6a1f7c', atmosphere: '#ff2bd6', atmosphereAltitude: .17 } }),
    drawn('gold', NIGHT_GLOBE, { own: { ground: '#070708', base: '#070708', land: '#a87424', atmosphere: '#ffc35c', atmosphereAltitude: .12 } }),
    drawn('synthwave', null, { own: { ground: '#10022c', base: '#10022c', land: '#c02a78', atmosphere: '#ff4fb8', atmosphereAltitude: .2 } }),
    drawn('atlas', DAY_GLOBE, { own: { ground: '#d9c193', base: '#cdb384', land: '#8d6a3f', atmosphere: '#e9c98d', atmosphereAltitude: .12, pale: true } }),
    drawn('relief', null, { atmosphereAltitude: .14 }),
    drawn('hologram', null, { atmosphereAltitude: .2 }),
    { id: 'dots', dots: true }
] : []).map(style => Object.freeze({ ...style, label: t(`globeStyle.${style.id}`), note: t(`globeStyle.${style.id}.note`) })));
const STYLE_KEY = 'qradio.globeStyle';
export const globeStyleById = id => GLOBE_STYLES.find(s => s.id === id) || GLOBE_STYLES[0] || null;
/** The style chosen in this page, else the one the app remembers (globe= in the address: the app erases the page's data). */
export function savedGlobeStyleId() {
    let chosen = null;
    try { chosen = localStorage.getItem(STYLE_KEY); } catch { /* private mode */ }
    return chosen || new URLSearchParams(globalThis.location?.search || '').get('globe');
}
export function saveGlobeStyle(style) { try { localStorage.setItem(STYLE_KEY, style.id); } catch { /* private mode: not remembered */ } }
const KEY = 'qradio.theme';
export const themeById = id => THEMES.find(t => t.id === id) || THEMES[0];
export function savedThemeId() { try { return localStorage.getItem(KEY); } catch { return null; } }
/** Switches the page colours and remembers the choice; returns the dot colours for the globe. */
export function applyThemeCss(theme) {
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    try { localStorage.setItem(KEY, theme.id); } catch { /* private mode: not remembered */ }
    const css = getComputedStyle(root);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', css.getPropertyValue('--bg').trim());
    return { city: css.getPropertyValue('--accent').trim(), approx: css.getPropertyValue('--approx').trim() };
}
/** The sky behind the globe follows the globe style (assets/app.css, [data-globe]). */
export function applyGlobeStyle(style) { if (style) document.documentElement.dataset.globe = style.id; }
/** Whether the page is light now (the light theme, or the app's colours in light mode). */
export const isLight = theme => Boolean(theme.isLight) || (theme.id === 'app' && document.documentElement.dataset.appScheme === 'light');
/** The globe settings for a theme now: the app theme follows the app's light/dark mode and accent, and the globe style. */
export function globeSettings(theme, style = null) {
    if (theme.id !== 'app') return theme.globe;
    const css = getComputedStyle(document.documentElement);
    const light = isLight(theme), accent = css.getPropertyValue('--accent').trim();
    const atmosphere = accent ? { atmosphere: accent } : {};
    const ground = css.getPropertyValue('--bg').trim() || '#05070b';
    const dotted = { base: ground, land: accent || '#00ff88', landDots: true, atmosphereAltitude: .16, ...atmosphere };
    if (style?.dots) return dotted;
    if (style?.surface) {
        const look = style.own ? { accent: style.own.atmosphere, ...style.own }
            : { accent: accent || '#00ff88', ground, base: ground, land: accent || '#00ff88', pale: light, atmosphereAltitude: style.atmosphereAltitude, ...atmosphere };
        return { ...look, surface: style.surface, detail: style.detail, dotsOn: look.ground, plain: style.plain ? { ...style.plain, atmosphere: look.atmosphere } : dotted };
    }
    // Both pictures are dark: with a light app its dark colours need a lighter tone to be seen on them.
    return { ...(style?.globe || (light ? theme.light : theme.globe)), dotsOn: '#0d1a2b', ...atmosphere };
}
