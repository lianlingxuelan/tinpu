// Optional local smoke test. Run from the project directory with Playwright Core available.
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core')
const assert=require('node:assert/strict'), fs=require('fs')
const f=fs.readFileSync('试听工程/v0.3/the-arena/参考谱对照/The Arena 小提琴对照.html','utf8')
const d=JSON.parse(f.match(/const data=(\{.*\});/)[1])
const conv=ns=>ns.map(([t,l,p])=>[d.orig+t*d.unit,l*d.unit,p])
const sample={title:'The Arena',subtitle:'Lindsey Stirling　·　4/4　·　156 小节　·　按参考谱推算约 176 BPM',arena:true,bars:Array.from({length:157},(_,i)=>d.orig+i*16*d.unit),ref:conv(d.tracks[0][0]),variants:d.tracks.map(([r,g],i)=>({name:['小提琴专提 · 自动 88 BPM（已有草谱）','小提琴专提 · 手动 176 BPM（复测）','整曲混音 · 手动 176 BPM（复测）'][i],notes:conv(g)})),audio:d.audio,images:d.images,pos:d.pos}
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
 try{
  const p=await browser.newPage({viewport:{width:1190,height:960}})
  const errs=[]
  p.on('pageerror',e=>{errs.push(e.message);console.log(e.message)})
  await p.setContent('<!doctype html><main><div id="host"></div></main>')
  await p.addStyleTag({path:'web/app.css'})
  await p.addStyleTag({path:'web/compare.css'})
  await p.addScriptTag({type:'module',content:fs.readFileSync('web/compare.js','utf8')+'\nwindow.mount=mountComparison;'})
  await p.waitForFunction(()=>window.mount)
  await p.evaluate(sample=>{
    window.sample=sample
    window.view=window.mount(document.getElementById('host'),sample,{onMark:m=>window.marks=m})
  },sample)
  p.setDefaultTimeout(4000)
  const l=sel=>p.locator('[data-c="'+sel+'"]')
  assert.equal(await l('map').locator('button').count(),156)
  console.log(await l('local').innerText(),await l('count').innerText())
  const snap=async s=>{if(process.env.COMPARE_SNAP)await p.screenshot({path:process.env.COMPARE_SNAP+s+'.png'})}
  await snap('pc')
  for(let i=0;i<4;i++){
   await p.locator('[data-track="'+i+'"]').click()
   await l('play').click()
   await p.waitForFunction(()=>document.querySelector('[data-c=cursor]').getAttribute('visibility')==='visible')
   await l('play').click()
  }
  await l('mark').click()
  assert.deepEqual(await p.evaluate(()=>window.marks),[119])
  for(const b of [1,9,19,20,59,61,111,119,156]){
   await l('map').locator('button').nth(b-1).click()
   assert.equal(await l('bar').inputValue(),String(b))
  }
  await l('marked').click()
  assert.equal(await l('bar').inputValue(),'119')
  await l('mark').click()
  assert.deepEqual(await p.evaluate(()=>window.marks),[])
  for(let i=0;i<3;i++){
   await l('setting').selectOption({index:i})
   assert.equal(await l('count').innerText(),[396,414,405][i]+' / 625')
  }
  const download=p.waitForEvent('download')
  await l('csv').click()
  const file=await download
  assert.equal(fs.readFileSync(await file.path(),'utf8').split('\r\n').length,157)
  await p.setViewportSize({width:390,height:844})
  await p.evaluate(()=>window.view.go(59))
  assert.equal(await p.evaluate(()=>document.body.scrollWidth),390)
  await snap('mobile')
  await p.evaluate(()=>{
   window.view.destroy()
   const {images,variants,bars}=window.sample
   window.view=window.mount(document.getElementById('host'),{images,variants,bars,title:'<example>',ref:[]})
  })
  await l('photoPage').selectOption('1')
  await l('expand').click()
  assert.equal(await l('count').isVisible(),false)
  assert.equal(await p.locator('[data-track="2"]').isDisabled(),true)
  await p.evaluate(()=>window.view.destroy())
  assert.deepEqual(errs,[])
  console.log('Desktop, mobile, audio ×4, navigation, CSV, bookmarking and image-only OK.')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

