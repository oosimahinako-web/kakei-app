import json
import tempfile
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path

from app import Handler, ThreadingHTTPServer, save, snapshot
from import_mf import import_data, connect

def sample(directory):
    def write(filename,**payload):
        (directory/(filename+'.json')).write_text(json.dumps(dict(structuredContent=payload)))
    tx=dict(date='2026-12-10',amount=1200,description='サンプル店',account=dict(institution_name='テスト',name='口座A'),
            category='食費',subcategory=None,type='expense')
    write('tx-2026-12-01',transactions=[tx,tx,dict(tx,description='テスト給与',type='income',category='給与',amount=200000),
                                        dict(tx,description='サンプル電車',category='交通費',amount=500)])
    write('tx-2026-11-01',transactions=[dict(tx,date='2026-11-20')])
    write('balances',balances=[dict(date='2026-12-20',categories=[
        dict(name='預金',amount=300000,accounts=[dict(name='口座A',amount=300000)]),
        dict(name='負債',amount=-1000,accounts=[dict(name='口座B',amount=-1000)])])])
    write('holdings',holdings=[dict(name='テスト資産',account_name='口座A',institution_name='テスト',asset_category='預金',current_value=300000)])
    write('summaries',household_summaries=[dict(month='2026-12',expenses=[dict(category_name='食費',value_in_jpy=1200)],income=[])])
    import_data(directory)

class AppTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory=Path(tmp.name)
        sample(self.directory)
        self.cash=dict(day='2026-12-15',kind='expense',amount=500,category='食費',memo='テスト',author='家族')

    def read(self):
        with closing(connect(self.directory)) as db:
            return snapshot(db)

    def change(self,route,body):
        with closing(connect(self.directory)) as db,db:
            save(db,route,body)

    def total(self,kind='expense'):
        return sum(t['amount'] for t in self.read()['totals'] if t['month']=='2026-12' and t['kind']==kind)

    def test_reimport(self):
        import_data(self.directory)
        d=self.read()
        self.assertEqual(len(d['entries']),4)
        self.assertEqual(sum(b['amount'] for b in d['balances']),299000)
        self.assertEqual(len(d['holdings']),1)
        with closing(connect(self.directory)) as db:
            self.assertEqual(db.execute('select count(*) from summaries').fetchone()[0],1)
        self.assertEqual(self.total(),1700)
        self.assertEqual(self.total('income'),200000)

    def test_cash(self):
        self.change('/entry',self.cash)
        import_data(self.directory)
        self.assertEqual(self.total(),2200)
        key=next(t['id'] for t in self.read()['entries'] if t['author'])
        self.change('/entry',dict(self.cash,id=key,kind='income'))
        self.assertEqual(self.total(),1700)
        self.assertEqual(self.total('income'),200500)
        self.change('/delete',dict(id=key))
        self.assertEqual(self.total('income'),200000)

    def test_budget(self):
        b=dict(month='2026-12',category='食費',amount=10000)
        self.change('/budget',b)
        self.change('/budget',dict(b,amount=3000))
        import_data(self.directory)
        self.assertEqual(self.read()['budgets'],[dict(b,amount=3000)])
        self.change('/budget',dict(b,amount=0))
        self.assertFalse(self.read()['budgets'])

    def test_invalid(self):
        key=self.read()['entries'][0]['id']
        for path,b in [('/delete',dict(id=key)),('/entry',dict(self.cash,id=key)),
                       ('/entry',dict(self.cash,day='2026-02-30')),('/entry',dict(self.cash,amount=-1))]:
            with self.assertRaises(ValueError):
                self.change(path,b)
    def test_rollback(self):
        old=self.read()
        (self.directory/'holdings.json').write_text('{}')
        with self.assertRaises(KeyError):
            import_data(self.directory)
        self.assertEqual(self.read(),old)

    def test_http(self):
        with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
            server.directory=self.directory
            server.pin='9876'
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                def request(path,body={},cookie=''):
                    with closing(HTTPConnection(*server.server_address)) as c:
                        c.request('POST',path,json.dumps(body),{'Content-Type':'application/json','Cookie':cookie})
                        r=c.getresponse()
                        r.read()
                        return r
                self.assertEqual(request('/data').status,401)
                self.assertEqual(request('/entry',self.cash).status,401)
                r=request('/login',dict(pin=server.pin))
                sid=r.getheader('Set-Cookie').split(';')[0]
                self.assertEqual(request('/data',cookie=sid).status,200)
                request('/logout',cookie=sid)
                self.assertEqual(request('/data',cookie=sid).status,401)
                with closing(HTTPConnection(*server.server_address)) as c:
                    c.request('GET','/data/kakei.sqlite3')
                    self.assertEqual(c.getresponse().status,404)
            finally:
                server.shutdown()

class SyncTest(unittest.TestCase):
    def test_three_months_offline(self):
        import shutil
        import subprocess
        from datetime import date, timedelta
        root=Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory() as tmp:
            work=Path(tmp)
            shutil.copy(root/'import_mf.py',work)
            fake=work/'fake.py'
            fake.write_text("""import sys,json
from pathlib import Path
args=json.loads(sys.argv[5])
name=sys.argv[3]
key={'list_asset_balances':'balances','list_asset_holdings':'holdings',
     'list_household_summaries_by_category':'household_summaries','list_transactions':'transactions'}[name]
with open('requests.txt','a') as f:
    print(json.dumps(args),file=f)
print(json.dumps({'structuredContent':{key:[]}}))
""")
            executable='/opt/hatch/bin/moneyforward-me'
            script=(root/'sync.sh').read_text()
            self.assertIn(executable,script)
            # Offline stub runs via Python, including on noexec temp volumes.
            script=script.replace(repr(executable),"'python3','fake.py'")
            self.assertNotIn('moneyforward-me',script)
            (work/'sync.sh').write_text(script)
            subprocess.run(['sh','sync.sh'],cwd=work,check=True,capture_output=True)
            requests=[json.loads(line) for line in (work/'requests.txt').read_text().splitlines()]
            self.assertEqual(len(requests),6)
            for i,r in enumerate(requests[:3]):
                start=date.fromisoformat(r['from_date'])
                end=date.fromisoformat(r['to_date'])
                self.assertEqual(start.day,1)
                self.assertEqual(start,end.replace(day=1))
                if i:
                    self.assertEqual(end+timedelta(days=1),date.fromisoformat(requests[i-1]['from_date']))
                self.assertEqual(requests[3]['dates'][i],str(end))
                self.assertEqual(requests[5]['months'][i],str(start)[:7])
            self.assertEqual(len(list((work/'data').glob('tx-*.json'))),3)
            self.assertTrue((work/'data/kakei.sqlite3').is_file())
