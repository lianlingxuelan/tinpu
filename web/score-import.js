// All times are absolute seconds on the source timeline. A short first bar
// represents a pickup. Pitches are sounding MIDI numbers, including chord tones.
const MAX_BYTES=8*1024*1024, MAX_NOTES=24000, MAX_BARS=3000, MAX_TRACKS=128
const fallback='无法读取乐谱，请检查文件格式或重新导出。'
const tooLarge='谱面过长或声部过多，请截取一段或单独导出旋律声部。'
function requireValid(ok,message=fallback){
  if(!ok)throw new Error(message)
}
const clean=s=>typeof s==='string'?s.trim().slice(0,160):''
const inRange=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max
const midi=p=>Number.isInteger(p)&&inRange(p,0,127)
const validBpm=n=>inRange(n,1,2000)
const compare=(a,b)=>a[0]-b[0]||b[2]-a[2]

function finish(title,tracks,bars,beats,bpm,warnings=[]){
  requireValid(bars.length>=2&&bars.length<=MAX_BARS+1&&beats.length===bars.length-1,tooLarge)
  requireValid(validBpm(bpm)&&bars.every((t,i)=>inRange(t,-3600,86400)&&(!i||t>bars[i-1])))
  requireValid(beats.every(n=>Number.isInteger(n)&&inRange(n,1,128)),'拍号超出支持范围。')
  requireValid(tracks.length<=MAX_TRACKS,tooLarge)
  let count=0
  for(const [i,t] of tracks.entries()){
    t.name=clean(t.name)||'声部 '+(i+1)
    count+=t.notes.length
    requireValid(count<=MAX_NOTES,tooLarge)
    for(const [a,d,p] of t.notes){
      requireValid(inRange(a,bars[0]-.0001,bars.at(-1))&&d>0&&a+d<=bars.at(-1)+.001&&midi(p),'音符的音高或时间超出谱面范围。')
    }
    t.notes.sort(compare)
  }
  requireValid(count>0,'没有读到可用于对照的有音高音符。')
  return {title:clean(title),tracks:tracks.filter(t=>t.notes.length),bars,beats,bpm,origin:bars[0],warnings:[...new Set(warnings)]}
}

export function parseProject(input){
  const s=input?.score??input
  requireValid(Array.isArray(s?.tracks)&&s.tracks.length<=MAX_TRACKS,'无法读取听谱工程。')
  const {title,bpm,meter,length,pickup=0,origin=0}=s
  requireValid(validBpm(bpm)&&Number.isInteger(meter)&&inRange(meter,1,32)&&Number.isFinite(origin))
  requireValid(Number.isInteger(pickup)&&inRange(pickup,0,4*meter-1)&&Number.isInteger(length)&&length>pickup&&length<=MAX_BARS*4*meter)
  const unit=15/bpm, bars=[origin], beats=[]
  for(let tick=0;tick<length;){
    const span=tick===0&&pickup?pickup:Math.min(4*meter,length-tick)
    tick+=span
    bars.push(origin+tick*unit)
    beats.push(Math.ceil(span/4))
  }
  let count=0
  const tracks=s.tracks.map(t=>{
    requireValid(Array.isArray(t?.notes))
    count+=t.notes.length
    requireValid(count<=MAX_NOTES,tooLarge)
    const notes=t.notes.map(n=>{
      requireValid(Array.isArray(n)&&n.length>=3&&Number.isFinite(n[0])&&Number.isFinite(n[1]))
      return [origin+n[0]*unit,n[1]*unit,n[2]]
    })
    return {name:t.name,notes}
  })
  return finish(title,tracks,bars,beats,bpm)
}

function readCSV(text){
  const rows=text.trim().split(/\r?\n/).filter(l=>l.trim())
  requireValid(rows.length<=MAX_NOTES+1,tooLarge)
  const fields=row=>row.split(',').map(s=>s.trim().replace(/^"(.*)"$/,'$1'))
  const header=fields(rows.shift()||'').map(s=>s.toLowerCase())
  const indices=['onset','offset','midi'].map(k=>header.indexOf(k))
  requireValid(indices.every(i=>i>=0),'CSV 须包含 onset、offset（秒）和 midi 列。')
  let end=0
  const notes=rows.map((line,i)=>{
    const row=fields(line)
    const [a,b,p]=indices.map(k=>row[k]?Number(row[k]):NaN)
    requireValid(inRange(a,0,86400)&&inRange(b,a,86400)&&b>a&&midi(p),'请检查 CSV 第 '+(i+2)+' 行的起止时间和音高。')
    end=Math.max(end,b)
    return [a,b-a,p]
  })
  const n=Math.max(1,Math.ceil(end/2))
  requireValid(n<=MAX_BARS,tooLarge)
  return finish('',[{name:'逐音标注',notes}],Array.from({length:n+1},(_,i)=>i*2),Array(n).fill(4),120,
    ['CSV 保留逐音时间，缺少拍号和速度，暂按 4/4、120 BPM 每两秒划分一小节。'])
}

