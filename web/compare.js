// All onset times and durations are in seconds on the same timeline.
const tolerance = .06, epsilon = 1.1e-6
const clamp = (x,l,h) => Math.max(l,Math.min(h,x))
const pitchName = p => ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][p%12]+(Math.floor(p/12)-1)
const percent = (a,b) => b ? (100*a/b).toFixed(1)+'%' : '—'
const byTime = (a,b) => a[0]-b[0] || b[2]-a[2]
function clock(t) {
  const s=Math.round(Math.abs(t)*100)
  return (t<0?'−':'')+Math.floor(s/6000)+':'+(s%6000/100).toFixed(2).padStart(5,'0')
}
function barIndex(bars,t) {
  let lo=0, hi=bars.length-1
  while(lo+1<hi){
    const mid=(lo+hi)>>1
    if(bars[mid]<=t+epsilon) lo=mid
    else hi=mid
  }
  return lo
}
function ordered(rows) {
  return rows.map(([time,len,pitch])=>{
    if(!Number.isFinite(time)||!Number.isFinite(len)||len<0||!Number.isInteger(pitch)||pitch<0||pitch>127)
      throw Error('音符格式错误，请核对谱面的音高和时值。')
    return [time,len,pitch,false]
  }).sort(byTime)
}

// Equal pitch, monotone one-to-one interval matching. Taking the first valid
// remaining pair maximises the number of matches, including repeated unisons.
export function compareNotes(reference,generated,bars) {
  if(bars.length<2 || bars.some((v,i)=>!Number.isFinite(v)||(i&&v<=bars[i-1])))
    throw Error('小节起止时间不连续，请检查速度和起点。')
  const ref=ordered(reference), draft=ordered(generated)
  const buckets=bars.slice(1).map(()=>({ref:[],draft:[],hits:0,extra:[],missing:[]}))
  const queues=new Map(), paired=new Map(), indices=new Map()
  for(const n of draft){
    if(!queues.has(n[2])) queues.set(n[2],{items:[],next:0})
    queues.get(n[2]).items.push(n)
  }
  for(const r of ref){
    const index=barIndex(bars,r[0]), b=buckets[index], q=queues.get(r[2])
    b.ref.push(r)
    if(q){
      while(q.next<q.items.length && q.items[q.next][0]<r[0]-tolerance-epsilon) q.next++
      const d=q.items[q.next]
      if(d && d[0]<=r[0]+tolerance+epsilon) {
        r[3]=d[3]=true
        paired.set(d,index)
        indices.set(r,d)
        q.next++
        b.hits++
      }
    }
    if(!r[3]) b.missing.push(r)
  }
  for(const d of draft){
    // Keep a matching pair together if the recorded attack anticipates a downbeat.
    const b=buckets[paired.get(d)??barIndex(bars,d[0])]
    b.draft.push(d)
    if(!d[3]) b.extra.push(d)
  }
  const phrases=phraseStats(ref,draft,bars,buckets,indices)
  return {matched:paired.size,buckets,ref,draft,phrases}
}

