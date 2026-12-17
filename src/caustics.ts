import * as THREE from 'three'

/** Sunward unit vector below the interface, by Snell's law. */
export function waterLight(sun: THREE.Vector3, out: THREE.Vector3) {
  const x = sun.x / 1.333, z = sun.z / 1.333
  return out.set(x, Math.sqrt(Math.max(0, 1 - x * x - z * z)), z)
}

/**
 * Caustics — the net of bright, shifting lines sunlight throws on a sandy
 * seabed. They are what tells your eye the water above you is moving and the
 * sun is out, and they do more for a shallow dive than any amount of fog.
 *
 * Rather than a projected light (a second shadow pass) the pattern is injected
 * into the lit materials of the seabed, the wreck and the island shelf with a
 * small `onBeforeCompile` patch. Everything shares one uniform block, so the
 * whole effect is driven by a single `update` per frame.
 */

// Focus light through six crossing periodic waves. Each point on the water
// deflects a ray along the local slope. Where rays land together we get
// bright filaments. Do this once and keep a single, mipmapped R8 texture.
function causticTile() {
  const size = 256
  const samples = size * 2
  const waveMask = samples - 1, tileMask = size - 1
  const energy = new Float32Array(size * size)
  const sine = Float32Array.from({ length: samples }, (_, i) => Math.sin(i * 2 * Math.PI / samples))
  for (let y = 0; y < samples; y++) {
    for (let x = 0; x < samples; x++) {
      const a = sine[(4*x + 2*y) & waveMask] * 7.4
      const b = sine[(x - 5*y + 33) & waveMask] * 6
      const c = sine[(7*x - 3*y + 166) & waveMask] * 3.5
      const d = sine[(4*x + 9*y - 123) & waveMask] * 2.25
      const e = sine[(6*x - 10*y + 129) & waveMask] * 1.5
      const f = sine[(11*x + 3*y + 192) & waveMask] * 1.22
      const u = x * .5 + a + .2*b + c + .44*d + .6*e + f
      const v = y * .5 + .5*a - b - .43*c + d - e + .27*f
      // Distribute each ray among the four closest texels, including seams.
      const i = Math.floor(u), j = Math.floor(v)
      const dx = u - i, dy = v - j
      const x0 = i & tileMask, x1 = (i + 1) & tileMask
      const y0 = (j & tileMask) * size, y1 = ((j + 1) & tileMask) * size
      energy[y0 + x0] += (1 - dx) * (1 - dy)
      energy[y0 + x1] += dx * (1 - dy)
      energy[y1 + x0] += (1 - dx) * dy
      energy[y1 + x1] += dx * dy
    }
  }
  const pixels = Uint8Array.from(energy, v => Math.min(255, Math.round(v * 9.5)))
  const tile = new THREE.DataTexture(pixels, size, size, THREE.RedFormat)
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping
  tile.magFilter = THREE.LinearFilter
  tile.minFilter = THREE.LinearMipmapLinearFilter
  tile.generateMipmaps = tile.needsUpdate = true
  return tile
}

const uniforms = {
  uCaustTile: { value: causticTile() },
  uCaustTime: { value: 0 },
  uCaustStrength: { value: 0 },
  uCaustSurface: { value: 0 },
  uCaustAir: { value: 0 },
  uCaustSun: { value: new THREE.Vector3(0, 1, 0) },
}

const VERT_DECL = /* glsl */ `
varying vec3 vCausticWorld;
#ifdef USE_CAUSTIC_EXPOSURE
attribute float causticExposure;
varying float vCausticExposure;
#endif
`

const VERT_BODY = /* glsl */ `
#include <project_vertex>
vec4 causticPosition = vec4(transformed, 1.0);
#ifdef USE_BATCHING
causticPosition = batchingMatrix * causticPosition;
#endif
#ifdef USE_INSTANCING
causticPosition = instanceMatrix * causticPosition;
#endif
vCausticWorld = (modelMatrix * causticPosition).xyz;
#ifdef USE_CAUSTIC_EXPOSURE
vCausticExposure = causticExposure;
#endif
`

