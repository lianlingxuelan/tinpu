"""Local score generation. One unit is a sixteenth note."""
import math
import re

SR = 22050
LIMIT = 600
KEY = re.compile(r'^[A-G][#b]?$')
def arrange_notes(raw, origin, unit, step, violin=False, bass=False):
    candidates = {}
    for start, end, midi, quality in raw:
        p = int(round(midi))
        if p<21 or p>108 or end-start<0.035: continue
        if violin:
            while p<55: p+=12
            while p>88: p-=12
        onset = max(0,round((start-origin)/unit/step)*step)
        release = max(onset+step,round((end-origin)/unit/step)*step)
        weight=(float(quality)+.15)*(min(.35,end-start)+.02)
        if onset not in candidates or weight>candidates[onset][0]:
            candidates[onset]=(weight,[int(onset),int(release-onset),p,round(max(0,min(1,float(quality))),3)])
    arr=[]
    for onset in sorted(candidates):
        note=candidates[onset][1]
        if arr:
            prev=arr[-1]
            gap=onset-prev[0]-prev[1]
            if gap<0 or (not bass and gap==1 and step==1 and prev[1]>=2):
                prev[1]=onset-prev[0]
        arr.append(note)
    return arr

def harmony(ch,prev):
    m=re.fullmatch(r'([A-G])([#b]?)(m?)',ch)
    if not m:return None
    root=('C D EF G A B'.index(m[1])+{'#':1,'b':-1,'':0}[m[2]])%12
    third=(root+(3 if m[3] else 4))%12
    return min((n for n in range(50,66) if n%12 in (third,(root+7)%12)),key=lambda n: abs(n-prev)+(n%12!=third)*3.5+.17*abs(n-57))

