import './style.css'
import * as THREE from 'three'
import { createOceanAudio, type AudioGround } from './audio'
import { createArrival } from './arrival'
import { createCaustics } from './caustics'
import { createClimate, DAY_LENGTH } from './climate'
import { createCreatures } from './creatures'
import { createFootprints } from './footprints'
import { createWading } from './wading'
import { createIslandLife } from './islandlife'
import { createPelagicLife } from './pelagic'
import { createTouchControls } from './controls'
import { createHud } from './hud'
import { createInputState, isLowPowerDevice, preferTouchUI } from './input'
import { createIsland } from './island'
import { addRidge } from './ridge'
import { addPalms } from './palms'
import { createLittoral } from './littoral'
import { createLagoonLife } from './lagoon'
import { createReefGardens, reefEntry } from './reef-garden'
import { createOcean } from './ocean'
import { createParachute } from './parachute'
import { applyTouchLook, bindKeyboardMouse, createPlayer, updatePlayer, type PlayerFrame } from './player'
import { createPostChain } from './post'
import { DETAIL_LAYER, createGovernor, quality } from './quality'
import { createReefWreck } from './reefwreck'
import { createSeaState } from './sea'
import { createShoreSurf } from './shore'
import { createSky } from './sky'
import { setSkyFill } from './skyfill'
import { createSparBuoy } from './spar'
import { createSparSound } from './spar-sound'
import { createSplashLayer } from './splash'
import { createSwimmer } from './swimmer'
import { createTidalCaves } from './tidal-caves'
import { createUnderwaterWorld } from './underwater'
import { createLowClouds } from './lowclouds'
import { createLightning } from './lightning'
import { createSquall } from './squall'
import { createRain } from './rain'
import { applyStormToWaves, oceanState, sampleOcean, setShelter, shelterAt } from './waves'
import { createWreck } from './wreck'
import { createWorldControls, readDestination, type Destination } from './world-controls'
import { createHeistIntro, createIslandSmoke } from './story/heist-intro'
import { createFlyby } from './story/floatplane'
import { createFinale } from './story/finale'
import { createHeistProps } from './story/cash-bag'
import type { Interactable } from './tribe/types'
import { createTribeSim } from './tribe/tribe-sim'
import { createShelter } from './tribe/shelter'
import { spokenLine } from './tribe/expression'
import { createIslanders } from './tribe/islanders'
import { createIslandSound } from './tribe/tribe-sound'
import { getTribePlaces } from './tribe/places'
import type { TribePlayerState } from './tribe/types'
import { createStoryState } from './ai/story-state'
import { createNpcBrain } from './ai/npc-brain'
import { createInteractionUI, type InteractionContext } from './ai/interaction-ui'
import { createEarpiece } from './ai/earpiece'
import { atEase } from './ai/progress'
import type { NpcId } from './ai/contract'

const app = document.querySelector<HTMLDivElement>('#app')
if (!app) throw new Error('#app missing')

let mobile = preferTouchUI()
const lowPower = isLowPowerDevice()
const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
let reducedMotion = motionPreference.matches
motionPreference.addEventListener('change', (e) => { reducedMotion = e.matches })

// The loading card in index.html stays up while the world is built and its
// shaders compile. The screenshot and film scripts take their pictures on a
// fixed delay, so for them it comes down at once and nothing waits on the
// compile; `?boot=1` gives an automated run the visitor's start-up.
const bootCard = document.getElementById('boot-card')
const visitorBoot = (() => {
  const q = new URLSearchParams(location.search)
  return q.get('boot') === '1' || (!navigator.webdriver && !q.has('film'))
})()
if (!visitorBoot) bootCard?.remove()
performance.mark('ww:start')

const depthReadout = document.createElement('div')
depthReadout.id = 'depth'
app.appendChild(depthReadout)
let showDepth = false

const underOverlay = document.createElement('div')
underOverlay.id = 'under-overlay'
app.appendChild(underOverlay)

const bubblesLayer = document.createElement('div')
bubblesLayer.id = 'bubbles'
app.appendChild(bubblesLayer)

const splash = createSplashLayer(app)

const scene = new THREE.Scene()
const airFog = new THREE.FogExp2(0x8fb3c9, 0.0045)
const underFog = new THREE.FogExp2(0x0c5c6b, 0.03)
scene.fog = airFog

const camera = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.05, 9000)
camera.rotation.order = 'YXZ'
// The swimmer body is parented to the camera, so the camera has to be in the scene
scene.add(camera)
camera.layers.enable(DETAIL_LAYER)

const pixelRatioCap = lowPower ? 1.25 : 1.75
const renderer = new THREE.WebGLRenderer({
  // The scene is drawn into the post chain's own buffer; all the canvas ever
  // receives is one full-screen pass, which multisampling can do nothing for
  antialias: false,
  powerPreference: 'high-performance',
})
renderer.setPixelRatio(Math.min(window.devicePixelRatio, pixelRatioCap))
renderer.setSize(window.innerWidth, window.innerHeight)
// Sun shadows are what stop the island reading as a painted hill: they give
// the canopy depth, sit the trunks on the sand, and turn a low sun into long
// rake across the beach. Phones get a smaller map over a tighter box rather
// than nothing — grass and terrain are excluded from casting there instead.
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
app.appendChild(renderer.domElement)

const post = createPostChain(renderer, { lowPower })
const sunForward = new THREE.Vector3()
const sunNdc = new THREE.Vector3()
post.setSize(window.innerWidth, window.innerHeight, renderer.getPixelRatio())

// Holds the frame rate by drawing the scene smaller and scaling it up. Off for
// film stills and for the screenshot scripts, which want every pixel and run
// on a software renderer that would talk it straight down to the minimum.
const startParams = new URLSearchParams(location.search)
let sceneScale = 1
let scaleChanged = false
const governor = createGovernor(
  (scale) => {
    sceneScale = scale
    scaleChanged = true
    post.setScale(scale)
  },
  {
    enabled:
      startParams.get('governor') === '1' ||
      (startParams.get('governor') !== '0' && !startParams.has('film') && !navigator.webdriver),
  },
)
/** Point sprites are sized in buffer pixels, so they follow the buffer when it shrinks. */
const spritePixelRatio = () => renderer.getPixelRatio() * sceneScale

const skyRig = createSky(scene, 30, 38, {
  shadows: true,
  shadowSize: lowPower ? 1024 : 2048,
  shadowExtent: lowPower ? 52 : 80,
})
scene.background = skyRig.horizonColor.clone()
const squall = createSquall(scene, lowPower)
const lightning = createLightning(scene, lowPower)
const rain = createRain(scene, lowPower)
const strikeDir = new THREE.Vector3()

const OCEAN_SIZE = lowPower ? 900 : 1400
const OCEAN_SEGMENTS = lowPower ? 150 : 300
const { mesh: ocean, material: oceanMat, follow, syncWaves } = createOcean({
  // Big enough that fog + radial rim fade eat the edge before a square shows
  size: OCEAN_SIZE,
  segments: OCEAN_SEGMENTS,
  detailOctaves: lowPower ? 2 : 4,
})
/** The sea mesh grows in whole steps with height (see frame): from a parachute it has to reach the horizon. */
let seaScale = 1
oceanMat.uniforms.uHorizonColor.value.copy(skyRig.horizonColor)
scene.add(ocean)

const swimmer = createSwimmer(camera)

const underwaterWorld = createUnderwaterWorld(scene, {
  waterColor: new THREE.Color('#0c5c6b'),
  sunDir: skyRig.sunDir,
  lowPower,
  // Circling the Wanderer's reef (the wreck sits at -38, -104)
  reefSchool: { x: -46, y: -12, z: -110, r: 15 },
})

// Placed dead ahead of the spawn heading, far enough out that the mast is a
// smudge on the horizon before it resolves into a ship
const wreck = createWreck(scene, { x: -38, z: -104, lowPower })

// Land, off the spawn heading's right shoulder and the better part of a
// kilometre out — far enough that it's haze and a shape. Nothing points at it:
// you either notice it on the horizon or you don't.
const island = createIsland(scene, {
  x: 980,
  z: -680,
  lowPower,
  bigScreen: quality().bigScreen,
  hazeColor: skyRig.horizonColor,
})
const sceneryReady = Promise.all([addRidge(island, lowPower), addPalms(island, lowPower)])

const footprints = createFootprints(scene, island.sandHeightAt, lowPower)
const gardens = createReefGardens(scene, island.meshHeightAt, lowPower)
const wading = createWading(scene, oceanMat, island.sandHeightAt, lowPower)

// The second wreck: a coaster stranded on the barrier reef beside the landing pass
const reefWreck = createReefWreck(scene, { heightAt: island.heightAt, lowPower })
const tidalCaves = createTidalCaves(scene, lowPower)
oceanMat.uniforms.uCavePool.value.copy(tidalCaves.chamberWater)

// Spar buoy ~a third of the way to the island — a mast in the haze so the
// crossing isn't wreck-or-island and nothing between.
const spar = createSparBuoy(scene, {
  x: -38 + (980 - -38) * 0.32,
  z: -104 + (-680 - -104) * 0.32,
  gridStep: OCEAN_SIZE / OCEAN_SEGMENTS,
})

// The island shelters its waterline: fully calm over the beach ring, the
// whole swell back a few hundred metres offshore. CPU and GPU both read it.
setShelter(island.centre.x, island.centre.z, 430, 800)
;(oceanMat.uniforms.uShelter.value as THREE.Vector4).set(
  island.centre.x,
  island.centre.z,
  430,
  800,
)
// Shallows: ankle-deep over the inner beach (~180 m), opaque deep blue again
// by ~300 m — so the wreck→island abyss past the shelf doesn't read as a
// turquoise bathtub from above.
;(oceanMat.uniforms.uShelf.value as THREE.Vector4).set(
  island.centre.x,
  island.centre.z,
  180,
  300,
)

// Real water depth over the island's own terrain grid — the shallows colour,
// the soft waterline and the surf lines all read it
oceanMat.uniforms.uSeabed.value = island.seabed.texture
oceanMat.uniforms.uTidalSteps.value = island.seabed.fine
;(oceanMat.uniforms.uSeabedRect.value as THREE.Vector4).copy(island.seabed.rect)
;(oceanMat.uniforms.uSeabedRange.value as THREE.Vector2).copy(island.seabed.range)

const shore = createShoreSurf(scene, {
  centre: island.centre,
  heightAt: island.heightAt,
  lowPower,
})

const collide = (p: { x: number; y: number; z: number }) => {
  wreck.resolve(p)
  reefWreck.resolve(p)
  island.resolve(p)
  gardens.resolve(p)
  tidalCaves.resolve(p)
}

// A diver under an overhang stands on the floor below them. A parachute
// approaching from above lands on the same rock's roof.
const groundAt = (x: number, z: number, fromY?: number) =>
  Math.max(island.heightAt(x, z), wreck.standAt(x, z), tidalCaves.floorAt(x, z, fromY))
/** True while the ground under you is the spire rather than the island. */
const onPerchAt = (x: number, z: number) => wreck.standAt(x, z) > island.heightAt(x, z)

const oceanAudio = createOceanAudio()
const sparSound = createSparSound(spar.group, oceanAudio.getWorldOutput)
let heave = 0
let prevSurfaceForAudio = Number.NaN

