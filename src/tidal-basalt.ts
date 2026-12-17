import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { rng } from './leaftex'
import { type ReefRock, noise3 } from './reefrock'

/**
 * Cooling joints in basalt cut the entire cliff into columns. Build a small,
 * wrapping cross-section once and sample it down a leaning axis. The channels
 * store joint depth, column value, a tiling erosion pattern and the face tilt.
 * Mipmaps keep the cuts legible at beach distance without aliasing in flight.
 */
function jointTile() {
  const size = 256, cells = 8
  const random = rng(3617)
  const seeds = Array.from({ length: cells * cells }, () => ({
    x: 0.12 + random() * 0.76, z: 0.12 + random() * 0.76,
    value: random(), tilt: random(),
  }))
  const grain = Float32Array.from({ length: size * size }, () => random() - 0.5)
  function variation(i: number, j: number, step: number) {
    const x = i - i % step, z = j - j % step
    const read = (a: number, b: number) => grain[a % size + (b % size) * size]
    const u = (i - x) / step, v = (j - z) / step
    return (read(x, z) * (1 - u) + read(x + step, z) * u) * (1 - v)
      + (read(x, z + step) * (1 - u) + read(x + step, z + step) * u) * v
  }
  const data = new Uint8Array(size * size * 4)
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (i + 0.5) * cells / size, z = (j + 0.5) * cells / size
      let first = Infinity, second = Infinity, cell = seeds[0]
      for (let b = Math.floor(z) - 1; b <= Math.floor(z) + 1; b++) {
        for (let a = Math.floor(x) - 1; a <= Math.floor(x) + 1; a++) {
          const test = seeds[(a + cells) % cells + ((b + cells) % cells) * cells]
          const d = (a + test.x - x) ** 2 + (b + test.z - z) ** 2
          if (d < first) { second = first; first = d; cell = test }
          else if (d < second) second = d
        }
      }
      const k = (i + j * size) * 4
      const edge = Math.sqrt(second) - Math.sqrt(first)
      data[k] = Math.round(255 * (1 - THREE.MathUtils.smoothstep(edge, 0.003, 0.087)))
      data[k + 1] = Math.round(cell.value * 255)
      const wear = 0.5 + 0.45 * variation(i, j, 32) + 0.30 * variation(i, j, 8)
        + 0.16 * variation(i, j, 4) + 0.09 * grain[i + j * size]
      data[k + 2] = Math.round(wear * 255)
      data[k + 3] = Math.round(cell.tilt * 255)
    }
  }
  const texture = new THREE.DataTexture(data, size, size)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = texture.needsUpdate = true
  return texture
}

