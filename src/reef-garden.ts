import * as THREE from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { DETAIL_LAYER } from './quality'
import { noise3, reefRockMaterial } from './reefrock'
import { sculptCoral } from './coral-sculpt'
import { sculptFan } from './reef-fans'
import { createReefPlumes } from './reef-plumes'

const TAU = 2 * Math.PI
const { sin, cos } = Math
const { smoothstep } = THREE.MathUtils
type Bed = (x: number, z: number) => number
type Spot = { x: number; y: number; z: number }
type Colony = 'rose' | 'antler' | 'table' | 'saucer' | 'lime' | 'lavender' | 'fan' | 'sponge'
type Form = Colony | 'limestone' | 'rubble' | 'fronds'

export const reefEntry = { x: 733, z: -510, yaw: 1.18, pitch: -0.105 }
const lagoonEntry = { x: 804, z: -437, yaw: -0.63 }
function point(start: typeof lagoonEntry, along: number, across: number) {
  const s = sin(start.yaw), c = cos(start.yaw)
  return { x: start.x - along * s + across * c, z: start.z - along * c - across * s }
}

/** Old reef limestone, darker violet in its hollows and olive along the sunny ridges. */
function limestone(detail: number) {
  const shell = new THREE.IcosahedronGeometry(1, detail)
  shell.deleteAttribute('uv')
  shell.deleteAttribute('normal')
  const geo = mergeVertices(shell)
  const pos = geo.attributes.position
  const tint = new THREE.Color(), crust = new THREE.Color('#969358'), base = new THREE.Color('#403345')
  const rose = new THREE.Color('#a05659')
  const colors: number[] = []
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    const grain = noise3(7 * x, 7 * y + 16, 7 * z)
    const fold = noise3(2 * x + 3, 2 * y, 2 * z)
    const r = 0.8 + 0.26 * fold + 0.13 * grain
    const lip = 1 + (0.16 * sin(y * 16 + 2.2 * fold) + 0.18 * grain - 0.11) * (1 - y * y)
    pos.setXYZ(i, r * x * lip, r * y, r * z * lip)
    tint.copy(base).lerp(crust, smoothstep(fold + 0.35 * y, 0.28, 0.94))
      .lerp(rose, smoothstep(grain, 0.53, 0.8))
      .multiplyScalar((0.56 + 0.75 * grain) * (0.45 + 0.55 * smoothstep(y, -0.16, 0.68)))
    colors.push(tint.r, tint.g, tint.b)
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  return geo
}

/** The short, ribbon-like tufts growing between rocks. Never placed on the foreshore. */
function ribbons() {
  const points: number[] = [], colors: number[] = [], faces: number[] = []
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4, h = 0.24 + 0.18 * sin(7 * a) ** 2
    const radius = 0.03 + i * 0.014
    const start = points.length / 3
    for (let j = 0; j <= 4; j++) {
      const t = j / 4, r = radius + t * t * 0.13
      const w = (1 - t * t) * 0.018
      for (const side of [-1, 1]) {
        points.push(r * cos(a) + side * w * sin(a), h * t, r * sin(a) - side * w * cos(a))
        colors.push(0.02 + 0.24 * t * t, 0.085 + 0.43 * t, 0.047 + 0.09 * t)
      }
      const n = start + j * 2
      if (j) faces.push(n - 2, n, n + 1, n - 2, n + 1, n - 1)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.setIndex(faces)
  geo.computeVertexNormals()
  return geo
}

function shape(form: Form, low: boolean) {
  switch (form) {
    case 'limestone': return limestone(low ? 3 : 6)
    case 'rubble': return limestone(low ? 0 : 1)
    case 'fronds': return ribbons()
    case 'fan': case 'sponge': return sculptFan(form, 17, low)
    case 'rose': case 'antler': return sculptCoral('staghorn', form === 'rose' ? 37 : 44, low)
    case 'lime': case 'lavender': return sculptCoral('brain', form === 'lime' ? 19 : 62, low)
    case 'table': case 'saucer': return sculptCoral('plate', form === 'table' ? 15 : 72, low)
  }
}

type Head = { x: number; z: number; y: number; radius: number; rise: number }
type Placement = { matrix: THREE.Matrix4; tint: THREE.Color }

/** Fluorescent polyps sit on actual ridges. One additive pass after sunset. */
function polypLights(points: number[], clock: { value: number }, glow: { value: number }) {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  const material = new THREE.ShaderMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    uniforms: { clock, glow, uPixelRatio: { value: 1 } },
    vertexShader: `
      uniform float clock, glow, uPixelRatio;
      varying vec3 pigment;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.);
        float d = length(eye.xyz);
        float wave = sin(clock * 1.3 + dot(position, vec3(2.1, 3.7, .77)));
        float hue = smoothstep(-.8, .6, sin(position.x * 3.8 - position.z * 2.4));
        pigment = mix(vec3(.32,.12,1.), vec3(.015,1.,.77), hue)
          * (1.8 + .8 * wave) * glow * (1. - smoothstep(6., 19., d));
        gl_Position = projectionMatrix * eye;
        gl_PointSize = clamp(87. * uPixelRatio / max(.1, d), 2., 56.);
      }`,
    fragmentShader: `
      varying vec3 pigment;
      void main() {
        vec2 p = gl_PointCoord * 2. - 1.;
        float r = dot(p,p);
        float core = 2.9 * exp(-56. * r);
        gl_FragColor = vec4(pigment * (core + .27 * exp(-5. * r)), 1.);
      }`,
  })
  const polyps = new THREE.Points(geometry, material)
  polyps.name = 'Fluorescent polyps'
  polyps.userData.noCast = true
  return polyps
}

