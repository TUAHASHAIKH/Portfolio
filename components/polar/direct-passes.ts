import type * as THREE from 'three'

export type Pass = { material: THREE.ShaderMaterial; destination: THREE.WebGLRenderTarget }
// What three keeps about its objects, as far as it is needed here.
type Slot = { cache: unknown[]; setValue: (gl: WebGL2RenderingContext, value: unknown) => void }
type Kept = {
  currentProgram?: { program: WebGLProgram; getUniforms: () => { map: Record<string, Slot> } }
  __webglFramebuffer?: WebGLFramebuffer
  __webglTexture?: WebGLTexture
}
type Step = {
  program: WebGLProgram; framebuffer: WebGLFramebuffer; viewport: THREE.Vector4
  pictures: { texture: WebGLTexture; unit: number }[]; values: { slot: Slot; uniform: THREE.IUniform }[]
}

/**
 * Repeats full-screen passes that three has already drawn once, right after another
 * one with the same vertex shader and geometry. For each object three works out anew
 * which program, pictures and settings it needs, which takes far longer than asking
 * for a single triangle, and for these passes the answer never changes. Every change
 * goes through three's own state, so both can take turns within a frame.
 * Returns null while three has not drawn all of them yet.
 */
export function directPasses(renderer: THREE.WebGLRenderer, before: THREE.ShaderMaterial, passes: Pass[]) {
  const { properties, state } = renderer, gl = renderer.getContext() as WebGL2RenderingContext
  const kept = (item: object) => properties.get(item) as Kept
  const first = kept(before).currentProgram?.program
  const steps: Step[] = []
  for (const { material, destination } of passes) {
    const built = kept(material).currentProgram, framebuffer = kept(destination).__webglFramebuffer
    if (!first || !built || !framebuffer) return null
    // The triangle stays bound from the pass before, so it must fit this program too.
    for (const name of ['position', 'uv']) if (gl.getAttribLocation(built.program, name) !== gl.getAttribLocation(first, name)) return null
    const { map } = built.getUniforms(), pictures: Step['pictures'] = [], values: Step['values'] = []
    for (const [name, uniform] of Object.entries(material.uniforms)) {
      const slot = map[name]
      if (!slot) continue
      if (!uniform.value?.isTexture) { values.push({ slot, uniform }); continue }
      const texture = kept(uniform.value).__webglTexture, unit = slot.cache[0]
      if (!texture || typeof unit !== 'number') return null
      pictures.push({ texture, unit: gl.TEXTURE0 + unit })
    }
    steps.push({ program: built.program, framebuffer, viewport: destination.viewport, pictures, values })
  }
  return () => {
    for (const { program, framebuffer, viewport, pictures, values } of steps) {
      state.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
      state.viewport(viewport)
      // Tells tile-based phone GPUs not to reload what is about to be overwritten.
      gl.clear(gl.COLOR_BUFFER_BIT)
      state.useProgram(program)
      for (const { slot, uniform } of values) slot.setValue(gl, uniform.value)
      for (const { texture, unit } of pictures) state.bindTexture(gl.TEXTURE_2D, texture, unit)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
  }
}
