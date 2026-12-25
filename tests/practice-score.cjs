// Run in the project root with playwright-core. All requests stay in memory.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {chromium}=require('playwright-core')

async function main(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_EXE||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
  try{
    const page=await browser.newPage({viewport:{width:360,height:720}})
    const modules=['practice-score.js','score-import.js','vendor/verovio.mjs','vendor/verovio-module.mjs']
    const origin='https://practice.test/',unexpected=[]
    await page.route('**/*',route=>{
      const url=route.request().url()
      if(url===origin)return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>body>svg{display:block;width:100%;height:auto}</style>'})
      const file=modules.find(name=>url===origin+name)
      if(file)return route.fulfill({contentType:'application/javascript',body:fs.readFileSync('web/'+file)})
      unexpected.push(url)
      return route.abort()
    })
    await page.goto(origin)
    const details=await page.evaluate(async()=>{
      const {loadPracticeScore:load}=await import('./practice-score.js')
      const {VerovioToolkit}=await import('./vendor/verovio.mjs')
      const module=await (await import('./vendor/verovio-module.mjs')).default()
      const create=async()=>new VerovioToolkit(module)
      const header='<score-partwise version="4.0"><work><work-title>练习 &amp; 变奏</work-title></work>'+
        '<part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">'
      const meter='<attributes><divisions>2</divisions><time><beats>6</beats><beat-type>8</beat-type></time>'+
        '<clef><sign>G</sign><line>2</line></clef></attributes>'
      const note='<note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration><type>eighth</type></note>'
      const bar='<measure number="1" implicit="yes">'+meter+'<direction><sound tempo="90"/></direction>'+note+'</measure>'
      const more=Array.from({length:48},(_,i)=>'<measure number="'+(i+2)+'">'+note.repeat(6)+'</measure>').join('')
      const xml=header+bar+more+'</part></score-partwise>'
      const score=await load(new File(['<!DOCTYPE score-partwise SYSTEM "https://invalid.test/file.dtd">'+xml],'SAMPLE.MUSICXML'),create)
      const first=score.render(1),copy=score.render(1),last=score.render(score.count)
      const beatMap=score.timeline
      if(beatMap.meter!==6||beatMap.bars[1]!==1||beatMap.bars[2]!==7)
        throw Error('Incorrect 6/8 pickup duration')
      if(!first.querySelector('[data-follow="vpn-1"]')||score.pageOf('vpn-1')!==1)
        throw Error('Missing score-to-glyph mapping')
      document.body.append(first,copy,last)
      const ids=[...document.querySelectorAll('[id]')].map(n=>n.id)
      const pages=[first,copy,last].map(svg=>({
        visible:svg.querySelector('.note').getBoundingClientRect().width>0,
        glyphs:svg.querySelectorAll('use').length,
        local:[...svg.querySelectorAll('use')].every(use=>svg.contains(document.getElementById(use.getAttribute('href').slice(1))))
      }))
      const rejected=fn=>{try{fn();return false}catch{return true}}
      const range=[-1,0,1.5,score.count+1].every(i=>rejected(()=>score.render(i)))
      score.dispose()
      score.dispose()
      const disposed=rejected(()=>score.render(1))
      let destroyed=0
      const fake=async()=>({setOptions(){},loadData(){return true},getPageCount(){return 1},destroy(){destroyed++},
        renderToSVG(){return '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" viewBox="0 0 100 50">'+
          '<style>body{display:none}</style><script>alert(2)</script><foreignObject/><image href="https://invalid.test/img"/>'+
          '<use href="#editor"/><use href="https://invalid.test/chart"/><g id="editor" onclick="alert(3)">'+
          '<path fill="url(https://invalid.test/a)" style="display:none" d="M0 0 L80 20"/></g></svg>'}})
      const silent=await load(xml.replace('<direction><sound tempo="90"/></direction>',''),fake)
      const clean=silent.render(1)
      document.body.append(clean)
      silent.dispose()
      const blocked=[]
      for(const bad of [new File(['broken'],'bad.mxl'),new File([xml],'bad.mid'),'<score-timewise/>',
        '<!DOCTYPE score-partwise [<!ENTITY x "test">]>'+xml,
        xml.replace('<work>','<work><link xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="https://invalid.test/"/>')]){
        try{await load(bad,fake);blocked.push(false)}catch{blocked.push(true)}
      }
      try{await load(xml,async()=>({...await fake(),loadData:()=>false}))}catch{}
      return {title:score.title,bpm:score.bpm,beats:score.beats,count:score.count,unique:ids.length===new Set(ids).size,
        pages,range,disposed,blocked,destroyed,noTempo:silent.bpm,clean:clean.outerHTML}
    })
    assert.equal(details.title,'练习 & 变奏')
    assert.equal(details.bpm,180)
    assert.equal(details.beats,6)
    assert.ok(details.count>1)
    assert.ok(details.unique&&details.pages.every(p=>p.visible&&p.glyphs>0&&p.local))
    assert.ok(details.range&&details.disposed&&details.blocked.every(Boolean))
    assert.equal(details.destroyed,2)
    assert.equal(details.noTempo,null)
    assert.doesNotMatch(details.clean,/editor|image|style|script|foreignObject|use|url\(|onload|onclick|invalid\.test/)
    assert.match(details.clean,/<path/)
    assert.deepEqual(unexpected,[])
    console.log('Local practice pagination, meter, isolated SVG and disposal passed.')
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