/** A little occlusion where the limestone sits in sand. Follow actual terrain triangles. */
function shadowAprons(heads: Head[], bed: Bed) {
  const pos: number[] = [], colors: number[] = [], index: number[] = []
  for (const h of heads) {
    const base = pos.length / 3
    for (let ring = 0; ring < 4; ring++) {
      const r = h.radius * [0.36, 0.98, 1.29, 1.76][ring]
      for (let i = 0; i < 20; i++) {
        const x = h.x + r * cos(i * TAU / 20), z = h.z + r * sin(i * TAU / 20)
        pos.push(x, bed(x, z) + 0.014, z)
        colors.push(0.013, 0.034, 0.047, [0.92, 0.82, 0.48, 0][ring])
        const a = base + ring * 20 + i, b = base + ring * 20 + (i + 1) % 20
        if (ring) index.push(a - 20, b, a, a - 20, b - 20, b)
      }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
  g.setIndex(index)
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, depthWrite: false, transparent: true }))
}

export function createReefGardens(scene: THREE.Scene, bed: Bed, low: boolean) {
  const group = new THREE.Group()
  group.name = 'Coral gardens'
  scene.add(group)
  const clock = { value: 0 }, glow = { value: 0 }
  const shapes = new Map<Form, THREE.BufferGeometry>()
  const materials = new Map<string, THREE.MeshStandardMaterial>()
  const colonies: Head[] = []

  // The same current moves the entire bank. Only tips flex, never the rock or hard corals.
  function surface(form: Form) {
    const key = form === 'limestone' || form === 'rubble' ? 'rock'
      : form === 'fan' || form === 'fronds' ? form : 'coral'
    const cached = materials.get(key)
    if (cached) return cached
    if (key === 'rock') {
      const rock = reefRockMaterial({ vertexColors: true, roughness: 0.94, emissive: 0x110e1a })
      const oldShader = rock.onBeforeCompile
      rock.customProgramCacheKey = () => 'garden-limestone'
      rock.onBeforeCompile = (shader, renderer) => {
        oldShader.call(rock, shader, renderer)
        shader.uniforms.uReefLight = glow
        shader.fragmentShader = 'uniform float uReefLight;\n' + shader.fragmentShader.replace(
          '#include <emissivemap_fragment>', `
            #include <emissivemap_fragment>
            // Cool bounce from the colony on the rock beneath it.
            float reflected = dot(diffuseColor.rgb, vec3(.60,.77,.31));
            totalEmissiveRadiance += uReefLight * reflected * vec3(.028,.125,.21);
          `)
      }
      materials.set(key, rock)
      return rock
    }
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.75,
      side: key === 'fronds' ? THREE.DoubleSide : THREE.FrontSide,
    })
    mat.customProgramCacheKey = () => 'reef-bed-' + key
    mat.onBeforeCompile = shader => {
      shader.uniforms.uReefClock = clock
      shader.uniforms.uReefLight = glow
      if (key === 'fronds' || key === 'fan') {
        shader.vertexShader = 'uniform float uReefClock;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
          #include <begin_vertex>
          float phase = uReefClock * 1.12 + dot(instanceMatrix[3].xz, vec2(.65,.39)) + position.x;
          transformed.z += position.y * position.y * ${key === 'fan' ? '0.065' : '0.62'} *
            (sin(phase) + .36 * sin(phase * 1.9 + position.y * 2.));
        `)
      }
      if (key !== 'fronds') {
        shader.fragmentShader = 'uniform float uReefLight;\n' + shader.fragmentShader.replace(
          '#include <emissivemap_fragment>', `
            #include <emissivemap_fragment>
            float tips = smoothstep(.08, .8, max(max(diffuseColor.r, diffuseColor.b), diffuseColor.g));
            totalEmissiveRadiance += diffuseColor.rgb * (.27 + uReefLight * tips * vec3(.40,1.,1.68));
          `)
      }
    }
    materials.set(key, mat)
    return mat
  }

  const hero: Colony[] = ['fan', 'rose', 'table', 'antler', 'lavender', 'saucer', 'lime', 'sponge']
  function bank(start: typeof lagoonEntry, layout: [number, number, number, number, Colony][], seed: number) {
    const patch = new THREE.Group()
    patch.name = 'Reef bank'
    group.add(patch)
    const perches: Spot[] = []
    const heads: Head[] = []
    const items = new Map<Form, Placement[]>()
    const rand = () => ((seed = seed * 16807 % 2147483647) - 1) / 2147483646
    const dummy = new THREE.Object3D()
    function place(form: Form, x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, lean = 0, include = true) {
      const tint = new THREE.Color(0.85 + 0.24 * rand(), 0.85 + 0.22 * rand(), 0.86 + 0.24 * rand())
      if (!include) return
      dummy.position.set(x, y, z)
      dummy.scale.set(w, h, d)
      dummy.rotation.set(lean * 0.4, yaw, lean, 'YXZ')
      dummy.updateMatrix()
      if (!items.has(form)) items.set(form, [])
      items.get(form)!.push({ matrix: dummy.matrix.clone(), tint })
    }
    for (const [at, side, radius, rise, crown] of layout) {
      const { x, z } = point(start, at, side)
      const y = bed(x, z)
      if (!Number.isFinite(y) || y > -2.88) continue
      heads.push({ x, z, y, radius, rise })
      place('limestone', x, y - 0.12, z, radius, rise + 0.12, radius, rand() * TAU)
      const plant = (kind: Colony, px: number, py: number, pz: number, size: number, include = true) => {
        const fan = kind === 'fan'
        const yaw = fan ? start.yaw + (rand() - 0.5) * 1.2 : rand() * TAU
        const sy = size * (0.83 + rand() * 0.23)
        const top = fan ? 1.25 : kind === 'sponge' ? 0.6 : 0.99
        const h = Math.min(sy, (-1.35 - py) / top)
        if (h < 0.19) return
        place(kind, px, py, pz, size, h, size, yaw, rand() * 0.32 - 0.16, include)
        if (!include) return
        colonies.push({ x: px, y: py, z: pz, radius: size * (kind === 'sponge' ? 0.34 : 0.62), rise: h * top })
      }
      plant(crown, x, y + rise * 0.8, z, Math.min(1.42, radius * (crown === 'fan' ? 0.96 : 0.85)))
      // Put the worms on the channel side, in easy reach of a passing swimmer.
      const offset = (side > 0 ? Math.PI : 0) - start.yaw - TAU * 5 / 7 + (rand() - 0.5) * 0.5
      // Secondary colonies grow on their own stone ledges rather than floating above the sand.
      for (let j = 0; j < 7; j++) {
        const a = offset + TAU * j / 7
        const reach = radius * (0.69 + 0.24 * rand())
        const px = x + cos(a) * reach, pz = z + sin(a) * reach
        const py = bed(px, pz)
        const rock = radius * (0.34 + 0.21 * rand())
        const height = rise * (0.36 + 0.44 * rand())
        place('limestone', px, py - 0.09, pz, rock, height + 0.09, rock, rand() * TAU)
        // Keep the same main silhouettes on both budgets.
        if (j === 5) {
          perches.push({ x: px, y: py + height * 0.94, z: pz })
        } else {
          let kind = j === 0 ? 'sponge' : hero[Math.floor(rand() * hero.length)]
          if (at < 4 && side < 0 && kind === 'lavender') kind = 'saucer'
          plant(kind, px, py + height * 0.74, pz, rock * (1.02 + 0.43 * rand()), j % 2 === 0 || !low)
        }
      }
      for (let j = 0; j < 23; j++) {
        const a = rand() * TAU, r = radius * (0.93 + rand() ** 2 * 0.96)
        const px = x + r * cos(a), pz = z + r * sin(a)
        const py = bed(px, pz)
        const size = 0.055 + rand() ** 2 * 0.28
        if (j % 4 === 0) {
          place('fronds', px, py - 0.04, pz, 0.88, 0.68 + rand() * 0.66, 0.9, a)
        } else place('rubble', px, py, pz, size, size * 0.67, size * 0.9, a)
      }
    }
    const lights: number[] = []
    const p = new THREE.Vector3()
    for (const [form, instances] of items) {
      if (!shapes.has(form)) shapes.set(form, shape(form, low))
      const mesh = new THREE.InstancedMesh(shapes.get(form)!, surface(form), instances.length)
      mesh.name = 'Garden ' + form
      mesh.userData.noCast = true
      instances.forEach(({ matrix, tint }, i) => {
        mesh.setMatrixAt(i, matrix)
        mesh.setColorAt(i, tint)
        if (form === 'fronds' || form === 'fan' || form === 'limestone' || form === 'rubble') return
        const pos = mesh.geometry.attributes.position
        const normal = mesh.geometry.attributes.normal
        for (let k = 0; k < (low ? 32 : 44); k++) {
          const v = Math.floor(rand() * pos.count)
          if (pos.getY(v) < 0.22 || normal.getY(v) < -0.2) continue
          p.fromBufferAttribute(normal, v).multiplyScalar(0.01)
          p.set(p.x + pos.getX(v), p.y + pos.getY(v), p.z + pos.getZ(v)).applyMatrix4(matrix)
          lights.push(p.x, p.y, p.z)
        }
      })
      patch.add(mesh)
    }
    const polyps = polypLights(lights, clock, glow)
    patch.add(shadowAprons(heads, bed), polyps)
    const worms = createReefPlumes(patch, perches, low)
    patch.traverse(o => o.layers.set(DETAIL_LAYER))
    return { patch, polyps, worms, centre: point(start, 10, 0) }
  }

  // Metres along the channel, offset from its centre, radius, height and dominant species.
  const banks = [
    bank(reefEntry, [
      [2.7, -2.48, 1.27, 0.95, 'rose'], [3.75, 2.8, 1.48, 0.99, 'fan'],
      [5.9, -3.63, 1.7, 1.33, 'fan'], [7.32, 2.52, 1.19, 0.89, 'table'],
      [9.1, -2.22, 1.36, 0.98, 'antler'], [10.3, 4.3, 1.87, 1.44, 'rose'],
      [13.6, -3.5, 1.96, 1.47, 'table'], [14.8, 2.18, 1.22, 1.02, 'lavender'],
      [17.7, -2.68, 1.4, 1.17, 'saucer'], [19.95, 2.83, 1.81, 1.1, 'fan'],
      [23.8, 0, 1.78, 1.25, 'rose'], [6, -9.7, 1.34, 1.07, 'lime'],
      [-4.3, 2.8, 1.66, 1.12, 'table'], [-5.5, -2.85, 1.66, 0.9, 'antler'],
    ], 2931),
    bank(lagoonEntry, [
      [3.4, -2.2, 1.43, 0.96, 'table'], [4.8, 2.9, 1.26, 1.15, 'rose'],
      [8, -3.35, 1.5, 1.32, 'fan'], [11, 1.44, 1.28, 0.8, 'lime'],
      [15, -1.08, 1.41, 1.04, 'antler'],
    ], 5551),
  ]
  const schools = [point(reefEntry, 5.9, 0), point(reefEntry, 16.2, 0), point(lagoonEntry, 5, 0)]
    .map(p => ({ ...p, y: bed(p.x, p.z) }))

  /** Conservative height over a colony. A glancing swimmer rides over it instead of seeing inside. */
  function top(x: number, z: number) {
    let peak = -Infinity
    for (const c of colonies) {
      const dx = x - c.x, dz = z - c.z, r = c.radius + 0.3
      if (Math.abs(dx) > r || Math.abs(dz) > r) continue
      const d = (dx * dx + dz * dz) / (r * r)
      if (d < 1) peak = Math.max(peak, c.y + c.rise * (1 - smoothstep(d, 0.36, 1)))
    }
    return peak
  }
  function resolve(p: Spot) {
    if (p.y > -0.55 || p.x < 696 || p.x > 830 || p.z < -538 || p.z > -408) return
    p.y = Math.max(p.y, top(p.x, p.z) + 0.25)
  }
  function update(dt: number, time: number, camera: THREE.Camera, biolum: number, underwater: boolean, pixelRatio: number) {
    clock.value = time
    glow.value = biolum
    for (const { patch, centre, worms, polyps } of banks) {
      const distance = Math.hypot(centre.x - camera.position.x, centre.z - camera.position.z)
      patch.visible = distance < 72 && camera.position.y < 12
      polyps.visible = underwater && biolum > 0.01 && distance < 36
      polyps.material.uniforms.uPixelRatio.value = pixelRatio
      if (patch.visible) worms.update(dt, time, camera, biolum)
    }
  }
  function proximity(x: number, z: number) {
    let nearest = Infinity
    for (const { centre } of banks) nearest = Math.min(nearest, Math.hypot(x - centre.x, z - centre.z))
    return 1 - smoothstep(nearest, 20, 56)
  }
  return { group, update, resolve, top, schools, proximity }
}
