import { ZSTDDecoder } from 'three/addons/libs/zstddec.module.js'

// Takes the Zstandard packing out of KTX2 textures away from the page. The noise in
// the ring passage alone fills 4 MB, which held a slow phone for half a second. The
// answer is the same file with its picture unpacked, so three reads it as before.
const decoder = new ZSTDDecoder(), started = decoder.init()

self.onmessage = async ({ data: { id, packed } }: MessageEvent<{ id: number; packed: ArrayBuffer }>) => {
  try {
    await started
    // The KTX2 header, then where its first (here: only) mipmap is stored.
    const header = new DataView(packed), SCHEME = 44, LEVEL = 80
    if (header.getUint32(SCHEME, true) !== 2 || header.getUint32(40, true) > 1) throw new Error('Not a packed single-level texture')
    const from = header.getUint32(LEVEL, true), size = header.getUint32(LEVEL + 8, true), length = header.getUint32(LEVEL + 16, true)
    const start = Math.ceil(from / 16) * 16, file = new Uint8Array(start + length), result = new DataView(file.buffer)
    file.set(new Uint8Array(packed, 0, from))
    file.set(decoder.decode(new Uint8Array(packed, from, size), length), start)
    result.setUint32(SCHEME, 0, true)
    result.setUint32(LEVEL, start, true)
    result.setUint32(LEVEL + 8, length, true)
    self.postMessage({ id, file: file.buffer }, { transfer: [file.buffer] })
  } catch (error) {
    self.postMessage({ id, error: String(error) })
  }
}
