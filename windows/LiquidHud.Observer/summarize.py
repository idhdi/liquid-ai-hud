"""Summarize anonymous P1 logs, leaving independent human labels blank."""
import collections
import csv
import datetime
import json
import math
from pathlib import Path
import sys

def stats(values):
    v=sorted(values)
    if not v:
        return '未测'
    return f'n={len(v)}, P50={v[math.ceil(.5*len(v))-1]}, P95={v[math.ceil(.95*len(v))-1]}, max={v[-1]} ms'

def coords(box):
    return '' if not box else ' '.join(str(box[k]) for k in ['Left','Top','Right','Bottom'])

def summarize(paths,out):
    with (out/'P1-labels.csv').open('w',encoding='utf-8-sig',newline='') as file:
        w=csv.writer(file)
        w.writerow(['轮次','版本','UTC时间','相对毫秒','开始左边界','天气右边界','几何序号','候选矩形LTRB','判定','人工动作编号','目视稳定有空间','真实占用相交','备注'])
        lines=['# P1 主屏观察记录','', '物理矩形采用左、上、右、下，右下边界不包含在内。几何序号只按开始按钮与天气边界连续变化计，非人工动作数。隐藏和重复帧仍列入对照表。','']
        for n,path in enumerate(paths,1):
            events=[json.loads(l) for l in path.read_text(encoding='utf8').splitlines()]
            assert events[0]['kind']=='start' and events[-1]['kind']=='end'
            samples=[e for e in events if e['kind']=='sample']
            signals=[e['info'] for e in events if e['kind']=='invalidate']
            geom=None
            changes=-1
            same=0
            different=0
            for e in samples:
                i=e['info']
                left=next((b['Box']['Left'] for b in i['items'] if b['Id']=='StartButton'),None)
                right=next((b['Box']['Right'] for b in i['items'] if b['Id']=='WidgetsButton'),None)
                valid=left!=None and right!=None
                if valid and (left,right)!=geom:
                    changes+=1
                    geom=(left,right)
                b=i['Bounds']
                if b:
                    assert all(b['Right']<=t['Box']['Left'] or b['Left']>=t['Box']['Right'] for t in i['items'])
                    if coords(b)=='249 1546 561 1582': same+=1
                    else: different+=1
                at=datetime.datetime.fromisoformat(e['at']).astimezone(datetime.timezone.utc)
                w.writerow([n,e['version'],at.isoformat(timespec='milliseconds'),e['ms'],left,right,changes if valid else '',coords(b),i['reason'],'','','',''])
            lines += [f"## 第 {n} 轮 · Build {events[0]['info']['build']} · {events[-1]['ms']/1000:g} 秒",'',
                f"- 快照 {len(samples)}，连续边界变化 {max(changes,0)}，指定区域候选 {same}，其他候选 {different}。",
                f"- 快照判定 {dict(collections.Counter(e['info']['reason'] for e in samples))}",
                f"- 失效来源 {dict(collections.Counter(i['source'] for i in signals))}",
                f"- 丢弃 {dict(collections.Counter(e['info']['reason'] for e in events if e['kind']=='discard'))}",
                '- WinEvent 生成至回调 '+stats([i['eventLag'] for i in signals if i['eventLag']!=None]),
                '- 检出至撤回有效候选 '+stats([i['withdrawMs'] for i in signals if i['hadCandidate']]),
                '- 环境核验及几何采样 '+stats([e['info']['elapsed'] for e in samples]),'']
        lines += ['## 解释限制','',
            'WinEvent 时间戳只覆盖系统派发的窗口和前台事件。UIA 回调和巡检无独立物理变化时间戳，不能据此推算完整链路。0 ms 表示同一计时刻度。候选仅为内存计算结果，500 ms 后失效。没有实际撤窗耗时。','',
            'CSV 最后四列供人工填写。只用独立标注且可匹配的变化计算可显示率，每次稳定布局只计一次。缺样本、缺标注或事件可靠性未证实时禁止 P2。确认一次真实占用被判空闲即永久停用 A。']
        (out/'P1-summary.md').write_text('\n'.join(lines)+'\n',encoding='utf8')

if __name__=='__main__':
    files=[Path(a) for a in sys.argv[1:]]
    summarize(files,files[0].parent)
