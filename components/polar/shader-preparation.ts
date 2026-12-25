import type * as THREE from 'three'
import { BufferGeometry, Float32BufferAttribute, HalfFloatType, WebGLRenderTarget } from 'three'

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

// Gives each step a frame of its own, or lets short ones share the given milliseconds.
export async function inTurn(steps: (() => void)[], stopped: () => boolean, share = 0) {
  let until = -Infinity
  for (const step of steps) {
    if (performance.now() >= until) {
      // A hidden page draws no frames, but should be ready when the visitor returns.
      await new Promise<unknown>(next => document.hidden ? setTimeout(next) : requestAnimationFrame(next))
      until = performance.now() + share
    }
    if (stopped()) return
    step()
  }
}

// Readies a section while the visitor may be scrolling through another. Its shaders
// are built in the background as its pictures move to the graphics chip. Then every
// object is drawn once out of sight, which uploads its shape and puts its shader to
// use. In one go this held up a single frame for hundreds of milliseconds on phones.
export async function prepareSection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, uploads: (() => void)[], stopped: () => boolean) {
  const target = new WebGLRenderTarget(16, 16, { type: HalfFloatType })
  const objects: THREE.Object3D[] = [], building: Promise<unknown>[] = []
  scene.traverse(object => {
    if (!((object as THREE.Mesh).material as THREE.Material | undefined)?.visible) return
    objects.push(object)
    // The camera sees layer 0 only: whichever object has its turn.
    object.layers.set(1)
  })
  try {
    await Promise.all([
      inTurn(objects.map(object => () => { building.push(compileForTarget(renderer, object as THREE.Scene, camera, target)) }), stopped, 4),
      inTurn(uploads, stopped, 2),
    ])
    await Promise.all(building)
    await inTurn(objects.map(object => () => {
      const previous = renderer.getRenderTarget()
      object.layers.set(0)
      try { renderer.setRenderTarget(target); renderer.render(scene, camera) }
      finally { renderer.setRenderTarget(previous); object.layers.set(1) }
    }), stopped, 4)
  } finally { target.dispose() }
}
