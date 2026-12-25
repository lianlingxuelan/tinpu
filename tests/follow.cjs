// Exercise the actual practice UI, MusicXML parser, Verovio glyph mapping,
// audio clock and microphone analyser, without access to physical devices.
const {chromium}=require('playwright-core')
const fs=require('node:fs'),assert=require('node:assert/strict')
const base='https://practice.test/'
const meter='<attributes><divisions>2</divisions><time><beats>3</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>'
function note(step,octave=4){
  return '<note>'+(step?'<pitch><step>'+step+'</step><octave>'+octave+'</octave></pitch>':'<rest/>')+'<duration>2</duration><type>quarter</type></note>'
}
function part(id,notes){
  return '<part id="'+id+'">'+Array.from({length:96},(_,i)=>'<measure number="'+(i+1)+'">'+(i?'':meter)+notes+'</measure>').join('')+'</part>'
}
const xml='<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part><score-part id="P2"><part-name>Violin</part-name></score-part></part-list>'+
  part('P1',note('C').repeat(3))+part('P2',note('A')+note(null)+note('A'))+'</score-partwise>'
async function run(){
 const browser=await chromium.launch({channel:'msedge'})
 try{
  const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(9000)
  await p.route('**/*',r=>{
    const url=new URL(r.request().url()),file=url.pathname.slice(1)
    if(url.href===base)return r.fulfill({body:'<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link href="/app.css" rel="stylesheet"><link href="/practice.css" rel="stylesheet"><link href="/follow.css" rel="stylesheet"></head><body><button id="jumpTune"></button><main><div id="practice"></div></main><script type="module" src="/standalone.js"></script></body></html>',contentType:'text/html'})
    if(url.origin+'/'!==base||!/^([a-z-]+[.](css|js)|vendor\/[a-z-]+\.mjs)$/.test(file))return r.abort()
    return r.fulfill({body:fs.readFileSync('web/'+file),contentType:/js$/.test(file)?'text/javascript':'text/css'})
  })
  await p.addInitScript(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{
      const ctx=new AudioContext(),out=ctx.createMediaStreamDestination(),osc=ctx.createOscillator(),gain=ctx.createGain()
      osc.connect(gain).connect(out);osc.start()
      await ctx.resume()
      const label=document.querySelector('#followHud strong')
      new MutationObserver(()=>{gain.gain.value=label.textContent.includes('休止')?0:.3}).observe(label,{childList:true})
      window.testAudio={ctx,stream:out.stream}
      return out.stream
    }
  })
  await p.goto(base)
  await p.waitForSelector('#prPaper svg')
  await p.setInputFiles('#prFile',{name:'考级谱.musicxml',mimeType:'application/xml',buffer:Buffer.from(xml)})
  await p.waitForFunction(()=>document.querySelector('#prTitle').textContent==='考级谱')
  assert.equal(await p.inputValue('#followMode'),'score')
  assert.equal(await p.inputValue('#followPart'),'1')
  assert.equal(await p.inputValue('#lastBar'),'96')
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await p.fill('#firstBar','95')
  await p.fill('#prBpm','120')
  await p.locator('#prBpm').blur()
  await p.tap('#follow')
  await p.waitForFunction(()=>document.querySelector('#follow').textContent==='开始跟练')
  await p.tap('#follow')
  await p.waitForSelector('.note.tp-current')
  assert(!/^1 \//.test(await p.textContent('#prPage')))
  await p.tap('#followHud button')
  assert.equal(await p.textContent('#follow'),'继续')
  await p.tap('#follow')
  await p.waitForFunction(()=>document.querySelector('#feedback').textContent.includes('/ 4 音'))
  const feedback=await p.textContent('#feedback')
  assert.match(feedback,/命中 4 \/ 4 音，漏音 0，休止正确 2 \/ 2/)
  await p.evaluate(()=>window.testAudio.stream.getAudioTracks()[0].dispatchEvent(new Event('ended')))
  assert.match(await p.textContent('#feedback'),/麦克风已断开/)
  assert.equal(await p.textContent('#follow'),'开启麦克风')
  assert.equal(await p.evaluate(()=>window.testAudio.stream.getAudioTracks()[0].readyState),'ended')
  assert.deepEqual(errors,[])
  console.log('Multi-part score, violin selection, range, page turn, pause and acoustic feedback passed.',feedback)
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
