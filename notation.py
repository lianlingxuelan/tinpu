"""Engrave or play a monophonic-per-track score on a sixteenth-note grid."""
from dataclasses import dataclass
import re
import struct
from xml.etree import ElementTree as ET


_NATURAL = dict(zip("CDEFGAB", (0, 2, 4, 5, 7, 9, 11)))
_MAJOR = "Cb Gb Db Ab Eb Bb F C G D A E B F# C#".split()
_MINOR = "Ab Eb Bb F C G D A E B F# C# G# D# A#".split()
_TYPES = {16: "whole", 12: "half", 8: "half", 6: "quarter", 4: "quarter",
          3: "eighth", 2: "eighth", 1: "16th"}
_PPQ = 480


def _ascii(text):
    return str(text).replace("♯", "#").replace("♭", "b").strip()


def _fifths(score):
    key = _ascii(score["key"])
    names = _MINOR if score["minor"] else _MAJOR
    if key in names:
        return names.index(key) - 7
    # Accept enharmonic names outside the standard 15 key signatures.
    pitch = (_NATURAL[key[0]] + key.count("#") - key.count("b")) % 12
    return ((pitch + 3 * bool(score["minor"])) * 7 + 5) % 12 - 5


def _spellings(fifths, minor):
    """Choose diatonic spellings first, including B-sharp and C-flat."""
    signature = dict.fromkeys(_NATURAL, 0)
    for step in ("FCGDAEB" if fifths >= 0 else "BEADGCF")[:abs(fifths)]:
        signature[step] = 1 if fifths >= 0 else -1
    table = {(p + signature[s]) % 12: (s, signature[s]) for s, p in _NATURAL.items()}
    lead = (7 * fifths - 4) % 12 if minor else None
    for pitch in range(12):
        if pitch in table:
            continue
        if pitch in _NATURAL.values() and pitch != lead:
            table[pitch] = next((s, 0) for s, pc in _NATURAL.items() if pc == pitch)
            continue
        # Raise degree seven in minor, even in a flat key.
        sharp = pitch == lead or fifths > 0 or (fifths == 0 and pitch in (1, 6, 8))
        base = (pitch - 1 if sharp else pitch + 1) % 12
        step, alt = table[base]
        alt += 1 if sharp else -1
        if abs(alt) > 1 and pitch != lead:
            step, other = table[(pitch + 1 if sharp else pitch - 1) % 12]
            alt = other + (-1 if sharp else 1)
        table[pitch] = step, alt
    return signature, table


def _bars(score):
    width = 4 * int(score["meter"])
    pickup, length = int(score.get("pickup", 0)), int(score["length"])
    if width not in (8, 12, 16) or not 0 <= pickup < width or length <= 0:
        raise ValueError("Invalid time signature, pickup or score length")
    if pickup:
        yield 0, 0, min(pickup, length), width - pickup
    for number, start in enumerate(range(pickup, length, width), 1):
        yield number, start, min(start + width, length), 0


def _events(track, length):
    """Fill implicit rests, clipping to the declared score bounds."""
    pos = 0
    for idx, (onset, duration, pitch, *_) in enumerate(track["notes"]):
        start = max(pos, int(onset))
        end = min(length, int(onset) + int(duration))
        if start >= end:
            continue
        if start > pos:
            yield pos, start, None, -1
        if not 0 <= int(pitch) <= 127:
            raise ValueError("Invalid MIDI pitch")
        yield start, end, int(pitch), idx
        pos = end
    if pos < length:
        yield pos, length, None, -1


def _size(at, remaining, width, rest):
    """Expose beat boundaries without tying every longer note."""
    for d in _TYPES:
        if d > remaining:
            continue
        if d >= 4:
            if at % 4:
                continue
            if d == 8 and width == 16 and at % 8:
                continue
            if d in (6, 12) and (rest or at % 8 and not (d == 12 and at == 4)):
                continue
        elif d == 3 and at % 4 not in (0, 1):
            continue
        elif d == 2 and at % 4 == 3:
            continue
        return d


@dataclass
class _Piece:
    at: int
    size: int
    pitch: int | None
    note_id: str
    incoming: bool = False
    outgoing: bool = False
    beam: str = ""
    secondary: str = ""


