"""Estimate a constant beat grid, key, bar chords and a simplified bass line.

Only local signal analysis is used. Times are in seconds, relative to the
original audio (the front is never trimmed). MIDI pitches are sounding pitches.
"""
import numpy as np
from scipy import signal


_SHARPS = 'C C# D D# E F F# G G# A A# B'.split()
_FLATS = 'C Db D Eb E F Gb G Ab A Bb B'.split()


def _spectra(y, length, hop, fft):
    # Bound the FFT working space on long tracks.
    padded = np.pad(y, (length // 2, length // 2))
    frames = np.lib.stride_tricks.sliding_window_view(padded, length)[::hop]
    window = np.hanning(length).astype('f')
    for start in range(0, len(frames), 384):
        yield np.abs(np.fft.rfft(frames[start:start+384]*window, fft)).astype('f')


def _onsets(y, rate):
    hop = max(1, round(rate*.005))
    bands = []
    for a in _spectra(y, 256, hop, 256):
        a = np.log1p(3*a)
        bands.append(a[:,1:120])
    a = np.vstack(bands)
    diff = np.maximum(a - np.roll(a, 2, axis=0), 0)
    diff[:2] = a[:2]
    v = diff.mean(1) + .16*diff[:,:8].mean(1)
    v = np.maximum(v-.65*signal.convolve(v, np.ones(23)/23, mode='same'),0.)
    v = np.minimum(v, max(np.percentile(v,99.7)*1.6, .15*v.max()))
    return v/(v.max()+1e-10), rate/hop


def _tempo(v, fps):
    if len(v)<fps or v.sum()<.1:
        return 120.
    # Score autocorrelation peaks at the beat and several beat multiples.
    x = v-v.mean()
    ac = signal.correlate(x, x, mode='full', method='fft')[len(x)-1:]
    ac /= np.maximum(.03, ac[0])
    ac = np.convolve(ac, np.array([.1,.2,.4,.2,.1]), mode='same')
    tempi = np.arange(56,198,.05)
    periods = 60*fps/tempi
    score = np.zeros_like(tempi)
    for k, w in enumerate((1.,.67,.45,.44,.26,.23,.17,.18), 1):
        score += w*np.interp(periods*k, np.arange(len(ac)), ac, right=0)
    score *= np.exp(-.25*np.log2(tempi/112)**2)
    seed = tempi[score.argmax()]
    # A local pulse-train search removes cumulative drift from rounded lags.
    bpm = np.arange(seed-1.7,seed+1.7,.01)
    n = 1 << (max(16384, 8*len(v))-1).bit_length()
    strength = abs(np.fft.rfft(x,n))
    loc = bpm*n/(60*fps)
    score = sum(np.interp(k*loc, np.arange(len(strength)),strength)/np.sqrt(k)
                for k in range(1,9))
    refined = float(bpm[score.argmax()])
    if abs(refined-round(refined))<min(.22,13*fps/len(v)):
        return float(round(refined))
    return round(refined,2)


def _pitches(y, rate):
    """Return semitone energy at local spectral peaks and frame interval."""
    hop = max(1, round(.05*rate))
    fft = 2048
    bins = np.arange(1,490)
    output = []
    for s in _spectra(y, 1280, hop, fft):
        val = s[:,bins]
        rows, idx = np.where((val>s[:,bins-1]) & (val>=s[:,bins+1]) &
                             (val>.028*val.max(1,keepdims=True)) & (bins>=13))
        freq = idx+1
        mid = s[rows,freq]
        l,r = s[rows,freq-1],s[rows,freq+1]
        delta = .5*(l-r)/np.minimum(-1e-8,l+r-2*mid)
        p = 69+12*np.log2((freq+delta)*rate/(fft*440))
        note = np.rint(p).astype(int)
        a = np.zeros((len(s),96),'f')
        strength = mid * np.exp(-1.8*(p-note)**2)
        np.maximum.at(a,(rows,note.clip(0,95)),strength)
        output.append(a)
    return np.vstack(output), hop/rate


def _grid(v, fps, p, hop, beat, meter, start):
    n = 192
    def fold(times, values, period, size):
        bins = np.rint(times*size/period).astype(int)%size
        return np.bincount(bins,weights=values,minlength=size)
    def smooth(v, sigma):
        k = np.arange(len(v))
        kernel = np.exp(-.5*(np.minimum(k,len(v)-k)/sigma)**2)
        return np.fft.irfft(np.fft.rfft(v)*np.fft.rfft(kernel),len(v))
    t = np.arange(len(v))/fps
    hist = fold(t,v,beat,n)
    startphase = start%beat
    pos = np.arange(n)*beat/n
    phase_score = smooth(hist,.021*n/beat)
    near = np.abs((pos-startphase+.5*beat)%beat-.5*beat)
    phase_score *= 1+.18*np.exp(-.5*(near/.04)**2)
    phase = pos[phase_score.argmax()]
    if abs((phase-startphase+.5*beat)%beat-.5*beat)<.035:
        phase = startphase
    # Downbeats often contain more harmonic change than other beats.
    pc = (p**.72).reshape(-1,8,12).sum(1)
    pc /= np.linalg.norm(pc,axis=1,keepdims=True)+1e-6
    width = max(2, round(.65*beat/hop))
    c = np.vstack((np.zeros(12),np.cumsum(pc,axis=0,dtype=float)))
    i = np.arange(len(p))
    left = c[i]-c[(i-width).clip(0)]
    right = c[(i+width).clip(max=len(p))]-c[i]
    change = np.linalg.norm(right-left,axis=1)/width
    change[:width] = change[-width:] = 0
    h1 = smooth(fold(t-phase,v,beat*meter,n*meter),.04*n/beat)[::n]
    h2 = smooth(fold(i*hop-phase,change,beat*meter,n*meter),.11*n/beat)[::n]
    def norm(h):
        return h/(h.max()+1e-8)
    downbeats = (phase+np.arange(meter)*beat-start+.065)%(meter*beat)+start-.065
    weight = norm(h1) + 1.35*norm(h2) + .105*(downbeats<start+.08)
    offset = downbeats[weight.argmax()]
    if offset<start+.075 or len(v)/fps<2*meter*beat:
        offset = start
    return max(0.,float(offset))


def _normal(a):
    return a/(np.sum(a,axis=-1,keepdims=True)+1e-9)


def _chroma(p):
    # Compress dynamic range, avoiding an excess of upper harmonics.
    sal = (p**.72)*np.array([0,0,.7,1,1,1,.8,.45])[np.arange(96)//12]
    return sal.reshape(-1,8,12).sum(1)


def _harmony(p, hop, offset, span, length):
    starts = np.arange(offset,length-.001,span)
    if not len(starts):
        starts = np.array([offset])
    t = hop*np.arange(len(p))
    tonal_p = p.copy()
    tonal_p[:,:48] *= .35
    pitch = _chroma(tonal_p)
    chroma, low = [], []
    # The frequency-stable peaks of a bass are more informative than kicks.
    b = p[:,28:54]**.92
    # A kick drum sweeps across pitches, while tonal bass sustains its pitch.
    b = signal.medfilt(b,(5,1)) if len(b)>=5 else b
    b *= np.linspace(1.12,.74,b.shape[1])
    for start in starts:
        sl = slice(*np.searchsorted(t,[start, start+span]))
        pc = pitch[sl]
        seg = b[sl]
        if not len(pc):
            chroma.append(np.zeros(12))
            low.append(np.zeros(26))
            continue
        chroma.append(pc.mean(0))
        low.append(seg.mean(0)+np.percentile(seg,70,axis=0)*.6)
    chroma, low = np.array(chroma), np.array(low)
    bass_pc = np.zeros((len(starts),12))
    for j in range(26):
        bass_pc[:,(j+28)%12] += low[:,j]
    # Evaluate the 24 major/minor triads and 24 tonal centers.
    roots = np.tile(np.arange(12),2)
    thirds = (roots+np.repeat([4,3],12))%12
    fifths = (roots+7)%12
    nc = _normal(chroma)
    nb = _normal(bass_pc)
    raw = .93*nc[:,roots]+.82*nc[:,thirds]+.68*nc[:,fifths]+.76*nb[:,roots]
    scale = np.array([[0,2,4,5,7,9,11],[0,2,3,5,7,8,10]])
    profiles = np.array([[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],
                         [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17]])
    profiles = (profiles-profiles.mean(1,keepdims=True))/profiles.std(1,keepdims=True)
    tonal = _normal(.82*nc.mean(0)+.18*nb.mean(0))
    profile = np.array([np.roll(x,i) for x in profiles for i in range(12)])
    km = profile@tonal
    # Reward coverage of the diatonic scale, not just a strong dominant.
    fit = np.array([tonal[(i+sc)%12].sum() for sc in scale for i in range(12)])
    km += .1*(raw[0]+raw[-1])+2.8*fit
    k = int(km.argmax())
    tonic, minor = k%12, k>=12
    names = _FLATS if (tonic+3*minor)%12 in (1,3,5,8,10) else _SHARPS
    inside = np.isin(np.arange(12),(tonic+scale[int(minor)])%12)
    # A repeated unpitched percussion loop can dominate a breakdown. Avoid
    # deriving chord roots from a bass outside the scale with no upper support.
    upper = []
    for start in starts:
        sl = slice(*np.searchsorted(t,[start, start+span]))
        upper.append((p[sl,60:]**.72).reshape(-1,3,12).sum((0,1)))
    upper = _normal(np.array(upper))
    suspect = (~inside[nb.argmax(1)]) & (upper[np.arange(len(starts)),nb.argmax(1)]<.05)
    raw[suspect] = (.93*upper[:,roots]+.82*upper[:,thirds]+.68*upper[:,fifths])[suspect]
    raw += .11*inside[roots]+.055*inside[thirds]+.06*inside[fifths]
    if minor:
        raw[:,(tonic+7)%12] += .06
    # Use a repeated progression as a prior only where low-end evidence
    # is unreliable, and only after observing multiple matching cycles.
    ids = raw.argmax(1)
    for lag in range(2,min(33,len(ids)//3+1)):
        valid = ~(suspect[lag:] | suspect[:-lag])
        if valid.sum()<2*lag or (ids[lag:][valid]==ids[:-lag][valid]).mean()<.78:
            continue
        for pos in np.where(suspect)[0]:
            like = ((np.arange(len(ids))-pos)%lag==0) & ~suspect
            if like[:pos].any() and like[pos+1:].any():
                raw[pos] += .28*np.bincount(ids[like],minlength=24)/like.sum()
        break
    peak_chroma = chroma.sum(1).max()
    global_level = p.max()**.92
    chords, bass = [], []
    for i,start in enumerate(starts):
        pick = int(raw[i].argmax())
        root = roots[pick]
        label = names[root]+('m' if pick>=12 else '')
        if chroma[i].sum()<max(1e-6,.025*peak_chroma) or nc[i].max()>.8:
            label = ''
        chords.append(label)
        if suspect[i]:
            continue
        bounds = [start,min(start+span*.5,length),min(start+span,length)]
        for a,z in zip(bounds,bounds[1:]):
            if z-a<.12:
                continue
            sl = slice(*np.searchsorted(t,[a,z]))
            seg = b[sl]
            if not len(seg):
                continue
            rank = seg.mean(0)+.45*low[i]
            rank *= 1+.65*((np.arange(26)+28)%12==root)
            pitch_id = int(rank.argmax())
            midi = pitch_id+28
            level = seg[:,pitch_id]
            confidence = float(min(.98, 1.8*rank[pitch_id]/(rank.sum()+1e-8)))
            if (np.percentile(level,80)<.035*global_level or
                    level.mean()<.09*(p[sl].max(axis=1)**.92).mean() or
                    np.count_nonzero(level)<.22*len(level) or confidence<.21):
                continue
            if bass and bass[-1][2]==midi and abs(bass[-1][1]-a)<.01 and a>start:
                bass[-1][1] = round(float(z),4)
                bass[-1][3] = round((bass[-1][3]+confidence)*.5,3)
            else:
                bass.append([round(float(a),4),round(float(z),4),midi,round(confidence,3)])
    return names[tonic], minor, chords, bass


def analyze(x,sr,bpm=None,meter=4):
    """Estimate a global pulse and barwise harmony from a mono waveform."""
    if sr<=0 or meter not in (2,3,4) or bpm is not None and (not np.isfinite(bpm) or bpm<=0):
        raise ValueError("Invalid sample rate, meter or tempo")
    x = np.nan_to_num(np.asarray(x,dtype='f').ravel())
    peak = np.max(np.abs(x),initial=0.)
    length = len(x)/sr
    if length<.08 or peak<1e-7:
        return dict(bpm=float(bpm or 120.),offset=0.,key='C',minor=False,
                    chords=['']*int(np.ceil(length*(bpm or 120)/(60*meter))),bass=[])
    step = max(1,int(sr/5400))
    rate = sr/step
    y = signal.resample_poly(x/peak,1,step)
    start = np.argmax(np.abs(y)>.025)/rate
    v, fps = _onsets(y,rate)
    tempo = _tempo(v,fps) if bpm is None else float(bpm)
    p, hop = _pitches(y,rate)
    offset = _grid(v,fps,p,hop,60/tempo,meter,start)
    key,minor,chords,bass = _harmony(p,hop,offset,meter*60/tempo,length)
    return dict(bpm=tempo,offset=round(offset,4),key=key,minor=minor,chords=chords,bass=bass)

