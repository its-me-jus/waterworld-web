// Run with node scripts/bake-cumulus.mjs. Each tile is a little family of
// turrets rising through the same condensation level. Bake their optical
// thickness and three skylight paths so the runtime needs one texture read.
import { crc32, deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'

const W = 384, H = 192, D = 112, COLS = 4, ROWS = 2
const stride = W * COLS * 4 + 1
const atlas = Buffer.alloc(stride * H * ROWS)

let seed = 229
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const field = Float32Array.from({ length: 64 ** 3 }, () => random() - 0.5)
const blend = (a, b, x) => a + (b - a) * x
const smooth = x => x * x * (3 - x * 2)
const clamp = x => Math.max(0, Math.min(1, x))
function noise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z)
  const a = ix & 63, b = (ix + 1) & 63
  const c = (iy & 63) << 6, d = ((iy + 1) & 63) << 6
  const e = (iz & 63) << 12, f = ((iz + 1) & 63) << 12
  const u = smooth(x - ix), v = smooth(y - iy), w = smooth(z - iz)
  return blend(
    blend(blend(field[e+c+a], field[e+c+b], u), blend(field[e+d+a], field[e+d+b], u), v),
    blend(blend(field[f+c+a], field[f+c+b], u), blend(field[f+d+a], field[f+d+b], u), v), w)
}

function bake(tile) {
  const volumes = []
  const bankHeight = [1, .54, .86, .64, .74, 1, .44, .95][tile]
  function lobe(x, y, z, rx, ry, rz) {
    volumes.push({ x, y, z, rx, ry, rz })
  }
  // Normalised coordinates, the wind runs across a base two units wide.
  const crest = 0.7 + random() * 0.6
  for (let i = 0; i < 16; i++) {
    const x = 0.24 + i * 0.1 + random() * .04
    const y = .19 + .06 * random()
    const z = .24 + .12 * random()
    const r = .07 + .1 * random()
    lobe(x, y, z, r, r * bankHeight, r * .85)
    if (i % 2) continue
    const h = .18 + .53 * Math.exp(-7 * (x - crest) ** 2) * (.62 + .38 * random())
    const n = Math.ceil(h * 10)
    for (let j = 0; j < n; j++) {
      const radius = (.13 + random() * .08) * (1 - .38 * j / n)
      lobe(x + (.5 - random()) * .13 + j * .012, .2 + h * j / n * bankHeight,
        .26 + (.5 - random()) * .15, radius, radius * bankHeight, radius)
    }
  }
  const count = volumes.length
  // A fringe of satellite lobes softens the large forms.
  for (let i = 0; i < count; i++) {
    const {x, y, z, rx, ry, rz} = volumes[i]
    for (let j = 0; j < 5; j++) {
      const a = random() * 2 * Math.PI, b = random() * 2 * Math.PI
      const r = rx * (.17 + .36 * random())
      lobe(x + rx * Math.cos(a), y + ry * Math.sin(a) * Math.cos(b),
        z + rz * Math.sin(a) * Math.sin(b), r, r * bankHeight, r)
    }
  }

  const area = W * H
  const density = new Float32Array(area * D)
  for (const v of volumes) {
    const cx = H * v.x, cy = H * v.y, cz = H * v.z
    const rx = H * v.rx, ry = H * v.ry, rz = H * v.rz
    const x0 = Math.max(0, Math.floor(cx - rx * 1.5)), x1 = Math.min(W, cx + rx * 1.5)
    const y0 = Math.max(0, Math.floor(cy - ry * 1.5)), y1 = Math.min(H, cy + ry * 1.5)
    const z0 = Math.max(0, Math.floor(cz - rz * 1.5)), z1 = Math.min(D, cz + rz * 1.5)
    for (let z = z0; z < z1; z++) {
      for (let y = y0; y < y1; y++) {
        const yz = ((y-cy)/ry) ** 2 + ((z-cz)/rz) ** 2
        for (let x = x0; x < x1; x++) {
          const k = area * z + y * W + x
          const shape = 1 - Math.sqrt(((x-cx)/rx) ** 2 + yz)
          density[k] = Math.max(density[k], shape + .48)
        }
      }
    }
  }
  for (let z = 0; z < D; z++) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = area * z + y * W + x
        if (!density[i]) continue
        const u = x / 21 + tile * 12, v = y / 21, w = z / 21
        const billow = noise(u,v,w) + .58 * noise(2.2*v,2.2*w,2.2*u)
          + .32 * noise(4.6*w,4.6*u,4.6*v) + .24 * noise(9*u,9*v,9*w)
          + .16 * noise(19*w,19*v,19*u)
        const base = (y / H - .138) * 3.3 + billow * .35 + noise(u * 0.44, tile, w * .28) * .19
        const fringe = 1 - smooth(clamp((Math.min(x, W - x, H - y) - 6) / 32))
        density[i] = .135 * smooth(clamp(Math.min(density[i] - .42 + billow * .78 - fringe * 2, base) * 1.95))
      }
    }
  }

  // Integrate the front-to-back visibility on the view ray. The R and B
  // channels receive sunlight from high left/right, G from overhead.
  const sums = new Float32Array(area * 4)
  const paths = new Float32Array(area * 3)
  for (let z = 0; z < D; z++) {
    paths.fill(0)
    for (let y = H-2; y >= 0; y--) {
      for (let x = 1; x < W-1; x++) {
        const i = W * y + x, k = z * area + i
        paths[3*i+1] = density[k] + paths[3*(i+W)+1]
        paths[3*i] = density[k] + blend(paths[3*(i-1)], paths[3*(i-1+W)], .39)
      }
      for (let x = W-2; x >= 1; x--) {
        const i = W * y + x, k = z * area + i
        paths[3*i+2] = density[k] + blend(paths[3*(i+1)+2], paths[3*(i+1+W)+2], .39)
        if (!density[k]) continue
        const weight = (1 - sums[4*i+3]) * (1 - Math.exp(-density[k]))
        for (let c = 0; c < 3; c++) {
          sums[4*i+c] += Math.exp(-.47 * paths[3*i+c]) * weight
        }
        sums[4*i+3] += weight
      }
    }
  }
  const start = (tile % COLS) * W * 4 + Math.floor(tile / COLS) * stride * H + 1
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W * 4; x++) {
      atlas[start + (H-1-y) * stride + x] = Math.round((x % 4 === 3 ? 255 : 63) * clamp(sums[y * W * 4+x])) * (x % 4 === 3 ? 1 : 4)
    }
  }
}

for (let i = 0; i < COLS * ROWS; i++) bake(i)
function chunk(key, data) {
  const result = Buffer.alloc(data.length + 12)
  result.writeUInt32BE(data.length, 0)
  result.write(key, 4)
  data.copy(result, 8)
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4)
  return result
}
const header = Buffer.from([0,0,0,0,0,0,0,0,8,6,0,0,0])
header.writeUInt32BE(W * COLS, 0)
header.writeUInt32BE(H * ROWS, 4)
writeFileSync(new URL('../src/assets/cumulus.png', import.meta.url), Buffer.concat([
  Buffer.from([137,80,78,71,13,10,26,10]),
  chunk('IHDR', header), chunk('IDAT', deflateSync(atlas, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
]))
