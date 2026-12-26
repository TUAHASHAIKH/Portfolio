import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import * as THREE from 'three'
import { gunzipSync } from 'node:zlib'

const modules = new Map()
async function load(name) {
  if (modules.has(name)) return modules.get(name)
  const source = await readFile(new URL(`../components/polar/${name}.ts`, import.meta.url), 'utf8')
  let code = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
  for (const match of [...code.matchAll(/from ['"]([^'"]+)['"]/g)]) {
    const spec = match[1]
    const url = spec.startsWith('./') ? await load(spec.slice(2)) : import.meta.resolve(spec)
    code = code.replace(match[0], `from ${JSON.stringify(url)}`)
  }
  const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  modules.set(name,url)
  return url
}
const { makeIceBatch } = await import(await load('ice-batch'))
const { compileForTarget } = await import(await load('shader-preparation'))
const { ParticleSimulation, shapeImage } = await import(await load('particle-simulation'))
const { ParticleFlow } = await import(await load('particle-flow'))
const { readyJourneyTarget } = await import(await load('scene-readiness'))
const { adaptResolution, frameBudget, gpuDeadline, recordGpu } = await import(await load('resolution'))
const { followDisplay } = await import(await load('frame-clock'))
const { WIND_SWAY, windFlake } = await import(await load('wind-motion'))
const { decodeCrystalEnvironment } = await import(await load('crystal-environment'))
const { makeIce } = await import(await load('crystal-ice'))
const { blockRaycast } = await import(await load('block-raycast'))
const { directPasses } = await import(await load('direct-passes'))
const { keepTrying, patience } = await import(await load('keep-trying'))

test('blur passes are only repeated directly once three has drawn them, in order and with their latest settings', () => {
  const calls=[],kept=new Map()
  const properties={get:item=>{if(!kept.has(item))kept.set(item,{});return kept.get(item)}}
  const gl={FRAMEBUFFER:1,TEXTURE_2D:2,COLOR_BUFFER_BIT:3,TRIANGLES:4,TEXTURE0:100,getAttribLocation:(program,name)=>program[name],clear:()=>calls.push('clear'),drawArrays:(mode,start,count)=>calls.push(`draw ${count}`)}
  const state={bindFramebuffer:(_,frame)=>calls.push(`into ${frame}`),viewport:size=>calls.push(`size ${size.z}`),useProgram:program=>calls.push(`use ${program.name}`),bindTexture:(_,texture,unit)=>calls.push(`${texture} at ${unit}`)}
  const renderer={properties,state,getContext:()=>gl}
  const material=(name,position=0)=>{
    const texture=new THREE.Texture(),item=new THREE.ShaderMaterial({uniforms:{source:{value:texture},strength:{value:1},unused:{value:2}}})
    const slots={source:{cache:[]},strength:{cache:[],setValue:(_,value)=>calls.push(`strength ${value}`)}}
    const draw=()=>{
      properties.get(item).currentProgram={program:{name,position,uv:1},getUniforms:()=>({map:slots})}
      properties.get(texture).__webglTexture=`picture of ${name}`;slots.source.cache[0]=3
    }
    return {item,draw}
  }
  const bright=material('bright'),across=material('across'),down=material('down')
  const passes=[across,down].map(({item},index)=>({material:item,destination:new THREE.WebGLRenderTarget(64>>index,64>>index)}))
  assert.equal(directPasses(renderer,bright.item,passes),null,'nothing has been drawn')
  for(const {draw} of [bright,across,down])draw()
  assert.equal(directPasses(renderer,bright.item,passes),null,'the buffers do not exist yet')
  passes.forEach(({destination},index)=>{properties.get(destination).__webglFramebuffer=`buffer ${index}`})
  const repeat=directPasses(renderer,bright.item,passes)
  assert.deepEqual(calls,[])
  across.item.uniforms.strength.value=.5
  repeat()
  assert.deepEqual(calls,[
    'into buffer 0','size 64','clear','use across','strength 0.5','picture of across at 103','draw 3',
    'into buffer 1','size 32','clear','use down','strength 1','picture of down at 103','draw 3',
  ])
  const other=material('other',2);other.draw()
  assert.equal(directPasses(renderer,bright.item,[{...passes[0],material:other.item}]),null,'the triangle would not fit this program')
})

