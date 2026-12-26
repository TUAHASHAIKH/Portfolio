'use client'

import { night } from './theme-uniform'
import { makeIce } from './crystal-ice'
import { celestial } from './celestial'
import { skyUniforms } from './sky-motion'
import { useFBO } from '@react-three/drei'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { createRef, startTransition, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import * as THREE from 'three'
import { loadCrystalAssets, type CrystalAssets } from './crystal-assets'
import { keepTrying } from './keep-trying'
import { sectionFailed, sectionReady } from './scene-readiness'
import { CRYSTAL_KINDS, crystalJourney, crystalPose, journeyView, type Journey } from './journey'
import { ringJourney } from './ring-journey'
import { useCrystalFrost, type CrystalInteraction } from './crystal-frost'
import { CrystalPlexus } from './crystal-plexus'
import { CrystalAnnotations } from './crystal-annotations'
import { detailPose } from './detail-motion'
import { portfolioAudio } from './audio-engine'
import { prepareSection } from './shader-preparation'
import { drawnRatio } from './resolution'

// Copy one capture, depth included, into another of the same size and format.
function copyCapture(renderer: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const source = renderer.properties.get(from) as { __webglFramebuffer: WebGLFramebuffer }
  renderer.setRenderTarget(to)
  renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, source.__webglFramebuffer)
  gl.blitFramebuffer(0, 0, from.width, from.height, 0, 0, to.width, to.height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST)
  renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
}

// The landscape is clipped to what the curtain leaves visible (see scene.tsx).
// Whichever crystal surface comes first draws on the whole image again.
function unclip(renderer: THREE.WebGLRenderer) {
  const target = renderer.getRenderTarget()
  if (!target) return
  renderer.state.scissor(target.scissor)
  renderer.state.setScissorTest(target.scissorTest)
}

