// Extract the zero isosurface of the reference's signed-distance volume away
// from the render thread. Positions and normals stay on the GPU afterwards.
// The passage cannot open before this is done, so nothing here is worked out
// twice or thrown away: that would keep a quick visitor on a phone waiting.
//
// Every inner loop is a small function of its own. Browsers translate a function
// into fast code once it has been called often; one long loop, or a function made
// anew for every icon, spends most of this single run in slow code instead.
const { abs, ceil, cos, floor, hypot, imul, max, min, sign, sin, sqrt, PI } = Math, FAR = 1 / 0

const ICON = 256, line = new Float64Array(ICON), nearest = new Float64Array(ICON)
const sites = new Int32Array(ICON), edges = new Float64Array(ICON + 1)

// Squared distances along one line, from those across it (Felzenszwalb's envelope).
function transformLine() {
  let k = 0
  sites[0] = 0; edges[0] = -FAR; edges[1] = FAR
  for (let q = 1; q < ICON; q++) {
    let edge
    do {
      const p = sites[k]
      edge = ((line[q] + q * q) - (line[p] + p * p)) / (2 * (q - p))
      if (edge <= edges[k]) k--; else break
    } while (k >= 0)
    k++; sites[k] = q; edges[k] = edge; edges[k + 1] = FAR
  }
  k = 0
  for (let q = 0; q < ICON; q++) {
    while (edges[k + 1] < q) k++
    const away = q - sites[k]
    nearest[q] = away * away + line[sites[k]]
  }
}

function transformRow(mask, filled, field, start) {
  for (let x = 0; x < ICON; x++) line[x] = (mask[start + x] >= 128) === filled ? 0 : 1e10
  transformLine()
  for (let x = 0; x < ICON; x++) field[start + x] = nearest[x]
}

function transformColumn(field, output, x) {
  for (let y = 0; y < ICON; y++) line[y] = field[y * ICON + x]
  transformLine()
  for (let y = 0; y < ICON; y++) output[y * ICON + x] = nearest[y]
}

// Squared Euclidean distance to the closest filled pixel, in linear time per
// row/column. Using an actual distance field preserves holes and disconnected
// pieces (the LinkedIn dot and WhatsApp handset) during surface attraction.
function distanceTransform(mask, filled) {
  const field = new Float32Array(ICON * ICON), output = new Float32Array(ICON * ICON)
  for (let y = 0; y < ICON; y++) transformRow(mask, filled, field, y * ICON)
  for (let x = 0; x < ICON; x++) transformColumn(field, output, x)
  return output
}

function planarDistance(planar, x, y) {
  const cx = (.5 - x / .43) * 256 - .5, cy = (.5 - y / .43) * 256 - .5
  const px = max(0, min(255, cx)), py = max(0, min(255, cy))
  const ix = floor(px), iy = floor(py), jx = min(255, ix + 1), jy = min(255, iy + 1)
  const fx = px - ix, fy = py - iy, ox = cx - px, oy = cy - py
  const top = planar[iy * 256 + ix] * (1 - fx) + planar[iy * 256 + jx] * fx
  const bottom = planar[jy * 256 + ix] * (1 - fx) + planar[jy * 256 + jx] * fx
  return top * (1 - fy) + bottom * fy + sqrt(ox * ox + oy * oy) * .43 / 256
}

const SIZE = 128, LAYER = SIZE * SIZE, DISTANCE_SCALE = .2, HALF_DEPTH = .025, ROUNDING = .004
// Eight megabytes that every icon fills anew.
const distances = new Float32Array(SIZE ** 3)

function distanceRow(plane, distances, from, to, depth, front) {
  for (let x = 0; x < SIZE; x++) {
    const edge = plane[from + x], nearer = edge > depth ? edge : depth
    distances[to + x] = (nearer > 0 ? sqrt((edge > 0 ? edge * edge : 0) + front) : nearer) - ROUNDING
  }
}

// Directions and distance of one row, and of its mirror image behind the middle.
// Adding a half and dropping the fraction rounds like Math.round here.
function volumeRow(distances, volume, i, m, up, down, back) {
  const last = SIZE - 1, shade = 127.5 / DISTANCE_SCALE
  for (let x = 0, o = i * 4; x < SIZE; x++, i++, o += 4, m += 4) {
    const dx = distances[x < last ? i + 1 : i] - distances[x > 0 ? i - 1 : i]
    const dy = distances[i + down] - distances[i + up]
    const dz = distances[i + LAYER] - distances[i + back]
    const scale = 127.5 / (sqrt(dx * dx + dy * dy + dz * dz) || 1)
    const value = distances[i] * shade + 127.5
    volume[o] = volume[m] = dx * scale + 128; volume[o + 1] = volume[m + 1] = dy * scale + 128
    volume[o + 2] = dz * scale + 128; volume[m + 2] = -dz * scale + 128
    volume[o + 3] = volume[m + 3] = (value > 255 ? 255 : value > 0 ? value : 0) + .5
  }
}