// ?depth=6&pitch=-0.2 spawns submerged, ?x=&z=&yaw= spawns somewhere specific —
// both handy when tuning the underwater look, the wreck, or the island.
// ?hour=18 starts at dusk, ?storm=1 locks a full squall, ?calm=1 a glass-off.
const params = new URLSearchParams(location.search)
const cast = params.get('cast')
if (cast !== null) {
  params.set('place', 'beach')
  params.set('chute', '0')
  if (!params.has('hour')) params.set('hour', '16.5')
  if (!params.has('storm')) params.set('storm', '0')
}
const startingPlace = readDestination(params.get('place'))
const num = (key: string, fallback: number) =>
  params.has(key) ? Number(params.get(key)) : fallback
const flyLift = import.meta.env.DEV ? num('fly', 0) : 0

const weatherPreset = params.get('weather')
const climate = createClimate({
  hour: num('hour', startingPlace === 'sunset' ? 17.95 : 8.65),
  weather: weatherPreset === 'storm' || weatherPreset === 'clear' ? weatherPreset : undefined,
  flashes: !reducedMotion && params.get('flashes') !== '0',
  storm: params.has('storm') ? Number(params.get('storm')) : undefined,
})
const openingClock = climate.getElapsed()
motionPreference.addEventListener('change', e => {
  if (e.matches) climate.setFlashes(false)
})

// The sea's slow breathing — seasons, glass-offs, and the set that carries you.
// Whispers attach after the HUD exists (see glassWhisper below).
let glassWhisper: ((text: string) => void) | null = null
const sea = createSeaState({
  onGlassOff: () => glassWhisper?.('The wind lets go of the water.'),
  onSwellUp: () => glassWhisper?.('The swell finds its shape again.'),
})
if (params.has('calm')) sea.pinCalm()

// ?film=1 is for shooting stills and fly-throughs of the real build (the
// homepage uses them): no labels, no hands, no drop, and a handle on
// window.__film to pin the time of day and put the camera anywhere from code.
//   __film.hour(17.6)                    set the clock and hold it there
//   __film.freeze(false)                 let the day run again
//   __film.camera(x, y, z, yaw, pitch)   hold the camera at a pose (y is height;
//                                        below the swell is underwater)
//   __film.release()                     hand the camera back to the swimmer
//   __film.hud(true)                     show the labels again
//   __film.frames                        frames drawn so far, to wait on
//   __film.ground(x, z)                  ground height there, for shots on land
// The sea, fish and weather keep moving while the camera is held.
const film = {
  on: params.has('film') || cast !== null,
  frozen: cast !== null,
  pose: null as null | { x: number; y: number; z: number; yaw: number; pitch: number },
  frames: 0,
  /** Re-capture the sky reflection on the next frame (the camera jumped). */
  freshEnv: false,
}
if (film.on) {
  document.body.classList.add('film')
  Object.assign(window, {
    __film: {
      camera(x: number, y: number, z: number, yaw = 0, pitch = 0) {
        // A jump of more than a few metres leaves the water reflecting the
        // sky as it was seen from the old spot until the next refresh
        const was = film.pose
        if (!was || Math.hypot(x - was.x, y - was.y, z - was.z) > 5) film.freshEnv = true
        film.pose = { x, y, z, yaw, pitch }
      },
      release() {
        film.pose = null
      },
      hour(h: number) {
        climate.setElapsed((((h % 24) + 24) % 24 / 24) * DAY_LENGTH)
        film.frozen = true
      },
      freeze(on = true) {
        film.frozen = on
      },
      hud(show: boolean) {
        document.body.classList.toggle('film', !show)
      },
      get frames() {
        return film.frames
      },
      /** Height of the ground (island or the spire) at a point, for placing a camera on land. */
      ground(x: number, z: number) {
        return groundAt(x, z)
      },
      /** Where the land animals are now, for framing them in a shot. */
      animals() {
        const at = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3()).toArray()
        return {
          tortoises: islandLife.tortoises.map((a) => at(a.built.root)),
          iguanas: islandLife.iguanas.map((a) => at(a.built.root)),
          flyingFoxes: islandLife.flyingFoxes.map((a) => at(a.built.root)),
          crabs: (island.crabs ?? []).map((a) => at(a.mesh)),
        }
      },
    },
  })
}

// Capture the sky (and clouds) into a cube map so the water reflects the real sky
const envRT = new THREE.WebGLCubeRenderTarget(lowPower ? 128 : 256)
envRT.texture.minFilter = THREE.LinearMipmapLinearFilter
envRT.texture.generateMipmaps = true
const envCam = new THREE.CubeCamera(1, 8000, envRT)
oceanMat.uniforms.uEnvMap.value = envRT.texture

// The same capture doubles as image-based light for every standard material in
// the scene. A hemisphere light can only say "sky above, ground below"; this
// carries the actual sun, the actual cloud deck, and the green bounce off the
// island, which is the difference between foliage that shades and foliage that
// silhouettes. three PMREM-filters it for us on `needsPMREMUpdate`.
scene.environment = envRT.texture
scene.environmentIntensity = 0.42

let glowProbeHide: THREE.Object3D | null = null

/** Draw into the probe with everything that must not be in it put away. */
function withProbeScene(draw: () => void, skyOnly = false) {
  // Just the sky and its clouds: enough for the first ambient light, and
  // only two shaders to wait for
  const putAway = skyOnly
    ? scene.children.filter((c) => {
        if (!c.visible || c === skyRig.sky || c === skyRig.clouds || c === squall.mesh) return false
        // Anything carrying a light stays (hiding a light rebuilds every shader)
        let lit = false
        c.traverse((o) => { if ((o as THREE.Light).isLight) lit = true })
        return !lit
      })
    : []
  for (const c of putAway) c.visible = false
  if (glowProbeHide) glowProbeHide.visible = false
  ocean.visible = false
  // A film shot has the body put away already, and it must stay that way
  const bodyWasHidden = swimmer.hidden
  swimmer.setHidden(true)
  // Feeding the cube map back into the shading of the objects being captured
  // would compound its own brightness every refresh
  const wasEnv = scene.environmentIntensity
  scene.environmentIntensity = 0
  // Six faces would otherwise re-render the shadow map six times for a probe
  // that never shows a shadow edge at cube-map resolution. The first capture
  // happens before any frame has drawn, though, and skipping it there would
  // leave every lit material sampling a shadow map that doesn't exist yet.
  renderer.shadowMap.autoUpdate = false
  if (!skyRig.sunLight.shadow.map) renderer.shadowMap.needsUpdate = true
  draw()
  renderer.shadowMap.autoUpdate = true
  scene.environmentIntensity = wasEnv
  if (glowProbeHide) glowProbeHide.visible = true
  ocean.visible = true
  if (!bodyWasHidden) swimmer.setHidden(false)
  for (const c of putAway) c.visible = true
}

/** All six faces at once: the first capture, and after a film camera jump. */
function captureEnv(skyOnly = false) {
  withProbeScene(() => {
    envCam.position.set(camera.position.x, Math.max(camera.position.y, 2), camera.position.z)
    envCam.update(renderer, scene)
  }, skyOnly)
  envRT.texture.needsPMREMUpdate = true
}

/**
 * One face of the probe. A refresh used to draw the world six more times
 * inside a single frame, which on built-in graphics froze the picture for a
 * fifth of a second every four; spread over six frames it is not felt. The
 * sky moves slowly enough that a cube half a second in the making shows no seam.
 */
function captureEnvFace(face: number) {
  withProbeScene(() => {
    if (face === 0) {
      envCam.position.set(camera.position.x, Math.max(camera.position.y, 2), camera.position.z)
      envCam.updateMatrixWorld()
    }
    const target = renderer.getRenderTarget()
    // Mipmaps once, with the last face, when all six are in
    const mipmaps = envRT.texture.generateMipmaps
    envRT.texture.generateMipmaps = mipmaps && face === 5
    renderer.setRenderTarget(envRT, face)
    renderer.render(scene, envCam.children[face] as THREE.Camera)
    envRT.texture.generateMipmaps = mipmaps
    renderer.setRenderTarget(target)
  })
  if (face === 5) envRT.texture.needsPMREMUpdate = true
}
/** The face the probe draws next; 6 when it is between refreshes. */
let envFace = 6
let reflectedStorm = 0
let reflectedElevation = 0

const player = createPlayer()
const floorBelowPlayer = (x: number, z: number) => groundAt(x, z, player.y + 0.10)
swimmer.setGroundSampler(floorBelowPlayer)

// The way in is a parachute drop onto the island (src/parachute.ts). Anything
// that asks for a specific place — ?x= ?z= ?yaw= ?pitch= ?depth=, the headless
// screenshot script, ?chute=0 — skips it and spawns in the water as before;
// ?chute=1 forces it, ?alt= sets the opening height.
const story = createStoryState()
/** A run that was over when the page was closed. Its card comes up again, on the beach and not over a new drop. */
const alreadyOver = !startingPlace && story.getState().ending !== null
const wantChute =
  params.get('chute') === '1' ||
  (params.get('chute') !== '0' && !startingPlace && !alreadyOver &&
    !navigator.webdriver &&
    !['x', 'z', 'yaw', 'pitch', 'depth', 'film'].some((k) => params.has(k)))
const chute = createParachute(scene)

// Where the drop starts and where the skip lands you. The cove is the one
// beach with a proper approach, so the run-in is straight down its axis from
// the open sea, high enough that the island is a shape and not yet a place.
const coveBeach = island.shore.length > 0 ? island.shore[0] : island.centre
const outward = new THREE.Vector2(coveBeach.x - island.centre.x, coveBeach.z - island.centre.z).normalize()
// At 10.5 m/s forward and 4.3 down, trim covers about 700 m before
// touchdown. The dry strip is 25 m seaward of the cove marker.
const runIn = 725
const chuteStart = {
  x: coveBeach.x + outward.x * runIn,
  z: coveBeach.z + outward.y * runIn,
  altitude: num('alt', 290),
  pitch: -0.204,
  // Facing the beach: forward is (-sin yaw, -cos yaw)
  yaw: Math.atan2(outward.x, outward.y),
}
let trimPitch = chuteStart.pitch
let followApproach = wantChute
const flyby = wantChute && chuteStart.altitude >= 200 && !reducedMotion && !film.on
  ? createFlyby(scene, chuteStart) : null

/** What you face when the drop is skipped. */
const skipLookAt = { x: reefWreck.group.position.x, z: reefWreck.group.position.z }

function spawn() {
  Object.assign(player, createPlayer())
  player.x = num('x', player.x)
  player.z = num('z', player.z)
  player.yaw = num('yaw', player.yaw)
  const depth = num('depth', 0)
  player.y = sampleOcean(player.x, player.z, 0).y + (depth > 0 ? -depth : 1.5)
  if (depth > 0) player.pitch = 0.5
  player.pitch = num('pitch', player.pitch)
  if (wantChute) chute.begin(player, chuteStart, 0)
}
spawn()

const input = createInputState()
const touch = createTouchControls(app, toggleStance)
// Sticks and swim buttons are for fingers; a keyboard and mouse don't need them
touch.setVisible(mobile)

