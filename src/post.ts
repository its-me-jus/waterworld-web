import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

/**
 * The frame's last mile: bloom, tone mapping, a filmic grade, and a vignette.
 *
 * The scene renders into a half-float buffer, which means three skips both the
 * tone map and the sRGB encode in the materials — `tonemapping_fragment` and
 * `colorspace_fragment` compile to no-ops whenever the target isn't the canvas.
 * So the buffer holds real HDR: a sun glint off a wave crest is genuinely 12,
 * not clipped to white, and bloom has something to bloom from. Everything
 * downstream of the scene happens exactly once, here.
 *
 * Two consequences worth knowing about. The island's aerial perspective splices
 * itself in after the fog chunk, which used to be downstream of the encode and
 * now isn't, so its horizon colour stays linear. And exposure has to be handed
 * in rather than read off the renderer, since nothing in the scene applies it
 * any more.
 *
 * Sun shafts come off their own quarter-res bright pass, set well below the
 * bloom's: the bloom wants only the sun and the glints, but shafts need the
 * glowing sky around the sun too, or there is nothing for a frond to cut
 * across. In the composite that buffer is smeared radially toward the sun's
 * screen position, and wherever foliage or a ridge breaks the sky the smear
 * comes out as streaks — light through gaps, which is all a god-ray is. No
 * occlusion pass, no extra scene render.
 *
 * Bloom is a threshold plus two blurred levels rather than a full pyramid: one
 * tight halo for sun glitter, one wide one for the sky and for firelight at
 * night. Both run at a fraction of the frame, so it stays on for phones too —
 * the glow is most of what makes the water read as bright.
 */

export type Grade = {
  /** Scene stops before the tone map. Mirrors the old renderer exposure. */
  exposure: number
  /** Overall bloom weight. 0 turns the glow off without a rebuild. */
  bloom: number
  /** Tone pushed into the shadows — cool at sea, warmer around a fire. */
  lift: THREE.Color
  /** Tone pushed into the highlights. */
  gain: THREE.Color
  /** S-curve strength around mid grey. */
  contrast: number
  saturation: number
  /** Corner darkening, 0–1. */
  vignette: number
}

export type PostChain = {
  /** Draw `scene` through the chain and onto the canvas. */
  render: (scene: THREE.Scene, camera: THREE.Camera) => void
  setSize: (width: number, height: number, pixelRatio: number) => void
  /**
   * Draw the scene at this fraction of the canvas's pixels (each way) and
   * scale it up in the last pass. The frame-rate governor drives it.
   */
  setScale: (scale: number) => void
  /**
   * Compile every material in the scene for this chain's buffer, without
   * blocking, and resolve when they are ready. Without it each shader is
   * compiled the first time its object comes into view, and the picture
   * freezes while it does: seconds, the first time a whale surfaces.
   */
  compile: (scene: THREE.Scene, camera: THREE.Camera) => Promise<unknown>
  grade: Grade
  /**
   * Where the sun is on screen (0–1 uv, may lie outside the frame) and how much
   * shaft to draw, 0–1. The scene owns both — it knows the camera and the sky.
   */
  sun: { uv: THREE.Vector2; strength: number }
  dispose: () => void
}

const fullscreenVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

/**
 * Soft-knee bright pass. A hard threshold pops as a highlight crosses it,
 * which reads as flickering on a moving water surface more than anything else
 * in the scene. The clamp is a guard against a single blown sample smearing a
 * square of white across the blur.
 */
const brightFragment = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uThreshold;
uniform float uKnee;
uniform float uExposure;
varying vec2 vUv;

