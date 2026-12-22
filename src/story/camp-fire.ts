import * as THREE from 'three'

/**
 * The camp fire's flames, sparks and steam: one draw call, every part of it
 * moved in the shader, so a frame costs a handful of uniform writes.
 *
 *  - flames   four upright cards that turn to face the eye, each a different
 *             sheet of the same rising noise, so the fire has a front and a
 *             back and never repeats the same tongue twice
 *  - sparks   a slow drift, plus fast streaks dislodged by the elder's staff
 *  - steam    pale puffs that only show when rain is falling on hot stone
 *  - smoke    thick rolls of it, for a few seconds after wet money goes on
 *  - glow     the air round the fire lit by it, after dark
 *
 * Nothing here is a light. The one PointLight the camp has lives in
 * cash-bag.ts and is never added, removed or hidden.
 */

const smooth = (x: number, a: number, b: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return k * k * (3 - 2 * k)
}
/** Seconds until a fire that has been fed money is itself again. */
export const FED_FOR = 7
/** Wet money on a fire, `age` seconds in: it goes up with a whoof... */
export const fedFlash = (age: number) => smooth(age, 0, 0.16) * Math.exp(-1.8 * Math.max(0, age - 0.42))
/** ...and then it lies there and sulks, until the wood gets the better of it. */
export const fedSulk = (age: number) => smooth(age, 1, 1.9) * (1 - smooth(age, 3.4, 5.6))

/**
 * An ending may take the fire over for its length (finale-fire.ts). It is asked
 * last in the frame, once the camp has set the flames and the light, so what it
 * says is what is drawn. Null the rest of the time.
 */
export const fireTaken: { by: ((t: number) => void) | null } = { by: null }

/** Something has gone on the fire. `size` 1 is one wad. The flames do the rest by the clock they are drawn with. */
export function feedFlames(flames: THREE.Object3D, t: number, size: number) {
  const { uniforms } = (flames as THREE.Mesh).material as THREE.ShaderMaterial
  uniforms.uFedAt.value = t
  uniforms.uFed.value = size
}

