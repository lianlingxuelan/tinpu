"""Locate unambiguous geometry on upright, dark-on-light music scans.

This optional pass provides geometric landmarks independent of the OMR engine.
It does not infer pitches, time signatures or bar numbers.
"""
from functools import lru_cache

import numpy as np
from PIL import Image, ImageDraw, ImageFont


def _runs(mask):
    """Half-open intervals of True values."""
    return np.flatnonzero(np.diff(np.r_[0, mask, 0])).reshape(-1, 2)


def _bars(ink, y, gap, left, right):
    # Stems often cross most or even all the staff. A simple barline ends
    # at the outer two lines and has clear spaces on both sides.
    a, b = max(0, round(y-2*gap)), min(len(ink)-1, round(y+2*gap))
    margin = max(2, round(.5*gap))
    staff = ink[a:b+1]
    position = (np.arange(a, b+1)-y)/gap
    spaces = np.abs(position - np.rint(position)) > .2
    clear = staff[spaces]
    result = [left]
    for i, j in _runs(staff.mean(axis=0) >= .94):
        if i < left+2*gap or j > right-gap or j-i > .65*gap:
            continue
        if min(a, len(ink)-1-b) >= margin:
            extra = np.concatenate([ink[a-margin:a-1, i:j], ink[b+2:b+margin+1, i:j]])
            if extra.mean() > .22:
                continue
        side = np.maximum(clear[:, i-margin:i-1].mean(axis=1), clear[:, j+1:j+margin].mean(axis=1))
        if side.mean() > .14 or np.max(side) > .45:
            continue
        center = float(i+j-1)/2
        if center-result[-1] > 2*gap and right-center > 2*gap:
            result.append(center)
    result.append(right)
    return result


def grid(page):
    """Return [(middle_y, line_spacing, left, right, [x0, ..., xN]), ...].

    Pixel coordinates refer to the input grayscale image. Reject skewed,
    fragmented or overlapping staves instead of extrapolating their bounds.
    """
    ink = np.asarray(page if page.mode == 'L' else page.convert('L')) < 165
    lines = _runs(ink.mean(axis=1) > .32)
    middle = (lines[:, 0]+lines[:, 1]-1)/2
    candidates = []
    for i in range(len(lines)-4):
        ys = middle[i:i+5]
        gap = float(ys[-1]-ys[0])/4
        if gap < 5 or np.max(np.abs(np.diff(ys)-gap)) > max(1.0, .17*gap):
            continue
        span = ink[np.rint(ys).astype(int)].sum(axis=0) >= 4
        xs = np.flatnonzero(span)
        if len(xs) < max(12*gap, .3*page.width):
            continue
        left, right = int(xs[0]), int(xs[-1])
        y = float(ys.mean())
        bars = _bars(ink, y, gap, left, right)
        quality = len(xs) + gap*len(bars)
        row = y, gap, left, right, bars
        if candidates and y-candidates[-1][1][0] < 4*gap:
            if quality > candidates[-1][0]:
                candidates[-1] = quality, row
        else:
            candidates.append((quality, row))
    return [row for _, row in candidates]


def _silhouette(bitmap):
    """Normalise a cropped glyph for font-independent comparisons."""
    data = Image.fromarray(bitmap.astype('uint8') * 255)
    return np.asarray(data.resize((24, 32), Image.Resampling.BILINEAR), 'f') / 255


@lru_cache(maxsize=1)
def _digits():
    targets = []
    fonts = ('times.ttf', 'timesbd.ttf', 'georgia.ttf', 'georgiab.ttf',
             'arialbd.ttf', 'arial.ttf', 'DejaVuSerif-Bold.ttf', 'DejaVuSans.ttf')
    for name in fonts:
        try:
            font = ImageFont.truetype(name, size=60)
        except OSError:
            continue
        for digit in range(10):
            canvas = Image.new('L', (100, 100))
            ImageDraw.Draw(canvas).text((10, 5), str(digit), 255, font=font)
            targets.append(_silhouette(np.asarray(canvas.crop(canvas.getbbox())) > 120))
    return np.stack(targets) if targets else None


def _number(im, mid, gap):
    boxes = []
    for x0, x1 in _runs(im.any(axis=0)):
        ys = np.flatnonzero(im[:, x0:x1].any(axis=1))
        shape = im[ys[0]:ys[-1]+1, x0:x1]
        h, w = shape.shape
        if .75*gap <= h <= 2.7*gap and .17*gap <= w <= 1.95*gap:
            if abs((x0+x1)/2-mid) < 1.7*gap:
                boxes.append((x0, x1, shape))
    if not boxes or len(boxes)>3 or abs((boxes[0][0]+boxes[-1][1])/2-mid) > .48*gap:
        return 0
    templates = _digits()
    if templates is None:
        return 0
    count = 0
    for x0, x1, glyph in boxes:
        errors = ((templates-_silhouette(glyph))**2).mean(axis=(1, 2))
        scores = errors.reshape((-1, 10)).min(axis=0)
        best, next_ = np.argsort(scores)[:2]
        # An uncertain digit can shift every subsequent bar.
        if scores[best] > .22 or scores[next_] - scores[best] < .015:
            return 0
        count = count*10 + int(best)
    return count if count >= 2 else 0


def multirest(page, row, left, right):
    """Return the printed count above a centred H rest, or zero when uncertain."""
    y, s = row[:2]
    top = max(0, round(y-5*s))
    if y < 3*s or right-left < 2*s:
        return 0
    a, b = round(left+.35*s), round(right-.35*s)
    if b<=a:
        return 0
    crop = page.crop((a, top, b, round(y+s)))
    ink = np.asarray(crop if crop.mode == 'L' else crop.convert('L')) < 165
    center = y-top
    stripe = ink[round(center-.28*s):round(center+.28*s)+1]
    for lo, hi in _runs(stripe.mean(axis=0) >= .75):
        if hi-lo < 1.75*s:
            continue
        # Require vertical serifs above and below the thick central stroke.
        edge = round(.35*s)
        tall = ink[round(center-.80*s):round(center+.80*s)+1].mean(axis=0) >= .86
        if not tall[max(0, lo-edge):lo+edge].any() or not tall[hi-edge:hi+edge].any():
            continue
        count = _number(ink[:round(center-2.15*s)], (lo+hi)/2, s)
        if count:
            return count
    return 0
