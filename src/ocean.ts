import * as THREE from 'three'
import { WAVES, WAVE_COUNT, chopScale } from './waves.ts'

const STEP_LIMIT = 4

// One seamless sheet of fractal noise. RG stores the slopes for wind chop,
// B the height and A the small ripples. Mips integrate out waves smaller
// than a pixel during the parachute drop. No additional passes or assets.
function makeWindSheet() {
  const n = 256
  const surface = new Float32Array(n * n)
  const ripples = new Float32Array(n * n)
  const pixels = new Uint8Array(n * n * 4)
  let state = 1227
  for (let grid = 8; grid <= 128; grid *= 2) {
    const lattice = new Float32Array(grid * grid)
    for (let i = 0; i < lattice.length; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0
      lattice[i] = state / 4294967296 - 0.5
    }
    const weight = (8 / grid) ** 0.74
    for (let y = 0; y < n; y++) {
      const row = y * grid / n
      const y0 = Math.floor(row), y1 = (y0 + 1) % grid
      const fy = row - y0, ty = fy * fy * (3 - 2 * fy)
      for (let x = 0; x < n; x++) {
        const col = x * grid / n
        const x0 = Math.floor(col), x1 = (x0 + 1) % grid
        const fx = col - x0, tx = fx * fx * (3 - 2 * fx)
        const a = lattice[y0 * grid + x0] * (1 - tx) + lattice[y0 * grid + x1] * tx
        const b = lattice[y1 * grid + x0] * (1 - tx) + lattice[y1 * grid + x1] * tx
        const v = a * (1 - ty) + b * ty
        surface[y * n + x] += v * weight
        if (grid >= 64) ripples[y * n + x] += v
      }
    }
  }
  const pack = (f: number) => Math.max(0, Math.min(255, Math.round(127.5 + f * 255)))
  for (let i = 0; i < surface.length; i++) {
    const x = i % n, row = i - x
    pixels[4 * i] = pack((surface[row + (x + 1) % n] - surface[row + (x + n - 1) % n]) * 1.85)
    pixels[4 * i + 1] = pack((surface[(i + n) % (n * n)] - surface[(i + n * n - n) % (n * n)]) * 1.85)
    pixels[4 * i + 2] = pack(surface[i] * 0.72)
    pixels[4 * i + 3] = pack(ripples[i] * 0.53)
  }
  const map = new THREE.DataTexture(pixels, n, n)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.magFilter = THREE.LinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

const noiseGLSL = /* glsl */ `
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p, int octaves) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    v += a * noise(p);
    p = p * 2.03 + vec2(17.1, 9.3);
    a *= 0.5;
  }
  return v;
}
`

const vertexShader = /* glsl */ `
uniform float uTime;
uniform float uChopScale;
uniform float uAmp;
uniform float uTide;
// The island's lee: xy = centre, z = fully-calm radius, w = fully-open radius
uniform vec4 uShelter;
uniform vec4 uWaves[${WAVE_COUNT}];
uniform vec2 uWaveExtra[${WAVE_COUNT}];
// Metres between vertices at the mesh's own size, and how many times that the
// mesh is stretched as the eye climbs (1 at sea level; see main.ts)
uniform float uGrid;
uniform float uBand;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vCrest;

${noiseGLSL}

vec3 gerstner(vec2 p, vec4 wave, vec2 extra, float att, inout vec3 tangent, inout vec3 binormal) {
  float steepness = wave.z * uAmp * att;
  float wavelength = wave.w;
  float k = 6.28318530718 / wavelength;
  float c = sqrt(9.8 / k) * extra.y;
  vec2 d = normalize(wave.xy);
  float f = k * (dot(d, p) - c * uTime) + extra.x;
  float a = steepness / k;

  tangent += vec3(
    -d.x * d.x * steepness * sin(f),
    d.x * steepness * cos(f),
    -d.x * d.y * steepness * sin(f)
  );
  binormal += vec3(
    -d.x * d.y * steepness * sin(f),
    d.y * steepness * cos(f),
    -d.y * d.y * steepness * sin(f)
  );

  return vec3(d.x * a * cos(f), a * sin(f), d.y * a * cos(f));
}

void main() {
  // Waves live in world space so the mesh can follow the camera seamlessly
  vec3 world = (modelMatrix * vec4(position, 1.0)).xyz;

  // 1 on the beach, 0 in the open sea - matches shelterAt() in waves.ts
  float lee = 0.0;
  if (uShelter.w > uShelter.z) {
    float sd = length(world.xz - uShelter.xy);
    lee = 1.0 - smoothstep(uShelter.z, uShelter.w, sd);
  }

  vec3 tangent = vec3(1.0, 0.0, 0.0);
  vec3 binormal = vec3(0.0, 0.0, 1.0);
  vec3 disp = vec3(0.0);

  // Seen from height the mesh is stretched to reach the horizon, and a grid
  // twenty metres to the square cannot hold a nine-metre wave: sampled that
  // coarsely the short trains come out as a regular quilt of bumps, the grid
  // itself drawn on the sea. So each train is carried only while the stretched
  // grid has the vertices for it; the fragment stage draws the rest per pixel.
  // Nothing changes at sea level, where uBand is 1.
  float cell = uGrid * uBand;
  float limit = clamp((uBand - 1.0) * 2.0, 0.0, 1.0);

  for (int i = 0; i < ${WAVE_COUNT}; i++) {
    // Long swell dies against the island; short waves keep a lap - waves.ts
    float keep = 0.1 + 0.35 * (1.0 - clamp(uWaves[i].w / 60.0, 0.0, 1.0));
    float att = mix(1.0, keep, lee);
    att *= mix(1.0, smoothstep(2.0 * cell, 4.5 * cell, uWaves[i].w), limit);
    disp += gerstner(world.xz, uWaves[i], uWaveExtra[i], att, tangent, binormal);
  }

  // Chop rides the sea state's amp (glass-offs oil it down) and the storm's
  // chopScale (squalls whip it up) - the lee hushes it to a ripple. It is
  // finer than any stretched grid can hold, so it goes first.
  float chop =
    (fbm(world.xz * 0.08 + vec2(uTime * 0.07, -uTime * 0.05), 4) - 0.5) * 0.55 * uAmp +
    (fbm(world.xz * 0.22 + vec2(-uTime * 0.11, uTime * 0.03), 3) - 0.5) * 0.22 * uAmp;
  disp.y += chop * uChopScale * (1.0 - 0.65 * lee) * (1.0 - limit);

  world += disp;
  // Mean sea level - matches oceanState.tide / sampleOcean
  world.y += uTide;

  vCrest = smoothstep(0.4, 1.35, disp.y);
  vWorldPos = world;
  vNormal = normalize(cross(binormal, tangent));

  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`

const fragmentShader = /* glsl */ `
uniform samplerCube uEnvMap;
uniform sampler2D uWind;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uUnderColor;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uSolarDir; // The physical sun even after uSunDir switches to the moon.
uniform vec3 uStrikeDir;
uniform float uStrikePower;
uniform vec3 uCameraPos;
uniform vec3 uHorizonColor;
uniform vec4 uCavePool;
uniform float uUnderwater;
uniform float uRain;
uniform int uStepCount;
uniform vec4 uSteps[${STEP_LIMIT}];   // impact xz, seconds since contact, strength
uniform vec4 uStepDir[${STEP_LIMIT}]; // travel xz, foot side, depth at contact
uniform float uTime;
uniform float uChopScale;
uniform float uHalfExtent;
uniform float uDaylight;
// Same lee as the vertex stage: xy = centre, z = calm radius, w = open radius
uniform vec4 uShelter;
// Island shelf for shallows: xy = centre, z = ankle-deep radius, w = deep-again
uniform vec4 uShelf;
// The island's height grid (island.ts seabed): rect maps world xz to uv,
// a texel is range.x + value * range.y metres. range.y = 0 means none.
uniform sampler2D uSeabed;
uniform vec4 uSeabedRect;
uniform vec2 uSeabedRange;
uniform float uTidalSteps;
uniform float uAmp;
uniform float uTide;
uniform float uBand;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vCrest;

${noiseGLSL}

// From the air, avoid repeating the same six sine waves across kilometres.
// Two crossed trains of short crests, with a longer swell under them. Both
// are filtered at the fragment footprint rather than the stretched grid.
vec2 windSlope(vec2 p, float lee, float macro) {
  mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 swell = texture2D(uWind, (p - vec2(7.7, 1.1) * uTime) / vec2(810.0, 1490.0)).rg - 0.5;
  vec2 chop = texture2D(uWind, (turn * p - vec2(0.6, 3.6) * uTime) / vec2(540.0, 208.0)).rg - 0.5;
  vec2 capillary = texture2D(uWind, (p + vec2(1.8, -0.5) * uTime) / vec2(94.0, 149.0)).rg - 0.5;
  vec2 slope = swell * vec2(0.42, 0.23) + (chop * vec2(0.20, 0.42)) * turn + capillary * 0.31;
  return slope * (0.52 + macro * 0.85) * (1.0 - 0.62 * lee) * uAmp;
}

// Micro-detail normal from noise gradient, faded with distance to kill shimmer
vec3 detailNormal(vec2 p, float fade) {
  float e = 0.32;
  vec2 flow = vec2(uTime * 0.35, uTime * -0.22);
  float h = fbm((p + flow) * 0.62, ${'DETAIL_OCT'});
  float hx = fbm((p + flow + vec2(e, 0.0)) * 0.62, ${'DETAIL_OCT'});
  float hz = fbm((p + flow + vec2(0.0, e)) * 0.62, ${'DETAIL_OCT'});

  vec2 flow2 = vec2(uTime * -0.6, uTime * 0.4);
  float g = fbm((p + flow2) * 2.3, 2);
  float gx = fbm((p + flow2 + vec2(e * 0.45, 0.0)) * 2.3, 2);
  float gz = fbm((p + flow2 + vec2(0.0, e * 0.45)) * 2.3, 2);

  float dx = (hx - h) * 3.4 + (gx - g) * 2.0;
  float dz = (hz - h) * 3.4 + (gz - g) * 2.0;
  return normalize(vec3(-dx * fade, 1.0, -dz * fade));
}

// Each rain cell holds one impact. Its centre has room for the whole ripple
// before the cell edge, so there are no seams or neighbouring cells to search.
vec2 rainSlope(vec2 p) {
  vec2 cell = floor(p);
  float phase = hash(cell + vec2(17.0, 9.0));
  float clock = uTime * (0.86 + phase * 0.47) + phase * 7.0;
  vec3 seed = fract(vec3(cell, floor(clock)) * vec3(0.1031, 0.1030, 0.0973));
  seed += dot(seed, seed.yxz + 33.33);
  vec3 drop = fract((seed.xxy + seed.yzz) * seed.zyx);
  vec2 delta = fract(p) - mix(vec2(0.27), vec2(0.73), drop.xy);
  float d = length(delta);
  float age = fract(clock);
  float radius = 0.014 + 0.205 * age;
  // Two crests spread from the dimple. Opposite slopes on their two sides
  // reflect different parts of the sky, even under a flat grey cloud deck.
  vec2 side = (d - radius + vec2(0.0, 0.068)) / vec2(0.040, 0.031);
  vec2 bell = max(vec2(0.0), 1.0 - side * side);
  float slope = dot(side * bell * bell, vec2(1.0, 0.48));
  float life = smoothstep(0.0, 0.11, age) * (1.0 - smoothstep(0.42, 1.0, age));
  float falling = smoothstep(drop.z * 0.93, drop.z * 0.93 + 0.07, uRain);
  return delta / max(d, 0.008) * slope * life * falling;
}

// Water standing over the sand here, in metres. Sampled unconditionally at a
// fixed lod: a texture read inside a branch that varies per pixel is the kind
// of thing a phone driver has refused to compile before.
float waterDepth(vec3 p) {
  vec2 uv = (p.xz - uSeabedRect.xy) * uSeabedRect.zw;
  float floorY = uSeabedRange.x + textureLod(uSeabed, clamp(uv, 0.0, 1.0), 0.0).r * uSeabedRange.y;
  // The map is a square of sea floor. Where the floor at its edge is still
  // shallow enough to tint the water, the tint stopped dead along the square:
  // a ruled line across the sea from the air. It eases out to open water over
  // the last stretch inside the edge instead.
  vec2 inside = smoothstep(vec2(0.0), vec2(0.07), uv) * (1.0 - smoothstep(vec2(0.93), vec2(1.0), uv));
  return mix(100.0, p.y - floorY, inside.x * inside.y * step(0.001, uSeabedRange.y));
}

// The visible sand is made of planes, while a filtered grid curves between
// its four corners, and the chip blends those corners in only 256 steps a cell
// (3 to 4 cm on this grid): close up, that drew the foam as a lattice of little
// squares. Up close, blend the corners here in full precision and take out the
// bilinear cross term inside each triangle, so foam and the clear edge follow
// the exact diagonal drawn by coastmesh. Returns the depth over that sand.
float tidalDepth(vec2 p, float level, float sampled) {
  vec2 uv = (p - uSeabedRect.xy) * uSeabedRect.zw;
  ivec2 size = textureSize(uSeabed, 0);
  vec2 xy = uv * vec2(size) - .5;
  ivec2 c = ivec2(floor(xy));
  if (any(lessThan(c, ivec2(0))) || any(greaterThanEqual(c, size - 1))) return sampled;
  float h00 = texelFetch(uSeabed, c, 0).r;
  float h10 = texelFetch(uSeabed, c + ivec2(1,0), 0).r;
  float h01 = texelFetch(uSeabed, c + ivec2(0,1), 0).r;
  float h11 = texelFetch(uSeabed, c + ivec2(1,1), 0).r;
  vec2 g = xy - vec2(c);
  vec2 f = fract(xy * uTidalSteps);
  vec2 b = 1.0 - f;
  float factor = min(f.x * f.y, b.x * b.y) / (uTidalSteps * uTidalSteps);
  float bed = mix(mix(h00, h10, g.x), mix(h01, h11, g.x), g.y) - (h00 - h01 - h10 + h11) * factor;
  return level - (uSeabedRange.x + bed * uSeabedRange.y);
}

// GGX specular — gives tight sun glitter instead of a plastic blob
float ggx(vec3 N, vec3 V, vec3 L, float rough) {
  vec3 H = normalize(V + L);
  float a = rough * rough;
  float ndh = max(dot(N, H), 0.0);
  float d = ndh * ndh * (a * a - 1.0) + 1.0;
  float D = (a * a) / (3.14159265 * d * d);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 0.0);
  float k = a * 0.5;
  float G = (ndl / (ndl * (1.0 - k) + k)) * (ndv / (ndv * (1.0 - k) + k));
  return D * G;
}

void main() {
  vec3 V = normalize(uCameraPos - vWorldPos);
  float dist = length(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  // The lee flattens micro-chop too, or the glitter still reads "rough sea"
  float lee = 0.0;
  if (uShelter.w > uShelter.z) {
    float sd = length(vWorldPos.xz - uShelter.xy);
    lee = 1.0 - smoothstep(uShelter.z, uShelter.w, sd);
  }

  float fade = 1.0 / (1.0 + dist * 0.035);
  // The swell is a sum of a few fixed wave trains, and from any height their
  // crossing shows as a regular diamond lattice. Real sea breaks into big slow
  // patches - slicks and rougher wind lanes - so the far normal is eased
  // toward flat by a patch field a couple of hundred metres across.
  vec2 seaPos = vWorldPos.xz;
  vec4 drift = texture2D(uWind, (seaPos - vec2(1.33, 0.24) * uTime) / vec2(1970.0, 1090.0));
  float macro = drift.b;
  float farN = smoothstep(60.0, 520.0, dist);
  // Past a kilometre or so the swell is finer than the grid it's drawn on and
  // only aliases into the lattice; the sea out there is an even sheen anyway
  float farFlat = max(farN * (0.45 + 0.45 * macro), smoothstep(380.0, 1300.0, dist));
  vec3 base = normalize(mix(vNormal, vec3(0.0, 1.0, 0.0), farFlat));
  // 0 at sea level, 1 once the eye is up where the mesh is stretched
  float high = smoothstep(1.0, 2.0, uBand);
  vec2 wind = windSlope(seaPos, lee, macro);
  vec3 detail = vec3(0.0, 1.0, 0.0);
  if (high < 1.0) {
    detail = detailNormal(seaPos, fade * (1.0 - 0.70 * lee) * (0.7 + 0.6 * macro));
  }
  vec3 N = mix(base + vec3(detail.x, 0.0, detail.z) * 0.7,
               vec3(-wind.x, 1.0, -wind.y), high);
  N.y = max(N.y, 0.12);
  N = normalize(N);

  // The tide also fills the air bell. Inside its solid rim the surface
  // transmits the rock overhead and catches the cavern in the local probe.
  vec2 pocket = (vWorldPos.xz - uCavePool.xy) * uCavePool.zw;
  if (uCavePool.z > 0.0 && dot(pocket, pocket) < 1.0) {
    float grazing = pow(1.0 - clamp(abs(dot(V, N)), 0.0, 1.0), 2.3);
    vec3 reflection = min(textureCube(uEnvMap, reflect(-V, N)).rgb, vec3(0.48));
    vec3 water = mix(vec3(0.011, 0.061, 0.059), reflection, 0.28 + 0.56 * grazing);
    gl_FragColor = vec4(water, mix(0.26 + 0.53 * grazing, 0.14 + 0.23 * grazing, uUnderwater));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  if (uUnderwater > 0.5) {
    float depth = clamp((-uCameraPos.y + 2.0) * 0.05, 0.0, 1.0);
    vec3 murk = mix(uUnderColor, uUnderColor * 0.45, depth);

    // Light shafts / caustics rippling on the underside of the surface
    float caus = fbm(vWorldPos.xz * 0.4 + vec2(uTime * 0.25, -uTime * 0.18), 3);
    caus *= fbm(vWorldPos.xz * 0.9 - vec2(uTime * 0.15, uTime * 0.1), 2);
    murk += vec3(0.2, 0.5, 0.46) * pow(caus, 1.6) * 0.8 * mix(0.025, 1.0, uDaylight);

    // Looking up through the surface: Snell's window opens toward vertical,
    // everything outside it mirrors the dark water back at you.
    vec3 I = normalize(vWorldPos - uCameraPos);
    vec3 Nd = -N; // surface normal facing the submerged camera
    float upness = clamp(I.y, 0.0, 1.0);

    vec3 refr = refract(I, Nd, 1.33);
    vec3 sky = dot(refr, refr) < 0.0001
      ? uUnderColor * 1.3
      : min(textureCube(uEnvMap, refr).rgb, vec3(1.3));

    float snell = smoothstep(0.24, 0.95, upness);
    vec3 mirror = mix(murk * 1.15, vec3(0.3, 0.55, 0.6) * mix(0.025, 1.0, uDaylight), 0.25);
    // Outside the window the surface is a rippled mirror of the sea below -
    // let the swell and chop modulate it so it reads as moving water, not a lid
    float ripple = clamp(0.5 + (N.x * 0.7 + N.z * 0.5) * 1.3, 0.0, 1.0);
    mirror *= 0.8 + 0.4 * ripple + pow(caus, 1.4) * 0.6;
    // Haze the sky patch so the window edge feels like water, not a cutout
    sky = mix(mirror, sky, 0.72);
    vec3 col = mix(mirror, sky, snell);

    col += uSunColor * ggx(Nd, -I, L, 0.45) * 0.25 * snell;
    // Far off, the underside dissolves into the water colour the backdrop
    // and the fog share, so the surface fades away instead of ending in a band
    col = mix(col, murk, smoothstep(8.0, 60.0, dist));
    col = mix(col, uUnderColor, smoothstep(30.0, 110.0, dist));

    float planarU = length(vWorldPos.xz - uCameraPos.xz);
    float rimU = 1.0 - smoothstep(uHalfExtent * 0.52, uHalfExtent * 0.97, planarU);
    col = mix(col, uUnderColor, 1.0 - rimU);
    gl_FragColor = vec4(col, 0.95 * rimU);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  // Only the exposed surface receives rain. Fade out fine rings as they fall
  // below a pixel or the eye moves away. Dry frames skip the impact field.
  if (uRain > 0.001) {
    float pixel = max(length(dFdx(vWorldPos.xz)), length(dFdy(vWorldPos.xz)));
    float visible = (1.0 - smoothstep(5.0, 15.0, dist)) * (1.0 - smoothstep(0.014, 0.054, pixel));
    if (visible > 0.0) {
      vec2 p = vWorldPos.xz * 1.48;
      vec2 slope = rainSlope(p);
      #if DETAIL_OCT > 2
        // A second field fills the gaps when the shower turns heavy.
        mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
        slope += transpose(turn) * rainSlope(turn * p * 1.27 + vec2(49.3, 81.7))
          * smoothstep(0.40, 0.88, uRain) * 0.75;
      #endif
      N = normalize(N + vec3(slope.x, 0.0, slope.y) * visible * 1.10);
    }
  }

  // The level over the real sea floor controls transparency and swash. The
  // floor texture clips at -20 m, so a deep sample must have no sand tint.
  float depthW = waterDepth(vWorldPos);
  float hasBed = step(0.001, uSeabedRange.y);
  float nearBeach = 1.0 - smoothstep(18.0, 62.0, dist);
  if (nearBeach > 0.0 && depthW < 2.0 && hasBed > 0.0) {
    depthW = mix(depthW, tidalDepth(seaPos, vWorldPos.y, depthW), nearBeach * (1.0 - smoothstep(1., 2., depthW)));
  }

  // Reuse the swash texture for the tiny eddies at a footfall.
  vec2 outward = normalize(seaPos - uShelf.xy + vec2(0.0001));
  vec4 churn = texture2D(uWind, (seaPos + vec2(-0.20, 0.27) * uTime) / 68.0);
  vec2 filmUV = seaPos + wind * .26 + outward * (uTime * .23 + churn.b * .36);
  vec4 bubbles = texture2D(uWind, filmUV / 2.9);

  // A planted foot displaces a pair of crests. Bend the reflection itself so
  // a wave crossing the ripple carries it, and dry sand cuts it off cleanly.
  float stepFoam = 0.0, stirredSand = 0.0, trough = 0.0, wetTrack = 0.0;
  if (uStepCount > 0 && dist < 9.0 && depthW > 0.02 && hasBed > 0.0) {
    float wet = smoothstep(0.02, 0.14, depthW) * (1.0 - smoothstep(7.0, 9.0, dist));
    vec2 wakeSlope = vec2(0.0);
    for (int i = 0; i < ${STEP_LIMIT}; ++i) {
      if (i >= uStepCount) break;
      vec4 hit = uSteps[i];
      vec4 dir = uStepDir[i];
      float age = hit.z;
      vec2 delta = seaPos - hit.xy;
      // The bow of the displaced water travels ahead of the planted foot.
      float submerged = smoothstep(0.7, 1.4, dir.w);
      float radius = (0.12 + age * (2.22 - 0.43 * age)) * (1.0 - 0.22 * submerged);
      vec2 rel = delta - dir.xy * ((0.38 + 0.28 * submerged) * age);
      if (dot(rel, rel) > (radius + 0.29) * (radius + 0.29)) continue;
      float r = max(length(rel), 0.001);
      vec2 radial = rel / r;
      float front = dot(radial, dir.xy);
      float outsideFoot = dot(radial, vec2(-dir.y, dir.x)) * dir.z;
      float arc = clamp(0.56 + 0.39 * front + 0.23 * outsideFoot, 0.14, 1.0);
      float energy = hit.w * wet * (1.0 - smoothstep(0.05, 1.55, age));
      float reach = r - radius + (bubbles.b - 0.5) * (0.09 + 0.06 * age);
      // In ankle-deep water a brief broken film connects the splash to the
      // receding tide. Without it the clear-edge fade leaves spray over sand.
      wetTrack = max(wetTrack, energy * (1.0 - smoothstep(0.21, 0.85, age))
        * (1.0 - smoothstep(-0.14, 0.48, reach)) * (0.57 + 0.7 * bubbles.b));
      float width = (0.040 + 0.043 * age) * (1.0 - 0.24 * submerged);
      vec2 d = vec2(reach, reach + 0.13 + 0.08 * age) / width;
      vec2 rim = 1.0 - smoothstep(vec2(0.0), vec2(1.35), abs(d));
      float crest = dot(rim, vec2(1.0, 0.47));
      wakeSlope += radial * dot(d * rim, vec2(1.2, 0.63)) * energy * arc;
      // A darker hollow parts existing swash immediately behind the white lip.
      float hollow = 1.0 - smoothstep(0.0, width * 1.8, abs(reach + width * 1.48));
      trough += energy * arc * hollow * (0.85 + 0.55 * bubbles.b);
      stepFoam += energy * arc * crest * (0.26 + 0.89 * smoothstep(0.29, 0.64, bubbles.a));

      // Delayed, softer sand plume, stretched along the sole. Deep water hides it.
      vec2 sole = vec2(dot(delta, dir.xy), dot(delta, vec2(-dir.y, dir.x)));
      sole -= vec2(age * 0.22, dir.z * age * 0.11) + (bubbles.rg - 0.5) * 0.22;
      sole /= vec2(0.34, 0.14) + 0.33 * age;
      stirredSand += energy * smoothstep(0.0, 0.16, age) * (1.0 - smoothstep(0.38, 1.1, dir.w))
        * (1.0 - smoothstep(0.0, 1.0, dot(sole, sole))) * smoothstep(0.20, 0.65, bubbles.b);
    }
    N = normalize(N + vec3(wakeSlope.x, 0.0, wakeSlope.y));
  }

  vec3 R = reflect(-V, N);
  R.y = max(R.y, 0.015); // never sample below the horizon
  vec3 sky = textureCube(uEnvMap, R).rgb;
  // Physical sky can spike near the sun - keep reflections from blowing out
  sky = min(sky, vec3(1.2));
  // Grazing reflections read darker/greyer on real water, not milky white
  sky = mix(sky * 0.42, sky, smoothstep(0.0, 0.38, R.y));
  sky = mix(sky, uHorizonColor * 0.7, (1.0 - smoothstep(0.0, 0.28, R.y)) * 0.45);
  // At distance the reflected sky covers a wide cone. Suppress sharp
  // discontinuities from the cube horizon, preserving a broken wind sheen.
  sky = mix(sky, uHorizonColor * vec3(0.23, 0.37, 0.52), 0.45 * high);

  // Schlick fresnel for water (F0 ~ 0.02), capped so near water keeps its colour
  float ndv = max(dot(N, V), 0.0);
  float fres = 0.02 + 0.9 * pow(1.0 - ndv, 5.0);
  fres = min(fres, 0.52);

  float facing = clamp(N.y, 0.0, 1.0);
  float storm = clamp((uChopScale - 1.0) * 0.476, 0.0, 1.0);
  float light = mix(0.018, 1.0, uDaylight) * (1.0 - 0.53 * storm);
  vec3 body = mix(uDeepColor, uShallowColor, pow(facing, 2.2));
  // Water out beyond the shelf keeps its blue even under the warm sun.
  body *= mix(vec3(0.94, 0.84, 0.97), vec3(0.59, 0.54, 0.83), high);
  body *= 0.715 + 0.42 * macro + 0.17 * drift.a;

  float shelf = 0.0;
  if (uShelf.w > uShelf.z) {
    shelf = 1.0 - smoothstep(uShelf.z, uShelf.w, distance(seaPos, uShelf.xy));
  }

  // Stationary sand bars and dark coral fingers. Vary their scale, warp
  // both with a coarser field, and soften the angular six-metre seabed grid.
  vec4 bank = texture2D(uWind, seaPos / 537.0);
  vec2 bend = (bank.rg - 0.5) * 8.0 + (bank.ba - 0.5) * 12.0;
  vec4 heads = texture2D(uWind, mat2(0.89, 0.46, -0.46, 0.89) * (seaPos + bend) / vec2(193.0, 110.0));
  float grains = texture2D(uWind, (seaPos - bend * 0.38) / 42.0).b;
  float relief = 0.48 * bank.b + 0.32 * heads.b + 0.13 * grains + 0.07 * heads.a;
  // The steep seaward wall separates the crest from the shallow beach. A
  // lookup on either side also lets fingers extend past the regular lip.
  vec3 offset = vec3(outward.x, 0.0, outward.y);
  float outside = waterDepth(vWorldPos + offset * 21.0);
  float inside = waterDepth(vWorldPos - offset * (20.0 + 20.0 * bank.b));
  float wall = smoothstep(6.0, 18.0, outside) * (1.0 - smoothstep(8.0, 17.0, inside)) * hasBed;
  // There is no shallow crest across the entrance to the landing cove.
  float pass = (1.0 - smoothstep(0.052, 0.125, distance(outward, normalize(vec2(-205.0, 148.0))))) *
               smoothstep(1.0, 3.8, depthW);
  float crest = wall * (1.0 - smoothstep(1.1, 5.5, depthW)) * (1.0 - pass);
  float channel = max(smoothstep(0.49, 0.75, relief) * smoothstep(0.7, 3.6, depthW), 0.68 * pass);
  float coral = smoothstep(0.51, 0.69, relief + 0.085 * wall);
  float shoal = wall * smoothstep(0.28, 0.62, relief) * (1.0 - pass) * (1.0 - smoothstep(7.0, 19.0, inside));
  float optical = max(0.0, depthW + (relief - 0.48) * 7.5 * smoothstep(0.3, 3.7, depthW));
  optical = mix(optical, min(optical, 7.0 + heads.b * 4.0), shoal);
  float shallow = mix(shelf, 1.0 - smoothstep(1.1, 11.0, optical), hasBed);

  // The tidal basalt is a separate mesh. These two shelves at its foot
  // follow the two ridges in tidal-caves.ts, tied to the air-bell anchor.
  vec2 cave = seaPos - uCavePool.xy - vec2(13.5, -0.5);
  float lip = (length(vec2(cave.x - 1.6 * sin(cave.y * 0.17), cave.y * 0.419)) - 13.2);
  float west = length((cave + vec2(12.6, 1.0)) * vec2(1.0, 0.51)) - 10.9;
  float rockEdge = min(lip, west) + (grains - 0.5) * 2.1;
  float rock = (1.0 - smoothstep(0.0, 21.0, rockEdge + (relief - 0.5) * 26.0)) *
               smoothstep(-3.4, -0.3, rockEdge) * step(0.0001, uCavePool.z);
  shallow = max(shallow, rock * 0.68);

  // Dark patches sit under clear jade water. Where coarse coral gives way
  // to sand, the refracted sunlight returns brighter and greener.
  float sand = 1.0 - smoothstep(0.24, 0.59, relief);
  vec3 beachShallow = mix(vec3(0.034, 0.36, 0.41), vec3(0.17, 0.65, 0.59), sand);
  beachShallow = mix(beachShallow, vec3(0.020, 0.22, 0.21), coral * 0.82);
  beachShallow *= light;
  vec3 blue = vec3(0.009, 0.26, 0.32) * light;
  float tint = (1.0 - smoothstep(4.0, 18.8, optical)) * (1.0 - 0.84 * channel);
  tint = max(mix(shelf, max(tint, 0.47 * shoal), hasBed), rock * 0.88);
  float sandLight = (1.0 - smoothstep(0.4, 6.2, optical)) * 0.76 + 0.19 * sand;
  vec3 lagoon = mix(blue, beachShallow, sandLight);
  lagoon = mix(lagoon, vec3(0.012, 0.13, 0.14) * light, 0.67 * coral);
  lagoon *= 0.85 + grains * 0.26 + (heads.a - 0.5) * 0.18;
  body = mix(body, lagoon, tint * 0.94);

  // Subsurface glow where the sun shines through a wave back
  float sss = pow(max(dot(-L, V) * 0.5 + 0.5, 0.0), 3.0) * (1.0 - facing);
  body += vec3(0.05, 0.3, 0.24) * sss * 0.8 * mix(0.025, 1.0, uDaylight);
  // Extra glow in the shallows - light bouncing off sand underfoot
  body += beachShallow * shallow * 0.08 * facing;

  // Shallows give the sand more of a say - less mirror, more body colour.
  // Strong enough that a lagoon stays turquoise seen across it from swimming
  // height, where the mirror would otherwise turn it the same blue as the sea
  fres *= 1.0 - 0.63 * shallow;

  vec3 color = mix(body, sky, fres);

  // Troughs sit in their own shadow
  float ao = 0.68 + 0.32 * smoothstep(-2.0, 1.4, vWorldPos.y - uTide);
  color *= mix(ao, 0.98 + dot(wind, L.xz) * 1.20, high);

  // The low sun paints two scales of reflection. Broad colour lingers
  // after the disc sinks, but individual facets stop glinting at sunset.
  float sunset = smoothstep(-.145, .035, uSolarDir.y) *
                 (1. - smoothstep(.14, .43, uSolarDir.y)) * (1. - smoothstep(.12, .79, storm));
  vec3 keyTint = mix(uSunColor, vec3(1., .51, .17), sunset * smoothstep(-.05, .01, uSolarDir.y));
  // Conserve a little headroom in sun glitter. The old unbounded GGX
  // spike + bloom turned a third of the scene white at sunrise.
  float rough = mix(0.085, 0.21, clamp(dist * 0.006, 0.0, 1.0));
  rough = mix(rough, 0.143 + 0.043 * macro, high);
  rough = mix(rough, 0.26, shallow);
  float glint = ggx(N, V, L, rough) * mix(0.21, 0.012, high);
  float glare = glint / (1.0 + glint * mix(0.53, 1.75, high));
  color += keyTint * glare * (1.0 - 0.89 * shallow) * (1.0 - 0.75 * storm);

  // Wind combs the foam into broken streaks. The same filtering as the
  // normal keeps the foam steady in the long aerial shot.
  vec4 froth = texture2D(uWind, (seaPos + vec2(0.36, -0.19) * uTime) / vec2(13.7, 23.0));
  float streak = mix(froth.b, churn.b, 0.38);
  float foam = mix(vCrest, smoothstep(0.11, 0.32, -wind.x), high) * smoothstep(0.50, 0.86, streak);
  foam *= smoothstep(0.35, 0.8, facing) * (1.0 - lee);
  float foamLight = (0.037 + 0.96 * uDaylight) * (1.0 - 0.40 * storm);
  vec3 foamWhite = vec3(0.91, 1.0, 1.03) * foamLight;
  color = mix(color, foamWhite, foam * (0.29 + uChopScale * 0.10));

  // Broken sets crest on the offshore lip. Their phase follows the depth
  // contour and sweeps landwards. A wider, weaker trail lingers behind.
  float phase = (depthW + (heads.b - 0.5) * 1.6 + (churn.b - 0.5) * 0.9) * 1.32 + uTime * 1.33;
  float white = smoothstep(0.39, 0.94, sin(phase));
  float sets = smoothstep(0.32, 0.73, 0.55 * bank.b + 0.45 * churn.b);
  float breaker = crest * sets * (0.12 + 0.73 * white + 0.13 * heads.a);
  float splash = rock * (1.0 - smoothstep(0.2, 5.8, rockEdge)) * (0.36 + 0.48 * sin(rockEdge * 1.6 + uTime * 1.2));
  float rip = smoothstep(0.25, 0.63, streak + (grains - 0.5) * 0.23);
  float surf = (breaker + max(splash, 0.0)) * (0.41 + 0.59 * rip);

  // Thin, moving foam lace and swash over the sloping foreshore. The extra
  // width from fwidth integrates narrow threads at a distance.
  float laceNoise = mix(froth.b, froth.a, 0.33);
  float lap = mix(pow(shelf, 2.4), 1.0 - smoothstep(0.0, 1.2, depthW), hasBed);
  float shoreLace = lap * smoothstep(0.35, 0.66, laceNoise) * (0.13 + 0.31 * churn.b);
  float swash = 0.31 + sin(uTime * 1.35 + churn.b * 2.3 + heads.b * 2.0) * 0.14;
  float laceWidth = 0.075 + min(0.19, 0.47 * fwidth(depthW));
  float line = 1.0 - smoothstep(0.0, laceWidth, abs(depthW - swash - (streak - 0.5) * 0.19));
  float wave = smoothstep(0.70, 1.0, sin(depthW * 4.7 + churn.b * 4.1 + uTime * 1.35));
  float shallows = 1.0 - smoothstep(0.4, 1.72, depthW);
  float edge = 1.0 - smoothstep(0.0, 0.17 + 0.07 * froth.b, depthW);
  surf += hasBed * (0.15 * edge + line * (0.09 + 0.58 * rip) + 0.30 * shallows * wave * rip);
  // The bright edge pushes shoreward more quickly than the lace left
  // in its wake. Two scales of bubbles punch holes in that receding film.
  float reach = depthW - swash + (froth.b - .5) * .23 + (bubbles.b - .5) * .079;
  float feather = .048 + min(.12, fwidth(reach) * .65);
  float lipFoam = 1. - smoothstep(.012, feather + .012, abs(reach));
  float wash = smoothstep(-.03,.08,reach) * (1. - smoothstep(.05,.42,reach));
  float bubbleRims = 1. - smoothstep(.018,.095,abs(bubbles.b + .36 * (bubbles.a - .5) - .51));
  float trailing = wash * (.11 + .68 * bubbleRims) * smoothstep(.23,.61,streak);
  float foamEdge = lipFoam * (.4 + .48 * bubbles.a) + trailing;
  surf += hasBed * nearBeach * foamEdge;
  // Facets tilted toward the key throw small broken highlights back
  // across the lagoon. Only the outer lip gets a continuous whitecap.
  float sparkle = pow(max(0., dot(reflect(-L, N), V)), 84.);
  color += keyTint * sparkle * (.15 + .54 * froth.a) * shallow * (1. - storm) * (1. - high);

  // Both light paths follow the world-space wave normal, including tilted
  // crests and rain rings. Reuse the filtered wind samples for a broken
  // reflection all the way out to the horizon, even when the mesh flattens.
  if (sunset > .001 || uStrikePower > .001) {
    vec2 eye = -V.xz / max(length(V.xz), .001);
    vec2 side = vec2(-eye.y, eye.x);
    float slope = dot(side, R.xz) + dot(wind, side) * .22;
    float ripple = froth.a - .5 + .62 * (streak - .5);
    float breakUp = smoothstep(-.13, .31, ripple + .7 * dot(wind, eye));
    float gloss = (1. - smoothstep(.15, .65, V.y)) * (1. - .64 * high)
                * (1. - .32 * shallow) * mix(.62, 1., ao);
    if (sunset > .001) {
      vec2 sun = normalize(uSolarDir.xz);
      float along = smoothstep(.60, .98, dot(eye, sun));
      float angle = dot(side, sun);
      float spill = 1. - smoothstep(.01, .54, abs(angle - .35 * slope));
      float width = .046 + .16 * max(0., V.y) + .046 * (1. - lee);
      float path = 1. - smoothstep(0., width, abs(angle - slope - ripple * .062));
      float facet = 1. - smoothstep(.024, .27, abs(R.y - uSolarDir.y));
      float disc = smoothstep(-.018, .062, uSolarDir.y);
      vec3 red = vec3(.36, .072, .022) * spill * spill * (.34 + .58 * breakUp);
      vec3 gold = mix(vec3(.76, .15, .028), vec3(3.35, 1.62, .48), breakUp * disc);
      color += (red + gold * path * path * (.12 + 1.04 * facet)) * along * gloss * sunset;
    }
    if (uStrikePower > .001) {
      float along = smoothstep(.78, .98, dot(eye, uStrikeDir.xz));
      float angle = dot(side, uStrikeDir.xz);
      float bend = .11 * (churn.b - .5) + .054 * ripple;
      float arc = abs(angle - bend - .64 * slope);
      float core = 1. - smoothstep(.002, .044 + .074 * max(0., V.y), arc);
      float halo = 1. - smoothstep(.01, .24, abs(angle - .3 * slope));
      float lit = 1. - smoothstep(.33, .82, R.y);
      color += uStrikePower * gloss * along * lit * (
          vec3(.18, .23, .5) * halo * halo +
          vec3(3.1, 3.8, 5.) * core * core * (.095 + breakUp));
    }
  }
  surf += .46 * crest * smoothstep(.23,.73,streak) * (1. - .68 * sets);
  surf = clamp(surf * smoothstep(-0.12, 0.035, depthW) + shoreLace * 0.48, 0.0, 0.96);
  if (uStepCount > 0) {
    wetTrack *= 1.0 - smoothstep(0.17, 0.47, depthW);
    stirredSand = min(0.64, stirredSand * 0.74);
    trough = min(1.0, trough);
    color = mix(color, vec3(0.04, 0.29, 0.32) * light, 0.58 * wetTrack);
    color = mix(color, vec3(0.55, 0.42, 0.21) * light, stirredSand);
    color = mix(color, vec3(0.012, 0.113, 0.135) * light, 0.80 * trough);
    surf = mix(surf * (1.0 - 0.94 * trough), 1.0, min(0.96, stepFoam));
  }
  color = mix(color, foamWhite, surf);

  // Blend toward the sky near the mesh rim so a finite square doesn't silhouette
  float planar = length(vWorldPos.xz - uCameraPos.xz);
  float rim = 1.0 - smoothstep(uHalfExtent * 0.52, uHalfExtent * 0.97, planar);
  // The colour starts thickening toward the horizon well before the alpha
  // starts to fade, so the last stretch of sea hazes over a long run
  float far = smoothstep(uHalfExtent * 0.4, uHalfExtent * 0.96, planar);
  // From height the far sea is a hazy blue a shade under the sky, not the
  // sky's own white; the dome below the horizon is painted the same (sky.ts)
  vec3 farSea = mix(uHorizonColor * 0.85, uHorizonColor * vec3(0.55, 0.68, 0.8), smoothstep(25.0, 220.0, uCameraPos.y));
  // And it pales into the haze as the line of sight flattens toward the
  // horizon, by the same rule the dome below the horizon is painted with
  // (sky.ts), so the two meet without a seam and the sea line is soft. V.y is
  // the sine of the angle the line of sight dips below level.
  farSea = mix(farSea, uHorizonColor, 0.42 * (1.0 - smoothstep(0.0, 0.080, V.y)) * high);
  color = mix(color, farSea, far * 0.92);

  // Soft edge: last metres over the beach go translucent so sand peeks through
  // with a wet sheen, without turning the whole shelf into grey mud. With real
  // depth the water thins to almost nothing at the sand, so the mesh no longer
  // ends in a hard cut where it meets the beach.
  float alphaRadial = mix(1.0, 0.38, shelf * shelf);
  // Sand stays readable through the first metre or so, then the water closes
  // up fast - a wide see-through band read as milky grey from shore height
  float alphaDepth = mix(0.14, 0.58, smoothstep(0.0, 0.7, depthW));
  alphaDepth = mix(alphaDepth, 1.0, smoothstep(0.8, 3.8, depthW));
  // Water you look across shows the sky, not the bottom, and the terrain
  // shader drops far underwater ground anyway - so the see-through part
  // closes up at grazing angles and with distance. The last hand's breadth at
  // the sand stays clear either way, or the waterline turns back into a cut.
  float clearView = (1.0 - alphaDepth) *
    mix(0.15, 1.0, smoothstep(0.05, 0.5, ndv)) *
    (1.0 - smoothstep(50.0, 150.0, dist));
  float clearEdge = (1.0 - alphaDepth) * (1.0 - smoothstep(0.0, 0.25, depthW));
  alphaDepth = 1.0 - max(clearView, clearEdge);
  float alpha = mix(alphaRadial, alphaDepth, hasBed);
  // Foam is opaque, whatever the water under it is doing
  alpha = mix(alpha, 0.92, surf);
  // A little more see-through right at the cut where the lace sits
  alpha *= 1.0 - shoreLace * 0.18;
  // A wet film where the waves run out on the beach hides the difference
  // between the coastal mesh and the bilinearly interpolated seabed.
  alpha *= 1.0 - nearBeach * hasBed * (1.0 - smoothstep(0.045, 0.22, depthW));
  if (uStepCount > 0) {
    alpha = max(alpha, min(0.90, 0.86 * stepFoam + 0.7 * trough + 0.68 * stirredSand + 0.40 * wetTrack));
  }
  // Radial fade kills the square corners against the horizon
  alpha *= rim;

  gl_FragColor = vec4(color, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export type OceanOptions = {
  size?: number
  segments?: number
  /** fewer noise octaves on weak GPUs */
  detailOctaves?: number
}

export function createOcean({ size = 560, segments = 280, detailOctaves = 4 }: OceanOptions = {}) {
  const geometry = new THREE.PlaneGeometry(size, size, segments, segments)
  geometry.rotateX(-Math.PI / 2)

  const uWaves = WAVES.map(
    (w) => new THREE.Vector4(w.direction[0], w.direction[1], w.steepness, w.wavelength),
  )
  const uWaveExtra = WAVES.map((w) => new THREE.Vector2(w.phase, w.speed))

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uChopScale: { value: 1 },
      uRain: { value: 0 },
      uStepCount: { value: 0 },
      uSteps: { value: Array.from({ length: STEP_LIMIT }, () => new THREE.Vector4()) },
      uStepDir: { value: Array.from({ length: STEP_LIMIT }, () => new THREE.Vector4()) },
      uAmp: { value: 1 },
      uTide: { value: 0 },
      uShelter: { value: new THREE.Vector4(0, 0, 0, -1) },
      uShelf: { value: new THREE.Vector4(0, 0, 0, -1) },
      uSeabed: { value: null },
      uSeabedRect: { value: new THREE.Vector4(0, 0, 1, 1) },
      uSeabedRange: { value: new THREE.Vector2(0, 0) },
      uTidalSteps: { value: 1 },
      uCavePool: { value: new THREE.Vector4() },
      uWaves: { value: uWaves },
      uWaveExtra: { value: uWaveExtra },
      uGrid: { value: size / segments },
      uBand: { value: 1 },
      uEnvMap: { value: null },
      uWind: { value: makeWindSheet() },
      uDeepColor: { value: new THREE.Color('#031d2b') },
      uShallowColor: { value: new THREE.Color('#12718c') },
      uUnderColor: { value: new THREE.Color('#0c5c6b') },
      uSunColor: { value: new THREE.Color('#fff3d8') },
      uHorizonColor: { value: new THREE.Color('#8fb3c9') },
      uSunDir: { value: new THREE.Vector3(0.45, 0.35, 0.3).normalize() },
      uSolarDir: { value: new THREE.Vector3(0, 1, 0) },
      uStrikeDir: { value: new THREE.Vector3(0, 0, -1) },
      uStrikePower: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
      uUnderwater: { value: 0 },
      uHalfExtent: { value: size * 0.5 },
      uDaylight: { value: 1 },
    },
    vertexShader,
    fragmentShader: fragmentShader.replaceAll('DETAIL_OCT', String(detailOctaves)),
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  })

  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Ocean'
  mesh.frustumCulled = false

  const step = size / segments

  /** Keep the ocean centred on the player without the waves sliding along. */
  function follow(x: number, z: number) {
    mesh.position.x = Math.round(x / step) * step
    mesh.position.z = Math.round(z / step) * step
  }

  /** Pull the live WAVES steepness + chop into the GPU after a storm tick. */
  function syncWaves() {
    for (let i = 0; i < WAVES.length; i++) {
      uWaves[i].z = WAVES[i].steepness
    }
    material.uniforms.uChopScale.value = chopScale
  }

  return { mesh, material, follow, syncWaves }
}
