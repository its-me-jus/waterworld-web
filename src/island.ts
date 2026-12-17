import * as THREE from 'three'
import { createCoastalTerrain } from './coastmesh'
import { bedOnSand, coveOcclusion, kelpWrack } from './foreshore'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { bakePlant, createFoliage, plantTint, type PlantBake } from './foliage'
import { barkTexture, barkUv, fernTexture, leafAtlas, leafCards, openUnderside, palmBarkTexture, shrinkCore } from './leaftex'
import { DETAIL_LAYER } from './quality'
import { skyFill } from './skyfill'
import { fbm, noise2 } from './waves'

/**
 * A volcanic island, far enough out that it's a smudge you either notice or
 * don't — there is no marker pointing at it. Reaching it is a decision the
 * ocean makes expensive.
 *
 * The terrain is one deterministic height function. Soft cones alone read as a
 * green dumpling from the water, so the same function carves rocky headlands,
 * sea cliffs and inland scarps — steep enough that walk mode refuses them and
 * the vertex paint reads basalt. The mesh is sampled from it and so is
 * collision, so the ground you bump into is the ground you see, and a future
 * walk mode gets its floor for free.
 */

export type IslandOptions = {
  x: number
  z: number
  lowPower?: boolean
  /** A desktop-sized screen: the light budget gets a closer forest roof there. */
  bigScreen?: boolean
  /** Distant land takes the colour of the air between you and it. */
  hazeColor: THREE.Color
}

export type Island = {
  group: THREE.Group
  /** The terrain shell itself, for anything that needs to treat it specially. */
  terrain: THREE.Mesh
  centre: THREE.Vector3
  /** World ground height. Deep negative once you're off the shelf. */
  heightAt: (x: number, z: number) => number
  /** Height of the drawn sand. Returns -Infinity over rock, vegetation or open water outside the mesh. */
  sandHeightAt: (x: number, z: number) => number
  /** Keeps the swimmer out of the rock and lets them wade up the beach. */
  resolve: (p: { x: number; y: number; z: number }) => void
  /** How many boulder / stone ellipsoids are live. */
  readonly rockColliders: number
  /** Beach-level world positions, for anything that wants to sit on the sand. */
  shore: THREE.Vector3[]
  /** World positions of the inland freshwater rain pools. */
  pools: THREE.Vector3[]
  crabs?: { mesh: THREE.Group; homeX: number; homeZ: number; x: number; z: number; heading: number }[]
  update: (camera: THREE.Camera, underwater: boolean, time?: number) => void
  /**
   * The terrain height grid as a texture, so the sea can shade by real water
   * depth. `rect` maps world xz to uv (xy = world min, zw = 1 / world size);
   * a texel is `range.x + value * range.y` metres.
   */
  seabed: { texture: THREE.DataTexture; rect: THREE.Vector4; range: THREE.Vector2; fine: number }
  /** Keep aerial perspective matched to the live horizon. */
  /** Horizon colour for the aerial perspective, and how thick it is (1 at sea level). */
  setHaze: (color: THREE.Color, scale?: number) => void
  /**
   * Drive the wind and the key light the leaf backlight reads from. Both come
   * from the weather, which the island itself knows nothing about.
   */
  setWeather: (
    time: number,
    wind: number,
    cloudShadow: number,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    tide?: number,
  ) => void
}

/** Which way the trade wind runs across the island. Everything leans this way. */
const WIND_HEADING = 0.62

/**
 * Uniform 0–1 from a pair of numbers, for scattering things across the island.
 *
 * `fbm` is the wrong tool for this and was quietly ruining the planting: it
 * sums four octaves, so its values pile up around the mean, and a jitter of
 * `(scatter(i, k) - 0.5) * 160` that reads as ±80 m actually lands almost
 * everything within ±25 m. Whole bands of the island came out bare while the
 * cove got planted four times over.
 */
function scatter(i: number, salt: number) {
  const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453
  return v - Math.floor(v)
}

/** Half-width of the terrain patch — well past the shelf, into deep water. */
const SPAN = 640
const PEAK = 178
/** How far the cones are pushed under, which is what carves the coastline. */
const SEA_CUT = 22
/** Half-width of the canopy map, metres — the roof reaches about 300 out. */
const CANOPY_EXTENT = 330
type RoofCrown = { x: number; z: number; r: number; y: number; top: number }

/**
 * The forest roof as a top-down map, for the shade under it (foliage.ts
 * setCanopy). r: how closed the roof is over a point, from each crown's
 * footprint as a soft disc. g: the height of the roof's underside in metres,
 * carried a few metres past the crowns' edge, so a shadow slid toward the sun
 * from open ground at the edge of a gap still finds the roof it falls from.
 * b: top height for soft shadows between neighbouring crowns. a: a broader,
 * lower envelope of the same peaks, for skylight occlusion in the hollows.
 */
function canopyMap(crowns: RoofCrown[]) {
  const N = 512
  const cell = (CANOPY_EXTENT * 2) / N
  const cover = new Float32Array(N * N)
  const height = new Float32Array(N * N)
  const data = new Uint8Array(N * N * 4)
  for (const c of crowns) {
    const gx = (c.x + CANOPY_EXTENT) / cell
    const gz = (c.z + CANOPY_EXTENT) / cell
    const rr = c.r / cell
    const reach = rr * 1.75
    const rise = Math.max(1, c.top - c.y)
    for (let j = Math.max(0, Math.floor(gz - reach)); j <= Math.min(N - 1, Math.ceil(gz + reach)); j++) {
      for (let i = Math.max(0, Math.floor(gx - reach)); i <= Math.min(N - 1, Math.ceil(gx + reach)); i++) {
        const d2 = ((i + 0.5 - gx) ** 2 + (j + 0.5 - gz) ** 2) / (rr * rr)
        if (d2 >= 1.75 * 1.75) continue
        const k = j * N + i
        const broad = c.top - rise * (0.18 + 0.26 * d2)
        data[k * 4 + 3] = Math.min(255, Math.max(data[k * 4 + 3], Math.round(broad)))
        if (d2 >= 1) continue
        const peak = c.top - rise * (0.08 + 0.62 * d2)
        data[k * 4 + 2] = Math.min(255, Math.max(data[k * 4 + 2], Math.round(peak)))
        const d = Math.sqrt(d2)
        const v = 1 - THREE.MathUtils.smoothstep(d, 0.6, 1)
        if (v > cover[k]) {
          cover[k] = v
          height[k] = c.y
        } else if (height[k] === 0) height[k] = c.y
      }
    }
  }
  // Carry the underside height outward into the open, about ten metres
  for (let pass = 0; pass < 8; pass++) {
    const next = height.slice()
    for (let j = 1; j < N - 1; j++) {
      for (let i = 1; i < N - 1; i++) {
        const k = j * N + i
        if (height[k] > 0) continue
        next[k] = Math.max(height[k - 1], height[k + 1], height[k - N], height[k + N])
      }
    }
    height.set(next)
  }
  for (let k = 0; k < N * N; k++) {
    data[k * 4] = Math.round(cover[k] * 255)
    data[k * 4 + 1] = Math.round(THREE.MathUtils.clamp(height[k], 0, 255))
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType)
  tex.colorSpace = THREE.NoColorSpace
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.unpackAlignment = 1
  tex.needsUpdate = true
  return tex
}

function cone(lx: number, lz: number, cx: number, cz: number, radius: number, height: number, sharp: number) {
  const d = Math.hypot(lx - cx, lz - cz) / radius
  if (d >= 1) return 0
  return height * Math.pow(1 - d, sharp)
}

/**
 * Ridges and gullies. Deliberately built from octaves the mesh can resolve —
 * the shared wave `fbm` runs up to eight times its base frequency, which lands
 * under one grid cell here and shows up as faceted banding across the slopes.
 */
function relief(lx: number, lz: number) {
  return (
    (noise2(lx * 0.0042 + 31.7, lz * 0.0042 - 12.3) - 0.5) * 1.0 +
    (noise2(lx * 0.011 - 4.1, lz * 0.011 + 7.9) - 0.5) * 0.46 +
    (noise2(lx * 0.026 + 17.3, lz * 0.026 + 2.4) - 0.5) * 0.2
  )
}

/**
 * Spawn sits near the world origin; the island centre is ~1.2 km off that
 * heading's right shoulder. The cove is the soft beach you actually swim onto
 * — without it the approach face is a cliff that sheds every palm.
 */
const COVE_X = -205
const COVE_Z = 148
/** Bearing of the landing cove from island centre — soft beach stays here. */
const COVE_BEARING = Math.atan2(COVE_Z, COVE_X)

/**
 * Bearing from island centre toward the wreck (island-local). The crossing
 * runs this lobe — where we cut the abyss so the approach isn't a shallow
 * turquoise bath all the way from spar to beach.
 */
const TO_WRECK = Math.atan2(576, -1018)

/**
 * The summit tower — the island's Otemanu.
 *
 * A soft cone reads as a hill however tall it is. What makes a high island
 * read as volcanic from the sea is a plug of basalt standing out of the
 * forest: walls steep enough to stay bare, a rounded, broken cap. Elongated
 * and turned so it shows a long face to the approach and a narrow one from
 * the side, and set a little behind the centre so you swim toward it over
 * the green. Its outline wobbles with bearing so it isn't a drawn ellipse.
 */
const SPIRE_X = 30
const SPIRE_Z = -24
function spire(lx: number, lz: number) {
  const dx = lx - SPIRE_X
  const dz = lz - SPIRE_Z
  const turn = 0.55
  const u = dx * Math.cos(turn) + dz * Math.sin(turn)
  const v = -dx * Math.sin(turn) + dz * Math.cos(turn)
  const ang = Math.atan2(v, u)
  const wobble = 1 + (noise2(Math.cos(ang) * 1.9 + 3.1, Math.sin(ang) * 1.9 - 2.2) - 0.5) * 0.42
  const d = Math.hypot(u / 62, v / 42) * wobble
  if (d >= 1) return 0
  // Fluted walls: buttresses and chutes running up the face, so it takes the
  // light in vertical stripes instead of shading as one smooth sugarloaf
  // About ten round the base: any finer and a buttress is narrower than the
  // terrain grid can draw, and the face goes back to smooth
  const flute = noise2(Math.cos(ang) * 1.7 - 6.4, Math.sin(ang) * 1.7 + 9.7)
  // Ridged, so each buttress has a sharp nose and the chutes between are deep
  const fl = (0.5 - Math.abs(flute * 2 - 1)) * 0.4
  // Benches partway up — ledges flat enough for the forest to climb onto,
  // which is what puts green streaks on Otemanu's rock
  const raw = 1 - d
  const s = raw + Math.sin(raw * Math.PI * 5 + flute * 3) * 0.035
  // Walls over the outer half of the footprint, then a cap that keeps rising
  const wall = 92 * THREE.MathUtils.smoothstep(s + fl, 0.02, 0.45)
  const cap = 18 * THREE.MathUtils.smoothstep(s, 0.45, 1)
  // A broken top — knuckles of rock, not a dome
  const jag = (noise2(lx * 0.045 + 7.3, lz * 0.045 - 1.9) - 0.5) * 26 * THREE.MathUtils.smoothstep(s, 0.3, 0.75)
  return wall + cap + jag
}

/**
 * How much a point sits in a valley rather than on a ridge, 0–1.
 *
 * High volcanic islands erode into knife-edge ridges running down from the
 * summit with deep, rounded valleys between them, and where a valley reaches
 * the sea there is a bay with a beach; where a ridge reaches it, a rock
 * headland. One field drives both, so the coast follows the mountain.
 *
 * Bearing is sampled on a circle in noise space (cos, sin) so there is no
 * seam at ±π, and radius bends it so ridges curve and fork on the way down.
 * The crest is the noise's mid-line — a single sharp line — and the valleys
 * are everything either side of it, which is the right way round: narrow
 * ridges, wide valleys. The landing cove is always a valley mouth.
 */
function valleyAt(lx: number, lz: number) {
  const r = Math.hypot(lx, lz)
  const b = Math.atan2(lz, lx)
  const warp = (noise2(lx * 0.007 + 3.3, lz * 0.007 - 8.1) - 0.5) * 1.8
  const n = noise2(Math.cos(b) * 4.2 + warp + 21.7, Math.sin(b) * 4.2 + r * 0.008 - 5.2)
  let valley = THREE.MathUtils.smoothstep(Math.abs(n * 2 - 1), 0.1, 0.78)
  const angFromCove = Math.abs(Math.atan2(Math.sin(b - COVE_BEARING), Math.cos(b - COVE_BEARING)))
  valley = Math.max(valley, 1 - THREE.MathUtils.smoothstep(angFromCove, 0.3, 0.62))
  return valley
}

/**
 * Metres from every point of an n×n grid to the nearest cell where `seed` is
 * true — a two-pass chamfer, exact enough at grid scale and a few milliseconds.
 */
function chamfer(n: number, step: number, seed: (k: number) => boolean) {
  const out = new Float32Array(n * n)
  const diag = step * Math.SQRT2
  for (let k = 0; k < out.length; k++) out[k] = seed(k) ? 0 : 1e6
  const relax = (k: number, i: number, j: number, cost: number) => {
    if (i < 0 || j < 0 || i >= n || j >= n) return
    const d = out[j * n + i] + cost
    if (d < out[k]) out[k] = d
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i
      relax(k, i - 1, j, step)
      relax(k, i, j - 1, step)
      relax(k, i - 1, j - 1, diag)
      relax(k, i + 1, j - 1, diag)
    }
  }
  for (let j = n - 1; j >= 0; j--) {
    for (let i = n - 1; i >= 0; i--) {
      const k = j * n + i
      relax(k, i + 1, j, step)
      relax(k, i, j + 1, step)
      relax(k, i + 1, j + 1, diag)
      relax(k, i - 1, j + 1, diag)
    }
  }
  return out
}

/** Smallest angle between two bearings, 0–π. */
function bearingGap(a: number, b: number) {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
}

/**
 * Motus — the sand-and-palm islets strung along a barrier reef. Two flank the
 * swim-in so the island arrives framed by them; one sits round the back.
 */
const MOTUS = [COVE_BEARING + 1.25, COVE_BEARING - 1.3, COVE_BEARING + Math.PI + 0.2]

/** Height above mean sea level, in island-local coordinates. */
function ground(lx: number, lz: number) {
  let h =
    cone(lx, lz, 0, 0, 330, PEAK, 1.45) +
    cone(lx, lz, 180, -104, 190, 76, 1.4) +
    cone(lx, lz, -142, 124, 172, 52, 1.4) +
    cone(lx, lz, 64, 208, 124, 26, 1.35) +
    // Broad low shoulder toward the approach, so the cove has something to carve
    cone(lx, lz, COVE_X * 0.85, COVE_Z * 0.85, 175, 22, 1.15)

  h *= 1 + relief(lx, lz) * 0.75
  // Valleys between the ridges — strongest on the mid-slopes, gone at the
  // summit (the spire owns that) and eased near the coast so the bays stay
  // swimmable rather than fjords
  const rr = Math.hypot(lx, lz)
  const valley = valleyAt(lx, lz)
  const carveBand = THREE.MathUtils.smoothstep(rr, 25, 95) * (1 - 0.45 * THREE.MathUtils.smoothstep(rr, 210, 300))
  // …except under the landing cove, whose shelf is tuned to sit at dry-sand
  // height; carved, the whole beach sinks into the wet band
  const coveKeep = 1 - THREE.MathUtils.smoothstep(Math.hypot(lx - COVE_X, lz - COVE_Z), 90, 180)
  h *= 1 - 0.36 * valley * carveBand * (1 - coveKeep)
  // Micro-relief: root flares and hummocks under the green band so the ground
  // isn't a smooth plane once the grass and trees are in
  const greenBand = THREE.MathUtils.smoothstep(h, 3, 14) * (1 - THREE.MathUtils.smoothstep(h, 40, 90))
  h += (noise2(lx * 0.09 + 5.5, lz * 0.09 - 3.3) - 0.5) * 1.1 * greenBand
  // Two more octaves of hummocks higher up. Without them the slopes above the
  // beach are smooth cones, and a smooth cone reads as a painted backdrop from
  // the water and as a golf course once you're standing on it.
  const midBand = THREE.MathUtils.smoothstep(h, 12, 28) * (1 - THREE.MathUtils.smoothstep(h, 78, 120))
  h += (noise2(lx * 0.018 + 9.1, lz * 0.018 - 6.4) - 0.5) * 8.5 * midBand
  h += (noise2(lx * 0.041 - 3.7, lz * 0.041 + 12.8) - 0.5) * 3.4 * midBand

  h += spire(lx, lz)

  h -= SEA_CUT
  // The last few metres either side of the waterline flatten into beach and
  // shallows — in the bays. Off the end of a ridge the slope keeps most of
  // its pitch into the water, which is what makes it a headland
  const flat = 0.22 + 0.78 * THREE.MathUtils.smoothstep(Math.abs(h), 3, 40)
  h *= THREE.MathUtils.lerp(THREE.MathUtils.lerp(1, flat, 0.3), flat, valley)
  // Landing cove: pull the spawn-facing shore onto a wadable shelf so landfall
  // is a beach with palms, not a cliff that rejects every plant.
  // (smoothstep needs min < max — an inverted range silently returns 1.)
  // Kept as a lobe along the approach bearing — the headland shoulders on
  // either side must stay high or the cliffs carved below get sanded flat.
  const coveDist = Math.hypot(lx - COVE_X, lz - COVE_Z)
  const r = Math.hypot(lx, lz)
  const bearing = Math.atan2(lz, lx)
  {
    const angFromCove = Math.abs(
      Math.atan2(Math.sin(bearing - COVE_BEARING), Math.cos(bearing - COVE_BEARING)),
    )
    const beachLobe = 1 - THREE.MathUtils.smoothstep(angFromCove, 0.38, 0.92)
    const cove =
      (1 - THREE.MathUtils.smoothstep(coveDist, 20, 175)) * beachLobe
    if (cove > 0) {
      // Keep the shelf low enough that sand still reads as sand underfoot
      const beach = 2.4 + relief(lx, lz) * 1.6
      if (h > beach) h = THREE.MathUtils.lerp(h, beach, cove * 0.88)
      else if (h < 0.4) h = THREE.MathUtils.lerp(h, Math.min(beach * 0.55, 1.6), cove * 0.65)
    }
  }

  // How much this sample faces the wreck crossing (1 on the approach, 0 opposite)
  let approach = Math.cos(bearing - TO_WRECK)
  approach = Math.max(0, approach)
  approach *= approach
  // Protect the landing beach — trench starts seaward of the cove disk
  const coveMask = 1 - THREE.MathUtils.smoothstep(coveDist, 155, 225)

  // Reef drop-off wall: past the wadable shelf a steep face drops over a short
  // swim — a wall you can follow. On the wreck approach it plunges harder so
  // the crossing reads as a lip over darkness, not a bathtub slope.
  {
    const face = THREE.MathUtils.smoothstep(r, 242, 285)
    const apron = THREE.MathUtils.smoothstep(r, 285, 350)
    const wallDrop = 8.5 + approach * (1 - coveMask) * 7
    const apronDrop = 4.5 + approach * (1 - coveMask) * 5
    h -= face * wallDrop + apron * apronDrop
    if (face > 0.02) {
      h += (noise2(bearing * 3.2 + 2.1, r * 0.02) - 0.5) * face * 1.8
    }
  }

  // Abyss between wreck and island — past the wall lip the approach falls into
  // real depth (blue → black). Spar-to-shelf water stops reading as a shallows.
  {
    const throat =
      THREE.MathUtils.smoothstep(r, 295, 360) * (1 - THREE.MathUtils.smoothstep(r, 470, 575))
    const trench = throat * approach * (1 - coveMask * 0.92)
    h -= trench * 26
    // Soft scallop along the canyon so the floor isn't a perfect dish
    if (trench > 0.02) {
      h += (noise2(bearing * 2.4 - 1.1, r * 0.015) - 0.5) * trench * 3.2
    }
  }

  // Then fall away into deep water so the patch edge isn't a bathtub rim
  h -= THREE.MathUtils.smoothstep(r, 330, 620) * 30
  return h
}

/**
 * A leaf: a tapered sheet that arcs over and droops as it goes.
 *
 * Everything green on this island used to be a three-sided cone, which from
 * the ground reads as a field of spikes — the silhouette of a blade of grass
 * is a curve, and a cone can't make one. A plane bent along its length costs
 * about the same and is the single biggest difference between scenery and
 * undergrowth.
 *
 * The normals are the other half of it. A flat sheet lit by a directional
 * light goes black the moment it turns edge-on, so a lawn of them flickers
 * between bright and dark as you walk. Leaning every normal toward the sky
 * gives the whole clump one soft shared response instead.
 */
function leafBlade(
  width: number,
  height: number,
  bend: number,
  segments = 3,
  skyward = 0.62,
  /** Hold the width up the blade and pinch it at the tip, as grass does. */
  pinch = false,
) {
  const geo = new THREE.PlaneGeometry(width, height, 1, segments)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) + height / 2) / height
    pos.setX(i, pos.getX(i) * (pinch ? 1 - t * t * 0.94 : 1 - t * 0.88))
    pos.setZ(i, pos.getZ(i) + t * t * bend)
    pos.setY(i, pos.getY(i) - t * t * Math.abs(bend) * 0.3)
  }
  geo.translate(0, height / 2, 0)
  geo.computeVertexNormals()

  const nrm = geo.attributes.normal
  for (let i = 0; i < nrm.count; i++) {
    const x = nrm.getX(i) * (1 - skyward)
    const y = nrm.getY(i) * (1 - skyward) + skyward
    const z = nrm.getZ(i) * (1 - skyward)
    const len = Math.hypot(x, y, z) || 1
    nrm.setXYZ(i, x / len, y / len, z / len)
  }
  return geo
}

/**
 * A coconut frond: a midrib that rises off the crown and arches over under its
 * own weight, with a comb of narrow leaflets hanging off both sides in a
 * shallow V.
 *
 * The old frond was one solid ribbon tilted up off the crown, and a crown of
 * those reads as a shuttlecock or an agave. What says "palm" is the droop past
 * horizontal and the light coming through the gaps between leaflets.
 *
 * Built in the frond's own frame — reaching out along +Z, +Y up — so the
 * caller only has to turn it to its bearing. Non-indexed, with an `aReach`
 * attribute (0 at the crown, 1 at the tip) so the flutter follows the frond
 * out rather than up: on a frond that droops, the tip is the lowest point.
 */
