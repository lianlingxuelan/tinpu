import {icon} from './icons.js'
import {analyzeEnsemble,ensembleOutput} from './ensemble.js'
import {createPractice} from './practice.js'
import {createScan} from './scan.js'

const $=id=>document.getElementById(id)
document.querySelectorAll('[data-i]').forEach(n=>n.innerHTML=icon(n.dataset.i))
// The five lines carry the waveform into a single measure.
const art=$('art')
let ink='<defs><linearGradient id="fade"><stop stop-color="#6686f5" stop-opacity="0"/><stop offset=".32" stop-color="#4763dd"/><stop offset="1" stop-color="#344fc7"/></linearGradient></defs>'
function axis(x){return 157+44*Math.sin(x/107+.3)-17*Math.cos(x/78+.4)}
function line(x,n){return axis(x)+(n-2)*14}
for(let j=0;j<5;j++){
 let d='M0 '+line(0,j)
 for(let x=3;x<=645;x+=3)d+='L'+x+' '+line(x,j)
 ink+='<path fill="none" stroke="url(#fade)" opacity=".66" stroke-width="1.8" d="'+d+'"/>'
}
for(let i=0;i<65;i++){
 let x=i*5+12
 let mult=Math.sin(i*Math.PI/65)**1.4
 let v=mult*(34+42*Math.sin(i*.2)**2+13*Math.sin(i*1.85)+17*Math.cos(i*.67))
 ink+='<path stroke="#4964d7" opacity="'+(.15+.85*mult)+'" stroke-width="3.2" stroke-linecap="round" d="M'+x+' '+(axis(x)-v)+'v'+(2*v)+'"/>'
}
for(let [x,n,l] of [[352,1.5,1],[424,3,1],[477,2,0],[557,.5,0]]){
 let y=line(x,n)
 ink+='<ellipse cx="'+x+'" cy="'+y+'" rx="12" ry="7.5" transform="rotate(-25 '+x+' '+y+')" fill="#273faf"/><path stroke="#273faf" stroke-width="3.1" d="M'+(x+10)+' '+(y-3)+'v-53"/>'
 if(x===352)ink+='<path fill="#273faf" d="M362 '+(y-56)+'q38 31 17 49q8-23-17-30z"/>'
}
ink+='<path stroke="#273faf" stroke-width="8" d="M433 '+(line(424,3)-53)+'L488 '+(line(477,2)-53)+'"/>'
art.innerHTML=ink
const token=document.querySelector('[name=session]').content
const api=(path,data='',headers={},signal)=>fetch('/'+path,{method:'POST',headers:{'X-Session':token,...headers},body:data,signal})
const ping=setInterval(()=>api('ping').catch(()=>{}),22000)
let score=null,buffer=null,ctx=null,mode='melody',source='original',selection=null,edits=[],title='',uri='',work=false,changed=false,renderCount=0,vrv
let originalFile=null,separation=null,previewStem=null,switching=false
const stemNames={mix:'原始混音',...Object.fromEntries(Array.from($('stemTarget').options,o=>[o.value,o.text]))}
stemNames.drums='鼓'
const goals={
 singing:{stem:'vocals',title:'人声转小提琴',source:'人声',tip:'即使歌曲里没有小提琴，也能跟着主唱拉。多人合唱、和声和滑音需要回听。'},
 instrument:{stem:'violin',title:'提取原曲小提琴',source:'小提琴',tip:'适合有小提琴的录音。专提可能耗时数倍于曲长，齐奏时可能混入其他弦乐。'}
}
let melodyTarget='',cancelRequested=false
const defaultStep={singing:'1',instrument:'1',manual:'2'}
function goalOf(s){
 const target=s?.melodyTarget
 return s?.mode==='violin'&&Object.hasOwn(goals,target)&&s.inputStem===goals[target].stem?target:''
}
function targetStem(){
 if(mode==='all')return 'mix'
 return goals[melodyTarget]?.stem||($('separate').checked?$('stemTarget').value:'mix')
}
function stemSettings(){
 show('stemOptions',mode!=='all')
 const goal=goals[melodyTarget],target=targetStem(),enabled=target!=='mix'
 show('manualStem',!goal);show('autoStem',!!goal)
 $('autoStem').textContent=goal?'本地 AI 自动分离'+goal.source:''
 show('bowSetting',mode==='violin'&&melodyTarget!=='singing')
 show('rangeSetting',mode==='violin'&&!goal)
 $('highPositions').disabled=enabled&&target==='violin'
 const tip={violin:'快弓建议选十六分音符。专提耗时可能是曲长的数倍，齐奏时可能混入其他弦乐。',backing:'从原音减去估计的小提琴，可能残留琴音。',other:'六轨模式较快，弦乐与其他乐器可能混在一起。',drums:'鼓轨可以单独试听、下载，暂不生成鼓谱。',piano:'钢琴分离处于实验阶段，可能混入其他声部。',bass:'建议搭配“主旋律”模式，保留贝斯的低音区。'}
 $('stemTip').textContent=goal?goal.tip:!enabled?'可选小提琴专提，或将混音分成六轨试听。':tip[target]||'同一首可切换分轨，无需再次分离。'
 $('rerun').lastChild.textContent=enabled&&target==='drums'?'试听鼓轨':'重新扒谱'
 show('stemChoice',!goal&&enabled)
}
$('separate').onchange=$('stemTarget').onchange=stemSettings
function resetStems(){
 originalFile=separation=previewStem=null
 show('stemTools',false)
 $('stemListen').replaceChildren(new Option(stemNames.mix,'mix'))
 document.querySelector('[data-v="original"]').textContent='原音'
}
let playing=false,pos=0,started,base,node,group,rate=1,timer,scheduled=[],peaks=[],active=[],total=1,af=0
const names=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B']
const pretty=m=>names[m%12]+(Math.floor(m/12)-1)
const time=t=>Math.floor(t/60).toString().padStart(2,'0')+':'+Math.floor(t%60).toString().padStart(2,'0')
const show=(id,yes=true)=>$(id).hidden=!yes
function err(msg=''){show('alert',!!msg);$('alert').textContent=msg;if(msg)window.scrollTo(0,0)}
function warn(msg='当前修改尚未保存。继续会清除它们，确定继续吗？'){return !changed||confirm(msg)}
function busy(label,val){$('label').textContent=label;$('pct').textContent=val+'%';$('progress').value=val}
function choose(m,target=''){
 const was=melodyTarget||'manual'
 defaultStep[was]=$('step').value
 melodyTarget=target
 $('step').value=defaultStep[target||'manual']
 if(m==='violin' && mode!=='violin' && $('stemTarget').value==='other')$('stemTarget').value='violin'
 if(m!=='violin' && mode==='violin' && $('stemTarget').value==='violin')$('stemTarget').value='other'
 mode=m
 stemSettings()
 show('violinOptions',!!target)
 show('ensembleTip',m==='all')
 $('legacy').open=!target&&m!=='all'
 document.querySelectorAll('#modes button').forEach(b=>b.setAttribute('aria-pressed',b.id==='violinMode'?!!target:target?b.dataset.goal===target:b.dataset.mode===m))
}
document.querySelectorAll('#modes button').forEach(b=>b.onclick=()=>choose(b.dataset.mode||'violin',b.dataset.goal))
$('violinMode').onclick=()=>choose('violin',melodyTarget||'instrument')
function projectSettings(s){
 const target=goalOf(s)
 $('separate').checked=!target&&s.inputStem!=='mix'&&Object.hasOwn(stemNames,s.inputStem)
 $('highPositions').value=s.highPositions?'on':'off'
 $('bows').value=s.mode==='violin'&&!s.shortBows&&target!=='singing'?'off':'on'
 choose(s.ensembleInfo?'all':s.mode,target)
 if($('separate').checked){$('stemTarget').value=s.inputStem;stemSettings()}
}
function home(){
 if(work||switching||!warn())return
 pause();score=null;buffer=null;edits=[];changed=false;selection=null;peaks=[];pos=0;renderCount++
 resetStems()
 document.querySelector('main').classList.remove('working')
 for(let id of ['loaded','loading','result','edit','rerun'])show(id,false)
 for(let id of ['drop','settings','reopen'])show(id)
 $('pages').replaceChildren();$('foot').textContent='音频仅在本机处理。复杂混音建议分段核对。'
 err();window.scrollTo(0,0)
}
$('new').onclick=home
choose('violin','instrument')
$('help').onclick=()=>$('guide').showModal()
$('close').onclick=()=>$('guide').close()
$('quit').onclick=async()=>{
 if(!warn()||!confirm('停止听谱的本地服务？'))return
 practice?.leave();await studyPanel?.leave();pause();changed=false;clearInterval(ping);await api('quit').catch(()=>{});document.querySelector('main').innerHTML='<h2>听谱已退出，可以关闭此页面。</h2><p>下次双击听谱即可重新打开。</p>';document.querySelector('header').remove()
}
$('pick').onclick=()=>$('audio').click()
$('audio').onchange=e=>{if(e.target.files.length)load(e.target.files[0]);e.target.value=''}
$('reopen').onclick=()=>$('project').click()
$('project').onchange=async e=>{
 const file=e.target.files[0];e.target.value=''
 if(!file)return
 try{
  if(file.size>2e6)throw Error()
  let obj=JSON.parse(await file.text())
  if(!(obj.app==='tingpu-1'&&obj.score&&Number.isFinite(obj.score.origin)&&Math.abs(obj.score.origin)<601&&Object.keys(obj.score).length<30))throw Error()
  let v=await ensembleOutput(obj.score,'musicxml',api);if(!v.ok)throw Error()
  score=obj.score;title=score.title;buffer=null;resetStems();projectSettings(score);editStart()
  await view()
 }catch(e){home();err('工程无法读取。请选择由听谱保存的 .tingpu 文件。')}
}
$('demo').onclick=async()=>{
 if(work)return
 try{let blob=await (await fetch('/demo.wav')).blob();await load(new File([blob],'晴日练习曲.wav'))}catch(e){err('无法加载示例，请重新启动听谱。')}
}
$('drop').onclick=e=>{if(!e.target.closest('button'))$('audio').click()}
for(let id of ['dragover','dragleave','drop'])document.addEventListener(id,e=>{
 e.preventDefault();if($('workspace').hidden)return
 $('drop').classList.toggle('drag',id==='dragover')
 if(id==='drop'&&!work&&!switching&&e.dataTransfer.files.length&&warn())load(e.dataTransfer.files[0])
})
function audioContext(){
 ctx??=new AudioContext()
 if(ctx.state==='suspended')ctx.resume()
 return ctx
}
function options(){
 let bpm=$('bpm').value?+$('bpm').value:null
 if(!$('bpm').checkValidity()||bpm!==null&&(bpm<40||bpm>240))throw Error('速度范围为 40 到 240 BPM，留空可自动识别。')
 return {bpm,mode,...(melodyTarget?{melodyTarget}:{}),highPositions:!!melodyTarget||$('highPositions').value==='on',shortBows:melodyTarget!=='singing'&&$('bows').value==='on',meter:+$('meter').value,step:+$('step').value,title}
}
async function load(file){
 if(work||switching)return
 try{options()}catch(e){return err(e.message)}
 if(file.size>220*1024*1024)return err('文件较大，请截取小于 220 MB 的片段。')
 if(score||buffer){changed=false;home()}
 title=file.name.replace(/\.[^.]*$/,'').slice(0,80)||'未命名'
 work=true;err();show('drop',false);show('settings',false);show('loaded');show('loading');show('player',false);$('new').disabled=true
 $('filename').textContent=file.name;busy('解码音频',0)
 try{
  const offline=new OfflineAudioContext(1,1,22050)
  let buf=await offline.decodeAudioData(await file.arrayBuffer())
  if(buf.duration>600||buf.duration<.65)throw Error('时长需在 0.65 秒至 10 分钟之间，请截取合适的片段。')
  buffer=buf;originalFile=file
 }catch(e){
  work=false;$('new').disabled=false;home()
  return err(e.message.startsWith('时长')?e.message:'无法解码此文件。请尝试 WAV、MP3 或 FLAC 录音。')
 }
 work=false;await analyze()
}
function mono(buf){
 if(buf.numberOfChannels===1)return buf.getChannelData(0)
 const samples=new Float32Array(buf.length)
 for(let k=0;k<buf.numberOfChannels;k++){
  const a=buf.getChannelData(k)
  for(let j=0;j<a.length;j++)samples[j]+=a[j]/buf.numberOfChannels
 }
 return samples
}
function withoutZeroPad(pcm,sr){
 let n=pcm.length
 while(n>0&&pcm[n-1]===0)n--
 return n>=.65*sr&&pcm.length-n>sr*4 ? pcm.slice(0,n+Math.round(sr*.5)) : pcm
}
async function decode(blob,sr){
 return new OfflineAudioContext(1,1,sr).decodeAudioData(await blob.arrayBuffer())
}
async function processAudio(path,samples,config,base=0,end=97,notify=null){
 const headers=config?{'X-Options':encodeURIComponent(JSON.stringify(config))}:{}
 const resp=await api(path,samples,headers)
 if(!resp.ok)throw Error(resp.status===409?'已有任务正在处理，请稍后重试。':'分析请求失败，请重新选择文件。')
 if(!notify){show('cancel');$('cancel').disabled=false}
 const reader=resp.body.pipeThrough(new TextDecoderStream()).getReader()
 let cache='',out
 while(true){
  const {done,value}=await reader.read()
  cache+=value||''
  const rows=cache.split('\n')
  if(!done)cache=rows.pop()
  for(const line of rows){
   if(!line.trim())continue
   const item=JSON.parse(line)
   if(item.error)throw Error(item.error)
   if(item.score||item.stems)out=item
   else (notify||busy)(item.label,Math.round(base+(end-base)*item.progress/100))
  }
  if(done)break
 }
 show('cancel',false)
 if(!out)throw Error('识别未完成，请重新尝试。')
 return out
}
async function separate(target){
 busy('准备分轨音频',1)
 // Only re-decode full-rate audio for separation. The pitch model uses 22.05 kHz.
 const pcm=mono(await decode(originalFile,44100))
 const data=await processAudio('separate',pcm,{target},2,72)
 if(!data.id||!Array.isArray(data.stems))throw Error('分轨未完成，请重试。')
 setSeparation(data)
}
function setSeparation(data){
 separation=data;previewStem=null
 $('stemListen').replaceChildren(new Option(stemNames.mix,'mix'))
 for(const key of data.stems){
  if(Object.hasOwn(stemNames,key)&&key!=='mix')$('stemListen').add(new Option(stemNames[key],key))
 }
}
async function selectStem(key){
 if(key==='mix')previewStem=null
 else if(previewStem?.key!==key){
  if(!separation?.stems.includes(key))throw Error('没有找到这个声部，请重新分轨。')
  const resp=await api('stem',JSON.stringify({id:separation.id,stem:key}))
  if(!resp.ok){
   if(resp.status===410||resp.status===404)resetExpiredStems()
   throw Error('无法读取分轨。请在设置中重新扒谱。')
  }
  const blob=await resp.blob()
  const audio=await decode(blob,44100)
  previewStem={key,blob,audio}
 }
}
function resetExpiredStems(){
 separation=previewStem=null
 $('stemListen').replaceChildren(new Option(stemNames.mix,'mix'))
}
function updateStemTools(){
 const key=previewStem?.key||'mix'
 const goal=goals[goalOf(score)]
 show('stemTools',!!separation)
 $('stemListen').value=key
 $('stemListen').disabled=switching
 $('stemSave').disabled=switching||!previewStem
 $('stemScore').disabled=switching||key==='drums'
 $('stemScore').textContent=melodyTarget&&key==='mix'?'按混音直扒':'扒这轨'
 show('abStem',!!goal&&separation?.stems.includes(goal.stem))
 $('abStem').disabled=switching
 $('abStem').textContent=goal&&key!==goal.stem?'切到'+goal.source:'切回原曲'
 const from=score&&Object.hasOwn(stemNames,score.inputStem)?score.inputStem:'mix'
 $('stemHint').textContent=switching?'载入分轨…':score?'当前谱面来自'+(goal?.source||stemNames[from]):key==='drums'?'鼓轨仅供试听和下载':'可切换声部试听，再选择要扒的分轨。'
 if(!switching&&score?.ensembleInfo)$('stemHint').textContent='上方切换分轨试听，下方选择总谱或单独分谱。'
 document.querySelector('[data-v="original"]').textContent=previewStem?(goal?.stem===key?goal.source:'分轨'):'原音'
}
async function listenTo(key){
 if(work||switching)return
 const resume=playing
 pause();err();switching=true;updateStemTools();$('stemListen').value=key
 try{
  await selectStem(key)
  setSource('original')
 }catch(e){err(e.message)}
 finally{
  switching=false;updateStemTools();waveform()
  if(resume)play()
 }
}
$('stemListen').onchange=()=>listenTo($('stemListen').value)
$('abStem').onclick=()=>{
 const goal=goals[goalOf(score)]
 if(goal)listenTo(previewStem?.key===goal.stem?'mix':goal.stem)
}
$('stemSave').onclick=()=>{
 if(previewStem)download(previewStem.blob,'wav',stemNames[previewStem.key])
}
$('stemScore').onclick=()=>{
 if(work||switching)return
 const key=previewStem?.key||'mix'
 if(mode==='all')choose(key==='violin'?'violin':'melody',key==='violin'?'instrument':'')
 if(melodyTarget&&key!==targetStem()){
  const target=Object.keys(goals).find(t=>goals[t].stem===key)
  choose('violin',target)
 }
 if(!melodyTarget){
  $('separate').checked=!!previewStem
  if(previewStem)$('stemTarget').value=key
 }
 stemSettings();analyze()
}
function showPlayer(){
 show('loading',false);show('player');show('result',!!score)
 show('settings');show('rerun');show('reopen',false)
 total=buffer.duration;$('seek').max=total
 document.querySelectorAll('[data-v]').forEach(n=>n.disabled=!score&&n.dataset.v!=='original')
 updateStemTools();updateFirstTone();setSource('original');waveform()
}
$('cancel').onclick=async()=>{
 cancelRequested=true
 $('cancel').disabled=true
 busy('正在停止，等待当前片段处理完毕…',$('progress').value)
 try{await api('cancel')}catch(e){err('本地服务已停止。')}
}
async function analyze(){
 if(work||switching||!buffer)return
 const key=targetStem()
 if(key!=='drums'&&!warn())return
 let config
 try{config=options()}catch(e){return err(e.message)}
 cancelRequested=false;work=true;pause();err();$('new').disabled=true
 show('player',false);show('settings',false);show('result',false);show('loading');busy('读取声音',1)
 try{
  if(mode==='all'){
   const progress=(label,value)=>{
    if(cancelRequested)return
    show('cancel');$('cancel').disabled=false;busy(label,value)
   }
   const out=await analyzeEnsemble({originalFile,buffer,config,api,processAudio,mono,decode,busy:progress,
    isCancelled:()=>cancelRequested,onSeparation:setSeparation})
   if(cancelRequested)throw Error('已停止处理。')
   busy('排版总谱',98);score=out;changed=false;editStart();await view()
   return
  }
  const needsSeparation=key!=='mix'&&!separation?.stems.includes(key)
  if(needsSeparation)await separate(key)
  if(key!=='mix')busy('读取'+stemNames[key],needsSeparation?73:2)
  await selectStem(key)
  if(key==='drums'){showPlayer();return}
  let pcm=mono(previewStem?await decode(previewStem.blob,22050):buffer)
  // Ignore only a long, sample-exact digital zero pad on the pitch path.
  // Leave the original buffer and the length-matched stem jobs untouched.
  let skipped=0
  if(!previewStem){
   const short=withoutZeroPad(pcm,22050)
   skipped=(pcm.length-short.length)/22050;pcm=short
  }
  config.inputStem=key
  if(previewStem){
   config.separationId=separation.id
   const suffix=' · '+(goals[config.melodyTarget]?.title||stemNames[key])
   config.title=title.slice(0,80-suffix.length)+suffix
  }
  const {score:out}=await processAudio('analyze',pcm,config,needsSeparation?74:3)
  out.inputStem=key
  if(config.melodyTarget)out.melodyTarget=config.melodyTarget
  if(skipped)out.skippedPad=Math.round(skipped)
  // A single strong melody without a clear bass needs a melodic key estimate.
  if(out.mode!=='ensemble' && key==='mix')melodicKey(out)
  busy('排版五线谱',98);score=out;changed=false;editStart();await view()
 }catch(e){
  showPlayer()
  err(e.message==='Failed to fetch'?'本地服务已停止，请双击听谱重新打开。':e.message)
 }finally{show('cancel',false);work=false;$('new').disabled=false}
}
$('rerun').onclick=analyze
$('settingsBtn').onclick=()=>{show('settings',$('settings').hidden);if(!$('settings').hidden)$('settings').scrollIntoView({block:'nearest'})}
function editStart(){
 pos=0;selection=null;edits=[];$('undo').disabled=true
 document.querySelector('main').classList.add('working')
 $('filename').textContent=score.title+(buffer?'':'  ·  工程')
 for(let id of ['drop','loading','settings','edit','reopen'])show(id,false)
 for(let id of ['loaded','result','player'])show(id)
 show('rerun',!!buffer);show('settingsBtn',!!buffer)
 $('track').replaceChildren()
 if(score.tracks.length>1)$('track').add(new Option(score.ensembleInfo?'全部声部 · 总谱':'合奏总谱',-1))
 score.tracks.forEach((t,i)=>$('track').add(new Option(t.name,i)))
 $('chords').checked=!score.solo&&!score.ensembleInfo
 total=buffer?.duration||(score.origin+score.length*15/score.bpm)
 $('seek').max=total
 updateStemTools()
 keyControl()
 const goal=goals[goalOf(score)]
 show('melodyInfo',!!goal)
 const note=typeof score.melodyInfo?.note==='string'?score.melodyInfo.note:''
 $('melodyInfo').textContent=goal?goal.title+'　'+(note||goal.tip):''
 $('foot').textContent=score.mode==='ensemble'?'中声部由和弦配写，低音和主旋律均为自动估计。':score.mode==='violin'?(score.shortBows?'已根据泛音检查短弓，仍可能混入人声和伴奏。长音被切碎时，可在设置里切换到原版旋律。':'这是按小提琴音域整理的主旋律，混音中的真实分部需听辨复核。'):'乐谱为自动识别的草稿。建议听原音核对八度、节奏和和弦。'
 if(goal)$('foot').textContent=buffer?(separation?'可在同一位置切换原曲和'+goal.source+'试听。':'')+'更改扒谱方式后请点「重新扒谱」。':'工程只保存谱面。要重新分轨，请导入原音频。'
 if(score.ensembleInfo){
  show('melodyInfo')
  $('melodyInfo').textContent='分轨总谱　'+(score.ensembleInfo.note||'')+' 在下方选择声部，再导出总谱或单份分谱。'
  $('foot').textContent='按各组分轨估计主线，钢琴和吉他尝试补充第二条旋律。可能存在串音、漏音或乐器误判，其他乐器仍可能合在一轨。'
 }
 if(score.skippedPad)$('foot').textContent+=' 已跳过末尾约 '+score.skippedPad+' 秒数字静音，保留原录音。'
 $('pages').textContent='正在排版…'
 initReview()
 document.querySelectorAll('[data-v]').forEach(n=>n.disabled=!buffer&&n.dataset.v!=='synth')
 setSource(buffer?'original':'synth');waveform();paint()
}
function current(){
 return {...score,chords:$('chords').checked?score.chords:[],tracks:+$('track').value<0?score.tracks:[score.tracks[+$('track').value]]}
}
// Use the same timeline as playback, including pickup offsets and edited rests.
function firstOnset(){
 if(!score)return Infinity
 const first=Math.min(...current().tracks.map(t=>t.notes[0]?.[0]??Infinity))
 return score.origin+first*15/score.bpm
}
function updateFirstTone(){
 const at=firstOnset()
 show('firstTone',at>=.5&&at<total)
 $('firstTone').title=Number.isFinite(at)?'从 '+time(at)+' 附近开始试听':''
}
$('firstTone').onclick=()=>{
 const at=firstOnset()
 if(work||switching||!Number.isFinite(at)||at>=total)return
 pause();seek(at-.15);play()
}
async function output(fmt){
 const rep=await ensembleOutput(current(),fmt,api)
 if(!rep.ok)throw Error('制谱失败，请检查音符数据。')
 return rep
}
function melodicKey(s){
 const a=s.tracks[0].notes
 if(!a.length || a.filter(n=>n[3]>.89).length/a.length<.72)return
 s.solo=true
 if(a.length<6)return
 let best=-Infinity,key='',isMinor=false
 const ks=[[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],
           [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17]]
 for(let i=0;i<2;i++)for(let root=0;root<12;root++){
  let sc=0
  const scale=i?[0,2,3,5,7,8,10,11]:[0,2,4,5,7,9,11]
  for(let [,dur,midi] of a){
   const pc=(midi-root+12)%12
   sc+=Math.sqrt(dur)*(ks[i][pc]-(scale.includes(pc)?0:5.4))
  }
  if(a[0][2]%12===root)sc+=3
  if(a.at(-1)[2]%12===root)sc+=8
  if(sc>best){best=sc;isMinor=!!i;key=(i?minKeys:majKeys)[root]}
 }
 s.key=key;s.minor=isMinor
}
const minKeys='C C# D Eb E F F# G G# A Bb B'.split(' '),majKeys='C Db D Eb E F F# G Ab A Bb B'.split(' ')
function keyControl(){
 const k=$('key')
 k.replaceChildren()
 for(const [keys,minor] of [[majKeys,false],[minKeys,true]]){
  for(const name of keys)k.add(new Option(name.replace('#','♯').replace('b','♭')+(minor?' 小调':' 大调'),name+(minor?'m':'')))
 }
 const name=score.key+(score.minor?'m':'')
 if(![...k.options].some(o=>o.value===name))k.add(new Option(score.key+(score.minor?' 小调':' 大调'),name))
 k.value=name
 $('meta').textContent=score.bpm+' BPM　'+score.meter+'/4　'+(score.length-score.pickup)/(score.meter*4)+' 小节'
}
$('key').onchange=()=>{
 pause()
 let k=$('key').value
 score.minor=k.endsWith('m')
 score.key=k.replace(/m$/,'')
 changed=true;view()
}
// Share the WASM module, but keep the two layout engines independent.
let ready, wasm, practiceXML
async function createToolkit(){
 if(!wasm)wasm=Promise.all([import('/vendor/verovio-module.mjs'),import('/vendor/verovio.mjs')])
  .then(async([m,t])=>[await m.default(),t.VerovioToolkit])
  .catch(e=>{wasm=null;throw e})
 const [module,Toolkit]=await wasm
 return new Toolkit(module)
}
function toolkit(){
 if(!ready)ready=createToolkit().then(obj=>{
  obj.setOptions({pageWidth:2080,pageHeight:2670,scale:45,header:'none',footer:'none',pageMarginTop:40,pageMarginLeft:32,pageMarginRight:32,pageMarginBottom:45,svgViewBox:true,adjustPageHeight:true,breaks:'auto',spacingStaff:10,spacingSystem:10})
  return obj
 })
 return ready
}
async function view(){
 updateFirstTone()
 const rev=++renderCount
 try{
  const [xml,obj]=await Promise.all([output('musicxml').then(r=>r.text()),toolkit()])
  if(rev!==renderCount)return
  practiceXML={rev,xml}
  vrv=obj
  const display=new DOMParser().parseFromString(xml,'application/xml')
  // The printed page header already includes tempo. Keep the MusicXML metronome for exports.
  display.querySelectorAll('direction').forEach(n=>n.remove())
  const visible=current().tracks
  display.querySelectorAll('part-name').forEach(n=>{
   n.textContent=visible.length===1?'':n.textContent.replace('（配写）','').replace('（副线估计）','副线').replace('打击节奏（估计）','打击节奏')
  })
  vrv.setOptions({pageHeight:Math.max(2670,visible.length*490)})
  if(!vrv.loadData(new XMLSerializer().serializeToString(display))||!vrv.getPageCount())throw Error('乐谱预览未生成。可导出 MusicXML 检查。')
  let box=$('pages'),nodes=document.createDocumentFragment(),count=vrv.getPageCount()
  const oldScroll=box.parentElement.scrollTop
  for(let i=1;i<=count;i++){
   let page=document.createElement('div');page.className='paper'
   if(i===1){
    let h=document.createElement('h3');h.textContent=score.title;page.append(h)
    let sub=document.createElement('div');sub.className='caption';sub.textContent=$('track').selectedOptions[0].text+'　·　'+$('key').selectedOptions[0].text+'　'+$('meta').textContent;page.append(sub)
   }
   let svg=vrv.renderToSVG(i)
   const parsed=new DOMParser().parseFromString(svg,'image/svg+xml').documentElement
   if(parsed.localName!=='svg')throw Error('谱面渲染遇到问题，请导出 MusicXML。')
   parsed.querySelectorAll('script,foreignObject').forEach(e=>e.remove())
   const outer=document.importNode(parsed,true)
   const v=outer.viewBox.baseVal
   if(v.width && visible.length>1)outer.setAttribute('viewBox',[-48,0,v.width+48,v.height].join(' '))
   page.append(outer)
   let p=document.createElement('div');p.className='pnum';p.textContent=i+' / '+count;page.append(p);nodes.append(page)
   if(i%6===0){await new Promise(r=>setTimeout(r));if(rev!==renderCount)return}
  }
  box.replaceChildren(nodes);box.parentElement.scrollTop=oldScroll
  for(const n of box.querySelectorAll('g.note')){
   const b=n.getBBox()
   const r=document.createElementNS('http://www.w3.org/2000/svg','rect')
   for(const [k,value] of Object.entries({x:b.x-45,y:b.y-28,width:b.width+90,height:b.height+56,fill:'transparent',stroke:'none','pointer-events':'all'}))r.setAttribute(k,value)
   r.setAttribute('class','note-area');n.prepend(r)
  }
  highlight();if(!buffer)waveform()
 }catch(e){
  if(rev===renderCount){$('pages').textContent='可以尝试导出 MusicXML 或 MIDI。';err('无法预览乐谱。'+e.message)}
 }
}
function visibleIndex(i){return +$('track').value<0?i:0}
function mark(p,j,cl){
 const ns=[...$('pages').querySelectorAll('g.note[id^="n'+visibleIndex(p)+'_'+j+'_"]')]
 ns.forEach(n=>n.classList.add(cl));return ns
}
function highlight(){
 $('pages').querySelectorAll('.chosen').forEach(n=>n.classList.remove('chosen'))
 show('edit',!!selection)
 reviewUI()
 if(!selection)return
 let [p,j]=selection, a=score.tracks[p].notes[j]
 const drum=score.tracks[p].stem==='drums'
 $('note').textContent=(drum?'打击起音':pretty(a[2]))+' · '+(a[1]/4)+' 拍'
 for(const id of ['lower','raise','down8','up8'])$(id).disabled=drum
 groupButtons(a,score.tracks[p].notes[j+1])
 mark(p,j,'chosen')
}
$('pages').addEventListener('click',e=>{
 let id=e.target.closest('g.note')?.id?.match(/^n(\d+)_(\d+)_/)
 if(!id)return
 pause()
 let p=+$('track').value<0?+id[1]:+$('track').value,j=+id[2]
 if(!score.tracks[p]?.notes[j])return
 selection=[p,j];highlight()
 const n=score.tracks[p].notes[j]
 seek(score.origin+n[0]*15/score.bpm);preview(n[2],score.tracks[p].stem==='drums')
})
// Durations are integer sixteenth-note ticks. Keep the original onset and span.
function canJoin(n,next){
 return n[0]+n[1]===next?.[0] && n[2]===next[2]
}
function groupButtons(n,next){
 $('split2').disabled=n[1]%2!==0
 $('split4').disabled=n[1]%4!==0
 $('joinNext').disabled=!canJoin(n,next)
}
function amend(op,num=0){
 if(!selection)return
 const [p,j]=selection, notes=score.tracks[p].notes,n=notes[j],next=notes[j+1]
 const max=(next?.[0]??score.length)-n[0]
 if(op==='pitch'&&(score.tracks[p].stem==='drums'||n[2]+num<21||n[2]+num>108))return
 if(op==='length'&&(n[1]+num<1||n[1]+num>max))return err('此处没有足够的空拍，或音符已经最短。')
 if(op==='split'&&(![2,4].includes(num)||n[1]%num))return err('等分后每个音的时值必须是十六分音符的整倍数。')
 if(op==='join'&&!canJoin(n,next))return err('只能向后合并紧邻且音高相同的两个音。')
 pause();err()
 edits.push([p,j,notes.map(n=>n.slice())]);if(edits.length>50)edits.shift()
 if(op==='delete'){notes.splice(j,1);selection=null}
 else if(op==='split'){
  const d=n[1]/num
  notes.splice(j,1,...Array.from({length:num},(_,i)=>[n[0]+i*d,d,n[2],n[3]]))
 }else if(op==='join'){
  n[1]+=next[1]
  notes.splice(j+1,1)
 }else{n[op==='pitch'?2:1]+=num;preview(n[2],score.tracks[p].stem==='drums')}
 changed=true;$('undo').disabled=false;highlight();view()
}
$('split2').onclick=()=>amend('split',2)
$('split4').onclick=()=>amend('split',4)
$('joinNext').onclick=()=>amend('join')

