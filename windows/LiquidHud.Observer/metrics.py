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

def cache_state(r):
    """Describe the observed control view only. Never infer RawView contents."""
    tree = r.get('tree')
    if not tree:
        return 'unknown'
    if not tree.get('Traversed'):
        return 'partial'
    if tree['RootOffscreen']:
        return 'rootOffscreen'
    if not tree['RootMatchesBar']:
        return 'rootBoundsMismatch'
    if tree['Nodes'] == 1 and not tree['RootChildren']:
        return 'rootOnly'
    anchors = (r.get('anchors') or {}).values()
    if len(anchors) != 4:
        return 'unknown'
    if not any(a['nodes'] for a in anchors):
        return 'noAnchorIds'
    if not any(a['visible'] for a in anchors):
        return 'allHidden'
    return 'someVisible'

def shallow_pair(a,b):
    # Separate instants, not an atomic comparison of UIA views.
    if not b.get('shallow'):
        return None
    positive = a.get('phase') == 'baseline'
    if positive:
        tree = a.get('tree') or {}
        if (not tree.get('Traversed') or not tree.get('RootMatchesBar') or tree.get('RootOffscreen') is not False
                or not tree.get('RootChildren') or a.get('frontKind') != 'other' or not shape(a)):
            return 'inconclusive'
    elif a.get('phase') != 'stable' or a.get('reason') != 'ControlViewRootOnly':
        return 'inconclusive'
    if (b.get('phase') != 'confirm' or b.get('reason') != 'RawDiagnosticOnly'
            or not a.get('sameFront') or not b.get('sameFront')
            or a.get('frontKind') not in ('startHost', 'other')
            or any(a.get(k) is None or a[k] != b.get(k)
                   for k in ('startGeneration','startVersion','binding','frontKind','Dpi','Bar','Monitor'))
            or b.get('begin') is None or a.get('end') is None or b['begin']-a['end']<300):
        return 'inconclusive'
    raw = b.get('raw')
    if not raw:
        return 'inconclusive'
    if positive:
        # Unknown property values still establish the presence of child nodes.
        return 'positiveChildren' if sum(raw[k] for k in ('controls','nonControls','unknown')) else 'positiveEmpty'
    if raw['unknown']:
        return 'inconclusive'
    if raw['controls']:
        return 'controlChildren'
    return 'nonControlOnly' if raw['nonControls'] else 'noRawChildren'

def quiet_slots(log, delays=(1000, 3000, 6000, 12000)):
    """Offline opportunity counts only. A delayed confirm cannot authorize display."""
    end = next((x['info']['elapsed'] for x in log if x['kind']=='end'), None)
    if end is None or not any(x['kind']=='read' and 'binding' in x['info'] for x in log):
        return None
    next_change = end
    next_read = None
    eligible = 0
    windows = {d:0 for d in delays}
    for x in reversed(log):
        r = x['info']
        if x['kind']=='event':
            next_change = min(next_change, r['received'])
            next_read = None
        if x['kind']!='read':
            continue
        if (r.get('phase')=='stable' and r.get('reason')=='ControlViewRootOnly'
                and cache_state(r)=='rootOnly' and r.get('sameFront')
                and next_read and next_read['phase']=='confirm' and next_read.get('begin') is not None
                and next_read.get('sameFront') and not next_read.get('crossed')
                and next_read.get('reason') in ('ControlViewRootOnly','RawDiagnosticOnly')
                and all(r.get(k) is not None and r[k]==next_read.get(k)
                        for k in ('startGeneration','startVersion','binding','Bar','Monitor','Dpi'))):
            eligible += 1
            for delay in delays:
                target = r['complete'] + delay
                windows[delay] += next_read['begin'] <= target < next_change
        next_read = r
    return dict(replaceable=eligible, beforeEventOrEnd=windows)

def delay_audit(log):
    """Reconcile delayed captures with the single stable slot they replace."""
    slots = {}
    counts = Counter()
    invalid = False
    for x in log:
        k, r = x['kind'], x['info']
        if k == 'event' and slots:
            invalid = True
        if k == 'delayCancelled':
            if slots.pop(r['Source'], None) is None:
                counts['violations'] += 1
            counts['cancelled'] += 1
        if k != 'read':
            continue
        if r.get('phase') == 'delayed':
            a = slots.pop(r.get('delayedFrom'), None)
            counts['used'] += 1
            if (a is None or not r.get('reason') or r.get('shallow')
                    or (r.get('begin') is not None and r['begin']-a['complete'] < 3000)):
                counts['violations'] += 1
            if r.get('reason') == 'PossibleSilentRecovery':
                counts['possible'] += 1
                tree = r.get('tree') or {}
                if (invalid or not a or r.get('crossed') or not r.get('sameFront')
                        or not r.get('parsedItems') or r.get('beforeValidation') is not None
                        or not tree.get('Traversed') or not tree.get('RootMatchesBar')
                        or tree.get('RootOffscreen') is not False or not r.get('anchors')
                        or not shape(dict(r, reason=None))
                        or any(a.get(key) is None or a.get(key)!=r.get(key) for key in
                               ('startGeneration','startVersion','binding','Monitor','Bar','Dpi','frontKind'))):
                    counts['violations'] += 1
        elif slots:
            counts['violations'] += 1
        if r.get('delayArmed'):
            if r['phase']!='stable' or r['reason']!='ControlViewRootOnly' or not r.get('call'):
                counts['violations'] += 1
            slots[r['call']] = r
            invalid = False
            counts['armed'] += 1
    counts['pendingAtEnd'] = len(slots)
    return counts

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
    failures = [r for r in reads if r.get('beforeValidation', r['reason']) in ('MissingAnchor', 'ControlViewRootOnly')]
    checks = rows('frontCheck')
    result = dict(delayAudit=delay_audit(log) if intact else None, quietSlots=quiet_slots(log) if intact else None,
        shallowPairs=Counter(shallow_pair(a,b) for a,b in neighbors if b.get('shallow')),
        frontChecks=len(checks),
        changedWithoutCallback=sum(c['known'] and c['changed'] is True and not c['foregroundEvent']
            for prev,c in zip(checks,checks[1:]) if prev['known']),
        cacheStates=Counter(cache_state(r) for r in failures),
        foregroundToMissing=quantiles(r['begin']-r['foregroundReceived'] for r in failures
            if r.get('foregroundReceived') is not None and r.get('begin') is not None),
        validInterval=quantiles(valid), validNeighbors=len(valid),
        validCache=quantiles(r['end']-r['begin'] for r in reads if shape(r)),
        validGaps32=sum(t>32 for t in valid), validGaps64=sum(t>64 for t in valid),
        waitSameBurst=quantiles(t['waitMs'] for t in consecutive),
        validWait=quantiles(b['timing']['waitMs'] for a,b in adjacent if shape(a) and shape(b) and 'timing' in b),
        missing=Counter(k for r in reads if r['reason'] in ('MissingAnchor', 'ControlViewRootOnly') and r['anchors']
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
