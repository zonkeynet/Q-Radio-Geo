// The globe's drawn surfaces (the app's globe styles "live", "aurora", "neon", "relief", "gold", "hologram", "atlas",
// "synthwave"): one fragment shader on Globe.gl's own globe material, from the bundled textures (day, night lights,
// elevation) and a land mask painted here from assets/land.geojson. Nothing is fetched from third parties.
// Loaded only when one of these styles is chosen (js/globe.mjs). Nothing in it moves by itself: the globe still draws
// only while something changes; "live" follows the sun once a minute.
// Globe.gl does not expose three.js: its classes are taken from the objects it made.

/** The bundled textures each surface reads, besides the land mask. */
const NEEDS = { live: ['day', 'night', 'relief'], aurora: ['night'], neon: ['night'], relief: ['relief'], gold: ['relief'], hologram: [], atlas: ['relief'], synthwave: [] };
const REVEAL_MS = 900;
const FILES = { day: 'assets/textures/earth-blue-marble.jpg', night: 'assets/textures/earth-night.jpg', relief: 'assets/textures/earth-topology.png' };

/**
 * Where the sun is overhead at `time` (ms): { lat, lng } in degrees, within about half a degree, which is less than the
 * twilight drawn. Declination and equation of time from the day of the year (Spencer's series).
 */
export function subsolarPoint(time = Date.now()) {
    const d = new Date(time), year = Date.UTC(d.getUTCFullYear(), 0, 1), g = 2 * Math.PI * (time - year) / 86400000 / 365.2422;
    const lat = .006918 - .399912 * Math.cos(g) + .070257 * Math.sin(g) - .006758 * Math.cos(2 * g) + .000907 * Math.sin(2 * g) - .002697 * Math.cos(3 * g) + .00148 * Math.sin(3 * g);
    const minutes = 229.18 * (.000075 + .001868 * Math.cos(g) - .032077 * Math.sin(g) - .014615 * Math.cos(2 * g) - .040849 * Math.sin(2 * g));
    const utc = (time % 86400000) / 60000;
    let lng = -(utc + minutes - 720) / 4;
    lng = ((lng + 180) % 360 + 360) % 360 - 180;
    return { lat: lat * 180 / Math.PI, lng };
}
/** A place as a unit vector in the scene's axes (three-globe's getCoords). */
export const sceneVector = ({ lat, lng }) => {
    const a = lat * Math.PI / 180, b = lng * Math.PI / 180;
    return [Math.cos(a) * Math.sin(b), Math.sin(a), Math.cos(a) * Math.cos(b)];
};

