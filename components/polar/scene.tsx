'use client'

import { night } from './theme-uniform'
import { ThemeLighting } from './theme-lighting'
import { celestial } from './celestial'
import { skyUniforms } from './sky-motion'
import { bakeSkyLattice } from './sky-lattice'
import { addEffect, Canvas, events, useFrame, useThree } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import { Component, lazy, startTransition, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { loadPolarAssets, type PolarAssets } from './assets'
import { liftLandscape, makeTerrainMaterial, surfaceVertex } from './materials'
import { makeIceBatch } from './ice-batch'
import { compileForTarget } from './shader-preparation'
import { PostPipeline } from './post-pipeline'
import { adaptResolution, drawnRatio, frameBudget, gpuDeadline, recordGpu, resolution } from './resolution'
import { isSettled, readyJourneyTarget, sectionFailed } from './scene-readiness'
import { keepTrying } from './keep-trying'
import { closeDecoders } from './asset-decoders'
import { hasGraphics } from './graphics'
import { followDisplay } from './frame-clock'
import { Measurements } from './measurements'
import { Wind } from './wind'
import { Assembly } from './assembly'
import { advanceLanding, landingPose } from './landing-motion'
import { ringJourney } from './ring-journey'
import { advanceJourney, forwardAtBoundary, reverseAtBoundary } from './journey-motion'
import { portfolioAudio } from './audio-engine'
import { socialMasks } from './social-links'
import { rehearseParticles } from './particle-simulation'
import { glitchEnvelope } from './glitch-motion'
import { ease, range, curtainHeight, returnProgress, returnChoreography, landscapeTravel, journeyView, crystalJourney, crystalCenter, isCrystalKind, CRYSTAL_KINDS, JOURNEY_END, type Journey } from './journey'

// By default every wheel notch also tests each triangle under the pointer. No
// object here listens for the wheel, so scrolling must not pay for that.
const pointerEvents: typeof events = store => {
  const manager = events(store), { onWheel: _, ...handlers } = manager.handlers!
  return { ...manager, handlers: handlers as typeof manager.handlers }
}

type Motion = { fast: number; slow: number }
// Their code is asked for twice, but must only be looked for once.
let crystalModule: Promise<typeof import('./crystal') | undefined> | undefined
let ringModule: Promise<typeof import('./rings') | undefined> | undefined
const crystalCode = () => crystalModule ??= keepTrying(() => import('./crystal'), sectionFailed('crystal'))
const ringCode = () => ringModule ??= keepTrying(() => import('./rings'), sectionFailed('rings'))
const Crystal = lazy(() => crystalCode().then(module => ({ default: module!.Crystal })))
const Rings = lazy(() => ringCode().then(module => ({ default: module!.Rings })))
const radians = (degrees: number) => degrees * Math.PI / 180
// Convert the reference's 60 Hz interpolation coefficients into per-second rates.
const pointerResponse = -60 * Math.log(1 - .05)
const blockResponse = -60 * Math.log(1 - .06)
// The reference settles at .495 of its 21-second landscape timeline. Its
// constructor camera (-14, 4, 14) is only a starting pose, not the resting view.
const heroPosition = [-13.4852, 2.6537, 14.4261] as const
const heroTargetY = 1.239
const mountains = [
  { position: [59.53,-1,-11.84], scale: [4,3.14,4], rotation: [4.1,-42.8,5] },
  { position: [1,-2.21,-23], scale: [2,2,2], rotation: [3.5,30,0] },
  { position: [75,0,-90], scale: [8,8,8], rotation: [3.2,-16.7,-2.6] },
  { position: [250,11.33,-133], scale: [10,10,10], rotation: [13.2,20,5] },
  { position: [-25.22,-1.59,-53.05], scale: [2.5,2.5,2.5], rotation: [3.5,25,0] },
]
const terrain = [
  { position: [-3.76,-.58,12.5], scale: [.6,.6,.6], rotation: [-5.1,0,0] },
  { position: [-17.63,-.01,2], scale: [1,1,1], rotation: [2.7,.8,0] },
  { position: [3.12,-.75,-1.02], scale: [1.5,.66,1.5], rotation: [0,0,0] },
  { position: [6,.16,15.78], scale: [1,1,1], rotation: [1.1,0,7] },
  { position: [16.06,.34,4], scale: [1,1,1], rotation: [0,0,0] },
]
const tuple = (values: number[]) => values as [number, number, number]

function PostProcessing({ assets, journey, reduced, prepared, onReady }: { assets: PolarAssets; journey: React.RefObject<Journey>; reduced: boolean; prepared: React.RefObject<boolean>; onReady: () => void }) {
  const { gl, scene, camera, size, invalidate } = useThree()
  const dpr = useThree(state => state.viewport.dpr)
  const painted = useRef(false)
  const glitch = useRef({ started: -Infinity, duration: .9, seed: 0 })
  useEffect(() => {
    const transition = (event: Event) => {
      glitch.current = { started: performance.now() / 1000, duration: (event as CustomEvent<{ open: boolean }>).detail?.open ? .9 : .95, seed: Math.random() * 20 }
    }
    const stop = () => { glitch.current.started = -Infinity }
    window.addEventListener('portfolio:crystal-detail', transition)
    document.addEventListener('visibilitychange', stop)
    return () => {
      window.removeEventListener('portfolio:crystal-detail', transition)
      document.removeEventListener('visibilitychange', stop)
    }
  }, [])
  useEffect(() => { if (reduced) glitch.current.started = -Infinity }, [reduced])
  const pipeline = useMemo(() => ({ passes: new PostPipeline(assets.grade, assets.wind), time: 0, prepared: false }), [gl, scene, camera, assets.grade, assets.wind])
  const pipelineLifetime=useMemo(()=>({users:0,preparation:Promise.resolve()}),[pipeline])
  useEffect(() => {
    pipeline.passes.setSize(gl, Math.floor(size.width * dpr), Math.floor(size.height * dpr))
  }, [gl,pipeline,size.width,size.height,dpr])
  useEffect(() => {
    // Prepare the full pass chain, including bloom's five blur variants, before
    // linking any of it in a visible frame or under the first wheel gesture.
    let cancelled = false
    pipelineLifetime.preparation=pipeline.passes.prepare(gl).then(() => {
      if (cancelled) return
      pipeline.prepared = true
      invalidate(3)
    })
      .catch(error => { if (!cancelled) { console.error('Transition shader preparation:', error); pipeline.prepared = true; invalidate(3) } })
    return () => { cancelled = true }
  }, [gl, pipeline,pipelineLifetime,invalidate])
  useEffect(() => {
    pipelineLifetime.users++
    return()=>{pipelineLifetime.users--;void pipelineLifetime.preparation.then(()=>{
      if(pipelineLifetime.users!==0)return
      pipeline.passes.dispose()
    })}
  }, [pipeline,pipelineLifetime])
  useFrame((_, delta) => {
    if (!prepared.current || !pipeline.prepared) return
    const p = journey.current.value
    const rings = Number(scene.userData.ringOpacity || 0)
    const ringTone=rings*(1-ease(range(p,8.6,9.6)))
    if(!reduced)pipeline.time += Math.min(delta,.1)
    const elapsed = performance.now() / 1000 - glitch.current.started
    const glitchAmount = reduced ? 0 : glitchEnvelope(elapsed,glitch.current.duration)
    pipeline.passes.render(gl, scene, camera, {
      crystalGrade: scene.userData.crystalGrade || assets.grade,
      crystalMix: ease(range(p, .4, .9))*(1-ease(range(p,8.6,9.8))),
      ringMix: ringTone,
      // Keep the distant grains distinct. Broad, low-threshold bloom turns the
      // whole forming sculpture into a light source during the ring approach.
      bloom: THREE.MathUtils.lerp(.14,.18,ringTone),
      distortion: reduced ? 0 : journeyView(p).distortion,
      curtain: returnProgress(p),
      glitch: glitchAmount,
      glitchSeed: glitchAmount > 0 ? glitch.current.seed + Math.floor(elapsed / glitch.current.duration * 3) * .17 : 0,
      blocks: scene.userData.ringScroll || assets.wind,
      frost: rings,
      frostAmount: reduced ? 0 : Number(scene.userData.ringProximity || 0),
      blue: scene.userData.ringBlue || assets.wind,
      squares: scene.userData.ringScroll || assets.wind,
      time: pipeline.time,
      aspect: size.width / size.height,
    })
    if (!painted.current) {
      painted.current = true
      gl.domElement.closest('#app')?.setAttribute('data-hero-ready', 'true')
      onReady()
    }
  }, 1)
  return null
}

function Ice({ assets, cursor, engaged, reduced, intro, journey, lift }: { assets: PolarAssets; cursor: THREE.Vector3; engaged: React.RefObject<boolean>; reduced: boolean; intro: React.RefObject<number>; journey: React.RefObject<Journey>; lift: { value: number } }) {
  const idle=useRef(0)
  const outline=useRef<THREE.LineBasicMaterial>(null)
  const mesh = useRef<THREE.Mesh>(null)
  const batch = useMemo(() => makeIceBatch(assets), [assets])
  const resources = useMemo(() => assets.pieces.map(piece => {
    const { x, y, z } = piece.seed
    return {
      ...piece, transform: new THREE.Object3D(), motion: { fast: 0, slow: 0 } as Motion, bounce: { fast: 0, slow: 0 } as Motion, point: piece.center.clone(),
      anchored: THREE.MathUtils.smoothstep(piece.center.y, .45, .7), spread: THREE.MathUtils.lerp(.5, 2, z), phase: x * 12.342, turn: [y * 30, z * 30, x * 30],
    }
  }), [assets])
  useEffect(() => () => batch.dispose(), [batch])
  useFrame((_, frameDelta) => {
    const p=journey.current.value
    if (p >= .94 && p <= 8.6) return
    const delta = Math.min(frameDelta, .25)
    if(!reduced)idle.current+=delta
    const returning=returnChoreography(p)
    const hero=p>8.6?returnProgress(p):1-ease(range(p,.03,.65))
    const landing=landingPose(intro.current,reduced)
    if (mesh.current) mesh.current.visible = landing.iceVisible
    batch.material.uniforms.materialize.value = landing.iceReveal
    batch.material.uniforms.time.value = idle.current
    const arrival=landing.breathing
    if(outline.current){
      outline.current.opacity=p>8.6&&!reduced?returning.scatter*returning.arrival*.32:0
      outline.current.visible=outline.current.opacity>0||!landing.complete
    }
    const time=idle.current, swell=Math.cos(-time)*.5+.5
    // Every block eases by the same share of its remaining way, as damp() would.
    const bounceShare=1-Math.exp(-pointerResponse*delta), blockShare=1-Math.exp(-blockResponse*delta)
    const { lerp }=THREE.MathUtils
    resources.forEach((piece, index) => {
      const { transform: mesh, anchored, bounce, motion, turn }=piece
      // Reference motion: two intersecting waves open individual blocks, while
      // the cursor's local opening varies with each block's original random seed.
      const breathing=.2*(Math.sin(-time*2+piece.center.x)*.5+.5)*swell*piece.spread
      const hover=engaged.current?(1-THREE.MathUtils.smoothstep(piece.center.distanceTo(cursor),1,3))*(.5+.3*Math.sin(time+piece.phase)*piece.seed.y):0
      const opening=reduced?0:Math.max(breathing,hover)*hero*arrival
      const target=opening*anchored
      // Ground bounce follows the opening even on anchored bottom blocks.
      bounce.fast=reduced?0:lerp(bounce.fast,opening,bounceShare)
      bounce.slow=reduced?0:lerp(bounce.slow,bounce.fast,bounceShare)
      // Preserve the reference's two-stage easing without the previous extra slowdown.
      motion.fast=reduced?0:lerp(motion.fast,target,blockShare)
      motion.slow=reduced?0:lerp(motion.slow,motion.fast,blockShare)
      // Assembly is scroll-driven, so reversal retraces the same loose pieces
      // without waiting for the hover spring or replaying an intro timer.
      const assembly=p>8.6&&!reduced?returning.scatter*anchored*(.5+piece.seed.y*.15):0
      const amount = motion.slow+assembly
      mesh.position.copy(piece.center).addScaledVector(piece.center, amount)
      mesh.rotation.set(
        Math.cos(turn[0] + amount * 2) * amount * .5,
        Math.cos(turn[1] + amount * 2) * amount * .5,
        Math.cos(turn[2] + amount * 2) * amount * .5,
        'YZX',
      )
      mesh.updateMatrix()
      batch.write(index, mesh.matrix, amount, bounce.slow)
      piece.point.copy(mesh.position)
    })
    batch.texture.needsUpdate = true
  })
  return <group name="living-igloo">
    <lineSegments geometry={assets.introOutline} renderOrder={5} raycast={()=>{}}>
      <lineBasicMaterial ref={outline} transparent opacity={0} color="#dceaff" depthWrite={false} blending={THREE.AdditiveBlending} />
    </lineSegments>
    <mesh ref={mesh} geometry={batch.geometry} material={batch.material} frustumCulled={false} renderOrder={4} />
    <Measurements pieces={resources} cursor={cursor} reduced={reduced} lift={lift} journey={journey} />
  </group>
}

function World({ assets, onReady, reduced, journey }: { assets: PolarAssets; onReady: () => void; reduced: boolean; journey: React.RefObject<Journey> }) {
  const { gl, scene, camera, size, invalidate } = useThree()
  const prepared = useRef(false)
  const pointer = useMemo(() => new THREE.Vector2(), [])
  const landscape = useRef<THREE.Group>(null)
  const covered = useRef({ height: 0, box: new THREE.Vector4() })
  const lift = useMemo(()=>({ value: 0 }),[])
  const rayPointer = useMemo(()=>new THREE.Vector2(),[])
  const retreat = useMemo(() => new THREE.Vector3(), [])
  const orbit = useRef({ yaw: 0, pitch: 0 })
  const cameraTarget = useMemo(() => new THREE.Vector3(0, heroTargetY, 0), [])
  const cameraOffset = useMemo(() => new THREE.Vector3(), [])
  const cameraRight = useMemo(() => new THREE.Vector3(), [])
  const cameraUp = useMemo(() => new THREE.Vector3(), [])
  const worldUp = useMemo(() => new THREE.Vector3(0, 1, 0), [])
  const engaged = useRef(false)
  const windTime = useRef(0)
  const introTime = useRef(0)
  const [assembling, setAssembling] = useState(!reduced)
  const introCamera = useMemo(() => new THREE.Vector3(), [])
  const introTarget = useMemo(() => new THREE.Vector3(), [])
  const cursor = useMemo(() => new THREE.Vector3(0, 2, 0), [])
  const target = useMemo(() => new THREE.Vector3(), [])
  const plane = useMemo(() => new THREE.Plane(), [])
  const normal = useMemo(() => new THREE.Vector3(), [])
  const ray = useMemo(() => new THREE.Raycaster(), [])
  const surfaces = useMemo(() => ({
    ground: makeTerrainMaterial(assets.groundMap, { glow: assets.glow, wind: assets.wind, intro: assets }),
    mountain: makeTerrainMaterial(assets.mountainMap, { mountain: true, intro: assets }),
    terrain: makeTerrainMaterial(assets.terrainMap, { wind: assets.wind, intro: assets }),
    patch: makeTerrainMaterial(assets.terrainMap, { patch: true, wind: assets.wind, intro: assets }),
    // The individual terrain tiles feather to transparent at their edges.
    // A continuous snow bed closes those seams without changing the skyline.
    snowBed: new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { night, noise: { value: assets.wind }, introAlpha: { value: 0 } },
      vertexShader: surfaceVertex,
      fragmentShader: `uniform float night;uniform float introAlpha;uniform sampler2D noise;
        varying vec3 worldPoint;varying float viewDepth;
        void main(){
          if(night<.001)discard;
          float grain=texture2D(noise,worldPoint.xz*.035).r;
          float detail=texture2D(noise,worldPoint.xz*.19).r;
          vec3 snow=vec3(.024,.034,.052)*( .86+grain*.2+detail*.08);
          vec3 horizon=vec3(.026,.036,.052);
          snow=mix(snow,horizon,smoothstep(20.,140.,viewDepth));
          gl_FragColor=vec4(snow,night*introAlpha);
        }`,
    }),
    haze: new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { night, noise: { value: assets.wind }, time: { value: 0 }, introAlpha: { value: 0 } },
      vertexShader: surfaceVertex,
      fragmentShader: `
        uniform sampler2D noise;
        uniform float time;
        uniform float introAlpha;
        uniform float night;
        varying vec2 surfaceUv;
        varying vec3 worldPoint;
        void main(){
          vec2 uv=surfaceUv*vec2(2.,1.);
          float phase=worldPoint.x > 6. ? .914 : 0.;
          vec2 drift=vec2(-time*.15-phase,time*.06);
          float wisps=texture2D(noise,uv+drift).r*texture2D(noise,uv*1.25+vec2(drift.x,.75)).r;
          wisps*=texture2D(noise,uv*.5+vec2(drift.x,-time*.0525)).r;
          float edge=smoothstep(0.,.5,surfaceUv.x)*(1.-smoothstep(.8,1.,surfaceUv.x));
          float veil=wisps*edge*smoothstep(0.,.1,surfaceUv.y)*(1.-surfaceUv.y)*6.;
          gl_FragColor=vec4(mix(vec3(.86,.88,.92),vec3(.06,.14,.22),night),min(veil,.45)*introAlpha);
        }
      `,
    }),
    sky: new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { ...skyUniforms, night, time: {value:0}, resolution: { value: new THREE.Vector2(size.width, size.height) }, reveal: { value: 0 }, loadingColor: { value: new THREE.Color('#b3bac9') } },
      vertexShader: surfaceVertex,
      fragmentShader: `${celestial} uniform float night;uniform float time;uniform vec2 resolution;uniform float reveal;uniform vec3 loadingColor;void main(){vec2 uv=gl_FragCoord.xy/resolution;float t=pow((uv.x+uv.y)*.5,2.);vec3 sky=mix(vec3(.4287,.4678,.5711),vec3(.6376,.6724,.7682),t);if(night>0.){float clearSky=smoothstep(.72,.95,uv.y);vec3 nocturne=vec3(.031,.042,.059);if(clearSky>0.)nocturne=mix(nocturne,nightSky(uv,resolution.x/resolution.y,time,1.),clearSky);sky=mix(sky,nocturne,night);}gl_FragColor=vec4(mix(mix(loadingColor,vec3(.002,.004,.012),night),sky,reveal),1.);}`,
    }),
  }), [assets])
  useEffect(()=>{
    const seen=new Set<THREE.Material>()
    landscape.current?.traverse(object=>{
      const mesh=object as THREE.Mesh
      if(!mesh.material||object.name==='landscape-sky')return
      // GPU displacement must not be culled using the unshifted CPU bounds.
      mesh.frustumCulled=false
      for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
        if(seen.has(material))continue
        seen.add(material)
        liftLandscape(material,lift)
        material.needsUpdate=true
      }
    })
  },[assets,lift,surfaces])
  useEffect(() => {
    const move = (event: Event) => {
      const { clientX, clientY } = event as PointerEvent
      const bounds = gl.domElement.getBoundingClientRect()
      pointer.set(
        THREE.MathUtils.clamp((clientX - bounds.left) / bounds.width * 2 - 1, -1, 1),
        THREE.MathUtils.clamp(1 - (clientY - bounds.top) / bounds.height * 2, -1, 1),
      )
      engaged.current = true
    }
    const leave = () => { engaged.current = false; pointer.set(0, 0) }
    // Include overlay areas: moving over the name must still move the landscape.
    const element = gl.domElement.closest('#app') || gl.domElement
    element.addEventListener('pointermove', move); element.addEventListener('pointerleave', leave)
    window.addEventListener('blur', leave)
    return () => { element.removeEventListener('pointermove', move); element.removeEventListener('pointerleave', leave); window.removeEventListener('blur', leave) }
  }, [gl, pointer])
  useEffect(() => {
    let cancelled = false
    const target = new THREE.WebGLRenderTarget(16,16,{type:THREE.HalfFloatType})
    const lattice = bakeSkyLattice(gl).then(baked => {
      if (!cancelled) skyUniforms.skyLattice.value = baked.texture
      return baked
    })
    // Queue hero shader compilation before the first visible draw. Waiting on
    // parallel compilation avoids blocking the first animation frame on link.
    void Promise.all([compileForTarget(gl,scene,camera,target),lattice]).then(() => {
      if (cancelled) return
      // Some of it, such as the finished igloo, first shows in the middle of the
      // entrance. Drawing that now puts its shape and pictures in place in time.
      const later: THREE.Object3D[] = [], previous = gl.getRenderTarget()
      landscape.current?.traverse(object => { if (!object.visible) { object.visible = true; later.push(object) } })
      try { gl.setRenderTarget(target); gl.render(scene,camera) }
      finally { gl.setRenderTarget(previous); for (const object of later) object.visible = false }
      prepared.current = true; invalidate()
    }).catch(error => {
      if (!cancelled) { console.error('Landscape shader preparation:',error); prepared.current = true; invalidate() }
    }).finally(() => target.dispose())
    return () => { cancelled = true; void lattice.then(baked => baked.dispose(), () => {}) }
  }, [gl,scene,camera,invalidate])
  useEffect(() => () => Object.values(surfaces).forEach(material => material.dispose()), [surfaces])
  useEffect(() => {
    // Every render call would otherwise work out all positions again, up to four
    // times a frame. The landscape never moves on this side of the GPU, so its
    // positions are settled here; the frame callback below refreshes the rest once.
    landscape.current?.traverse(object => { object.updateMatrix(); object.matrixAutoUpdate = false })
    landscape.current?.updateMatrixWorld(true)
    scene.matrixWorldAutoUpdate = false
    return () => { scene.matrixWorldAutoUpdate = true }
  }, [scene])
  // By now everything has its pose for this frame, and nothing has been drawn yet.
  useFrame(() => { for (const object of scene.children) if (object.visible) object.updateMatrixWorld() }, .18)
  useFrame((_, frameDelta) => {
    if (!prepared.current) return
    const delta = Math.min(frameDelta, .25), mobile = size.width < 700
    const p = journey.current.value
    lift.value=reduced?0:landscapeTravel(p)
    if (landscape.current) {
      covered.current.height = gl.domElement.closest('#app')?.getAttribute('data-crystal-ready') === 'true' ? curtainHeight(journeyView(p).mist) : 0
      landscape.current.visible = p > 8.6 || assembling || covered.current.height < 1
    }
    const distance = mobile ? 1.65 : 1
    introTime.current = advanceLanding(introTime.current,frameDelta,reduced)
    const landing=landingPose(introTime.current,reduced)
    // Reference: ±pi/2 pointer mapping, .07/.025 angular gain and .035/frame easing.
    const orbitResponse = -60 * Math.log(1 - .035)
    orbit.current.yaw = reduced?0:THREE.MathUtils.damp(orbit.current.yaw, pointer.x * Math.PI / 2 * .07 * landing.pointer, orbitResponse, delta)
    orbit.current.pitch = reduced?0:THREE.MathUtils.damp(orbit.current.pitch, -pointer.y * Math.PI / 2 * .025 * landing.pointer, orbitResponse, delta)
    cameraOffset.set(...heroPosition).multiplyScalar(distance).sub(cameraTarget)
    normal.copy(cameraOffset).normalize()
    cameraRight.crossVectors(worldUp, normal).normalize()
    cameraUp.crossVectors(normal, cameraRight).normalize()
    cameraOffset.applyAxisAngle(cameraRight, orbit.current.pitch).applyAxisAngle(cameraUp, orbit.current.yaw)
    if (assembling && landing.assemblyComplete) setAssembling(false)
    const arrival = landing.camera
    introCamera.set(-14 * distance, 21 * distance, 14 * distance)
    camera.position.copy(cameraTarget).add(cameraOffset).lerp(introCamera, 1 - arrival)
    introTarget.set(0, .5, 0).lerp(cameraTarget, arrival)
    retreat.set(-22 * distance, 7 * distance, 37 * distance)
    camera.position.lerp(retreat, journeyView(p).zoom)
    camera.lookAt(introTarget)
    for (const material of [surfaces.ground, surfaces.terrain, surfaces.patch, surfaces.mountain]) {
      material.uniforms.reveal.value = landing.terrainScan
      material.uniforms.fillReveal.value = landing.terrainFill
      material.uniforms.introAlpha.value = material===surfaces.mountain?landing.mountainAlpha:landing.terrainAlpha
    }
    surfaces.snowBed.uniforms.introAlpha.value=landing.terrainAlpha
    // It discards every pixel in daylight. The hidden entrance still draws it once,
    // so that the first nightfall does not have to wait for its shader.
    surfaces.snowBed.visible=night.value>=.001||!landing.complete
    surfaces.haze.uniforms.introAlpha.value=landing.mist
    surfaces.sky.uniforms.reveal.value=landing.sky
    const app = gl.domElement.closest('#app'), introduced = String(landing.introduced)
    if (app?.getAttribute('data-introduced') !== introduced) app?.setAttribute('data-introduced', introduced)
    camera.getWorldDirection(normal)
    target.copy(camera.position).addScaledVector(normal, mobile ? 31.8 : 19.25)
    plane.setFromNormalAndCoplanarPoint(normal, target)
    rayPointer.copy(pointer);rayPointer.y-=lift.value
    ray.setFromCamera(rayPointer, camera)
    ray.ray.intersectPlane(plane, target)
    if(reduced)cursor.copy(target)
    else cursor.lerp(target, 1 - Math.exp(-pointerResponse * delta))
    const dpr = drawnRatio(gl)
    if (!reduced) windTime.current += delta
    for (const material of Object.values(surfaces)) {
      material.uniforms.resolution?.value.set(size.width * dpr, size.height * dpr)
      if (material.uniforms.time) material.uniforms.time.value = windTime.current
    }
    surfaces.ground.uniforms.cursor.value.copy(cursor)
    surfaces.ground.uniforms.groundLight.value = reduced?.1:THREE.MathUtils.damp(surfaces.ground.uniforms.groundLight.value, engaged.current ? .8 : .1, 1.4, delta)
  },-1)
  // The sky is the landscape's first draw and the crystal backdrop follows its
  // last. In between, leave out the rows that the risen curtain will replace.
  const clipCovered = (renderer: THREE.WebGLRenderer) => {
    const target = renderer.getRenderTarget(), { height, box } = covered.current
    const rows = target ? Math.floor(target.viewport.w * height) - 1 : 0
    if (!target || rows <= 0) return
    renderer.state.scissor(box.set(0, rows, target.viewport.z, target.viewport.w - rows))
    renderer.state.setScissorTest(true)
  }
  return <>
    <group ref={landscape} name="polar-landscape">
    <mesh name="landscape-sky" material={surfaces.sky} renderOrder={-10} onBeforeRender={clipCovered}><sphereGeometry args={[700, 12, 12]} /></mesh>
    <mesh name="continuous-snow-bed" material={surfaces.snowBed} position={[0,-2.5,0]} rotation={[-Math.PI/2,0,0]} renderOrder={-5}><planeGeometry args={[1200,1200]} /></mesh>
    {mountains.map((item, index) => <mesh key={`mountain-${index}`} geometry={assets.mountain} material={surfaces.mountain} position={tuple(item.position)} scale={tuple(item.scale)} rotation={tuple(item.rotation.map(radians))} renderOrder={0} />)}
    {terrain.map((item, index) => <mesh key={`terrain-${index}`} geometry={assets.ground} material={surfaces.terrain} position={tuple(item.position)} scale={tuple(item.scale)} rotation={tuple(item.rotation.map(radians))} renderOrder={1} />)}
    <mesh geometry={assets.patch} material={surfaces.patch} position={[-9.34,-1.77,6.96]} scale={7} renderOrder={0} />
    <mesh geometry={assets.patch} material={surfaces.patch} position={[-8.82,-1.35,11.69]} scale={8} rotation={[radians(-5.5),radians(-25.6),0]} renderOrder={0} />
    <mesh geometry={assets.ground} material={surfaces.ground} renderOrder={2} />
    <mesh material={surfaces.haze} position={[-5,1.25,-10]} renderOrder={3}><planeGeometry args={[20,5]} /></mesh>
    <mesh material={surfaces.haze} position={[13.45,3,-4]} rotation={[0,radians(-10),0]} renderOrder={3}><planeGeometry args={[20,5]} /></mesh>
    <Ice assets={assets} cursor={cursor} engaged={engaged} reduced={reduced} intro={introTime} journey={journey} lift={lift} />
    {!reduced && assembling && <Assembly assets={assets} time={introTime} />}
    {!reduced && <Wind intro={introTime} landscape={landscape} />}
    </group>
    <JourneySections noise={assets.wind} journey={journey} reduced={reduced} />
    <PostProcessing assets={assets} journey={journey} reduced={reduced} prepared={prepared} onReady={onReady} />
  </>
}

