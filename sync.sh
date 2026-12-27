#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
mkdir -p data
stage=$(mktemp -d data/.sync.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
python3 - "$stage" <<'PY'
import datetime as dt
import json, pathlib, subprocess, sys
stage = pathlib.Path(sys.argv[1])
today = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).date()
def fetch(filename, name, key, **args):
    try:
        raw = subprocess.check_output(['/opt/hatch/bin/moneyforward-me','call-tool',
            '--name',name,'--arguments-json',json.dumps(args)],stderr=subprocess.DEVNULL,timeout=120)
        obj = json.loads(raw)
        if obj.get('isError') or not isinstance(obj.get('structuredContent',obj)[key],list):
            raise ValueError()
        (stage/filename).write_bytes(raw)
    except Exception:
        sys.exit(f'{filename} の取得失敗。接続・認証・月間件数の上限を確認してください。')
end = today
months,dates = [],[]
for _ in range(3):
    start = end.replace(day=1)
    months.append(start.strftime('%Y-%m'))
    dates.append(end.isoformat())
    fetch(f'tx-{start}.json','list_transactions','transactions',from_date=str(start),to_date=str(end))
    end = start-dt.timedelta(days=1)
fetch('balances.json','list_asset_balances','balances',dates=dates)
fetch('holdings.json','list_asset_holdings','holdings')
fetch('summaries.json','list_household_summaries_by_category','household_summaries',months=months)
PY
python3 import_mf.py "$stage"
mv "$stage"/*.json data/
