import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { createBeachWash } from '../src/beach-wash.ts'
import { oceanState, sampleOcean, setShelter } from '../src/waves.ts'

const { frame, texture, update } = createBeachWash()
const { data, width } = texture.image
const mid = (width - 1) / 2
const step = Math.round(1 / (frame.z * width))
const eye = new Vector3(768, 1.6, -525)
const sample = (column, row, channel) => data[((row + mid) * width + column + mid) * 2 + channel]
const near = (actual, expected) => assert(Math.abs(actual - expected) <= 0.012, actual + ' vs ' + expected)
const current = () => (sample(0, 0, 1) / 255 - 0.5) * 6
setShelter(980, -680, 430, 800)
update(eye, 0)
near(current(), sampleOcean(eye.x, eye.z, 0).y)
const old = sample(1, -1, 1)
eye.x += step
eye.z -= step
update(eye, 0.12)
assert.equal(sample(0, 0, 0), old, 'Wet sand moved with the camera')
let retained = false
for (let i = 2; i <= 100; i++) {
  const t = i * 0.12
  const previous = current()
  update(eye, t)
  const level = sampleOcean(eye.x, eye.z, t).y
  assert(current() + 0.012 >= level, 'A rising wave must wet the beach')
  assert(current() + 0.038 >= previous, 'The film should drain gradually')
  if (current() > level + 0.10) retained = true
}
assert(retained, 'Receding water should leave a film')
oceanState.tide = -0.72
update(eye, 12.01)
near(current(), sampleOcean(eye.x, eye.z, 12.01).y)
eye.x += 380
update(eye, 12.03)
// The patch snaps to the nearest world-space grid point, even after teleport.
assert(Math.abs(frame.x - eye.x) <= step / 2 && Math.abs(frame.y - eye.z) <= step / 2)
near(current(), sampleOcean(frame.x, frame.y, 12.03).y)
console.log('Wave reach, drainage, moving camera, tide reset and teleport passed.')
