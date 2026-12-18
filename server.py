"""Local PWA server and SQLite answer ledger."""
import argparse
from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import sqlite3
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
QUESTIONS = [
    {'prompt': '等比级数 Σ (1/2)ⁿ（从 n=0 开始）的和是多少？', 'options': ['1', '2', '4'], 'correct': 1},
    {'prompt': '若一个级数收敛，它的通项必须满足什么条件？', 'options': ['趋于零', '单调递增', '恒为正'], 'correct': 0},
    {'prompt': '调和级数 Σ 1/n 是否收敛？', 'options': ['收敛', '只在 n 为偶数时收敛', '发散'], 'correct': 2},
]
NODE = 'convergence_test'


def boot_db(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(path) as db:
        db.execute('''CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY, client_id TEXT UNIQUE NOT NULL,
            learner_id TEXT NOT NULL, node_id TEXT NOT NULL, question_index INTEGER NOT NULL,
            answer INTEGER NOT NULL, correct INTEGER NOT NULL, event_count INTEGER NOT NULL,
            accepted_at TEXT NOT NULL)''')


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, db_path, **kwargs):
        self.db_path = db_path
        super().__init__(*args, directory=str(ROOT / 'frontend'), **kwargs)

    def reply(self, status, value):
        payload = json.dumps(value, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(payload)

    def end_headers(self):
        if urlsplit(self.path).path in {'/app/', '/app/sw.js'}:
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def translate_path(self, path):
        return super().translate_path(path.removeprefix('/app'))

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in {'/', '/app'}:
            self.send_response(302)
            self.send_header('Location', '/app/')
            self.end_headers()
        elif path == '/api/quiz':
            self.reply(200, {'node_id': NODE, 'title': '级数与收敛', 'items': [
                {'index': index, 'prompt': item['prompt'], 'options': item['options']}
                for index, item in enumerate(QUESTIONS)]})
        elif path == '/app/manifest.webmanifest':
            super().do_GET()
        elif re.fullmatch(r'/api/report/[A-Za-z0-9_-]{1,40}', path):
            learner = path.rsplit('/', 1)[1]
            with sqlite3.connect(self.db_path) as db:
                db.row_factory = sqlite3.Row
                items = [dict(row) for row in db.execute('SELECT * FROM events WHERE learner_id=? ORDER BY id', (learner,))]
            self.reply(200, {'events': items, 'count': len(items), 'correct': sum(x['correct'] for x in items)})
        elif path.startswith('/app/'):
            super().do_GET()
        else:
            self.reply(404, {'error': '请求路径不存在'})

    def do_POST(self):
        if urlsplit(self.path).path != '/api/answer':
            return self.reply(404, {'error': '请求路径不存在'})
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 8192:
                raise ValueError('invalid body length')
            body = json.loads(self.rfile.read(length))
            client_id, learner, node = [body[k] for k in ('client_id', 'learner_id', 'node_id')]
            index, answer = body['index'], body['answer']
            if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', client_id) or not re.fullmatch(r'[A-Za-z0-9_-]{1,40}', learner):
                raise ValueError('invalid identifier')
            if type(index) is not int or not 0 <= index < len(QUESTIONS) or type(answer) is not int or not 0 <= answer < len(QUESTIONS[index]['options']):
                raise ValueError('invalid answer')
        except (ValueError, TypeError, KeyError):
            return self.reply(422, {'error': '答题字段缺失或格式不对'})
        if node != NODE:
            return self.reply(404, {'error': '未知知识点'})
        payload = (learner, node, index, answer)
        with sqlite3.connect(self.db_path, timeout=10) as db:
            db.execute('BEGIN IMMEDIATE')
            saved = db.execute('SELECT learner_id,node_id,question_index,answer,correct,event_count FROM events WHERE client_id=?', (client_id,)).fetchone()
            if saved:
                result = (200, {'duplicate': True, 'correct': bool(saved[4]), 'event_count': saved[5]}) if saved[:4] == payload else (409, {'error': '该提交编号已用于其他答题'})
            else:
                correct = answer == QUESTIONS[index]['correct']
                count = db.execute('SELECT count(*) FROM events WHERE learner_id=? AND node_id=?', (learner,node)).fetchone()[0] + 1
                db.execute('INSERT INTO events (client_id,learner_id,node_id,question_index,answer,correct,event_count,accepted_at) VALUES (?,?,?,?,?,?,?,?)',
                           (client_id, *payload, correct, count, datetime.now(timezone.utc).isoformat()))
                result = (200, {'duplicate': False, 'correct': correct, 'event_count': count})
        self.reply(*result)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8033)
    parser.add_argument('--db', type=Path, default=ROOT / 'runtime' / 'learning.sqlite3')
    args = parser.parse_args()
    if not (ROOT / 'frontend' / 'index.html').exists():
        parser.error('Run npm run build first.')
    boot_db(args.db)
    print(f'http://127.0.0.1:{args.port}/app/', flush=True)
    ThreadingHTTPServer(('127.0.0.1',args.port), partial(Handler,db_path=args.db)).serve_forever()
