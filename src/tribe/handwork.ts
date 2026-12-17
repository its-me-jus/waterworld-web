import * as THREE from 'three'
import { skyFill } from '../skyfill'

const TAU = 2 * Math.PI
const smooth = THREE.MathUtils.smoothstep

/**
 * Tala's catch. One vertex-coloured draw on the character's detail layer.
 * Rest positions and topology stay fixed. Only the active section gets
 * transformed or drawn, in real metres relative to her feet.
 */
export function createHandwork(root: THREE.Group, low: boolean) {
  const rest: number[] = [], colours: number[] = [], indices: number[] = []
  const ink = new THREE.Color()
  const sides = low ? 5 : 7
  type Section = [height: number, rx: number, rz: number, tint: number]
  type Part = { start: number; end: number }
  function profile(rows: Section[], count = sides, dx = 0, dz = 0): Part {
    const start = rest.length / 3
    for (let j = 0; j < rows.length; j++) {
      const [y, rx, rz, tint] = rows[j]
      for (let i = 0; i < count; i++) {
        const theta = TAU * i / count
        const v = rest.length / 3
        rest.push(dx + rx * Math.cos(theta), y, dz + rz * Math.sin(theta))
        ink.setHex(tint).multiplyScalar(.92 + .13 * Math.sin(theta * 3)).toArray(colours, v * 3)
        if (j) {
          const b = v + (i === count - 1 ? 1 - count : 1)
          indices.push(v - count, v, b - count, b - count, v, b)
        }
      }
    }
    return { start, end: rest.length / 3 }
  }

  // Cane with a wrapped grip, two joints and a red binding at the tip.
  const cane = 0xcf994d, band = 0x6c3525, cord = 0xe2bb75, red = 0xe84b27
  const length = 1.89
  const rod = profile([
    [-.24, 0, 0, band], [-.235, .016, .016, cord], [-.2, .016, .016, band],
    [-.18, .016, .016, red], [-.166, .018, .018, cord], [.105, .018, .018, band],
    [.113, .018, .018, red], [.134, .015, .015, cane],
    [.58, .014, .014, cane], [.59, .016, .016, band], [.61, .013, .013, cord],
    [1.08, .01, .01, cane], [1.10, .013, .013, band], [1.115, .01, .01, cord],
    [1.43, .009, .009, cane], [1.66, .008, .008, cane],
    [1.82, .006, .006, cane], [1.83, .008, .008, red], [length, .006, .006, red],
  ])
  const thread = 0xe3dcc3
  const line = profile(Array.from({ length: 9 }, (_, i) => [i / 8, .003, .003, thread]), 4)
  const float = profile([
    [-.07, .006, .006, band], [-.043, .026, .026, red], [-.009, .041, .041, red],
    [-.002, .042, .042, 0xfff3b4], [.015, .042, .042, 0xfff3b4],
    [.02, .041, .041, red], [.052, .021, .021, red], [.06, .008, .008, cord],
    [.105, .006, .006, cord], [.109, 0, 0, red],
  ])

  const spray = Array.from({ length: low ? 7 : 12 }, () => profile([
    [-.024, 0, 0, 0x68bebe], [0, .012, .012, 0xbaeeec], [.027, 0, 0, 0xf5ffff],
  ], 4))
  const ripple = profile([[0, .95, .95, 0x5dbdb7], [.005, 1, 1, 0xd2fafa]], low ? 14 : 22)
  const fishStart = indices.length
  const leader = profile([[0, .003, .003, thread], [1, .003, .003, thread]], 4)
  // Slender silver and turquoise reef fish, forked golden tail and dark bars.
  const fin = 0xffad28, scale = 0x39dfd5, stripe = 0x096a83
  const fish = profile([
    [-.256, .066, .006, fin], [-.23, .04, .006, fin], [-.218, .017, .009, 0xf1d36b],
    [-.19, .026, .019, scale], [-.17, .035, .022, stripe],
    [-.156, .045, .028, scale], [-.135, .058, .032, 0xbaf4df],
    [-.118, .065, .034, stripe], [-.105, .065, .034, scale],
    [-.08, .058, .033, 0xbff8de], [-.07, .054, .033, stripe],
    [-.045, .043, .03, scale], [-.016, .021, .017, 0xdbefb8], [0, .008, .01, fin],
  ], low ? 8 : 12)
  for (let j = fish.start; j < fish.end; j++) {
    const x = rest[j * 3], y = rest[j * 3 + 1]
    if (y < -.25) rest[j * 3 + 1] -= Math.abs(x) * .79
    if (y > -.21 && x < -.014) ink.setHex(0xfce7b5).toArray(colours, j * 3)
  }
  profile([[-.18, .004, .003, fin], [-.119, .028, .004, fin], [-.09, .004, .004, 0xffec88]], 4, .058)
  for (const s of [-1, 1]) {
    profile([[-.069, 0, 0, fin], [-.055, .012, .009, 0xffdd66], [-.042, 0, 0, fin]], 6, .012, .029 * s)
    profile([[-.063, 0, 0, 0x101e29], [-.054, .008, .006, 0x111e29], [-.047, 0, 0, 0xffffff]], 5, .012, .035 * s)
  }
  fish.end = rest.length / 3
  const shellStart = indices.length

  // Fan-shaped scallop. The hinge is by the heel of the palm, the fluted
  // edge toward the fingertips. Alternating ridges catch the light as she turns it.
  const ribs = low ? 16 : 22
  const shell = profile([
    [.058, .002, .01, 0x882f21], [.04, .013, .034, 0xdc5443],
    [-.009, .023, .069, 0xee7053], [-.04, .013, .071, 0xffb175],
    [-.059, .006, .049, 0xffe1ab], [-.066, 0, 0, 0xfff5cb],
  ], ribs)
  for (let j = shell.start; j < shell.end; j++) {
    const k = j * 3
    rest[k] *= (j % 2 ? .78 : 1.2)
    if (j % 2) {
      rest[k + 1] += .004
      colours[k] *= .65
      colours[k + 1] *= .52
      colours[k + 2] *= .6
    }
  }

  const geometry = new THREE.BufferGeometry()
  const position = new THREE.Float32BufferAttribute(rest, 3).setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('position', position)
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3))
  geometry.setIndex(indices)
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.25, -1.3), 2.9)
  const material = skyFill(new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, side: THREE.DoubleSide, roughness: .67,
    emissive: 0xaaaaaa,
  }))
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      'totalEmissiveRadiance *= diffuseColor.rgb;')
  }
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Tala’s catch'
  mesh.visible = false
  root.add(mesh)

  const point = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)
  const tip = new THREE.Vector3(), bob = new THREE.Vector3(), hook = new THREE.Vector3()
  const delta = new THREE.Vector3(), anchor = new THREE.Vector3()
  const q = new THREE.Quaternion(), rot = new THREE.Euler()
  function pose(part: Part, at: THREE.Vector3, rotation: THREE.Quaternion, size = 1, flex = 0) {
    for (let j = part.start; j < part.end; j++) {
      point.fromArray(rest, j * 3)
      point.z -= flex * point.y * point.y
      point.multiplyScalar(size).applyQuaternion(rotation).add(at)
      position.setXYZ(j, point.x, point.y, point.z)
    }
  }

  function update(kind: 'fish' | 'gather', p: number, t: number, water: number,
    palm: THREE.Vector3, free: THREE.Vector3, wristRotation: THREE.Quaternion) {
    mesh.visible = true
    position.needsUpdate = true
    if (kind === 'gather') {
      const size = smooth(p, .355, .45) * (1 - smooth(p, .925, .995))
      mesh.visible = size > .001
      geometry.setDrawRange(shellStart, indices.length - shellStart)
      if (mesh.visible) {
        delta.set(-.019, -.028, 0).applyQuaternion(wristRotation).add(palm)
        q.setFromEuler(rot.set(.08, .47 * Math.sin(p * TAU * 2.4), -.4)).premultiply(wristRotation)
        pose(shell, delta, q, 1.22 * size)
      }
      return
    }

    // The pole bends as the rod loads, springs back on release, then bows
    // again under the fish. The line begins at the actual deflected tip.
    const cast = smooth(p, .085, .21)
    const pull = smooth(p, .65, .825)
    const bite = Math.exp(-(((p - .63) / .036) ** 2))
    const lift = 1 - smooth(p, .09, .184) + smooth(p, .646, .773)
    const pitch = .255 + .96 * lift + .31 * Math.sin(TAU * Math.min(.5, p * 5))
      + .022 * Math.sin(4.6 * t) - .12 * bite
    const flex = .021 + .057 * bite + .042 * Math.sin(pull * Math.PI)
    q.setFromEuler(rot.set(pitch - Math.PI * .5, -.035 + .21 * pull, 0, 'YXZ'))
    pose(rod, palm, q, 1, flex)
    tip.set(0, length, -flex * length * length).applyQuaternion(q).add(palm)

    anchor.set(.25, water, -2.8)
    bob.copy(anchor)
    bob.y += .022 * Math.sin(12 * t) - bite * .079
    bob.z += Math.sin(t * 4.3) * .044
    if (cast < 1) {
      bob.lerp(free, 1 - cast)
      bob.y += Math.sin(Math.PI * cast) * .85
    } else if (pull > 0) {
      bob.lerp(free, pull)
      bob.x += Math.sin(pull * Math.PI) * (.22 + .07 * Math.sin(t * 19))
      bob.y += .24 * Math.sin(pull * Math.PI)
    }
    const caught = p >= .647 && p < .993
    geometry.setDrawRange(0, caught ? shellStart : fishStart)
    if (caught) {
      // Lead the line to the free hand and draw the fish down toward the net.
      hook.copy(bob)
      hook.y -= .142
      // A short leader under the float comes loose as the catch is bagged.
      delta.subVectors(hook, bob).multiplyScalar(1 - smooth(p, .896, .91))
      const len = delta.length()
      q.setFromUnitVectors(up, delta.normalize())
      for (let j = leader.start; j < leader.end; j++) {
        point.fromArray(rest, j * 3)
        point.y *= len
        point.applyQuaternion(q).add(bob)
        position.setXYZ(j, point.x, point.y, point.z)
      }
      hook.lerp(delta.set(.175, .815, -.06), smooth(p, .896, .988))
      q.setFromEuler(rot.set(.22 * Math.cos(28 * t), .8 * Math.sin(15 * t), .35 * Math.sin(26 * t)))
      pose(fish, hook, q, 1 - smooth(p, .955, .993), 1.25 * Math.sin(t * 34))
    }
    q.setFromEuler(rot.set(.12 * Math.sin(t * 7), 0, .09 * Math.sin(t * 10)))
    pose(float, bob, q)
    delta.subVectors(bob, tip)
    const d = delta.length()
    q.setFromUnitVectors(up, delta.normalize())
    const sag = .095 * (1 - bite) + .28 * Math.sin(Math.PI * cast)
    for (let j = line.start; j < line.end; j++) {
      point.fromArray(rest, j * 3)
      const s = point.y
      point.y *= d
      point.applyQuaternion(q).add(tip)
      point.y -= 4 * sag * s * (1 - s)
      position.setXYZ(j, point.x, point.y, point.z)
    }

    // Ballistic drops from the cast and the stronger second splash on a bite.
    const strike = p >= .65
    const age = (p - (strike ? .65 : .21)) * 9
    const power = strike ? 1 : .62
    q.identity()
    for (let j = 0; j < spray.length; j++) {
      const a = j * 2.4, v = power * (1.52 + 1.19 * Math.sin(j * 5.1) ** 2)
      const y = age * (v - age * 4.91)
      const spread = y > 0 ? age * (.47 + .32 * Math.sin(j * 4.6)) : 0
      delta.set(anchor.x + Math.cos(a) * spread, water + Math.max(0, y), anchor.z + Math.sin(a) * spread)
      pose(spray[j], delta, q, y > 0 ? power * smooth(y, 0, .04) : 0)
    }
    anchor.y += .017
    pose(ripple, anchor, q, age > 0 && age < .64 ? .05 + .84 * age : 0)
  }
  return { update, hide() { mesh.visible = false } }
}