// The later sections download one after the other as soon as the landscape has (see
// downloads.ts), since scrolling cannot enter them before they are in. Workers unpack
// them out of the way.
// What the page and the graphics chip have to do for a section waits until the one
// before it is ready, so that the landscape appears as early and moves as smoothly.
function JourneySections(props: { noise: THREE.Texture; journey: React.RefObject<Journey>; reduced: boolean }) {
  const [landscapeReady, setLandscapeReady] = useState(false)
  const [crystalsLoaded, setCrystalsLoaded] = useState(false)
  const [crystalsReady, setCrystalsReady] = useState(false)
  const invalidate = useThree(state => state.invalidate)
  useEffect(() => {
    // As transitions, so that React sets a section up between frames.
    const landscape = () => startTransition(() => setLandscapeReady(true)), crystals = () => startTransition(() => setCrystalsReady(true))
    // Without the crystals, the rings take their turn.
    const missing = () => { setCrystalsLoaded(true); crystals(); invalidate() }
    window.addEventListener('portfolio:scene-ready',landscape,{once:true})
    window.addEventListener('portfolio:crystal-ready',crystals,{once:true})
    window.addEventListener('portfolio:section-missing',missing)
    if (document.querySelector('#loader')?.getAttribute('data-ready') === 'true') landscape()
    return () => { window.removeEventListener('portfolio:scene-ready',landscape); window.removeEventListener('portfolio:crystal-ready',crystals); window.removeEventListener('portfolio:section-missing',missing) }
  }, [invalidate])
  return <>
    <Suspense fallback={null}><Crystal {...props} start={landscapeReady} onLoaded={setCrystalsLoaded} /></Suspense>
    {crystalsLoaded && <Suspense fallback={null}><Rings {...props} start={crystalsReady} /></Suspense>}
  </>
}

