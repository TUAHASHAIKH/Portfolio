// Keep the last painted scene on screen until its successor has uploaded its
// textures and shaders. Preserve the requested target so scrolling can resume.
export function readyJourneyTarget(target: number, hero: boolean, crystals: boolean, rings: boolean) {
  if (!hero) return 0
  if (!crystals) return Math.min(target, .02)
  if (!rings) return Math.min(target, 3.25)
  return target
}

type Section = 'crystal' | 'rings'
const TRIES = 4

// Loading goes on trying by itself (see keep-trying.ts). After a few failures the
// journey no longer waits for this section, so that visitors get to all the others.
export const sectionFailed = (section: Section) => (error: unknown, times: number) => {
  if (times !== TRIES) { console.warn(`Loading the ${section} section, try ${times}:`, error); return }
  console.error(`The ${section} section could not load:`, error)
  document.querySelector('#app')?.setAttribute(`data-${section}-error`, 'true')
  window.dispatchEvent(new Event('portfolio:section-missing'))
}

// Ready, or not waited for any longer.
export const isSettled = (app: HTMLElement | null | undefined, section: Section) =>
  app?.dataset[`${section}Ready`] === 'true' || app?.dataset[`${section}Error`] === 'true'

export function sectionReady(app: Element | null, section: Section) {
  app?.setAttribute(`data-${section}-ready`, 'true')
  app?.removeAttribute(`data-${section}-error`)
}
