'use client'

import { portfolioAudio } from './audio-engine'
import { useSoundState, useSoundscape } from './use-soundscape'

export function SoundToggle() {
  const audioState = useSoundscape()
  const sound = audioState.playing
  return <button className="sound-toggle" onClick={() => void portfolioAudio.toggle()} aria-pressed={sound} aria-busy={audioState.loading} aria-label={sound ? 'Mute all sounds' : 'Enable scene sounds and music'} data-sound="short" data-glitch-trigger>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M11 4 5 9H2v6h3l6 5V4Z" />{sound ? <><path d="M15 8c2 2 2 6 0 8M18 5c4 4 4 10 0 14" /></> : <path d="m16 9 6 6m0-6-6 6" />}</svg>
    <span>Sound: {audioState.blocked ? 'Enable' : audioState.loading && !sound ? 'Loading' : sound ? 'On' : 'Off'}</span>
  </button>
}

export function SoundStatus() {
  const { failed, blocked } = useSoundState()
  return <span className="sr-only" role="status">{failed ? 'Some sounds could not load. Toggle sound to retry.' : blocked ? 'Your browser requires a click or tap to start sound.' : ''}</span>
}