function SceneController({ onReady, reduced, journey }: { onReady: () => void; reduced: boolean; journey: React.RefObject<Journey> }) {
  const { gl } = useThree()
  const [assets, setAssets] = useState<PolarAssets | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false, loaded: PolarAssets | null = null
    void keepTrying(() => loadPolarAssets(gl), (error, times) => {
      if (times !== 4) { console.warn(`Loading the landscape, try ${times}:`, error); return }
      console.error('Polar scene:', error); setFailed(true); onReady()
    }, () => cancelled).then(result => {
      if (cancelled) result?.dispose()
      else if (result) { loaded = result; setFailed(false); setAssets(result) }
    })
    // There is nothing else to do until those files are in. The files of the later
    // sections follow at once and would hold up their code if it was asked for then.
    socialMasks()
    void crystalCode()
    void ringCode()
    return () => { cancelled = true; loaded?.dispose() }
  // Initialize the GPU assets once per renderer, independently of overlay state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl])
  useEffect(() => rehearseParticles(gl), [gl])
  useEffect(() => () => closeDecoders(gl), [gl])
  if (failed) return <Html center><p className="scene-error">The landscape could not load. Please refresh.</p></Html>
  return assets && <World assets={assets} onReady={onReady} reduced={reduced} journey={journey} />
}

