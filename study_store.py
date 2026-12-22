"""TingPu learning library. Only the authenticated local POST handler uses this module."""
from contextlib import closing
from pathlib import Path
from urllib.parse import unquote
import hashlib
import json
import os
import re
import secrets
import sqlite3
import sys
import tempfile
import time


MAX_JSON = 8 * 1024 * 1024
MAX_FILE = 220 * 1024 * 1024
CHUNK = 1024 * 1024
MIME = {
    'mp3': 'audio/mpeg', 'wav': 'audio/wav', 'flac': 'audio/flac', 'ogg': 'audio/ogg',
    'm4a': 'audio/mp4', 'aac': 'audio/aac', 'webm': 'audio/webm', 'opus': 'audio/ogg',
    'mp4': 'video/mp4', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png',
    'webp': 'image/webp', 'avif': 'image/avif', 'gif': 'image/gif', 'bmp': 'image/bmp',
    'pdf': 'application/pdf', 'mid': 'audio/midi', 'midi': 'audio/midi',
    'musicxml': 'application/vnd.recordare.musicxml+xml', 'mxl': 'application/vnd.recordare.musicxml',
    'tingpu': 'application/json', 'json': 'application/json', 'csv': 'text/csv',
}


class Problem(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


def _encode(data):
    return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()


def _object(data):
    value = json.loads(data)
    if not isinstance(value, dict):
        raise ValueError
    return value


def _root():
    override = os.environ.get('TINGPU_STUDY_DIR')
    if override:
        return Path(override)
    if not getattr(sys, 'frozen', False):
        project = Path(__file__).resolve().parent
    else:
        exe = Path(sys.executable).resolve()
        # Only use a checkout for dist/vX.Y/TingPu/TingPu.exe built inside it.
        if (len(exe.parents) >= 4 and exe.parent.name.lower() == 'tingpu'
                and re.fullmatch(r'v\d+\.\d+', exe.parents[1].name, re.I)
                and exe.parents[2].name.lower() == 'dist'
                and (exe.parents[3] / 'study_store.py').is_file()):
            project = exe.parents[3]
        else:
            project = Path.home() / 'Projects' / 'TingPu'
    # 0.7 shares the 0.6 library and its existing practice records.
    return project / '学习资料' / '0.6'


def _initialize(db):
    # Only the small summary is read for the library list. Store all progress and
    # the corresponding summary in one transaction, independent of the UI port.
    db.executescript("""
        CREATE TABLE IF NOT EXISTS samples (
            id TEXT PRIMARY KEY, updated INTEGER NOT NULL, summary BLOB NOT NULL, doc BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS files (
            digest TEXT PRIMARY KEY, mime TEXT NOT NULL, body BLOB NOT NULL
        );
    """)


def _save(db, request):
    doc = request.get('doc')
    if not isinstance(doc, dict) or not isinstance(doc.get('title'), str) or not doc['title'].strip():
        raise Problem(400, '请为样本填写曲名。')
    marks, ref, variants = (doc.get(key, []) for key in ('marks', 'ref', 'variants'))
    if not all(isinstance(rows, list) for rows in (marks, ref, variants)):
        raise Problem(400, '复习标记、参考音符和对照方案应为列表。')
    if any(type(n) is not int or n < 1 for n in marks):
        raise Problem(400, '请检查复习标记的小节号。')
    arena = bool(doc.get('arena'))
    summary = dict(title=doc['title'].strip(), marks=marks, count=len(ref), variants=len(variants),
                   pending=bool(doc.get('pending', not arena and (not ref or not variants))), arena=arena)
    payload, info = _encode(doc), _encode(summary)
    if len(payload) > MAX_JSON:
        raise Problem(413, '样本数据超过 8 MB，请缩短片段或减少对照方案。')
    sample_id = request.get('id')
    with db:
        db.execute('BEGIN IMMEDIATE')
        now = time.time_ns() // 1_000_000
        if sample_id is None or sample_id == '':
            sample_id = secrets.token_hex(16)
            db.execute('INSERT INTO samples VALUES (?,?,?,?)', (sample_id, now, info, payload))
        else:
            _check_id(sample_id, 32)
            result = db.execute('UPDATE samples SET updated=?, summary=?, doc=? WHERE id=?',
                                (now, info, payload, sample_id))
            if not result.rowcount:
                raise Problem(404, '未找到要更新的样本。')
    return dict(id=sample_id, updated=now)


def _progress(db, request):
    # Merge small bookmark/navigation updates with the newest full document.
    # An older tab must not roll back a newly imported reference or draft.
    key=request.get('id')
    _check_id(key,32)
    with db:
        db.execute('BEGIN IMMEDIATE')
        row=db.execute('SELECT doc,summary FROM samples WHERE id=?',(key,)).fetchone()
        if not row:
            raise Problem(404,'未找到样本。')
        doc,summary=map(_object,row)
        bar,variant=request.get('bar'),request.get('variant')
        if (type(bar) is not int or not 1<=bar<len(doc.get('bars',[])) or
            type(variant) is not int or not 0<=variant<len(doc.get('variants',[]))):
            raise Problem(400,'小节或对照方案已变化，请刷新页面。')
        doc.update(bar=bar,variant=variant)
        if 'marks' in request:
            marks=request['marks']
            if not isinstance(marks,list) or any(type(k) is not int or not 1<=k<len(doc['bars']) for k in marks):
                raise Problem(400,'请检查复习标记。')
            doc['marks']=summary['marks']=sorted(set(marks))
        now=time.time_ns()//1_000_000
        db.execute('UPDATE samples SET updated=?,summary=?,doc=? WHERE id=?',(now,_encode(summary),_encode(doc),key))
    return dict(id=key,updated=now)


def _check_id(value, length):
    if not isinstance(value, str) or len(value) != length or not re.fullmatch('[a-f0-9]+', value):
        raise Problem(400, '样本或附件编号无效。')


def _upload(db, handler, size, root):
    options = _object(unquote(handler.headers.get('X-Options', '{}')))
    # Neither the name nor the type is used as a path or copied to a header.
    mime = str(options.get('type', '')).lower().split(';', 1)[0].strip()
    if mime not in MIME.values():
        ext = str(options.get('name', '')).lower().rsplit('.', 1)[-1]
        mime = MIME.get(ext, 'application/octet-stream')
    digest = hashlib.sha256()
    # Wait for the complete body before acquiring the database writer lock.
    with tempfile.SpooledTemporaryFile(max_size=CHUNK, dir=root) as stream:
        remaining = size
        while remaining:
            block = handler.rfile.read(min(remaining, CHUNK))
            if not block:
                raise Problem(400, '附件传输不完整，请重新选择文件。')
            stream.write(block)
            digest.update(block)
            remaining -= len(block)
        key = digest.hexdigest()
        with db:
            cur = db.execute('INSERT INTO files VALUES (?,?,zeroblob(?)) ON CONFLICT(digest) DO NOTHING',
                             (key, mime, size))
            if cur.rowcount:
                stream.seek(0)
                with db.blobopen('files', 'body', cur.lastrowid) as blob:
                    while block := stream.read(CHUNK):
                        blob.write(block)
    return dict(file=key)


def _dispatch(handler, n):
    path = handler.path
    if path not in ('/study/list', '/study/get', '/study/save', '/study/file', '/study/upload','/study/progress'):
        raise Problem(404, '未找到此学习中心功能。')
    if path == '/study/upload':
        if n < 1 or n > MAX_FILE:
            raise Problem(413, '请选择非空且不超过 220 MB 的附件。')
    elif n < 0 or n > MAX_JSON:
        raise Problem(413, '请求数据超过 8 MB。')
    else:
        raw = handler.rfile.read(n)
        if len(raw) != n:
            raise Problem(400, '样本传输不完整。')
        request = _object(raw or b'{}')
    root = _root()
    root.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(root / 'library.sqlite3', timeout=20)) as db:
        _initialize(db)
        if path == '/study/list':
            rows = db.execute('SELECT id, updated, summary FROM samples ORDER BY updated DESC, rowid DESC')
            result = dict(items=[dict(id=i, updated=t, **_object(s)) for i, t, s in rows])
        elif path == '/study/get':
            sample_id = request.get('id')
            _check_id(sample_id, 32)
            row = db.execute('SELECT updated,doc FROM samples WHERE id=?', (sample_id,)).fetchone()
            if not row:
                raise Problem(404, '未找到这个样本。')
            result = dict(id=sample_id, updated=row[0], doc=_object(row[1]))
        elif path == '/study/save':
            result = _save(db, request)
        elif path == '/study/progress':
            result = _progress(db, request)
        elif path == '/study/upload':
            result = _upload(db, handler, n, root)
        else:
            key = request.get('file')
            _check_id(key, 64)
            row = db.execute('SELECT body,mime FROM files WHERE digest=?', (key,)).fetchone()
            if not row:
                raise Problem(404, '未找到本地附件，请重新导入。')
            return row
    return _encode(result), 'application/json'


def handle(handler, n):
    """Dispatch after the local server has checked Host, Origin and X-Session."""
    try:
        body, mime = _dispatch(handler, n)
    except Problem as exc:
        return handler.send(_encode({'error': str(exc)}), status=exc.status)
    except (ValueError, TypeError, OverflowError, RecursionError):
        return handler.send(_encode({'error': '无法读取样本，请检查数据格式。'}), status=400)
    except (sqlite3.Error, OSError):
        return handler.send(_encode({'error': '无法访问本地学习库，请检查存储空间和文件权限。'}), status=500)
    return handler.send(body, mime)