// Count overlapping runs of four single notes, excluding both sides of a
// double stop (including a slightly spread attack) and substantial rests.
function phraseStats(ref,draft,bars,buckets,indices) {
  if(!ref.length)return null
  const short=.025+epsilon, rest=.5-epsilon, pad=tolerance+epsilon
  const draftIndex=new Map(draft.map((n,i)=>[n,i]))
  const end=n=>n[0]+n[1]
  let through=bars[0], cursor=0, hits=0, total=0, intrusions=0, rests=0, stop=-Infinity
  const simultaneous=(a,b)=>b[0]-a[0]<=short || end(a)-b[0]>pad
  function silence(to,atEnd=false){
    to=Math.min(to,bars.at(-1))
    if(to-through<rest)return
    rests++
    // Do not count notes outside the score or near note boundaries.
    const left=through+(through===bars[0]?0:pad), right=to-(atEnd?0:pad)
    while(cursor<draft.length && draft[cursor][0]<right){
      const n=draft[cursor++]
      if(!n[3]&&n[0]>=left){
        const b=buckets[barIndex(bars,n[0])]
        b.restErrors=(b.restErrors||0)+1
        intrusions++
      }
    }
  }
  let run=0, correct=0, prev=-2
  for(const [i,r] of ref.entries()){
    silence(r[0])
    through=Math.max(through,end(r))
    if(i && r[0]-end(ref[i-1])>=rest)run=correct=0
    const poly=r[0]<stop-pad || (i&&simultaneous(ref[i-1],r)) || (i+1<ref.length&&simultaneous(r,ref[i+1]))
    stop=Math.max(stop,end(r))
    if(poly){run=correct=0;continue}
    const j=draftIndex.get(indices.get(r))
    correct=j===undefined?0:j===prev+1?correct+1:1
    prev=j??-2
    if(++run>=4){
      total++
      if(correct>=4)hits++
    }
  }
  silence(bars.at(-1),true)
  return {hits,total,intrusions,rests}

}

const markup=`
<div class="tc-top">
  <div class="tc-info"><div class="tc-tag">听谱　/　小提琴对照</div><h1 data-c="title"></h1><small data-c="subtitle"></small></div>
  <div class="tc-plan"><select data-c="setting" aria-label="对照方案"></select>
    <div class="tc-stat" aria-live="polite"><span>与参考吻合<b data-c="count"></b></span><span>参考音覆盖率<b data-c="recall"></b></span><span>生成音匹配率<b data-c="prec"></b></span></div>
    <div class="tc-phrase" data-c="phrases" aria-live="polite">
      <span title="顺序、音高和起音都对，四音间没有多写音符">连续四音 <b data-c="four"></b></span>
      <span title="参考谱长休止中多写的起音">休止误入 <b data-c="intrusions"></b></span>
    </div>
  </div>
</div>
<div class="tc-nav">
  <div class="tc-row" data-c="shortcuts"></div>
  <div class="tc-row">
    <button type="button" data-c="prev" aria-label="上一小节">←</button>
    <label>第 <input data-c="bar" type="number" min="1" aria-label="小节号"> 小节</label>
    <button type="button" data-c="next" aria-label="下一小节">→</button>
  </div>
</div>
<article>
  <div class="tc-row tc-local">
    <h2 data-c="barTitle"></h2><span class="tc-muted" data-c="time"></span>
    <span class="tc-metric" data-c="local" aria-live="polite"></span>
    <button type="button" data-c="mark"></button>
  </div>
  <div class="tc-row tc-photo" data-c="photo" hidden>
    <label>原谱图片<select data-c="photoPage" aria-label="原谱图片页码"></select></label>
    <button type="button" data-c="expand">展开全页</button>
    <small>请手动翻页核对原图</small>
  </div>
  <div class="tc-sheetbox" data-c="sheetBox"></div>
  <div class="tc-controls">
    <button type="button" data-c="play">▶ 播放本小节</button>
    <div class="tc-tabs" role="group" aria-label="试听来源">
      <button type="button" data-track="0">原曲</button><button type="button" data-track="1">小提琴专提</button>
      <button type="button" data-track="2">参考谱音高</button><button type="button" data-track="3">草谱音高</button>
    </div>
    <label><input type="checkbox" data-c="loop"> 循环</label>
    <select data-c="speed" aria-label="试听速度"><option value="1">原速</option><option value=".75">0.75×</option><option value=".5">0.5×</option></select>
  </div>
  <div class="tc-sheetbox"><svg data-c="plot" role="img" aria-label="参考谱和草谱逐音对照"></svg></div>
  <div class="tc-key"><span style="--c:#216b5a">音高与起音吻合</span><span style="--c:#af4f26">参考谱有，草谱未匹配</span><span style="--c:#6056a4">草谱多出的起音</span><span style="--c:#b6c2c3">上小节延续</span></div>
  <p data-c="hint"></p>
  <p role="alert" data-c="problem" hidden></p>
</article>
<div class="tc-atlas">
  <div class="tc-row"><h2>全曲定位</h2><div class="tc-key"><span style="--c:#276e5d">全部匹配</span><span style="--c:#deebe2">至少一半</span><span style="--c:#f3d6c5">不足一半</span><span style="--c:#dfe3df">无新起音</span></div>
    <button type="button" data-c="marked"></button>
    <button type="button" data-c="csv">导出逐小节 CSV</button>
  </div>
  <div data-c="map"></div>
</div>
<details><summary>对照口径与限制</summary>
  <p data-c="source"></p>
  <p>按相同音高（含八度）、起音相差不超过 60 毫秒一对一匹配。单音匹配不计时值。覆盖率指参考谱里有多少音被找到，匹配率指草谱里有多少音与参考吻合。全曲定位按每小节的参考音覆盖率着色。</p>
  <p>已匹配的音统一归入对应参考音的小节。首尾超出参考时间范围的草谱音计入首末小节。若两份谱的速度、起点、调性或反复不同，请先校对版本和时间轴。</p>
  <p>参考谱与草谱用合成音试听。小提琴专提是从混音中估算的音轨，可能存在残音或漏音。标记便于回听，不会自动训练模型。</p>
  <div data-c="phraseHelp">
    <p>连续四音按参考谱逐音滑动统计，可跨小节。分子是连续四个音都匹配且顺序相同、中间没插音的组数，分母是可比组数。跳过双音（相邻起音相距不超过 25 毫秒或重叠超过 60 毫秒），遇到至少半秒的休止重新计组。</p>
    <p>休止误入统计参考谱起止范围内、至少半秒的休止中多出的起音。已延续的音不算休止，紧邻参考音起止点 60 毫秒内不计。没有可比组或长休止时显示「—」。</p>
  </div>
</details>`

