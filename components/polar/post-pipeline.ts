import * as THREE from 'three'
import { night } from './theme-uniform'
import { resolution } from './resolution'
import { compileForTarget, passGeometry } from './shader-preparation'
import { directPasses, type Pass } from './direct-passes'

// Every full-screen pass reads and writes the whole HDR image, which is what an
// integrated or phone GPU runs out of first. Grading, bloom, frost and the
// display conversion usually look at one point of the image, so they run together
// in a single pass that writes straight to the canvas. Effects that gather several
// points still filter the graded image, so only those use an intermediate buffer.
const vertexShader = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}'

// The scene may cover only the lower left of its buffers (see resolution.ts).
// Never let filtering reach the unused texels beside it.
const covered = `
  uniform vec4 area;
  vec2 within(vec2 uv){return min(uv*area.xy,area.zw);}`

// Grade in display space, bloom in linear light, then convert once for the screen.
const develop = `
  uniform highp sampler3D grade;
  uniform highp sampler3D crystalGrade;
  uniform float night;
  uniform float crystalMix;
  uniform float ringMix;
  vec3 lookup(vec3 point){
    vec3 at=(point+.5)/32.,tone;
    // At either end of the blend only one table contributes.
    if(crystalMix<=0.)tone=texture(grade,at).rgb;
    else if(crystalMix>=1.)tone=texture(crystalGrade,at).rgb;
    else tone=mix(texture(grade,at).rgb,texture(crystalGrade,at).rgb,crystalMix);
    return tone;
  }
  vec3 interpolateGrade(vec3 color){
    vec3 point=clamp(color,0.,1.)*31.;
    vec3 base=floor(point), weights=fract(point);
    mat3 axes=mat3(1.);
    float temporary;vec3 axis;
    if(weights.x<weights.y){temporary=weights.x;weights.x=weights.y;weights.y=temporary;axis=axes[0];axes[0]=axes[1];axes[1]=axis;}
    if(weights.y<weights.z){temporary=weights.y;weights.y=weights.z;weights.z=temporary;axis=axes[1];axes[1]=axes[2];axes[2]=axis;}
    if(weights.x<weights.y){temporary=weights.x;weights.x=weights.y;weights.y=temporary;axis=axes[0];axes[0]=axes[1];axes[1]=axis;}
    return lookup(base)*(1.-weights.x)+lookup(base+axes[0])*(weights.x-weights.y)+lookup(base+axes[0]+axes[1])*(weights.y-weights.z)+lookup(base+1.)*weights.z;
  }
  vec3 daylight(vec3 bounded){
    // Bound ring highlights before bloom, as the reference LUT does,
    // while preserving the established grey ring palette.
    if(ringMix>=1.)return bounded;
    vec3 color=mix(bounded*12.92,1.055*pow(bounded,vec3(1./2.4))-.055,step(vec3(.0031308),bounded));
    color=interpolateGrade(color);
    color=mix(color/12.92,pow((color+.055)/1.055,vec3(2.4)),step(vec3(.04045),color));
    return mix(color,bounded,ringMix);
  }
  vec3 develop(vec3 original){
    // Full night keeps the rendered palette, so none of this applies.
    return night>=1.?original:mix(daylight(clamp(original,0.,1.)),original,night);
  }`

