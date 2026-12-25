// Practice uses written order and a single user-adjustable tempo. Event times
// are measured in clicks, not seconds, so changing tempo preserves position.
const eps=1e-6
export function noteName(midi){
  return ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][midi%12]+(Math.floor(midi/12)-1)
}

export function practiceLine(timeline,part,first,last){
  const {tracks,bars}=timeline,from=bars[first],to=bars[last+1]
  const events=[]
  let cursor=from,poly=false
  for(const [at,duration,midi,id] of tracks[part].notes){
    if(at>=to-eps)break
    if(at+duration<=from+eps)continue
    const start=Math.max(at,from),end=Math.min(to,at+duration)
    if(start<cursor-eps){
      poly=true
      const previous=events.at(-1)
      // The parser sorts simultaneous notes from highest to lowest.
      if(!previous||previous.start>=start-eps)continue
      previous.end=start
    }
    if(start>cursor+eps)events.push({start:cursor,end:start,midi:null})
    events.push({start,end,midi,id})
    cursor=end
  }
  if(cursor<to-eps)events.push({start:cursor,end:to,midi:null})
  let bar=first
  for(const event of events){
    while(bar<last&&event.start>=bars[bar+1]-eps)bar++
    event.bar=bar
  }
  return {events,poly}
}

export function scoreFollower({root,metro,tempo,turn,verdict,lock}){
  const get=id=>root.querySelector('#'+id)
  const fields=get('scoreSettings'),mode=get('followMode'),part=get('followPart')
  const first=get('firstBar'),last=get('lastBar'),feedback=get('feedback')
  const follow=get('follow'),restart=get('restart'),paper=get('prPaper')
  const hud=document.createElement('div')
  hud.id='followHud'
  hud.hidden=true
  hud.innerHTML='<strong></strong><small></small><button class="outline">暂停</button><button class="outline">结束</button>'
  get('prViewport').before(hud)
  const [toggle,end]=hud.querySelectorAll('button')
  const prompt=hud.querySelector('strong'),info=hud.querySelector('small')
  let book=null,line=null,playing=false,frame=0,index=0,resume=0,anchor=0,bar=0
  let samples=[],results=[],lit,shown,event=null
  const selected=()=>mode.value==='score'&&!!book?.timeline

  function clearMark(){
    lit?.classList.remove('tp-current')
    lit=null;shown=null
  }
  function highlight(id){
    if(id===shown&&lit?.isConnected)return
    clearMark()
    const query=()=>paper.querySelector('[data-follow="'+id+'"]')
    let node=query()
    if(!node){
      const page=book.pageOf(id)
      if(page&&turn)turn(page)
      node=query()
    }
    if(!node)return
    lit=node;shown=id
    node.classList.add('tp-current')
    const viewport=get('prViewport'),a=viewport.getBoundingClientRect(),b=node.getBoundingClientRect()
    if(b.bottom>a.bottom-15||b.top<a.top+12)viewport.scrollTop+=b.top-a.top-a.height*.33
    if(b.left<a.left||b.right>a.right)viewport.scrollLeft+=b.left-a.left-a.width*.25
  }
  function enableSettings(enabled){
    lock(!enabled)
    for(const item of [mode,part,first,last])item.disabled=!enabled
    restart.disabled=enabled
  }
  function finish(message=''){
    if(!line)return
    playing=false
    line=null;event=null
    cancelAnimationFrame(frame)
    clearMark()
    metro.stop()
    enableSettings(true)
    follow.textContent='开始跟练';hud.hidden=true
    feedback.textContent=message
    if(message)get('prStatus').textContent=message
  }
  function pause(){
    if(!playing)return
    playing=false
    cancelAnimationFrame(frame)
    metro.stop()
    resume=bar
    follow.textContent=toggle.textContent='继续'
    prompt.textContent='已暂停'
    feedback.textContent=info.textContent='从第 '+(bar+1)+' 小节继续'
  }
  toggle.onclick=()=>follow.click()
  end.onclick=()=>finish('本次跟练已结束。')
  function describe(){
    const on=selected()
    fields.hidden=!on
    get('openStrings').hidden=on
    if(!on)return
    const timeline=book.timeline
    const max=timeline.bars.length-1
    const clamp=v=>Math.min(max,Math.max(1,Math.round(+v)||1))
    first.value=clamp(first.value)
    last.value=Math.max(+first.value,clamp(last.value))
    const {events,poly}=practiceLine(timeline,+part.value,+first.value-1,+last.value-1)
    const out=events.some(e=>e.midi!==null&&(e.midi<55||e.midi>95))
    get('scoreNote').textContent='共 '+max+' 小节，按谱面顺序打拍，不展开反复。'+
      (poly?'重叠音按每次起音的最高音练习。':'')+
      (out?'含空弦以下或高把位音，建议换声部或选段。':'')+
      timeline.warnings.filter(x=>x.startsWith('变')).join('')
  }
  mode.onchange=part.onchange=first.onchange=last.onchange=describe
  function setBook(next,kind){
    finish()
    book=next
    const timeline=book.timeline
    mode.options[0].disabled=!timeline
    mode.value=timeline&&kind!=='内置练习'?'score':'open'
    get('scoreWarning').hidden=!!timeline
    get('scoreWarning').textContent=timeline?'':'此谱仅能查看。'+(book.reason||'无法读取跟练音符。')
    if(timeline){
      part.replaceChildren(...timeline.tracks.map((t,i)=>new Option((i+1)+' · '+t.name,i)))
      const violin=timeline.tracks.findIndex(t=>/violin|violino|\bvln|小提琴/i.test(t.name))
      part.selectedIndex=Math.max(0,violin)
      first.value=1;last.value=first.max=last.max=timeline.bars.length-1
    }
    describe()
  }
  function summary(){
    const total=results.filter(r=>!r.rest).length
    const count=label=>results.filter(r=>r.grade===label).length
    const review=[...new Set(results.filter(r=>!['命中','休止正确'].includes(r.grade)).map(r=>r.bar+1))]
    return '命中 '+count('命中')+' / '+total+' 音，漏音 '+count('漏音')+
      '，休止正确 '+count('休止正确')+' / '+(results.length-total)+
      (count('未检测')?'，未检测 '+count('未检测')+' 处，可减速重练':'')+
      (review.length?'。复习小节 '+review.slice(0,6).join('、')+(review.length>6?'…':''):'。')
  }
  function step(){
    if(!playing)return
    const at=metro.position-anchor+book.timeline.bars[resume]
    if(at<book.timeline.bars[resume]-eps){
      prompt.textContent='预备 '+Math.min(Math.ceil(anchor),Math.ceil(anchor-metro.position))
      info.textContent='第 '+(resume+1)+' 小节起'
    }else{
      while(index<line.events.length&&at>=line.events[index].end-eps){
        const prev=line.events[index++],rest=prev.midi===null
        const grade=verdict(rest?'-':'note',samples)
        results.push({bar:prev.bar,rest,grade})
        samples=[]
        feedback.textContent='第 '+(prev.bar+1)+' 小节 · '+grade
        info.textContent='上一音 '+grade
      }
      if(index>=line.events.length){finish(summary());return}
      event=line.events[index]
      while(bar<+last.value-1&&at>=book.timeline.bars[bar+1]-eps)bar++
      prompt.textContent='第 '+(bar+1)+' 小节 · '+(event.midi===null?'休止':noteName(event.midi))
      highlight(event.id||'vpb-'+bar)
    }
    frame=requestAnimationFrame(step)
  }
  async function start(){
    if(playing){pause();return}
    describe()
    if(!line){resume=+first.value-1;results=[];metro.stop()}
    const timeline=book.timeline
    const next=practiceLine(timeline,+part.value,resume,+last.value-1)
    if(!next.events.length)return finish('没有可以跟练的小节。')
    if(!line&&!next.events.some(e=>e.midi!==null)){feedback.textContent='这段只有休止，请换一段。';return}
    line=next
    index=0;bar=resume;event=null;samples=[]
    results=results.filter(r=>r.bar<resume)
    const meter=Math.min(16,Math.max(1,timeline.meter))
    // A short opening measure finishes at the first downbeat. Leave at least
    // two clicks for the player to prepare, including fractional pickups.
    const pickup=timeline.bars[1]-timeline.bars[0]
    anchor=!resume&&pickup<meter-eps?meter-pickup:meter
    if(anchor<2)anchor+=meter
    enableSettings(false)
    follow.textContent='暂停跟练';toggle.textContent='暂停'
    hud.hidden=false
    prompt.textContent='准备中';info.textContent=''
    get('prStatus').textContent='按谱首拍号和所选速度练习 · 建议佩戴耳机'
    try{
      tempo(+get('prBpm').value,meter)
      playing=true
      const started=metro.start(+get('prBpm').value,meter)
      highlight('vpb-'+bar)
      hud.parentElement.scrollIntoView({block:'start'})
      await started
      if(playing)step()
    }catch(e){finish(e.message)}
  }
  function sample(hz,ref){
    if(!playing||!event)return null
    const at=metro.position-anchor+book.timeline.bars[resume]
    const midi=event.midi
    const cents=hz&&midi!==null?Math.round((69+12*Math.log2(hz/ref)-midi)*100):null
    const guard=Math.min(.105,(event.end-event.start)*metro.period*.35)
    if(at<event.end&&(at-event.start)*metro.period>=guard)samples.push(hz===0?'silent':cents)
    if(midi===null)return null
    if(cents!==null)info.textContent=(cents>0?'+':'')+cents+' 音分'
    return {name:noteName(midi),cents}
  }
  return {setBook,selected,start,pause,finish,sample}
}
