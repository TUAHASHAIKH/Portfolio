import * as THREE from 'three'
import type { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { acquireDecoders } from './asset-decoders'
import { socialMasks } from './social-links'

export type RingAssets = Awaited<ReturnType<typeof loadRingAssets>>
type Floats = Float32Array<ArrayBuffer>
type ParticleShapes = {
  positions: Floats; normals: Floats; particleUv: Floats; images: Floats[]; bounds: { center: number[]; radius: number }
  social: { positions: Floats; normals: Floats; volume: Uint8Array<ArrayBuffer>; volumeSize: number; distanceScale: number }[]
}

// Decode independently of the landing scene. One decoder worker keeps scrolling
// responsive while these assets are prepared in the background.
export async function loadRingAssets(renderer: THREE.WebGLRenderer) {
  const { draco, ktx, loadPacked, release } = acquireDecoders(renderer)
  const resources: { dispose: () => void }[] = []
  // The particle shapes take the longest. Three of them are icons that need no
  // download, so their worker makes those while the sculpture is on its way.
  const worker = new Worker('/workers/ring-core.js'), masks = socialMasks()
  const made = new Promise<ParticleShapes>((resolve, reject) => {
    worker.onmessage = event => resolve(event.data)
    worker.onerror = event => reject(new Error(event.message))
  })
  made.catch(() => {}) // Reported below, where it is waited for.
  worker.postMessage({ masks }, masks.map(mask => mask.buffer))
  const dispose = () => { worker.terminate(); resources.forEach(item => item.dispose()); release() }
  async function geometry(name: string, attributes: string[]) {
    const response = await fetch(`/scene/geometry/${name}.drc`)
    if (!response.ok) throw new Error(`Could not load ${name}`)
    const decoder = draco as DRACOLoader & { decodeGeometry: (buffer: ArrayBuffer, config: object) => Promise<THREE.BufferGeometry> }
    const result = await decoder.decodeGeometry(await response.arrayBuffer(), {
      attributeIDs: Object.fromEntries(attributes.map((key, index) => [key, index])),
      attributeTypes: Object.fromEntries(attributes.map(key => [key, 'Float32Array'])),
      useUniqueIDs: true, vertexColorSpace: THREE.LinearSRGBColorSpace,
    })
    result.computeBoundingSphere(); resources.push(result)
    return result
  }
  async function texture(name: string, repeat = false, data = false) {
    const url = `/scene/textures/${name}.ktx2`, result = (await (data ? loadPacked(url) : ktx.loadAsync(url))).clone()
    result.colorSpace = data ? THREE.NoColorSpace : THREE.SRGBColorSpace
    if (repeat) result.wrapS = result.wrapT = THREE.RepeatWrapping
    result.needsUpdate = true; resources.push(result)
    return result
  }
  async function particles(volume: THREE.Texture) {
    const image = volume.image as { data: Uint8Array; width: number }, data = image.data.slice()
    worker.postMessage({ data, size: image.width }, [data.buffer])
    const { positions, normals, particleUv, bounds, social, images } = await made
    worker.terminate()
    const core = new THREE.BufferGeometry(), volumes = [volume]
    resources.push(core)
    core.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    core.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    core.setAttribute('particleUv', new THREE.BufferAttribute(particleUv, 2))
    core.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(bounds.center), bounds.radius)
    social.forEach((icon, index) => {
      core.setAttribute(`socialPosition${index+1}`, new THREE.BufferAttribute(icon.positions, 3))
      core.setAttribute(`socialNormal${index+1}`, new THREE.BufferAttribute(icon.normals, 3))
      const texture = new THREE.Data3DTexture(icon.volume, icon.volumeSize, icon.volumeSize, icon.volumeSize)
      texture.minFilter = texture.magFilter = THREE.LinearFilter
      texture.userData.distanceScale = icon.distanceScale
      texture.needsUpdate = true; volumes.push(texture); resources.push(texture)
    })
    return { core, shapes: images, volume, volumes }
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
  } catch (error) { dispose(); throw error }
}
