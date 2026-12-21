// Run from project root with Playwright Core. No server needed.
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core')
const fs=require('node:fs'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
 try{
  const page=await browser.newPage({viewport:{width:900,height:900}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(['warning','error'].includes(m.type()))console.log(m.text().slice(0,220))})
  await page.route('http://localhost/**',route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'})
    if(['/study-staff.js','/vendor/verovio-module.mjs','/vendor/verovio.mjs'].includes(path))
       return route.fulfill({contentType:'text/javascript',body:fs.readFileSync('web'+path)})
    return route.abort()
  })
  await page.goto('http://localhost/')
  const marks=await page.evaluate(async()=>{
    const {renderStaff}=await import('/study-staff.js')
    const ref=[[0,1,61],[1,1,60],[1,1,64],[1,1,67],[2,.5,72],[2.5,2,75],[4.5,1,72],[5.25,.75,76],
      ...Array.from({length:8},(_,i)=>[6+i*.25,.25,85-i]),[8,4,76],
      ...Array.from({length:16},(_,i)=>[16+i*.25,.25,[71,64,59,64][i%4]])]
    const data={ref,bars:[0,4,8,12,16,20],beats:[4,4,4,4,4]}
    return Promise.all([1,2,3,4,5].map(async bar=>{
      const div=document.createElement('div')
      document.querySelector('main').append(div)
      await renderStaff(div,data,bar)
      const shadow=div.shadowRoot
      return ['svg[role=img]','.note','.chord','.accid','g.tie','g.beam','g.rest,g.mRest'].map(s=>shadow.querySelectorAll(s).length)
    }))
  })
  console.log(marks)
  if(process.env.STAFF_SNAP)await page.screenshot({path:'tests/study-staff-snap.png'})
  for(const b of marks)assert.equal(b[0],1)
  assert.ok(marks[0][2]>=1 && marks[0][3]>=2)
  assert.ok(marks[1][4]>0 && marks[1][5]>0)
  assert.equal(marks[2][1],1)
  assert.equal(marks[3][6],1)
  assert.equal(marks[4][1],16)
  assert.deepEqual(errors,[])
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
