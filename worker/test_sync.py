"""同期用シェル内のPythonを、取得・送信ともモックして検証する。"""
import datetime as dt
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

script = (Path(__file__).resolve().parents[1] / 'sync-worker.sh').read_text()
source = script.split("<<'PY'\n", 1)[1].rsplit('\nPY', 1)[0]


@patch.dict('os.environ', {'WORKER_URL':'https://test.invalid', 'SYNC_TOKEN':'sample',
                          'CF_ACCESS_CLIENT_ID':'id', 'CF_ACCESS_CLIENT_SECRET':'secret'}, clear=True)
@patch('subprocess.check_output')
class SyncTest(unittest.TestCase):
    def test_delivery(self, command):
        def fake(args, **kwargs):
            if args[0] == 'curl':
                self.assertIn('POST', args)
                self.assertIn('https://test.invalid/api/sync', args)
                self.assertIn('Authorization: Bearer ' + os.environ['SYNC_TOKEN'], args)
                self.assertIn('CF-Access-Client-Secret: ' + os.environ['CF_ACCESS_CLIENT_SECRET'], args)
                return b'{"ok":true}\n200'
            self.assertNotIn('SYNC_TOKEN', kwargs['env'])
            params = json.loads(args[-1])
            if args[3] == 'list_transactions':
                return json.dumps({'structuredContent':{'transactions':[{'date':params['from_date']}]}})
            return json.dumps({'balances':[], 'holdings':[], 'household_summaries':[]})

        command.side_effect = fake
        for setting in (None, '1', '6', '12', '24'):
            with self.subTest(setting=setting):
                command.reset_mock()
                if setting is not None:
                    os.environ['SYNC_MONTHS'] = setting
                count = int(setting or '3')
                exec(source, {})
                calls = command.call_args_list
                self.assertEqual(len(calls), count + 4)
                data = json.loads(calls[-1].kwargs['input'])
                months = data['months']
                self.assertEqual(len(set(months)), count)
                self.assertEqual([r['date'][:7] for r in data['transactions']], months)
                ends = [json.loads(c.args[0][-1])['to_date'] for c in calls[:count]]
                self.assertEqual(ends, sorted(ends, reverse=True))
                requests = {c.args[0][3]: json.loads(c.args[0][-1]) for c in calls[count:-1]}
                self.assertEqual(requests['list_asset_balances']['dates'], ends[:6])
                self.assertEqual(requests['list_household_summaries_by_category']['months'], months)

    def test_offset_months(self, command):
        today = dt.date(2024, 3, 15)
        command.side_effect = lambda args, **kwargs: (
            b'{"ok":true}\n200' if args[0] == 'curl' else
            b'{"transactions":[],"balances":[],"holdings":[],"household_summaries":[]}')
        os.environ['SYNC_MONTHS'] = '24'
        for offset, newest, oldest in (
            (None, '2024-03-15', '2022-04-01'),
            ('0', '2024-03-15', '2022-04-01'),
            ('1', '2024-02-29', '2022-03-01'),
            ('24', '2022-03-31', '2020-04-01'),
            ('240', '2004-03-31', '2002-04-01'),
        ):
            with self.subTest(offset=offset), patch('datetime.datetime') as clock:
                clock.now.return_value.date.return_value = today
                command.reset_mock()
                if offset is not None:
                    os.environ['SYNC_OFFSET_MONTHS'] = offset
                exec(source, {})
                calls = command.call_args_list
                ranges = [json.loads(c.args[0][-1]) for c in calls[:24]]
                ends = [r['to_date'] for r in ranges]
                self.assertEqual(ends[0], newest)
                self.assertEqual(ranges[-1]['from_date'], oldest)
                for newer, older in zip(ranges, ranges[1:]):
                    self.assertEqual(dt.date.fromisoformat(newer['from_date']),
                                     dt.date.fromisoformat(older['to_date']) + dt.timedelta(days=1))
                months = [end[:7] for end in ends]
                self.assertEqual([r['from_date'] for r in ranges], [m + '-01' for m in months])
                requests = {c.args[0][3]: json.loads(c.args[0][-1]) for c in calls[24:-1]}
                self.assertEqual(requests['list_asset_balances']['dates'], ends[:6])
                self.assertEqual(requests['list_household_summaries_by_category']['months'], months)
                self.assertEqual(json.loads(calls[-1].kwargs['input'])['months'], months)

    def test_invalid_offset(self, command):
        for value in ('', '-1', '241', '1000', '1.5', 'abc', ' 3', '+1', '01'):
            with self.subTest(value=value):
                os.environ['SYNC_OFFSET_MONTHS'] = value
                with self.assertRaisesRegex(SystemExit, 'SYNC_OFFSET_MONTHS'):
                    exec(source, {})
                command.assert_not_called()

    def test_invalid_months(self, command):
        for value in ('', '0', '-1', '25', '1.5', 'abc', ' 3'):
            with self.subTest(value=value):
                os.environ['SYNC_MONTHS'] = value
                with self.assertRaisesRegex(SystemExit, 'SYNC_MONTHS'):
                    exec(source, {})
                command.assert_not_called()

    def test_fetch_failure_stops_delivery(self, command):
        command.side_effect = [b'{"transactions":[]}', b'{"isError":true}']
        with self.assertRaises(SystemExit):
            exec(source, {})
        self.assertEqual(command.call_count, 2)
        self.assertTrue(all(c.args[0][3] == 'list_transactions' for c in command.call_args_list))
