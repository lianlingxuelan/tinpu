import {readMusicXMLSource, readMusicXML, xmlTempo} from './score-import.js'

function openingMeter(parts){
  let beats=null, denominator=4, quarterBpm=null
  for(const part of parts){
    const measure=part.querySelector(':scope > measure')
    if(!measure)throw Error('乐谱中有空声部，请检查小节。')
    for(const item of measure.children){
      if(item.localName==='forward'||(item.localName==='note'&&!item.querySelector('grace')))break
      if(!beats&&item.localName==='attributes'){
        const time=item.querySelector('time')
        const numerator=time?.querySelector('beats')?.textContent
        const unit=Number(time?.querySelector('beat-type')?.textContent)
        const sum=numerator?.split('+').reduce((s,v)=>s+Number(v),0)
        if(Number.isInteger(sum)&&sum>0&&Number.isInteger(unit)&&unit>0){
          beats=sum
          denominator=unit
        }
      }
      if((item.localName==='direction'||item.localName==='sound')&&!(Number(item.querySelector('offset')?.textContent)>0)){
        quarterBpm??=xmlTempo(item)
      }
    }
  }
  // Use the printed meter even when the first measure is a short pickup.
  return {beats,bpm:quarterBpm==null?null:quarterBpm*denominator/4}
}

const svgNS='http://www.w3.org/2000/svg'
const tags=new Set('svg defs g path use text tspan ellipse circle line polygon polyline rect desc title symbol'.split(' '))
const attrs=new Set(('viewBox transform d x y dx dy x1 y1 x2 y2 width height cx cy rx ry r points '+
  'stroke-width stroke-linecap stroke-linejoin stroke-dasharray fill-rule opacity fill-opacity '+
  'text-anchor font-size font-weight font-style dominant-baseline').split(' '))
let pageSerial=0

// Treat engraver output as untrusted. Only copy drawing attributes and local
// references to this page's own glyph definitions. Never attach embedded CSS.
function pageSVG(text){
  const invalid='谱面渲染失败，请检查乐谱文件。'
  if(!text||/<!(?:DOCTYPE|ENTITY)\b|<\?/i.test(text))throw Error(invalid)
  const svg=new DOMParser().parseFromString(text,'image/svg+xml').documentElement
  if(svg.localName!=='svg'||svg.namespaceURI!==svgNS||svg.querySelector('parsererror'))throw Error(invalid)
  const prefix='tp-practice-'+(++pageSerial)+'-'
  const glyphs=new Map(),uses=[]
  for(const el of [svg,...svg.querySelectorAll('*')]){
    const tag=el.localName
    if(el.namespaceURI!==svgNS||!tags.has(tag)||el.classList.contains('placeholder')){
      el.remove()
      continue
    }
    // The SVG stylesheet is removed. Translate private metronome glyphs to
    // ordinary music symbols so that they still print without the Leipzig font.
    if(tag==='tspan'&&el.getAttribute('font-family')==='Leipzig'&&!el.childElementCount){
      el.textContent=el.textContent.replaceAll('\ueca5','♩').replaceAll('\ueca7','♪')
      el.setAttribute('font-size','440px')
    }
    const id=el.id
    if(tag==='use')uses.push([el,el.getAttribute('href')||el.getAttributeNS('http://www.w3.org/1999/xlink','href')])
    for(const a of [...el.attributes]){
      if(attrs.has(a.name))continue
      if(['stroke','fill','color'].includes(a.name)&&/^(none|currentColor|black|white|#[0-9a-f]{3,8})$/i.test(a.value))continue
      if(a.name==='class'&&['note','measure','system'].includes(a.value))continue
      if(a.name==='class'&&/\b(ending|fing|reh|tempo)\b/.test(a.value))el.setAttribute('font-weight','bold')
      if(a.name==='class'&&/\b(dir|dynam|mNum)\b/.test(a.value))el.setAttribute('font-style','italic')
      el.removeAttributeNode(a)
    }
    if(tag==='g'&&/^vp[bn]-\d+$/.test(id))el.setAttribute('data-follow',id)
    if(el.parentElement?.localName==='defs'&&id&&!glyphs.has('#'+id)&&tag!=='use'&&!el.querySelector('use')){
      el.id=prefix+glyphs.size
      glyphs.set('#'+id,'#'+el.id)
    }
    if(['ellipse','path','polygon','polyline','rect','line','circle'].includes(tag)&&!el.hasAttribute('stroke'))
      el.setAttribute('stroke','currentColor')
  }
  for(const [use,href] of uses){
    if(glyphs.has(href))use.setAttribute('href',glyphs.get(href))
    else use.remove()
  }
  svg.removeAttribute('width')
  svg.removeAttribute('height')
  svg.setAttribute('font-family','Times, serif')
  return document.importNode(svg,true)
}

export async function loadPracticeScore(input,createToolkit){
  const {root,title,parts}=await readMusicXMLSource(input)
  if(!root.querySelector('part-list > score-part')||!root.querySelector('part > measure > note'))
    throw Error('没有找到可显示的乐谱声部和音符。')
  if(root.querySelectorAll('note').length>24000||parts.some(part=>part.childElementCount>3000))
    throw Error('乐谱过长，请截取一段或单独导出旋律声部。')
  if(root.querySelector('script,style,link,opus,image,credit-image,iframe,object,foreignObject')||
    root.matches('[*|href],[*|source],[*|src],[*|base]')||root.querySelector('[*|href],[*|source],[*|src],[*|base]'))
    throw Error('练习谱不支持外部资源，请去掉图片或链接后重新导出。')
  const {beats,bpm}=openingMeter(parts)
  // A file may still be legible even if a playable timeline cannot be built.
  let timeline,reason
  try{timeline=readMusicXML({root,title,parts},true)}catch(error){reason=error.message}
  // Serialize only the parsed score, never the original prolog or DTD.
  const xml=new XMLSerializer().serializeToString(root)
  if(xml.includes('<?'))throw Error('请移除 XML 的处理指令后再试。')
  const name=typeof input==='string'?'当前乐谱':input.name.replace(/\.[^.]+$/,'').slice(0,160)
  let toolkit=await createToolkit()
  function dispose(){
    toolkit?.destroy()
    toolkit=null
  }
  try{
    toolkit.setOptions({pageWidth:1260,pageHeight:1780,scale:45,header:'none',footer:'none',
      pageMarginTop:40,pageMarginLeft:32,pageMarginRight:32,pageMarginBottom:45,
      svgViewBox:true,adjustPageHeight:true,breaks:'auto',spacingStaff:10,spacingSystem:10})
    const count=toolkit.loadData(xml)&&toolkit.getPageCount()
    if(!Number.isInteger(count)||count<1)throw Error('无法生成练习谱，请检查乐谱内容。')
    return {title:title||name,bpm,beats,count,dispose,timeline,reason,
      pageOf(id){return toolkit?.getPageWithElement?.(id)||0},
      render(page){
        if(!toolkit)throw Error('练习谱已关闭。')
        if(!Number.isInteger(page)||page<1||page>count)throw new RangeError('页码超出乐谱范围。')
        return pageSVG(toolkit.renderToSVG(page))
      }
    }
  }catch(error){
    dispose()
    throw error
  }
}
