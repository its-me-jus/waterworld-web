import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { waterLight } from './caustics'

/**
 * Everything that makes the water below the surface feel inhabited: shafts of
 * sunlight, suspended particulate, rising bubble plumes, schooling fish and
 * drifting jellyfish. All of it is kept centred on the swimmer by wrapping
 * positions, so the open ocean never runs out.
 */

const TAU = Math.PI * 2

/** Keep a value within ±range/2 of a centre by teleporting it a whole range. */
function wrapAxis(value: number, centre: number, range: number) {
  const half = range * 0.5
  const d = value - centre
  if (d > half) return value - range
  if (d < -half) return value + range
  return value
}

// —— light shafts ————————————————————————————————————————————

/**
 * A patch of wave crests focuses the sunlight into a family of rays. Give
 * each one a real position along the seabed, so nearby fish and corals can
 * pass in and out of the light. All patches form a single transparent mesh.
 */
function createLightShafts(sunDir: THREE.Vector3, low: boolean) {
  const radius = low ? 4 : 5
  const pitch = low ? 4.3 : 3.9
  const positions: number[] = [], indices: number[] = []
  for (let z = -radius; z <= radius; z++) {
    for (let x = -radius; x <= radius; x++) {
      const i = positions.length / 3
      // Grid offset and a corner number. The shader moves the whole grid
      // in cell-sized steps, replacing patches only beyond the fade radius.
      for (let c = 0; c < 4; c++) positions.push(x, z, c)
      indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  const uniforms = {
    uTime: { value: 0 },
    uTide: { value: 0 },
    uLight: { value: new THREE.Vector3() },
    uStrength: { value: 0 },
    uGrid: { value: new THREE.Vector2(pitch, pitch * radius) },
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uTime, uTide;
      uniform vec3 uLight;
      uniform vec2 uGrid;
      varying vec4 vBeam;
      varying vec3 vOffset;

      vec3 scatter(vec2 p) {
        vec3 h = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
        h += dot(h, h.yxz + 33.33);
        return fract((h.xxy + h.yzz) * h.zyx);
      }

      void main() {
        float across = mod(position.z, 2.) * 2. - 1.;
        float end = step(1.5, position.z);
        // Project the eye back to the waterline so a deep dive doesn't
        // carry the entire grid away from the swimmer as the sun lowers.
        vec2 slope = uLight.xz / uLight.y;
        vec2 above = cameraPosition.xz + slope * (uTide - cameraPosition.y);
        vec2 cell = floor(above / uGrid.x) + position.xy;
        vec3 seed = scatter(cell);
        float phase = 6.283 * seed.z;
        vec2 centre = (cell + .09 + seed.xy * .82) * uGrid.x;
        float range = length(above - centre);
        float visible = 1. - smoothstep(uGrid.y * .53, uGrid.y, range);
        centre += .34 * vec2(sin(phase + uTime * .39), cos(phase - uTime * .31));
        vec3 source = vec3(centre.x, uTide, centre.y);
        vec3 right = cross(source - cameraPosition, uLight);
        float offset = length(right);
        visible *= smoothstep(.55, 2.8, offset);
        if (visible <= .001) {
          gl_Position = vec4(2., 2., 2., 1.);
          return;
        }
        right /= max(.001, offset);

        float depth = 32. * end;
        float width = (.36 + 1.9 * seed.x) * (1. + .046 * depth);
        vec3 world = source - uLight * (depth / uLight.y) + right * (width * across);
        vOffset = world - cameraPosition;
        vBeam = vec4(across, depth, phase, visible * (.17 + .83 * seed.y));
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime, uStrength;
      uniform vec3 uLight;
      varying vec4 vBeam;
      varying vec3 vOffset;
      void main() {
        float x = vBeam.x;
        float depth = vBeam.y;
        float phase = vBeam.z;
        float range = length(vOffset);
        float toward = max(dot(vOffset, uLight) / max(.01, range), 0.);
        float lit = .39 + 1.85 * toward * toward;
        // Feather the source below the moving surface and let the water
        // absorb the beam. Fade at the eye to avoid a bright flash on crossing.
        float fall = smoothstep(.0, .8 + .24 * phase, depth) * exp(-.095 * depth)
                   * (1. - smoothstep(21., 32., depth)) * smoothstep(.36, 2.3, range);
        float fringe = 1. - smoothstep(.0, 1., abs(x));
        float swell = sin(.61 * uTime + phase + .12 * depth);
        float lines = .54 + .25 * sin((6. + 1.4 * phase) * x + phase + swell)
                          + .15 * sin(24. * x + swell * 2. - phase)
                          + .06 * sin(45. * x - .73 * uTime + phase);
        float beam = fringe * (.16 + fringe * lines * lines) * (1. + .23 * swell);
        vec3 light = mix(vec3(.38,.83,.92), vec3(1.,.99,.76), toward * toward);
        gl_FragColor = vec4(light, beam * lit * fall * vBeam.w * uStrength);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true, fog: false,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Refracted sunlight'
  mesh.frustumCulled = false
  mesh.userData.noShadow = true
  mesh.renderOrder = 3

  function update(time: number, camera: THREE.Camera, tide: number, strength: number) {
    const depth = tide - camera.position.y
    strength *= THREE.MathUtils.smoothstep(sunDir.y, 0, 0.2)
      * (1 - THREE.MathUtils.smoothstep(depth, 18, 29))
    mesh.visible = strength > 0.001
    if (!mesh.visible) return
    uniforms.uTime.value = time
    uniforms.uTide.value = tide
    uniforms.uStrength.value = 0.47 * strength
    waterLight(sunDir, uniforms.uLight.value)
  }
  return { mesh, update }
}

// —— suspended particulate & bubbles ————————————————————————

const driftVertex = /* glsl */ `
uniform float uTime;
uniform vec3 uCam;
uniform float uRange;
uniform float uSize;
uniform float uPixelRatio;
uniform float uRise;
uniform float uSway;

attribute float aSeed;

varying float vFade;
varying float vSeed;

void main() {
  vec3 base = position;
  base.y += uTime * uRise;
  base.x += sin(uTime * 0.3 + aSeed * 24.0) * uSway;
  base.z += cos(uTime * 0.26 + aSeed * 17.0) * uSway;

  // Wrap around the swimmer so the field never runs out ("half" is a reserved
  // GLSL keyword, hence the name)
  float halfRange = uRange * 0.5;
  vec3 rel = mod(base - uCam + halfRange, uRange) - halfRange;
  vec3 world = uCam + rel;

  vec4 mv = viewMatrix * vec4(world, 1.0);
  float dist = -mv.z;

  // Fade in past the near plane and out into the murk
  vFade = smoothstep(0.35, 1.4, dist) * (1.0 - smoothstep(uRange * 0.22, uRange * 0.5, dist));
  vSeed = aSeed;

  gl_PointSize = uSize * uPixelRatio * (8.0 / max(dist, 0.35));
  gl_Position = projectionMatrix * mv;
}
`

const driftFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uRing;
uniform float uGlobal;

varying float vFade;
varying float vSeed;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  if (r2 > 0.25) discard;

  float body = 1.0 - r2 * 4.0;
  float alpha = body * body;
  // Bubbles read as a bright rim with a hollow middle
  alpha = mix(alpha, smoothstep(0.06, 0.22, r2) * (1.0 - smoothstep(0.2, 0.25, r2)) + body * 0.25, uRing);

  gl_FragColor = vec4(uColor * (0.8 + vSeed * 0.4), alpha * vFade * uOpacity * uGlobal);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

type DriftOptions = {
  count: number
  range: number
  size: number
  rise: number
  sway: number
  color: string
  opacity: number
  ring: number
  order: number
  additive?: boolean
}

function createDrift(opts: DriftOptions) {
  const positions = new Float32Array(opts.count * 3)
  const seeds = new Float32Array(opts.count)
  for (let i = 0; i < opts.count; i++) {
    positions[i * 3] = Math.random() * opts.range
    positions[i * 3 + 1] = Math.random() * opts.range
    positions[i * 3 + 2] = Math.random() * opts.range
    seeds[i] = Math.random()
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uRange: { value: opts.range },
      uSize: { value: opts.size },
      uPixelRatio: { value: 1 },
      uRise: { value: opts.rise },
      uSway: { value: opts.sway },
      uColor: { value: new THREE.Color(opts.color) },
      uOpacity: { value: opts.opacity },
      uRing: { value: opts.ring },
      uGlobal: { value: 1 },
    },
    vertexShader: driftVertex,
    fragmentShader: driftFragment,
    transparent: true,
    depthWrite: false,
    blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    fog: false,
  })

  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false
  points.renderOrder = opts.order

  function update(time: number, camera: THREE.Camera, pixelRatio: number, fade: number) {
    material.uniforms.uTime.value = time
    material.uniforms.uCam.value.copy(camera.position)
    material.uniforms.uPixelRatio.value = pixelRatio
    material.uniforms.uGlobal.value = fade
  }

  return { points, update }
}

// —— fish ————————————————————————————————————————————————

const fishVertex = /* glsl */ `
uniform float uTime;

attribute float aPhase;
attribute float aTint;

varying vec2 vFlank;
varying vec3 vNormalW;
varying float vDist;
varying float vTint;

void main() {
  vec3 p = position;

  // Tail-heavy sinusoid — the body barely moves, the fin sweeps
  vFlank = p.zy;
  float tail = 1.0 - smoothstep(-0.84, 0.12, p.z);
  float wig = sin(uTime * (5.0 + aPhase * 3.0) + aPhase * 6.28318 + p.z * 3.0);
  p.x += wig * 0.17 * tail;
  p.y += wig * 0.02 * tail;

  vec4 world = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vNormalW = normalize(mat3(instanceMatrix) * normal);
  vTint = aTint;

  vec4 mv = viewMatrix * world;
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`

const fishFragment = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uWaterColor;
uniform vec3 uBody;
uniform vec3 uBelly;
uniform float uFogDensity;

varying vec2 vFlank;
varying vec3 vNormalW;
varying float vDist;
varying float vTint;

void main() {
  vec3 N = normalize(vNormalW);
  vec3 L = normalize(uSunDir);

  float ndl = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);

  // Countershading: dark back, pale belly, silver flanks. Biased so the flanks
  // (where N.y is near zero) land on the darker body tone rather than the belly,
  // otherwise every fish reads as a white flake.
  vec3 col = mix(uBelly, uBody, smoothstep(-0.55, 0.45, clamp(N.y, -1.0, 1.0)));
  col *= 0.55 + 0.8 * ndl;
  col = mix(col, col * vec3(1.2, 1.04, 0.78), vTint);
  float stripe = 1.0 - smoothstep(0.0, 0.035, abs(vFlank.y - 0.023 - 0.055 * vFlank.x));
  col = mix(col, vec3(0.43, 0.60, 0.57), stripe * smoothstep(-0.5, -0.27, vFlank.x) * (1.0 - smoothstep(0.18, 0.26, vFlank.x)) * 0.65);
  vec2 eye = (vFlank - vec2(0.31, 0.047)) / vec2(0.037, 0.038);
  float gill = abs(vFlank.x - (0.16 + vFlank.y * vFlank.y * 3.2));
  col *= 1.0 - 0.32 * (1.0 - smoothstep(0.003, 0.014, gill)) * (1.0 - smoothstep(0.065, 0.133, abs(vFlank.y)));
  col = mix(col, vec3(0.67, 0.67, 0.44), (1.0 - smoothstep(0.9, 1.18, length(eye))) * 0.85);
  col = mix(col, vec3(0.012, 0.025, 0.028), 1.0 - smoothstep(0.65, 1.0, length(eye)));

  // Flank flash as they roll through the light
  float flash = pow(max(dot(N, L), 0.0), 30.0);
  col += vec3(0.92, 0.98, 1.0) * flash * 0.45;

  col = mix(col, uWaterColor, 1.0 - exp(-vDist * uFogDensity));
  gl_FragColor = vec4(col, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

function fishGeometry() {
  const body = new THREE.SphereGeometry(0.5, 9, 7)
  body.scale(0.29, 0.40, 1.0)
  const pos = body.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const taper = 0.45 + 0.55 * THREE.MathUtils.smoothstep(pos.getZ(i), -.48, .02)
    pos.setXYZ(i, pos.getX(i) * taper, pos.getY(i) * taper, pos.getZ(i))
  }
  body.computeVertexNormals()
  // A narrow tail wrist and two swept lobes leave blue water in the fork.
  const fins = new THREE.BufferGeometry()
  fins.setAttribute('position', new THREE.Float32BufferAttribute([
    0,.046,-.38, 0,.22,-.78, 0,.015,-.61,
    0,.046,-.38, 0,.015,-.61, 0,-.046,-.38,
    0,-.046,-.38, 0,.015,-.61, 0,-.22,-.80,
    0,.14,.12, 0,.306,-.05, 0,.12,-.22,
    0,-.12,-.12, 0,-.21,-.26, 0,-.09,-.31,
    .125,.014,.12, .18,-.094,-.055, .131,-.032,.068,
    -.125,.014,.12, -.131,-.032,.068, -.18,-.094,-.055,
  ], 3))
  fins.computeVertexNormals()
  fins.setIndex(Array.from({ length: fins.attributes.position.count }, (_, i) => i))
  body.deleteAttribute('uv')
  return mergeGeometries([body, fins])!
}

type Fish = {
  school: number
  ox: number
  oy: number
  oz: number
  wanderAmp: number
  wanderSpeed: number
  wanderPhase: number
  scale: number
  prev: THREE.Vector3
  dir: THREE.Vector3
}

type School = {
  radius: number
  speed: number
  phase: number
  yOffset: number
  centre: THREE.Vector3
}

export function createShoalMesh(count: number, waterColor: THREE.Color) {
  const geometry = fishGeometry()
  const phases = new Float32Array(count)
  const tints = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    phases[i] = Math.random()
    tints[i] = Math.random() < 0.25 ? Math.random() : 0
  }
  geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1))
  geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 1))

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uWaterColor: { value: waterColor.clone() },
      uBody: { value: new THREE.Color('#24485a') },
      uBelly: { value: new THREE.Color('#a6c6d0') },
      uFogDensity: { value: 0.055 },
    },
    vertexShader: fishVertex,
    fragmentShader: fishFragment,
    side: THREE.DoubleSide,
    fog: false,
  })

  const mesh = new THREE.InstancedMesh(geometry, material, count)
  mesh.frustumCulled = false
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  return mesh
}