// Suggestions use onset and pitch so inserting a note cannot shift later flags.
let reviewStop=null
function initReview(){
 const ok=score.mode==='violin'&&score.tracks.length===1
 const r=score.review
 const valid=a=>Array.isArray(a)&&a.every(row=>Array.isArray(row)&&row.length===2&&row.every(Number.isInteger))
 if(!ok||!r||r.version!==2||(r.low!=null&&!valid(r.low))||!valid(r.flags)||!valid(r.checked))delete score.review
 if(ok&&!score.review)score.review={version:2,flags:[],checked:[]}
 show('review',ok)
 show('hint',!ok)
 const hasModel=!!score.review?.flags.length
 for(const opt of $('method').options)opt.disabled=['ai','shared'].includes(opt.value)&&!hasModel
 $('method').value=hasModel?'shared':'confidence'
 $('context').disabled=!buffer
 reviewUI()
 if(hasModel&&$('reviewNext').disabled){$('method').value='confidence';reviewUI()}
}
function reviewUI(){
 if(!score?.review)return
 const r=score.review,notes=score.tracks[0].notes
 if(!r.low){
  r.low=notes.slice().sort((a,b)=>a[3]-b[3]).slice(0,Math.max(1,Math.round(.2*notes.length))).map(([t,d,p])=>[t,p])
 }
 const model=new Set(r.flags.map(String)),low=new Set(r.low.map(String)),done=new Set(r.checked.map(String))
 const method=$('method').value
 const key=n=>n[0]+','+n[2]
 let targets=[]
 const index=new Set()
 let count=0
 for(const [i,n] of notes.entries()){
  const id=key(n)
  if(method==='ai'?model.has(id):method==='confidence'?low.has(id):method==='shared'?model.has(id)&&low.has(id):false){
   count++
   if(!done.has(id)){targets.push(i);index.add(i)}
  }
 }
 for(const el of $('pages').querySelectorAll('g.note[id^="n0_"]')){
  el.classList.toggle('reviewFlag',index.has(+el.id.split('_')[1]))
 }
 const j=selection?.[1]??-1
 const current=notes[j]
 const hide=method==='off'
 $('reviewText').textContent=hide?'点击谱面上的音符即可编辑':count?targets.length?'还有 '+targets.length+' 处待听':'本组已核完':'这组没有提示，可切换方式'
 for(const id of ['reviewBack','reviewNext']){
  $(id).disabled=!targets.length
  show(id,!hide)
 }
 show('checked',!!current&&!hide&&(index.has(j)||done.has(key(current))))
 if(current)$('checked').textContent=done.has(key(current))?'撤回已核':'标为已核'
 function move(direction){
  const i=direction===1?(targets.find(i=>i>j)??targets[0]):(targets.filter(i=>i<j).pop()??targets.at(-1))
  if(i==null)return
  pause();selection=[0,i];highlight()
  seek(score.origin+notes[i][0]*15/score.bpm)
  mark(0,i,'chosen')[0]?.scrollIntoView({block:'center',inline:'center',behavior:'instant'})
 }
 $('reviewBack').onclick=()=>move(-1)
 $('reviewNext').onclick=()=>move(1)
 $('checked').onclick=()=>{
  if(!current)return
  const id=key(current)
  if(done.has(id))r.checked=r.checked.filter(row=>String(row)!==id)
  else r.checked.push([current[0],current[2]])
  changed=true;reviewUI()
 }
}
$('method').onchange=()=>reviewUI()
$('context').onclick=()=>{
 if(!selection||!buffer||work||switching)return
 if(reviewStop!=null&&playing){pause();return}
 const [p,j]=selection,[t,d]=score.tracks[p].notes[j]
 pause();setSource('original')
 const start=score.origin+t*15/score.bpm
 seek(start-1.2)
 reviewStop=Math.min(total,start+Math.max(1.5,Math.min(d*15/score.bpm+1.0,5)))
 $('context').textContent='停止回听'
 play()
}