const hud = createHud(app)
const arrival = createArrival(app, { drop: wantChute, touch: () => mobile, enabled: !film.on })
glassWhisper = hud.whisper
// Arrive gently: the world fades up out of the dark (the loading card's own
// fade, see start() at the foot of this file), and only then does one quiet
// line say how to move. After that the world speaks for itself.

// One way out of the drop for anyone who has seen it: land on the beach now
const skipChute = document.createElement('button')
skipChute.id = 'skip-chute'
skipChute.type = 'button'
skipChute.textContent = 'Begin on the beach'
skipChute.hidden = !wantChute
app.appendChild(skipChute)

/** Where you stand when the drop is skipped: the first dry sand seaward along the cove's axis. */
function landOnBeach(sunset = false) {
  let x = coveBeach.x
  let z = coveBeach.z
  for (let d = -30; d < 90; d += 1) {
    x = coveBeach.x + outward.x * d
    z = coveBeach.z + outward.y * d
    if (groundAt(x, z) < 2.2) break
  }
  player.x = x
  player.z = z
  player.mode = 'walk'
  player.y = groundAt(x, z) + 1.62
  player.vy = 0
  player.speed = 0
  player.fallFrom = null
  player.crouch = 0
  player.roll = 0
  // Keep the wreck to the left of centre with the leaning palms framing
  // it on the right. A portrait phone sees a narrower slice of the cove.
  const toWreck = Math.atan2(-(skipLookAt.x - x), -(skipLookAt.z - z))
  const portrait = THREE.MathUtils.smoothstep(1 / camera.aspect, 0.84, 1.9)
  player.yaw = toWreck - 0.13 - portrait * 0.13
  player.pitch = 0.026 + portrait * 0.08
  saidShore = true
  if (sunset) {
    player.yaw = 1.81 + portrait * 0.13
    player.pitch = 0.11 + portrait * 0.04
  } else hud.whisper('A ship lies broken on the reef.', true)
}
function cutAwayToBeach() {
  if (!chute.active) return
  heistIntro.skip()
  chute.cut()
  landOnBeach()
}
skipChute.addEventListener('click', cutAwayToBeach)
// Dev hook for scripts/chute-flight.mjs — fly the whole drop without rendering it
if (import.meta.env.DEV) {
  ;(window as unknown as Record<string, unknown>).__chute = { chute, player, camera, groundAt, input, chuteStart, coveBeach, outward }
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'Enter' && !(e.target as HTMLElement)?.closest?.('button')) cutAwayToBeach()
})

// First time out of the water, whichever way you managed it
let saidPerch = false
let saidShore = false

function landfall(onPerch: boolean) {
  if (onPerch) {
    if (saidPerch) return
    saidPerch = true
    hud.whisper('Warm rock under you, and the sea all around.')
    return
  }
  if (saidShore) return
  saidShore = true
  // Say what is actually there: the terrain paints rock where it is steep and
  // grass from a few metres up, the same split the footsteps make
  const h = island.heightAt(player.x, player.z)
  const fall = Math.hypot(
    island.heightAt(player.x + 2, player.z) - island.heightAt(player.x - 2, player.z),
    island.heightAt(player.x, player.z + 2) - island.heightAt(player.x, player.z - 2),
  )
  if (fall > 4) hud.whisper('Rough rock under your feet.')
  else if (h > 6) hud.whisper('Grass underfoot, and the sea behind you.')
  else hud.whisper('Soft sand underfoot.')
}

const beach = island.shore.length > 0 ? island.shore[0] : island.centre
const lagoon = createLagoonLife(scene, {
  beach, wreck: reefWreck.group.position, heightAt: island.heightAt, lowPower,
  gardens: gardens.schools, reefTop: gardens.top,
})
const littoral = createLittoral(scene, {
  hud,
  heightAt: island.heightAt,
  origin: { x: island.centre.x, z: island.centre.z },
  cove: { x: beach.x, z: beach.z },

  reefResolve: wreck.resolve,
  wreckOrigin: { x: wreck.group.position.x, z: wreck.group.position.z },
  lowPower,
})

const islandLife = createIslandLife(scene, {
  hud,
  island: { centre: island.centre, heightAt: island.heightAt, pools: island.pools },
  cove: beach,
  lowPower,
  pixelRatio: renderer.getPixelRatio(),
  onSeabirdCry: oceanAudio.playSeabirdCry,
})
glowProbeHide = islandLife.glowGroup

// Dolphins, turtles and rays — larger life to stop and watch
const creatures = createCreatures(scene, {
  reef: { home: gardens.schools[0], top: gardens.top },
  onSurfaceDisturb: islandLife.disturbWater,
  wreckCentre: wreck.group.position,
  wreckResolve: wreck.resolve,
  island: { centre: island.centre, heightAt: island.heightAt, resolve: island.resolve },
  cove: { x: beach.x, z: beach.z },

  lowPower,
  pixelRatio: renderer.getPixelRatio(),
})

// Humpback whale & calf, spotted eagle-ray squadron, blacktip reef sharks, and flying fish
const pelagic = createPelagicLife(scene, {
  onSurfaceDisturb: islandLife.disturbWater,
  hud,
  wreckCentre: wreck.group.position,
  wreckResolve: wreck.resolve,
  reefWreckPos: reefWreck.position,
  reefWreckResolve: reefWreck.resolve,
  island: { centre: island.centre, heightAt: island.heightAt, resolve: island.resolve },
  cove: beach,
  lowPower,
  pixelRatio: renderer.getPixelRatio(),
  onWhaleBlow: oceanAudio.playWhaleBlow,
  onWhaleSong: oceanAudio.playWhaleSong,

})

const desktop = bindKeyboardMouse(renderer.domElement, player, {
  enablePointerLock: () => !mobile && cast === null,
  onLockChange: (locked) => {
    document.body.classList.toggle('playing', locked)
    if (!locked) arrival.show(8)
  },
})

if (mobile) document.body.classList.add('playing')

const places = getTribePlaces(island, reefWreck.position, tidalCaves.entrance)
const campSmoke = createIslandSmoke(scene, places.campFire, lowPower)
if (film.on) campSmoke.setVisible(false)
const heistProps = createHeistProps(scene, {
  island,
  reefWreckPos: reefWreck.position,
  reefWreckStandAt: reefWreck.standAt,
  reefWreckYaw: reefWreck.yaw,
  wreckPos: wreck.group.position,
  wreckPerch: wreck.perch,
  wreckStandAt: wreck.standAt,
  tidalCaves,
  lowPower,
})
const brain = createNpcBrain(story)
const earpiece = createEarpiece()
if (wantChute) earpiece.falling()

function syncPropsFromStory() {
  const s = story.getState()
  if (s.bagState === 'stashed_caves') heistProps.bag.stashInCaves()
  else if (s.bagState === 'dropped') heistProps.bag.drop(places.landing)
  else heistProps.bag.pickUp()
  for (const id of ['salvage_compass', 'salvage_flare', 'radio_battery', 'spear'] as const) {
    const recovered =
      s.inventory.includes(id) ||
      (id === 'salvage_compass' && s.flags.salvagedCompass) ||
      (id === 'salvage_flare' && s.flags.salvagedFlare) ||
      (id === 'radio_battery' && s.flags.salvagedBattery)
    if (recovered) heistProps.pickUp(id)
  }
}
syncPropsFromStory()

let finale: ReturnType<typeof createFinale> | null = null
let prevEnding = story.getState().ending
story.subscribe((s) => {
  finale?.setReady(story.availableEndings())
  if (s.ending === 'burn_the_bag' && prevEnding !== 'burn_the_bag') {
    heistProps.bag.drop(places.campFire)
  }
  prevEnding = s.ending
})

let playerCrouched = false
function toggleStance() {
  if (chute.active || player.mode !== 'walk' || document.querySelector('dialog[open]')) return
  playerCrouched = !playerCrouched
  touch.setMode('walk', playerCrouched)
  arrival.dismiss()
}
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyC' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
  const target = e.target as HTMLElement | null
  if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return
  toggleStance()
})

let interactionUI: ReturnType<typeof createInteractionUI> | null = null
const tribe = createTribeSim(scene, {
  island,
  reefWreckPos: reefWreck.position,
  tidalCaves,
  lowPower,
  onWhisper: (text) => hud.whisper(text),
  onPlayerCaptured: () => {
    playerCrouched = false
    interactionUI?.capture()
  },
  // The sim narrates Kael's approach itself now (its far-notice lines, with its own gap between whispers),
  // so nothing is said here: a line from here used to land on top of them.
  onProximityEnter: () => {},
  // A look, a warning, a laugh: the islanders' few wordless sounds (islandSound exists by the first frame)
  onCue: (id, cue) => islandSound.cue(id, cue),
  onWork: (id, cue) => islandSound.work(id, cue),
  waterAt: (x, z, t) => sampleOcean(x, z, t).y,
  voiceLevel: (id): number => islandSound.voiceLevel(id),
})

/** Wads on the fire this run: the camp takes the first one differently from the third. */
let burns = story.getState().flags.burnedCash ? 1 : 0
const showEase = () => { for (const id of ['kael', 'tala', 'oru'] as const) tribe.setAtEase(id, atEase(story.getState(), id)) }
showEase()
story.subscribe(showEase)

const hearthRoof = createShelter(scene, places.campFire, tribe.layout.approachX, tribe.layout.approachZ, island.meshHeightAt, lowPower)
rain.setHearth(places.campFire)

// The camp fire, the islanders' feet and their voices, on the sea's own context and ambient bus.
// ?voices=0 drops the voices (and the spear knocks) to compare; ?tribesound=0 drops all of it.
const islandSound = createIslandSound({
  output: () => oceanAudio.getWorldOutput(),
  fire: heistProps.fire,
  firePos: places.campFire,
  npcs: tribe.npcs,
  heightAt: island.heightAt,
  rockAt: (x, z) => {
    const r = tidalCaves.floorAt(x, z)
    return Number.isFinite(r) && r > island.heightAt(x, z) - 0.05
  },
  lowPower,
  voices: params.get('voices') !== '0',
  enabled: params.get('tribesound') !== '0',
})

// How a run ends: played out in the world before the card comes up
finale = createFinale(app, scene, {
  island,
  places,
  reefWreck: { position: reefWreck.position, yaw: reefWreck.yaw },
  climate,
  npcs: tribe.npcs,
  seaAt: (x, z, t) => sampleOcean(x, z, t).y,
  groundAt,
  output: () => oceanAudio.getWorldOutput(),
  onCut: () => { film.freshEnv = true },
  lowPower,
  reducedMotion: () => reducedMotion,
  moon: { dir: skyRig.moonDir, body: skyRig.moon },
})
finale.setReady(story.availableEndings())
let finaleHeld = false

const heistIntro = createHeistIntro(app, {
  enabled: wantChute && !film.on,
  getAltitude: () => (chute.active ? chute.height : 0),
  onSkip: () => void oceanAudio.unlock(),
})

