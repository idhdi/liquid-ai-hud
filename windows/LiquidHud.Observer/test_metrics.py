import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from metrics import quantiles, analyze, cache_state, shallow_pair, quiet_slots, delay_audit
from timeline import process

class MetricsTests(unittest.TestCase):
    def test_unknown_and_partial_cache(self):
        self.assertEqual(cache_state({}), 'unknown')
        self.assertEqual(cache_state({'tree': {'Traversed': False}}), 'partial')

    def test_cache_evidence(self):
        tree = dict(Traversed=True, RootOffscreen=False, RootMatchesBar=True, Nodes=1, RootChildren=0)
        row = dict(tree=tree)
        self.assertEqual(cache_state(row), 'rootOnly')
        tree.update(RootOffscreen=True)
        self.assertEqual(cache_state(row), 'rootOffscreen')
        tree.update(RootOffscreen=False, RootMatchesBar=False)
        self.assertEqual(cache_state(row), 'rootBoundsMismatch')
        tree.update(RootMatchesBar=True, Nodes=5, RootChildren=1)
        self.assertEqual(cache_state(row), 'unknown')
        row['anchors'] = {i: dict(nodes=0, visible=0) for i in range(4)}
        self.assertEqual(cache_state(row), 'noAnchorIds')
        row['anchors'][1].update(nodes=1)
        self.assertEqual(cache_state(row), 'allHidden')
        row['anchors'][1].update(visible=1)
        self.assertEqual(cache_state(row), 'someVisible')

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

    def test_root_only_and_crossed_are_not_replayed(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/'tree.jsonl'
            tree = dict(Traversed=True, RootOffscreen=False, RootMatchesBar=True, Nodes=1, RootChildren=0)
            rows = [dict(kind='diagnostic', info={})]
            for i, reason in enumerate(('ControlViewRootOnly', 'ChangedDuringRead')):
                rows.append(dict(kind='read', info=dict(phase='burst', batch=1, begin=10+20*i,
                    tree=tree, foregroundReceived=5, reason=reason, beforeValidation='ControlViewRootOnly',
                    anchors={'StartButton':dict(nodes=0, visible=0)})))
            path.write_text('\n'.join(map(json.dumps, rows)), encoding='utf8')
            result = analyze(path)
            self.assertEqual(result['cacheStates'], {'rootOnly':2})
            self.assertEqual(result['missing'], {'StartButton':1})
            self.assertEqual(result['foregroundToMissing'], [15,25,25])
            self.assertEqual(result['valid'], 0)

    def test_shallow_comparison(self):
        a = dict(phase='stable', reason='ControlViewRootOnly', end=10, startGeneration=1,
                 startVersion=2, binding=1, frontKind='startHost', sameFront=True, Dpi=144, Bar={}, Monitor={})
        raw = dict(controls=0, nonControls=0, unknown=0)
        b = dict(a, phase='confirm', shallow=True, reason='RawDiagnosticOnly', begin=310, raw=raw)
        self.assertEqual(shallow_pair(a,b), 'noRawChildren')
        raw['nonControls'] = 1
        self.assertEqual(shallow_pair(a,b), 'nonControlOnly')
        raw['controls'] = 1
        self.assertEqual(shallow_pair(a,b), 'controlChildren')
        for change in (dict(startVersion=3), dict(binding=2), dict(begin=309), dict(sameFront=False),
                       dict(reason='ChangedDuringRead'), dict(frontKind='unknown')):
            self.assertEqual(shallow_pair(a, dict(b, **change)), 'inconclusive')
        raw['unknown'] = 1
        self.assertEqual(shallow_pair(a,b), 'inconclusive')

    def test_positive_control(self):
        box = dict(Left=10, Top=5, Right=30, Bottom=20)
        anchors = {k:dict(offscreen=False, box=box) for k in ('StartButton','WidgetsButton','Search','Apps')}
        a = dict(phase='baseline', reason=None, begin=1, end=10, startGeneration=1, anchors=anchors,
                 startVersion=2, binding=1, frontKind='other', sameFront=True, Dpi=144, Bar={}, Monitor={},
                 tree=dict(Traversed=True, RootOffscreen=False, RootMatchesBar=True, RootChildren=3))
        raw = dict(controls=0, nonControls=1, unknown=2)
        b = dict(a, phase='confirm', shallow=True, reason='RawDiagnosticOnly', begin=310, raw=raw)
        self.assertEqual(shallow_pair(a,b), 'positiveChildren')
        self.assertEqual(shallow_pair(a,dict(b,raw=dict(controls=0,nonControls=0,unknown=0))), 'positiveEmpty')
        self.assertEqual(shallow_pair(dict(a,anchors={}),b), 'inconclusive')

    def test_quiet_slots_only_count_existing_confirms(self):
        a = dict(phase='stable', reason='ControlViewRootOnly', complete=100, startGeneration=1,
                 startVersion=2, binding=1, sameFront=True, Dpi=144, Bar={}, Monitor={},
                 tree=dict(Traversed=True,RootOffscreen=False,RootMatchesBar=True,Nodes=1,RootChildren=0))
        b = dict(a,phase='confirm',begin=420)
        def row(k,r): return dict(kind=k,info=r)
        log = [row('read',a), row('read',b), row('event',dict(received=3100)), row('end',dict(elapsed=9000))]
        self.assertEqual(quiet_slots(log)['beforeEventOrEnd'], {1000:1,3000:0,6000:0,12000:0})
        self.assertEqual(quiet_slots(log[:1]+log[2:])['replaceable'],0)
        b['crossed']=True
        self.assertEqual(quiet_slots(log)['replaceable'],0)
        self.assertIsNone(quiet_slots(log[:-1]))

    def test_delayed_budget(self):
        a = dict(kind='read',info=dict(phase='stable',reason='ControlViewRootOnly',
                                       call=1,complete=100,delayArmed=True))
        b = dict(kind='read',info=dict(phase='delayed',begin=3100,delayedFrom=1,
                                       reason='PossibleSilentRecovery',sameFront=True))
        event = dict(kind='event',info={})
        cancel = dict(kind='delayCancelled',info=dict(Source=1))
        for row in (a,b):
            row['info'].update(startGeneration=1,startVersion=2,binding=1,Monitor={},Bar={},Dpi=144,frontKind='other')
        box = dict(Left=10, Top=5, Right=30, Bottom=20)
        b['info'].update(parsedItems=6,tree=dict(Traversed=True,RootMatchesBar=True,RootOffscreen=False),
                         anchors={k:dict(offscreen=False,box=box) for k in ('StartButton','WidgetsButton','Search','Apps')})
        self.assertEqual(delay_audit([a,b])['possible'],1)
        self.assertEqual(delay_audit([a,b])['violations'],0)
        self.assertEqual(delay_audit([a,event,cancel])['used'],0)
        for log in ([a,b,b], [a,event,b], [a,cancel,b], [a,dict(kind='read',info=dict(phase='confirm'))]):
            self.assertGreater(delay_audit(log)['violations'],0)
        for change in (dict(binding=2),dict(startVersion=3),dict(anchors={}),dict(crossed=True),
                       dict(sameFront=False),dict(reason=None),dict(parsedItems=0),dict(tree={})):
            altered = dict(kind='read',info=dict(b['info'],**change))
            self.assertGreater(delay_audit([a,altered])['violations'],0)
        b['info']['begin']=3099
        self.assertGreater(delay_audit([a,b])['violations'],0)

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
