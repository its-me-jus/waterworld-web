import * as THREE from 'three'
import { Sky } from 'three/addons/objects/Sky.js'
import type { Climate } from './climate'
import { cumulusAtlas, cumulusLighting } from './cumulus'

export type SkyRig = {
  sky: Sky
  clouds: THREE.Mesh
  stars: THREE.Points
  milky: THREE.Mesh
  moon: THREE.Group
  sunDir: THREE.Vector3
  /** Where the moon sits in the sky — the sea catches it once the sun is down. */
  moonDir: THREE.Vector3
  sunLight: THREE.DirectionalLight
  hemi: THREE.HemisphereLight
  horizonColor: THREE.Color
  /** The far sea's colour, for the strip below the horizon seen from height. */
  seaFar: THREE.Color
  /** Baseline hemisphere colours — the frame loop restores from these in air. */
  dayHemiSky: THREE.Color
  dayHemiGround: THREE.Color
  update: (time: number, climate: Climate) => void
  /**
   * Park the shadow frustum on the player. A directional light shadows a fixed
   * box, so the box has to travel; snapping it to whole shadow texels is what
   * stops every edge in the world crawling as you walk.
   */
  focusShadow: (x: number, y: number, z: number) => void
}

const cloudVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const cloudFragment = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uTint;
uniform vec3 uShadow;
uniform float uCover;
uniform float uOpacity;
uniform vec3 uHaze;
uniform float uEmber;

varying vec3 vDir;

${cumulusLighting}

float hash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = mat2(1.74, 1.19, -1.19, 1.74) * p + vec2(3.4, 7.7);
    a *= 0.5;
  }
  return v;
}

// Two distant rows sit on different condensation levels. Tile selection wraps
// around north and each small tower tapers back to the clear sky at its edges.
vec4 bank(float longitude, float cells, float floorY, float lift, vec3 dir,
          float side, float forward, float storm) {
  float p = longitude * cells;
  float id = mod(floor(p), cells);
  float h = hash(vec2(id + 7.0, cells * 3.3));
  float height = lift * (0.58 + 0.77 * h);
  vec2 uv = vec2(fract(p), (dir.y - floorY) / height + 0.15);
  float tile = mod(id * 3.0 + cells + floor(h * 4.0), 8.0);
  float mirror = h > 0.5 ? 1.0 : -1.0;
  uv.x = (uv.x - 0.5) * mirror + 0.5;
  vec4 density = texture2D(uCumulus, cloudUV(clamp(uv, 0.0, 1.0), tile));
  float weight = smoothstep(0.0, 0.07, uv.y) * (1.0 - smoothstep(0.94, 1.0, uv.y));
  weight *= smoothstep(0.0, 0.03, min(uv.x, 1.0 - uv.x));
  float activity = smoothstep(0.24, 0.52, hash(vec2(id, cells + 4.7)) + storm * 0.45);
  // Isolated high towers, a more continuous line of distant clouds below.
  if (cells > 16.0) activity = mix(0.28 + 0.38 * hash(vec2(id, 0.25)), 1.0, activity);
  vec3 col = shadeCumulus(density, uv.y, side * mirror, forward, uSunDir,
                          uShadow * 1.65, uTint * (2.06 - 1.08 * storm));
  col = mix(col, uHaze, 0.38 * (1.0 - smoothstep(0.0, 0.15, dir.y)));
  // At grazing angles the dense cores stay violet. The thin edges and
  // the path through the sunward side of the cloud catch the last light.
  if (uEmber > .001) {
    float scatter = pow(max(forward, 0.), 5.);
    float path = mix(density.r, density.b, smoothstep(-.28,.28,side * mirror)) / max(.05,density.a);
    float rim = pow(1. - density.a, 1.7) + .21 * path;
    vec3 base = mix(uShadow, uHaze, .19 + .14 * scatter);
    vec3 fire = mix(vec3(.69,.102,.083), vec3(2.55,.75,.10), scatter);
    col = mix(col, base + fire * rim + col * .26, uEmber);
  }
  return vec4(col, density.a * weight * activity);
}

