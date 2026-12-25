import type * as THREE from 'three'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'

type Pool = { draco: DRACOLoader; ktx: KTX2Loader; unpacker?: ReturnType<typeof startUnpacker>; users: number; idle?: ReturnType<typeof setTimeout> }
const pools = new WeakMap<THREE.WebGLRenderer, Pool>()

// See texture-worker.ts.
function startUnpacker() {
  const worker = new Worker(new URL('./texture-worker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, { resolve: (file: ArrayBuffer) => void; reject: (reason: Error) => void }>()
  let count = 0, broken: Error | undefined
  worker.onmessage = ({ data }: MessageEvent<{ id: number; file?: ArrayBuffer; error?: string }>) => {
    const task = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.file) task?.resolve(data.file)
    else task?.reject(new Error(data.error))
  }
  worker.onerror = event => {
    broken = new Error(event.message || 'The texture worker did not start')
    for (const { reject } of waiting.values()) reject(broken)
    waiting.clear()
  }
  return {
    unpack: (packed: ArrayBuffer) => new Promise<ArrayBuffer>((resolve, reject) => {
      if (broken) { reject(broken); return }
      waiting.set(++count, { resolve, reject })
      worker.postMessage({ id: count, packed }, [packed])
    }),
    dispose: () => worker.terminate(),
  }
}

export function acquireDecoders(renderer: THREE.WebGLRenderer) {
  let pool = pools.get(renderer)
  if (!pool) {
    pool = {
      draco: new DRACOLoader().setDecoderPath('/scene/draco/').setWorkerLimit(1),
      ktx: new KTX2Loader().setTranscoderPath('/scene/basis/').setWorkerLimit(2).detectSupport(renderer),
      users: 0,
    }
    pools.set(renderer, pool)
  }
  const current = pool
  clearTimeout(current.idle)
  current.users++
  let released = false
  // For the textures stored as plain pixels under Zstandard packing.
  const loadPacked = async (url: string): Promise<THREE.Texture> => {
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`Could not load ${url}`)
      const file = await (current.unpacker ??= startUnpacker()).unpack(await response.arrayBuffer())
      return await new Promise<THREE.Texture>((resolve, reject) => current.ktx.parse(file, resolve, reject))
    } catch {
      // Without a module worker, three unpacks it on the main thread as it always did.
      return current.ktx.loadAsync(url)
    }
  }
  return { draco: current.draco, ktx: current.ktx, loadPacked, release: () => {
    if (released) return
    released = true
    if (--current.users) return
    // Reuse the decoder code and workers across the staged sections, then
    // release idle workers. Never dispose a decoder while another load uses it.
    current.idle = setTimeout(() => {
      current.draco.dispose(); current.ktx.dispose(); current.unpacker?.dispose(); pools.delete(renderer)
    }, 30000)
  } }
}
