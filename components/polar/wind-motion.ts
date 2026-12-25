export const WIND_COUNT = 1200
export const WIND_BOUNDS = [25, 10, 25] as const

// The original wind moved every flake in 60 small steps a second: add a pull to
// its speed, keep 0.9 of the sum, travel that far. This is the same path solved
// for any moment, so the vertex shader can place each flake by itself. No script
// runs per flake, nothing is uploaded, and it is even at every refresh rate.
const KEPT = .9, PULL = .00075, TURN = .2 / 60

// The sideways pull swings slowly. As a rotating arrow, the speed answers it with
// `answer`, and adding up that speed step by step gives `sum`.
type Arrow = readonly [number, number]
const times = (a: Arrow, b: Arrow): Arrow => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
const across = 1 - KEPT * Math.cos(TURN), along = KEPT * Math.sin(TURN), length = across * across + along * along
const answer: Arrow = [KEPT * across / length, -KEPT * along / length]
const sum: Arrow = [.5, -.5 / Math.tan(TURN / 2)]
const swing = times(answer, sum), started = times(answer, [sum[0] + 9, sum[1]])
export const WIND_SWAY = PULL * Math.hypot(...swing)

/** At any time: start + drift * time, and across WIND_SWAY * sin(time * .2 + phase) more, wrapped to the bounds. */
export function windFlake(x: number, y: number, z: number, seed: number) {
  const phase = seed * 15.6547
  const pull = [Math.sign(seed - .5) * 2 * PULL + .0025, -.004 * (.5 + .3 * ((seed * 31.342) % 1)), .0025]
  // Flakes start at rest, which leaves them this far behind for good.
  const behind = PULL * (started[1] * Math.cos(phase) + started[0] * Math.sin(phase))
  return {
    start: [x - pull[0] * 81 - behind, y - pull[1] * 81, z - pull[2] * 81],
    drift: pull.map(value => value * 9 * 60),
    phase: phase + Math.atan2(swing[1], swing[0]),
  }
}
