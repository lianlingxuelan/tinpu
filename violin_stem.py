"""Local, experimental solo violin estimator. See models/NOTICE.violin.txt."""
from pathlib import Path
from functools import lru_cache
import os

import numpy as np
from scipy.fft import rfft
from scipy.signal import istft

RATE=44100
WINDOW=np.hanning(2049)[:-1].astype('f')
HOP=512
CHUNK=319*HOP
FADE=42*HOP
MODEL=Path(__file__).resolve().parent/'models'/'violin.onnx'


@lru_cache(maxsize=1)
def _session():
    import onnxruntime as ort
    if not MODEL.is_file():
        raise ValueError('未找到小提琴模型，可先用其他乐器分轨。')
    cfg=ort.SessionOptions()
    cfg.intra_op_num_threads=min(5,os.cpu_count() or 2)
    cfg.inter_op_num_threads=1
    cfg.add_session_config_entry('session.intra_op.allow_spinning','0')
    return ort.InferenceSession(str(MODEL),cfg,providers=['CPUExecutionProvider'])


def _chunk(session,x):
    z=rfft(np.lib.stride_tricks.sliding_window_view(
        np.pad(x,1024,mode='reflect'),2048)[::HOP]*WINDOW)
    # Model channels are [real L, imag L, real R, imag R] for each bin.
    data=np.stack([z.real,z.imag]*2,-1).reshape(320,4100)
    y=session.run(['mask'],{'bins':data})[0]
    mask=y.reshape(320,1025,2,2).mean(2)
    filtered=z*(mask[:,:,0]+1j*mask[:,:,1])
    filtered[:,0]=0
    return istft(filtered.T/1024,fs=RATE,nperseg=2048,noverlap=1536)[1]


def separate(x,progress):
    if x.ndim!=1 or not int(.65*RATE)<=len(x)<=600*RATE or not np.isfinite(x).all():
        raise ValueError('请选择 0.65 秒至 10 分钟的音频。')
    if x.std()<1e-6:
        raise ValueError('没有检测到声音，请换一段录音。')
    progress(.02,'准备小提琴专用模型')
    session=_session()
    result=np.zeros_like(x)
    ramp=np.linspace(0,1,FADE,dtype='f')
    stride=CHUNK-FADE
    count=1+max(0,len(x)-CHUNK+stride-1)//stride
    for i in range(count):
        progress(.04+.94*i/count,f'提取小提琴 · {i+1} / {count}')
        start=i*stride
        sample=x[start:start+CHUNK]
        block=_chunk(session,np.pad(sample,(0,CHUNK-len(sample))))[:len(sample)]
        if i:
            block[:FADE]*=ramp
        if i<count-1:
            block[-FADE:]*=1-ramp
        result[start:start+len(block)]+=block
    if not np.isfinite(result).all():
        raise ValueError('分轨结果异常，请检查音频。')
    progress(.99,'生成小提琴与伴奏')
    return {'violin':result,'backing':x-result}
