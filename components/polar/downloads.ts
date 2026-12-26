// The next section's files are fetched as soon as the line is free. That is about a
// second before the section in front is unpacked and set up, and scrolling waits for them.
const files = (folder: string, names: string, type: string) => names.split(' ').map(name => `/scene/${folder}/${name}${type}`)
export const CRYSTAL_FILES = [
  ...files('geometry', 'crystal crystal-core projects-crystal about-crystal', '.drc'),
  ...files('textures', 'crystal_normal crystal_roughness crystal_core', '.ktx2'), '/scene/textures/crystal_environment.bin.gz',
  ...files('textures', 'crystal_grade crystal_mist crystal_triangles', '.ktx2'), '/scene/textures/crystal_advect.png',
  ...files('textures', 'projects_crystal_normal projects_crystal_roughness about_crystal_normal about_crystal_roughness', '.ktx2'),
]
export const RING_FILES = [
  '/workers/ring-core.js',
  ...files('textures', 'ring_core_volume', '.ktx2'),
  ...files('geometry', 'ring-shattered-outer ring-shattered-inner ring-plasma ring-floor', '.drc'),
  ...files('textures', 'ring_outer_color ring_outer_glow ring_inner_color ring_inner_glow ring_floor_color ring_clouds crystal_triangles ring_blue_noise ring_scroll_noise', '.ktx2'),
]

const ahead = new Map<string, Promise<ArrayBuffer | undefined>>()
let open = 0, next: readonly string[] = []

async function request(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not load ${url}`)
  return response.arrayBuffer()
}

function proceed() {
  if (open) return
  // One that fails here is simply asked for again when it is needed.
  for (const url of next) if (!ahead.has(url)) ahead.set(url, request(url).catch(() => undefined))
  next = []
}

// The line is not free while anything of the section in front is on its way.
export async function occupying<T>(work: Promise<T>) {
  open++
  try { return await work } finally { open--; proceed() }
}

export function download(url: string) {
  const early = ahead.get(url)
  ahead.delete(url) // Workers take the files over, so each one serves once.
  return occupying(early ? early.then(file => file ?? request(url)) : request(url))
}

// Call this while a section's own files are on their way: the others follow them.
export function fetchAhead(urls: readonly string[]) { next = urls; proceed() }