test('the pointer finds the same spots on the ice as a test of every triangle', () => {
  const geometry=new THREE.TorusKnotGeometry(1,.35,96,14)
  geometry.setAttribute('uv1',geometry.getAttribute('uv').clone())
  const material=new THREE.MeshBasicMaterial(),all=new THREE.Mesh(geometry,material),blocks=new THREE.Mesh(geometry,material)
  blocks.raycast=blockRaycast(geometry)
  let random=7,found=0,tested=0
  const next=()=>(random=random*16807%2147483647)/2147483647-.5
  const read=geometry.index.getX.bind(geometry.index)
  geometry.index.getX=index=>{tested++;return read(index)}
  const cost=[0,0]
  for(let turn=0;turn<300;turn++) {
    for(const mesh of [all,blocks]){mesh.position.set(turn%7*.1,.2,-.3);mesh.rotation.set(turn,turn*.7,.2);mesh.scale.setScalar(.7);mesh.updateMatrixWorld(true)}
    const origin=new THREE.Vector3(next()*2,next()*2,4),aim=new THREE.Vector3(next()*3,next()*3,-.3)
    const raycaster=new THREE.Raycaster(origin,aim.sub(origin).normalize())
    const [expected,actual]=[all,blocks].map((mesh,index)=>{tested=0;const hits=raycaster.intersectObject(mesh);cost[index]+=tested;return hits})
    assert.deepEqual(actual.map(hit=>[hit.distance,hit.faceIndex,...hit.point,...hit.uv1]),expected.map(hit=>[hit.distance,hit.faceIndex,...hit.point,...hit.uv1]))
    assert.ok(actual.every(hit=>hit.object===blocks))
    found+=expected.length
  }
  assert.ok(found>150,`${found} hits`)
  assert.ok(cost[1]<cost[0]/10,`${cost[1]} of ${cost[0]} corners read`)
  assert.deepEqual(geometry.drawRange,{start:0,count:Infinity},'the mesh must still be drawn whole')
})

test('a failed download is tried again after growing pauses, at once when the connection returns, and never after leaving', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const online=new Set();globalThis.window={addEventListener:(_,end)=>online.add(end),removeEventListener:(_,end)=>online.delete(end)};t.after(()=>{delete globalThis.window})
  const after=async time=>{t.mock.timers.tick(time);for(let i=0;i<8;i++)await null}
  let tries=0,works=false,left=false
  const failures=[],attempt=async()=>{tries++;if(!works)throw new Error('offline');return 'loaded'},failed=(error,times)=>failures.push(times)
  const result=keepTrying(attempt,failed)
  await after(0);assert.equal(tries,1)
  await after(999);assert.equal(tries,1);await after(1);assert.equal(tries,2)
  await after(1999);assert.equal(tries,2);await after(1);assert.equal(tries,3)
  await after(10);for(const end of [...online])end()
  await after(0);assert.equal(tries,4,'The connection is back')
  await after(8000);assert.equal(tries,5);await after(15000);assert.equal(tries,6);await after(14999);assert.equal(tries,6,'Never more than a quarter of a minute')
  works=true;await after(1);assert.equal(await result,'loaded')
  assert.deepEqual(failures,[1,2,3,4,5,6]);assert.equal(online.size,0)
  works=false;tries=0
  const abandoned=keepTrying(attempt,failed,()=>left);await after(0);left=true;await after(1000)
  assert.equal(await abandoned,undefined);assert.equal(tries,1,'Nothing is loaded for a scene that is gone')
})