const timer = new THREE.Timer()
timer.connect(document)
let bubbleTimer = 0
let envTimer = 0
function travelTo(place: Destination) {
  touch.reset()
  heistIntro.skip()
  chute.cut()
  playerCrouched = false
  Object.assign(player, createPlayer(), { unlocked: document.pointerLockElement === renderer.domElement })
  prevSurfaceForAudio = Number.NaN
  heave = 0
  envTimer = 0
  if (place === 'fishing' || place === 'gathering' || place === 'shelter') {
    interactionUI?.setContext(null)
    const camp = place === 'shelter'
    const fish = place === 'fishing'
    const hour = camp ? 18.6 : fish ? 15.55 : 17.1
    climate.setElapsed((Math.floor(climate.getElapsed() / DAY_LENGTH) + hour / 24) * DAY_LENGTH)
    climate.setWeather(camp ? 'storm' : 'clear', true)
    tribe.startVisit(place)
    const { cavesEdge, gathering, approachX, approachZ, castYaw } = tribe.layout
    const point = camp ? places.campFire : fish ? cavesEdge : gathering
    const dx = camp ? approachX : fish ? -Math.sin(castYaw) : outward.x
    const dz = camp ? approachZ : fish ? -Math.cos(castYaw) : outward.y
    const narrow = window.innerWidth < window.innerHeight
    // Keep the leaning palm off Tala's face and leave room for the reply
    // above her when she stands up from the shell bed.
    const along = camp ? (narrow ? 5.85 : 4.9) : fish ? -.5 : .57
    const across = camp ? -.36 : (fish ? 3.1 : 2.64) + (narrow ? .55 : 0)
    player.x = point.x + dx * along + dz * across
    player.z = point.z + dz * along - dx * across
    player.y = groundAt(player.x, player.z) + 1.62
    player.mode = 'walk'
    const ax = point.x + dx * (fish ? .94 : 0) - player.x
    const az = point.z + dz * (fish ? .94 : 0) - player.z
    player.yaw = Math.atan2(-ax, -az)
    player.pitch = Math.atan2(groundAt(point.x, point.z) + (camp ? 1.18 : fish ? 1.1 : 1.15) - player.y, Math.hypot(ax, az))
    saidShore = true
    return
  }
  if (place === 'beach' || place === 'sunset') {
    landOnBeach(place === 'sunset')
    return
  }
  if (place === 'camp') {
    const dx = places.landing.x - places.campFire.x
    const dz = places.landing.z - places.campFire.z
    const baseAngle = Math.atan2(dz, dx)
    let cx = places.campFire.x + Math.cos(baseAngle) * 38
    let cz = places.campFire.z + Math.sin(baseAngle) * 38
    for (const offset of [0, 0.2, -0.2, 0.4, -0.4, 0.65, -0.65]) {
      const tx = places.campFire.x + Math.cos(baseAngle + offset) * 38
      const tz = places.campFire.z + Math.sin(baseAngle + offset) * 38
      const th = groundAt(tx, tz)
      if (th >= 0.8 && th < 16) {
        cx = tx
        cz = tz
        break
      }
    }
    player.x = cx
    player.z = cz
    player.mode = 'walk'
    player.y = groundAt(cx, cz) + 1.62
    player.yaw = Math.atan2(-(places.campFire.x - cx), -(places.campFire.z - cz))
    player.pitch = 0.02
    saidShore = true
    return
  }
  const spots = {
    // The lighter forest has a different stand of trees. Enter at the
    // opening between the root fans, facing along the clear aisle.
    forest: lowPower && !quality().bigScreen
      ? { x: 856, z: -607, yaw: 0.09, pitch: 0.14 }
      : { x: 860, z: -599, yaw: -0.30, pitch: 0.09 },
    lagoon: { x: 804, z: -437, yaw: -0.63, pitch: -0.16 },
    reef: reefEntry,
    wreck: { x: wreck.group.position.x + 14, z: wreck.group.position.z + 16, yaw: 0.72, pitch: -0.3 },
    // At the top of the one side of the Wanderer's rock that can be walked, facing her mast and the island
    rock: {
      x: THREE.MathUtils.lerp(wreck.perch.x, wreck.perchRamp.x, 0.26), z: THREE.MathUtils.lerp(wreck.perch.z, wreck.perchRamp.z, 0.26),
      yaw: Math.atan2(wreck.perchRamp.x - wreck.perch.x, wreck.perchRamp.z - wreck.perch.z), pitch: -0.16,
    },
    caves: tidalCaves.entrance,
  }
  Object.assign(player, spots[place])
  const seaY = sampleOcean(player.x, player.z, timer.getElapsed()).y
  if (place === 'reef') {
    player.mode = 'swim'
    player.y = Math.max(groundAt(player.x, player.z) + 1.62, -2.5)
  } else if (place === 'forest') {
    player.mode = 'walk'
    player.y = groundAt(player.x, player.z) + 1.62
  } else if (place === 'rock') {
    player.mode = 'walk'
    player.y = groundAt(player.x, player.z) + 1.62
    saidPerch = true
    hud.whisper('Bare rock, and the Wanderer’s mast. The sea leaves things up here.')
  } else {
    player.y = Math.max(groundAt(player.x, player.z) + 1.62, seaY + (place === 'wreck' ? -6 : 1.5))
    if (place === 'caves') hud.whisper('Six metres down, the pale channel forks. The left arch runs deeper.', true)
  }
}

const camForward = new THREE.Vector3()
const billOrigin = new THREE.Vector3()
const dropOrigin = new THREE.Vector3()
const playerPosVec = new THREE.Vector3()
/** How far off the middle of the view a spot is, left or right, in radians. */
function offView(p: { x: number; z: number }) {
  const turn = Math.atan2(-(p.x - player.x), -(p.z - player.z)) - player.yaw
  return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))
}
/** A thing and somebody are both within reach: is it the thing you mean? */
function handier(hit: Interactable, who: NpcId, distance: number) {
  if (hit.kind === 'campfire') {
    // They sit round it, so go by where you are looking, and then by how close you have come to the fire
    const fire = offView(places.campFire), them = offView(tribe.npcs.find((n) => n.id === who)!.rig.root.position)
    return hit.distance < 3.4 && (fire < them - 0.35 || (hit.distance < 2.3 && fire < them + 0.35))
  }
  // Something lying at your feet can be picked up whoever is standing by
  return hit.kind === 'totem' ? hit.distance < 3.4 && hit.distance < distance - 0.3 : hit.distance < 3
}
const tribePlayer: TribePlayerState = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, crouched: false, mode: 'walk' }

// Mount interactionUI before createWorldControls so its KeyG guard protects Speak/Ask input.
interactionUI = film.on ? null : createInteractionUI(app, {
  story,
  brain,
  onGesture(gesture) {
    tribe.playerGesture(gesture)
    if (gesture === 'crouch') playerCrouched = true
    else if (gesture === 'empty_hands' || gesture === 'back_away') playerCrouched = false
    else if (gesture === 'offer_cash') {
      camera.getWorldDirection(camForward)
      billOrigin.copy(camera.position).addScaledVector(camForward, 1.1)
      heistProps.burstCashBills(billOrigin, 18)
    } else if (gesture === 'drop_bag') {
      const floor = groundAt(player.x, player.z)
      const seaY = sampleOcean(player.x, player.z, timer.getElapsed()).y
      dropOrigin.set(player.x, Math.max(floor, seaY), player.z)
      heistProps.bag.drop(dropOrigin)
    }
  },
  onDecision(decision, gesture) {
    tribe.applyAiDecision(decision.npcId, decision.action, decision.pose, spokenLine(decision.caption, decision.utterance), gesture)
    if (decision.action === 'scoff_at_cash') {
      const npc = tribe.npcs.find((n) => n.id === decision.npcId)
      if (npc) {
        billOrigin.copy(npc.rig.root.position)
        billOrigin.y += 1.25
        heistProps.burstCashBills(billOrigin, 10)
      }
    }
  },
  onWorldAction(ctx) {
    if (ctx.kind === 'salvage') heistProps.pickUp(ctx.item)
    else if (ctx.kind === 'cave') {
      if (story.getState().bagState === 'stashed_caves') heistProps.bag.stashInCaves()
      else heistProps.bag.pickUp()
    } else if (ctx.kind === 'dropped_bag') heistProps.bag.pickUp()
    else if (ctx.kind === 'campfire') {
      heistProps.burnCashBills(places.campFire, 24)
      tribe.witness({ kind: 'burn', count: ++burns, x: places.campFire.x, z: places.campFire.z })
    }
  },
  onEnding(id, done) {
    if (!finale) return done()
    playerCrouched = false
    hud.clear()
    finale.play(id, story.getState(), done)
  },
  onWashAshore() {
    finale?.end()
    playerCrouched = false
    tribe.resetEncounters()
    earpiece.reset()
    prevSurfaceForAudio = Number.NaN
    heave = 0
    envTimer = 0
    chute.cut()
    landOnBeach()
    syncPropsFromStory()
  },
  onFreshDrop() {
    finale?.end()
    burns = 0
    playerCrouched = false
    tribe.resetEncounters()
    heistProps.resetProps()
    earpiece.reset()
    earpiece.falling()
    // A new run is a new morning
    climate.setElapsed(openingClock)
    saidShore = false
    saidPerch = false
    firstDive = false
    prevSurfaceForAudio = Number.NaN
    heave = 0
    envTimer = 0
    Object.assign(player, createPlayer(), { unlocked: document.pointerLockElement === renderer.domElement })
    chute.begin(player, chuteStart, timer.getElapsed())
    trimPitch = chuteStart.pitch
    followApproach = true
    skipChute.hidden = false
    hud.whisper('New drop. Same soggy duffel.', true)
  },
})

let tracking = false
const trackingCamera = new THREE.PerspectiveCamera(41, camera.aspect, 0.05, camera.far)
trackingCamera.layers.enable(DETAIL_LAYER)
const cameraTarget = new THREE.Vector3()
const worldControls = film.on ? null : createWorldControls(app, {
  touch,
  climate,
  setTracking: on => {
    tracking = on
    arrival.dismiss()
  },
  getMinutes: () => Math.floor(climate.state.dayPhase * 1440),
  setMinutes: (minutes) => {
    const day = Math.floor(climate.getElapsed() / DAY_LENGTH)
    climate.setElapsed((day + minutes / 1440) * DAY_LENGTH)
    envTimer = 0
  },
  travelTo,
})
if (startingPlace && !wantChute) travelTo(startingPlace)
else if (alreadyOver && !wantChute) landOnBeach()
function portraitStage() {
  // Clear of the driftwood near the landing point, with the wreck over the shoulder.
  const x = player.x + outward.y * 5.8
  const z = player.z - outward.x * 5.8
  island.terrain.updateWorldMatrix(true, false)
  const sand = new THREE.Raycaster(new THREE.Vector3(x, 8, z), new THREE.Vector3(0, -1, 0))
    .intersectObject(island.terrain, false)[0]
  const normal = sand?.face?.normal ?? new THREE.Vector3(0, 1, 0)
  return { x, z, yaw: Math.atan2(x - skipLookAt.x, z - skipLookAt.z),
    ground: sand?.point.y ?? island.heightAt(x, z), normal }
}
const portraits = cast === null ? null : createIslanders(app, scene, tribe.npcs,
  portraitStage(), cast, islandSound, () => void oceanAudio.unlock())
if (portraits) film.pose = portraits.shot

