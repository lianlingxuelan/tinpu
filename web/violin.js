import {scoreFollower} from './follow.js'

// Normalized autocorrelation, selecting the first strong local maximum.
export function pitch(samples,rate,upper=1150){
  const n=samples.length>>1
  let power=0,mean=0
  for(const x of samples)mean+=x
  mean/=samples.length
  for(const x of samples)power+=(x-mean)**2
  if(power/samples.length<0.000016)return 0
  const end=Math.min(n-1,Math.ceil(rate/155))
  const r=new Float32Array(end+1)
  let peak=0
  for(let lag=Math.floor(rate/upper);lag<=end;lag++){
    let sum=0,energy=0
    for(let i=0;i<n;i++){
      const a=samples[i]-mean,b=samples[i+lag]-mean
      sum+=a*b
      energy+=a*a+b*b
    }
    r[lag]=2*sum/(energy||1)
    peak=Math.max(peak,r[lag])
  }
  for(let i=Math.floor(rate/upper)+1;i<end;i++){
    const a=r[i-1],b=r[i],c=r[i+1]
    if(b>=Math.max(.78,peak*.94)&&a<b&&b>=c)return rate/(i+.5*(a-c)/(a-2*b+c))
  }
  return null
}
export const strings={G3:55,D4:62,A4:69,E5:76}
export function tune(hz,a4,choice){
  const midi=69+12*Math.log2(hz/a4)
  const name=strings[choice]?choice:Object.keys(strings).sort((a,b)=>Math.abs(midi-strings[a])-Math.abs(midi-strings[b]))[0]
  return {name,cents:Math.round((midi-strings[name])*100)}
}
export const phrase=['GDAE','EADG','GGDD','AAEE','GD-A','EA-D','DAED','G-D-'].join('')
export function verdict(note,samples){
  if(samples.length<2)return '未检测'
  const sounds=samples.filter(x=>x!=='silent')
  if(note==='-')return sounds.length<=samples.length*.2?'休止正确':'休止有声'
  if(!sounds.length)return '漏音'
  if(sounds.filter(x=>x!==null&&Math.abs(x)<=35).length>=samples.length*.45)return '命中'
  return '音高待复核'
}
export function setupViolin(root,metro,tempo,turn){
  const get=id=>root.querySelector('#'+id)
  const box=get('vn')
  box.innerHTML=`<h2>小提琴调音</h2>
    <div class="strings">${['自动',...Object.keys(strings)].map(n=>'<button>'+n+'</button>').join('')}</div>
    <label>基准 A4 <input id="a4" type="number" min="415" max="466" value="440"> Hz</label>
    <strong id="pitch">等待琴声</strong><div class="scale"><b></b></div>
    <div class="limits"><span>偏低</span><span>音准</span><span>偏高</span></div>
    <button class="primary" id="listen">开始调音</button>
    <h2>实时跟练</h2>
    <select id="followMode" aria-label="跟练内容"><option disabled value="score">当前乐谱</option><option selected value="open">空弦跟练 · 8 小节</option></select>
    <p id="scoreWarning" hidden></p>
    <div id="scoreSettings" hidden>
      <label>声部<select id="followPart"></select></label>
      <div><label>从<input id="firstBar" type="number" min="1" step="1" inputmode="numeric" aria-label="起始小节"></label>
      <label>到<input id="lastBar" type="number" min="1" step="1" inputmode="numeric" aria-label="结束小节">小节</label></div>
      <p id="scoreNote"></p>
    </div>
    <div id="openStrings"><p>每拍一音，横线休止。先听四拍预备，建议戴耳机。使用上方节拍器的速度。</p>
    <div class="phrase">${[...phrase].map(n=>'<span>'+n+'</span>').join('')}</div></div>
    <p role="status" id="feedback">先开启调音，再开始跟练。</p>
    <div class="follow"><button id="follow" class="outline">开启麦克风</button><button id="restart" disabled>重来</button></div>`
  const cells=[...box.querySelectorAll('.phrase span')]
  let beatStart=0,choice='自动',ref=440,last=0,active=false,session=false,step=-4,paused=false,resume=0,samples=[],results=[]
  const listen=get('listen'),follow=get('follow'),restart=get('restart'),feedback=get('feedback')
  const lock=b=>{for(const id of ['prMeter','prPlay','a4','prOpen','prSample','prEditor','followMode'])get(id).disabled=b}
  const score=scoreFollower({root,metro,tempo,turn,verdict,lock})
  const controls=[...box.querySelectorAll('.strings button')]
  for(const button of controls)button.onclick=()=>{
    choice=button.textContent
    controls.forEach(b=>b.setAttribute('aria-pressed',String(button===b)))
  }
  controls[0].click()
  get('a4').onchange=e=>{ref=Math.min(466,Math.max(415,Math.round(+e.target.value||440)));e.target.value=ref}
  listen.onclick=async()=>{
    if(!active)feedback.textContent='请允许麦克风访问，开启后再点开始跟练。'
    await get('prMic').onclick()
    if(!active)feedback.textContent=get('prMicStatus').textContent
  }
  function finish(text){
    if(session){session=false;metro.stop()}
    paused=false;lock(false);restart.disabled=true
    follow.textContent='开始跟练';feedback.textContent=text
    cells.forEach(c=>c.classList.remove('now'))
  }
  function pause(){
    if(!session||paused)return
    paused=true;resume=Math.max(0,step-step%4);metro.stop()
    follow.textContent='继续';feedback.textContent='已暂停，继续时从本小节重拉。'
  }
  follow.onclick=async()=>{
    if(!active)return listen.onclick()
    if(score.selected())return score.start()
    if(session&&!paused)return pause()
    if(!session){resume=0;metro.stop()}
    results.length=resume
    cells.slice(resume).forEach(c=>{c.className='';c.removeAttribute('title')})
    session=true;paused=false;step=-5;samples=[]
    lock(true);restart.disabled=false;follow.textContent='暂停跟练'
    tempo(+get('prBpm').value,4)
    try{await metro.start(+get('prBpm').value,4)}catch(e){finish(e.message)}
  }
  restart.onclick=()=>{score.finish();finish('');follow.click()}
  return {
    setBook:score.setBook,
    status(on,message){
      active=on;listen.textContent=on?'停止调音':'开始调音'
      if(!on){
        score.finish()
        finish(message||'先开启调音，再开始跟练。')
        follow.textContent='开启麦克风'
        get('pitch').textContent='等待琴声';box.querySelector('.scale b').style.left='50%'
      }else{follow.textContent='开始跟练';feedback.textContent='拉一根空弦，或点开始跟练。'}
    },
    interrupted(){score.pause();pause()},
    beat(){
      if(!session||paused)return
      if(step>=0){
        const result=verdict(phrase[step],samples)
        results.push(result)
        const c=cells[step]
        c.className=['命中','休止正确'].includes(result)?'good':'miss'
        c.title=result
        feedback.textContent='第 '+(1+Math.floor(step/4))+' 小节 · 第 '+(step%4+1)+' 拍　'+result
      }
      step=step===-1?resume:step+1;samples=[]
      if(step<0){feedback.textContent='预备　'+(-step);return}
      if(step===phrase.length){
        const count=s=>results.filter(x=>x===s).length
        finish('命中 '+count('命中')+' / '+phrase.replaceAll('-','').length+' 音，漏音 '+count('漏音')+'，休止正确 '+count('休止正确')+' / 4。')
        return
      }
      beatStart=performance.now();cells[step].className='now'
    },
    sample(data,rate){
      const now=performance.now()
      if(now-last<32)return
      last=now
      const hz=pitch(data,rate,score.selected()?2300:1150)
      const guided=score.sample(hz,ref)
      const target=session&&!paused&&step>=0?phrase[step]:null
      const label=Object.keys(strings).find(n=>n[0]===target)
      const result=hz?guided||tune(hz,ref,label||choice):null
      if(target&&now-beatStart>=Math.min(120,metro.period*420))samples.push(result?result.cents:hz===0?'silent':null)
      const c=result?.cents||0
      get('pitch').textContent=result?result.name+' · '+hz.toFixed(1)+' Hz · '+(Math.abs(c)<=5?'音准':(c>0?'偏高 ':'偏低 ')+Math.abs(c)+' 音分'):hz===0?'等待琴声':'音高不稳定'
      box.querySelector('.scale b').style.left=Math.max(1,Math.min(99,50+c))+'%'
    }
  }
}
