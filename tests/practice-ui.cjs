// Run with playwright-core. Optional arguments: local TingPu URL and a sample .tingpu project.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {chromium}=require('playwright-core')

const synthetic='https://practice.test/'
const base=process.argv[2]||synthetic
const project=process.argv[3]
const bar='<note><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>'.repeat(3)
const xml='<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">'+
  Array.from({length:96},(_,i)=>'<measure number="'+(i+1)+'">'+(i?'':'<attributes><divisions>1</divisions><time><beats>3</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="100"/></direction>')+bar+'</measure>').join('')+
  '</part></score-partwise>'

async function run(){
 const b=await chromium.launch({executablePath:process.env.CHROME_EXE||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
 try{
  for(const mobile of [false,true]){
   const ctx=await b.newContext({isMobile:mobile,hasTouch:mobile,viewport:mobile?{width:390,height:844}:{width:1280,height:820}})
   const p=await ctx.newPage(),errors=[]
   p.setDefaultTimeout(15000)
   p.on('pageerror',e=>errors.push(e.message))
   if(base===synthetic)await p.route('**/*',r=>{
     const u=new URL(r.request().url())
     const file=u.pathname==='/'?'index.html':u.pathname.slice(1)
     if(u.origin+'/'!==synthetic||!/^([a-z-]+[.](css|html|js|svg)|vendor\/[a-z-]+\.mjs)$/.test(file))return r.abort()
     return r.fulfill({body:fs.readFileSync('web/'+file),contentType:/js$/.test(file)?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':'text/html;charset=utf-8'})
   })
   await p.goto(base)
   const click=id=>mobile?p.tap('#'+id):p.click('#'+id)
   await click('practiceTab')
   await p.waitForSelector('#prPaper svg')
   assert.equal(await p.inputValue('#prBpm'),'80')
   await p.setInputFiles('#prFile',{name:'旋律.musicxml',mimeType:'application/xml',buffer:Buffer.from(xml)})
   await p.waitForFunction(()=>document.querySelector('#prTitle').textContent==='旋律')
   assert.equal(await p.inputValue('#prMeter'),'3')
   assert.equal(await p.inputValue('#prBpm'),'100')
   await click('prNext')
   assert.match(await p.textContent('#prPage'),/^2 \//)
   await p.keyboard.press('ArrowLeft')
   assert.match(await p.textContent('#prPage'),/^1 \//)
   await click('prLarger')
   assert.equal(await p.textContent('#prFit'),'120%')
   for(const [width,height] of (mobile?[[320,640],[390,844],[844,390],[720,900],[390,844]]:[[1280,820],[990,720]])){
     await p.setViewportSize({width,height})
     assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#prViewport').scrollWidth>document.querySelector('#prViewport').clientWidth),'score overflow '+width)
   }
   await p.setInputFiles('#prFile',{name:'bad.xml',mimeType:'application/xml',buffer:Buffer.from('<broken/>')})
   await p.waitForSelector('#prError')
   assert.equal(await p.textContent('#prTitle'),'旋律')
   await click('prFit')
   await p.selectOption('#prMeter','6')
   await click('prFaster')
   await click('prPlay')
   await p.waitForSelector('#prBeats .active')
   await ctx.setOffline(true)
   await p.waitForSelector('#prBeats span:nth-child(3).active')
   await click('prNext')
   await click('prSlower')
   assert.equal(await p.inputValue('#prBpm'),'100')
   await ctx.setOffline(false)
   await p.evaluate(()=>{
     const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
     navigator.mediaDevices.getUserMedia=async opts=>{window.testStream=await original(opts);return window.testStream}
   })
   await click('prMic')
   await p.waitForFunction(()=>document.querySelector('#prMic').textContent==='停止测试')
   await click('workHome')
   assert(await p.evaluate(()=>window.testStream.getTracks().every(t=>t.readyState==='ended')))
   assert.equal(await p.getAttribute('#prPlay','aria-pressed'),'false')
   await click('practiceTab')
   await p.evaluate(()=>{navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('Denied','NotAllowedError'))})
   await click('prMic')
   await p.waitForFunction(()=>document.querySelector('#prMicStatus').textContent.includes('未授权'))
   if(project){
     await click('workHome')
     await p.setInputFiles('#project',project)
     await p.waitForSelector('#pages svg')
     const old=await p.innerHTML('#pages')
     await click('practiceTab')
     await click('prEditor')
     await p.waitForFunction(()=>document.querySelector('#prSource').textContent.includes('工作台'))
     assert(await p.locator('#prPaper svg use').count()>2)
     await click('workHome')
     assert.equal(await p.innerHTML('#pages'),old)
     // The user can leave before the library has finished loading.
     await p.evaluate(()=>{
       document.querySelector('#learn').click()
       document.querySelector('#practiceTab').click()
     })
     await p.waitForSelector('#prPaper svg')
     await click('learn')
     await p.waitForSelector('#study')
     await click('practiceTab')
     await p.waitForSelector('#prPaper svg')
   }
   assert.deepEqual(errors,[])
   console.log(mobile?'Mobile emulation':'Desktop','PASS')
   await ctx.close()
  }
 }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
