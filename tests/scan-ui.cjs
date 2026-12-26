// Exercise the local practice page with actual Verovio rendering and mocked OMR.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {chromium}=require('playwright-core')
const site='https://practice.test/'
const xml='<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list>'+
 '<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>'+
 '<note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>'
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1sAAAAASUVORK5CYII=','base64')
const a={name:'第一页.png',mimeType:'image/png',buffer:image}
const b={...a,name:'第二页.png',buffer:Buffer.concat([image,Buffer.from([42])])}
const pdf={name:'考级.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7')}
async function run(){
 const browser=await chromium.launch({channel:'msedge'})
 try{
  for(const mobile of [false,true]){
   const ctx=await browser.newContext({isMobile:mobile,hasTouch:mobile,viewport:mobile?{width:360,height:800}:{width:1280,height:820}})
   const p=await ctx.newPage(),errors=[]
   p.setDefaultTimeout(10000)
   p.on('pageerror',e=>errors.push(e.message))
   await p.route('https://practice.test/**',r=>{
     const u=new URL(r.request().url())
     const file=u.pathname==='/'?'index.html':u.pathname.slice(1)
     if(!/^([a-z-]+[.](css|html|js|svg)|vendor\/[a-z-]+\.mjs)$/.test(file))return r.abort()
     return r.fulfill({body:fs.readFileSync('web/'+file),contentType:/js$/.test(file)?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':'text/html;charset=utf-8'})
   })
   await p.addInitScript(xml=>{
     const original=window.fetch
     window.fetch=async(path,opts)=>{
       if(path!=='/omr')return original(path,opts)
       const options=JSON.parse(decodeURIComponent(opts.headers['X-Options']))
       window.requested={...options,bytes:Array.from(new Uint8Array(await opts.body.arrayBuffer()))}
       const data=window.failure?{error:'未检测到五线谱。'}:{xml,pages:2,warnings:['请复核第 1 小节。']}
       return new Response(new ReadableStream({
         start(controller){
           const enc=new TextEncoder()
           controller.enqueue(enc.encode(JSON.stringify({progress:23,label:'识别第 1 页'})+'\n'))
           window.complete=()=>{
             const bytes=enc.encode(JSON.stringify(data)+'\n')
             const i=bytes.findIndex(x=>x>127)
             controller.enqueue(bytes.slice(0,i+1))
             controller.enqueue(bytes.slice(i+1))
             controller.close()
           }
           opts.signal.onabort=()=>{window.interrupted=true;controller.error(new DOMException('Aborted','AbortError'))}
         }
       }))
     }
   },xml)
   await p.goto(site)
   const click=id=>mobile?p.tap('#'+id):p.click('#'+id)
   const fit=()=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#scanDialog').scrollWidth<=innerWidth)
   await click('practiceTab')
   await p.waitForSelector('#prPaper svg')
   await click('prScan')
   await p.setInputFiles('#scanFiles',[a,pdf])
   await p.waitForSelector('#scanError')
   assert(await p.isDisabled('#scanStart'))
   await p.setInputFiles('#scanFiles',[b,a])
   await p.click('#scanList li:last-child button:first-of-type')
   await p.fill('#scanTitle','音阶练习')
   assert(await fit())
   await click('scanStart')
   await p.waitForFunction(()=>document.querySelector('#scanProgress').value===23)
   assert.deepEqual(await p.evaluate(()=>window.requested),{title:'音阶练习',sizes:[image.length,image.length+1],bytes:[...a.buffer,...b.buffer]})
   await p.evaluate(()=>window.complete())
   await p.waitForSelector('#scanResult')
   assert.equal(await p.textContent('#prTitle'),'音阶练习')
   assert.equal(await p.inputValue('#followMode'),'score')
   assert.equal(await p.textContent('#scanReview li'),'请复核第 1 小节。')
   await click('scanCompare')
   await p.selectOption('#scanPage','1')
   await p.waitForSelector('#scanOriginal img')
   assert(await fit())
   await click('scanHide')
   const download=p.waitForEvent('download')
   await click('scanSave')
   const file=await download
   assert.equal(file.suggestedFilename(),'音阶练习.musicxml')
   assert.equal(fs.readFileSync(await file.path(),'utf8'),xml)
   await p.setInputFiles('#prFile',pdf)
   await click('scanStart')
   await p.waitForFunction(()=>document.querySelector('#scanProgress').value===23)
   await click('scanCancel')
   assert(await p.evaluate(()=>window.interrupted))
   await p.evaluate(()=>{window.failure=true})
   await click('scanStart')
   await p.waitForFunction(()=>document.querySelector('#scanProgress').value===23)
   await p.evaluate(()=>window.complete())
   await p.waitForSelector('#scanError')
   assert.equal(await p.textContent('#scanError'),'未检测到五线谱。')
   await p.evaluate(()=>{window.failure=false})
   await click('scanStart')
   await p.waitForFunction(()=>document.querySelector('#scanProgress').value===23)
   await p.evaluate(()=>window.complete())
   await p.waitForFunction(()=>document.querySelector('#prTitle').textContent==='考级')
   assert(await p.isHidden('#scanCompare'))
   await click('prSample')
   await p.waitForSelector('#scanResult',{state:'hidden'})
   assert.deepEqual(errors,[])
   console.log('Recognition UI passed',mobile?'mobile':'desktop')
   await ctx.close()
  }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
