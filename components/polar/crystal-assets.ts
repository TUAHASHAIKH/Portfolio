import * as THREE from 'three'
import { acquireDecoders } from './asset-decoders'
import { blockRaycast } from './block-raycast'
import { loadCrystalEnvironment } from './crystal-environment'
import { download, fetchAhead, RING_FILES } from './downloads'

export type CrystalAssets = Awaited<ReturnType<typeof loadCrystalAssets>>

function fillCrystalPit(geometry: THREE.BufferGeometry) {
  const positions=geometry.getAttribute('position') as THREE.BufferAttribute
  const normals=geometry.getAttribute('normal') as THREE.BufferAttribute
  const normal=new THREE.Vector3(), faceNormal=new THREE.Vector3(.15,0,1).normalize()
  // Close the deep right-hand recess that reads as a black puncture through refractive ice.
  // Keep the original UVs and surface maps on the repaired faces.
  for(let index=0;index<positions.count;index++){
    const x=positions.getX(index),y=positions.getY(index),z=positions.getZ(index)
    const radius=Math.hypot((x-.565)/.1,(y+.065)/.085)
    const weight=(1-THREE.MathUtils.smoothstep(radius,.45,1.15))*THREE.MathUtils.smoothstep(z,.24,.35)*(1-THREE.MathUtils.smoothstep(z,.43,.57))
    if(weight<=0)continue
    positions.setZ(index,THREE.MathUtils.lerp(z,Math.max(z,.5-.15*(x-.565)),weight))
    normal.fromBufferAttribute(normals,index).lerp(faceNormal,weight).normalize()
    normals.setXYZ(index,normal.x,normal.y,normal.z)
  }
  positions.needsUpdate=true;normals.needsUpdate=true
}

// This section loads independently, so an unavailable crystal never prevents the hero loading.
export async function loadCrystalAssets(renderer: THREE.WebGLRenderer) {
  const { loadGeometry, loadTexture, release } = acquireDecoders(renderer)
  const resources: { dispose: () => void }[] = []
  const dispose = () => { resources.forEach(item => item.dispose()); release() }
  async function geometry(name: string) {
    const isCrystal = name === 'crystal' || name.endsWith('-crystal')
    const result = await loadGeometry(name, isCrystal ? ['position','normal','uv','uv1'] : ['position','normal','uv'])
    resources.push(result)
    if(name==='crystal')fillCrystalPit(result)
    result.computeBoundingBox()
    result.computeBoundingSphere()
    if (isCrystal) result.setAttribute('frostUv',result.getAttribute('uv1'))
    return Object.assign(result, { raycast: blockRaycast(result) })
  }
  async function texture(name: string, color = false, packed = false) {
    const result = await loadTexture(name, packed)
    result.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace
    result.magFilter = THREE.LinearFilter
    result.minFilter = result.mipmaps.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
    if (name === 'crystal_grade') { result.minFilter = THREE.LinearFilter; result.magFilter = THREE.LinearFilter }
    if (name === 'crystal_mist' || name === 'crystal_triangles') result.wrapS = result.wrapT = THREE.RepeatWrapping
    result.needsUpdate = true
    resources.push(result)
    return result
  }
  async function advection() {
    const url = URL.createObjectURL(new Blob([await download('/scene/textures/crystal_advect.png')], { type: 'image/png' }))
    try {
      const result = await new THREE.TextureLoader().loadAsync(url)
      result.colorSpace=THREE.NoColorSpace; result.wrapS=result.wrapT=THREE.RepeatWrapping; resources.push(result); return result
    } finally { URL.revokeObjectURL(url) }
  }
  try {
    const loading = Promise.all([
      geometry('crystal'), geometry('crystal-core'), texture('crystal_normal'),
      texture('crystal_roughness'), texture('crystal_core', true),
      loadCrystalEnvironment(renderer).then(result => { resources.push(result); return result }),
      texture('crystal_grade', false, true), texture('crystal_mist', false, true), texture('crystal_triangles', true),
      advection(),
      geometry('projects-crystal'), texture('projects_crystal_normal'), texture('projects_crystal_roughness'),
      geometry('about-crystal'), texture('about_crystal_normal'), texture('about_crystal_roughness'),
    ])
    fetchAhead(RING_FILES)
    const [geometryMap, core, normal, roughness, coreMap, environment, grade, mist, triangles, advect, projectsGeometry, projectsNormal, projectsRoughness, aboutGeometry, aboutNormal, aboutRoughness] = await loading
    release()
    return { geometry: geometryMap, core, normal, roughness, coreMap, environment: environment.texture, grade, mist, triangles, advect,
      projects: { geometry: projectsGeometry, normal: projectsNormal, roughness: projectsRoughness },
      about: { geometry: aboutGeometry, normal: aboutNormal, roughness: aboutRoughness }, dispose }
  } catch (error) { release(true); dispose(); throw error }
}
