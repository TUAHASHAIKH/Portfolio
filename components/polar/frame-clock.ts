import type { Clock } from 'three'

// useFrame measures each step with performance.now() when its callback starts.
// Input handlers run first, so that moment drifts by milliseconds while the
// screen refreshes evenly, and even motion drawn at uneven steps judders.
// Browsers give every frame callback the time of its refresh: step by that.
export function followDisplay(clock: Clock, eachFrame: (callback: (time: number) => void) => () => void) {
  let refresh = 0
  const { getDelta } = clock
  const stop = eachFrame(time => { refresh = time })
  clock.getDelta = () => {
    if (!clock.running) {
      if (clock.autoStart) clock.start()
      return 0
    }
    // A clock starts on performance.now(), later than the refresh of that frame.
    const delta = Math.max(0, refresh - clock.oldTime) / 1000
    if (refresh) clock.oldTime = refresh
    clock.elapsedTime += delta
    return delta
  }
  return () => { stop(); clock.getDelta = getDelta }
}
