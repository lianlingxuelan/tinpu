// Run from project root with playwright-core available and CHROME_EXE set if needed.
const assert=require('node:assert/strict')
const fs=require('node:fs'), path=require('node:path')
const {chromium}=require('playwright-core')
const readFile=f=>({name:path.basename(f),b64:fs.readFileSync(f).toString('base64')})
const xml=s=>({name:'test.musicxml',b64:Buffer.from(s).toString('base64')})
const source=fs.readFileSync('web/score-import.js','utf8')
async function main(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_EXE||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
  try{
    const page=await browser.newPage()
    await page.addScriptTag({type:'module',content:source+'\nwindow.Parser={parseProject,parseScore}'})
    await page.waitForFunction(()=>!!window.Parser)
    const parse=async entry=>page.evaluate(async ({name,b64})=>{
      const file=new File([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],name)
      return await window.Parser.parseScore(file)
    },entry)
    const fixture=xml('<score-partwise><part-list><score-part id="p"><part-name>Violin</part-name></score-part></part-list><part id="p">'+
      '<measure implicit="yes"><attributes><divisions>2</divisions><time><beats>3</beats><beat-type>4</beat-type></time></attributes>'+
      '<sound tempo="120"/><note><pitch><step>D</step><octave>4</octave></pitch><duration>2</duration><tie type="start"/></note></measure>'+
      '<measure><direction><sound tempo="60"/></direction><note><pitch><step>D</step><octave>4</octave></pitch><duration>2</duration><tie type="stop"/></note>'+
      '<note><chord/><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>2</duration></note>'+
      '<backup><duration>2</duration></backup><note><pitch><step>E</step><octave>3</octave></pitch><duration>6</duration><voice>2</voice></note></measure></part></score-partwise>')
    const r=await parse(fixture)
    assert.deepEqual(r.beats,[1,3])
    assert.deepEqual(r.bars,[0,.5,3.5])
    assert.equal(r.tracks[0].name,'Violin')
    assert.deepEqual(r.tracks[0].notes,[[0,1.5,62],[.5,1,66],[.5,3,52]])
    await assert.rejects(parse(xml('<!DOCTYPE score-partwise [<!ENTITY a "x">]><score-partwise/>')),/实体/)
    await assert.rejects(parse({name:'bad.mxl',b64:'AA=='}),/MXL/)
    await assert.rejects(parse({name:'bad.mid',b64:'AA=='}),/MIDI/)
    const data=(name,str)=>({name,b64:Buffer.from(str).toString('base64')})
    const csv=await parse(data('test.csv','onset,offset,midi,velocity\n1,2,60,127\n1,3,64,100'))
    assert.deepEqual(csv.tracks[0].notes,[[1,2,64],[1,1,60]])
    await assert.rejects(parse(data('bad.csv','onset,offset,midi\n2,1,45')),/第 2 行/)
    const tp=await parse(data('test.tingpu',JSON.stringify({score:{length:20,pickup:4,origin:-.5,bpm:120,meter:4,tracks:[{notes:[[0,4,60],[4,2,72]]}]}})))
    assert.deepEqual(tp.bars,[-.5,0,2])
    assert.deepEqual(tp.tracks[0].notes,[[-.5,.5,60],[0,.25,72]])
    // SMF0 with running status chords, tempo change while sustaining and a 3/4 meter.
    const ev='00ff58040302180800ff510307a12000903c5000405060ff51030f424060803c0000400000ff2f00'
    const midi=Buffer.from('4d546864000000060000000100604d54726b'+(ev.length/2).toString(16).padStart(8,'0')+ev,'hex')
    const m=await parse({name:'test.mid',b64:midi.toString('base64')})
    assert.deepEqual(m.tracks[0].notes,[[0,1.5,64],[0,1.5,60]])
    assert.deepEqual(m.bars,[0,2.5])
    const base='试听工程/v0.3/the-arena/小提琴草谱'
    if(fs.existsSync(base+'.tingpu')){
      const results=[]
      for(const ext of ['.tingpu','.musicxml','.mid'])results.push(await parse(readFile(base+ext)))
      for(const res of results){
        assert.equal(res.tracks[0].notes.length,589)
        assert(Math.abs(res.bpm-88)<.001)
        assert.deepEqual(res.tracks[0].notes.map(n=>n[2]),results[0].tracks[0].notes.map(n=>n[2]))
      }
    }
    const root='小提琴参考库'
    if(fs.existsSync(root)){
      let count=0
      for(const f of fs.readdirSync(root,{recursive:true})){
        if(!/\.musicxml$|\.mxl$|小提琴逐音标注\.csv$/i.test(f))continue
        const s=await parse(readFile(path.join(root,f)))
        assert(s.tracks[0].notes.length>0&&s.bars.length>1)
        count++
      }
      console.log(count,'reference files OK')
    }
    console.log('score-import tests passed')
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