test('silent workers are given up on together, but slow ones and a page in the background are not', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  globalThis.document={hidden:false};t.after(()=>{delete globalThis.document})
  const arrive=async()=>{for(let i=0;i<5;i++)await null},tick=async seconds=>{for(let i=0;i<seconds;i++){await arrive();t.mock.timers.tick(1000);await arrive()}}
  const answered=patience(10),answers=[]
  const ask=name=>{let answer,refuse;answered(new Promise((resolve,reject)=>{answer=resolve;refuse=reject})).then(value=>answers.push(`${name}: ${value}`),error=>answers.push(`${name}: ${error.message}`));return {answer,refuse}}
  const slow=ask('slow'),next=ask('next'),silent=ask('silent'),stuck=ask('stuck')
  await tick(9);slow.answer('done')
  // Every answer shows that the others are still being worked on.
  await tick(9);next.refuse(new Error('damaged'))
  await tick(9);assert.deepEqual(answers,['slow: done','next: damaged'])
  document.hidden=true;await tick(60);document.hidden=false
  assert.equal(answers.length,2,'A sleeping page does not count')
  await tick(1);assert.deepEqual(answers.slice(2),['silent: A worker stopped answering','stuck: A worker stopped answering'])
  silent.answer('too late');await tick(20);assert.equal(answers.length,4)
  const later=ask('later');await tick(9);later.answer('done');await tick(1);assert.equal(answers.at(-1),'later: done')
})

test('textures unpacked away from the page are the same files with plain pixels', async () => {
  const { read } = await import('three/addons/libs/ktx-parse.module.js'), { ZSTDDecoder } = await import('three/addons/libs/zstddec.module.js')
  const own=new ZSTDDecoder(),worker=globalThis.self={}
  await own.init()
  try {
    await import(await load('texture-worker'))
    for(const name of ['grade','crystal_mist','ring_core_volume']) {
      const packed=new Uint8Array(await readFile(new URL(`../public/scene/textures/${name}.ktx2`,import.meta.url))),before=read(packed)
      const { file }=await new Promise(resolve=>{worker.postMessage=resolve;worker.onmessage({data:{id:1,packed:packed.slice().buffer}})})
      const after=read(new Uint8Array(file)),{ levelData,uncompressedByteLength }=before.levels[0]
      assert.equal(after.supercompressionScheme,0)
      assert.deepEqual([after.vkFormat,after.pixelWidth,after.pixelHeight,after.pixelDepth],[before.vkFormat,before.pixelWidth,before.pixelHeight,before.pixelDepth])
      assert.equal(Buffer.compare(after.levels[0].levelData,own.decode(levelData,uncompressedByteLength)),0,name)
    }
    const refused=await new Promise(resolve=>{worker.postMessage=resolve;worker.onmessage({data:{id:2,packed:new ArrayBuffer(200)}})})
    assert(refused.error&&refused.id===2,'Anything else is handed back to the loader of three')
  } finally { delete globalThis.self }
})

test('the ice finds its places in the shader of three and does not change its own program key', () => {
  const texture=new THREE.Texture()
  const ice=makeIce({side:THREE.BackSide,behind:texture,behindClear:texture,environment:texture,roughness:texture,normal:texture,triangles:texture,frost:{value:texture},tint:[1,1,1],tintStrength:.2,surfaceRoughness:1})
  const { vertexShader,fragmentShader }=THREE.ShaderLib.physical,shader={uniforms:{},vertexShader,fragmentShader}
  const before=JSON.stringify(ice.defines)
  ice.onBeforeCompile(shader)
  // three looks a finished program up by these: a change here means building it twice.
  assert.equal(JSON.stringify(ice.defines),before)
  assert(!shader.fragmentShader.includes('#include <transmission'))
  assert(shader.vertexShader.includes('vFrostUv=frostUv;'))
  for(const name of ['behind','behindClear','surfaceFrost','frostTriangles'])assert(shader.fragmentShader.includes(`uniform sampler2D ${name};`)&&shader.uniforms[name],name)
  ice.dispose()
})