void main() {
  vec3 c = min(texture2D(tDiffuse, vUv).rgb * uExposure, vec3(48.0));
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = clamp(luma - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 0.0001);
  float weight = max(soft, luma - uThreshold) / max(luma, 0.0001);
  gl_FragColor = vec4(c * weight, 1.0);
}
`

/** Nine-tap Gaussian along one axis, sampled on the half-texel for free lerps. */
const blurFragment = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uDirection;
varying vec2 vUv;

void main() {
  vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.2270270270;
  vec2 off1 = uDirection * 1.3846153846;
  vec2 off2 = uDirection * 3.2307692308;
  sum += texture2D(tDiffuse, vUv + off1).rgb * 0.3162162162;
  sum += texture2D(tDiffuse, vUv - off1).rgb * 0.3162162162;
  sum += texture2D(tDiffuse, vUv + off2).rgb * 0.0702702703;
  sum += texture2D(tDiffuse, vUv - off2).rgb * 0.0702702703;
  gl_FragColor = vec4(sum, 1.0);
}
`

const compositeFragment = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tBloomNear;
uniform sampler2D tBloomFar;
uniform sampler2D tRays;
uniform vec2 uSunUv;
uniform float uRays;
uniform float uBloom;
uniform float uExposure;
uniform vec3 uLift;
uniform vec3 uGain;
uniform float uContrast;
uniform float uSaturation;
uniform float uVignette;
uniform vec2 uResolution;

varying vec2 vUv;

// ACES filmic, the same fit three uses. Inlined because the chunk that would
// normally supply it is compiled out for render targets.
const mat3 ACES_IN = mat3(
  0.59719, 0.07600, 0.02840,
  0.35458, 0.90834, 0.13383,
  0.04823, 0.01566, 0.83777
);
const mat3 ACES_OUT = mat3(
   1.60475, -0.10208, -0.00327,
  -0.53108,  1.10813, -0.07276,
  -0.07367, -0.00605,  1.07602
);

vec3 acesFilmic(vec3 color) {
  color = ACES_IN * color;
  vec3 a = color * (color + 0.0245786) - 0.000090537;
  vec3 b = color * (0.983729 * color + 0.4329510) + 0.238081;
  color = ACES_OUT * (a / b);
  return clamp(color, 0.0, 1.0);
}

// Ordered dither, so the sky's long shallow gradient doesn't band once the
// grade has compressed it. Cheaper and steadier than a hash under motion.
float dither(vec2 p) {
  vec2 k = floor(mod(p, 4.0));
  float i = k.y * 4.0 + k.x;
  const float m[16] = float[16](
    0.0, 8.0, 2.0, 10.0,
    12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0,
    15.0, 7.0, 13.0, 5.0
  );
  float v = 0.0;
  for (int j = 0; j < 16; j++) {
    if (float(j) == i) v = m[j];
  }
  return (v / 16.0 - 0.5) / 255.0;
}

// Palm leaflets and rigging can disappear between pixels. Resolve only
// high-contrast edges in the existing composite, before adding bloom.
// Measure contrast in compressed light so the sun can't smear a long trail.
float edgeLight(vec3 c) {
  float y = dot(c, vec3(.25,.65,.10));
  return y / (.24 + y);
}
vec3 sceneSample() {
  vec3 centre = texture2D(tDiffuse, vUv).rgb;
  #ifdef RESOLVE_EDGES
    vec2 dx = 1.0 / vec2(textureSize(tDiffuse, 0));
    vec2 dy = vec2(dx.x, -dx.y);
    float a = edgeLight(texture2D(tDiffuse, vUv - dx * .63).rgb);
    float b = edgeLight(texture2D(tDiffuse, vUv + dy * .63).rgb);
    float c = edgeLight(texture2D(tDiffuse, vUv - dy * .63).rgb);
    float d = edgeLight(texture2D(tDiffuse, vUv + dx * .63).rgb);
    float m = edgeLight(centre);
    float low = min(m, min(min(a,b), min(c,d)));
    float high = max(m, max(max(a,b), max(c,d)));
    float strength = smoothstep(.065, .24, high - low);
    if (strength > 0.0) {
      vec2 along = vec2((a+b)-(c+d), (b+d)-(a+c));
      vec2 stepUV = dx * along / max(.075, max(abs(along.x),abs(along.y)));
      vec3 pair = .5 * (textureLod(tDiffuse, vUv - stepUV * .75, 0.).rgb
                      + textureLod(tDiffuse, vUv + stepUV * .75, 0.).rgb);
      // Protect one-pixel lines against the bright sky.
      pair = clamp(pair, centre * .29, centre * 2.15 + .04);
      centre = mix(centre, pair, .55 * strength);
    }
  #endif
  return centre;
}

