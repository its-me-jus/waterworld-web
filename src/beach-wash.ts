import * as THREE from 'three'
import { oceanState, sampleOcean } from './waves.ts'

// Track the last wave to reach the sand around the walker. Sample in world
// space so turning or walking doesn't drag a wet patch along with the camera.
const N = 13, STEP = 3, HALF = (N - 1) / 2
const INTERVAL = 0.1
const encode = (metres: number) => Math.round(255 * THREE.MathUtils.clamp(metres / 6 + 0.5, 0, 1))

export function createBeachWash() {
  const data = new Uint8Array(2 * N * N).fill(128)
  const texture = new THREE.DataTexture(data, N, N, THREE.RGFormat)
  texture.magFilter = texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  const frame = new THREE.Vector4(0, 0, 1 / (N * STEP), 0)
  let prev = new Float32Array(N * N), next = new Float32Array(N * N)
  let last = -Infinity, lastTide = 0

  function update(eye: THREE.Vector3, time: number) {
    const x0 = Math.round(eye.x / STEP) * STEP
    const z0 = Math.round(eye.z / STEP) * STEP
    const dx = (x0 - frame.x) / STEP, dz = (z0 - frame.y) / STEP
    const dt = time - last
    const reset = dt < 0 || dt > 1 || Math.abs(lastTide - oceanState.tide) > 0.15 ||
      Math.abs(dx) >= N || Math.abs(dz) >= N
    frame.w = THREE.MathUtils.clamp(dt / INTERVAL, 0, 1)
    if (!reset && dt < INTERVAL) return

    // A thin film drains back over a few seconds. Store two samples so the
    // edge interpolates at display rate even on the lower graphics setting.
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const k = j * N + i
        const x = x0 + (i - HALF) * STEP, z = z0 + (j - HALF) * STEP
        const water = sampleOcean(x, z, time).y
        const overlap = !reset && i + dx >= 0 && i + dx < N && j + dz >= 0 && j + dz < N
        const old = overlap ? prev[(j + dz) * N + i + dx] : water
        next[k] = Math.max(water, old - 0.105 * dt)
        data[2 * k] = encode(old)
        data[2 * k + 1] = encode(next[k])
      }
    }
    const swap = prev
    prev = next
    next = swap
    last = time
    lastTide = oceanState.tide
    frame.set(x0, z0, 1 / (N * STEP), 0)
    texture.needsUpdate = true
  }
  return { texture, frame, update }
}