test('empty fluid sleeps, wakes on a stroke, and keeps the full pressure and decay passes', () => {
  const flow=new ParticleFlow(),screen={},color=new THREE.Color(.2,.3,.4)
  let current=screen,clears=0
  const passes=[]
  const renderer={
    getRenderTarget:()=>current,setRenderTarget:target=>{current=target},
    getClearColor:target=>target.copy(color),getClearAlpha:()=>.6,setClearColor:()=>{},
    clear:()=>{clears++},render:scene=>passes.push(scene.children[0].material.uniforms.pass.value),
  }
  const point=new THREE.Vector2(.5,.5),previous=point.clone()
  for(let frame=0;frame<120;frame++)flow.update(renderer,1/60,point,previous,false,1)
  assert.equal(clears,5,'Every feedback buffer starts clear')
  assert.deepEqual(passes,[],'A zero field needs no GPU draws')
  flow.update(renderer,1/60,point,previous,true,1)
  assert.deepEqual(passes,[],'A stationary pointer is not a fluid impulse')
  point.x+=.1
  flow.update(renderer,1/60,point,previous,true,1)
  assert.deepEqual(passes,[0,1,2,3,3,3,4,5],'A stroke retains all pressure iterations')
  passes.length=0
  flow.update(renderer,1/60,point,previous,false,1)
  assert.deepEqual(passes,[1,2,3,3,3,4,5],'The moving field continues after the pointer leaves')
  flow.clear();passes.length=0
  flow.update(renderer,1/60,point,previous,false,1)
  assert.equal(clears,10)
  assert.deepEqual(passes,[])
  assert.equal(current,screen,'Every early return restores the render destination')
  flow.dispose()
})

test('baked lighting retains finite HDR samples and the original cube-UV layout', async () => {
  const bytes=gunzipSync(await readFile(new URL('../public/scene/textures/crystal_environment.bin.gz',import.meta.url)))
  const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)
  const texture=decodeCrystalEnvironment(buffer)
  assert.equal(texture.image.width,384)
  assert.equal(texture.image.height,512)
  assert.equal(texture.mapping,THREE.CubeUVReflectionMapping)
  assert.equal(texture.type,THREE.HalfFloatType)
  assert.equal(texture.colorSpace,THREE.LinearSRGBColorSpace)
  const samples=texture.image.data
  let brightest=0
  for(let i=0;i<samples.length;i++){
    const value=THREE.DataUtils.fromHalfFloat(samples[i])
    assert(Number.isFinite(value),'Every prefiltered sample must be finite')
    if(i%4!==3)brightest=Math.max(brightest,value)
  }
  assert(brightest>1,'Preserve HDR highlights rather than flattening to an LDR image')
  assert.throws(()=>decodeCrystalEnvironment(buffer.slice(0,32)),/dimensions/)
  assert.throws(()=>decodeCrystalEnvironment(new ArrayBuffer(12)),/header/)
  texture.dispose()
})

test('cold scrolling waits for painted successors without discarding scroll intent', () => {
  assert.equal(readyJourneyTarget(1,false,false,false),0)
  assert.equal(readyJourneyTarget(1,true,false,false),.02)
  assert.equal(readyJourneyTarget(.01,true,false,false),.01)
  assert.equal(readyJourneyTarget(8,true,true,false),3.25)
  assert.equal(readyJourneyTarget(1,true,true,false),1)
  assert.equal(readyJourneyTarget(8,true,true,true),8)
})

