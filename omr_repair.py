"""Conservative cross-check of Audiveris MusicXML against straight, single-staff scans.

The layout in MusicXML is in tenths of a staff space. Match system and bar ends
before using the image. If landmarks disagree, retain the original XML.
"""
from collections import defaultdict
from fractions import Fraction
from xml.etree import ElementTree as ET
import numpy as np

from omr_grid import multirest
from omr_heads import heads
from omr_arcs import has_tie


def sub(parent, tag, text, **attrs):
    child = ET.SubElement(parent, tag, attrs)
    child.text = str(text)
    return child


def staff_step(note):
    pitch = note.find('pitch')
    return 7*(int(pitch.findtext('octave'))-4)+'CDEFGAB'.index(pitch.findtext('step'))-2


def whole_note(head, fifths, divisions):
    note = ET.Element('note')
    pitch = ET.SubElement(note,'pitch')
    octave,index = divmod(30+head[1],7)
    step = 'CDEFGAB'[index]
    sub(pitch,'step',step)
    if step in ('FCGDAEB' if fifths>0 else 'BEADGCF')[:abs(fifths)]:
        sub(pitch,'alter',1 if fifths>0 else -1)
    sub(pitch,'octave',octave)
    sub(note,'duration',4*divisions)
    sub(note,'voice',1)
    sub(note,'type','whole')
    return note


def full_rest(duration):
    measure = ET.Element('measure')
    note = ET.SubElement(measure,'note')
    ET.SubElement(note,'rest',measure='yes')
    sub(note,'duration',duration)
    return measure


def systems(part):
    groups = []
    for measure in part.findall('measure'):
        if not groups or any(p.get('new-page')=='yes' or p.get('new-system')=='yes'
                             for p in measure.findall('print')):
            groups.append([])
        groups[-1].append(measure)
    return groups


def match_bars(group, page, row):
    """Align the original measure widths to *independently* detected barlines."""
    _, gap, left, _, lines = row
    detected = [multirest(page,row,a,b) for a,b in zip(lines,lines[1:])]
    mapped = [None]*len(detected)
    x = left
    previous = -1
    remaining = 0
    for measure in group:
        # Audiveris already encodes each bar in a multiple-rest span explicitly.
        if remaining:
            if measure.find('.//pitch') is not None:
                return
            remaining -= 1
            continue
        width = float(measure.get('width',0))
        if not width:
            return
        x += width*gap/10
        index = min(range(len(detected)), key=lambda i:abs(lines[i+1]-x))
        if abs(lines[index+1]-x) > 2*gap or index <= previous:
            return
        mapped[index] = measure
        previous = index
        count = int(measure.findtext('.//multiple-rest','1'))
        if count > 1:
            if detected[index] not in (0,count):
                return
            detected[index] = count
            remaining = count-1
    if remaining:
        return
    candidates = heads(page,row)
    results = []
    for i, (measure, count) in enumerate(zip(mapped,detected)):
        visual = [h for h in candidates if lines[i]<h[0]<lines[i+1]]
        if count:
            if count>128 or (measure is not None and measure.find('.//pitch') is not None):
                return
        elif measure is None and not lone_whole(visual):
            return
        results.append((measure,count,visual))
    return results


def lone_whole(visual):
    return len(visual)==1 and visual[0][2]=='whole' and visual[0][3]>=.68


def clear_cursor(measure, notes):
    for element in list(measure):
        if element.tag in ('note','backup','forward'):
            measure.remove(element)
    end = measure.find("barline[@location='right']")
    pos = len(measure) if end is None else list(measure).index(end)
    for note in notes:
        voice = note.find('voice')
        if voice is not None:
            voice.text='1'
        measure.insert(pos,note)
        pos += 1


def clean_voices(measure, expected):
    # A duplicate rest or an isolated stem can create an artificial voice.
    # Never collapse concurrent pitches or a backup on a polyphonic system.
    if measure.find('backup') is None:
        return False
    notes = measure.findall('note')
    if any(n.get('default-x') is None or n.find('chord') is not None for n in notes):
        return False
    main = notes[0].findtext('voice')
    if not main:
        return False
    extra = [n for n in notes if n.findtext('voice')!=main]
    if len(extra)!=1:
        return False
    if extra[0].find('rest') is not None:
        notes.remove(extra[0])
    notes.sort(key=lambda n:float(n.get('default-x')))
    if any(float(b.get('default-x'))-float(a.get('default-x'))<8 for a,b in zip(notes,notes[1:])):
        return False
    if sum(int(n.findtext('duration','0')) for n in notes)!=expected:
        return False
    clear_cursor(measure,notes)
    return True


