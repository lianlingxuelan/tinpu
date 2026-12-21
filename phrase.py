"""Per-source phrase tracking and concert-pitch violin arrangement."""
import numpy as np
from scipy.ndimage import uniform_filter1d

TARGETS = {'singing': 'vocals', 'instrument': 'violin'}


def periodicity(x, frames):
    """Normalized waveform agreement one period apart, C2 to E6, at 22.05 kHz."""
    from scipy.fft import rfft, irfft
    width = 1470
    win = np.lib.stride_tricks.sliding_window_view(
        np.pad(x, (width//2, width//2)), width)[::512]
    tau = 22050 / (440 * 2**((np.arange(36, 89)-69.)/12))
    # Interpolate across integer lags even at the upper end of the voice.
    lags = np.arange(340)
    left = tau.astype(int)
    frac = tau-left
    values = np.empty(((frames+1)//2, len(tau)), 'f')
    for i in range(0, len(values), 256):
        block = win[i:min(i+256,len(values))]
        block = block-block.mean(1, keepdims=True)
        f = rfft(block, 2048)
        corr = irfft(f.real**2 + f.imag**2, 2048)[:, :len(lags)]
        c = np.pad(np.cumsum(block**2, axis=1), ((0,0),(1,0)))
        energy = c[:, width-lags] + c[:, -1:] - c[:, lags]
        quality = 2*corr/(energy+1.e-8)
        values[i:i+len(block)] = quality[:, left]*(1-frac) + quality[:, left+1]*frac
    return values.repeat(2, axis=0)[:frames].clip(-1,1)


def check_target(options, mix):
    target = options.get('melodyTarget', '')
    if target in ('', None):
        return ''
    if (not isinstance(target, str) or target not in TARGETS or mix is None
            or options.get('mode') != 'violin' or options.get('inputStem') != TARGETS[target]):
        raise ValueError('目标与分轨不一致，请选择对应的旋律来源后重新扒谱。')
    return target


def active_length(x, sr):
    """Retain the intro, fade, and half a second after the final nonzero sample."""
    n = len(x)
    if n < 5*sr or np.any(x[-4*sr:]):
        return n
    end = n - int(np.argmax(x[::-1] != 0))
    if .65*sr <= end < n-4*sr:
        return end + sr//2
    return n


def focus_scores(score, keys, stem, mix, target):
    """Bias the pitch path by evidence for the same partials in the isolated source.

    The mixture is used for relative activity and competing partials, never as
    an independent melody during rests. Soft weights allow quiet bow attacks.
    """
    power, rms = stem
    original, background = mix
    voice = target == 'singing'
    floor = max(1e-6, float(np.percentile(rms, 97)))
    mean = uniform_filter1d(rms, 9)
    relative = mean / (uniform_filter1d(background, 9) + .004*floor + 1.e-7)
    # Strong harmonics are useful when the fundamental is masked by a bass note.
    strength = np.zeros_like(score)
    total = np.zeros_like(score)
    for offset, weight in ((0, 1.), (12, .54), (19, .26)):
        ids = keys + offset - 21
        n = np.count_nonzero(ids < power.shape[1])
        if n:
            strength[:, :n] += weight * power[:, ids[:n]]
            total[:, :n] += weight * original[:, ids[:n]]
    ratio = strength / (total + floor*.14)
    # Absolute amplitude varies dramatically over a song. Only attenuate
    # very weak or mostly residual evidence, with stricter gating on vocals.
    mask = np.clip((ratio-.035)/.55, 0, 1)
    score += (.078 if voice else .042)*(mask-.52)
    score -= (.17 if voice else .085)*np.clip(1-relative[:,None]/(.14 if voice else .07),0,1)
    score -= (.24 if voice else .12)*np.clip(1-mean[:,None]/(.075*floor),0,1)
    score[(mean < floor*(.014 if voice else .006)) |
          ((mean < floor*.085) & (relative < (.038 if voice else .012)))] = -.48


def clean_vocal(events):
    """Join tiny neighbour-tone detours in a sustained vibrato. Keep word attacks."""
    out = []
    for note in events:
        if len(out) >= 2:
            a, b = out[-2:]
            if (a[2] == note[2] and abs(b[2]-a[2]) == 1 and b[1]-b[0] < .113
                    and note[0]-b[1] < .036 and b[0]-a[1] < .036
                    and a[1]-a[0] > .16 and note[1]-note[0] > .14
                    and b[3] < min(a[3], note[3])):
                out[-2:] = [[a[0], note[1], a[2], min(a[3], note[3])]]
                continue
        out.append(list(note))
    return out


def syllable_boundaries(x, start, end, midi, onset, periodic, repeats):
    """Look for a second syllable at an unchanged pitch, even without a rest.

    A vocal consonant often changes the spectral envelope or interrupts
    periodicity without much change in broadband level. Require a distinct
    attack and one of those cues. Don't quantize the cut here.
    """
    cuts = list(repeats)
    if end-start < 24:
        return sorted(cuts)
    from scipy.signal import find_peaks
    peaks = find_peaks(onset, height=.47, prominence=.24, distance=12)[0]
    for k in sorted(peaks, key=lambda i: -onset[i]):
        if min(k, end-start-k) < 11 or any(abs(k-i) < 11 for i in cuts):
            continue
        t = start+int(k)
        # Six broad-spectrum frames on either side of the candidate onset.
        indices=(t+np.array([-7,-5,-3,1,3,5]))*256
        frames=x[indices[:,None]+np.arange(-512,512)]
        amp=np.abs(np.fft.rfft(frames*np.hanning(1024)))[:,:240]
        bands=amp.reshape(2,3,30,8).sum(axis=(1,3))
        bands/=bands.sum(axis=1,keepdims=True)+1e-8
        change=np.abs(bands[0]-bands[1]).sum()*.5
        clarity=periodic[t-7:t+8,midi-36]
        restart=clarity[-5:].max()-clarity[:10].min()
        if ((change>.22 and onset[k]>.59) or (change>.09 and onset[k]>.76)
                or (change>.18 and restart>.34)):
            cuts.append(int(k))
    return sorted(cuts)


def violin_register(events):
    """Choose a shared octave per breath. Never fold random notes at G3.

    Use a common displacement across a song if register permits. A true
    register conflict can force a new boundary inside an uninterrupted run.
    The melodic figure and key are unchanged within each group.
    """
    groups = []
    allowed = (0, 12, 24)
    for event in events:
        start, end, p, confidence = event
        choices = {s for s in allowed if 55 <= p+s <= 101}
        if not choices:
            raise ValueError('这条音轨超出了可改编的演唱音域。')
        if (not groups or start-groups[-1][0][-1][1] >= .55
                or not (groups[-1][1] & choices)):
            groups.append(([], set(choices)))
        groups[-1][0].append(event)
        groups[-1][1].intersection_update(choices)
    if not groups:
        return [], []
    # Cost in semitones. Penalize abrupt changes of octave between lines
    # and high positions, while preferring the actual sung octave.
    costs = {0: 0}
    history = []
    for line, choices in groups:
        average = sum(n[2] for n in line)/len(line)
        peak = max(n[2] for n in line)
        prev = {}
        next_costs = {}
        for shift in sorted(choices):
            def link(s):
                return costs[s] + (0 if shift == s or not history else 6 + abs(shift-s)/4)
            best = min(costs, key=link)
            prev[shift] = best
            next_costs[shift] = (link(best) + shift/12 + max(0, peak+shift-88)*1.35
                                 + max(0, average+shift-76)*.35)
        history.append(prev)
        costs = next_costs
    shift = min(costs, key=costs.get)
    shifts = []
    for prev in reversed(history):
        shifts.append(shift)
        shift = prev[shift]
    shifts.reverse()
    return [[t,e,p+s,q] for (line,_),s in zip(groups,shifts) for t,e,p,q in line], shifts


def finish(events, target):
    if target == 'instrument':
        return events, dict(note='优先跟踪小提琴，齐奏处可能混入其他弦乐。')
    arranged, shifts = violin_register(clean_vocal(events))
    if not shifts or max(shifts)==0:
        note = '按原唱音高记谱，保留原调。'
    elif len(set(shifts))==1:
        note = '演唱旋律整体移高'+('一个' if shifts[0]==12 else '两个')+'八度，保留原调。'
    else:
        note = '低音乐句已按小提琴音域移高八度，保留原调。'
    return arranged, dict(note=note, phrases=len(shifts), shifted=sum(s>0 for s in shifts),
                          semitones=sorted(set(shifts)))