function CrystalView({ assets, journey, reduced }: { assets: CrystalAssets; journey: RefObject<Journey>; reduced: boolean }) {
  const rig = useRef<THREE.Group>(null), crystals = useRef<THREE.Group>(null), backdrop = useRef<THREE.Mesh>(null)
  const shards = useMemo(() => CRYSTAL_KINDS.map(()=>createRef<THREE.Group>()), [])
  const iceMeshes = useMemo(() => CRYSTAL_KINDS.map(()=>createRef<THREE.Mesh>()), [])
  const rearMeshes = useMemo(() => CRYSTAL_KINDS.map(()=>createRef<THREE.Mesh>()), [])
  const coreMeshes = useMemo(() => CRYSTAL_KINDS.map(()=>createRef<THREE.Mesh>()), [])
  const plexuses = useMemo(() => CRYSTAL_KINDS.map(()=>createRef<THREE.Group>()), [])
  const detail = useRef({ index: -1, target: 0, progress: 0 })
  const { size, gl, scene, invalidate } = useThree()
  const buffer = useFBO(Math.round(size.width * .75), Math.round(size.height * .75), { type: THREE.HalfFloatType })
  const backBuffer = useFBO(Math.round(size.width*.75),Math.round(size.height*.75),{type:THREE.HalfFloatType})
  const time = useRef(0)
  const direction = useMemo(() => new THREE.Vector3(), [])
  const savedResolution = useMemo(() => new THREE.Vector2(), [])
  const capture = useMemo(() => ({ frustum: new THREE.Frustum(), projection: new THREE.Matrix4(), sphere: new THREE.Sphere(), visible: CRYSTAL_KINDS.map(()=>false) }), [])
  const landscape = useMemo(() => scene.getObjectByName('polar-landscape'), [scene])
  const interaction = useRef<CrystalInteraction>({ active: false, uv: new THREE.Vector2(.5,.5) })
  const projectsInteraction = useRef<CrystalInteraction>({ active: false, uv: new THREE.Vector2(.5,.5) })
  const aboutInteraction = useRef<CrystalInteraction>({ active: false, uv: new THREE.Vector2(.5,.5) })
  const frost = useCrystalFrost(assets,interaction,reduced)
  const projectsFrost = useCrystalFrost(assets,projectsInteraction,reduced)
  const aboutFrost = useCrystalFrost(assets,aboutInteraction,reduced)
  const fields = useMemo(() => [frost,projectsFrost,aboutFrost], [frost,projectsFrost,aboutFrost])
  const interactions = useMemo(() => [interaction,projectsInteraction,aboutInteraction], [])
  const surfaces = useMemo(() => [assets,assets.projects,assets.about], [assets])
  // Also decides whether the pointer needs testing against the ice at all: false
  // from a group's raycast skips its children.
  const interactive = (index: number) => {
    const state=crystalJourney(journey.current.value)
    return state[`${CRYSTAL_KINDS[index]}Interactive`]
  }
  const center = (index: number,explicit=false) => window.dispatchEvent(new CustomEvent('portfolio:center-crystal',{detail:explicit?{kind:CRYSTAL_KINDS[index],explicit:true}:CRYSTAL_KINDS[index]}))
  const move = (index: number, event: ThreeEvent<PointerEvent>) => {
    if (!interactive(index)) return
    event.stopPropagation()
    const state=interactions[index].current
    const entering=!state.active
    if(event.uv1)portfolioAudio.excite('shard',entering?.15:state.uv.distanceTo(event.uv1)*12)
    if (event.uv1 && event.object === iceMeshes[index].current) state.uv.copy(event.uv1)
    state.active = true
    gl.domElement.style.cursor = 'pointer'
    if(entering)center(index)
  }
  const leave = (index: number) => { interactions[index].current.active = false; gl.domElement.style.cursor = '' }
  const explore = (index: number, event: ThreeEvent<MouseEvent>) => {
    if (!interactive(index) || event.delta > 6) return
    event.stopPropagation()
    center(index,true)
    leave(index)
    window.dispatchEvent(new Event(`portfolio:open-${CRYSTAL_KINDS[index]}`))
  }
  useEffect(() => () => { gl.domElement.style.cursor = '' }, [gl])
  useEffect(() => {
    const change = (event: Event) => {
      const request = (event as CustomEvent<{ kind: string; open: boolean }>).detail
      const index = CRYSTAL_KINDS.findIndex(kind => kind === request.kind)
      if (index < 0) return
      detail.current.index = index
      detail.current.target = request.open ? 1 : 0
      interactions.forEach((_, index) => leave(index))
    }
    window.addEventListener('portfolio:crystal-detail', change)
    return () => window.removeEventListener('portfolio:crystal-detail', change)
  }, [interactions])
  const materials = useMemo(() => {
    const core = new THREE.MeshBasicMaterial({ map: assets.coreMap })
    const background = new THREE.ShaderMaterial({
      transparent: true, depthTest: true, depthWrite: false,
      uniforms: { ...skyUniforms, night, noise: { value: assets.mist }, alpha: { value: 0 }, time: { value: 0 }, aspect: { value: 1 }, resolution: { value: new THREE.Vector2() }, scroll: { value: 0 } },
      vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `${celestial} uniform float night;uniform sampler2D noise;uniform float alpha;uniform float time;uniform float aspect;uniform vec2 resolution;uniform float scroll;varying vec2 vUv;
        float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        void main(){
          // Above the rising edge the curtain adds nothing; shade only what shows.
          float curtain=smoothstep(0.,.6,alpha*1.6-(gl_FragCoord.y/resolution.y)*.7);
          if(curtain<=0.)discard;
          vec2 uv=gl_FragCoord.xy/resolution*vec2(aspect,1.)*.3;
          float mist=texture2D(noise,uv+vec2(-time*.075,-scroll*.65+time*.01875)).r;
          mist+=texture2D(noise,uv*.5+vec2(time*.075,-time*.0375)).r;
          vec3 color=mix(vec3(.584,.631,.738),vec3(.089,.105,.147),clamp(mist*.5,0.,1.));
          color+=vec3(.085,.09,.1);
          vec2 grid=uv*140.;float id=hash(floor(grid));
          float dotMask=1.-smoothstep(.006,.025,length(fract(grid)-.5));
          color+=dotMask*(.1+.2*id)*(.65+.35*sin(time*.4+id*25.));
          color+=(hash(gl_FragCoord.xy)-.5)*.001;
          if(night>0.)color=mix(color,nightSky(gl_FragCoord.xy/resolution,aspect,time,.28)+vec3(.002,.004,.009)*mist,night);
          gl_FragColor=vec4(color,curtain);}`,
    })
    // The outside, then the rear faces that only show through it.
    const ice = surfaces.map((surface, index) => [THREE.FrontSide, THREE.BackSide].map(side => makeIce({
      side, behind: (side === THREE.FrontSide ? buffer : backBuffer).texture, behindClear: backBuffer.texture, frost: fields[index],
      environment: assets.environment, triangles: assets.triangles, roughness: surface.roughness, normal: surface.normal,
      tint: index === 2 ? [.27, .34, .44] : [.42, .49, .60], tintStrength: index === 2 ? .3 : .22, surfaceRoughness: index === 2 ? .7 : 1,
    })))
    return { core, background, ice }
  }, [assets, surfaces, fields, buffer, backBuffer])
  const materialLifetime=useMemo(()=>({users:0,preparation:Promise.resolve()}),[materials])
  useEffect(() => { scene.userData.crystalGrade = assets.grade; return () => { delete scene.userData.crystalGrade } }, [scene, assets])
  useEffect(() => {
    if(!crystals.current)return
    let cancelled=false
    const warmScene=new THREE.Scene(), warmCamera=new THREE.PerspectiveCamera(30,1,.1,100)
    const copy=crystals.current.clone(true)
    copy.visible=true;copy.position.set(0,0,-6.6);copy.rotation.set(0,0,0)
    copy.children.forEach(shard=>{shard.position.set(0,0,0);shard.rotation.set(0,0,0)})
    copy.traverse(object=>{object.visible=true})
    warmScene.add(copy)
    const plane=new THREE.PlaneGeometry(40,30)
    const backdrop=new THREE.Mesh(plane,materials.background)
    backdrop.position.z=-10
    warmScene.add(backdrop)
    const textures=[assets.grade,assets.mist,assets.triangles,assets.advect,assets.coreMap,assets.environment,...surfaces.flatMap(({normal,roughness})=>[normal,roughness])]
    const uploads=[()=>{gl.initRenderTarget(buffer);gl.initRenderTarget(backBuffer)},...textures.map(texture=>()=>gl.initTexture(texture))]
    // Compile both permanent face variants before either is needed on scroll. Without
    // this the crystals still appear, only less smoothly.
    materialLifetime.preparation=prepareSection(gl,warmScene,warmCamera,uploads,()=>cancelled).catch(error=>{if(!cancelled)console.error('Crystal shader preparation:',error)}).then(()=>{
      plane.dispose()
      if(cancelled)return
      sectionReady(gl.domElement.closest('#app'),'crystal')
      window.dispatchEvent(new Event('portfolio:crystal-ready'))
      invalidate()
    })
    return ()=>{cancelled=true}
  },[gl,assets,surfaces,buffer,backBuffer,materials,materialLifetime,invalidate])
  useFrame(({ gl, scene, camera }) => {
    if (!rig.current?.visible) return
    camera.updateMatrixWorld()
    capture.frustum.setFromProjectionMatrix(capture.projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    const visibleShards=capture.visible
    shards.forEach((shard,index)=>{
      const mesh=iceMeshes[index].current
      visibleShards[index]=false
      if(!shard.current?.visible || !mesh?.visible)return
      capture.sphere.copy(mesh.geometry.boundingSphere!).applyMatrix4(mesh.matrixWorld)
      visibleShards[index]=capture.frustum.intersectsSphere(capture.sphere)
    })
    // Keep the sky and drifting lines alive across the gap without paying for
    // two HDR captures when neither ice surface can contribute a screen pixel.
    if (!visibleShards.some(Boolean) || !crystals.current) return
    const previous=gl.getRenderTarget(), autoClear=gl.autoClear, alpha=materials.background.uniforms.alpha.value
    savedResolution.copy(materials.background.uniforms.resolution.value)
    const visible=landscape?.visible
    iceMeshes.forEach(mesh=>{if(mesh.current)mesh.current.visible=false})
    // The embedded logo extends beyond concave parts of the source shell.
    // Include it in refraction, never as an exposed opaque face on closed ice.
    coreMeshes.forEach(mesh=>{if(mesh.current)mesh.current.visible=true})
    plexuses.forEach(plexus=>{if(plexus.current)plexus.current.visible=false})
    if(landscape) landscape.visible=false
    crystals.current.matrixWorldAutoUpdate=false
    materials.background.uniforms.alpha.value=1
    materials.background.uniforms.resolution.value.set(buffer.width,buffer.height)
    try {
      // Both captures share everything behind the crystals' rear faces. Draw it
      // once, copy it, then finish each: drifting lines alone, and rear faces too.
      gl.setRenderTarget(backBuffer);gl.render(scene,camera)
      copyCapture(gl,backBuffer,buffer)
      gl.autoClear=false
      coreMeshes.forEach(mesh=>{if(mesh.current)mesh.current.visible=false})
      plexuses.forEach(plexus=>{if(plexus.current)plexus.current.visible=true})
      gl.setRenderTarget(backBuffer);gl.render(crystals.current,camera)
      rearMeshes.forEach((mesh,index)=>{if(mesh.current)mesh.current.visible=visibleShards[index]})
      gl.setRenderTarget(buffer);gl.render(crystals.current,camera)
    } finally {
      crystals.current.matrixWorldAutoUpdate=true
      gl.autoClear=autoClear
      plexuses.forEach(plexus=>{if(plexus.current)plexus.current.visible=true})
      rearMeshes.forEach(mesh=>{if(mesh.current)mesh.current.visible=false})
      coreMeshes.forEach((mesh,index)=>{if(mesh.current)mesh.current.visible=detail.current.index===index&&detailPose(detail.current.progress).shell>0})
      gl.setRenderTarget(previous);materials.background.uniforms.alpha.value=alpha
      materials.background.uniforms.resolution.value.copy(savedResolution)
      iceMeshes.forEach((mesh,index)=>{if(mesh.current)mesh.current.visible=detailPose(detail.current.index===index?detail.current.progress:0).shell<.999})
      if(landscape) landscape.visible=Boolean(visible)
    }
  }, .2)
  useEffect(() => {
    materialLifetime.users++
    return()=>{materialLifetime.users--;void materialLifetime.preparation.then(()=>{if(materialLifetime.users===0)[materials.core,materials.background,...materials.ice.flat()].forEach(material=>material.dispose())})}
  }, [materials,materialLifetime])
  useFrame(({ camera, size, gl }, delta) => {
    interactions.forEach((state,index)=>{if(!interactive(index)&&state.current.active)leave(index)})
    const p = journey.current.value, travel = journeyView(p)
    const opening = detail.current
    // Closing walks the same trajectory backwards, including a close that
    // interrupts the entrance. Reduced motion changes directly to its endpoint.
    const step = Math.min(delta, .1) / .9
    opening.progress = reduced ? opening.target : THREE.MathUtils.clamp(opening.target, opening.progress-step, opening.progress+step)
    if (!reduced) time.current += Math.min(delta, .1)
    if (rig.current) {
      rig.current.visible = p > .05 && p < 4.1
      camera.getWorldDirection(direction)
      rig.current.position.copy(camera.position).addScaledVector(direction, 6.6)
      rig.current.quaternion.copy(camera.quaternion)
    }
    shards.forEach((reference,index)=>{
      const shard=reference.current
      if(!shard)return
      const pose=crystalPose(p,CRYSTAL_KINDS[index])
      shard.visible=pose.visible
      const rolling=pose.roll
      const expanded = detailPose(opening.index === index ? opening.progress : 0)
      // Opacity is an existing material uniform: changing it never compiles a
      // new shader or adds a render target on the opening frame.
      for (const reference of [iceMeshes[index], rearMeshes[index]]) {
        const mesh = reference.current
        if (!mesh) continue
        mesh.scale.setScalar(expanded.shellScale)
        if (reference === iceMeshes[index]) mesh.visible = expanded.shell < .999
        const material = mesh.material as THREE.MeshPhysicalMaterial
        material.opacity = 1-expanded.shell
      }
      const core=coreMeshes[index].current
      if(core){core.scale.setScalar(expanded.coreScale);core.visible=expanded.shell>0}
      shard.position.y=pose.y
      // The reference rotates all three axes with distance from the resting
      // position. Scroll reversal follows this exact pose back, without tweens.
      shard.rotation.set(
        reduced ? 0 : rolling*11.2+Math.sin(time.current*.3+index*.7)*.055,
        reduced ? 0 : -rolling*9.8+Math.sin(time.current*.24+index*.9)*.09+expanded.turn,
        reduced ? 0 : -rolling*4.8+Math.sin(time.current*.28+index*.5)*.04,
      )
      shard.scale.setScalar(size.width < 700 ? .68 : index===0 ? 1 : index===1 ? .88 : .9)
    })
    if (backdrop.current) {
      // Closed ice is opaque. Drawing the sky after it lets the depth test skip
      // every pixel the ice hides. Fading ice and the rings blend over the sky,
      // so they still need it first, until the rings' own backdrop replaces it.
      backdrop.current.renderOrder = opening.progress === 0 && p <= 3.25 ? 13 : 7
      backdrop.current.visible = ringJourney(p).opacity < 1
    }
    materials.background.uniforms.alpha.value = travel.mist
    materials.background.uniforms.time.value = time.current
    materials.background.uniforms.aspect.value = size.width/size.height
    materials.background.uniforms.resolution.value.set(size.width*drawnRatio(gl),size.height*drawnRatio(gl))
    materials.background.uniforms.scroll.value = p
  }, .1)
  return <group ref={rig} name="portfolio-crystals">
    <mesh ref={backdrop} position={[0,0,-4]} material={materials.background} renderOrder={7} onBeforeRender={unclip}><planeGeometry args={[40,30]} /></mesh>
    <group ref={crystals}>
    {surfaces.map((surface,index)=><group key={CRYSTAL_KINDS[index]} ref={shards[index]} name={`${CRYSTAL_KINDS[index]}-crystal`} onPointerMove={event=>move(index,event)} onPointerOut={()=>leave(index)} onClick={event=>explore(index,event)} raycast={()=>interactive(index)?undefined:false}>
      <mesh ref={iceMeshes[index]} geometry={surface.geometry} material={materials.ice[index][0]} renderOrder={12} onBeforeRender={unclip} raycast={surface.geometry.raycast} />
      <mesh ref={rearMeshes[index]} visible={false} geometry={surface.geometry} material={materials.ice[index][1]} renderOrder={12} raycast={()=>{}} />
      <mesh ref={coreMeshes[index]} geometry={assets.core} material={materials.core} renderOrder={11} raycast={assets.core.raycast} />
      <group ref={plexuses[index]}><CrystalPlexus reduced={reduced} active={shards[index]} radius={surface.geometry.boundingSphere!.radius*.9} /></group>
      <CrystalAnnotations crystal={shards[index]} bounds={surface.geometry.boundingBox!} kind={CRYSTAL_KINDS[index]} journey={journey} />
    </group>)}
    </group>
  </group>
}

export function Crystal({ journey, reduced, start, onLoaded }: { journey: RefObject<Journey>; reduced: boolean; start: boolean; onLoaded: (loaded: boolean) => void }) {
  const { gl } = useThree()
  const [assets, setAssets] = useState<CrystalAssets | null>(null)
  useEffect(() => {
    let cancelled = false, loaded: CrystalAssets | null = null
    void keepTrying(() => loadCrystalAssets(gl), sectionFailed('crystal'), () => cancelled).then(result => {
      if (cancelled) result?.dispose()
      else if (result) { loaded = result; startTransition(() => { setAssets(result); onLoaded(true) }) }
    })
    return () => { cancelled = true; loaded?.dispose() }
  }, [gl, onLoaded])
  return start && assets && <CrystalView assets={assets} journey={journey} reduced={reduced} />
}

