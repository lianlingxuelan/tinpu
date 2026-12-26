"""TingPu • Windows local transcription studio, no remote services."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlsplit,unquote
from pathlib import Path
import os, sys, time, threading, webbrowser, traceback, json, secrets
from engine import make_score,check,LIMIT,SR
BASE=Path(__file__).resolve().parent
WEB=BASE/'web'
last=time.monotonic()
busy=threading.Lock()
# One result per workspace, so training examples do not evict the editor's stems.
stem_jobs={'editor':None,'study':None}
def find_job(token):
    return next((job for job in stem_jobs.copy().values() if job and job[0]==token),None)
cancel_job=threading.Event()
key=secrets.token_hex(18)
def encode(data):
    return json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode()
def report():
    if sys.stderr is not None:traceback.print_exc()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def setup(self):
        super().setup()
        self.connection.settimeout(60)
    def address_ok(self):
        return self.headers.get('Host')==self.server.root[7:] and self.headers.get('Origin',self.server.root)==self.server.root
    def headers_for(self,typ,length=None,status=200):
        self.send_response(status)
        self.send_header('Content-Type',typ)
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
        self.send_header('Cache-Control','no-store')
        self.send_header('Connection','close')
        if length is not None:self.send_header('Content-Length',str(length))
        self.end_headers()
    def send(self,data,typ='application/json',status=200):
        self.headers_for(typ,len(data),status); self.wfile.write(data)
    def do_GET(self):
        global last
        if not self.address_ok():return self.send(b'',status=403)
        path=urlsplit(self.path).path
        if path=='/': path='/index.html'
        if path not in ('/index.html','/app.js','/app.css','/icons.js','/practice.js','/practice-score.js','/metronome.js','/violin.js','/ensemble.js','/follow.js','/follow.css','/practice.css','/scan.js','/study.js','/study.css','/compare.js','/compare.css','/score-import.js','/study-music.js','/study-staff.js','/icon.svg','/vendor/verovio.mjs','/vendor/verovio-module.mjs','/demo.wav'):
            return self.send(b'',status=404)
        last=time.monotonic()
        f=WEB/path[1:]
        if not f.is_file():return self.send(b'',status=404)
        data=f.read_bytes()
        if path=='/index.html':data=data.replace(b'__SESSION__',key.encode())
        self.send(data,{'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.wav':'audio/wav'}[f.suffix])
    def do_POST(self):
        global last
        if not self.address_ok() or self.headers.get('X-Session')!=key:return self.send(b'',status=403)
        last=time.monotonic()
        if self.path=='/cancel':
            if busy.locked():cancel_job.set()
            return self.send(b'{}')
        if self.path=='/ping':return self.send(b'{}')
        if self.path=='/quit':
            self.send(b'{}');self.server.shutdown();return
        try:
            n=int(self.headers.get('Content-Length','0'))
            if self.path=='/omr':
                if not 0<n<=32*1024**2:
                    return self.send(encode({'error':'谱页总大小须在 32 MB 以内。'}),status=413)
                if not busy.acquire(blocking=False):
                    return self.send(encode({'error':'正有其他识别任务，请稍后再试。'}),status=409)
                try:
                    options=json.loads(unquote(self.headers.get('X-Options','{}')))
                    data=self.rfile.read(n)
                    self.headers_for('application/x-ndjson')
                    def write(row):
                        self.wfile.write(encode(row)+b'\n')
                        self.wfile.flush()
                    try:
                        from omr import recognize,ScanError
                        write(recognize(data,options,lambda q,label:write({'progress':q,'label':label})))
                    except (ConnectionError,TimeoutError):pass
                    except ImportError:
                        report()
                        write({'error':'未安装识谱依赖，请先按 README 配置识谱环境，再运行源码版。'})
                    except ScanError as exc:
                        write({'error':str(exc)})
                    except Exception:
                        report()
                        write({'error':'识谱失败，请检查图片、PDF 或本地识谱引擎。'})
                finally:
                    busy.release()
                    last=time.monotonic()
                return
            if self.path.startswith('/study/'):
                from study_store import handle
                return handle(self,n)
            limit={'/separate':8*SR*LIMIT,'/analyze':4*SR*LIMIT,'/stem':512}.get(self.path,2000000)
            if n<1 or n>limit:return self.send(b'',status=413)
            if self.path=='/stem':
                params=json.loads(self.rfile.read(n))
                job=find_job(params.get('id'))
                if not job:
                    return self.send(b'',status=410)
                stem=params.get('stem')
                if not isinstance(stem,str) or stem not in job[1]:
                    return self.send(b'',status=404)
                from separation import wav_bytes
                return self.send(wav_bytes(job[1][stem]),'audio/wav')
            if self.path in ('/analyze','/separate'):
                if n%4:return self.send(b'',status=400)
                if not busy.acquire(blocking=False):return self.send(encode({'error':'另一个任务正在处理中，请稍后重试。'}),status=409)
                try:
                    cancel_job.clear()
                    options=json.loads(unquote(self.headers.get('X-Options','{}')))
                    data=self.rfile.read(n)
                    self.headers_for('application/x-ndjson')
                    def emit(row):
                        self.wfile.write(encode(row)+b'\n');self.wfile.flush()
                    earlier=-1
                    def progress(q,label):
                        nonlocal earlier
                        if cancel_job.is_set():raise ValueError('已停止处理，可更改设置后重试。')
                        if int(q*100)>earlier:
                            earlier=int(q*100);emit({'progress':earlier,'label':label})
                    try:
                        progress(.02,'读取本地音频')
                        import numpy as np
                        audio=np.frombuffer(data,dtype='<f4')
                        if self.path=='/separate':
                            import hashlib
                            from scipy.signal import resample_poly
                            if options.get('target') in ('violin','backing'):
                                from violin_stem import separate
                                choices=('violin','backing')
                            else:
                                from separation import separate,CHOICES as choices
                            digest=hashlib.sha256(data).digest()
                            scope='study' if options.get('study') and choices[0]=='violin' else 'editor'
                            cached=stem_jobs[scope]
                            if not cached or cached[3]!=digest:
                                cached=None
                                if scope=='study' and stem_jobs['editor'] and stem_jobs['editor'][3]==digest:
                                    cached=stem_jobs['editor']
                            stems=dict(cached[1]) if cached else {}
                            if choices[0] not in stems:
                                from phrase import active_length
                                end=active_length(audio,44100)
                                result=separate(audio[:end],progress)
                                # Leave playback/download length and later alignment intact.
                                for k in choices:
                                    track=result[k]
                                    stems[k]=np.pad(track,(0,len(audio)-end)) if end<len(audio) else track
                            progress(1.,'分轨完成')
                            uid=secrets.token_hex(16)
                            if scope=='study':stems={'violin':stems['violin']}
                            stem_jobs[scope]=(uid,stems,cached[2] if cached else resample_poly(audio,1,2),digest)
                            emit({'id':uid,'stems':list(stems)})
                            return
                        mix=None
                        if options.get('separationId'):
                            job=find_job(options['separationId'])
                            if not job or options.get('inputStem') not in job[1]:
                                raise ValueError('分轨已过期，请重新分轨。')
                            mix=job[2]
                            if abs(len(mix)-len(audio))>2:
                                raise ValueError('音频时长与分轨不符，请重新分轨。')
                        score=check(make_score(audio,options,progress,mix=mix))
                        progress(1.,'识别完成')
                        emit({'score':score})
                    except (BrokenPipeError,ConnectionError):return
                    except ValueError as exc:
                        report();emit({'error':str(exc) if any('\u4e00'<=c<='\u9fff' for c in str(exc)) else '音频分析失败，请换一段录音重试。'})
                    except Exception:
                        report();emit({'error':'音频分析失败。请确认程序文件完整，重启后再试。'})
                finally:
                    busy.release();last=time.monotonic()
                return
            if self.path in ('/musicxml','/midi'):
                import notation
                s=check(json.loads(self.rfile.read(n)))
                if self.path=='/musicxml':return self.send(notation.musicxml(s),'application/vnd.recordare.musicxml+xml')
                return self.send(notation.midi(s),'audio/midi')
            self.send(b'',status=404)
        except (ConnectionError,TimeoutError):return
        except Exception:
            report();self.send(encode({'error':'无法读取乐谱，请检查输入。'}),status=400)
def run():
    host=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    host.root=f'http://127.0.0.1:{host.server_port}'
    def watch():
        while True:
            time.sleep(12)
            if not busy.locked() and time.monotonic()-last>300:host.shutdown();return
    threading.Thread(target=watch,daemon=True).start()
    if sys.stdout:print(host.root,flush=True)
    if '--no-browser' not in sys.argv:
        webbrowser.open(host.root+('#practice' if '--practice' in sys.argv else ''))
    try:host.serve_forever()
    finally:host.server_close()
if __name__=='__main__':run()