const presentShader = `
  uniform sampler2D source;
  uniform sampler2D bloom;
  uniform sampler2D blocks;
  uniform sampler2D blue;
  uniform sampler2D squares;
  uniform float distortion;
  uniform float curtain;
  uniform float glitch;
  uniform float glitchSeed;
  uniform float frost;
  uniform float frostAmount;
  uniform float time;
  uniform float aspect;
  varying vec2 vUv;
  ${covered}
  ${develop}
  vec3 image(vec2 uv){
    #ifdef GATHER
      return texture2D(source,within(uv)).rgb;
    #else
      return develop(texture2D(source,within(uv)).rgb)+texture2D(bloom,uv).rgb;
    #endif
  }
  #ifdef DISTORT
  float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
  vec3 distort(vec2 uv){
    vec2 direction=uv-vec2(.5,.49);
    float intensity=distortion*(curtain>0.?1.-smoothstep(.03,.45,abs(uv.y-curtain)):1.);
    float tear=0.;
    if(glitch>0.){
      float block=texture2D(blocks,uv*vec2(.55,2.2)+vec2(glitchSeed,glitchSeed*.37)).g;
      tear=(block*2.-1.)*step(.55,block)*glitch;
    }
    uv+=direction*hash(floor(uv*vec2(140.,85.)))*intensity*.018;
    uv.x+=tear*.009;
    vec2 stride=direction*intensity*.008;
    vec3 color=vec3(0.);
    if(tear!=0.){
      vec2 split=stride+vec2(tear*.0012,0.);
      for(int i=0;i<8;i++){
        vec2 at=uv-stride*float(i);
        color+=vec3(image(at+split).r,image(at).g,image(at-split).b)/8.;
      }
    }else if(intensity>0.){
      // Red, green and blue walk the same line one step apart, so ten
      // samples give exactly the sums that used to take twenty-four.
      vec3 lead=image(uv+stride),origin=image(uv);
      color=vec3(lead.r+origin.r,origin.g,0.);
      for(int i=1;i<7;i++)color+=image(uv-stride*float(i));
      vec3 seventh=image(uv-stride*7.);
      color+=vec3(0.,seventh.g,seventh.b+image(uv-stride*8.).b);
      color/=8.;
    }else color=image(uv);
    return mix(color,vec3(.36,.39,.46),intensity*.14);
  }
  #endif
  #ifdef DISTORT
    #define VIEW distort
  #else
    #define VIEW image
  #endif
  void main(){
    #ifdef FROST
      vec3 color;
      float grain=texture2D(blue,gl_FragCoord.xy/128.+fract(time*.13)).r;
      if(frostAmount>0.){
        vec2 p=vUv-.5;p.x*=aspect;
        float angle=(grain-.5)*.3*frostAmount;
        p=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*p;
        p.x/=aspect;vec2 uv=p+.5;
        float tile=texture2D(squares,vUv*2.+floor(time*.7)*.13).g;uv+=(tile-.5)*frostAmount*.014;
        vec2 split=(uv-.5)*frostAmount*.006;
        color=vec3(VIEW(uv+split).r,VIEW(uv).g,VIEW(uv-split).b);
      }else color=VIEW(vUv);
      float glare=pow(vUv.x*vUv.y,2.)*(sin(vUv.x*3.+vUv.y*2.+time*.2)*.4+.4);
      color+=vec3(.8,.9,1.)*glare*grain*.35*frost;
      color+=(grain-.5)*.006*frost;
    #else
      vec3 color=VIEW(vUv);
    #endif
    gl_FragColor=vec4(color,1.);
    #include <colorspace_fragment>
  }`

const BLOOM_RADIUS = .55, BLOOM_THRESHOLD = .9
const KERNELS = [6, 10, 14, 18, 22]
const WEIGHTS = [1, .8, .6, .4, .2].map(factor => THREE.MathUtils.lerp(factor, 1.2 - factor, BLOOM_RADIUS))

// Three's Unreal bloom blur: adjacent taps merged into single filtered fetches.
function blurMaterial(radius: number) {
  const sigma = radius / 3
  const gaussian = (i: number) => i < radius ? .39894 * Math.exp(-.5 * i * i / (sigma * sigma)) / sigma : 0
  let taps = ''
  for (let i = 1; i < radius; i += 2) {
    const near = gaussian(i), far = gaussian(i + 1), weight = near + far
    const offset = ((i * near + (i + 1) * far) / weight).toFixed(8)
    taps += `sum+=(texture2D(source,vUv+stride*${offset}).rgb+texture2D(source,vUv-stride*${offset}).rgb)*${weight.toFixed(8)};`
  }
  return new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, vertexShader,
    uniforms: { source: { value: null }, stride: { value: new THREE.Vector2() } },
    fragmentShader: `uniform sampler2D source;uniform vec2 stride;varying vec2 vUv;
      void main(){vec3 sum=texture2D(source,vUv).rgb*${gaussian(0).toFixed(8)};${taps}gl_FragColor=vec4(sum,1.);}`,
  })
}

const target = (depthBuffer = false) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer })

export type PostFrame = {
  crystalGrade: THREE.Texture; crystalMix: number; ringMix: number; bloom: number
  distortion: number; curtain: number; glitch: number; glitchSeed: number; blocks: THREE.Texture
  frost: number; frostAmount: number; blue: THREE.Texture; squares: THREE.Texture; time: number; aspect: number
}

export class PostPipeline {
  private image = target(true)
  private developed = target()
  private bright = target()
  private horizontal = KERNELS.map(() => target())
  private vertical = KERNELS.map(() => target())
  private geometry = passGeometry()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private passes = new THREE.Scene()
  private spread: (Pass & { mesh: THREE.Mesh })[] = []
  private spreadDirectly: (() => void) | null = null
  private developPass: THREE.Mesh
  private presentPass: THREE.Mesh
  private scale = 1
  private area = { value: new THREE.Vector4(1, 1, 1, 1) }
  private grading: Record<string, THREE.IUniform>
  private present: Record<string, THREE.IUniform>
  private brightMaterial: THREE.ShaderMaterial
  private blurs = KERNELS.map(radius => [blurMaterial(radius), blurMaterial(radius)])
  private combineMaterial: THREE.ShaderMaterial
  private developMaterial: THREE.ShaderMaterial
  private presents: THREE.ShaderMaterial[]

