// Only the local workbench supplies this module. The static practice room
// opens the MusicXML exported here without access to the recognition service.
const imageFile=f=>/\.(jpe?g|png)$/i.test(f.name)
const pdfFile=f=>/\.pdf$/i.test(f.name)
const accepts=f=>imageFile(f)||pdfFile(f)
const mime='application/vnd.recordare.musicxml+xml'
const baseName=f=>f.name.replace(/\.[^.]*$/,'').slice(0,80)
const control=label=>{
  const button=document.createElement('button')
  button.className='quiet'
  button.textContent=label
  return button
}

async function recognize(api,files,title,signal,progress){
  const options={sizes:files.map(f=>f.size),title}
  const res=await api('omr',new Blob(files),{'X-Options':encodeURIComponent(JSON.stringify(options))},signal)
  if(!res.ok){
    const data=await res.json().catch(()=>null)
    throw Error(data?.error||(res.status===413?'文件过大，请先分批识别。':'识谱服务不可用，请检查本机服务。'))
  }
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending=''
  try{
    for(;;){
      const {value,done}=await reader.read()
      const rows=(pending+(value||'')).split('\n')
      if(!done)pending=rows.pop()
      for(const line of rows){
        if(!line.trim())continue
        const row=JSON.parse(line)
        if(row.error)throw Error(row.error)
        if(row.xml)return row
        if(Number.isFinite(row.progress))progress(row.progress,row.label)
      }
      if(done)throw Error('识谱中断，请检查本机服务后重试。')
    }
  }finally{await reader.cancel().catch(()=>{})}
}

