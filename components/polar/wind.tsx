'use client'

import { night } from './theme-uniform'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, type RefObject } from 'react'
import * as THREE from 'three'
import { landingPose } from './landing-motion'
import { WIND_BOUNDS, WIND_COUNT, WIND_SWAY, windFlake } from './wind-motion'

export function Wind({ intro, landscape }: { intro: RefObject<number>; landscape: RefObject<THREE.Group | null> }) {
  const resources = useMemo(() => {
    const plane=new THREE.PlaneGeometry(.075,.15)
    const geometry=new THREE.InstancedBufferGeometry()
    geometry.setIndex(plane.index!.clone())
    for(const [name,attribute] of Object.entries(plane.attributes))geometry.setAttribute(name,attribute.clone())
    plane.dispose();geometry.instanceCount=WIND_COUNT
    const starts=new Float32Array(WIND_COUNT*4),drifts=new Float32Array(WIND_COUNT*3),randoms=new Float32Array(WIND_COUNT*4)
    const random=(i:number)=>THREE.MathUtils.euclideanModulo(Math.sin(i*127.1+19.7)*43758.5453,1)
    for(let i=0;i<WIND_COUNT;i++){
      const flake=windFlake(random(i*8)*50-25,random(i*8+1)*20-10,random(i*8+2)*50-25,random(i*8+3))
      starts.set([...flake.start,flake.phase],i*4);drifts.set(flake.drift,i*3)
      for(let k=0;k<4;k++)randoms[i*4+k]=random(i*8+4+k)
    }
    geometry.setAttribute('start',new THREE.InstancedBufferAttribute(starts,4));geometry.setAttribute('drift',new THREE.InstancedBufferAttribute(drifts,3))
    geometry.setAttribute('random',new THREE.InstancedBufferAttribute(randoms,4))
    const material=new THREE.ShaderMaterial({
      transparent:true,depthWrite:false,
      uniforms:{night,time:{value:0},introAlpha:{value:0}},
      vertexShader:`uniform float time;attribute vec4 start;attribute vec3 drift;attribute vec4 random;varying vec2 vUv;varying vec3 point;varying float depth;
        mat2 turn(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
        void main(){vUv=uv;vec3 p=position*mix(.85,1.15,step(random.x,.5));
          p.xy=turn(time*mix(.75,1.25,random.z)+random.z*6.28318)*p.xy;
          p.zx=turn((random.x+random.y+random.z)*6.28318)*p.zx;
          p.yz=turn(random.x*6.28318)*p.yz;
          vec3 bound=vec3(${WIND_BOUNDS.map(value=>value.toFixed(1)).join()}),place=start.xyz+drift*time+bound;
          place.x+=${WIND_SWAY.toFixed(6)}*sin(time*.2+start.w);
          point=p+mod(place,bound*2.)-bound;vec4 view=modelViewMatrix*vec4(point,1.);depth=length(view.xyz);
          gl_Position=projectionMatrix*view;}`,
      fragmentShader:`uniform float night;uniform float introAlpha;varying vec2 vUv;varying vec3 point;varying float depth;
        void main(){float radius=length(point);float alpha=(1.-min(25.,abs(point.x))/25.)*(1.-min(10.,abs(point.y))/10.)*(1.-min(25.,abs(point.z))/25.);
          alpha*=smoothstep(.5,1.,depth)*smoothstep(0.,2.,point.y)*smoothstep(.5,1.,min(6.,radius)/6.);
          alpha*=max(0.,1.-length(vUv-.5)*2.)*introAlpha;
          gl_FragColor=vec4(mix(vec3(1.),vec3(.66,.76,.85),night)*mix(.75,1.,1.-min(10.,radius)/10.),clamp(alpha,0.,1.)*mix(1.,.6,night));}`,
    })
    return {geometry,material}
  }, [])
  useEffect(()=>()=>{resources.geometry.dispose();resources.material.dispose()},[resources])
  useFrame((_,delta)=>{
    // Hidden ancestors suppress drawing, but do not stop useFrame callbacks.
    if (!landscape.current?.visible) return
    resources.material.uniforms.time.value+=Math.min(delta,.05)
    resources.material.uniforms.introAlpha.value=landingPose(intro.current).snow
  })
  return <mesh name="directional-wind" geometry={resources.geometry} material={resources.material} frustumCulled={false} renderOrder={5}/>
}
