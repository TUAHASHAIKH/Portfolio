import * as THREE from 'three'
import { acquireDecoders } from './asset-decoders'
import { download } from './downloads'
import { shapeImage } from './particle-simulation'
import { socialMasks } from './social-links'
import { uploadOnce, uploadShapeOnce } from './upload-once'

export type RingAssets = Awaited<ReturnType<typeof loadRingAssets>>
type Floats = Float32Array<ArrayBuffer>
type ParticleShapes = {
  positions: Floats; normals: Floats; particleUv: Floats; images: Floats[]; bounds: { center: number[]; radius: number }
  social: { positions: Floats; normals: Floats; volume: Uint8Array<ArrayBuffer>; volumeSize: number; distanceScale: number }[]
}

// What the graphics chip takes, so that nothing holds on to the arrays themselves.
function makeGrains({ positions, normals, particleUv, bounds, social, images }: ParticleShapes) {
  const core = new THREE.BufferGeometry()
  core.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  core.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  core.setAttribute('particleUv', new THREE.BufferAttribute(particleUv, 2))
  core.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(bounds.center), bounds.radius)
  const icons = social.map((icon, index) => {
    core.setAttribute(`socialPosition${index+1}`, new THREE.BufferAttribute(icon.positions, 3))
    core.setAttribute(`socialNormal${index+1}`, new THREE.BufferAttribute(icon.normals, 3))
    const texture = uploadOnce(new THREE.Data3DTexture(icon.volume, icon.volumeSize, icon.volumeSize, icon.volumeSize))
    texture.minFilter = texture.magFilter = THREE.LinearFilter
    texture.userData.distanceScale = icon.distanceScale
    texture.needsUpdate = true
    return texture
  })
  return { core: uploadShapeOnce(core), icons, shapes: images.map(image => uploadOnce(shapeImage(image))) }
}

// Decode independently of the landing scene. One decoder worker keeps scrolling
// responsive while these assets are prepared in the background.
export async function loadRingAssets(renderer: THREE.WebGLRenderer) {
  const { loadGeometry, loadTexture, answered, release } = acquireDecoders(renderer)
  const resources: { dispose: () => void }[] = []
  // The particle shapes take the longest. Three of them are icons that need no
  // download, so their worker makes those while the sculpture is on its way. Browsers
  // ask for a worker's script last of all, hence it comes along with the other files.
  let worker: Worker | undefined, gone = false
  const working = download('/workers/ring-core.js').then(script => {
    if (gone) throw new Error('No longer needed')
    const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }))
    const current = worker = new Worker(url), masks = socialMasks()
    const made = new Promise<ReturnType<typeof makeGrains>>((resolve, reject) => {
      current.onmessage = event => resolve(makeGrains(event.data))
      current.onerror = event => reject(new Error(event.message))
    })
    // Failures are reported below, where it is waited for.
    made.catch(() => {}).then(() => URL.revokeObjectURL(url))
    current.postMessage({ masks }, masks.map(mask => mask.buffer))
    return { worker: current, made }
  })
  working.catch(() => {})
  const dispose = () => { gone = true; worker?.terminate(); resources.forEach(item => item.dispose()); release() }
  async function geometry(name: string, attributes: string[]) {
    const result = await loadGeometry(name, attributes)
    result.computeBoundingSphere(); resources.push(result)
    return result
  }
  async function texture(name: string, repeat = false, data = false) {
    const result = await loadTexture(name, data)
    result.colorSpace = data ? THREE.NoColorSpace : THREE.SRGBColorSpace
    if (repeat) result.wrapS = result.wrapT = THREE.RepeatWrapping
    result.needsUpdate = true; resources.push(result)
    return result
  }
  async function particles(volume: THREE.Texture) {
    const image = volume.image as { data: Uint8Array; width: number }, data = image.data.slice(), { worker, made } = await working
    worker.postMessage({ data, size: image.width }, [data.buffer])
    const { core, icons, shapes } = await answered(made)
    worker.terminate()
    resources.push(core, ...icons, ...shapes)
    return { core, shapes, volume, volumes: [volume, ...icons] }
  }
  try {
    const [grains, outer, inner, plasma, floor, outerMap, outerGlow, innerMap, innerGlow, floorMap, clouds, triangles, blue, scroll] = await Promise.all([
      texture('ring_core_volume', false, true).then(particles),
      geometry('ring-shattered-outer', ['position','normal','uv','centr','rand']),
      geometry('ring-shattered-inner', ['position','normal','uv','centr','rand']),
      geometry('ring-plasma', ['position','normal','uv']),
      geometry('ring-floor', ['position','normal','uv','animationmask','iteration','glow']),
      texture('ring_outer_color'), texture('ring_outer_glow'), texture('ring_inner_color'), texture('ring_inner_glow'),
      texture('ring_floor_color'), texture('ring_clouds', true), texture('crystal_triangles', true),
      texture('ring_blue_noise',true,true),texture('ring_scroll_noise',true,true),
    ])
    release()
    return { outer, inner, plasma, floor, outerMap, outerGlow, innerMap, innerGlow, floorMap, clouds, triangles, ...grains, blue, scroll, dispose }
  } catch (error) { release(true); dispose(); throw error }
}