function palmFrond(
  length: number,
  /** Angle above horizontal the frond leaves the crown at, in radians. */
  rise: number,
  /** How far that angle has fallen by the tip. */
  droop: number,
  seed: number,
  steps: number,
) {
  const rand = (n: number) => scatter(seed * 7 + n, 5.3)
  const spine: THREE.Vector3[] = []
  const along: THREE.Vector3[] = []
  const seg = length / steps
  let y = 0
  let z = 0
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    // The bend gathers early, so the frond is past level by halfway out
    const angle = rise - droop * Math.pow(t, 1.6)
    spine.push(new THREE.Vector3(0, y, z))
    along.push(new THREE.Vector3(0, Math.sin(angle), Math.cos(angle)))
    y += Math.sin(angle) * seg
    z += Math.cos(angle) * seg
  }

  const positions: number[] = []
  const normals: number[] = []
  const reach: number[] = []
  const shades: number[] = []
  const bladeTone = 0.83 + rand(70) * 0.3
  let shade = 1
  const n = new THREE.Vector3()
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  const up = new THREE.Vector3(0, 1, 0)
  /** One flat-lit triangle. Normals lean to the sky like the other leaves. */
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ra: number, rb: number, rc: number) => {
    e1.subVectors(b, a)
    e2.subVectors(c, a)
    n.crossVectors(e1, e2).normalize()
    if (n.y < 0) n.negate()
    n.lerp(up, 0.5).normalize()
    for (const p of [a, b, c]) {
      positions.push(p.x, p.y, p.z)
      normals.push(n.x, n.y, n.z)
      shades.push(shade)
    }
    reach.push(ra, rb, rc)
  }

  const side = new THREE.Vector3()
  const down = new THREE.Vector3()
  const dir = new THREE.Vector3()
  const b0 = new THREE.Vector3()
  const b1 = new THREE.Vector3()
  const m0 = new THREE.Vector3()
  const m1 = new THREE.Vector3()
  const tip = new THREE.Vector3()
  const ribW = 0.045

  for (let i = 0; i < steps; i++) {
    const t0 = i / steps
    const t1 = (i + 1) / steps
    const p0 = spine[i]
    const p1 = spine[i + 1]
    const T = along[i]

    // The midrib — a thin strip, so the frond has a spine seen from below
    shade = bladeTone * 1.18
    b0.set(-ribW * (1 - t0 * 0.85), 0, 0).add(p0)
    b1.set(ribW * (1 - t0 * 0.85), 0, 0).add(p0)
    m0.set(-ribW * (1 - t1 * 0.85), 0, 0).add(p1)
    m1.set(ribW * (1 - t1 * 0.85), 0, 0).add(p1)
    tri(b0, m0, b1, t0, t1, t0)
    tri(b1, m0, m1, t0, t1, t1)

    // Bare stalk near the crown; leaflets longest about two-thirds of the
    // way out, short again at the tip
    const tm = (i + 0.5) / steps
    if (tm < 0.13) continue
    const out = (tm - 0.13) / 0.87
    const len = length * 0.3 * Math.pow(Math.sin(Math.PI * (0.1 + out * 0.86)), 0.55) * (0.88 + rand(i) * 0.24)
    // Below the midrib, square to it
    down.set(0, -T.z, T.y)
    // Leaflets fold down harder toward the tip, where the frond hangs
    for (const s of [-1, 1]) {
      // Leaflets emerge alternately. A few have lost their tips to the wind.
      const k = 100 + i * 12 + (s > 0 ? 6 : 0)
      const start = (s > 0 ? 0.02 : 0.23) + rand(k) * 0.1
      const fold = 0.18 + out * 0.5 + rand(k + 1) * 0.42
      const span = len * (0.85 + 0.25 * rand(k + 2)) * (rand(k + 3) < 0.08 ? 0.57 : 1)
      shade = bladeTone * (0.76 + rand(k + 4) * 0.32)
      side.set(s, 0, 0)
      dir
        .copy(side)
        .multiplyScalar(Math.cos(fold))
        .addScaledVector(down, Math.sin(fold))
        .addScaledVector(T, 0.24 + rand(k + 5) * 0.46)
        .normalize()
      // A narrow blade: wide at the rib, two segments out, bending down
      b0.lerpVectors(p0, p1, start)
      b1.lerpVectors(p0, p1, start + 0.62)
      m0.copy(b0).addScaledVector(dir, span * 0.5)
      m1.copy(b1).addScaledVector(dir, span * 0.5).addScaledVector(T, -seg * 0.12)
      m0.addScaledVector(down, span * 0.04)
      m1.addScaledVector(down, span * 0.10)
      tip.lerpVectors(m0, m1, 0.5).addScaledVector(dir, span * 0.46).addScaledVector(down, span * 0.2)
      const rt = Math.min(1, tm + 0.05)
      tri(b0, b1, m0, t0, t0, rt)
      tri(b1, m1, m0, t0, rt, rt)
      tri(m0, m1, tip, rt, rt, Math.min(1, rt + 0.05))
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute('aReach', new THREE.Float32BufferAttribute(reach, 1))
  geo.setAttribute('aLeafShade', new THREE.Float32BufferAttribute(shades, 1))
  return geo
}

/**
 * One palm: a ringed trunk that leans out from a flared foot and turns back
 * toward the sky under the crown, then three tiers of fronds — a few young
 * ones standing up in the middle, the main crown arching out and over, and a
 * couple of dead brown ones hanging against the trunk.
 */
function palm(seed: number, fronds = 15, hillside = false) {
  const rand = (n: number) => fbm(seed * 13.7 + n * 4.3, seed * 7.1 - n * 2.9)
  const height = 6.5 + rand(1) * 5
  const lean = (scatter(seed, 8.4) - 0.5) * height * 0.46
  const facing = rand(3) * Math.PI * 2

  // A row of vertices every thirty-odd centimetres, alternately proud and
  // sunk, so the trunk catches light in rings like old leaf scars
  // High above the broadleaf roof, a handful of rings is enough to carry
  // the lean. Save the detailed leaf scars and fruit for the beach.
  const rows = hillside ? 6 : Math.max(10, Math.round(height / 0.34))
  const trunk = new THREE.CylinderGeometry(0.17, 0.27, height, hillside ? 6 : 8, rows)
  const pos = trunk.attributes.position
  for (let i = 0; i < pos.count; i++) {
    // Clamped: float error puts the cap a hair past 1, and pow() of a
    // negative base below is NaN
    const t = THREE.MathUtils.clamp((pos.getY(i) + height / 2) / height, 0, 1)
    const row = Math.round(t * rows)
    const ring = 1 + (scatter(seed + row, 14.1) - 0.5) * 0.065
    const angle = Math.atan2(pos.getZ(i), pos.getX(i))
    const foot = 1 + (0.65 + 0.23 * Math.cos(angle * 3 + facing)) * (1 - THREE.MathUtils.smoothstep(t, 0, 0.12))
    const r = ring * foot
    // Leans hardest low down, straightens toward the crown
    const bow = 1 - Math.pow(1 - t, 1.7)
    pos.setXYZ(i, pos.getX(i) * r + bow * lean, pos.getY(i), pos.getZ(i) * r)
  }
  trunk.translate(0, height / 2, 0)
  trunk.rotateY(facing)
  trunk.computeVertexNormals()

  const crown = new THREE.Vector3(Math.cos(facing) * lean, height, -Math.sin(facing) * lean)
  const leaves: THREE.BufferGeometry[] = []
  const dead: THREE.BufferGeometry[] = []
  const young = hillside ? 2 : 3
  const deadCount = hillside ? 1 : 1 + (rand(4) > 0.5 ? 1 : 0)
  for (let i = 0; i < fronds + young + deadCount; i++) {
    const r = (n: number) => scatter(seed * 31 + i * 7 + n, 2.7)
    // Golden-angle bearings, so no two tiers stack their fronds in line
    const bearing = facing + i * 2.39996 + (r(1) - 0.5) * 0.3
    let frond: THREE.BufferGeometry
    if (i < young) {
      frond = palmFrond(2.0 + r(2) * 0.8, 1.05 + r(3) * 0.3, 0.5 + r(4) * 0.4, seed + i, hillside ? 5 : 9)
    } else if (i < young + fronds) {
      frond = palmFrond(3.3 + r(2) * 1.4, 0.5 + r(3) * 0.4, 1.9 + r(4) * 0.7, seed + i, hillside ? 7 : 14)
    } else {
      frond = palmFrond(2.6 + r(2) * 0.8, -0.85 - r(3) * 0.35, 0.35, seed + i, hillside ? 5 : 9)
    }
    frond.rotateY(bearing)
    frond.translate(crown.x, crown.y - (i < young ? 0 : 0.12 + r(5) * 0.12), crown.z)
    ;(i < young + fronds ? leaves : dead).push(frond)
  }

  const nuts: THREE.BufferGeometry[] = []
  for (let i = 0; i < (hillside ? 0 : 3); i++) {
    const nut = new THREE.IcosahedronGeometry(0.19, 0)
    nut.translate(
      crown.x + Math.cos(i * 2.1 + facing) * 0.28,
      crown.y - 0.35,
      crown.z + Math.sin(i * 2.1 + facing) * 0.28,
    )
    nuts.push(nut)
  }

  return { trunk, leaves, dead, nuts, height: crown.y }
}

/**
 * One mass of leaves in a broadleaf crown.
 *
 * These were bare twenty-sided icosahedra, and with flat faces every tree read
 * as a green die. Subdivided and welded so it shades smooth, lumped so the
 * outline breaks up, and — the part that matters most — with its normals bent
 * outward from the centre of the whole crown rather than its own, so a crown
 * of several masses lights as one soft volume: bright on the sun side, shade
 * on the far side, instead of every lump carrying its own highlight.
 *
 * Carries `aLeafShade` (hollows between lumps darker), which `bakeFor` folds
 * into the vertex colour.
 */
function leafMass(
  r: number,
  detail: number,
  seed: number,
  centre: THREE.Vector3,
  crown: THREE.Vector3,
  squash: number,
  normalBlend = 0.65,
) {
  const base = new THREE.IcosahedronGeometry(r, detail)
  base.deleteAttribute('uv')
  base.deleteAttribute('normal')
  const geo = mergeVertices(base)
  const pos = geo.attributes.position
  const shade = new Float32Array(pos.count)
  const v = new THREE.Vector3()
  const a = scatter(seed, 1.1) * 6.28
  const b = scatter(seed, 2.2) * 6.28
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).divideScalar(r)
    // A few crossed ripples — cheap, smooth, and enough to make lumps
    const lump =
      Math.sin(v.x * 3.1 + a) * Math.sin(v.z * 2.9 + b) * 0.5 +
      Math.sin(v.y * 3.7 + v.x * 1.3 + b) * 0.3 +
      Math.sin((v.x + v.z) * 5.3 + a) * 0.2
    const k = 1 + lump * 0.17
    v.multiplyScalar(r * k)
    v.y *= v.y < 0 ? squash * 0.75 : squash
    v.add(centre)
    pos.setXYZ(i, v.x, v.y, v.z)
    shade[i] = THREE.MathUtils.clamp(0.86 + lump * 0.3, 0.6, 1.1)
  }
  geo.computeVertexNormals()

  const nrm = geo.attributes.normal
  const n = new THREE.Vector3()
  const out = new THREE.Vector3()
  for (let i = 0; i < nrm.count; i++) {
    n.fromBufferAttribute(nrm, i)
    out.fromBufferAttribute(pos, i).sub(crown)
    out.y *= 1.4
    out.normalize()
    n.lerp(out, normalBlend).normalize()
    nrm.setXYZ(i, n.x, n.y, n.z)
  }
  geo.setAttribute('aLeafShade', new THREE.BufferAttribute(shade, 1))
  return geo
}

/**
 * A broadleaf mid-story tree: short trunk, a few lumpy canopy blobs. This is
 * the layer that turns "beach with palms" into "overgrown interior" — it
 * fills the silhouette between the palm crowns and the ground.
 */
function broadleaf(seed: number) {
  const rand = (n: number) => fbm(seed * 8.3 + n * 3.1, seed * 5.7 - n * 2.3)
  const height = 3.8 + rand(1) * 3.2
  const trunk = new THREE.CylinderGeometry(0.16, 0.3, height, 5, 2)
  trunk.translate(0, height / 2, 0)
  trunk.rotateY(rand(2) * Math.PI * 2)
  trunk.rotateZ((rand(3) - 0.5) * 0.22)

  // A broad core with smaller masses round its shoulders — wider than tall,
  // the umbrella a tree grows into when it is reaching for light
  const spread = 1.9 + rand(4) * 1.4
  const crown = new THREE.Vector3(0, height + 0.5, 0)
  const canopy: THREE.BufferGeometry[] = [
    leafMass(spread * 0.95, 1, seed * 5 + 1, crown, crown, 0.66),
  ]
  const lumps = 5 + Math.floor(scatter(seed, 4.4) * 3)
  const turn = scatter(seed, 5.5) * Math.PI * 2
  for (let i = 0; i < lumps; i++) {
    const s = (n: number) => scatter(seed * 13 + i * 5 + n, 6.6)
    const angle = turn + (i / lumps) * Math.PI * 2 + (s(1) - 0.5) * 0.7
    const out = spread * (0.62 + s(2) * 0.3)
    const centre = new THREE.Vector3(
      Math.cos(angle) * out,
      crown.y + (s(3) - 0.35) * spread * 0.55,
      Math.sin(angle) * out,
    )
    const r = spread * (0.42 + s(4) * 0.22)
    canopy.push(leafMass(r, 1, seed * 5 + i + 2, centre, crown, 0.8))
  }

  return { trunk, canopy, height }
}

/**
 * One crown of the closed forest, at unit spread, centred on the origin.
 *
 * A few hundred broadleaf trees spread over a whole island read from the sea
 * as lollipops on a lawn: you see every trunk and the bright ground between
 * them. A tropical slope is a single lumpy roof of crowns with dark gaps, and
 * that roof is what this builds — thousands of these, with no fringe and only
 * three shoulder lumps, since they are mostly seen from a hundred metres off.
 * A handful are built and the rest are scaled and turned copies. `detail` 0
 * is the out-at-sea version: a quarter of the triangles, and at that range a
 * crown is a couple of dozen pixels. `lumpDetail` drops just the shoulder
 * lumps, which is how a phone keeps a smooth core at a third of the cost.
 */
function jungleCrown(seed: number, detail = 1, lumpDetail = detail) {
  // Keep the same four masses at both distances. In a spreading tree the
  // limbs flatten and reach past the central leader. In an upright tree the
  // limbs spiral up the leader, tightening as they climb.
  const fan = seed % 5 === 0 || seed % 5 === 4
  const upright = seed % 5 === 1
  const crown = new THREE.Vector3(0, upright ? 0.1 : 0, 0)
  const coreShape = fan ? 0.49 : upright ? 1.14 : 0.68
  const sideShape = fan ? 0.54 : upright ? 0.94 : 0.75
  const parts = [leafMass(upright ? 0.81 : 0.92, detail, seed * 5 + 1, crown, crown, coreShape)]
  const turn = scatter(seed, 5.5) * Math.PI * 2
  for (let i = 0; i < 3; i++) {
    const s = (n: number) => scatter(seed * 13 + i * 5 + n, 6.6)
    const angle = turn + i * (upright ? 2.4 : 2.09) + (s(1) - 0.5) * 0.95
    const out = (fan ? 0.75 : upright ? 0.64 - i * 0.1 : 0.56) + s(2) * 0.32
    const lift = upright ? -0.16 + i * 0.32 : fan ? 0.1 : 0.06
    const y = lift + (s(3) - 0.5) * (fan ? 0.32 : 0.59)
    const centre = new THREE.Vector3(Math.cos(angle) * out, y, Math.sin(angle) * out)
    const radius = 0.43 + s(4) * 0.28 + (fan ? 0.07 : 0)
    parts.push(leafMass(radius, lumpDetail, seed * 5 + i + 2, centre, crown, sideShape, 0.39))
  }
  return mergeGeometries(parts, false) as THREE.BufferGeometry
}

/** A hanging vine — a drooping strip of quads down a rock face or trunk. */
function vine(seed: number) {
  const rand = (n: number) => fbm(seed * 6.3 + n * 2.9, seed * 3.7 - n * 1.4)
  const len = 1.6 + rand(1) * 2.8
  const geo = new THREE.PlaneGeometry(0.22 + rand(2) * 0.2, len, 1, 4)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) + len / 2) / len // 0 bottom → 1 top
    // Droop outward as it hangs, slight S-curve
    pos.setZ(i, pos.getZ(i) + (1 - t) * (1 - t) * (0.3 + rand(3) * 0.5))
    pos.setX(i, pos.getX(i) + Math.sin(t * 4 + rand(4) * 6) * 0.12)
  }
  geo.translate(0, -len / 2, 0) // hang from the anchor point
  geo.rotateY(rand(5) * Math.PI * 2)
  geo.computeVertexNormals()
  return geo
}

/** A bleached dead trunk — a snag that sells "this island has weather". */
function deadTree(seed: number) {
  const rand = (n: number) => fbm(seed * 7.7 + n * 3.9, seed * 4.1 - n * 2.2)
  const height = 2.6 + rand(1) * 3.4
  const geo = new THREE.CylinderGeometry(0.09, 0.24, height, 5, 3)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) + height / 2) / height
    pos.setX(i, pos.getX(i) + t * t * (rand(2) - 0.5) * 2.2)
  }
  geo.translate(0, height / 2, 0)
  geo.rotateY(rand(3) * Math.PI * 2)
  geo.rotateZ((rand(4) - 0.5) * 0.5)
  geo.computeVertexNormals()
  return geo
}

/**
 * A grass tuft: a handful of blades arcing away from a common root.
 *
 * Fewer, wider blades per tuft and more tufts covers far more ground for the
 * same triangle budget, and coverage is what the eye reads — a hillside with
 * gaps between clumps looks mown no matter how good the clumps are.
 */
function grassTuft(seed: number, scale = 1, dune = false) {
  const rand = (n: number) => fbm(seed * 5.9 + n * 2.7, seed * 3.3 - n * 1.9)
  const blades: THREE.BufferGeometry[] = []
  // Narrow blades that keep their width and pinch at the tip. The old ones
  // were a hand's width and tapered from the root, so close up each tuft read
  // as a bunch of green paper spikes.
  //
  // `scale` is the strand's: dune grass is a hand or two high, not a metre, and
  // blades shrink in width a little more slowly than in height so a short tuft
  // doesn't turn to needles.
  const count = (dune ? 8 : 5) + Math.floor(rand(1) * 3)
  for (let i = 0; i < count; i++) {
    if (dune) {
      // A tight shared root, slender new leaves in the middle and longer
      // wind-bent arcs on the outside. Give each one a distinct bearing.
      const age = i / count
      const h = (0.65 + scatter(seed + i, 4.2) * 0.7) * scale
      const blade = leafBlade(0.018 + scatter(seed + i, 2.6) * 0.017, h, h * (0.17 + age * 0.64), 3, 0.52, true)
      blade.rotateX(age * 0.6)
      blade.translate(0, 0, age * 0.064)
      blade.rotateY(seed + i * 2.4)
      blade.rotateZ(-0.18)
      blades.push(blade)
      continue
    }
    const h = (0.6 + rand(i + 2) * 1.2) * scale
    const blade = leafBlade(
      (0.075 + rand(i + 4) * 0.06) * (0.55 + 0.45 * scale),
      h,
      (0.26 + rand(i + 5) * 0.5) * scale,
      2,
      0.62,
      true,
    )
    blade.rotateY(rand(i + 8) * Math.PI * 2)
    blade.rotateZ((rand(i + 6) - 0.5) * 0.4)
    blade.translate((rand(i + 10) - 0.5) * 0.5 * (0.5 + 0.5 * scale), 0, (rand(i + 12) - 0.5) * 0.5 * (0.5 + 0.5 * scale))
    blades.push(blade)
  }
  return mergeGeometries(blades, false) as THREE.BufferGeometry
}

/**
 * A weathered stone. The old version was a gently-wobbled icosahedron and it
 * read as dough: smooth, pale, and perched on the sand. Three things make a
 * rock read as rock — creases (ridged noise, baked dark in the seams), a
 * cleavage plane or two (broken faces where the stone sheared), and a sit
 * that buries the bottom curve instead of showing it.
 *
 * `detail` trades vertices for nearness: beach stones get 2 (you stand over
 * them), hillside boulders stay at 1 since they're read at thirty metres.
 * The baked `aCrease` attribute survives `bakePlant` — shadeStone folds it
 * into the vertex colours after the tint is written.
 */
function stoneGeometry(seed: number, radius: number, detail: number) {
  const rand = (n: number) => fbm(seed * 12.7 + n * 3.9, seed * 6.3 - n * 2.2)
  // Welded before displacement so normals come out smooth — flat facets are
  // what made the old ones read as cut gems rather than weathered stone
  const geo = mergeVertices(new THREE.IcosahedronGeometry(radius, detail))
  const pos = geo.attributes.position
  const v = new THREE.Vector3()
  // Cleavage planes — flat faces where the stone broke. One always, a second
  // on about half of them, each pushed in a little past the surface.
  const planeA = new THREE.Vector3(rand(1) - 0.5, rand(2) - 0.5, rand(3) - 0.5).normalize()
  const planeB = new THREE.Vector3(rand(4) - 0.5, rand(5) - 0.5, rand(6) - 0.5).normalize()
  const cutA = (rand(7) - 0.3) * radius * 0.85
  const cutB = (rand(8) - 0.35) * radius * 0.85
  const hasB = rand(9) > 0.45
  const squash = 0.52 + rand(10) * 0.3
  const crease = new Float32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    const ux = v.x / radius
    const uy = v.y / radius
    const uz = v.z / radius
    const coarse = fbm(ux * 1.8 + seed, uz * 1.8 - seed)
    const mid = fbm(uy * 3.6 + seed * 3, ux * 3.4)
    // Ridged noise folds back on itself — the creases are the cracks
    const fold = 1 - Math.abs(2 * fbm(ux * 3.1 + seed * 5, uz * 3.1 + uy * 2.6) - 1)
    const fine = fbm(ux * 6.4 + seed * 7, uz * 6.4)
    v.multiplyScalar(0.84 + coarse * 0.22 + mid * 0.12 + fold * 0.17 + fine * 0.08)
    const dA = v.dot(planeA) - cutA
    if (dA > 0) v.addScaledVector(planeA, -dA * 0.9)
    if (hasB) {
      const dB = v.dot(planeB) - cutB
      if (dB > 0) v.addScaledVector(planeB, -dB * 0.85)
    }
    v.y *= squash
    pos.setXYZ(i, v.x, v.y, v.z)
    // Creases and undersides darken, exposed crowns keep the light
    crease[i] = THREE.MathUtils.clamp(
      0.66 + fold * 0.42 + fine * 0.28 - coarse * 0.22 + (uy > 0 ? 0.06 : -0.12),
      0.48,
      1.14,
    )
  }
  geo.setAttribute('aCrease', new THREE.BufferAttribute(crease, 1))
  geo.computeVertexNormals()
  geo.rotateY(rand(11) * Math.PI * 2)
  geo.rotateX((rand(12) - 0.5) * 0.5)
  geo.computeBoundingBox()
  const box = geo.boundingBox as THREE.Box3
  const height = Math.max(box.max.y - box.min.y, 0.1)
  // Bury the bottom curve. A stone that shows its whole underside floats;
  // anywhere from a settled perch to nearly swallowed by the sand is right.
  const sink = box.min.y + height * (0.14 + rand(13) * 0.3)
  return { geo, sink }
}

/**
 * Fold the baked creases into the plant tint and give each stone its own
 * tone, fresh black basalt through sun-greyed, so a beach of them stops
 * reading as one object copied fifty times. `pale` is a lump of bleached
 * coral rubble: the layer's colour is basalt, so it is lifted back past it.
 */
function shadeStone(geo: THREE.BufferGeometry, seed: number, pale = false) {
  const crease = geo.getAttribute('aCrease') as THREE.BufferAttribute
  const color = geo.getAttribute('color') as THREE.BufferAttribute
  if (!crease || !color) return
  const tone = fbm(seed * 3.3, seed * 8.1)
  const lift = pale ? 1.9 : 1
  const r = THREE.MathUtils.lerp(0.62, 1.14, tone) * lift
  const g = THREE.MathUtils.lerp(0.64, 1.07, tone) * lift * (pale ? 0.97 : 1)
  const b = THREE.MathUtils.lerp(0.7, 1.0, tone) * lift * (pale ? 0.88 : 1)
  for (let i = 0; i < color.count; i++) {
    const c = crease.getX(i)
    color.setXYZ(i, color.getX(i) * c * r, color.getY(i) * c * g, color.getZ(i) * c * b)
  }
  geo.deleteAttribute('aCrease')
}

/**
 * Dune grass is straw and olive where inland grass is green: pull the red up
 * and the blue down on a tuft's vertex colours by how far onto the beach it
 * stands (0–1). The grass material is green, so the red needs a big factor
 * before the yellow shows.
 */
function strawTint(geo: THREE.BufferGeometry, edge: number) {
  const color = geo.getAttribute('color') as THREE.BufferAttribute
  if (!color) return
  const r = 1 + edge * 1.05
  const g = 1 - edge * 0.06
  const b = 1 - edge * 0.4
  for (let i = 0; i < color.count; i++) color.setXYZ(i, color.getX(i) * r, color.getY(i) * g, color.getZ(i) * b)
}

/** Sun-bleached limb with a bent spine, a splintered end and snapped forks. */
function driftwood(seed: number, low: boolean) {
  const rand = (n: number) => scatter(seed, n * 2.4)
  const len = 1.1 + rand(1) * 2.05
  const radius = 0.09 + rand(2) * 0.085
  const bow = (rand(3) - 0.5) * 0.52
  const spine = (t: number) => new THREE.Vector3(
    (t - 0.5) * len, radius * (0.32 + 0.24 * Math.sin(t * 5.6 + seed)), Math.sin(t * Math.PI) * bow,
  )
  const log = new THREE.CylinderGeometry(radius * 0.48, radius, len, low ? 6 : 8, low ? 3 : 5)
  barkUv(log, len, 2)
  const pos = log.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / len + 0.5
    const p = spine(t)
    const y = pos.getX(i)
    const z = pos.getZ(i)
    // Use position so both copies of the seam and caps meet at the break.
    const grain = Math.sin(y * 44 + z * 21 + seed)
    const split = Math.abs(t - 0.5) > 0.49 ? radius * (0.69 * grain + 0.32 * z / radius) : 0
    pos.setXYZ(i, p.x + split, p.y - y * (0.97 + grain * 0.13), p.z + z)
  }
  log.computeVertexNormals()
  const parts: THREE.BufferGeometry[] = [log]
  const count = low || rand(5) < 0.54 ? 1 : 2
  for (let i = 0; i < count; i++) {
    const p = spine(0.16 + i * 0.35 + rand(6 + i) * 0.24)
    const length = (0.14 + rand(8 + i) * 0.15) * len
    const fork = new THREE.CylinderGeometry(radius * 0.15, radius * 0.51, length, 5, 2)
    barkUv(fork, length)
    const fp = fork.attributes.position
    for (let v = 0; v < fp.count; v++) {
      const t = fp.getY(v) / length + 0.5
      fp.setX(v, fp.getX(v) + t * t * length * 0.23)
    }
    fork.computeVertexNormals()
    fork.translate(0, length * 0.5, 0)
    fork.rotateX((i ? -1 : 1) * (1.02 + rand(10 + i) * 0.47))
    fork.rotateZ(-0.72)
    parts.push(fork.translate(p.x, p.y, p.z))
  }
  const geo = mergeGeometries(parts, false) as THREE.BufferGeometry
  return geo.rotateY(rand(4) * Math.PI * 2)
}

/**
 * Low dune scrub. A few squashed blobs of mass with leaves fringing out of
 * them — the mass is what reads at fifty metres, the fringe is what stops it
 * looking like a boulder at five.
 */
function scrubBush(seed: number, low: boolean) {
  const rand = (n: number) => fbm(seed * 6.8 + n * 5.1, seed * 3.2 - n * 2.7)
  const parts: THREE.BufferGeometry[] = []
  const clumps = 3 + Math.floor(rand(1) * 3)
  const middle = new THREE.Vector3(0, 0.35, 0)
  for (let i = 0; i < clumps; i++) {
    const r = 0.26 + rand(i + 2) * 0.34
    const centre = new THREE.Vector3(
      (rand(i + 6) - 0.5) * 1.1,
      r * 0.7 + rand(i + 3) * 0.35,
      (rand(i + 7) - 0.5) * 1.1,
    )
    // Small enough that the coarsest mesh does, as long as it shades smooth.
    // Unwelded for the merge — the blades below come out that way too.
    parts.push(leafMass(r, 0, seed * 7 + i, centre, middle, 0.72).toNonIndexed())
  }
  // The leaves are sprays off the same atlas as the trees, scattered over the
  // masses. Flat blades were what made the dune scrub read as green paper
  // cut-outs a few steps up the beach.
  const mass = mergeGeometries(parts, false) as THREE.BufferGeometry
  const cards = leafCards(mass, { count: low ? 16 : 34, length: 0.5, seed: seed * 13 + 5, fold: false, lean: 0.6, depth: 0.08 })
  shrinkCore(mass, 0.88, middle)
  return { mass, cards }
}

/**
 * A scatter of coastal blossoms to sit on top of a shrub: little squashed
 * gems, each turned to face the way the bush's dome does at that spot, spread
 * over the crown so they read as flowers on it rather than confetti above it.
 *
 * They started as flat five-petal stars, and from anywhere a person stands
 * those were edge-on slivers — a hibiscus seen from below is a coloured blob,
 * not a plane, so these have thickness. Non-indexed with the same attributes
 * as the scrub so the colour bake and merge treat it alike.
 */
function blossomCluster(seed: number) {
  const rand = (n: number) => fbm(seed * 9.1 + n * 3.7, seed * 4.3 - n * 2.1)
  const up = new THREE.Vector3(0, 1, 0)
  const count = 14 + Math.floor(rand(1) * 9)
  const blooms: THREE.BufferGeometry[] = []
  for (let i = 0; i < count; i++) {
    // A hibiscus is a hand across. Larger than that and a cluster read as a
    // heap of pink stones from a step away
    const radius = 0.08 + rand(i * 3 + 4) * 0.06
    const bloom = new THREE.IcosahedronGeometry(radius, 0)
    bloom.deleteAttribute('uv')
    // Flattened along its own up, so it is a disc with some body to it
    const pos = bloom.attributes.position
    for (let v = 0; v < pos.count; v++) pos.setY(v, pos.getY(v) * 0.55)
    // Normals of the ellipsoid the facets approximate: flat-shaded, eight
    // pink facets read as a gem; smooth, they read as a soft petal mass
    const soft = new Float32Array(pos.count * 3)
    const sn = new THREE.Vector3()
    for (let v = 0; v < pos.count; v++) {
      sn.set(pos.getX(v), pos.getY(v) / 0.3, pos.getZ(v)).normalize()
      soft.set([sn.x, sn.y, sn.z], v * 3)
    }
    bloom.setAttribute('normal', new THREE.BufferAttribute(soft, 3))

    const bearing = rand(i * 3 + 2) * Math.PI * 2
    const spread = 0.1 + rand(i * 3 + 3) * 0.62
    // Over the dome of the bush: high in the middle, sunk toward the rim
    const lift = 0.32 + 0.68 * Math.sqrt(Math.max(0, 1 - (spread / 0.8) ** 2))
    // Up on the crown, out toward the viewer at the rim, with a little scatter
    const lean = Math.min(spread / 0.8, 1) * 1.15
    const facing = new THREE.Vector3(
      Math.cos(bearing) * lean + (rand(i * 3 + 5) - 0.5) * 0.5,
      1,
      Math.sin(bearing) * lean + (rand(i * 3 + 6) - 0.5) * 0.5,
    ).normalize()
    bloom.rotateY(rand(i * 3 + 7) * Math.PI * 2)
    bloom.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, facing))
    bloom.translate(Math.cos(bearing) * spread, lift, Math.sin(bearing) * spread)
    blooms.push(bloom)
  }
  return mergeGeometries(blooms, false) as THREE.BufferGeometry
}

/**
 * A fern — wider, drooping fronds that fill the understory between trees.
 * `cut` fronds carry the pinnate cut-out (leaftex fernTexture) and are drawn
 * wider, since the gaps between the pinnae take away about half the area.
 */