def _beam(notes):
    """Beam within beats and explicitly mark isolated sixteenth hooks."""
    i = 0
    while i < len(notes):
        j = i
        while (j < len(notes) and notes[j].at // 4 == notes[i].at // 4
               and notes[j].pitch is not None and notes[j].size < 4):
            j += 1
        if j - i > 1:
            for k in range(i, j):
                n = notes[k]
                n.beam = "begin" if k == i else "end" if k == j-1 else "continue"
                if n.size == 1:
                    left = k > i and notes[k-1].size == 1
                    right = k+1 < j and notes[k+1].size == 1
                    if left or right:
                        n.secondary = "continue" if left and right else "end" if left else "begin"
                    else:
                        n.secondary = "backward hook" if k == j-1 else "forward hook"
        i = max(i + 1, j)


def _measures(score, track, track_index):
    width = 4 * int(score["meter"])
    stream = _events(track, int(score["length"]))
    a, b, pitch, idx = next(stream)
    for number, start, end, phase in _bars(score):
        pieces = []
        t = start
        while t < end:
            if t == b:
                a, b, pitch, idx = next(stream)
            at = phase + t - start
            remaining = min(b, end)-t
            size = width if remaining == width else _size(at, remaining, width, pitch is None)
            nid = f"n{track_index}_{idx}_{t}" if pitch is not None else ""
            pieces.append(_Piece(at, size, pitch, nid, a < t, t+size < b))
            t += size
        _beam(pieces)
        yield number, pieces, end-start < width


def _add(parent, tag, value=None, **attrs):
    child = ET.SubElement(parent, tag, attrs)
    if value is not None:
        child.text = str(value)
    return child


def _chord(measure, name):
    match = re.fullmatch(r"([A-G])([#b]?)(m?)", _ascii(name))
    if not match:
        return
    letter, alter, minor = match.groups()
    harmony = _add(measure, "harmony", placement="above")
    root = _add(harmony, "root")
    _add(root, "root-step", letter)
    if alter:
        _add(root, "root-alter", 1 if alter == "#" else -1)
    _add(harmony, "kind", "minor" if minor else "major", text=minor)


def _note(measure, n, full_rest, table, signature, seen):
    note = _add(measure, "note")
    ties = []
    accidental = None
    if n.pitch is None:
        _add(note, "rest", **({"measure": "yes"} if full_rest else {}))
    else:
        note.set("id", n.note_id)
        pitch = _add(note, "pitch")
        step, alt = table[n.pitch % 12]
        octave = (n.pitch - _NATURAL[step] - alt) // 12 - 1
        _add(pitch, "step", step)
        if alt:
            _add(pitch, "alter", alt)
        _add(pitch, "octave", octave)
        if n.incoming:
            ties.append("stop")
        else:
            if seen.get((step, octave), signature[step]) != alt:
                accidental = {-2: "flat-flat", -1: "flat", 0: "natural", 1: "sharp", 2: "double-sharp"}[alt]
            seen[step, octave] = alt
        if n.outgoing:
            ties.append("start")
    _add(note, "duration", n.size)
    for kind in ties:
        _add(note, "tie", type=kind)
    _add(note, "voice", 1)
    if not full_rest:
        _add(note, "type", _TYPES[n.size])
        if n.size in (3, 6, 12):
            _add(note, "dot")
    if accidental:
        _add(note, "accidental", accidental)
    if n.beam:
        _add(note, "beam", n.beam, number="1")
    if n.secondary:
        _add(note, "beam", n.secondary, number="2")
    if ties:
        notations = _add(note, "notations")
        for kind in ties:
            _add(notations, "tied", type=kind)


def _clean(text):
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]", "", str(text))


def _channel(i):
    return (i % 15) + int(i % 15 >= 9)  # GM channel 10 is reserved for drums.


def _program(track):
    return min(128, max(1, int(track.get("program", 1))))


