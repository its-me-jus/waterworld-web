import * as THREE from 'three'

/**
 * Three painted flanks in a single little atlas. UVs are an orthographic
 * projection in millimetres, with the same marking on both sides of the fish.
 * The body, fins, eyes and lateral line all take the scene's light and fog.
 */
function flankAtlas() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 3 * 320
  const g = canvas.getContext('2d')!
  function ellipse(x: number, y: number, w: number, h: number, fill: string) {
    g.fillStyle = fill
    g.beginPath()
    g.ellipse(x, y, w, h, 0, 0, 2 * Math.PI)
    g.fill()
  }
  function stroke(path: string, width: number, color: string) {
    g.strokeStyle = color
    g.lineWidth = width
    g.stroke(new Path2D(path))
  }
  for (let row = 0; row < 3; row++) {
    g.setTransform(0.8, 0, 0, -0.8, 296, row * 320 + 160)
    const palette = [
      ['#f39312', '#ffdc35', '#fff0ae'],
      ['#103ca9', '#197eee', '#6ddbd6'],
      ['#cd2350', '#ff6126', '#ffb268'],
    ][row]
    const skin = g.createLinearGradient(0, 99, 0, -92)
    skin.addColorStop(0, palette[0])
    skin.addColorStop(0.55, palette[1])
    skin.addColorStop(1, palette[2])
    g.fillStyle = skin
    g.fillRect(-370, -200, 640, 400)
    if (row === 0) {
      // A bannerfish's long pennant, broad ink bands and black eye mask.
      stroke('M-31 -137 Q-105 -33 20 153', 148, '#fff7db')
      stroke('M-88 -97 Q-145 6 -47 115', 48, '#102640')
      stroke('M42 -120 Q-37 -11 61 123', 53, '#142132')
      stroke('M119 -74 L165 87', 34, '#102235')
      stroke('M162 -56 L198 55', 18, '#fff6dd')
    } else if (row === 1) {
      // Cobalt surgeonfish with an ink saddle and contrasting yellow scutes.
      stroke('M-225 0 Q-83 114 153 33', 34, '#081f45')
      stroke('M-227 1 Q-61 -57 8 40', 33, '#102046')
      stroke('M-206 1 Q-73 30 -10 21', 31, '#102046')
      ellipse(-57, 9, 33, 14, '#2ca0ff')
      stroke('M-345 134 L-345 -134', 254, '#ffca23')
      ellipse(-204, 0, 22, 5, '#fff6bc')
      stroke('M-325 112 L-226 17 M-325 -108 L-226 -17', 12, '#142e53')
    } else {
      // Anthias. A lilac tear stripe trails the eye into a rose cheek.
      stroke('M-340 -126 L-340 126', 245, '#e62951')
      stroke('M59 -38 L145 19', 14, '#b42140')
      stroke('M59 -32 L145 19', 7, '#ffb6fc')
      stroke('M-133 78 L122 89 M-120 -75 L71 -88', 25, '#ff3985')
    }
    // Fine scale glints across the middle, and rays in the fins.
    for (let i = -12; i <= 9; i++) {
      for (let j = -4; j < 5; j++) {
        ellipse(i * 11 + (j % 2) * 5, j * 10, 3.8, 1.6, '#fffada27')
      }
    }
    for (let j = -8; j <= 8; j++) {
      stroke(`M-218 0 L-346 ${j * 16}`, 2.7, '#fffbc861')
      stroke(`M${j * 11} 60 l-25 68`, 2, '#fff8c64d')
    }
    stroke('M123 44 Q80 -6 122 -49', 5, '#00192a65')
    stroke('M127 45 Q84 -6 126 -49', 2, '#fffad373')
    stroke('M171 -10 Q191 -19 224 -11', 3, '#4c172c')
    ellipse(146, 17, 18, 18, '#06132e')
    ellipse(146, 17, 14, 14, '#ffdc81')
    ellipse(146, 17, 11, 12, '#010916')
    ellipse(149, 23, 4.7, 4.7, '#fffdeb')
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.flipY = false
  return texture
}

