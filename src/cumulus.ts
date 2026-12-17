import * as THREE from 'three'
import atlasUrl from './assets/cumulus.png'

// The dome and the lower layer share the same optical data. The eight tiles
// in this atlas are generated offline by scripts/bake-cumulus.mjs.
let atlas: THREE.Texture | undefined
export function cumulusAtlas() {
  if (!atlas) {
    atlas = new THREE.TextureLoader().load(atlasUrl)
    atlas.colorSpace = THREE.NoColorSpace
    atlas.name = 'Cumulus light transport'
  }
  return atlas
}

export const cumulusLighting = /* glsl */ `
uniform sampler2D uCumulus;

vec2 cloudUV(vec2 uv, float tile) {
  return (vec2(mod(tile, 4.0), 1.0 - floor(tile * 0.25)) + uv) * vec2(0.25, 0.5);
}

// Blend the baked, opacity-weighted light paths into the sun's actual bearing.
// 'right' is the horizontal tangent to the cloud as seen from the eye.
vec3 shadeCumulus(vec4 volume, float height, float right, float viewSun,
                  vec3 sun, vec3 shadow, vec3 tint) {
  vec3 through = volume.rgb / max(0.015, volume.a);
  float overhead = smoothstep(0.12, 0.84, sun.y);
  float side = mix(through.r, through.b, smoothstep(-0.32, 0.32, right));
  float beam = mix(side, through.g, 0.32 + 0.58 * overhead);
  float forward = smoothstep(0.48, 1.0, viewSun);
  float scatter = 1.0 - 0.38 * forward;
  float lift = smoothstep(0.11, 0.68, height);
  float elevated = max(0.0, min(1.0, sun.y * 3.5 + 0.12));
  float silver = forward * (0.15 + 0.55 * elevated) * (1.0 - volume.a) * lift;
  float light = (0.11 + 0.32 * lift + beam * (0.24 + 0.93 * lift)) * scatter;
  light *= 0.62 + 0.38 * volume.a;
  return shadow * (0.80 + 0.30 * lift) + tint * (light + silver);
}
`