def musicxml(score):
    """Return uncompressed UTF-8 MusicXML, ready for a notation editor."""
    root = ET.Element("score-partwise", version="4.0")
    _add(_add(root, "work"), "work-title", _clean(score["title"]))
    part_list = _add(root, "part-list")
    tracks = score["tracks"]
    for i, track in enumerate(tracks):
        pid = f"P{i+1}"
        item = _add(part_list, "score-part", id=pid)
        name = _clean(track["name"])
        _add(item, "part-name", name)
        inst = _add(item, "score-instrument", id=pid+"-I1")
        _add(inst, "instrument-name", name)
        gm = _add(item, "midi-instrument", id=pid+"-I1")
        _add(gm, "midi-channel", _channel(i)+1)
        _add(gm, "midi-program", _program(track))

    fifths = _fifths(score)
    signature, table = _spellings(fifths, score["minor"])
    chords = score.get("chords", ())
    for i, track in enumerate(tracks):
        part = _add(root, "part", id=f"P{i+1}")
        for index, (number, pieces, short) in enumerate(_measures(score, track, i)):
            m = _add(part, "measure", number=str(number))
            if short:
                m.set("implicit", "yes")
            if index == 0:
                _add(_add(m, "print"), "measure-numbering", "system")
                attrs = _add(m, "attributes")
                _add(attrs, "divisions", 4)
                key = _add(attrs, "key")
                _add(key, "fifths", fifths)
                _add(key, "mode", "minor" if score["minor"] else "major")
                time = _add(attrs, "time")
                _add(time, "beats", score["meter"])
                _add(time, "beat-type", 4)
                sign = track["clef"]
                clef = _add(attrs, "clef")
                _add(clef, "sign", sign)
                _add(clef, "line", {"G": 2, "F": 4, "C": 3}[sign])
                if i == 0:
                    bpm = f'{float(score["bpm"]):.2f}'.rstrip("0").rstrip(".")
                    direction = _add(m, "direction", placement="above")
                    mark = _add(_add(direction, "direction-type"), "metronome")
                    _add(mark, "beat-unit", "quarter")
                    _add(mark, "per-minute", bpm)
                    _add(direction, "sound", tempo=bpm)
            if i == 0 and 0 < number <= len(chords):
                _chord(m, chords[number-1])
            seen = {}
            for n in pieces:
                full_rest = not short and len(pieces) == 1 and n.pitch is None
                _note(m, n, full_rest, table, signature, seen)
        _add(_add(m, "barline", location="right"), "bar-style", "light-heavy")
    ET.indent(root, space="  ")
    return (b'<?xml version="1.0" encoding="UTF-8"?>\n'
            b'<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" '
            b'"http://www.musicxml.org/dtds/partwise.dtd">\n'
            + ET.tostring(root, encoding="utf-8") + b"\n")


def _vlq(n):
    result = [n & 127]
    n >>= 7
    while n:
        result.append(128 | (n & 127))
        n >>= 7
    return bytes(reversed(result))


def _meta(kind, data):
    return bytes([255, kind]) + _vlq(len(data)) + data


def _chunk(events, length):
    data = bytearray()
    prev = 0
    for t, event in events:
        data.extend(_vlq((t-prev) * (_PPQ // 4)))
        data.extend(event)
        prev = t
    data.extend(_vlq((length-prev) * (_PPQ // 4)))
    data.extend(b"\xff\x2f\x00")
    return b"MTrk" + struct.pack(">I", len(data)) + data


def midi(score):
    """Return an SMF type 1 with a conductor track and one part per voice."""
    length = int(score["length"])
    tempo = round(60_000_000 / float(score["bpm"]))
    events = [
        (0, _meta(3, _clean(score["title"]).encode())),
        (0, _meta(0x51, tempo.to_bytes(3, "big"))),
        (0, _meta(0x58, bytes([int(score["meter"]), 2, 24, 8]))),
        (0, _meta(0x59, struct.pack("bB", _fifths(score), int(score["minor"])))),
    ]
    chords = score.get("chords", ())
    for number, start, _, _ in _bars(score):
        if 0 < number <= len(chords) and chords[number-1]:
            events.append((start, _meta(6, _clean(chords[number-1]).encode())))
    chunks = [_chunk(events, length)]
    for i, track in enumerate(score["tracks"]):
        channel = _channel(i)
        events = [(0, _meta(3, _clean(track["name"]).encode())),
                  (0, bytes([0xC0+channel, _program(track)-1]))]
        for start, end, pitch, _ in _events(track, length):
            if pitch is not None:
                events.append((start, bytes([0x90+channel, pitch, 86])))
                events.append((end, bytes([0x80+channel, pitch, 0])))
        chunks.append(_chunk(events, length))
    return struct.pack(">4sIHHH", b"MThd", 6, 1, len(chunks), _PPQ) + b"".join(chunks)