// Both MusicXML and SMF use quarter-note coordinates here. Integrate all tempo
// changes before translating note ends, including changes during held notes.
function toSeconds(title,tracks,bars,beats,tempos,warnings){
  if(!tempos.has(0)){
    tempos.set(0,120)
    warnings.add('没有开头速度标记，暂按 120 BPM 计算。')
  }
  const map=[...tempos].sort((a,b)=>a[0]-b[0])
  let elapsed=0
  for(let i=0;i<map.length;i++){
    if(i)elapsed+=(map[i][0]-map[i-1][0])*60/map[i-1][1]
    map[i].push(elapsed)
  }
  const time=q=>{
    let lo=0,hi=map.length
    while(lo+1<hi){
      const mid=(lo+hi)>>1
      if(q<map[mid][0])hi=mid
      else lo=mid
    }
    return map[lo][2]+(q-map[lo][0])*60/map[lo][1]
  }
  for(const t of tracks){
    t.notes=t.notes.map(([a,d,p])=>[time(a),time(a+d)-time(a),p])
  }
  return finish(title,tracks,bars.map(time),beats,tempos.get(0),warnings)
}

function readXML(text){
  // Ignore the public MusicXML DTD and forbid internal entity definitions.
  requireValid(!/<!ENTITY\b|<!DOCTYPE[^>]*\[/i.test(text),'出于安全考虑，不读取含自定义实体的 XML。')
  text=text.replace(/<!DOCTYPE[^>]*>/gi,'')
  requireValid(text.split('<',360002).length<=360000,tooLarge)
  const doc=new DOMParser().parseFromString(text,'application/xml')
  requireValid(!doc.querySelector('parsererror'),'XML 内容不完整或格式错误。')
  return doc
}
const kids=(el,tag)=>Array.from(el.children).filter(n=>n.localName===tag)
const field=(el,tag)=>el.querySelector(tag)?.textContent.trim()
export function xmlTempo(el){
  const sound=el.localName==='sound'?el:el.querySelector('sound[tempo]')
  const bpm=Number(sound?.getAttribute('tempo'))
  if(validBpm(bpm))return bpm
  const mark=el.querySelector('metronome')
  if(!mark)return
  const units={whole:4,half:2,quarter:1,eighth:.5,'16th':.25,'32nd':.125}
  const dots=kids(mark,'beat-unit-dot').length
  const speed=units[field(mark,'beat-unit')]*Number(field(mark,'per-minute'))*(2-2**(-dots))
  if(validBpm(speed))return speed
}

export function readMusicXML({root,title,parts},practice=false){
  const names=new Map(Array.from(root.querySelectorAll('part-list > score-part'),p=>[p.id,field(p,'part-name')]))
  const warnings=new Set(),tempos=new Map(),bars=[0],beats=[],tracks=[]
  const signatures=[]
  if(root.querySelector('repeat,ending,sound[segno],sound[dal-segno],sound[dalsegno],sound[dacapo]'))
    warnings.add('按书面小节顺序读取，未展开反复和跳转。')
  if(root.querySelector('grace'))warnings.add('倚音没有独立时值，未计入音符。')
  if(root.querySelector('unpitched'))warnings.add('已忽略无固定音高的打击乐。')
  let count=0
  for(const [pi,part] of parts.entries()){
    const measures=kids(part,'measure')
    requireValid(measures.length<=MAX_BARS,tooLarge)
    requireValid(!pi||measures.length===beats.length,'各声部的小节数不同，请单独导出需要的声部。')
    const notes=[],ties=new Map()
    let divisions=1,meter=4,den=4,transpose=0
    for(const [i,m] of measures.entries()){
      if(practice&&!pi)m.id='vpb-'+i
      let pos=0,lastStart=0,max=0
      for(const el of m.children){
        const tag=el.localName
        if(tag==='attributes'){
          if(el.querySelector('divisions'))divisions=Number(field(el,'divisions'))
          requireValid(inRange(divisions,.001,1000000),'MusicXML 时值单位无效。')
          const sig=el.querySelector('time')
          if(sig&&sig.querySelector('beats')){
            meter=field(sig,'beats').split('+').reduce((sum,n)=>sum+Number(n),0)
            den=Number(field(sig,'beat-type'))
            requireValid(Number.isInteger(meter)&&inRange(meter,1,128)&&inRange(den,1,128),'不支持此拍号。')
            if(kids(sig,'beats').length>1)warnings.add('复合拍号按首组节拍显示。')
          }
          const tr=el.querySelector('transpose')
          if(tr)transpose=Number(field(tr,'chromatic')||0)+12*Number(field(tr,'octave-change')||0)
        }else if(tag==='direction'||tag==='sound'){
          const bpm=xmlTempo(el)
          if(bpm){
            const q=bars[i]+pos+Number(field(el,'offset')||0)/divisions
            if(Number.isFinite(q))tempos.set(Math.max(0,q),bpm)
          }
        }else if(tag==='backup'||tag==='forward'){
          const dur=Number(field(el,'duration'))/divisions
          requireValid(dur>0&&Number.isFinite(dur),'MusicXML 移动时值无效。')
          pos+=tag==='backup'?-dur:dur
          requireValid(pos>-.00001,'MusicXML 声部起点超出小节。')
          pos=Math.max(pos,0)
          max=Math.max(max,pos)
        }else if(tag==='note'){
          if(el.querySelector('grace'))continue
          const dur=Number(field(el,'duration'))/divisions
          requireValid(dur>0&&Number.isFinite(dur),'MusicXML 音符缺少有效时值。')
          if(!el.querySelector('chord')){lastStart=pos;pos+=dur}
          max=Math.max(max,lastStart+dur)
          const p=el.querySelector('pitch')
          if(!p)continue
          const natural={C:0,D:2,E:4,F:5,G:7,A:9,B:11}
          const raw=12*(Number(field(p,'octave'))+1)+natural[field(p,'step')]+Number(field(p,'alter')||0)+transpose
          const pitch=Math.round(raw)
          if(raw!==pitch)warnings.add('微分音按最接近的半音读取。')
          requireValid(midi(pitch),'MusicXML 音高无效。')
          const key=[field(el,'voice')||1,pitch].join(':')
          const kinds=new Set(Array.from(el.querySelectorAll('tie,tied'),n=>n.getAttribute('type')))
          const at=bars[i]+lastStart
          let row=kinds.has('stop')&&ties.get(key)
          if(row&&Math.abs(row[0]+row[1]-at)<.00001)row[1]+=dur
          else{
            row=[at,dur,pitch]
            requireValid(++count<=MAX_NOTES,tooLarge)
            if(practice){
              el.id='vpn-'+count
              row.push(el.id)
            }
            notes.push(row)
          }
          if(kinds.has('start'))ties.set(key,row)
          else ties.delete(key)
        }
      }
      const nominal=4*meter/den
      const short=!i||m.getAttribute('implicit')==='yes'||i===measures.length-1
      const span=short&&max>0?max:Math.max(max,nominal)
      if(!pi){
        bars.push(bars[i]+span)
        beats.push(Math.max(1,Math.round(span*den/4)))
        signatures.push([meter,den])
      }else if(Math.abs(span-(bars[i+1]-bars[i]))>.0001){
        warnings.add('各声部的小节长度不同，采用第一声部的小节线。')
      }
    }
    tracks.push({name:names.get(part.id),notes})
  }
  if(practice){
    // Keep the same written beat coordinates across tempo changes. The player
    // chooses one practice speed, including when slowing down a difficult bar.
    const [meter,den]=signatures[0]||[]
    if(signatures.some(([n,d])=>n!==meter||d!==den))warnings.add('变拍号按开头拍号打拍。')
    if(tempos.size>1)warnings.add('变速按当前速度练习。')
    const score=finish(title,tracks,bars,beats,120,warnings)
    const unit=den/4
    for(const t of score.tracks)for(const n of t.notes){n[0]*=unit;n[1]*=unit}
    return {...score,bars:bars.map(b=>b*unit),meter}
  }
  return toSeconds(title,tracks,bars,beats,tempos,warnings)
}


function readMidi(bytes){
  const bad='MIDI 文件损坏或事件不完整。'
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  let at=0,end=bytes.length
  function take(n){
    requireValid(at+n<=end,bad)
    at+=n
    return at-n
  }
  const byte=()=>bytes[take(1)],u16=()=>view.getUint16(take(2)),u32=()=>view.getUint32(take(4))
  function vlq(){
    let value=0
    for(let i=0;i<4;i++){
      const b=byte()
      value=value*128+(b&127)
      if(b<128)return value
    }
    throw new Error(bad)
  }
  requireValid(u32()===0x4d546864,bad)
  const size=u32(),format=u16(),count=u16(),ppq=u16()
  requireValid(size>=6&&count>0&&count<=MAX_TRACKS,bad)
  requireValid(format<=1&&ppq>0&&ppq<32768,'仅支持 0、1 型按拍计时 MIDI，请先转换 SMPTE 或 2 型文件。')
  take(size-6)
  const tempos=new Map(),meters=new Map([[0,[4,4]]]),warnings=new Set(),tracks=[]
  let title='',last=0,noteCount=0,events=0
  for(let i=0;i<count;i++){
    requireValid(u32()===0x4d54726b,bad)
    const len=u32()
    requireValid(at+len<=end,bad)
    end=at+len
    const channels=new Map(),active=new Map()
    let tick=0,status=0,name=''
    while(at<end){
      requireValid(++events<=300000,tooLarge)
      tick+=vlq()
      const q=tick/ppq
      if(at<end&&bytes[at]>=128)status=byte()
      requireValid(status>=128,bad)
      if(status===255){
        const kind=byte(),n=vlq(),offset=take(n)
        if(kind===3&&!name){
          name=clean(new TextDecoder().decode(bytes.subarray(offset,offset+Math.min(n,512))))
          if(!i)title=name
        }else if(kind===0x51&&n===3){
          const micros=(bytes[offset]<<16)+(bytes[offset+1]<<8)+bytes[offset+2]
          const speed=60000000/micros
          requireValid(validBpm(speed),'MIDI 速度超出范围。')
          tempos.set(q,speed)
        }else if(kind===0x58&&n>=2){
          const num=bytes[offset],den=2**bytes[offset+1]
          requireValid(inRange(num,1,128)&&inRange(den,1,128),'MIDI 拍号超出范围。')
          meters.set(q,[num,den])
        }else if(kind===0x2f)break
        status=0
        continue
      }
      if(status===0xf0||status===0xf7){take(vlq());status=0;continue}
      requireValid(status<0xf0,bad)
      const kind=status>>4,ch=status&15,p=byte(),value=(kind===12||kind===13)?0:byte()
      requireValid(p<=127&&value<=127,bad)
      if(kind===14&&(p||value!==64))warnings.add('MIDI 弯音按原按键音高记入。')
      if(kind!==8&&kind!==9)continue
      const key=ch*128+p
      if(kind===9&&value){
        requireValid(++noteCount<=MAX_NOTES,tooLarge)
        if(!active.has(key))active.set(key,{a:[],head:0})
        active.get(key).a.push(q)
      }else{
        const start=active.get(key)
        if(!start)continue
        const a=start.a[start.head++]
        if(start.head===start.a.length)active.delete(key)
        if(q<=a)continue
        if(!channels.has(ch))channels.set(ch,[])
        channels.get(ch).push([a,q-a,p])
      }
    }
    if(active.size)warnings.add('已忽略缺少结束事件的 MIDI 音符。')
    for(const [ch,notes] of channels){
      const label=channels.size>1||ch===9?' · 通道 '+(ch+1)+(ch===9?'（通常为鼓）':''):''
      tracks.push({name:(name||'音轨 '+(i+1))+label,notes})
    }
    last=Math.max(last,tick/ppq)
    at=end
    end=bytes.length
  }
  const changes=[...meters].sort((a,b)=>a[0]-b[0]),bars=[0],beats=[]
  let mi=0
  while(bars.at(-1)<last-1e-7){
    requireValid(bars.length<=MAX_BARS,tooLarge)
    const start=bars.at(-1)
    while(mi+1<changes.length&&changes[mi+1][0]<=start+1e-7)mi++
    const [num,den]=changes[mi][1]
    const next=Math.min(changes[mi+1]?.[0]??Infinity,start+num*4/den)
    bars.push(next)
    beats.push(Math.max(1,Math.round((next-start)*den/4)))
  }
  if(last===0)throw new Error('没有读到有效 MIDI 音符。')
  return toSeconds(title,tracks,bars,beats,tempos,warnings)
}

// Read only the MXL manifest and nominated score in memory, with a hard
// cap on both compressed and decompressed lengths. No archive path is opened.
async function unpackMXL(bytes){
  const bad='无法解压 MXL，请另存为未压缩的 MusicXML 后再试。'
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  const u32=i=>v.getUint32(i,true),u16=i=>v.getUint16(i,true)
  const decoder=new TextDecoder()
  let p=bytes.length-22
  while(p>=Math.max(0,bytes.length-65557)&&!(u32(p)===0x06054b50&&p+22+u16(p+20)===bytes.length))p--
  requireValid(p>=0&&u32(p)===0x06054b50&&u16(p+10)<=512,bad)
  let cursor=u32(p+16)
  const files=new Map()
  for(let i=0;i<u16(p+10);i++){
    requireValid(cursor+46<=p&&u32(cursor)===0x02014b50,bad)
    const n=u16(cursor+28)
    const key=decoder.decode(bytes.subarray(cursor+46,cursor+46+n))
    files.set(key,cursor)
    cursor+=46+n+u16(cursor+30)+u16(cursor+32)
  }
  async function inflate(name,limit){
    const entry=files.get(name)
    requireValid(entry!=null&&!(u16(entry+8)&1),bad)
    const local=u32(entry+42),method=u16(entry+10),size=u32(entry+24),comp=u32(entry+20)
    requireValid(size<=limit,tooLarge)
    requireValid(local+30<=p&&u32(local)===0x04034b50&&[0,8].includes(method),bad)
    const body=local+30+u16(local+26)+u16(local+28)
    requireValid(body+comp<=p,bad)
    const src=bytes.subarray(body,body+comp)
    let output=src
    if(method===8){
      requireValid(typeof DecompressionStream==='function',bad)
      const reader=new Blob([src]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
      output=new Uint8Array(size)
      let used=0
      while(true){
        const {done,value}=await reader.read()
        if(done)break
        if(used+value.length>size){await reader.cancel();throw new Error(bad)}
        output.set(value,used)
        used+=value.length
      }
      requireValid(used===size,bad)
    }
    requireValid(output.length===size,bad)
    let crc=-1
    for(const b of output){
      crc^=b
      for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
    }
    requireValid((~crc>>>0)===u32(entry+16),bad)
    return decoder.decode(output)
  }
  const manifest=readXML(await inflate('META-INF/container.xml',131072))
  const score=manifest.querySelector('rootfile')?.getAttribute('full-path')
  return inflate(score,MAX_BYTES)
}

function checkFile(file){
  requireValid(file?.size>0,'请选择非空乐谱文件。')
  requireValid(file.size<=MAX_BYTES,'单份谱面文件上限为 8 MB，请单独导出需要的声部。')
  return file.name.split('.').at(-1).toLowerCase()
}

// The practice viewer needs the written notation, including rests, slurs and
// the original meter. Share the bounded archive/XML reader before conversion.
export async function readMusicXMLSource(input){
  let text=input
  if(typeof input==='string'){
    requireValid(input.length<=MAX_BYTES&&new Blob([input]).size<=MAX_BYTES,tooLarge)
  }else{
    const ext=checkFile(input)
    requireValid(['musicxml','xml','mxl'].includes(ext),'请选择 MusicXML、XML 或 MXL 乐谱。')
    try{
      text=ext==='mxl'?await unpackMXL(new Uint8Array(await input.arrayBuffer())):await input.text()
    }catch(err){
      if(/[\u4e00-\u9fff]/.test(err.message))throw err
      throw new Error(ext==='mxl'?'无法解析 MXL，请另存为未压缩的 MusicXML 再试。':fallback)
    }
  }
  const root=readXML(text.replace(/^\uFEFF/,'')).documentElement
  requireValid(root.localName==='score-partwise','请导出分部式 MusicXML（score-partwise）再导入。')
  const parts=kids(root,'part')
  requireValid(parts.length&&parts.length<=MAX_TRACKS,tooLarge)
  const title=field(root,'work-title')||field(root,'movement-title')
  return {root,parts,title:clean(title)}
}

export async function parseScore(file){
  const ext=checkFile(file)
  let result
  try{
    if(ext==='mid'||ext==='midi')result=readMidi(new Uint8Array(await file.arrayBuffer()))
    else if(['musicxml','xml','mxl'].includes(ext))result=readMusicXML(await readMusicXMLSource(file))
    else{
      const text=(await file.text()).replace(/^\uFEFF/,'')
      if(ext==='csv')result=readCSV(text)
      else if(ext==='tingpu'||ext==='json')result=parseProject(JSON.parse(text))
      else throw new Error('请选择 MusicXML、MXL、MIDI、听谱工程或逐音 CSV 文件。')
    }
  }catch(err){
    if(/[\u4e00-\u9fff]/.test(err.message))throw err
    throw new Error(ext==='mxl'?'无法解析 MXL，请另存为未压缩的 MusicXML 再试。':fallback)
  }
  result.title||=file.name.replace(/\.[^.]+$/,'').slice(0,160)
  return result
}
