import type { WebGLRenderer } from 'three'

// The share of the canvas's width and height the scene is drawn at. The canvas
// and its buffers keep their size, so changing this reallocates nothing and can
// happen in the middle of a scroll without a hitch.
export const resolution = { scale: 1 }
export const drawnRatio = (renderer: WebGLRenderer) => renderer.getPixelRatio() * resolution.scale

// Each step draws about a quarter fewer pixels than the one above it.
const STEP = .875
// A frame slower than 60 per second, with room for timer noise.
const LATE = .0205
const WINDOW = .5
const FEWEST = 4
const DEADLINE = 16

export type FrameBudget = ReturnType<typeof frameBudget>
export const frameBudget = () => ({
  scale: 1, time: 0, frames: 0, late: 0, checks: 0, overruns: 0, calm: 0, patience: 4, raised: false, stalled: false,
})

// How many milliseconds after a frame began to ask whether the GPU has finished
// it. Zero means the answer would not change anything, so nobody needs to ask.
export function gpuDeadline(budget: FrameBudget) {
  if (budget.late > 0) return DEADLINE
  // The next step up costs more. Try it only if the frame would still fit.
  return budget.scale < 1 && budget.calm >= budget.patience ? DEADLINE * STEP * STEP - 1.5 : 0
}

export function recordGpu(budget: FrameBudget, finished: boolean) {
  budget.checks++
  if (!finished) budget.overruns++
}

// Give up resolution within half a second of sustained late frames, and take it
// back cautiously. Every retreat after an advance doubles the wait for the next,
// so a page whose sections differ in cost settles instead of alternating.
export function adaptResolution(budget: FrameBudget, delta: number, minimum: number, settled: boolean) {
  const { checks, overruns } = budget
  const restart = () => { budget.time = budget.frames = budget.late = budget.checks = budget.overruns = 0 }
  // A single long stall comes from loading or a resumed tab, not from drawing.
  // One after another, they come from a device that cannot keep up at all.
  const alone = delta > .1 && !budget.stalled
  budget.stalled = delta > .1
  if (alone) { restart(); return budget.scale }
  budget.time += delta
  budget.frames++
  if (delta > LATE) budget.late++
  if (budget.time < WINDOW || budget.frames < FEWEST) return budget.scale
  const { time, frames, late } = budget
  restart()
  if (late > frames * (settled ? .2 : .5)) {
    budget.calm = 0
    // Fewer pixels only relieve the GPU. Keep full quality when a script is slow
    // or the browser itself limits the frame rate to save power.
    if (checks >= 3 && overruns <= checks / 2) return budget.scale
    if (budget.raised) { budget.raised = false; budget.patience = Math.min(60, budget.patience * 2) }
    budget.scale = Math.max(minimum, budget.scale * (time / frames > .028 ? STEP * STEP : STEP))
  } else if (late > frames * .04) budget.calm = Math.max(0, budget.calm - 1)
  else if (late === 0 && checks >= 6 && overruns <= checks * .1 && budget.scale < 1 && budget.calm >= budget.patience) {
    budget.scale = Math.min(1, budget.scale / STEP)
    budget.raised = true
    budget.calm = 0
  } else budget.calm += time
  return budget.scale
}