const vertex = /* glsl */ `
  attribute vec2 aCorner;
  attribute vec4 aSeed;
  attribute float aKind;
  uniform float uTime;
  uniform float uHeight;
  uniform float uStorm;
  uniform float uSparks;
  uniform float uBurstAge;
  uniform float uFedAt;
  uniform float uFed;
  uniform vec2 uWind;
  varying vec2 vUv;
  varying vec4 vSeed;
  varying float vKind;
  varying float vLife;

  void main() {
    vUv = aCorner * 0.5 + 0.5;
    vSeed = aSeed;
    vKind = aKind;
    vLife = 0.0;
    vec3 base = (modelMatrix * vec4(position, 1.0)).xyz;
    vec3 toEye = cameraPosition - base;
    vec3 right = normalize(vec3(toEye.z, 0.0, -toEye.x));
    vec3 world = base;

    if (aKind < 0.5) {
      // A flame card: stands on the coals, faces the eye, leans with the wind toward its tip
      float h = aSeed.y * uHeight;
      float w = aSeed.x * (0.8 + 0.2 * uHeight);
      float up = vUv.y;
      world += right * aCorner.x * w * 0.5;
      world.y += up * h;
      world.xz += uWind * up * up * h * (0.1 + uStorm * 0.4);
      // Cards behind the first sit a little back and to the side, so the fire has depth
      world += normalize(vec3(toEye.x, 0.0, toEye.z)) * aSeed.z;
    } else if (aKind > 4.5) {
      // Smoke: roll after roll of it out of the pit, up through the hole in the thatch and off with the wind
      float life = 2.7 + aSeed.x * 0.9;
      float seconds = uTime - uFedAt - 0.22 - aSeed.y * 2.6;
      float age = seconds / life;
      vLife = age;
      if (age <= 0.0 || age >= 1.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
      float a = aSeed.w * 6.283;
      float out1 = 0.07 + 0.2 * age;
      world.xz += vec2(cos(a), sin(a)) * out1 + vec2(sin(seconds * 1.7 + a), cos(seconds * 1.4 + a)) * 0.13 * age;
      world.xz += uWind * age * age * (0.45 + uStorm * 0.5);
      world.y += 0.2 + seconds * (0.95 + 0.4 * aSeed.z) + 0.12 * seconds * seconds;
      float size = (0.24 + 0.4 * smoothstep(0.0, 0.35, age) + 0.34 * age) * (0.8 + 0.2 * uFed);
      vec3 upv = normalize(cross(toEye, right));
      world += (right * aCorner.x + upv * aCorner.y) * size;
    } else if (aKind > 3.5) {
      // One spray per stroke. Hot splinters scatter as the log rolls,
      // lose their initial speed to drag, then ride the updraft.
      float seconds = max(0.0, uBurstAge - aSeed.w * 0.29);
      float age = min(1.0, seconds / (0.66 + aSeed.y * 0.92));
      vLife = age;
      if (age <= 0.0 || age >= 1.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
      float angle = aSeed.x * 6.283 + uTime - seconds;
      vec2 radial = vec2(cos(angle), sin(angle));
      float kick = 1.0 - exp(-3.2 * seconds);
      float speed = 0.18 + 0.38 * aSeed.z;
      vec2 drift = uWind * (0.14 + 0.30 * uStorm) * seconds;
      world.xz += radial * (0.08 + speed * kick) + drift * seconds;
      world.y += 0.14 + kick * (0.48 + aSeed.y * 0.74) + 0.57 * seconds;
      // Short tails point backwards along each spark's own trajectory.
      vec2 lateral = radial * (3.2 * speed * (1.0 - kick)) + 2.0 * drift;
      float lift = 0.57 + (1.0 - kick) * (1.54 + 2.37 * aSeed.y);
      float size = (0.009 + 0.008 * aSeed.w) * (1.0 - age * 0.5);
      vec3 upv = normalize(cross(toEye, right));
      world += (right * aCorner.x + upv * aCorner.y) * size;
      world += vec3(lateral.x, lift, lateral.y) * aCorner.y * 0.017;
    } else if (aKind < 1.5) {
      // A spark: born in the coals, carried up, wandering, burnt out by the end of its life
      float life = 1.3 + aSeed.x * 2.1;
      float age = fract(uTime / life + aSeed.y);
      vLife = age;
      float rise = age * (1.5 + aSeed.z * 2.6) * (0.55 + 0.45 * uHeight);
      float a = aSeed.w * 6.283;
      float r0 = 0.05 + aSeed.z * 0.2;
      vec3 p = vec3(cos(a) * r0, 0.12 + rise, sin(a) * r0);
      float wob = uTime * (2.0 + aSeed.x * 2.0) + aSeed.w * 40.0;
      p.x += sin(wob + age * 5.0) * 0.16 * age;
      p.z += cos(wob * 0.8 + age * 4.0) * 0.16 * age;
      p.xz += uWind * age * age * (0.5 + uStorm * 2.2);
      world += p;
      // Fewer of them by day and in rain: the ones past the cut are folded away to nothing
      float on = smoothstep(aSeed.w - 0.1, aSeed.w, uSparks);
      float size = (0.01 + aSeed.x * 0.012) * (1.0 - age * 0.55) * on;
      vec3 upv = normalize(cross(toEye, right));
      world += (right * aCorner.x + upv * aCorner.y * 1.6) * size;
    } else if (aKind < 2.5) {
      // Steam: a puff off the hot stones for every few raindrops
      float life = 1.6 + aSeed.x * 1.2;
      float age = fract(uTime / life + aSeed.y);
      vLife = age;
      float a = aSeed.w * 6.283;
      vec3 p = vec3(cos(a) * 0.45, 0.15 + age * (0.9 + aSeed.z * 0.8), sin(a) * 0.45);
      p.xz += uWind * age * (0.4 + uStorm * 1.4);
      world += p;
      float size = (0.16 + age * 0.42) * step(0.02, uStorm);
      vec3 upv = normalize(cross(toEye, right));
      world += (right * aCorner.x + upv * aCorner.y) * size;
    } else {
      // The lit air: one soft disc, facing the eye
      vec3 upv = normalize(cross(toEye, right));
      world.y += 0.55;
      world += (right * aCorner.x + upv * aCorner.y) * aSeed.x;
    }
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`

