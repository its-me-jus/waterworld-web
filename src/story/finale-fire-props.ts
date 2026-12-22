import * as THREE from 'three'
import { DETAIL_LAYER } from '../quality'
import { Batch, hex, paintVerts, place, pole, stripBasic } from './prop-geo'

/** The small things in the fire scene: a fish, and the money itself, on its way up and on its way down. */

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

const BACK = hex('#4f7f86')
const SIDE = hex('#e9e2cf')
const BELLY = hex('#ffb87a')
const FIN = hex('#c9603a')
const EYE = hex('#fff6df')
const PUPIL = hex('#120d0b')
const MOUTH = hex('#5a2a22')

/**
 * A reef fish, whole, with the look of one that did not see this coming. Its
 * frame: head toward -x, back up, the spear through it along z. Painted as lit
 * from underneath, which is where the light will be.
 */
function buildFish(rich: boolean) {
  const b = new Batch()
  const L = 0.27
  const body = stripBasic(new THREE.SphereGeometry(1, rich ? 18 : 12, rich ? 12 : 8))
  place(body, 0, 0, 0, undefined, L, 0.115, 0.05)
  const pos = body.attributes.position
  for (let i = 0; i < pos.count; i++) {
    // Deep in the shoulder, drawn in to nothing at the tail
    const k = pos.getX(i) / L
    const slim = k > 0 ? 1 - 0.74 * k * k : 1 - 0.18 * k * k
    pos.setXYZ(i, pos.getX(i), pos.getY(i) * slim, pos.getZ(i) * slim)
  }
  body.computeVertexNormals()
  b.add(paintVerts(body, (p, n, c) => {
    c.copy(SIDE).lerp(BACK, THREE.MathUtils.smoothstep(p.y, 0.012, 0.06))
    // Three soft bars down the flank
    if (p.x > -0.1 && p.y > -0.04) c.lerp(BACK, 0.42 * Math.max(0, Math.sin(p.x * 46 + 0.6)) ** 2)
    c.lerp(BELLY, 0.7 * THREE.MathUtils.smoothstep(-n.y, 0.1, 0.9))
    c.multiplyScalar(0.5 + 0.75 * THREE.MathUtils.smoothstep(-n.y, -0.75, 0.8))
    c.r *= 1.2
    c.g *= 0.94
    c.b *= 0.66
  }))
  const flat = (points: [number, number][], z = 0) => {
    for (let i = 1; i + 1 < points.length; i++) {
      const [a, c, d] = [points[0], points[i], points[i + 1]].map(([x, y]) => v(x, y, z))
      b.tri(a, c, d, FIN)
      b.tri(d, c, a, FIN)
    }
  }
  flat([[L * 0.86, 0], [L * 1.5, 0.125], [L * 1.32, 0.0], [L * 1.5, -0.125]])
  flat([[-0.11, 0.085], [-0.02, 0.17], [0.13, 0.12], [0.17, 0.045]])
  flat([[0.0, -0.09], [0.06, -0.15], [0.12, -0.06]])
  for (const s of [-1, 1]) {
    b.add(place(stripBasic(new THREE.SphereGeometry(1, rich ? 12 : 8, 6)), -0.178, 0.026, s * 0.031, undefined, 0.03, 0.03, 0.014), EYE)
    b.add(place(stripBasic(new THREE.SphereGeometry(1, 8, 5)), -0.18, 0.028, s * 0.042, undefined, 0.015, 0.015, 0.009), PUPIL)
    flat([[-0.09, -0.012], [-0.012, -0.05], [-0.02, 0.018]], s * 0.05)
    // The corner of the mouth, turned down
    b.add(pole(v(-0.262, -0.012, s * 0.012), v(-0.205, -0.036, s * 0.034), 0.006, 0.004, 4, MOUTH, true))
  }
  return b.build(false)
}

export function createFish(lowPower: boolean) {
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })
  const mesh = new THREE.Mesh(buildFish(!lowPower), material)
  mesh.name = 'Finale fish'
  mesh.visible = false
  mesh.matrixAutoUpdate = false
  mesh.layers.set(DETAIL_LAYER)
  mesh.userData.noShadow = mesh.userData.noCast = true
  return { mesh, material }
}