function createFishSchools(count: number, schoolCount: number, waterColor: THREE.Color) {
  const mesh = createShoalMesh(count, waterColor)
  const material = mesh.material
  const schools: School[] = []
  for (let s = 0; s < schoolCount; s++) {
    schools.push({
      // Kept inside the ~18 m visibility range, otherwise the schools spend most
      // of their orbit lost in the murk and you never meet one
      radius: 7 + Math.random() * 15,
      speed: 0.05 + Math.random() * 0.06,
      phase: Math.random() * TAU,
      yOffset: -3 - Math.random() * 13,
      centre: new THREE.Vector3(),
    })
  }

  const fishes: Fish[] = []
  for (let i = 0; i < count; i++) {
    const school = i % schoolCount
    const spread = 2.5 + Math.random() * 3.5
    fishes.push({
      school,
      ox: (Math.random() - 0.5) * spread * 2,
      oy: (Math.random() - 0.5) * spread,
      oz: (Math.random() - 0.5) * spread * 2.4,
      wanderAmp: 0.35 + Math.random() * 0.9,
      wanderSpeed: 0.7 + Math.random() * 1.1,
      wanderPhase: Math.random() * TAU,
      scale: 0.2 + Math.random() * 0.22,
      prev: new THREE.Vector3(),
      dir: new THREE.Vector3(0, 0, 1),
    })
  }

  const anchor = new THREE.Vector3()
  let seeded = false
  const dummy = new THREE.Object3D()
  const pos = new THREE.Vector3()
  /** World XZ spots that pull schools in (e.g. swimming seals). */
  const attractors: { x: number; z: number; strength: number }[] = []

  function setAttractors(next: { x: number; z: number; strength?: number }[]) {
    attractors.length = 0
    for (const a of next) {
      if ((a.strength ?? 1) <= 0.01) continue
      attractors.push({ x: a.x, z: a.z, strength: a.strength ?? 1 })
    }
  }

  function update(dt: number, time: number, camera: THREE.Camera, surfaceY: number, effort = 0) {
    // Anchor trails the swimmer so schools stay nearby without snapping to them
    if (!seeded) {
      anchor.copy(camera.position)
      seeded = true
    }
    anchor.x += (camera.position.x - anchor.x) * Math.min(1, dt * 0.25)
    anchor.z += (camera.position.z - anchor.z) * Math.min(1, dt * 0.25)

    for (let si = 0; si < schools.length; si++) {
      const s = schools[si]
      // Hanging still draws the schools back in over half a minute; working
      // hard sends them out to the murk line. This is the drift the whole
      // fishing loop — bare hands or spear — actually answers.
      const target = 2.6 + Math.min(1, effort * 2.2) * 17
      s.radius += (target - s.radius) * Math.min(1, dt * 0.08)
      const a = time * s.speed + s.phase
      let cx = anchor.x + Math.cos(a) * s.radius
      let cz = anchor.z + Math.sin(a * 1.15) * s.radius

      // Seals (and anything else) pull a share of schools toward their water —
      // a hunting ground you can read by looking.
      if (attractors.length > 0) {
        const attr = attractors[si % attractors.length]
        const pull = 0.35 + attr.strength * 0.45
        cx += (attr.x - cx) * pull
        cz += (attr.z - cz) * pull
        // Tighter orbit near a working seal — denser school, easier fishing
        if (attr.strength > 0.5) {
          s.radius += (Math.min(s.radius, 5.5) - s.radius) * Math.min(1, dt * 0.12)
        }
      }

      s.centre.set(cx, surfaceY + s.yOffset + Math.sin(a * 1.7) * 2.5, cz)
    }

    material.uniforms.uTime.value = time

    // Hard swimming sends fish darting; drift gently and they stay close, hang
    // still and they drift right back in.
    const flee = 0.12 + effort * 0.9

    for (let i = 0; i < fishes.length; i++) {
      const f = fishes[i]
      const c = schools[f.school].centre
      const w = time * f.wanderSpeed + f.wanderPhase

      pos.set(
        c.x + f.ox + Math.sin(w) * f.wanderAmp,
        c.y + f.oy + Math.sin(w * 0.7 + 1.3) * f.wanderAmp * 0.6,
        c.z + f.oz + Math.cos(w * 0.9) * f.wanderAmp,
      )

      // Scatter out of the swimmer's way
      const dx = pos.x - camera.position.x
      const dy = pos.y - camera.position.y
      const dz = pos.z - camera.position.z
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 < 20 && d2 > 0.01) {
        const d = Math.sqrt(d2)
        const push = (1 - d / 4.5) * 3.2 * flee
        pos.x += (dx / d) * push
        pos.y += (dy / d) * push
        pos.z += (dz / d) * push
      }

      if (f.prev.lengthSq() > 0) {
        f.dir.subVectors(pos, f.prev)
        if (f.dir.lengthSq() > 1e-6) f.dir.normalize()
      }
      f.prev.copy(pos)

      dummy.position.copy(pos)
      dummy.lookAt(pos.x + f.dir.x, pos.y + f.dir.y, pos.z + f.dir.z)
      dummy.scale.setScalar(f.scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }

    mesh.instanceMatrix.needsUpdate = true
  }

  return { mesh, material, update, setAttractors }
}

