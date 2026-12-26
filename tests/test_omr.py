"""Local pipeline boundaries and music repairs, without a JVM or private scores."""
import io
import unittest
from xml.etree import ElementTree as ET
from unittest.mock import patch
from zipfile import ZipFile

import omr

try:
    from PIL import Image, ImageDraw
    import omr_repair as repair
    from omr_grid import grid, multirest
    from omr_arcs import has_tie
except ImportError:
    Image = None


class TransportTests(unittest.TestCase):
    def test_file_boundaries(self):
        png = b'\x89PNG\r\n\x1a\n' + b'x'
        jpg = b'\xff\xd8\xff' + b'y'
        self.assertEqual(omr.split_input(png+jpg, {'sizes':[9,4]}), [png,jpg])
        for data, sizes in ((b'bad',[3]), (jpg,[True]), (jpg,[5]), (png,[0,9]),
                            (png*13,[9]*13), (b'%PDF-'+jpg,[5,4])):
            with self.assertRaises(omr.ScanError):
                omr.split_input(data, {'sizes':sizes})

    def test_paths_removed_from_engine_xml(self):
        out = io.BytesIO()
        with ZipFile(out,'w') as z:
            z.writestr('score.xml', b'<score-partwise><identification><source>private</source>'
                b'<miscellaneous>private</miscellaneous></identification><credit>private</credit>'
                b'<part><measure><note><pitch/></note></measure></part></score-partwise>')
        self.assertNotIn(b'private', ET.tostring(omr.musicxml(out)))


@unittest.skipUnless(Image, 'Install the scan dependencies')
class ScanTests(unittest.TestCase):
    def test_png_and_bad_inputs(self):
        out = io.BytesIO()
        Image.new('RGBA',(500,500),(0,0,0,0)).save(out,format='PNG')
        self.assertEqual(next(omr.images([out.getvalue()])).getextrema(), (255,255))
        with self.assertRaises(omr.ScanError):
            omr.prepare([out.getvalue()],None,lambda *a:None)
        with self.assertRaises(omr.ScanError):
            list(omr.images([b'\xff\xd8\xffbroken']))

    def test_staff_grid(self):
        page = Image.new('L',(720,200),'white')
        draw = ImageDraw.Draw(page)
        for y in range(68,140,16):
            draw.line((25,y,695,y),0,2)
        draw.line((360,68,360,132),0,2)
        rows = grid(page)
        self.assertEqual(len(rows),1)
        row = rows[0]
        self.assertEqual(len(row[4]),3)
        self.assertAlmostEqual(row[4][1],360,delta=2)
        self.assertEqual(multirest(page,row,25,360),0)
        self.assertFalse(has_tie(page,row,(120,3),(176,3)))

    def test_pitches_by_key(self):
        note = repair.whole_note((0,1,'whole',1.),2,12)
        self.assertEqual(note.findtext('pitch/step'),'F')
        self.assertEqual(note.findtext('pitch/alter'),'1')
        self.assertEqual(note.findtext('duration'),'48')
        self.assertEqual(repair.staff_step(note),1)
        note = repair.whole_note((0,-3,'whole',1.),-1,12)
        self.assertEqual(note.findtext('pitch/step'),'B')
        self.assertEqual(note.findtext('pitch/alter'),'-1')
        self.assertEqual(note.findtext('pitch/octave'),'3')

    def test_multirest_preserves_header_then_restores_missing_whole(self):
        root = ET.fromstring('<score-partwise><part><measure number="1" width="120">'
            '<attributes><divisions>8</divisions><clef><sign>G</sign><line>2</line></clef>'
            '</attributes><note><pitch><step>E</step><octave>4</octave></pitch>'
            '<duration>32</duration></note></measure></part></score-partwise>')
        page = Image.new('L',(220,200),'white')
        row = (100,10,20,200,[20,80,140,200])
        with patch.object(repair,'multirest',side_effect=[3,0,0]), \
                patch.object(repair,'heads',return_value=[(110,0,'whole',.95),(175,1,'whole',.95)]):
            repair.review(root,[(page,[row])],lambda *a:None)
        bars = root.findall('part/measure')
        self.assertEqual(len(bars),5)
        self.assertEqual([m.findtext('note/duration') for m in bars],['32']*5)
        self.assertEqual(bars[0].findtext('attributes/divisions'),'8')
        self.assertEqual(bars[-1].findtext('note/pitch/step'),'F')

    def test_keep_real_tuplets_and_unmatched_geometry(self):
        node = ET.fromstring('<measure>'+3*('<note><duration>4</duration><type>eighth</type>'
            '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes>'
            '</time-modification></note>')+'</measure>')
        self.assertFalse(repair.fix_duration(node,12))
        self.assertEqual(len(node.findall('note/time-modification')),3)
        root = ET.fromstring('<score-partwise><part><measure/></part></score-partwise>')
        before = ET.tostring(root)
        self.assertTrue(repair.review(root,[],lambda *a:None))
        self.assertEqual(before, ET.tostring(root))


if __name__ == '__main__':
    unittest.main()