const arenaTips={
  9:'第三个参考音是 B4。可对照原曲核对草谱中的八度和随后的滑音。',
  13:'参考谱中有两个低音 E4。自动版将前面的 B4 拉长，略过了这两次起音。',
  20:'先休止一个八分音符，再奏出七个音。这里适合核对旋律的进入位置。',
  35:'这个长音跨越第 35–36 小节。把相连的同音合成一次起音，便于检查长音是否被拆开。',
  59:'前两拍的八个十六分音符，单音约 85 毫秒。自动版的最短记谱单位约 170 毫秒。可切换到 176 BPM 比较。',
  67:'这里与第 59、69 小节采用相同的快弓音型，可以比较不同伴奏下的结果。',
  69:'这里与第 59、67 小节采用相同的快弓音型，可以比较不同伴奏下的结果。',
  111:'七组低音双音。专提轨可能削弱低声部，当前小提琴模式同一时刻只记一个音。',
  119:'七组双音。自动版保留了上方的七个音，漏掉了全部下方音。切换两种谱面试听音程差异。',
  125:'参考谱是整小节持续的 B5，留意草谱是否将同一音高分成多次起音。'
}
function hintFor(b){
  const issue=b.missing.find(r=>b.extra.some(d=>Math.abs(r[2]-d[2])===12 && Math.abs(r[0]-d[0])<=tolerance+epsilon))
  if(issue){
    const other=b.extra.find(d=>Math.abs(issue[2]-d[2])===12 && Math.abs(issue[0]-d[0])<=tolerance+epsilon)
    return '注意八度。参考谱 '+pitchName(issue[2])+' 附近，草谱记成了 '+pitchName(other[2])+'。'
  }
  if(b.missing.length){
    const split=b.missing.find(r=>b.draft.some(d=>d[2]===r[2]&&d[0]<r[0]-.065&&d[0]+d[1]>r[0]+.025))
    if(split)return '留意 '+pitchName(split[2])+' 的重复起音。这里草谱中的长音跨过了谱面上的新起音，建议放慢对照。'
  }
  if(!b.ref.length && b.extra.length) return '参考谱本小节没有新起音，草谱多了 '+b.extra.length+' 个音。可对照原音判断是否混入伴奏。'
  if(!b.ref.length) return '本小节没有新的起音。可试听上一小节延续的音。'
  if(!b.extra.length && !b.missing.length) return '本小节音高和起音全部吻合。可切换两份谱的合成音，继续核对音长。'
  return '参考谱有 '+b.ref.length+' 个新音，草谱生成 '+b.draft.length+' 个。未匹配的参考音 '+b.missing.length+' 个，草谱多出的音 '+b.extra.length+' 个。'
}
function drawChart(svg,bucket,result,start,end,beats) {
  const x=t=>105+800*clamp((t-start)/(end-start),0,1)
  const ticks=clamp(Math.round(beats||4),1,32)
  let y=28, marks=''
  for(const key of result.ref.length ? ['ref','draft'] : ['draft']){
    const carry=result[key].filter(n=>n[0]<start-epsilon && n[0]+n[1]>start+epsilon && !bucket[key].includes(n))
    // Extra attacks outside the reference timeline count in the totals, but
    // their rectangles must not stack indefinitely at the edge of the chart.
    const lane=carry.concat(bucket[key].filter(n=>n[3]||(n[0]<end&&n[0]+n[1]>start))).sort(byTime)
    const ends=[]
    marks+='<text x="3" y="'+(y+21)+'" font-size="15" fill="#314643">'+(key==='ref'?'参考谱':'听谱草稿')+'</text>'
    if(!lane.length) marks+='<text x="122" y="'+(y+21)+'" fill="#84918b">休止</text>'
    for(const n of lane){
      const [t,len,pitch,hit]=n
      const prior=carry.includes(n), left=Math.min(899,x(t)), right=Math.max(left+6,x(t+len)-3)
      let line=ends.findIndex(pos=>pos<=left)
      if(line<0)line=ends.length
      ends[line]=right
      const top=y+30*line,w=right-left
      const color=prior?'#b6c2c3':!result.ref.length?'#486c8f':hit?'#216b5a':key==='draft'?'#6056a4':'#af4f26'
      marks+='<g><title>'+pitchName(pitch)+' · '+clock(t)+' · '+Math.round(len*1000)+' ms</title><rect x="'+left+'" y="'+top+'" width="'+w+'" height="27" rx="4" fill="'+color+'"/>'
      if(w>=18)marks+='<text x="'+(left+w/2)+'" y="'+(top+18)+'" text-anchor="middle" fill="'+(prior?'#203432':'white')+'" font-size="'+(w<34?10:13)+'">'+pitchName(pitch)+'</text>'
      marks+='</g>'
    }
    y+=Math.max(2,ends.length)*30+9
  }
  let grid=''
  for(let k=0;k<=ticks*4;k++){
    const left=105+200*k/ticks
    if(ticks<=12||k%4===0) grid+='<path d="M'+left+' 23V'+(y-5)+'" stroke="'+(k%4?'#e6ebe9':'#acc0be')+'"/>'
    if(k%4===0&&k<ticks*4) grid+='<text x="'+(left+4)+'" y="15" font-size="12" fill="#617572">'+(ticks>12?1+k/4:'第 '+(1+k/4)+' 拍')+'</text>'
  }
  svg.setAttribute('viewBox','0 0 920 '+(y+4))
  svg.innerHTML=grid+marks+'<path data-c="cursor" d="M105 23V'+(y-5)+'" stroke="#e5a121" stroke-width="3" visibility="hidden"/>'
}
function downloadCsv(data,result,variant,marks){
  const names=rows=>rows.map(n=>pitchName(n[2])).join(' ')
  const csv=[['小节','起始秒','结束秒','参考音数','草谱音数','匹配数','覆盖率','匹配率','参考音高','草谱音高','未匹配的参考音','多出的草谱音','标记复习','方案','休止误入']]
  for(const [i,b] of result.buckets.entries()){
    csv.push([i+1,data.bars[i].toFixed(4),data.bars[i+1].toFixed(4),b.ref.length,b.draft.length,b.hits,
      percent(b.hits,b.ref.length),percent(b.hits,b.draft.length),names(b.ref),names(b.draft),names(b.missing),names(b.extra),marks.has(i+1)?'是':'','方案 '+(variant+1)+' · '+data.variants[variant].name,result.phrases?.rests?(b.restErrors||0):''])
  }
  if(!result.ref.length) for(const [i,row] of csv.entries()) csv[i]=[0,1,2,4,9,12,13].map(k=>row[k])
  const text=csv.map(row=>row.map(s=>'"'+String(s).replaceAll('"','""')+'"').join(',')).join('\r\n')
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff',text],{type:'text/csv;charset=utf-8;'}))
  a.download=(data.title||'听谱').replace(/[<>:"/\\|?*]/g,'_').slice(0,90)+'-方案'+(variant+1)+'-逐小节对照.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}

export function mountComparison(root,data,options={}) {
  const {bars,ref,variants,arena,images=[],audio=[]}=data
  const count=bars.length-1, marks=new Set((options.marks||[]).filter(i=>Number.isInteger(i)&&i>0&&i<=count))
  let bar=clamp(Math.round(+options.bar||(arena?119:1)),1,count)
  let variant=clamp(Math.trunc(+options.variant||0),0,variants.length-1)
  let result,playing=false,disposed=false,run=0,ctx,timer,frame,nodes=[]
  const media=[0,1].map(i=>{
    if(!audio[i])return null
    const a=new Audio()
    a.preload='metadata'
    a.src=audio[i]
    a.preservesPitch=true
    return a
  })
  const visual=!ref.length
  let track=data.recordingPair&&media[1]?1:media[0]?0:media[1]?1:visual?3:2
  root.classList.add('tp-compare')
  root.innerHTML=markup
  const $=key=>root.querySelector('[data-c="'+key+'"]')
  const tabs=[...root.querySelectorAll('[data-track]')]
  const map=$('map'), sheet=$('sheetBox')
  $('title').textContent=data.title
  $('subtitle').textContent=data.subtitle||count+' 小节'
  $('bar').max=count
  variants.forEach((v,i)=>$('setting').add(new Option(v.name,i)))
  $('setting').selectedIndex=variant
  $('source').textContent=arena?
    '参考谱按三页图片逐小节转录，延音线连接的同音合并，双音分别计数。首小节起点约为 '+bars[0].toFixed(3)+' 秒。已有草谱按 88 BPM 生成，另两版以 176 BPM 复测，详情见方案选择。':
    '以选定的参考谱为准，首小节起点约为 '+bars[0].toFixed(3)+' 秒。双音分别计数。谱面版本差异和时间对齐偏差也会影响结果。'

  if(data.recordingPair){
    tabs[1].textContent='小提琴版'
    $('source').nextElementSibling.nextElementSibling.nextElementSibling.textContent='小提琴版是提供的演奏录音。原曲按录音大致对齐，只供听辨。参考谱与草谱为合成音，时间和装饰音可能有偏差。'
  }
  if(visual){
    root.querySelector('.tc-stat').hidden=true
    $('phrases').hidden=$('phraseHelp').hidden=true
    for(const key of root.querySelectorAll('.tc-key'))key.hidden=true
    tabs[2].disabled=true
    tabs[2].title='原谱图片没有可试听的音高数据'
    $('source').textContent='当前为看图核对模式。原谱未提供可读音符，不统计覆盖率或匹配率。蓝色条表示草谱音高，灰色条表示上一小节的延音。'
    $('source').nextElementSibling.hidden=true
    $('source').nextElementSibling.nextElementSibling.hidden=true
    $('source').nextElementSibling.nextElementSibling.nextElementSibling.textContent='草谱音高由合成音播放。标记便于回听，不会自动训练模型。'
  }
  if(images.length && !data.pos?.length){
    $('photo').hidden=false
    const img=document.createElement('img')
    images.forEach((_,i)=>$('photoPage').add(new Option('第 '+(i+1)+' 页',i)))
    $('photoPage').onchange=()=>{
      const i=$('photoPage').selectedIndex
      img.src=images[i]
      img.alt='参考谱第 '+(i+1)+' 页'
      sheet.scrollTop=0
    }
    $('expand').onclick=()=>{
      const full=sheet.classList.toggle('tc-full')
      $('expand').textContent=full?'收起全页':'展开全页'
      $('expand').setAttribute('aria-expanded',String(full))
    }
    sheet.classList.add('tc-image')
    sheet.append(img)
    $('photoPage').onchange()
  }
  function paintSheet(){
    const pos=data.pos?.[bar-1]
    if(pos && images[pos[0]]){
      const [page,y,left,right]=pos.map(Number)
      if(!sheet.querySelector('[data-c="sheet"]'))sheet.innerHTML=`<svg data-c="sheet" role="img" aria-label="所选小节在参考谱中的位置"><image data-c="page" width="1279" height="1811"/><rect data-c="rect" fill="#8dc9ff" fill-opacity=".27" stroke="#28619b" stroke-width="2" rx="6"/></svg>`
      $('sheet').setAttribute('viewBox','65 '+(y-127)+' 1180 174')
      if($('page').dataset.n!==String(page)){
        $('page').setAttribute('href',images[page])
        $('page').dataset.n=String(page)
      }
      const rect=$('rect')
      rect.setAttribute('x',left)
      rect.setAttribute('y',y-103)
      rect.setAttribute('width',right-left)
      rect.setAttribute('height',130)
      sheet.scrollLeft=(left+right-150)/2260*sheet.scrollWidth-sheet.clientWidth/2
    }else if(!images.length && options.renderSheet){
      // Detach the old surface, even if its asynchronous renderer is still running.
      const slot=document.createElement('div')
      sheet.replaceChildren(slot)
      Promise.resolve().then(()=>options.renderSheet(slot,bar)).catch(()=>slot.textContent='此小节无法显示五线谱，请对照下方音高图。')
    }else if(data.pos?.length) sheet.replaceChildren()
  }
  function button(n,label){
    const el=document.createElement('button')
    el.type='button'
    el.textContent=label
    el.dataset.bar=n
    el.onclick=()=>go(n)
    return el
  }
  function summary(){
    result=compareNotes(ref,variants[variant].notes,bars)
    const {matched,buckets}=result
    $('count').textContent=matched+' / '+ref.length
    $('recall').textContent=percent(matched,ref.length)
    $('prec').textContent=percent(matched,result.draft.length)
    if(result.phrases){
      const {hits,total,intrusions,rests}=result.phrases
      $('four').textContent=total?hits+' / '+total:'—'
      $('intrusions').textContent=rests?intrusions+' 个':'—'
    }
    const jumps=visual?[[buckets.findIndex(b=>b.draft.length)+1,'首个乐句']]:arena?[[9,'八度'],[20,'完整乐句'],[35,'延音'],[59,'快弓'],[111,'低音双音'],[119,'高音双音']]:[
      [buckets.findIndex(b=>b.ref.length)+1,'首个乐句'],
      [buckets.findIndex(b=>b.missing.length)+1,'漏音'],
      [buckets.findIndex(b=>b.extra.length)+1,'多出的音'],
      [buckets.findIndex(b=>b.ref.length&&b.ref.length===b.hits&&!b.extra.length)+1,'完全吻合']
    ]
    const firstRest=buckets.findIndex(b=>b.restErrors)
    if(firstRest>=0)jumps.push([firstRest+1,'休止误入'])
    $('shortcuts').replaceChildren()
    for(const [n,name] of jumps)if(n>0&&n<=count)$('shortcuts').append(button(n,n+'　'+name))
    const frag=document.createDocumentFragment()
    for(const [i,b] of buckets.entries()){
      const btn=button(i+1,i+1), size=b.ref.length
      btn.title='第 '+(i+1)+' 小节 · '+(size?b.hits+' / '+size:'无新起音')+' · 草谱多出 '+b.extra.length+' 个音'
      if(visual)btn.title='第 '+(i+1)+' 小节 · 草谱 '+b.draft.length+' 个音'
      btn.className=!size?'tc-rest':b.hits===size?'tc-high':b.hits>=size/2?'tc-medium':'tc-low'
      btn.classList.toggle('tc-star',marks.has(i+1))
      frag.append(btn)
    }
    map.replaceChildren(frag)
  }
  function updateMark(){
    $('mark').setAttribute('aria-pressed',marks.has(bar))
    $('mark').textContent=marks.has(bar)?'★ 已标记':'☆ 标记复习'
    map.children[bar-1].classList.toggle('tc-star',marks.has(bar))
    $('marked').textContent='下一处标记（'+marks.size+'）'
    $('marked').disabled=!marks.size
  }
  function paint(){
    const start=bars[bar-1],end=bars[bar], b=result.buckets[bar-1], page=data.pos?.[bar-1]?.[0]
    $('barTitle').textContent='第 '+bar+' 小节'
    $('bar').value=bar
    $('time').textContent=(data.paper?.[bar-1]?'纸谱第 '+data.paper[bar-1]+' 小节　':'')+(page!=null?'参考谱第 '+(page+1)+' 页　·　':'')+clock(start)+' – '+clock(end)
    $('prev').disabled=bar===1
    $('next').disabled=bar===count
    map.querySelector('[aria-current]')?.removeAttribute('aria-current')
    map.children[bar-1].setAttribute('aria-current','true')
    for(const el of $('shortcuts').children)el.classList.toggle('tc-active',+el.dataset.bar===bar)
    $('local').textContent=visual?'草谱 '+b.draft.length+' 个音':b.ref.length?'匹配 '+b.hits+' / '+b.ref.length+' 个参考音':'参考谱无新起音'
    if(b.restErrors)$('local').textContent+='　休止误入 '+b.restErrors+' 个'
    $('problem').hidden=true
    updateMark()
    paintSheet()
    drawChart($('plot'),b,result,start,end,data.beats?.[bar-1]||4)
    $('hint').textContent=visual?'当前仅看图核对。蓝色条显示草谱音高，暂不计分。添加带音符的参考谱后可逐音匹配。':(arena&&arenaTips[bar])||hintFor(b)
    const outside=b.extra.filter(n=>n[0]<start-epsilon||n[0]>=end).length
    if(outside)$('hint').textContent+=' 其中 '+outside+' 个草谱起音在原谱时间范围外，计入首尾小节统计。请核对版本和起点。'
  }
  function go(n){
    if(disposed)return
    const resume=playing
    stop()
    bar=clamp(Math.round(+n||bar),1,count)
    paint()
    options.onChange?.(bar,variant)
    if(resume)play()
  }
  function stop(){
    run++
    playing=false
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    media.forEach(a=>a?.pause())
    for(const node of nodes)try{node.stop()}catch{}
    nodes=[]
    if(disposed)return
    $('play').textContent='▶ 播放本小节'
    $('cursor')?.setAttribute('visibility','hidden')
  }
  function synth(notes,start,end,speed){
    const origin=ctx.currentTime+.015
    for(const [t,dur,pitch] of notes){
      const from=Math.max(start,t), to=Math.min(end,t+dur)
      if(to-from<.004)continue
      const osc=ctx.createOscillator(), gain=ctx.createGain()
      const s=origin+(from-start)/speed, e=origin+(to-start)/speed
      osc.type='triangle'
      osc.frequency.value=440*2**((pitch-69)/12)
      gain.gain.setValueAtTime(.0001,s)
      gain.gain.linearRampToValueAtTime(.145,s+Math.min(.01,(e-s)/3))
      gain.gain.setValueAtTime(.145,Math.max(s+(e-s)*.7,e-.04))
      gain.gain.linearRampToValueAtTime(.0001,e)
      osc.connect(gain).connect(ctx.destination)
      osc.start(s)
      osc.stop(e)
      nodes.push(osc)
    }
    return origin
  }
  async function play(){
    if(disposed)return
    stop()
    const rev=run, speed=+$('speed').value, start=bars[bar-1], end=bars[bar], a=media[track]
    playing=true
    $('play').textContent='■ 停止'
    $('problem').hidden=true
    try{
      let now
      if(a){
        if(end<=0||(Number.isFinite(a.duration)&&a.duration<=start))throw Error()
        a.currentTime=Math.max(0,start)
        a.playbackRate=speed
        await a.play()
        if(rev!==run)return
        if(a.duration<=start)throw Error()
        now=()=>a.currentTime
      }else{
        ctx??=new AudioContext()
        await ctx.resume()
        if(rev!==run)return
        const origin=synth(track===2?result.ref:result.draft,start,end,speed)
        now=()=>start+(ctx.currentTime-origin)*speed
      }
      const cursor=$('cursor')
      cursor.setAttribute('visibility','visible')
      function finish(){
        if(rev!==run)return
        stop()
        if($('loop').checked)play()
      }
      function draw(){
        if(rev!==run)return
        const t=now()
        if(t>=end||a?.ended)return finish()
        cursor.setAttribute('transform','translate('+(800*clamp((t-start)/(end-start),0,1))+' 0)')
        frame=requestAnimationFrame(draw)
      }
      timer=setTimeout(finish,Math.max(0,(end-now())*1000/speed))
      draw()
    }catch{
      if(rev===run){
        stop()
        $('problem').textContent='当前音频无法播放或本小节超出录音范围。可以切到参考谱音高或草谱音高继续核对。'
        $('problem').hidden=false
      }
    }
  }
  function chooseTrack(i){
    track=i
    tabs.forEach((el,n)=>el.setAttribute('aria-pressed',n===i))
    if(playing)play()
  }
  tabs.forEach((el,n)=>{
    if(n<2&&!media[n]){
      el.disabled=true
      el.title='本样本未提供这条音轨'
    }
    el.onclick=()=>chooseTrack(n)
  })
  $('prev').onclick=()=>go(bar-1)
  $('next').onclick=()=>go(bar+1)
  $('bar').onchange=()=>go($('bar').value)
  $('setting').onchange=()=>{variant=$('setting').selectedIndex; summary(); go(bar)}
  $('play').onclick=()=>playing?stop():play()
  $('speed').onchange=()=>{if(playing)play()}
  $('mark').onclick=()=>{
    if(marks.has(bar))marks.delete(bar)
    else marks.add(bar)
    updateMark()
    options.onMark?.([...marks].sort((a,b)=>a-b))
  }
  $('marked').onclick=()=>{
    const list=[...marks].sort((a,b)=>a-b)
    go(list.find(n=>n>bar)||list[0])
  }
  $('csv').onclick=()=>downloadCsv(data,result,variant,marks)
  function destroy(){
    if(disposed)return
    stop()
    disposed=true
    ctx?.close()
    for(const a of media)if(a){a.removeAttribute('src');a.load()}
    root.classList.remove('tp-compare')
    root.replaceChildren()
  }
  chooseTrack(track)
  summary()
  paint()
  return {destroy,stop,go}
}