// Dev-only handle, for poking at state from the console or a headless run
if (import.meta.env.DEV) {
  Object.assign(window, {
    ww: {
      player,
      camera,
      renderer,
      post,
      scene,
      oceanMat,
      wading,
      island,
      wreck,
      climate,
      sea,
      shore,
      littoral,
      creatures,
      pelagic,
      islandLife,
      lagoon,
      gardens,
      tidalCaves,
      sky: skyRig,
      underwater: underwaterWorld,
      quality: quality(),
      governor,
      places,
      heistProps,
      tribe,
      story,
      brain,
      earpiece,
      interactionUI,
      campSmoke,
      heistIntro,
      finale,
      audio: oceanAudio,
      islandSound,
    },
  })
  // Auditions and taps for the islanders' sound (shots/sound scripts); never in a build
  void import('./tribe/tribe-sound-dev').then((m) => {
    ;(window as unknown as { ww: Record<string, unknown> }).ww.soundDev = m.createSoundDev(oceanAudio, islandSound)
  })
}
const idleInput = createInputState()
let inDialog = false
const SEA_FAR_TINT = new THREE.Color(0.55, 0.68, 0.8)
const seaFarHigh = new THREE.Color()

function spawnBubble() {
  const b = document.createElement('span')
  b.className = 'bubble'
  b.style.left = `${20 + Math.random() * 60}%`
  b.style.bottom = `${8 + Math.random() * 20}%`
  b.style.setProperty('--s', `${0.35 + Math.random() * 0.9}`)
  b.style.setProperty('--d', `${1.8 + Math.random() * 2.2}s`)
  bubblesLayer.appendChild(b)
  window.setTimeout(() => b.remove(), 4200)
}

// The long lens at the top of the glide puts the ridge and reef in the
// same shot. Widen it progressively before the player needs to land.
let walkingFov = 66
let approachFov = 46
function setLens() {
  const glide = chute.active && !film.pose && !reducedMotion
    ? THREE.MathUtils.smoothstep(player.y, 86, 265) : 0
  const lens = portraits ? 30 : finaleHeld && finale ? finale.shot.fov : THREE.MathUtils.lerp(walkingFov, approachFov, glide)
  if (Math.abs(camera.fov - lens) > 0.0001) {
    camera.fov = lens
    camera.updateProjectionMatrix()
  }
}

function applyView() {
  const aspect = window.innerWidth / window.innerHeight
  camera.aspect = aspect
  const needed = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(74) / 2) / aspect)
  walkingFov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(needed), 66, 96)
  const fit = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(47) / 2) / aspect)
  approachFov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(fit), 42, 100)
  setLens()
  camera.updateProjectionMatrix()
}

function onResize() {
  mobile = preferTouchUI()
  touch.setVisible(mobile)
  document.body.classList.toggle('playing', mobile || document.pointerLockElement === renderer.domElement)
  applyView()
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, pixelRatioCap))
  renderer.setSize(window.innerWidth, window.innerHeight)
  post.setSize(window.innerWidth, window.innerHeight, renderer.getPixelRatio())
  scaleChanged = true
}
window.addEventListener('resize', onResize)
applyView()

app.addEventListener(
  'touchmove',
  (e) => {
    if ((e.target as HTMLElement).closest('#touch-controls')) e.preventDefault()
  },
  { passive: false },
)

/**
 * Opt geometry into the shadow pass.
 *
 * Only lit materials qualify: the sky dome, the cloud shell, the ocean and the
 * particle layers are all hand-written shaders that would either cast a
 * planet-sized shadow or cost a depth pass for nothing. The swimmer's own body
 * is parented to the camera and opts out by hand — a first-person torso throws
 * a shadow that reads as a second person standing behind you.
 *
 * New geometry appears as you build, so this re-runs on a slow tick rather
 * than only at startup.
 */
function markShadowCasters(root: THREE.Object3D) {
  root.traverse((obj) => {
    // `traverse` walks children regardless of what the callback returns, so an
    // opted-out root has to disqualify its subtree explicitly
    if (obj.parent?.userData.noShadow) obj.userData.noShadow = true
    if (obj.userData.noShadow) return
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh || obj.userData.shadowChecked) return
    obj.userData.shadowChecked = true
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    const lit = (mat as THREE.MeshStandardMaterial | undefined)?.isMeshStandardMaterial
    if (!lit) return
    mesh.receiveShadow = true
    mesh.castShadow = !obj.userData.noCast
  })
}
swimmer.rig.userData.noShadow = true
// Grass and the terrain shell are the two heaviest things on the island, and
// between them they're most of the depth pass. On a phone they still take
// shadow but stop giving it: a hill's own shadow needs a wider frustum than
// the phone gets anyway, and grass shadows don't survive a 1024 map.
if (lowPower) {
  island.terrain.userData.noCast = true
  for (const obj of island.group.children) {
    const mesh = obj as THREE.Mesh
    // Heavy layers are cut into cells (island.ts), so the test is the layer's size, not the cell's
    const verts = (obj.userData.layerVerts as number | undefined) ?? mesh.geometry?.attributes.position?.count ?? 0
    if (mesh.isMesh && verts > 40000) {
      obj.userData.noCast = true
    }
  }
}
markShadowCasters(scene)
let shadowScanTimer = 0

// Dancing sunlight on the seabed, the wreck and the island shelf
// Cumulus under the parachute and the climb (fade in above ~60 m)
const lowClouds = createLowClouds(scene, island.centre, lowPower)

const caustics = createCaustics(skyRig.sunDir)
caustics.apply(wreck.group)
caustics.apply(reefWreck.group)
caustics.apply(tidalCaves.mesh)
caustics.apply(island.terrain)
caustics.apply(gardens.group)
caustics.apply(creatures.group)
caustics.apply(pelagic.group)

const keyLight = new THREE.Color()
// Clear tropical water: bright aqua in the shallows, deepening to ink-blue
const shallowTint = new THREE.Color('#1598ae')
const deepTint = new THREE.Color('#05324d')
const nightWater = new THREE.Color('#020c14')
const waterTint = new THREE.Color()
const oceanDayDeep = new THREE.Color('#031d2b')
const oceanDayShallow = new THREE.Color('#12718c')
const oceanNightDeep = new THREE.Color('#020d18')
const oceanNightShallow = new THREE.Color('#0a2c44')
const moonColor = new THREE.Color('#9fb8ea')
const oceanStormShallow = new THREE.Color('#1a3a48')
const duskLift = new THREE.Color(0.16, 0.09, 0.05)
const duskGain = new THREE.Color(1, 0.86, 0.7)
const stormGain = new THREE.Color(0.86, 0.9, 0.95)
const underHemiSky = new THREE.Color('#6fc6d8')
const underHemiNight = new THREE.Color('#1a3a48')
const reefMoon = new THREE.Color('#469cce')

/** The moment the feet arrive. The controller takes over from the next frame. */
function touchdown(td: { kind: 'land' | 'sea'; sink: number }) {
  hud.clear()
  if (td.kind === 'sea') hud.whisper('Splashdown. The canopy settles on the water behind you.')
  else if (td.sink < 1.6) hud.whisper('A soft landing.')
  else if (td.sink < 3.2) hud.whisper('Firm, but you stay on your feet.')
  else hud.whisper('A hard landing. You walk it off.')
}

let diveControls = false
let firstDive = false

