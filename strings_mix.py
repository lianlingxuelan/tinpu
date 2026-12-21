"""Upper-string candidate tracking on the audio and neural pitch grid."""
import numpy as np
from scipy.ndimage import maximum_filter1d, uniform_filter1d
SR=22050
HOP=256
KEYS=np.arange(55,102)
def overtones(x,L):
    fft=4096
    win=np.hanning(2048).astype('f')
    samples=np.lib.stride_tricks.sliding_window_view(np.pad(x,(1024,1024)),2048)[::HOP]
    base=440*2**((KEYS-69)/12)
    bins=base[:,None]*np.arange(1,11)[None,:]*fft/SR
    bins[bins>fft//2-60]=0
    power=np.zeros((L,len(KEYS),10),'f')
    for i in range(0,L,256):
        a=np.abs(np.fft.rfft(samples[i:min(i+256,L)]*win,fft))
        ma=maximum_filter1d(a,5,axis=1)
        near=np.maximum.reduce([ma[:,np.round(bins*k).astype(int)] for k in (.984,1,1.016)])
        side=uniform_filter1d(a,25,axis=1)[:,bins.astype(int)]
        side2=uniform_filter1d(a,83,axis=1)[:,bins.astype(int)]
        floor=.55*side+.45*side2+.00015*a.max(1)[:,None,None]+1e-6
        power[i:i+len(a)]=np.maximum(0,near/floor-1.65)**.6*near**.44*(bins>0)
    return power

def refine(x, notes, origin, unit, pickup, spectrum=None):
    """Look for periodic re-attacks inside the decoded violin line.

    Keep rests, off-grid sixteenths and note boundaries. Only promote a
    lower octave if the upper continuation is present in the same phrase.
    """
    if not notes:
        return notes
    ticks=np.arange(pickup%2,notes[-1][0]+notes[-1][1]-1,2)
    if len(ticks)<9:
        return notes
    starts=np.array([r[0] for r in notes])
    ids=np.searchsorted(starts,ticks,side='right')-1
    ends=starts+np.array([r[1] for r in notes])
    valid=(ids>=0)&(ends[ids]>=ticks+2)
    keys=np.array([r[2] for r in notes])[ids]
    if spectrum is None:
        spectrum=overtones(x,1+len(x)//HOP)
    # Compare the middle of each bow with its leading edge. Focus on
    # upper partials to reduce the influence of bass and kick transients.
    frames=np.rint((origin+unit*(ticks[:,None]+np.arange(-2,23)/10))*SR/HOP).astype(int)
    valid &= (frames[:, -1]<len(spectrum))
    frames=frames.clip(0,len(spectrum)-1)
    def envelope(p):
        f=440*2**((p-69)/12)
        weights=np.clip(f[:,None]*np.arange(2,10)/2400,.1,1)
        partials=spectrum[frames,p[:,None]-55,1:9]
        return (partials*weights[:,None,:]).mean(2)
    env=envelope(keys)
    floor=max(.0001,np.percentile(env,90)*.03)
    peak=env[:,8:18].mean(1)
    ratio=np.log((peak+floor)/((.55*env[:,:5].mean(1)+.45*env[:,-5:].mean(1))+floor))
    ratio[~valid]=0
    # A single accent or a crescendo is insufficient evidence of a run.
    def count(mask,width):
        return np.convolve(mask.astype(int),np.ones(width,int),'same')
    run=(count(ratio>.32,9)>=5)&(peak>floor*3)&valid
    attack=run&((ratio>.16)|((ratio>-.06)&(count(ratio>.28,5)>=3)))
    upper=envelope(np.minimum(keys+12,101))
    raised=keys.copy()
    for i in np.flatnonzero(run & (keys<=76) & (starts[ids]%2==pickup%2) & (ends[ids]%2==pickup%2)):
        j=slice(max(0,i-3),i+4)
        if np.sum(valid[j] & (keys[j]==keys[i]+12))>=2 and upper[i,8:18].mean()>.85*peak[i]:
            raised[i]+=12
    changes={}
    for i in np.flatnonzero(valid):
        k=int(ticks[i])
        idx=int(ids[i])
        if (attack[i] and k-starts[idx]>=2) or raised[i]!=keys[i]:
            changes.setdefault(idx,{})[k]=int(raised[i])
            if raised[i]!=keys[i] and k+2<ends[idx]:
                changes[idx][k+2]=int(keys[i])
    result=[]
    for idx,(a,d,p,q) in enumerate(notes):
        points={a:p,**changes.get(idx,{})}
        times=sorted(points)
        for t,b in zip(times,times[1:]+[a+d]):
            result.append([t,b-t,points[t],q if t==a and points[t]==p else min(q,.65)])
    return result