const fragment = /* glsl */ `
  uniform float uTime;
  uniform float uStrength;
  uniform float uHeight;
  uniform float uNight;
  uniform float uStorm;
  uniform float uFlicker;
  uniform float uFlash;
  varying vec2 vUv;
  varying vec4 vSeed;
  varying float vKind;
  varying float vLife;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 345.45));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = p * 2.03 + vec2(17.1, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    if (vKind < 0.5) {
      // —— a sheet of flame ——
      float seed = vSeed.w * 37.0;
      float y = vUv.y;
      float x = (vUv.x - 0.5) * 2.0;
      float edge = abs(x);
      // The whole sheet sways, more toward the tip
      float sway = (fbm(vec2(y * 1.6 - uTime * 0.9, seed)) - 0.5) * 0.9 * y;
      x += sway;
      // Noise that climbs: slow broad tongues and quick fine ones over them
      float t = uTime * (1.5 + vSeed.w * 0.5);
      float n1 = fbm(vec2(x * 1.7 + seed, y * 2.1 - t));
      float n2 = fbm(vec2(x * 4.2 - seed, y * 4.6 - t * 1.9));
      float n = n1 * 0.68 + n2 * 0.32;
      // A flame is widest just above its bed and comes to ragged points
      float width = mix(0.86, 0.1, pow(y, 0.72));
      float body = 1.0 - abs(x) / width;
      // How much fire is left this high up: the noise eats it away toward the top
      float heat = body * 1.25 + (n - 0.5) * 2.35 * (0.3 + y) - y * 1.3;
      // Dark seams between moving fingers of fire.
      heat -= 0.6 * smoothstep(0.48, 0.68, n2) * smoothstep(0.08, 0.38, y);
      // Nothing may reach the card's own edges, or the fire shows its corners
      heat *= smoothstep(0.0, 0.07, y) * (1.0 - smoothstep(0.8, 0.98, y)) * (1.0 - smoothstep(0.8, 0.98, edge));
      float a = smoothstep(0.02, 0.3, heat);
      if (a < 0.004) discard;
      // White-yellow where it is hottest, through orange, to deep red at the fraying edge
      float core = smoothstep(0.38, 1.0, heat) * (1.0 - smoothstep(0.35, 0.95, y));
      vec3 col = mix(vec3(1.0, 0.08, 0.01), vec3(1.0, 0.32, 0.035), smoothstep(0.05, 0.42, heat));
      col = mix(col, vec3(1.0, 0.77, 0.32), core);
      // Blue at the very base, where it feeds
      col = mix(col, vec3(0.35, 0.45, 1.0), (1.0 - smoothstep(0.0, 0.1, y)) * 0.35 * a);
      float bright = (1.35 + 2.1 * core) * uStrength * uFlicker;
      // By day the flame has to stand against bright sand, so it keeps some body of its own;
      // after dark it is light and nothing else
      float cover = a * mix(0.62, 0.22, uNight) * uStrength;
      gl_FragColor = vec4(col * bright * a, cover);
    } else if (vKind > 4.5) {
      // —— smoke off wet paper ——
      vec2 p = vUv * 2.0 - 1.0;
      float n = vnoise(vUv * 2.7 + vSeed.xw * 19.0 - vec2(0.0, uTime * 0.45)) * 0.55
        + vnoise(vUv * 6.3 - vSeed.wx * 23.0 - vec2(0.0, uTime * 0.8)) * 0.3
        + vnoise(vUv * 13.0 + vSeed.xw * 31.0) * 0.15;
      // Rolled up tight, with an edge to it: paper smoke is thick stuff
      float shape = 1.0 - smoothstep(0.34, 0.72, dot(p, p) * 0.85 + (n - 0.5) * 1.5);
      shape *= 1.0 - smoothstep(0.62, 1.0, dot(p, p));
      float a = shape * smoothstep(0.0, 0.05, vLife) * (1.0 - smoothstep(0.4, 1.0, vLife)) * 0.74;
      if (a < 0.004) discard;
      // Yellow-grey and lit from above by day. After dark the fire under it does the lighting, as far up as it reaches
      vec3 day = mix(vec3(0.115, 0.105, 0.09), vec3(0.52, 0.5, 0.43), smoothstep(0.2, 0.85, vUv.y * 0.55 + (1.0 - n) * 0.55));
      vec3 col = mix(day, vec3(0.035, 0.034, 0.042), uNight);
      float under = (1.0 - vUv.y * 0.75) * (1.0 - smoothstep(0.0, 0.55, vLife));
      col += vec3(1.0, 0.36, 0.09) * under * (0.12 + 0.2 * uNight + 0.7 * uFlash) * uFlicker;
      gl_FragColor = vec4(col * a, a);
    } else if (vKind < 1.5 || vKind > 3.5) {
      // —— a spark ——
      vec2 p = vUv * 2.0 - 1.0;
      float d = dot(p, p);
      if (d > 1.0) discard;
      float burst = step(3.5, vKind);
      float fade = (1.0 - vLife) * (1.0 - vLife * (1.0 - burst)) * smoothstep(0.0, 0.06, vLife);
      float twinkle = 0.65 + 0.35 * sin(uTime * (17.0 + vSeed.x * 13.0) + vSeed.w * 80.0);
      vec3 col = mix(vec3(1.0, 0.24, 0.03), vec3(1.0, 0.72, 0.3), fade);
      float k = (1.0 - d) * fade * twinkle * (0.6 + 1.8 * uNight + burst * 1.7) * uStrength;
      // A much cooler trailing edge than the hot head of each splinter.
      col = mix(col, mix(vec3(0.84, 0.055, 0.003), vec3(1.0, 0.55, 0.11), vUv.y * vUv.y), burst);
      k *= mix(1.0, 0.25 + 0.75 * vUv.y, burst);
      gl_FragColor = vec4(col * k * 2.4, 0.0);
    } else if (vKind < 2.5) {
      // —— steam ——
      vec2 p = vUv * 2.0 - 1.0;
      float d = dot(p, p);
      float puff = (1.0 - smoothstep(0.1, 1.0, d)) * fbm(vUv * 3.0 + vSeed.xy * 9.0 + uTime * 0.2);
      float fade = smoothstep(0.0, 0.15, vLife) * (1.0 - smoothstep(0.45, 1.0, vLife));
      float a = puff * fade * smoothstep(0.15, 0.6, uStorm) * 0.5;
      if (a < 0.004) discard;
      // Lit grey by day, a ghost of the firelight by night
      vec3 col = mix(vec3(0.62, 0.64, 0.68), vec3(0.3, 0.16, 0.08), uNight);
      gl_FragColor = vec4(col * a, a);
    } else {
      // —— the lit air ——
      vec2 p = vUv * 2.0 - 1.0;
      float d = length(p);
      float g = pow(max(0.0, 1.0 - d), 2.6);
      float k = g * uNight * uStrength * uFlicker * 0.16;
      gl_FragColor = vec4(vec3(1.0, 0.42, 0.12) * k, 0.0);
    }
  }`

