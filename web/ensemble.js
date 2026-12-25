// The six-source model and the violin model share the same recording and job.
// Never synthesize an absent instrument from the key or chord suggestions.
const RATE=22050
const parts={
  violin:['小提琴',41],vocals:['人声',54],piano:['钢琴',1],guitar:['吉他',25],
  other:['其他乐器',49],bass:['贝斯',34],drums:['打击节奏',116]
}

function rms(pcm,start=0,end=pcm.length){
  start=Math.max(0,Math.floor(start));end=Math.min(pcm.length,Math.ceil(end))
  let power=0
  for(let i=start;i<end;i++)power+=pcm[i]*pcm[i]
  return Math.sqrt(power/Math.max(1,end-start))
}

// Peak picking on drum-stem energy changes. This is one unpitched rhythm,
// not a claim to identify kick, snare or hi-hat from the mixed percussion.
export function drumHits(pcm){
  const hop=220,envelope=[]
  for(let i=0;i<pcm.length;i+=hop)envelope.push(rms(pcm,i,i+hop))
  const floor=Math.max(.0005,rms(pcm)*.35)
  const hits=[]
  let baseline=0
  for(let i=0;i<envelope.length;i++){
    const rise=envelope[i]-baseline
    if(rise>floor&&envelope[i]>baseline*1.8){
      const prev=hits.at(-1)
      if(!prev||i-prev[0]>=6)hits.push([i,rise])
      else prev[1]=Math.max(rise,prev[1])
    }
    baseline=.68*baseline+.32*envelope[i]
  }
  return hits.map(([i,strength])=>[i*hop/RATE,Math.min(.95,strength/(floor*5))])
}

// A conservative second line for keyboard and guitar. Probe sustained
// simultaneous frequencies rather than inferring thirds from a chord label.
const bins=Array.from({length:54},(_,i)=>{
  const w=2*Math.PI*440*2**((i+36-69)/12)*4/RATE
  return [i+36,2*Math.cos(w)]
})
function secondaryPitch(pcm,center,span,primary){
  const half=Math.floor(Math.min(.095*RATE,span*.32)/4)
  const samples=new Float32Array(half*2)
  let energy=0
  for(let j=0;j<samples.length;j++){
    const i=Math.round(center)+(j-half)*4
    if(i<0||i+3>=pcm.length)continue
    const y=(pcm[i]+pcm[i+1]+pcm[i+2]+pcm[i+3])*.25
    energy+=y*y
    samples[j]=y*(.5-.5*Math.cos(Math.PI*j/half))
  }
  let best=0,pitch=0,main=0
  for(const [p,k] of bins){
    let a=0,b=0
    for(let i=0;i<samples.length;i++){
      const v=samples[i]+k*a-b
      b=a;a=v
    }
    const power=a*a+b*b-k*a*b
    if(Math.abs(p-primary)<=1)main=Math.max(main,power)
    const gap=Math.abs(p-primary)
    // Reject unisons, overtones and subharmonics of the primary.
    if(gap<=2||[12,19,24,28,31,34,36,38,40,43,48].includes(gap))continue
    if(power>best){best=power;pitch=p}
  }
  const scale=energy*samples.length
  if(main<scale*.009||best<Math.max(scale*.012,main*.14))return 0
  return pitch
}
export function secondaryLine(pcm,score){
  const notes=[],unit=15/score.bpm
  for(const [start,d,p] of score.tracks[0].notes){
    const span=d*unit*RATE,at=(score.origin+start*unit)*RATE
    if(span<.18*RATE)continue
    const q=secondaryPitch(pcm,at+.36*span,span,p)
    if(q&&q===secondaryPitch(pcm,at+.66*span,span,p))notes.push([start,d,q,.45])
  }
  return notes
}