/** Canvas on a fire: it goes black from the bottom, and what is inside shows through the cracks. */
export function charring(material: THREE.MeshStandardMaterial, amount: { value: number }) {
  material.onBeforeCompile = shader => {
    shader.uniforms.uChar = amount
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vChar;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvChar = position;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uChar;
        varying vec3 vChar;
        float ch(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
        float cn(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(ch(i), ch(i + vec3(1, 0, 0)), f.x), mix(ch(i + vec3(0, 1, 0)), ch(i + vec3(1, 1, 0)), f.x), f.y),
            mix(mix(ch(i + vec3(0, 0, 1)), ch(i + vec3(1, 0, 1)), f.x), mix(ch(i + vec3(0, 1, 1)), ch(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float scorch = cn(vChar * 11.0 + 20.0) * 0.6 + cn(vChar * 26.0 + 50.0) * 0.4;
        float black = clamp(uChar * 1.9 - scorch, 0.0, 1.0);
        diffuseColor.rgb *= 1.0 - 0.93 * black;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float crack = (1.0 - smoothstep(0.0, 0.045, abs(cn(vChar * 14.0 + 7.0) - 0.5))) * smoothstep(0.42, 0.66, cn(vChar * 8.0 + 31.0));
        float under = 1.0 - smoothstep(-0.06, 0.16, vChar.y);
        totalEmissiveRadiance += (vec3(1.0, 0.25, 0.03) * crack * 2.6 + vec3(1.0, 0.16, 0.02) * under * 0.55) * black * uChar;`)
  }
  material.customProgramCacheKey = () => 'finale-charring'
}

/** One bill, as it is this frame. */
export type Bill = {
  x: number; y: number; z: number
  yaw: number; tiltX: number; tiltZ: number
  scale: number
  /** 0 whole .. 1 ash, how far it bends, how hard its edge glows, how much light falls on it. */
  burn: number; bend: number; glow: number; light: number
}

/**
 * The money in the air. The same printed hundreds the bag throws about, on a
 * material of their own: these are lit by one enormous fire and nothing else.
 */
export function createBills(from: THREE.Mesh, lowPower: boolean) {
  const count = lowPower ? 60 : 120
  const geometry = (from.geometry as THREE.BufferGeometry).clone()
  geometry.deleteAttribute('aState')
  const width = new THREE.Box3().setFromBufferAttribute(geometry.attributes.position as THREE.BufferAttribute).max.x
  const state = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('aBill', state)
  const uniforms = {
    uMap: { value: (from.material as THREE.MeshStandardMaterial).map },
    uWarm: { value: new THREE.Color(1.5, 0.72, 0.3) },
    uCool: { value: new THREE.Color(0.05, 0.065, 0.1) },
  }
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 aBill;
      varying vec2 vUv;
      varying vec4 vBill;
      void main() {
        vUv = uv;
        vBill = aBill;
        vec3 p = position;
        float across = p.x / ${width.toFixed(4)};
        p.y += aBill.y * across * across * ${(width * 0.62).toFixed(4)};
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uWarm, uCool;
      varying vec2 vUv;
      varying vec4 vBill;
      float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
      void main() {
        vec2 at = gl_FrontFacing ? vUv : vec2(1.0 - vUv.x, vUv.y);
        vec3 paper = texture2D(uMap, at).rgb;
        float burn = vBill.x;
        // Fire eats in from the edges, unevenly: a bright line, char behind it, then nothing
        float rim = max(abs(vUv.x - 0.5), abs(vUv.y - 0.5)) * 2.0 + (n(vUv * vec2(9.0, 5.0) + burn * 0.7) - 0.5) * 0.5;
        float line = 1.16 - burn * 1.2;
        float lit = step(0.001, burn);
        if (lit > 0.5 && rim > line + 0.1) discard;
        paper = mix(paper, vec3(0.03, 0.024, 0.02), lit * smoothstep(line - 0.42, line - 0.04, rim));
        float edge = lit * (1.0 - smoothstep(0.0, 0.2, abs(rim - line - 0.05)));
        vec3 col = paper * (uCool + uWarm * vBill.w) + mix(vec3(1.0, 0.13, 0.015), vec3(1.0, 0.42, 0.09), edge) * edge * vBill.z * 2.6;
        gl_FragColor = vec4(col, 1.0);
      }`,
  })
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  mesh.name = 'Finale bills'
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.layers.set(DETAIL_LAYER)
  mesh.userData.noShadow = mesh.userData.noCast = true

  const bill: Bill = { x: 0, y: 0, z: 0, yaw: 0, tiltX: 0, tiltZ: 0, scale: 1, burn: 0, bend: 0, glow: 0, light: 0 }
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler(0, 0, 0, 'YXZ')
  const p = new THREE.Vector3()
  const size = new THREE.Vector3()
  return {
    mesh,
    uniforms,
    count,
    /** Ask where each of them is now. Returning false puts one away. */
    update(where: (i: number, bill: Bill) => boolean) {
      for (let i = 0; i < count; i++) {
        const seen = where(i, bill)
        m.compose(p.set(bill.x, bill.y, bill.z), q.setFromEuler(e.set(bill.tiltX, bill.yaw, bill.tiltZ, 'YXZ')), size.setScalar(seen ? bill.scale : 0))
        mesh.setMatrixAt(i, m)
        state.setXYZW(i, bill.burn, bill.bend, bill.glow, bill.light)
      }
      mesh.instanceMatrix.needsUpdate = true
      state.needsUpdate = true
    },
  }
}
