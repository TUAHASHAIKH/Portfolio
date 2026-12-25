import * as THREE from 'three'

// Triangles in one block. The decoder leaves neighbours next to each other, so
// a short run of triangles is also a small patch of the surface.
const BLOCK = 8

/**
 * Hit test for a still, indexed mesh that skips most of its triangles. A sphere
 * around each block tells which blocks the ray can meet, and three tests those
 * exactly as it would have tested the whole mesh.
 */
export function blockRaycast(geometry: THREE.BufferGeometry) {
  const index = geometry.index!.array, positions = geometry.getAttribute('position').array
  const step = BLOCK * 3, count = Math.ceil(index.length / step), spheres = new Float32Array(count * 4)
  const box = new THREE.Box3(), center = new THREE.Vector3(), point = new THREE.Vector3()
  for (let block = 0; block < count; block++) {
    const from = block * step, to = Math.min(index.length, from + step)
    box.makeEmpty()
    for (let corner = from; corner < to; corner++) box.expandByPoint(point.fromArray(positions, index[corner] * 3))
    box.getCenter(center)
    let radius = 0
    for (let corner = from; corner < to; corner++) radius = Math.max(radius, center.distanceTo(point.fromArray(positions, index[corner] * 3)))
    // A hair wider, so that rounding never loses a ray along the very edge.
    center.toArray(spheres, block * 4)
    spheres[block * 4 + 3] = (radius * 1.0001 + 1e-5) ** 2
  }
  const ray = new THREE.Ray(), inverse = new THREE.Matrix4()
  return function raycast(this: THREE.Mesh, raycaster: THREE.Raycaster, hits: THREE.Intersection[]) {
    const { origin, direction } = ray.copy(raycaster.ray).applyMatrix4(inverse.copy(this.matrixWorld).invert())
    const { start, count: drawn } = geometry.drawRange
    for (let block = 0; block < count; block++) {
      const at = block * 4, x = spheres[at] - origin.x, y = spheres[at + 1] - origin.y, z = spheres[at + 2] - origin.z
      const along = x * direction.x + y * direction.y + z * direction.z
      if (x * x + y * y + z * z - along * along > spheres[at + 3]) continue
      geometry.setDrawRange(block * step, step)
      THREE.Mesh.prototype.raycast.call(this, raycaster, hits)
    }
    geometry.setDrawRange(start, drawn)
  }
}
