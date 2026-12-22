"""Local storage and HTTP body contract for the learning center."""
import concurrent.futures
import hashlib
import io
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import quote

import study_store as store


class Request:
    def __init__(self, path, body, opts):
        self.path = '/study/' + path
        self.rfile = io.BytesIO(body)
        self.headers = {'X-Options': quote(json.dumps(opts, ensure_ascii=False))}

    def send(self, data, typ='application/json', status=200):
        if typ == 'application/json':
            data = json.loads(data)
        return status, typ, data


class TestStudyRoot(unittest.TestCase):
    def setUp(self):
        self.project = Path(store.__file__).resolve().parent
        env = patch.dict(os.environ, TINGPU_STUDY_DIR='')
        env.start()
        self.addCleanup(env.stop)

    def packaged_root(self, exe):
        with patch.object(sys, 'frozen', True, create=True), patch.object(sys, 'executable', str(exe)):
            return store._root()

    def test_override_takes_priority(self):
        custom = self.project / '自选库'
        os.environ['TINGPU_STUDY_DIR'] = str(custom)
        self.assertEqual(store._root(), custom)
        exe = self.project / 'dist' / 'v0.7' / 'TingPu' / 'TingPu.exe'
        self.assertEqual(self.packaged_root(exe), custom)

    def test_source_uses_module_directory(self):
        root = self.project / '另一个工程'
        with patch.object(store, '__file__', str(root / 'study_store.py')):
            self.assertEqual(store._root(), root / '学习资料' / '0.6')

    def test_project_builds_share_original_library(self):
        for version in ['v0.6', 'v0.7']:
            with self.subTest(version=version):
                exe = self.project / 'dist' / version / 'TingPu' / 'TingPu.exe'
                self.assertEqual(self.packaged_root(exe), self.project / '学习资料' / '0.6')

    def test_portable_build_keeps_home_library(self):
        portable = self.project / '便携版'
        for exe in [portable / 'TingPu.exe',
                    portable / 'dist' / 'v0.7' / 'TingPu' / 'TingPu.exe',
                    Path(self.project.anchor) / 'TingPu.exe']:
            with self.subTest(exe=exe):
                self.assertEqual(self.packaged_root(exe), Path.home() / 'Projects' / 'TingPu' / '学习资料' / '0.6')


class TestStudyStore(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name) / '临时学习库'
        env = patch.dict(os.environ, TINGPU_STUDY_DIR=str(self.root))
        env.start()
        self.addCleanup(env.stop)

    def post(self, path, data, *, code=200, size=None, **options):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode()
        status, mime, response = store.handle(Request(path, data, options), len(data) if size is None else size)
        self.assertEqual(status, code, str(response)[:120])
        if code != 200:
            self.assertIn('error', response)
        if path == 'file' and code == 200:
            return mime, response
        return response

    def test_sample_persists_across_requests(self):
        self.assertEqual(self.post('list', {}), {'items': []})
        doc = {'title': '小提琴练习', 'ref': [[0.15, 1, 72]], 'marks': [1, 5],
               'variants': [{'name': '小提琴专提', 'notes': [[0.1, 1, 72]]}], 'nested': {'tempo': 118}}
        saved = self.post('save', {'doc': doc})
        key = saved['id']
        self.assertRegex(key, r'^[a-f0-9]{32}$')
        self.assertEqual(self.post('get', {'id': key}), dict(saved, doc=doc))
        with patch('study_store.time.time_ns', return_value=(saved['updated']+10)*1_000_000):
            second = self.post('save', {'doc': {'title': '只有原谱'}})
        items = self.post('list', {})['items']
        self.assertEqual(items[0]['id'], second['id'])
        self.assertTrue(items[0]['pending'])
        self.assertEqual(items[1], dict(saved, title=doc['title'], marks=doc['marks'],
                                        count=1, variants=1, arena=False, pending=False))
        doc['marks'] = []
        self.assertEqual(self.post('save', {'id': key, 'doc': doc})['id'], key)
        self.assertEqual(self.post('get', {'id': key})['doc'], doc)
        self.assertEqual(len(self.post('list', b'')['items']), 2)

    def test_upload_deduplicates_across_threads_and_handles_unicode_filenames(self):
        payload = b'RIFF' + b'a' * (store.CHUNK + 300)
        digest = hashlib.sha256(payload).hexdigest()
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            result = list(pool.map(lambda n: self.post('upload', payload, name=f'../测试{n}.wav'), range(4)))
        self.assertEqual(result, [{'file': digest}] * 4)
        self.assertEqual(self.post('file', result[0]), ('audio/wav', payload))
        db = sqlite3.connect(self.root / 'library.sqlite3')
        try:
            self.assertEqual(db.execute('SELECT count(*) FROM files').fetchone(), (1,))
        finally:
            db.close()
        self.assertEqual(len(list(self.root.iterdir())), 1)
        self.assertFalse((self.root.parent / '测试0.wav').exists())

    def test_input_limits_and_unsafe_ids(self):
        for value in ('../test', 'D:/path', '1'*31+'\n', None, ['file']):
            self.post('file', {'file': value}, code=400)
            self.post('get', {'id': value}, code=400)
            self.post('save', {'id': str(value), 'doc': {'title': 'test'}}, code=400)
        self.post('save', {'id': 'a'*32, 'doc': {'title': 'test'}}, code=404)
        self.post('get', {'id': 'f'*32}, code=404)
        self.post('file', {'file': '0'*64}, code=404)
        self.post('save', b'{}', size=store.MAX_JSON+1, code=413)
        self.post('upload', b'', size=store.MAX_FILE+1, code=413)
        self.post('upload', b'few', size=20, code=400)
        self.post('save', b'{', code=400)
        self.post('save', {'doc': {'title': 'test', 'marks': [True]}}, code=400)
        self.assertEqual(self.post('list', {})['items'], [])
        x = self.post('upload', b'abc', name='x.html', type='text/html')
        self.assertEqual(self.post('file', x), ('application/octet-stream', b'abc'))

    def test_mark_and_navigate_do_not_replace_other_changes(self):
        doc = {'title':'复习', 'bars':[0,2,4], 'variants':[{},{}], 'marks':[]}
        key = self.post('save', {'doc':doc})['id']
        self.post('progress', {'id':key,'bar':2,'variant':1,'marks':[2,2]})
        self.post('progress', {'id':key,'bar':1,'variant':0})
        self.post('progress', {'id':key,'bar':3,'variant':0},code=400)
        self.post('progress', {'id':key,'bar':1,'variant':0,'marks':[9]},code=400)
        self.assertEqual(self.post('list',{})['items'][0]['marks'],[2])
        self.assertEqual(self.post('get',{'id':key})['doc'],dict(doc,bar=1,variant=0,marks=[2]))

    def test_rejected_edit_preserves_progress_and_demo(self):
        doc = {'arena': True, 'marks': [119], 'title': 'The Arena'}
        key = self.post('save', {'doc': doc})['id']
        self.post('save', {'id': key, 'doc': dict(doc, title=' ')}, code=400)
        self.post('save', {'id': key, 'doc': dict(doc, origin=float('nan'))}, code=400)
        self.assertEqual(self.post('get', {'id': key})['doc'], doc)
        self.assertFalse(self.post('list', {})['items'][0]['pending'])


if __name__ == '__main__':
    unittest.main()