export default function App3D({ onReady, onLoading, reducedMotion, journey }: { onReady: () => void; onLoading: () => void; reducedMotion: boolean; journey: React.RefObject<Journey> }) {
  const [visible, setVisible] = useState(true)
  const [recovery, setRecovery] = useState(0)
  const [waiting, setWaiting] = useState(false)
  const [interrupted, setInterrupted] = useState(false)
  const lost = useRef(-Infinity)
  const rebuild = () => { onLoading(); setWaiting(false); setInterrupted(false); setRecovery(value => value + 1) }
  const recover = () => {
    const app = document.querySelector<HTMLElement>('#app'), again = performance.now() - lost.current < 60000
    if (app) for (const key of ['heroReady','crystalReady','ringsReady','crystalError','ringsError']) delete app.dataset[key]
    lost.current = performance.now()
    // Phones take the graphics away whenever they need them elsewhere. Twice in a
    // minute means that this one cannot spare them now, so leave it to the visitor.
    if (again) { setInterrupted(true); onReady() } else { onLoading(); setWaiting(true) }
  }
  useEffect(() => {
    if (!waiting) return
    let timer: ReturnType<typeof setTimeout>, refused = 0
    const attempt = () => {
      if (!document.hidden) {
        if (hasGraphics()) { rebuild(); return }
        if (++refused === 4) { setInterrupted(true); onReady() }
      }
      timer = setTimeout(attempt, 1500)
    }
    attempt()
    return () => clearTimeout(timer)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting])
  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  if (interrupted) return <div className="fallback"><p>Graphics were interrupted.<br /><button onClick={() => { if (hasGraphics()) rebuild(); else location.reload() }}>Reload the scene</button></p></div>
  if (waiting) return null
  // The scene is drawn into the composer's own depth-tested HDR buffer; only a
  // full-screen triangle ever reaches the canvas. Multisampling, depth and
  // stencil storage there cost memory and a resolve per frame and change no pixel.
  return <SceneAttempt key={recovery} onFailure={recover}><Canvas events={pointerEvents} resize={{ scroll: false, debounce: { scroll: 150, resize: 150 } }} dpr={recovery ? 1 : [1,1.5]} camera={{ position: [...heroPosition], fov: 30, near: .1, far: 1000 }} gl={{ antialias: false, depth: false, stencil: false, alpha: false, outputColorSpace: THREE.SRGBColorSpace, toneMapping: THREE.NoToneMapping, powerPreference: 'high-performance' }} frameloop={visible ? reducedMotion ? 'demand' : 'always' : 'never'} onCreated={({ gl }) => {
    // Asking every new shader for its messages waits for the graphics chip three times.
    gl.debug.checkShaderErrors = process.env.NODE_ENV !== 'production'
  }}>
    <color attach="background" args={['#a0a5b1']} />
    <ContextRecovery recover={recover} />
    <DisplayClock />
    <FrameBudget reduced={reducedMotion} />
    <FrameActivity reduced={reducedMotion} />
    <SkyMotion journey={journey} reduced={reducedMotion} />
    <ThemeLighting reduced={reducedMotion} />
    <JourneyMotion journey={journey} reduced={reducedMotion} />
    <SceneController onReady={onReady} reduced={reducedMotion} journey={journey} />
  </Canvas></SceneAttempt>
}

