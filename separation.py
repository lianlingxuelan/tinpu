"""Local six-source estimation. See models/NOTICE.demucs.txt for provenance."""
from pathlib import Path
from functools import lru_cache
import io
import os
import wave

import numpy as np
from scipy.fft import rfft, irfft

RATE = 44100
N = 343980
HOP = 1024
FFT = HOP * 4
WINDOW = np.hanning(FFT+1)[:-1].astype('f')
SOURCES = ('drums','bass','other','vocals','guitar','piano')
CHOICES = ('other','vocals','bass','drums','guitar','piano','music')
MODEL = Path(__file__).resolve().parent/'models'/'htdemucs_6s.onnx'


@lru_cache(maxsize=1)
def _session():
    if not MODEL.is_file():
        raise ValueError('缺少六轨分离模型，请重新解压完整的听谱软件包。')
    import onnxruntime as ort
    config=ort.SessionOptions()
    config.intra_op_num_threads=min(5,os.cpu_count() or 2)
    config.inter_op_num_threads=1
    config.add_session_config_entry('session.intra_op.allow_spinning','0')
    return ort.InferenceSession(str(MODEL),config,providers=['CPUExecutionProvider'])


def _features(x):
    # The graph expects 336 centred frames, no Nyquist bin, with a
    # 1.5-hop reflected border and orthonormal Fourier scaling.
    pad=3*HOP//2
    frames=np.lib.stride_tricks.sliding_window_view(
        np.pad(x,(pad,pad+(-N)%HOP),mode='reflect'),FFT)[::HOP]
    z=rfft(frames*WINDOW,norm='ortho')[:,:-1].T
    return np.stack((z.real,z.imag,z.real,z.imag))[None]


def _synthesize(spec):
    # Average stereo in the complex domain. Omitted leading/trailing
    # frames are zero. In the retained region four Hann squares sum to 1.5.
    z=(spec[:,0]+spec[:,2]+1j*(spec[:,1]+spec[:,3]))*.5
    frames=irfft(z.transpose(0,2,1),n=FFT,norm='ortho')
    frames*=WINDOW/1.5
    blocks=frames.reshape(len(z),-1,4,HOP)
    out=np.zeros((len(z),blocks.shape[1]+3,HOP),'f')
    for k in range(4):
        out[:,k:k+blocks.shape[1]]+=blocks[:,:,k]
    start=3*HOP//2
    return out.reshape(len(z),-1)[:,start:start+N]


def _chunk(session,x):
    mix=np.stack((x,x))[None]
    spec,wav=session.run(['spec','wav'],{'mix':mix,'mag':_features(x)})
    result=_synthesize(spec[0])+wav[0].mean(axis=1)
    if result.shape!=(len(SOURCES),N) or not np.isfinite(result).all():
        raise ValueError('分轨结果异常，请检查音频或模型。')
    return result


def separate(x,progress):
    if x.ndim!=1 or not int(.65*RATE)<=len(x)<=600*RATE or not np.isfinite(x).all():
        raise ValueError('请选择 0.65 秒至 10 分钟的音频。')
    x=np.clip(x,-1,1).astype('f',copy=False)
    x=x-x.mean()
    std=float(x.std())
    if std<1e-6:
        raise ValueError('没有检测到声音，请换一段录音。')
    progress(.03,'加载本地六轨分离模型')
    session=_session()
    stride=3*N//4
    offsets=list(range(0,max(1,len(x)-N+stride),stride))
    # Use real context around the final partial chunk, then crop to length.
    offsets[-1]=max(0,len(x)-N)
    weight=np.minimum(np.arange(1,N+1,dtype='f'),np.arange(N,0,-1,dtype='f'))
    sums=np.zeros(len(x),'f')
    out=np.zeros((len(SOURCES),len(x)),'f')
    for i,offset in enumerate(offsets):
        progress(.06+.90*i/len(offsets),f'分离六个声部 · {i+1} / {len(offsets)}')
        segment=x[offset:offset+N]/std
        size=len(segment)
        pad=(N-size)//2
        if size<N:
            segment=np.pad(segment,(pad,N-size-pad))
        block=_chunk(session,segment)
        part=slice(pad,pad+size)
        out[:,offset:offset+size]+=block[:,part]*weight[part]
        sums[offset:offset+size]+=weight[part]
    out*=std/sums
    progress(.98,'整理分轨试听')
    stems=dict(zip(SOURCES,out))
    stems['music']=x-stems['vocals']
    return stems


def wav_bytes(samples):
    buf=io.BytesIO()
    with wave.open(buf,'wb') as w:
        w.setparams((1,2,RATE,0,'NONE','NONE'))
        w.writeframes((samples*32768).round().clip(-32768,32767).astype('<i2').tobytes())
    return buf.getvalue()