// —— jellyfish ————————————————————————————————————————————

const jellyVertex = /* glsl */ `
uniform float uTime;

attribute float aPhase;
/** 0 on the bell, 1 on anything trailing beneath it. */
attribute float aTrail;

varying float vRim;
varying float vDist;
varying float vDrop;
varying float vSpoke;
varying float vTrail;

void main() {
  vec3 p = position;
  float ph = aPhase * 6.28318;
  float pulse = sin(uTime * 1.15 + ph);
  // The tentacles answer the bell a beat late, which is what makes the swim
  // read as one animal instead of a hat with strings on it
  float lag = sin(uTime * 1.15 + ph - 1.0);

  float rim = smoothstep(0.0, 0.46, length(p.xz));
  float drop = clamp(-p.y, 0.0, 3.0);

  float squeeze = mix(pulse * 0.17 * rim, lag * 0.11 * (1.0 - exp(-drop * 1.6)), aTrail);
  p.xz *= 1.0 + squeeze;
  p.y -= pulse * 0.085 * rim * (1.0 - aTrail);

  // Travelling ripple down the trailing gear
  p.x += sin(uTime * 1.5 + ph * 3.0 - drop * 2.6) * 0.055 * drop * aTrail;
  p.z += cos(uTime * 1.35 + ph * 2.4 - drop * 2.2) * 0.055 * drop * aTrail;

  vRim = rim;
  vDrop = drop;
  vTrail = aTrail;
  // Continuous around the seam as long as the fragment stripes an integer multiple
  vSpoke = atan(position.z, position.x);

  vec4 world = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vec4 mv = viewMatrix * world;
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`

