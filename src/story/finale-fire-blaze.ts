import * as THREE from 'three'
import { DETAIL_LAYER } from '../quality'

/**
 * $2.4 million, burning. Three meshes and no lights:
 *
 *   fire    tall sheets of flame, sparks, the flare's red star and the lit air
 *   smoke   the column over it, lit from underneath as far up as the fire reaches
 *   glint   the fire (or a boat's lamp) lying in the sea between it and the eye
 *
 * Everything is placed in the shader from the scene's own seconds, so a skip
 * lands on the right picture. Sizes are in metres, whatever the fire's height.
 */

const quad = [[-1, -1], [1, -1], [1, 1], [-1, 1]]

const noise = /* glsl */ `
  float h21(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
  float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
  }`

const fireVertex = /* glsl */ `
  attribute vec2 aCorner;
  attribute vec4 aSeed;
  attribute vec3 aKind;
  uniform vec3 uAt, uFlareAt;
  uniform vec2 uWind;
  uniform float uTime, uHeight, uWide, uEmbers, uRise, uHalo, uHaloSize, uFlare, uFrom, uGrow;
  varying vec2 vUv;
  varying vec2 vSize;
  varying vec4 vSeed;
  varying float vKind;
  varying float vLife;

  void main() {
    vUv = aCorner * 0.5 + 0.5;
    vSeed = aSeed;
    vKind = aKind.x;
    vLife = 0.0;
    vSize = vec2(1.0);
    vec3 world = uAt;
    vec3 toEye = cameraPosition - uAt;
    vec3 right = normalize(vec3(toEye.z, 0.0, -toEye.x));
    vec3 ahead = normalize(vec3(toEye.x, 0.0, toEye.z));

    if (aKind.x < 0.5) {
      // A sheet of flame: stands in the pit, faces the eye, leans with the wind toward its tip
      float h = aSeed.y * uHeight * uGrow;
      float w = aSeed.x * uWide * 2.0 * uGrow;
      vSize = vec2(w, h) / uGrow;
      world += (right * aKind.y + ahead * aKind.z) * uWide * uGrow;
      world += right * aCorner.x * w * 0.5;
      world.y += vUv.y * h;
      world.xz += uWind * vUv.y * vUv.y * h * 0.1;
    } else if (aKind.x < 1.5) {
      // A spark: out of the pit, up through the hole in the thatch, wandering, burnt out by the end of it
      float life = 2.2 + aSeed.x * 3.4;
      float age = fract(uTime / life + aSeed.y);
      float seconds = age * life;
      vLife = age;
      float on = step(uFrom, uTime - seconds) * step(aSeed.w, uEmbers);
      float up = uRise * (0.55 + 0.75 * aSeed.z) * (1.0 - pow(1.0 - age, 1.5));
      float a = aSeed.w * 57.0;
      float out1 = 0.1 + 0.34 * aSeed.z + 0.1 * up;
      float curl = uTime * (1.3 + aSeed.x) + a;
      world += vec3(cos(a) * out1, 0.35 + up, sin(a) * out1) * uGrow;
      world.xz += vec2(sin(curl), cos(curl * 0.83)) * (0.05 + 0.075 * up) * uGrow;
      world.xz += uWind * up * up * 0.035 * uGrow;
      vec3 eye = cameraPosition - world;
      float far = length(eye);
      // Never thinner than a pixel, or a sky full of them crawls
      float size = max((0.0045 + 0.007 * aSeed.x) * (1.0 - 0.5 * age), far * 0.0011) * on * uGrow;
      vec3 upv = normalize(cross(eye, right));
      float tail = 1.2 + 2.2 * (1.0 - age) * aSeed.y;
      vec3 along = normalize(upv + right * 0.5 * cos(curl));
      world += right * aCorner.x * size + along * aCorner.y * size * tail;
    } else if (aKind.x < 2.5) {
      // The flare: one red star, wherever it is
      world = uFlareAt;
      vec3 eye = cameraPosition - world;
      vec3 r2 = normalize(vec3(eye.z, 0.0, -eye.x));
      world += (r2 * aCorner.x + normalize(cross(eye, r2)) * aCorner.y) * aSeed.x * step(0.001, uFlare) + normalize(eye) * 0.25;
    } else {
      // The lit air
      world.y += 1.3 * uGrow;
      vec3 eye = cameraPosition - world;
      world += (right * aCorner.x + normalize(cross(eye, right)) * aCorner.y) * uHaloSize * uGrow * step(0.001, uHalo);
      // From a long way off the glow is in front of the trees too, not only behind them
      world += normalize(eye) * max(0.0, uHaloSize - 7.0) * uGrow * 0.8;
    }
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`

