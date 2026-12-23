const assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
;(async()=>{
 const b=await chromium.launch({channel:'msedge'})
 try{
  const page=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{
      const ctx=new AudioContext(),out=ctx.createMediaStreamDestination()
      const osc=ctx.createOscillator(),gain=ctx.createGain()
      osc.connect(gain).connect(out)
      osc.start()
      await ctx.resume()
      const cue=()=>{
        const n=document.querySelector('.phrase .now')?.textContent
        osc.frequency.value=({G:196,D:293.665,A:440,E:659.255})[n]||440
        gain.gain.value=n==='-'?0:.4
      }
      new MutationObserver(cue).observe(document.querySelector('.phrase'),{attributes:true,subtree:true})
      cue()
      return out.stream
    }
  })
  await page.goto(pathToFileURL(path.resolve('dist/v0.7/听谱练习室.html')).href)
  await page.waitForSelector('#prPaper svg')
  await page.tap('#listen')
  await page.waitForFunction(()=>document.querySelector('#pitch').textContent.includes('音准'))
  await page.fill('#prBpm','180')
  await page.locator('#prBpm').blur()
  await page.tap('#follow')
  await page.waitForSelector('.phrase .now')
  await page.tap('#follow')
  assert.equal(await page.textContent('#follow'),'继续')
  await page.tap('#follow')
  await page.waitForFunction(()=>document.querySelector('#feedback').textContent.includes('命中 ')&&document.querySelector('#feedback').textContent.includes('/ 28'),null,{timeout:25000})
  console.log(await page.textContent('#feedback'))
  assert.equal(await page.locator('.phrase .good').count(),32)
  assert.equal(await page.getAttribute('#prPlay','aria-pressed'),'false')
  assert.deepEqual(errors,[])
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