void main() {
  vec3 col = min(sceneSample(), vec3(64.0)) * uExposure;

  #ifdef USE_BLOOM
    #ifdef USE_WIDE_BLOOM
      vec3 glow = texture2D(tBloomNear, vUv).rgb * 0.62 + texture2D(tBloomFar, vUv).rgb * 0.38;
    #else
      vec3 glow = texture2D(tBloomNear, vUv).rgb;
    #endif
    col += glow * uBloom;
  #endif

  #ifdef USE_RAYS
    if (uRays > 0.001) {
      vec2 toSun = uSunUv - vUv;
      float aspect = uResolution.x / max(uResolution.y, 1.0);
      float reach = length(toSun * vec2(aspect, 1.0));
      // Stop a little short of the sun so the streaks fan out of it rather
      // than all converging on one point
      vec2 stepv = toSun * (0.9 / float(RAY_STEPS));
      // Per-pixel jitter hides the banding that a handful of taps leaves
      float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      vec2 p = vUv + stepv * jitter;
      vec3 shaft = vec3(0.0);
      float decay = 1.0;
      for (int i = 0; i < RAY_STEPS; i++) {
        shaft += min(texture2D(tRays, p).rgb, vec3(10.0)) * decay;
        p += stepv;
        decay *= 0.94;
      }
      // Strongest in the sun's own neighbourhood, gone by the far side of the frame
      float falloff = 1.0 - smoothstep(0.05, 1.0, reach);
      col += shaft / float(RAY_STEPS) * uRays * falloff * vec3(1.0, 0.92, 0.78);
    }
  #endif

  col = acesFilmic(col);

  // Split-tone: lift the shadows toward one hue, the highlights toward another.
  // Pivoted on luma so mid-tone skin and sand don't drift.
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float shadow = 1.0 - smoothstep(0.0, 0.55, luma);
  float highlight = smoothstep(0.35, 1.0, luma);
  col += uLift * shadow * 0.16;
  col *= mix(vec3(1.0), uGain, highlight * 0.55);

  // Gentle S-curve about mid grey — filmic contrast without crushing either end
  col = mix(col, col * col * (3.0 - 2.0 * col), uContrast);

  luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, uSaturation);

  vec2 v = (vUv - 0.5) * vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
  float vig = 1.0 - uVignette * smoothstep(0.32, 0.98, length(v) * 1.1);
  col *= vig;

  col = clamp(col, 0.0, 1.0);
  gl_FragColor = vec4(col, 1.0);

  #include <colorspace_fragment>

  gl_FragColor.rgb += dither(gl_FragCoord.xy);
}
`

/** How hard a full-strength shaft pass adds to the frame, in scene-linear stops. */
const RAY_GAIN = 0.85

export function createPostChain(
  renderer: THREE.WebGLRenderer,
  opts: { lowPower?: boolean } = {},
): PostChain {
  const useBloom = true
  // Phones keep the tight halo and drop the wide one: the second octave is
  // four more passes for a spread you mostly notice on a big screen.
  const useWideBloom = !opts.lowPower

  const grade: Grade = {
    exposure: 1,
    bloom: 0.5,
    lift: new THREE.Color('#0d1c2a'),
    gain: new THREE.Color('#fff2dd'),
    contrast: 0.14,
    saturation: 1.1,
    vignette: 0.3,
  }

  const sun = { uv: new THREE.Vector2(0.5, 0.5), strength: 0 }

  const sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
  })
  sceneTarget.texture.colorSpace = THREE.NoColorSpace

  const divisors = new WeakMap<THREE.WebGLRenderTarget, number>()
  const bloomTarget = (divisor: number) => {
    const rt = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    })
    rt.texture.colorSpace = THREE.NoColorSpace
    divisors.set(rt, divisor)
    return rt
  }

  // Near halo at quarter res, far halo at sixteenth — two octaves is enough
  // spread for a sun on water without a full pyramid's worth of passes.
  const nearA = bloomTarget(4)
  const nearB = bloomTarget(4)
  // The shafts' source: the sky and sun, thresholded low, then softened. Taps
  // land a screen-width apart or more, so a source with sharp glints in it
  // comes out as a row of separate copies; blurred first, it comes out as light.
  const rayB = bloomTarget(4)
  const rayC = bloomTarget(4)
  const farA = bloomTarget(16)
  const farB = bloomTarget(16)

  const brightMat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      // Has to sit above the sky, not just above white. A daylit sky is 2–5 in
      // scene-linear and covers half the frame; with the threshold under that,
      // the bright pass returns "the sky, slightly dimmer", the blur turns it
      // into one flat sheet of glow, and every tree punches a soft grey hole in
      // it. What looked like a blur artefact around the palms was the sky's
      // own bloom missing behind them.
      uThreshold: { value: 5.5 },
      uKnee: { value: 2.2 },
      uExposure: { value: 1 },
    },
    vertexShader: fullscreenVertex,
    fragmentShader: brightFragment,
    depthTest: false,
    depthWrite: false,
  })

  const raysMat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      // Under the sky's own 2–5, so the glow round the sun counts, but over
      // lit foliage and sand so those never start a shaft of their own
      uThreshold: { value: 3.2 },
      uKnee: { value: 1.2 },
      uExposure: { value: 1 },
    },
    vertexShader: fullscreenVertex,
    fragmentShader: brightFragment,
    depthTest: false,
    depthWrite: false,
  })

  const blurMat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      uDirection: { value: new THREE.Vector2() },
    },
    vertexShader: fullscreenVertex,
    fragmentShader: blurFragment,
    depthTest: false,
    depthWrite: false,
  })

  const compositeMat = new THREE.ShaderMaterial({
    defines: {
      USE_BLOOM: '',
      ...(useWideBloom ? { USE_WIDE_BLOOM: '', RESOLVE_EDGES: '' } : {}),
      USE_RAYS: '',
      // Phones take half the taps; the streaks come out a touch coarser
      RAY_STEPS: opts.lowPower ? '8' : '16',
    },
    uniforms: {
      tDiffuse: { value: sceneTarget.texture },
      tBloomNear: { value: nearA.texture },
      tBloomFar: { value: farA.texture },
      tRays: { value: rayB.texture },
      uSunUv: { value: sun.uv },
      uRays: { value: 0 },
      uBloom: { value: grade.bloom },
      uExposure: { value: grade.exposure },
      uLift: { value: grade.lift },
      uGain: { value: grade.gain },
      uContrast: { value: grade.contrast },
      uSaturation: { value: grade.saturation },
      uVignette: { value: grade.vignette },
      uResolution: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: fullscreenVertex,
    fragmentShader: compositeFragment,
    depthTest: false,
    depthWrite: false,
  })

  const quad = new FullScreenQuad(compositeMat)

  let fullWidth = 1
  let fullHeight = 1
  let scale = 1
  let bufferWidth = 1
  let bufferHeight = 1

  function resize() {
    bufferWidth = Math.max(1, Math.floor(fullWidth * scale))
    bufferHeight = Math.max(1, Math.floor(fullHeight * scale))
    sceneTarget.setSize(bufferWidth, bufferHeight)
    // The last pass runs at the canvas's own size whatever the scene drew at
    compositeMat.uniforms.uResolution.value.set(fullWidth, fullHeight)
    for (const rt of [nearA, nearB, rayB, rayC, farA, farB]) {
      const d = divisors.get(rt) ?? 4
      rt.setSize(Math.max(1, Math.floor(bufferWidth / d)), Math.max(1, Math.floor(bufferHeight / d)))
    }
  }

  function setSize(width: number, height: number, pixelRatio: number) {
    fullWidth = Math.max(1, Math.floor(width * pixelRatio))
    fullHeight = Math.max(1, Math.floor(height * pixelRatio))
    resize()
  }

  function setScale(next: number) {
    const clamped = Math.min(1, Math.max(0.25, next))
    if (clamped === scale) return
    scale = clamped
    resize()
  }

  function blurInto(
    source: THREE.Texture,
    scratch: THREE.WebGLRenderTarget,
    dest: THREE.WebGLRenderTarget,
    radius: number,
  ) {
    blurMat.uniforms.tDiffuse.value = source
    blurMat.uniforms.uDirection.value.set(radius / dest.width, 0)
    quad.material = blurMat
    renderer.setRenderTarget(scratch)
    quad.render(renderer)

    blurMat.uniforms.tDiffuse.value = scratch.texture
    blurMat.uniforms.uDirection.value.set(0, radius / dest.height)
    renderer.setRenderTarget(dest)
    quad.render(renderer)
  }

  function render(scene: THREE.Scene, camera: THREE.Camera) {
    renderer.setRenderTarget(sceneTarget)
    renderer.render(scene, camera)

    if (useBloom && grade.bloom > 0.001) {
      brightMat.uniforms.tDiffuse.value = sceneTarget.texture
      brightMat.uniforms.uExposure.value = grade.exposure
      quad.material = brightMat
      renderer.setRenderTarget(nearB)
      quad.render(renderer)

      // The kernel's taps are placed for a one-texel step. Stretching it out to
      // reach further turns the Gaussian into a box, and every sun glint comes
      // back as a white square — spread has to come from the smaller buffer,
      // not from a wider stride.
      blurInto(nearB.texture, nearA, nearB, 1.0)
      blurInto(nearB.texture, nearA, nearB, 1.0)
      compositeMat.uniforms.tBloomNear.value = nearB.texture
      if (useWideBloom) {
        // nearB holds the tight halo; farA takes the wide one off it
        blurInto(nearB.texture, farB, farA, 1.0)
        blurInto(farA.texture, farB, farA, 1.0)
        compositeMat.uniforms.tBloomFar.value = farA.texture
      }
    }

    compositeMat.uniforms.uBloom.value = grade.bloom
    // Only pay for the source pass when there is a sun to smear toward
    if (sun.strength > 0.001) {
      raysMat.uniforms.tDiffuse.value = sceneTarget.texture
      raysMat.uniforms.uExposure.value = grade.exposure
      quad.material = raysMat
      renderer.setRenderTarget(rayB)
      quad.render(renderer)
      blurInto(rayB.texture, nearA, rayC, 1.0)
      // Phones stop after one pass and take the coarser result
      if (opts.lowPower) {
        compositeMat.uniforms.tRays.value = rayC.texture
      } else {
        blurInto(rayC.texture, nearA, rayB, 1.0)
        compositeMat.uniforms.tRays.value = rayB.texture
      }
    }
    compositeMat.uniforms.uRays.value = sun.strength * RAY_GAIN
    compositeMat.uniforms.uExposure.value = grade.exposure
    compositeMat.uniforms.uContrast.value = grade.contrast
    compositeMat.uniforms.uSaturation.value = grade.saturation
    compositeMat.uniforms.uVignette.value = grade.vignette

    quad.material = compositeMat
    renderer.setRenderTarget(null)
    quad.render(renderer)
  }

  function compile(scene: THREE.Scene, camera: THREE.Camera) {
    // A program is built for the buffer it draws into: it has to be this one
    renderer.setRenderTarget(sceneTarget)
    const ready = renderer.compileAsync(scene, camera)
    renderer.setRenderTarget(null)
    return ready
  }

  function dispose() {
    sceneTarget.dispose()
    for (const rt of [nearA, nearB, rayB, rayC, farA, farB]) rt.dispose()
    quad.dispose()
  }

  return { render, setSize, setScale, compile, grade, sun, dispose }
}