for(let [id,v] of Object.entries({lower:-1,raise:1,down8:-12,up8:12}))$(id).onclick=()=>amend('pitch',v)
$('minus').onclick=()=>amend('length',-1)
$('plus').onclick=()=>amend('length',1)
$('delete').onclick=()=>amend('delete')
$('done').onclick=()=>{selection=null;err();highlight()}
$('undo').onclick=()=>{
 if(!edits.length)return
 pause();err()
 let [p,j,old]=edits.pop();score.tracks[p].notes=old
 selection=+$('track').value===-1||+$('track').value===p?[p,j]:null
 $('undo').disabled=!edits.length;changed=true;highlight();view()
}
$('track').onchange=()=>{pause();selection=null;highlight();view()}
$('chords').onchange=view

function waveform(){
 peaks=new Array(650).fill(0)
 if(buffer){
  const pcm=(previewStem?.audio||buffer).getChannelData(0),ratio=pcm.length/peaks.length
  for(let i=0;i<peaks.length;i++){
   let v=0,n=0,step=Math.max(1,Math.floor(ratio/400))
   for(let j=Math.floor(i*ratio);j<Math.floor((i+1)*ratio);j+=step){v+=pcm[j]*pcm[j];n++}
   peaks[i]=Math.sqrt(v/n)
  }
 }else if(score){
  for(let tr of current().tracks)for(let [a,d,p] of tr.notes)
   for(let j=Math.round(a/score.length*peaks.length);j<(a+d)/score.length*peaks.length&&j<peaks.length;j++)peaks[j]=Math.max(peaks[j],p/100)
 }
 let ma=Math.max(...peaks,.0001);peaks=peaks.map(v=>v/ma)
 paint()
}
function paint(){
 const cv=$('wave'),w=cv.clientWidth,h=cv.clientHeight
 if(!w||!h)return
 const dpi=window.devicePixelRatio||1
 if(cv.width!==Math.floor(w*dpi)||cv.height!==Math.floor(h*dpi)){cv.width=w*dpi;cv.height=h*dpi}
 const c=cv.getContext('2d');c.setTransform(dpi,0,0,dpi,0,0);c.clearRect(0,0,w,h)
 const at=pos/total*w
 for(let x=0;x<w;x+=3){
  let high=Math.max(2,peaks[Math.floor(x/w*peaks.length)]*h*.94)
  c.fillStyle=x<at?'#324ec4':'#97a9e4';c.fillRect(x,h*.5-high*.5,2,high)
 }
 c.fillStyle='#df5f50';c.fillRect(Math.min(w-2,at),0,2,h)
 $('clock').textContent=time(pos)+' / '+time(Math.round(total));$('seek').value=pos
}
function tone(m,when,d,vol,pan,ctx,dest){
 const o=ctx.createOscillator(),g=ctx.createGain(),p=ctx.createStereoPanner()
 p.pan.value=pan
 o.type='triangle';o.frequency.value=440*2**((m-69)/12)
 g.gain.setValueAtTime(.0001,when)
 g.gain.linearRampToValueAtTime(vol,when+Math.min(d*.24,.025))
 g.gain.exponentialRampToValueAtTime(vol*.56,when+d*.8)
 g.gain.exponentialRampToValueAtTime(.0001,when+d+.05)
 o.connect(g).connect(p).connect(dest);o.start(when);o.stop(when+d+.06)
}
function preview(p,drum=false){const a=audioContext();tone(drum?81:p,a.currentTime,drum?.025:.36,drum?.09:.22,0,a,a.destination)}
function setSource(v){
 const resume=playing;pause();source=v
 document.querySelectorAll('[data-v]').forEach(n=>n.setAttribute('aria-pressed',n.dataset.v===v))
 if(resume)play()
}
document.querySelectorAll('[data-v]').forEach(n=>n.onclick=()=>setSource(n.dataset.v))
function clockNow(){return Math.min(total,base+Math.max(0,ctx.currentTime-started)*rate)}
function pause(){
 reviewStop=null;$('context').textContent='回听片段'
 if(!playing)return
 pos=clockNow();playing=false;clearInterval(timer);cancelAnimationFrame(af)
 if(node){try{node.stop()}catch(e){}node=null}
 if(group)group.disconnect()
 for(let n of active)n.classList.remove('sounding');active=[]
 $('play').innerHTML='<i>'+icon('play')+'</i>';$('play').setAttribute('aria-label','播放');paint()
}
function seek(t){let resume=playing;pause();pos=Math.max(0,Math.min(total,t));paint();if(resume)play()}
$('seek').oninput=e=>seek(+e.target.value)
$('speed').onchange=()=>{let resume=playing;pause();rate=+$('speed').value;if(resume)play()}
function play(){
 if($('workspace').hidden||(!score&&!buffer)||work||switching)return
 if(playing){pause();return}
 const a=audioContext()
 if(pos>=total-.015)pos=0
 base=pos;started=a.currentTime+.035;playing=true
 group=a.createGain();group.connect(a.destination)
 if(buffer&&source!=='synth'){
  node=a.createBufferSource();node.buffer=previewStem?.audio||buffer;node.playbackRate.value=rate
  let g=a.createGain();g.gain.value=source==='both'?.54:.88;node.connect(g).connect(group);node.start(started,base)
 }
 const unit=score?15/score.bpm:0
 let timeline=[]
 if(score)current().tracks.forEach((t,i)=>{
  t.notes.forEach(([u,d,m],j)=>{
   const start=score.origin+u*unit,end=start+d*unit
   if(end>base)timeline.push({start,end,m,i,j,drum:t.stem==='drums'})
  })
 })
 timeline.sort((a,b)=>a.start-b.start)
 let idx=0,firstNote=0,lastHi=''
 const schedule=()=>{
  const now=clockNow()
  if(source!=='original')while(idx<timeline.length&&timeline[idx].start<now+.5*rate){
   const z=timeline[idx++],from=Math.max(base,z.start)
   const when=Math.max(a.currentTime,started+(from-base)/rate)
   if(z.drum)tone(81,when,.025,.09,0,a,group)
   else tone(z.m,when,(z.end-from)/rate,z.i?.105:.235,Math.min(.75,z.i*.12),a,group)
  }
 }
 schedule();timer=setInterval(schedule,120)
 function tick(){
  if(!playing)return
  pos=clockNow();paint()
  if(pos>=total||(reviewStop!=null&&pos>=reviewStop)){pause();return}
  while(firstNote<timeline.length&&timeline[firstNote].end<=pos)firstNote++
  const hits=[]
  for(let k=firstNote;k<timeline.length&&timeline[k].start<=pos;k++)if(timeline[k].end>pos)hits.push(timeline[k])
  const code=hits.map(z=>z.i+'_'+z.j).join(',')
  if(code!==lastHi){
   for(let n of active)n.classList.remove('sounding')
   active=hits.flatMap(z=>mark(z.i,z.j,'sounding'));lastHi=code
   if(active.length){
    const scroll=$('pages').parentElement,bb=scroll.getBoundingClientRect(),note=active[0].getBoundingClientRect()
    if(note.top<bb.top+5||note.bottom>bb.bottom-8)scroll.scrollTop+=note.top-bb.top-bb.height*.30
    if(note.left<bb.left||note.right>bb.right)scroll.scrollLeft+=note.left-bb.left-50
   }
  }
  af=requestAnimationFrame(tick)
 }
 $('play').innerHTML='<i>'+icon('pause')+'</i>';$('play').setAttribute('aria-label','暂停');tick()
}
$('play').onclick=play
window.addEventListener('resize',paint)
document.addEventListener('keydown',e=>{
 if($('workspace').hidden||(!score&&!buffer)||work||switching||$('guide').open||e.target.closest('input,select,textarea'))return
 if(e.code==='Space'&&(!e.target.closest('button')||e.target=== $('play'))){e.preventDefault();play()}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();$('undo').click()}
 if(e.key==='Escape'){show('menu',false);selection=null;highlight()}
})
function download(blob,ext,label=$('track').selectedOptions[0].text){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob);a.download=((ext==='wav'?title:score.title)+'_'+label).replace(/[\\/:*?"<>|]/g,'_')+'.'+ext
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
$('save').onclick=()=>{
 download(new Blob([JSON.stringify({app:'tingpu-1',score})],{type:'application/json'}),'tingpu')
 changed=false
}
$('export').onclick=e=>{
 const open=$('menu').hidden;show('menu',open);$('export').setAttribute('aria-expanded',open);e.stopPropagation()
}
document.addEventListener('click',()=>{show('menu',false);$('export').setAttribute('aria-expanded',false)})
$('pdf').onclick=()=>{
 pause();selection=null;highlight()
 if(!$('pages').querySelector('svg'))return err('请等谱面加载完成后再打印。')
 setTimeout(()=>window.print(),50)
}
for(let [id,fmt,ext] of [['mid','midi','mid'],['xml','musicxml','musicxml']])$(id).onclick=async()=>{
 try{download(await (await output(fmt)).blob(),ext)}catch(e){err(e.message)}
}
window.addEventListener('beforeunload',e=>{if(changed){e.preventDefault();e.returnValue=''}})



// A separate view shares only explicit snapshots and the existing local inference API.
let studyPanel, practice, studySwitch=false,pendingTab=null
function fromEditor(){
 if(!score)return null
 return {project:structuredClone(score),track:Math.max(0,+$('track').value),audio:originalFile,
  violin:previewStem?.key==='violin'?new File([previewStem.blob],title+' · 专提.wav',{type:'audio/wav'}):null}
}
async function studyAnalyze(file,kind,bpm,meter,notify){
 const isolated=kind==='violin'
 let audio
 try{audio=mono(await decode(file,isolated?44100:22050))}catch{throw Error('无法解码，请换成 WAV、MP3 或 FLAC。')}
 const duration=audio.length/(isolated?44100:22050)
 if(!isolated)audio=withoutZeroPad(audio,22050)
 if(duration>600||duration<.65)throw Error('自动扒谱支持 0.65 秒到 10 分钟的音频。')
 const config={title:file.name.slice(0,76),mode:'violin',step:1,shortBows:true,bpm,meter,inputStem:kind}
 let violin=null
 if(isolated){
  const job=await processAudio('separate',audio,{target:'violin',study:true},1,75,notify)
  const res=await api('stem',JSON.stringify({id:job.id,stem:'violin'}))
  if(!res.ok)throw Error('提取结果已失效，请重试。')
  violin=new File([await res.blob()],'听谱小提琴专提.wav',{type:'audio/wav'})
  config.separationId=job.id
  audio=mono(await decode(violin,22050))
 }
 const result=await processAudio('analyze',audio,config,isolated?75:2,99,notify)
 return {project:result.score,track:0,violin}
}
async function openStudyDraft(draft,file,t,valid){
 if(studySwitch||work||switching)return
 const [ok,buf]=await Promise.all([api('musicxml',JSON.stringify(draft)),decode(file,22050)])
 if(!ok.ok)throw Error('草谱无法导入工作台。')
 if(!valid()||studySwitch||work||switching||!warn('工作台有未保存的修改。打开草谱副本会替换这些修改，是否继续？'))return
 await switchPanel('workspace')
 if(!$('study').hidden)return
 pause();resetStems();err();changed=false
 buffer=buf;originalFile=file;title=draft.title;score=draft
 $('meter').value=String(draft.meter);$('bpm').value=''
 projectSettings(draft);$('step').value='1';editStart()
 const notes=score.tracks[0].notes
 const q=15/score.bpm
 const after=notes.findIndex(([a,d])=>score.origin+(a+d)*q>t+.015)
 if(notes.length)selection=[0,after<0?notes.length-1:after]
 seek(t)
 await view()
 if(score===draft&&selection){
  const el=mark(...selection,'chosen')[0]
  if(el){
   const box=$('pages').parentElement,bb=box.getBoundingClientRect(),n=el.getBoundingClientRect()
   box.scrollTop+=n.top-bb.top-bb.height*.28
   box.scrollLeft+=n.left-bb.left-box.clientWidth*.38
  }
 }
}
async function switchPanel(panel,snapshot=false){
 const learning=panel==='study',practicing=panel==='practice'
 if(studySwitch||work||switching){if(work||switching)err('请等待当前识别结束再切换。');return}
 studySwitch=true
 try{
  if(learning||practicing){
   pause();err();show('menu',false)
  }
  if(learning){
   if(!studyPanel){
    const mod=await import('/study.js')
    studyPanel=mod.createStudy($('study'),{api,fromEditor,studyAnalyze,openStudyDraft})
   }
  }else if(!$('study').hidden)await studyPanel.leave()
  if(!practicing)practice?.leave()
  if(practicing&&!practice)practice=createPractice($('practice'),{createToolkit,icon,scan:opts=>createScan({...opts,api})})
  const editing=!learning&&!practicing
  $('workHome').setAttribute('aria-pressed',editing)
  $('learn').setAttribute('aria-pressed',learning)
  $('practiceTab').setAttribute('aria-pressed',practicing)
  document.body.classList.toggle('studying',learning)
  document.body.classList.toggle('practicing',practicing)
  show('workspace',editing);show('study',learning);show('practice',practicing)
  document.querySelector('main>footer').hidden=!editing
  if(learning)await studyPanel.enter(snapshot)
  else if(practicing)practice.enter(score?{
   title:score.title,rev:renderCount,
   read:async()=>practiceXML?.rev===renderCount?practiceXML.xml:(await output('musicxml')).text()
  }:null)
  else if(score||buffer)waveform()
  window.scrollTo(0,0)
 }catch(e){err('切换工作区失败。'+e.message)}
 finally{
  studySwitch=false
  // Loading the library can outlast a tap on the next tab.
  const next=pendingTab
  pendingTab=null
  if(next&&$(next).hidden)await switchPanel(next)
 }
}
for(const [button,panel] of [['learn','study'],['practiceTab','practice'],['workHome','workspace']]){
 $(button).onclick=()=>{
  if(studySwitch)pendingTab=panel
  else if($(panel).hidden)switchPanel(panel)
 }
}
$('studyCurrent').onclick=()=>switchPanel('study',true)
if(['#study','#practice'].includes(location.hash))switchPanel(location.hash.slice(1))

