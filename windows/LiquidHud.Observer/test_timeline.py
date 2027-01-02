import unittest
from timeline import KEYS, classify, paired

def frame(x=10, **opts):
    a={k:dict(box=dict(Left=x,Top=10,Right=x+50,Bottom=50),offscreen=False) for k in KEYS}
    return dict(dict(anchors=a, startGeneration=1, startVersion=1, Dpi=144, Monitor=1, Bar=1,
                     phase='stable', begin=10, end=25),**opts)

class TimelineTest(unittest.TestCase):
    def test_return(self):
        self.assertIn('回原位',classify(frame(),[frame(30)],frame()))
    def test_stable(self):
        self.assertIn('稳定位置',classify(frame(),[frame(12)],frame(20)))
    def test_missing(self):
        for bad in [frame(reason='Expired'),frame(crossed=True),frame(anchors={})]:
            self.assertIn('不足',classify(frame(),[bad],frame()))
    def test_offscreen(self):
        f=frame(20)
        f['anchors']['Search']['offscreen']=True
        self.assertIn('不足',classify(frame(),[f],frame()))
    def test_no_motion(self):
        self.assertIn('人工核对',classify(frame(),[frame()],frame()))
    def test_environment(self):
        self.assertIn('环境',classify(frame(),[frame(Dpi=96)],frame()))
        self.assertIn('环境',classify(frame(),[frame()],frame(startGeneration=2)))
    def test_confirm(self):
        self.assertTrue(paired(frame(),frame(phase='confirm',begin=325,end=345)))
        self.assertFalse(paired(frame(),frame(phase='confirm',begin=324,end=345)))
        self.assertFalse(paired(frame(),frame(phase='confirm',begin=325,end=345,startVersion=2)))

if __name__=='__main__':
    unittest.main()
