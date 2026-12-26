// Pixels of native scroll from the start of the journey to its end.
//
// Phones slide their address bar away while the page scrolls, so the visible
// height changes in the middle of a swipe. #webgl is as tall as the screen gets
// (100lvh). Measuring against it keeps this distance, and the canvas, unchanged.
export function journeyDistance() {
  const height = (selector: string) => document.querySelector<HTMLElement>(selector)?.offsetHeight ?? window.innerHeight
  return Math.max(1, height('.journey-track') - height('#webgl'))
}
