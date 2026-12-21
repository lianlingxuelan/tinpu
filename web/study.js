import {mountComparison,compareNotes} from './compare.js'
import {parseScore,parseProject} from './score-import.js'
import {findOffset,manualScore} from './study-music.js'
import {renderStaff} from './study-staff.js'

const formats='.musicxml,.mxl,.xml,.mid,.midi,.tingpu,.json,.csv'
const sounds='audio/*,.mp3,.wav,.flac,.m4a,.ogg,.webm'
const baseName=f=>f?.name.replace(/\.[^.]+$/,'').slice(0,80)||''
const blank=()=>({title:'',ref:[],variants:[],audio:[null,null],images:[],marks:[],attachments:[]})
const layout=`
<div class="study-bar">
  <label>样本库<select id="stPick" aria-label="切换样本"></select></label>
  <span id="stSaveState" role="status"></span>
  <div class="grow"></div>
  <button id="stToEditor" hidden title="载入这首曲子的工作台草谱副本和小提琴版录音，定位到当前小节">打开工作台草谱</button>
  <button id="stAdjust">校准时间</button>
  <button id="stEdit">补充资料</button>
  <button id="stNew" class="st-main">＋ 新建样本</button>
</div>
<div id="stMsg" role="alert" hidden></div>
<div id="stView"></div>
<div id="stFiles"></div>
<div class="study-bottom">学习中心只在本机保存你添加的样本和复习标记。不会自动训练模型。</div>
<dialog id="stDialog" aria-labelledby="stHeading">
<form id="stForm">
  <div class="st-head"><h2 id="stHeading">新建样本</h2><button type="button" id="stClose" aria-label="关闭窗口">×</button></div>
  <fieldset id="stInputs">
  <label class="st-field">曲名<input id="stTitle" type="text" placeholder="选择文件后自动填写" maxlength="100"></label>
  <div id="stReference">
    <div class="st-part"><h3>原谱</h3><select id="stRefMode" aria-label="原谱来源">
      <option value="file">选择谱文件</option><option value="library">选用样本库原谱</option><option value="manual">手动录音符</option>
      <option value="keep">沿用已有原谱</option><option value="later">稍后补充</option>
    </select></div>
    <div id="stLibraryBox" hidden>
      <label>已有样本<select id="stLibrary"></select></label>
      <small>把草谱加到这首曲子的对照方案里，沿用它的原谱和试听音频。请确认录音版本和时间轴一致。</small>
    </div>
    <div id="stRefFileBox">
      <label class="st-pick"><span>选择原谱</span><input id="stRef" type="file" multiple accept="${formats},.jpg,.jpeg,.png,.webp,.pdf"><b>可多选谱图</b></label>
      <small>MusicXML、MIDI、听谱工程和逐音 CSV 可计分。照片可翻页对照，PDF 作为附件打开。</small>
      <label id="stRefPartBox" hidden>原谱声部<select id="stRefPart"></select></label>
      <small id="stRefInfo"></small>
    </div>
    <div id="stManualBox" hidden>
      <div id="stLook" hidden><label>查看谱图<select id="stLookPage"></select></label><div><img id="stLookImg" alt="手动录入用原谱"></div></div>
      <textarea rows="3" id="stNotes" spellcheck="false" placeholder="G5 E5 B4 G5 E5 G5 E5 E6&#10;R"></textarea>
      <small>一行一小节，空格分音。默认八分音符，G5:4 是四分音符，B4+E5:2 是二分双音，R 单独一行表示整小节休止。</small>
    </div>
    <small id="stKeeping"></small>
  </div>
  <div class="st-part"><h3>听谱草谱</h3><select id="stMethod" aria-label="草谱来源">
    <option value="file">选择草谱文件</option>
    <option value="live">使用工作台当前草谱</option>
    <option value="violin">从原曲扒谱 · 小提琴专提</option>
    <option value="mix">从原曲扒谱 · 直接识别</option>
    <option value="later">只保存资料</option>
  </select></div>
  <div id="stDraftBox">
    <label class="st-pick"><span>选择草谱</span><input id="stDraft" type="file" accept="${formats}"><b>听谱工程、MIDI、MusicXML 或 CSV</b></label>
    <label id="stDraftPartBox" hidden>草谱声部<select id="stDraftPart"></select></label>
    <small id="stDraftInfo"></small>
  </div>
  <small id="stMethodHelp"></small>
  <label class="st-field" id="stNameBox">方案名<input id="stName" placeholder="例如 小提琴专提 · 176 BPM" maxlength="80"></label>
  <div class="st-row" id="stRhythm">
    <label>速度<input id="stTempo" type="number" min="40" max="240" step="any" placeholder="自动"> BPM</label>
    <label>拍号<select id="stMeter"><option value="4">4/4</option><option value="3">3/4</option><option value="2">2/4</option></select></label>
    <small>自动扒谱用十六分音符。</small>
  </div>
  <div id="stMedia">
    <div class="st-part"><h3>录音与附件</h3><small>可以分次补齐</small></div>
    <label class="st-pick"><span>原曲音频</span><input id="stAudio" type="file" accept="${sounds}"><b>用于试听或自动扒谱</b></label>
    <label class="st-pick" id="stViolinBox"><span>小提琴专提</span><input id="stViolin" type="file" accept="${sounds}"><b>与原曲同步的独立音轨</b></label>
    <label class="st-pick"><span>补充附件</span><input id="stFilesInput" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.pdf,.mp4,${sounds}"><b>谱图、PDF、其他版本的录音或视频</b></label>
    <small>谱图会按文件名排序。每个附件上限 220 MB。不同版本的演奏请放入补充附件。</small>
  </div>
  <label id="stAlignment"><input id="stAuto" type="checkbox">根据相同音高估算原谱起点</label>
  <label class="st-field">备注<input type="text" id="stMemo" maxlength="500" placeholder="版本、来源或想核对的乐句"></label>
  </fieldset>
  <div class="st-foot">
    <div id="stAlert" role="alert"></div>
    <progress id="stProgress" max="100" hidden></progress>
    <div class="st-row"><small>只保存到本机</small><div class="grow"></div>
    <button type="button" id="stCancelJob" hidden>停止处理</button>
    <button type="button" id="stCancel">取消</button><button class="st-main" type="submit" id="stSubmit">保存并对照</button></div>
  </div>
</form>
</dialog>
<dialog id="stCalibrate" aria-labelledby="stTimeHeading">
<form id="stTimeForm">
  <div class="st-head"><h2 id="stTimeHeading">校准原谱时间</h2></div>
  <p>让原谱对上当前录音。调整会应用到这首曲子的所有草谱方案，保留原文件。</p>
  <div class="st-row">
    <label>原谱首小节起点<input id="stStart" required type="number" step="any" min="-3600" max="86400"> 秒</label>
    <label>原谱速度<input id="stRate" required type="number" step="any" min="1" max="2000"> BPM</label>
  </div>
  <div class="st-row"><button type="button" id="stGuess">按当前草谱估算起点</button><button type="button" id="stReset">恢复导入值</button></div>
  <small>估算只处理整体时间差。变速、删节、反复或改编可能仍需手动校准。</small>
  <div id="stTimePreview" role="status"></div>
  <div class="st-row"><div class="grow"></div><button type="button" id="stTimeClose">取消</button>
  <button type="submit" class="st-main" id="stTimeSave">应用并保存</button></div>
</form>
</dialog>`