const PRELUDE = /* glsl */`
varying vec3 qAt;
uniform float qPale; uniform float qTime; uniform float qPace; uniform float qShow;
uniform sampler2D qDay; uniform sampler2D qNight; uniform sampler2D qRelief; uniform sampler2D qLand; uniform sampler2D qShore;
uniform vec3 qSun; uniform vec3 qAccent; uniform vec3 qGround;
vec3 g; vec2 qUv;
#if Q_TILE == 1
vec3 qDayAt( ) { return texture2D( map, vMapUv ).rgb; }
#else
vec3 qDayAt( ) { return texture2D( qDay, qUv ).rgb; }
#endif
#if Q_TILE == 2
// The map service's picture is brighter than the bundled one.
vec3 qNightAt( ) { return pow( texture2D( map, vMapUv ).rgb, vec3( 1.3 ) ) * .36; }
#else
vec3 qNightAt( ) { return texture2D( qNight, qUv ).rgb; }
#endif
float qLum( vec3 c ) { return dot( c, vec3( .2126, .7152, .0722 ) ); }
float qHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * .1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float qNoise( vec2 p ) {
	vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3. - 2. * f );
	return mix( mix( qHash( i ), qHash( i + vec2( 1., 0. ) ), f.x ), mix( qHash( i + vec2( 0., 1. ) ), qHash( i + vec2( 1., 1. ) ), f.x ), f.y );
}
// The cities in the night picture, by their warm light: lands, snow and deserts are blue there.
float qLights( vec3 p ) { return smoothstep( .05, .46, sqrt( max( p.r - .3 * p.b - .001, 0. ) ) ); }
// A line where v is 0, w pixels wide on each side at any zoom.
float qLine( float v, float w ) { return 1. - smoothstep( w, w + 1., abs( v ) / max( fwidth( v ), 1e-6 ) ); }
// A line wherever v is a whole number.
float qEvery( float v, float w ) { return 1. - smoothstep( w, w + 1., abs( fract( v - .5 ) - .5 ) / max( fwidth( v ), 1e-6 ) ); }
// Meridians and parallels every s degrees; the meridians end before the poles, where they would run together.
float qGrid( vec2 ll, float s, float w ) {
	vec2 c = abs( fract( ll / s - .5 ) - .5 ) * s, f = max( fwidth( ll ), vec2( 1e-6 ) );
	vec2 l = 1. - smoothstep( vec2( w ), vec2( w + 1. ), c / f );
	return max( l.x * smoothstep( 86., 74., abs( ll.y ) ), l.y );
}
// Dots on rows s degrees apart, evenly spaced along each row: 1 inside a dot whose centre is on land.
float qDots( vec2 ll, float s ) {
	float row = floor( ll.y / s ), cy = ( row + .5 ) * s, n = max( 3., floor( 360. * cos( radians( cy ) ) / s ) ), w = 360. / n;
	float o = .5 * mod( row, 2. ), col = floor( ( ll.x + 180. ) / w - o ), cx = ( col + .5 + o ) * w - 180.;
	float land = textureLod( qLand, vec2( cx / 360. + .5, cy / 180. + .5 ), 0. ).r;
	float d = length( vec2( ( ll.x - cx ) * cos( radians( ll.y ) ), ll.y - cy ) ) / s, e = fwidth( ll.y ) / s;
	return step( .5, land ) * ( 1. - smoothstep( .33 - e, .33 + e, d ) );
}
vec2 qSlope( vec2 uv ) {
	vec2 e = vec2( 1.2 / 2048., 1.2 / 1024. );
	return vec2( texture2D( qRelief, uv + vec2( e.x, 0. ) ).r - texture2D( qRelief, uv - vec2( e.x, 0. ) ).r,
		texture2D( qRelief, uv + vec2( 0., e.y ) ).r - texture2D( qRelief, uv - vec2( 0., e.y ) ).r );
}
vec3 qSurface( ) {
	// The place, from the point's direction; at the date line the longitude jumps, so the smoother of two readings.
	g = normalize( qAt );
	vec2 a = vec2( atan( g.x, g.z ), asin( clamp( g.y, - 1., 1. ) ) ); float u = a.x / 6.28318530718 + .5, v_ = fract( u + .5 ) - .5;
	qUv = vec2( fwidth( u ) <= fwidth( v_ ) + 1e-6 ? u : v_, a.y / 3.14159265359 + .5 ); vec2 ll = vec2( ( qUv.x - .5 ) * 360., ( qUv.y - .5 ) * 180. );
	vec3 eye = cameraPosition / 100.; vec3 view = normalize( eye - g );
	float facing = max( dot( g, view ), 0. ), height = length( eye ) - 1.;
	vec3 east = normalize( vec3( g.z, 0., - g.x ) + vec3( 1e-5, 0., 0. ) ), north = cross( g, east );
	// Land, sharp; and the same blurred, for lines that follow the coast at a distance.
	vec2 mask = vec2( texture2D( qLand, qUv ).r, texture2D( qShore, qUv ).r ); float land = smoothstep( .42, .58, mask.r );
	// The coast is drawn for the whole globe: fainter close up, where the lights show the real one.
	float coast = qLine( mask.r - .5, .35 ) * ( Q_TILE == 0 ? 1. : .35 + .65 * smoothstep( .1, .6, height ) );
	// Finer as the camera comes down, in steps of two.
	float zoom = exp2( clamp( floor( log2( 2.9 / max( height, .05 ) ) ), 0., 4. ) );
	float rim = pow( 1. - facing, 4.5 );
	vec3 c = qGround;
`;
/** A style just chosen spreads from the middle of the view, behind a bright edge. */
const REVEAL = /* glsl */`
	if ( qShow < 1. ) {
		float way = acos( clamp( dot( g, normalize( eye ) ), - 1., 1. ) ) / 1.5, front = qShow * 1.2;
		c = mix( c, qGround, smoothstep( front - .10, front, way ) ) + qAccent * exp( - pow( ( way - front + .05 ) / .035, 2. ) ) * .7 * ( 1. - qShow );
	}
	return max( c, vec3( 0. ) );
}
`;
/** What each style draws: `c` is the colour, from the names prepared in PRELUDE. */
const DRAW = {
    live: /* glsl */`
	// The world now: daylight with its relief and the sun on the sea, a warm twilight, the cities' lights in the night.
	vec2 s = qSlope( qUv ); vec3 n = normalize( g - 5. * ( s.x * east + s.y * north ) );
	float sun = dot( g, qSun ), day = smoothstep( - .09, .11, sun );
	vec3 photo = qDayAt( ), lights = qNightAt( );
	vec3 lit = photo * ( .30 + 1.6 * max( dot( n, qSun ), 0. ) );
	lit += vec3( 1., .86, .62 ) * pow( max( dot( normalize( view + qSun ), g ), 0. ), 260. ) * ( 1. - land ) * .34;
	float glow = qLum( lights );
	vec3 dark = photo * vec3( .020, .030, .060 ) + lights * .18 + vec3( 1., .70, .36 ) * qLights( lights ) * ( .50 + 1.9 * glow );
	c = mix( dark, lit, day );
	c += vec3( 1., .36, .16 ) * exp( - pow( ( sun - .02 ) / .042, 2. ) ) * ( .012 + .42 * qLum( photo ) );
	c += vec3( .10, .36, 1. ) * ( rim + .10 * ( 1. - facing ) ) * ( .08 + 1.1 * smoothstep( - .25, .35, sun ) );`,
    aurora: /* glsl */`
	// Night lights under the two auroral ovals, round the geomagnetic poles.
	vec3 lights = qNightAt( ); float glow = qLum( lights );
	c = vec3( .0015, .006, .017 ) + land * vec3( .003, .012, .018 ) + lights * .05 + vec3( .86, 1., .78 ) * qLights( lights ) * ( .50 + 1.6 * glow );
	c += coast * vec3( .01, .10, .10 );
	vec3 pole = normalize( vec3( cos( radians( 80.7 ) ) * sin( radians( - 72.7 ) ), sin( radians( 80.7 ) ), cos( radians( 80.7 ) ) * cos( radians( - 72.7 ) ) ) );
	if ( g.y < 0. ) pole = - pole;
	float away = degrees( acos( clamp( dot( g, pole ), - 1., 1. ) ) );
	if ( away < 48. ) { // nothing of it further away: most of the globe is spared the work
		vec3 px = normalize( cross( vec3( 0., 0., 1. ), pole ) ), py = cross( pole, px );
		float round_ = atan( dot( g, py ), dot( g, px ) );
		vec2 ring = vec2( cos( round_ ), sin( round_ ) );
		float sway = 3.4 * ( qNoise( ring * 2.3 + 7. + qTime * .07 ) - .5 ) + 1.6 * ( qNoise( ring * 6. - qTime * .16 ) - .5 );
		float d = away - 25. - sway;
		// Curtains: sharp towards the equator, fading towards the pole, with fine folds.
		float folds = .55 + .45 * qNoise( ring * 34. + vec2( 3. + qTime * .9, qTime * .3 ) ) + .25 * ( qNoise( ring * 90. - qTime * 1.3 ) - .5 );
		float veil = ( d > 0. ? exp( - d * d / 2.6 ) : exp( d / 6.5 ) ) * folds * ( .55 + .65 * qNoise( ring * 1.7 + 20. + qTime * .12 ) );
		vec3 hue = mix( vec3( .10, 1., .48 ), vec3( .46, .20, 1. ), smoothstep( - .5, - 9., d ) ); hue = mix( hue, vec3( 1., .18, .45 ), .55 * smoothstep( .2, 2.2, d ) );
		c += hue * veil * 1.35;
		if ( d > - 6. ) { // a second, fainter curtain and the red glow of a strong night, towards the equator
			float e = d - 5.5 - 2. * ( qNoise( ring * 3.1 + 40. ) - .5 );
			c += vec3( .08, .9, .5 ) * ( e > 0. ? exp( - e * e / .9 ) : exp( e / 1.8 ) ) * qNoise( ring * 44. + 9. - qTime * .8 ) * .55 * smoothstep( .35, .75, qNoise( ring * 1.3 + 60. ) );
			c += vec3( .55, .03, .12 ) * exp( - pow( ( d - 6. ) / 4.5, 2. ) ) * .15 * ( .25 + qNoise( ring * 2.1 + 80. ) ) * ( .6 + .5 * qNoise( ring * 30. + 90. ) );
		}
	}
	c += vec3( .03, .80, .45 ) * rim * .55;`,
    neon: /* glsl */`
	// The cities in two neons that change along the globe, on ink, with lit coasts.
	vec3 lights = qNightAt( ); float glow = qLum( lights ), lit = qLights( lights );
	float side = .5 + .5 * sin( a.x * 2.2 + a.y * 3.1 - qTime * .22 ); vec3 violet = vec3( .30, .12, 1. );
	vec3 neon = side < .5 ? mix( vec3( .0, .85, 1. ), violet, side * 2. ) : mix( violet, vec3( 1., .04, .62 ), side * 2. - 1. );
	c = vec3( .0035, .0008, .010 ) + land * vec3( .009, .002, .026 );
	c += neon * lit * ( .80 + 2.2 * glow ) + vec3( 1. ) * smoothstep( .35, 1., glow ) * .6;
	c += neon * coast * .55 + neon * smoothstep( .12, .5, mask.g ) * ( 1. - land ) * .035;
	c += mix( vec3( 1., .02, .55 ), vec3( .0, .45, 1. ), smoothstep( .2, .85, g.y * .5 + .5 ) ) * rim * .85;`,
    relief: /* glsl */`
	// A relief map in the app's colour: shaded slopes, contour lines, waterlines along the coasts.
	vec2 s = qSlope( qUv ); float h = texture2D( qRelief, qUv, .6 ).r, levels;
	vec3 n = normalize( g - 9. * ( s.x * east + s.y * north ) ), sky = normalize( g + .9 * north - .9 * east );
	float shade = clamp( dot( n, sky ) * 1.25 - .28, 0., 1.5 );
	vec3 strong = mix( qAccent, vec3( 1. ), qPale > .5 ? .0 : .25 );
	// Only above the plains: lower down the picture's steps would draw noise.
	levels = sqrt( texture2D( qRelief, qUv, 1.5 ).r ) * 15.;
	float line = qEvery( levels, .15 ) * smoothstep( 3.6, 5.4, levels );
	float top = smoothstep( .05, .95, sqrt( h ) );
	vec3 ground = mix( mix( qGround, qAccent, .085 ), mix( qGround, strong, .80 ), top * top ) * ( .30 + .95 * shade );
	// On a light page the slopes in shade take the colour instead of going grey.
	if ( qPale > .5 ) ground = mix( mix( qGround, vec3( 1. ), .55 ), qAccent, clamp( .07 + .34 * top * top + .62 * ( .9 - shade ), .02, .88 ) );
	c = mix( mix( qGround, qAccent, .018 ), ground, land );
	float water = ( 1. - land ) * ( qEvery( mask.g * 15., .1 ) * smoothstep( .04, .45, mask.g ) * .34 + qGrid( ll, 15. / zoom, .1 ) * .10 );
	c = mix( c, strong, land * line * .26 ); c = mix( c, qAccent, water ); c = mix( c, strong, coast * .9 );
	c = mix( c, qAccent, rim * .8 );`,
    gold: /* glsl */`
	// Polished black stone, the lands in beaten gold.
	vec2 s = qSlope( qUv ); vec3 n = normalize( g - 12. * ( s.x * east + s.y * north ) );
	vec3 across = normalize( cross( vec3( 0., 1., 0. ), view ) ), lamp = normalize( view * .55 + vec3( 0., .75, 0. ) - across * .75 );
	vec3 stone = vec3( 0. ), gold = vec3( 0. );
	if ( land < 1. ) {
		vec3 mirror = reflect( - view, g ); float lit = max( dot( mirror, lamp ), 0. ), under = max( dot( mirror, normalize( view * .3 - vec3( 0., .8, 0. ) + across * .6 ) ), 0. );
		stone = vec3( .0045, .0045, .006 ) + vec3( 1., .93, .82 ) * ( pow( lit, 150. ) * .22 + .018 * pow( lit, 14. ) ) + vec3( .9, .6, .25 ) * pow( under, 7. ) * .035;
	}
	if ( land > 0. ) {
		vec3 n2 = normalize( n + .05 * ( qNoise( ll * 5.3 ) - .5 ) * ( east + north ) );
		float shine = max( dot( reflect( - view, n2 ), lamp ), 0. ); shine *= shine; shine *= shine; shine *= shine;
		gold = vec3( 1., .66, .22 ) * ( .09 + .62 * max( dot( n2, lamp ), 0. ) ) + vec3( 1., .86, .52 ) * shine * .85;
	}
	c = mix( stone, gold, land );
	c += vec3( 1., .72, .30 ) * coast * .55 + ( 1. - land ) * vec3( 1., .7, .3 ) * qGrid( ll, 15. / zoom, .0 ) * .05;
	c += vec3( 1., .62, .20 ) * rim * .6;`,
    hologram: /* glsl */`
	// A projection in the app's colour: dots, coasts, grid and fine lines across the picture.
	float lines = .86 + .14 * sin( gl_FragCoord.y * 1.9 );
	float dots_ = qDots( ll, 1.5 / zoom ), grid = qGrid( ll, 15. / zoom, .2 );
	float ink = .018 + grid * .13 + land * .030 + dots_ * .88 + coast * .50 + ( 1. - land ) * smoothstep( .10, .5, mask.g ) * .10;
	ink = ink * lines + .06 * ( 1. - facing ) + rim * .95;
	// A beam that reads the globe from pole to pole while it is being moved.
	float beam = 92. - 184. * fract( qTime * .09 ) - ll.y;
	ink += qPace * ( beam > 0. ? exp( - beam * .09 ) : exp( beam * 1.4 ) ) * ( .16 + .35 * land );
	c = mix( qGround, mix( qAccent, vec3( 1. ), qPale > .5 ? 0. : .18 * dots_ ), clamp( ink, 0., 1. ) );`,
    atlas: /* glsl */`
	// An old chart: laid paper, sepia relief, waterlines drawn along the coasts.
	vec2 s = qSlope( qUv ); float h = sqrt( texture2D( qRelief, qUv, .4 ).r );
	float paper = qNoise( ll * .55 ) * .55 + qNoise( ll * 2.7 ) * .3 + qNoise( ll * 11. ) * .15;
	vec3 sheet = mix( vec3( .74, .60, .39 ), vec3( .90, .79, .58 ), paper ), sepia = vec3( .105, .045, .016 );
	float shade = clamp( dot( normalize( g - 10. * ( s.x * east + s.y * north ) ), normalize( g + .9 * north - .9 * east ) ) * 1.35 - .30, 0., 1.2 );
	vec3 ground = mix( sheet * vec3( .93, .84, .66 ), sheet * vec3( .66, .46, .30 ), smoothstep( .05, .8, h ) ) * ( .52 + .60 * shade );
	c = mix( sheet * vec3( .84, .90, .84 ), ground, land );
	float waves = qEvery( mask.g * 16., .12 ) * smoothstep( .05, .42, mask.g ) * ( 1. - land );
	c = mix( c, sepia, waves * .42 ); c = mix( c, sepia, qGrid( ll, 10. / zoom, .0 ) * .20 ); c = mix( c, vec3( .45, .06, .02 ), qLine( ll.y, .5 ) * .5 );
	c = mix( c, sepia, qLine( mask.r - .5, .8 ) * .88 );
	c *= mix( vec3( .40, .27, .16 ), vec3( 1.02 ), pow( facing, .5 ) );`,
    synthwave: /* glsl */`
	// The sun of an old video game: bands of sunset on the lands, a lit grid on the sea.
	float up = clamp( g.y * .5 + .5, 0., 1. );
	vec3 sunset = mix( vec3( .55, .02, .55 ), vec3( 1., .09, .28 ), smoothstep( .15, .48, up ) ); sunset = mix( sunset, vec3( 1., .62, .10 ), smoothstep( .50, .88, up ) );
	float bands = smoothstep( .10, .24, abs( fract( ll.y / 7. * zoom ) - .5 ) + .24 * smoothstep( .35, .8, up ) );
	vec3 sea = mix( vec3( .018, .002, .060 ), vec3( .050, .004, .110 ), up );
	float grid = qGrid( ll, 7.5 / zoom, .25 );
	sea += mix( vec3( 1., .04, .62 ), vec3( .02, .55, 1. ), up ) * grid * .42;
	c = mix( sea, sunset * ( .30 + .70 * bands ), land );
	c += vec3( 1., .72, .90 ) * coast * .7 + vec3( 1., .10, .55 ) * rim * 1.1;`
};