const jellyFragment = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uCoreColor;
uniform vec3 uGlowColor;
uniform vec3 uWaterColor;
uniform float uFogDensity;
uniform float uOpacity;
uniform float uGlow;

varying float vRim;
varying float vDist;
varying float vDrop;
varying float vSpoke;
varying float vTrail;

void main() {
  // Radial canals — eight faint ribs fanning out from the stomach
  float canal = pow(sin(vSpoke * 4.0) * 0.5 + 0.5, 5.0) * smoothstep(0.12, 0.85, vRim);
  // Stomach cluster sits opaque under the apex
  float core = 1.0 - smoothstep(0.0, 0.32, vRim);

  float bell = 0.16 + vRim * 0.3 + canal * 0.24 + core * 0.3;
  // Bright margin where the bell rolls under
  bell += smoothstep(0.85, 1.0, vRim) * 0.24;

  float trail = max(0.0, 0.4 - vDrop * 0.1) * (1.0 - smoothstep(0.2, 2.4, vDrop) * 0.8);

  float alpha = mix(bell, trail, vTrail) * uOpacity;

  vec3 col = uColor * (0.78 + vRim * 0.45 + canal * 0.5);
  col = mix(col, uCoreColor, core * 0.5);
  // Night bioluminescence — canals and core light up; base body dims so the
  // glow reads as light, not just a brighter white jelly
  col *= mix(1.0, 0.35, uGlow);
  col += uGlowColor * (0.55 + core * 1.8 + canal * 1.2 + smoothstep(0.75, 1.0, vRim) * 0.7) * uGlow;
  alpha = mix(alpha, min(1.0, alpha * 0.7 + 0.65 * uGlow), uGlow);

  float fog = 1.0 - exp(-vDist * uFogDensity * (1.0 - uGlow * 0.45));
  col = mix(col, uWaterColor, fog);
  alpha *= 1.0 - fog * 0.85;

  gl_FragColor = vec4(col, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

type Jelly = { x: number; y: number; z: number; rise: number; spin: number; scale: number }

/**
 * Bell profile from apex to margin, revolved into a dome. The old hemisphere +
 * cone read as a party hat; a real medusa is round on top, thins toward the
 * edge, and tucks back under at the margin.
 */
const BELL_PROFILE: [number, number][] = [
  [0.0, 0.4],
  [0.075, 0.396],
  [0.15, 0.382],
  [0.225, 0.356],
  [0.298, 0.316],
  [0.362, 0.262],
  [0.416, 0.198],
  [0.458, 0.128],
  [0.487, 0.058],
  [0.5, -0.01],
  [0.496, -0.07],
  [0.47, -0.116],
  [0.436, -0.14],
]

/**
 * Tapering ribbon hanging from the origin down -Y, crossed with a second copy so
 * it never disappears when you look at it edge-on. `waviness` bends it in Z so
 * the resting shape is already loose.
 */
function strand(length: number, width: number, tipWidth: number, waviness: number, segments: number) {
  const build = () => {
    const geo = new THREE.PlaneGeometry(1, length, 1, segments)
    const pos = geo.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const t = 0.5 - pos.getY(i) / length
      pos.setX(i, pos.getX(i) * (width + (tipWidth - width) * t))
      pos.setZ(i, Math.sin(t * 4.2) * waviness * t)
    }
    geo.translate(0, -length / 2, 0)
    geo.computeVertexNormals()
    return geo
  }
  const across = build()
  across.rotateY(Math.PI / 2)
  return mergeGeometries([build(), across], false) as THREE.BufferGeometry
}

/** Flag every vertex as bell or trailing gear so one shader can drive both. */
function tagTrail(geometry: THREE.BufferGeometry, trail: number) {
  const flags = new Float32Array(geometry.attributes.position.count).fill(trail)
  geometry.setAttribute('aTrail', new THREE.BufferAttribute(flags, 1))
  return geometry
}

function jellyGeometry(low: boolean) {
  const profile = BELL_PROFILE.map(([r, y]) => new THREE.Vector2(r, y))
  const parts = [tagTrail(new THREE.LatheGeometry(profile, low ? 14 : 22), 0)]

  const tentacles = low ? 9 : 15
  for (let i = 0; i < tentacles; i++) {
    const a = (i / tentacles) * TAU
    const length = 1.15 + (i % 4) * 0.28
    const geo = strand(length, 0.03, 0.008, 0.06, low ? 4 : 7)
    geo.rotateY(a)
    geo.translate(Math.cos(a) * 0.455, -0.1, Math.sin(a) * 0.455)
    parts.push(tagTrail(geo, 1))
  }

  // Four frilled oral arms hanging from the mouth, shorter and much broader
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4
    const geo = strand(0.82, 0.15, 0.02, 0.12, low ? 5 : 8)
    geo.rotateY(a)
    geo.translate(Math.cos(a) * 0.1, -0.04, Math.sin(a) * 0.1)
    parts.push(tagTrail(geo, 1))
  }

  return mergeGeometries(parts, false) as THREE.BufferGeometry
}