function fernClump(seed: number, cut = false) {
  const rand = (n: number) => fbm(seed * 4.7 + n * 2.1, seed * 6.2 - n * 3.4)
  const fronds: THREE.BufferGeometry[] = []
  const count = 5 + Math.floor(rand(1) * 4)
  for (let i = 0; i < count; i++) {
    const h = 0.7 + rand(i + 2) * 1.15
    // Wide and heavily arched — a fern's whole read is the droop
    const frond = leafBlade((0.42 + rand(i + 4) * 0.28) * (cut ? 1.45 : 1), h, 0.55 + rand(i + 5) * 0.5, 4)
    frond.rotateZ(0.5 + rand(i + 6) * 0.65)
    frond.rotateY(rand(i + 8) * Math.PI * 2)
    frond.translate((rand(i + 10) - 0.5) * 0.35, 0, (rand(i + 12) - 0.5) * 0.35)
    fronds.push(frond)
  }
  return mergeGeometries(fronds, false) as THREE.BufferGeometry
}

/** A fallen inland log — longer and darker than beach driftwood. */
function fallenLog(seed: number) {
  const rand = (n: number) => fbm(seed * 8.9 + n * 2.6, seed * 3.8 - n * 4.2)
  const len = 3.4 + rand(1) * 4.5
  const geo = new THREE.CylinderGeometry(0.16 + rand(2) * 0.14, 0.2 + rand(3) * 0.16, len, 6, 2)
  geo.rotateZ(Math.PI / 2)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, pos.getY(i) + Math.sin(pos.getX(i) * 1.4) * 0.12)
  }
  geo.computeVertexNormals()
  geo.rotateY(rand(4) * Math.PI * 2)
  geo.rotateX((rand(5) - 0.5) * 0.18)
  return geo
}

/**
 * A coral head about a metre across: a lumpy brain dome, a table plate on a
 * stalk, or a clutch of staghorn branches. Uncoloured — the hue goes on per
 * head when it is planted. All three come out indexed with no uvs, so they
 * merge into one batch.
 */
function coralHead(seed: number) {
  const kind = Math.floor(scatter(seed, 1.9) * 3) % 3
  if (kind === 0) {
    const base = new THREE.IcosahedronGeometry(0.55 + scatter(seed, 2.1) * 0.5, 1)
    base.deleteAttribute('uv')
    base.deleteAttribute('normal')
    const geo = mergeVertices(base)
    const pos = geo.attributes.position
    const v = new THREE.Vector3()
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i)
      const lump = 1 + (noise2(v.x * 3.1 + seed, v.z * 3.1 - seed) - 0.5) * 0.35
      v.multiplyScalar(lump)
      v.y = Math.max(v.y * 0.62, -0.1)
      pos.setXYZ(i, v.x, v.y, v.z)
    }
    geo.computeVertexNormals()
    return geo
  }
  if (kind === 1) {
    const r = 0.55 + scatter(seed, 2.3) * 0.5
    const stem = new THREE.CylinderGeometry(0.07, 0.12, 0.42, 5, 1)
    stem.translate(0, 0.21, 0)
    const plate = new THREE.CylinderGeometry(r, r * 0.86, 0.1, 10, 1)
    plate.translate(0, 0.46, 0)
    plate.rotateZ((scatter(seed, 2.7) - 0.5) * 0.3)
    for (const g of [stem, plate]) g.deleteAttribute('uv')
    return mergeGeometries([stem, plate], false) as THREE.BufferGeometry
  }
  const parts: THREE.BufferGeometry[] = []
  const n = 5 + Math.floor(scatter(seed, 3.1) * 4)
  for (let i = 0; i < n; i++) {
    const len = 0.45 + scatter(seed + i, 3.7) * 0.55
    const twig = new THREE.ConeGeometry(0.06, len, 5, 1)
    twig.deleteAttribute('uv')
    twig.translate(0, len / 2, 0)
    twig.rotateZ((scatter(seed + i, 4.3) - 0.5) * 1.1)
    twig.rotateY(scatter(seed + i, 4.9) * Math.PI * 2)
    parts.push(twig)
  }
  return mergeGeometries(parts, false) as THREE.BufferGeometry
}

/** A larger boulder — breaks the smooth green slopes into something geological. */
function boulder(seed: number) {
  return stoneGeometry(seed, 1.8 + fbm(seed * 10.2, seed * 6.6) * 2.8, 1)
}

// Perspective against the wet sand: deep olive and bronze below the last
// wash, sun-bleached gold above it. Each strip has its own exposed ridges.
function tintWrack(geo: THREE.BufferGeometry, seed: number, dry: boolean) {
  const pos = geo.getAttribute('position')
  const col = geo.getAttribute('color')
  const warm = scatter(seed, 68.1)
  const r = dry ? 3.0 + warm : 1.35 + warm * 1.35
  const g = dry ? 1.3 + warm * 0.5 : 0.95 + warm * 0.2
  const b = dry ? 0.8 + warm * 0.2 : 0.62
  for (let i = 0; i < pos.count; i++) {
    const lift = 0.78 + pos.getY(i) * 4 + 0.12 * Math.sin(pos.getX(i) * 27 + pos.getZ(i) * 18)
    col.setXYZ(i, col.getX(i) * r * lift, col.getY(i) * g * lift, col.getZ(i) * b * lift)
  }
}

/**
 * A beach shell, a few centimetres across, lying on its side or back.
 * 0 is a scallop (a ribbed fan), 1 a cone shell (a stack of whorls), 2 a
 * whelk (a rounded body with a short spire). Every piece comes out indexed
 * with a uv; the caller makes it non-indexed to match the wrack batch.
 */
function shellGeometry(seed: number, kind: number, R: number) {
  let geo: THREE.BufferGeometry
  if (kind === 0) {
    const N = 9
    const span = 2.3
    const pos: number[] = [0, 0.05 * R, 0]
    for (let ring = 0; ring < 2; ring++) {
      for (let k = 0; k <= N; k++) {
        const ang = -span / 2 + (k / N) * span
        const rib = k % 2 === 0 ? 1 : 0.9
        const rad = (ring === 0 ? 0.5 : 1) * R * rib
        const y = (ring === 0 ? 0.26 : 0.13) * R * (k % 2 === 0 ? 1.15 : 0.9)
        pos.push(Math.sin(ang) * rad, y, Math.cos(ang) * rad)
      }
    }
    const idx: number[] = []
    const inner = (k: number) => 1 + k
    const outer = (k: number) => 1 + (N + 1) + k
    for (let k = 0; k < N; k++) {
      idx.push(0, inner(k), inner(k + 1))
      idx.push(inner(k), outer(k), outer(k + 1))
      idx.push(inner(k), outer(k + 1), inner(k + 1))
    }
    geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setIndex(idx)
    geo.computeVertexNormals()
    // A flipped fan would be culled to nothing; wind it up if the maths came out down
    const n = geo.getAttribute('normal') as THREE.BufferAttribute
    let up = 0
    for (let i = 0; i < n.count; i++) up += n.getY(i)
    if (up < 0) {
      for (let i = 0; i < idx.length; i += 3) {
        const t = idx[i + 1]
        idx[i + 1] = idx[i + 2]
        idx[i + 2] = t
      }
      geo.setIndex(idx)
      geo.computeVertexNormals()
    }
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2))
    geo.rotateX((scatter(seed, 69.1) - 0.5) * 0.5)
  } else if (kind === 1) {
    const whorls: [number, number, number, boolean][] = [
      [0.36, 0.3, 0.7, false],
      [0.3, 0.22, 0.5, true],
      [0.22, 0.05, 0.4, true],
    ]
    const parts: THREE.BufferGeometry[] = []
    let y = 0
    for (const [bottom, top, h, open] of whorls) {
      const w = new THREE.CylinderGeometry(top * R, bottom * R, h * R, 6, 1, open)
      w.translate(0, y + (h * R) / 2, 0)
      parts.push(w)
      y += h * R
    }
    geo = mergeGeometries(parts, false) as THREE.BufferGeometry
    geo.translate(0, -y / 2, 0)
    geo.rotateZ(Math.PI / 2 + (scatter(seed, 69.2) - 0.5) * 0.4)
    geo.translate(0, 0.34 * R, 0)
  } else {
    const body = mergeVertices(new THREE.IcosahedronGeometry(0.45 * R, 0))
    body.scale(1.1, 0.8, 0.9)
    body.translate(0, 0.36 * R, 0)
    const spire = new THREE.ConeGeometry(0.22 * R, 0.7 * R, 5, 1, true)
    spire.rotateZ(-Math.PI / 2)
    spire.translate(0.62 * R, 0.3 * R, 0)
    geo = mergeGeometries([body, spire], false) as THREE.BufferGeometry
  }
  geo.rotateY(scatter(seed, 69.3) * Math.PI * 2)
  return geo
}

/**
 * Shell colour: cream, bone and the odd blush. Shells ride in the wrack layer
 * (range-culled, no shadows), whose colour is a dark olive, so every channel
 * is lifted far past it, and blue the most.
 */
function shellTint(geo: THREE.BufferGeometry, seed: number) {
  const color = geo.getAttribute('color') as THREE.BufferAttribute
  const pick = scatter(seed, 70.1)
  const [r, g, b] = pick < 0.55 ? [8.4, 5.4, 10.5] : pick < 0.8 ? [9.2, 6.4, 14] : [9, 4.1, 8.2]
  for (let i = 0; i < color.count; i++) color.setXYZ(i, color.getX(i) * r, color.getY(i) * g, color.getZ(i) * b)
}

/**
 * Rocky-shore zones on a stone, by the height of each vertex: green alga at
 * the waterline, a pale barnacle band at the high-tide mark, a dab of orange
 * lichen above that. The same bands the ground shader paints on the headland
 * itself, so a boulder at the foot of a point matches the rock behind it.
 * `y0` is the height of the stone's local origin, `base` the layer's albedo
 * (the targets below are albedos, so they are divided by it).
 */
function zoneTint(geo: THREE.BufferGeometry, seed: number, y0: number, base: number) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const color = geo.getAttribute('color') as THREE.BufferAttribute
  const ss = THREE.MathUtils.smoothstep
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i)
    const pz = pos.getZ(i)
    const wy = y0 + pos.getY(i) + (fbm(px * 1.7 + seed, pz * 1.7 - seed) - 0.5) * 0.5
    const patch = ss(fbm(px * 2.6 - seed * 0.3, pz * 2.6 + wy * 1.4), 0.4, 0.62)
    const algae = ss(wy, -0.35, 0.05) * (1 - ss(wy, 0.55, 1.05)) * (0.3 + patch * 0.3)
    const barn = ss(wy, 0.85, 1.25) * (1 - ss(wy, 2.3, 2.9)) * (0.25 + patch * 0.4)
    const lichen = ss(wy, 2.5, 2.9) * (1 - ss(wy, 3.2, 3.6)) * ss(fbm(px * 1.9 + 5, pz * 1.9 - 9), 0.55, 0.72) * 0.4
    let r = color.getX(i)
    let g = color.getY(i)
    let b = color.getZ(i)
    // multiplier = lerp(1, target / base, weight): keeps the crease shading
    const mix = (w: number, tr: number, tg: number, tb: number) => {
      r *= 1 + (tr / base - 1) * w
      g *= 1 + (tg / base - 1) * w
      b *= 1 + (tb / base - 1) * w
    }
    mix(algae, 0.09, 0.115, 0.045)
    mix(barn, 0.24, 0.235, 0.2)
    mix(lichen, 0.34, 0.17, 0.03)
    color.setXYZ(i, r, g, b)
  }
}

/** Taller reeds at the heart of a tussock, older leaves bending out to the sand. */
function reedClump(seed: number) {
  const rand = (n: number) => scatter(seed, n * 3.7)
  const blades: THREE.BufferGeometry[] = []
  const count = 8 + Math.floor(rand(1) * 4)
  const size = 0.52 + rand(2) * 0.69
  const angle = rand(3) * Math.PI * 2
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1)
    const h = size * (1.21 - t * 0.44) * (0.74 + rand(i + 10) * 0.48)
    const bend = h * (0.09 + t * t * 0.67)
    const blade = leafBlade(0.037 + rand(i + 23) * 0.036, h, bend, 3, 0.62, true)
    blade.rotateZ((rand(i + 36) - 0.5) * 0.35)
    blade.rotateX(t * 0.42)
    blade.translate(0, 0, 0.11 * t)
    blade.rotateY(angle + i * 2.4)
    blades.push(blade)
  }
  return mergeGeometries(blades, false) as THREE.BufferGeometry
}

/** A young sapling — short trunk + canopy blob. Kept as two pieces so the
 *  trunk and leaf materials can stay distinct when merged into batches. */
function sapling(seed: number) {
  const rand = (n: number) => fbm(seed * 7.2 + n * 2.8, seed * 4.9 - n * 1.7)
  const height = 1.6 + rand(1) * 2.2
  const trunk = new THREE.CylinderGeometry(0.05, 0.1, height, 5, 1)
  trunk.translate(0, height / 2, 0)
  trunk.rotateY(rand(2) * Math.PI * 2)

  const spread = 0.6 + rand(3) * 0.7
  const crown = new THREE.Vector3(0, height + 0.15, 0)
  const canopy: THREE.BufferGeometry[] = [leafMass(spread, 1, seed * 3 + 1, crown, crown, 0.78)]
  const lumps = 2 + Math.floor(scatter(seed, 3.3) * 2)
  for (let i = 0; i < lumps; i++) {
    const s = (n: number) => scatter(seed * 11 + i * 3 + n, 7.7)
    const angle = (i / lumps) * Math.PI * 2 + s(1) * 1.2
    const centre = new THREE.Vector3(
      Math.cos(angle) * spread * 0.6,
      crown.y + (s(2) - 0.4) * spread * 0.5,
      Math.sin(angle) * spread * 0.6,
    )
    canopy.push(leafMass(spread * (0.5 + s(3) * 0.2), 1, seed * 3 + i + 2, centre, crown, 0.85))
  }
  return { trunk, canopy, height }
}

/** A Sally Lightfoot shore crab — vivid scarlet carapace, jointed legs, periscope eyes and ivory pincers. */
function crabMesh(seed: number) {
  const rand = (n: number) => fbm(seed * 9.4 + n * 2.1, seed * 5.8 - n * 3.3)
  const scale = 0.85 + rand(1) * 0.45
  const group = new THREE.Group()

  const shellMat = new THREE.MeshStandardMaterial({
    color: 0xc8321c, // vivid scarlet
    roughness: 0.52,
    metalness: 0.08,
  })
  const bellyMat = new THREE.MeshStandardMaterial({
    color: 0x189ea8, // electric turquoise
    roughness: 0.65,
  })
  const legMat = new THREE.MeshStandardMaterial({
    color: 0xd64822, // sunset vermilion
    roughness: 0.6,
  })
  const clawMat = new THREE.MeshStandardMaterial({
    color: 0xf5eedc, // ivory pincer tips
    roughness: 0.45,
  })
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0x111315,
    roughness: 0.2,
  })

  // Flattish disc carapace
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.12 * scale, 8, 5), shellMat)
  shell.scale.set(1.25, 0.38, 1.05)
  shell.position.y = 0.045 * scale
  group.add(shell)

  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.1 * scale, 6, 4), bellyMat)
  belly.scale.set(1.15, 0.24, 0.95)
  belly.position.y = 0.028 * scale
  group.add(belly)

  // Periscope stalk eyes
  for (const s of [-1, 1]) {
    const stalk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.006 * scale, 0.007 * scale, 0.035 * scale, 4),
      legMat,
    )
    stalk.position.set(s * 0.038 * scale, 0.075 * scale, 0.088 * scale)
    stalk.rotation.x = -0.2
    stalk.rotation.z = s * 0.15
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.01 * scale, 5, 4), eyeMat)
    eye.position.set(0, 0.018 * scale, 0)
    stalk.add(eye)
    group.add(stalk)
  }

  // 4 Jointed walking legs on each side (8 total)
  const legPivots: THREE.Group[] = []
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < 4; i++) {
      const legPivot = new THREE.Group()
      const zOff = (i - 1.5) * 0.052 * scale
      legPivot.position.set(side * 0.1 * scale, 0.035 * scale, zOff)
      const upper = new THREE.Mesh(
        new THREE.CylinderGeometry(0.011 * scale, 0.009 * scale, 0.11 * scale, 4),
        legMat,
      )
      upper.rotation.z = side * 1.15
      upper.position.set(side * 0.045 * scale, 0.02 * scale, 0)
      legPivot.add(upper)
      const lower = new THREE.Mesh(
        new THREE.ConeGeometry(0.008 * scale, 0.1 * scale, 4),
        legMat,
      )
      lower.rotation.z = side * 0.45
      lower.position.set(side * 0.085 * scale, -0.025 * scale, 0)
      legPivot.add(lower)
      group.add(legPivot)
      legPivots.push(legPivot)
    }
  }

  // Two prominent chelipeds (claws) held forward
  const claws: THREE.Group[] = []
  for (let side = -1; side <= 1; side += 2) {
    const arm = new THREE.Group()
    arm.position.set(side * 0.09 * scale, 0.045 * scale, 0.095 * scale)
    const upper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014 * scale, 0.016 * scale, 0.09 * scale, 4),
      legMat,
    )
    upper.rotation.z = side * -0.65
    upper.rotation.y = side * 0.55
    arm.add(upper)
    const pincer = new THREE.Mesh(
      new THREE.ConeGeometry(0.022 * scale, 0.075 * scale, 4),
      clawMat,
    )
    pincer.rotation.x = -Math.PI / 2
    pincer.rotation.y = side * 0.35
    pincer.position.set(side * 0.045 * scale, 0.015 * scale, 0.065 * scale)
    arm.add(pincer)
    group.add(arm)
    claws.push(arm)
  }

  group.userData.legs = legPivots
  group.userData.claws = claws
  return group
}

/** A sunning lizard — long body, tiny legs, the rock's little tenant. */
function lizardMesh(seed: number) {
  const rand = (n: number) => fbm(seed * 6.6 + n * 3.4, seed * 4.2 - n * 2.1)
  const group = new THREE.Group()
  const mat = new THREE.MeshStandardMaterial({ color: 0x5a6b3c, roughness: 0.88 })
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.14, 3, 5), mat)
  body.rotation.z = Math.PI / 2
  body.position.y = 0.03
  group.add(body)
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.028, 5, 4), mat)
  head.position.set(0.1, 0.035, 0)
  group.add(head)
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.12, 4), mat)
  tail.rotation.z = Math.PI / 2
  tail.position.set(-0.12, 0.03, 0)
  group.add(tail)
  for (let i = 0; i < 4; i++) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.005, 0.05, 3), mat)
    leg.position.set((i < 2 ? 0.04 : -0.04), 0.015, (i % 2 === 0 ? 0.04 : -0.04))
    leg.rotation.x = (i % 2 === 0 ? 1 : -1) * 0.9
    group.add(leg)
  }
  group.scale.setScalar(0.85 + rand(1) * 0.4)
  return group
}

/** A butterfly — two wing planes that flap in update. */
function butterflyMesh(seed: number) {
  const rand = (n: number) => fbm(seed * 8.1 + n * 1.9, seed * 3.5 - n * 4.4)
  const group = new THREE.Group()
  const tone = rand(1) > 0.5 ? 0xc4a35a : 0x6a8c4e
  // Lit, not unlit: an unlit wing keeps its full daylight colour after dark
  // and turns into a scrap of neon drifting over a black hillside.
  const wingMat = new THREE.MeshLambertMaterial({
    color: tone,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
  })
  const left = new THREE.Mesh(new THREE.CircleGeometry(0.09 + rand(2) * 0.05, 5), wingMat)
  const right = left.clone()
  left.position.x = -0.06
  right.position.x = 0.06
  left.rotation.y = 0.35
  right.rotation.y = -0.35
  group.add(left, right)
  group.userData.left = left
  group.userData.right = right
  return group
}

/**
 * Flat triangles with a colour per corner, for the gull's wing and tail.
 * `mirror` builds the left-hand twin: x flipped and the winding reversed with
 * it, or a double-sided material lights the mirrored face from behind and the
 * left wing comes out near-black.
 */
function paintedTris(points: number[][], colors: number[][], tris: number[][], mirror = false) {
  const pos: number[] = []
  const col: number[] = []
  for (const t of tris) {
    for (const k of mirror ? [t[0], t[2], t[1]] : t) {
      const [x, y, z] = points[k]
      pos.push(mirror ? -x : x, y, z)
      col.push(...colors[k])
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geo.computeVertexNormals()
  return geo
}

/** A wing, root at the origin, reaching out along +x (or −x for the left). */
function gullWing(left = false) {
  const grey = [0.74, 0.76, 0.78]
  const pale = [0.86, 0.87, 0.88]
  const black = [0.08, 0.08, 0.09]
  return paintedTris(
    [
      [0, 0, 0.06], // 0 shoulder, leading edge
      [0, 0, -0.08], // 1 shoulder, trailing edge
      [0.24, 0.05, 0.07], // 2 wrist, leading edge
      [0.24, 0.05, -0.08], // 3 wrist, trailing edge
      [0.43, 0.0, -0.01], // 4 hand, leading edge
      [0.41, 0.0, -0.11], // 5 hand, trailing edge
      [0.47, -0.01, -0.03], // 6 where the black starts, leading edge
      [0.45, -0.01, -0.12], // 7 where the black starts, trailing edge
      [0.62, -0.06, -0.13], // 8 tip
    ],
    [grey, pale, grey, pale, grey, grey, black, black, black],
    [
      [0, 2, 1],
      [1, 2, 3],
      [2, 4, 3],
      [3, 4, 5],
      [4, 6, 5],
      [5, 6, 7],
      [6, 8, 7],
    ],
    left,
  )
}

/** A short fan of tail behind the body. */
function gullTail() {
  const pale = [0.9, 0.9, 0.9]
  return paintedTris(
    [
      [-0.04, 0.02, -0.15],
      [0.04, 0.02, -0.15],
      [-0.07, 0.01, -0.3],
      [0.07, 0.01, -0.3],
    ],
    [pale, pale, pale, pale],
    [
      [0, 2, 1],
      [1, 2, 3],
    ],
  )
}

/** A beach gull — body + wings, smaller and lower than the thermal birds. */
function gullMesh(seed: number) {
  const rand = (n: number) => fbm(seed * 5.2 + n * 2.7, seed * 7.9 - n * 1.3)
  const group = new THREE.Group()
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0xd8d2c4 })
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), bodyMat)
  body.scale.set(1, 0.7, 1.6)
  group.add(body)
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.07, 5, 4), bodyMat)
  head.position.set(0, 0.04, 0.16)
  group.add(head)
  const beak = new THREE.Mesh(
    new THREE.ConeGeometry(0.018, 0.07, 4).rotateX(Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0xd2a43a }),
  )
  beak.position.set(0, 0.03, 0.25)
  group.add(beak)

  // A gull's wing is two panels with a bend at the wrist — the inner arm
  // lifts, the hand sweeps back and drops, and the tip is black. A flat
  // rectangle either side of a sphere read as a satellite.
  const wingMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
  const left = new THREE.Mesh(gullWing(true), wingMat)
  const right = new THREE.Mesh(gullWing(), wingMat)
  // Hinged at the shoulder, so the flap swings the whole wing from the body
  left.position.set(-0.07, 0.03, 0.02)
  right.position.set(0.07, 0.03, 0.02)
  left.rotation.z = 0.15
  right.rotation.z = -0.15
  group.add(left, right)

  const tail = new THREE.Mesh(gullTail(), wingMat)
  group.add(tail)
  group.userData.left = left
  group.userData.right = right
  group.scale.setScalar(0.85 + rand(1) * 0.35)
  return group
}