export function fractureBasalt(material: THREE.MeshStandardMaterial) {
  const joints = jointTile()
  const reefShader = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    reefShader.call(material, shader, renderer)
    shader.uniforms.uCaveJoints = { value: joints }
    shader.fragmentShader = 'uniform sampler2D uCaveJoints;\n' + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        float exterior = rShoreAir;
        #ifdef USE_CAUSTIC_EXPOSURE
          exterior *= max(smoothstep(4.9, 6.4, vReefPos.y), smoothstep(0.0, 0.8, vCausticExposure));
        #endif
        vec3 stone = vReefPos;
        vec2 faceUV = vec2(0.55 * stone.x + 0.87 * stone.z, stone.y + 0.17 * stone.x - 0.08 * stone.z);
        float wear = texture2D(uCaveJoints, faceUV / 19.4).b - 0.5;
        float chip = (rTone - 1.0) * 0.55 + texture2D(uCaveJoints, faceUV.yx / 5.1).b - 0.5;
        vec2 columnUV = (stone.xz + stone.y * vec2(0.19, -0.27) + vec2(wear - chip * 0.43, chip * 0.61 + wear)) / 15.6;
        vec4 joint = texture2D(uCaveJoints, columnUV);
        // The ends of successive lava flows break across those columns.
        float bed = dot(stone, vec3(0.10, 1.0, 0.084)) + joint.g * 0.22 + chip * 0.36 + wear * 0.63;
        float part = abs(fract(bed * 0.57) - 0.5);
        float aa = min(0.24, fwidth(dot(stone, vec3(0.10, 1.0, 0.084))) * 0.35);
        float lip = 1.0 - smoothstep(0.01, 0.055 + aa, part);
        lip *= (1.0 - smoothstep(0.06, 0.24, aa)) * (1.0 - smoothstep(0.55, 0.92, vReefN.y));
        float jointCut = max(joint.r, lip * 0.75) * smoothstep(-0.19, 0.12, wear + chip * 0.55);
        float weathering = max(0.22, 0.63 + joint.g * 0.86 + chip * 0.61 + wear * 0.93) * (1.0 - 0.74 * jointCut);
        weathering *= mix(0.43, 1.0, smoothstep(-0.85, 0.14, stone.y));
        diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.83, 0.95, 1.0), vec3(1.14, 1.0, 0.81), joint.g) * weathering, exterior);
        rDetailH += (chip * 0.022 + wear * 0.093 - jointCut * (0.041 + aa * 0.19)) * exterior;
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        // Individual column faces catch the light differently. The chip relief
        // from the original reef shader remains over the broad fracture planes.
        vec3 planeN = normalize(cross(dFdx(-vViewPosition), dFdy(-vViewPosition)));
        vec2 tilt = joint.ga - 0.5;
        vec3 offset = mat3(viewMatrix) * vec3(tilt.x, 0.32 * (tilt.x - tilt.y), tilt.y);
        normal = normalize(mix(normal, planeN, 0.24 * exterior) + offset * exterior * 0.71);
      `)
  }
  material.customProgramCacheKey = () => 'tidal-basalt:jointed'
}

/**
 * Cap the dry ridges with low wedges of broken stone and clusters of salt grasses.
 * All roots sit on the same sampled surface as the player. The mouths of the
 * pools, the cave below and the path through the water stay entirely clear.
 */
export function dressOutcrop(rock: ReefRock, lowPower: boolean) {
  const random = rng(8307)
  const stone = { positions: [] as number[], colors: [] as number[] }
  const grass = { positions: [] as number[], colors: [] as number[] }
  const foot = new THREE.Color('#423d30'), green = new THREE.Color('#838d38')
  const straw = new THREE.Color('#e4bd74'), slate = new THREE.Color('#665950')
  const bright = new THREE.Color('#b3a487')
  const up = new THREE.Vector3(0, 1, 0)
  function vertex(buffer: typeof stone, p: THREE.Vector3, color: THREE.Color, tone = 1) {
    buffer.positions.push(p.x, p.y, p.z)
    buffer.colors.push(color.r * tone, color.g * tone, color.b * tone)
  }

  function flake(root: THREE.Vector3, n: THREE.Vector3) {
    const tangent = up.clone().cross(n).normalize()
    const slope = n.clone().cross(tangent)
    const radius = 0.34 + random() * 0.64, depth = 0.34 + random() * 0.46
    const tip = root.clone().addScaledVector(n, 0.11 + random() * 0.11)
    const lean = random() * 0.36 - 0.18
    const tone = slate.clone().lerp(bright, n.y * random() * 0.56)
    const points = []
    for (let i = 0; i < 5; i++) {
      const a = 1.257 * i + (random() - 0.5) * 0.61
      const r = radius * (0.5 + random() * 0.56)
      const u = Math.cos(a) * r, v = Math.sin(a) * r * depth
      const edge = tip.clone().addScaledVector(tangent, u).addScaledVector(slope, v)
        .addScaledVector(n, u * lean - 0.4 * v - random() * 0.26)
      const base = edge.clone().addScaledVector(n, -radius * 0.8 - 0.32)
      points.push({ edge, base })
    }
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length]
      vertex(stone, tip, tone); vertex(stone, a.edge, tone, 0.7); vertex(stone, b.edge, tone, 0.7)
      vertex(stone, a.edge, tone, 0.61); vertex(stone, a.base, tone, 0.22); vertex(stone, b.edge, tone, 0.61)
      vertex(stone, b.edge, tone, 0.61); vertex(stone, a.base, tone, 0.22); vertex(stone, b.base, tone, 0.22)
    }
  }

  function sedge(root: THREE.Vector3, height: number) {
    const tip = green.clone().lerp(straw, random() ** 2 * 0.86)
    for (let i = 0; i < (lowPower ? 7 : 12); i++) {
      const angle = random() * Math.PI * 2
      const dir = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle))
      const across = dir.clone().cross(up)
      const h = height * (0.67 + 0.44 * random())
      const reach = h * (0.28 + random() * 0.65)
      const base = root.clone().addScaledVector(dir, 0.12 * random()).addScaledVector(up, -0.09)
      const mid = base.clone().addScaledVector(dir, reach * 0.39).addScaledVector(up, h * 0.69)
      mid.x += h * 0.12
      const end = base.clone().addScaledVector(dir, reach).addScaledVector(up, h)
      end.x += h * 0.34
      end.z += h * 0.21
      const width = h * (0.07 + random() * 0.05)
      const left = mid.clone().addScaledVector(across, -width), right = mid.clone().addScaledVector(across, width)
      vertex(grass, base, foot); vertex(grass, left, tip, 0.48); vertex(grass, right, tip, 0.48)
      vertex(grass, left, tip, 0.52); vertex(grass, end, tip); vertex(grass, right, tip, 0.52)
    }
  }

  for (let i = 0; i < (lowPower ? 410 : 730); i++) {
    const x = -24 + random() * 38, z = -31 + random() * 62
    const surface = rock.surfaceDown(x, z)
    if (!surface || surface.y < 1.95 || surface.normal.y < 0.11) continue
    const root = new THREE.Vector3(x, surface.y, z)
    const patch = noise3(x * 0.22, 0, z * 0.22)
    if (surface.normal.y < 0.93 && patch > 0.51) flake(root, surface.normal)
    if (surface.y < 3.4 || surface.normal.y < 0.64 || patch < 0.63) continue
    const h = 0.38 + random() * 0.63
    for (let j = 0; j < 5; j++) {
      const px = x + (random() - 0.5) * 1.92, pz = z + (random() - 0.5) * 1.28
      const pt = rock.surfaceDown(px, pz)
      if (pt && pt.y > 3 && pt.normal.y > 0.52) sedge(new THREE.Vector3(px, pt.y, pz), h * (0.5 + random() * 0.65))
    }
  }

  function geometry(buffer: typeof stone) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(buffer.positions, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(buffer.colors, 3))
    geo.computeVertexNormals()
    return geo
  }
  // Same world-space stone shader and same draw as the cliff underneath.
  // Only the render surface gets the small chips. The sampled field is unchanged.
  const caps = geometry(stone)
  const count = caps.getAttribute('position').count
  caps.setAttribute('causticExposure', new THREE.BufferAttribute(new Float32Array(count).fill(1), 1))
  caps.setIndex(Array.from({ length: count }, (_, i) => i))
  const shell = mergeGeometries([rock.geometry, caps])
  const detail = new THREE.Mesh(geometry(grass), new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.91, side: THREE.DoubleSide,
  }))
  detail.name = 'Salt grass'
  return { shell, detail }
}
