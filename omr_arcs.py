"""Find visually supported, same-position tie arcs on a horizontal staff."""
import numpy as np


def _evidence(page, row, first, second):
    if first is None and second is None:
        return 0
    if first and second and first[1] != second[1]:
        return 0
    cy, gap, left, right, _ = row
    y = cy + (4 - (first or second)[1])*gap/2
    if first is None:
        spans = [(max(left,second[0]-gap*n), second[0]) for n in (2.4, 3, 3.6, 4.2)]
    else:
        spans = [(first[0], second[0] if second else right)]
    best = 0.
    for a,b in spans:
        if not 1.6*gap < b-a < 14*gap:
            continue
        # Estimate arc ink and neighbouring paper using a family of
        # parabolas with varying endpoint heights and amounts of curvature.
        t = np.linspace(.08, .92, 33)
        x = np.rint(a + (b-a)*t).astype(int)
        if x[0]<0 or x[-1]>=page.width:
            continue
        start = int(np.floor(y - 3.4*gap))
        if start < 0 or y+3.4*gap >= page.height:
            continue
        patch = np.asarray(page.crop((x[0], start, x[-1]+1, int(y+3.4*gap)+1))) < 140
        x -= x[0]
        heights = np.arange(.45, 1.76, .1)[:,None]
        base = np.arange(.45, 1.26, .1)[:,None,None]
        shape = (base + heights*(4*t*(1-t))**.85).reshape(-1,len(t))
        for direction in (1,-1):
            yy = np.rint(y - start + direction * gap * shape).astype(int)
            margin = max(1, round(.08*gap))
            contrast = max(2, round(.27*gap))
            ink = patch[yy,x] | patch[yy-margin,x] | patch[yy+margin,x]
            outer = patch[yy+contrast,x] | patch[yy-contrast,x]
            score = (.56*ink.mean(axis=1) + .44*patch[yy,x].mean(axis=1)
                     - .25*outer.mean(axis=1))
            best = max(best, float(score.max()))
    return best


def has_tie(page, row, first, second):
    """With one head omitted, test the arc next to a system boundary."""
    # Short arcs beside a margin have fewer supporting pixels. Require a
    # matching incoming and outgoing arc before joining two different rows.
    threshold = .82 if first is None or second is None else .87
    return _evidence(page, row, first, second) > threshold
