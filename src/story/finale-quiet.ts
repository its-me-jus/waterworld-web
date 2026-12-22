import * as THREE from 'three'
import type { FinaleScene, Stage } from './finale'
import { createCurfew, createLamp, createMoon } from './finale-quiet-night'
import { createFigure, createPaint, type Figure } from './finale-quiet-folk'
import { createQuietSound } from './finale-quiet-sound'
import { BAG_SPOT, CRANK, SEAT, TILLER, createBobbing, createSwan, createSwanWake } from './finale-quiet-swan'
import type { Side } from './finale-pose'

/**
 * 'stealth_heist': the quiet withdrawal, by moonlight.
 *
 *   wreck   the coaster on the reef, dead for years. A lamp comes on in her wheelhouse
 *   wait    you, to the waist off the landing, the bag on your shoulder. Nothing
 *   cross   a swan goes across the moon
 *   truth   it is a swan pedalo, and that is Vince
 *   load    the bag goes aboard and she thinks about it
 *   kael    the guard has seen the lot, and takes up botany
 *   out     away down the moon's path, two sets of knees going
 */
const { lerp, clamp } = THREE.MathUtils
const TAU = Math.PI * 2
/** 0..1 from `a` to `b`, whichever way round they are. */
const smooth = (x: number, a: number, b: number) => {
  const k = clamp((x - a) / (b - a), 0, 1)
  return k * k * (3 - 2 * k)
}
const SHOTS = { wreck: 0, wait: 5.5, cross: 8.5, truth: 14.4, load: 19.5, kael: 22.4, out: 27.7 } as const
type ShotName = keyof typeof SHOTS
const NAMES = Object.keys(SHOTS) as ShotName[]
const LENGTH = 34
/** One in the morning, near the top of the tide: the landing has a metre of water on it. */
const HOUR = 1

const DEG = Math.PI / 180
/** The way out through the reef from where you stand, between the caves and the coaster, as an angle on the ground. */
const GAP = 187 * DEG
/** Where you wait: far enough down the sand that the water is at your belt in the trough of the swell too. */
const STAND = { x: 762.9, z: -515.6 }

/**
 * Where the moon is for each shot, in degrees up and round, how big, how long
 * the picture is exposed and how strong the moonlight. The moon is moved
 * between cuts as a lamp is on a film set.
 */
type Sky = { up: number; round: number; size: number; exposure: number; key: number }
const NIGHT: Record<ShotName, Sky> = {
  wreck: { up: 12, round: 217, size: 1, exposure: 1.9, key: 3 },
  wait: { up: 10.5, round: 187, size: 1, exposure: 1.9, key: 3.4 },
  cross: { up: 2.05, round: 120, size: 2.1, exposure: 1.7, key: 1.6 },
  truth: { up: 34, round: 295, size: 1, exposure: 2.2, key: 4.6 },
  load: { up: 34, round: 290, size: 1, exposure: 2.1, key: 4.4 },
  kael: { up: 40, round: 285, size: 1, exposure: 2.1, key: 4.4 },
  out: { up: 9, round: 185, size: 1, exposure: 1.9, key: 3.4 },
}
/** Upright, the frame has height and no width: the moon goes higher over her, and nearer. */
const TALL: Partial<Record<ShotName, Partial<Sky>>> = {
  wreck: { up: 17.5, round: 203 },
  out: { up: 7.5 },
}

type Spot = { x: number; z: number; heading: number }