  constructor(grade: THREE.Texture, noise: THREE.Texture) {
    const material = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string, defines: Record<string, string> = {}) =>
      new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, defines, uniforms, vertexShader, fragmentShader })
    this.grading = { night, grade: { value: grade }, crystalGrade: { value: grade }, crystalMix: { value: 0 }, ringMix: { value: 0 } }
    this.brightMaterial = material({ ...this.grading, area: this.area, source: { value: this.image.texture } }, `${covered}${develop}
      uniform sampler2D source;varying vec2 vUv;
      vec3 bounded(ivec2 at,ivec2 last){return clamp(texelFetch(source,clamp(at,ivec2(0),last),0).rgb,0.,1.);}
      vec3 boundedAverage(){
        // Grading bounds each pixel before bloom averages its neighbours. Keep
        // that order, or one bright grain would spread more light than it has.
        vec2 extent=floor(vec2(textureSize(source,0))*area.xy+.5),at=vUv*extent-.5,f=fract(at);
        ivec2 i=ivec2(floor(at)),last=ivec2(extent)-1;
        return mix(mix(bounded(i,last),bounded(i+ivec2(1,0),last),f.x),mix(bounded(i+ivec2(0,1),last),bounded(i+1,last),f.x),f.y);
      }
      void main(){vec3 color=texture2D(source,within(vUv)).rgb;
        if(night<1.)color=mix(daylight(boundedAverage()),color,night);
        gl_FragColor=vec4(color,1.)*smoothstep(${BLOOM_THRESHOLD},${BLOOM_THRESHOLD}+.01,luminance(color));}`)
    this.combineMaterial = material({
      strength: { value: .14 },
      ...Object.fromEntries(this.vertical.map((level, index) => [`level${index}`, { value: level.texture }])),
    }, `uniform float strength;${KERNELS.map((_, index) => `uniform sampler2D level${index};`).join('')}varying vec2 vUv;
      void main(){gl_FragColor=vec4(3.*strength*(${WEIGHTS.map((weight, index) => `${weight.toFixed(6)}*texture2D(level${index},vUv).rgb`).join('+')}),1.);}`)
    this.developMaterial = material({ ...this.grading, area: this.area, source: { value: this.image.texture }, bloom: { value: this.horizontal[0].texture } }, `${covered}${develop}
      uniform sampler2D source;uniform sampler2D bloom;varying vec2 vUv;
      void main(){gl_FragColor=vec4(develop(texture2D(source,within(vUv)).rgb)+texture2D(bloom,vUv).rgb,1.);}`)
    this.present = {
      ...this.grading, area: this.area, source: { value: this.image.texture }, bloom: { value: this.horizontal[0].texture },
      blocks: { value: noise }, blue: { value: noise }, squares: { value: noise },
      distortion: { value: 0 }, curtain: { value: 0 }, glitch: { value: 0 }, glitchSeed: { value: 0 },
      frost: { value: 0 }, frostAmount: { value: 0 }, time: { value: 0 }, aspect: { value: 1 },
    }
    this.presents = [[], ['FROST'], ['GATHER', 'FROST'], ['GATHER', 'DISTORT'], ['GATHER', 'DISTORT', 'FROST']]
      .map(flags => material(this.present, presentShader, Object.fromEntries(flags.map(flag => [flag, '']))))

    this.passes.matrixWorldAutoUpdate = false
    this.pass(this.brightMaterial, this.bright).onAfterRender = () => this.spreadDirectly?.()
    const spread = (material: THREE.ShaderMaterial, destination: THREE.WebGLRenderTarget) => this.spread.push({ material, destination, mesh: this.pass(material, destination) })
    this.blurs.forEach(([across, down], level) => {
      across.uniforms.source.value = (level ? this.vertical[level - 1] : this.bright).texture
      down.uniforms.source.value = this.horizontal[level].texture
      spread(across, this.horizontal[level])
      spread(down, this.vertical[level])
    })
    // Nothing reads the first half-blur any more by then, so it can hold the sum.
    spread(this.combineMaterial, this.horizontal[0])
    this.developPass = this.pass(this.developMaterial, this.developed)
    this.presentPass = this.pass(this.presents[0], null)
  }

  // Preparing three to render costs more script than a full-screen triangle does.
  // The passes therefore share one render call, and each picks its own destination.
  private pass(material: THREE.Material, destination: THREE.WebGLRenderTarget | null) {
    const mesh = new THREE.Mesh(this.geometry, material)
    mesh.frustumCulled = false
    mesh.renderOrder = this.passes.children.length
    mesh.onBeforeRender = renderer => {
      renderer.setRenderTarget(destination)
      // Tells tile-based phone GPUs not to reload what is about to be overwritten.
      if (destination) renderer.clear(true, false, false)
    }
    this.passes.add(mesh)
    return mesh
  }

  setSize(renderer: THREE.WebGLRenderer, width: number, height: number) {
    this.image.setSize(width, height)
    this.developed.setSize(width, height)
    let x = Math.round(width / 2), y = Math.round(height / 2)
    this.bright.setSize(x, y)
    for (let level = 0; level < KERNELS.length; level++) {
      this.horizontal[level].setSize(x, y)
      this.vertical[level].setSize(x, y)
      const [across, down] = this.blurs[level]
      across.uniforms.stride.value.set(1 / x, 0); down.uniforms.stride.value.set(0, 1 / y)
      x = Math.max(1, Math.round(x / 2)); y = Math.max(1, Math.round(y / 2))
    }
    this.cover(this.scale)
    // Three makes new buffers for the new size, so it has to draw the next frame.
    this.spreadDirectly = null
    // Only some frames use this one. Create it now rather than on the first of them.
    renderer.initRenderTarget(this.developed)
  }

  // Resizing a target resets its viewport, so this follows every setSize too.
  private cover(scale: number) {
    const { width, height } = this.image, x = Math.max(1, Math.floor(width * scale)), y = Math.max(1, Math.floor(height * scale))
    this.scale = scale
    for (const target of [this.image, this.developed]) target.viewport.set(0, 0, x, y)
    this.area.value.set(x / width, y / height, (x - .5) / width, (y - .5) / height)
  }

  // Link every variant against its real destination before the first visible
  // frame, so neither the opening image nor a later scroll gesture waits on one.
  async prepare(renderer: THREE.WebGLRenderer) {
    const group = (materials: THREE.Material[]) => {
      const scene = new THREE.Scene()
      for (const material of materials) scene.add(new THREE.Mesh(this.geometry, material))
      return scene
    }
    await Promise.all([
      compileForTarget(renderer, group([this.brightMaterial, ...this.blurs.flat(), this.combineMaterial, this.developMaterial]), this.camera, this.bright),
      compileForTarget(renderer, group(this.presents), this.camera, null),
    ])
    // Some drivers finish a program only when it is first drawn. Touch one pixel
    // of the still-hidden canvas with each variant rather than do that mid-scroll.
    const previous = renderer.getRenderTarget(), autoClear = renderer.autoClear
    const scissor = renderer.getScissor(new THREE.Vector4()), scissorTest = renderer.getScissorTest()
    try {
      renderer.autoClear = false
      renderer.setScissor(0, 0, 1, 1); renderer.setScissorTest(true)
      for (const material of this.presents) { this.presentPass.material = material; renderer.render(this.presentPass, this.camera) }
    } finally {
      renderer.setScissor(scissor); renderer.setScissorTest(scissorTest)
      renderer.autoClear = autoClear; renderer.setRenderTarget(previous)
    }
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, frame: PostFrame) {
    const previous = renderer.getRenderTarget(), autoClear = renderer.autoClear
    const { grading, present } = this
    if (this.scale !== resolution.scale) this.cover(resolution.scale)
    grading.crystalGrade.value = frame.crystalGrade
    grading.crystalMix.value = frame.crystalMix
    grading.ringMix.value = frame.ringMix
    this.combineMaterial.uniforms.strength.value = frame.bloom
    for (const key of ['distortion', 'curtain', 'glitch', 'glitchSeed', 'blocks', 'frost', 'frostAmount', 'blue', 'squares', 'time', 'aspect'] as const) present[key].value = frame[key]
    try {
      renderer.setRenderTarget(this.image)
      renderer.render(scene, camera)
      // Nothing reads scene depth after this point, so phones need not store it.
      const gl = renderer.getContext() as WebGL2RenderingContext
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT])
      renderer.autoClear = false
      const distorted = frame.distortion > .001 || frame.glitch > .001, frosted = frame.frost > .001
      // Undistorted night frames need no grade, so frost can filter them directly.
      const gather = distorted || frosted && frame.frostAmount > 0 && night.value < 1
      this.developPass.visible = gather
      present.source.value = gather ? this.developed.texture : this.image.texture
      const [plain, frost, frostGather, distort, distortFrost] = this.presents
      this.presentPass.material = distorted ? frosted ? distortFrost : distort : !frosted ? plain : gather ? frostGather : frost
      for (const { mesh } of this.spread) mesh.visible = !this.spreadDirectly
      renderer.render(this.passes, this.camera)
      this.spreadDirectly ||= directPasses(renderer, this.brightMaterial, this.spread)
    } finally {
      renderer.autoClear = autoClear
      renderer.setRenderTarget(previous)
    }
  }

  dispose() {
    for (const item of [this.image, this.developed, this.bright, ...this.horizontal, ...this.vertical, this.brightMaterial, this.combineMaterial, this.developMaterial, ...this.blurs.flat(), ...this.presents, this.geometry]) item.dispose()
  }
}
