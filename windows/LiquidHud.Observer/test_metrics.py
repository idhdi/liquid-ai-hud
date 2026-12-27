import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from metrics import quantiles, analyze
from timeline import process

class MetricsTests(unittest.TestCase):
    def test_median_and_nearest_rank(self):
        self.assertIsNone(quantiles([None]))
        self.assertEqual(quantiles(range(1,101)), [50.5,95,99])

    def test_incomplete_log_not_replayed(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/'test.jsonl'
            header = dict(kind='diagnostic',seq=1,info={})
            for tail in ([], [dict(kind='drain',info=dict(accepted=1,dropped=1))],
                         [dict(kind='end',seq=3),dict(kind='drain',info=dict(accepted=2,dropped=0))]):
                path.write_text('\n'.join(map(json.dumps,[header,*tail])),encoding='utf8')
                with self.assertRaisesRegex(ValueError,'Incomplete'):
                    process(path)

    def test_no_gap_across_batches(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/'test.jsonl'
            rows=[dict(kind='diagnostic',info={})]
            for batch,t in [(1,1),(1,81),(2,3000)]:
                rows.append(dict(kind='read',info=dict(phase='burst',batch=batch,
                    begin=t,reason='ChangedDuringRead')))
            path.write_text('\n'.join(map(json.dumps,rows)),encoding='utf8')
            result=analyze(path)
            self.assertEqual(result['intervals'],1)
            self.assertEqual(result['gaps64'],1)
            self.assertIsNone(result['validInterval'])

if __name__=='__main__':
    unittest.main()