const fireFragment = /* glsl */ `
  uniform float uTime, uStrength, uRed, uFlare, uHalo, uFlicker, uFull;
  varying vec2 vUv;
  varying vec2 vSize;
  varying vec4 vSeed;
  varying float vKind;
  varying float vLife;
  ${noise}
  void main() {
    if (vKind < 0.5) {
      float seed = vSeed.w * 37.0;
      float y = vUv.y;
      float x = (vUv.x - 0.5) * 2.0;
      float edge = abs(x);
      vec2 m = vec2(x * vSize.x * 0.5, y * vSize.y);
      // The whole sheet sways, more toward the tip
      x += (vn(vec2(m.y * 0.55 - uTime * 1.1, seed)) - 0.5) * 1.25 * y;
      // Flame climbs faster the taller it stands
      float v = 1.5 + 0.95 * sqrt(vSize.y);
      vec2 q = vec2(m.x * 1.75 + seed, m.y * 0.82 - uTime * v * 0.72);
      float warp = vn(q * 0.8 + 3.1);
      q.x += (warp - 0.5) * 1.5;
      float n1 = vn(q) * 0.62 + vn(q * 2.1 + 7.7) * 0.38;
      vec2 f = vec2(m.x * 4.6 - seed, m.y * 2.0 - uTime * v * 1.6);
      float n2 = vn(f) * 0.6 + vn(f * 2.2 + 5.3) * 0.4;
      float n = n1 * 0.64 + n2 * 0.36;
      float width = mix(0.5, 0.94, smoothstep(0.0, 0.2, y)) * mix(1.0, 0.07, pow(y, 0.86));
      float body = 1.0 - abs(x) / width;
      float heat = body * 1.2 + (n - 0.5) * 3.0 * (0.28 + y) - y * 1.15 + uFull;
      heat -= 0.62 * smoothstep(0.5, 0.72, n2) * smoothstep(0.05, 0.34, y);
      heat *= smoothstep(0.0, 0.05, y) * (1.0 - smoothstep(0.8, 0.98, y)) * (1.0 - smoothstep(0.78, 0.97, edge));
      float a = smoothstep(0.02, 0.26, heat);
      if (a < 0.004) discard;
      float core = smoothstep(0.42, 1.05, heat) * (1.0 - smoothstep(0.3, 0.9, y));
      vec3 col = mix(vec3(1.0, 0.07, 0.008), vec3(1.0, 0.3, 0.03), smoothstep(0.04, 0.45, heat));
      col = mix(col, vec3(1.0, 0.7, 0.24), core);
      col = mix(col, vec3(1.0, 0.09, 0.045) * (1.0 + core), uRed);
      float bright = (0.82 + 1.25 * core) * uStrength * uFlicker;
      gl_FragColor = vec4(col * bright * a, a * 0.5 * min(1.0, uStrength));
    } else if (vKind < 1.5) {
      vec2 p = vUv * 2.0 - 1.0;
      float d = dot(p, p);
      if (d > 1.0) discard;
      float fade = (1.0 - vLife * vLife) * smoothstep(0.0, 0.04, vLife);
      vec3 col = mix(vec3(1.0, 0.13, 0.01), vec3(1.0, 0.46, 0.1), fade * (0.4 + 0.6 * vUv.y));
      gl_FragColor = vec4(col * (1.0 - d) * fade * 4.4, 0.0);
    } else if (vKind < 2.5) {
      vec2 p = vUv * 2.0 - 1.0;
      float d = length(p);
      float around = atan(p.y, p.x);
      // Burning metal: soft spokes that turn over slowly, never a strobe
      float spokes = 0.72 + 0.56 * vn(vec2(around * 3.2 + 11.0, uTime * 1.9 - d * 3.0));
      float glare = pow(max(0.0, 1.0 - d), 3.4) * spokes * 0.5 + exp(-d * d * 900.0) * 7.0 + exp(-d * d * 90.0) * 0.9;
      vec3 col = mix(vec3(1.0, 0.055, 0.03), vec3(1.0, 0.62, 0.5), exp(-d * d * 700.0));
      gl_FragColor = vec4(col * glare * uFlare * (0.75 + 0.25 * uFlicker), 0.0);
    } else {
      float d = length(vUv * 2.0 - 1.0);
      float g = pow(max(0.0, 1.0 - d), 2.7);
      gl_FragColor = vec4(mix(vec3(1.0, 0.38, 0.1), vec3(1.0, 0.09, 0.05), uRed) * g * uHalo * uFlicker, 0.0);
    }
  }`

