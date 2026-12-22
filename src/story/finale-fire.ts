import * as THREE from 'three'
import type { FinaleScene, Stage } from './finale'
import { fireTaken } from './camp-fire'
import { WIND, createBlaze, createGlint } from './finale-fire-blaze'
import { SEARCHLIGHT, createTrack, createTrawler } from './finale-fire-boat'
import { charring, createBills, createFish, type Bill } from './finale-fire-props'
import { createFireSound } from './finale-fire-sound'
import type { Actor } from './finale-pose'

/**
 * 'burn_the_bag': a very expensive signal.
 *
 *   feed    the duffel goes on the camp fire and puts it out. Then the flare goes on.
 *   roof    from the shore: the shelter lit like a lantern, the money going up through the roof
 *   watch   three faces, and what Kael does with his spear
 *   sea     from the water: one absurdly bright fire, and somebody going past it
 *
 * The camp has one light. It is borrowed, never added to: `fireTaken` lets this
 * scene set it after the camp has, and end() gives it back as it was found.
 */
const { smoothstep: smooth, lerp, clamp } = THREE.MathUtils
const SHOTS = { feed: 0, roof: 6.3, watch: 10.4, sea: 20.8 } as const
type ShotName = keyof typeof SHOTS
const NAMES = Object.keys(SHOTS) as ShotName[]
const LENGTH = 32
/** The hour each shot is lit for: an evening, going. */
const HOURS: Record<ShotName, number> = { feed: 19.15, roof: 19.3, watch: 19.3, sea: 19.5 }

/** The bag leaves your hands, lands; the flare leaves, lands; the whole thing catches. */
const THROW = 0.75
const LAND = 1.45
const FLARE_OFF = 2.55
const FLARE_IN = 3.2
const CATCH = 4.25

/** In the third shot: the spear starts down, arrives, and is turned. */
const SPEAR_DOWN = [2.3, 4.4] as const
const FISH_TURN = [6.0, 6.8] as const

/** Where they stand: degrees round the fire (0 is east, uphill; 180 the sea) and metres out. */
const PLACES = { kael: [187, 1.78], tala: [150, 2.05], oru: [228, 2.05] } as const
const DEG = Math.PI / 180

/** The boat's way: north past the island, then hard round to starboard and in. */
const PASS = { x: 505, z: -748, speed: 5.4 }
const TURN_AT = 34
const TURN_R = 12.5

type Spot = { x: number; z: number; heading: number }

