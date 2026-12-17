import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { DETAIL_LAYER } from '../quality'

/** A little inter-island twin. All dimensions in metres, nose down local -Z.
 * The fixed parts share one draw. The three moving parts are the props and
 * a ribbon of exhaust, all retired when the aircraft leaves the shot. */
function buildTwin() {
  const parts: THREE.BufferGeometry[] = []
  const cream = 0xffedc9, yellow = 0xff9a19, navy = 0x203746, glass = 0x102632
  const paint = (g: THREE.BufferGeometry, color: number) => {
    const geo = g.index ? g.toNonIndexed() : g
    geo.deleteAttribute('uv')
    const n = geo.attributes.position.count
    const a = new Float32Array(n * 3)
    const c = new THREE.Color(color)
    for (let i = 0; i < n; ++i) c.toArray(a, 3 * i)
    geo.setAttribute('color', new THREE.BufferAttribute(a, 3))
    parts.push(geo)
  }
  const ellipsoid = (x: number, y: number, z: number, w: number, h: number, l: number, color: number) =>
    paint(new THREE.SphereGeometry(1, 12, 8).scale(w, h, l).translate(x, y, z), color)
  const box = (x: number, y: number, z: number, w: number, h: number, l: number, color: number, tilt = 0) =>
    paint(new THREE.BoxGeometry(w, h, l).rotateX(tilt).translate(x, y, z), color)
  const brace = (a: THREE.Vector3, b: THREE.Vector3, r: number, color: number) => {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())
    const mid = a.clone().lerp(b, 0.5)
    paint(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 6)
      .applyQuaternion(q).translate(mid.x, mid.y, mid.z), color)
  }

  // Cabin transitions to a tapered tail cone, with a raised flight deck.
  ellipsoid(0, 0, -1.34, 1.02, 1.08, 5.35, cream)
  ellipsoid(0, -0.47, -1.64, 0.98, 0.76, 4.8, navy)
  ellipsoid(0, 0.49, -4.03, 0.89, 0.67, 1.44, glass)
  ellipsoid(0, 0.92, -3.86, 0.76, 0.32, 1.12, cream)
  const boom = new THREE.CylinderGeometry(0.19, 1.03, 8.25, 12)
  paint(boom.rotateX(1.48).translate(0, 0.36, 2.85), cream)
  for (const s of [-1, 1]) {
    for (let j = 0; j < 6; ++j) {
      const z = -3.65 + j * .91
      const r = Math.sqrt(1 - ((z + 1.34) / 5.35) ** 2)
      ellipsoid(s * .93 * r, .31, z, .12, .29, .345, glass)
    }
    ellipsoid(s * .974, -.14, -1.4, .063, .112, 2.84, yellow)
    // A tapered section, dihedral at the tips and coloured outer panels.
    const section = (a: number, b: number, color: number) => {
      const g = new THREE.BoxGeometry(b - a, .29, 2.62, 2, 1, 4)
      const p = g.attributes.position
      for (let i = 0; i < p.count; ++i) {
        const x = (a + b) / 2 + p.getX(i)
        const v = x / 9.6
        const t = p.getZ(i) / 1.31
        p.setXYZ(i, x * s, 1.04 + .48 * v + p.getY(i) * (1 - .42 * v) * (1 - .7 * t * t) - .11 * t * t,
          -1.54 + .58 * v + p.getZ(i) * (1 - .42 * v))
      }
      if (s < 0) {
        const ix = g.index!.array
        for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 2]] = [ix[i + 2], ix[i]]
      }
      g.computeVertexNormals()
      paint(g, color)
    }
    section(0, 7.25, cream)
    section(7.25, 7.62, navy)
    section(7.62, 9.6, yellow)
    ellipsoid(s * 9.57, 1.46, -.94, .21, .075, .80, yellow)
    box(1.88 * s, .94, 5.84, 3.8, .16, 1.44, cream)
    box(3.73 * s, .94, 5.84, .42, .18, 1.46, yellow)
    // Nacelle, spinner, wing brace, floats and their diagonal spreaders.
    ellipsoid(s * 3.2, .88, -1.9, .65, .63, 2.08, yellow)
    ellipsoid(s * 3.2, .87, -3.42, .64, .62, .76, navy)
    ellipsoid(s * 3.2, .87, -4.15, .26, .26, .48, cream)
    brace(new THREE.Vector3(.74 * s, -.74, -1.44), new THREE.Vector3(5.8 * s, 1.27, -1.35), .064, navy)
    ellipsoid(s * 1.95, -2.28, -1.01, .49, .46, 5.12, cream)
    ellipsoid(s * 1.95, -2.44, -1.01, .5, .37, 4.94, navy)
    for (const z of [-3.1, 1.45]) {
      brace(new THREE.Vector3(0.5 * s, -.73, z), new THREE.Vector3(1.95 * s, -2.23, z - .24), .085, navy)
      brace(new THREE.Vector3(2.8 * s, .96, z - .88), new THREE.Vector3(1.95 * s, -2.23, z - .24), .061, navy)
    }
    brace(new THREE.Vector3(-1.95, -2.2, 2 * s), new THREE.Vector3(1.95, -2.2, 2 * s), .082, navy)
  }
  box(0, 2.04, 5.92, .21, 3.44, 1.7, yellow, .40)
  box(0, 2.9, 6.29, .23, .4, 1.73, navy, .4)
  box(0, 3.46, 6.51, .23, .18, 1.73, cream, .4)

  const body = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: .47, metalness: .14,
  }))
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x172129 })
  const blade = new THREE.SphereGeometry(1, 6, 5).scale(.116, 1.7, .065)
  const props = [-1, 1].map(side => {
    const prop = new THREE.Mesh(blade, bladeMat)
    prop.position.set(side * 3.2, .87, -4.18)
    body.add(prop)
    return prop
  })
  return { body, props }
}