const smokeVertex = /* glsl */ `
  attribute vec4 aSeed;
  uniform vec3 uAt;
  uniform vec2 uWind;
  uniform float uTime, uFrom, uBase, uSpan, uLife, uSize, uLitTo;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vLit;
  varying float vHigh;
  void main() {
    vUv = uv;
    float age = fract(uTime / uLife + aSeed.x);
    float born = uTime - age * uLife;
    float up = uSpan * age * (1.35 - 0.35 * age);
    float a = aSeed.y * 6.283;
    vec3 centre = uAt + vec3(0.0, uBase + up, 0.0);
    float loose = 0.25 * uSize + 0.075 * up;
    centre.xz += vec2(cos(a), sin(a)) * loose * (0.3 + aSeed.z);
    centre.xz += vec2(sin(up * 0.13 + a), cos(up * 0.11 + a)) * 0.04 * up;
    centre.xz += uWind * up * age * 0.55;
    float size = uSize * (0.55 + 0.2 * up / uSize * (0.75 + 0.5 * aSeed.w)) * step(uFrom, born);
    vAlpha = smoothstep(0.0, 0.05, age) * (1.0 - smoothstep(0.42, 1.0, age));
    vHigh = age;
    vLit = exp(-up / uLitTo);
    vec3 toEye = normalize(cameraPosition - centre);
    vec3 right = normalize(vec3(toEye.z, 0.0, -toEye.x));
    vec3 upv = cross(toEye, right);
    float turn = a + uTime * 0.05 * (aSeed.w - 0.5);
    vec2 c = position.xy;
    vec3 world = centre + (right * c.x + upv * c.y) * size;
    // Each puff wears the same cloud turned its own way; the light under it does not turn
    vec2 p = uv - 0.5;
    vUv = vec2(p.x * cos(turn) - p.y * sin(turn), p.x * sin(turn) + p.y * cos(turn)) + 0.5;
    vLit *= 0.72 - 0.5 * c.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`