test('batched ice retains every vertex, triangle, UV and independent block transform', () => {
  const pieces = [new THREE.BoxGeometry(), new THREE.SphereGeometry(1,8,6)].map((geometry,index) => {
    geometry.setAttribute('emission',new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count).fill(.3+index),1))
    return {geometry,center:new THREE.Vector3(index*4,2,3),seed:new THREE.Vector3()}
  })
  const texture = new THREE.Texture()
  const batch = makeIceBatch({pieces,closed:texture,opened:texture})
  let vertexOffset=0, indexOffset=0
  for (const [id,piece] of pieces.entries()) {
    const matrix = new THREE.Matrix4().compose(piece.center,new THREE.Quaternion().setFromEuler(new THREE.Euler(.2,.3,.5,'YZX')),new THREE.Vector3(1,1,1))
    batch.write(id,matrix,.2+id,.1+id)
    const packed = new THREE.Matrix4().fromArray(batch.texture.image.data,id*20)
    for (const name of ['position','normal','uv','emission']) {
      const original=piece.geometry.getAttribute(name),merged=batch.geometry.getAttribute(name)
      assert.deepEqual(Array.from(merged.array.slice(vertexOffset*original.itemSize,(vertexOffset+original.count)*original.itemSize)),Array.from(original.array))
    }
    for(let i=0;i<piece.geometry.index.count;i++)assert.equal(batch.geometry.index.getX(indexOffset+i),piece.geometry.index.getX(i)+vertexOffset)
    for(let i=0;i<piece.geometry.getAttribute('position').count;i++) {
      assert.equal(batch.geometry.getAttribute('pieceIndex').getX(vertexOffset+i),id)
      const point=new THREE.Vector3().fromBufferAttribute(piece.geometry.getAttribute('position'),i)
      assert(point.clone().applyMatrix4(matrix).distanceTo(point.applyMatrix4(packed))<1e-6)
    }
    assert(Math.abs(batch.texture.image.data[id*20+16]-(.2+id))<1e-6)
    assert(Math.abs(batch.texture.image.data[id*20+17]-(.1+id))<1e-6)
    vertexOffset+=piece.geometry.getAttribute('position').count
    indexOffset+=piece.geometry.index.count
  }
  assert.equal(batch.geometry.getAttribute('position').count,vertexOffset)
  assert.equal(batch.geometry.index.count,indexOffset)
  batch.dispose();pieces.forEach(p=>p.geometry.dispose());texture.dispose()
})

test('shader preparation uses the HDR destination and restores it before awaiting', async () => {
  const screen={name:'previous'},target={name:'HDR'}
  let current=screen,finish
  const renderer={getRenderTarget:()=>current,setRenderTarget:value=>{current=value},compileAsync:()=>{assert.equal(current,target);return new Promise(resolve=>{finish=resolve})}}
  const promise=compileForTarget(renderer,{}, {},target)
  assert.equal(current,screen)
  finish();await promise
  renderer.compileAsync=()=>{throw Error('compile failure')}
  assert.throws(()=>compileForTarget(renderer,{}, {},target),/compile failure/)
  assert.equal(current,screen)
})

test('the simulation keeps all 150,000 contact grains in buffers of the size their images have', () => {
  const volume=new THREE.Texture(),image=shapeImage(new Float32Array(256*586*4))
  const simulation=new ParticleSimulation([image,image,image,image],[volume])
  assert.equal(simulation.position.image.width,256)
  assert.equal(simulation.position.image.height,586)
  assert.equal(simulation.position.type,THREE.FloatType)
  // On phones that cannot draw into full floats.
  const coarse=new ParticleSimulation([image,image,image,image],[volume],false)
  assert.equal(coarse.position.type,THREE.HalfFloatType);assert.equal(coarse.velocity.type,THREE.HalfFloatType)
  coarse.dispose();simulation.dispose();image.dispose();volume.dispose()
})

// A 60 Hz screen fed by a device whose GPU time grows with the pixels it draws.
// `cap` is the shortest frame the browser itself allows, in milliseconds.
// `overdue` is how long after the deadline a busy processor gets round to asking.
function runDevice(budget, seconds, gpu, { script = 3, cap = 1000 / 60, minimum = .6, overdue = 0 } = {}) {
  const result = { changes: 0, late: 0, frames: 0, coarse: 0 }
  for (let time = 0; time < seconds;) {
    const work = script + gpu(budget.scale, time), scale = budget.scale
    const delta = Math.max(cap, Math.ceil(Math.max(script, work - script) / (1000 / 60) - 1e-6) * 1000 / 60) / 1000
    const deadline = gpuDeadline(budget)
    if (script < deadline) recordGpu(budget, work <= deadline + overdue, overdue)
    adaptResolution(budget, delta, minimum, true)
    if (budget.scale !== scale) result.changes++
    if (delta > .0205) result.late++
    if (budget.scale < 1) result.coarse++
    result.frames++
    time += delta
  }
  return result
}