function socialVolume(mask) {
  const span = .65 / 1.2, step = span / SIZE
  const toInside = distanceTransform(mask, true), toOutside = distanceTransform(mask, false)
  const planar = new Float32Array(ICON * ICON)
  for (let i = 0; i < planar.length; i++) {
    const distance = sqrt(toInside[i]) - sqrt(toOutside[i])
    planar[i] = (distance - sign(distance) * .5) * .43 / 256
  }
  const plane = new Float32Array(LAYER)
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) plane[y * SIZE + x] = planarDistance(planar, (x + .5) * step - span * .5, (y + .5) * step - span * .5) + ROUNDING
  // An icon is as deep behind its middle as in front of it, so mirror the back.
  for (let z = 0; z < SIZE / 2; z++) {
    const depth = abs((z + .5) * step - span * .5) - (HALF_DEPTH - ROUNDING), front = depth > 0 ? depth * depth : 0, layer = z * LAYER
    for (let row = 0; row < LAYER; row += SIZE) distanceRow(plane, distances, row, layer + row, depth, front)
    distances.copyWithin((SIZE - 1 - z) * LAYER, layer, layer + LAYER)
  }
  const volume = new Uint8Array(SIZE ** 3 * 4)
  for (let z = 0; z < SIZE / 2; z++) for (let y = 0; y < SIZE; y++) {
    volumeRow(distances, volume, (z * SIZE + y) * SIZE, ((SIZE - 1 - z) * SIZE + y) * SIZE * 4, y > 0 ? -SIZE : 0, y < SIZE - 1 ? SIZE : 0, z > 0 ? -LAYER : 0)
  }
  return { volume, volumeSize: SIZE, distanceScale: DISTANCE_SCALE, halfDepth: HALF_DEPTH }
}

const seed = new Uint32Array(1)
function random() {
  seed[0] = imul(seed[0], 1664525) + 1013904223
  return seed[0] / 4294967296
}

function placeIconGrain(shape, mask, inside, border, i) {
  const { positions, normals, image } = shape, at = i * 3, texel = i * 4
  const side = random() < .28, list = side ? border : inside
  const pixel = list[floor(random() * list.length)], x = pixel % ICON, y = floor(pixel / ICON)
  const facing = random() < .5 ? -1 : 1
  image[texel] = positions[at] = (.5 - (x + random()) / ICON) * .43
  image[texel + 1] = positions[at + 1] = (.5 - (y + random()) / ICON) * .43
  image[texel + 2] = positions[at + 2] = side ? (random() - .5) * HALF_DEPTH * 2 : facing * (HALF_DEPTH + (random() - .5) * .001)
  image[texel + 3] = 1
  if (side) {
    const dx = mask[pixel - 1] - mask[pixel + 1], dy = mask[pixel - ICON] - mask[pixel + ICON], length = hypot(dx, dy) || 1
    normals[at] = -dx / length; normals[at + 1] = -dy / length
  } else normals[at + 2] = facing
}

// The simulation keeps every grain in one texel of images this wide.
const COLUMNS = 256
const makeShape = count => ({ positions: new Float32Array(count * 3), normals: new Float32Array(count * 3), image: new Float32Array(COLUMNS * ceil(count / COLUMNS) * 4) })

// Where the surface crosses the grid: a cell, times three, plus the axis it leaves by.
function crossingsInRow(data, strides, size, start, crossings) {
  for (let x = 1; x < size - 1; x++) {
    const cell = start + x, value = data[cell * 4 + 3] - 127.5
    for (let axis = 0; axis < 3; axis++) {
      const end = data[cell * 4 + strides[axis] + 3] - 127.5
      if (value * end <= 0 && value !== end) crossings.push(cell * 3 + axis)
    }
  }
}

const cell = new Float64Array(3), normal = new Float64Array(3), tangent = new Float64Array(3), bitangent = new Float64Array(3)

function faceCrossing(data, strides, size, crossing) {
  const axis = crossing % 3, index = (crossing - axis) / 3, a = index * 4, b = a + strides[axis]
  const start = data[a + 3] - 127.5, end = data[b + 3] - 127.5, blend = start / (start - end)
  for (let k = 0; k < 3; k++) normal[k] = (data[a + k] * (1 - blend) + data[b + k] * blend) / 127.5 - 1
  const length = hypot(normal[0], normal[1], normal[2]) || 1
  for (let k = 0; k < 3; k++) normal[k] /= length
  const upright = abs(normal[1]) < .9, rx = upright ? 0 : 1, ry = upright ? 1 : 0
  tangent[0] = -normal[2] * ry; tangent[1] = normal[2] * rx; tangent[2] = normal[0] * ry - normal[1] * rx
  const tangentLength = hypot(tangent[0], tangent[1], tangent[2]) || 1
  for (let k = 0; k < 3; k++) tangent[k] /= tangentLength
  bitangent[0] = normal[1] * tangent[2] - normal[2] * tangent[1]
  bitangent[1] = normal[2] * tangent[0] - normal[0] * tangent[2]
  bitangent[2] = normal[0] * tangent[1] - normal[1] * tangent[0]
  cell[0] = index % size; cell[1] = floor(index / size) % size; cell[2] = floor(index / (size * size))
  cell[axis] += blend
  return a
}