def duration(measure):
    return sum(int(n.findtext('duration','0')) for n in measure.findall('note')
               if n.find('chord') is None)


def fix_duration(measure, expected):
    # Only do this for a non-pickup simple voice whose durations do not close.
    if any(measure.find(k) is not None for k in ('backup','forward','.//grace','.//chord')):
        return False
    actual = duration(measure)
    if not actual or actual==expected:
        return False
    changes=[]
    for n in measure.findall('note'):
        tm = n.find('time-modification')
        if tm is None:
            continue
        old = int(n.findtext('duration'))
        corrected = Fraction(old*int(tm.findtext('actual-notes')),int(tm.findtext('normal-notes')))
        if corrected.denominator!=1:
            return False
        changes.append((n,old,int(corrected)))
    # Unmarked tuplets sometimes come from fingering numerals over a beam.
    if changes and actual+sum(new-old for n,old,new in changes)==expected:
        for n,old,new in changes:
            n.find('duration').text = str(new)
            n.remove(n.find('time-modification'))
            for parent in n.findall('notations'):
                for t in parent.findall('tuplet'):
                    parent.remove(t)
        return True
    if not changes and actual>expected:
        matches = [n for n in measure.findall('note') if len(n.findall('dot'))==1
                   and int(n.findtext('duration'))==3*(actual-expected)]
        if len(matches)==1:
            n = matches[0]
            n.remove(n.find('dot'))
            n.find('duration').text = str(2*(actual-expected))
            return True
    return False


def positions(measure, visual):
    notes = [n for n in measure.findall('note') if n.find('pitch') is not None]
    if len(notes)!=len(visual):
        return {}
    if any(n.find('chord') is not None for n in notes):
        return {}
    if any(staff_step(n)!=h[1] for n,h in zip(notes,visual)):
        return {}
    return dict(zip(notes,visual))


def reject_empty_flat(page, row, anchors, measure, fifths):
    """A printed flat needs a stem to the left, above the notehead.

    Be conservative. Require near-white paper between the staff lines and
    only consider an isolated alteration where there is no prior accidental.
    """
    marks = measure.findall('note/accidental')
    if len(marks)!=1 or marks[0].text!='flat':
        return False
    note = next(n for n in measure.findall('note') if n.find('accidental') is not None)
    if note not in anchors or note.find('tie') is not None:
        return False
    pitch = note.find('pitch')
    if pitch.findtext('alter')!='-1' or pitch.findtext('step') in ('FCGDAEB' if fifths>0 else 'BEADGCF')[:abs(fifths)]:
        return False
    ordered = list(anchors)
    if any(staff_step(n)==staff_step(note) for n in ordered[ordered.index(note)+1:]):
        return False
    mid, gap = row[:2]
    x, step, _, confidence = anchors[note]
    if gap<9 or confidence < .77:
        return False
    y = mid+(4-step)*gap/2
    a,b = round(y-1.7*gap), round(y-.2*gap)
    if a<0 or x<2.2*gap:
        return False
    ink = np.asarray(page.crop((round(x-2.1*gap),a,round(x-.83*gap),b)))<180
    if ink.any(axis=1).mean()>.28:
        return False
    pitch.remove(pitch.find('alter'))
    note.remove(marks[0])
    return True


def _tie(note, kind):
    if note.find(f"tie[@type='{kind}']") is None:
        offset = 1 + int(kind=='start' and note.find("tie[@type='stop']") is not None)
        note.insert(list(note).index(note.find('duration'))+offset, ET.Element('tie',type=kind))
    notations = note.find('notations')
    if notations is None:
        notations = ET.SubElement(note,'notations')
    if notations.find(f"tied[@type='{kind}']") is None:
        offset = int(kind=='start' and notations.find("tied[@type='stop']") is not None)
        notations.insert(offset,ET.Element('tied',type=kind))


