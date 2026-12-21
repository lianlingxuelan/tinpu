"""Local melody transcription. See models/ for bundled model provenance."""
from functools import lru_cache
from pathlib import Path

import numpy as np

_RATE = 22050
_HOP = 256
_SAMPLES = 43844
# Retain only the centres of the model's 172-frame windows. Advancing by an
# integer number of FFT hops keeps timestamps exact on long recordings.
_EDGE = 22
_STEP = 128
_PITCH = np.arange(21,109)

@lru_cache(maxsize=1)
def _session():
    import onnxruntime as ort
    config = ort.SessionOptions()
    config.intra_op_num_threads = 2
    config.inter_op_num_threads = 1
    config.add_session_config_entry('session.intra_op.allow_spinning', '0')
    weights = Path(__file__).resolve().parent / 'models' / 'nmp.onnx'
    return ort.InferenceSession(str(weights), config, providers=['CPUExecutionProvider'])


def _features(x, report):
    model = _session()
    frames = (len(x)+_HOP-1)//_HOP
    buf = np.pad(x, (_HOP*_EDGE, _SAMPLES))
    notes = np.empty((frames, 88),np.float32)
    attacks = np.empty_like(notes)
    contours = np.empty_like(notes)
    for i in range(0, frames, _STEP):
        window = buf[i*_HOP:i*_HOP+_SAMPLES]
        result = model.run(['StatefulPartitionedCall:1', 'StatefulPartitionedCall:2',
                            'StatefulPartitionedCall:0'], {'serving_default_input_2:0':window[None,:,None]})
        j = min(i+_STEP,frames)
        n, o, c = (r[0,_EDGE:_EDGE+j-i] for r in result)
        notes[i:j], attacks[i:j] = n, o
        contours[i:j] = c.reshape(j-i,88,3).max(axis=2)
        report(.6*j/frames)
    return notes, attacks, contours


