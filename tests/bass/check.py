"""Run from the project root via python tests/bass/check.py [audio.wav]."""
from pathlib import Path
import sys

import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import rhythm as r


def check_track(x, meter=4):
    result = r.analyze(x, 22050, meter=meter)
    prev = 0
    for a, b, midi, conf in result["bass"]:
        assert prev <= a < b <= len(x)/22050+.0001
        assert 0 <= conf <= 1 and isinstance(midi, int)
        prev = b
    print(result["bpm"],result["offset"],result["key"],result["minor"],result["chords"])
    return result


def synth(bpm=120,meter=4,pick=0,keyshift=0):
 beat=60/bpm
 total=(meter*8+pick)*beat
 x=np.zeros(int(22050*total))
 for i in range(-pick,8*meter):
  root,third=[(36,4),(41,4),(43,4),(36,4)][i//meter%4]
  start=round(22050*(i+pick)*beat)
  t=np.arange(round(22050*beat*.88))/22050
  for note in (root,root+24,root+24+third,root+31):
   x[start:start+len(t)] +=np.sin(2*np.pi*t*440*2**((note+keyshift-69)/12))*np.exp(-t/beat)*(1.4 if i%meter==0 else 1)
 return x

if __name__ == "__main__":
    for b,m,p,k,tonic in [(120,4,0,0,"C"),(100,3,0,2,"D"),(140,4,1,0,"C"),
                          (85,4,0,3,"Eb"),(160,4,0,0,"C")]:
        result = check_track(synth(b,m,p,k),m)
        assert result["bpm"] == b and abs(result["offset"] - p*60/b)<.04
        assert result["key"] == tonic and not result["minor"]
        assert len(result["chords"]) == 8 and result["chords"][0] == tonic
        assert result["bass"][0][2] == 36+k
    assert not r.analyze(np.zeros(22050),22050,bpm=109)["bass"]
    if len(sys.argv)>1:
        import soundfile as sf
        from scipy.signal import resample_poly
        x, sr = sf.read(sys.argv[1], always_2d=True)
        check_track(resample_poly(x.mean(axis=1),22050,sr))
