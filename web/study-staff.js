// Only derive the preview from numeric notes. Keep comparison and playback unquantised.
let ready
function engraver(){
  if(!ready)ready=Promise.all([import('/vendor/verovio-module.mjs'),import('/vendor/verovio.mjs')])
    .then(async ([engine,api])=>new api.VerovioToolkit(await engine.default()))
  return ready
}
const lengths=[[32,'whole'],[24,'half'],[16,'half'],[12,'quarter'],[8,'quarter'],[6,'eighth'],[4,'eighth'],[3,'16th'],[2,'16th'],[1,'32nd']]
function measure(data, bar) {
  const start=data.bars[bar-1], end=data.bars[bar], beats=data.beats?.[bar-1]??4
  if(!Number.isInteger(beats)||beats<1||beats>32||!(end>start))throw Error('小节拍数异常')
  const slots=beats*8, tick=s=>Math.round((s-start)*slots/(end-start))
  const cuts=new Set([0,slots]), notes=[]
  let continuation=false
  for(const [t,d,p] of data.ref){
    if(t>=end-1e-7||t+d<=start+1e-7||!Number.isInteger(p)||p<0||p>127||d<=0)continue
    const a=Math.min(slots-1,Math.max(0,tick(t))), b=Math.max(a+1,Math.min(slots,tick(t+d)))
    if(t<start-1e-7)continuation=true
    cuts.add(a); cuts.add(b); notes.push({a,b,p})
    if(notes.length>256)throw Error('本小节音符过密')
  }
  const sorted=[...cuts].sort((a,b)=>a-b)
  const parts=[]
  for(let i=0;i+1<sorted.length;i++){
    const from=sorted[i], to=sorted[i+1]
    const active=new Map(notes.filter(n=>n.a<=from&&n.b>from).map(n=>[n.p,n]))
    const pitches=[...active.values()].sort((a,b)=>a.p-b.p)
    if(pitches.length>12)throw Error('和弦超出显示范围')
    for(let at=from;at<to;){
      // Split syncopations at beat boundaries and tie the fragments.
      const span=at%8?Math.min(8-at%8,to-at):to-at
      const [size,type]=lengths.find(([n])=>n<=span)
      parts.push({at,size,type,pitches})
      at+=size
    }
  }
  const seen=new Map()
  let body=''
  parts.forEach(({at,size,type,pitches},i)=>{
    const dur='<duration>'+size+'</duration>'
    const value='<type>'+type+'</type>'+([3,6,12,24].includes(size)?'<dot/>':'')
    if(!pitches.length){body+='<note><rest/>'+dur+value+'</note>';return}
    let beam=''
    for(let level=1;level<=3 && size<8/(2**(level-1));level++){
      const linked=x=>x?.pitches.length&&Math.floor(x.at/8)===Math.floor(at/8)&&x.size<8/(2**(level-1))
      const l=linked(parts[i-1]), r=linked(parts[i+1])
      if(l||r)beam+='<beam number="'+level+'">'+(l&&r?'continue':l?'end':'begin')+'</beam>'
    }
    pitches.forEach(({a,b,p},j)=>{
      const step='CCDDEFFGGAAB'[p%12], sharp=[1,3,6,8,10].includes(p%12)
      const octave=Math.floor(p/12)-1, key=step+octave
      const change=(seen.get(key)??false)!==sharp
      seen.set(key,sharp)
      const ties=[]
      if(at>a)ties.push('stop')
      if(at+size<b)ties.push('start')
      body+='<note>'+(j?'<chord/>':'')+'<pitch><step>'+step+'</step>'+(sharp?'<alter>1</alter>':'')+
        '<octave>'+octave+'</octave></pitch>'+dur+ties.map(s=>'<tie type="'+s+'"/>').join('')+value+
        (change?'<accidental>'+(sharp?'sharp':'natural')+'</accidental>':'')+(j?'':beam)+
        (ties.length?'<notations>'+ties.map(s=>'<tied type="'+s+'"/>').join('')+'</notations>':'')+'</note>'
    })
  })
  const xml='<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0">'+
    '<part-list><score-part id="P1"><part-name/></score-part></part-list><part id="P1"><measure number="1">'+
    '<attributes><divisions>8</divisions><time print-object="no"><beats>'+beats+'</beats><beat-type>4</beat-type></time>'+
    '<clef><sign>G</sign><line>2</line></clef></attributes>'+body+'</measure></part></score-partwise>'
  return {xml,continuation,count:parts.length}
}

export async function renderStaff(el,data,bar){
  const {xml,continuation,count}=measure(data,bar)
  const kit=await engraver()
  kit.setOptions({pageWidth:Math.min(4200,Math.max(1000,400+count*94)),pageHeight:1000,scale:45,
    header:'none',footer:'none',pageMarginTop:25,pageMarginLeft:20,pageMarginRight:20,pageMarginBottom:25,
    svgViewBox:true,adjustPageHeight:true,breaks:'none',justifyVertically:false,minLastJustification:0,spacingLinear:0.44,spacingNonLinear:0.7})
  if(!kit.loadData(xml)||kit.getPageCount()!==1)throw Error('无法重绘参考谱')
  const svg=new DOMParser().parseFromString(kit.renderToSVG(1),'image/svg+xml').documentElement
  if(svg.localName!=='svg')throw Error('无法绘制五线谱')
  svg.querySelectorAll('script,foreignObject').forEach(e=>e.remove())
  svg.style.cssText='display:block;margin:auto;width:100%;height:127px;max-width:940px;min-width:'+Math.min(980,Math.max(260,count*37))+'px'
  svg.setAttribute('role','img')
  svg.setAttribute('aria-label','第 '+bar+' 小节参考谱')
  const caption=document.createElement('small')
  caption.style.cssText='display:block;color:#576c69;font-size:12px;padding:0 0 8px;text-align:center'
  caption.textContent='参考谱 · 按音高与时值近似重绘'+(continuation?'　含上小节延音':'')
  // Scope SVG glyph IDs and generated styles to this preview.
  const host=el.shadowRoot||el.attachShadow({mode:'open'})
  host.replaceChildren(document.importNode(svg,true),caption)
}


