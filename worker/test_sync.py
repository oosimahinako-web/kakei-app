"""同期用シェル内のPythonを、取得・送信ともモックして検証する。"""
import json
from pathlib import Path
import unittest
from unittest.mock import patch

script = (Path(__file__).resolve().parents[1] / 'sync-worker.sh').read_text()
source = script.split("<<'PY'\n", 1)[1].rsplit('\nPY', 1)[0]


class SyncTest(unittest.TestCase):
    @patch.dict('os.environ', {'WORKER_URL':'https://test.invalid', 'SYNC_TOKEN':'sample',
                              'CF_ACCESS_CLIENT_ID':'id', 'CF_ACCESS_CLIENT_SECRET':'secret'}, clear=True)
    @patch('http.client.HTTPSConnection')
    @patch('subprocess.check_output')
    def test_delivery(self, fetch, connect):
        def fake(args, **kwargs):
            self.assertNotIn('SYNC_TOKEN', kwargs['env'])
            params = json.loads(args[-1])
            if args[3] == 'list_transactions':
                return json.dumps({'structuredContent':{'transactions':[{'date':params['from_date']}]}})
            return json.dumps({'balances':[], 'holdings':[], 'household_summaries':[]})

        fetch.side_effect = fake
        response = connect.return_value.getresponse.return_value
        response.status = 200
        response.read.return_value = b'{"ok":true}'
        exec(source, {})
        self.assertEqual(fetch.call_count, 6)
        method, path, body, headers = connect.return_value.request.call_args.args
        self.assertEqual((method,path), ('POST','/api/sync'))
        self.assertEqual(headers['Authorization'], 'Bearer sample')
        self.assertEqual(headers['CF-Access-Client-Secret'], 'secret')
        data = json.loads(body)
        self.assertEqual(len(set(data['months'])),3)
        self.assertEqual([r['date'][:7] for r in data['transactions']], data['months'])
        connect.reset_mock()
        fetch.side_effect = [fake(fetch.call_args_list[0].args[0],env={}), b'{"isError":true}']
        with self.assertRaises(SystemExit):
            exec(source, {})
        connect.assert_not_called()
