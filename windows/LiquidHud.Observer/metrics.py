"""P1.5 offline metrics. Never bridge batches or dropped reads."""
import json
import math
import sys
from collections import Counter
from statistics import median
from pathlib import Path
from timeline import shape, paired

def quantiles(values):
    a = sorted(x for x in values if x is not None)
    if not a:
        return None
    return [round(median(a),4)] + [round(a[math.ceil(len(a)*q)-1],4) for q in (.95,.99)]

def analyze(path):
    log = [json.loads(line) for line in path.read_text(encoding='utf8').splitlines()]
    def rows(kind):
        return [e['info'] for e in log if e['kind'] == kind]
    reads, io = rows('read'), rows('io')
    drain = rows('drain')
    seq = [e['seq'] for e in log if 'seq' in e]
    covered = [n for b in io for n in range(b['first'], b['first']+b['count'])]
    intact = (bool(drain) and drain[-1]['dropped']==0 and seq==covered==
              list(range(1, drain[-1]['accepted']+1)))
    if seq and not intact:
        raise ValueError('Missing payload or timing records; check drain and exit code')
    neighbors = list(zip(reads, reads[1:]))
    intervals = [b['begin']-a['begin'] for a,b in neighbors
                 if a['phase']==b['phase']=='burst' and a['batch']==b['batch']
                 and None not in (a['begin'], b['begin'])]
    timings = [r['timing'] for r in reads if 'timing' in r and r['phase']=='burst']
    adjacent = [(a,b) for a,b in neighbors if a['phase']==b['phase']=='burst' and a['batch']==b['batch']]
    valid = [b['begin']-a['begin'] for a,b in adjacent if shape(a) and shape(b)]
    consecutive = [b['timing'] for a,b in adjacent if 'timing' in b]
    result = dict(validInterval=quantiles(valid), validNeighbors=len(valid),
        validCache=quantiles(r['end']-r['begin'] for r in reads if shape(r)),
        validGaps32=sum(t>32 for t in valid), validGaps64=sum(t>64 for t in valid),
        waitSameBurst=quantiles(t['waitMs'] for t in consecutive),
        validWait=quantiles(b['timing']['waitMs'] for a,b in adjacent if shape(a) and shape(b) and 'timing' in b),
        missing=Counter(k for r in reads if r['reason']=='MissingAnchor' and r['anchors']
                        for k,v in r['anchors'].items() if not v['visible']),
        batches=len(set(r['batch'] for r in reads if r['phase']=='burst')),
        header=rows('diagnostic')[0], scans=len(reads),
        valid=sum(shape(r) is not None for r in reads),
        pairs=sum(paired(a,b) for a,b in neighbors) if intact or not seq else None,
        reasons=Counter(r['reason'] or 'ok' for r in reads),
        events=Counter(e['source'] for e in rows('event')),
        unknownLag=sum(e['eventLag'] is None for e in rows('event')),
        calls=len(rows('call')), pending=len(rows('call'))-len(rows('return')),
        peak=max((c['inFlight'] for c in rows('call')), default=0),
        intervals=len(intervals), interval=quantiles(intervals),
        gaps32=sum(t>32 for t in intervals), gaps64=sum(t>64 for t in intervals),
        maxGap=round(max(intervals),3) if intervals else None,
        cache=quantiles(c['duration'] for c in rows('return') if c['name']=='cache'),
        timing={k:quantiles(t[k] for t in timings) for k in timings[0] if k.endswith('Ms')} if timings else {},
        late=quantiles(t['started']-t['scheduled'] for t in consecutive),
        ioBatch={k:quantiles(b[k] for b in io) for k in ('serializeMs','writeFlushMs','oldestWaitMs','oldestToFlushMs')},
        enqueue=quantiles(v for b in io for v in b['enqueueMs']),
        drain=drain, intact=intact if seq else None)
    return result

if __name__=='__main__':
    for arg in sys.argv[1:]:
        print(json.dumps(analyze(Path(arg)),ensure_ascii=False))