const smokeFragment = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uLit, uSky;
  uniform float uDensity, uFlicker;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vLit;
  varying float vHigh;
  void main() {
    float body = texture2D(uMap, vUv).r;
    vec2 q = (vUv - 0.5) * 1.7;
    body *= 0.5 + 0.5 * texture2D(uMap, vec2(q.y, -q.x) + 0.5).r;
    float a = body * vAlpha * uDensity;
    if (a < 0.004) discard;
    vec3 col = uSky * (0.7 + 0.5 * vHigh) + uLit * vLit * uFlicker * (0.45 + 0.75 * body);
    gl_FragColor = vec4(col * a, a);
  }`

/** Light laid over what is behind, less whatever body the thing has. */
const over = {
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const

/** The trade wind, the same number island.ts leans its trees by. */
export const WIND = new THREE.Vector2(Math.cos(0.62), Math.sin(0.62))

function asleep(mesh: THREE.Mesh, name: string, order: number) {
  mesh.name = name
  mesh.visible = false
  mesh.frustumCulled = false
  mesh.renderOrder = order
  mesh.layers.set(DETAIL_LAYER)
  mesh.userData.noShadow = mesh.userData.noCast = true
  return mesh
}

/** `at` is the bed of the fire. `puff` is the island smoke's own picture of a puff. */
export function createBlaze(at: THREE.Vector3, puff: THREE.Texture, lowPower: boolean) {
  const corner: number[] = []
  const seeds: number[] = []
  const kinds: number[] = []
  const index: number[] = []
  let seed = 41
  const rand = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const card = (kind: number, a: number, b: number, c: number, d: number, side = 0, ahead = 0) => {
    const base = corner.length / 2
    for (const [x, y] of quad) {
      corner.push(x, y)
      seeds.push(a, b, c, d)
      kinds.push(kind, side, ahead)
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  card(3, 0, 0, 0, 0)
  // Sheets of flame, back to front: how wide, how tall, where it stands
  const sheets = lowPower
    ? [[1.05, 0.82, 0.3, -0.5], [1.0, 0.68, -0.42, -0.4], [1.25, 1, 0, 0], [0.7, 0.5, 0.5, 0.4], [0.66, 0.42, -0.45, 0.45]]
    : [[1.1, 0.8, 0.35, -0.7], [1.0, 0.72, -0.45, -0.6], [1.3, 1, 0.02, -0.2], [0.8, 0.9, -0.25, 0.05], [0.72, 0.62, 0.52, 0.2], [0.7, 0.5, -0.55, 0.35], [0.8, 0.4, 0.1, 0.6]]
  for (const [w, h, side, ahead] of sheets) card(0, w, h, 0, rand(), side, ahead)
  const sparks = lowPower ? 130 : 340
  for (let i = 0; i < sparks; i++) card(1, rand(), rand(), rand(), (i + 0.5) / sparks)
  card(2, 2.1, 0, 0, 0)

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((corner.length / 2) * 3), 3))
  geometry.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 2))
  geometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 4))
  geometry.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 3))
  geometry.setIndex(index)
  const shared = { uTime: { value: 0 }, uAt: { value: at.clone() }, uWind: { value: WIND }, uFlicker: { value: 1 }, uFrom: { value: 0 } }
  const uniforms = {
    ...shared,
    uHeight: { value: 1 }, uWide: { value: 0.6 }, uStrength: { value: 1 }, uRed: { value: 0 }, uGrow: { value: 1 },
    uEmbers: { value: 0 }, uRise: { value: 5 }, uHalo: { value: 0 }, uHaloSize: { value: 7 }, uFull: { value: 0 },
    uFlare: { value: 0 }, uFlareAt: { value: at.clone() },
  }
  const material = new THREE.ShaderMaterial({ ...over, uniforms, vertexShader: fireVertex, fragmentShader: fireFragment })
  material.forceSinglePass = true
  const fire = asleep(new THREE.Mesh(geometry, material), 'Finale blaze', 6)

  const count = lowPower ? 34 : 64
  const puffs = new THREE.InstancedBufferGeometry()
  const plane = new THREE.PlaneGeometry(2, 2)
  puffs.index = plane.index
  puffs.setAttribute('position', plane.getAttribute('position'))
  puffs.setAttribute('uv', plane.getAttribute('uv'))
  const each = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    each[i * 4] = (i + rand() * 0.7) / count
    each[i * 4 + 1] = rand()
    each[i * 4 + 2] = rand()
    each[i * 4 + 3] = rand()
  }
  puffs.setAttribute('aSeed', new THREE.InstancedBufferAttribute(each, 4))
  puffs.instanceCount = count
  const smokeUniforms = {
    ...shared,
    uMap: { value: puff }, uBase: { value: 4.6 }, uSpan: { value: 30 }, uLife: { value: 9 }, uSize: { value: 2 }, uLitTo: { value: 9 },
    uLit: { value: new THREE.Color(1.5, 0.5, 0.13) }, uSky: { value: new THREE.Color(0.02, 0.024, 0.035) },
    uDensity: { value: lowPower ? 0.8 : 0.62 },
  }
  const smokeMaterial = new THREE.ShaderMaterial({ ...over, uniforms: smokeUniforms, vertexShader: smokeVertex, fragmentShader: smokeFragment })
  smokeMaterial.forceSinglePass = true
  const smoke = asleep(new THREE.Mesh(puffs, smokeMaterial), 'Finale smoke', 5)

  return { fire, smoke, uniforms, smokeUniforms, triangles: index.length / 3 + count * 2 }
}
export type Blaze = ReturnType<typeof createBlaze>

/**
 * A light lying in the sea: the broken path from it to the eye. One narrow
 * strip on the drawn water, its ripples pinned to the sea and not to the camera.
 */
export function createGlint(sea: (x: number, z: number, t: number) => number, lowPower: boolean) {
  const ROWS = lowPower ? 26 : 40
  const pos = new THREE.BufferAttribute(new Float32Array(ROWS * 3 * 3), 3).setUsage(THREE.DynamicDrawUsage)
  /** Metres to the side of the line, and metres from the eye. */
  const lane = new THREE.BufferAttribute(new Float32Array(ROWS * 3 * 2), 2).setUsage(THREE.DynamicDrawUsage)
  const index: number[] = []
  for (let r = 0; r + 1 < ROWS; r++) for (let c = 0; c < 2; c++) {
    const a = r * 3 + c
    index.push(a, a + 3, a + 1, a + 1, a + 3, a + 4)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', pos)
  geometry.setAttribute('lane', lane)
  geometry.setIndex(index)
  const uniforms = {
    uTime: { value: 0 }, uDir: { value: new THREE.Vector2(1, 0) }, uLong: { value: 100 },
    uTint: { value: new THREE.Color(1, 0.36, 0.08) }, uPower: { value: 1 }, uSpread: { value: 0.02 }, uCore: { value: 0.5 },
  }
  const material = new THREE.ShaderMaterial({
    ...over,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -12,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec2 lane;
      varying vec2 vLane, vAt;
      void main() {
        vLane = lane;
        vAt = position.xz;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uPower, uSpread, uCore, uLong;
      uniform vec2 uDir;
      uniform vec3 uTint;
      varying vec2 vLane, vAt;
      ${noise}
      void main() {
        float d = vLane.y;
        float s = vLane.x / (uCore + uSpread * d);
        float lie = exp(-s * s);
        // Ripples lie across the line of sight, so they are long to the side and short along it
        vec2 p = vec2(dot(vAt, vec2(-uDir.y, uDir.x)), dot(vAt, uDir));
        float far = smoothstep(6.0, 34.0, d);
        float a = mix(vn(vec2(p.x * 0.95, p.y * 3.0 + uTime * 1.2)), vn(vec2(p.x * 0.42, p.y * 1.25 + uTime * 0.9)), far);
        float b = mix(vn(vec2(p.x * 2.3 + 9.0, p.y * 6.6 - uTime * 1.6)), vn(vec2(p.x * 1.1 + 9.0, p.y * 3.1 - uTime * 1.25)), far);
        float c = vn(vec2(p.x * 0.09, p.y * 0.3 + uTime * 0.32));
        float rip = a * 0.46 + b * 0.24 + c * 0.3;
        float need = mix(0.76, 0.42, lie) + 0.09 * (1.0 - far);
        float near = smoothstep(need, need + 0.13, rip);
        // Far off, the ripples are finer than a pixel and all that is left is the shine
        float blur = smoothstep(45.0, 170.0, d);
        float k = mix(near, 0.42 + 0.3 * c, blur) * lie;
        k *= smoothstep(2.0, 24.0, d) * (1.0 - 0.35 * smoothstep(0.0, 26.0, 26.0 - d)) * (1.0 - smoothstep(uLong * 0.96, uLong, d));
        if (k < 0.004) discard;
        gl_FragColor = vec4(uTint * k * uPower, 0.0);
      }`,
  })
  const mesh = asleep(new THREE.Mesh(geometry, material), 'Finale glint', 3)
  return {
    mesh,
    uniforms,
    /** From under the eye to the foot of the light, `long` metres off. */
    update(s: number, t: number, eyeX: number, eyeZ: number, lightX: number, lightZ: number, short = 0) {
      const dx = lightX - eyeX
      const dz = lightZ - eyeZ
      const all = Math.hypot(dx, dz) || 1
      const long = Math.max(4, all - short)
      const cx = dx / all
      const cz = dz / all
      uniforms.uTime.value = s
      uniforms.uDir.value.set(cx, cz)
      uniforms.uLong.value = long
      const wide = 2.4
      for (let r = 0, i = 0; r < ROWS; r++) {
        const k = r / (ROWS - 1)
        const d = 1.5 + (long - 1.5) * Math.pow(k, 2.1)
        const half = wide * (uniforms.uCore.value + uniforms.uSpread.value * d)
        for (let c = -1; c <= 1; c++, i++) {
          const x = eyeX + cx * d - cz * c * half
          const z = eyeZ + cz * d + cx * c * half
          pos.setXYZ(i, x, sea(x, z, t) + 0.05 + Math.min(0.5, d * 0.004), z)
          lane.setXY(i, c * half, d)
        }
      }
      pos.needsUpdate = true
      lane.needsUpdate = true
    },
  }
}
export type Glint = ReturnType<typeof createGlint>