export interface CampFlames {
  mesh: THREE.Mesh
  /**
   * `strength` 0..1 is how hard the fire is burning (rain damps it), `night`
   * 0..1 how dark it is round it, `flicker` the same pulse the light is given.
   */
  update(t: number, strength: number, night: number, storm: number, flicker: number, heat: number, burstAge: number): void
  triangles: number
}

/** The trade wind's heading, the same number island.ts leans its trees by. */
const WIND_HEADING = 0.62

export function createCampFlames(lowPower: boolean): CampFlames {
  const corners: number[] = []
  const seeds: number[] = []
  const kinds: number[] = []
  const positions: number[] = []
  const index: number[] = []
  let seed = 71
  const rand = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const card = (kind: number, a: number, b: number, c: number, d: number, x = 0, y = 0, z = 0) => {
    const base = corners.length / 2
    for (const [cx, cy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      corners.push(cx, cy)
      seeds.push(a, b, c, d)
      kinds.push(kind)
      positions.push(x, y, z)
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  // Smoke first, so the flames always show in front of it
  const puffs = lowPower ? 13 : 20
  for (let i = 0; i < puffs; i++) card(5, rand(), i / puffs, rand(), rand())
  // Flame cards: width, height, how far behind the first, and a seed of their own.
  // The back ones are drawn first so the front one lies over them.
  card(0, 0.95, 1.05, -0.16, 0.71, 0.14, 0.06, 0)
  card(0, 0.9, 1.2, -0.08, 0.37, -0.12, 0.05, 0)
  if (!lowPower) card(0, 0.75, 0.8, 0.02, 0.93, 0.2, 0.04, 0)
  card(0, 1.05, 1.5, 0.08, 0.13, 0, 0.04, 0)
  const sparks = lowPower ? 18 : 44
  for (let i = 0; i < sparks; i++) card(1, rand(), rand(), rand(), (i + 0.5) / sparks)
  const spray = lowPower ? 20 : 40
  for (let i = 0; i < spray; i++) card(4, rand(), rand(), rand(), (i + 0.5) / spray)
  const steam = lowPower ? 4 : 7
  for (let i = 0; i < steam; i++) card(2, rand(), (i + rand() * 0.6) / steam, rand(), rand())
  card(3, 2.6, 0, 0, 0)

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('aCorner', new THREE.Float32BufferAttribute(corners, 2))
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 4))
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1))
  geo.setIndex(index)
  // Everything is placed in the shader: these bounds hold the tallest flame, the sparks' whole flight, the smoke and the glow
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, 0), 6.5)

  const uniforms = {
    uTime: { value: 0 },
    uStrength: { value: 1 },
    uHeight: { value: 1 },
    uNight: { value: 0 },
    uStorm: { value: 0 },
    uFlicker: { value: 1 },
    uSparks: { value: 0.3 },
    uBurstAge: { value: 2 },
    uFedAt: { value: -1000 },
    uFed: { value: 1 },
    uFlash: { value: 0 },
    uWind: { value: new THREE.Vector2(Math.cos(WIND_HEADING), Math.sin(WIND_HEADING)) },
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    // Light added over what is behind, less whatever body the flame has: one
    // blend for flame (bright, a little solid), sparks (bright, no body) and
    // steam (dull, all body)
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  })
  // Every quad tracks the camera. A separate back-face pass adds nothing.
  material.forceSinglePass = true
  const mesh = new THREE.Mesh(geo, material)
  mesh.name = 'Flames'
  mesh.userData.noShadow = true
  mesh.renderOrder = 2

  function update(t: number, strength: number, night: number, storm: number, flicker: number, heat: number, burstAge: number) {
    const fed = Math.max(0, t - uniforms.uFedAt.value)
    const flash = fedFlash(fed) * uniforms.uFed.value
    const sulk = fedSulk(fed)
    uniforms.uTime.value = t
    uniforms.uFlash.value = flash
    uniforms.uStrength.value = strength * (1 + heat * 0.22 + flash * 0.3) * (1 - 0.3 * sulk)
    uniforms.uBurstAge.value = Math.min(burstAge, fed)
    // Low over its embers by day, standing up after dark; rain beats it down
    uniforms.uHeight.value = (0.63 + 0.32 * night + heat * 0.46) * (1 - 0.22 * storm) * (0.92 + 0.08 * flicker) *
      (1 - 0.42 * sulk) + 0.9 * flash
    uniforms.uNight.value = night
    uniforms.uStorm.value = storm
    uniforms.uFlicker.value = flicker
    uniforms.uSparks.value = (0.25 + 0.75 * night) * (1 - 0.45 * storm) + 0.3 * heat + 0.9 * flash
  }

  return { mesh, update, triangles: index.length / 3 }
}