const FRAG_DECL = /* glsl */ `
uniform float uCaustTime;
uniform sampler2D uCaustTile;
uniform float uCaustStrength;
uniform float uCaustSurface;
uniform float uCaustAir;
uniform vec3 uCaustSun;
varying vec3 vCausticWorld;
#ifdef USE_CAUSTIC_EXPOSURE
varying float vCausticExposure;
#endif

// Two crossing trains, bent by a slower swell. Their highlights converge
// and break up as the crests travel in different directions.
float causticPattern(vec2 surface, float t) {
  vec2 uv = surface * .16;
  vec2 swell = .023 * sin(uv.yx * vec2(11., 15.) + t * vec2(.71, -.89));
  vec2 crossSea = mat2(.74, .67, -.67, .74) * uv;
  float a = texture2D(uCaustTile, uv + swell + vec2(.013, .008) * t).r;
  float b = texture2D(uCaustTile, 1.23 * crossSea - swell.yx + vec2(-.011, .014) * t).r;
  return .56 * a + .24 * b;
}
`

const FRAG_BODY = /* glsl */ `
{
  float depthBelow = uCaustSurface - vCausticWorld.y;
  if (uCaustStrength > 0.001 && depthBelow > 0.0) {
    vec3 worldNormal = inverseTransformDirection(normal, viewMatrix);
    // Trace the same refracted direction as the shafts back to the surface.
    float facing = clamp(dot(worldNormal, uCaustSun) * .82 + .18, 0., 1.);
    vec2 surface = vCausticWorld.xz + (uCaustSun.xz / uCaustSun.y) * depthBelow;
    float c = causticPattern(surface, uCaustTime);
    // Fades in just under the surface and thins out with depth
    float fade = exp(-depthBelow * 0.085) * smoothstep(0.0, 0.9, depthBelow);
    fade *= 1. - smoothstep(18., 45., length(vCausticWorld - cameraPosition));
    #ifdef USE_CAUSTIC_EXPOSURE
    fade *= vCausticExposure;
    #endif
    // Seen from the beach, only ankle-to-waist water shows any of this: the
    // surface has already tinted and hidden anything deeper, and a net of
    // light on the reef twenty metres down would read as a glitch
    fade *= mix(1.0, 1.0 - smoothstep(1.2, 4.2, depthBelow), uCaustAir);
    outgoingLight += diffuseColor.rgb * c * facing * fade * uCaustStrength;
  }
}
#include <opaque_fragment>
`

export function createCaustics(sunDir: THREE.Vector3) {
  waterLight(sunDir, uniforms.uCaustSun.value)

  /** Patch every lit material under `root` (once each). */
  function apply(root: THREE.Object3D) {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (!mesh.isMesh) return
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial
        if (!std.isMeshStandardMaterial || std.userData.caustics) continue
        if (mesh.geometry.hasAttribute('causticExposure')) {
          std.defines = { ...std.defines, USE_CAUSTIC_EXPOSURE: 1 }
        }
        std.userData.caustics = true
        const previous = std.onBeforeCompile
        const key = std.customProgramCacheKey()
        std.onBeforeCompile = (shader, renderer) => {
          previous?.call(std, shader, renderer)
          Object.assign(shader.uniforms, uniforms)
          shader.vertexShader = VERT_DECL + shader.vertexShader.replace('#include <project_vertex>', VERT_BODY)
          shader.fragmentShader =
            FRAG_DECL + shader.fragmentShader.replace('#include <opaque_fragment>', FRAG_BODY)
        }
        std.customProgramCacheKey = () => `${key}|caustics`
        std.needsUpdate = true
      }
    })
  }

  /** `strength` is 0 at night; the sun does the rest. */
  function update(
    time: number,
    strength: number,
    surfaceY: number,
    sunDir: THREE.Vector3,
    /** Viewed from above the water — limits the pattern to the shallows. */
    air = false,
  ) {
    uniforms.uCaustTime.value = time
    uniforms.uCaustStrength.value = strength * THREE.MathUtils.smoothstep(sunDir.y, 0, 0.22)
    uniforms.uCaustSurface.value = surfaceY
    waterLight(sunDir, uniforms.uCaustSun.value)
    uniforms.uCaustAir.value = air ? 1 : 0
  }

  return { apply, update }
}
