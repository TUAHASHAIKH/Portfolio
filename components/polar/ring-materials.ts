import { night } from './theme-uniform'
import { celestial } from './celestial'
import { skyUniforms } from './sky-motion'
import * as THREE from 'three'
import type { RingAssets } from './ring-assets'

const common = `
uniform float night;uniform float time;uniform float opacity;uniform float screenLift;uniform vec3 eye;uniform vec2 resolution;
${celestial}
float ss(float a,float b,float x){float t=clamp((x-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}
float falloff(float x,float a,float b,float width,float p){float w=width*sign(b-a);float edge=mix(a-w,b,p);return ss(edge+w,edge,x);}
vec2 turn(vec2 p,float a){return mat2(cos(a),sin(a),-sin(a),cos(a))*p;}
vec3 rotateAxis(vec3 p,vec3 axis,float a){return p*cos(a)+cross(axis,p)*sin(a)+axis*dot(axis,p)*(1.-cos(a));}
float waves(vec3 p){return sin(p.x*2.1+sin(p.y*1.9+p.z))*sin(p.y*1.3-p.z*.7);}
vec3 sky(vec2 uv){
  // One call: every further one puts the whole night sky into the shader again.
  vec3 dark=vec3(0.);if(night>0.)dark=nightSky(uv,resolution.x/resolution.y,time,.08);
  if(night==1.)return dark;
  float g=(uv.x+uv.y)*.5;g*=waves(vec3(uv,time*.614))*.5+.5;g*=waves(vec3(uv*2.,time*.17))*.5+.5;
  return mix(mix(vec3(.144,.159,.205),vec3(.753,.791,.88),g)*1.1,dark,night);
}
`
const surface = `varying vec2 vUv;varying vec3 vPos;varying float vDepth;`
const vertex = `${common}${surface}
void main(){vUv=uv;vPos=position;vec4 mv=modelViewMatrix*vec4(position,1.);vDepth=-mv.z;gl_Position=projectionMatrix*mv;}`