void main() {
  vec3 d = normalize(vDir);
  if (d.y < 0.0) discard;
  float storm = 1.0 - smoothstep(0.13, 0.56, uCover);
  float sun = max(dot(d, uSunDir), 0.0);

  // A distant veil of sheared ice, then a lower, denser deck as a front moves in.
  vec2 uv = d.xz / (d.y + 0.15);
  vec2 drift = vec2(0.0034, 0.0021) * uTime;
  vec2 wind = mat2(0.8, -0.6, 0.6, 0.8) * (uv - drift);
  float sheet = fbm(uv * 1.16 - drift);
  float strands = fbm(wind * vec2(0.82, 4.8) + vec2(0.3, sheet * 2.25) + drift * 0.45);
  float fibres = smoothstep(0.44, 0.81, strands) * smoothstep(0.29, 0.75, sheet);
  float deck = smoothstep(uCover, uCover + 0.16, sheet * 0.75 + strands * 0.25);
  float alpha = max(0.52 * fibres, deck * mix(0.22, 1.0, storm)) * uOpacity;
  alpha *= smoothstep(0.0, mix(0.17, 0.132, storm), d.y);
  vec3 col = mix(uShadow, uTint, max(0.0, 0.76 - storm * (0.08 + 0.84 * sheet)));
  col += uTint * pow(sun, 6.0) * (1.0 - storm) * 0.68;
  if (uEmber > .001) {
    // Long wind-stretched threads of high ice are still lit from below
    // after the lower deck has entered the shadow of the planet.
    float glow = pow(sun, 3.) * (1. - smoothstep(.28,.95,d.y));
    float filament = smoothstep(.41,.74,strands) * smoothstep(.26,.62,sheet);
    float density = smoothstep(.50,.79,sheet);
    vec3 silk = mix(vec3(.56,.124,.17), vec3(2.,.48,.14), glow);
    col = mix(col, mix(silk, uShadow, .90 * density), uEmber);
    alpha = mix(alpha, (.54 * filament + .39 * density) * smoothstep(.07,.25,d.y), uEmber);
  }

  // Composite in premultiplied light. A thin veil brightens the air at
  // the horizon while the water below it still has a visible edge.
  float haze = (1.0 - smoothstep(0.0, 0.044, d.y)) * 0.44;
  vec3 mist = uHaze * 1.14 + uTint * (0.16 + 0.16 * sun);
  vec4 cloud = vec4(col * alpha + mist * haze * (1.0 - alpha), alpha + haze * (1.0 - alpha));
  if (d.y < 0.32) {
    float longitude = atan(d.x, d.z) * 0.15915494 + 0.5;
    float side = dot(normalize(vec2(-d.z, d.x)), uSunDir.xz);
    vec4 low = bank(longitude + 0.027 + uTime * 0.000048, 19.0, 0.002, 0.094, d, side, sun, storm);
    vec4 high = bank(longitude + 0.032 + uTime * 0.000083, 12.0, 0.032, 0.217, d, side, sun, storm);
    float open = 1.0 - storm * 0.88;
    low.a *= 0.85 * open * smoothstep(0.0, 0.025, d.y);
    high.a *= 0.94 * open * smoothstep(0.015, 0.092, d.y);
    // Preserve the hot disc through wispy cloud.
    float through = 1. - uEmber * .6 * smoothstep(.993,1.,sun);
    low.a *= through;
    high.a *= through;
    cloud = mix(cloud, vec4(low.rgb, 1.0), low.a);
    cloud = mix(cloud, vec4(high.rgb, 1.0), high.a);
  }

  gl_FragColor = vec4(cloud.rgb / max(0.0001, cloud.a), cloud.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const starVertex = /* glsl */ `
attribute float aSize;
attribute float aBright;
attribute float aPhase;

uniform float uTime;
uniform float uOpacity;

varying float vBright;
varying float vTwinkle;

void main() {
  float twinkle = 0.9 + 0.1 * sin(uTime * (0.7 + aPhase * 1.4) + aPhase * 6.28318);
  vBright = aBright;
  vTwinkle = twinkle;

  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * (0.85 + aBright * 0.55) * twinkle * mix(0.55, 1.0, uOpacity);
}
`

const starFragment = /* glsl */ `
uniform float uOpacity;

varying float vBright;
varying float vTwinkle;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = dot(p, p);
  if (r > 1.0) discard;

  // Soft core — bright stars keep a pin, dim ones stay faint dust
  float core = exp(-r * mix(4.5, 2.2, vBright));
  float halo = exp(-r * 1.1) * 0.35;
  float a = (core + halo) * vBright * vTwinkle * uOpacity;
  if (a < 0.01) discard;

  vec3 col = mix(vec3(0.72, 0.82, 0.95), vec3(0.92, 0.95, 1.0), vBright);
  gl_FragColor = vec4(col, a);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const milkyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const milkyFragment = /* glsl */ `
uniform float uOpacity;

varying vec3 vDir;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.13 + vec2(17.2, 9.1);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  if (d.y < 0.02) discard;

  // Tilted galactic plane — rotate into a frame where Y is "off the band".
  // Use the continuous xz projection for noise (never atan): atan(y,x) has a
  // ±π branch cut that painted a hard vertical seam through the night sky.
  float tilt = 0.55;
  float cy = cos(tilt);
  float sy = sin(tilt);
  vec3 g = vec3(d.x, d.y * cy + d.z * sy, -d.y * sy + d.z * cy);
  float band = g.y;

  float ridge = exp(-pow(abs(band) / 0.32, 1.35));
  float grit = fbm(g.xz * 2.4 + vec2(band * 3.0, 0.0));
  float dust = fbm(g.xz * 6.2 + vec2(2.0 + band * 5.0, band * 8.0));
  float mask = ridge * (0.35 + grit * 0.45) * (0.55 + dust * 0.4);
  mask *= smoothstep(0.04, 0.28, d.y);

  float alpha = mask * uOpacity * 0.32;
  if (alpha < 0.002) discard;

  vec3 col = mix(vec3(0.55, 0.62, 0.78), vec3(0.82, 0.88, 0.96), grit);
  gl_FragColor = vec4(col, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const moonDiscFragment = /* glsl */ `
uniform float uOpacity;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float edge = smoothstep(1.0, 0.82, r);
  float shade = 0.88 + 0.12 * (1.0 - p.x * 0.4 - p.y * 0.15);
  vec3 col = vec3(0.91, 0.93, 0.97) * shade;
  gl_FragColor = vec4(col, edge * uOpacity);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const moonHaloFragment = /* glsl */ `
uniform float uOpacity;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  // Soft falloff all the way to zero — a hard discard used to leave a crisp
  // circular chord across the night sky that read as a "seam".
  float a = exp(-r * r * 2.4) * 0.55 * uOpacity;
  a *= 1.0 - smoothstep(0.72, 1.0, r);
  if (a < 0.002) discard;
  gl_FragColor = vec4(0.78, 0.84, 0.95, a);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

/** Billboard that faces the camera; mesh scale sets the on-screen disc size. */
const moonSpriteVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  // Center in view space, then expand by the mesh's world scale (PlaneGeometry is ±0.5)
  float sx = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));
  float sy = length(vec3(modelMatrix[1][0], modelMatrix[1][1], modelMatrix[1][2]));
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.x += position.x * sx;
  mv.y += position.y * sy;
  gl_Position = projectionMatrix * mv;
}
`

const DAY_HORIZON = new THREE.Color('#7fa8c6')
const DUSK_HORIZON = new THREE.Color('#f39770')
const NIGHT_HORIZON = new THREE.Color('#08141f')
const STORM_HORIZON = new THREE.Color('#43586a')

const DAY_CLOUD = new THREE.Color('#f6f1e6')
const DAY_CLOUD_SHADOW = new THREE.Color('#5d7c94')
const STORM_CLOUD = new THREE.Color('#788b9f')
const STORM_CLOUD_SHADOW = new THREE.Color('#1c2336')
const NIGHT_CLOUD = new THREE.Color('#1a222c')
/** Low sun lights the cloud deck from underneath — rose and amber, not grey. */
const DUSK_CLOUD = new THREE.Color('#ff946a')
const DUSK_SHADOW = new THREE.Color('#563a62')
const DUSK_SKYLIGHT = new THREE.Color('#cc9caa')
const GRAZING_KEY = new THREE.Color('#ffac63')
const FLASH_HAZE = new THREE.Color('#9caee8')
const NIGHT_CLOUD_SHADOW = new THREE.Color('#05080c')

/** See the note where it's wired in — brings Preetham's radiances into the
 * same range as the light rig that lights everything under them. */
const skyScale = { value: 0.3 }
/**
 * What the dome shows below the horizon. Only seen from height, in the strip
 * between the end of the sea mesh and the true horizon, where the plain dome
 * painted a white band; main.ts sets it to the far sea's hazy blue.
 */
const seaFar = { value: new THREE.Color(0.5, 0.6, 0.68) }
/** The horizon haze, shared with the cloud shell, for the sea line seen from height. */
const seaHaze = { value: new THREE.Color(0.8, 0.86, 0.9) }

/** Fixed moon direction — high enough to read, offset from the sun track. */
const MOON_ELEVATION = 42
const MOON_AZIMUTH = 210
const MOON_DISTANCE = 4200

/** Sky dome + drifting cloud layer + matched sun/ambient lights. */
export function createSky(
  scene: THREE.Scene,
  elevationDeg = 30,
  azimuthDeg = 155,
  opts: { shadows?: boolean; shadowSize?: number; shadowExtent?: number } = {},
): SkyRig {
  const sky = new Sky()
  // Stock Sky uses a 1×1×1 box (two tris per face). At night the Preetham
  // gradient is steep enough that those faces crease into hard meridians.
  // Keep a box (the shader's far-plane trick expects it) but tessellate it.
  sky.geometry.dispose()
  sky.geometry = new THREE.BoxGeometry(1, 1, 1, 48, 48, 48) as unknown as typeof sky.geometry
  sky.scale.setScalar(6000)
  sky.frustumCulled = false
  scene.add(sky)

  const atmosphere = { value: new THREE.Vector2(1, 0) }
  const ember = { value: 0 }
  const u = sky.material.uniforms
  u['turbidity'].value = 1.8
  u['rayleigh'].value = 1.55
  u['mieCoefficient'].value = 0.0025
  u['mieDirectionalG'].value = 0.8
  // Three.js Sky ships with its own cloud layer at 0.4 coverage. We draw a
  // separate deck; leaving both on stacked a muddy night band with its own
  // seams. Kill the built-in clouds.
  if (u['cloudCoverage']) u['cloudCoverage'].value = 0
  if (u['cloudDensity']) u['cloudDensity'].value = 0
  // Never fog the dome — Exp2 fog at sky distance paints a flat slab over it.
  sky.material.fog = false

  // The Preetham fit hands back radiances around 2–5 at noon, which was fine
  // when the material tone-mapped its own output and clamped everything above
  // 1 into the same white. Rendering to a linear buffer, those numbers survive
  // to the end of the frame, and 5 is four stops past the sand — the sky
  // arrives at the tone map already flat white with nowhere left to go. Scaled
  // down it sits a stop over the sunlit ground instead, which is where a
  // photographed sky sits, and the zenith gets to stay blue.
  sky.material.onBeforeCompile = (shader) => {
    shader.uniforms.uSkyScale = skyScale
    shader.uniforms.uCloudTint = cloudMat.uniforms.uTint
    shader.uniforms.uDriftTime = cloudMat.uniforms.uTime
    shader.uniforms.uAtmosphere = atmosphere
    shader.uniforms.uEmber = ember
    shader.uniforms.uSeaFar = seaFar
    shader.uniforms.uSeaHaze = seaHaze
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform float uSkyScale;
        uniform float uDriftTime;
        uniform vec3 uCloudTint;
        uniform vec2 uAtmosphere;
        uniform float uEmber;
        uniform vec3 uSeaFar;
        uniform vec3 uSeaHaze;
        void main() {`)
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        // Above the horizon, air scatter. Below, a darker band beyond the
        // last meshed wave. Retain a thin edge between water and atmosphere,
        // deepening to the far sea colour as the line of sight dips
        // by the rule the ocean mesh uses for its own far water (ocean.ts).
        `float skyY = direction.y;
        // Keep the Preetham angular response, reserving the HDR headroom
        // for the solar disc. An unbounded scattering lobe turns the lower
        // sky into a broad white sheet when we look towards a low sun.
        float air = pow(clamp(1.0 - max(0.0, skyY), 0.0, 1.0), 5.8);
        float facing = max(cosTheta, 0.0);
        float sunY = vSunDirection.y;
        float day = uAtmosphere.x;
        float storm = uAtmosphere.y;
        float golden = (1.0 - smoothstep(0.03, 0.49, sunY)) * smoothstep(-0.20, 0.05, sunY);
        vec3 seaSky = mix(vec3(0.037, 0.188, 0.47), vec3(0.295, 0.70, 1.12), air);
        seaSky *= mix(vec3(0.65, 0.60, 0.53), vec3(1.0), day);
        vec3 scatter = texColor * uSkyScale;
        scatter /= 1.0 + dot(scatter, vec3(0.29, 0.59, 0.12)) * 0.92;
        vec3 skyCol = mix(scatter, seaSky, 0.75);
        skyCol = mix(vec3(0.001, 0.004, 0.012) * (1.0 + air), skyCol, day);
        vec3 amber = vec3(1.0, 0.48, 0.17);
        skyCol += amber * golden * (0.12 + 0.72 * air) * (0.24 + 0.92 * pow(facing, 3.0));
        // Near the terminator the low atmosphere still transmits amber
        // light. Above it, the earth's shadow brings out a violet belt.
        if (uEmber > .001) {
          float last = smoothstep(-.16, .08, sunY);
          float west = pow(facing, 3.);
          float height = max(skyY, 0.) / (.6 + .47 * last);
          vec3 azure = vec3(.028,.042,.155) * (.35 + day);
          vec3 belt = mix(vec3(.155,.060,.162),vec3(.56,.095,.117),west);
          vec3 gold = mix(vec3(.67,.153,.099),vec3(2.08,.47,.074),west);
          vec3 glow = mix(gold, belt, smoothstep(.01,.32,height));
          glow = mix(glow, azure, smoothstep(.16,.69,height));
          skyCol = mix(skyCol, glow * (.26 + .74 * last), uEmber);
        }
        vec3 overcast = mix(uSeaHaze * vec3(.32,.42,.55), uSeaHaze * 1.26, air);
        skyCol = mix(skyCol, overcast, storm * .96);
        vec3 sunHue = mix(vec3(1.0, 0.28, 0.05), vec3(1.0, 0.95, 0.86), smoothstep(0.0, 0.42, sunY));
        float aureole = 0.48 * pow(facing, 24.0) + 1.32 * pow(facing, 144.0) + 3.2 * pow(facing, 1200.0);
        float direct = smoothstep(-.10, .064, sunY) * (1. - smoothstep(.03,.82,storm));
        // Flatten the solar limb just before it meets the sea. Keep the
        // centre on the physical sun vector used for rays and reflections.
        vec3 axis = direction - vSunDirection;
        axis.y *= 1. + .12 * uEmber;
        float radius = length(axis);
        float edge = max(.0008, fwidth(radius));
        float limb = mix(.008, .026, uEmber);
        float disc = 1. - smoothstep(limb - edge, limb + edge, radius);
        // Conserve the light fed into the shaft buffer as the disc grows.
        float peak = 22. * .008 * .008 / (limb * limb);
        skyCol += direct * (sunHue * aureole + mix(sunHue,vec3(1.,.76,.35),uEmber) * peak * disc);
        vec3 seaLine = mix(uSeaFar, uSeaHaze, 0.42);
        vec3 belowCol = mix(seaLine, uSeaFar, smoothstep(0.0, 0.080, -skyY));
        // Beyond the last ripple of the ocean mesh, the trade wind still
        // darkens patches of the sea. Project them onto the same water plane
        // so they stay anchored as we fly over. Fade the tightest scales
        // before a pixel's footprint becomes larger than a patch.
        float dip = -skyY;
        if (cameraPosition.y > 25.0 && dip > 0.002 && dip < 0.30) {
          float weight = smoothstep(25.0, 140.0, cameraPosition.y)
                       * smoothstep(0.006, 0.045, dip)
                       * (1.0 - smoothstep(0.18, 0.30, dip));
          vec2 seaPos = cameraPosition.xz + direction.xz * (cameraPosition.y / dip);
          vec2 wind = mat2(0.83, -0.56, 0.56, 0.83) * seaPos;
          vec2 eddy = wind * vec2(0.00080, 0.00136) - vec2(0.0023, 0.00037) * uDriftTime;
          float broad = noise(eddy);
          float flake = noise(eddy * 3.5 + broad * 1.74);
          float riffle = noise(eddy * vec2(8.0, 11.0) + 2.96 * flake);
          float distant = noise(eddy * vec2(22.0, 31.0) + 3.52 * riffle);
          float strength = (broad - 0.50) * 0.17
            + (flake - 0.50) * 0.15 * smoothstep(0.013, 0.061, dip)
            + (riffle - 0.50) * 0.13 * smoothstep(0.032, 0.104, dip)
            + (distant - 0.50) * 0.16 * smoothstep(0.054, 0.135, dip);
          belowCol *= 1.0 + weight * (strength * vec3(1.24, 0.96, 0.77) -
            vec3(0.34, 0.13, 0.02) * smoothstep(0.012, 0.185, dip));
        }
        // Carry the mist on the dome down by a few pixels, avoiding a
        // staircase as the parachute rolls and the horizon turns diagonal.
        vec3 mist = uSeaHaze * 1.14 + uCloudTint * (0.16 + 0.16 * facing);
        float salt = smoothstep(25.0, 160.0, cameraPosition.y) * (1.0 - smoothstep(0.0, 0.067, dip));
        belowCol = mix(belowCol, mist, salt * (0.31 + 0.22 * facing));
        belowCol = mix(belowCol, mix(skyCol, mist, 0.44), smoothstep(-0.006, 0.0, skyY));
        gl_FragColor = vec4(skyY < 0.0 ? belowCol : skyCol, 1.0);`,
      )
  }

  const sunDir = new THREE.Vector3()
  sunDir.setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(90 - elevationDeg),
    THREE.MathUtils.degToRad(azimuthDeg),
  )
  u['sunPosition'].value.copy(sunDir)

  const sunLight = new THREE.DirectionalLight(0xfff0d4, 2.2)
  sunLight.position.copy(sunDir).multiplyScalar(200)
  scene.add(sunLight)
  scene.add(sunLight.target)

  const shadowExtent = opts.shadowExtent ?? 78
  const shadowSize = opts.shadowSize ?? 2048
  if (opts.shadows) {
    sunLight.castShadow = true
    sunLight.shadow.mapSize.set(shadowSize, shadowSize)
    const cam = sunLight.shadow.camera
    cam.left = -shadowExtent
    cam.right = shadowExtent
    cam.top = shadowExtent
    cam.bottom = -shadowExtent
    cam.near = 1
    cam.far = 620
    cam.updateProjectionMatrix()
    // Palm blades and grass are single-sided sheets a few centimetres thick;
    // a plain depth bias either acne-stripes them or lifts the shadow off the
    // sand. Normal bias moves the sample along the surface instead, which is
    // the only setting that holds for both.
    sunLight.shadow.bias = -0.0004
    sunLight.shadow.normalBias = 0.28
    // PCF's kernel is the only softness available now that the soft variant is
    // gone; a wide-ish radius reads as a canopy's diffuse edge rather than a
    // stencil, and hides the map's resolution on a phone.
    sunLight.shadow.radius = 2.4
  }

  const hemi = new THREE.HemisphereLight(0x9dc6e8, 0x07202b, 0.4)
  scene.add(hemi)

  const cloudGeo = new THREE.SphereGeometry(3200, 64, 32)
  const cloudMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone() },
      uTint: { value: DAY_CLOUD.clone() },
      uShadow: { value: DAY_CLOUD_SHADOW.clone() },
      uCover: { value: 0.58 },
      uOpacity: { value: 1 },
      uEmber: ember,
      uHaze: { value: DAY_HORIZON.clone() },
      uCumulus: { value: cumulusAtlas() },
    },
    vertexShader: cloudVertex,
    fragmentShader: cloudFragment,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    fog: false,
  })
  const clouds = new THREE.Mesh(cloudGeo, cloudMat)
  clouds.renderOrder = -8
  clouds.frustumCulled = false
  scene.add(clouds)

  // Varied starfield — sizes and brightness seeded once, twinkle in the shader
  const starCount = 2600
  const starPos = new Float32Array(starCount * 3)
  const starSize = new Float32Array(starCount)
  const starBright = new Float32Array(starCount)
  const starPhase = new Float32Array(starCount)
  for (let i = 0; i < starCount; i++) {
    const su = Math.random()
    const sv = Math.random()
    const theta = su * Math.PI * 2
    const phi = Math.acos(0.05 + sv * 0.95)
    const r = 4500
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta)
    starPos[i * 3 + 1] = r * Math.cos(phi)
    starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta)

    // Power curve: many dim, few bright
    const mag = Math.pow(Math.random(), 2.4)
    starBright[i] = 0.25 + mag * 0.75
    starSize[i] = 1.3 + mag * 3.4
    starPhase[i] = Math.random()
  }
  const starGeo = new THREE.BufferGeometry()
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3))
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1))
  starGeo.setAttribute('aBright', new THREE.BufferAttribute(starBright, 1))
  starGeo.setAttribute('aPhase', new THREE.BufferAttribute(starPhase, 1))
  const starMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
    },
    vertexShader: starVertex,
    fragmentShader: starFragment,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    fog: false,
  })
  const stars = new THREE.Points(starGeo, starMat)
  stars.frustumCulled = false
  stars.renderOrder = -11
  scene.add(stars)

  // Soft Milky Way band — only reads on clear nights
  const milkyMat = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0 },
    },
    vertexShader: milkyVertex,
    fragmentShader: milkyFragment,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    fog: false,
  })
  const milky = new THREE.Mesh(new THREE.SphereGeometry(4400, 96, 48), milkyMat)
  milky.frustumCulled = false
  milky.renderOrder = -12
  milky.visible = false
  scene.add(milky)

  // Moon disc + soft halo, billboarded toward the camera
  const moonDir = new THREE.Vector3()
  moonDir.setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(90 - MOON_ELEVATION),
    THREE.MathUtils.degToRad(MOON_AZIMUTH),
  )

  const moon = new THREE.Group()
  moon.visible = false
  moon.frustumCulled = false
  // Three sorts by group first. Keep the moon in the same group order
  // as the sky so its disc follows the stars and sits behind the clouds.
  moon.renderOrder = 0

  const discMat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0 } },
    vertexShader: moonSpriteVertex,
    fragmentShader: moonDiscFragment,
    transparent: true,
    depthWrite: false,
    fog: false,
  })
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), discMat)
  disc.scale.setScalar(140)
  disc.renderOrder = -9

  const haloMat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0 } },
    vertexShader: moonSpriteVertex,
    fragmentShader: moonHaloFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  })
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), haloMat)
  halo.scale.setScalar(420)
  halo.renderOrder = -10

  moon.add(halo)
  moon.add(disc)
  moon.position.copy(moonDir).multiplyScalar(MOON_DISTANCE)
  moon.userData.ox = moon.position.x
  moon.userData.oy = moon.position.y
  moon.userData.oz = moon.position.z
  scene.add(moon)

  const horizonColor = DAY_HORIZON.clone()
  const dayHemiSky = new THREE.Color(0x9dc6e8)
  const dayHemiGround = new THREE.Color(0x07202b)
  const scratch = new THREE.Color()
  const sunTint = new THREE.Color()
  const lightDir = new THREE.Vector3().copy(sunDir)

  // Scratch vectors for the shadow follow — allocating per frame here would
  // churn the GC on the hot path
  const focusPoint = new THREE.Vector3()
  const lightRight = new THREE.Vector3()
  const lightUp = new THREE.Vector3()
  const worldUp = new THREE.Vector3(0, 1, 0)

  function focusShadow(x: number, y: number, z: number) {
    if (!sunLight.castShadow) return
    const texel = (sunLight.shadow.camera.right * 2) / shadowSize
    focusPoint.set(x, y, z)
    // Build the light's screen basis and round the focus onto its texel grid.
    // Without this the shadow map resamples the world every frame and every
    // frond edge shimmers as you walk.
    lightRight.crossVectors(worldUp, lightDir)
    if (lightRight.lengthSq() < 1e-6) lightRight.set(1, 0, 0)
    lightRight.normalize()
    lightUp.crossVectors(lightDir, lightRight).normalize()
    const u = Math.round(focusPoint.dot(lightRight) / texel) * texel
    const v = Math.round(focusPoint.dot(lightUp) / texel) * texel
    const w = focusPoint.dot(lightDir)
    focusPoint
      .set(0, 0, 0)
      .addScaledVector(lightRight, u)
      .addScaledVector(lightUp, v)
      .addScaledVector(lightDir, w)
    sunLight.target.position.copy(focusPoint)
    sunLight.target.updateMatrixWorld()
    sunLight.position.copy(focusPoint).addScaledVector(lightDir, 300)
  }

  return {
    sky,
    clouds,
    stars,
    milky,
    moon,
    sunDir,
    moonDir,
    sunLight,
    hemi,
    horizonColor,
    dayHemiSky,
    dayHemiGround,
    focusShadow,
    /** The far sea's colour, for the strip below the horizon seen from height. */
    seaFar: seaFar.value,
    update(time: number, climate: Climate) {
      cloudMat.uniforms.uTime.value = time
      starMat.uniforms.uTime.value = time

      sunDir.setFromSphericalCoords(
        1,
        THREE.MathUtils.degToRad(90 - climate.sunElevation),
        THREE.MathUtils.degToRad(climate.sunAzimuth),
      )
      u['sunPosition'].value.copy(sunDir)
      cloudMat.uniforms.uSunDir.value.copy(sunDir)

      const day = climate.daylight
      const storm = climate.storm
      const fair = climate.fair
      atmosphere.value.set(day, storm)
      // Warmth peaks with the sun at the horizon and fades either side of it
      const dusk = THREE.MathUtils.clamp(1 - Math.abs(climate.sunElevation - 3) / 15, 0, 1)
      const elevation = climate.sunElevation
      ember.value = THREE.MathUtils.smoothstep(elevation, -13, -1)
        * (1 - THREE.MathUtils.smoothstep(elevation, 6, 22)) * fair
      const night = Math.max(0, 1 - day)
      // The night sky itself — stars, moon, Milky Way — waits until the sun is
      // properly below the horizon rather than fading in at sunset
      const dark = THREE.MathUtils.smoothstep(-climate.sunElevation, 2, 13)

      // Horizon: day → dusk blush → night, then storm greys it out.
      // Floor the night mix so the sky never goes pure black — open ocean
      // at midnight still needs a readable horizon.
      const nightAmt = Math.min(0.9, night)
      scratch.copy(DAY_HORIZON).lerp(NIGHT_HORIZON, nightAmt)
      scratch.lerp(DUSK_HORIZON, dusk * .8 * fair)
      scratch.lerp(STORM_HORIZON, storm * .9)
      horizonColor.copy(scratch)

      // Physical sky params — storms muddy the air, night drops the scatter
      // so the starfield isn't fighting grey Rayleigh. More Rayleigh and less
      // Mie than looks right on paper: the tone map now runs at the end of the
      // frame on real HDR values, and it flattens a pale sky into a white band
      // unless the zenith is given somewhere deeper to go.
      u['turbidity'].value = THREE.MathUtils.lerp(1.0, 12, storm) + night * 1.8
      u['rayleigh'].value = THREE.MathUtils.lerp(0.18, 2.7, day) * (1 - storm * 0.55)
      u['mieCoefficient'].value = 0.0014 + storm * 0.018 + night * 0.003

      // Cloud deck: lower uCover = more cloud. Storms fill the sky.
      cloudMat.uniforms.uCover.value = THREE.MathUtils.lerp(0.62, 0.12, storm)
      cloudMat.uniforms.uTint.value
        .copy(DAY_CLOUD)
        .lerp(NIGHT_CLOUD, night)
        .lerp(DUSK_CLOUD, ember.value * .88)
        .lerp(STORM_CLOUD, storm)
      cloudMat.uniforms.uShadow.value
        .copy(DAY_CLOUD_SHADOW)
        .lerp(NIGHT_CLOUD_SHADOW, night)
        .lerp(DUSK_SHADOW, ember.value)
        .lerp(STORM_CLOUD_SHADOW, storm)
      cloudMat.uniforms.uOpacity.value = THREE.MathUtils.lerp(0.55, 1, Math.max(storm, 1 - day * 0.5))

      // Lights — after dusk the directional becomes cool moon fill from the moon.
      // Keep a readable floor of fill so silhouettes hold, but leave room for
      // campfire PointLights to own the warm pools on the sand.
      //
      // The key is deliberately huge next to the fill. A directional at 2.6 put
      // barely a quarter of the light on sunlit sand, with skylight supplying
      // the rest, and a subject lit three-quarters by ambient has no modelling
      // in it — every surface reads as its own albedo and the island flattens
      // into a painted backdrop. Noon is roughly nine parts sun to one part
      // sky, and the tone map at the end of the chain is what brings that back
      // into a displayable range.
      const sunUp = Math.max(0, climate.sunElevation / 62)
      const moonLift = night * (1 - storm * 0.75)
      const dayIntensity = THREE.MathUtils.lerp(0.3, 9.0, Math.pow(sunUp, 1.3)) * (1 - storm * 0.85)
      const nightIntensity = THREE.MathUtils.lerp(0.5, 0.72, fair) * moonLift
      // A little cool spill reaches the island from the lit cloud bank.
      const flash = climate.lightning
      sunLight.intensity = Math.max(dayIntensity, nightIntensity) + flash * 1.75

      sunTint.setRGB(1, 0.94, 0.83).lerp(new THREE.Color('#8a9bb8'), night)
      sunTint.lerp(GRAZING_KEY, ember.value * THREE.MathUtils.smoothstep(elevation, -.5, 4))
      sunTint.lerp(new THREE.Color('#c8d0d6'), storm * 0.5)
      if (flash > 0.05) sunTint.lerp(new THREE.Color('#eef4ff'), Math.min(1, flash * 1.35))
      sunLight.color.copy(sunTint)

      horizonColor.lerp(FLASH_HAZE, flash * .13)
      cloudMat.uniforms.uHaze.value.copy(horizonColor)
      seaHaze.value.copy(horizonColor)

      // Aim the key light at the moon once the sun is down so silhouettes read
      if (climate.sunElevation < 2) {
        lightDir.copy(moonDir)
      } else {
        lightDir.copy(sunDir)
      }
      // Placement is `focusShadow`'s job now; this is the fallback for the one
      // frame before the loop has a player position to follow.
      if (!sunLight.castShadow) sunLight.position.copy(lightDir).multiplyScalar(200)

      // Squared, so the sky keeps its colour through the hour after sunrise
      // instead of following `daylight` straight down into night blue
      dayHemiSky.setRGB(0.62, 0.78, 0.91).lerp(new THREE.Color('#1a2838'), night * night)
      dayHemiSky.lerp(DUSK_SKYLIGHT, ember.value * .5)
      dayHemiSky.lerp(new THREE.Color('#3a4550'), storm * 0.55)
      dayHemiGround.setRGB(0.03, 0.125, 0.17).lerp(new THREE.Color('#0a1218'), night)
      // A squall dims the sun but turns the whole sky into one soft source, so
      // skylight goes up, not down. Cutting both is what made a storm at noon
      // as dark as dusk.
      //
      // The same argument, harder, at either end of the day. A sun at ten
      // degrees puts almost nothing on a slope that faces away from it, and if
      // skylight is scaled by daylight as well then the entire shaded half of
      // the island falls off a cliff into black within a few minutes of the
      // sun getting low. Twilight is when the sky is doing the most work as a
      // light, not the least, so it gets its own bump.
      const twilight = THREE.MathUtils.clamp(1 - Math.abs(climate.sunElevation - 6) / 22, 0, 1)
      hemi.intensity =
        THREE.MathUtils.lerp(0.36, 0.7, day) * (1 + storm * 0.85) +
        twilight * twilight * 2.2 +
        flash * 0.55

      // Stars fade in after dusk, wash out under a storm
      const starOp = Math.max(0, dark * 0.95 - storm * 0.7)
      starMat.uniforms.uOpacity.value = starOp
      stars.visible = starOp > 0.02

      // Milky Way only on open, fair nights
      const milkyOp = Math.max(0, dark * fair * (1 - storm * 1.2))
      milkyMat.uniforms.uOpacity.value = milkyOp
      milky.visible = milkyOp > 0.03

      // Moon disc eases in with night, dims hard under cloud cover
      const moonOp = Math.max(0, dark * (0.55 + fair * 0.45) * (1 - storm * 0.85))
      discMat.uniforms.uOpacity.value = moonOp
      haloMat.uniforms.uOpacity.value = moonOp * 0.85
      moon.visible = moonOp > 0.04
    },
  }
}
