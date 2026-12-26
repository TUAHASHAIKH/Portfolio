import type * as THREE from 'three'

// The graphics chip keeps a copy of its own of every picture and shape it is given,
// and a page that loses its graphics loads all of them anew (see App3D in scene.tsx).
// What nothing here reads again leaves ordinary memory once it has been handed over.
// Phones close pages that keep too much of it.
export function uploadOnce<T extends THREE.Texture>(texture: T) {
  texture.onUpdate = () => {
    for (const part of [texture.image, ...texture.mipmaps ?? []] as { data?: unknown }[]) if (part.data) part.data = null
  }
  return texture
}

export function uploadShapeOnce(geometry: THREE.BufferGeometry) {
  for (const attribute of Object.values(geometry.attributes) as THREE.BufferAttribute[]) {
    attribute.onUpload(() => { attribute.array = null! })
  }
  return geometry
}