function frame() {
  timer.update()
  const frameSeconds = timer.getDelta()
  const dt = Math.min(frameSeconds, 0.05)
  const t = timer.getElapsed()
  governor.update(frameSeconds)
  if (scaleChanged) {
    scaleChanged = false
    // Sprays, plankton and fireflies are point sprites sized in buffer pixels
    const ratio = spritePixelRatio()
    islandLife.setPixelRatio(ratio)
    scene.traverse((obj) => {
      const uniform = ((obj as THREE.Points).material as THREE.ShaderMaterial | undefined)?.uniforms?.uPixelRatio
      if (uniform) uniform.value = ratio
    })
  }

  const weather = climate.update(film.frozen ? 0 : dt)
  oceanMat.uniforms.uDaylight.value = weather.daylight
  // Stone, wood and steel carry the sky's light in shade; it follows the sky down
  setSkyFill(weather.daylight)
  applyStormToWaves(weather.storm)
  syncWaves()
  // The sea breathes under the squalls — glass-offs oil the chop down, and
  // they only come while the sky is settled. Storm raises the set.
  sea.setFair(weather.fair)
  sea.setStorm(weather.storm)
  sea.update(dt, climate.getElapsed())
  oceanState.tide = weather.tide
  oceanAudio.setSeaWeight(sea.weight)

  touch.apply(input)
  desktop.mergeKeys(input)
  if (portraits || finale?.active || worldControls?.open || document.querySelector('dialog[open]')) {
    if (!inDialog) {
      touch.reset()
      desktop.clearKeys()
    }
    Object.assign(input, idleInput)
    inDialog = true
  } else inDialog = false
  // Any keyboard use unlocks the audio context (WASD before click)
  if (
    input.moveForward ||
    input.moveStrafe ||
    input.lookDeltaX ||
    input.lookDeltaY ||
    input.rise ||
    input.dive
  ) {
    void oceanAudio.unlock()
  }

  // The sea's set carries you gently between strokes — softened in the
  // island's lee so the beach isn't a treadmill
  const lee = 1 - shelterAt(player.x, player.z) * 0.9
  const drift = {
    x: sea.current.x * lee,
    z: sea.current.z * lee,
  }
  if (chute.active || player.mode !== 'walk') playerCrouched = false
  const bagMods = heistProps.getMovementModifiers()
  // Looking around under the canopy is independent of steering it.
  if (chute.active) {
    applyTouchLook(player, input)
    // Ease the pilot's gaze from the distant reef to the treeline by the
    // time the sand reaches their feet. Any user look takes over for good.
    if (player.pitch !== trimPitch || Math.abs(input.lookDeltaX) > .01 ||
        Math.abs(player.yaw - chuteStart.yaw) > .002 || reducedMotion || film.on) followApproach = false
    if (followApproach) {
      trimPitch = THREE.MathUtils.lerp(.145, chuteStart.pitch, THREE.MathUtils.smoothstep(player.y, 7, 65))
      player.pitch = trimPitch
    }
  }
  const flight = chute.update(dt, t, player, camera, input, groundAt)
  if (flight?.touchdown) touchdown(flight.touchdown)
  // A gentle kick lets the diver stop beside a colony without floating back
  // up. Surface strokes keep their usual pace all the way across the lagoon.
  const reefDive = gardens.proximity(player.x, player.z)
  const view: PlayerFrame = flight ? flight.frame : updatePlayer(
    player, camera, input, dt, t, collide, floorBelowPlayer, drift,
    reefDive > 0.95 || tidalCaves.inGallery(player.x, player.y, player.z),
    { ...bagMods, crouched: playerCrouched,
      swimSpeedMult: (bagMods.swimSpeedMult ?? 1) * (1 - 0.46 * reefDive * player.submersion) },
  )
  // Retain the physical sea but honour a request for a steady head and horizon.
  if (reducedMotion && !film.pose) {
    camera.rotation.z = 0
    camera.position.set(player.x, player.y, player.z)
    camera.rotation.x = player.pitch
  }
  chute.animate(dt, weather.daylight)
  flyby?.(dt, chute.active && !reducedMotion)
  setLens()
  // The wind in the lines, for the sound
  oceanAudio.setWindRush(chute.rush)
  skipChute.hidden = !chute.active
  // ?fly=120 lifts the eye that many metres above the swimmer — a drone view
  // for judging the island's shape. Dev only; the swimmer stays below.
  if (flyLift) camera.position.y += flyLift
  portraits?.update(dt, t, camera.aspect)
  finale?.update(dt, t, weather, camera.aspect)
  if (finale && finale.active !== finaleHeld) {
    finaleHeld = finale.active
    film.pose = finaleHeld ? finale.shot : null
    swimmer.setHidden(finaleHeld)
  }
  if (finaleHeld) setLens()
  if (film.pose) {
    // The swimmer goes where the camera is, so the sea, the island's detail
    // and the sound all centre on the shot
    const p = film.pose
    player.x = p.x
    player.z = p.z
    camera.position.set(p.x, p.y, p.z)
    camera.rotation.set(p.pitch, p.yaw, finaleHeld && finale ? finale.shot.roll : 0, 'YXZ')
    const sy = sampleOcean(p.x, p.z, t).y
    const under = p.y < sy
    Object.assign(view, {
      underwater: under,
      surfaceY: sy,
      depth: Math.max(0, sy - p.y),
      submersion: under ? 1 : 0,
      walking: false,
      groundY: -Infinity,
      fallLanded: 0,
      moving: 0,
      effort: 0,
    })
  }
  const { underwater, surfaceY, depth } = view
  const chamber = tidalCaves.chamberPresence(camera.position)
  if (depth > 1) diveControls = true
  else if (depth < 0.25) diveControls = false
  // A wave over a crouched head mustn't take away the Stand button.
  const travelMode = chute.active ? 'glide' : view.walking ? 'walk' : 'swim'
  if (!view.walking) playerCrouched = false
  touch.setMode(travelMode, playerCrouched)
  heistIntro.update(dt)
  if (!heistIntro.playing) {
    const moving = Math.abs(input.moveForward) + Math.abs(input.moveStrafe) > 0.1 || input.rise || input.dive
    arrival.update(dt, travelMode === 'swim' && diveControls ? 'dive' : travelMode, moving)
  }
  if (!firstDive && depth > 1.5 && !film.on) {
    firstDive = true
    hud.whisper(reefDive > 0.95 ? 'Swim slowly. The shoal will part.' : 'The swell goes quiet above you.')
  }

  // Ashore and on dry ground — wading the shallows still counts as in the sea
  const onLand = view.walking && view.groundY > 0.3
  const onPerch = onLand && onPerchAt(player.x, player.z)
  if (onLand) landfall(onPerch)

  if (Number.isNaN(prevSurfaceForAudio)) prevSurfaceForAudio = surfaceY
  heave = THREE.MathUtils.damp(heave, surfaceY - prevSurfaceForAudio, 6, dt)
  prevSurfaceForAudio = surfaceY

  // Shore proximity: soft falloff from the nearest beach point so the lap
  // lives at the waterline and dies inland / offshore.
  let shoreNear = 0
  if (island.shore.length > 0) {
    let best = Infinity
    for (const s of island.shore) {
      const d = Math.hypot(player.x - s.x, player.z - s.z)
      if (d < best) best = d
    }
    shoreNear = THREE.MathUtils.clamp(1 - best / 28, 0, 1)
    shoreNear *= shoreNear
  }
  // Wading the shelf also counts even without a planted palm nearby
  if (view.walking && view.groundY > -0.2 && view.groundY < 1.2) {
    shoreNear = Math.max(shoreNear, THREE.MathUtils.clamp(1 - Math.abs(view.groundY - 0.15) / 1.1, 0, 1))
  }

  let groundKind: AudioGround = 'water'
  if (view.walking) {
    if (onPerch) groundKind = 'rock'
    else if (view.groundY < oceanState.tide + 0.55) groundKind = 'wet-sand'
    else if (view.groundY < 2.6) groundKind = 'sand'
    else if (view.groundY < 48) groundKind = 'scrub'
    else groundKind = 'rock'
  }

  const allowSteps = !chute.active && !film.pose && !heistIntro.playing && chamber < 0.1
  footprints.update(dt, t, player, view, groundKind, weather.rain, allowSteps)
  wading.update(dt, t, player, view, allowSteps && !onPerch)

  oceanAudio.update({
    dt,
    submersion: view.submersion,
    depth,
    heave,
    storm: weather.storm,
    rain: weather.rain,
    shore: shoreNear,
    onLand,
    mode: player.mode,
    walking: view.walking,
    moving: view.moving,
    speed: view.speed,
    stroke: view.stroke,
    ground: groundKind,
    grounded: player.fallFrom === null,
    waterDepth: Math.max(0, view.surfaceY - view.groundY),
    chamber,
    lightning: weather.lightning,
    thunder: weather.thunder,
    thunderPan: weather.thunder ? Math.sin(camera.rotation.y - weather.strikeYaw) : 0,
    thunderDistance: weather.strikeDistance,
    daylight: weather.daylight,
  })
  // Pointer-lock / first click also unlocks audio in case the global listeners missed it
  if (document.pointerLockElement) void oceanAudio.unlock()

  const showDiver = tracking && !chute.active
  swimmer.update(dt, t, view, player.pitch + player.viewPitch, player.roll, showDiver, player.crouch)
  if (film.on || finaleHeld) swimmer.setHidden(true)

  skyRig.update(t, weather)
  // A scene by moonlight asks for a longer exposure and a stronger key
  if (finaleHeld && finale) skyRig.sunLight.intensity *= finale.shot.key ?? 1
  // Low morning sunlight still reaches the ridge while the coves are in
  // blue skylight. The effect fades in a squall or as the sun climbs.
  const grazing = weather.daylight * (1 - weather.storm) *
    (1 - THREE.MathUtils.smoothstep(weather.sunElevation, 19, 44))
  skyRig.sunLight.intensity *= 1 + 0.38 * grazing
  skyRig.sunLight.color.g *= 1 - 0.045 * grazing
  skyRig.sunLight.color.b *= 1 - 0.14 * grazing
  // Keep every sky layer centred on the eye — an XZ-only follow left the
  // Preetham box a couple of metres low and one face could read as a slab.
  const cx = camera.position.x
  const cy = camera.position.y
  const cz = camera.position.z
  skyRig.sky.position.set(cx, cy, cz)
  skyRig.clouds.position.set(cx, cy, cz)
  skyRig.stars.position.set(cx, cy, cz)
  skyRig.milky.position.set(cx, cy, cz)
  // Moon rides with the camera origin; its local offset is set in createSky
  skyRig.moon.position.set(
    cx + skyRig.moon.userData.ox,
    cy + skyRig.moon.userData.oy,
    cz + skyRig.moon.userData.oz,
  )
  // A heavy sea carries more cloud; a glass-off opens the sky up — on top of
  // whatever the squall clock is already doing
  const cover = skyRig.clouds.material as THREE.ShaderMaterial
  cover.uniforms.uCover.value = THREE.MathUtils.clamp(
    cover.uniforms.uCover.value + (0.5 - sea.weight) * 0.14,
    0.1,
    0.7,
  )
  // From a parachute the sea has to run out to the horizon, or the strip beyond
  // the mesh shows as a flat white plane. The mesh grows with height in whole
  // steps (a continuous scale would shimmer its vertices); the waves live in
  // world space, so scaling x and z changes nothing but how far it reaches.
  const seaWant = THREE.MathUtils.clamp(1 + (camera.position.y - 25) / 55, 1, 5)
  if (seaWant > seaScale + 0.6) seaScale++
  else if (seaWant < seaScale - 0.6) seaScale--
  ocean.scale.set(seaScale, 1, seaScale)
  oceanMat.uniforms.uHalfExtent.value = OCEAN_SIZE * 0.5 * seaScale
  // How coarse the sea's grid is about to be, as a smooth number: the shader
  // lets go of each wave train before the mesh steps to a size that cannot
  // hold it, so the step itself shows nothing. 1 up to 25 m (the sea from the
  // beach and the low hills is untouched), 2 where the mesh first doubles.
  const eyeHeight = camera.position.y
  oceanMat.uniforms.uBand.value = Math.max(
    seaScale,
    eyeHeight < 58 ? 1 + THREE.MathUtils.smoothstep(eyeHeight, 25, 58) : (eyeHeight + 52) / 55,
  )
  follow(camera.position.x, camera.position.z)
  // follow() snaps to the unscaled vertex spacing; the grid is coarser now
  const seaStep = (OCEAN_SIZE / OCEAN_SEGMENTS) * seaScale
  ocean.position.x = Math.round(camera.position.x / seaStep) * seaStep
  ocean.position.z = Math.round(camera.position.z / seaStep) * seaStep
  // A dead calm looks like a screenshot, so the trade wind never quite stops;
  // a squall roughly triples it.
  // The leaf backlight has to fade with the sun, and `sunLight.color` is only
  // a hue — the strength lives in its intensity
  keyLight.copy(skyRig.sunLight.color).multiplyScalar(Math.min(1.7, skyRig.sunLight.intensity * 0.3))
  island.setWeather(
    t,
    0.45 + sea.weight * 0.35 + weather.storm * 1.5,
    // Cloud shade needs a sun to block. Under a squall the deck is unbroken,
    // so there are no bands left to cast — everything is in shade already.
    weather.daylight * (0.55 - weather.storm * 0.45),
    skyRig.sunDir,
    keyLight,
    oceanState.tide,
  )

  oceanMat.uniforms.uTime.value = t
  oceanMat.uniforms.uRain.value = weather.rain
  // From height the sea is too coarse a grid to carry the short waves (they
  // alias into a honeycomb), and a real one looks calmer from up there anyway
  oceanMat.uniforms.uAmp.value = oceanState.amp * (1 - 0.6 * THREE.MathUtils.smoothstep(camera.position.y, 40, 170))
  oceanMat.uniforms.uTide.value = oceanState.tide
  oceanMat.uniforms.uCameraPos.value.copy(camera.position)
  // Once the sun is down the sea catches the moon instead, laying a silver
  // path of glitter across the water
  const moonlit = weather.sunElevation < -3
  oceanMat.uniforms.uSunDir.value.copy(moonlit ? skyRig.moonDir : skyRig.sunDir)
  oceanMat.uniforms.uSolarDir.value.copy(skyRig.sunDir)
  oceanMat.uniforms.uHorizonColor.value.copy(skyRig.horizonColor)
  oceanMat.uniforms.uUnderwater.value = underwater ? 1 : 0
  // From the air the sea writes depth, so a near crest hides the trough behind
  // it — one transparent mesh can't sort its own triangles, and without this a
  // steep swell drew the far side of a wave over the near one in jagged teeth.
  // Underwater it stays off, so everything above shows through Snell's window.
  oceanMat.depthWrite = !underwater
  oceanMat.uniforms.uSunColor.value
    .setRGB(1, 0.95, 0.85)
    .lerp(moonColor, 1 - weather.daylight)
    .multiplyScalar(moonlit ? 1 - weather.storm * 0.8 : 1)
  // Body colour used to stay noon-teal after dark, and night exposure is
  // *higher* than midday — the shelf glowed like a pool. Walk it down with
  // the sky, and grey it a little when a front is in.
  const nightMix = 1 - weather.daylight
  oceanMat.uniforms.uDeepColor.value.copy(oceanDayDeep).lerp(oceanNightDeep, nightMix)
  oceanMat.uniforms.uShallowColor.value
    .copy(oceanDayShallow)
    .lerp(oceanNightShallow, nightMix)
    .lerp(oceanStormShallow, weather.storm * 0.4)

  // The deeper you go, the tighter and darker the water closes in.
  // Glass-offs clear the murk a touch — the dive window you can see as well as feel.
  // Over the wreck→island abyss the column itself darkens the water when you
  // look down, even before you've descended the full twenty-odd metres.
  const diveMurk = Math.min(1, depth / 24) * (sea.glassy ? 0.7 : 1)
  const seabed = island.heightAt(player.x, player.z)
  const column = Math.max(0, oceanState.tide - seabed)
  const abyssMurk = Math.min(1, Math.max(0, (column - 22) / 30))
  const lookDown = THREE.MathUtils.clamp((-player.pitch - 0.12) / 0.75, 0, 1)
  const murk = Math.min(
    1,
    Math.max(diveMurk, underwater ? abyssMurk * (0.35 + lookDown * 0.65) : 0),
  )
  underFog.density =
    0.012 + murk * 0.024 + abyssMurk * lookDown * 0.018 + (1 - weather.daylight) * 0.01
  // Suspended plankton softens the far bank while leaving the near coral clear.
  if (underwater) underFog.density += reefDive * 0.048
  waterTint.copy(shallowTint).lerp(deepTint, murk)
  waterTint.lerp(nightWater, (1 - weather.daylight) * 0.55)
  // Fog has to track the tint or distant geometry fades to the wrong colour and
  // reads as a flat cutout against the water instead of dissolving into it
  underFog.color.copy(waterTint)
  oceanMat.uniforms.uUnderColor.value.copy(waterTint)

  airFog.color.copy(skyRig.horizonColor)
  airFog.density = 0.0045 + weather.storm * 0.0035 + (1 - weather.daylight) * 0.002
  // Haze lies low over the sea. Looking down from the canopy or the climb, most
  // of the air between you and the island is above it, and at sea-level
  // density the whole drop was a white wash
  const hazeThin = THREE.MathUtils.smoothstep(camera.position.y, 25, 220)
  // At 900 m the old exponential fog replaced half the forest colour
  // with the sky. Keep a veil in front of the peak, clear the near shore.
  const dryAir = THREE.MathUtils.smoothstep(eyeHeight, 12, 185) * (1 - weather.storm * 0.49)
  airFog.density *= 1 - 0.865 * dryAir
  // The island uses a custom atmosphere even on the submerged sand.
  if (underwater) island.setHaze(waterTint, 1, underFog.density)
  else island.setHaze(skyRig.horizonColor, 1 - 0.798 * dryAir)
  // Matches the ocean's own far colour at this height (ocean.ts)
  skyRig.seaFar
    .copy(skyRig.horizonColor)
    .multiplyScalar(0.85)
    .lerp(seaFarHigh.copy(skyRig.horizonColor).multiply(SEA_FAR_TINT), hazeThin)

  scene.fog = underwater ? underFog : airFog
  scene.background = underwater ? waterTint : skyRig.horizonColor
  // Exposure lives in the post chain now: nothing inside the scene tone-maps
  // any more, so the renderer's own setting would never be read.
  // Stops come off as the light goes up, the way they would on a camera. The
  // key is nine times what it used to be at noon, so midday now needs the
  // shortest exposure of the day and a moonlit night the longest.
  post.grade.exposure = underwater
    ? 0.92 - murk * 0.2 - (1 - weather.daylight) * 0.14
    : 1.35 - weather.daylight * 0.4 + weather.storm * 0.15
  if (finaleHeld && finale) post.grade.exposure *= finale.shot.exposure ?? 1

  // The grade is where the day gets its mood. Above water it runs a warm-
  // highlight / cool-shadow split that widens at dusk; below it goes cold and
  // desaturated and the glow drops away, because water eats contrast long
  // before it eats colour.
  const dusk = THREE.MathUtils.clamp(1 - Math.abs(weather.daylight - 0.42) / 0.3, 0, 1)
  if (underwater) {
    post.grade.bloom = 0.24 + weather.biolum * 0.3
    post.grade.lift.setRGB(0.03, 0.13, 0.16)
    post.grade.gain.setRGB(0.78, 0.95, 1)
    post.grade.contrast = 0.09
    // Water is already a colour cast; pulling saturation on top of it turns
    // the whole dive muddy rather than deep
    post.grade.saturation = 1.06 - murk * 0.1
    post.grade.vignette = 0.24 + murk * 0.14
    scene.environmentIntensity = 0.06
  } else {
    post.grade.bloom = 0.30 + weather.daylight * 0.14 + dusk * 0.22 - weather.storm * 0.14
    post.grade.lift.setRGB(0.035, 0.075, 0.112).lerp(duskLift, dusk * 0.7)
    post.grade.gain.setRGB(1, 0.97, 0.9).lerp(duskGain, dusk).lerp(stormGain, weather.storm * 0.8)
    post.grade.contrast = 0.17 + weather.storm * 0.05
    post.grade.saturation = 1.11 + dusk * 0.1 - weather.storm * 0.2
    post.grade.vignette = 0.19 + weather.storm * 0.12 + (1 - weather.daylight) * 0.08
    // The probe is a picture of the sky, so most of the dimming happens on its
    // own — after dark the cube it samples is dark. Scaling hard by daylight on
    // top of that squares the falloff and drops the whole shaded side of the
    // island out from under golden hour. Just enough taper is left to stop the
    // probe lighting the hillside with green bounce off itself at night.
    // Same twilight argument as the hemisphere in sky.ts: the probe is a
    // picture of a sky that is still bright and now deeply coloured, and it is
    // the only thing lighting the half of the island the sun has left.
    const lowSun = THREE.MathUtils.clamp(1 - Math.abs(weather.sunElevation - 6) / 22, 0, 1)
    scene.environmentIntensity =
      (0.24 + weather.daylight * 0.29 + lowSun * lowSun * 0.5) * (1 - weather.storm * 0.25)
  }
  skyRig.sky.visible = !underwater
  skyRig.clouds.visible = !underwater
  skyRig.stars.visible = !underwater && skyRig.stars.visible
  skyRig.milky.visible = !underwater && skyRig.milky.visible
  skyRig.moon.visible = !underwater && skyRig.moon.visible
  if (underwater) {
    // Backscatter off the water is the only fill down here. Without a lit lower
    // hemisphere every underside — reef flank, hull, kelp — goes flat black.
    skyRig.hemi.color.copy(underHemiSky).lerp(underHemiNight, 1 - weather.daylight)
    skyRig.hemi.groundColor.copy(waterTint).multiplyScalar(2.4)
    skyRig.hemi.intensity = (1.35 - murk * 0.45) * (0.45 + weather.daylight * 0.55)
    // Cool fill on the shallow shelf keeps the rock under a luminous colony legible.
    const moonlit = weather.biolum * reefDive
    skyRig.hemi.color.lerp(reefMoon, moonlit)
    skyRig.hemi.intensity += 1.78 * moonlit
    skyRig.sunLight.intensity *= 0.45 + weather.daylight * 0.25
  } else {
    skyRig.hemi.color.copy(skyRig.dayHemiSky)
    skyRig.hemi.groundColor.copy(skyRig.dayHemiGround)
  }
  skyRig.sunLight.intensity *= 1 - 0.96 * chamber
  skyRig.hemi.intensity *= 1 - 0.69 * chamber
  scene.environmentIntensity *= 1 - 0.75 * chamber

  document.body.classList.toggle('underwater', underwater)
  underOverlay.style.opacity = String(view.submersion)
  // Head-height swell dips the eye under for a frame at a time; showing the
  // readout on every dip flashed an empty box at the top of the screen. It
  // waits until you are properly down, and keeps its number while it fades.
  if (view.walking || depth < 0.25) showDepth = false
  else if (depth > 0.5) showDepth = true
  if (showDepth) depthReadout.textContent = `${depth.toFixed(1)} m`
  depthReadout.style.opacity = showDepth ? '1' : '0'
  // Under the canopy the same box reads height instead
  if (chute.active) {
    depthReadout.textContent = `${Math.max(0, Math.round(chute.height))} m up`
    depthReadout.style.opacity = '1'
  }

  // Under the surface the net of light is the whole show; from the beach it
  // is a shimmer on the sand in the shallows, so a good deal gentler
  const sunOnWater = weather.daylight * (1 - weather.storm * 0.7)
  tidalCaves.update(camera, skyRig.sunDir, sunOnWater, oceanState.tide, t, weather.biolum, underwater, oceanAudio.playCaveDrop)
  caustics.update(
    t,
    sunOnWater * (1 - weather.storm * 0.85) * (underwater ? 13 : 6),
    oceanState.tide,
    skyRig.sunDir,
    !underwater,
  )
  underwaterWorld.update({
    dt,
    time: t,
    camera,
    surfaceY,
    tide: oceanState.tide,
    storm: weather.storm,
    submersion: view.submersion,
    underwater,
    underRock: underwater && tidalCaves.floorAt(camera.position.x, camera.position.z) > camera.position.y + 0.45,
    pixelRatio: spritePixelRatio(),
    biolum: weather.biolum,
    daylight: weather.daylight,
    effort: view.effort,
    tint: waterTint,
  })

  wreck.update(t, camera)
  reefWreck.update(t, camera)
  {
    const deck = (skyRig.clouds.material as THREE.ShaderMaterial).uniforms
    lowClouds.update(t, camera, skyRig.sunDir, deck.uTint.value, deck.uShadow.value, weather.daylight)
  }
  island.update(camera, underwater, t)
  shore.update(t, camera, underwater, weather.daylight)
  lagoon.update(dt, t, camera, weather.daylight)
  gardens.update(dt, t, camera, weather.biolum, underwater, spritePixelRatio())
  littoral.update(dt, player, { biolum: weather.biolum })
  underwaterWorld.fish.setAttractors(littoral.fishAttractors())
  creatures.update(dt, t, camera, {
    swimming: player.mode === 'swim',
    daylight: weather.daylight,
    storm: weather.storm,
  })
  spar.update(t, camera.position)
  sparSound.update(t, camera, view.submersion)
  pelagic.update(dt, t, camera, {
    underwater,
    daylight: weather.daylight,
    storm: weather.storm,
  })
  islandLife.update(dt, t, camera, {
    daylight: weather.daylight,
    storm: weather.storm,
    biolum: weather.biolum,
    underwater,
    walking: onLand,
    playerX: player.x,
    playerY: player.y,
    playerZ: player.z,
    moving: underwater ? view.effort : view.moving,
    stroke: view.stroke,
    inSea: !onLand && (!chute.active || view.submersion > 0.05),
  })
  if (chute.active && chute.height < 240 && !story.getState().flags.seenSmoke) {
    story.discover('seenSmoke')
  }
  campSmoke.update(dt, t, weather)
  hearthRoof.update(camera.position)
  const currentStory = story.getState()
  tribePlayer.x = player.x
  tribePlayer.y = player.y
  tribePlayer.z = player.z
  tribePlayer.yaw = player.yaw
  tribePlayer.speed = view.speed
  tribePlayer.crouched = playerCrouched
  tribePlayer.mode = chute.active ? 'glide' : view.walking ? 'walk' : 'swim'
  if (!portraits && !finaleHeld) tribe.update(dt, t, tribePlayer, weather, currentStory.heldItem, currentStory.bagState === 'carried', camera)
  heistProps.update(dt, t, weather, camera.position, tribe.stoke)
  islandSound.update(dt, camera, view.submersion, weather.rain, oceanState.tide)
  portraits?.afterAudio()
  const vinceLine = chute.active
    ? (heistIntro.playing ? null : earpiece.dropLine(chute.height, currentStory))
    : earpiece.update(view.walking ? view.groundY : 0, currentStory, onLand)
  if (vinceLine) hud.whisper(vinceLine)

  if (interactionUI) {
    let nextCtx: InteractionContext | null = null
    if (!film.on && !finaleHeld && !chute.active && !heistIntro.playing) {
      playerPosVec.set(player.x, player.y, player.z)
      const nearest = tribe.getNearestNpc(playerPosVec)
      const kaelHostile =
        nearest?.id === 'kael' &&
        (nearest.pose === 'warn_spear_raise' || nearest.pose === 'stalk' || nearest.pose === 'charge_attack')
      const npcCtx = (): InteractionContext | null => {
        if (!nearest) return null
        const talaPos = tribe.npcs.find((n) => n.id === 'tala')?.rig.root.position
        const oruPos = tribe.npcs.find((n) => n.id === 'oru')?.rig.root.position
        const talaPresent =
          !!talaPos && ((!!oruPos && talaPos.distanceTo(oruPos) < 22) || talaPos.distanceTo(playerPosVec) < 18)
        return {
          kind: 'npc',
          npcId: nearest.id,
          routine: nearest.routine,
          talaPresent,
          trespassing: places.inSacredZone(player.x, player.z),
          hostile: kaelHostile,
        }
      }
      const hit = heistProps.getNearbyInteractable(playerPosVec, 4.2)
      let hitCtx: InteractionContext | null = null
      if (hit) {
        if (
          hit.kind === 'salvage_compass' ||
          hit.kind === 'salvage_flare' ||
          hit.kind === 'radio_battery' ||
          hit.kind === 'spear'
        ) {
          hitCtx = { kind: 'salvage', item: hit.kind }
        } else if (hit.kind === 'cash_bag' && currentStory.bagState === 'dropped') {
          hitCtx = { kind: 'dropped_bag' }
        } else if (hit.kind === 'campfire') {
          hitCtx = { kind: 'campfire' }
        } else if (hit.kind === 'cave_stash') {
          hitCtx = { kind: 'cave' }
        } else if (hit.kind === 'totem') {
          hitCtx = { kind: 'totem' }
        }
      }
      const endings = story.availableEndings()
      const quiet = endings.includes('stealth_heist')
      const escape = (quiet || endings.includes('smart_escape')) && playerPosVec.distanceTo(places.landing) < 20 ? 'cove'
        : quiet && playerPosVec.distanceTo(reefWreck.position) < 35 ? 'wreck' : null
      // Somebody being asked a question stays put, and stays who you are talking to
      const asking = interactionUI.asking
      if (asking) tribe.attend(asking)

      if (kaelHostile && nearest && nearest.distance < 12) {
        nextCtx = npcCtx()
      } else if (heistProps.bag.canStashAt(camera.position)) {
        nextCtx = { kind: 'cave' }
      } else if (hit && hitCtx && asking !== nearest?.id && (!nearest || nearest.distance >= 7.5 || handier(hit, nearest.id, nearest.distance))) {
        nextCtx = hitCtx
      } else if (nearest && nearest.distance < 7.5) {
        nextCtx = npcCtx()
      } else if (escape) {
        nextCtx = { kind: 'escape', at: escape }
      } else if (hitCtx) {
        nextCtx = hitCtx
      }
    }
    interactionUI.setContext(nextCtx)
  }
  hud.update(dt)

  splash.update(dt, camera.position.y, surfaceY, view.moving, view.submersion)

  if (underwater) {
    bubbleTimer -= dt
    if (bubbleTimer <= 0) {
      spawnBubble()
      bubbleTimer = 0.7 + Math.random() * 1.1
    }
  } else if (bubblesLayer.firstChild) {
    bubblesLayer.replaceChildren()
  }

  // Keep lightning out of the slow reflection probe. Its fast reflection
  // comes from the ocean shader. The rolling cloud bank belongs in both.
  squall.update(camera, t, weather.storm, weather.daylight, skyRig.sunDir, !underwater)
  envTimer -= dt
  const changing = Math.abs(weather.storm - reflectedStorm) > 0.19 ||
    Math.abs(weather.sunElevation - reflectedElevation) > 3
  const envEvery = lowPower ? 10 : weather.storm > 0.2 || weather.daylight < 0.35 ? 2 : 4
  if (film.freshEnv) {
    // A film camera has jumped: the shot needs the whole sky from the new spot now
    film.freshEnv = false
    if (!underwater) {
      captureEnv()
      reflectedStorm = weather.storm
      reflectedElevation = weather.sunElevation
      envFace = 6
      envTimer = envEvery
    }
  } else if (underwater) {
    // The sky is put away down here; a refresh in progress waits for the surface
    if (envFace < 6) {
      envFace = 6
      envTimer = 0
    }
  } else if (envFace < 6) {
    captureEnvFace(envFace++)
  } else if ((envTimer <= 0 || changing) && weather.lightning < 0.03) {
    reflectedStorm = weather.storm
    reflectedElevation = weather.sunElevation
    envFace = 0
    envTimer = envEvery
  }

  shadowScanTimer -= dt
  if (shadowScanTimer <= 0) {
    markShadowCasters(scene)
    shadowScanTimer = 1.5
  }
  // Over open ocean the player's own shadow box is empty. Give it to the
  // island while high, then bring it back to the player on final approach.
  const wide = lowPower || !chute.active || film.pose ? 0 : THREE.MathUtils.smoothstep(eyeHeight, 75, 180)
  const shadowCam = skyRig.sunLight.shadow.camera
  const extent = (lowPower ? 52 : 80) + wide * 232
  if (extent !== shadowCam.right) {
    shadowCam.left = shadowCam.bottom = -extent
    shadowCam.right = shadowCam.top = extent
    shadowCam.updateProjectionMatrix()
  }
  skyRig.focusShadow(
    THREE.MathUtils.lerp(cx, island.centre.x, wide),
    THREE.MathUtils.lerp(Math.max(view.groundY, 0), 72, wide),
    THREE.MathUtils.lerp(cz, island.centre.z, wide),
  )

  let renderCamera = camera
  if (showDiver) {
    if (trackingCamera.aspect !== camera.aspect) {
      trackingCamera.aspect = camera.aspect
      trackingCamera.updateProjectionMatrix()
    }
    const heading = player.yaw + 1.16
    const distance = Math.max(3.1, 2.6 / camera.aspect)
    const x = player.x - Math.sin(heading) * distance
    const z = player.z - Math.cos(heading) * distance
    const eye = view.walking ? player.y : Math.min(player.y, surfaceY + 0.12)
    cameraTarget.set(player.x, eye - (view.walking ? 0.78 : 0.27), player.z)
    const floor = floorBelowPlayer(x, z)
    let y = Math.max(floor + 0.35, eye + (view.walking ? -0.38 : 0.47))
    const water = sampleOcean(x, z, t).y
    if (!underwater) y = Math.max(y, water + 0.42)
    else y = Math.max(floor + 0.13, Math.min(y, water - 0.15))
    trackingCamera.position.set(x, y, z)
    tidalCaves.clipView(cameraTarget, trackingCamera.position)
    trackingCamera.lookAt(cameraTarget)
    renderCamera = trackingCamera
    oceanMat.uniforms.uCameraPos.value.copy(renderCamera.position)
  }

  // Sun shafts: only worth drawing with the sun in the air and in front of
  // you, and they die away as it slides off the edge of the frame, since the
  // bright pass they smear has nothing to start from once the disc is gone
  {
    renderCamera.updateMatrixWorld()
    renderCamera.getWorldDirection(sunForward)
    const ahead = THREE.MathUtils.smoothstep(sunForward.dot(skyRig.sunDir), 0.05, 0.4)
    sunNdc.copy(renderCamera.position).addScaledVector(skyRig.sunDir, 1000).project(renderCamera)
    post.sun.uv.set(sunNdc.x * 0.5 + 0.5, sunNdc.y * 0.5 + 0.5)
    const onScreen =
      1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(sunNdc.x), Math.abs(sunNdc.y)), 1.0, 1.7)
    const sunUp = THREE.MathUtils.smoothstep(weather.sunElevation, -1.5, 5)
    post.sun.strength = underwater ? 0 : ahead * onScreen * sunUp * (1 - weather.storm * 0.85) * (1 - chamber)
  }

  const strikePower = underwater ? 0 : weather.lightning
  strikeDir.set(-Math.sin(weather.strikeYaw), 0, -Math.cos(weather.strikeYaw))
  if (renderCamera !== camera) squall.mesh.position.copy(renderCamera.position)
  const rainfall = underwater || portraits || reducedMotion ? 0 : weather.rain * (1 - chamber)
  rain.update(t, rainfall, weather.daylight, strikePower, window.innerHeight * spritePixelRatio())
  lightning.update(renderCamera, weather.strikeId, strikeDir, weather.strikeDistance, strikePower)
  oceanMat.uniforms.uStrikeDir.value.copy(strikeDir)
  oceanMat.uniforms.uStrikePower.value = strikePower
  post.render(scene, renderCamera)
  film.frames++
  requestAnimationFrame(frame)
}

