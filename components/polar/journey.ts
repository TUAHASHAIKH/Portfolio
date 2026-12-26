export type Journey = { target: number; value: number; reverseTarget?: number; forwardTarget?: number }
export const CRYSTAL_KINDS = ['skills','projects','about'] as const
export type CrystalKind = typeof CRYSTAL_KINDS[number]
export const JOURNEY_END = 10
export const isCrystalKind = (value: unknown): value is CrystalKind => CRYSTAL_KINDS.some(kind=>kind===value)
export const crystalCenter = (kind: CrystalKind) => CRYSTAL_KINDS.indexOf(kind)+1
export function crystalPose(value:number,kind:CrystalKind) {
  const offset=value-crystalCenter(kind)
  return { y:offset*5.75,roll:-offset*.25*(kind==='about'?-1:1),visible:Math.abs(offset)<1 }
}

export const clamp = (value: number) => Math.min(1, Math.max(0, value))
export const range = (value: number, start: number, end: number) => clamp((value - start) / (end - start))
export const ease = (value: number) => value * value * (3 - 2 * value)
const smoother = (value: number) => value*value*value*(value*(value*6-15)+10)
export function landscapeTravel(value:number) {
  const speed=2.15
  if(value<=1)return speed*value
  if(value<=8.6)return 0
  const duration=JOURNEY_END-8.35,t=range(value,8.35,JOURNEY_END)
  const endVelocity=-4*t*t*t+7*t*t*t*t-3*t*t*t*t*t
  // Arrive at the hero with the same velocity and acceleration as its upward
  // departure on the next lap, instead of settling early and waiting there.
  return -speed+speed*smoother(t)+duration*speed*endVelocity
}
export const returnProgress = (value: number) => ease(range(value,8.6,9.8))

// The chamber retreats before its upward departure finishes. At the same time,
// loose igloo blocks arrive below it and settle individually into their seats.
export function returnChoreography(value: number) {
  return {
    retreat: ease(range(value,8.3,9.5)),
    departure: ease(range(value,8.85,9.8)),
    arrival: smoother(range(value,8.35,9.7)),
    scatter: 1-ease(range(value,8.9,9.75)),
  }
}

// Preserve every center as the journey grows; each following crystal occupies
// one interval with the reference scene's 5.75-unit vertical spacing.
export function crystalJourney(value: number) {
  const exchange = range(value, 1, 2)
  const aboutExchange = range(value, 2, 3)
  return {
    exchange,
    // All crystals use the same linear scroll distance. Smoothing belongs to
    // the shared journey controller; easing a single shard here slows it twice.
    skillsY: (value-1)*5.75,
    projectsY: (value-2)*5.75,
    aboutY: (value-3)*5.75,
    skillsOpacity: ease(range(value,.83,1)) * (1-ease(range(exchange,0,.3))),
    projectsOpacity: ease(range(exchange,.25,.75)) * (1-ease(range(aboutExchange,0,.3))),
    aboutOpacity: ease(range(aboutExchange,.25,.75)) * (1-ease(range(value,3,3.3))),
    skillsInteractive: value > .6 && value < 1.6,
    projectsInteractive: value > 1.35 && value < 2.6,
    aboutInteractive: value > 2.35 && value < 3.6,
  }
}

// The crystal backdrop's shader raises an opaque curtain from the bottom edge.
// This is the height it covers, from 0 to 1: nothing behind that part of the
// screen can contribute a pixel.
export const curtainHeight = (mist: number) => clamp((mist*1.6-.6)/.7)

// One trajectory: the retreat keeps moving while the curtain and shard rise.
export function journeyView(value: number) {
  const returning=value>8.6
  const travel = returning ? 0 : ease(clamp(value))
  return {
    zoom: 1 - (1-travel)*(1-travel),
    lift: travel*travel,
    mist: ease(range(travel,.08,.96)),
    crystal: ease(range(travel,.42,1)),
    distortion: returning&&returnProgress(value)===1?0:Math.sin((returning?returnProgress(value):travel)*Math.PI)*(returning?.7:1),
  }
}
