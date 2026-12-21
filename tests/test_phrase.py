"""Source-specific tracking, violin register, silence, and portable score checks."""
import unittest
import xml.etree.ElementTree as ET
import numpy as np
import engine
import melody
import notation
from phrase import (violin_register, active_length, check_target, clean_vocal,
                    periodicity, syllable_boundaries)


class PhraseTest(unittest.TestCase):
    def test_singing_register(self):
        rows = [[.5*i, .5*(i+1), pitch, .9] for i,pitch in enumerate((55,54,52,55,57))]
        original=[n[:] for n in rows]
        mapped, shifts = violin_register(rows)
        self.assertEqual(shifts,[12])
        self.assertEqual([n[2] for n in mapped],[67,66,64,67,69])
        self.assertEqual(rows,original)
        lower = [[0,.5,36,.8],[.5,1,48,.8],[2,3,88,.8]]
        self.assertEqual([n[2] for n in violin_register(lower)[0]],[60,72,88])
        self.assertEqual(violin_register([[0,.7,55,.8]])[1],[0])

    def test_rests_and_detours(self):
        rows=[[0,.5,64,.9],[.5,.59,65,.57],[.59,1,64,.93]]
        self.assertEqual(len(clean_vocal(rows)),1)
        rows[-1][0]=.81
        self.assertEqual(len(clean_vocal(rows)),3)
        self.assertEqual(active_length(np.r_[np.ones(210),np.zeros(700)],100),260)
        self.assertEqual(active_length(np.r_[np.ones(210),np.zeros(400)],100),610)
        self.assertEqual(active_length(np.r_[np.zeros(500),np.ones(1),np.zeros(500),np.ones(1)],100),1002)

    def test_route_contract(self):
        self.assertEqual(check_target({},None),'')
        for focus,stem in [('singing','violin'),('instrument','vocals'),('auto','mix')]:
            with self.assertRaises(ValueError):
                check_target(dict(mode='violin',inputStem=stem,melodyTarget=focus),np.ones(5))
        with self.assertRaises(ValueError):
            check_target(dict(mode='violin',inputStem='vocals',melodyTarget='singing'),None)

    def test_fundamental(self):
        t=np.arange(22050)/22050
        y=(np.sin(2*np.pi*220*t)+1.75*np.sin(2*np.pi*440*t)).astype('f')
        values=periodicity(y,(len(y)+255)//256)
        self.assertTrue(np.isfinite(values).all())
        self.assertGreater(values[20,57-36],values[20,69-36]+.3)

    def test_same_note_consonant(self):
        # An onset prediction alone is not a new syllable. The second
        # recording has the same pitch but a clear change of timbre.
        t=np.arange(22050)/22050
        voice=np.sin(2*np.pi*220*t)
        onset=np.zeros(86)
        onset[43]=.85
        values=periodicity(voice,86)
        self.assertEqual(syllable_boundaries(voice,0,86,57,onset,values,[]),[])
        changed=voice+np.where(t>.5,np.sin(2*np.pi*880*t),0)
        self.assertEqual(syllable_boundaries(changed,0,86,57,onset,values,[]),[43])
        self.assertEqual(syllable_boundaries(changed,0,86,57,onset,values,[44]),[44])

    def test_targeted_tone_with_intro(self):
        fs=engine.SR
        t=np.arange(fs*5)/fs
        v=np.zeros_like(t)
        for i,p in enumerate((50,52,53,55,57,55)):
            start=1+.5*i
            f=440*2**((p-69)/12)
            envelope=np.clip(np.minimum(t-start,start+.44-t)/.025,0,1)
            v+=envelope*(.24*np.sin(2*np.pi*f*t)+.09*np.sin(4*np.pi*f*t))
        x=(v+.17*np.sin(2*np.pi*587.33*t)).astype('f')
        v=v.astype('f')
        raw=melody.detect(v,fs,'violin',focus='singing',mix=x)
        self.assertEqual([n[2] for n in raw],[50,52,53,55,57,55])
        self.assertGreater(raw[0][0],.85)
        self.assertLess(raw[-1][1],4.2)
        opts=dict(mode='violin',inputStem='vocals',melodyTarget='singing',bpm=120,
                  step=1,title='Vocal',meter=4,shortBows=True,highPositions=False)
        pad=np.zeros(fs*6,dtype='f')
        s=engine.check(engine.make_score(np.r_[v,pad],opts,lambda *x:None,mix=np.r_[x,pad]))
        self.assertEqual([n[2] for n in s['tracks'][0]['notes']],[62,64,65,67,69,67])
        self.assertEqual(s['melodyInfo']['semitones'],[12])
        self.assertFalse(s['shortBows'])
        self.assertEqual(s['tracks'][0]['program'],41)
        self.assertIn(s['skippedPad'],(5,6))
        self.assertEqual(s['melodyTarget'],'singing')
        self.assertTrue(notation.midi(s).startswith(b'MThd'))
        self.assertTrue(ET.fromstring(notation.musicxml(s)).findall('.//pitch'))
        self.assertFalse(melody.detect(v*0,fs,'violin',focus='instrument',mix=x))

if __name__=='__main__':
    unittest.main()