function noise(at) {
  const value = sin(at * 12.9898) * 43758.5453
  return value - floor(value)
}

function placeGrain(shape, size, seed, i) {
  const { positions, normals, image } = shape, at = i * 3, texel = i * 4
  const radius = sqrt(noise(seed)), angle = noise(seed + 317) * PI * 2, along = cos(angle), aside = sin(angle), depth = noise(seed + 634) - .5
  for (let k = 0; k < 3; k++) {
    const jitter = tangent[k] * radius * along + bitangent[k] * radius * aside + normal[k] * depth * .05
    image[texel + k] = positions[at + k] = ((cell[k] + jitter) / (size - 1) - .5) * .65 / 1.2
    normals[at + k] = normal[k]
  }
  image[texel + 3] = 1
}

// The middle orders this shape among the other transparent ones, as three would.
function boundingSphere(positions) {
  const center = [0, 1, 2].map(axis => {
    let low = FAR, high = -FAR
    for (let i = axis; i < positions.length; i += 3) { if (positions[i] < low) low = positions[i]; if (positions[i] > high) high = positions[i] }
    return (low + high) * .5
  })
  const [x, y, z] = center
  let farthest = 0
  for (let i = 0; i < positions.length; i += 3) farthest = max(farthest, (positions[i] - x) ** 2 + (positions[i + 1] - y) ** 2 + (positions[i + 2] - z) ** 2)
  return { center, radius: sqrt(farthest) }
}

// Dense subpixel grains retain the sculpture's smooth silhouette instead of
// enlarging sparse particles into visible squares. Of sixteen for every
// crossing, take an even share that matches the reference budget, without
// concentrating samples in one region.
const GRAINS = 150000, SAMPLES = 16

function makeSculpture(data, size) {
  const crossings = [], strides = [4, size * 4, size * size * 4]
  for (let z = 1; z < size - 1; z++) for (let y = 1; y < size - 1; y++) crossingsInRow(data, strides, size, (z * size + y) * size, crossings)
  if (!crossings.length) throw new Error('The sculpture has no surface')
  const shape = makeShape(GRAINS), sourceCount = crossings.length * SAMPLES
  let current = -1, base = 0
  for (let i = 0; i < GRAINS; i++) {
    const source = floor(i * sourceCount / GRAINS), crossing = floor(source / SAMPLES)
    if (crossing !== current) { current = crossing; base = faceCrossing(data, strides, size, crossings[crossing]) }
    placeGrain(shape, size, base + (source - crossing * SAMPLES) * 73, i)
  }
  return shape
}

function makeIcon(mask) {
  const inside = [], border = []
  for (let y = 1; y < ICON - 1; y++) for (let x = 1; x < ICON - 1; x++) {
    const i = y * ICON + x
    if (mask[i] < 128) continue
    inside.push(i)
    if (mask[i - 1] < 128 || mask[i + 1] < 128 || mask[i - ICON] < 128 || mask[i + ICON] < 128) border.push(i)
  }
  const shape = makeShape(GRAINS)
  seed[0] = 789123
  for (let i = 0; i < GRAINS; i++) placeIconGrain(shape, mask, inside, border, i)
  return { ...shape, ...socialVolume(mask) }
}

function makeParticleUv() {
  const uv = new Float32Array(GRAINS * 2), rows = ceil(GRAINS / COLUMNS)
  for (let i = 0; i < GRAINS; i++) {
    uv[i * 2] = (i % COLUMNS + .5) / COLUMNS
    uv[i * 2 + 1] = (floor(i / COLUMNS) + .5) / rows
  }
  return uv
}

// The icons can come first. They need no download, so they are ready by the time
// the sculpture is in. The page only has to pass all of this on to the graphics
// chip: working any of it out there held up a scroll.
let social = []
self.onmessage = ({ data: { masks, data, size } }) => {
  if (masks) social = masks.map(makeIcon)
  if (!data) return
  const sculpture = makeSculpture(data, size), particleUv = makeParticleUv(), shapes = [sculpture, ...social]
  self.postMessage({ positions: sculpture.positions, normals: sculpture.normals, social, images: shapes.map(shape => shape.image), particleUv, bounds: boundingSphere(sculpture.positions) },
    [particleUv.buffer, ...shapes.flatMap(shape => [shape.positions.buffer, shape.normals.buffer, shape.image.buffer]), ...social.map(shape => shape.volume.buffer)])
}
