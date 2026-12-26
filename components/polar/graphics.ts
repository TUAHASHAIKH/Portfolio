// Whether this browser has WebGL 2, and gives it to this page. After its graphics
// process died, a browser refuses new contexts for a while.
export function hasGraphics() {
  const context = document.createElement('canvas').getContext('webgl2')
  context?.getExtension('WEBGL_lose_context')?.loseContext()
  return Boolean(context)
}
