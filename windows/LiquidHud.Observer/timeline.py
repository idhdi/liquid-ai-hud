"""Offline, dependency-free P1.5 reader. All time spans are monotonic milliseconds."""
import json
import sys
from pathlib import Path
from collections import Counter
from statistics import median

KEYS = ('WidgetsButton', 'StartButton', 'Search', 'Apps')
EDGES = ('Left','Top','Right','Bottom')

def shape(row):
    if row.get('reason') or row.get('crossed') or row.get('begin') is None:
        return None
    values = []
    for name in KEYS:
        a = (row['anchors'] or {}).get(name)
        if not a or a['offscreen'] is not False or not a['box']:
            return None
        values.append(tuple(a['box'][k] for k in EDGES))
    return tuple(values)

def context(row):
    return row['startGeneration'], row['Dpi'], row['Monitor'], row['Bar']

def classify(before, through, after):
    # A pair of matching full scans is required at each endpoint.
    if before is None or after is None:
        return '缺少稳定端点'
    if any(context(x)!=context(before) for x in [*through,after]):
        return '环境切换，分段评审'
    a,b = shape(before),shape(after)
    if a is None or b is None:
        return '缺少完整矩形'
    if a != b:
        return '稳定位置或尺寸改变'
    if any(shape(x) not in (None,a) for x in through):
        return '捕获中间位移或尺寸变化，随后回原位'
    if not through or any(shape(x) is None for x in through):
        return '端点相同，过渡证据不足'
    return '采样内几何未变，光效需人工核对'

def paired(a,b):
    return (a['phase'] in ('baseline','stable') and b['phase']=='confirm'
            and a['startVersion']==b['startVersion'] and context(a)==context(b)
            and shape(a) is not None and shape(a)==shape(b)
            and b['begin']-a['end']>=300)

def process(path):
    data=[json.loads(s) for s in path.read_text(encoding='utf8').splitlines()]
    if data[0]['kind']!='diagnostic':
        raise ValueError('Expected a P1.5 log')
    if 'seq' in data[0]:
        # Never stitch across a dropped or unflushed record.
        seq=[e['seq'] for e in data if 'seq' in e]
        last=data[-1]
        if (last['kind']!='drain' or last['info']['dropped'] or
            last['info']['accepted']!=len(seq) or
            any(i!=n for i,n in enumerate(seq,1))):
            raise ValueError('Incomplete diagnostic log; inspect metrics before replay')
    def records(kind):
        return [e['info'] for e in data if e['kind']==kind]
    rows=records('read')
    pairs=[i for i in range(1,len(rows)) if paired(rows[i-1],rows[i])]
    segments=[]
    for i,j in zip(pairs,pairs[1:]):
        segments.append(dict(start=i,stop=j,label=classify(rows[i],rows[i+1:j-1],rows[j])))
    calls=records('call')
    returns=records('return')
    times=[c['duration'] for c in returns if c['name']=='cache']
    intervals=[b['begin']-a['begin'] for a,b in zip(rows,rows[1:]) if
               a['phase']==b['phase']=='burst' and a['batch']==b['batch']
               and a['begin'] is not None and b['begin'] is not None]
    stats=dict(scans=len(rows),accepted=sum(shape(r)!=None for r in rows),
               reasons=dict(Counter(r['reason'] or 'OK' for r in rows)),
               pending=len(calls)-len(returns),peak=max((x['inFlight'] for x in calls),default=0),
               callMs=round(median(times),2) if times else None,
               interval=round(median(intervals),2) if intervals else None)
    report=dict(rows=rows,events=records('event'),segments=segments,stats=stats)
    template=Path(__file__).with_name('timeline.html').read_text(encoding='utf8')
    path.with_suffix('.html').write_text(template.replace('/*LOG*/null',
        json.dumps(report,ensure_ascii=False).replace('<',chr(92)+'u003c')),encoding='utf8')
    print(stats)
    for s in segments:
        print(s['start'],s['stop'],s['label'])

if __name__=='__main__':
    process(Path(sys.argv[1]))
