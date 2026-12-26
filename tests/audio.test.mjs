import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const modules = new Map()
async function load(name) {
  if (modules.has(name)) return modules.get(name)
  const source = await readFile(new URL(`../components/polar/${name}.ts`, import.meta.url), 'utf8')
  let code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  for (const match of [...code.matchAll(/from '\.\/([^']+)'/g)]) code = code.replace(match[0], `from '${await load(match[1])}'`)
  const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  modules.set(name, url)
  return url
}
const { AUDIO_TRACKS } = await import(await load('audio-manifest'))
const { audioMix } = await import(await load('audio-mix'))
const { PortfolioAudio } = await import(await load('audio-engine'))
const { glitchEnvelope } = await import(await load('glitch-motion'))

test('the complete reference manifest points to local Ogg files', async () => {
  assert.equal(Object.keys(AUDIO_TRACKS).length, 18)
  for (const track of Object.values(AUDIO_TRACKS)) {
    const bytes = await readFile(new URL(`../public/audio/${track.file}.ogg`, import.meta.url))
    assert.equal(bytes.toString('ascii', 0, 4), 'OggS')
  }
})

test('scene audio stays bounded, reversible, and continuous at the loop seam', () => {
  for (let progress = 0; progress <= 10; progress += .01) {
    for (const level of Object.values(audioMix(progress, 10, 10, 10))) assert(level >= 0 && level <= 1)
  }
  assert.deepEqual(audioMix(0), audioMix(10))
  assert.equal(audioMix(2, 1).wind, 0)
  assert.equal(audioMix(2, 1).shard, .5)
  assert.equal(audioMix(7.5, 1, 1).shard, 0)
  assert.equal(audioMix(7.5, 1, 1).particles, .25)
  assert.equal(audioMix(0, 1, 1).portals, 0)
})

test('detail glitch bursts start and finish quietly and cannot remain active', () => {
  for (const duration of [.9, .95]) {
    assert.equal(glitchEnvelope(-1, duration), 0)
    assert.equal(glitchEnvelope(0, duration), 0)
    assert.equal(glitchEnvelope(duration, duration), 0)
    assert.equal(glitchEnvelope(Infinity, duration), 0)
    for (let t = .001; t < duration; t += .001) {
      assert(glitchEnvelope(t, duration) <= .65)
      assert(Math.abs(glitchEnvelope(t, duration) - glitchEnvelope(duration - t, duration)) < 1e-10)
    }
  }
})

test('audio defaults on, reuses loops, throttles beeps, mutes cues, and retries missing files', async () => {
  const originalFetch = globalThis.fetch, originalContext = globalThis.AudioContext, originalDocument = globalThis.document
  const contexts = [], requests = [], automation = []
  let fail = true, autoplayBlocked = true, unpacking = 0, together = 0, loading = 0, atOnce = 0
  class FakeContext {
    currentTime = 1
    state = 'suspended'
    destination = {}
    sources = []
    constructor() { contexts.push(this) }
    createGain() { return { gain: { value: 0, setTargetAtTime(value) { this.value = value; automation.push(value) } }, connect() {}, disconnect() {} } }
    createBufferSource() {
      const source = { loop: false, connect() {}, disconnect() {}, start() { this.started = true }, stop() { this.stopped = true } }
      this.sources.push(source); return source
    }
    resume() { if (autoplayBlocked) return new Promise(() => {}); this.state = 'running'; return Promise.resolve() }
    async suspend() { this.state = 'suspended' }
    async close() { this.state = 'closed' }
    async decodeAudioData() {
      together = Math.max(together, ++unpacking)
      await new Promise(resolve => setImmediate(resolve))
      unpacking--; return {}
    }
  }
  globalThis.AudioContext = FakeContext
  globalThis.document = { hidden: false }
  globalThis.fetch = async (url, { priority }) => {
    requests.push(url); assert.equal(priority, 'low', 'The scene is loaded first')
    atOnce = Math.max(atOnce, ++loading)
    await new Promise(resolve => setImmediate(resolve))
    loading--
    return { ok: !(fail && url.endsWith('logo.ogg')), status: 404, arrayBuffer: async () => new ArrayBuffer(8) }
  }
  const audio = new PortfolioAudio()
  try {
    audio.cue('logo'); audio.update(2, 1 / 60)
    assert.equal(contexts.length, 0); assert.equal(requests.length, 0)
    assert.equal(audio.snapshot().enabled,true)
    await Promise.race([audio.enable(), new Promise((_,reject)=>setTimeout(()=>reject(new Error('Loading waited for autoplay permission')),2000))])
    assert.equal(audio.snapshot().failed, true)
    assert.equal(together, 1, 'Recordings are unpacked one at a time')
    assert.equal(atOnce, 2, 'Sound leaves the connection to the scene')
    const context = contexts[0]
    assert.equal(context.state, 'suspended', 'Blocked autoplay must not prevent decoding')
    assert.equal(audio.snapshot().loading, false)
    assert.equal(audio.snapshot().playing, false, 'Suspended autoplay must not claim to be audible')
    assert.equal(audio.snapshot().blocked, true)
    autoplayBlocked = false; await audio.toggle()
    assert.equal(context.state, 'running', 'A normal gesture resumes the existing context')
    assert.equal(audio.snapshot().playing, true, 'The sound button enables blocked sound rather than muting it')
    assert.equal(audio.snapshot().blocked, false)
    assert.equal(context.sources.filter(source => source.loop).length, 7)
    audio.update(0,1)
    const unchangedMix=automation.length
    for(let frame=0;frame<120;frame++)audio.update(0,1/60)
    assert.equal(automation.length,unchangedMix,'An unchanged mix leaves existing ramps running')
    audio.update(7,1)
    assert(automation.length>unchangedMix,'Entering a new scene updates its audio mix')
    const count = context.sources.length
    audio.cue('beeps'); audio.cue('beeps2')
    assert.equal(context.sources.length, count + 1, 'All beep variants share one cooldown')
    audio.detail(true)
    await audio.toggle()
    context.state = 'suspended'; audio.unlock()
    assert.equal(context.state, 'suspended', 'A gesture cannot undo an explicit mute')
    const muted = context.sources.length
    audio.cue('long')
    await new Promise(resolve => setTimeout(resolve, 800))
    assert.equal(context.sources.length, muted, 'Mute cancels delayed detail cues')
    fail = false
    await audio.toggle()
    assert.equal(audio.snapshot().failed, false)
    assert.equal(requests.filter(url=>url.endsWith('logo.ogg')).length, 3, 'Each retry fetches the missing recording')
    assert.equal(requests.filter(url=>!url.endsWith('logo.ogg')).length, 17, 'Retries reuse every successfully decoded recording')
    assert.equal(context.sources.filter(source => source.loop).length, 7)
    document.hidden = true; audio.visibility(); await Promise.resolve()
    assert.equal(context.state, 'suspended')
    audio.dispose()
    assert.equal(context.state, 'closed')
    assert(context.sources.every(source => source.stopped))
  } finally {
    audio.dispose()
    globalThis.fetch = originalFetch; globalThis.AudioContext = originalContext; globalThis.document = originalDocument
  }
})
