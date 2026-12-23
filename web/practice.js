import {setupViolin} from './violin.js'
import {Metronome} from './metronome.js'
import {loadPracticeScore} from './practice-score.js'

// One octave in first position, first in quarters, then in separate eighths.
function warmup(){
  const scale=['D4','E4','F4','G4','A4','B4','C5','D5']
  const patterns=['0123','4567','7654','3210','0242','1353','2464','3575',
    '7656','6545','5434','4323','3212','2101','4202','0000',
    '01234567','76543210','02132435','46576420','01231234','23453456','45677654','32102420',
    '00112233','44556677','77665544','33221100','02420242','13531353','24645321','02421000']
  const bars=patterns.map((digits,i)=>{
    const fast=digits.length===8
    const notes=Array.from(digits,(n,j)=>{
      const [step,octave]=scale[+n]
      return '<note><pitch><step>'+step+'</step>'+('FC'.includes(step)?'<alter>1</alter>':'')+
        '<octave>'+octave+'</octave></pitch>'+(fast?'<duration>1</duration><type>eighth</type><beam number="1">'+(j%2?'end':'begin')+'</beam>':'<duration>2</duration><type>quarter</type>')+'</note>'
    }).join('')
    return '<measure number="'+(i+1)+'">'+(i===0?'<attributes><divisions>2</divisions><key><fifths>2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="80"/></direction>':'')+notes+
      (i===patterns.length-1?'<barline location="right"><bar-style>light-heavy</bar-style></barline>':'')+'</measure>'
  })
  return '<score-partwise version="4.0"><work><work-title>D 大调 · 音阶与分弓</work-title></work><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">'+bars.join('')+'</part></score-partwise>'
}

function microphone(button, level, message, violin){
  let stream, ctx, frame, active=false, request=0
  function stop(text='本地检测音高，不保存、不上传。'){
    request++
    active=false;violin.status(false)
    cancelAnimationFrame(frame)
    stream?.getTracks().forEach(t=>t.stop())
    stream=null
    ctx?.close().catch(()=>{})
    ctx=null
    level.value=0
    button.textContent='测试麦克风'
    button.setAttribute('aria-pressed','false')
    message.textContent=text
  }
  button.onclick=async()=>{
    if(active)return stop()
    if(!navigator.mediaDevices?.getUserMedia)return stop('请用支持麦克风的浏览器，在本机或 HTTPS 下打开。')
    const id=++request
    active=true
    button.textContent='取消测试'
    button.setAttribute('aria-pressed','true')
    message.textContent='请允许使用麦克风。'
    try{
      ctx=new (window.AudioContext||window.webkitAudioContext)()
      const resumed=ctx.resume().catch(()=>false)
      const input=await navigator.mediaDevices.getUserMedia({audio:{autoGainControl:false,echoCancellation:false,noiseSuppression:false}})
      if(id!==request){input.getTracks().forEach(t=>t.stop());return}
      stream=input
      const result=await resumed
      if(id!==request)return
      if(result===false)throw Error()
      const analyser=ctx.createAnalyser()
      analyser.fftSize=4096
      ctx.createMediaStreamSource(input).connect(analyser)
      violin.status(true)
      const data=new Float32Array(analyser.fftSize)
      const update=()=>{
        if(id!==request)return
        analyser.getFloatTimeDomainData(data)
        violin.sample(data,ctx.sampleRate)
        let power=0
        for(const n of data)power+=n*n
        level.value=Math.min(1,Math.sqrt(power/data.length)*5)
        frame=requestAnimationFrame(update)
      }
      input.getAudioTracks()[0].onended=()=>{if(id===request)stop('麦克风已断开。')}
      button.textContent='停止测试'
      message.textContent='试拉一根空弦，观察音量变化。'
      update()
    }catch(e){
      if(id===request)stop(e.name==='NotAllowedError'?'未授权麦克风，仍可读谱、打拍。':'麦克风不可用，请检查输入设备。')
    }
  }
  return stop
}