def _spectrum(x, frames, report):
    """Separate true fundamentals from octave errors using local FFT energy."""
    size = 4096
    stride = 2*_HOP
    # A short window locates attacks while the zero-padded FFT distinguishes
    # adjoining semitones in the middle and upper registers.
    width = 2304
    win = np.hanning(width).astype('f')
    buf = np.pad(x,(width//2, width))
    windows = np.lib.stride_tricks.sliding_window_view(buf,width)[::stride]
    count = (frames+1)//2
    power = np.zeros((count,88),np.float32)
    strength = np.pad(x,(0,frames*_HOP-len(x))).reshape(frames,_HOP)
    strength = np.sqrt(np.mean(strength**2,axis=1))
    hz = 440*2**((_PITCH-69)/12.)
    idx = np.rint(hz[:,None]*np.array([.979,.99,1,1.01,1.021])*size/_RATE).astype(int)
    for i in range(0,count,384):
        z = windows[i:min(i+384,count)]*win
        spec = abs(np.fft.rfft(z, size))
        power[i:i+len(z)] = spec[:,idx].max(axis=2)
        report(.60+.21*(i+len(z))/count)
    return power.repeat(2,axis=0)[:frames], strength


def _decode(notes,onsets,contours,power,rms,mode,report,focus='',mix_spectrum=None,periods=None):
    """Dynamic programming over pitches plus a silence state."""
    violin = mode=='violin'
    voice = focus=='singing'
    lo,hi = (36,88) if voice else (28,60) if mode=='bass' else (55,101) if violin else (32,101)
    keys = np.arange(lo,hi+1)
    selected = slice(lo-21,hi-20)
    # Discount percussion and doubling in the low register for polyphonic input.
    weights = np.interp(_PITCH,[21,40,48,55,63,72,80,91,108],
                         [.24,.38,.48,.75,1,1.06,1.05,.94,.84]).astype('f')
    if mode=='bass' or voice:
        weights=np.ones_like(weights)
    pitch_level = power*weights
    rel = pitch_level/(pitch_level.max(axis=1,keepdims=True)+1e-7)
    support = .80*notes+.20*contours
    activity = np.clip((support-.125)/.36,0,1)
    quality = (.68*support+.32*rel)*(.8+.2*activity)
    prior = np.interp(_PITCH,[21,42,49,55,61,72,81,95,108],
                      [.18,.25,.36,.71,.93,1.08,1.03,.90,.83]).astype('f')
    # Avoid octave bias on single sources, especially low monophonic instruments.
    strong = np.max(notes[:,55-21:90-21],axis=1)
    local = np.convolve(np.pad(strong,(76,76),mode='edge'),
                        np.ones(153,dtype=np.float32)/153,mode='valid')
    adapt = np.clip((np.maximum(local,strong)-.18)*9,0,1)[:,None]
    score = quality if mode=='bass' or voice else quality*(1+adapt*(prior-1))
    score = score[:,selected]-.213
    score += .045*np.clip(onsets[:,selected]-.25,0,1)
    if focus:
        from phrase import focus_scores
        focus_scores(score,keys,(power,rms),mix_spectrum,focus)
    if voice:
        # A prominent harmonic can be louder than the actual sung pitch.
        # Only promote its lower octave when the waveform repeats there
        # and the separated voice, not just the backing, supports it.
        score += .18*(periods-.50)
        evidence=np.clip((periods[:,:-12]-periods[:,12:]+.035)*4,0,1)
        evidence*=np.clip((periods[:,:-12]-.30)*4,0,1)
        evidence*=np.clip((support[:,selected][:,:-12]-.08)*5,0,1)
        score[:,12:] -= .29*evidence
        score[:,:-12] += .10*evidence
        score -= np.clip(keys-73,0,10)*.012
    floor = max(1e-6, float(np.percentile(rms,95))*.004)
    score[rms<floor] = -.30
    distance = np.abs(keys[:,None]-keys)
    penalty = .79 + .099*np.minimum(13,distance) + .036*np.maximum(distance-13,0)
    if voice:
        # Suppress vibrato fragments and short jumps into a backing singer.
        # A breath resets the transition cost through the silence state.
        penalty += .22 + .26*(distance==1) + .11*np.maximum(distance-7,0)
    penalty[distance==0]=0
    # The last state represents a rest. Pitch changes carry a transition cost
    # but staying silent incurs none.
    k=len(keys)
    edges = np.full((k+1,k+1),.89,dtype=np.float32)
    edges[-1,-1] = 0
    edges[:k,:k] = penalty
    history=np.empty((len(notes),k+1),dtype=np.uint8)
    value=np.zeros(k+1,'f')
    for i,row in enumerate(score):
        candidates=value[None,:]-edges
        history[i]=candidates.argmax(axis=1)
        value=candidates.max(axis=1)
        value[:k]+=row
        if i%2048==0:
            value-=value.max()
            report(.81+.16*i/len(notes))
    route=np.empty(len(notes),dtype=np.int16)
    state=int(value.argmax())
    for i in range(len(notes)-1,-1,-1):
        route[i] = lo+state if state!=k else 0
        state=history[i,state]
    return route,quality


def _repeats(onsets,notes,energy):
    """A second attack at the same pitch needs a local dip or amplitude rise."""
    n=len(notes)
    for i in range(7,n-6):
        if onsets[i]<.56 or onsets[i]<onsets[i-3:i+4].max():
            continue
        if onsets[i]-onsets[i-6:i-1].min()<.18:
            continue
        bottom=notes[i-5:i+1].min()
        jump=energy[i:i+6].max()/(energy[i-5:i].min()+1e-6)
        if (jump>2.05 and notes[i:i+6].max()>bottom+.09) or jump>4.0:
            yield i


def detect(x, sr, mode='melody', progress=None, *, focus='', mix=None):
    """Return chronological [start seconds, end seconds, MIDI, confidence] rows.

    This transcribes a single audible line, even in ensemble mode. No grid or
    tempo is imposed. Confidence is a heuristic confidence, not a probability.
    """
    report=progress if progress is not None else lambda fraction: None
    report(0.)
    if mode not in ('melody','violin','ensemble','bass'):
        raise ValueError('Unknown transcription mode')
    if sr!=_RATE:
        raise ValueError('Input sample rate must be 22050 Hz')
    x=np.asarray(x,dtype=np.float32)
    if x.ndim!=1:
        raise ValueError('A mono audio array is required')
    if len(x)<.055*_RATE or not np.isfinite(x).all() or np.max(abs(x))<1e-6:
        report(1.)
        return []
    if focus:
        from phrase import TARGETS
        if focus not in TARGETS or mix is None or abs(len(mix)-len(x))>2:
            raise ValueError('请用同一份录音重新分轨。')
        mix=np.asarray(mix[:len(x)],dtype='f')
        if len(mix)<len(x):
            mix=np.pad(mix,(0,len(x)-len(mix)))
    first=(lambda f:report(f*.85)) if focus else report
    notes,onsets,contours=_features(x,first)
    power,rms=_spectrum(x,len(notes),first)
    original=None
    if focus:
        original=_spectrum(mix,len(notes),lambda f:report(.69+(f-.6)*.56))
    periods=None
    if focus=='singing':
        from phrase import periodicity
        periods=periodicity(x,len(notes))
    track,quality=_decode(notes,onsets,contours,power,rms,mode,report,focus,original,periods)
    # Trim silence even when the continuity penalty bridges a quiet gap.
    trim=max(float(np.percentile(rms,95))*.007,1e-6)
    track[rms<trim]=0
    cuts=np.r_[0,1+np.flatnonzero(np.diff(track)),len(track)]
    events=[]
    dt = _HOP/_RATE
    for a,b in zip(cuts,cuts[1:]):
        pitch=int(track[a])
        if not pitch or b-a<5:
            continue
        col=pitch-21
        s=int(a)
        repeats=_repeats(onsets[a:b,col],notes[a:b,col],power[a:b,col])
        if focus=='singing':
            from phrase import syllable_boundaries
            repeats=syllable_boundaries(x,a,b,pitch,onsets[a:b,col],periods,repeats)
        for e in [*repeats,b-a]:
            end=int(a+e)
            if end-s<6:
                continue
            mean=float(quality[s:end,col].mean())
            peak=float(notes[s:end,col].max())
            if peak>=.205 and mean>.187:
                confidence=min(.995,mean*1.16+.16*peak)
                events.append([s*dt,min(end*dt,len(x)/sr),pitch,confidence])
            s=end
    report(1.)
    # Weak, uncorrelated predictions on broadband noise can produce a few
    # isolated low-score fragments. Do not turn them into a spurious melody.
    if events and max(ev[3] for ev in events)<.38:
        return []
    return events
