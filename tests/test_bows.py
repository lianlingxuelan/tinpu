import numpy as np
from strings_mix import refine, SR

def test_bows():
    for bpm,midi in [(100,67),(128,73),(160,76)]:
        unit=15/bpm
        t=np.arange(round(32*unit*SR))/SR
        phase=t/(unit*2)%1
        f=440*2**((midi-69)/12)
        tone=sum(.2*np.sin(2*np.pi*k*f*t)/k for k in range(1,9))
        vocal=.22*np.sin(2*np.pi*330*t)
        notes=[[0,32,midi,.91]]
        for name,x in [('silent',t*0),('held',tone+vocal),('short',tone*np.sin(np.pi*phase)**3+vocal)]:
            result=refine(x.astype('f'),notes,0,unit,0)
            print(name,bpm,len(result))
            if name=='short':
                assert len(result)>=12
            else:
                assert result==notes
if __name__=='__main__':
    test_bows()