test('animation steps follow screen refreshes, not the moment a busy callback starts', t => {
  let now = 1000, refresh
  t.mock.method(performance, 'now', () => now)
  t.mock.method(console, 'warn', () => {}) // three deprecates Clock, which fiber still uses
  const clock = new THREE.Clock(), original = clock.getDelta
  const release = followDisplay(clock, callback => { refresh = callback; return () => { refresh = null } })
  clock.start()
  const steps = [998, 1015, 1031, 1048, 1065].map((time, index) => { now = time + [0, 7, 1, 9, 2][index]; refresh(time); return Math.round(clock.getDelta() * 1000) })
  assert.deepEqual(steps, [0, 17, 16, 17, 17])
  assert(Math.abs(clock.elapsedTime - .067) < 1e-9)
  // Pausing a hidden tab restarts the clock; the time away must not be one step.
  clock.stop(); now = 90_000; clock.start(); refresh(90_003)
  assert(clock.getDelta() < .01)
  release()
  assert.equal(refresh, null);assert.equal(clock.getDelta, original)
})

test('every snowflake is where 60 original wind steps a second would have carried it', () => {
  for (const seed of [.03, .2, .49, .51, .8, .97]) {
    const origin = [3, -4, 11], flake = windFlake(...origin, seed), position = [...origin], velocity = [0, 0, 0]
    for (let step = 1; step <= 60 * 90; step++) {
      const time = step / 60
      velocity[0] = (velocity[0] + (Math.sin(time * .2 + seed * 15.6547) + Math.sign(seed - .5) * 2) * .00075 + .0025) * .9
      velocity[1] = (velocity[1] - .004 * (.5 + .3 * ((seed * 31.342) % 1))) * .9
      velocity[2] = (velocity[2] + .0025) * .9
      for (let axis = 0; axis < 3; axis++) position[axis] += velocity[axis]
      // Snow is still invisible during the first two seconds of the entrance.
      if (step % 600 && step !== 120) continue
      const solved = flake.start.map((start, axis) => start + flake.drift[axis] * time + (axis ? 0 : WIND_SWAY * Math.sin(time * .2 + flake.phase)))
      solved.forEach((value, axis) => assert(Math.abs(value - position[axis]) < 1e-4, `seed ${seed}, ${time} s, axis ${axis}: ${value} instead of ${position[axis]}`))
    }
  }
})

test('a capable device keeps full resolution and is never questioned', () => {
  const budget = frameBudget()
  const { changes, late } = runDevice(budget, 60, scale => 2 + 9 * scale * scale)
  assert.equal(budget.scale, 1);assert.equal(changes, 0);assert.equal(late, 0)
  assert.equal(gpuDeadline(budget), 0)
})

test('an overloaded GPU reaches a sustainable resolution quickly and then stays there', () => {
  const budget = frameBudget(), cost = scale => 2 + 30 * scale * scale
  runDevice(budget, 2, cost)
  assert(budget.scale < .75 && budget.scale >= .6, String(budget.scale))
  const { changes, late } = runDevice(budget, 120, cost)
  assert.equal(changes, 0);assert.equal(late, 0)
})

test('resolution is not spent on lateness that fewer pixels cannot fix', () => {
  // A power saver that halves the frame rate.
  const saver = frameBudget()
  assert.equal(runDevice(saver, 20, () => 8, { cap: 1000 / 30 }).coarse, 0)
  // Scripts that fill the frame, or leave no time to ask. That takes a try to find
  // out, a second long, and the tries become rare.
  for (const options of [{ script: 24 }, { script: 14, cap: 1000 / 30, overdue: 12 }]) {
    const budget = frameBudget()
    const { coarse, frames } = runDevice(budget, 120, scale => 8 * scale * scale, options)
    assert.equal(budget.scale, 1)
    assert(coarse > 0 && coarse / frames < .06, `${coarse} of ${frames} frames`)
  }
})
test('a slow processor that asks its slow GPU too late finds out by trying', () => {
  const budget = frameBudget(), slow = { script: 12, overdue: 25 }, cost = scale => 2 + 24 * scale * scale
  runDevice(budget, 3, cost, slow)
  assert(budget.scale < .8 && budget.scale >= .75, String(budget.scale))
  const { changes, late } = runDevice(budget, 2, cost, slow)
  assert.equal(changes, 0);assert.equal(late, 0)
  // It takes the resolution back once in a while, and less and less often.
  const { late: lost, frames } = runDevice(budget, 180, cost, slow)
  assert(lost / frames < .03, `${lost} of ${frames} frames late`)
  // When the load has gone, it stays there.
  runDevice(budget, 260, scale => 4 * scale * scale, slow)
  assert.equal(budget.scale, 1)
})

