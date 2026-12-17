import * as THREE from 'three'

/** Two independent, seamless turbulence fields. The front, its torn edge and
 * the rain all sample the same pair at different scales and wind speeds. */
function weatherMap(low: boolean) {
  const size = low ? 128 : 256
  let seed = 692
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const height = new Float32Array(size * size * 2)
  const weights = new Float32Array(size)
  for (let n = 4, amp = .59; n < size; n *= 2, amp *= .56) {
    const field = new Float32Array(2 * n * n)
    for (let i = 0; i < field.length; i++) field[i] = random() - .5
    for (let i = 0; i < size; i++) {
      const f = i * n / size % 1
      weights[i] = f * f * (3 - 2 * f)
    }
    for (let y = 0; y < size; y++) {
      const row = Math.floor(y * n / size)
      const b = weights[y]
      const i = row * n, j = ((row + 1) % n) * n
      for (let x = 0; x < size; x++) {
        const col = Math.floor(x * n / size), next = (col + 1) % n
        const a = weights[x]
        for (let k = 0; k < 2; k++) {
          const h0 = field[(i + col) * 2 + k] * (1 - a) + field[(i + next) * 2 + k] * a
          const h1 = field[(j + col) * 2 + k] * (1 - a) + field[(j + next) * 2 + k] * a
          height[(y * size + x) * 2 + k] += amp * (h0 * (1 - b) + h1 * b)
        }
      }
    }
  }
  const data = new Uint8Array(height.length)
  for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(255, 128 + 255 * height[i]))
  const tex = new THREE.DataTexture(data, size, size, THREE.RGFormat)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = tex.needsUpdate = true
  return tex
}

const fragment = /* glsl */ `
varying vec2 vBand;
varying vec3 vDir;
uniform sampler2D uWeather;
uniform vec3 uSun;
uniform float uDay, uTime, uStorm;

void main() {
  // Whole repeats around the cylinder keep the north meridian invisible.
  float x = vBand.x;
  float y = vBand.y;
  float wind = uTime * .0011;
  vec2 swell = texture2D(uWeather, vec2(2. * (x - wind), y * .52 + .34)).rg - .5;
  vec2 roll = texture2D(uWeather, vec2(5. * x - 6. * wind, 1.36 * y + wind * 4.) + .24 * swell).rg - .5;
  vec2 curl = texture2D(uWeather, vec2(16. * x - 26. * wind, 3.8 * y - 7. * wind) + .32 * roll).rg - .5;
  vec2 fine = texture2D(uWeather, vec2(39. * x - 65. * wind, 11. * y) + .19 * curl).rg - .5;

  // A dense, heavy underside rolls out ahead of a lighter, ragged lip.
  float billow = swell.x * .22 + roll.y * .13 + curl.x * .065 + fine.x * .022;
  float h = y - mix(.27, .154, uStorm) + billow;
  float base = smoothstep(-.052, .035, h);
  float ridge = h + .18 * roll.x + .066 * curl.y + .031 * fine.y;
  float lip = smoothstep(-.04, .094, ridge) * (1. - smoothstep(.092, .245, ridge));
  float relief = smoothstep(-.16, .39, .66 * swell.y + roll.x + .53 * curl.y + .2 * fine.y);
  float towers = smoothstep(.14, .40, h) * (.16 + .84 * relief);
  float light = .09 + .67 * lip * (.30 + .70 * relief) + towers * .66 + .18 * relief;
  float toward = max(dot(normalize(vDir), uSun), 0.);
  float rim = toward * toward * toward;
  vec3 shadow = vec3(.006, .013, .032);
  vec3 silver = vec3(.23, .31, .43) * (.79 + .64 * rim);
  float sunset = (1. - smoothstep(.02, .38, uSun.y)) * (1. - uStorm);
  silver += vec3(.65, .22, .05) * sunset * (.38 + rim);
  vec3 cloud = mix(shadow, silver, light * light);

  // Falling water shears downwind. Concentrate the rain in a few curtains,
  // each containing much finer streaks with the same slant.
  float slant = x + .035 * y + .027 * y * y - wind;
  vec2 veil = texture2D(uWeather, vec2(4. * slant, .21 * y + wind)).rg;
  float rain = smoothstep(.34, .66, veil.x + .36 * swell.x);
  float streaks = texture2D(uWeather, vec2(51. * slant, .63 * y + 29. * wind)).r;
  float bands = rain * (.37 + .36 * veil.y + .48 * streaks);
  float ground = 1. - smoothstep(.0, .15, y);
  vec3 mist = mix(vec3(.13,.20,.29), vec3(.023,.048,.087), bands) + .047 * ground;
  vec3 shade = mix(mist, cloud, base);
  shade *= mix(vec3(.085,.107,.157), vec3(1.), uDay);
  float opacity = mix(.12 + .78 * bands, .98, base);
  opacity *= 1. - smoothstep(.38, .81, y + .45 * billow);
  opacity *= smoothstep(0., .032, y) * uStorm;
  gl_FragColor = vec4(shade, opacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export function createSquall(scene: THREE.Scene, low: boolean) {
  const uniforms = {
    uWeather: { value: weatherMap(low) }, uTime: { value: 0 }, uDay: { value: 1 },
    uSun: { value: new THREE.Vector3() }, uStorm: { value: 0 },
  }
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.BackSide, fog: false,
    vertexShader: `
      varying vec2 vBand;
      varying vec3 vDir;
      void main() {
        vDir = position;
        vBand = uv * vec2(1., .93);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: fragment,
  })
  // Open cylinder behind both the island and the nearest cloud banks.
  const radius = 2750, height = radius * .93
  const geometry = new THREE.CylinderGeometry(radius, radius, height, 96, 1, true)
  geometry.translate(0, height / 2, 0)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Rolling squall front'
  // Keep the cloud bank on the sky layer so its underside reflects in the water.
  mesh.renderOrder = -6
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.userData.noCast = true
  scene.add(mesh)

  function update(camera: THREE.Camera, time: number, storm: number, daylight: number, sun: THREE.Vector3, visible: boolean) {
    const strength = THREE.MathUtils.smoothstep(storm, .3, .83)
    mesh.visible = visible && strength > .001
    if (!mesh.visible) return
    mesh.position.copy(camera.position)
    uniforms.uTime.value = time
    uniforms.uStorm.value = strength
    uniforms.uDay.value = daylight
    uniforms.uSun.value.copy(sun)
  }
  return { mesh, update }
}