{
  const weather = climate.update(0)
  // Before the first sky probe is taken, so a world that opens at night does not light it with day's fill
  setSkyFill(weather.daylight)
  applyStormToWaves(weather.storm)
  syncWaves()
  sea.update(0, climate.getElapsed())
  oceanState.tide = weather.tide
  skyRig.update(0, weather)
  squall.update(camera, 0, weather.storm, weather.daylight, skyRig.sunDir, true)
  reflectedStorm = weather.storm
  reflectedElevation = weather.sunElevation
  skyRig.focusShadow(player.x, 0, player.z)
  island.setHaze(skyRig.horizonColor)
  scene.background.copy(skyRig.horizonColor)
  airFog.color.copy(skyRig.horizonColor)
}
performance.mark('ww:built')

/**
 * Everything is built; get it on screen. A visitor waits here, behind the
 * loading card, while every shader compiles off the main thread, so nothing
 * freezes later when it first swims into view. Then the card fades and the
 * world is simply there.
 */
async function start() {
  // Start the transfer before procedural dressing. On a slow connection
  // the base summit remains playable while the mesh finishes streaming.
  await Promise.race([sceneryReady, new Promise(resolve => window.setTimeout(resolve, 3200))])
  if (visitorBoot) {
    // Materials are compiled for the ambient light they will be drawn with,
    // so the sky has to be in the probe before they are
    captureEnv(true)
    await Promise.race([
      post.compile(scene, camera),
      // A driver that never reports back must not hold the door shut
      new Promise((resolve) => window.setTimeout(resolve, 30000)),
    ])
    performance.mark('ww:compiled')
  }
  captureEnv()
  frame()
  heistIntro.start()
  // Two frames, so the first picture (and the shadow shaders it compiles) is behind the card
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      performance.mark('ww:shown')
      if (!bootCard?.isConnected) return
      bootCard.classList.add('done')
      window.setTimeout(() => bootCard.remove(), 2700)
    }),
  )
}
void start()
