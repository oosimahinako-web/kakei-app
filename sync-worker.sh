#!/bin/sh
set -eu
umask 077
exec python3 - <<'PY'
import datetime as dt
import http.client
import json
import os
import re
import subprocess
import sys
from urllib.parse import urlsplit

month_count = os.getenv('SYNC_MONTHS', '3')
if not re.fullmatch(r'[1-9]|1[0-9]|2[0-4]', month_count):
    sys.exit('SYNC_MONTHS は 1〜24 の整数で指定してください。')
offset = os.getenv('SYNC_OFFSET_MONTHS', '0')
if not re.fullmatch(r'0|[1-9][0-9]{0,2}', offset) or int(offset) > 240:
    sys.exit('SYNC_OFFSET_MONTHS は 0〜240 の整数で指定してください。')

url = urlsplit(os.getenv('WORKER_URL', ''))
token = os.getenv('SYNC_TOKEN')
client = os.getenv('CF_ACCESS_CLIENT_ID')
secret = os.getenv('CF_ACCESS_CLIENT_SECRET')
if (url.scheme != 'https' or not url.hostname or url.netloc != url.hostname
        or url.path not in ('', '/') or url.query or url.fragment or not token):
    sys.exit('WORKER_URL（HTTPSのオリジン）と SYNC_TOKEN を確認してください。')
if bool(client) != bool(secret):
    sys.exit('Access サービストークンの設定が不完全です。')

def fetch(name, key, **args):
    raw = subprocess.check_output(['/opt/hatch/bin/moneyforward-me', 'call-tool',
        '--name', name, '--arguments-json', json.dumps(args)],
        stderr=subprocess.DEVNULL, timeout=120,
        env={k:v for k,v in os.environ.items() if k not in
             ('SYNC_TOKEN','CF_ACCESS_CLIENT_ID','CF_ACCESS_CLIENT_SECRET','WORKER_URL')})
    obj = json.loads(raw)
    content = obj.get('structuredContent', obj)
    if obj.get('isError') or not isinstance(content[key], list):
        raise ValueError()
    return content[key]

try:
    end = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).date()
    for _ in range(int(offset)):
        end = end.replace(day=1) - dt.timedelta(days=1)
    months, dates, transactions = [], [], []
    for _ in range(int(month_count)):
        start = end.replace(day=1)
        months.append(start.strftime('%Y-%m'))
        dates.append(end.isoformat())
        rows = fetch('list_transactions','transactions',from_date=str(start),to_date=str(end))
        if any(not str(start) <= r['date'] <= str(end) for r in rows):
            raise ValueError()
        transactions.extend(rows)
        end = start - dt.timedelta(days=1)
    payload = dict(months=months, transactions=transactions,
        balances=fetch('list_asset_balances','balances',dates=dates[:6]),
        holdings=fetch('list_asset_holdings','holdings'),
        summaries=fetch('list_household_summaries_by_category','household_summaries',months=months))
except Exception:
    sys.exit('取得失敗。接続・認証・件数上限を確認してください。送信していません。')

headers = {'Content-Type':'application/json', 'Authorization':'Bearer ' + token}
if client:
    headers.update({'CF-Access-Client-Id':client, 'CF-Access-Client-Secret':secret})
try:
    args=['curl','-sS','-w','\n%{http_code}','-X','POST','https://'+url.hostname+'/api/sync','-H','Content-Type: application/json','-H','Authorization: Bearer '+token,'--data-binary','@-']
    if client: args += ['-H','CF-Access-Client-Id: '+client,'-H','CF-Access-Client-Secret: '+secret]
    out=subprocess.check_output(args,input=json.dumps(payload,ensure_ascii=False).encode(),timeout=120).decode()
    body,code=out.rsplit('\n',1)
    if code!='200' or json.loads(body).get('ok') is not True: sys.exit(f'同期失敗（HTTP {code}）。')
except SystemExit: raise
except Exception:
    sys.exit('同期結果を確認できませんでした。')
print('同期完了')
PY