def connect_ties(measures, anchors):
    previous = None
    for m in measures:
        if m.find('backup') is not None or m.find('forward') is not None or not m.findall('note'):
            previous = None
            continue
        for note in m.findall('note'):
            before, previous = previous, note if note in anchors else None
            if before is None or previous is None:
                continue
            if staff_step(before)!=staff_step(note) or before.findtext('pitch/alter','0')!=note.findtext('pitch/alter','0'):
                continue
            if before.findtext('voice','1') != note.findtext('voice','1'):
                continue
            a, row_a, first = anchors[before]
            b, row_b, last = anchors[note]
            if row_a is row_b:
                linked = has_tie(a,row_a,first,last)
            else:
                linked = has_tie(a,row_a,first,None) and has_tie(b,row_b,None,last)
            if not linked:
                continue
            # A slur between the same two endpoints can be the same ink.
            for start in before.findall("notations/slur[@type='start']"):
                for stop in note.findall("notations/slur[@type='stop']"):
                    if stop.get('number','1')==start.get('number','1'):
                        before.find('notations').remove(start)
                        note.find('notations').remove(stop)
                        break
            _tie(before,'start')
            _tie(note,'stop')


def review(root, pages, notify):
    warnings=[]
    parts = root.findall('part')
    if len(parts)!=1:
        return ['识别到多个声部，暂不自动修正小节。请核对声部和小节线。']
    part = parts[0]
    groups = systems(part)
    rows = [(page,row) for page,lines in pages for row in lines]
    if (len(groups)!=len(rows) or not all(lines for _,lines in pages)
            or part.findtext('.//clef/sign')!='G'
            or any(c.findtext('sign')!='G' or c.findtext('line','2')!='2' for c in part.iter('clef'))
            or any(int(c.text)>1 for c in part.iter('staves'))):
        return ['谱行不适合单行高音谱复核。请检查音符、空小节及跨行连线。']
    output, anchors = [], {}
    flags = defaultdict(list)
    divisions, beats, beat_type, fifths = 1,4,4,0
    for k,(group,(page,row)) in enumerate(zip(groups,rows)):
        if k%3==0:
            notify(92+int(k/len(groups)*7),f'复核第 {k+1} / {len(groups)} 行')
        matched = match_bars(group, page, row)
        if not matched:
            flags['小节线位置存疑，保留原识别结果'].append(len(output)+1)
            matched = [(m,0,[]) for m in group]
        first = True
        for m,count,visual in matched:
            if m is None:
                m = ET.Element('measure')
            if first:
                first=False
                if m is not group[0]:
                    for child in list(group[0]):
                        if child.tag in ('print','attributes') or child.get('location')=='left':
                            group[0].remove(child)
                            m.append(child)
            for attr in m.findall('attributes'):
                divisions=int(attr.findtext('divisions',divisions))
                if attr.find('time/beats') is not None:
                    beats=sum(map(int,attr.findtext('time/beats').split('+')))
                    beat_type=int(attr.findtext('time/beat-type'))
                fifths=int(attr.findtext('key/fifths',fifths))
            expected = 4*beats*divisions//beat_type
            num = len(output)+1
            if count:
                rests = [full_rest(expected) for _ in range(count)]
                for attr in m.findall('attributes'):
                    for item in attr.findall('measure-style'):
                        if item.find('multiple-rest') is not None:
                            attr.remove(item)
                for element in reversed(list(m)):
                    if element.tag in ('print','attributes') or element.get('location')=='left':
                        rests[0].insert(0,element)
                    elif element.get('location')=='right':
                        rests[-1].append(element)
                flags['多小节休止已展开'].append(f'{num}–{num+count-1}')
                output.extend(rests)
                continue
            if lone_whole(visual) and m.find('note') is None and expected==4*divisions:
                clear_cursor(m,[whole_note(visual[0],fifths,divisions)])
                flags['按原图补回全音符'].append(num)
            if visual and clean_voices(m,expected):
                flags['合并疑似误分声部'].append(num)
            if matched and visual and num>1 and m.get('implicit')!='yes' and fix_duration(m,expected):
                flags['已按拍号校正时值'].append(num)
            if m.find('note') is None or (m.find('backup') is None and num>1 and duration(m)!=expected):
                flags['小节时值不足或超出，请复核'].append(num)
            if visual and len(m.findall('note/pitch'))!=len(visual):
                flags['原图与识别的符头数有差异'].append(num)
            locations = positions(m,visual)
            if reject_empty_flat(page,row,locations,m,fifths):
                flags['原图符头前无降号笔画，已移除疑似误读'].append(num)
            for note,head in locations.items():
                anchors[note] = page,row,head
            output.append(m)
    connect_ties(output, anchors)
    for m in list(part):
        if m.tag=='measure':
            part.remove(m)
    for i, m in enumerate(output,1):
        m.set('number',str(i))
        part.append(m)
    for title,locations in flags.items():
        warnings.append(title+'（第 '+ '、'.join(map(str,locations[:18]))+(' 等' if len(locations)>18 else '')+' 小节）')
    return warnings