test('sections of different weight settle on one resolution instead of alternating', () => {
  const budget = frameBudget(), cost = (scale, time) => 2 + (time % 20 < 10 ? 6 : 20) * scale * scale
  runDevice(budget, 180, cost)
  const { changes, late, frames } = runDevice(budget, 120, cost)
  assert(changes <= 4, `${changes} changes in two minutes`)
  assert(late / frames < .02, `${late} of ${frames} frames late`)
})

test('resolution returns once the load has gone, respects its floor and ignores a single stall', () => {
  const budget = frameBudget()
  runDevice(budget, 10, scale => 60 * scale * scale)
  assert.equal(budget.scale, .6)
  runDevice(budget, 40, scale => 3 * scale * scale)
  assert.equal(budget.scale, 1)
  adaptResolution(budget, 1.4, .6, true)
  runDevice(budget, 5, scale => 3 * scale * scale)
  assert.equal(budget.scale, 1)
})

test('a device below ten frames per second is helped too, but two stalls in a row are not such a device', () => {
  const budget = frameBudget()
  runDevice(budget, 10, scale => 140 * scale * scale)
  assert.equal(budget.scale, .6)
  const loading = frameBudget()
  for (const delta of [1.4, .9, 1 / 60, 1 / 60, .3, .2]) adaptResolution(loading, delta, .6, true)
  assert.equal(loading.scale, 1)
})

test('the files fetched ahead are exactly those that the next section asks for', async () => {
  const { CRYSTAL_FILES, RING_FILES } = await import(await load('downloads'))
  for (const [names, files] of [[['crystal-assets', 'crystal-environment'], CRYSTAL_FILES], [['ring-assets'], RING_FILES]]) {
    const source = (await Promise.all(names.map(name => readFile(new URL(`../components/polar/${name}.ts`, import.meta.url), 'utf8')))).join('\n')
    const asked = [...source.matchAll(/\b(geometry|texture)\('([\w-]+)'/g)].map(([, kind, name]) => kind === 'geometry' ? `/scene/geometry/${name}.drc` : `/scene/textures/${name}.ktx2`)
    asked.push(...[...source.matchAll(/download\('([^']+)'/g)].map(match => match[1]))
    assert.deepEqual([...files].sort(), asked.sort())
    for (const file of files) assert((await readFile(new URL(`../public${file}`, import.meta.url))).length, file)
  }
})
test('the next files wait for a free line, serve once, and are asked for again when they failed', async () => {
  const { download, fetchAhead } = await import(await load('downloads'))
  const original = globalThis.fetch, asked = [], answers = {}
  globalThis.fetch = url => new Promise((resolve, reject) => {
    asked.push(url)
    answers[url] = works => works ? resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }) : reject(new Error('Offline'))
  })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  try {
    const own = [download('ice'), download('snow')]
    fetchAhead(['crystal', 'frost'])
    answers.ice(true); await own[0]
    assert.deepEqual(asked, ['ice', 'snow'], 'Nothing competes with the section itself')
    answers.snow(false); await assert.rejects(own[1])
    assert.deepEqual(asked.splice(0), ['ice', 'snow', 'crystal', 'frost'])
    answers.crystal(true); answers.frost(false); await settle()
    const crystal = await download('crystal'), frost = download('frost')
    await settle()
    assert.deepEqual(asked.splice(0), ['frost'], 'Only the one that failed is asked for again')
    answers.frost(true); await frost
    const again = download('crystal')
    await settle(); answers.crystal(true)
    assert.notEqual(await again, crystal, 'A file that a worker has taken over is not handed out twice')
    assert.deepEqual(asked, ['crystal'])
  } finally { globalThis.fetch = original }
})