function quantizeHits(hits,grid,step){
  const byTime=new Map()
  for(const [t,q] of hits){
    const at=Math.max(0,Math.round((t-grid.origin)*grid.bpm/(15*step))*step)
    if(!byTime.has(at)||byTime.get(at)[3]<q)byTime.set(at,[at,1,37,+q.toFixed(3)])
  }
  return [...byTime.values()]
}
function clef(notes){
  return notes.filter(n=>n[2]<57).length>notes.length/2?'F':'G'
}
function track(stem,notes,second=false){
  const [label,program]=parts[stem]
  const name=stem==='drums'?'打击节奏（估计）':label+(second?'（副线估计）':'')
  return {name,program,stem,clef:stem==='drums'?'G':clef(notes),notes}
}

// Mark each occupied tick. A different octave can be a genuine doubling,
// so only suppress a pitch when it matches in the same register.
function removeBleed(tracks,length){
  const occupied=new Uint8Array(length*128)
  for(const t of tracks){
    if(t.stem==='other'||t.stem==='drums')continue
    for(const [at,d,p] of t.notes)for(let i=at;i<at+d;i++)occupied[128*i+p]=1
  }
  for(const t of tracks.filter(t=>t.stem==='other')){
    t.notes=t.notes.filter(([at,d,p])=>{
      let match=0
      for(let i=at;i<at+d;i++)match+=occupied[128*i+p]
      return match/d<.7
    })
  }
}

export function assemble(lines,hits,config,duration,skipped=[]){
  const first=lines[0]?.score
  if(!first&&!hits.length)throw Error('没有清晰的独立声部，请检查分轨试听或换用单声部模式。')
  const meter=config.meter,bpm=first?.bpm||config.bpm||120
  const bar=meter*4,unit=15/bpm
  const anchor=first?.origin||0
  const before=Math.max(0,Math.round(anchor/unit/config.step)*config.step)
  const origin=+(anchor-before*unit).toFixed(5)
  const pickup=(before+(first?.pickup||0))%bar
  const tracks=[]
  for(const {score,stem,second} of lines){
    const offset=Math.round((score.origin-origin)/unit)
    function align(notes){
      return notes.map(([a,d,p,c])=>[a+offset,d,p,c]).filter(n=>n[0]>=0)
    }
    tracks.push(track(stem,align(score.tracks[0].notes)))
    if(second?.length)tracks.push(track(stem,align(second),true))
  }
  if(hits.length)tracks.push(track('drums',quantizeHits(hits,{origin,bpm},config.step)))
  const end=Math.max(Math.round((duration-origin)/unit)-1,...tracks.map(t=>{
    const n=t.notes.at(-1)
    return n?n[0]+n[1]:0
  }))
  const bars=Math.max(1,Math.ceil((end-pickup)/bar))
  const length=pickup+bars*bar
  if(length>12500)throw Error('谱面过长，请分段导入。')
  removeBleed(tracks,length)
  const present=tracks.filter(t=>t.notes.length)
  if(!present.length)throw Error('未找到可记谱的独立声部。')
  const sources=[...new Set(present.map(t=>t.stem))]
  if(lines.some(t=>t.stem==='other')&&!sources.includes('other'))skipped.push('其他乐器（同音重叠）')
  const skippedBars=Math.floor((before+(first?.pickup||0))/bar)
  const chords=Array.from({length:bars},(_,i)=>first?.chords[i-skippedBars]||'')
  const note='根据分轨估计 '+present.length+' 条谱线。'+
    (sources.includes('drums')?'打击轨只估计起音。':'')+
    (!first&&!config.bpm?'仅打击乐，暂用 120 BPM。':'')+
    (skipped.length?'未单列 '+skipped.join('、')+'。':'')
  return {title:config.title.slice(0,80),bpm,meter,origin,pickup,length,chords,
    key:first?.key||'C',minor:!!first?.minor,tracks:present,shortBows:false,highPositions:true,
    mode:'ensemble',inputStem:'mix',ensembleInfo:{sources,skipped,note}}
}


