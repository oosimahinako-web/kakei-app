import argparse
import json
import os
import re
import secrets
import threading
import time
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from import_mf import DATA, SCHEMA, connect

ROOT = Path(__file__).resolve().parent
JST = timezone(timedelta(hours=9))
FILES = {'/': ('index.html','text/html'), '/app.css': ('app.css','text/css'),
         '/app.js': ('app.js','text/javascript'), '/house.svg': ('house.svg','image/svg+xml')}
sessions = {}
attempts = []
lock = threading.Lock()

def snapshot(db):
    def rows(sql):
        return [dict(r) for r in db.execute(sql)]
    db.execute('BEGIN')
    return dict(today=datetime.now(JST).date().isoformat(),
        balances=rows('SELECT * FROM balances WHERE day=(SELECT max(day) FROM balances) ORDER BY amount DESC'),
        holdings=rows('SELECT * FROM holdings ORDER BY amount DESC'),
        entries=rows('SELECT * FROM entries ORDER BY day DESC,id DESC'),
        totals=rows("""SELECT substr(day,1,7) month, kind, category, sum(amount) amount
                       FROM entries GROUP BY 1,2,3 ORDER BY amount DESC"""),
        budgets=rows('SELECT * FROM budgets ORDER BY amount DESC'))

def save(db, action, body):
    def field(key, limit=60, optional=False):
        value = body[key]
        if not isinstance(value,str) or len(value)>limit or (not optional and not value.strip()):
            raise ValueError()
        return value.strip()
    def number(key, minimum=1):
        value = body[key]
        if type(value) is not int or not minimum <= value <= 999999999999:
            raise ValueError()
        return value
    if action == '/budget':
        month = field('month')
        date.fromisoformat(month+'-01')
        cat = field('category',200)
        amount = number('amount',0)
        if amount:
            db.execute('INSERT OR REPLACE INTO budgets VALUES(?,?,?)',(month,cat,amount))
        else:
            db.execute('DELETE FROM budgets WHERE month=? AND category=?',(month,cat))
        return
    if action == '/delete':
        result = db.execute('DELETE FROM entries WHERE id=? AND author IS NOT NULL',(number('id'),))
    elif action == '/entry':
        day = field('day')
        if date.fromisoformat(day).isoformat()!=day or body['kind'] not in ('income','expense'):
            raise ValueError()
        values = (day,body['kind'],number('amount'),field('category'),field('memo',300,True),field('author',30))
        if 'id' not in body:
            db.execute("""INSERT INTO entries(day,kind,amount,category,memo,author,account,institution)
                          VALUES(?,?,?,?,?,?,'現金','')""",values)
            return
        result = db.execute("""UPDATE entries SET day=?,kind=?,amount=?,category=?,memo=?,author=?
                               WHERE id=? AND author IS NOT NULL""",values+(number('id'),))
    else:
        raise ValueError()
    if result.rowcount != 1:
        raise ValueError()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def reply(self,status=200,obj=None,cookie=None):
        if isinstance(obj,bytes):
            data, mime = obj, FILES[urlsplit(self.path).path][1]
        else:
            data,mime = json.dumps(obj,ensure_ascii=False).encode(),'application/json'
        self.send_response(status)
        self.send_header('Content-Type',mime+'; charset=utf-8')
        self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        self.send_header('X-Content-Type-Options','nosniff')
        if cookie:
            self.send_header('Set-Cookie',cookie+'; HttpOnly; SameSite=Strict; Path=/')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in FILES:
            return self.reply(200,(ROOT/FILES[path][0]).read_bytes())
        self.reply(404)

    def do_POST(self):
        try:
            if self.headers.get('Content-Type') != 'application/json':
                return self.reply(403)
            size = int(self.headers.get('Content-Length','0'))
            if not 0<size<=8192:
                return self.reply(400)
            body = json.loads(self.rfile.read(size))
            if not isinstance(body,dict):
                raise ValueError()
            sid = SimpleCookie(self.headers.get('Cookie','')).get('sid')
            token = sid.value if sid else ''
            now = time.monotonic()
            with lock:
                if self.path == '/login':
                    attempts[:] = [t for t in attempts if now-t<60]
                    if len(attempts)>=5:
                        return self.reply(429)
                    pin = body.get('pin')
                    if not isinstance(pin,str) or not secrets.compare_digest(pin.encode(),self.server.pin.encode()):
                        attempts.append(now)
                        return self.reply(401)
                    for key in list(sessions):
                        if sessions[key]<=now:
                            del sessions[key]
                    token = secrets.token_urlsafe(32)
                    sessions[token] = now+1800
                    return self.reply(cookie='sid='+token)
                if self.path == '/logout':
                    sessions.pop(token,None)
                    return self.reply(cookie='sid=; Max-Age=0')
                if sessions.get(token,0)<=now:
                    return self.reply(401)
                sessions[token] = now+1800
            with closing(connect(self.server.directory)) as db, db:
                if self.path=='/data':
                    result = snapshot(db)
                else:
                    save(db,self.path,body)
                    result = None
            self.reply(200,result)
        except (KeyError,ValueError,TypeError):
            self.reply(400)
        except Exception:
            self.reply(500)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--port',type=int,default=8000)
    parser.add_argument('--host',default='127.0.0.1')
    args = parser.parse_args()
    os.umask(0o077)
    DATA.mkdir(mode=0o700,exist_ok=True)
    config = ROOT/'config.json'
    if not config.exists():
        config.write_text(json.dumps({'pin':f'{secrets.randbelow(10000):04d}'})+'\n')
    try:
        pin = json.loads(config.read_text())['pin']
        if not re.fullmatch('[0-9]{4}',pin):
            raise ValueError()
    except (KeyError,ValueError,TypeError):
        raise SystemExit('config.json の pin に半角数字4桁の文字列を指定してください。')
    with closing(connect()) as db:
        db.executescript(SCHEMA)
    with ThreadingHTTPServer((args.host,args.port),Handler) as server:
        server.pin,server.directory = pin, DATA
        print(f'http://{args.host}:{args.port}/')
        server.serve_forever()

if __name__=='__main__':
    main()
