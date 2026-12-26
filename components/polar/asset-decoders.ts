import type * as THREE from 'three'
import { LinearSRGBColorSpace } from 'three'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { download, occupying } from './downloads'
import { patience } from './keep-trying'
import { uploadOnce } from './upload-once'

// Three exposes this task API at runtime, but its companion typings omit it.
type GeometryDecoder = DRACOLoader & { decodeGeometry(buffer: ArrayBuffer, config: object): Promise<THREE.BufferGeometry> }
type Pool = {
  draco: GeometryDecoder; ktx: KTX2Loader; unpacker?: ReturnType<typeof startUnpacker>; unpacks: boolean
  answered: ReturnType<typeof patience>; users: number; idle?: ReturnType<typeof setTimeout>
}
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

function close(renderer: THREE.WebGLRenderer, pool: Pool) {
  pool.draco.dispose(); pool.ktx.dispose(); pool.unpacker?.dispose()
  if (pools.get(renderer) === pool) pools.delete(renderer)
}

// For a renderer that is gone: nobody comes back for its decoders.
export function closeDecoders(renderer: THREE.WebGLRenderer) {
  const pool = pools.get(renderer)
  if (!pool) return
  pools.delete(renderer)
  clearTimeout(pool.idle)
  if (!pool.users) close(renderer, pool)
}

export function acquireDecoders(renderer: THREE.WebGLRenderer) {
  let pool = pools.get(renderer)
  if (!pool) {
    pool = {
      draco: new DRACOLoader().setDecoderPath('/scene/draco/').setWorkerLimit(1) as GeometryDecoder,
      ktx: new KTX2Loader().setTranscoderPath('/scene/basis/').setWorkerLimit(2).detectSupport(renderer),
      unpacks: true, answered: patience(), users: 0,
    }
    pools.set(renderer, pool)
  }
  const current = pool
  clearTimeout(current.idle)
  current.users++
  let released = false
  const loadGeometry = async (name: string, attributes: string[]) => current.answered(current.draco.decodeGeometry(await download(`/scene/geometry/${name}.drc`), {
    attributeIDs: Object.fromEntries(attributes.map((key, index) => [key, index])),
    attributeTypes: Object.fromEntries(attributes.map(key => [key, key === 'batchId' ? 'Uint16Array' : 'Float32Array'])),
    useUniqueIDs: true,
    vertexColorSpace: LinearSRGBColorSpace,
  }))
  const decode = (file: ArrayBuffer) => current.answered(new Promise<THREE.Texture>((resolve, reject) => current.ktx.parse(file, resolve, reject)).then(uploadOnce))
  const unpacked = async (url: string) => {
    const file = await download(url)
    try { return await current.answered((current.unpacker ??= startUnpacker()).unpack(file)) } catch {
      // Without a module worker, three unpacks it on the main thread as it always did.
      current.unpacks = false
      return download(url)
    }
  }
  // Packed ones are stored as plain pixels under Zstandard packing. Their worker's own
  // script is asked for last of all, so the line is not free before its first answer.
  const loadTexture = async (name: string, packed = false) => {
    const url = `/scene/textures/${name}.ktx2`
    return decode(await (packed && current.unpacks ? occupying(unpacked(url)) : download(url)))
  }
  return { loadGeometry, loadTexture, answered: current.answered, release: (failed = false) => {
    if (released) return
    released = true
    current.users--
    // These decoders may be broken for good: three keeps a failed download, and one
    // without memory stays silent. Whoever tries again gets new ones.
    if (failed && pools.get(renderer) === current) pools.delete(renderer)
    if (current.users) return
    // Reuse the decoder code and workers across the staged sections, which follow
    // each other closely, then release them: idle ones hold a hundred megabytes.
    // Never dispose a decoder while another load uses it.
    if (pools.get(renderer) === current) current.idle = setTimeout(close, 3000, renderer, current)
    else close(renderer, current)
  } }
}
