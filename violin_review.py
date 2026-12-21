"""Non-destructive review hints for the existing monophonic violin decoder."""
from functools import lru_cache
from pathlib import Path
import numpy as np
from scipy.fft import rfft
SR=22050

def features(x,events):
    # Short spectrum snapshots across each note, with 7 harmonics and local sidebands.
    step=441
    frames=np.lib.stride_tricks.sliding_window_view(np.pad(x,(1024,1024)),2048)[::step]
    fft=np.empty((len(frames),2049),dtype=np.float32)
    w=np.hanning(2048).astype('f')
    for i in range(0,len(frames),256):
        fft[i:i+256]=np.abs(rfft(frames[i:i+256]*w,4096,workers=1))
    middle=np.median(np.linalg.norm(fft,axis=1))+1e-5
    cols=[]
    for i,(start,end,midi,confidence) in enumerate(events):
        lo=min(len(fft)-1,max(0,round(50*start))); hi=max(lo+1,round(50*end))
        mag=fft[lo:hi]+1e-6
        amp=np.linalg.norm(mag,axis=1)
        freq=440*2**((midi-69)/12)
        def band(h,detune=0):
            center=freq*h*(4096/SR)*2**(detune/12)
            if center>=2048:return np.full(len(mag),1e-6)
            r=max(1,center*.022)
            return mag[:,max(1,round(center-r)):min(2049,round(center+r)+1)].max(axis=1)
        hs=np.stack([band(h) for h in range(1,8)],axis=1)
        sides=np.stack([np.maximum(band(h,1),band(h,-1)) for h in range(1,6)],axis=1)
        rel=hs/(amp[:,None]+1e-6)
        focus=hs[:,:5]/(sides+hs[:,:5]+1e-6)
        hsum=hs.sum(axis=1)
        prev=events[i-1] if i else [0,start,midi,0]
        nxt=events[i+1] if i+1<len(events) else [end,end,midi,0]
        c=[midi,confidence,end-start,start-prev[1],nxt[0]-end,abs(midi-prev[2]),abs(nxt[2]-midi),
           prev[3],nxt[3],float(prev[2]==midi),float(nxt[2]==midi),amp.mean()/middle,amp.std()/amp.mean(),
           (np.linalg.norm(fft[max(0,lo-2)])+1e-6)/amp.mean(),hsum[-1]/hsum[0],hsum.max()/hsum.mean(),
           hsum.std()/hsum.mean(),np.mean(np.linalg.norm(rel,axis=1)),np.mean(hs[:,2:].sum(axis=1)/hsum),
           np.mean(hs[:,1::2].sum(axis=1)/hsum)]
        c+=list(rel.mean(axis=0))+list(rel.std(axis=0))+list(focus.mean(axis=0))
        c+=[np.mean(band(h)/amp) for h in [.5,1/3,1.5,2.5]]
        c+=[np.mean(np.linalg.norm(mag[:,l:r],axis=1)/amp) for l,r in [(1,36),(36,93),(93,185),(185,370),(370,743),(743,2049)]]
        cols.append(c)
    return np.asarray(cols,dtype='f')


@lru_cache(maxsize=1)
def _weights():
    with np.load(Path(__file__).resolve().parent/'models'/'review-v2.npz',allow_pickle=False) as f:
        return tuple(f[k] for k in ['roots','left','right','features','cut','values'])

def probability(x):
    roots,left,right,columns,cut,values=_weights()
    ids=np.arange(len(x))
    out=np.zeros(len(x))
    for root in roots:
        at=np.full(len(x),root,dtype=np.int32)
        for _ in range(13):
            col=columns[at]
            if (col<0).all():break
            nxt=np.where(x[ids,col]<=cut[at],left[at],right[at])
            at=np.where(col<0,at,nxt)
        out+=values[at]
    return out/len(roots)

def suggest(x,raw,main,origin,unit,step):
    e=np.asarray(raw,dtype=float)
    p=probability(features(x,e))
    # Keep the same winning candidate as arrange_notes. Ignore new post-processing
    # attacks; the model has only seen events returned by melody.detect.
    selected={}
    for i,(a,b,key,q) in enumerate(e):
        if b-a<.035 or not 21<=round(key)<=108:continue
        u=max(0,round((a-origin)/unit/step)*step)
        weight=(q+.15)*(min(.35,b-a)+.02)
        if u not in selected or selected[u][0]<weight:selected[u]=(weight,i)
    rank=[(float(p[selected[u][1]]),u,key) for u,d,key,q in main if u in selected]
    count=max(1,round(.2*len(rank)))
    return dict(version=2,flags=[[u,key] for _,u,key in sorted(sorted(rank)[:count],key=lambda row:row[1])],checked=[])
