import * as THREE from 'three'
import type { StoryState } from '../ai/contract'
import type { FinaleScene, Stage } from './finale'
import {
  BOW_SEAT, DRAFT, FLOOR, HALF, PADDLE_LENGTH, SEAT_TOP, STERN_SEAT,
  createBoat, createFloating, createWake,
} from './finale-boat'

/**
 * 'smart_escape': the passage, at first light.
 *
 *   beach   low on the sand: Oru puts a shoulder to the stern and the sea takes the weight
 *   leave   from your seat, looking back: the last shove, the wave, the beach going away
 *   pass    from your seat, looking on: Tala paddling, the coaster sliding by, the gap in the reef
 *   sea     outside: the sail up, then up and back until the whole island is in the picture
 */
const { smoothstep: smooth, lerp, clamp } = THREE.MathUtils
const SHOTS = { beach: 0, leave: 6.6, pass: 11.8, sea: 21.4 } as const
type ShotName = keyof typeof SHOTS
const NAMES = Object.keys(SHOTS) as ShotName[]
const LENGTH = 31

/** The hour each shot opens on, and how much of an hour goes by in it. */
const HOURS: Record<ShotName, [number, number]> = { beach: [6.14, 0.05], leave: [6.36, 0.03], pass: [6.24, 0.07], sea: [6.28, 0.1] }

/** The line she is launched down: just south of where the sea put you, clear of the palms. */
const LAUNCH = { x: 772, z: -517, heading: Math.atan2(0.09, -1) }
/** Where she waits until then: in plain sight of the landing, between it and the leaning palms. */
const MOORING = { x: 767, z: -531, heading: Math.atan2(0.27, -1) }
/** Out through the pass, from the lagoon to the open sea. */
const WAY = [[742, -520.5], [727, -519], [714, -513.5], [705, -504], [698.5, -491], [693, -474], [688, -452]]
/** Where the last shot finds her, and the way she is going: south, with the island behind. */
const SEA = { x: 1129, z: -160, heading: Math.atan2(0.97, -0.25) }

type Spot = { x: number; z: number; heading: number }

/** When each stroke of the pass starts. The gaps are where Tala looks at the compass. */
const STROKES = [-0.5, 1.2, 4.35, 6.05, 9.2]
const GLANCES = [[2.75, 4.25], [7.55, 9.9]] as const
const LOOK_BACK = [[GLANCES[1][0] + 0.8, GLANCES[1][1] + 1]] as const
const STROKE = 1.65
/** And when each starts in the other shots. */
const BEACH_STROKES = [4.5, 6.2]
const LEAVE_STROKES = [0.2, 1.9, 3.6]
const SEA_STROKES = [0.3, 2, 3.7]

// One stroke, on her left: where the top hand is, which way the shaft hangs, how her back goes with it
type Key = { at: number; top: [number, number, number]; tip: [number, number, number]; lean: number; turn: number }
const KEYS: Key[] = [
  { at: 0, top: [0.34, 1.2, -0.08], tip: [0.86, 0.3, -0.62], lean: -0.26, turn: -0.3 },
  { at: 0.12, top: [0.4, 1.12, -0.12], tip: [0.92, -0.2, -0.52], lean: -0.42, turn: -0.36 },
  { at: 0.5, top: [0.24, 0.98, -0.12], tip: [0.02, -0.16, -0.56], lean: -0.1, turn: 0.26 },
  { at: 0.64, top: [0.24, 1.1, -0.06], tip: [-0.08, 0.34, -0.78], lean: -0.06, turn: 0.2 },
  { at: 1, top: [0.34, 1.2, -0.08], tip: [0.86, 0.3, -0.62], lean: -0.26, turn: -0.3 },
]