// A canvas that gets no graphics after all is one more interruption.
class SceneAttempt extends Component<{ children: ReactNode; onFailure: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onFailure() }
  render() { return this.state.failed ? null : this.props.children }
}

function ContextRecovery({ recover }: { recover: () => void }) {
  const canvas = useThree(state => state.gl.domElement)
  useEffect(() => {
    const lost = (event: Event) => { event.preventDefault(); recover() }
    canvas.addEventListener('webglcontextlost',lost)
    return () => canvas.removeEventListener('webglcontextlost',lost)
  }, [canvas,recover])
  return null
}

function DisplayClock() {
  const clock = useThree(state => state.clock)
  useLayoutEffect(() => followDisplay(clock, addEffect), [clock])
  return null
}

// Draw as many pixels as this device can sustain. resolution.ts makes the decisions.
function FrameBudget({ reduced }: { reduced: boolean }) {
  const { gl } = useThree()
  const budget = useMemo(frameBudget, [])
  const began = useRef(0)
  useEffect(() => () => { resolution.scale = 1 }, [])
  useFrame((_, delta) => {
    began.current = performance.now()
    const loaded = isSettled(gl.domElement.closest<HTMLElement>('#app'), 'rings')
    const scale = reduced ? 1 : adaptResolution(budget, delta, Math.max(.6, .75 / gl.getPixelRatio()), loaded)
    if (scale === resolution.scale) return
    resolution.scale = scale
    gl.domElement.dataset.scale = scale.toFixed(3)
  }, -3)
  useFrame(() => {
    const deadline = reduced ? 0 : gpuDeadline(budget)
    if (!deadline) return
    const context = gl.getContext() as WebGL2RenderingContext, due = began.current + deadline, left = due - performance.now()
    // The script alone used the whole frame. Waiting for the GPU may be part of that.
    if (left <= 0) return
    const drawn = context.fenceSync(context.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (!drawn) return
    context.flush()
    setTimeout(() => {
      recordGpu(budget, context.getSyncParameter(drawn, context.SYNC_STATUS) === context.SIGNALED, performance.now() - due)
      context.deleteSync(drawn)
    }, left)
  }, 2)
  return null
}

function FrameActivity({ reduced }: { reduced: boolean }) {
  const invalidate = useThree(state => state.invalidate)
  useEffect(() => {
    if (!reduced) return
    // Static accessibility mode needs a new frame only when its inputs change.
    // A short burst lets projected labels and render buffers settle together.
    const refresh = () => invalidate(3)
    // At a loop boundary the wheel/key changes intent without changing native
    // scrollY. Demand rendering must still draw that input to cross the seam.
    const events = ['scroll', 'wheel', 'keydown', 'touchmove', 'resize', 'portfolio:theme', 'portfolio:crystal-detail', 'portfolio:social-select', 'portfolio:reset-motion']
    events.forEach(event => window.addEventListener(event, refresh, { passive: true }))
    refresh()
    return () => events.forEach(event => window.removeEventListener(event, refresh))
  }, [invalidate, reduced])
  return null
}

// One visible-tab clock drives every sky; accumulating small journey deltas
// preserves star direction across loop seams.
function SkyMotion({ journey, reduced }: { journey: React.RefObject<Journey>; reduced: boolean }) {
  const previous = useRef(journey.current.value)
  useEffect(() => { skyUniforms.skySeed.value = Math.random() * 1000 }, [])
  useFrame((_, delta) => {
    let distance = journey.current.value - previous.current
    previous.current = journey.current.value
    if (distance > JOURNEY_END / 2) distance -= JOURNEY_END
    if (distance < -JOURNEY_END / 2) distance += JOURNEY_END
    skyUniforms.skyMotion.value = reduced ? 0 : 1
    if (reduced) return
    skyUniforms.skyTime.value += Math.min(delta, .1)
    skyUniforms.starTravel.value += distance * .22
  }, -3)
  return null
}

function JourneyMotion({ journey, reduced }: { journey: React.RefObject<Journey>; reduced: boolean }) {
  const { gl } = useThree()
  const motion = useRef({velocity:0})
  const overlay = useRef<HTMLElement | null>(null)
  const laps=useRef(0)
  const resumed=useRef(false)
  const reveals = useRef<Map<string, { elements: HTMLElement[]; value: string }>>(new Map())
  useEffect(()=>{
    // Scope each changing value to the layer that actually uses it. Inherited
    // variables on #app invalidated every overlay and the canvas each frame.
    const selectors: Record<string, string> = {
      '--hero-opacity': '.identity,.intro',
      '--crystal-opacity': '.crystal-atmosphere',
      '--contact-opacity': '.social-chamber',
      ...Object.fromEntries(CRYSTAL_KINDS.map(kind => [`--${kind}-opacity`, `.crystal-readout[data-crystal="${kind}"]`])),
    }
    for (const [property, selector] of Object.entries(selectors)) {
      reveals.current.set(property, { elements: Array.from(document.querySelectorAll<HTMLElement>(selector)), value: '' })
    }
    const reset=()=>{motion.current.velocity=0}
    const visibility=()=>{resumed.current=true;reset()}
    window.addEventListener('portfolio:reset-motion',reset)
    document.addEventListener('visibilitychange',visibility)
    return()=>{
      reveals.current.clear()
      window.removeEventListener('portfolio:reset-motion',reset)
      document.removeEventListener('visibilitychange',visibility)
    }
  },[])
  useFrame((_, delta) => {
    const state = journey.current
    const app = overlay.current ||= gl.domElement.closest('#app') as HTMLElement | null
    const detail = app?.dataset.detail
    // Scrolling a gallery or changing focus inside a native modal must never
    // move the sculpture behind it. The existing spring still eases to center.
    if (isCrystalKind(detail)) {
      state.target = crystalCenter(detail)
      delete state.reverseTarget
      delete state.forwardTarget
    }
    // Analytic critically damped spring: continuous velocity even when scrolling reverses.
    // The same trajectory drives retreat, curtain and crystal, without a stage switch.
    // The canvas pauses in background tabs. Do not integrate the time spent
    // hidden into a single visible camera step when it resumes.
    const requested = state.target
    const reverse = state.reverseTarget, forward = state.forwardTarget
    const heroReady = app?.dataset.heroReady === 'true', crystalsSettled = isSettled(app, 'crystal'), ringsSettled = isSettled(app, 'rings')
    const allReady = heroReady && crystalsSettled && ringsSettled
    state.target = readyJourneyTarget(requested, heroReady, crystalsSettled, ringsSettled)
    const waiting = state.target !== requested || !allReady && (reverse !== undefined || forward !== undefined)
    if (!allReady) { delete state.reverseTarget; delete state.forwardTarget }
    if (app && app.dataset.scenePending !== String(waiting)) app.dataset.scenePending = String(waiting)
    advanceJourney(state,motion.current,resumed.current?0:delta,reduced)
    state.target = requested
    if (!allReady) {
      if (reverse !== undefined) state.reverseTarget = reverse
      if (forward !== undefined) state.forwardTarget = forward
    }
    resumed.current=false
    if(allReady && reverseAtBoundary(state,motion.current)){
      window.dispatchEvent(new CustomEvent('portfolio:journey-reversed',{detail:state.target}))
    }
    // Both ends render the same assembled hero. Rebase only at the matching
    // pose, retaining free native scrolling in either direction.
    if(forwardAtBoundary(state,motion.current)){
      laps.current++
      window.dispatchEvent(new CustomEvent('portfolio:journey-wrapped',{detail:state.target}))
    }
    portfolioAudio.update(state.value,delta)
    if (!app) return
    const hero = Math.max(1-ease(range(state.value,.02,.25)),ease(range(state.value,9.1,9.8))).toFixed(4)
    const crystal = (ease(range(state.value,.83,1))*(1-ease(range(state.value,8.8,9.8)))).toFixed(4)
    if(app.dataset.journeyLoops!==String(laps.current))app.dataset.journeyLoops=String(laps.current)
    const shards = crystalJourney(state.value)
    const contact=ringJourney(state.value).contact
    const contactOpacity=contact.toFixed(4),contactInteractive=String(contact>.05)
    const reveal = (property: string, value: string) => {
      const layer = reveals.current.get(property)
      if (!layer || layer.value === value) return
      layer.value = value
      for (const element of layer.elements) element.style.setProperty(property, value)
    }
    reveal('--contact-opacity',contactOpacity)
    if(app.dataset.contactInteractive!==contactInteractive)app.dataset.contactInteractive=contactInteractive
    reveal('--hero-opacity',hero)
    reveal('--crystal-opacity',crystal)
    for (const kind of CRYSTAL_KINDS) {
      const property = `--${kind}-opacity`
      const formatted = shards[`${kind}Opacity`].toFixed(4)
      reveal(property,formatted)
      const enabled = String(shards[`${kind}Interactive`] && shards[`${kind}Opacity`]>.05)
      if(app.dataset[`${kind}Interactive`]!==enabled)app.dataset[`${kind}Interactive`]=enabled
    }
    const active = shards.aboutInteractive ? 'about' : shards.projectsInteractive ? 'projects' : shards.skillsInteractive ? 'skills' : 'none'
    if (app.dataset.activeCrystal !== active) app.dataset.activeCrystal = active
    const stage = state.value>=9.8 ? 'igloo' : contact>.05 ? 'contact' : state.value > 3.3 ? 'rings' : state.value > .82 ? 'crystal' : state.value > .02 ? 'transition' : 'igloo'
    if (app.dataset.stage !== stage) app.dataset.stage = stage
  }, -2)
  return null
}