def make_score(x,options,progress,mix=None):
    import numpy as np
    import rhythm,melody
    from phrase import check_target, active_length, finish
    target=check_target(options,mix)
    if not (SR*.65<=len(x)<=SR*LIMIT):raise ValueError('请选择 0.65 秒至 10 分钟的音频。')
    if not np.isfinite(x).all() or np.max(abs(x))<0.0001:raise ValueError('没有检测到声音，请换一段有清晰旋律的录音。')
    skipped=0
    if target:
        if abs(len(x)-len(mix))>2 or not np.isfinite(mix).all():
            raise ValueError('目标声部和原曲不匹配，请重新分轨。')
        n=active_length(mix,SR)
        if n<len(mix):
            skipped=round((len(mix)-n)/SR)
            x,mix=x[:n],mix[:n]
    bpm,mode,meter=options['bpm'],options['mode'],options['meter']
    step=options['step']
    if mode not in ('violin','melody','ensemble') or step not in (1,2) or meter not in (2,3,4):raise ValueError('参数有误。')
    if bpm is not None and not 40<=bpm<=240:raise ValueError('请将速度设在 40 至 240 BPM 之间。')
    x=np.clip(x,-1,1).astype(np.float32)
    progress(.07,'定位节拍和低音')
    # Use the original mix for tempo, chords and phase even when the
    # transcribed part has no percussion or begins with a long rest.
    r=rhythm.analyze(x if mix is None else mix,SR,bpm=bpm,meter=meter)
    stem=options.get('inputStem','mix')
    bass=stem=='bass' and mode=='melody'
    if mix is not None and np.max(abs(x))<.001:
        raise ValueError('这个声部的信号太弱，请先切换分轨试听。')
    label={'singing':'跟踪演唱旋律','instrument':'跟踪小提琴乐句'}.get(target,'识别旋律音高')
    progress(.22,label)
    def tracking(q):
        message='对照原曲检查串音' if target and .69<=q<.81 else label
        progress(.22+.69*max(0,min(1,float(q))),message)
    raw=melody.detect(x,SR,mode="bass" if bass else mode,progress=tracking,focus=target,mix=mix)
    if target and not raw:
        raise ValueError('没有检测到清晰的'+('演唱旋律' if target=='singing' else '小提琴旋律')+'，请试听分轨或换用其他目标。')
    if not raw:raise ValueError('没有识别出足够清晰的旋律，请尝试人声或独奏录音。')
    if target:
        raw,info=finish(raw,target)
    progress(.93,'整理节奏与小节')
    bpm=float(bpm or r['bpm'])
    unit=15/bpm
    bar=meter*4
    offset=max(0,float(r['offset']))
    # If the clock lands far into a track, maintain alignment including long rests.
    initial=min(raw[0][0],r['bass'][0][0] if mode=='ensemble' and r['bass'] else raw[0][0])
    while offset-initial>bar*unit-.5*unit*step:offset-=bar*unit
    pickup=max(0,min(bar-step,round((offset-initial)/unit/step)*step))
    origin=offset-pickup*unit
    # The violin decoder already restricts candidates to MIDI 55..101.
    # Only apply the old E6 ceiling when selected for a mix.
    high=mode=='violin' and (bool(target) or stem=='violin' or options.get('highPositions',True) is True)
    main=arrange_notes(raw,origin,unit,step,violin=(mode=='violin' and not high))
    if not main:raise ValueError('旋律过于零碎，请尝试更清晰的片段。')
    bows=mode=='violin' and target!='singing' and options.get('shortBows',True) is True
    if bows:
        from strings_mix import refine
        progress(.94,'核对泛音和短弓起音')
        main=refine(x,main,origin,unit,pickup)
    tracks=[dict(name={'violin':'小提琴','melody':'主旋律','ensemble':'旋律'}[mode],program=1 if mode=='melody' else 41,clef='F' if mode!='violin' and np.median([n[2] for n in main])<57 else 'G',notes=main)]
    if mode=='melody' and stem in ('bass','guitar','piano','vocals'):
        label,program={'bass':('贝斯',34),'guitar':('吉他',25),'piano':('钢琴旋律',1),'vocals':('人声',54)}[stem]
        tracks[0].update(name=label,program=program)
    if target=='singing':
        tracks[0]['name']='小提琴（演唱旋律）'
    total=max(main[-1][0]+main[-1][1], round((len(x)/SR-origin)/unit)-max(1,step))
    if mode=='ensemble':
        bn=arrange_notes(r['bass'],origin,unit,2,bass=True)
        if bn:total=max(total,bn[-1][0]+bn[-1][1])
    bars=max(1,math.ceil((total-pickup)/bar))
    chs=[str(c) if re.fullmatch('[A-G][b#]?m?',str(c)) else '' for c in r['chords'][:bars]]
    chs+=['']*(bars-len(chs))
    if mode=='ensemble':
        upper=[];p=58
        for i,ch in enumerate(chs):
            mid=harmony(ch,p)
            if mid is not None:
                p=mid
                upper.append([i*bar+pickup,bar,int(mid),.5])
        if upper:tracks.append(dict(name='中提琴（配写）',program=42,clef='C',notes=upper))
        if bn:tracks.append(dict(name='低音',program=43,clef='F',notes=bn))
    def plain(t):return ''.join(c for c in t if c.isprintable()).strip()
    review=None
    if mode=='violin' and stem=='mix':
        from violin_review import suggest
        progress(.965,'标记小提琴重点回听位置')
        review=suggest(x,raw,main,origin,unit,step)
    result=dict(review=review,highPositions=high,title=plain(str(options['title']))[:80] or '未命名乐谱',bpm=bpm,meter=meter,key=str(r['key']),minor=bool(r['minor']),pickup=pickup,chords=chs,tracks=tracks,length=int(pickup+bars*bar),origin=round(origin,5),mode=mode,shortBows=bows,inputStem=stem)
    if target:
        result.update(melodyTarget=target, melodyInfo=info)
        if skipped: result['skippedPad']=skipped
    return result

def check(s):
    def need(v):
        if not v:raise ValueError('乐谱数据有误，请重新分析音频。')
    need(isinstance(s,dict) and isinstance(s.get('title'),str) and len(s['title'])<=100)
    need(30<=s['bpm']<=300 and type(s['meter']) is int and s['meter'] in (2,3,4))
    need(KEY.fullmatch(s['key']) and isinstance(s['minor'],bool))
    size=s['meter']*4
    need(type(s['pickup']) is int and 0<=s['pickup']<size and type(s['length']) is int and 0<s['length']<=12500 and (s['length']-s['pickup'])%size==0)
    need(len(s['chords'])<=1600 and all(re.fullmatch(r'(?:[A-G][b#]?m?)?',c) for c in s['chords']))
    need(1<=len(s['tracks'])<=15)
    for t in s['tracks']:
        need(t['clef'] in ['G','C','F'] and len(t['name'])<64 and 1<=t['program']<=128)
        end=0
        for a,d,p,c in t['notes']:
            need(all(type(i) is int for i in (a,d,p)) and a>=end and d>0 and 21<=p<=108 and a+d<=s['length'])
            end=a+d
    return s

