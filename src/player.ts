import type { PerspectiveCamera } from 'three'
import type { InputState } from './input'
import { WAVES, oceanState, sampleOcean } from './waves.ts'

const TAU = Math.PI * 2
const LOOK_SENS_MOUSE = 0.0022
/** Touch-drag look — a touch higher than mouse so a thumb swipe feels responsive. */
const LOOK_SENS_TOUCH = 0.0032

const SURFACE_SPEED = 5.2
const SUBMERGED_SPEED = 6.6
const SWIM_VERTICAL = 4.0
/** Eyes ride well clear of the water — this is a big swell to swim in. */
const EYE_HEIGHT = 1.5
const MAX_DEPTH = 30
/** Eye depth at which we treat the swimmer as fully submerged. */
const SUBMERGE_DEPTH = 1.1

const WALK_SPEED = 2.35
/** Standing eye height — a touch taller than the swim ride height. */
const WALK_EYE = 1.62
/** Mean water depth you can still stand in, head clear of the swell. */
const STAND_ENTER = 0.85
/** Past this, standing stops making sense and the swim takes over. */
const STAND_EXIT = 1.25
/** Steepest climbable ground (rise/run) — past it you slide along the contour. */
const WALK_MAX_SLOPE = 1.15
/** Metres per full arm/leg swing cycle at a walking pace. */
const STRIDE = 1.85
const INPUT_EPSILON = 1e-4
const CROUCH_TIME = 0.38
const crouchBlend = (amount: number) => amount * amount * (3 - 2 * amount)
const CROUCH_DROP = 0.52
const CROUCH_PACE = 0.58

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Frame-rate independent approach toward a target. */
const damp = (current: number, target: number, lambda: number, dt: number) =>
  current + (target - current) * (1 - Math.exp(-lambda * dt))

/** Integrate the speed curve over the frame. A released thumb then has the
 * same stopping distance at 20 fps as it does at 60 fps. */
function advance(player: PlayerState, target: number, rate: number, dt: number) {
  const before = player.speed
  player.speed = damp(before, target, rate, dt)
  const distance = target * dt + (before - player.speed) / rate
  if (target === 0 && player.speed < 0.001) player.speed = 0
  return distance
}

/** Direction of the dominant swell — the orbital drift pushes along it. */
const SWELL = (() => {
  const [dx, dz] = WAVES[0].direction
  const len = Math.hypot(dx, dz) || 1
  return { x: dx / len, z: dz / len }
})()

export type PlayerState = {
  yaw: number
  pitch: number
  /** Head roll, driven by the wave surface you're lying on. */
  roll: number
  /** Extra pitch from riding up/down a wave face. */
  viewPitch: number
  x: number
  y: number
  z: number
  vy: number
  /** Heading we keep gliding along after the stick is released. */
  dirX: number
  dirZ: number
  speed: number
  /** 0..1 position in the current arm-stroke cycle. */
  stroke: number
  /** Smoothed "how hard am I swimming" — includes vertical effort. */
  effort: number
  /** Smoothed planar movement only. */
  moving: number
  /** 0 at the surface, 1 once fully under — carried over between frames. */
  submersion: number
  /** Last frame's water height, for the total surface derivative. */
  prevSurfaceY: number
  /** Swimming, or ashore on the two legs the island gives you. */
  mode: 'swim' | 'walk'
  /** Blend between standing and crouched, independent of gravity. */
  crouch: number
  /** Smoothed submersion while walking — a storm face over the head knocks you swimming. */
  walkWash: number
  unlocked: boolean
  /** Eye height when this fall began — null while the feet have a floor. */
  fallFrom: number | null
}

/** Shoves the swimmer out of solid geometry, in place, after they've moved. */
export type Collider = (position: { x: number; y: number; z: number }) => void

/** Horizontal set from the sea state — drift that carries you between strokes. */
export type SeaDrift = { x: number; z: number }

export type PlayerFrame = {
  underwater: boolean
  surfaceY: number
  /** Metres the eyes are below the surface (0 when above). */
  depth: number
  /** 0 at the surface, 1 once fully under. */
  submersion: number
  effort: number
  moving: number
  stroke: number
  speed: number
  /** Vertical speed of the water under you — the swell lifting/dropping. */
  surfaceVel: number
  /** True when ashore and on foot. */
  walking: boolean
  /** World ground height under the player (−Infinity over open water). */
  groundY: number
  /** Metres of free fall landed this frame (0 if the feet never left). */
  fallLanded: number
}