export function createQuietScene(stage: Stage): FinaleScene {
  const { deps, set, actors, sea } = stage
  const { kael } = actors
  const swan = createSwan(deps.lowPower)
  const wake = createSwanWake(sea, deps.lowPower)
  const bobbing = createBobbing(sea)
  const donor = kael.rig
  const paint = createPaint(donor, 2)
  const vince = createFigure('vince', donor, paint, deps.lowPower)
  const you = createFigure('you', donor, paint, deps.lowPower)
  const lamp = createLamp(stage)
  const moon = createMoon(stage)
  const curfew = createCurfew(stage)
  const quiet = createQuietSound(deps.output)
  set.add(swan.group, wake.mesh, vince.root, you.root)

  // The bag is the one you hid
  const cash = stage.borrow('Cash duffel body')
  const bag = cash ? new THREE.Mesh(cash.geometry, cash.material) : null
  if (bag && cash) {
    bag.name = 'Finale quiet bag'
    bag.layers.mask = cash.layers.mask
    bag.visible = false
    set.add(bag)
  }

  // —— scratch ——
  const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
  const from = v()
  const to = v()
  const a = v()
  const b = v()
  const grip = v()
  const way = v()
  const elbow = v()
  const seat = new THREE.Matrix4()
  const local = new THREE.Matrix4()
  const faceBow = new THREE.Matrix4().makeRotationY(-Math.PI / 2)
  const q = new THREE.Quaternion()
  const q2 = new THREE.Quaternion()
  const e = new THREE.Euler()
  const spot: Spot = { x: 0, z: 0, heading: 0 }
  const load = { down: 0, pitch: 0, roll: 0 }
  const kaelMotion = { speed: 0, slope: 0 }

  let current: ShotName | null = null
  let foot = 0
  let cued = -1
  let warming = false

  /** A point `d` metres from (x, z) along an angle on the ground, and `side` metres to the right of that. */
  const go = (x: number, z: number, angle: number, d: number, side: number, y: number, out: THREE.Vector3) =>
    out.set(x + Math.cos(angle) * d - Math.sin(angle) * side, y, z + Math.sin(angle) * d + Math.cos(angle) * side)
  const inSwan = (x: number, y: number, z: number, out: THREE.Vector3) => out.set(x, y, z).applyMatrix4(swan.group.matrixWorld)
  const tide = () => deps.climate.state.tide
  /** The sand there, or as far off it as the swell lifts someone up to the ribs in it. */
  const wading = (x: number, z: number, t: number) => Math.max(deps.groundAt(x, z), sea(x, z, t) - 1.05)
  /** True once, the first frame past a moment of the shot. Kept in order, so each cue has a number. */
  const cue = (n: number, u: number, at: number) => {
    if (cued >= n || u < at) return false
    cued = n
    // Not if the scene jumped over it
    return u < at + 0.6
  }

  // —— the swan's course in each shot: a straight line, `d` metres down it ——
  const START: Partial<Record<ShotName, Spot>> = {
    cross: { x: 0, z: 0, heading: 0 },
    truth: { x: 745, z: -515.4, heading: 7 * DEG },
    load: { x: 762.9, z: -515.5, heading: 234 * DEG },
    kael: { x: 761, z: -514, heading: GAP - 2 * DEG },
    out: { x: 0, z: 0, heading: 175 * DEG },
  }
  /** The long lens for the crossing: low over the lagoon, out toward open water. */
  const LENS = { x: 752, z: -512, round: 120 * DEG, far: 40, up: 0.8 }
  /** Put it somewhere, and her with it: left to right, square across the picture. */
  const aim = (x: number, z: number) => {
    const s = START.cross as Spot
    LENS.x = x
    LENS.z = z
    go(x, z, LENS.round, LENS.far, 0, 0, a)
    s.x = a.x
    s.z = a.z
    s.heading = LENS.round + Math.PI / 2
  }
  /**
   * From so low and so far off, one swell in three hides her to the neck. The
   * swell is known ahead of time, though, so while you stand waiting the scene
   * tries a dozen places for the lens, one to a frame, and takes the one that
   * will see her best in the six seconds she needs.
   */
  const TRIES = 12
  let tried = 0
  let foretold = 0
  let least = Infinity
  let bestX = LENS.x
  let bestZ = LENS.z
  /** `begins` is when the crossing will, by the sea's clock. */
  function scout(begins: number) {
    // The scene was moved on by hand (a test does that): what was worked out is for some other sea
    if (Math.abs(begins - foretold) > 0.15) {
      foretold = begins
      tried = 0
      least = Infinity
    }
    if (tried >= TRIES) return
    go(752, -512, LENS.round, 8 * (tried % 4), -9 * Math.floor(tried / 4), 0, a)
    const { x, z } = a
    const cos = Math.cos(LENS.round)
    const sin = Math.sin(LENS.round)
    let hidden = 0
    for (let u = 0.8; u < 5.9; u += 0.46) {
      const t = begins + u
      const across = (RUN.cross as (u: number) => number)(u)
      const hers = sea(x + cos * LENS.far - sin * across, z + sin * LENS.far + cos * across, t)
      const eye = Math.max(hers + LENS.up, sea(x, z, t) + 0.42)
      // Better too if the lens is not itself on top of a wave, looking down
      let over = 0.25 * (eye - hers - LENS.up)
      for (let d = 3; d < LENS.far - 1.5; d += 2.2) {
        const k = d / LENS.far
        over = Math.max(over, sea(x + cos * d - sin * across * k, z + sin * d + cos * across * k, t) - lerp(eye, hers + 0.12, k))
      }
      // It matters most while she is on the moon
      hidden += over * (u > 2 && u < 5.2 ? 3 : 1)
    }
    tried++
    if (hidden < least) {
      least = hidden
      bestX = x
      bestZ = z
    }
  }
  /** The last picture is taken from where you stood, looking down the moon's path. She starts to the right of it and crosses it slowly. */
  const LAST = { x: 765, z: -516, round: NIGHT.out.round * DEG }
  {
    const s = START.out as Spot
    go(LAST.x, LAST.z, LAST.round, 4.6, 0.9, 0, a)
    s.x = a.x
    s.z = a.z
  }
  const RUN: Partial<Record<ShotName, (u: number) => number>> = {
    cross: u => -6 + 1.5 * u,
    truth: u => 0.92 * u,
    load: () => 0,
    kael: u => 1.2 + 1.5 * u,
    // Behind the card they keep at it, a little less each minute
    out: u => 1.05 * Math.min(u, 7) + 14 * (1 - Math.exp(-0.075 * Math.max(0, u - 7))),
  }
  let travelled = 0
  const track = (back: number, out: Spot) => {
    const s = START[current ?? 'out'] as Spot
    out.x = s.x + Math.cos(s.heading) * (travelled - back)
    out.z = s.z + Math.sin(s.heading) * (travelled - back)
    out.heading = s.heading
  }

  /** One of them at the pedals. `turns` of the crank, and how the rest of him goes with it. */
  function pedal(who: Figure, z: number, dt: number, t: number, turns: number, work: number) {
    seat.multiplyMatrices(swan.group.matrixWorld, local.makeTranslation(SEAT.x, 0, z).multiply(faceBow))
    who.actor.ride(seat)
    who.actor.move(dt, t)
    who.actor.sit(SEAT.y, SEAT.floor, 0.6)
    const turn = turns * TAU
    for (let side: Side = 1; ; side = -1) {
      const x = CRANK.x + Math.sin(turn) * CRANK.r * side
      const y = CRANK.y + Math.cos(turn) * CRANK.r * side
      who.step(side, side * 0.08, y + 0.022, -(x - SEAT.x) + 0.03, -0.32 - 0.2 * Math.sin(turn) * side)
      if (side < 0) break
    }
    // His hips rock from one cheek to the other
    who.actor.joints.hips.quaternion.multiply(q.setFromAxisAngle(way.set(0, 0, 1), 0.05 * work * Math.cos(turn)))
  }
  const hold = (who: Figure, side: Side, x: number, y: number, z: number, ax: number, ay: number, az: number, weight = 1, curl = 1.35) => {
    inSwan(x, y, z, grip)
    way.set(ax, ay, az).normalize().transformDirection(swan.group.matrixWorld)
    who.actor.reach(side, grip, way, elbow.set(side * 0.7, -0.75, 0.25), weight, curl)
  }

  type Act = { lean: number; turn: number; nod: number; look: number; smile: number; open: number; brow: number; salute: number; work: number }
  const act: Act = { lean: 0, turn: 0, nod: 0, look: 0, smile: 1, open: 0, brow: 0, salute: 0, work: 1 }
  function captain(dt: number, t: number, turns: number) {
    const m = vince.mood
    m.smile = act.smile
    m.open = act.open
    m.brow = act.brow
    pedal(vince, -SEAT.z, dt, t, turns, act.work)
    const beat = Math.sin(turns * TAU)
    vince.actor.lean(act.lean + 0.03 * act.work * Math.cos(turns * TAU * 2), act.turn + 0.07 * act.work * beat, 0.05 * act.work * beat)
    vince.actor.face(act.nod, act.look)
    hold(vince, 1, TILLER.x + 0.03 * beat * act.work, TILLER.y + 0.02, 0, 0, 1, 0)
    // The other hand on her wing, or up to the peak of his cap
    hold(vince, -1, 0.2, 0.635, -0.74, 1, -0.6, 0, 1 - act.salute)
    if (act.salute > 0.01) {
      a.setFromMatrixPosition(vince.actor.joints.head.matrixWorld)
      inSwan(0, 0, 0, b)
      vince.actor.joints.head.updateWorldMatrix(true, false)
      grip.set(-0.13, 0.15, -0.21).applyMatrix4(vince.actor.joints.head.matrixWorld)
      way.set(0.35, 0.2, 0.9).normalize().transformDirection(vince.actor.root.matrixWorld)
      vince.actor.reach(-1, grip, way, elbow.set(-0.9, -0.5, -0.3), act.salute, 0.1)
    }
  }
  function crew(dt: number, t: number, turns: number, nod: number, look: number) {
    pedal(you, SEAT.z, dt, t, turns, 0.7)
    const beat = Math.sin(turns * TAU)
    you.actor.lean(-0.16, -0.05 * beat, 0.03 * beat)
    you.actor.face(nod, look)
    hold(you, 1, 0.2, 0.635, 0.74, 1, -0.6, 0)
    hold(you, -1, 0.02, 0.36, 0.3, 1, 0, 0.3)
  }

  /** The bag on the after deck, square across her. */
  function stow() {
    if (!bag) return
    inSwan(BAG_SPOT.x, BAG_SPOT.y, BAG_SPOT.z, bag.position)
    bag.quaternion.copy(swan.group.quaternion).multiply(q.setFromAxisAngle(way.set(0, 1, 0), Math.PI / 2 + 0.1))
  }

  function open(name: ShotName, begins: number) {
    current = name
    cued = -1
    warming = false
    stage.line('')
    if (name === 'cross') {
      do scout(begins)
      while (tried < TRIES)
      aim(bestX, bestZ)
    }
    bobbing.snap()
    const night = { ...NIGHT[name] }
    const other = TALL[name]
    if (other) for (const key of Object.keys(other) as (keyof Sky)[]) night[key] = lerp(night[key], other[key] as number, stage.tall)
    stage.night?.(night.exposure, night.key)
    moon.set(night.up, night.round, night.size, name === 'wreck' || name === 'wait' || name === 'cross' || name === 'out')
    swan.show(name !== 'wreck' && name !== 'wait')
    swan.fill.value = name === 'cross' ? 0.1 : 1
    vince.mood.wind = 0.6
    paint.color.setScalar(name === 'cross' ? 0.06 : 1)
    wake.mesh.visible = name !== 'wreck' && name !== 'wait'
    vince.actor.show(name !== 'wreck' && name !== 'wait')
    you.actor.show(name === 'wait' || name === 'load' || name === 'kael' || name === 'out')
    if (bag) bag.visible = name === 'wait' || name === 'load' || name === 'kael' || name === 'out'
    for (const actor of Object.values(actors)) actor.show(actor === kael && name === 'kael')
    lamp.show(name === 'wreck' || name === 'wait' || name === 'kael' || name === 'out')
    kael.rig.setPose('idle')
    kael.rig.lookAt(null)
    kael.rig.snapPose()
    // The tune stops dead where the picture does, and for anyone who skips out of the middle of it
    quiet.hush(0.1)
    stage.cut()
  }

  /**
   * The cut to the swan must not wait while she is sent to the graphics card.
   * So for the first moment of the scene all of it is drawn, inside the
   * coaster's hull where nobody can see.
   */
  function warm(u: number, dt: number, t: number) {
    const on = u < 0.2
    if (on !== warming) {
      warming = on
      swan.show(on)
      wake.mesh.visible = on
      vince.actor.show(on)
      you.actor.show(on)
      if (bag) bag.visible = on
    }
    if (!on) return
    swan.group.position.copy(deps.reefWreck.position).setY(tide() + 1.2)
    swan.group.updateMatrixWorld(true)
    captain(dt, t, 20)
    crew(dt, t, 20, 0, 0)
    stow()
  }

  /** A squeak at the top of each stroke. */
  function squeaks(turns: number, level: number) {
    const now = Math.floor(turns * 2)
    if (now !== foot && level > 0) quiet.squeak(level, now % 2 === 0)
    foot = now
  }

  // —— the shots ——
  const shotAt: Record<ShotName, (u: number, dt: number, t: number, turns: number) => void> = {
    wreck(u, dt, t) {
      warm(u, dt, t)
      // It comes on, thinks better of it, and comes on
      const on = stage.calm ? smooth(u, 1.3, 2.4) : smooth(u, 1.3, 1.6) * (1 - 0.72 * smooth(u, 1.72, 1.86) * (1 - smooth(u, 2.05, 2.5)))
      lamp.update(t, on, from)
      quiet.static(u < 1.25 ? 0 : 0.05 + 0.13 * smooth(u, 1.3, 1.5) * (1 - 0.55 * smooth(u, 2.2, 2.9)) - 0.1 * smooth(u, 5.2, 5.6))
      if (cue(0, u, 1.32)) quiet.crackle(0.5)
      if (cue(1, u, 1.62)) quiet.crackle(0.3)
      if (cue(2, u, 1.95)) quiet.pip(1180)
      if (cue(3, u, 2.2)) quiet.pip(1180)
      if (cue(4, u, 2.6)) quiet.speak(2.7)
      if (u > 2.6 && u < 5.5) stage.line('I’ve got us a boat. Quiet. Professional. Nobody will look twice.', 'Vince · radio')

      const k = smooth(u, -1.5, 7.5)
      const w = deps.reefWreck.position
      const angle = 16 * DEG
      go(w.x, w.z, angle, lerp(41, 35.5, k), 0, tide() + 1.15, from)
      to.set(w.x + 1.6, tide() + lerp(5.7, 6.2, k), w.z)
      if (stage.tall > 0) to.y += 1.2 * stage.tall
      stage.look(from, to, lerp(35, 47, stage.tall))
    },

    wait(u, dt, t) {
      scout(t - u + SHOTS.cross - SHOTS.wait)
      lamp.update(t, 1, from)
      stage.line('')
      const ground = wading(STAND.x, STAND.z, t)
      // Your weight goes from one foot to the other. That is all that happens
      const shift = 0.03 * Math.sin(u * 1.5)
      you.actor.stand(STAND.x, ground, STAND.z, Math.atan2(-Math.cos(GAP), -Math.sin(GAP)) - 0.12)
      you.actor.move(dt, t)
      you.actor.lean(0.03, shift, -0.09)
      you.actor.face(0.02, 0.5 * smooth(u, 0.5, 1.2) * (1 - smooth(u, 1.6, 2.3)) - 0.3 * smooth(u, 1.6, 2.4))
      shoulder(1)
      a.set(-0.3, 0.86, -0.14).applyMatrix4(you.root.matrixWorld)
      you.actor.reach(-1, a, way.set(0.3, 0.3, -1).transformDirection(you.root.matrixWorld), elbow.set(-0.8, -0.5, 0.3), 0.7, 0.4)

      // You against the moon's path, and the ship with her one light beyond
      const k = smooth(u, -1, 4.6)
      const round = NIGHT.wait.round * DEG
      go(STAND.x, STAND.z, round + Math.PI, lerp(4, 3.7, k), lerp(-0.12, -0.1, stage.tall), sea(STAND.x, STAND.z, t) + 0.6, from)
      from.y = Math.max(from.y, deps.groundAt(from.x, from.z) + 0.3)
      go(from.x, from.z, round, 20, lerp(2.4, 0.5, stage.tall), from.y + lerp(1.9, 1.5, stage.tall), to)
      stage.look(from, to, lerp(40, 56, stage.tall))
    },

    cross(u, dt, t, turns) {
      if (cue(0, u, 0.15)) quiet.lake(0.75, Math.max(0, u - 0.15))
      // Bent low over the wheel until he is past the moon. Then he sits up to see where he is
      const up = smooth(u, 4, 4.5)
      Object.assign(act, { lean: lerp(-1.5, 0.05, up), turn: 0, nod: lerp(-0.5, 0.15, up), look: lerp(0, -0.9, smooth(u, 4.5, 5)), smile: 1, open: 0, brow: 0, salute: 0, work: 0.2 * up })
      vince.mood.wind = up
      captain(dt, t, turns)
      vince.root.visible = u > 3.7

      // The eye rises and falls with her, so she goes over level and it is the sea that moves
      const eye = Math.max(sea(spot.x, spot.z, t) + LENS.up, sea(LENS.x, LENS.z, t) + 0.42)
      go(LENS.x, LENS.z, LENS.round, 0, 0, eye, from)
      // Upright there is no room for the whole crossing, so the picture goes some of the way with her
      const d = travelled
      const pan = 2.1 * Math.tanh(0.38 * d) * lerp(0.28, 1, smooth(d, -3, 1.5))
      go(LENS.x, LENS.z, LENS.round, LENS.far, lerp(lerp(-0.3, 0.45, smooth(u, 0, 5.9)), pan, stage.tall), eye + lerp(1, 1.08, stage.tall), to)
      stage.look(from, to, lerp(9.1, 16.2, stage.tall))
    },

    truth(u, dt, t, turns) {
      squeaks(turns, 0.75 * smooth(u, 0, 0.5) + 0.25 * smooth(u, 1.4, 2.4))
      const seen = smooth(u, 2.5, 3.05)
      Object.assign(act, {
        lean: -0.2 + 0.06 * seen, turn: 0.3 * seen, nod: 0.12 + 0.05 * seen, look: 0.62 * seen,
        smile: 1, open: 0.16 + 0.12 * seen, brow: 0.4 + 0.9 * seen, salute: smooth(u, 2.9, 3.3) * (1 - smooth(u, 4.1, 4.6)), work: 1,
      })
      if (u > 3) stage.line('It was this or the flamingo.', 'Vince')
      captain(dt, t, turns)

      // Her profile first, in all its dignity. Then down the neck to who is driving
      const k = smooth(u, 0.95, 2.75)
      const drift = u * 0.05
      inSwan(lerp(3.15, 1.68, k) - drift, lerp(2.02, 1.42, k), lerp(-1.75, -1.95, k), from)
      inSwan(lerp(1.3 + 0.28 * stage.tall, 0.05 - 0.4 * stage.tall, k), lerp(2.12, 0.86, k), lerp(0, -0.28, k), to)
      // The frame is hers, but it does not roll with her
      from.y += 0.4 * (tide() - swan.group.position.y)
      stage.look(from, to, lerp(lerp(36, 38, k), 52, stage.tall))
    },

    load(u, dt, t, turns) {
      stage.line('')
      squeaks(turns, 0)
      const swing = smooth(u, 0.15, 0.85)
      const landed = u - 0.85
      if (cue(0, u, 0.85)) quiet.thud()
      if (cue(1, u, 1.02)) stage.sound.splash(0.5)
      if (cue(2, u, 1.3)) quiet.glug()
      Object.assign(act, {
        lean: -0.05 - 0.1 * smooth(landed, 0, 0.2), turn: -0.55 * smooth(u, 0.1, 0.6), nod: lerp(0.1, -0.25, smooth(landed, 0.35, 0.8)),
        look: -0.75 * smooth(u, 0, 0.5), smile: 1 - 0.75 * smooth(landed, 0.3, 0.7), open: 0, brow: 1.1 * smooth(landed, 0.1, 0.3), salute: 0, work: 0,
      })
      captain(dt, t, turns)

      // You, beside her tail, with the weight going over
      const step = lerp(0.3, 0.1, stage.tall) * smooth(landed, 0.25, 0.9)
      inSwan(-1.12 - step, 0, 1.18 + 0.4 * step, a)
      const ground = wading(a.x, a.z, t)
      const heading = (START.load as Spot).heading
      // Facing in across her tail
      you.actor.stand(a.x, ground, a.z, -heading - 0.35)
      you.actor.move(dt, t)
      // Over it goes, and he stands back to see what it has done
      const back = smooth(landed, 0.2, 0.8)
      you.actor.lean(lerp(-0.3, 0.06, back) * swing, 0.25 * (1 - swing), 0)
      you.actor.face(lerp(-0.1, -0.22, back), 0)
      if (bag) {
        shoulder(1 - smooth(swing, 0.3, 0.9))
        b.copy(bag.position)
        q2.copy(bag.quaternion)
        stow()
        const lift = Math.sin(Math.PI * swing) * 0.24
        bag.position.lerpVectors(b, a.copy(bag.position), swing)
        bag.position.y += lift
        bag.quaternion.slerpQuaternions(q2, q.copy(bag.quaternion), swing)
        for (const side of [1, -1] as const) {
          a.set(side * 0.2, 0.16, 0.12).applyQuaternion(bag.quaternion).add(bag.position)
          you.actor.reach(side, a, way.set(-side, 0.2, 0).transformDirection(you.root.matrixWorld), elbow.set(side * 0.8, -0.5, 0.2), 1 - smooth(landed, 0.1, 0.55), 0.7)
        }
      }

      // The picture rides the swell but not the boat, so that when she goes down she is seen to
      const s = START.load as Spot
      const swell = sea(s.x, s.z, t)
      go(s.x, s.z, s.heading, 1.75, lerp(3.9, 6, stage.tall), swell + 0.85, from)
      from.y = Math.max(from.y, deps.groundAt(from.x, from.z) + 0.4)
      go(s.x, s.z, s.heading, lerp(-0.2, -0.05, u / 2.9) - 0.2 * stage.tall, 0.25, swell + 0.55, to)
      stage.look(from, to, lerp(39, 60, stage.tall))
    },

    kael(u, dt, t, turns) {
      squeaks(turns, 0.32)
      Object.assign(act, { lean: -0.2, turn: 0, nod: 0.1, look: 0, smile: 1, open: 0, brow: 0, salute: 0, work: 1 })
      captain(dt, t, turns)
      crew(dt, t, turns, 0, 0)
      stow()

      const post = deps.places.totem
      const x = post.x + 0.7
      const z = post.z + 2.5
      const ground = deps.groundAt(x, z)
      const sea = Math.atan2(-(swan.group.position.x - x), -(swan.group.position.z - z))
      // Round to the trees. He takes his time over it
      const about = smooth(u, 2.35, 3.35)
      kael.stand(x, ground, z, lerp(sea, sea - Math.PI * 0.93, about))
      kaelMotion.speed = about > 0.02 && about < 0.98 ? 0.35 : 0
      kael.move(dt, t, kaelMotion)
      const away = smooth(u, 0.9, 1.2) * (1 - smooth(u, 1.5, 1.85))
      kael.face(0.16 * smooth(u, 3.2, 3.8) + 0.12 * away, 0.95 * away + 0.42 * smooth(u, 3.9, 4.4))

      // From under the trees, between two palms, with the post at the edge of it
      from.set(post.x + 4.1, 0, post.z + 1.9)
      from.y = deps.groundAt(from.x, from.z) + 1.15
      to.set(post.x - 14.7, lerp(2.4, 2.6, stage.tall), post.z + 7.7)
      stage.look(from, to, lerp(35, 50, stage.tall))
    },

    out(u, dt, t, turns) {
      squeaks(turns, 0.5 * (1 - smooth(u, 0.5, 9)))
      Object.assign(act, { lean: -0.16, turn: 0.1 * smooth(u, 0.8, 1.4) * (1 - smooth(u, 3.8, 4.6)), nod: 0.1, look: -0.85 * smooth(u, 0.7, 1.3) * (1 - smooth(u, 3.8, 4.6)), smile: 0.8, open: 0.15, brow: 0.3, salute: 0, work: 1 })
      captain(dt, t, turns)
      crew(dt, t, turns, 0.02, 0.6 * smooth(u, 3.2, 3.8) * (1 - smooth(u, 5.2, 6)))
      stow()
      if (cue(0, u, 0.4)) quiet.lake(0.4, Math.max(0, u - 0.4))
      if (u > 5) stage.line('')
      else if (u > 1) stage.line('We have to have it back by noon. There’s a deposit.', 'Vince')

      const k = smooth(u, 0, 7) + 0.02 * Math.log1p(Math.max(0, u - 7))
      go(LAST.x, LAST.z, LAST.round, 0, 0, tide() + lerp(1.7, lerp(2.3, 1.5, stage.tall), k), from)
      go(LAST.x, LAST.z, LAST.round, 30, lerp(lerp(3, 7.4, k), 0.2, stage.tall), tide() + lerp(lerp(0.2, 3.2, smooth(u, 2.8, 8.5)), lerp(1.4, -9.6, smooth(u, 4, 8)), stage.tall), to)
      stage.look(from, to, lerp(40, 60, stage.tall))
    },
  }

  /** The bag up on your right shoulder, that hand over the top of it. */
  function shoulder(weight: number) {
    if (!bag) return
    you.actor.joints.chest.updateWorldMatrix(true, false)
    bag.position.set(0.2, 0.235, 0.05).applyMatrix4(you.actor.joints.chest.matrixWorld)
    e.set(0.08, Math.PI / 2 + 0.16, 0.06)
    bag.quaternion.copy(you.root.quaternion).multiply(q.setFromEuler(e))
    a.set(0.31, 0.44, -0.16).applyMatrix4(you.actor.joints.chest.matrixWorld)
    you.actor.reach(1, a, way.set(-1, 0.1, 0.1).transformDirection(you.root.matrixWorld), elbow.set(0.9, 0.1, -0.5), weight, 0.9)
  }

  function hide() {
    swan.show(false)
    wake.mesh.visible = false
    vince.root.visible = you.root.visible = false
    if (bag) bag.visible = false
    lamp.show(false)
    moon.release()
  }

  return {
    length: LENGTH,

    play() {
      current = null
      foot = 0
      hide()
      moon.take()
      tried = 0
      least = Infinity
      curfew.start()
      stage.hour(HOUR)
    },

    update(s, dt, t) {
      let name: ShotName = 'wreck'
      for (const shot of NAMES) if (s >= SHOTS[shot]) name = shot
      const u = s - SHOTS[name]
      stage.hour(HOUR)
      if (name !== current) open(name, t - u)

      // How she sits: listing to his side until there is somebody to balance him
      const landed = name === 'load' ? u - 0.85 : 9
      const heavy = name === 'cross' || name === 'truth' ? 0 : smooth(landed, 0, 0.16)
      const full = name === 'kael' || name === 'out' ? 1 : 0
      const rock = Math.max(0, landed) < 8 ? Math.exp(-1.9 * Math.max(0, landed)) * Math.sin(Math.max(0, landed) * 6.2) : 0
      load.down = 0.165 * heavy + 0.045 * full + (landed > 0 ? 0.05 * rock : 0)
      load.pitch = 0.018 * heavy + (landed > 0 ? 0.045 * rock : 0)
      load.roll = -0.055 * (1 - full) + (landed > 0 ? 0.03 * rock : 0)

      const start = START[name]
      let turns = 0
      if (start) {
        const run = RUN[name] as (u: number) => number
        const d = run(u)
        const speed = (run(u + 0.05) - run(Math.max(0, u - 0.05))) / (u < 0.05 ? 0.05 + u : 0.1)
        // Two thirds of a metre to a turn of the pedals, whatever the water is doing
        turns = name === 'load' ? 0.1 : d / (name === 'cross' ? 1.9 : 0.86) + 20
        travelled = d
        track(0, spot)
        bobbing.update(dt, t, spot.x, spot.z, spot.heading, load, swan.group)
        swan.drive(turns)
        wake.update(t, swan.group, track, name === 'load' ? 0.5 : clamp(6 + d, 1, 17), speed)
      }
      if (name === 'kael' || name === 'out') lamp.update(t, 1, from)
      shotAt[name](u, dt, t, turns)
      moon.follow(from)

      // —— under it all ——
      if (name !== 'wreck') quiet.static(name === 'wait' ? 0.012 * (1 - smooth(u, 0, 1.5)) : 0)
      stage.sound.bed('water', name === 'wreck' ? 0.03 : name === 'cross' ? 0.02 : 0.045)
      stage.sound.bed('chord', name === 'out' ? 0.1 * smooth(u, 0, 5) : 0)
    },

    end() {
      current = null
      hide()
      curfew.end()
      quiet.stop()
    },
  }
}