function timed(doc, start=doc.start??doc.bars[0], bpm=doc.rate??doc.bpm){
 const origin=doc.bars[0], scale=doc.bpm/bpm
 return {...doc,bars:doc.bars.map(t=>start+(t-origin)*scale),
   ref:doc.ref.map(([t,d,p])=>[start+(t-origin)*scale,d*scale,p])}
}
function describe(p){
 return [p.bars.length-1+' 小节',Math.round(p.bpm*100)/100+' BPM',...p.warnings].join('　')
}
function namedFile(file,track){
 return baseName(file)+(track?' · '+track:'')
}
function fromProject(obj) {
 const parsed=parseProject(obj.project)
 const track=parsed.tracks.find(x=>x.name===obj.project.tracks[obj.track]?.name)||parsed.tracks[0]
 const stem=obj.project.inputStem
 const name=(stem==='violin'?'小提琴专提':stem==='mix'?'原始混音':track.name)+' · '+obj.project.bpm+' BPM'
 return {parsed,track,name}
}
function node(tag,value){
 const n=document.createElement(tag)
 n.textContent=value
 return n
}
const errText=e=>e?.message==='Failed to fetch'?'本地服务连接失败。请重新启动听谱。':e?.message||'请重新选择文件。'

export function createStudy(root,{api,fromEditor,studyAnalyze,openStudyDraft}){
 root.innerHTML=layout
 const $=id=>root.querySelector('#st'+id)
 let current=null, comparison, files=new Map(), version=0, queue=Promise.resolve()
 let editor=null, editing=false, saving=false, refs={}, parsing={}, parseToken=0
 async function request(key,arg={},upload=false){
   const resp=upload?await api('study/upload',arg,{'X-Options':encodeURIComponent(JSON.stringify({name:arg.name,type:arg.type}))}):
      await api('study/'+key,JSON.stringify(arg))
   if(!resp.ok){
     const problem=await resp.json().catch(()=>({}))
     throw Error(problem.error||'学习库暂时无法访问，请重试。')
   }
   return key==='file'?resp.blob():resp.json()
 }
 async function upload(f){
   if(!f.size||f.size>220*1024*1024)throw Error('请选择非空且小于 220 MB 的文件。')
   const saved=await request('upload',f,true)
   return {name:f.name,file:saved.file}
 }
 function clear(){
   comparison?.destroy()
   comparison=null
   $('View').replaceChildren()
   $('Files').replaceChildren()
   for(const url of files.values())URL.revokeObjectURL(url)
   files.clear()
 }
 function msg(s=''){
   $('Msg').textContent=s
   $('Msg').hidden=!s
 }
 function status(s){$('SaveState').textContent=s}
 function remember(marked=false){
   const {id,doc}=current
   const progress={id,bar:doc.bar||1,variant:doc.variant||0}
   if(marked)progress.marks=doc.marks
   status('正在保存…')
   queue=queue.then(()=>request('progress',progress)).then(()=>{
     if(current?.id===id)status('已保存到本机')
   }).catch(e=>{status('未能保存');msg(errText(e))})
 }
 async function media(item,seq){
   if(!item)return null
   if(files.has(item.file))return files.get(item.file)
   const blob=await request('file',{file:item.file})
   if(seq!==version)return null
   if(!files.has(item.file))files.set(item.file,URL.createObjectURL(blob))
   return files.get(item.file)
 }
 function pending(doc,images,audio){
   const box=node('div','')
   box.className='st-empty'
   box.append(node('h2',doc?.title||'新建你的第一份对照'))
   box.append(node('p',!doc?'从原谱和听谱草谱开始，也可以先存下手机里的谱图和录音。':
      !doc.variants.length?'还没有草谱。可以导入听谱工程，或用已存的原曲自动扒谱。':'请补一份原谱或谱图，就能按小节核对草谱。'))
   const button=node('button',doc?'补充资料':'新建样本')
   button.className='st-main'
   button.onclick=()=>edit(!!doc)
   box.append(button)
   for(const [i,url] of audio.entries())if(url){
     const a=document.createElement('audio')
     a.controls=true;a.src=url;a.preload='metadata'
     box.append(node('p',i?'小提琴专提':'原曲'),a)
   }
   for(const [i,url] of images.entries()){
     const img=document.createElement('img')
     img.loading='lazy';img.alt='原谱第 '+(i+1)+' 页';img.src=url;box.append(img)
   }
   $('View').append(box)
 }
 function attachmentList(doc){
   const all=[...doc.audio,...doc.images,...(doc.attachments||[])].filter(Boolean)
   const dest=$('Files')
   if(doc.memo)dest.append(node('p',doc.memo))
   if(!all.length)return
   const details=document.createElement('details')
   details.append(node('summary','原始资料 · '+all.length+' 个文件'))
   for(const item of all){
     const b=node('button',item.name)
     b.onclick=async()=>{
       b.disabled=true
       try{
         const url=await media(item,version)
         if(!url)return
         const link=document.createElement('a')
         link.href=url
         if(/\.(pdf|jpe?g|png|webp|mp4|wav|mp3|m4a|flac|ogg|webm)$/i.test(item.name)){
           link.target='_blank'; link.rel='noopener'
         }else link.download=item.name
         link.click()
       }catch(e){msg(errText(e))}
       finally{b.disabled=false}
     }
     details.append(b)
   }
   dest.append(details)
 }
 async function select(id){
   const seq=++version
   clear();status('正在读取…');msg()
   $('ToEditor').hidden=$('Edit').hidden=$('Adjust').hidden=true
   await queue
   if(seq!==version)return
   current=null
   if(!id){pending(null,[],[]);status('');return}
   const saved=await request('get',{id})
   if(seq!==version)return
   current=saved
   const d=saved.doc
   $('Pick').value=id
   const [audio,images]=await Promise.all([d.audio,d.images].map(arr=>Promise.all(arr.map(item=>media(item,seq)))))
   if(seq!==version)return
   const attached=d.attachments?.find(f=>/\.tingpu$/i.test(f.name))
   $('ToEditor').hidden=!(d.recordingPair&&d.audio[1]&&attached&&openStudyDraft)
   $('ToEditor').onclick=async()=>{
     const button=$('ToEditor')
     const t=timed(d).bars[(d.bar||1)-1]
     button.disabled=true;button.textContent='正在载入…'
     try{
       const [project,audio]=await Promise.all([request('file',{file:attached.file}),request('file',{file:d.audio[1].file})])
       if(seq!==version)return
       const obj=JSON.parse(await project.text())
       if(obj.app!=='tingpu-1'||!Number.isFinite(obj.score?.origin)||obj.score?.mode!=='violin')throw Error('草谱附件无效。')
       if(d.sampleKey==='rrj-jing')obj.score.origin+=7.08
       if(seq===version)await openStudyDraft(obj.score,new File([audio],d.audio[1].name,{type:audio.type}),t,()=>seq===version)
     }catch(e){failed(e)}
     finally{button.disabled=false;button.textContent='打开工作台草谱'}
   }
   $('Edit').hidden=false
   $('Edit').textContent=d.arena?'添加草谱':'补充资料'
   const ready=!!(d.variants.length&&(d.ref.length||images.length))
   $('Adjust').hidden=!ready||!d.ref.length
   status('已保存到本机')
   if(ready){
     const active=timed(d)
     const sub=d.subtitle||[d.refName||'看图核对',d.bars.length-1+' 小节',+(d.rate||d.bpm).toFixed(2)+' BPM'].join('　·　')
     const subtitle=sub+(d.start!=null||d.rate!=null?'　·　已校准':'')
     comparison=mountComparison($('View'),{...active,audio,images,subtitle},{
       bar:d.bar,variant:d.variant,marks:d.marks,
       onMark:marks=>{d.marks=marks;remember(true)},
       onChange:(bar,variant)=>{d.bar=bar;d.variant=variant;remember()},
       renderSheet:d.ref.length?(el,b)=>renderStaff(el,active,b):null
     })
   }else pending(d,images,audio)
   attachmentList(d)
   if(d.notice)msg(d.notice)
 }
 async function load(id){
   await queue
   const seq=version
   const {items}=await request('list')
   if(seq!==version)return
   $('Pick').replaceChildren(...items.map(d=>new Option(d.title+(d.pending?' · 待补充':''),d.id)))
   $('Library').replaceChildren(...items.filter(d=>d.count).map(d=>new Option(d.title+' · '+d.count+' 个参考音',d.id)))
   $('Pick').disabled=!items.length
   if(!items.length)$('Pick').add(new Option('还没有样本',''))
   await select(items.find(r=>r.id===id)?.id||items[0]?.id)
 }
 function failed(e){status('');msg(errText(e))}
 $('Pick').onchange=()=>select($('Pick').value).catch(failed)
 $('New').onclick=()=>edit(false)
 $('Edit').onclick=()=>edit(true)

 const listFiles=key=>Array.from($(key).files)
 const hints={}
 for(const key of ['Ref','Draft','Audio','Violin','FilesInput']){
   const label=$(key).nextElementSibling
   hints[key]=label.textContent
   $(key).onchange=()=>{
     const fs=listFiles(key)
     label.textContent=fs.length?fs.map(f=>f.name).join('、'):hints[key]
     if(!$('Title').value.trim()&&fs[0])$('Title').value=baseName(fs[0])
     if(key==='Ref'||key==='Draft'){
       const info=$(key+'Info'),part=$(key+'Part'),box=$(key+'PartBox')
       box.hidden=true;refs[key]=null;info.textContent=''
       const candidates=fs.filter(f=>!/\.(png|webp|jpe?g|pdf)$/i.test(f.name))
       const stamp=parseToken
       parsing[key]=(async()=>{
         try{
           if(candidates.length>1)throw Error('原谱只需要一个音符文件。可以同时选多张谱图。')
           if(!candidates.length)return
           info.textContent='正在读取谱面…'
           const parsed=await parseScore(candidates[0])
           if(stamp!==parseToken||$(key).files[0]!==fs[0])return
           refs[key]=parsed
           part.replaceChildren(...parsed.tracks.map((t,i)=>new Option(t.name+' · '+t.notes.length+' 音',i)))
           const violin=parsed.tracks.findIndex(t=>/violin|小提琴|violino|^vn\b/i.test(t.name))
           part.selectedIndex=Math.max(0,violin)
           box.hidden=parsed.tracks.length<=1
           info.textContent=describe(parsed)
         }catch(e){
           if(stamp===parseToken&&$(key).files[0]===fs[0]){
             info.textContent=errText(e)
             refs[key]={error:errText(e)}
           }
         }
       })()
     }
   }
 }
 function refreshFields(){
   const method=$('Method').value, source=$('RefMode').value
   const old=editing?current.doc:null
   const library=source==='library'
   if(library&&!['live','file'].includes(method)){
     $('Method').value=editor?'live':'file'
     return refreshFields()
   }
   for(const key of ['violin','mix','later'])$('Method').querySelector('[value='+key+']').disabled=library||!!old?.arena
   $('Title').parentElement.hidden=$('Memo').parentElement.hidden=library
   $('LibraryBox').hidden=!library
   $('Media').hidden=library||!!old?.arena
   const live=method==='live', run=['mix','violin'].includes(method)
   $('RefFileBox').hidden=source!=='file'
   $('ManualBox').hidden=source!=='manual'
   $('Keeping').hidden=source!=='keep'
   $('DraftBox').hidden=method!=='file'
   $('NameBox').hidden=method==='later'
   $('Rhythm').hidden=!(run||source==='manual')
   $('Tempo').placeholder=source==='manual'?'120':'自动'
   $('ViolinBox').hidden=method==='violin'
   $('Alignment').hidden=library||source==='keep'||source==='later'
   $('MethodHelp').textContent=live?'将使用「'+editor.project.title+'」的当前声部。':
     run?(method==='mix'?'用原曲直接识别小提琴旋律。':'先分离小提琴再扒谱，可能需要几倍曲长。'):
     method==='later'?'可在样本库随时补谱和录音。':''
   $('MethodHelp').hidden=!$('MethodHelp').textContent
   $('Submit').textContent=library?'添加到已有样本':method==='later'?'保存到本机':run?'开始扒谱并保存':'保存并对照'
   $('Name').placeholder=live?fromProject(editor).name:'可选，默认用文件名或识别方式'
   for(const [i,k] of ['Audio','Violin'].entries())if(!$(k).files.length){
     const existing=old?.audio[i]
     const recording=live&&!old&&(i?editor.violin:editor.audio)
     $(k).nextElementSibling.textContent=existing?'沿用 '+existing.name:recording?'带入 '+recording.name:hints[k]
   }
 }
 $('Method').onchange=$('RefMode').onchange=refreshFields
 function edit(existing,live=false){
   comparison?.stop()
   for(const a of $('View').querySelectorAll('audio'))a.pause()
   parseToken++;refs={};parsing={}
   editor=fromEditor()
   editing=existing
   const d=existing?current.doc:null
   $('Form').reset()
   for(const key of Object.keys(hints))$(key).nextElementSibling.textContent=hints[key]
   for(const key of ['Ref','Draft']){
     $(key+'PartBox').hidden=true;$(key+'Info').textContent=''
   }
   $('Heading').textContent=d?(d.arena?'为 The Arena 添加草谱':'补充样本'):'新建样本'
   $('Title').value=d?.title||(live?editor.project.title:'')
   $('Title').readOnly=!!d?.arena
   $('Memo').value=d?.memo||''
   $('RefMode').querySelector('[value=keep]').disabled=!d?.ref.length
   $('RefMode').querySelector('[value=library]').disabled=existing||!$('Library').options.length
   if(current?.doc.ref.length)$('Library').value=current.id
   $('Notes').value=d?.manual||''
   if(d?.manual){$('Tempo').value=d.bpm;$('Meter').value=d.beats[0]}
   $('Look').hidden=!d?.images.length
   $('LookImg').removeAttribute('src')
   if(d?.images.length){
     $('LookPage').replaceChildren(...d.images.map((f,i)=>new Option('第 '+(i+1)+' 页',i)))
     $('LookPage').onchange=()=>{$('LookImg').src=files.get(d.images[+$('LookPage').value].file)}
     $('LookPage').onchange()
   }
   $('RefMode').value=d?.ref.length?'keep':d?.images.length?'later':'file'
   $('Keeping').textContent=d?.refName||''
   $('Method').querySelector('[value=live]').disabled=!editor
   $('Method').value=live?'live':d&&!d.arena&&d.variants.length?'later':'file'
   $('Reference').hidden=$('Media').hidden=!!d?.arena
   $('Method').querySelector('[value=later]').disabled=!!d?.arena
   $('Method').querySelector('[value=violin]').disabled=!!d?.arena
   $('Method').querySelector('[value=mix]').disabled=!!d?.arena
   $('Auto').checked=!d?.ref.length
   $('Alert').textContent=''
   refreshFields()
   $('Dialog').showModal()
   $('Dialog').scrollTop=0
 }
 $('Dialog').oncancel=e=>{if(saving)e.preventDefault()}
 $('Close').onclick=$('Cancel').onclick=()=>{if(!saving)$('Dialog').close()}
 $('CancelJob').onclick=async()=>{
   $('CancelJob').disabled=true
   $('Alert').textContent='正在等待当前片段处理结束…'
   await api('cancel').catch(()=>{})
 }
 function progress(text,value){
   $('Progress').hidden=false
   $('Progress').value=value
   $('Alert').textContent=text+'　'+value+'%'
 }
 async function collect(existing,library){
   await Promise.all(Object.values(parsing))
   const doc=existing?structuredClone(existing):blank()
   if(!library){
     doc.title=$('Title').value.trim()
     doc.memo=$('Memo').value.trim()
   }
   if(!doc.title)throw Error('请先填写曲名。')
   const method=$('Method').value, source=$('RefMode').value
   const live=method==='live'
   const auto=['mix','violin'].includes(method)
   const bpm=+$('Tempo').value||null, meter=+$('Meter').value
   const fs=source==='file'?listFiles('Ref'):[]
   const attachments=library?[]:fs.concat(listFiles('FilesInput'))
   if(source==='file'&&refs.Ref?.error)throw Error(refs.Ref.error)
   const ref=source==='manual'?manualScore($('Notes').value,bpm||120,meter):source==='file'?refs.Ref:null
   if(ref){
     const t=ref.tracks[source==='manual'?0:+$('RefPart').value]
     if(!t?.notes.length)throw Error('参考谱中没有音符。')
     doc.ref=t.notes
     if(doc.sampleKey?.startsWith('rrj-')){delete doc.pos;delete doc.paper;delete doc.subtitle}
     doc.bars=ref.bars;doc.beats=ref.beats;doc.bpm=ref.bpm
     doc.refName=source==='manual'?'手动录入':t.name
     doc.manual=source==='manual'?$('Notes').value:''
     doc.refWarnings=ref.warnings
     delete doc.start;delete doc.rate
     doc.marks=[];doc.bar=1
   }
   let parsed,track,label, snapshot=live?editor:null
   let original=library?null:$('Audio').files[0]||(live&&!editing?editor.audio:null)
   let violin=library?null:$('Violin').files[0]||(live&&!editing?editor.violin:null)
   if(method==='file'){
     const f=$('Draft').files[0]
     if(!f)throw Error('请选择草谱文件，或切换草谱来源为「只保存资料」。')
     if(refs.Draft?.error)throw Error(refs.Draft.error)
     parsed=refs.Draft
     if(!parsed)throw Error('草谱应为 MusicXML、MIDI、听谱工程或 CSV。')
     track=parsed.tracks[+$('DraftPart').value]
     label=namedFile(f,parsed.tracks.length>1?track.name:'')
     attachments.push(f)
   }
   if(auto&&!original&&!doc.audio[0])throw Error('请在下方选择一份原曲音频。')
   for(const f of [...attachments,original,violin].filter(Boolean)){
     if(!f.size||f.size>220*1024*1024)throw Error(f.name+' 为空或超过 220 MB。')
   }
   if(auto){
     const input=original||new File([await request('file',{file:doc.audio[0].file})],doc.audio[0].name)
     $('CancelJob').hidden=false
     $('CancelJob').disabled=false
     progress('准备录音',0)
     snapshot=await studyAnalyze(input,method,bpm||(source==='manual'?120:null),meter,progress)
     if(snapshot.violin)violin=snapshot.violin
     $('CancelJob').hidden=true
   }
   if(snapshot){
     const s=fromProject(snapshot)
     parsed=s.parsed;track=s.track;label=s.name
     attachments.push(new File([JSON.stringify({app:'tingpu-1',score:snapshot.project})],doc.title+' · '+label+'.tingpu',{type:'application/json'}))
   }
   if(parsed){
     doc.variant=doc.variants.length
     const userName=$('Name').value.trim()||label
     let name=userName
     for(let n=2;doc.variants.some(item=>item.name===name);n++)name=userName+' ('+n+')'
     doc.variants.push({notes:track.notes,name,warnings:parsed.warnings})
     if(!doc.ref.length){
       doc.bars=parsed.bars;doc.beats=parsed.beats;doc.bpm=parsed.bpm
     }
   }
   const warn=[]
   if(ref&&$('Auto').checked&&doc.variants.length){
     try{
       const shift=findOffset(doc.ref,doc.variants[doc.variant||0].notes)
       if(Math.abs(shift)>.001)doc.start=ref.bars[0]+shift
     }catch(e){warn.push(errText(e))}
   }
   if(!doc.ref.length&&!doc.variants.length&&!attachments.length&&!original&&!violin&&!doc.images.length&&!doc.audio.some(Boolean)&&!doc.attachments?.length)
     throw Error('请至少选择一份乐谱、录音或附件。')
   $('Progress').hidden=true
   $('Alert').textContent='正在保存到本机…'
   doc.attachments??=[]
   const add=item=>{if(item&&!doc.attachments.some(x=>x.file===item.file))doc.attachments.push(item)}
   for(const [i,a] of [original,violin].entries())if(a){
     const newFile=await upload(a)
     if(doc.audio[i]?.file!==newFile.file){
       if(i===1)delete doc.recordingPair
       add(doc.audio[i]);doc.audio[i]=newFile
       if(i===0&&!violin&&doc.audio[1]){add(doc.audio[1]);doc.audio[1]=null}
     }
   }
   for(const f of attachments){
     const saved=await upload(f)
     if(/\.(png|webp|jpe?g)$/i.test(f.name)){
       if(!doc.images.some(item=>item.file===saved.file))doc.images.push(saved)
     }else add(saved)
   }
   if(!doc.arena)doc.images.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}))
   doc.pending=!doc.ref.length||!doc.variants.length
   if(!doc.ref.length&&doc.images.length&&doc.variants.length)warn.push('看图核对中。补充带音符的原谱或手动录入后即可计分。')
   doc.notice=[...new Set([...warn,...(doc.refWarnings||[]),...(parsed?.warnings||[])])].join(' ')
   return doc
 }
 $('Form').onsubmit=async e=>{
   e.preventDefault()
   if(saving)return
   saving=true
   $('Alert').textContent=''
   for(const key of ['Submit','Inputs','Cancel','Close'])$(key).disabled=true
   try{
     await queue
     const library=$('RefMode').value==='library'
     const target=library?await request('get',{id:$('Library').value}):editing?current:null
     const doc=await collect(target?.doc,library)
     const out=await request('save',{id:target?.id??null,doc})
     try{await load(out.id)}finally{$('Dialog').close()}
   }catch(e){
     if($('Dialog').open)$('Alert').textContent=errText(e)
     else failed(e)
   }finally{
     for(const key of ['Submit','Inputs','Cancel','Close'])$(key).disabled=false
     $('CancelJob').hidden=$('Progress').hidden=true
     saving=false
   }
 }
 function preview(){
   const d=current.doc
   const start=+$('Start').value,bpm=+$('Rate').value
   if(!$('TimeForm').checkValidity()){$('TimePreview').textContent='请检查起点与速度。';return}
   const r=timed(d,start,bpm), track=d.variants[d.variant||0]
   const count=compareNotes(r.ref,track.notes,r.bars).matched
   $('TimePreview').textContent='当前方案预计匹配 '+count+' / '+r.ref.length+' 个参考音。'
 }
 $('Adjust').onclick=()=>{
   comparison?.stop()
   const d=current.doc
   $('Start').value=d.start??d.bars[0];$('Rate').value=d.rate??d.bpm
   $('Calibrate').showModal();preview()
 }
 $('Start').oninput=$('Rate').oninput=preview
 $('TimeClose').onclick=()=>$('Calibrate').close()
 $('Reset').onclick=()=>{
   $('Start').value=current.doc.bars[0];$('Rate').value=current.doc.bpm;preview()
 }
 $('Guess').onclick=()=>{
   const d=current.doc
   if(!$('Rate').reportValidity())return
   try{
     const ref=timed(d,0,+$('Rate').value).ref
     $('Start').value=findOffset(ref,d.variants[d.variant||0].notes)
     preview()
   }catch(e){$('TimePreview').textContent=errText(e)}
 }
 $('TimeForm').onsubmit=async e=>{
   e.preventDefault()
   const next=structuredClone(current.doc)
   next.start=+$('Start').value;next.rate=+$('Rate').value
   if(next.start===next.bars[0])delete next.start
   if(next.rate===next.bpm)delete next.rate
   $('TimeSave').disabled=true
   try{
     await queue
     const out=await request('save',{id:current.id,doc:next})
     try{await select(out.id)}finally{$('Calibrate').close()}
   }catch(e){
     if($('Calibrate').open)$('TimePreview').textContent=errText(e)
     else failed(e)
   }finally{$('TimeSave').disabled=false}
 }
 return {
   async enter(snapshot){
     await load(current?.id)
     if(snapshot&&fromEditor())edit(false,true)
   },
   async leave(){++version;clear();await queue}
 }
}

