"""Staff-relative noteheads for a second reading of clear, horizontal staves."""
import numpy as np
from PIL import Image
from scipy.signal import fftconvolve

# Units in staff spaces; evaluate only positions on a line or a space.
_UNIT = 16


def _masks():
    y, x = np.mgrid[-10:11, -16:17] / _UNIT

    def ellipse(width, height, angle):
        a = np.deg2rad(angle)
        u = (x * np.cos(a) + y * np.sin(a)) / (width / 2)
        v = (y * np.cos(a) - x * np.sin(a)) / (height / 2)
        return np.clip((1 - np.hypot(u, v)) * 6 + .5, 0, 1)

    # Hollow heads on a staff line still have ink across the counter.
    # Ignore this strip, and give less weight to where stems can attach.
    weight = np.where(abs(y) <= .11, .09, 1.)
    weight[(abs(abs(x) - .56) < .12) & (abs(y) > .31) & (x * y < 0)] *= .2
    black = ellipse(1.37, .88, -32)
    half = ellipse(1.41, .9, -32) * (1 - ellipse(1.25, .36, -32))
    whole = ellipse(1.5, 1.05, 0) * (1 - ellipse(.56, .86, -19))
    return weight, {'whole': whole, 'half': half, 'black': black}


def _matches(a):
    # Weighted correlation discounts changes in black level and paper colour.
    weight, patterns = _masks()
    weight /= weight.sum()

    def convolve(k, data=a):
        return fftconvolve(data, k[::-1, ::-1].astype('f'), mode='same')

    mean = convolve(weight)
    sd = np.sqrt(np.maximum(.01, convolve(weight, a*a) - mean**2))
    for kind, mask in patterns.items():
        mask = mask - np.sum(mask * weight)
        corr = convolve(weight * mask) / (sd * np.sqrt(np.sum(weight * mask**2)))
        yield kind, corr


def heads(page, row):
    """List (x, diatonic step above the bottom line, shape, confidence)."""
    cy, d, left, right, _ = row
    if d < 6 or right - left < 4*d:
        return []
    # Pad the crop outside the page with white. The first sign is the clef.
    w = round((right - left) * _UNIT / d)
    h = 16 * _UNIT
    img = page.transform((w, h), Image.Transform.AFFINE,
                         (d/_UNIT, 0, left, 0, d/_UNIT, cy - 8*d),
                         resample=Image.Resampling.BILINEAR, fillcolor=255)
    a = 1 - np.asarray(img, dtype=np.float32) / 255
    candidates = []
    for kind, corr in _matches(a):
        threshold = .69 if kind == 'black' else .65
        for step in range(-8, 18):
            mid = int(h/2 + (4 - step) * (_UNIT/2))
            peak = corr[mid - 2:mid + 3].max(axis=0)
            maxima = (peak >= np.roll(peak, 1)) & (peak > np.roll(peak, -1))
            for x in np.flatnonzero((peak > threshold) & maxima):
                if x < 2.6*_UNIT or x > w - .68*_UNIT:
                    continue
                score = peak[x]
                # A stacked digit such as 8 or the top of a 2 can resemble a
                # whole note on a ledger line. Require separation from ink at
                # its northern and southern edge if the match is marginal.
                if kind == 'whole' and step % 2 == 0 and score < .84:
                    width = a[mid-14:mid+15, x-9:x+10].sum(axis=1)
                    if max(width[:4].min(), width[-4:].min()) > 2.9:
                        continue
                candidates.append((min(1., float(score)), int(x), step, kind))
    result = []
    for score, x, step, kind in sorted(candidates, reverse=True):
        if any(abs(x-u) < .88*_UNIT and abs(step-v) < 2 for u, v, _, _ in result):
            continue
        result.append((x, step, kind, score))
    return [(float(left + x*d/_UNIT), step, kind, score)
            for x, step, kind, score in sorted(result)]