export function createIsland(scene: THREE.Scene, opts: IslandOptions): Island {
  const low = opts.lowPower ?? false
  /**
   * The forest roof, by budget. A phone's is a third as many crowns, each
   * stretched wide to keep the cover. Held in the hand that reads as forest;
   * on a monitor every crown is a blocky slab with sunlit hill between, so a
   * desktop on the light budget (built-in graphics) gets a roof in between:
   * `spacing` is the planting grid in metres, `cards` the leaf sprays on each
   * crown, `floor` how far the ground under the roof is painted toward shade
   * (the full budget shades it by light instead, see the canopy map), and
   * `lump` the subdivision of each crown's three shoulder masses: at 0 they
   * are twelve-cornered and, looked down on from a ridge or the parachute,
   * a roof of them is a field of angular slabs.
   * Timed on Intel UHD at 1080p: the in-between roof is 2,312 crowns against
   * the phone's 1,366, about 1.5 ms a frame from the sea and 3.5 ms standing
   * under it. Sprays cost more than crowns there, hence only 32 of them.
   * Rounded shoulders add 0.23M triangles: about 1 ms from outside, nothing
   * measurable from under the roof, where their undersides are cut away.
   * `open` lets a crown's core drop out seen close from below (foliage.ts
   * `openBelow`): about 1 ms at the forest's edge and inside it. Off on a
   * phone, whose thirty sprays a crown would leave holes without the core.
   */
  const ROOF = !low
    ? { spacing: 6.8, cards: 64, floor: 0.45, wanted: 4500, lump: 1, open: true }
    : opts.bigScreen
      ? { spacing: 8.4, cards: 32, floor: 0.9, wanted: 3200, lump: 1, open: true }
      : { spacing: 11, cards: 30, floor: 0.75, wanted: 1800, lump: 0, open: false }
  const haze = opts.hazeColor.clone()
  const foliage = createFoliage(haze, { lowPower: opts.lowPower })
  const group = new THREE.Group()
  group.name = 'Island'
  group.position.set(opts.x, 0, opts.z)
  scene.add(group)

  // —— terrain ————————————————————————————————————————————————
  // A touch denser than before so carved cliff faces (≈10–12 m run) span more
  // than a cell or two and actually read as walls instead of soft ramps.
  const segments = low ? 140 : 220
  const step = (SPAN * 2) / segments

  /**
   * The terrain grid, evaluated once.
   *
   * Planting is rejection sampling — tens of thousands of candidates, each
   * asking for a height and two more for the local slope — and `ground` is a
   * dozen noise octaves. Going back to the analytic function every time cost
   * most of a second of load. The grid is thirty-odd thousand floats.
   */
  const gridN = segments + 1
  const heights = new Float32Array(gridN * gridN)
  for (let j = 0; j < gridN; j++) {
    for (let i = 0; i < gridN; i++) {
      heights[j * gridN + i] = ground(-SPAN + i * step, -SPAN + j * step)
    }
  }

  /**
   * The lagoon and its barrier reef.
   *
   * What makes a high island read as Bora Bora rather than any green rock is
   * the ring of pale turquoise round it: a sandy lagoon a few metres deep, a
   * reef crest just under the surface where the swell breaks white, and deep
   * blue straight off its outer face. The sea shader already turns anything
   * shallower than ~8 m turquoise and breaks surf over anything under ~1.3 m,
   * so all of it is carved here, into the height grid, measured as distance
   * off the actual beach rather than radius from the centre — the coast is
   * nowhere near round.
   *
   * A pass cuts the crest in front of the landing cove, so the swim in from
   * the spawn comes through the gap, and three motus stand up out of the crest.
   * `reefMask` keeps how much each grid point is coral, for the ground colour.
   */
  const reefMask = new Float32Array(gridN * gridN)
  {
    const landDist = chamfer(gridN, step, (k) => heights[k] > 0)
    for (let j = 0; j < gridN; j++) {
      for (let i = 0; i < gridN; i++) {
        const k = j * gridN + i
        const h0 = heights[k]
        if (h0 > 0) continue
        const d = landDist[k]
        if (d > 150) continue
        const lx = -SPAN + i * step
        const lz = -SPAN + j * step
        const b = Math.atan2(lz, lx)
        // The reef wanders between ~60 and ~105 m off the beach
        const reefAt = 60 + noise2(Math.cos(b) * 2.2 + 13.1, Math.sin(b) * 2.2 - 4.7) * 46
        // Sand bars and coral heads scattered over the lagoon floor
        const patch = noise2(lx * 0.03 + 2.2, lz * 0.03 - 9.1)
        const floorAt = (dd: number) =>
          -0.5 - 3.4 * THREE.MathUtils.smoothstep(dd, 0, 34) +
          (patch - 0.5) * 1.8 * THREE.MathUtils.smoothstep(dd, 14, 30)
        // 0 inside the pass, 1 where the crest stands
        const crestOn = THREE.MathUtils.smoothstep(bearingGap(b, COVE_BEARING), 0.055, 0.12)
        const crestH = -0.75 + (noise2(lx * 0.07 + 5.5, lz * 0.07 - 1.3) - 0.5) * 0.8
        const crestLevel = THREE.MathUtils.lerp(floorAt(reefAt), crestH, crestOn)
        let h: number
        if (d <= reefAt) {
          const t = THREE.MathUtils.lerp(
            floorAt(d),
            crestLevel,
            THREE.MathUtils.smoothstep(d, reefAt - 16, reefAt - 1),
          )
          // The first few metres off the sand keep the beach's own wade
          h = THREE.MathUtils.lerp(h0, t, THREE.MathUtils.smoothstep(d, 0, 9))
        } else {
          // Outer face: off the crest and down to deep blue in twenty metres,
          // then let the original seabed (the wall, the abyss) take over
          const t = THREE.MathUtils.lerp(
            crestLevel,
            -20,
            THREE.MathUtils.smoothstep(d, reefAt + 1, reefAt + 22),
          )
          h = THREE.MathUtils.lerp(Math.max(h0, t), h0, THREE.MathUtils.smoothstep(d, reefAt + 18, reefAt + 32))
        }
        // Motus: the crest stands up out of the water as a low sandy islet
        let motu = 0
        for (const mb of MOTUS) {
          motu = Math.max(
            motu,
            (1 - THREE.MathUtils.smoothstep(bearingGap(b, mb), 0.05, 0.15)) *
              (1 - THREE.MathUtils.smoothstep(Math.abs(d - reefAt + 4), 5, 17)),
          )
        }
        if (motu > 0) {
          // A sandbar just under the surface, flat-topped, the swell breaking on it. As
          // islets two metres high on a six-metre grid they came out as sand
          // pyramids, and from the sea they read as traffic cones.
          const top = -0.45 + (noise2(lx * 0.05 - 3.1, lz * 0.05 + 8.2) - 0.5) * 0.3
          h = THREE.MathUtils.lerp(h, top, THREE.MathUtils.smoothstep(motu, 0.05, 0.35))
        }
        heights[k] = h
        // Coral along the crest and its outer face, and on the lagoon heads
        const onCrest = (1 - THREE.MathUtils.smoothstep(Math.abs(d - reefAt - 3), 4, 16)) * crestOn
        const heads =
          THREE.MathUtils.smoothstep(patch, 0.62, 0.78) *
          THREE.MathUtils.smoothstep(d, 20, 40) *
          (1 - THREE.MathUtils.smoothstep(d, reefAt - 22, reefAt - 8))
        reefMask[k] = Math.max(onCrest, heads * 0.8) * (1 - THREE.MathUtils.smoothstep(motu, 0.1, 0.5))
      }
    }
  }
  const gridHeight = (i: number, j: number) =>
    i < 0 || j < 0 || i >= gridN || j >= gridN
      ? ground(-SPAN + i * step, -SPAN + j * step)
      : heights[j * gridN + i]

  /**
   * The height the island is actually *drawn* at.
   *
   * The mesh only samples `ground` every few metres, so between grid lines the
   * rendered surface and the analytic function disagree by up to a metre on a
   * steep slope. Anything that trusts the function instead of the mesh — feet,
   * planted props, a pool of rainwater — ends up floating or buried. So the
   * mesh, the collider and the planting all read the same four corners.
   */
  function surface(lx: number, lz: number) {
    const gx = (lx + SPAN) / step
    const gz = (lz + SPAN) / step
    const i = Math.floor(gx)
    const j = Math.floor(gz)
    const fx = gx - i
    const fz = gz - j
    const h00 = gridHeight(i, j)
    const h10 = gridHeight(i + 1, j)
    const h01 = gridHeight(i, j + 1)
    const h11 = gridHeight(i + 1, j + 1)
    return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz
  }

  const heightAt = (x: number, z: number) => surface(x - opts.x, z - opts.z)

  // The same grid for the sea's shader. Eight bits over the band the water can
  // actually reach is ~10 cm a step, and linear filtering between texel centres
  // is the mesh's own bilinear surface — so the depth the sea reads matches the
  // sand it is drawn over. R8 filters on every WebGL2 device; floats don't.
  const SEABED_MIN = -20
  const SEABED_SPAN = 26
  const seabedBytes = new Uint8Array(gridN * gridN)
  for (let k = 0; k < seabedBytes.length; k++) {
    const t = (heights[k] - SEABED_MIN) / SEABED_SPAN
    seabedBytes[k] = Math.round(THREE.MathUtils.clamp(t, 0, 1) * 255)
  }
  const seabedTexture = new THREE.DataTexture(seabedBytes, gridN, gridN, THREE.RedFormat, THREE.UnsignedByteType)
  seabedTexture.magFilter = THREE.LinearFilter
  seabedTexture.minFilter = THREE.LinearFilter
  seabedTexture.wrapS = THREE.ClampToEdgeWrapping
  seabedTexture.wrapT = THREE.ClampToEdgeWrapping
  // Rows are gridN bytes, not a multiple of four — the default alignment would
  // shear every row a little further than the last
  seabedTexture.unpackAlignment = 1
  seabedTexture.needsUpdate = true
  const { geometry, heightOnMesh, fine } = createCoastalTerrain(SPAN, segments, surface, low)
  const seabedGrid = {
    fine,
    texture: seabedTexture,
    // Texel centres sit on the grid points, half a texel in from the edge
    rect: new THREE.Vector4(
      opts.x - SPAN - step * 0.5,
      opts.z - SPAN - step * 0.5,
      1 / (gridN * step),
      1 / (gridN * step),
    ),
    range: new THREE.Vector2(SEABED_MIN, SEABED_SPAN),
  }

  const position = geometry.attributes.position

  /**
   * Metres from each grid point to the nearest water, by a two-pass chamfer
   * over the height grid. Height alone can't say where the beach ends: the
   * landing cove is a shelf a couple of metres up that runs a long way inland,
   * and a cliff top is high but right over the sea.
   */
  const seaDist = chamfer(gridN, step, (k) => heights[k] < 0.3)
  /** Bilinear read of `seaDist` at an island-local point. */
  function distToSea(lx: number, lz: number) {
    const gx = THREE.MathUtils.clamp((lx + SPAN) / step, 0, gridN - 1.001)
    const gz = THREE.MathUtils.clamp((lz + SPAN) / step, 0, gridN - 1.001)
    const i = Math.floor(gx)
    const j = Math.floor(gz)
    const fx = gx - i
    const fz = gz - j
    const d = (a: number, b: number) => seaDist[b * gridN + a]
    return (d(i, j) * (1 - fx) + d(i + 1, j) * fx) * (1 - fz) + (d(i, j + 1) * (1 - fx) + d(i + 1, j + 1) * fx) * fz
  }

  /**
   * How closed the forest is at a point: 0 on sand, bare rock and in glades,
   * 1 under an unbroken roof. The crown planting and the ground colour both
   * read this, so the floor darkens exactly where the roof is.
   */
  function forestCover(lx: number, lz: number) {
    const h = surface(lx, lz)
    if (h < 1.6) return 0
    const dhx = (surface(lx + 4, lz) - surface(lx - 4, lz)) / 8
    const dhz = (surface(lx, lz + 4) - surface(lx, lz - 4)) / 8
    const slope = Math.hypot(dhx, dhz)
    // Rainforest holds on to slopes that would be bare anywhere drier; only
    // the true walls and the summit crags shed it
    const rock = Math.max(
      THREE.MathUtils.smoothstep(h, 165, 215),
      THREE.MathUtils.smoothstep(slope, 1.3, 1.95),
    )
    // The landing cove stays an open beach with its palms; the roof starts
    // further back there than anywhere else, not over the sand you walk up
    const inCove = 1 - THREE.MathUtils.smoothstep(Math.hypot(lx - COVE_X, lz - COVE_Z), 60, 130)
    // Sand, then the palm line, then the roof — the same band all the way round
    const shoreline =
      THREE.MathUtils.smoothstep(distToSea(lx, lz), 6 + 20 * inCove, 14 + 30 * inCove) *
      THREE.MathUtils.smoothstep(h, 1.6, 3.2)
    // Glades, so the roof has a grain of its own from the water
    // Kept rare and small: on a mountainside a big one is a bald lawn, not a glade
    const glade = THREE.MathUtils.smoothstep(noise2(lx * 0.025 + 40.1, lz * 0.025 - 7.7), 0.06, 0.16)
    return shoreline * (1 - rock) * glade
  }

  /**
   * Treefall gaps: openings ten or twenty metres across, a few in every
   * stand, where a crown has come down and the sun reaches the floor. The
   * roof leaves them out and the floor under them isn't painted dark. Only
   * deep in the forest — at the margin a hole is just a thin edge.
   */
  function roofGap(lx: number, lz: number) {
    return THREE.MathUtils.smoothstep(noise2(lx * 0.05 + 17.3, lz * 0.05 - 3.1), 0.74, 0.86)
  }

  // Scrub and basalt painted per vertex — one material, one draw call.
  //
  // The beach itself is not painted here. Its colour is a ramp in height
  // (shelf, wet sand, dry sand) that changes over a metre or two, and baked at
  // the vertices of a 5.8 m grid it came out as a sawtooth of diagonal bands
  // where the triangles' shared edges cut across it. The ground shader now
  // evaluates the ramp per pixel; what is baked is everything *else*, already
  // weighted, plus `aSandW`, the share of the pixel the beach still owns. Since
  // lerp(lerp(sand, growth, a), rock, b) is linear in the sand term, summing
  // vertex colour + aSandW * sand(y) gives exactly the old blend — only with
  // the sand evaluated where the pixel is rather than where the corner was.
  const normal = geometry.attributes.normal
  const moss = new THREE.Color('#4e7a36')
  const fern = new THREE.Color('#3f6b2b')
  const scrub = new THREE.Color('#62873f')
  const bush = new THREE.Color('#456b2c')
  const litter = new THREE.Color('#7a6238')
  // Weathered grey-brown where the rock has seen sun, near-black charcoal where
  // it is fresh or wet. The old tan-to-umber pair read as sandstone
  const rock = new THREE.Color('#645d54')
  const basalt = new THREE.Color('#383633')
  const forestFloor = new THREE.Color('#2c3d22')
  const seaRock = new THREE.Color('#2b2a28')
  const coralA = new THREE.Color('#8c7656')
  const coralB = new THREE.Color('#5f6e4c')
  const coralC = new THREE.Color('#9a6a5e')
  const coralTint = new THREE.Color()
  /** How much of a headland's waterline rock this vertex is (0–1). */
  const valleyFree = (x: number, z: number, y: number) =>
    (1 - valleyAt(x, z)) * THREE.MathUtils.smoothstep(y, -6, -1.5) * (1 - THREE.MathUtils.smoothstep(y, 5, 13))
  const growth = new THREE.Color()
  const stone = new THREE.Color()
  const colors = new Float32Array(position.count * 3)
  const sandWeight = new Float32Array(position.count)

  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const y = position.getY(i)
    const z = position.getZ(i)
    const mottle = fbm(x * 0.02 + 2.3, z * 0.02 - 5.1)
    const grit = fbm(x * 0.09 - 1.4, z * 0.09 + 3.7)
    const gully = fbm(x * 0.006 - 8.2, z * 0.006 + 4.4)

    // Fine grit on the sand — breaks the painted-plane look up close
    const onSand = THREE.MathUtils.smoothstep(y, -2, 1) * (1 - THREE.MathUtils.smoothstep(y, 6, 14))
    const sandGrit = 1 + (grit - 0.5) * 0.22 * onSand

    // Green band: moss in the dips, fern under canopy, scrub on the shoulders.
    // Gully noise keeps it patchy so it reads overgrown, not a green wash.
    growth.copy(moss).lerp(fern, THREE.MathUtils.clamp(gully * 1.4 - 0.2, 0, 1))
    growth.lerp(scrub, THREE.MathUtils.smoothstep(y, 18, 42))
    growth.lerp(bush, mottle * 0.6)
    // Leaf litter under the interior — browns where the canopy is thickest
    growth.lerp(litter, THREE.MathUtils.smoothstep(gully, 0.55, 0.8) * 0.45)
    // Under a closed roof the floor is in shade all day. From the sea that dark
    // between the crowns is most of what reads as depth — a lit lawn showing
    // through is what made the slopes look planted
    // On the full budget the canopy map shades the floor by light (foliage.ts), so the
    // paint only carries the darker soil and litter, not the shade as well
    growth.lerp(forestFloor, forestCover(x, z) * (1 - roofGap(x, z) * 0.3) * ROOF.floor)
    const growing = THREE.MathUtils.smoothstep(y, 4, 15)
    // Steep faces shed soil — bare rock on the cliffs and up around the crater.
    // Mesh normals alone under-read carved faces (a cliff spans ~2 cells), so
    // slope comes from the height grid the mesh was built from.
    stone.copy(rock).lerp(basalt, 0.5 + mottle * 0.5)
    // Wet black basalt at the foot of the headlands, not the pale tan of the
    // inland outcrops — from the water that tan reads as more beach
    stone.lerp(seaRock, valleyFree(x, z, y))
    const gi = Math.round((x + SPAN) / step)
    const gj = Math.round((z + SPAN) / step)
    const dhx = (gridHeight(gi + 1, gj) - gridHeight(gi - 1, gj)) / (2 * step)
    const dhz = (gridHeight(gi, gj + 1) - gridHeight(gi, gj - 1)) / (2 * step)
    const slope = Math.hypot(dhx, dhz)
    // Rainforest holds slopes far steeper than temperate ground would, so the
    // rock only shows through where the forest itself gives up (forestCover)
    const steep = THREE.MathUtils.smoothstep(slope, 0.95, 1.7)
    const sheer = THREE.MathUtils.smoothstep(slope, 1.4, 2.4)
    const fromNormal = 1 - THREE.MathUtils.smoothstep(normal.getY(i), 0.22, 0.55)
    // Off the end of a ridge the shore is rock, not sand: the headlands
    // between the bays, wet basalt from a few metres under to a few above
    const headland = valleyFree(x, z, y)
    // Clamped to 1. The sum can reach ~1.7 on the sheerest faces, and the
    // weights stayed "exact" there only on paper: (1 - bare) goes negative, so
    // the green and the sand were *subtracted* from the rock, and taking green
    // out of a brown leaves magenta. That is where the mauve cliffs and the
    // purple spire came from, not from the rock colours at all.
    const bare = Math.min(
      1,
      Math.max(
        THREE.MathUtils.smoothstep(y, 150, 210),
        steep * 0.82 + sheer * 0.55 + fromNormal * 0.35,
        headland * 0.95,
      ),
    )
    const shading = 0.9 + mottle * 0.2
    const greenShare = growing * (1 - bare)

    // Coral on the reef crest and the lagoon's heads: blotched ochre, olive
    // and rose instead of sand, so the reef is a thing you see under you
    const inGrid = gi >= 0 && gj >= 0 && gi < gridN && gj < gridN
    const coralW = inGrid ? reefMask[gj * gridN + gi] * (0.55 + grit * 0.45) : 0
    coralTint.copy(coralA).lerp(coralB, mottle).lerp(coralC, THREE.MathUtils.smoothstep(grit, 0.55, 0.8))

    colors[i * 3] = (growth.r * greenShare + stone.r * bare + coralTint.r * coralW) * shading
    colors[i * 3 + 1] = (growth.g * greenShare + stone.g * bare + coralTint.g * coralW) * shading
    colors[i * 3 + 2] = (growth.b * greenShare + stone.b * bare + coralTint.b * coralW) * shading
    sandWeight[i] = (1 - growing) * (1 - bare) * (1 - coralW) * sandGrit * shading
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('aSandW', new THREE.BufferAttribute(sandWeight, 1))

  function readSandHeight(a: number, b: number, c: number, wa: number, wb: number, wc: number) {
    const sand = wa * sandWeight[a] + wb * sandWeight[b] + wc * sandWeight[c]
    if (sand < 0.50) return -Infinity
    return wa * position.getY(a) + wb * position.getY(b) + wc * position.getY(c)
  }
  const sandHeightAt = (x: number, z: number) => geometry.sampleFace(x - opts.x, z - opts.z, readSandHeight)

  // The air hemisphere's ground colour is near-black, because for the ocean it
  // should be. The sky cube map now does most of the skylight work, so this is
  // only the last bit of lift that keeps an unlit face from crushing to a
  // silhouette — much smaller than it used to be, and warmer, or the whole
  // island reads as a cold day.
  const skylight = { emissive: new THREE.Color('#1b2a2b'), emissiveIntensity: 0.26 }
  // Stone and driftwood have no translucency to carry light into the shade the
  // way leaves do, so under the canopy they crush to black. A warm, stronger
  // fill keeps them reading as rock and wood rather than holes — shaped by
  // which way each face points, because a fill that lights the underside as
  // brightly as the top turned every boulder into pale unlit dough.
  const stoneFill = { emissive: new THREE.Color('#7a7160'), emissiveIntensity: 0.55, shapedFill: true, stone: true }
  const woodFill = { emissive: new THREE.Color('#6b5a44'), emissiveIntensity: 0.55, shapedFill: true }

  const terrain = new THREE.Mesh(
    geometry,
    foliage.material({
      vertexColors: true,
      roughness: 0.98,
      metalness: 0,
      ground: true,
      underRoof: true,
      ...skylight,
    }),
  )
  group.add(terrain)

  // —— shoreline planting ————————————————————————————————————
  const contact = coveOcclusion(COVE_X, COVE_Z, SPAN, low)
  terrain.material.aoMap = contact.map
  // A trunk and the crown it carries have to be quoted the same wind budget,
  // or a gust pulls the crown off the top of the tree.
  const PALM_WIND = 0.3
  const BROAD_WIND = 0.2

  const shore: THREE.Vector3[] = []
  const trunks: THREE.BufferGeometry[] = []
  const leaves: THREE.BufferGeometry[] = []
  const nuts: THREE.BufferGeometry[] = []
  const rocks: THREE.BufferGeometry[] = []
  const wood: THREE.BufferGeometry[] = []
  const scrubParts: THREE.BufferGeometry[] = []
  const scrubLeaves: THREE.BufferGeometry[] = []
  const broadTrunks: THREE.BufferGeometry[] = []
  const broadCanopy: THREE.BufferGeometry[] = []
  const grassParts: THREE.BufferGeometry[] = []
  const deadParts: THREE.BufferGeometry[] = []
  const vineParts: THREE.BufferGeometry[] = []
  const pathParts: THREE.BufferGeometry[] = []
  const fernParts: THREE.BufferGeometry[] = []
  const fallenParts: THREE.BufferGeometry[] = []
  const boulderParts: THREE.BufferGeometry[] = []
  const wrackParts: THREE.BufferGeometry[] = []
  const reedParts: THREE.BufferGeometry[] = []
  const bloomParts: THREE.BufferGeometry[] = []
  const coralParts: THREE.BufferGeometry[] = []
  /** The closed forest roof and its boles — own batches, see the layer list. */
  const jungleCanopy: THREE.BufferGeometry[] = []
  const jungleTrunks: THREE.BufferGeometry[] = []
  const jungleFar: THREE.BufferGeometry[] = []
  /** Leaf sprays over the crowns — alpha-cut cards, see leaftex.ts. */
  const jungleLeaves: THREE.BufferGeometry[] = []
  const broadLeaves: THREE.BufferGeometry[] = []
  // Saplings share the broadleaf batches — same bark / canopy materials
  /** Hillside boulders + chunky beach stones — ellipsoid push like the wreck reef. */
  const rockBlockers: { centre: THREE.Vector3; axes: THREE.Vector3 }[] = []

  const palmWanted = low ? 32 : 72
  const rockWanted = low ? 90 : 200
  const woodWanted = low ? 36 : 90
  const scrubWanted = low ? 300 : 880
  const broadWanted = low ? 150 : 380
  // Fewer than before the closed forest went in: these now all land in the
  // open, where the old count was spread under the trees as well
  const grassWanted = low ? 5000 : 16000
  const deadWanted = low ? 18 : 40
  const vineWanted = low ? 160 : 360
  const pathWanted = low ? 32 : 60
  const fernWanted = low ? 240 : 760
  const fallenWanted = low ? 16 : 36
  const boulderWanted = low ? 48 : 110
  const wrackWanted = low ? 45 : 100
  const reedWanted = low ? 60 : 130
  const bloomWanted = low ? 30 : 80
  const saplingWanted = low ? 110 : 260
  /** Crowns in the closed forest roof — a ceiling, the grid spacing sets the real count. */
  const jungleWanted = ROOF.wanted
  // Extra cliff-scree stones — rubble at the foot of carved faces
  const screeWanted = low ? 40 : 90
  // broadWanted is the mid-story tree target; saplings add on top of that

  const placeAt = (geo: THREE.BufferGeometry, lx: number, h: number, lz: number, sink = 0.15) => {
    const m = new THREE.Matrix4().setPosition(lx, h - sink, lz)
    return geo.applyMatrix4(m)
  }

  const groundUp = new THREE.Vector3(0, 1, 0)
  const groundTilt = new THREE.Vector3()
  const groundQuat = new THREE.Quaternion()
  /** Lay a small flat thing on the slope instead of on the horizontal, so its
   *  downhill edge does not hang in the air. Rotates about its own origin. */
  const layOnGround = (geo: THREE.BufferGeometry, lx: number, lz: number) => {
    const e = 0.6
    groundTilt
      .set(heightOnMesh(lx - e, lz) - heightOnMesh(lx + e, lz), 2 * e, heightOnMesh(lx, lz - e) - heightOnMesh(lx, lz + e))
      .normalize()
    return geo.applyQuaternion(groundQuat.setFromUnitVectors(groundUp, groundTilt))
  }

  /**
   * How each kind of plant varies and how hard the wind takes it. `sway` is a
   * share of its material's wind budget, so a trunk and the crown it carries
   * have to be quoted against the same budget or the crown floats off the top
   * of the tree on a gust.
   */
  type Species = Omit<PlantBake, 'tint' | 'phase' | 'height'> & {
    /** How far the per-plant colour jitter spreads. */
    spread: number
    /** Share of these plants (0–1) that step off the main green into emerald or bronze. */
    accent?: number
  }

  const SPECIES: Record<string, Species> = {
    palmTrunk: { spread: 0.42, sway: 1, rootShade: 0.2 },
    palmFrond: { spread: 0.8, sway: 1, flutter: 0.8 },
    nut: { spread: 0.35, sway: 1 },
    broadTrunk: { spread: 0.5, sway: 1, rootShade: 0.28 },
    canopy: { spread: 0.85, sway: 1, flutter: 0.55, underShade: 0.45, accent: 0.08 },
    // Tight on value. A tuft is one pixel from out at sea, and a spread wide
    // enough to look varied underfoot puts the brightest of them a long way
    // above the hillside they stand on — which from that distance is not
    // variation, it is a hill with snow on it.
    // Dark at the root so a tuft sits in the ground it grows from rather than
    // standing on it.
    grass: { spread: 0.55, sway: 1, flutter: 0.4, rootShade: 0.6 },
    fern: { spread: 1, sway: 1, flutter: 0.45, rootShade: 0.34, accent: 0.12 },
    scrub: { spread: 0.95, sway: 1, flutter: 0.3, rootShade: 0.3, underShade: 0.22, accent: 0.22 },
    bloom: { spread: 0.25, sway: 1, flutter: 0.5 },
    coral: { spread: 0.35, sway: 0 },
    reed: { spread: 0.85, sway: 1, flutter: 0.5, rootShade: 0.28 },
    vine: { spread: 0.75, sway: 0, flutter: 1, hang: true },
    wrack: { spread: 0.7, sway: 0 },
    dead: { spread: 0.55, sway: 1, rootShade: 0.18 },
    rock: { spread: 0.4, sway: 0 },
    wood: { spread: 0.5, sway: 0 },
    path: { spread: 0.3, sway: 0 },
  }

  const tint = new THREE.Color()

  /**
   * Write a plant's variation into its vertices. Everything that ends up in a
   * merged batch goes through here: `mergeGeometries` refuses a batch whose
   * attributes don't line up, and would take the whole island down with it.
   */
  const bakeFor = (
    geo: THREE.BufferGeometry,
    seed: number,
    species: Species,
    height?: number,
  ) => {
    geo.computeBoundingBox()
    const own = geo.boundingBox ? geo.boundingBox.max.y : 1
    bakePlant(geo, {
      tint: plantTint(seed, species.spread, tint, species.accent ?? 0),
      height: height ?? Math.max(own, 0.1),
      sway: species.sway,
      flutter: species.flutter,
      hang: species.hang,
      rootShade: species.rootShade,
      underShade: species.underShade,
      phase: fbm(seed * 1.7, seed * 0.31),
    })
    // Leaf masses carry their own hollows; fold them in and drop the
    // attribute so the batch still merges
    const leafShade = geo.getAttribute('aLeafShade') as THREE.BufferAttribute | undefined
    if (leafShade) {
      const color = geo.getAttribute('color') as THREE.BufferAttribute
      for (let i = 0; i < color.count; i++) {
        const s = leafShade.getX(i)
        color.setXYZ(i, color.getX(i) * s, color.getY(i) * s, color.getZ(i) * s)
      }
      geo.deleteAttribute('aLeafShade')
    }
    return geo
  }

  /** Bake a plant and drop it on the hillside. Null geometry is skipped —
   *  better a gap where a local merge failed than a hard crash. */
  const plant = (
    list: THREE.BufferGeometry[],
    geo: THREE.BufferGeometry | null,
    seed: number,
    species: Species,
    lx: number,
    h: number,
    lz: number,
    sink = 0.15,
  ) => {
    if (!geo) return
    list.push(placeAt(bakeFor(geo, seed, species), lx, h, lz, sink))
  }

  /** A stone sits by its own measure — the sink comes out of the geometry. */
  const plantStone = (
    list: THREE.BufferGeometry[],
    stone: { geo: THREE.BufferGeometry; sink: number },
    seed: number,
    lx: number,
    h: number,
    lz: number,
    /** When set, register an ellipsoid blocker (boulders + big beach stones). */
    collide = false,
    /** Bleached coral rubble instead of basalt. */
    pale = false,
    /** Rocky-shore bands (alga, barnacles, lichen) by the stone's own height. */
    zone = false,
  ) => {
    const baked = bakeFor(stone.geo, seed, SPECIES.rock)
    shadeStone(baked, seed, pale)
    if (zone) zoneTint(baked, seed, h - stone.sink, list === boulderParts ? 0.07 : 0.105)
    if (!zone && !collide) {
      // A small stone lies flush with the incline. Leave collision stones
      // and large formations in their existing world coordinates.
      const box = baked.boundingBox!
      const thickness = box.max.y - box.min.y
      contact.dab(lx, lz, Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.96, 0.88)
      baked.translate(0, -stone.sink - thickness * 0.09, 0)
      list.push(placeAt(layOnGround(baked, lx, lz), lx, heightOnMesh(lx, lz), lz, 0))
      return
    }
    list.push(placeAt(baked, lx, h, lz, stone.sink))
    if (!collide) return
    stone.geo.computeBoundingBox()
    const box = stone.geo.boundingBox
    if (!box) return
    const rx = Math.max((box.max.x - box.min.x) * 0.45, 0.45)
    const ry = Math.max((box.max.y - box.min.y) * 0.45, 0.4)
    const rz = Math.max((box.max.z - box.min.z) * 0.45, 0.45)
    // Hair under the visual — same trick as the wreck reef, so you clip a bump
    // rather than bounce off an invisible shell.
    rockBlockers.push({
      centre: new THREE.Vector3(opts.x + lx, h + ry * 0.55, opts.z + lz),
      axes: new THREE.Vector3(rx * 0.92, ry * 0.88, rz * 0.92),
    })
  }

  /** Trunk, crown and nuts share one placement and one whole-plant height, so
   *  the crown rides the trunk's lean instead of drifting off the top of it. */
  const plantPalm = (tree: ReturnType<typeof palm>, seed: number, place: THREE.Matrix4) => {
    trunks.push(bakeFor(barkUv(tree.trunk, tree.height), seed, SPECIES.palmTrunk).applyMatrix4(place))
    for (const blade of tree.leaves) {
      leaves.push(bakeFor(blade, seed, SPECIES.palmFrond, tree.height).applyMatrix4(place))
    }
    // Dead fronds share the leaf batch; the vertex colour turns the material's
    // green to a dry straw-brown
    for (const blade of tree.dead) {
      const baked = bakeFor(blade, seed, SPECIES.palmFrond, tree.height)
      const color = baked.getAttribute('color') as THREE.BufferAttribute
      for (let i = 0; i < color.count; i++) {
        color.setXYZ(i, color.getX(i) * 1.0, color.getY(i) * 0.3, color.getZ(i) * 0.95)
      }
      leaves.push(baked.applyMatrix4(place))
    }
    for (const nut of tree.nuts) {
      nuts.push(bakeFor(nut, seed, SPECIES.nut, tree.height).applyMatrix4(place))
    }
  }

  const plantBroadleaf = (
    tree: {
      trunk: THREE.BufferGeometry
      canopy: THREE.BufferGeometry[]
      height: number
    },
    seed: number,
    place: THREE.Matrix4,
  ) => {
    broadTrunks.push(bakeFor(barkUv(tree.trunk, tree.height), seed, SPECIES.broadTrunk).applyMatrix4(place))
    tree.canopy.forEach((blob, b) => {
      // Sprays by surface area, about a metre long: these are the trees you
      // walk under, so they get the densest cover on the island
      blob.computeBoundingSphere()
      const sphere = blob.boundingSphere ?? new THREE.Sphere(new THREE.Vector3(), 1)
      const radius = sphere.radius
      const sprayLen = Math.min(1.5, 0.6 + radius * 0.45)
      // About one and a half times the lump's skin in leaf, so it hides
      const count = Math.round(
        THREE.MathUtils.clamp((radius * radius * 9 * (low ? 0.55 : 1)) / (sprayLen * sprayLen * 0.5 * 0.6), 8, low ? 40 : 110),
      )
      const cards = leafCards(blob, { count, length: sprayLen, seed: seed * 31 + b, fold: false, lean: 0.5, depth: radius * 0.18 })
      broadLeaves.push(bakeFor(cards, seed, SPECIES.canopy, tree.height).applyMatrix4(place))
      openUnderside(shrinkCore(blob, 0.84, sphere.center.clone()))
      broadCanopy.push(bakeFor(blob, seed, SPECIES.canopy, tree.height).applyMatrix4(place))
    })
  }

  // Hibiscus red, coastal gold, blush pink, coral — the only warm notes on an
  // island that is otherwise every shade of green
  const BLOOM_COLORS = ['#e23d33', '#f4b73a', '#ee6f8c', '#ff8a3d'].map((c) => new THREE.Color(c))

  /** One shrub's worth of blossom, in one colour, baked like any other plant. */
  const plantBloom = (seed: number, lx: number, h: number, lz: number) => {
    const geo = bakeFor(blossomCluster(seed), seed, SPECIES.bloom, 1.2)
    const hue = BLOOM_COLORS[Math.floor(scatter(seed, 3.9) * BLOOM_COLORS.length) % BLOOM_COLORS.length]
    const color = geo.getAttribute('color') as THREE.BufferAttribute
    for (let i = 0; i < color.count; i++) {
      // The bake wrote this cluster's small value jitter into the vertex
      // colour; keep it as a multiplier on the blossom hue
      // Pushed past 1: a petal is a bright thing, and in shade under the
      // leaves a true-valued red goes to brown
      color.setXYZ(i, hue.r * color.getX(i) * 1.7, hue.g * color.getY(i) * 1.7, hue.b * color.getZ(i) * 1.7)
    }
    bloomParts.push(placeAt(geo, lx, h, lz, 0.05))
  }

  /** True when a local point sits on the spawn-facing landing cove. */
  const onCove = (lx: number, lz: number) => Math.hypot(lx - COVE_X, lz - COVE_Z) < 150

  /** Approach-facing slopes — the silhouette you swim toward. */
  const onApproach = (lx: number, lz: number) => {
    // West/north-west of centre, including the cove shoulder
    return lx < 80 && lz > -120
  }

  // Approach grove first — the beach you swim onto has to read as landfall,
  // not empty sand with the palms tucked on the far side of the island.
  {
    const groveWanted = low ? 12 : 22
    for (let i = 0; i < 600 && trunks.length < groveWanted; i++) {
      const angle = Math.atan2(COVE_Z, COVE_X) + (scatter(i, 1.7) - 0.5) * 1.4
      const radius = 155 + fbm(i, 2.9) * 95
      const lx = Math.cos(angle) * radius + (scatter(i, 3.1) - 0.5) * 14
      const lz = Math.sin(angle) * radius + (scatter(i, 4.2) - 0.5) * 14
      if (!onCove(lx, lz) && i % 3 !== 0) continue
      const h = surface(lx, lz)
      if (h < 2.0 || h > 14) continue
      const slope = Math.abs(surface(lx + 7, lz) - h) + Math.abs(surface(lx, lz + 7) - h)
      if (slope > 5.5) continue
      if (shore.some((s) => Math.hypot(s.x - opts.x - lx, s.z - opts.z - lz) < 5.5)) continue

      const at = new THREE.Vector3(lx, h - 0.3, lz)
      const tree = palm(i + 2000, low ? 11 : 15)
      const place = new THREE.Matrix4().setPosition(at)
      plantPalm(tree, i + 2000, place)
      shore.push(new THREE.Vector3(opts.x + lx, h, opts.z + lz))
    }
  }

  // Palms — clustered a bit so the beach has groves, not a picket fence
  for (let i = 0; i < 1400 && trunks.length < palmWanted; i++) {
    const angle = i * 2.399
    const radius = 150 + ((i * 13) % 220)
    // Pull every third candidate toward the previous successful plant for clusters
    const cluster = trunks.length > 0 && i % 3 === 0
    const prev = cluster ? shore[shore.length - 1] : null
    // Bias the spiral toward the cove so landfall isn't the empty face
    const covePull = i % 5 === 0
    const lx = prev
      ? prev.x - opts.x + (scatter(i, 1.1) - 0.5) * 18
      : covePull
        ? COVE_X + (scatter(i, 1.3) - 0.5) * 110
        : Math.cos(angle) * radius
    const lz = prev
      ? prev.z - opts.z + (scatter(i, 2.2) - 0.5) * 18
      : covePull
        ? COVE_Z + (scatter(i, 2.4) - 0.5) * 110
        : Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 2.0 || h > 14) continue
    // Palms want flat ground, not a cliff face — cove gets a little more slack
    const slope = Math.abs(surface(lx + 7, lz) - h) + Math.abs(surface(lx, lz + 7) - h)
    if (slope > (onCove(lx, lz) ? 5.8 : 4.8)) continue
    if (shore.some((s) => Math.hypot(s.x - opts.x - lx, s.z - opts.z - lz) < 5)) continue

    const at = new THREE.Vector3(lx, h - 0.3, lz)
    const tree = palm(i + 1, low ? 11 : 15)
    const place = new THREE.Matrix4().setPosition(at)
    plantPalm(tree, i + 1, place)
    shore.push(new THREE.Vector3(opts.x + lx, h, opts.z + lz))
  }

  // Bay palms — every valley that reaches the sea ends in a sandy flat, and on
  // a high island each of those is a coconut grove. Without them the far bays
  // are bare tan shelves between the forest and the water.
  {
    let bayPalms = 0
    const bayWanted = low ? 12 : 50
    for (let i = 0; i < 6000 && bayPalms < bayWanted; i++) {
      const angle = i * 2.39996
      const radius = 150 + scatter(i, 15.1) * 200
      const lx = Math.cos(angle) * radius
      const lz = Math.sin(angle) * radius
      if (onCove(lx, lz)) continue
      const h = surface(lx, lz)
      if (h < 0.8 || h > 7) continue
      const sea = distToSea(lx, lz)
      if (sea < 3 || sea > 34) continue
      if (valleyAt(lx, lz) < 0.45) continue
      const slope = Math.abs(surface(lx + 5, lz) - h) + Math.abs(surface(lx, lz + 5) - h)
      if (slope > 3.2) continue
      if (shore.some((p) => Math.hypot(p.x - opts.x - lx, p.z - opts.z - lz) < 6)) continue
      const seed = i + 5100
      const place = new THREE.Matrix4().setPosition(lx, h - 0.3, lz)
      plantPalm(palm(seed, low ? 11 : 15), seed, place)
      shore.push(new THREE.Vector3(opts.x + lx, h, opts.z + lz))
      bayPalms++
    }
  }

  // Broadleaf mid-story — the overgrown interior. Sits above the beach band,
  // thicker in the gullies where the relief dips — and piled onto the
  // approach face so the swim-in silhouette isn't a bare cone.
  for (let i = 0; i < 6000 && broadTrunks.length < broadWanted; i++) {
    const angle = i * 2.197
    const radius = 45 + ((i * 17) % 300)
    const approachBias = i % 3 === 0
    const lx = approachBias
      ? COVE_X + (scatter(i, 3.3) - 0.5) * 210 + 50
      : Math.cos(angle) * radius
    const lz = approachBias
      ? COVE_Z + (scatter(i, 4.4) - 0.5) * 210 - 30
      : Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 4.5 || h > 85) continue
    const slope = Math.abs(surface(lx + 6, lz) - h) + Math.abs(surface(lx, lz + 6) - h)
    if (slope > 8.5) continue
    // Gullies grow thicker — sample the local dip
    const dip = surface(lx + 14, lz) + surface(lx - 14, lz) + surface(lx, lz + 14) + surface(lx, lz - 14) - h * 4
    if (dip < -2.5 && i % 3 === 0) continue
    const tree = broadleaf(i + 300)
    const place = new THREE.Matrix4().setPosition(lx, h - 0.25, lz)
    plantBroadleaf(tree, i + 300, place)
  }

  // Saplings — fill the gaps between palms and broadleaf so the mid-story
  // doesn't read as a few trees on a painted hill
  let saplings = 0
  for (let i = 0; i < 3200 && saplings < saplingWanted; i++) {
    const angle = i * 2.083
    const radius = 60 + ((i * 21) % 270)
    const lx = Math.cos(angle) * radius + (scatter(i, 1.5) - 0.5) * 8
    const lz = Math.sin(angle) * radius + (scatter(i, 2.5) - 0.5) * 8
    const h = surface(lx, lz)
    if (h < 3.5 || h > 72) continue
    const slope = Math.abs(surface(lx + 4, lz) - h) + Math.abs(surface(lx, lz + 4) - h)
    if (slope > 6) continue
    if (shore.some((s) => Math.hypot(s.x - opts.x - lx, s.z - opts.z - lz) < 4)) continue
    const place = new THREE.Matrix4().setPosition(lx, h - 0.08, lz)
    plantBroadleaf(sapling(i + 1100), i + 1100, place)
    saplings++
  }

  // Beach rocks — frame the waterline and break empty sand
  for (let i = 0; i < 1600 && rocks.length < rockWanted; i++) {
    const angle = i * 2.193
    // Bias every fourth candidate onto the cove beach
    const coveBias = i % 4 === 0
    const radius = coveBias ? 160 + ((i * 11) % 100) : 190 + ((i * 17) % 240)
    const lx = coveBias
      ? COVE_X + Math.cos(angle) * (radius * 0.45)
      : Math.cos(angle) * radius
    const lz = coveBias
      ? COVE_Z + Math.sin(angle) * (radius * 0.45)
      : Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 0.2 || h > 6.5) continue
    const slope = Math.abs(surface(lx + 4, lz) - h) + Math.abs(surface(lx, lz + 4) - h)
    if (slope > 4) continue
    // Skip if buried under a palm trunk
    if (shore.some((s) => Math.hypot(s.x - opts.x - lx, s.z - opts.z - lz) < 3.2)) continue
    const stone = stoneGeometry(i + 40, 0.75 + fbm((i + 40) * 9.1, (i + 40) * 5.3) * 1.5, 2)
    // Only the bigger beach stones block — grit underfoot stays walkable
    const span = stone.geo.boundingBox
      ? Math.max(
          stone.geo.boundingBox.max.x - stone.geo.boundingBox.min.x,
          stone.geo.boundingBox.max.z - stone.geo.boundingBox.min.z,
        )
      : 0
    // One in nine is a block of bleached coral washed up among the basalt
    plantStone(rocks, stone, i + 40, lx, h, lz, span > 2.2, scatter(i, 36.6) < 0.11)
  }

  // Mid-slope boulders — the thing that stops a green cone reading as a cone.
  // Prefer steeper pitch so they collect under scarps and along cliff lips.
  for (let i = 0; i < 1400 && boulderParts.length < boulderWanted; i++) {
    const angle = i * 2.467
    const radius = 80 + ((i * 19) % 240)
    const lx = Math.cos(angle) * radius
    const lz = Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 4 || h > 105) continue
    const slope = Math.abs(surface(lx + 5, lz) - h) + Math.abs(surface(lx, lz + 5) - h)
    // Prefer a bit of pitch — boulders collect where the ground tips
    if (slope < 1.6 || slope > 16) continue
    plantStone(boulderParts, boulder(i + 1500), i + 1500, lx, h, lz, true)
  }

  // Cliff scree — smaller stones clustered where the carved faces shed rubble
  let scree = 0
  for (let i = 0; i < 1600 && scree < screeWanted; i++) {
    const angle = i * 2.711
    const radius = 120 + ((i * 23) % 200)
    const lx = Math.cos(angle) * radius + (scatter(i, 11.1) - 0.5) * 10
    const lz = Math.sin(angle) * radius + (scatter(i, 12.2) - 0.5) * 10
    const h = surface(lx, lz)
    if (h < 1.5 || h > 55) continue
    const slope = Math.abs(surface(lx + 4, lz) - h) + Math.abs(surface(lx, lz + 4) - h)
    // Foot of a steep face: some pitch, not a sheer wall you can't stand on
    if (slope < 3.5 || slope > 14) continue
    const stone = stoneGeometry(i + 3200, 0.55 + fbm((i + 3200) * 8.2, (i + 3200) * 4.1) * 1.1, 1)
    plantStone(rocks, stone, i + 3200, lx, h, lz, true)
    scree++
  }

  // Cliff outcrops — larger broken faces perched on steep rock so the carved
  // walls read as geology from the water, not only a dark painted slope
  const outcropWanted = low ? 18 : 40
  let outcrops = 0
  for (let i = 0; i < 1200 && outcrops < outcropWanted; i++) {
    const angle = i * 2.883
    const radius = 130 + ((i * 29) % 160)
    const lx = Math.cos(angle) * radius + (scatter(i, 13.3) - 0.5) * 8
    const lz = Math.sin(angle) * radius + (scatter(i, 14.4) - 0.5) * 8
    const h = surface(lx, lz)
    if (h < 4 || h > 70) continue
    const dhx = surface(lx + 5, lz) - surface(lx - 5, lz)
    const dhz = surface(lx, lz + 5) - surface(lx, lz - 5)
    const slope = Math.hypot(dhx, dhz) / 10
    if (slope < 1.15) continue
    const stone = stoneGeometry(i + 4100, 2.4 + fbm((i + 4100) * 7.1, (i + 4100) * 3.8) * 3.2, low ? 1 : 2)
    // Tip the outcrop to sit against the face rather than perch upright
    const facing = Math.atan2(dhz, dhx)
    stone.geo.rotateZ(-0.55 - fbm(i, 2.2) * 0.35)
    stone.geo.rotateY(facing + Math.PI)
    plantStone(boulderParts, stone, i + 4100, lx, h, lz, true)
    outcrops++
  }

  // Headland aprons. A ridge that reaches the sea ends in fallen basalt:
  // blocks the size of cars from just under the surf to a few metres above
  // it, with rubble thrown round each. The coast's black paint was already
  // saying "rock" with nothing to stand on, so from the water the points read
  // as more beach. Bays (valley mouths) keep their sand.
  //
  // Not every point is the same point. Each stretch of coast has a habit,
  // drawn from slow noise on the bearing: slabby (flat platforms at the tide
  // line, big blocks), blocky (the middling stones this started as), or
  // rubbly (a spill of small stuff). Sizes follow a curve, many middling, few
  // large, rather than all coming out alike.
  const apronWanted = low ? 30 : 82
  const platformCap = low ? 5 : 12
  let aprons = 0
  let platforms = 0
  let rubbleFields = 0
  for (let i = 0; i < 6000 && aprons < apronWanted; i++) {
    const angle = i * 2.399963
    const radius = 215 + ((i * 7) % 120)
    const lx = Math.cos(angle) * radius + (scatter(i, 21.1) - 0.5) * 8
    const lz = Math.sin(angle) * radius + (scatter(i, 22.2) - 0.5) * 8
    if (valleyAt(lx, lz) > 0.3) continue
    const h = surface(lx, lz)
    if (h < -0.9 || h > 5.5) continue
    const slope = Math.abs(surface(lx + 4, lz) - h) + Math.abs(surface(lx, lz + 4) - h)
    if (slope > 14) continue
    const bearing = Math.atan2(lz, lx)
    // Whole waves round the island so the habit changes slowly and never
    // jumps at the seam; `fbm` bunches near its mean and left most coast "rubbly"
    const habit = 0.5 + 0.5 * (0.6 * Math.sin(2 * bearing + 0.9) + 0.4 * Math.sin(3 * bearing + 4.1))
    const slabby = THREE.MathUtils.smoothstep(habit, 0.6, 0.85)
    const rubbly = 1 - THREE.MathUtils.smoothstep(habit, 0.2, 0.45)
    const pick = scatter(i, 61.1)
    const size = Math.min(4.6, (0.9 + Math.pow(scatter(i, 62.2), 2.1) * 3.2) * (0.85 + habit * 0.5))
    const rubble = (seed: number, cx: number, cz: number, r: number) => {
      const rh = surface(cx, cz)
      if (rh < -1.2 || rh > 6) return
      plantStone(rocks, stoneGeometry(seed, r, low && r < 0.7 ? 0 : 1), seed, cx, rh, cz, false, false, true)
    }
    if (h < 2.6 && platforms < platformCap && pick < 0.12 + slabby * 0.45) {
      // A platform: a broad flat-topped slab a stride above the wash, with a
      // lower step beside it. Collides like the boulders, so you walk round it.
      const flat = 0.2 + scatter(i, 64.4) * 0.1
      const slab = stoneGeometry(i + 5400, 2.0 + scatter(i, 63.3) * 2.0, 1)
      slab.geo.scale(1.35, flat, 1.1 + scatter(i, 65.5) * 0.3)
      slab.sink *= flat
      plantStone(boulderParts, slab, i + 5400, lx, h, lz, true, false, true)
      const a = scatter(i, 66.6) * Math.PI * 2
      const sx = lx + Math.cos(a) * (size + 1.5)
      const sz = lz + Math.sin(a) * (size + 1.5)
      const sh = surface(sx, sz)
      if (sh > -0.8 && sh < 4) {
        const step = stoneGeometry(i + 5500, 1.2 + scatter(i, 67.7) * 1.0, 1)
        step.geo.scale(1.25, 0.24, 1)
        step.sink *= 0.24
        plantStone(boulderParts, step, i + 5500, sx, sh, sz, true, false, true)
      }
      for (let k = 0; k < 2; k++) {
        const ra = scatter(i * 3 + k, 23.3) * Math.PI * 2
        rubble(i * 5 + k + 5300, lx + Math.cos(ra) * 3.8, lz + Math.sin(ra) * 3.8, 0.4 + scatter(i * 3 + k, 25.5) * 0.5)
      }
      platforms++
    } else if (pick > 1 - (0.05 + rubbly * 0.4)) {
      // A spill: seven to eleven stones thrown over a few metres, thickest
      // in the middle, the odd large one among them, no big block at all
      const count = 7 + Math.floor(scatter(i, 68.8) * 5)
      for (let k = 0; k < count; k++) {
        const a = scatter(i * 11 + k, 69.9) * Math.PI * 2
        const d = Math.pow(scatter(i * 11 + k, 70.7), 0.8) * 4.8
        const bigOne = scatter(i * 11 + k, 71.5) > 0.88
        const r = bigOne ? 1.0 + scatter(i * 11 + k, 72.3) * 0.7 : 0.3 + Math.pow(scatter(i * 11 + k, 73.1), 1.8) * 0.8
        rubble(i * 13 + k + 5600, lx + Math.cos(a) * d, lz + Math.sin(a) * d, r)
      }
      rubbleFields++
    } else {
      const big = stoneGeometry(i + 5200, size, low ? 1 : 2)
      plantStone(boulderParts, big, i + 5200, lx, h, lz, true, false, true)
      const pieces = 1 + Math.floor(scatter(i, 74.9) * 4)
      for (let k = 0; k < pieces; k++) {
        const a = scatter(i * 3 + k, 23.3) * Math.PI * 2
        const d = size * 0.8 + 1.2 + scatter(i * 3 + k, 24.4) * 3.4
        rubble(i * 5 + k + 5300, lx + Math.cos(a) * d, lz + Math.sin(a) * d, 0.45 + scatter(i * 3 + k, 25.5) * 0.9)
      }
    }
    aprons++
  }
  if (import.meta.env.DEV) {
    ;(window as unknown as Record<string, unknown>).__islandAprons = { aprons, platforms, rubbleFields }
  }

  // A few sea stacks standing in the lagoon off the ridge ends: basalt
  // columns that are what is left when the headland behind them retreats.
  // Off the point, a few metres of water, well apart so they read as a
  // scatter and not a fence.
  const stackWanted = low ? 3 : 7
  const stackSpots: { x: number; z: number }[] = []
  for (let i = 0; i < 5000 && stackSpots.length < stackWanted; i++) {
    const angle = i * 2.399963 + 0.7
    const radius = 240 + ((i * 11) % 110)
    const lx = Math.cos(angle) * radius
    const lz = Math.sin(angle) * radius
    if (valleyAt(lx, lz) > 0.2) continue
    const h = surface(lx, lz)
    if (h > -1.2 || h < -3.6) continue
    if (stackSpots.some((s) => Math.hypot(s.x - lx, s.z - lz) < 45)) continue
    stackSpots.push({ x: lx, z: lz })
    const stack = stoneGeometry(i + 6100, 1.2 + scatter(i, 26.6) * 1.0, low ? 1 : 2)
    const tall = 3.4 + scatter(i, 27.7) * 3.2
    stack.geo.scale(0.72, tall, 0.72)
    stack.sink *= tall
    plantStone(boulderParts, stack, i + 6100, lx, h, lz, true, false, true)
  }

  // The strand: where the beach gives way to grass there is a line of
  // tide-thrown stones, dark basalt cobbles and the odd bleached lump of coral,
  // in drifts rather than spread even. It gives the sand-to-green edge
  // something to happen in; before, it was one hard line.
  const driftWanted = low ? 30 : 85
  let drifts = 0
  for (let i = 0; i < 7000 && drifts < driftWanted; i++) {
    const coveBias = i % 2 === 0
    const angle = i * 2.399963
    const radius = 200 + ((i * 13) % 110)
    const lx = coveBias ? COVE_X + (scatter(i, 28.8) - 0.5) * 130 : Math.cos(angle) * radius
    const lz = coveBias ? COVE_Z + (scatter(i, 29.9) - 0.5) * 130 : Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 1.0 || h > 4.4) continue
    const slope = Math.abs(surface(lx + 4, lz) - h) + Math.abs(surface(lx, lz + 4) - h)
    if (slope > 4.5) continue
    const n = 3 + Math.floor(scatter(i, 30.1) * 4)
    for (let k = 0; k < n; k++) {
      const px = lx + (scatter(i * 7 + k, 31.2) - 0.5) * 2.4
      const pz = lz + (scatter(i * 7 + k, 32.3) - 0.5) * 2.4
      const ph = surface(px, pz)
      const seed = i * 7 + k + 7300
      const pebble = stoneGeometry(seed, 0.055 + scatter(seed, 33.4) ** 2 * 0.22, low ? 0 : 1)
      plantStone(rocks, pebble, seed, px, ph, pz, false, scatter(seed, 34.5) < 0.3)
    }
    drifts++
  }

  // The landing cove is where you arrive and where you stand to look, and the
  // ramp there is 20 m wide: sand from the tide line to the first soil. Left
  // to the general strand pass it got a few stones. Here it gets a proper
  // high-water line — cobbles thickest where the swash stops, thinning up the
  // slope into the grass — and the odd fallen coconut under each palm.
  const coveDriftWanted = low ? 24 : 80
  let coveDrifts = 0
  for (let i = 0; i < 8000 && coveDrifts < coveDriftWanted; i++) {
    const lx = COVE_X + (scatter(i, 41.1) - 0.5) * 120
    const lz = COVE_Z + (scatter(i, 42.2) - 0.5) * 120
    const h = surface(lx, lz)
    if (h < 1.2 || h > 10.5) continue
    // Thick between the swash and the first tussocks, a scatter above that
    const want = 1 - THREE.MathUtils.smoothstep(h, 4.5, 10.5)
    if (scatter(i, 43.3) > 0.2 + want * 0.8) continue
    const slope = Math.abs(surface(lx + 3, lz) - h) + Math.abs(surface(lx, lz + 3) - h)
    if (slope > 5) continue
    const n = 4 + Math.floor(scatter(i, 44.4) * 5)
    for (let k = 0; k < n; k++) {
      const px = lx + (scatter(i * 9 + k, 45.5) - 0.5) * 3
      const pz = lz + (scatter(i * 9 + k, 46.6) - 0.5) * 3
      const ph = surface(px, pz)
      const seed = i * 9 + k + 9300
      // Mostly gravel, a cobble now and then
      const big = scatter(seed, 47.7) > 0.94
      const r = big ? 0.21 + scatter(seed, 48.8) * 0.15 : 0.045 + scatter(seed, 48.8) ** 2 * 0.16
      plantStone(rocks, stoneGeometry(seed, r, big ? 2 : low ? 0 : 1), seed, px, ph, pz, false, scatter(seed, 49.9) < 0.3)
    }
    coveDrifts++
  }

  // Driftwood — mid-beach, sparse, sells the wash-up
  for (let i = 0; i < 1100 && wood.length < woodWanted; i++) {
    const angle = i * 2.618
    const coveBias = i % 3 === 0
    const radius = 200 + ((i * 23) % 190)
    const lx = coveBias ? COVE_X + (scatter(i, 3.3) - 0.5) * 100 : Math.cos(angle) * radius
    const lz = coveBias ? COVE_Z + (scatter(i, 4.4) - 0.5) * 100 : Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 0.6 || h > 5) continue
    const slope = Math.abs(surface(lx + 5, lz) - h) + Math.abs(surface(lx, lz + 5) - h)
    if (slope > 3.2) continue
    const log = bakeFor(driftwood(i + 90, low), i + 90, SPECIES.wood)
    wood.push(bedOnSand(log, lx, lz, heightOnMesh, 0.025, 0.11))
    contact.trace(log, 0.34, 0.76)
  }

  // Fallen coconuts: one or two under each palm that stands on sand, husk
  // brown, in the wood layer because that one does not sway. After the
  // driftwood, which counts the layer to know when to stop
  {
    const darkBrown = new THREE.Color('#6a4a2a')
    let fallen = 0
    for (const s of shore) {
      if (fallen >= (low ? 30 : 90)) break
      const px = s.x - opts.x
      const pz = s.z - opts.z
      const ph = surface(px, pz)
      if (ph < 1.4 || ph > 11) continue
      const count = 1 + (scatter(fallen, 51.1) > 0.5 ? 1 : 0)
      for (let k = 0; k < count; k++) {
        const a = scatter(fallen * 3 + k, 52.2) * Math.PI * 2
        const d = 0.8 + scatter(fallen * 3 + k, 53.3) * 2.6
        const nx = px + Math.cos(a) * d
        const nz = pz + Math.sin(a) * d
        const seed = fallen * 3 + k + 9900
        const nut = mergeVertices(new THREE.IcosahedronGeometry(0.17, 1))
        nut.scale(1, 0.82, 1.18)
        nut.rotateY(scatter(seed, 54.4) * Math.PI)
        const baked = bakeFor(nut, seed, SPECIES.wood)
        const col = baked.getAttribute('color') as THREE.BufferAttribute
        // The wood layer is pale driftwood; bring this down to husk brown
        for (let v = 0; v < col.count; v++) {
          col.setXYZ(v, col.getX(v) * darkBrown.r * 3.2, col.getY(v) * darkBrown.g * 3.2, col.getZ(v) * darkBrown.b * 3.2)
        }
        wood.push(placeAt(baked, nx, heightOnMesh(nx, nz), nz, -0.075))
        contact.dab(nx, nz, 0.36, 0.82)
      }
      fallen++
    }
  }

  // Tide wrack — wet-sand mats so the waterline isn't a painted edge
  for (let i = 0; i < 1000 && wrackParts.length < wrackWanted; i++) {
    const angle = i * 2.311
    const coveBias = i % 2 === 0
    const radius = 210 + ((i * 29) % 200)
    const lx = coveBias ? COVE_X + (scatter(i, 5.5) - 0.5) * 120 : Math.cos(angle) * radius
    const lz = coveBias ? COVE_Z + (scatter(i, 6.6) - 0.5) * 120 : Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 0.15 || h > 2.4) continue
    const seed = i + 1700
    const mat = bakeFor(kelpWrack(seed, 0.76 + scatter(i, 75.3) * 0.66, false, low), seed, SPECIES.wrack)
    tintWrack(mat, seed, false)
    wrackParts.push(bedOnSand(mat, lx, lz, heightOnMesh, 0.005, 0.055).toNonIndexed())
    contact.trace(mat, 0.14, 0.6)
  }

  // Shore life along the high-tide line, all the way round. The wet wrack
  // above and the cobbles below were heaped at the landing cove; every other
  // bay was clean sand. Here the line itself is found first, bearing by
  // bearing: out from the middle of the island to where the ground drops
  // under the swash. Dry weed and shells are then dropped on the dry side of
  // it, thickest where the swash stops and thinning up the beach.
  {
    const SWASH_TOP = 1.9
    const BEARINGS = 720
    const tideR = new Float32Array(BEARINGS)
    for (let b = 0; b < BEARINGS; b++) {
      const a = (b / BEARINGS) * Math.PI * 2
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      let r = 120
      if (surface(ca * r, sa * r) < SWASH_TOP) continue
      while (r < 420 && surface(ca * r, sa * r) >= SWASH_TOP) r += 1
      // A real shore runs on down into the water; a hollow inland does not
      if (r < 420 && surface(ca * (r + 8), sa * (r + 8)) < 1.2) tideR[b] = r
    }
    /** A soft-beach spot on the dry side of the line, or null on rock or steep ground. */
    const beachSpot = (i: number, salt: number, inland: number) => {
      const b = Math.floor(scatter(i, salt) * BEARINGS)
      const r0 = tideR[b]
      if (r0 === 0) return null
      const a = ((b + scatter(i, salt + 0.7)) / BEARINGS) * Math.PI * 2
      const r = r0 - Math.pow(scatter(i, salt + 1.3), 1.7) * inland
      const lx = Math.cos(a) * r
      const lz = Math.sin(a) * r
      if (valleyAt(lx, lz) < 0.3) return null
      const h = surface(lx, lz)
      if (Math.abs(surface(lx + 4, lz) - h) + Math.abs(surface(lx, lz + 4) - h) > 6) return null
      return { lx, lz, h, b }
    }

    // Dry wrack: brown mats in drifts, h 2–6 m
    const dryWanted = low ? 56 : 150
    let dryMats = 0
    for (let i = 0; i < 9000 && dryMats < dryWanted; i++) {
      const spot = beachSpot(i, 71.1, 9)
      if (!spot) continue
      const { lx, lz, h, b } = spot
      if (h < 1.9 || h > 6.2) continue
      const drift = THREE.MathUtils.smoothstep(fbm(b * 0.05 + 3.1, 5.5), 0.38, 0.6)
      const nearSwash = 1 - THREE.MathUtils.smoothstep(h, 2.6, 6.2)
      if (scatter(i, 72.2) > (0.12 + drift * 0.6) * (0.25 + nearSwash * 0.75)) continue
      const seed = i + 11700
      const mat = bakeFor(kelpWrack(seed, 0.76 + scatter(i, 73.3) * 0.74, true, low), seed, SPECIES.wrack)
      tintWrack(mat, seed, true)
      wrackParts.push(bedOnSand(mat, lx, lz, heightOnMesh, 0.005, 0.07).toNonIndexed())
      contact.trace(mat, 0.14, 0.58)
      dryMats++
    }

    // Shells, in the wrack layer: it does not sway, it is culled past 300 m, and
    // it casts no shadow, which suits something a hand across
    const siteWanted = low ? 16 : 70
    let sites = 0
    let shells = 0
    // Reserve a few pockets on the landing strand within the same budget.
    for (let i = -5; i < 9000 && sites < siteWanted; i++) {
      const spot = i < 0
        ? { lx: COVE_X - 5.5 + i * 1.54, lz: COVE_Z + 14 + i * 3.28 }
        : beachSpot(i, 81.1, 7)
      if (!spot) continue
      const { lx, lz } = spot
      const h = heightOnMesh(lx, lz)
      if (h < 1.1 || h > 5.5) continue
      const near = 1 - THREE.MathUtils.smoothstep(h, 2.2, 5.5)
      if (i >= 0 && scatter(i, 82.2) > 0.15 + near * 0.85) continue
      const n = (low ? 2 : 4) + Math.floor(scatter(i, 83.3) * (low ? 3 : 5))
      for (let k = 0; k < n; k++) {
        const px = lx + (scatter(i * 9 + k, 84.1) - 0.5) * 3.2
        const pz = lz + (scatter(i * 9 + k, 84.9) - 0.5) * 3.2
        const ph = surface(px, pz)
        if (ph < 1.2) continue
        const seed = i * 9 + k + 12700
        const kind = Math.floor(scatter(seed, 85.5) * 3)
        const shell = bakeFor(shellGeometry(seed, kind, 0.08 + scatter(seed, 86.3) * 0.05).toNonIndexed(), seed, SPECIES.wrack)
        shellTint(shell, seed)
        wrackParts.push(placeAt(layOnGround(shell, px, pz), px, heightOnMesh(px, pz), pz, 0.008))
        contact.dab(px, pz, 0.145, 0.72)
        shells++
      }
      sites++
    }
    if (import.meta.env.DEV) {
      ;(window as unknown as Record<string, unknown>).__islandShore = { dryMats, sites, shells }
    }
  }

  // Reeds in the wet band — vertical rhythm along the wash
  for (let i = 0; i < 1100 && reedParts.length < reedWanted; i++) {
    const angle = i * 2.155
    const coveBias = i % 3 !== 2
    const radius = 200 + ((i * 31) % 210)
    const lx = coveBias ? COVE_X + (scatter(i, 7.7) - 0.5) * 115 : Math.cos(angle) * radius
    const lz = coveBias ? COVE_Z + (scatter(i, 8.8) - 0.5) * 115 : Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 0.3 || h > 3.2) continue
    const slope = Math.abs(surface(lx + 3, lz) - h) + Math.abs(surface(lx, lz + 3) - h)
    if (slope > 2.8) continue
    const reeds = bakeFor(reedClump(i + 1800), i + 1800, SPECIES.reed)
    strawTint(reeds, scatter(i, 10.9) * 0.48)
    reedParts.push(placeAt(reeds, lx, heightOnMesh(lx, lz), lz, 0.045))
    contact.dab(lx, lz, 0.38, 0.61)
  }

  // Dune scrub — sits where sand turns green, softens the colour cliff, and
  // carries on up the shoulders so the slopes above the beach aren't bare
  for (let i = 0; i < 5200 && scrubParts.length < scrubWanted; i++) {
    const angle = i * 2.071
    const radius = 80 + ((i * 19) % 280)
    const coveBias = i % 3 === 0
    const lx = coveBias
      ? COVE_X + (scatter(i, 1.9) - 0.5) * 170
      : Math.cos(angle) * radius + (scatter(i, 1.9) - 0.5) * 12
    const lz = coveBias
      ? COVE_Z + (scatter(i, 2.8) - 0.5) * 170
      : Math.sin(angle) * radius + (scatter(i, 2.8) - 0.5) * 12
    const h = surface(lx, lz)
    if (h < 2.2 || h > 62) continue
    const slope = Math.abs(surface(lx + 6, lz) - h) + Math.abs(surface(lx, lz + 6) - h)
    if (slope > 7.5) continue
    const bush = scrubBush(i + 120, low)
    plant(scrubParts, bush.mass, i + 120, SPECIES.scrub, lx, h, lz, 0.05)
    plant(scrubLeaves, bush.cards, i + 120, SPECIES.scrub, lx, h, lz, 0.05)
    // Flowers on some of the shrubs: thick on the landing cove, where the
    // eye lands first, and a scattering further round
    if (bloomParts.length < bloomWanted && h < 40 && scatter(i, 15.5) < (coveBias ? 0.5 : 0.08)) {
      plantBloom(i + 120, lx, h, lz)
    }
  }

  // Ferns — understory between the trees, denser in the green band
  for (let i = 0; i < 5000 && fernParts.length < fernWanted; i++) {
    const angle = i * 2.279
    const radius = 50 + ((i * 27) % 285)
    const approachBias = onApproach(Math.cos(angle) * radius, Math.sin(angle) * radius) || i % 3 === 0
    const lx = approachBias
      ? COVE_X + (scatter(i, 9.1) - 0.5) * 180
      : Math.cos(angle) * radius + (scatter(i, 9.1) - 0.5) * 10
    const lz = approachBias
      ? COVE_Z + (scatter(i, 10.2) - 0.5) * 180
      : Math.sin(angle) * radius + (scatter(i, 10.2) - 0.5) * 10
    const h = surface(lx, lz)
    if (h < 3.5 || h > 82) continue
    const slope = Math.abs(surface(lx + 3, lz) - h) + Math.abs(surface(lx, lz + 3) - h)
    if (slope > 7.5) continue
    plant(fernParts, fernClump(i + 1900, !low), i + 1900, SPECIES.fern, lx, h, lz, 0.03)
  }
  // And the floor under the closed roof, where the grass has given way: ferns
  // are what a rainforest floor is mostly made of between the trunks
  {
    let floorFerns = 0
    const floorWanted = low ? 300 : 1100
    for (let i = 0; i < 9000 && floorFerns < floorWanted; i++) {
      const angle = i * 2.39996
      const radius = Math.sqrt(0.04 + (i % 2048) / 2048 * 0.96) * 290
      const lx = Math.cos(angle) * radius + (scatter(i, 12.1) - 0.5) * 6
      const lz = Math.sin(angle) * radius + (scatter(i, 13.2) - 0.5) * 6
      if (scatter(i, 14.3) > forestCover(lx, lz) - 0.25) continue
      const h = surface(lx, lz)
      plant(fernParts, fernClump(i + 8100, !low), i + 8100, SPECIES.fern, lx, h, lz, 0.03)
      floorFerns++
    }
  }

  // Grass — ground cover across the whole green band.
  //
  // `radius = 30 + (i * 29) % 300` walks a sawtooth, which lays tufts down in
  // concentric rings and leaves the gaps between them bare; and area grows with
  // r, so even a clean uniform angle spends most of the budget crowding the
  // middle. Golden angle on a square-rooted radius is the standard fix: even
  // density per unit of ground, which is the only thing that reads as cover.
  const grassInner = 26
  const grassOuter = 302
  for (let i = 0; i < 90000 && grassParts.length < grassWanted; i++) {
    const angle = i * 2.39996
    const t = (i % 4096) / 4096
    const radius = Math.sqrt(grassInner * grassInner + t * (grassOuter * grassOuter - grassInner * grassInner))
    // Two in five go to the landing shelf. It is a fraction of the island's
    // area and where nearly all the standing around happens, so it carries a
    // much higher density than the ring pass would ever give it.
    const carpet = i % 5 < 2
    const lx = carpet
      ? COVE_X + (scatter(i, 7.7) - 0.5) * 125
      : Math.cos(angle) * radius + (scatter(i, 7.7) - 0.5) * 7
    const lz = carpet
      ? COVE_Z + (scatter(i, 8.8) - 0.5) * 125
      : Math.sin(angle) * radius + (scatter(i, 8.8) - 0.5) * 7
    const h = surface(lx, lz)
    if (h < 1.6 || h > 110) continue
    // The strand. The beach ramp at the landing cove is ~20 m wide and the
    // ground stays sand colour up to about 10 m, so where the grass starts
    // decides whether it reads as a lawn laid on sand. `edge` is 1 on the
    // beach and 0 once the ground is soil:
    //  - density climbs on a curve, not a line, across the whole ramp;
    //  - the sparse tufts gather into tussocks with bare sand between, by a
    //    slow noise, instead of being scattered evenly;
    //  - and they are short and straw-coloured, like dune grass, growing to
    //    metre-high green only inland.
    const edge = 1 - THREE.MathUtils.smoothstep(h, 4, 12.5)
    if (h < 12.5) {
      if (scatter(i, 9.9) > 0.06 + Math.pow((h - 1.6) / 10.9, 1.5) * 0.94) continue
      const patch = THREE.MathUtils.smoothstep(fbm(lx * 0.13 + 5.3, lz * 0.13 - 2.1), 0.4, 0.58)
      if (scatter(i, 11.7) > 1 - edge * (1 - patch)) continue
    }
    const slope = Math.abs(surface(lx + 3, lz) - h) + Math.abs(surface(lx, lz + 3) - h)
    if (slope > 9) continue
    // Grass wants sun. Under the closed roof the floor is litter and fern
    if (scatter(i, 10.3) < forestCover(lx, lz) * 0.85) continue
    const tufts = edge > 0.35 && scatter(i, 12.8) > 0.45 ? 2 : 1
    for (let k = 0; k < tufts; k++) {
      const seed = i + 500 + k * 90000
      const dune = edge > 0.8
      const tuft = bakeFor(grassTuft(seed, 0.4 + 0.6 * (1 - edge) - k * 0.08, dune), seed, SPECIES.grass)
      if (edge > 0.05) strawTint(tuft, edge)
      const ox = k ? (scatter(i, 13.9) - 0.5) * 0.9 : 0
      const oz = k ? (scatter(i, 14.1) - 0.5) * 0.9 : 0
      const px = lx + ox, pz = lz + oz
      if (dune) contact.dab(px, pz, 0.28, 0.73)
      grassParts.push(placeAt(tuft, px, dune ? heightOnMesh(px, pz) : surface(px, pz), pz, dune ? 0.04 : 0.02))
    }
  }

  // Fallen logs — the interior's weather, lying where trees once stood
  for (let i = 0; i < 700 && fallenParts.length < fallenWanted; i++) {
    const angle = i * 2.701
    const radius = 70 + ((i * 37) % 230)
    const lx = Math.cos(angle) * radius
    const lz = Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 5 || h > 50) continue
    const slope = Math.abs(surface(lx + 5, lz) - h) + Math.abs(surface(lx, lz + 5) - h)
    if (slope > 4.5) continue
    plant(fallenParts, fallenLog(i + 2100), i + 2100, SPECIES.wood, lx, h, lz, 0.12)
  }

  // Dead snags — scattered through the green, the island's weather showing
  for (let i = 0; i < 800 && deadParts.length < deadWanted; i++) {
    const angle = i * 2.513
    const radius = 80 + ((i * 31) % 250)
    const lx = Math.cos(angle) * radius
    const lz = Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 4 || h > 55) continue
    const slope = Math.abs(surface(lx + 5, lz) - h) + Math.abs(surface(lx, lz + 5) - h)
    if (slope > 6) continue
    plant(deadParts, deadTree(i + 700), i + 700, SPECIES.dead, lx, h, lz, 0.1)
  }

  // Vines — hang off steeper faces in the green band, and off the broadleaf
  // trunks, so the rock reads draped rather than bare
  for (let i = 0; i < 2000 && vineParts.length < vineWanted; i++) {
    const angle = i * 2.341
    const radius = 60 + ((i * 23) % 260)
    const lx = Math.cos(angle) * radius
    const lz = Math.sin(angle) * radius
    const h = surface(lx, lz)
    if (h < 4 || h > 100) continue
    const slope = Math.abs(surface(lx + 4, lz) - h) + Math.abs(surface(lx, lz + 4) - h)
    // Want a face with pitch — cliffs and scarps, not flat ground
    if (slope < 2.4 || slope > 18) continue
    const anchor = h + 1.2 + fbm(i, 3.3) * 2.8
    plant(vineParts, vine(i + 900), i + 900, SPECIES.vine, lx, anchor, lz, 0)
  }

  /** Where the path stones went, so the closed forest leaves the way open. */
  const pathPoints: [number, number][] = []
  // A worn path from the landing beach up toward the interior — flat stones
  // and trampled ground, subtle enough that you find it by walking it.
  // Prefer a cove palm so the path starts where you actually come ashore.
  {
    const from =
      shore.find((s) => onCove(s.x - opts.x, s.z - opts.z)) ??
      (shore.length > 0 ? shore[0] : null)
    if (from) {
      const sx = from.x - opts.x
      const sz = from.z - opts.z
      const heading = Math.atan2(-sx, -sz) // toward island centre
      for (let i = 0; i < pathWanted; i++) {
        const dist = 3 + i * 2.8
        const wobble = (scatter(i * 0.7, 11.1) - 0.5) * 3.2
        const lx = sx + Math.sin(heading) * -dist + Math.cos(heading) * wobble
        const lz = sz + Math.cos(heading) * -dist - Math.sin(heading) * wobble
        const h = surface(lx, lz)
        if (h < 1.2 || h > 35) continue
        const stone = new THREE.CylinderGeometry(0.5 + fbm(i, 5.5) * 0.5, 0.6 + fbm(i, 6.6) * 0.5, 0.16, 6)
        stone.rotateY(fbm(i, 7.7) * Math.PI)
        plant(pathParts, stone, i + 2400, SPECIES.path, lx, h, lz, 0.05)
        pathPoints.push([lx, lz])
      }
    }
  }

  const roof: RoofCrown[] = []

  // Each stand has its own colour, shared by the leaves, core and distant
  // silhouette. Wet gullies run cool; sunlit regrowth has yellow-green tips.
  // Bake it once so the light budget gets the same variation as desktop.
  const crownSpecies = { ...SPECIES.canopy, spread: 0.78, accent: 0 }
  type CrownPlacement = {
    seed: number
    place: THREE.Matrix4
    size: number
    stretch: number
    wide: number
    turn: number
    centreY: number
    deep: number
    radius: number
    underside: number
  }
  function plantCrown(
    core: THREE.BufferGeometry, far: THREE.BufferGeometry, cards: THREE.BufferGeometry, placement: CrownPlacement,
  ) {
    const { seed, place, size, stretch, wide, turn, centreY, deep, radius, underside } = placement
    const x = place.elements[12]
    const z = place.elements[14]
    const stand = fbm(x * 0.021 - 14.7, z * 0.021 + 37.4)
    const cool = THREE.MathUtils.smoothstep(stand + valleyAt(x, z) * 0.19, 0.29, 0.73)
    const red = deep * (1.57 - cool * 0.68)
    const green = deep * (0.96 - cool * 0.1)
    const blue = deep * (0.89 + cool * 0.28)
    let peak = 0
    for (const [template, list] of [
      [core, jungleCanopy], [far, jungleFar], [cards, jungleLeaves],
    ] as const) {
      const geo = template.clone()
      geo.scale(size * wide, size * stretch, size / wide)
      geo.rotateY(turn)
      geo.translate(0, centreY, 0)
      bakeFor(geo, seed, crownSpecies, centreY + size * stretch * 0.65)
      if (template === far && geo.boundingBox) peak = geo.boundingBox.max.y
      const color = geo.getAttribute('color') as THREE.BufferAttribute
      const pos = geo.getAttribute('position')
      const lift = 1 / (size * stretch)
      for (let i = 0; i < color.count; i++) {
        const tip = THREE.MathUtils.clamp((pos.getY(i) - centreY) * lift, -0.55, 0.85)
        color.setXYZ(i,
          color.getX(i) * red * (1 + tip * 0.44),
          color.getY(i) * green * (1 + tip * 0.19),
          color.getZ(i) * blue * (1 - tip * 0.16),
        )
      }
      // Cell assignment must match in each version, including overhanging sprays.
      geo.userData = { at: [x, z] }
      list.push(geo.applyMatrix4(place))
    }
    roof.push({ x, z, r: radius, y: underside, top: peak + place.elements[13] })
  }

  // —— closed forest ——————————————————————————————————————————
  // The roof over the slopes: crowns on a jittered grid wherever forestCover
  // allows, close enough that neighbours overlap. Trunks are bare open
  // cylinders — from inside you see them, from the sea you shouldn't.
  {
    const templates = Array.from({ length: low ? 6 : 10 }, (_, k) => jungleCrown(k + 7100, 1, ROOF.lump))
    const farTemplates = templates.map((_, k) => jungleCrown(k + 7100, 0))
    // Sprays about 0.4 of the crown's spread: 1.5–2.5 m once scaled, a few
    // dozen leaves each. Only near — past the swap the far lumps stand alone
    // Flat cards: the roof is seen from ten metres up at the nearest, where a
    // fold along the rib doesn't show and would double the count
    const leafTemplates = templates.map((t, k) =>
      leafCards(t, { count: ROOF.cards, length: 0.62, seed: k + 7100, fold: false, depth: 0.16 }),
    )
    for (const t of templates) openUnderside(shrinkCore(t, 0.82))
    const spacing = ROOF.spacing
    const reach = 300
    let planted = 0
    for (let gz = -reach; gz <= reach && planted < jungleWanted; gz += spacing) {
      for (let gx = -reach; gx <= reach && planted < jungleWanted; gx += spacing) {
        const seed = Math.round((gx + reach) * 13.1 + (gz + reach) * 7.3)
        const lx = gx + (scatter(seed, 1.7) - 0.5) * spacing * 0.9
        const lz = gz + (scatter(seed, 2.9) - 0.5) * spacing * 0.9
        const cover = forestCover(lx, lz)
        if (cover < 0.12 || scatter(seed, 3.1) > cover * 1.8) continue
        // In a gap: some crowns gone, the rest young regrowth well below the
        // roof. Leaving all of them out read as a mown lawn from the air
        const gap = cover > 0.6 ? roofGap(lx, lz) : 0
        if (scatter(seed, 3.7) < gap * 0.55) continue
        const young = scatter(seed, 3.9) < gap ? 1 : 0
        if (pathPoints.some(([px, pz]) => Math.hypot(px - lx, pz - lz) < 7)) continue
        const h = surface(lx, lz)
        // On a steep face each row stands a storey above the one below it, and
        // seen from the sea the hillside shows between them. Wider, lower
        // crowns there step down the slope like shingles instead
        const pitch = THREE.MathUtils.smoothstep(
          Math.hypot(surface(lx + 3, lz) - surface(lx - 3, lz), surface(lx, lz + 3) - surface(lx, lz - 3)) / 6,
          0.3,
          0.95,
        )
        // Spread scaled to the grid, so a low-power roof is fewer, wider crowns
        // The roof rises and falls in stands about fifty metres across — tall
        // forest, then lower, finer scrub — and steps down to stunted growth
        // toward the summit. One crown size everywhere gave a flat, regular
        // skyline like a bed of broccoli; this is what lets a ridge read as
        // having a canopy at different heights.
        const stand = THREE.MathUtils.smoothstep(fbm(lx * 0.016 + 11.3, lz * 0.016 - 6.4), 0.38, 0.62)
        const stunted = THREE.MathUtils.smoothstep(h, 100, 175)
        const size =
          (spacing / 6.2) * (3.3 + scatter(seed, 4.3) * 2.4) * (0.7 + 0.3 * cover) * (1 + 0.4 * pitch) *
          (0.8 + 0.4 * stand) * (1 - 0.28 * stunted) * (1 - 0.4 * young)
        // Margin trees stand lower, so the edge of the forest closes down onto
        // the undergrowth instead of showing a colonnade of trunks to the sea
        const trunkH = (2 + scatter(seed, 5.9) * 5.5) * (0.35 + 0.65 * cover) * (1 - 0.65 * pitch) * (0.7 + 0.6 * stand) *
          (1 - 0.7 * young)
        const place = new THREE.Matrix4().setPosition(lx, h - 0.2, lz)
        // A shade deeper than the specimen trees on the beach, and uneven
        // crown to crown — sunlit tops beside darker ones is the texture a
        // rainforest roof has from a distance
        // Darker down in the valleys, lit along the crests. With the roof
        // casting no shadow this is what lets the ridges read through it
        const gully = valleyAt(lx, lz) * THREE.MathUtils.smoothstep(Math.hypot(lx, lz), 25, 95)
        const deep = (0.66 + scatter(seed, 7.3) * 0.28) * (1.06 - 0.3 * gully)
        // Taller on a slope too, so each crown reaches up to the row above
        const stretch = (0.77 + scatter(seed, 6.1) * 0.52) * (1 + 0.4 * pitch)
        const wide = 0.83 + scatter(seed, 6.3) * 0.38
        const turn = scatter(seed, 6.7) * Math.PI * 2
        const k = Math.floor(scatter(seed, 6.9) * templates.length)
        // Regrowth is thin and low, so it takes some of the sun, not all of it
        plantCrown(templates[k], farTemplates[k], leafTemplates[k], {
          seed, place, size, stretch, wide, turn, deep,
          centreY: trunkH + size * 0.45,
          radius: size * (1.05 - 0.35 * young),
          underside: h - 0.2 + trunkH + size * 0.1,
        })
        const bole = trunkH + size * 0.4
        const trunk = new THREE.CylinderGeometry(0.1 + size * 0.02, 0.2 + size * 0.04, bole, 10, 1, true)
        barkUv(trunk, bole, 2)
        trunk.translate(0, bole / 2, 0)
        jungleTrunks.push(bakeFor(trunk, seed, SPECIES.broadTrunk).applyMatrix4(place))
        planted++
      }
    }
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__islandJungle = planted
  }

  // —— emergents and valley palms ————————————————————————————
  // A few taller trees stand well clear of the roof. In the gullies, coconut
  // palms break through the green and interrupt the skyline seen from the sea.
  {
    const crownTemplates = Array.from({ length: low ? 3 : 5 }, (_, k) =>
      jungleCrown(k + 7300, low ? 1 : 2, low ? 1 : 2),
    )
    const crownFar = crownTemplates.map((_, k) => jungleCrown(k + 7300, low ? 0 : 1, 0))
    // Bigger crowns, so relatively smaller sprays and more of them
    const crownLeaves = crownTemplates.map((t, k) =>
      leafCards(t, { count: low ? 60 : 150, length: 0.42, seed: k + 7300, fold: false, depth: 0.16 }),
    )
    for (const t of crownTemplates) openUnderside(shrinkCore(t, 0.82))
    const emergentWanted = low ? 22 : 64
    const spots: { x: number; z: number }[] = []
    for (let i = 0; i < 12000 && spots.length < emergentWanted; i++) {
      const angle = i * 2.39996
      const radius = 40 + Math.sqrt((i % 3000) / 3000) * 240
      const lx = Math.cos(angle) * radius + (scatter(i, 61.1) - 0.5) * 10
      const lz = Math.sin(angle) * radius + (scatter(i, 62.2) - 0.5) * 10
      if (forestCover(lx, lz) < 0.6) continue
      const h = surface(lx, lz)
      if (h < 12 || h > 140) continue
      const slope = Math.hypot(surface(lx + 3, lz) - surface(lx - 3, lz), surface(lx, lz + 3) - surface(lx, lz - 3)) / 6
      if (slope > 0.85) continue
      if (spots.some((p) => Math.hypot(p.x - lx, p.z - lz) < 34)) continue
      if (pathPoints.some(([px, pz]) => Math.hypot(px - lx, pz - lz) < 9)) continue
      spots.push({ x: lx, z: lz })
      const seed = i + 7400
      // Mostly tall rounded crowns; a minority wider and lower. Kept heavy and
      // lumpy: flattened further they read as umbrella pines or mushrooms
      const umbrella = scatter(seed, 63.3) < 0.25
      const size = umbrella ? 8.5 + scatter(seed, 64.4) * 3 : 6 + scatter(seed, 64.4) * 3
      const stretch = umbrella ? 0.85 + scatter(seed, 65.5) * 0.15 : 1.0 + scatter(seed, 65.5) * 0.3
      const trunkH = (umbrella ? 9 : 10) + scatter(seed, 66.6) * 6
      // Not quite round in plan, so a row of them doesn't repeat
      const wide = 0.85 + scatter(seed, 69.9) * 0.3
      const place = new THREE.Matrix4().setPosition(lx, h - 0.3, lz)
      // Sunlit tops: these stand clear of the roof, so they are not in its shade
      const deep = 0.8 + scatter(seed, 67.7) * 0.25
      const turn = scatter(seed, 68.8) * Math.PI * 2
      const k = seed % crownTemplates.length
      plantCrown(crownTemplates[k], crownFar[k], crownLeaves[k], {
        seed, place, size, stretch, wide, turn, deep,
        centreY: trunkH + size * stretch * 0.45,
        radius: size * wide * 1.05,
        underside: h - 0.3 + trunkH + size * stretch * 0.1,
      })
      const bole = trunkH + size * stretch * 0.3
      const trunk = new THREE.CylinderGeometry(0.4 + size * 0.035, 0.8 + size * 0.07, bole, 8, 1, true)
      barkUv(trunk, bole, 3)
      trunk.translate(0, bole / 2, 0)
      jungleTrunks.push(bakeFor(trunk, seed, SPECIES.broadTrunk).applyMatrix4(place))
    }

    // Tall coconut palms rise through the broadleaf roof. Height varies
    // independently from spread, so the tallest trunks stay slender.
    const valleyPalmWanted = low ? 16 : 46
    let valleyPalms = 0
    const highPalm = (x: number, z: number, y: number, seed: number, height: number) => {
      const tree = palm(seed, low ? 8 : 10, true)
      const spread = 1.55 + scatter(seed, 73.3) * 0.43
      const place = new THREE.Matrix4().compose(
        new THREE.Vector3(x, y - 0.32, z),
        new THREE.Quaternion(),
        new THREE.Vector3(spread, height / tree.height, spread),
      )
      plantPalm(tree, seed, place)
      spots.push({ x, z })
      valleyPalms++
    }
    for (let i = 0; i < 9000 && valleyPalms < valleyPalmWanted; i++) {
      const angle = i * 2.39996 + 1.3
      const radius = 70 + Math.sqrt((i % 2500) / 2500) * 190
      const lx = Math.cos(angle) * radius + (scatter(i, 71.1) - 0.5) * 8
      const lz = Math.sin(angle) * radius + (scatter(i, 72.2) - 0.5) * 8
      if (valleyAt(lx, lz) < 0.5) continue
      const h = surface(lx, lz)
      if (h < 6 || h > 90) continue
      const slope = Math.hypot(surface(lx + 3, lz) - surface(lx - 3, lz), surface(lx, lz + 3) - surface(lx, lz - 3)) / 6
      if (slope > 0.7) continue
      if (spots.some((p) => Math.hypot(p.x - lx, p.z - lz) < 12)) continue
      if (pathPoints.some(([px, pz]) => Math.hypot(px - lx, pz - lz) < 6)) continue
      highPalm(lx, lz, h, i + 9100, 16 + scatter(i, 73.3) * 8)
    }
    // On the seaward flanks, let a few groves break the skyline in
    // loose, uneven groups. Keep the cove itself and the inland path open.
    // These are scenery, independent of the playable beach palm list.
    const groves = low ? 5 : 11
    for (let g = 0; g < groves; g++) {
      const bearing = COVE_BEARING + ((g + scatter(g, 76.1)) / groves - 0.5) * 3.2
      const radius = 156 + scatter(g, 76.2) * 67
      const want = 3 + (scatter(g, 76.3) > 0.55 ? 1 : 0)
      let count = 0
      for (let j = 0; j < 30 && count < want; j++) {
        const seed = 19300 + g * 30 + j
        const a = j * 2.39996 + g
        const d = 4 + scatter(seed, 76.4) * 14
        const x = Math.cos(bearing) * radius + Math.cos(a) * d
        const z = Math.sin(bearing) * radius + Math.sin(a) * d
        const h = surface(x, z)
        if (h < 5 || h > 85 || forestCover(x, z) < 0.5) continue
        if (Math.hypot(x - COVE_X, z - COVE_Z) < 70) continue
        if (Math.hypot(surface(x + 3, z) - surface(x - 3, z), surface(x, z + 3) - surface(x, z - 3)) > 4.5) continue
        if (spots.some((p) => Math.hypot(p.x - x, p.z - z) < 7)) continue
        if (pathPoints.some(([px, pz]) => Math.hypot(px - x, pz - z) < 8)) continue
        if (roof.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 3)) continue
        const tall = count === 0 ? 24 : 16
        highPalm(x, z, h, seed, tall + scatter(seed, 76.5) * 6)
        count++
      }
    }
    if (import.meta.env.DEV) {
      ;(window as unknown as Record<string, unknown>).__islandEmergents = { crowns: spots.length - valleyPalms, palms: valleyPalms, spots: spots.map((p) => [Math.round(p.x), Math.round(p.z)]) }
    }
  }

  // Dev hook for scripts/island-map.mjs — paints the shape fields top-down
  if (import.meta.env.DEV) {
    ;(window as unknown as Record<string, unknown>).__islandFields = {
      span: SPAN,
      height: surface,
      valley: valleyAt,
      cover: forestCover,
      reef: (lx: number, lz: number) => {
        const i = Math.round((lx + SPAN) / step)
        const j = Math.round((lz + SPAN) / step)
        return i < 0 || j < 0 || i >= gridN || j >= gridN ? 0 : reefMask[j * gridN + i]
      },
    }
  }

  // —— coral ——————————————————————————————————————————————————
  // Heads along the reef crest and its outer lip, thinner over the lagoon's
  // coral patches. The ground under them is already painted coral; these are
  // what you swim over. Ochres, roses and purples, with olive and cream —
  // living reef colour, not the bleached white of a postcard.
  {
    const CORAL_HUES = ['#c98a5a', '#b86b78', '#7d6aa0', '#8f9a5c', '#d9c7a0', '#5f8f8a', '#d08c4e'].map(
      (c) => new THREE.Color(c),
    )
    const coralWanted = low ? 400 : 2200
    // Thin evenly against the whole reef rather than filling the budget from
    // the first rows scanned — that put every head on the north side
    let reefArea = 0
    for (let k = 0; k < reefMask.length; k++) if (reefMask[k] >= 0.25) reefArea += reefMask[k]
    const thin = Math.min(1, coralWanted / Math.max(1, reefArea * (low ? 1 : 2)))
    let heads = 0
    for (let j = 0; j < gridN && heads < coralWanted; j++) {
      for (let i = 0; i < gridN && heads < coralWanted; i++) {
        const k = j * gridN + i
        const mask = reefMask[k]
        if (mask < 0.25) continue
        const tries = low ? 1 : 2
        for (let t = 0; t < tries && heads < coralWanted; t++) {
          const seed = k * 3 + t
          if (scatter(seed, 6.3) > mask * thin) continue
          const lx = -SPAN + (i + scatter(seed, 7.1) - 0.5) * step
          const lz = -SPAN + (j + scatter(seed, 7.9) - 0.5) * step
          const h = surface(lx, lz)
          // Under water, and not so deep that nobody would ever see it
          if (h > -0.35 || h < -9) continue
          const geo = bakeFor(coralHead(seed), seed, SPECIES.coral, 1)
          const size = 0.7 + scatter(seed, 8.3) * 1.1
          geo.scale(size, size * (0.8 + scatter(seed, 8.9) * 0.5), size)
          geo.rotateY(scatter(seed, 9.4) * Math.PI * 2)
          const hue = CORAL_HUES[Math.floor(scatter(seed, 9.9) * CORAL_HUES.length) % CORAL_HUES.length]
          const color = geo.getAttribute('color') as THREE.BufferAttribute
          for (let c = 0; c < color.count; c++) {
            color.setXYZ(c, hue.r * color.getX(c) * 1.25, hue.g * color.getY(c) * 1.25, hue.b * color.getZ(c) * 1.25)
          }
          coralParts.push(placeAt(geo, lx, h, lz, 0.12))
          heads++
        }
      }
    }
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__islandCoral = heads
  }

  // Prefer the landing-cove palms first so Pack→Island and the beach teleport
  // put you where the swim actually arrives, not on the far side of the island.
  shore.sort((a, b) => {
    const da = Math.hypot(a.x - opts.x - COVE_X, a.z - opts.z - COVE_Z)
    const db = Math.hypot(b.x - opts.x - COVE_X, b.z - opts.z - COVE_Z)
    return da - db
  })

  /**
   * Every plant layer, batched. Each entry is one draw call and one material:
   * `wind` is metres of sway at full vertex weight and has to match between a
   * trunk and the crown it carries, `translucency` is how much sun comes
   * through the leaf, and `throughColor` is what colour it is by the time it
   * gets out — always yellower than the leaf itself.
   */
  const leafMap = leafAtlas()
  const bark = barkTexture()
  const palmBark = palmBarkTexture()
  if (!low) foliage.setCanopy(canopyMap(roof), opts.x, opts.z, CANOPY_EXTENT)
  const layers: {
    parts: THREE.BufferGeometry[]
    color: number
    roughness: number
    wind?: number
    translucency?: number
    throughColor?: string
    shadowedBleed?: boolean
    doubleSided?: boolean
    /** Leaf-cluster relief on the normal; see FoliageParams. */
    leafBump?: number
    /** Overrides the default skylight lift for materials that need more. */
    fill?: { emissive: THREE.Color; emissiveIntensity: number; shapedFill?: boolean }
    /** Metres past which this layer stops being drawn at all. */
    range?: number
    /** Takes shadow but doesn't give it. */
    noCast?: boolean
    /** Only drawn past this range — the far stand-in for a layer with the same `range`. */
    farFrom?: number
    /** Its `range` switches the whole island at once, because a far stand-in takes its place. */
    wholeIsland?: boolean
    /** Texture, multiplied into the colour — leaf atlas or bark. */
    map?: THREE.Texture
    /** Cut-out threshold on the map's alpha, for leaf cards. */
    alphaTest?: number
    /** Sun through the leaf from behind; see FoliageParams. */
    transmit?: number
    /** Shaded by the canopy map; see FoliageParams. */
    underRoof?: boolean
    /** Cast and receive soft shadows within the forest roof. */
    crownShade?: boolean
    /** Core drops out seen close from below; see FoliageParams. */
    openBelow?: boolean
  }[] = [
    // Bark is rough but it is not chalk. Left at 0.95 a trunk picks up nothing
    // at all from the sky probe, so backlit it goes to a flat black cutout —
    // exactly the silhouette the environment map was added to prevent. Enough
    // gloss to catch a rim off the sky is all it takes to give it a round side.
    // Doubled in linear like the broadleaf bark: the ring texture averages
    // about half. Grey rather than brown — an old palm is silver-grey
    { parts: trunks, color: 0xa39a8a, roughness: 0.74, wind: PALM_WIND, map: palmBark },
    {
      parts: leaves,
      // A shade deeper than the old ribbons: feathered fronds turn far more
      // leaf to the sun, and at the old green a grove glowed lime from sea
      color: 0x5f9136,
      roughness: 0.82,
      wind: PALM_WIND,
      translucency: 0.8,
      throughColor: '#d2e276',
      shadowedBleed: true,
      doubleSided: true,
    },
    { parts: nuts, color: 0x7c6038, roughness: 1, wind: PALM_WIND },
    // Brighter than the old flat bark: the texture averages about half, so
    // the colour is doubled (in linear) to land on the same mean
    { parts: broadTrunks, color: 0x967851, roughness: 0.76, wind: BROAD_WIND, map: bark },
    {
      parts: broadCanopy,
      // The lumps are now the shaded inside of the crown, seen only through
      // gaps between sprays, so a shade darker than the leaves over them
      color: 0x44752a,
      // A leaf has a waxy skin: enough gloss to take a highlight from the
      // sun and a sheen from the sky probe, where chalk-rough took neither
      roughness: 0.62,
      wind: BROAD_WIND,
      translucency: 0.85,
      throughColor: '#bfdd6a',
      shadowedBleed: true,
      leafBump: 0.9,
      transmit: 0.25,
      openBelow: ROOF.open,
    },
    // The sprays over those lumps. Casts, cut out, so a specimen tree drops a
    // dappled shadow instead of a solid blot. Brighter than the lumps by the
    // atlas's average value (~0.6 linear), so the crown keeps its old tone
    {
      parts: broadLeaves,
      color: 0x67aa41,
      // Rougher than the lumps: a flat card takes the sky's sheen as one
      // pale sheet, where a real spray scatters it leaf by leaf
      roughness: 0.88,
      wind: BROAD_WIND,
      translucency: 0.85,
      throughColor: '#bfdd6a',
      shadowedBleed: true,
      doubleSided: true,
      map: leafMap,
      alphaTest: 0.5,
      transmit: 0.9,
      range: 420,
    },
    // The closed forest roof. It doesn't cast: thousands of overlapping crowns
    // put the whole interior in one unbroken shadow, which under a near-black
    // ground hemisphere is night at noon. The shade under it is painted into
    // the ground instead (forestCover), and the specimen trees near the beach
    // still throw real dappled shadow. It is also most of a depth pass saved.
    {
      parts: jungleCanopy,
      crownShade: true,
      color: 0x407832,
      roughness: 0.76,
      wind: BROAD_WIND,
      translucency: 0.85,
      throughColor: '#bfdd6a',
      shadowedBleed: true,
      leafBump: 0.9,
      // A solid mass of leaf: some light comes through, much less than a spray
      transmit: 0.25,
      noCast: true,
      range: 300,
      wholeIsland: true,
      openBelow: ROOF.open,
    },
    {
      parts: jungleLeaves,
      crownShade: true,
      color: 0x63ab49,
      // Rougher than the lumps: a flat card takes the sky's sheen as one
      // pale sheet, where a real spray scatters it leaf by leaf
      roughness: 0.88,
      wind: BROAD_WIND,
      translucency: 0.85,
      throughColor: '#bfdd6a',
      shadowedBleed: true,
      doubleSided: true,
      map: leafMap,
      alphaTest: 0.5,
      // Seen from under the roof, sprays lit from behind: the ceiling
      transmit: 0.9,
      noCast: true,
      range: 300,
      wholeIsland: true,
    },
    // The same roof from out at sea, swapped in where the near one drops out
    {
      parts: jungleFar,
      crownShade: true,
      color: 0x4d8d3c,
      roughness: 0.77,
      wind: BROAD_WIND,
      translucency: 0.85,
      throughColor: '#bfdd6a',
      shadowedBleed: true,
      noCast: true,
      farFrom: 300,
    },
    // Rainforest bark runs pale — grey and lichen-blotched, not the brown of a
    // temperate trunk — and in this much shade it needs the wood fill or every
    // bole is a black post
    { parts: jungleTrunks, color: 0xbcb398, roughness: 0.8, wind: BROAD_WIND, noCast: true, fill: woodFill, range: 300, wholeIsland: true, map: bark, underRoof: true },
    {
      parts: grassParts,
      range: 330,
      color: 0x55803a,
      roughness: 0.93,
      wind: 0.15,
      // Grass is the one layer you are always inside. A canopy can afford to
      // glow because you see it from underneath against the sky; a blade lit
      // this hard at arm's length turns the same pale yellow whatever it's
      // doing, and a hillside of them speckles white from out at sea.
      translucency: 0.32,
      throughColor: '#adc26a',
      doubleSided: true,
    },
    {
      parts: fernParts,
      range: 380,
      // Cut out on desktop, where the texture's own value (~0.7) needs the
      // colour lifted to land on the old tone
      color: low ? 0x4c7a2f : 0x558a34,
      roughness: 0.9,
      wind: 0.13,
      translucency: 0.6,
      throughColor: '#cbe374',
      doubleSided: true,
      map: low ? undefined : fernTexture(),
      alphaTest: low ? undefined : 0.5,
      underRoof: true,
    },
    {
      parts: scrubParts,
      range: 450,
      // The inside of the bush now, seen through its sprays
      color: 0x456a2e,
      roughness: 0.92,
      wind: 0.11,
      translucency: 0.5,
      throughColor: '#c2d96c',
      doubleSided: true,
      underRoof: true,
    },
    {
      parts: scrubLeaves,
      range: 320,
      color: 0x5f9a3c,
      roughness: 0.88,
      wind: 0.11,
      translucency: 0.85,
      throughColor: '#c2d96c',
      doubleSided: true,
      map: leafMap,
      alphaTest: 0.5,
      transmit: 0.9,
      underRoof: true,
    },
    {
      parts: bloomParts,
      range: 280,
      // White: the hue is in the vertices, one colour per shrub
      color: 0xffffff,
      roughness: 0.78,
      wind: 0.1,
      translucency: 0.45,
      throughColor: '#ffd9b0',
      doubleSided: true,
      underRoof: true,
    },
    {
      parts: reedParts,
      range: 300,
      color: 0x7a8d4a,
      roughness: 0.9,
      wind: 0.17,
      translucency: 0.55,
      throughColor: '#dbe382',
      doubleSided: true,
    },
    {
      parts: vineParts,
      range: 380,
      color: 0x4d7530,
      roughness: 0.9,
      wind: 0.22,
      translucency: 0.7,
      throughColor: '#c6de70',
      doubleSided: true,
      underRoof: true,
    },
    // Wrack and shells: low enough that their shadows are lost in the sand's
    { parts: wrackParts,
      range: 300, color: 0x4f5c3a, roughness: 0.95, noCast: true },
    // Basalt: dark, cool and a touch glossy where the sea has wetted it. Pale
    // coral cobbles are lifted back up in shadeStone, so these stay dark
    { parts: rocks, color: 0x5f5a54, roughness: 0.9, fill: stoneFill, underRoof: true },
    { parts: boulderParts, color: 0x4d4a47, roughness: 0.92, fill: stoneFill, underRoof: true },
    { parts: wood, color: 0xd9c8aa, roughness: 0.91, map: bark, fill: woodFill },
    { parts: fallenParts, color: 0x63513a, roughness: 1, fill: woodFill, underRoof: true },
    { parts: deadParts, color: 0xa89b86, roughness: 1, wind: 0.05, fill: woodFill, underRoof: true },
    // Reef coral: only matters once you are near enough to swim over it or
    // look down into the lagoon
    { parts: coralParts, range: 160, color: 0xffffff, roughness: 0.82 },
    { parts: pathParts,
      range: 320, color: 0x8f8674, roughness: 0.98, underRoof: true },
  ]

  /**
   * Undergrowth stops being worth drawing long before it stops being drawn.
   * A grass blade is a couple of pixels at three hundred metres and none at
   * four, but the whole batch still goes through the vertex stage every frame
   * — including from out at the wreck, where the island is a smudge on the
   * horizon and the ground cover is most of its triangle count. Each layer
   * names the range past which it is only costing frames.
   */
  const fadeOut: { mesh: THREE.Mesh; range: number; at?: THREE.Vector3; reach?: number }[] = []
  const fadeIn: { mesh: THREE.Mesh; range: number }[] = []

  /**
   * One mesh per layer for the whole island means nothing is ever out of
   * view: with your back to the forest the GPU still runs every crown through
   * the vertex stage, and the sun's shadow box, eighty metres across, redraws
   * a kilometre of grass. Heavy layers are cut into ground cells instead, so
   * the camera, the shadow pass and the sky probe each draw only what falls
   * inside them. Light layers stay whole: a cell costs a draw call.
   */
  const CELL = 140
  const CELL_MIN_TRIS = 12000
  const trisOf = (geo: THREE.BufferGeometry) => (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3
  function cells(parts: THREE.BufferGeometry[]) {
    let tris = 0
    for (const part of parts) tris += trisOf(part)
    if (tris < CELL_MIN_TRIS) return [parts]
    const byCell = new Map<number, THREE.BufferGeometry[]>()
    for (const part of parts) {
      // A crown's near, far and leaf versions carry the spot they were planted
      // on, so all three land in the same cell whatever their own shapes
      const at = part.userData.at as [number, number] | undefined
      const pos = part.getAttribute('position')
      const key =
        Math.floor((at ? at[0] : pos.getX(0)) / CELL) * 4096 + Math.floor((at ? at[1] : pos.getZ(0)) / CELL)
      const list = byCell.get(key)
      if (list) list.push(part)
      else byCell.set(key, [part])
    }
    return [...byCell.values()]
  }
  const layerNames = new Map<THREE.BufferGeometry[], string>(
    Object.entries({
      trunks, leaves, nuts, broadTrunks, broadCanopy, broadLeaves, jungleCanopy, jungleLeaves, jungleFar,
      jungleTrunks, grassParts, fernParts, scrubParts, scrubLeaves, bloomParts, reedParts, vineParts,
      wrackParts, rocks, boulderParts, wood, fallenParts, deadParts, coralParts, pathParts,
    }).map(([name, parts]) => [parts, name]),
  )

  /** Too small to show in a reflection or tint the ambient light: left out of the sky probe. */
  const groundDetail = new Set([
    'nuts', 'grassParts', 'fernParts', 'scrubParts', 'scrubLeaves', 'bloomParts', 'reedParts', 'vineParts',
    'wrackParts', 'wood', 'fallenParts', 'deadParts', 'coralParts', 'pathParts',
  ])

  for (const layer of layers) {
    if (layer.parts.length === 0) continue
    const material = foliage.material({
      color: layer.color,
      roughness: layer.roughness,
      vertexColors: true,
      side: layer.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      wind: layer.wind,
      translucency: layer.translucency,
      throughColor: layer.throughColor,
      shadowedBleed: layer.shadowedBleed,
      leafBump: layer.leafBump,
      map: layer.map ?? null,
      alphaTest: layer.alphaTest ?? 0,
      transmit: layer.transmit,
      underRoof: layer.underRoof,
      crownShade: layer.crownShade,
      openBelow: layer.openBelow,
      ...(layer.fill ?? skylight),
    })
    const name = layerNames.get(layer.parts) ?? 'layer'
    let layerVerts = 0
    for (const part of layer.parts) layerVerts += part.getAttribute('position').count
    const split = cells(layer.parts)
    for (const parts of split) {
      const geometry = mergeGeometries(parts, false) as THREE.BufferGeometry
      const mesh = foliage.mesh(geometry, material)
      mesh.name = name
      // The whole layer's size, for the phone's "too heavy to cast" test in main.ts
      mesh.userData.layerVerts = layerVerts
      if (layer.noCast) mesh.userData.noCast = true
      if (groundDetail.has(name)) mesh.layers.set(DETAIL_LAYER)
      // Wind moves a vertex up to a metre; the culling sphere has to cover it
      geometry.computeBoundingSphere()
      const sphere = geometry.boundingSphere as THREE.Sphere
      sphere.radius += 2
      group.add(mesh)
      if (layer.range) {
        // Undergrowth also drops out cell by cell with distance from the eye.
        // The forest roof does not: it trades places with its far stand-in for
        // the whole island at once, so no cell is ever half of each.
        const perCell = split.length > 1 && !layer.wholeIsland
        fadeOut.push({
          mesh,
          range: layer.range,
          at: perCell ? sphere.center.clone().add(group.position) : undefined,
          reach: sphere.radius,
        })
      }
      if (layer.farFrom) fadeIn.push({ mesh, range: layer.farFrom })
    }
  }

  // —— rain catchment ————————————————————————————————————————
  // Basalt holds water. A few hollows up off the sand stay full between
  // squalls, and finding one is the difference between a night ashore and a
  // week of them. Placed on flattish ground well above the wash, so a storm
  // sea can't salt them.
  const pools: THREE.Vector3[] = []
  {
    // Standing water with nothing to reflect renders as a hole in the ground,
    // so this leans on an emissive sky term rather than a mirror finish.
    const poolWater = skyFill(new THREE.MeshStandardMaterial({
      color: 0x3f757b,
      roughness: 0.28,
      metalness: 0.05,
      emissive: 0x27505a,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.92,
    }))
    const rimMaterial = foliage.material({
      color: 0x6e6656,
      roughness: 0.95,
      vertexColors: true,
      ...stoneFill,
    })

    // Still water is level water: on any real slope a disc of it saws straight
    // through the hillside. So every candidate is scored for flatness and only
    // the flattest few are used, rather than the first ones that happen to fit.
    const candidates: { lx: number; lz: number; h: number; slope: number }[] = []
    for (let i = 0; i < 900; i++) {
      const angle = i * 2.399 + 0.83
      const radius = 100 + ((i * 19) % 210)
      const lx = Math.cos(angle) * radius
      const lz = Math.sin(angle) * radius
      const h = surface(lx, lz)
      if (h < 7 || h > 26) continue
      const slope =
        Math.abs(surface(lx + 4, lz) - h) +
        Math.abs(surface(lx - 4, lz) - h) +
        Math.abs(surface(lx, lz + 4) - h) +
        Math.abs(surface(lx, lz - 4) - h)
      candidates.push({ lx, lz, h, slope })
    }
    candidates.sort((a, b) => a.slope - b.slope)

    for (const spot of candidates) {
      if (pools.length >= 3) break
      const { lx, lz, h } = spot
      // Keep them apart, so finding one isn't finding all of them
      if (pools.some((p) => Math.hypot(p.x - (opts.x + lx), p.z - (opts.z + lz)) < 90)) continue

      const size = 1.5 + (pools.length % 3) * 0.35
      // A lip of separate stones rather than a torus, which read as a tyre
      // left on the hill. Set low enough that the water sits proud of it, or
      // the basin's inner wall hides the pool from anyone standing over it.
      const ring: THREE.BufferGeometry[] = []
      const count = 11 + pools.length * 2
      for (let k = 0; k < count; k++) {
        const seed = 3100 + pools.length * 40 + k
        const a = (k / count) * Math.PI * 2 + (scatter(seed, 1.3) - 0.5) * 0.35
        const r = size + (scatter(seed, 2.4) - 0.3) * 0.25
        const stone = stoneGeometry(seed, 0.32 + scatter(seed, 3.5) * 0.22, 1)
        const baked = bakeFor(stone.geo, seed, SPECIES.rock)
        shadeStone(baked, seed)
        const sx = Math.cos(a) * r
        const sz = Math.sin(a) * r
        baked.translate(sx, surface(lx + sx, lz + sz) - h - stone.sink - 0.05, sz)
        ring.push(baked)
      }
      const rim = new THREE.Mesh(mergeGeometries(ring, false) as THREE.BufferGeometry, rimMaterial)
      rim.name = 'RainPoolRim'
      rim.position.set(lx, h, lz)
      group.add(rim)

      // Water stops inside the ring, so the stone lip frames it and hides
      // where a flat disc and a not-quite-flat hillside disagree
      const water = new THREE.Mesh(new THREE.CircleGeometry(size - 0.2, 20), poolWater)
      water.rotation.x = -Math.PI / 2
      water.position.set(lx, h + 0.02, lz)
      group.add(water)

      pools.push(new THREE.Vector3(opts.x + lx, h, opts.z + lz))
    }
  }

  // —— inland cairn ————————————————————————————————————————————
  // A small stack on flat green ground. Not a waypoint — just proof someone
  // walked inland and left rope. Salvage hangs a takeable find on the world
  // position; this mesh is the thing you notice first.
  let cairnSpot: { lx: number; lz: number; h: number } | null = null
  {
    const stoneMat = foliage.material({ color: 0x6a6358, roughness: 0.97, ...stoneFill })
    const candidates: { lx: number; lz: number; h: number; slope: number }[] = []
    for (let i = 0; i < 700; i++) {
      const angle = i * 2.618 + 1.1
      const radius = 70 + ((i * 23) % 180)
      const lx = Math.cos(angle) * radius
      const lz = Math.sin(angle) * radius
      const h = surface(lx, lz)
      if (h < 9 || h > 38) continue
      const slope =
        Math.abs(surface(lx + 3, lz) - h) +
        Math.abs(surface(lx - 3, lz) - h) +
        Math.abs(surface(lx, lz + 3) - h) +
        Math.abs(surface(lx, lz - 3) - h)
      if (slope > 2.8) continue
      // Prefer a quiet pocket away from the rain pools
      if (pools.some((p) => Math.hypot(p.x - (opts.x + lx), p.z - (opts.z + lz)) < 28)) continue
      candidates.push({ lx, lz, h, slope })
    }
    candidates.sort((a, b) => a.slope - b.slope || a.h - b.h)
    const spot = candidates[0]
    if (spot) {
      const { lx, lz, h } = spot
      const stack = new THREE.Group()
      stack.position.set(lx, h, lz)
      const sizes = [
        [0.55, 0.28, 0.48],
        [0.42, 0.22, 0.38],
        [0.28, 0.2, 0.26],
        [0.18, 0.16, 0.2],
      ]
      let y = 0
      for (let i = 0; i < sizes.length; i++) {
        const [sx, sy, sz] = sizes[i]
        const rock = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), stoneMat)
        rock.position.set((i % 2) * 0.04 - 0.02, y + sy * 0.5, (i % 3) * 0.03 - 0.03)
        rock.rotation.y = i * 0.55
        rock.rotation.z = (i % 2) * 0.08 - 0.04
        stack.add(rock)
        y += sy * 0.82
      }
      // A short upright stick — reads as a marker, not a build
      const stick = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.03, 0.9, 5),
        foliage.material({ color: 0x5a4634, roughness: 1, ...skylight }),
      )
      stick.position.set(0.12, y * 0.35 + 0.45, -0.08)
      stick.rotation.z = 0.12
      stack.add(stick)
      group.add(stack)
      cairnSpot = { lx, lz, h }
    }
  }

  // —— inland ledge ————————————————————————————————————————————
  // Dry shelf past the cairn: flat rock, a seep under an overhang, stones
  // cut the wind. No marker — you keep walking inland after the stack.
  if (cairnSpot) {
    const stoneMat = foliage.material({ color: 0x6a6358, roughness: 0.97, ...stoneFill })
    const darkStone = foliage.material({ color: 0x5a5448, roughness: 0.98, ...stoneFill })
    const dripWater = skyFill(new THREE.MeshStandardMaterial({
      color: 0x3f757b,
      roughness: 0.28,
      metalness: 0.05,
      emissive: 0x27505a,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.92,
    }))

    const { lx: clx, lz: clz, h: ch } = cairnSpot
    const cairnDist = Math.hypot(clx, clz)
    const dirX = cairnDist > 1 ? clx / cairnDist : 1
    const dirZ = cairnDist > 1 ? clz / cairnDist : 0
    const perpX = -dirZ
    const perpZ = dirX

    const candidates: { lx: number; lz: number; h: number; slope: number }[] = []
    for (let extra = 28; extra <= 160; extra += 2) {
      for (let spread = -5; spread <= 5; spread++) {
        const lx = clx + dirX * extra + perpX * spread * 6
        const lz = clz + dirZ * extra + perpZ * spread * 6
        const h = surface(lx, lz)
        if (h < Math.max(6, ch - 8) || h > ch + 18) continue
        const slope =
          Math.abs(surface(lx + 3, lz) - h) +
          Math.abs(surface(lx - 3, lz) - h) +
          Math.abs(surface(lx, lz + 3) - h) +
          Math.abs(surface(lx, lz - 3) - h)
        if (slope > 4.5) continue
        if (Math.hypot(lx - clx, lz - clz) < 25) continue
        candidates.push({ lx, lz, h, slope })
      }
    }
    candidates.sort((a, b) => a.slope - b.slope || b.h - a.h)
    let spot = candidates[0]
    // Fallback: any walkable cell farther inland than the cairn — the micro-site
    // should almost always exist once the cairn does.
    if (!spot) {
      for (let extra = 35; extra <= 140; extra += 4) {
        const lx = clx + dirX * extra
        const lz = clz + dirZ * extra
        const h = surface(lx, lz)
        if (h < 5 || h > 45) continue
        spot = { lx, lz, h, slope: 99 }
        break
      }
    }
    if (spot) {
      const { lx, lz, h } = spot
      const ledgeGroup = new THREE.Group()
      ledgeGroup.position.set(lx, h, lz)
      const faceYaw = Math.atan2(dirX, dirZ)

      const shelf = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.22, 2.4), stoneMat)
      shelf.position.set(0, 0.11, 0)
      shelf.rotation.y = faceYaw
      ledgeGroup.add(shelf)

      const face = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.6, 0.45), darkStone)
      face.position.set(-dirX * 0.9, 0.95, -dirZ * 0.9)
      face.rotation.y = faceYaw
      ledgeGroup.add(face)

      const lip = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.28, 1.1), darkStone)
      lip.position.set(-dirX * 0.55, 1.55, -dirZ * 0.55)
      lip.rotation.y = faceYaw
      lip.rotation.x = 0.18
      ledgeGroup.add(lip)

      const dripX = -dirX * 1.1
      const dripZ = -dirZ * 1.1
      const bead = new THREE.Mesh(new THREE.CircleGeometry(0.28, 12), dripWater)
      bead.rotation.x = -Math.PI / 2
      bead.position.set(dripX, 0.08, dripZ)
      ledgeGroup.add(bead)

      for (let i = 0; i < 4; i++) {
        const stone = new THREE.Mesh(
          new THREE.BoxGeometry(0.35, 0.55 + i * 0.08, 0.28),
          stoneMat,
        )
        const sideX = perpX * (1.1 + i * 0.15)
        const sideZ = perpZ * (1.1 + i * 0.15)
        stone.position.set(sideX, 0.35, sideZ)
        stone.rotation.y = faceYaw + (i - 1.5) * 0.12
        ledgeGroup.add(stone)
      }

      const alcove = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.9, 0.35), darkStone)
      alcove.position.set(-dirX * 1.35 + perpX * 0.5, 0.55, -dirZ * 1.35 + perpZ * 0.5)
      alcove.rotation.y = faceYaw + 0.4
      ledgeGroup.add(alcove)

      group.add(ledgeGroup)
    }
  }

  // —— collision ————————————————————————————————————————————
  function resolve(p: { x: number; y: number; z: number }) {
    const lx = p.x - opts.x
    const lz = p.z - opts.z
    if (Math.abs(lx) > SPAN || Math.abs(lz) > SPAN) return
    const h = surface(lx, lz)
    if (h < -40) return
    // Eye height above the sand. The swim controller still owns the body here,
    // so wading is approximate until there's a real walk mode to take over.
    if (p.y < h + 1.45) p.y = h + 1.45

    // Boulders / big stones — same ellipsoid push as the wreck reef. Skip when
    // you're clearly above the crown (ridge walks) or well below (diving past).
    for (const b of rockBlockers) {
      if (p.y > b.centre.y + b.axes.y + 1.1) continue
      if (p.y < b.centre.y - b.axes.y - 1.2) continue
      const dx = (p.x - b.centre.x) / b.axes.x
      const dy = (p.y - b.centre.y) / b.axes.y
      const dz = (p.z - b.centre.z) / b.axes.z
      const d = Math.hypot(dx, dy, dz)
      if (d >= 1 || d < 1e-4) continue
      const push = 1.002 / d
      p.x = b.centre.x + dx * push * b.axes.x
      p.y = b.centre.y + dy * push * b.axes.y
      p.z = b.centre.z + dz * push * b.axes.z
    }
  }

  const centre = new THREE.Vector3(opts.x, 0, opts.z)

  // —— wildlife ————————————————————————————————————————————————
  // The island has to feel occupied, not dressed. Crabs on the wash, lizards
  // on warm rock, butterflies in the green, gulls on the sand, and a few
  // silhouettes on the thermals. Cheap meshes, live in update, nothing marked.

  type Crab = {
    mesh: THREE.Group
    homeX: number
    homeZ: number
    x: number
    z: number
    heading: number
    spook: number
    phase: number
    goneUntil: number
  }
  type Lizard = {
    mesh: THREE.Group
    x: number
    z: number
    heading: number
    phase: number
    alert: number
  }
  type Flutter = {
    mesh: THREE.Group
    x: number
    y: number
    z: number
    phase: number
    speed: number
  }
  type Gull = {
    mesh: THREE.Group
    x: number
    z: number
    y: number
    heading: number
    phase: number
    flying: number
    flyHeight: number
  }

  /** Layers are not inherited, so every part of a small animal is marked. */
  const smallLife = (animal: THREE.Object3D) => animal.traverse((part) => part.layers.set(DETAIL_LAYER))

  const crabs: Crab[] = []
  const lizards: Lizard[] = []
  const flutters: Flutter[] = []
  const gulls: Gull[] = []
  const birds: THREE.Mesh[] = []

  // Shore crabs — wet sand, mostly on the landing cove
  {
    const want = low ? 12 : 24
    for (let i = 0; i < 900 && crabs.length < want; i++) {
      const coveBias = i % 4 !== 3
      const angle = i * 2.399
      const radius = 180 + ((i * 17) % 200)
      const lx = coveBias ? COVE_X + (scatter(i, 1.1) - 0.5) * 130 : Math.cos(angle) * radius
      const lz = coveBias ? COVE_Z + (scatter(i, 2.2) - 0.5) * 130 : Math.sin(angle) * radius
      const h = surface(lx, lz)
      if (h < 0.25 || h > 2.8) continue
      const mesh = crabMesh(i + 50)
      mesh.position.set(lx, h + 0.02, lz)
      smallLife(mesh)
      group.add(mesh)
      crabs.push({
        mesh,
        homeX: lx,
        homeZ: lz,
        x: lx,
        z: lz,
        heading: fbm(i, 3.3) * Math.PI * 2,
        spook: 0,
        phase: fbm(i, 4.4) * Math.PI * 2,
        goneUntil: 0,
      })
    }
  }

  // Lizards — sun on rock and scrub edges
  {
    const want = low ? 8 : 16
    for (let i = 0; i < 700 && lizards.length < want; i++) {
      const angle = i * 2.618
      const radius = 90 + ((i * 23) % 240)
      const approachBias = i % 2 === 0
      const lx = approachBias ? COVE_X + (scatter(i, 5.5) - 0.5) * 160 : Math.cos(angle) * radius
      const lz = approachBias ? COVE_Z + (scatter(i, 6.6) - 0.5) * 160 : Math.sin(angle) * radius
      const h = surface(lx, lz)
      if (h < 2.5 || h > 28) continue
      const slope = Math.abs(surface(lx + 3, lz) - h) + Math.abs(surface(lx, lz + 3) - h)
      if (slope < 0.8) continue
      const mesh = lizardMesh(i + 80)
      mesh.position.set(lx, h + 0.02, lz)
      mesh.rotation.y = fbm(i, 7.7) * Math.PI * 2
      smallLife(mesh)
      group.add(mesh)
      lizards.push({
        mesh,
        x: lx,
        z: lz,
        heading: mesh.rotation.y,
        phase: fbm(i, 8.8) * Math.PI * 2,
        alert: 0,
      })
    }
  }

  // Butterflies — green band, especially near the cove shoulder
  {
    const want = low ? 10 : 20
    for (let i = 0; i < want; i++) {
      const lx = COVE_X + (scatter(i, 9.1) - 0.5) * 180 + (i % 3) * 20
      const lz = COVE_Z + (scatter(i, 10.2) - 0.5) * 180
      const h = Math.max(surface(lx, lz), 2)
      const mesh = butterflyMesh(i + 120)
      mesh.position.set(lx, h + 1.2 + fbm(i, 1.4) * 1.5, lz)
      smallLife(mesh)
      group.add(mesh)
      flutters.push({
        mesh,
        x: lx,
        y: mesh.position.y,
        z: lz,
        phase: fbm(i, 2.5) * Math.PI * 2,
        speed: 0.35 + fbm(i, 3.6) * 0.4,
      })
    }
  }

  // Beach gulls — walk the wash, lift off when you get close
  {
    const want = low ? 5 : 9
    for (let i = 0; i < 500 && gulls.length < want; i++) {
      const coveBias = i % 3 !== 2
      const angle = i * 2.713
      const radius = 200 + ((i * 19) % 180)
      const lx = coveBias ? COVE_X + (scatter(i, 4.1) - 0.5) * 140 : Math.cos(angle) * radius
      const lz = coveBias ? COVE_Z + (scatter(i, 5.2) - 0.5) * 140 : Math.sin(angle) * radius
      const h = surface(lx, lz)
      if (h < 0.4 || h > 4.5) continue
      const mesh = gullMesh(i + 140)
      mesh.position.set(lx, h + 0.12, lz)
      smallLife(mesh)
      group.add(mesh)
      gulls.push({
        mesh,
        x: lx,
        z: lz,
        y: h + 0.12,
        heading: fbm(i, 6.3) * Math.PI * 2,
        phase: fbm(i, 7.4) * Math.PI * 2,
        flying: 0,
        flyHeight: 4 + fbm(i, 8.5) * 5,
      })
    }
  }

  // Thermal birds — silhouettes over the peak, readable from half a kilometre
  {
    const birdMat = new THREE.MeshBasicMaterial({ color: 0x1c2226, side: THREE.DoubleSide })
    const birdCount = low ? 5 : 9
    for (let i = 0; i < birdCount; i++) {
      // The gull's bent wing, scaled up — from below the crook at the wrist is
      // the whole read of a seabird riding a thermal
      const right = gullWing().scale(1.7, 1.7, 1.7)
      const left = gullWing(true).scale(1.7, 1.7, 1.7)
      const geo = mergeGeometries([left, right], false) as THREE.BufferGeometry
      const bird = new THREE.Mesh(geo, birdMat)
      bird.userData = {
        radius: 55 + i * 18 + fbm(i, 3.3) * 28,
        height: 85 + i * 12 + fbm(i, 4.4) * 28,
        speed: 0.12 + fbm(i, 5.5) * 0.1,
        phase: fbm(i, 6.6) * Math.PI * 2,
      }
      bird.frustumCulled = false
      group.add(bird)
      birds.push(bird)
    }
  }

  let wildlifeTime = 0
  /** Metres past which crabs, lizards and butterflies are too small to be worth drawing. */
  const SMALL_LIFE_RANGE = 110

  function update(camera: THREE.Camera, underwater: boolean, time = 0) {
    // Nothing is visible 700 m through water. Close in it's the shelf and the
    // abyss wall on the wreck approach — keep the terrain once you're diving it.
    const range = Math.hypot(camera.position.x - centre.x, camera.position.z - centre.z)
    group.visible = !underwater || range < 540

    // Drop the undergrowth once it's too far away to resolve. Measured from
    // the island's centre rather than the nearest ground, so the switch happens
    // out at sea where there's nothing to see it happen to.
    for (const layer of fadeOut) {
      let on = range < layer.range + 320
      // A cell of undergrowth is also judged on its own distance from the eye
      if (on && layer.at) on = camera.position.distanceTo(layer.at) - (layer.reach ?? 0) < layer.range + 40
      layer.mesh.visible = on
    }
    for (const layer of fadeIn) layer.mesh.visible = range >= layer.range + 320

    const dt = wildlifeTime > 0 ? Math.min(0.05, Math.max(0, time - wildlifeTime)) : 0.016
    wildlifeTime = time
    const camX = camera.position.x - opts.x
    const camZ = camera.position.z - opts.z

    // —— crabs ——————————————————————————————————————————————
    for (const c of crabs) {
      if (c.goneUntil < 0) {
        c.goneUntil = time + 75 + c.phase * 8
      }
      if (c.goneUntil > 0) {
        if (time < c.goneUntil) {
          c.mesh.visible = false
          continue
        }
        c.goneUntil = 0
        c.x = c.homeX
        c.z = c.homeZ
        c.spook = 0
        c.mesh.visible = true
      }

      const dist = Math.hypot(camX - c.x, camZ - c.z)
      // A crab is a couple of dozen small parts and nothing at all from a
      // hundred metres; out of sight it holds still and costs no draw calls
      c.mesh.visible = dist < SMALL_LIFE_RANGE
      if (!c.mesh.visible) continue
      // Freeze a beat when first noticed, then sidestep — gives a grab window
      if (dist < 3.8) c.spook = Math.min(1, c.spook + dt * 1.4)
      else c.spook = Math.max(0, c.spook - dt * 0.35)

      if (c.spook > 0.45) {
        // Sidestep away from the camera — crabs don't run straight
        const away = Math.atan2(c.z - camZ, c.x - camX) + 1.1
        c.heading = away
        const spd = 1.2 + c.spook * 1.8
        c.x += Math.cos(c.heading) * spd * dt
        c.z += Math.sin(c.heading) * spd * dt
      } else if (c.spook > 0.08) {
        // Locked — the tell before they bolt
        c.heading += Math.sin(time * 20 + c.phase) * 0.05
      } else {
        // Idle wander near home
        c.heading += Math.sin(time * 0.7 + c.phase) * 0.4 * dt
        const spd = 0.25 + Math.sin(time * 1.3 + c.phase) * 0.15
        c.x += Math.cos(c.heading) * spd * dt
        c.z += Math.sin(c.heading) * spd * dt
        // Leash
        const hx = c.x - c.homeX
        const hz = c.z - c.homeZ
        if (hx * hx + hz * hz > 36) {
          c.heading = Math.atan2(c.homeZ - c.z, c.homeX - c.x)
        }
      }

      const h = surface(c.x, c.z)
      // Keep them on the wet band — if they climb too high, turn home
      if (h < 0.1 || h > 4.5) {
        c.heading = Math.atan2(c.homeZ - c.z, c.homeX - c.x)
        c.x += Math.cos(c.heading) * 2 * dt
        c.z += Math.sin(c.heading) * 2 * dt
      }
      c.mesh.position.set(c.x, surface(c.x, c.z) + 0.02, c.z)
      c.mesh.rotation.y = c.heading
      // Tiny bob while moving + leg scuttle & claw threat
      c.mesh.position.y += Math.abs(Math.sin(time * 14 + c.phase)) * 0.015 * (0.3 + c.spook)
      const legCycle = time * (8 + c.spook * 16) + c.phase
      if (c.mesh.userData.legs) {
        const legs = c.mesh.userData.legs as THREE.Group[]
        for (let j = 0; j < legs.length; j++) {
          legs[j].rotation.y = Math.sin(legCycle + j * 0.78) * (0.08 + c.spook * 0.18)
        }
      }
      if (c.mesh.userData.claws) {
        const claws = c.mesh.userData.claws as THREE.Group[]
        const clawThreat = c.spook > 0.4 ? -0.45 : Math.sin(time * 1.5 + c.phase) * 0.08
        claws[0].rotation.x = THREE.MathUtils.damp(claws[0].rotation.x, clawThreat, 6, dt)
        claws[1].rotation.x = THREE.MathUtils.damp(claws[1].rotation.x, clawThreat, 6, dt)
      }
    }

    // —— lizards ————————————————————————————————————————————
    for (const l of lizards) {
      const dist = Math.hypot(camX - l.x, camZ - l.z)
      l.mesh.visible = dist < SMALL_LIFE_RANGE
      if (!l.mesh.visible) continue
      if (dist < 4.2) l.alert = Math.min(1, l.alert + dt * 3)
      else l.alert = Math.max(0, l.alert - dt * 0.5)

      if (l.alert > 0.5) {
        l.heading += (Math.atan2(l.z - camZ, l.x - camX) - l.heading) * 0.2
        l.x += Math.cos(l.heading) * 2.8 * dt
        l.z += Math.sin(l.heading) * 2.8 * dt
      } else {
        // Push-ups in the sun
        l.mesh.position.y = surface(l.x, l.z) + 0.02 + Math.sin(time * 3.5 + l.phase) * 0.012
      }
      const h = surface(l.x, l.z)
      if (h < 1.5 || h > 35) {
        l.heading += Math.PI * 0.5
        l.x += Math.cos(l.heading) * dt
        l.z += Math.sin(l.heading) * dt
      }
      l.mesh.position.x = l.x
      l.mesh.position.z = l.z
      if (l.alert > 0.5) l.mesh.position.y = surface(l.x, l.z) + 0.02
      l.mesh.rotation.y = l.heading
    }

    // —— butterflies ——————————————————————————————————————
    for (const f of flutters) {
      f.mesh.visible = Math.hypot(camX - f.x, camZ - f.z) < SMALL_LIFE_RANGE
      if (!f.mesh.visible) continue
      f.x += Math.cos(time * f.speed + f.phase) * 0.55 * dt
      f.z += Math.sin(time * f.speed * 0.85 + f.phase * 1.3) * 0.55 * dt
      f.y = Math.max(surface(f.x, f.z) + 0.8, f.y + Math.sin(time * 2.2 + f.phase) * 0.35 * dt)
      // Soft leash near the cove green
      const dx = f.x - COVE_X
      const dz = f.z - COVE_Z
      if (dx * dx + dz * dz > 220 * 220) {
        f.x -= dx * 0.01
        f.z -= dz * 0.01
      }
      f.mesh.position.set(f.x, f.y, f.z)
      f.mesh.rotation.y = time * f.speed + f.phase
      const flap = Math.sin(time * 18 + f.phase) * 0.55
      const left = f.mesh.userData.left as THREE.Mesh
      const right = f.mesh.userData.right as THREE.Mesh
      if (left && right) {
        left.rotation.y = 0.35 + flap
        right.rotation.y = -0.35 - flap
      }
    }

    // —— gulls ——————————————————————————————————————————————
    for (const g of gulls) {
      const dist = Math.hypot(camX - g.x, camZ - g.z)
      // Gulls are white on sand and read from further off than a crab does
      g.mesh.visible = dist < SMALL_LIFE_RANGE * 2.5
      if (!g.mesh.visible) continue
      if (dist < 7 && g.flying < 0.2) g.flying = 1
      if (g.flying > 0) {
        g.flying = Math.min(1, g.flying + dt * 0.15)
        g.y += (g.flyHeight - (g.y - surface(g.x, g.z))) * 1.5 * dt
        g.heading += 0.55 * dt
        g.x += Math.cos(g.heading) * 3.2 * dt
        g.z += Math.sin(g.heading) * 3.2 * dt
        // Settle again once far enough
        if (dist > 18 && g.flying > 0.8) {
          g.flying = Math.max(0, g.flying - dt * 0.4)
          const ground = surface(g.x, g.z)
          g.y += (ground + 0.12 - g.y) * 2 * dt
          if (Math.abs(g.y - (ground + 0.12)) < 0.15 && dist > 14) g.flying = 0
        }
        const left = g.mesh.userData.left as THREE.Mesh
        const right = g.mesh.userData.right as THREE.Mesh
        const flap = Math.sin(time * 12 + g.phase) * 0.45
        if (left && right) {
          left.rotation.z = 0.15 + flap
          right.rotation.z = -0.15 - flap
        }
      } else {
        // Peck
        g.mesh.rotation.x = Math.sin(time * 2.4 + g.phase) > 0.7 ? 0.35 : 0
        g.heading += Math.sin(time * 0.4 + g.phase) * 0.3 * dt
        g.x += Math.cos(g.heading) * 0.2 * dt
        g.z += Math.sin(g.heading) * 0.2 * dt
        g.y = surface(g.x, g.z) + 0.12
        const left = g.mesh.userData.left as THREE.Mesh
        const right = g.mesh.userData.right as THREE.Mesh
        if (left && right) {
          left.rotation.z = 0.08
          right.rotation.z = -0.08
        }
      }
      g.mesh.position.set(g.x, g.y, g.z)
      g.mesh.rotation.y = g.heading
    }

    for (const bird of birds) {
      const { radius, height, speed, phase } = bird.userData
      const a = time * speed + phase
      bird.position.set(Math.cos(a) * radius, height + Math.sin(time * 0.5 + phase) * 3, Math.sin(a) * radius)
      // Nose along the circle — the bird flies the way it's going
      bird.rotation.y = -a
      // Wing flap — a slow bob on the z-axis reads as a glide-flap mix at range
      bird.rotation.z = Math.sin(time * 6 + phase * 3) * 0.28
    }
  }

  /** Keep aerial perspective matched to the live horizon as day and storms move. */
  function setHaze(color: THREE.Color, scale = 1) {
    haze.copy(color)
    foliage.setHazeScale(scale)
  }

  function setWeather(
    time: number,
    wind: number,
    cloudShadow: number,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    tide = 0,
  ) {
    foliage.update(time, wind, WIND_HEADING, cloudShadow, tide)
    foliage.setSun(sunDir, sunColor)
  }

  return {
    group,
    terrain,
    centre,
    heightAt,
    sandHeightAt,
    resolve,
    shore,
    pools,
    crabs,
    seabed: seabedGrid,
    update,
    setHaze,
    setWeather,
    /** How many boulder / stone ellipsoids are live — tests / tuning. */
    get rockColliders() {
      return rockBlockers.length
    },
  }
}