export function makeRingMaterials(assets: RingAssets, wind: THREE.Texture) {
  // The live sky uniforms, including its baked texture, are attached below:
  // cloning a material cannot copy a render target's texture.
  const shared = { ...skyUniforms, skyLattice:{value:null}, night, time:{value:0}, opacity:{value:0}, screenLift:{value:0}, eye:{value:new THREE.Vector3()}, resolution:{value:new THREE.Vector2(1,1)} }
  const make = (vertexShader: string, fragmentShader: string, uniforms: Record<string,THREE.IUniform> = {}, additive = false) => new THREE.ShaderMaterial({
    uniforms:Object.fromEntries(Object.entries({...shared,...uniforms}).map(([key,uniform])=>[key,{value:uniform.value}])), vertexShader:vertexShader.replace(/gl_Position=([^;]+);/g,'gl_Position=$1;gl_Position.y+=screenLift*gl_Position.w;'), fragmentShader,
    transparent:true,depthWrite:!additive,side:THREE.DoubleSide,
    blending:additive?THREE.AdditiveBlending:THREE.NormalBlending,
  })
  const rings = [0,1,2].map(index => make(`${common}${surface}
    attribute vec3 centr;attribute vec3 rand;uniform float ringY;uniform float motion;
    varying float vFalloff;varying float vFade;
    void main(){vUv=uv;vec3 pos=position;vec4 original=modelViewMatrix*vec4(pos,1.);vPos=original.xyz;vDepth=-original.z;
      float dist=distance(eye,vec3(0.,ringY,0.));float first=1.-step(-2.,ringY);
      float cam=clamp(-eye.z*.8,0.,1.);
      vFalloff=falloff(dist,14.,2.,13.,.75);float glow=1.-ss(.2,.4,1.-vFalloff);
      vec3 center=centr*.3;vec3 axis=normalize(rand*2.-1.);
      float angle=.5*ss(1.5,12.,vDepth)+first*cam*.5;
      pos=rotateAxis(pos-center,axis,angle)+center;
      pos+=centr*glow*mix(.075,.15,rand.z);
      pos+=rand.y*centr*glow*sin(rand.x*5.+time*.5+dot(centr,vec3(15.)))*.05*motion;
      pos+=centr*cam*.15*first;
      pos.xz=turn(pos.xz,falloff(dist,8.,2.,5.,.5)*3.14159*.3);
      pos.xy=turn(pos.xy,falloff(dist,10.,2.,8.,.5)*3.14159*.3+ringY*.25+1.5);
      vFade=falloff(dist,2.,16.,9.,.5);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.);
    }`,`${common}${surface}
    uniform float ringY;uniform sampler2D map;uniform sampler2D glow;varying float vFalloff;varying float vFade;
    void main(){vec3 color=texture2D(map,vUv).rgb;
      color=mix(sky(gl_FragCoord.xy/resolution),color,vFade*.95);
      float light=ss(.2,.4,1.-vFalloff);float n=(waves(vPos+time*.5+color.r*5.)*.5+.5)*.5+.5;
      color+=texture2D(glow,vUv).r*vec3(.5,.7,1.)*n*light*.8*pow(1.-clamp(-eye.z,0.,1.),4.);
      float emission=texture2D(glow,vUv).r;
      vec3 spectral=mix(vec3(.38,.51,.64),vec3(.65,.48,.29),smoothstep(.78,.99,sin(vUv.x*5.+ringY*.4)*.5+.5));
      vec3 midnight=texture2D(map,vUv).rgb*vec3(.045,.059,.08)+spectral*pow(emission,1.4)*(.2+n*.48);
      gl_FragColor=vec4(mix(color,midnight,night),opacity);
    }`,{map:{value:index===1?assets.innerMap:assets.outerMap},glow:{value:index===1?assets.innerGlow:assets.outerGlow},ringY:{value:-1.65-index*2.5},motion:{value:1}}))
  const field = make(vertex,`${common}${surface}
    uniform sampler2D triangles;uniform sampler2D clouds;uniform float ringY;
    void main(){float y=length(vUv-.5)*2.;float n=texture2D(clouds,vUv*.25+ringY).r*texture2D(clouds,vUv*.8+ringY).r;
      n=sin(n*13.+time-y*10.)*.5+.5;float aa=max(fwidth(n),.001);float mask=smoothstep(.2-aa,.2+aa,n)*(1.-n*.75);
      float tri=texture2D(triangles,vUv*2.+n*.04).r*4.;float alpha=min(1.,tri*mask+pow(mask,5.)*.5+ss(.5,1.,y)*.5);
      float near=ss(3.5,2.3,vDepth);alpha*=ss(.9,.85,y)*ss(.45-near*.25,.75-near*.3,length(vUv-.5));
      alpha*=1.-clamp(-eye.z*8.,0.,1.);
      gl_FragColor=vec4(mix(vec3(.7,.8,1.),vec3(.38,.49,.57),night),alpha*opacity*mix(1.,.48,night));
    }`,{triangles:{value:assets.triangles},clouds:{value:assets.clouds},ringY:{value:0}},true)
  const fields = [field,field.clone(),field.clone()]
  const plasma = make(vertex,`${common}${surface}
    uniform sampler2D wind;
    void main(){vec2 uv=vUv*vec2(.25,.5);uv.x+=uv.y;float t=-time*.075;
      float n=texture2D(wind,uv*3.+vec2(-t,t*.7)).r*texture2D(wind,uv*4.+vec2(-t,t*.7)).r*texture2D(wind,uv*6.+vec2(-t,t*.7)).r;
      float value=n*ss(.3,.4,vUv.x)*ss(.6,.5,vUv.x);float glow=ss(.3,.45,vUv.x)*ss(.8,.4,vUv.x);
      value+=glow*.3+glow*glow*n*.2;value*=ss(4.,2.,vDepth)*ss(.4,1.,vDepth);
      float alpha=min(1.,pow(value*1.7,4.))*pow(1.-clamp(-eye.z,0.,1.),4.);
      gl_FragColor=vec4(mix(vec3(.65,.8,1.),vec3(.32,.45,.53),night),alpha*opacity*mix(1.,.65,night));
    }`,{wind:{value:wind}},true)
  const tunnel = make(vertex,`${common}${surface}
    uniform sampler2D wind;
    void main(){vec2 uv=vUv*vec2(1.,.25);uv.x+=uv.y;float t=time*.05;
      float n=texture2D(wind,uv*3.+vec2(-t,t*.7)).r*texture2D(wind,uv*4.+vec2(-t,t*.7)).r*texture2D(wind,uv*6.+vec2(-t,t*.7)).r;
      n*=ss(0.,.2,vUv.y)*ss(1.,.9,vUv.y);float alpha=min(.3,pow(n*3.,3.));
      gl_FragColor=vec4(mix(vec3(.65,.8,1.),vec3(.32,.45,.53),night),alpha*opacity*mix(1.,.65,night));
    }`,{wind:{value:wind}},true)
  const floor = make(`${common}${surface}
    attribute float animationmask;attribute float iteration;varying vec3 vOriginal;uniform float motion;
    void main(){vUv=uv;vOriginal=position;vec3 axis=rotateAxis(normalize(vec3(0.,.5,1.)),vec3(0.,1.,0.),time*.625+iteration*1.2);
      vec3 p=rotateAxis(position,axis,.03*animationmask*motion);
      p.y-=(sin(iteration-time*.5)*.01+.04)*animationmask*motion;vPos=p;vDepth=0.;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
    }`,`${common}${surface}
    uniform sampler2D map;uniform float reveal;uniform float glowFactor;uniform float chamber;varying vec3 vOriginal;
    void main(){float len=length(vPos.xz);vec3 color=texture2D(map,vUv).rgb;
      color*=mix(.65,1.,vPos.x*.5+.5);color+=(vPos.x+1.)*.02;
      float shadow=pow(min(1.,length(vPos*1.5+vec3(1.15,0.,-.55))),2.);
      shadow+=sin(time*3.3+vPos.z*5.)*.1+.1+sin(time*3.1+vPos.x*4.)*.1+.1;
      color*=mix(vec3(.05,.07,.1),vec3(1.),mix(.5,1.,shadow));
      vec3 blue=vec3(.5,.7,1.)*(1.-ss(1.4,1.6,len));
      color+=blue*glowFactor*(ss(.087,-.1,vOriginal.y)+ss(.087,.05,vOriginal.y)*(sin(vPos.z*5.+len*10.-time*.75)*.5+.5));
      color*=1.+chamber*.3;
      float alpha=falloff(len*3.,0.,6.,3.,reveal)*ss(1.99,1.3,len);
      gl_FragColor=vec4(mix(color,color*vec3(.12,.3,.45),night),alpha*opacity);
    }`,{map:{value:assets.floorMap},reveal:{value:0},glowFactor:{value:1},chamber:{value:0},motion:{value:1}})
  floor.depthWrite=true;floor.side=THREE.FrontSide
  const core = make(`precision highp sampler3D;${common}
    attribute vec3 socialPosition1;attribute vec3 socialPosition2;attribute vec3 socialPosition3;attribute vec3 socialNormal1;attribute vec3 socialNormal2;attribute vec3 socialNormal3;
    uniform sampler3D particleVolume;uniform float volumeRotation;uniform float volumeDistanceScale;attribute vec2 particleUv;uniform vec4 socialWeights;uniform sampler2D particlePositions;uniform float simulationMix;uniform float socialView;
    uniform float forming;uniform float pixelRatio;varying float light;varying float seed;varying float energy;
    void main(){seed=fract(sin(dot(position,vec3(127.1,311.7,74.7)))*43758.5453);
      vec3 shapeNormal=normalize(normal*socialWeights.x+socialNormal1*socialWeights.y+socialNormal2*socialWeights.z+socialNormal3*socialWeights.w+vec3(.00001));
      vec3 pos=position*socialWeights.x+socialPosition1*socialWeights.y+socialPosition2*socialWeights.z+socialPosition3*socialWeights.w;
      vec4 simulated=texture2D(particlePositions,particleUv);energy=simulated.a*simulationMix;
      pos=mix(pos,simulated.xyz,simulationMix);
      float c=cos(volumeRotation),s=sin(volumeRotation);
      mat3 rotation=mat3(c,0.,-s,0.,1.,0.,s,0.,c);
      vec4 sdf=texture(particleVolume,rotation*pos/.65*1.2+.5);
      vec3 volumeNormal=normalize(sdf.rgb*2.-1.+vec3(.000001))*rotation;
      shapeNormal=normalize(mix(shapeNormal,volumeNormal,simulationMix));
      float diffuse=dot(shapeNormal,normalize(vec3(-.75,1.,-.1)));
      light=max(0.,(diffuse+.25)/1.25)+max(0.,-diffuse)*.1;
      light*=mix(1.,mix(.2,1.,smoothstep(-.05,-.001,(sdf.a*2.-1.)*volumeDistanceScale)),simulationMix);
      vec4 mv=modelViewMatrix*vec4(pos,1.);gl_Position=projectionMatrix*mv;
      gl_PointSize=10./length(mv.xyz)*(resolution.y/1300.);
    }`,`${common}
    uniform float glow;uniform float reveal;uniform vec3 colorDark;uniform vec3 colorLight;uniform vec3 colorFast;uniform vec3 colorInitial;
    varying float light;varying float seed;varying float energy;
    void main(){float circle=step(length(gl_PointCoord-.5),.5);if(circle<.001)discard;
      vec2 uv=gl_PointCoord*2.-1.;vec3 grainNormal=vec3(uv,sqrt(max(0.,1.-dot(uv,uv))));
      grainNormal.y=1.-grainNormal.y;
      float grainLight=max(0.,dot(normalize(grainNormal),normalize(vec3(.75,1.,.1))));
      vec3 color=mix(colorDark,colorLight,light*grainLight);
      // The reference blends moving grains toward a bounded pale blue; adding
      // HDR energy here instead turns an ordinary cursor stroke into bloom.
      // Simulation stores speed per second. Convert back
      // to displacement per 60 Hz reference step before applying its falloffs.
      float speed=energy/60.;
      float highlight=pow(clamp((speed-.003)/.002,0.,1.),2.);
      color=mix(color,colorFast,highlight);
      float motionAlpha=max(glow,pow(clamp((.007-speed)/.005,0.,1.),2.)*.5+.5);
      // SrcColor destination blending needs white at zero alpha, otherwise
      // invisible grains multiply the background blue before they appear.
      vec3 fadeInColor=mix(vec3(1.),colorInitial,clamp(reveal,0.,1.));
      color=mix(color,fadeInColor,glow);
      gl_FragColor=vec4(clamp(color,0.,1.),circle*reveal*opacity*motionAlpha);
    }`,{colorDark:{value:new THREE.Color('#222b42')},colorLight:{value:new THREE.Color('#bdc6d4')},colorFast:{value:new THREE.Color('#d7ebfa')},colorInitial:{value:new THREE.Color('#b5d5ff')},glow:{value:1},reveal:{value:0},forming:{value:1},pixelRatio:{value:1},socialWeights:{value:new THREE.Vector4(1,0,0,0)},particleVolume:{value:assets.volume},volumeDistanceScale:{value:2},volumeRotation:{value:0},particlePositions:{value:null},simulationMix:{value:0},socialView:{value:0}})
  core.blending=THREE.CustomBlending
  core.blendSrc=THREE.SrcAlphaFactor
  core.blendDst=THREE.SrcColorFactor
  core.blendEquation=THREE.AddEquation
  const background = make(`uniform float screenLift;varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,1.,1.);}`,`${common}
    varying vec2 vUv;void main(){float edge=screenLift>0.?smoothstep(0.,.14,vUv.y):1.;gl_FragColor=vec4(sky(vUv),opacity*edge);}`)
  background.depthWrite=false;background.depthTest=false
  const halo=make(vertex,`${common}${surface}uniform float reveal;
    void main(){float r=length(vUv-.5);float alpha=ss(.5,.3,r)*ss(.3,.4,r)*ss(.03,.1,abs(vUv.x-.5));
      alpha*=mix(1.,.8,sin(time*2.+r+vUv.x*2.+vUv.y)*.5+.5);
      gl_FragColor=vec4(vec3(2.),alpha*reveal*opacity*.45);}`,{reveal:{value:0}},true)
  const chamberField=make(vertex,`${common}${surface}uniform sampler2D triangles;uniform sampler2D clouds;uniform float reveal;
    void main(){vec2 uv=vUv*vec2(10.,7.5);float n=texture2D(clouds,uv*.18+vec2(time*.015,-time*.03)).r;
      float grid=texture2D(triangles,uv*.7+vec2(0.,time*.008)).r;
      float alpha=grid*ss(.18,.55,n)*ss(0.,.15,vUv.y)*ss(1.,.7,vUv.y)*.065;
      gl_FragColor=vec4(.65,.8,1.,alpha*reveal*opacity);}`,{triangles:{value:assets.triangles},clouds:{value:assets.clouds},reveal:{value:0}},true)
  const accretion=make(vertex,`${common}${surface}
    void main(){vec2 p=(vUv-.5)*2.;float r=length(p);float a=atan(p.y,p.x);
      float edge=exp(-abs(r-.48)*100.);
      float dust=exp(-abs(r-.52)*24.)*(.65+.35*sin(a*19.+r*90.-time*.2));
      float lens=exp(-abs(r-.46)*170.);
      vec3 light=mix(vec3(.12,.48,.64),vec3(.6,.36,.18),sin(a+.7)*.5+.5);
      vec3 color=light*(edge*.9+dust*.3)+vec3(.35,.65,.8)*lens;
      float horizon=1.-smoothstep(.43,.47,r);
      float alpha=max(horizon*.96,clamp(edge+dust,0.,1.));
      gl_FragColor=vec4(color,alpha*opacity*night);
    }`)
  accretion.depthWrite=false
  const materials = [accretion,...rings,...fields,plasma,tunnel,floor,core,background,halo,chamberField]
  for (const material of materials) Object.assign(material.uniforms, skyUniforms)
  return { accretion,shared,rings,fields,plasma,tunnel,floor,core,background,halo,chamberField,materials,dispose:()=>materials.forEach(material=>material.dispose()) }
}