const weakSignal=/没有检测到声音|信号太弱|没有识别出足够清晰|没有检测到清晰|旋律过于零碎/
export async function analyzeEnsemble({originalFile,buffer,config,api,processAudio,mono,decode,busy,
  isCancelled=()=>false,onSeparation=()=>{}}){
  const check=()=>{if(isCancelled())throw Error('已停止处理，可更改设置后重试。')}
  const skipped=[],lines=[]
  let hits=[],data
  busy('准备多声部分轨',1)
  let full=mono(await decode(originalFile,44100))
  check()
  for(const [target,from,to] of [['other',2,23],['violin',23,49]]){
    if(data?.stems.includes(target))continue
    // A re-run may reuse the editor's existing model cache.
    try{
      data=await processAudio('separate',full,{target},from,to)
      if(!data?.id||!Array.isArray(data.stems))throw Error('分轨未完成，请重试。')
      onSeparation(data)
    }catch(e){
      check()
      if(target!=='violin'||!/缺少.*模型/.test(e.message))throw e
    }
    check()
  }
  full=null
  const mix=mono(buffer)
  const floor=Math.max(.00005,rms(mix)*.018)
  let i=0
  for(const [stem,[name]] of Object.entries(parts)){
    check()
    const base=49+7*i++
    if(!data.stems.includes(stem)){skipped.push(name+'（无分轨）');continue}
    busy('读取'+name+'分轨',base)
    const response=await api('stem',JSON.stringify({id:data.id,stem}))
    if(!response.ok)throw Error('分轨不可用，请重新扒谱。')
    const pcm=mono(await decode(await response.blob(),RATE))
    check()
    if(rms(pcm)<floor){skipped.push(name+'（弱信号）');continue}
    if(stem==='drums'){
      hits=drumHits(pcm)
      if(!hits.length)skipped.push(name+'（无清晰起音）')
      continue
    }
    const violin=stem==='violin'
    const options={...config,mode:violin?'violin':'melody',inputStem:stem,separationId:data.id,
      bpm:lines[0]?.score.bpm??config.bpm,highPositions:true}
    // Keep the singer at concert pitch. The standalone vocal-to-violin
    // arrangement may octave-shift phrases, which would corrupt a full score.
    delete options.melodyTarget
    if(violin)options.melodyTarget='instrument'
    try{
      const {score}=await processAudio('analyze',pcm,options,base,base+7,
        (message,value)=>busy(name+' · '+message,value))
      check()
      const second=['piano','guitar'].includes(stem)?secondaryLine(pcm,score):[]
      lines.push({score,stem,second})
    }catch(e){
      check()
      if(!weakSignal.test(e.message))throw e
      skipped.push(name+'（音高不清）')
    }
  }
  check()
  let n=mix.length
  while(n>0&&!mix[n-1])n--
  const duration=mix.length-n>4*RATE&&n>.65*RATE?n/RATE+.5:mix.length/RATE
  const score=assemble(lines,hits,config,duration,skipped)
  if(buffer.duration-duration>4)score.skippedPad=Math.round(buffer.duration-duration)
  return score
}