export function createPractice(root,{createToolkit,icon}){
  const $=id=>root.querySelector('#'+id)
  root.innerHTML=`
    <div class="pr-head">
      <div><p id="prSource">本地练习</p><h1 id="prTitle">练习室</h1></div>
      <div class="pr-actions">
        <button id="prSample" class="quiet">音阶练习</button>
        <button id="prEditor" class="outline" hidden>用工作台乐谱</button>
        <button id="prOpen" class="primary"><i>${icon('folder')}</i>打开乐谱</button>
        <input type="file" id="prFile" accept=".musicxml,.xml,.mxl" hidden>
      </div>
    </div>
    <p id="prError" role="alert" hidden></p>
    <div class="pr-layout">
      <section class="pr-reader" aria-label="读谱">
        <div class="pr-tools">
          <div><button id="prPrev" aria-label="上一页">‹</button><span id="prPage" aria-live="polite">– / –</span><button id="prNext" aria-label="下一页">›</button></div>
          <div><button id="prSmaller" aria-label="缩小">−</button><button id="prFit" title="恢复适宽" aria-label="恢复适宽">100%</button><button id="prLarger" aria-label="放大">+</button></div>
        </div>
        <div id="prViewport" tabindex="0" aria-label="乐谱，可滚动查看"><div id="prPaper"></div></div>
        <p class="pr-caption" id="prStatus" role="status">支持 MusicXML、XML 和 MXL</p>
      </section>
      <aside aria-label="练习工具">
        <section class="pr-clock">
          <div class="pr-top"><h2><i>${icon('metronome')}</i>节拍器</h2>
          <label>每小节<select id="prMeter" aria-label="每小节拍数">${Array.from({length:16},(_,i)=>'<option value="'+(i+1)+'">'+(i+1)+' 拍</option>').join('')}</select></label></div>
          <div id="prBeats" aria-hidden="true"></div>
          <div class="pr-speed"><button id="prSlower" aria-label="减慢一拍">−</button>
            <label><input id="prBpm" aria-label="每分钟拍数" type="number" inputmode="numeric" min="20" max="300" value="80"> BPM</label>
            <button id="prFaster" aria-label="加快一拍">+</button></div>
          <input id="prRange" aria-label="调整速度" type="range" min="20" max="300" value="80">
          <button id="prPlay" class="primary" aria-pressed="false"></button>
          <p id="prAudioError" role="alert" hidden></p>
        </section>
        <section class="pr-mic"><div><i>${icon('mic')}</i><meter id="prLevel" min="0" max="1" value="0" aria-label="麦克风音量"></meter>
          <button id="prMic" class="outline" aria-pressed="false">测试麦克风</button></div>
          <p id="prMicStatus" role="status">本地检测音高，不保存、不上传。</p>
        </section>
        <section id="vn"></section>
      </aside>
    </div>`
  let violin
  let bpm=80,beats=4,page=1,zoom=100,book=null,editor=null,source='',revision=-1,loadId=0
  const metro=new Metronome({
    onBeat:index=>{violin.beat();Array.from($('prBeats').children).forEach((b,i)=>b.classList.toggle('active',i===index))},
    onStop:()=>{violin.interrupted();playState(false);drawBeats()}
  })
  function drawBeats(){
    $('prBeats').replaceChildren(...Array.from({length:beats},()=>document.createElement('span')))
  }
  function playState(playing){
    $('prPlay').setAttribute('aria-pressed',String(playing))
    $('prPlay').innerHTML='<i>'+icon(playing?'pause':'play')+'</i>'+(playing?'暂停':'开始打拍')
  }
  function tempo(value,meter=beats){
    bpm=Math.min(300,Math.max(20,Math.round(Number(value)||bpm)))
    if(meter!==beats){beats=meter;drawBeats()}
    $('prRange').value=$('prBpm').value=bpm
    $('prMeter').value=beats
    $('prSlower').disabled=bpm===20
    $('prFaster').disabled=bpm===300
    metro.configure(bpm,beats)
  }
  $('prPlay').onclick=async()=>{
    if(metro.running)return metro.stop()
    $('prAudioError').hidden=true
    playState(true)
    try{await metro.start(bpm,beats)}
    catch(e){playState(false);$('prAudioError').textContent=e.message;$('prAudioError').hidden=false}
  }
  $('prMeter').onchange=e=>tempo(bpm,+e.target.value)
  $('prRange').oninput=$('prBpm').onchange=e=>tempo(e.target.value)
  $('prSlower').onclick=()=>tempo(bpm-1)
  $('prFaster').onclick=()=>tempo(bpm+1)
  violin=setupViolin(root,metro,tempo)
  const stopMic=microphone($('prMic'),$('prLevel'),$('prMicStatus'),violin)
  tempo(bpm);drawBeats();playState(false)

  function report(message=''){
    $('prError').hidden=!message
    $('prError').textContent=message
  }
  function magnify(value){
    zoom=Math.max(60,Math.min(300,value))
    $('prPaper').style.width=zoom+'%'
    $('prFit').textContent=zoom+'%'
    $('prSmaller').disabled=zoom===60
    $('prLarger').disabled=zoom===300
  }
  function turn(n,svg){
    if(!book||n<1||n>book.count)return
    try{
      $('prPaper').replaceChildren(svg||book.render(n))
      $('prViewport').scrollTo(0,0)
      page=n
      $('prPage').textContent=page+' / '+book.count
      $('prPrev').disabled=page===1
      $('prNext').disabled=page===book.count
    }catch(e){report('翻页失败。'+e.message)}
  }
  async function load(input,kind,rev=-1){
    const id=++loadId
    report()
    $('prStatus').textContent='正在排版…'
    let next
    try{
      next=await loadPracticeScore(await input,createToolkit)
      if(id!==loadId){next.dispose();return}
      const svg=next.render(1)
      book?.dispose()
      book=next
      source=kind
      revision=rev
      $('prTitle').textContent=(kind==='工作台'&&editor?.title)||book.title||'未命名乐谱'
      $('prSource').textContent=kind+'　/　只读练习'
      $('prSample').hidden=kind==='内置练习'
      $('prEditor').hidden=!editor||kind==='工作台'
      turn(1,svg);magnify(100)
      const valid=book.bpm>=20&&book.bpm<=300
      tempo(valid?book.bpm:bpm,book.beats>=1&&book.beats<=16?book.beats:beats)
      $('prStatus').textContent=(valid?'已采用谱首速度':'沿用节拍器速度')+'　·　可打开 MusicXML、XML 或 MXL'
    }catch(e){
      if(next&&next!==book)next.dispose()
      if(id!==loadId)return
      report('无法打开乐谱。'+e.message)
      $('prStatus').textContent=book?'已保留上一次的乐谱。':'请选择 MusicXML、XML 或 MXL 文件。'
    }
  }
  $('prOpen').onclick=()=>$('prFile').click()
  $('prFile').onchange=e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(file)load(file,'本地乐谱')
  }
  $('prSample').onclick=()=>load(warmup(),'内置练习')
  $('prEditor').onclick=()=>{if(editor)load(editor.read(),'工作台',editor.rev)}
  $('prPrev').onclick=()=>turn(page-1)
  $('prNext').onclick=()=>turn(page+1)
  $('prLarger').onclick=()=>magnify(zoom+20)
  $('prSmaller').onclick=()=>magnify(zoom-20)
  $('prFit').onclick=()=>magnify(100)
  document.addEventListener('keydown',e=>{
    if(root.hidden||!root.isConnected||e.altKey||e.metaKey||e.ctrlKey||e.target.closest('input,select,textarea,dialog')||document.querySelector('dialog[open]'))return
    const target={ArrowLeft:'prPrev',ArrowRight:'prNext','+':'prLarger','=':'prLarger','-':'prSmaller'}[e.key]
    if(target){e.preventDefault();$(target).click()}
    if(e.code==='Space'&&!e.repeat&&!e.target.closest('button')){e.preventDefault();$('prPlay').click()}
  })
  function silence(){metro.stop();stopMic()}
  window.addEventListener('pagehide',silence)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)silence()})
  return {
    enter(snapshot){
      editor=snapshot
      $('prEditor').hidden=!editor||(source==='工作台'&&revision===editor.rev)
      if(editor&&(!book||source==='内置练习'||(source==='工作台'&&revision!==editor.rev)))$('prEditor').onclick()
      else if(!book)load(warmup(),'内置练习')
    },
    leave(){
      loadId++;silence()
      if($('prStatus').textContent==='正在排版…')$('prStatus').textContent='已取消载入。'
    }
  }
}