export function createPlayer(): PlayerState {
  return {
    yaw: 0.35,
    pitch: -0.08,
    roll: 0,
    viewPitch: 0,
    x: 0,
    y: 2.5,
    z: 4,
    vy: 0,
    dirX: 0,
    dirZ: -1,
    speed: 0,
    stroke: 0,
    effort: 0,
    moving: 0,
    submersion: 0,
    prevSurfaceY: Number.NaN,
    mode: 'swim',
    crouch: 0,
    walkWash: 0,
    unlocked: false,
    fallFrom: null,
  }
}

export function bindKeyboardMouse(
  canvas: HTMLElement,
  player: PlayerState,
  opts: { enablePointerLock: boolean | (() => boolean); onLockChange?: (locked: boolean) => void },
) {
  const keys = new Set<string>()

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null
    if (target?.closest?.('input, textarea, select, [contenteditable="true"]') || document.querySelector('dialog[open]')) return
    // Let Space/Enter activate a focused help or arrival button normally.
    if ((e.code === 'Space' || e.code === 'Enter') && target?.closest?.('button')) return
    keys.add(e.code)
    if (e.code === 'Space') e.preventDefault()
  }
  const onKeyUp = (e: KeyboardEvent) => keys.delete(e.code)

  const onClick = () => {
    const enabled = typeof opts.enablePointerLock === 'function' ? opts.enablePointerLock() : opts.enablePointerLock
    if (!enabled) return
    if (document.pointerLockElement !== canvas) {
      const request = canvas.requestPointerLock()
      request?.catch(() => opts.onLockChange?.(false))
    }
  }

  const onLock = () => {
    player.unlocked = document.pointerLockElement === canvas
    opts.onLockChange?.(player.unlocked)
  }

  const onMouse = (e: MouseEvent) => {
    if (!player.unlocked) return
    player.yaw -= e.movementX * LOOK_SENS_MOUSE
    player.pitch -= e.movementY * LOOK_SENS_MOUSE
    player.pitch = clamp(player.pitch, -1.45, 1.45)
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  const clearKeys = () => keys.clear()
  window.addEventListener('blur', clearKeys)
  const onVisibility = () => { if (document.hidden) clearKeys() }
  document.addEventListener('visibilitychange', onVisibility)
  canvas.addEventListener('click', onClick)
  document.addEventListener('pointerlockchange', onLock)
  window.addEventListener('mousemove', onMouse)

  /** After touch.apply — OR keyboard onto input. */
  function mergeKeys(input: InputState) {
    let f = 0
    let s = 0
    if (keys.has('KeyW')) f += 1
    if (keys.has('KeyS')) f -= 1
    if (keys.has('KeyD')) s += 1
    if (keys.has('KeyA')) s -= 1

    const stickUsed = Math.hypot(input.moveForward, input.moveStrafe) > INPUT_EPSILON
    if (!stickUsed) {
      input.moveForward = f
      input.moveStrafe = s
    }

    if (keys.has('Space') || keys.has('KeyE')) input.rise = true
    if (keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('KeyQ')) input.dive = true
  }

  return {
    mergeKeys,
    clearKeys,
    dispose() {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', clearKeys)
      document.removeEventListener('visibilitychange', onVisibility)
      canvas.removeEventListener('click', onClick)
      document.removeEventListener('pointerlockchange', onLock)
      window.removeEventListener('mousemove', onMouse)
    },
  }
}

export type PlayerModifiers = {
  swimSpeedMult?: number
  sinkBias?: number
  walkSpeedMult?: number
  crouched?: boolean
}

export function applyTouchLook(player: PlayerState, input: InputState) {
  if (Math.abs(input.lookDeltaX) > 0.01 || Math.abs(input.lookDeltaY) > 0.01) {
    player.yaw -= input.lookDeltaX * LOOK_SENS_TOUCH
    player.pitch = clamp(player.pitch - input.lookDeltaY * LOOK_SENS_TOUCH, -1.45, 1.45)
  }
}