/** Fly independently of the player's steering. The right engine leaves a
 * turbulent trail in the air along the flight path, drifting after emission. */
export function createFlyby(scene: THREE.Scene, start: { x: number; z: number; yaw: number; altitude: number }) {
  const root = new THREE.Group()
  root.name = 'Departing floatplane'
  root.userData.noShadow = true
  root.rotation.y = start.yaw
  root.position.set(start.x, start.altitude, start.z)
  const { body, props } = buildTwin()
  root.add(body)
  // A narrow screen sees less of the ocean on either side. Set a closer
  // flight path once at launch, still independent of the pilot's heading.
  const wide = THREE.MathUtils.smoothstep(window.innerWidth / window.innerHeight, 1.1, 1.87)
  const lateral = 30 + 16 * wide
  // Bank into an accelerating turn to starboard, descending into the cloud layer.
  const station = (t: number, v: THREE.Vector3) => v.set(
    lateral - (5 + 5 * wide) * t + (1.36 + .86 * wide) * t * t, -2.6 - 8.8 * t - .36 * t * t,
    -46 - 42 * t + .071 * t * t * t,
  )
  const tangent = new THREE.Vector3()
  const plume = new THREE.PlaneGeometry(2, 2)
  const geo = new THREE.InstancedBufferGeometry()
  geo.setIndex(plume.index)
  geo.setAttribute('position', plume.getAttribute('position'))
  const count = 110
  const data = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4)
  data.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('aSmoke', data)
  geo.instanceCount = count
  const mat = new THREE.ShaderMaterial({
    vertexShader: `
      attribute vec4 aSmoke;
      varying vec2 vCoord;
      varying float opacity;
      void main() {
        vec4 mv = modelViewMatrix * vec4(aSmoke.xyz, 1.);
        float age = aSmoke.w;
        vCoord = position.xy;
        float size = .74 + 2.6 * pow(age, .82);
        mv.xy += vCoord * size;
        opacity = (1. - smoothstep(.14, 3.7, age)) * (.36 - .16 * smoothstep(.1, 1.2, age));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec2 vCoord;
      varying float opacity;
      void main() {
        float alpha = opacity * pow(max(0., 1. - dot(vCoord, vCoord)), 2.);
        gl_FragColor = vec4(.047, .046, .044, alpha);
      }`,
    transparent: true, depthWrite: false,
  })
  const smoke = new THREE.Mesh(geo, mat)
  smoke.frustumCulled = false
  smoke.renderOrder = 7
  root.add(smoke)
  root.traverse(o => o.layers.set(DETAIL_LAYER))
  scene.add(root)
  let elapsed = 0
  const point = new THREE.Vector3()
  let retired = false
  return (dt: number, flying: boolean) => {
    if (retired) return
    elapsed += dt
    if (!flying || elapsed > 19) {
      retired = true
      root.removeFromParent()
      body.geometry.dispose()
      body.material.dispose()
      props[0].geometry.dispose()
      props[0].material.dispose()
      geo.dispose()
      plume.dispose()
      mat.dispose()
      return
    }
    const t = elapsed
    station(t, body.position)
    station(t + .01, tangent).sub(body.position)
    const turn = Math.atan2(tangent.x, -tangent.z)
    const bank = -.41 - .19 * Math.sin(t * .87) - .22 * THREE.MathUtils.smoothstep(t, 4, 9)
    body.rotation.set(Math.atan2(tangent.y, Math.hypot(tangent.x, tangent.z)), -turn, bank, 'YXZ')
    props[0].rotation.z += dt * (t < 5.2 ? 97 : 9 + 88 * Math.exp(-(t - 5.2) * 1.6))
    props[1].rotation.z += dt * (2.7 + 1.2 * Math.sin(t * 3.1))
    for (let i = 0; i < count; i++) {
      const birth = (Math.floor(t * 30 - i) - ((Math.floor(t * 30 - i) % count + count) % count) + i) / 30
      const age = Math.max(0, t - birth)
      station(birth, point)
      const wiggle = .17 + age * .78
      data.setXYZW(i,
        point.x + 3.22 + age * .72 + wiggle * (Math.sin(birth * 6) + .4 * Math.cos(birth * 31)),
        point.y - .5 + age * age * .25 + wiggle * Math.sin(4.7 * birth + .3 * Math.sin(birth * 23)),
        point.z - 1.7 + age * .5, age)
    }
    data.needsUpdate = true
  }
}