export function createFireScene(stage: Stage): FinaleScene {
  const { deps, set, actors, sound, sea } = stage
  const { kael, tala, oru } = actors
  const F = deps.places.campFire
  const ground = deps.groundAt
  const low = deps.lowPower
  const pit = new THREE.Vector3(F.x, F.y + 0.05, F.z)

  // What the camp already has: its light, its flames, its smoke, and the things you carried here
  const hearth = stage.borrow('Camp fire') as THREE.Object3D | null
  const light = (hearth?.children.find(o => (o as THREE.PointLight).isPointLight) ?? null) as THREE.PointLight | null
  const campFlames = stage.borrow('Flames')
  const campSmoke = stage.borrow('island-smoke') as THREE.Object3D | null
  const puff = ((campSmoke?.children[0] as THREE.Mesh | undefined)?.material as THREE.ShaderMaterial | undefined)?.uniforms.uMap?.value as THREE.Texture
  const worldBag = stage.borrow('Cash duffel') as THREE.Object3D | null
  const worldBills = stage.borrow('Wet hundreds')
  const shelter = stage.borrow('Storm shelter') as THREE.Object3D | null

  const blaze = createBlaze(pit, puff, low)
  const glint = createGlint(sea, low)
  const lampGlint = createGlint(sea, low)
  const trawler = createTrawler(low)
  const track = createTrack(sea, low)
  const fish = createFish(low)
  const bills = createBills(worldBills as THREE.Mesh, low)
  const noise = createFireSound(deps.output)
  set.add(blaze.fire, blaze.smoke, glint.mesh, lampGlint.mesh, trawler.group, track.mesh, fish.mesh, bills.mesh)
  lampGlint.uniforms.uTint.value.set(1, 0.62, 0.3)
  lampGlint.uniforms.uSpread.value = 0.008
  lampGlint.uniforms.uCore.value = 0.35
  lampGlint.uniforms.uPower.value = 0.6

  const loan = (name: string) => {
    const from = stage.borrow(name)
    if (!from) return null
    const material = (from.material as THREE.MeshStandardMaterial).clone()
    const mesh = new THREE.Mesh(from.geometry, material)
    mesh.name = `Finale ${name}`
    mesh.layers.mask = from.layers.mask
    mesh.visible = false
    mesh.userData.noShadow = mesh.userData.noCast = true
    set.add(mesh)
    return { mesh, material }
  }
  const bag = loan('Cash duffel body')
  const flare = loan('Flare')
  const charred = { value: 0 }
  if (bag) charring(bag.material, charred)
  if (flare) {
    flare.material.emissive.set('#ff2a18')
    flare.material.emissiveIntensity = 0.35
  }

  // —— scratch ——
  const from = new THREE.Vector3()
  const to = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const grip = new THREE.Vector3()
  const along = new THREE.Vector3()
  const elbow = new THREE.Vector3()
  const eye = new THREE.Vector3()
  const seen = new THREE.Vector3()
  const spot: Spot = { x: 0, z: 0, heading: 0 }
  const roll = new THREE.Matrix4()
  const flareAt = blaze.uniforms.uFlareAt.value
  const bagHome = new THREE.Vector3(F.x, F.y + 0.36, F.z)

  let current: ShotName | null = null
  let played = 0
  /** What the light is asked to be this frame; the camp has its say first and this has the last. */
  const wanted = { power: 0, reach: 22, height: 0.8, red: 0, gold: 0, camp: 1, on: false }
  const was = { colour: new THREE.Color(), reach: 22, position: new THREE.Vector3(), bag: false, smoke: true }
  const GOLD = new THREE.Color('#ff8a3a')
  const RED = new THREE.Color(1, 0.075, 0.045)

  /** A point round the fire, on the ground. */
  const round = (deg: number, r: number, out: THREE.Vector3, up = 0) => {
    out.set(F.x + Math.cos(deg * DEG) * r, 0, F.z + Math.sin(deg * DEG) * r)
    out.y = ground(out.x, out.z) + up
    return out
  }
  /** Slow, uneven and shallow: a fire, not a strobe. */
  const flicker = (s: number) => 0.91 + (stage.calm ? 0.3 : 1) * (0.05 * Math.sin(s * 5.1) + 0.03 * Math.sin(s * 8.7 + 1.3) + 0.02 * Math.sin(s * 13.3 + 0.4))

  /** The camp has just set its fire for the frame. This is what it is to be instead. */
  function takeFire() {
    // The roof is put away from far off; here it is what the fire is coming out of
    if (shelter && current === 'sea') shelter.visible = true
    if (!wanted.on || !light) return
    light.intensity = wanted.power
    light.distance = wanted.reach
    light.position.y = wanted.height
    light.color.copy(was.colour).lerp(GOLD, wanted.gold).lerp(RED, wanted.red)
    if (campFlames) {
      const { uniforms } = campFlames.material as THREE.ShaderMaterial
      uniforms.uStrength.value *= wanted.camp
      uniforms.uHeight.value *= 0.35 + 0.65 * wanted.camp
      uniforms.uSparks.value *= wanted.camp
      // Whatever main.ts put on the fire as the ending began, this scene is showing it already
      uniforms.uFedAt.value = -1000
    }
  }

  function seatedAt(actor: Actor, at: readonly [number, number], dt: number, s: number, motion?: Parameters<Actor['move']>[2]) {
    round(at[0], at[1], a)
    actor.stand(a.x, a.y, a.z, Math.atan2(-(F.x - a.x), -(F.z - a.z)))
    actor.move(dt, s, motion)
  }

  /** Kael on his feet. `down` 0..1 brings the spear from his side to level, over the fire. */
  function guard(dt: number, s: number, down = -1) {
    seatedAt(kael, PLACES.kael, dt, s)
    if (down < 0) return
    kael.lean(-0.2 * down, 0.12 * down)
    const root = kael.root.matrixWorld
    kael.root.updateMatrixWorld(true)
    // Held high to begin with, so that what is on the end of it is out of the picture
    grip.set(lerp(0.36, 0.17, down), lerp(1.36, 1.18, down), lerp(-0.2, -0.42, down)).applyMatrix4(root)
    b.set(F.x + 0.1, F.y + 1.2, F.z - 0.62)
    along.subVectors(b, grip).normalize()
    // From upright, down through an arc, slower at the end
    a.set(0.16, 1, -0.05).normalize().transformDirection(root)
    along.lerp(a, 1 - down).normalize()
    kael.reach(1, grip, along, elbow.set(0.75, -0.55, 0.45), 1)
    b.copy(grip).addScaledVector(along, 0.34)
    kael.reach(-1, b, along, elbow.set(-0.7, -0.7, 0.2), smooth(down, 0.45, 0.9))
  }

  /** The fish goes where the point of the spear goes. */
  function onSpear(turn: number, down: number) {
    kael.root.updateMatrixWorld(true)
    const { matrixWorld } = kael.joints.wristR
    // Its back is kept up and its side to you, however the wrist is turned
    b.set(0, 0, 1).transformDirection(matrixWorld)
    a.subVectors(from, kael.root.position).setY(0).normalize()
    b.multiplyScalar(down * down).addScaledVector(a, -1.2 * (1 - down)).normalize()
    a.set(1, 0, 0).transformDirection(kael.root.matrixWorld)
    a.addScaledVector(b, -a.dot(b)).normalize()
    elbow.crossVectors(b, a)
    grip.set(0, -0.058, -0.78 / kael.scale).applyMatrix4(matrixWorld)
    fish.mesh.matrix.makeBasis(a, elbow, b).multiply(roll.makeRotationZ(turn)).setPosition(grip)
    fish.mesh.matrixWorldNeedsUpdate = true
  }

  /** Something thrown from where you stand to the middle of the fire. */
  function toss(u: number, side: number, high: number, out: THREE.Vector3) {
    a.copy(eye)
    along.set(F.x - eye.x, 0, F.z - eye.z).normalize()
    a.x += along.x * 0.7 - along.z * side
    a.z += along.z * 0.7 + along.x * side
    a.y -= 0.55
    out.lerpVectors(a, bagHome, u)
    out.y += high * 4 * u * (1 - u)
  }

  /** Bills on the way up: born in the fire, out through the roof, gone. */
  const rise = { from: CATCH, life: 5.2, high: 12, now: 0, size: 1, part: 0, every: 1, lit: 1 }
  function rising(i: number, bill: Bill) {
    if (i % rise.every) return false
    const k = i / bills.count
    const life = rise.life * (0.75 + 0.5 * ((i * 0.618) % 1))
    const age = ((rise.now / life + k) % 1 + 1) % 1
    const seconds = age * life
    if (rise.now - seconds < rise.from) return false
    const p = i * 2.4
    const up = rise.high * (0.55 + 0.6 * ((i * 0.377) % 1)) * age * (1.5 - 0.5 * age)
    const swing = p + seconds * (1.5 + ((i * 0.23) % 1))
    const out = 0.16 + 0.07 * up
    bill.x = F.x + Math.cos(swing) * out + WIND.x * up * up * 0.03
    bill.z = F.z + Math.sin(swing) * out + WIND.y * up * up * 0.03
    bill.y = F.y + 0.6 + up
    // Kept to the sides when there is something to see through the middle
    bill.z += (i & 1 ? 1 : -1) * rise.part * (0.2 + 0.42 * up)
    bill.yaw = p + seconds * 2.1
    bill.tiltX = Math.cos(swing * 1.7) * 1.0
    bill.tiltZ = Math.sin(swing * 1.3) * 0.8
    bill.burn = 0.06 + 0.86 * age
    bill.bend = 0.3 + 0.7 * age
    bill.glow = 1.1 * (1 - age * age)
    bill.scale = rise.size * (1.1 - 0.35 * age)
    bill.light = clamp((1.4 * rise.lit) / (0.35 + up * 0.55), 0, 1.5)
    return true
  }

  /** Bills on the way down, a long way out: what is left of them settles on the sea. */
  const fall = { x: 0, z: 0, cx: 1, cz: 0, now: 0, t: 0 }
  function falling(i: number, bill: Bill) {
    const n = low ? 26 : 40
    if (i >= n) return false
    const p = i * 2.4
    // Ahead of the eye and to both sides, nearer ones fewer
    const ahead = 3.4 + 19 * Math.pow((i * 0.618) % 1, 1.3)
    const side = (((i * 0.377) % 1) - 0.5) * (2.2 + ahead * 0.95)
    const high = 0.6 + 8.2 * ((i * 0.271) % 1)
    const speed = 0.62 + 0.3 * ((i * 0.53) % 1)
    const landed = high / speed
    const u = fall.now + 0.6
    const air = Math.min(u, landed)
    const wet = Math.max(0, u - landed)
    const swing = p + air * (1.9 + ((i * 0.31) % 1))
    const drift = 0.22 * air + 0.03 * wet
    bill.x = fall.x + fall.cx * ahead - fall.cz * side + Math.cos(p) * Math.sin(swing) * 0.4 + WIND.x * drift
    bill.z = fall.z + fall.cz * ahead + fall.cx * side + Math.sin(p) * Math.sin(swing) * 0.4 + WIND.y * drift
    const water = sea(bill.x, bill.z, fall.t) + 0.012
    bill.y = wet > 0 ? water : water + high - speed * air
    bill.yaw = p + air * 1.1
    bill.tiltX = wet > 0 ? 0 : Math.cos(swing) * 0.8
    bill.tiltZ = wet > 0 ? 0 : Math.sin(swing * 1.4) * 0.5
    bill.burn = 0.32 + 0.34 * ((i * 0.71) % 1)
    bill.bend = wet > 0 ? 0.04 : 0.3 + 0.2 * Math.sin(swing)
    // The sea puts them out, one at a time
    bill.glow = 0.85 * (1 - smooth(wet, 0, 0.5))
    bill.light = 0.05 + 0.1 * (1 - smooth(wet, 0, 0.5))
    bill.scale = 1.05 * (1 - smooth(wet, 9, 15))
    return bill.scale > 0.01
  }

  /** Where she is, `d` metres along her way: north, a turn to starboard, then straight in for the fire. */
  const inward = Math.atan2(F.z - (PASS.z - TURN_AT - TURN_R), F.x - (PASS.x + TURN_R))
  const swung = inward + Math.PI / 2
  const arc = TURN_R * swung
  function course(d: number, out: Spot) {
    if (d < TURN_AT) {
      out.x = PASS.x
      out.z = PASS.z - d
      out.heading = -Math.PI / 2
      return
    }
    const w = Math.min(d - TURN_AT, arc) / TURN_R
    out.x = PASS.x + TURN_R * (1 - Math.cos(w))
    out.z = PASS.z - TURN_AT - TURN_R * Math.sin(w)
    out.heading = -Math.PI / 2 + w
    const past = Math.max(0, d - TURN_AT - arc)
    out.x += Math.cos(out.heading) * past
    out.z += Math.sin(out.heading) * past
  }
  let gone = 0
  const behind = (back: number, out: Spot) => course(gone - back, out)
  /** How far she has come, u seconds into the last shot. Behind the card she keeps on, slower and slower. */
  const way = (u: number) => PASS.speed * Math.min(u, 11) + 9 * Math.log1p(Math.max(0, u - 11) * (PASS.speed / 9))

  function boat(u: number, t: number, inshore = 0) {
    gone = way(u)
    course(gone, spot)
    spot.x += inshore
    const { group, uniforms } = trawler
    const cx = Math.cos(spot.heading)
    const cz = Math.sin(spot.heading)
    const bow = sea(spot.x + cx * 5, spot.z + cz * 5, t)
    const stern = sea(spot.x - cx * 5, spot.z - cz * 5, t)
    const leaning = smooth(gone, TURN_AT, TURN_AT + 6) * (1 - smooth(gone, TURN_AT + arc - 5, TURN_AT + arc + 5))
    group.position.set(spot.x, (bow + stern) / 2 - 0.05, spot.z)
    group.rotation.set(0.1 * leaning + 0.025 * Math.sin(t * 0.9), -spot.heading, Math.atan2(bow - stern, 10) * 0.7, 'YXZ')
    trawler.seenFrom(from)
    // Her searchlight comes on once she has made up her mind, and finds the fire
    const on = smooth(gone, TURN_AT + arc * 0.45, TURN_AT + arc * 0.8)
    uniforms.uBeam.value = on
    a.copy(SEARCHLIGHT).applyMatrix4(group.matrixWorld)
    along.set(F.x - a.x, 0, F.z - a.z).normalize()
    const hunt = 0.1 * Math.sin(u * 0.55) * (stage.calm ? 0 : 1)
    uniforms.uBeamTo.value.set(a.x + (along.x - along.z * hunt) * 62, a.y + 3.2, a.z + (along.z + along.x * hunt) * 62)
    if (u < 0) return
    track.update(u, t, behind, 74, PASS.speed)
    lampGlint.update(u, t, from.x, from.z, spot.x, spot.z, 2.4)
  }

  function open(name: ShotName) {
    current = name
    const camp = name !== 'sea'
    for (const actor of [kael, tala, oru]) {
      actor.show(camp)
      actor.rig.lookAt(null)
    }
    kael.rig.setPose('idle')
    tala.rig.setPose('sit_fire')
    oru.rig.setPose('sit_fire')
    for (const actor of [kael, tala, oru]) actor.rig.snapPose()
    blaze.fire.visible = blaze.smoke.visible = true
    fish.mesh.visible = name === 'watch'
    bills.mesh.visible = true
    trawler.show(name === 'sea' || name === 'watch')
    track.mesh.visible = glint.mesh.visible = lampGlint.mesh.visible = name === 'sea'
    if (bag) bag.mesh.visible = camp
    if (flare) flare.mesh.visible = false
    if (campSmoke) campSmoke.visible = false
    if (worldBag) worldBag.visible = false
    if (worldBills) worldBills.visible = false
    stage.cut()
  }

  function hide() {
    for (const mesh of [blaze.fire, blaze.smoke, glint.mesh, lampGlint.mesh, track.mesh, fish.mesh, bills.mesh, bag?.mesh, flare?.mesh]) if (mesh) mesh.visible = false
    trawler.show(false)
  }

  /** Once, as the scene goes by it. A skip goes by several at once, and says none of them. */
  function cue(n: number, s: number, at: number, act: () => void) {
    if (played >= n || s < at) return
    played = n
    if (s < at + 0.6) act()
  }

  const shotAt: Record<ShotName, (u: number, s: number, dt: number, t: number) => void> = {
    feed(_u, s, dt) {
      // Your own eyes, across the fire from them
      round(lerp(97, 93, stage.tall), lerp(4.2, 4.9, stage.tall), eye, 1.46)
      const back = smooth(s, CATCH - 0.1, CATCH + 1.3)
      from.copy(eye)
      along.set(F.x - eye.x, 0, F.z - eye.z).normalize()
      from.addScaledVector(along, -0.3 * back)
      to.set(F.x - 0.95, F.y + lerp(0.85, 1.25, back), F.z)
      to.lerp(a.set(F.x - 0.62, F.y + lerp(0.9, 1.5, back), F.z), stage.tall)
      stage.look(from, to, lerp(lerp(44, 50, back), lerp(58, 64, back), stage.tall))

      const lit = smooth(s, FLARE_IN, FLARE_IN + 0.35)
      const caught = smooth(s, CATCH, CATCH + 1.1)
      const over = smooth(s, CATCH, CATCH + 0.9) * (1 - 0.35 * smooth(s, CATCH + 1.1, CATCH + 2))
      const smothered = smooth(s, LAND - 0.02, LAND + 0.22)
      wanted.camp = 1 - 0.76 * smothered
      wanted.power = lerp(27, 11, smothered) + 34 * lit * (1 - caught) + 88 * over
      wanted.gold = 0.5 * caught
      wanted.red = Math.max(0.94 * smooth(s, FLARE_OFF, FLARE_IN + 0.2) * (1 - caught), 0)
      wanted.height = lerp(0.75, 1.5, caught)
      wanted.reach = lerp(22, 46, Math.max(lit * 0.5, caught))
      const { uniforms } = blaze
      uniforms.uGrow.value = 1
      uniforms.uFull.value = 0
      uniforms.uHaloSize.value = 7
      uniforms.uHeight.value = 0.3 + 5 * over + 0.6 * lit
      uniforms.uWide.value = lerp(0.34, 0.86, caught)
      uniforms.uStrength.value = 0.55 * lit + 0.5 * caught
      uniforms.uRed.value = lit * (1 - smooth(s, CATCH + 0.1, CATCH + 0.9))
      uniforms.uEmbers.value = 0.12 * lit + caught
      uniforms.uRise.value = 5 + 3 * caught
      uniforms.uFrom.value = FLARE_IN
      uniforms.uHalo.value = 0.05 * lit + 0.13 * caught
      const { smokeUniforms: smoke } = blaze
      smoke.uBase.value = 0.7
      smoke.uSpan.value = 11
      smoke.uLife.value = 4.4
      smoke.uSize.value = 1.05
      smoke.uLitTo.value = 5
      smoke.uLit.value.setRGB(1, lerp(0.09, 0.4, caught), lerp(0.05, 0.12, caught)).multiplyScalar(0.55)
      rise.from = CATCH
      rise.life = 3.4
      rise.high = 8
      rise.size = 1
      rise.lit = 1
      rise.part = 0
      rise.every = 1

      if (bag) {
        const k = clamp((s - THROW) / (LAND - THROW), 0, 1)
        toss(k, 0.5, 0.42, b)
        const settle = smooth(s, LAND, LAND + 0.3)
        bag.mesh.visible = s > THROW
        bag.mesh.position.copy(b)
        bag.mesh.position.y -= 0.05 * settle + 0.05 * Math.sin(settle * Math.PI)
        bag.mesh.rotation.set(-1.5 * (1 - k) + 0.1, 0.55 + 1.2 * (1 - k), 0.13 * settle - 0.5 * (1 - k))
        slump(0.12 * caught)
        char(0.75 * caught)
      }
      if (flare) {
        const k = clamp((s - FLARE_OFF) / (FLARE_IN - FLARE_OFF), 0, 1)
        toss(k, 0.4, 0.5, flareAt)
        flareAt.y += 0.14 * smooth(k, 0.8, 1)
        flare.mesh.visible = s > FLARE_OFF && s < CATCH + 0.4
        flare.mesh.position.copy(flareAt)
        flare.mesh.rotation.set(k * 9, 0.4, 0.5 + k * 5)
        flare.mesh.scale.setScalar(1.25)
      }
      uniforms.uFlare.value = (0.55 * smooth(s, FLARE_OFF, FLARE_OFF + 0.12) + 0.5 * lit) * (1 - 0.94 * smooth(s, CATCH + 0.2, CATCH + 1.1))

      // They look at it. It goes out. They look at you.
      const blame = s > LAND + 0.45 && s < FLARE_OFF + 0.12
      for (const actor of [kael, tala, oru]) actor.rig.lookAt(blame ? from : s < LAND ? seen.copy(bag?.mesh.position ?? bagHome) : seen.set(F.x, F.y + 0.7 + 0.8 * caught, F.z))
      const flinch = smooth(s, CATCH + 0.05, CATCH + 0.4) * (1 - 0.6 * smooth(s, CATCH + 0.9, CATCH + 2))
      guard(dt, s)
      kael.lean(0.16 * flinch)
      seatedAt(tala, PLACES.tala, dt, s)
      tala.lean(0.3 * flinch)
      seatedAt(oru, PLACES.oru, dt, s)
      oru.lean(0.24 * flinch)

      cue(1, s, LAND, () => noise.thud())
      cue(2, s, CATCH - 0.12, () => noise.whoof())
    },

    roof(u, s, dt) {
      wanted.camp = 1
      wanted.power = 120
      wanted.gold = 0.5
      wanted.red = 0
      wanted.height = 1.7
      wanted.reach = 60
      steady(8, 0.95, 1)
      blaze.uniforms.uRise.value = 15
      blaze.uniforms.uHalo.value = 0.2
      const { smokeUniforms: smoke } = blaze
      smoke.uBase.value = 4.6
      smoke.uSpan.value = 30
      smoke.uLife.value = 10.5
      smoke.uSize.value = 2.5
      smoke.uLitTo.value = 13
      smoke.uLit.value.setRGB(1.15, 0.42, 0.11)
      rise.life = 5.6
      rise.high = 15
      rise.size = 1.6
      rise.lit = 2.4
      rise.part = 0
      rise.every = 1
      guard(dt, s)
      seatedAt(tala, PLACES.tala, dt, s)
      seatedAt(oru, PLACES.oru, dt, s)
      for (const actor of [kael, tala, oru]) actor.rig.lookAt(seen.set(F.x, F.y + 2.2, F.z))
      rest(0.2)

      // Down by the water, looking up; then up after the money
      const k = smooth(u, 0.2, 4.1)
      round(120, lerp(12.6, 11.6, k), from, 1.0)
      to.set(F.x, F.y + lerp(2.1, 5.4, k), F.z)
      stage.look(from, to, lerp(lerp(44, 50, k), lerp(56, 62, k), stage.tall))
    },

    watch(u, s, dt, t) {
      const down = clamp((u - SPEAR_DOWN[0]) / (SPEAR_DOWN[1] - SPEAR_DOWN[0]), 0, 1)
      const level = down * down * (3 - 2 * down)
      wanted.camp = 0
      wanted.power = 30
      wanted.gold = 0.5
      wanted.red = 0
      wanted.height = 1.0
      wanted.reach = 40
      steady(lerp(1.12, 1.4, stage.tall), 0.64, 0.4)
      blaze.uniforms.uRise.value = 7
      blaze.uniforms.uHalo.value = 0.05
      const { smokeUniforms: smoke } = blaze
      smoke.uBase.value = 3.2
      smoke.uSpan.value = 30
      smoke.uLife.value = 11
      smoke.uSize.value = 1.4
      smoke.uLitTo.value = 5
      smoke.uLit.value.setRGB(0.5, 0.19, 0.06)
      rise.life = 4.4
      rise.high = 7
      rise.size = 1
      rise.lit = 1
      rise.part = 1
      rise.every = 5

      // From your side of it, over the flames, with the sea behind them
      const k = smooth(u, 0, 9.6)
      round(9, lerp(lerp(3.0, 2.8, k), lerp(3.7, 3.5, k), stage.tall), from, lerp(0.92, 1.3, stage.tall))
      // Close on their faces, and the spear goes up out of the top; then back, to make room for what comes down
      const room = smooth(u, SPEAR_DOWN[0] - 0.3, SPEAR_DOWN[1])
      // ...and up to their faces, when all three of them look at you
      const asked = 0.24 * smooth(u, 6.6, 8)
      to.set(F.x - 1.6, F.y + lerp(lerp(0.33, 0.66, room) + asked, lerp(-0.1, 0.4, room), stage.tall), F.z + lerp(0.05, -0.18, stage.tall))
      stage.look(from, to, lerp(lerp(34, 45, room), lerp(46, 64, room), stage.tall))
      eye.copy(from)
      // And out behind them, where nobody is looking
      boat(s - SHOTS.sea, t, 125)

      guard(dt, s, level)
      onSpear(Math.PI * smooth(u, FISH_TURN[0], FISH_TURN[1]), level)
      seen.setFromMatrixPosition(fish.mesh.matrix)
      kael.rig.lookAt(u < SPEAR_DOWN[1] - 0.4 || u > 8.7 ? eye : seen)
      seatedAt(tala, PLACES.tala, dt, s)
      seatedAt(oru, PLACES.oru, dt, s)
      const toFish = u > SPEAR_DOWN[0] + 0.7
      tala.rig.lookAt(!toFish ? to : u < 7.3 ? seen : eye)
      oru.rig.lookAt(!toFish ? to : u < 5.6 ? seen : u < 7.2 ? tala.root.position : eye)
      rest(0.45)
      cue(3, s, SHOTS.watch + SPEAR_DOWN[1], () => noise.sizzle())
      cue(4, s, SHOTS.watch + FISH_TURN[1], () => noise.sizzle())
      cue(5, s, SHOTS.watch + 7.4, () => tala.rig.react('guide_escape', 'He ask if you have more.'))
      if (u > 9.9) stage.line('')
      else if (u > 7.4) stage.line('He ask if you have more.', 'Tala')
    },

    sea(u, s, _dt, t) {
      if (u < 1.6) stage.line('')
      else if (u > 6.8) stage.line('')
      else if (u > 2.4) stage.line('Give it a minute. People can smell money.', 'Vince')
      wanted.camp = 0
      wanted.power = 4200
      wanted.gold = 0.5
      wanted.red = 0
      wanted.height = 9
      wanted.reach = 85
      steady(7.6, 2.1, 0.07)
      blaze.uniforms.uFull.value = 0.55
      blaze.uniforms.uHaloSize.value = 17
      const { uniforms, smokeUniforms: smoke } = blaze
      uniforms.uGrow.value = 2.1
      uniforms.uStrength.value = 4
      uniforms.uRise.value = 12
      uniforms.uHalo.value = 1.5
      smoke.uBase.value = 9
      smoke.uSpan.value = 150
      smoke.uLife.value = 64
      smoke.uSize.value = 9
      smoke.uLitTo.value = 48
      smoke.uLit.value.setRGB(1.5, 0.54, 0.14)
      smoke.uFrom.value = -1e3

      const k = smooth(u, 0.5, 12)
      const tide = deps.climate.state.tide
      from.set(446 - 3 * k, tide + lerp(1.7, 6.2, k), -792 + 1.5 * k)
      const yaw = lerp(lerp(0.4, 0.3, k), lerp(0.16, 0.06, k), stage.tall)
      to.set(from.x + Math.cos(yaw) * 100, from.y + lerp(lerp(8, 11, k), lerp(4, -30, k), stage.tall), from.z + Math.sin(yaw) * 100)
      stage.look(from, to, lerp(46, 62, stage.tall))
      eye.copy(from)
      fall.now = u
      fall.t = t
      glint.uniforms.uPower.value = 1.5
      glint.update(u, t, from.x, from.z, F.x - 24, F.z, 0)
      boat(u, t)
      cue(6, s, SHOTS.sea + 8.2, () => noise.horn())
    },
  }

  /** A fire that has got going: how tall, how wide, how much of a spark storm. */
  function steady(tall: number, wide: number, sparks: number) {
    const { uniforms } = blaze
    uniforms.uHeight.value = tall
    uniforms.uWide.value = wide
    uniforms.uStrength.value = 1
    uniforms.uRed.value = 0
    uniforms.uEmbers.value = sparks
    uniforms.uFrom.value = CATCH
    uniforms.uFlare.value = 0
    uniforms.uGrow.value = 1
    uniforms.uFull.value = 0
    uniforms.uHaloSize.value = 7
  }
  /** What the fire has done to the bag, 0..1: black canvas, and the light getting out through the seams. */
  function char(k: number) {
    charred.value = k
  }

  /** It goes soft and sinks into the fire as what is in it goes up the chimney. */
  function slump(k: number) {
    bag?.mesh.scale.set(1.3 * (1 + 0.1 * k), 1.3 * (1 - k), 1.3 * (1 + 0.14 * k))
  }
  function rest(k: number) {
    if (!bag) return
    bag.mesh.position.set(bagHome.x, bagHome.y - 0.05, bagHome.z)
    bag.mesh.rotation.set(0.1, 0.55, 0.13)
    slump(k)
    char(1)
  }

  return {
    length: LENGTH,

    play() {
      current = null
      played = 0
      hide()
      if (light) {
        was.colour.copy(light.color)
        was.reach = light.distance
        was.position.copy(light.position)
      }
      was.bag = worldBag?.visible ?? false
      was.smoke = campSmoke?.visible ?? true
      wanted.on = true
      fireTaken.by = takeFire
      stage.hour(HOURS.feed)
    },

    update(s, dt, t) {
      let name: ShotName = 'feed'
      for (const shot of NAMES) if (s >= SHOTS[shot]) name = shot
      const u = s - SHOTS[name]
      stage.hour(HOURS[name])
      if (name !== current) open(name)

      blaze.uniforms.uTime.value = s
      blaze.uniforms.uFlicker.value = flicker(s)
      if (name !== 'sea') blaze.smokeUniforms.uFrom.value = name === 'feed' ? FLARE_IN : name === 'roof' ? -4 : -6
      shotAt[name](u, s, dt, t)
      wanted.power *= flicker(s)
      rise.now = s
      if (name === 'sea') {
        along.set(Math.cos(0.2), 0, Math.sin(0.2))
        fall.x = 446
        fall.z = -792
        fall.cx = along.x
        fall.cz = along.z
        bills.update(falling)
      } else bills.update(rising)

      const near = name === 'sea' ? 0 : name === 'roof' ? 0.6 : 1
      noise.bed('roar', near * (0.5 * smooth(s, CATCH, CATCH + 1) * (name === 'watch' ? 0.45 : 1)))
      noise.bed('crackle', near * (0.05 + 0.2 * smooth(s, CATCH, CATCH + 1)) * (s < CATCH ? 1 - smooth(s, LAND, LAND + 0.2) : 1))
      noise.bed('flare', s < SHOTS.roof ? 0.12 * smooth(s, FLARE_OFF, FLARE_IN) * (1 - smooth(s, CATCH, CATCH + 1.2)) : 0)
      noise.bed('engine', name === 'sea' ? 0.07 * (1 - 0.7 * smooth(u, 9, 26)) : 0)
      sound.bed('chord', name === 'sea' ? 0.2 * smooth(u, 6, 11) : 0)
    },

    end() {
      current = null
      hide()
      wanted.on = false
      fireTaken.by = null
      if (light) {
        light.color.copy(was.colour)
        light.distance = was.reach
        light.position.copy(was.position)
      }
      if (campSmoke) campSmoke.visible = was.smoke
      if (worldBag) worldBag.visible = was.bag
      noise.stop()
    },
  }
}