export function createCanoeScene(stage: Stage): FinaleScene {
  const { deps, set, actors, sound, sea } = stage
  const { kael, tala, oru } = actors
  const boat = createBoat(deps.lowPower)
  const wake = createWake(sea, deps.lowPower)
  set.add(boat.group, boat.paddle, wake.mesh)
  const floating = createFloating(sea, deps.groundAt)

  // The bag and the compass are the ones you carried here
  const loan = (name: string, x: number, y: number, z: number, turn: number) => {
    const from = stage.borrow(name)
    if (!from) return null
    const mesh = new THREE.Mesh(from.geometry, from.material)
    mesh.name = `Finale ${name}`
    mesh.layers.mask = from.layers.mask
    mesh.position.set(x, y, z)
    mesh.rotation.y = turn
    mesh.visible = false
    boat.group.add(mesh)
    return mesh
  }
  const bag = loan('Cash duffel body', 0.27, FLOOR + 0.01, 0, 0.12)
  const compass = loan('Brass compass', 0.62, 0.735, 0.88, -2.0)

  const way = new THREE.CatmullRomCurve3(WAY.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal')
  way.arcLengthDivisions = 120
  const wayLong = way.getLength()

  // —— scratch ——
  const spot: Spot = { x: 0, z: 0, heading: 0 }
  const from = new THREE.Vector3()
  const to = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const top = new THREE.Vector3()
  const tip = new THREE.Vector3()
  const along = new THREE.Vector3()
  const hang = new THREE.Vector3(0, -1, 0)
  const elbowOut = new THREE.Vector3()
  const seat = new THREE.Matrix4()
  const local = new THREE.Matrix4()
  const faceBow = new THREE.Matrix4().makeRotationY(-Math.PI / 2)
  const motion = { speed: 0, slope: 0, wading: 0, work: undefined as 'greet' | undefined, workPhase: 0 }
  const kaelMotion = { speed: 0, slope: 0 }

  let current: ShotName | null = null
  let carried = false
  let waiting = false
  let playing = false
  /** How far down the launch line her middle rests, bow in the wash. */
  let rest = 0
  let phaseWas = 0
  let shoved = 0

  /** Where the water meets the sand, metres down a line. */
  function waterline(line: Spot) {
    const cx = Math.cos(line.heading)
    const cz = Math.sin(line.heading)
    const tide = deps.climate.state.tide
    for (let d = 0; d < 26; d += 0.25) if (deps.groundAt(line.x + cx * d, line.z + cz * d) < tide) return d
    return 12
  }
  const down = (line: Spot, d: number, out: Spot) => {
    out.x = line.x + Math.cos(line.heading) * d
    out.z = line.z + Math.sin(line.heading) * d
    out.heading = line.heading
  }
  const onLaunch = (d: number, out: Spot) => down(LAUNCH, d, out)
  const onWay = (d: number, out: Spot) => {
    // Beyond either end she carries straight on
    const u = clamp(d / wayLong, 0, 1)
    way.getPointAt(u, a)
    way.getTangentAt(u, b)
    const over = d - u * wayLong
    out.x = a.x + b.x * over
    out.z = a.z + b.z * over
    out.heading = Math.atan2(b.z, b.x)
  }
  const onSea = (d: number, out: Spot) => down(SEA, d, out)
  /** A pull on the hull that comes and goes with each stroke: metres gained since the start of the shot. */
  const surge = (u: number) => {
    let gained = 0
    for (const start of STROKES) gained += 0.42 * smooth(u, start + 0.15, start + 1.2)
    return gained
  }
  // How far along its own line she is, u seconds into each shot
  const run = {
    beach: (u: number) => rest + 0.42 * smooth(u, 0.75, 1.5) + 1.0 * smooth(u, 2.0, 3.1) + 0.55 * Math.pow(Math.max(0, u - 3.0), 1.65),
    leave: (u: number) => rest + 6.6 + 1.05 * u + 0.75 * smooth(u, 0.7, 1.7) + 0.16 * u * u,
    pass: (u: number) => 11 + 2.25 * u + surge(u) - surge(0),
    // Behind the card she keeps on, slower and slower but never quite still
    sea: (u: number) => 2.9 * Math.min(u, 14) + 1.3 * Math.max(0, u - 14),
  }
  const line = { beach: onLaunch, leave: onLaunch, pass: onWay, sea: onSea }
  /** Where she was that many metres ago, for the wake. */
  let travelled = 0
  const track = (back: number, out: Spot) => line[current ?? 'beach'](travelled - back, out)

  const inBoat = (x: number, y: number, z: number, out: THREE.Vector3) => out.set(x, y, z).applyMatrix4(boat.group.matrixWorld)

  /** Tala at the bow: `phase` through a stroke, `glance` 0..1 at the compass, `back` 0..1 at you, `stowed` 0..1 the paddle across her knees. */
  function paddler(dt: number, t: number, phase: number, glance: number, back: number, stowed = 0) {
    seat.multiplyMatrices(boat.group.matrixWorld, local.makeTranslation(BOW_SEAT, 0, 0).multiply(faceBow))
    tala.ride(seat)
    tala.move(dt, t)
    tala.sit(SEAT_TOP, FLOOR, 0.52)
    let k = 0
    while (k < KEYS.length - 2 && phase > KEYS[k + 1].at) k++
    const p = KEYS[k]
    const n = KEYS[k + 1]
    const w = smooth(phase, p.at, n.at)
    tala.lean(lerp(p.lean, n.lean, w) + 0.12 * glance, lerp(p.turn, n.turn, w) - 0.34 * glance - 0.3 * back)
    tala.face(0.1 - 0.42 * glance + 0.12 * back, -lerp(p.turn, n.turn, w) * 0.8 - 0.82 * glance - 1.05 * back)
    top.set(lerp(p.top[0], n.top[0], w), lerp(p.top[1], n.top[1], w), lerp(p.top[2], n.top[2], w))
    tip.set(lerp(p.tip[0], n.tip[0], w), lerp(p.tip[1], n.tip[1], w), lerp(p.tip[2], n.tip[2], w))
    top.lerp(a.set(0.34, 0.94, 0.3), stowed)
    tip.lerp(a.set(0.5, 0.93, -1.1), stowed)
    inBoat(BOW_SEAT + top.x, top.y, top.z, top)
    inBoat(BOW_SEAT + tip.x, tip.y, tip.z, tip)
    along.subVectors(top, tip).normalize()
    boat.paddle.position.copy(top)
    boat.paddle.quaternion.setFromUnitVectors(hang, tip.copy(along).negate())
    // The right hand caps the grip, the left holds the shaft down by the rail
    a.copy(top).addScaledVector(along, -0.03)
    tala.reach(1, a, along, elbowOut.set(0.8, -0.5, 0.3))
    a.copy(top).addScaledVector(along, -PADDLE_LENGTH * 0.47)
    tala.reach(-1, a, along, elbowOut.set(-0.7, -0.6, 0.35))
  }

  /** Oru at the stern. `push` 0..1 how much weight is in it, `wave` 0..1 through the goodbye. */
  function pusher(dt: number, t: number, d: number, speed: number, push: number, wave: number) {
    onLaunch(d, spot)
    // On the near side of the stern, the hull at his free hand
    spot.x += Math.sin(spot.heading) * 0.4
    spot.z -= Math.cos(spot.heading) * 0.4
    const ground = deps.groundAt(spot.x, spot.z)
    const depth = sea(spot.x, spot.z, t) - ground
    const ahead = deps.groundAt(spot.x + Math.cos(spot.heading) * 0.6, spot.z + Math.sin(spot.heading) * 0.6)
    oru.stand(spot.x, ground, spot.z, Math.atan2(-Math.cos(spot.heading), -Math.sin(spot.heading)))
    motion.speed = speed
    motion.slope = (ahead - ground) / 0.6
    motion.wading = clamp(depth / 0.9, 0, 1) * (1 - push)
    motion.work = wave > 0 && wave < 1 ? 'greet' : undefined
    motion.workPhase = wave
    oru.move(dt, t, motion)
    if (push > 0.01) {
      oru.lean(-0.62 * push, 0.16 * push)
      oru.face(0.5 * push, -0.1 * push)
      // His free hand on the rail by the stern post, the staff planted wide on the other side
      inBoat(-HALF + 0.12, 0.76, -0.05, a)
      along.set(0, 0, 1).transformDirection(boat.group.matrixWorld)
      oru.reach(1, a, along, elbowOut.set(0.7, -0.7, 0.1), smooth(push, 0.15, 0.65), 0.7)
      a.set(-0.36, 0.98, -0.3).applyMatrix4(oru.root.matrixWorld)
      along.set(-0.08, 1, -0.16).normalize().transformDirection(oru.root.matrixWorld)
      oru.reach(-1, a, along, elbowOut.set(-0.8, -0.5, 0.3), smooth(push, 0, 0.6))
    }
  }

  function guard(dt: number, t: number, x: number, z: number) {
    const ground = deps.groundAt(x, z)
    kael.stand(x, ground, z, Math.atan2(-(boat.group.position.x - x), -(boat.group.position.z - z)))
    kael.move(dt, t, kaelMotion)
  }

  function open(name: ShotName) {
    current = name
    floating.snap()
    shoved = 0
    const seen = name === 'beach' || name === 'leave'
    oru.show(seen)
    kael.show(seen)
    tala.show(true)
    boat.hull.visible = boat.lid.visible = boat.paddle.visible = wake.mesh.visible = true
    boat.furled.visible = name !== 'sea'
    boat.sail.visible = name === 'sea'
    boat.passenger.visible = name === 'beach' || name === 'sea'
    if (bag) bag.visible = carried
    if (compass) compass.visible = true
    for (const actor of [oru, kael, tala]) {
      actor.rig.setPose('idle')
      actor.rig.lookAt(null)
      actor.rig.snapPose()
    }
    stage.cut()
  }

  const stroking = (u: number, starts: readonly number[]) => {
    let phase = 1
    for (const start of starts) if (u >= start) phase = Math.min(1, (u - start) / STROKE)
    return phase
  }
  const swing = (u: number, spans: readonly (readonly [number, number])[], ease = 0.42) => {
    let w = 0
    for (const [start, end] of spans) w = Math.max(w, smooth(u, start, start + ease) * (1 - smooth(u, end - ease, end)))
    return w
  }

  function hide() {
    for (const mesh of [boat.hull, boat.lid, boat.paddle, boat.furled, boat.sail, boat.passenger, wake.mesh, bag, compass]) if (mesh) mesh.visible = false
  }
  /** At the edge of the cove, bow to the sea, her paddle laid across her. */
  function lieUp() {
    hide()
    rest = waterline(MOORING) + 0.7
    boat.hull.visible = boat.lid.visible = boat.paddle.visible = boat.furled.visible = waiting
    floating.snap()
  }

  function strokes(phase: number, loud: number) {
    if (phaseWas < 0.12 && phase >= 0.12) sound.stroke(loud)
    if (phaseWas < 0.56 && phase >= 0.56 && phase < 0.9) sound.drip(loud)
    phaseWas = phase
  }

  // —— the shots: what everyone does, then where it is seen from ——
  const shotAt: Record<ShotName, (u: number, dt: number, t: number, d: number, speed: number) => void> = {
    beach(u, dt, t, d, speed) {
      // Two heaves to break her out of the sand, then she runs
      const heave = Math.max(smooth(u, 0.35, 0.9) * (1 - smooth(u, 1.45, 1.9)), smooth(u, 1.8, 2.3))
      pusher(dt, t, d - HALF - 0.42, speed, 0.72 + 0.28 * heave, 0)
      if (shoved === 0 && u > 0.75) shoved = 1
      if (shoved === 1 && u > 3.4) {
        shoved = 2
        sound.splash(1)
      }
      const phase = stroking(u, BEACH_STROKES)
      strokes(phase, 0.7)
      paddler(dt, t, phase, 0, smooth(u, 1.1, 1.7) * (1 - smooth(u, 2.9, 3.6)), 1 - smooth(u, 3.7, 4.5))
      guard(dt, t, 775.5, -524)

      const low = deps.climate.state.tide
      const k = smooth(u, 0.4, 6.4)
      from.set(lerp(770.4, 769.4, k), low + lerp(0.62, 0.95, k), lerp(-510.6, -510.9, k))
      to.set(lerp(766.8, 763.4, k), low + lerp(1.62, 1.3, k), -517.4)
      if (stage.tall > 0) {
        // Upright there is height and no width: from behind Oru, down the length of her
        a.copy(oru.root.position)
        a.x += lerp(3, 3.5, k)
        a.z += lerp(1.25, 1.1, k)
        a.y = Math.max(deps.groundAt(a.x, a.z) + 0.62, a.y + 0.95)
        b.copy(oru.root.position)
        b.x -= 1.6
        b.y += lerp(1.02, 1.2, k)
        b.z -= 0.35
        from.lerp(a, stage.tall)
        to.lerp(b, stage.tall)
      }
      stage.look(from, to, lerp(lerp(49, 44, k), 62, stage.tall))
    },

    leave(u, dt, t) {
      const gone = Math.min(u, 1.7)
      pusher(dt, t, run.leave(gone) - HALF - 0.42, u < 1.7 ? 0.9 : 0, 1 - smooth(u, 1.5, 2.1), (u - 2.1) / 2.9)
      oru.rig.lookAt(from)
      const phase = stroking(u, LEAVE_STROKES)
      strokes(phase, 0.8)
      paddler(dt, t, phase, 0, 0)
      guard(dt, t, 765.6, -521.2)

      seated(-0.12, 0.028)
      a.set(Math.cos(LAUNCH.heading), 0, Math.sin(LAUNCH.heading))
      to.copy(from).addScaledVector(a, -10)
      to.y = from.y + lerp(-0.35, 0.9, smooth(u, 0.6, 4.2))
      to.z += lerp(0.5, -1.1, smooth(u, 1.2, 4.6)) * (1 - 0.6 * stage.tall)
      stage.look(from, to, lerp(54, 66, stage.tall), sway(0.35, t))
    },

    pass(u, dt, t) {
      const phase = stroking(u, STROKES)
      strokes(phase, 1)
      if (u > 8.8) stage.line('')
      else if (u > 5.4) stage.line('In your ear Vince explains the new plan. Past the reef, he turns into surf.')
      else if (u > 4.9) stage.line('')
      else if (u > 2.4) stage.line(carried ? 'Compass good. Money heavy. You, sit.' : 'Compass good. Boat good. You, sit.', 'Tala')
      paddler(dt, t, phase, swing(u, GLANCES), swing(u, LOOK_BACK))

      seated(-0.1, 0)
      // Head up at the coaster, round to it as she goes by, then on through the gap
      const wide = lerp(0.36, 0.62, smooth(u, 1, 5.5)) - 0.34 * smooth(u, 6.4, 10)
      // Upright, one thing at a time: her, the compass, the wreck, her again
      const narrow = 0.12 + 0.24 * smooth(u, 1.8, 3) + 0.56 * smooth(u, 3.7, 5.2) - 0.78 * smooth(u, 6.3, 8.2)
      const yaw = spot.heading + lerp(wide, narrow, stage.tall)
      to.set(from.x + Math.cos(yaw) * 10, from.y - lerp(1.5, 0.9, stage.tall) + 0.4 * smooth(u, 5, 9), from.z + Math.sin(yaw) * 10)
      stage.look(from, to, lerp(58, 70, stage.tall), sway(0.35, t))
    },

    sea(u, dt, t) {
      stage.line('')
      const phase = stroking(u % 7, SEA_STROKES)
      paddler(dt, t, phase, 0, 0)
      if (u < 4) strokes(phase, 0.8)

      // Straight back up the sun's own path, then a drift for as long as the card is up
      const k = smooth(u, 0, 9.4) + 0.012 * Math.log1p(Math.max(0, u - 9.4))
      const e = k * k * (3 - 2 * Math.min(1, k))
      const near = stage.calm ? 30 : 8.6
      const far = near * Math.pow(lerp(66, 80, stage.tall) / near, e)
      const p = boat.group.position
      from.set(p.x + 0.545 * far, deps.climate.state.tide + lerp(1.6, lerp(16.5, 11.5, stage.tall), Math.pow(e, 1.6)), p.z + 0.839 * far)
      // From her sail to the whole island
      a.set(p.x, 1.75, p.z)
      const turn = lerp(-0.29, -0.38, stage.tall)
      b.set(from.x + Math.sin(turn) * 100, from.y + lerp(6, lerp(-13, -47, smooth(u, 9.2, 13)), stage.tall), from.z - Math.cos(turn) * 100)
      along.subVectors(a, from).normalize()
      tip.subVectors(b, from).normalize()
      along.lerp(tip, smooth(e, 0.05, 0.95)).normalize()
      to.copy(from).addScaledVector(along, 50)
      stage.look(from, to, lerp(lerp(48, 54, e), lerp(60, 70, e), stage.tall))
    },
  }

  /** Your eyes, aboard. They go where she goes, but a head keeps itself level. */
  function seated(x: number, up: number) {
    inBoat(STERN_SEAT + x, SEAT_TOP + 0.76 + up, 0.02, from)
    // With less motion asked for, the boat rides the sea and the eye does not
    if (stage.calm) from.y = deps.climate.state.tide - DRAFT + SEAT_TOP + 0.76 + up
  }
  const sway = (much: number, t: number) => (stage.calm ? 0 : -floating.rest.roll * much + 0.004 * Math.sin(t * 0.7))

  return {
    length: LENGTH,

    ready(on) {
      if (on === waiting) return
      waiting = on
      if (!playing) lieUp()
    },
    wait(dt, t) {
      if (!waiting) return
      down(MOORING, rest, spot)
      floating.update(dt, t, spot.x, spot.z, spot.heading, boat.group)
      inBoat(0.62, 0.68, -0.34, boat.paddle.position)
      along.set(-0.86, -0.06, 0.5).normalize().transformDirection(boat.group.matrixWorld)
      boat.paddle.quaternion.setFromUnitVectors(hang, along)
    },

    play(story: StoryState) {
      carried = story.bagState === 'carried'
      playing = true
      current = null
      hide()
      stage.hour(HOURS.beach[0])
      rest = waterline(LAUNCH) - 0.7
    },

    update(s, dt, t) {
      let name: ShotName = 'beach'
      for (const shot of NAMES) if (s >= SHOTS[shot]) name = shot
      const u = s - SHOTS[name]
      const [open0, pace] = HOURS[name]
      stage.hour(open0 + pace * Math.min(1, u / 9))
      if (name !== current) open(name)

      const d = run[name](u)
      const speed = (run[name](u + 0.05) - run[name](Math.max(0, u - 0.05))) / (u < 0.05 ? 0.05 + u : 0.1)
      line[name](d, spot)
      floating.update(dt, t, spot.x, spot.z, spot.heading, boat.group)
      travelled = d
      wake.update(t, boat.group, track, clamp(name === 'beach' ? d - rest - 3 : name === 'leave' ? d - rest - 2 : 90, 0.5, name === 'sea' ? 90 : 16), speed * floating.afloat)
      wake.uniforms.uFar.value = name === 'sea' ? smooth(u, 1.5, 6) : 0
      wake.uniforms.uPower.value = floating.afloat

      shotAt[name](u, dt, t, d, speed)

      // —— what it sounds like ——
      const grinding = name === 'beach' ? (1 - floating.afloat) * clamp(speed / 1.1, 0, 1) : 0
      sound.bed('sand', grinding * 0.5)
      sound.bed('water', (name === 'sea' ? 0.11 * (1 - 0.6 * smooth(u, 2, 8)) : 0.13) * floating.afloat * clamp(speed / 2, 0.15, 1.2))
      sound.bed('radio', name === 'pass' ? 0.05 * (1 - smooth(u, 2.6, 8.6)) : 0)
      sound.bed('chord', name === 'sea' ? 0.25 * smooth(u, 0, 4) : 0)
    },

    end() {
      playing = false
      current = null
      lieUp()
    },
  }

}
