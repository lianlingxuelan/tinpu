// Run with the project Python on PATH, playwright-core and Chrome.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {execFileSync}=require('node:child_process')
const {chromium}=require('playwright-core')

async function main(){
  const {assemble,analyzeEnsemble,secondaryLine,drumHits}=await import('../web/ensemble.js')
  const pcm=new Float32Array(22050)
  for(const at of [0,11025])for(let j=0;j<150;j++)pcm[at+j]=.2*Math.exp(-j/90)
  assert.equal(drumHits(pcm).length,2)
  assert.deepEqual(drumHits(new Float32Array(150)),[])
  const config={bpm:120,meter:4,step:1,title:'小提琴与六轨'}
  const base={...config,pickup:0,origin:0,key:'G',minor:false,chords:['G','D','Em']}
  const voice=(stem,p,origin=0)=>({stem,score:{...base,origin,tracks:[{notes:[[0,4,p,.9],[8,2,p+1,.7]]}]}})
  const tone=(a,b)=>Float32Array.from({length:22050},(_,i)=>.2*(Math.sin(i*a*2*Math.PI/22050)+Math.sin(i*b*2*Math.PI/22050)))
  const a=voice('piano',69)
  assert.deepEqual(secondaryLine(tone(440,880),a.score),[])
  assert.equal(secondaryLine(tone(440,523.25),a.score)[0][2],72)
  const lines=[voice('violin',76),voice('vocals',62,.25),a,voice('guitar',50),voice('bass',38),voice('other',76)]
  a.second=[[0,4,72,.45]]
  const s=assemble(lines,[[0,.7],[.02,.4],[.51,.8]],config,4)
  assert.deepEqual(s.tracks.map(t=>t.stem),['violin','vocals','piano','piano','guitar','bass','drums'])
  assert.equal(s.tracks[1].notes[0][0],2)
  assert.equal(s.tracks[1].notes[0][2],62)
  assert.deepEqual(s.tracks.at(-1).notes.map(n=>n[0]),[0,4])
  assert.throws(()=>assemble([],[],config,1),/清晰/)
  await assert.rejects(analyzeEnsemble({mono:x=>x,decode:async()=>pcm,busy(){},isCancelled:()=>true}),/停止/)
  const keys=['vocals','guitar','other','bass','piano','drums']
  const jobs=[],requests=[]
  const violin=tone(440,0),vocal=tone(164.81,0),silence=new Float32Array(22050)
  const generated=await analyzeEnsemble({
    originalFile:violin,buffer:{duration:1},config:{...config,melodyTarget:'singing'},
    busy(){},mono:x=>x.duration?violin:x,decode:async x=>x,
    onSeparation:job=>jobs.push(job.id),
    api:async(path,json)=>{
      assert.equal(path,'stem')
      const {id,stem}=JSON.parse(json)
      assert.equal(id,'both')
      return {ok:true,blob:()=>({violin,vocals:vocal,drums:pcm})[stem]||silence}
    },
    processAudio:async(path,x,options)=>{
      if(path==='separate')return options.target==='violin'?
        {id:'both',stems:[...keys,'violin','backing']}:{id:'six',stems:keys}
      assert.equal(options.separationId,'both')
      requests.push([options.inputStem,options.mode,options.melodyTarget])
      return voice(options.inputStem,x===vocal?52:69)
    }
  })
  assert.deepEqual(jobs,['six','both'])
  assert.deepEqual(requests,[['violin','violin','instrument'],['vocals','melody',undefined]])
  assert.deepEqual(generated.ensembleInfo.sources,['violin','vocals','drums'])
  assert.equal(generated.tracks[1].notes[0][2],52)
  assert.equal(generated.ensembleInfo.skipped.length,4)

  const browser=await chromium.launch({executablePath:process.env.CHROME_EXE||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
  try{
    const page=await browser.newPage()
    const origin='https://ensemble.test/'
    await page.route('**/*',r=>{
      const path=r.request().url().slice(origin.length)
      if(!path)return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'})
      if(!['ensemble.js','vendor/verovio.mjs','vendor/verovio-module.mjs'].includes(path))return r.abort()
      return r.fulfill({contentType:'text/javascript',body:fs.readFileSync('web/'+path)})
    })
    await page.exposeFunction('notation',(fmt,json)=>{
      assert(['musicxml','midi'].includes(fmt))
      assert(JSON.parse(json).tracks.length<=3)
      return execFileSync('python',['-B','-c',
        'import json,sys,notation,engine;s=engine.check(json.loads(sys.stdin.buffer.read()));sys.stdout.buffer.write(notation.'+fmt+'(s))'
      ],{input:json}).toString('base64')
    })
    await page.goto(origin)
    const result=await page.evaluate(async score=>{
      const {ensembleOutput}=await import('./ensemble.js')
      async function api(fmt,json){
        return new Response(Uint8Array.from(atob(await window.notation(fmt,json)),c=>c.charCodeAt(0)))
      }
      const xml=await (await ensembleOutput(score,'musicxml',api)).text()
      const doc=new DOMParser().parseFromString(xml,'application/xml')
      const ids=Array.from(doc.querySelectorAll('note[id]'),x=>x.id)
      const {VerovioToolkit}=await import('./vendor/verovio.mjs')
      const module=await import('./vendor/verovio-module.mjs')
      const vrv=new VerovioToolkit(await module.default())
      const valid=vrv.loadData(xml)&&vrv.getPageCount()>0
      vrv.destroy()
      const midi=await (await ensembleOutput(score,'midi',api)).arrayBuffer()
      const data=new DataView(midi),channels=[]
      for(let pos=14;pos<midi.byteLength;){
        if(pos!==14){
          const nameLength=data.getUint8(pos+11)
          const program=pos+13+nameLength
          channels.push(data.getUint8(program)&15)
        }
        pos+=8+data.getUint32(pos+4)
      }
      return {valid,unique:ids.length===new Set(ids).size,parts:doc.querySelectorAll('part').length,
        tempo:doc.querySelectorAll('direction').length,drums:doc.querySelectorAll('unpitched').length,
        channels,midiCount:data.getUint16(10),xmlChannels:Array.from(doc.querySelectorAll('midi-channel'),v=>+v.textContent)}
    },s)
    assert.deepEqual(result,{valid:true,unique:true,parts:7,tempo:1,drums:2,
      channels:[0,1,2,3,4,5,9],midiCount:8,xmlChannels:[1,2,3,4,5,6,10]})
    console.log('PASS: harmonic discrimination, drum attacks, onset alignment, bleed, XML, Verovio and MIDI')
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
