import assert from 'node:assert/strict'
import { browser, wait } from './browser-session.mjs'

// What visitors get when something fails while the page loads: a phone that loses its
// connection, or one that has no memory left for a moment.
const url=process.env.PORTFOLIO_URL||'http://localhost:3000',page=await browser()
const app=name=>page.evaluate(`document.querySelector('#app')?.dataset.${name}`)
const until=async(condition,message,seconds=40)=>{
  for(let i=0;i<seconds*5;i++){if(await condition())return;await wait(200)}
  assert.fail(message)
}
const ready=async()=>await app('heroReady')==='true'&&await app('crystalReady')==='true'&&await app('ringsReady')==='true'
let script
const open=async failures=>{
  if(script)await page.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:script})
  script=(await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.failures=${JSON.stringify(failures)};window.asked={};
    const failing=address=>{
      const name=Object.keys(failures).find(name=>address.includes(name));
      if(!name)return false;
      asked[name]=(asked[name]||0)+1;return asked[name]<=failures[name];
    };
    const fetchOriginal=window.fetch,WorkerOriginal=window.Worker;
    window.fetch=(input,...rest)=>failing(input instanceof Request?input.url:String(input))?Promise.reject(new TypeError('Failed to fetch')):fetchOriginal(input,...rest);
    window.Worker=class extends WorkerOriginal{constructor(address,options){super(failing(String(address))?'/workers/missing.js':address,options)}};
  `})).identifier
  await page.send('Page.navigate',{url})
}
try{
  // One file of every section fails twice, and so does the worker of the last one.
  const twice={'/geometry/ground.drc':2,'projects_crystal_normal':2,'ring-floor':2,'ring-core.js':2}
  await open(twice)
  await until(ready,'Every section loads although each of them failed at first')
  const asked=await page.evaluate('asked')
  for(const name of Object.keys(twice))assert(asked[name]>2,`${name} is asked for until it arrives`)
  for(const section of ['crystalError','ringsError'])assert.equal(await app(section),undefined,'A passing failure is not reported to the visitor')
  assert.deepEqual(page.errors,[],'No errors from failures that were made up for')
  console.log('PASS broken downloads and workers in every section',asked)

  // A section that cannot be had at all must not keep the visitor from the others.
  await open({crystal_core:1000})
  await until(async()=>await app('heroReady')==='true','The landscape does not need the crystals')
  await page.evaluate('scrollTo(0,(document.documentElement.scrollHeight-innerHeight)*.78)')
  await wait(500)
  assert.equal(await app('stage'),'igloo','Scrolling first waits for the crystals')
  await until(async()=>await app('stage')==='contact'&&await page.evaluate("Number(getComputedStyle(document.querySelector('.social-chamber')).opacity)>.9"),'The visitor reaches the contact section without the crystals')
  assert.equal(await app('crystalError'),'true')
  assert(await page.evaluate("getComputedStyle(document.querySelector('.crystal-unavailable')).display!=='none'"),'The crystals say that they are missing')
  await page.capture('recovery-without-crystals')
  await page.evaluate('failures.crystal_core=0')
  await until(async()=>await app('crystalReady')==='true','The crystals still arrive once they can be had')
  assert.equal(await app('crystalError'),undefined)
  assert.equal(await app('stage'),'contact','Their arrival does not move the visitor')
  assert.equal(page.errors.length,1,'One report of the section that was given up on')
  page.errors.length=0
  console.log('PASS a missing section neither blocks the journey nor stays missing')

  // Phones take the graphics away, and may not give them back at once.
  const loader=()=>page.evaluate("document.querySelector('#loader').dataset.ready"),message=()=>page.evaluate("document.querySelector('.fallback')?.innerText||''")
  await page.evaluate(`
    const getContext=HTMLCanvasElement.prototype.getContext;window.refused=0;window.graphicsBack=false;
    HTMLCanvasElement.prototype.getContext=function(kind,...rest){if(kind==='webgl2'&&!graphicsBack){refused++;return null}return getContext.call(this,kind,...rest)};
    window.lose=()=>{graphicsBack=true;const context=document.querySelector('#webgl canvas').getContext('webgl2');graphicsBack=false;context.getExtension('WEBGL_lose_context').loseContext()};
    lose()`)
  await until(async()=>await loader()==='false','The loading screen returns while the browser keeps the graphics')
  assert.equal(await message(),'')
  await until(async()=>/interrupted/.test(await message()),'After a while the visitor is told')
  assert(await page.evaluate('refused')>=4)
  await page.evaluate('graphicsBack=true')
  await until(async()=>await ready()&&await loader()==='true'&&await message()==='','The scene returns by itself with the graphics')
  await until(async()=>await app('stage')==='contact','It returns to where the visitor was')
  console.log('PASS graphics that come back late')

  await page.evaluate('lose();graphicsBack=true')
  await until(async()=>/interrupted/.test(await message()),'A second loss within a minute is left to the visitor',5)
  await page.evaluate("document.querySelector('.fallback button').click()")
  await until(ready,'The button brings the scene back')
  assert.equal(await message(),'')
  assert.deepEqual(page.errors,[],'No runtime or shader errors')
  console.log('PASS graphics lost twice in a row')
}finally{await page.close()}
