// A phone loses its connection in a lift, or has no memory to spare for a moment.
// Scrolling waits for what is loading, so one failure must not lock a visitor out.
export async function keepTrying<T>(attempt: () => Promise<T>, failed: (error: unknown, times: number) => void, stopped = () => false) {
  for (let times = 1; ; times++) {
    try { return await attempt() } catch (error) {
      if (stopped()) return
      failed(error, times)
    }
    await pause(Math.min(1000 * 2 ** (times - 1), 15000))
    if (stopped()) return
  }
}

// Shorter if the connection returns.
const pause = (time: number) => new Promise<void>(resolve => {
  const end = () => { clearTimeout(timer); window.removeEventListener('online', end); resolve() }
  const timer = setTimeout(end, time)
  window.addEventListener('online', end)
})

// A worker that has no memory left to start never says so, and three waits for its
// answer for ever. This gives up on all of them once none has answered for a while.
// Time in the background does not count, because workers are held up there as well.
export function patience(seconds = 30) {
  const waiting = new Set<(reason: Error) => void>()
  let quiet = 0, clock: ReturnType<typeof setTimeout> | undefined
  const tick = () => {
    if (!document.hidden) quiet++
    clock = quiet < seconds ? setTimeout(tick, 1000) : undefined
    if (clock !== undefined) return
    for (const giveUp of waiting) giveUp(new Error('A worker stopped answering'))
    waiting.clear()
  }
  return <T>(answer: Promise<T>) => new Promise<T>((resolve, reject) => {
    if (!waiting.size) quiet = 0
    waiting.add(reject)
    clock ??= setTimeout(tick, 1000)
    const answered = () => { quiet = 0; if (waiting.delete(reject) && !waiting.size) { clearTimeout(clock); clock = undefined } }
    answer.then(value => { answered(); resolve(value) }, error => { answered(); reject(error) })
  })
}