// The desktop 0.6 engine checks at most three simultaneous monophonic tracks.
// Preserve those checks for every group, then renumber all exported parts.
function channel(i,drum){return drum?9:i+(i>=9?1:0)}
function percussion(part,item){
  // Unpitched attacks have no key signature, even in a sharp or flat key.
  for(const key of part.querySelectorAll('attributes > key')){
    key.querySelector('fifths').textContent='0'
    key.querySelector('mode')?.remove()
  }
  const clef=part.querySelector('clef')
  clef.querySelector('sign').textContent='percussion'
  clef.querySelector('line').textContent='2'
  const gm=item.querySelector('midi-instrument')
  const hit=gm.ownerDocument.createElement('midi-unpitched')
  hit.textContent='38' // GM side stick, MusicXML uses one-based percussion numbers
  gm.append(hit)
  for(const p of part.querySelectorAll('pitch')){
    const doc=p.ownerDocument
    const marker=doc.createElement('unpitched')
    const step=doc.createElement('display-step'),oct=doc.createElement('display-octave')
    step.textContent='C';oct.textContent='5'
    marker.append(step,oct)
    p.parentElement.querySelector('accidental')?.remove()
    p.replaceWith(marker)
  }
}
function combineXML(xml,tracks){
  const parse=s=>new DOMParser().parseFromString(s,'application/xml')
  const root=parse(xml[0])
  const list=root.querySelector('part-list')
  let i=0
  for(const [batch,str] of xml.entries()){
    const doc=batch?parse(str):root
    const items=doc.querySelectorAll('score-part')
    for(const [j,part] of doc.querySelectorAll('part').entries()){
      const item=items[j],id='P'+(i+1),drum=tracks[i].stem==='drums'
      item.id=part.id=id
      item.querySelectorAll('score-instrument,midi-instrument').forEach(n=>n.id=id+'-I1')
      item.querySelector('midi-channel').textContent=String(1+channel(i,drum))
      part.querySelectorAll('note[id]').forEach(n=>n.id=n.id.replace(/^n\d+_/,'n'+i+'_'))
      if(i)part.querySelectorAll('direction,harmony').forEach(n=>n.remove())
      if(drum)percussion(part,item)
      if(batch){list.append(item);root.documentElement.append(part)}
      i++
    }
  }
  if(i!==tracks.length)throw Error('乐谱分部数据不完整。')
  return new Response(new XMLSerializer().serializeToString(root),{headers:{'Content-Type':'application/vnd.recordare.musicxml+xml'}})
}

// Parse only event types written by notation.midi. Never blindly rewrite
// bytes in the UTF-8 track names or variable-length delta times.
function remapEvents(chunk,index,drum){
  let p=8
  function vlq(){
    let value=0
    for(let n=0;n<4&&p<chunk.length;n++){
      const c=chunk[p++]
      value=value*128+(c&127)
      if(c<128)return value
    }
    throw Error('MIDI 时间数据无效。')
  }
  while(p<chunk.length){
    vlq()
    const status=chunk[p]
    if(status===0xff){
      p+=2
      const len=vlq()
      p+=len
    }else{
      const type=status&240
      if(![0x80,0x90,0xc0].includes(type))throw Error('不支持的 MIDI 事件。')
      chunk[p++]=type+channel(index,drum)
      if(drum&&type!==0xc0)chunk[p]=37
      p+=type===0xc0?1:2
    }
  }
  if(p!==chunk.length)throw Error('MIDI 轨道长度无效。')
}
function combineMIDI(buffers,tracks){
  const header=new Uint8Array(buffers[0],0,14)
  header[11]=tracks.length+1
  const chunks=[header]
  let i=0
  for(const file of buffers){
    const view=new DataView(file)
    for(let pos=14;pos<file.byteLength;){
      const size=view.getUint32(pos+4)+8
      const chunk=new Uint8Array(file,pos,size)
      if(pos===14){
        if(!i)chunks.push(chunk)
      }else{
        remapEvents(chunk,i,tracks[i].stem==='drums')
        chunks.push(chunk)
        i++
      }
      pos+=size
    }
  }
  if(i!==tracks.length)throw Error('MIDI 分部数据不完整。')
  return new Response(new Blob(chunks,{type:'audio/midi'}))
}
export async function ensembleOutput(score,fmt,api){
  if(!Array.isArray(score?.tracks)||!score.tracks.length||score.tracks.length>15)return new Response('',{status:400})
  const {tracks}=score
  if(tracks.length<=3&&!tracks.some(t=>t?.stem==='drums'))return api(fmt,JSON.stringify(score))
  const batches=[]
  for(let i=0;i<tracks.length;i+=3){
    const out=await api(fmt,JSON.stringify({...score,tracks:tracks.slice(i,i+3),chords:i?[]:score.chords}))
    if(!out.ok)return out
    batches.push(fmt==='midi'?await out.arrayBuffer():await out.text())
  }
  return fmt==='midi'?combineMIDI(batches,tracks):combineXML(batches,tracks)
}
