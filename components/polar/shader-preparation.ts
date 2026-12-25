import type * as THREE from 'three'
import { PlaneGeometry } from 'three'

// Three's program key also records which attributes a geometry has. Passes are
// drawn with a full-screen triangle that carries no normals, so preparing them
// on a PlaneGeometry linked variants that were never drawn, and the real ones
// still linked under the first scroll gesture that needed them.
export function passGeometry() {
  const geometry = new PlaneGeometry(2, 2)
  geometry.deleteAttribute('normal')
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