export function createScan({root,api,icon,load,silence}){
  const get=id=>root.querySelector('#'+id)
  const opener=get('prOpen')
  opener.insertAdjacentHTML('beforebegin','<button id="prScan" class="outline"><i>'+icon('score')+'</i>图片 / PDF 识谱</button>')
  get('prFile').accept+=',.jpg,.jpeg,.png,.pdf'
  get('prFile').multiple=true
  const trigger=get('prScan')
  // Follow practice locks switching scores until the current run ends.
  new MutationObserver(()=>{trigger.disabled=opener.disabled}).observe(opener,{attributes:true,attributeFilter:['disabled']})
  root.insertAdjacentHTML('beforeend',`
    <dialog id="scanDialog" aria-labelledby="scanHeading">
      <h2 id="scanHeading">图片 / PDF 识谱</h2>
      <p>在本机将五线谱转为 MusicXML。请将谱面摆正，保留完整谱行和调号。带弓法的单行高音谱默认用小提琴音色。</p>
      <div id="scanSetup">
        <button id="scanPick"><i>${icon('upload')}</i><span>选择图片或 PDF</span></button>
        <input id="scanFiles" type="file" multiple hidden accept=".jpg,.jpeg,.png,.pdf">
        <p id="scanTip">多张 JPG、PNG 或一份 PDF，最多 12 页，共 32 MB。可拖入文件。</p>
        <div id="scanBatch" hidden>
          <label>曲名<input id="scanTitle" type="text" maxlength="80" placeholder="未命名乐谱"></label>
          <div class="scan-row"><strong id="scanCount"></strong><button id="scanClear" class="quiet">清空</button></div>
          <ol id="scanList" aria-label="识谱顺序"></ol>
        </div>
      </div>
      <div id="scanState" hidden>
        <div class="scan-row" role="status"><strong id="scanStage"></strong><span id="scanPercent"></span></div>
        <progress id="scanProgress" max="100" aria-label="识谱进度"></progress>
        <p>识别可能需要几分钟，请保持听谱打开。</p>
      </div>
      <p id="scanError" role="alert" hidden></p>
      <div class="scan-actions">
        <button id="scanCancel" class="outline">取消</button>
        <button id="scanStart" class="primary" disabled>开始识谱</button>
      </div>
    </dialog>`)
  const dialog=get('scanDialog'),layout=root.querySelector('.pr-layout')
  layout.insertAdjacentHTML('beforebegin',`
    <section id="scanResult" hidden aria-label="识谱结果">
      <div><strong id="scanSummary" role="status"></strong>
        <p>自动识别稿，请对照原谱核对音高、节奏和休止。保存到手机后，可用练习室打开。</p>
        <details id="scanReview" hidden><summary>识别提示</summary><ul></ul></details>
      </div>
      <div class="scan-row"><button id="scanCompare" class="outline"></button>
        <button id="scanSave" class="primary"><i>${icon('save')}</i>保存 MusicXML</button>
      </div>
    </section>`)
  layout.insertAdjacentHTML('afterbegin',`
    <section id="scanOriginal" hidden aria-label="原谱对照">
      <div class="pr-tools"><strong>原谱</strong><select id="scanPage" aria-label="选择原谱页"></select>
      <button id="scanHide" aria-label="收起原谱">×</button></div>
      <div><img alt="原谱图片"></div>
    </section>`)

  let files=[],job=null,urls=[],resultURL='',title=''
  const original=get('scanOriginal')
  function hideOriginal(){
    original.hidden=true
    layout.classList.remove('scan-pair')
    get('scanCompare').textContent='对照原图'
  }
  function clearResult(){
    hideOriginal()
    original.querySelector('img').removeAttribute('src')
    get('scanResult').hidden=true
    urls.forEach(url=>URL.revokeObjectURL(url))
    if(resultURL)URL.revokeObjectURL(resultURL)
    urls=[];resultURL=''
  }
  get('scanHide').onclick=hideOriginal
  get('scanCompare').onclick=()=>{
    if(!original.hidden)return hideOriginal()
    original.hidden=false
    layout.classList.add('scan-pair')
    get('scanCompare').textContent='收起原图'
    get('scanPage').onchange()
  }
  get('scanPage').onchange=()=>{original.querySelector('img').src=urls[+get('scanPage').value]}
  function display(output,name,xml){
    title=name
    resultURL=URL.createObjectURL(xml)
    const pdf=pdfFile(files[0])
    get('scanCompare').hidden=pdf
    if(!pdf){
      urls=files.map(f=>URL.createObjectURL(f))
      get('scanPage').replaceChildren(...files.map((_,i)=>new Option('第 '+(i+1)+' 页',i)))
    }
    get('scanSummary').textContent='已识别 '+(output.pages||files.length)+' 页 · '+title
    const warnings=output.warnings||[]
    get('scanReview').hidden=!warnings.length
    get('scanReview').open=warnings.length>0&&warnings.length<=3
    get('scanReview').querySelector('summary').textContent='识别提示（'+warnings.length+'）'
    get('scanReview').querySelector('ul').replaceChildren(...warnings.map(text=>{
      const item=document.createElement('li');item.textContent=text;return item
    }))
    get('scanResult').hidden=false
  }
  get('scanSave').onclick=()=>{
    const a=document.createElement('a')
    a.href=resultURL
    a.download=title.replace(/[\\/:*?"<>|]/g,'_')+'.musicxml'
    a.click()
  }
  function error(text=''){
    get('scanError').hidden=!text
    get('scanError').textContent=text
  }
  let thumbs=[]
  function list(){
    thumbs.forEach(url=>URL.revokeObjectURL(url));thumbs=[]
    get('scanBatch').hidden=!files.length
    get('scanStart').disabled=!files.length
    const pdf=files.length&&pdfFile(files[0])
    get('scanPick').hidden=!!pdf
    get('scanPick').querySelector('span').textContent=files.length?'继续添加图片':'选择图片或 PDF'
    get('scanCount').textContent=pdf?'PDF · 按原页序识别':'图片顺序 · '+files.length+' 页'
    get('scanList').replaceChildren(...files.map((f,i)=>{
      const li=document.createElement('li')
      const label=document.createElement('span')
      label.textContent=f.name
      label.title=f.name
      if(!pdf){
        const thumb=document.createElement('img')
        thumb.alt='';thumb.loading='lazy';thumb.src=URL.createObjectURL(f);thumbs.push(thumb.src)
        const page=document.createElement('b');page.textContent=i+1
        li.append(page,thumb)
      }
      li.append(label)
      if(!pdf)for(const n of [-1,1,0]){
        const btn=control(n===0?'×':n<0?'↑':'↓')
        const action=n===0?'移除':n<0?'上移':'下移'
        btn.setAttribute('aria-label',action+'第 '+(i+1)+' 页')
        btn.disabled=!files[i+n]
        btn.onclick=()=>{
          const [f]=files.splice(i,1)
          if(n)files.splice(i+n,0,f)
          if(!files.length)get('scanTitle').value=''
          error();list()
        }
        li.append(btn)
      }
      return li
    }))
  }
  function add(batch){
    if(job||!batch.length)return
    const next=files.concat(batch)
    if(!next.every(accepts))return error('请添加 JPG、PNG 图片或 PDF。MusicXML 请单独打开。')
    if(next.some(pdfFile)&&next.length!==1)return error('每次只能选择一份 PDF，不能与图片混选。')
    if(next.some(f=>!f.size))return error('文件为空，请检查后重新选择。')
    if(next.length>12||next.reduce((sum,f)=>sum+f.size,0)>32*1024*1024)return error('一次最多 12 页，共 32 MB。请分批识别。')
    if(!files.length)get('scanTitle').value=baseName(next[0])
    files=next;error();list()
  }
  function open(batch=[]){
    if(opener.disabled||dialog.open)return
    error();list();add(batch)
    dialog.showModal()
  }
  function reset(){
    files=[];get('scanTitle').value='';error();list()
  }
  get('scanClear').onclick=reset
  get('scanPick').onclick=()=>get('scanFiles').click()
  get('scanFiles').onchange=e=>{add(Array.from(e.target.files));e.target.value=''}
  dialog.ondrop=e=>{e.preventDefault();add(Array.from(e.dataTransfer.files))}
  dialog.ondragover=e=>e.preventDefault()
  trigger.onclick=()=>open()
  function progress(value,label){
    get('scanStage').textContent=label||'正在识谱'
    get('scanProgress').value=value
    get('scanPercent').textContent=Math.round(value)+'%'
  }
  function working(active){
    get('scanSetup').hidden=get('scanStart').hidden=active
    get('scanState').hidden=!active
    get('scanCancel').textContent=active?'停止识别':'取消'
  }
  function close(){
    if(!dialog.open&&!job)return
    job?.abort()
    job=null
    working(false)
    dialog.close()
    reset()
  }
  function cancel(){
    if(!job)return close()
    job.abort()
    job=null
    working(false)
    error('已停止识别。可调整文件后重试。')
  }
  dialog.oncancel=e=>{e.preventDefault();cancel()}
  get('scanCancel').onclick=cancel
  get('scanStart').onclick=async()=>{
    if(job||!files.length)return
    silence()
    const current=job=new AbortController()
    const name=get('scanTitle').value.trim()||baseName(files[0])||'未命名乐谱'
    error();working(true);progress(0,'准备谱页')
    try{
      const output=await recognize(api,files,name,current.signal,(q,text)=>{if(job===current)progress(q,text)})
      if(job!==current)return
      progress(100,'生成练习谱')
      const xml=new File([output.xml],name+'.musicxml',{type:mime})
      const ok=await load(xml,'自动识谱',-1,current.signal)
      if(job!==current)return
      if(!ok)return error(get('prError').textContent||'无法打开识别结果，请检查原谱。')
      display(output,name,xml)
      close()
    }catch(e){
      if(job===current)error(/[\u4e00-\u9fff]/.test(e.message)?e.message:'未能完成识谱。请检查本机服务或换一份清晰的乐谱。')
    }finally{
      if(job===current){job=null;working(false)}
    }
  }
  return {open,accepts,clearResult,close}
}
