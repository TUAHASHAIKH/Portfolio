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
// A processor with too much to do asks the GPU long after the deadline.
const OVERDUE = 3
// Then only trying shows whether fewer pixels help: frames have to come this much sooner.
const TRIAL = 1
const HELPED = .9

export type FrameBudget = ReturnType<typeof frameBudget>
export const frameBudget = () => ({
  scale: 1, time: 0, frames: 0, late: 0, checks: 0, overruns: 0, calm: 0, patience: 4, raised: false, stalled: false,
  pace: 0, rest: 0, pause: 8, trial: null as { from: number; pace: number; time: number; frames: number } | null,
})

// How many milliseconds after a frame began to ask whether the GPU has finished
// it. Zero means the answer would not change anything, so nobody needs to ask.
export function gpuDeadline(budget: FrameBudget) {
  if (budget.late > 0) return DEADLINE
  // The next step up costs more. Try it only if the frame would still fit.
  return budget.scale < 1 && budget.calm >= budget.patience ? DEADLINE * STEP * STEP - 1.5 : 0
}

// That the GPU has finished says nothing any more when the answer is overdue.
export function recordGpu(budget: FrameBudget, finished: boolean, overdue = 0) {
  if (finished && overdue > OVERDUE) return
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
  const { time, frames, late, trial, pace: before } = budget, pace = time / frames
  const known = checks >= 3, inTime = known && overruns <= checks / 2
  restart()
  budget.pace = 0
  budget.rest = Math.max(0, budget.rest - time)
  if (trial && !known) {
    trial.time += time; trial.frames += frames
    if (trial.time < TRIAL) return budget.scale
  }
  budget.trial = null
  if (trial && (known ? inTime : trial.time / trial.frames > trial.pace * HELPED)) {
    budget.scale = trial.from
    budget.rest = budget.pause
    budget.pause = Math.min(60, budget.pause * 2)
    return budget.scale
  }
  if (late > frames * (settled ? .2 : .5)) {
    budget.calm = 0
    // Fewer pixels only relieve the GPU. Keep full quality when a script is slow
    // or the browser itself limits the frame rate to save power.
    if (inTime) return budget.scale
    let step = pace > .028 ? STEP * STEP : STEP
    // It was fine before the last step up, so nobody needs to try that.
    if (!known && budget.raised) step = STEP
    else if (!known) {
      // The trial is compared with two such windows in a row, as long as itself.
      if (!settled || budget.rest || budget.scale <= minimum) return budget.scale
      if (!before) { budget.pace = pace; return budget.scale }
      budget.trial = { from: budget.scale, pace: (before + pace) / 2, time: 0, frames: 0 }
      step = STEP * STEP
    }
    if (budget.raised) { budget.raised = false; budget.patience = Math.min(60, budget.patience * 2) }
    budget.scale = Math.max(minimum, budget.scale * step)
  } else if (late > frames * .04) budget.calm = Math.max(0, budget.calm - 1)
  else if (late === 0 && budget.scale < 1 && (checks < 6 || overruns <= checks * .1) && budget.calm >= budget.patience) {
    budget.scale = Math.min(1, budget.scale / STEP)
    budget.raised = true
    budget.calm = 0
  } else budget.calm += time
  return budget.scale
}