function createJellyfish(count: number, waterColor: THREE.Color, low: boolean) {
  const geometry = jellyGeometry(low)

  const phases = new Float32Array(count)
  for (let i = 0; i < count; i++) phases[i] = Math.random()
  geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1))

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color('#bfe9ff') },
      uCoreColor: { value: new THREE.Color('#f3c9d8') },
      uGlowColor: { value: new THREE.Color('#7fffd4') },
      uWaterColor: { value: waterColor.clone() },
      uFogDensity: { value: 0.045 },
      uOpacity: { value: 1 },
      uGlow: { value: 0 },
    },
    vertexShader: jellyVertex,
    fragmentShader: jellyFragment,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  })

  const mesh = new THREE.InstancedMesh(geometry, material, count)
  mesh.frustumCulled = false
  mesh.renderOrder = 2
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)

  const RANGE = 52
  const jellies: Jelly[] = []
  for (let i = 0; i < count; i++) {
    jellies.push({
      x: (Math.random() - 0.5) * RANGE,
      y: -3 - Math.random() * 20,
      z: (Math.random() - 0.5) * RANGE,
      rise: 0.12 + Math.random() * 0.22,
      spin: (Math.random() - 0.5) * 0.15,
      scale: 0.6 + Math.random() * 1.5,
    })
  }

  const dummy = new THREE.Object3D()
  let seeded = false

  function update(
    dt: number,
    time: number,
    camera: THREE.Camera,
    surfaceY: number,
    fade: number,
    biolum = 0,
  ) {
    if (!seeded) {
      for (const j of jellies) {
        j.x += camera.position.x
        j.z += camera.position.z
      }
      seeded = true
    }

    material.uniforms.uTime.value = time
    material.uniforms.uOpacity.value = fade
    material.uniforms.uGlow.value = biolum

    for (let i = 0; i < jellies.length; i++) {
      const j = jellies[i]
      j.y += j.rise * dt
      if (j.y > surfaceY - 2.5) j.y = surfaceY - 26
      j.x = wrapAxis(j.x + Math.sin(time * 0.1 + i) * 0.12 * dt, camera.position.x, RANGE)
      j.z = wrapAxis(j.z + Math.cos(time * 0.09 + i) * 0.12 * dt, camera.position.z, RANGE)

      dummy.position.set(j.x, j.y, j.z)
      dummy.rotation.set(Math.sin(time * 0.2 + i) * 0.12, time * j.spin, Math.cos(time * 0.17 + i) * 0.12)
      dummy.scale.setScalar(j.scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }

  return { mesh, update }
}

// —— assembly ————————————————————————————————————————————

// —— the deep: what's behind everything ———————————————————————

/**
 * Open water isn't one colour. Up toward the surface it brightens, and most of
 * all toward the sun; level it is the colour the fog fades things into; below
 * it falls away to near black. A sphere riding with the camera, drawn first,
 * so the flat teal wall becomes a sense of depth in every direction.
 */
function createDeepBackdrop() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTint: { value: new THREE.Color('#0c5c6b') },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uDay: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint;
      uniform vec3 uSunDir;
      uniform float uDay;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float e = d.y;
        vec3 col = uTint;
        // Down: the abyss
        col = mix(col, uTint * vec3(0.12, 0.17, 0.2), smoothstep(0.0, -0.55, e));
        // Up: brighter toward the surface, a soft glow round the sun's window
          float glow = pow(max(dot(d, uSunDir), 0.0), 6.0) * uDay;
        col = mix(col, uTint * 1.55 + vec3(0.02, 0.05, 0.05) * uDay, smoothstep(0.0, 0.7, e));
        col += uTint * glow * 0.9;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  })
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(200, 32, 16), material)
  mesh.renderOrder = -10
  mesh.frustumCulled = false
  return { mesh, material }
}