/** The styles there is a drawing for. */
export const SURFACES = Object.freeze(Object.keys(DRAW));

/**
 * The drawn surface on Globe.gl's globe `material`. `land()` gives the GeoJSON features, `file(path)` the best version
 * of a bundled texture; `wake()` draws; `once()` draws one frame;
 * `pace()` is 1 while the globe is used and falls to 0 before it stops drawing.
 * onFail: the graphics driver refused the shader, the caller shows the style's plain version.
 */
export function createSurface({ world, material, renderer, land, file, small, wake, once, pace, onFail }) {
    const Color = material.emissive.constructor, Vector3 = world.camera().position.constructor;
    const Texture = world.postProcessingComposer().renderTarget1.texture.constructor;
    const uniforms = {
        qPale: { value: 0 }, qTime: { value: 0 }, qPace: { value: 0 }, qShow: { value: 1 }, qDay: { value: null }, qNight: { value: null }, qRelief: { value: null }, qLand: { value: null }, qShore: { value: null },
        qSun: { value: new Vector3(0, 0, 1) }, qAccent: { value: new Color('#00ff88') }, qGround: { value: new Color('#05070b') }
    };
    const plain = { compile: material.onBeforeCompile, render: material.onBeforeRender, key: material.customProgramCacheKey };
    const ready = new Map(); // texture name → promise of the texture
    let mode = null, failed = false, sunTimer = null, shownAt = 0, lastFrame = 0;

    /** tile: 0 the globe itself; 1, 2 a map tile whose picture is the day's or the night's. */
    function compile(shader, tile = 0) {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 qAt;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tqAt = ( modelMatrix * vec4( position, 1.0 ) ).xyz;');
        shader.fragmentShader = shader.fragmentShader.replace('void main() {', `#define Q_TILE ${tile}\n${PRELUDE}${DRAW[mode]}${REVEAL}\nvoid main() {`)
            .replace('#include <opaque_fragment>', 'outgoingLight = qSurface();\n\t#include <opaque_fragment>');
    }
    const drawGlobe = shader => compile(shader);
    // The little that moves (the aurora, the neon's colours, the hologram's beam) moves only in frames drawn anyway, and
    // comes to rest before the globe does: pace() goes from 1 to 0.
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    function frame() {
        const now = performance.now(), passed = Math.min(.05, (now - lastFrame) / 1000), speed = still.matches ? 0 : pace();
        lastFrame = now;
        uniforms.qPace.value = speed; uniforms.qTime.value += passed * speed;
        const k = still.matches ? 1 : Math.min(1, (now - shownAt) / REVEAL_MS);
        uniforms.qShow.value = 1 - (1 - k) ** 2;
    }
    function install(name) {
        if (name === mode) return;
        mode = name;
        material.onBeforeCompile = name ? drawGlobe : plain.compile;
        material.onBeforeRender = name ? frame : plain.render;
        material.customProgramCacheKey = name ? () => `qglobe-surface-${name}` : plain.key;
        material.needsUpdate = true;
    }
    // A driver that refuses the shader must leave a globe on the screen, not a hole.
    const reportError = renderer.debug.onShaderError;
    renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
        if (!mode) { reportError?.(gl, program, vertex, fragment); return; }
        console.warn('Q-Globe: drawn surface not available here', gl.getShaderInfoLog(fragment)?.slice(0, 300) || gl.getProgramInfoLog(program)?.slice(0, 300));
        failed = true;
        setTimeout(() => { hide(); onFail?.(); }, 0);
    };

    function finish(texture, colour) {
        texture.colorSpace = colour ? 'srgb' : '';
        texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
        texture.needsUpdate = true;
        return texture;
    }
    async function picture(name) {
        const image = new Image();
        image.src = new URL(file(FILES[name]), document.baseURI).href;
        await image.decode();
        return finish(new Texture(image), name !== 'relief');
    }
    /** The lands: their sharp shape, and the same spread out over the sea. */
    async function landShapes() {
        const features = await land();
        if (!features.length) throw new Error('no land');
        const width = small ? 2048 : 4096, height = width / 2;
        const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
        const shape = canvas(width, height), s = shape.getContext('2d');
        s.fillStyle = '#fff';
        for (const { geometry } of features) {
            for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
                s.beginPath();
                for (const ring of polygon) { ring.forEach(([lng, lat], i) => s[i ? 'lineTo' : 'moveTo']((lng + 180) / 360 * width, (90 - lat) / 180 * height)); s.closePath(); }
                s.fill('evenodd');
            }
        }
        // White on black, painted three times so that the blur goes across the date line.
        const spread = (w, blur) => {
            const layer = canvas(w, w / 2), l = layer.getContext('2d');
            l.fillStyle = '#000'; l.fillRect(0, 0, w, w / 2);
            l.filter = `blur(${blur}px)`;
            for (const x of [-w, 0, w]) l.drawImage(shape, x, 0, w, w / 2);
            return finish(new Texture(layer), false);
        };
        return { land: spread(width, width / 2048), shore: spread(1024, 6.5) };
    }
    function need(name) {
        if (!ready.has(name)) {
            const wait = name === 'land' ? landShapes() : picture(name);
            ready.set(name, wait);
            wait.catch(() => ready.delete(name)); // asked again the next time
        }
        return ready.get(name);
    }

    function followSun() {
        uniforms.qSun.value.set(...sceneVector(subsolarPoint()));
        once();
    }
    /** Draws `name` once its pictures are there; false when they could not be had (or the driver refuses the shader). */
    async function show(name, { accent, ground, pale = false }, current) {
        if (failed || !DRAW[name]) return false;
        let pictures;
        try { pictures = await Promise.all(['land', ...NEEDS[name]].map(async n => [n, await need(n)])); } catch { return false; }
        if (!current()) return true;
        const slot = { day: 'qDay', night: 'qNight', relief: 'qRelief' };
        for (const [n, picture_] of pictures) {
            if (n === 'land') { uniforms.qLand.value = picture_.land; uniforms.qShore.value = picture_.shore; } else uniforms[slot[n]].value = picture_;
        }
        uniforms.qAccent.value.set(accent); uniforms.qGround.value.set(ground); uniforms.qPale.value = pale ? 1 : 0;
        clearInterval(sunTimer); sunTimer = null;
        if (name === 'live') { followSun(); sunTimer = setInterval(followSun, 60000); }
        if (name !== mode) shownAt = performance.now();
        install(name); wake();
        return true;
    }
    function hide() { clearInterval(sunTimer); sunTimer = null; install(null); wake(); }
    /** A map tile's material, drawn like the globe; kind: 'day' or 'night', what the tile's picture shows. */
    function dressTile(m, kind) {
        const tile = kind === 'day' ? 1 : 2, name = mode;
        m.onBeforeCompile = shader => compile(shader, tile);
        m.customProgramCacheKey = () => `qglobe-tile-${name}-${tile}`;
        m.needsUpdate = true;
    }
    /** How high the sun is at a place, as a sine: above 0 by day. */
    const sunAt = place => { const v = sceneVector(place), s = uniforms.qSun.value; return v[0] * s.x + v[1] * s.y + v[2] * s.z; };
    return { show, hide, dressTile, sunAt, mode: () => mode, destroy: () => { clearInterval(sunTimer); renderer.debug.onShaderError = reportError; } };
}