/** Tapered cross sections run from the narrow peduncle toward the snout. */
function fishGeometry(low: boolean) {
  const p: number[] = [], uv: number[] = [], traits: number[] = [], faces: number[] = []
  function vertex(x: number, y: number, z: number, banner = 0, paddle = 0, fork = 0) {
    p.push(x / 1000, y / 1000, z / 1000)
    uv.push((x + 370) / 640, (200 - y) / 400)
    traits.push(banner, paddle, fork)
    return p.length / 3 - 1
  }
  const rings = [
    [-229, 14, 8, 0], [-172, 22, 14, 3], [-105, 61, 31, 4], [-28, 86, 45, 4],
    [49, 85, 47, 3], [103, 66, 41, 2], [155, 45, 32, 1], [193, 23, 20, -6], [217, 7, 5, -10],
  ]
  const sides = low ? 6 : 10
  for (let i = 0; i < rings.length; i++) {
    const [x, height, width, centre] = rings[i]
    for (let j = 0; j < sides; j++) {
      const a = j * 2 * Math.PI / sides
      const v = vertex(x, centre + height * Math.cos(a), width * Math.sin(a))
      if (!i) continue
      const next = i * sides + (j + 1) % sides
      faces.push(v - sides, next - sides, v, v, next - sides, next)
    }
  }
  for (let j = 1; j < sides - 1; j++) {
    const v = (rings.length - 1) * sides
    faces.push(0, j + 1, j, v, v + j, v + j + 1)
  }

  function fin(...points: number[][]) {
    const base = p.length / 3
    for (let i = 0; i < points.length; i++) {
      const [x, y, z, banner, paddle, fork] = points[i]
      vertex(x, y, z, banner, paddle, fork)
      if (i >= 2) faces.push(base, base + i - 1, base + i)
    }
  }
  // Forked caudal fin, dorsal pennant, anal fin and two moving pectorals.
  for (const side of [-1, 1]) {
    fin([-208, 0, 0], [-216, 13 * side, 0], [-317, 94 * side, 0, 0, 0, 1],
      [-285, 31 * side, 0], [-273, 0, 0])
    fin([84, 8, side * 45], [42, 8, side * 52], [-1, -39, side * 76, 0, side], [47, -24, side * 56])
  }
  fin([-3, 71, 0], [87, 70, 0], [26, 114, 0], [4, 117, 0, 0.38],
    [-52, 125, 0, 1], [-48, 105, 0, 0.32], [-155, 52, 0], [-132, 32, 0])
  fin([15, -70, 0], [-103, -41, 0], [-151, -61, 0], [-68, -95, 0])
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('aFins', new THREE.Float32BufferAttribute(traits, 3))
  geometry.setIndex(faces)
  geometry.computeVertexNormals()
  return geometry
}

export function reefFish(count: number, low: boolean) {
  const geometry = fishGeometry(low)
  // Atlas row, accumulated tail-beat phase and escape effort. A single
  // instanced draw covers the three body profiles, including their fins.
  const swim = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
  swim.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('aSwim', swim)
  const material = new THREE.MeshStandardMaterial({
    map: flankAtlas(), roughness: 0.38, metalness: 0.09, side: THREE.DoubleSide,
    emissive: 0xffffff, emissiveIntensity: 0,
  })
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec3 aFins;\nattribute vec3 aSwim;\n' + shader.vertexShader
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vMapUv.y = (vMapUv.y + aSwim.x) / 3.0;
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float fin = aFins.x * (1.0 - step(0.5, aSwim.x));
      transformed.xy += fin * vec2(-0.112, 0.088);
      transformed.xy += aFins.z * step(1.5, aSwim.x) * vec2(-0.042, sign(position.y) * 0.028);
      float beat = aSwim.y + transformed.x * 10.0;
      float wave = smoothstep(0.0, 0.33, -transformed.x);
      transformed.z += (wave * (0.057 + 0.044 * aSwim.z) + fin * 0.021) * sin(beat);
      transformed.z += aFins.y * cos(aSwim.y * 0.5) * 0.014;
    `)
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      totalEmissiveRadiance *= diffuseColor.rgb;
    `)
  }
  const fish = new THREE.InstancedMesh(geometry, material, count)
  fish.name = 'LandingCoveShoals'
  fish.frustumCulled = false
  fish.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  fish.userData.noCast = true
  return { fish, swim }
}