/**
 * One big school that lives at the wreck: silver jacks circling the reef as a
 * body, every fish on the same heading with its own small wander, so it reads
 * as a school moving through rather than gnats round your head.
 */
function createReefSchool(count: number, home: { x: number; y: number; z: number; r: number }, waterColor: THREE.Color) {
  const geometry = fishGeometry()
  const phases = new Float32Array(count)
  const tints = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    phases[i] = Math.random()
    tints[i] = 0
  }
  geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1))
  geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 1))
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uWaterColor: { value: waterColor.clone() },
      uBody: { value: new THREE.Color('#3d5f70') },
      uBelly: { value: new THREE.Color('#d4e2e6') },
      uFogDensity: { value: 0.04 },
    },
    vertexShader: fishVertex,
    fragmentShader: fishFragment,
    side: THREE.DoubleSide,
    fog: false,
  })
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  mesh.frustumCulled = false
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)

  // Each fish's place in the school, in the school's own frame
  // (along the heading, out to the side, up), packed toward the middle
  const slots = Array.from({ length: count }, () => {
    const a = Math.random() * TAU
    const r = Math.sqrt(Math.random())
    return {
      along: (Math.random() - 0.5) * 9,
      side: Math.cos(a) * r * 3.2,
      up: Math.sin(a) * r * 1.6,
      wob: Math.random() * TAU,
      scale: 0.42 + Math.random() * 0.22,
    }
  })
  const dummy = new THREE.Object3D()
  const centre = new THREE.Vector3()
  const ahead = new THREE.Vector3()
  const side = new THREE.Vector3()
  const up = new THREE.Vector3(0, 1, 0)
  const pos = new THREE.Vector3()

  /** The school's path: a lazy loop round the reef that rises and dips. */
  const path = (t: number, out: THREE.Vector3) =>
    out.set(
      home.x + Math.cos(t) * home.r,
      home.y + Math.sin(t * 2) * 2.2,
      home.z + Math.sin(t) * home.r * 0.75,
    )

  function update(time: number) {
    material.uniforms.uTime.value = time
    for (let i = 0; i < count; i++) {
      const s = slots[i]
      // Fish further back in the school are a beat behind on the loop
      const t = time * 0.16 + s.along / home.r
      path(t, centre)
      path(t + 0.02, ahead).sub(centre).normalize()
      side.crossVectors(ahead, up).normalize()
      const wob = Math.sin(time * 1.3 + s.wob) * 0.35
      pos
        .copy(centre)
        .addScaledVector(side, s.side + wob)
        .addScaledVector(up, s.up + Math.cos(time * 1.1 + s.wob) * 0.2)
      dummy.position.copy(pos)
      dummy.lookAt(pos.x + ahead.x + side.x * wob * 0.15, pos.y + ahead.y, pos.z + ahead.z + side.z * wob * 0.15)
      dummy.scale.setScalar(s.scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }

  return { mesh, material, update }
}

export type UnderwaterOptions = {
  waterColor: THREE.Color
  sunDir: THREE.Vector3
  lowPower?: boolean
  /** Where the reef school circles, world space. */
  reefSchool?: { x: number; y: number; z: number; r: number }
}

export function createUnderwaterWorld(scene: THREE.Scene, opts: UnderwaterOptions) {
  const low = opts.lowPower ?? false

  const group = new THREE.Group()
  group.name = 'Underwater'
  group.visible = false
  scene.add(group)

  const backdrop = createDeepBackdrop()
  group.add(backdrop.mesh)

  const shafts = createLightShafts(opts.sunDir, low)
  group.add(shafts.mesh)

  const snow = createDrift({
    count: low ? 700 : 1600,
    range: 44,
    size: 1.6,
    rise: -0.16,
    sway: 0.7,
    color: '#dff5f7',
    opacity: 0.7,
    ring: 0,
    order: 4,
  })
  group.add(snow.points)

  const plume = createDrift({
    count: low ? 120 : 260,
    range: 34,
    size: 4.5,
    rise: 1.3,
    sway: 0.5,
    color: '#e6fbff',
    opacity: 0.6,
    ring: 1,
    order: 5,
    additive: true,
  })
  group.add(plume.points)

  const fish = createFishSchools(low ? 120 : 280, low ? 4 : 7, opts.waterColor)
  fish.material.uniforms.uSunDir.value.copy(opts.sunDir)
  group.add(fish.mesh)

  const jellies = createJellyfish(low ? 7 : 14, opts.waterColor, low)
  group.add(jellies.mesh)

  const reefSchool = opts.reefSchool ? createReefSchool(low ? 70 : 170, opts.reefSchool, opts.waterColor) : null
  if (reefSchool) {
    reefSchool.material.uniforms.uSunDir.value.copy(opts.sunDir)
    group.add(reefSchool.mesh)
  }

  let fade = 0

  function update(ctx: {
    dt: number
    time: number
    camera: THREE.PerspectiveCamera
    surfaceY: number
    submersion: number
    underwater: boolean
    pixelRatio: number
    underRock?: boolean
    biolum?: number
    /** 0..1 sun — shafts fade at night so the lantern and biolum are honest. */
    daylight?: number
    /** Mean sea level and overcast. A passing crest should not lift the entire light field. */
    tide?: number
    storm?: number
    /** 0..1 how hard the swimmer is working — drives how skittish the fish are. */
    effort?: number
    /** The water colour this frame — the backdrop and fog fade to it. */
    tint?: THREE.Color
  }) {
    // Ease the whole layer in so surfacing doesn't pop
    const target = ctx.underwater ? 1 : 0
    fade += (target - fade) * Math.min(1, ctx.dt * 6)
    group.visible = fade > 0.01
    if (!group.visible) return

    const day = ctx.daylight ?? 1
    backdrop.mesh.position.copy(ctx.camera.position)
    if (ctx.tint) backdrop.material.uniforms.uTint.value.copy(ctx.tint)
    waterLight(opts.sunDir, backdrop.material.uniforms.uSunDir.value)
    backdrop.material.uniforms.uDay.value = day
    if (reefSchool) {
      reefSchool.update(ctx.time)
      if (ctx.tint) reefSchool.material.uniforms.uWaterColor.value.copy(ctx.tint)
    }
    const shaftFade = ctx.underRock ? 0 : fade * day * (1 - 0.97 * (ctx.storm ?? 0))
      * THREE.MathUtils.smoothstep(ctx.submersion, 0.1, 0.92)
    shafts.update(ctx.time, ctx.camera, ctx.tide ?? ctx.surfaceY, shaftFade)
    snow.update(ctx.time, ctx.camera, ctx.pixelRatio, fade)
    plume.update(ctx.time, ctx.camera, ctx.pixelRatio, fade * 0.85)
    fish.mesh.visible = jellies.mesh.visible = !ctx.underRock
    if (!ctx.underRock) {
      fish.update(ctx.dt, ctx.time, ctx.camera, ctx.surfaceY, ctx.effort ?? 0)
      jellies.update(ctx.dt, ctx.time, ctx.camera, ctx.surfaceY, fade, ctx.biolum ?? 0)
    }
  }

  return { group, update, fish }
}
