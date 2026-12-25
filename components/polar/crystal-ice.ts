import * as THREE from 'three'
import { night } from './theme-uniform'

// The crystals' ice: a physical surface showing what was drawn behind it, through
// eight scattered rays per pixel that bend green and blue a little more than red.
//
// This follows drei's transmission material (MIT). It leaves out the noise
// distortion, absorption and single-colour paths, which this ice never takes but
// compilers and graphics drivers spent most of their time on. drei also changed
// the material's defines during its first build, so that three did not find the
// finished program again and built it a second time on the first visible frame.
const refraction = `
  const float RAYS=8.,THICKNESS=2.,FRINGE=.1;
  uniform mat4 modelMatrix;uniform mat4 projectionMatrix;varying vec3 vWorldPosition;
  uniform sampler2D behind;uniform sampler2D behindClear;
  uniform float night;uniform vec3 iceTint;uniform float iceTintStrength;uniform float iceSurfaceRoughness;
  uniform sampler2D surfaceFrost;uniform sampler2D frostTriangles;varying vec2 vFrostUv;
  uint scramble(uint x){x+=x<<10u;x^=x>>6u;x+=x<<3u;x^=x>>11u;x+=x<<15u;return x;}
  // Anything from 0 up to 1, different for every pixel and seed.
  float random(float seed){
    uvec3 v=floatBitsToUint(vec3(gl_FragCoord.xy,seed));
    return uintBitsToFloat((scramble(v.x^scramble(v.y)^scramble(v.z))&0x007FFFFFu)|0x3F800000u)-1.;
  }
  // Rays that leave the picture or meet darkness show what lies straight behind.
  vec3 refracted(vec3 n,vec3 eye,float ior,float thickness,vec3 modelScale,vec3 straight){
    vec3 ray=normalize(refract(-eye,n,1./ior))*thickness*modelScale;
    vec4 clip=projectionMatrix*viewMatrix*vec4(vWorldPosition+ray,1.);
    vec2 at=clip.xy/clip.w;at+=1.;at/=2.;
    vec3 light=texture2D(behind,clamp(at,vec2(.001),vec2(.999))).rgb;
    float valid=step(0.,at.x)*step(at.x,1.)*step(0.,at.y)*step(at.y,1.);
    float energy=smoothstep(.004,.035,max(light.r,max(light.g,light.b)));
    return mix(straight,light,valid*energy);
  }`

const refract = `{
    // Project and sample the straight view once for all 24 rays.
    vec4 straightClip=projectionMatrix*viewMatrix*vec4(vWorldPosition,1.);
    vec3 straight=texture2D(behindClear,clamp(straightClip.xy/straightClip.w*.5+.5,vec2(.001),vec2(.999))).rgb;
    vec3 eye=normalize(cameraPosition-vWorldPosition),facing=transformDirectionByInverseViewMatrix(normal,viewMatrix),light=vec3(0.);
    vec3 modelScale=vec3(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz),length(modelMatrix[2].xyz));
    float offset=random(0.),smear=THICKNESS*pow(roughnessFactor,.33);
    for(float i=0.;i<RAYS;i++){
      float seed=1.+i*4.,along=(i+offset)/RAYS,fringe=FRINGE*along,thickness=THICKNESS+smear*along;
      vec3 n=normalize(facing+roughnessFactor*roughnessFactor*2.*normalize(vec3(random(seed)-.5,random(seed+1.)-.5,random(seed+2.)-.5))*pow(random(seed+3.),.33));
      vec3 F=EnvironmentBRDF(n,eye,material.specularColor,material.specularF90,material.roughness);
      light+=(1.-F)*vec3(
        refracted(n,eye,material.ior,thickness,modelScale,straight).r,
        refracted(n,eye,material.ior*(1.+fringe),thickness,modelScale,straight).g,
        refracted(n,eye,material.ior*(1.+2.*fringe),thickness,modelScale,straight).b)*material.diffuseColor;
    }
    material.transmissionAlpha=1.;
    totalDiffuse=light/RAYS;
  }`

const swap = (source: string, pairs: [string, string][]) => pairs.reduce((text, [from, to]) => {
  if (!text.includes(from)) throw new Error(`Three's shader no longer contains ${from}`)
  return text.replace(from, () => to)
}, source)

export function makeIce({ side, behind, behindClear, environment, roughness, normal, triangles, frost, tint, tintStrength, surfaceRoughness }: {
  side: THREE.Side
  behind: THREE.Texture
  behindClear: THREE.Texture
  environment: THREE.Texture
  roughness: THREE.Texture
  normal: THREE.Texture
  triangles: THREE.Texture
  frost: THREE.IUniform<THREE.Texture>
  tint: [number, number, number]
  tintStrength: number
  surfaceRoughness: number
}) {
  const material = new THREE.MeshPhysicalMaterial({
    side, transparent: true, color: '#e0e8ef', roughness: .65, reflectivity: .3, roughnessMap: roughness, normalMap: normal,
    envMap: environment, envMapIntensity: .91, envMapRotation: new THREE.Euler(0, Math.PI, 0),
  })
  // Not material.transmission: three would draw the whole scene once more for it.
  material.defines = { ...material.defines, USE_TRANSMISSION: '' }
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      night, surfaceFrost: frost, behind: { value: behind }, behindClear: { value: behindClear }, frostTriangles: { value: triangles },
      iceTint: { value: new THREE.Vector3(...tint) }, iceTintStrength: { value: tintStrength }, iceSurfaceRoughness: { value: surfaceRoughness },
    })
    shader.vertexShader = 'attribute vec2 frostUv;varying vec2 vFrostUv;\n' + swap(shader.vertexShader, [['#include <uv_vertex>', '#include <uv_vertex>\nvFrostUv=frostUv;']])
    shader.fragmentShader = swap(shader.fragmentShader, [
      ['#include <transmission_pars_fragment>', refraction],
      ['#include <transmission_fragment>', refract],
      ['#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor*=mix(1.,.55,night)*iceSurfaceRoughness*(1.-texture2D(surfaceFrost,vFrostUv).r*.95);'],
      ['#include <normal_fragment_maps>', swap(THREE.ShaderChunk.normal_fragment_maps, [['mapN.xy *= normalScale;', 'mapN.xy *= normalScale;mapN.xy*=1.-texture2D(surfaceFrost,vFrostUv).r;']])],
      ['vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;', `vec2 field=texture2D(surfaceFrost,vFrostUv).rg;
        float grid=texture2D(frostTriangles,vNormalMapUv*9.).r;
        totalEmissiveRadiance+=vec3(.23,.36,.56)*field.g*2.+vec3(grid)*(field.g*10.+field.r*field.r);
        vec3 outgoingLight=totalDiffuse+totalSpecular+totalEmissiveRadiance;`],
      ['#include <dithering_fragment>',
        '#include <dithering_fragment>\ngl_FragColor.rgb=mix(clamp(gl_FragColor.rgb,0.,1.),mix(iceTint,vec3(.018,.065,.09),night),iceTintStrength);gl_FragColor.rgb=mix(gl_FragColor.rgb,gl_FragColor.rgb*vec3(.5,.85,1.)+vec3(.012,.032,.045)*pow(1.-abs(dot(normal,normalize(vViewPosition))),3.),night);'],
    ])
  }
  return material
}
