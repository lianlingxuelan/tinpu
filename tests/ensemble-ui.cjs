// node tests/ensemble-ui.cjs <local-app-url> <first audio> [more audio files]
const {chromium}=require('playwright-core')
const fs=require('node:fs'),assert=require('node:assert/strict')
async function run(){
 const b=await chromium.launch({channel:'msedge'})
 try{
  const p=await b.newPage({viewport:{width:1250,height:900}})
  const errors=[]
  p.on('pageerror',e=>{errors.push(e.message);console.log('error',e.message)})
  p.on('dialog',d=>d.accept())
  p.setDefaultTimeout(15000)
  await p.goto(process.argv[2])
  async function download(id){
    const output=p.waitForEvent('download')
    await p.click(id)
    return fs.readFileSync(await (await output).path())
  }
  async function ready(){
    await p.waitForFunction(()=>document.querySelector('#pages svg')||!document.querySelector('#alert').hidden,null,{timeout:390000})
    assert.equal(await p.textContent('#alert'),'')
  }
  for(const file of process.argv.slice(3)){
    await p.click('#modes [data-mode=all]')
    await p.setInputFiles('#audio',file)
    await ready()
    const data=await download('#save')
    const {score}=JSON.parse(data)
    console.log('ensemble',score.ensembleInfo,score.tracks.map(t=>[t.name,t.notes.length]))
    assert(score.tracks.length>1)
    await p.click('#export')
    const xml=(await download('#xml')).toString()
    assert.equal(xml.match(/<score-part id=/g)?.length,score.tracks.length)
    await p.click('#export')
    const mid=await download('#mid')
    assert.equal(mid.readUInt16BE(10),score.tracks.length+1)
    await p.selectOption('#track','0')
    await p.click('#export')
    const single=(await download('#xml')).toString()
    assert.equal(single.match(/<score-part id=/g)?.length,1)
    await p.click('#new')
    await p.setInputFiles('#project',{name:'test.tingpu',mimeType:'application/json',buffer:data})
    await ready()
    assert.equal(await p.locator('#track option').count(),score.tracks.length+1)
    await p.click('#practiceTab')
    await p.waitForFunction(()=>document.querySelector('#prSource')?.textContent.includes('工作台'))
    console.log('practice',await p.textContent('#scoreWarning'),await p.locator('#followPart option').count())
    await p.click('#workHome')
    await p.click('#new')
    assert.deepEqual(errors,[])
  }
 }finally{await b.close()}
}
if(process.argv.length>=4)run().catch(e=>{console.error(e);process.exitCode=1})
