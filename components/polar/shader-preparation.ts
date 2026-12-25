import type * as THREE from 'three'
import { BufferGeometry, Float32BufferAttribute } from 'three'

// The triangle that full-screen passes are drawn with. Prepare them with it too:
// three's program key also records which attributes a geometry has, so preparing
// on a PlaneGeometry linked variants that were never drawn, and the real ones
// still linked under the first scroll gesture that needed them.
export function passGeometry() {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3))
  geometry.setAttribute('uv', new Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2))
  return geometry
}

export function compileForTarget(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null) {
  // Three's shader key includes the destination color space and attachment
  // configuration. Compiling against the screen then drawing into an HDR
  // target silently recompiles a different variant on the first visible frame.
  const previous = renderer.getRenderTarget()
  try {
    renderer.setRenderTarget(target)
    return renderer.compileAsync(scene, camera)
  } finally {
    // compileAsync starts compilation synchronously; never keep global renderer
    // state changed while its promise waits for parallel compilation to finish.
    renderer.setRenderTarget(previous)
  }
}
