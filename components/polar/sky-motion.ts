import type { Texture } from 'three'

// Stable uniforms keep the sky continuous across the landscape, refracted
// crystal backdrop, and ring passage, without another rendering pass.
export const skyUniforms: Record<'skyTime' | 'starTravel' | 'skyMotion' | 'skySeed', { value: number }> & { skyLattice: { value: Texture | null } } = {
  skyLattice: { value: null },
  skyTime: { value: 0 },
  starTravel: { value: 0 },
  skyMotion: { value: 0 },
  skySeed: { value: 0 },
}
