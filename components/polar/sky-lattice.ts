import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { LATTICE, starHash } from './celestial'
import { compileForTarget, passGeometry } from './shader-preparation'

// The night sky smoothly interpolates one hash over an integer grid. Evaluating
// it took four sines per lookup, more than forty for every pixel of every sky.
// Store the grid once and let texture filtering interpolate it. It is baked by
// the visitor's own GPU, whose rounding of that hash decides the sky's shape, so
// each device keeps exactly the aurora it had.
export async function bakeSkyLattice(renderer: THREE.WebGLRenderer) {
  const target = new THREE.WebGLRenderTarget(LATTICE.width, LATTICE.height, {
    type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
  })
  const material = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    // Negative grid cells live in the upper half, where repeat wrapping finds them.
    fragmentShader: `${starHash}
      void main(){vec2 size=vec2(${LATTICE.width}.,${LATTICE.height}.),cell=floor(gl_FragCoord.xy);
        gl_FragColor=vec4(starHash(cell-size*step(size*.5,cell)),0.,0.,1.);}`,
  })
  const quad = new FullScreenQuad(material), geometry = passGeometry(), scene = new THREE.Scene()
  scene.add(new THREE.Mesh(geometry, material))
  try {
    await compileForTarget(renderer, scene, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), target)
    const previous = renderer.getRenderTarget()
    try { renderer.setRenderTarget(target); quad.render(renderer) }
    finally { renderer.setRenderTarget(previous) }
  } finally { geometry.dispose(); material.dispose(); quad.dispose() }
  return target
}
