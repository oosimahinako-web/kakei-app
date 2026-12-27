import json
import os
import sqlite3
from contextlib import closing
from datetime import date
from pathlib import Path

DATA = Path(__file__).resolve().parent / 'data'
SCHEMA = """
CREATE TABLE IF NOT EXISTS entries(
 id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('expense','income')),
 amount INTEGER NOT NULL CHECK(amount>=0), category TEXT NOT NULL, subcategory TEXT,
 memo TEXT NOT NULL, account TEXT NOT NULL, institution TEXT NOT NULL, author TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS mf_unique ON entries(day,amount,memo,account,institution) WHERE author IS NULL;
CREATE TABLE IF NOT EXISTS balances(day TEXT, category TEXT, account TEXT, amount INTEGER);
CREATE TABLE IF NOT EXISTS holdings(account TEXT, institution TEXT, category TEXT, name TEXT, amount INTEGER);
CREATE TABLE IF NOT EXISTS summaries(month TEXT, kind TEXT, category TEXT, amount INTEGER);
CREATE TABLE IF NOT EXISTS budgets(month TEXT, category TEXT, amount INTEGER, PRIMARY KEY(month,category));
"""

def connect(directory=DATA):
    db = sqlite3.connect(directory / 'kakei.sqlite3', timeout=10)
    db.row_factory = sqlite3.Row
    return db

def payload(path):
    obj = json.loads(path.read_text(encoding='utf-8'))
    if obj.get('isError'):
        raise ValueError()
    return obj.get('structuredContent', obj)

def load_files(db, directory):
    for file in sorted(directory.glob('tx-????-??-01.json')):
        month = file.name[3:10]
        date.fromisoformat(month + '-01')
        db.execute("DELETE FROM entries WHERE author IS NULL AND day LIKE ?", (month+'-%',))
        for t in payload(file)['transactions']:
            day = date.fromisoformat(t['date']).isoformat()
            if day[:7] != month:
                raise ValueError()
            a = t['account']
            db.execute("""INSERT INTO entries(day,kind,amount,category,subcategory,memo,account,institution)
                          VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING""",
                       (day,t['type'],t['amount'],t['category'] or '未分類',t['subcategory'],
                        t['description'],a['name'],a['institution_name']))
    if (directory/'balances.json').exists():
        for b in payload(directory/'balances.json')['balances']:
            day = date.fromisoformat(b['date']).isoformat()
            db.execute('DELETE FROM balances WHERE day=?',(day,))
            for c in b['categories']:
                accounts = c['accounts'] or [dict(name='内訳なし', amount=c['amount'])]
                db.executemany('INSERT INTO balances VALUES(?,?,?,?)',
                               [(day,c['name'],a['name'],a['amount']) for a in accounts])
    if (directory/'holdings.json').exists():
        db.execute('DELETE FROM holdings')
        for h in payload(directory/'holdings.json')['holdings']:
            db.execute('INSERT INTO holdings VALUES(?,?,?,?,?)',
                       (h['account_name'],h['institution_name'],h['asset_category'],h['name'],h['current_value']))
    if (directory/'summaries.json').exists():
        for s in payload(directory/'summaries.json')['household_summaries']:
            db.execute('DELETE FROM summaries WHERE month=?',(s['month'],))
            for kind,key in [('income','income'),('expense','expenses')]:
                db.executemany('INSERT INTO summaries VALUES(?,?,?,?)',
                    [(s['month'],kind,c['category_name'],c['value_in_jpy']) for c in s[key]])

def import_data(directory=DATA, source=None):
    directory.mkdir(mode=0o700,exist_ok=True)
    with closing(connect(directory)) as db, db:
        db.executescript(SCHEMA)
        db.execute('BEGIN IMMEDIATE')
        load_files(db,source or directory)

if __name__ == '__main__':
    import sys
    os.umask(0o077)
    try:
        source = Path(sys.argv[1]) if len(sys.argv)>1 else DATA
        import_data(DATA, source)
    except Exception:
        sys.exit('取り込み失敗。JSONの形式と保存先を確認してください。')
    print('取り込み完了')
