'use client'

import { night } from './theme-uniform'
import { startTransition, useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { Journey } from './journey'
import { loadRingAssets, type RingAssets } from './ring-assets'
import { keepTrying } from './keep-trying'
import { sectionFailed, sectionReady } from './scene-readiness'
import { ringJourney } from './ring-journey'
import { makeRingMaterials } from './ring-materials'
import { SocialParticles } from './social-particles'
import { drawsFloats, ParticleSimulation } from './particle-simulation'
import { inTurn, prepareSection } from './shader-preparation'
import { drawnRatio } from './resolution'

export function Rings({ start, ...props }: { journey: React.RefObject<Journey>; noise: THREE.Texture; reduced: boolean; start: boolean }) {
  const { gl } = useThree()
  const [assets, setAssets] = useState<RingAssets | null>(null)
  useEffect(() => {
    let cancelled = false, loaded: RingAssets | undefined
    void keepTrying(() => loadRingAssets(gl), sectionFailed('rings'), () => cancelled).then(result => {
      if (cancelled) result?.dispose()
      else if (result) { loaded=result; startTransition(()=>setAssets(result)) }
    })
    return () => { cancelled=true; loaded?.dispose() }
  },[gl])
  return start && assets ? <RingPassage {...props} assets={assets} /> : null
}

function RingPassage({ assets, journey, noise, reduced }: { assets: RingAssets; journey: React.RefObject<Journey>; noise: THREE.Texture; reduced: boolean }) {
  const { gl, camera, scene, invalidate } = useThree()
  const root = useRef<THREE.Group>(null)
  const portals = useRef<(THREE.Mesh | null)[]>([])
  const fields = useRef<(THREE.Mesh | null)[]>([])
  const plasma = useRef<(THREE.Mesh | null)[]>([])
  const floor = useRef<THREE.Mesh>(null), core = useRef<THREE.Points>(null), tunnel = useRef<THREE.Mesh>(null)
  const clock = useRef(0)
  const materials = useMemo(() => makeRingMaterials(assets,noise),[assets,noise])
  const simulation = useMemo(() => new ParticleSimulation(assets.shapes,assets.volumes,drawsFloats(gl)),[assets,gl])
  const lifetime = useMemo(() => ({users:0,preparation:Promise.resolve()}),[materials,simulation])
  const view = useMemo(() => ({ camera:new THREE.PerspectiveCamera(22,1,.02,100), target:new THREE.Vector3(), upright:new THREE.Vector3(0,1,0), scale:new THREE.Matrix4() }),[])
  useEffect(()=>{
    scene.userData.ringBlue=assets.blue;scene.userData.ringScroll=assets.scroll
    return ()=>{delete scene.userData.ringBlue;delete scene.userData.ringScroll;delete scene.userData.ringOpacity;delete scene.userData.ringProximity}
  },[scene,assets])
  useEffect(() => {
    if (!root.current) return
    let cancelled=false
    const warmScene = new THREE.Scene(), copy=root.current.clone(true)
    copy.matrixAutoUpdate=true;copy.matrix.identity();copy.visible=true
    copy.traverse(item=>{item.visible=true;item.frustumCulled=false})
    warmScene.add(copy)
    const warmCamera=new THREE.PerspectiveCamera(30,1,.01,100)
    warmCamera.position.set(0,2,-2);warmCamera.lookAt(0,-3,0)
    const stopped=()=>cancelled
    // The final image pass, not this scene, reads the last two (see post-pipeline.ts).
    const { outerMap,outerGlow,innerMap,innerGlow,floorMap,clouds,triangles,volumes,blue,scroll }=assets
    const uploads=[outerMap,outerGlow,innerMap,innerGlow,floorMap,clouds,triangles,...volumes,...simulation.sources,blue,scroll].map(texture=>()=>gl.initTexture(texture))
    // Upload every ring, floor and particle shader before entering the passage.
    lifetime.preparation=Promise.all([simulation.compile(gl),prepareSection(gl,warmScene,warmCamera,uploads,stopped)]).then(()=>inTurn(simulation.rehearsal(gl),stopped)).catch(error=>{if(!cancelled)console.error('Ring shader preparation:',error)}).then(()=>{
      if(cancelled)return
      simulation.clear()
      sectionReady(gl.domElement.closest('#app'),'rings')
      invalidate()
    })
    return ()=>{cancelled=true}
  },[assets,gl,lifetime,invalidate,simulation])
  useEffect(()=>{
    // Strict Mode replays effects using the same materials. Do not delete shader
    // programs while compileAsync is still polling them, or while replay uses them.
    lifetime.users++
    return()=>{lifetime.users--;void lifetime.preparation.then(()=>{if(lifetime.users===0){materials.dispose();simulation.dispose()}})}
  },[materials,simulation,lifetime])
  useFrame((state,delta)=>{
    const travel=ringJourney(journey.current.value)
    if(!root.current)return
    root.current.visible=journey.current.value>3.25&&journey.current.value<9.8
    scene.userData.ringOpacity=travel.opacity
    scene.userData.ringProximity=reduced?0:travel.proximity
    if(!root.current.visible)return
    if(!reduced)clock.current+=Math.min(delta,.1)
    const virtual=view.camera
    virtual.position.set(0,travel.y,travel.z)
    const roll=reduced?0:travel.roll
    virtual.up.set(-Math.sin(roll),0,-Math.cos(roll)).lerp(view.upright,travel.upright).normalize()
    virtual.lookAt(view.target.set(0,travel.targetY,travel.targetZ))
    virtual.updateMatrixWorld()
    const actual=camera as THREE.PerspectiveCamera
    const zoom=Math.min(1,state.size.width/state.size.height*1.5)
    const lens=Math.tan(actual.fov*Math.PI/360)/Math.tan(travel.fov*Math.PI/360)*zoom
    // The simulation projects each grain into the screen-space fluid field.
    // Match the lens applied by the scene transform, including portrait zoom.
    virtual.fov=THREE.MathUtils.radToDeg(2*Math.atan(Math.tan(travel.fov*Math.PI/360)/zoom))
    virtual.aspect=actual.aspect
    virtual.updateProjectionMatrix()
    // A virtual camera preserves the established hero/crystal camera while
    // projecting the ring passage with its own lens and continuous barrel roll.
    camera.updateMatrixWorld()
    view.scale.makeScale(lens,lens,1)
    root.current.matrix.copy(camera.matrixWorld).multiply(view.scale).multiply(virtual.matrixWorldInverse)
    root.current.matrixWorldNeedsUpdate=true
    const width=state.size.width*drawnRatio(gl),height=state.size.height*drawnRatio(gl)
    for(const material of materials.materials){
      material.uniforms.night.value=night.value
      material.uniforms.time.value=clock.current
      material.uniforms.opacity.value=travel.opacity
      material.uniforms.screenLift.value=travel.departure*2
      material.uniforms.eye.value.copy(virtual.position)
      material.uniforms.resolution.value.set(width,height)
      if(material.uniforms.motion)material.uniforms.motion.value=reduced?0:1
    }
    for(let i=0;i<3;i++){
      const portal=portals.current[i],field=fields.current[i],mist=plasma.current[i]
      const end=[.34,.43,.52][i]*9.2
      if(portal){portal.visible=travel.time<end;portal.rotation.z=roll*.4}
      if(field){field.visible=travel.time>[.1,.25,.36][i]*9.2&&travel.time<end;materials.fields[i].uniforms.ringY.value=-1.5-i*2.5}
      if(mist){mist.visible=travel.time>[.06,.25,.35][i]*9.2&&travel.time<end;mist.rotation.y=i*Math.PI*.5+roll*.5}
    }
    if(tunnel.current){tunnel.current.visible=travel.time<.52*9.2;tunnel.current.rotation.y=roll*.65}
    if(floor.current)floor.current.visible=travel.floor>0&&journey.current.value<8.95
    materials.accretion.uniforms.opacity.value=travel.opacity*(1-THREE.MathUtils.smoothstep(travel.time,3.4,4.5))
    materials.floor.uniforms.reveal.value=travel.floor
    materials.floor.uniforms.opacity.value=travel.opacity*(1-THREE.MathUtils.smoothstep(journey.current.value,8.6,8.95))
    materials.background.uniforms.opacity.value=travel.opacity*(1-THREE.MathUtils.smoothstep(travel.returning,0,.7))
    materials.floor.uniforms.glowFactor.value=.06+travel.coreGlow*.75
    materials.floor.uniforms.chamber.value=travel.chamber
    materials.halo.uniforms.reveal.value=travel.chamber
    materials.chamberField.uniforms.reveal.value=travel.chamber
    if(core.current){core.current.visible=travel.core>0;core.current.rotation.y=reduced?0:clock.current*.045}
    materials.core.blendDst=night.value>.5?THREE.OneMinusSrcAlphaFactor:THREE.SrcColorFactor
    materials.core.uniforms.reveal.value=travel.core
    materials.core.uniforms.glow.value=travel.coreGlow
    materials.core.uniforms.forming.value=reduced?0:travel.forming
    materials.core.uniforms.pixelRatio.value=drawnRatio(gl)
    // At zero strength these layers change no pixel but would still cover many.
    materials.accretion.visible=materials.accretion.uniforms.opacity.value>0&&night.value>0
    materials.background.visible=materials.background.uniforms.opacity.value>0
    materials.halo.visible=materials.chamberField.visible=travel.chamber>0
  },.15)
  return <group ref={root} name="ring-passage" matrixAutoUpdate={false} visible={false}>
    <mesh material={materials.background} renderOrder={8} frustumCulled={false} raycast={()=>{}}><planeGeometry args={[2,2]} /></mesh>
    <mesh material={materials.accretion} position={[0,-7.5,0]} rotation={[-Math.PI/2,0,0]} renderOrder={8} raycast={()=>{}}><planeGeometry args={[3.2,3.2]} /></mesh>
    {[0,1,2].map(index=><group key={index}>
      <mesh ref={item=>{portals.current[index]=item}} name={`portal-${index+1}`} geometry={index===1?assets.inner:assets.outer} material={materials.rings[index]} position={[0,-1.65-index*2.5,0]} rotation={[-Math.PI/2,0,0]} renderOrder={9} frustumCulled={false} raycast={()=>{}} />
      <mesh ref={item=>{fields.current[index]=item}} material={materials.fields[index]} position={[0,-1.5-index*2.5,0]} rotation={[-Math.PI/2,0,0]} scale={.65} renderOrder={11} frustumCulled={false} raycast={()=>{}}><planeGeometry args={[1,1]} /></mesh>
      <mesh ref={item=>{plasma.current[index]=item}} geometry={assets.plasma} material={materials.plasma} position={[0,-1.6-index*2.5,0]} renderOrder={10} frustumCulled={false} raycast={()=>{}} />
    </group>)}
    <mesh ref={tunnel} material={materials.tunnel} position={[0,-3.5,0]} renderOrder={10} raycast={()=>{}}><cylinderGeometry args={[1.3,1.3,9,48,1,true]} /></mesh>
    <mesh ref={floor} name="ring-disc" geometry={assets.floor} material={materials.floor} position={[0,-10.19,0]} scale={.73} rotation={[0,Math.PI,0]} renderOrder={9} frustumCulled={false} raycast={()=>{}} />
    <points ref={core} name="ring-particle-core" geometry={assets.core} material={materials.core} position={[0,-9.785,0]} renderOrder={10} frustumCulled={false} raycast={()=>{}} />
    <SocialParticles core={core} field={simulation} material={materials.core} journey={journey} reduced={reduced} virtual={view.camera} />
    <mesh material={materials.halo} position={[0,-9.405,0]} rotation={[-Math.PI/2,0,0]} scale={.57} renderOrder={11} raycast={()=>{}}><planeGeometry args={[1,1]} /></mesh>
    <mesh material={materials.chamberField} position={[0,-9.9,0]} renderOrder={11} raycast={()=>{}}><cylinderGeometry args={[.38,.38,1.5,48,1,true]} /></mesh>
  </group>
}