export function updatePlayer(
  player: PlayerState,
  camera: PerspectiveCamera,
  input: InputState,
  dt: number,
  time: number,
  collide?: Collider,
  groundAt?: (x: number, z: number) => number,
  drift?: SeaDrift,
  holdDiveDepth = false,
  mods?: PlayerModifiers,
): PlayerFrame {
  applyTouchLook(player, input)

  const forwardX = -Math.sin(player.yaw)
  const forwardZ = -Math.cos(player.yaw)
  const rightX = Math.cos(player.yaw)
  const rightZ = -Math.sin(player.yaw)

  // Last frame's submersion, so the swim style is known before we move
  const wasUnder = player.submersion

  let mx = forwardX * input.moveForward + rightX * input.moveStrafe
  let mz = forwardZ * input.moveForward + rightZ * input.moveStrafe
  const len = Math.hypot(mx, mz)
  if (len > 1) {
    mx /= len
    mz /= len
  }
  const planar = Math.min(1, len)

  // —— water and ground under us ———————————————————————————
  // Total derivative of the surface height: the wave's own motion *plus* the
  // slope we're moving across. Feeding only the time term made fast swimming
  // lag behind the water and sink.
  const water = sampleOcean(player.x, player.z, time)
  const surfaceY = water.y
  const groundY = groundAt ? groundAt(player.x, player.z) : Number.NEGATIVE_INFINITY

  if (Number.isNaN(player.prevSurfaceY)) player.prevSurfaceY = surfaceY
  const surfaceVel = clamp((surfaceY - player.prevSurfaceY) / Math.max(dt, 1e-4), -8, 8)
  player.prevSurfaceY = surfaceY

  const depth = Math.max(0, surfaceY - player.y)
  const submersion = clamp(depth / SUBMERGE_DEPTH, 0, 1)
  player.submersion = submersion

  // —— swim ⇄ walk —————————————————————————————————————————
  // The switch runs on depth below *mean* sea level, not the instantaneous
  // surface, with a hysteresis band — a wave rolling up the beach shouldn't
  // flicker the controller twice per swell.
  const seaDepth = oceanState.tide - groundY
  if (player.mode === 'swim') {
    if (seaDepth < STAND_ENTER && depth < 1.05) {
      player.mode = 'walk'
      player.walkWash = 0
      player.vy = 0
      player.fallFrom = null
    }
  } else if (seaDepth > STAND_EXIT) {
    player.mode = 'swim'
    player.walkWash = 0
    player.fallFrom = null
  } else {
    // A storm face that actually closes over your head knocks you swimming
    player.walkWash = damp(player.walkWash, submersion, 1.4, dt)
    if (player.walkWash > 0.8) {
      player.mode = 'swim'
      player.walkWash = 0
      player.fallFrom = null
    }
  }

  let bobY = 0
  let bobSide = 0
  let fallLanded = 0
  let contactSpeed = 0

  if (player.mode === 'walk') {
    // —— on foot ———————————————————————————————————————————
    // Ground slope by central differences: climbs cost pace, descents carry
    // it, and a face past WALK_MAX_SLOPE can't be climbed at all — movement
    // into it slides along the contour instead of scrabbling up basalt.
    const gat = groundAt as (x: number, z: number) => number
    const eps = 0.9
    // A perch may border open sea, where the ground sampler returns -Infinity.
    const gradient = (a: number, b: number) => Number.isFinite(a - b) ? (a - b) / (2 * eps) : 0
    const gx = gradient(gat(player.x + eps, player.z), gat(player.x - eps, player.z))
    const gz = gradient(gat(player.x, player.z + eps), gat(player.x, player.z - eps))
    const gradMag = Math.hypot(gx, gz)
    let blocked = false
    if (gradMag > WALK_MAX_SLOPE && planar > INPUT_EPSILON) {
      const uphill = (mx * gx + mz * gz) / gradMag
      if (uphill > 0) {
        blocked = true
        mx -= (gx / gradMag) * uphill
        mz -= (gz / gradMag) * uphill
      }
    }
    const climb = mx * gx + mz * gz
    const slopeFactor = clamp(1 - climb * 0.8, 0.3, 1.15)

    const walkMult = (mods?.walkSpeedMult ?? 1) * (mods?.crouched ? CROUCH_PACE : 1)
    const moveLen = Math.hypot(mx, mz)
    const drive = moveLen > INPUT_EPSILON ? moveLen : 0
    const target = drive * WALK_SPEED * slopeFactor * walkMult
    // Hit the slope head on and there's no tangent left to walk along.
    // A previous heading mustn't carry us up the rock or off to one side.
    if (blocked) player.speed = Math.min(player.speed, target)
    const distance = advance(player, target, drive ? 11 : 16, dt)
    if (drive) {
      player.dirX = mx / moveLen
      player.dirZ = mz / moveLen
    }
    const startX = player.x, startZ = player.z
    player.x += player.dirX * distance
    player.z += player.dirZ * distance

    // Vertical: real gravity when the ground falls away, a stiff spring when
    // it rises — steps over relief without stair-popping or sinking through.
    // Gravity and the island collider both expect a standing body. Move the
    // eyes down only after resolving it, then restore that offset next frame.
    const nextGround = gat(player.x, player.z)
    player.y += CROUCH_DROP * crouchBlend(player.crouch)
    const floorY = nextGround + WALK_EYE
    // Follow a continuous downhill grade even on a long frame. A ledge
    // dropping faster than a walkable slope still starts a real fall.
    const descent = groundY - nextGround
    if (player.fallFrom === null && descent > 0 && descent <= distance * WALK_MAX_SLOPE + 0.01) {
      player.y -= descent
    }
    // The tolerance is only for taking off. An ongoing fall can end a
    // frame inside that 4 cm band and still needs its landing event.
    if (player.fallFrom !== null || player.y > floorY + 0.04) {
      if (player.fallFrom == null) player.fallFrom = player.y
      player.vy = Math.max(player.vy - 26 * dt, -15)
      player.y += player.vy * dt
      if (player.y <= floorY) {
        const drop = (player.fallFrom ?? player.y) - floorY
        player.y = floorY
        player.vy = 0
        player.fallFrom = null
        if (drop > 1.15) fallLanded = drop
      }
    } else {
      player.fallFrom = null
      player.y = damp(player.y, floorY, 18, dt)
      if (player.y < floorY - 0.6) player.y = floorY - 0.6
      player.vy = 0
    }

    if (collide) collide(player)
    player.crouch = clamp(player.crouch + (mods?.crouched ? dt : -dt) / CROUCH_TIME, 0, 1)
    const low = crouchBlend(player.crouch)
    player.y -= CROUCH_DROP * low

    // Only real, grounded travel advances the boots. Ignore a collision's
    // outward shove and keep the tangential part of a slide along a wall.
    const dx = player.x - startX, dz = player.z - startZ
    const fraction = distance > 0 && dx * player.dirX + dz * player.dirZ > 0
      ? Math.min(1, Math.hypot(dx, dz) / distance) : 0
    if (distance > 0 && fraction < 0.001) player.speed = 0
    contactSpeed = player.speed * fraction
    // Bent knees shorten the stride. The boots, prints and sound all use
    // this same phase, even while the player is lowering into a crouch.
    const stride = STRIDE * (1 - (1 - CROUCH_PACE) * low)
    if (player.fallFrom === null) player.stroke = (player.stroke + distance * fraction / stride) % 1
    const walking = drive * fraction
    player.effort = damp(player.effort, Math.min(1, walking * 0.55 * (1 + Math.max(0, climb) * 1.5)), 5, dt)
    player.moving = damp(player.moving, walking, 4.5, dt)

    // Level head on land — a hint of lean, and the step bob carries the motion
    const sway = Math.sin(player.stroke * TAU * 2) * 0.014 * player.moving
    player.roll = damp(player.roll, -input.moveStrafe * 0.045 + sway, 8, dt)
    player.viewPitch = damp(player.viewPitch, 0, 8, dt)

    bobY = Math.abs(Math.sin(player.stroke * TAU)) * 0.045 * player.moving
    bobSide = Math.sin(player.stroke * TAU) * 0.03 * player.moving
  } else {
    // —— swimming ————————————————————————————————————————————
    player.crouch = 0
    const vertical = (input.rise ? 0.75 : 0) + (input.dive ? 0.65 : 0)

    player.effort = damp(player.effort, Math.min(1, Math.max(planar, vertical)), 5, dt)
    player.moving = damp(player.moving, planar, 4.5, dt)

    const cadence = 0.28 + (wasUnder > 0.5 ? 0.4 : 0.6) * player.effort
    player.stroke = (player.stroke + cadence * dt) % 1

    // Thrust arrives in pulses — one per arm at the surface, one per sweep below
    const pulse =
      wasUnder > 0.5
        ? 0.7 + 0.55 * Math.max(0, Math.sin(player.stroke * TAU))
        : 0.84 + 0.32 * Math.sin(player.stroke * TAU * 2)
    const surge = 1 + (pulse - 1) * player.effort

    const maxSpeed = (SURFACE_SPEED + (SUBMERGED_SPEED - SURFACE_SPEED) * wasUnder) * (mods?.swimSpeedMult ?? 1)
    const swimming = planar > INPUT_EPSILON
    const distance = advance(player, swimming ? planar * maxSpeed * surge : 0, swimming ? 3.6 : 4, dt)
    contactSpeed = player.speed
    if (swimming) {
      // mx/mz were already clamped to unit length for diagonal controls.
      player.dirX = mx / planar
      player.dirZ = mz / planar
    }
    player.x += player.dirX * distance
    player.z += player.dirZ * distance

    // Orbital motion: a passing swell carries you forward on the crest and back
    // in the trough. Horizontal velocity tracks surface elevation, not its slope.
    const orbital = (surfaceY - oceanState.tide) * 0.45 * (1 - wasUnder)
    player.x += SWELL.x * orbital * dt
    player.z += SWELL.z * orbital * dt

    // Persistent set — the sea moves between inputs. Stronger at the surface;
    // deep water still feels a fraction so a dive isn't a free pause on drift.
    if (drift) {
      const set = 0.35 + 0.65 * (1 - wasUnder * 0.85)
      player.x += drift.x * set * dt
      player.z += drift.z * set * dt
    }

    const ride = 1 - submersion

    // —— vertical ————————————————————————————————————————————
    // Velocity control rather than a positional spring: a spring gated by
    // submersion loses all authority once a steep wave face pushes you under, and
    // you sink for good. A capped target velocity always recovers.
    const floatEye = surfaceY + EYE_HEIGHT
    const climbing = input.rise && depth > 0.05

    const sinkBias = mods?.sinkBias ?? 0

    if (climbing || input.dive) {
      const target = (climbing ? SWIM_VERTICAL : 0) - (input.dive ? SWIM_VERTICAL : 0) - sinkBias
      player.vy = damp(player.vy, target, 6, dt)
    } else if (holdDiveDepth && submersion === 1) {
      // In the still gallery you can level off and look through the next arch.
      player.vy = damp(player.vy, -sinkBias, 6, dt)
    } else {
      // Plenty of authority to climb back out of a wave that washed over us, but
      // it tapers off with depth so a dive still lets you hang and look around.
      const climbCap = 1.0 + 6.5 * clamp(1 - depth / 6, 0, 1)
      const target = clamp((floatEye - player.y) * 7, -3.5, climbCap) + surfaceVel * ride - sinkBias
      player.vy = damp(player.vy, target, 13, dt)
    }
    player.vy = clamp(player.vy, -9, 9)
    player.y += player.vy * dt
    player.y = clamp(player.y, surfaceY - MAX_DEPTH, surfaceY + 2.5)

    if (collide) {
      const before = player.y
      collide(player)
      // Lose vertical momentum into a floor or ceiling.
      if ((player.y - before) * player.vy < 0) player.vy = 0
    }

    // —— head attitude ———————————————————————————————————————
    const n = water.normal
    const slopeRight = n.x * rightX + n.z * rightZ
    const slopeForward = n.x * forwardX + n.z * forwardZ

    const strafeLean = -input.moveStrafe * 0.06
    const strokeRoll = Math.sin(player.stroke * TAU) * 0.09 * player.effort
    const targetRoll =
      (-slopeRight * 0.8 + strafeLean + strokeRoll) * (0.3 + 0.7 * ride)
    player.roll = damp(player.roll, targetRoll, 6, dt)
    player.viewPitch = damp(player.viewPitch, -slopeForward * 0.2 * ride, 5, dt)

    // Stroke bob
    const phase = player.stroke * TAU
    const bobAmount = player.effort * (0.6 + 0.4 * ride)
    bobY = Math.sin(phase * 2) * 0.05 * bobAmount
    bobSide = Math.sin(phase) * 0.06 * bobAmount
  }

  const breathe = Math.sin(time * 0.85) * 0.02 * (1 - player.effort)

  camera.position.set(
    player.x + rightX * bobSide,
    player.y + bobY + breathe,
    player.z + rightZ * bobSide,
  )
  camera.rotation.order = 'YXZ'
  camera.rotation.y = player.yaw
  camera.rotation.x = clamp(player.pitch + player.viewPitch, -1.5, 1.5)
  camera.rotation.z = player.roll

  return {
    underwater: depth > 0.06,
    surfaceY,
    depth,
    submersion,
    effort: player.effort,
    moving: player.moving,
    stroke: player.stroke,
    speed: contactSpeed,
    surfaceVel,
    walking: player.mode === 'walk',
    groundY,
    fallLanded,
  }
}
