using Microsoft.VisualStudio.TestTools.UnitTesting;
using System.Text;

namespace LiquidHud.Layout.Tests;

[TestClass]
public class GeometryTests
{
    private static readonly Clock Now = new(2, 7, 1000);
    private static readonly Metrics Sizes = new(208, 112, 36, 24);
    private static int Px(int dip, int dpi) => (int)Math.Ceiling(dip * (double)dpi / 96);
    private static ControlBox Box(int l, int r, Role role = Role.Widgets) =>
        new(role, new Rect(l, 1040, r, 1070), true);
    private static Sample Frame(int start = 520, params ControlBox?[] extra) =>
        new(new(0, 0, 1920, 1080), new(0, 1032, 1920, 1080), 96, false, false, false,
            true, 2, 7, 1000, [Box(start, start + 40, Role.Start), ..extra], Sizes);

    private sealed record Case(string Name, Sample? Input, Tier Expected, Reason Why, Clock Clock,
        Decision? Previous = null, int? X = null);

    private static IEnumerable<Case> Cases()
    {
        foreach (var dpi in new[] { 96, 120, 144, 168, 192 })
        foreach (var (x,y) in new[] { (0,0), (-1920,-300), (2560,1080) })
        foreach (var (tier,width) in new[] { (Tier.Full,208), (Tier.Compact,112), (Tier.Entry,36) })
        foreach (int delta in new[] { -1, 0, 1 })
        {
            int gap = Px(8,dpi), weather = Px(80,dpi);
            int start = x + weather + 2 * gap + Px(width,dpi) + delta;
            int bottom = y + 1080, top = bottom - Px(48,dpi);
            var s = Frame() with {
                Monitor = new(x,y,x+1920,bottom), Bar = new(x,top,x+1920,bottom), Dpi = dpi,
                Controls = [new(Role.Widgets,new Rect(x,top,x+weather,bottom),true),
                            new(Role.Start,new Rect(start,top,start+40,bottom),true)] };
            var want = delta < 0 ? tier - 1 : tier;
            yield return new($"DPI {dpi} · 原点 {x},{y} · {tier} 门槛 {delta:+0;-0;0}px",
                s, want, want == Tier.Hidden ? Reason.NoSpace : Reason.Visible, Now, X:x+weather+gap);
        }

        Case Hide(string name, Sample? s, Reason reason) => new(name,s,Tier.Hidden,reason,Now);
        Case Show(string name, Sample s, Tier tier, int left) => new(name,s,tier,Reason.Visible,Now,X:left);
        var f = Frame();
        yield return Show("无天气且开始已知",f,Tier.Full,8);
        yield return Show("天气变宽",Frame(520,Box(0,340)),Tier.Compact,348);
        yield return Show("搜索向左展开",Frame(520,Box(88,460,Role.Search)),Tier.Entry,8);
        yield return Show("应用组提前",Frame(520,Box(192,390,Role.Apps)),Tier.Compact,8);
        yield return Show("无序重叠与嵌套",Frame(520,Box(110,284),Box(0,120),Box(20,30)),Tier.Full,292);
        yield return Show("外扩后恰好相接",Frame(520,Box(0,50),Box(66,110)),Tier.Full,118);
        yield return Show("部分越界裁切",Frame(520,new ControlBox(Role.Widgets,new(-20,1000,120,1033),true)),Tier.Full,128);
        yield return Show("首段不够用选第二段",Frame(520,Box(90,220,Role.OtherKnown)),Tier.Full,228);
        yield return Show("两段不能拼完整",Frame(340,Box(160,180)),Tier.Compact,8);
        yield return Hide("碎片相加够入口",Frame(100,Box(44,56),Box(40,42)),Reason.NoSpace);
        yield return Hide("高度差一像素",f with { Sizes=Sizes with {Height=49} },Reason.NoSpace);
        yield return Hide("宽度上溢防护",f with { Sizes=new(int.MaxValue,int.MaxValue,int.MaxValue,24) },Reason.NoSpace);
        yield return Hide("安全距极大",f with { Sizes=Sizes with {Gap=int.MaxValue} },Reason.NoSpace);
        yield return Hide("无输入",null,Reason.Untrusted);
        yield return Hide("空列表",f with { Controls=[] },Reason.MissingAnchor);
        yield return Hide("未提供列表",f with { Controls=null },Reason.MissingAnchor);
        yield return Hide("缺开始",f with { Controls=[Box(0,120)] },Reason.MissingAnchor);
        yield return Hide("重复开始",Frame(520,Box(600,650,Role.Start)),Reason.MissingAnchor);
        yield return Hide("未知可见",Frame(520,Box(700,750,Role.Unknown)),Reason.UnknownControl);
        yield return Hide("未知枚举",Frame(520,Box(0,50,(Role)99)),Reason.UnknownControl);
        yield return Hide("空控件",Frame(520,(ControlBox?)null),Reason.Untrusted);
        yield return Hide("可见性未知",Frame(520,Box(0,50) with {Visible=null}),Reason.Untrusted);
        yield return Hide("缺失控件矩形",Frame(520,Box(0,50) with {Bounds=null}),Reason.InvalidControl);
        yield return Hide("零宽",Frame(520,Box(4,4)),Reason.InvalidControl);
        yield return Hide("反向矩形",Frame(520,Box(8,4)),Reason.InvalidControl);
        yield return Hide("控件完全越界",Frame(520,Box(-100,-1)),Reason.InvalidControl);
        yield return Hide("控件仅与带相切",Frame(520,new ControlBox(Role.Widgets,new(0,900,90,1032),true)),Reason.InvalidControl);
        yield return Show("明确隐藏的已知控件",Frame(520,Box(0,400) with {Visible=false}),Tier.Full,8);
        yield return Hide("清单不可信",f with { Complete=false },Reason.Untrusted);
        yield return Hide("自动隐藏",f with { AutoHide=true },Reason.UnsupportedBar);
        yield return Hide("对齐未知",f with { LeftAligned=null },Reason.Untrusted);
        yield return Hide("左对齐",f with { LeftAligned=true },Reason.UnsupportedBar);
        yield return Hide("竖排",f with { Vertical=true },Reason.UnsupportedBar);
        yield return Hide("栏未完全露出",f with { Bar=new(0,1060,1920,1108) },Reason.UnsupportedBar);
        yield return Hide("零宽屏",f with { Monitor=new(0,0,0,1080) },Reason.InvalidGeometry);
        yield return Hide("坐标跨度溢出",f with { Monitor=new(int.MinValue,0,int.MaxValue,1080) },Reason.InvalidGeometry);
        yield return Hide("DPI 未知",f with { Dpi=0 },Reason.InvalidGeometry);
        yield return Hide("极端 DPI",f with { Dpi=int.MaxValue },Reason.InvalidGeometry);
        yield return Hide("缺尺寸",f with { Sizes=null },Reason.InvalidMetrics);
        yield return Hide("档宽倒置",f with { Sizes=Sizes with {Full=80} },Reason.InvalidMetrics);
        yield return Hide("旧 Explorer",f with { Generation=1 },Reason.StaleGeneration);
        yield return Hide("旧布局",f with { Version=6 },Reason.StaleVersion);
        yield return Hide("未来样本",f with { SampleMs=1001 },Reason.Expired);
        yield return Hide("超过时效 1ms",f with { SampleMs=499 },Reason.Expired);
        yield return Show("时效边界",f with { SampleMs=500 },Tier.Full,8);

        Decision? prev = null;
        Case Step(string name,int time,int start,Tier tier,Reason reason=Reason.Visible,int dpi=96,int version=7)
        {
            var s = Frame(start) with { SampleMs=time, Dpi=dpi, Version=version };
            var clock = new Clock(2,version,time);
            var item = new Case(name,s,tier,reason,clock,prev);
            prev = TaskbarLayout.Evaluate(s,clock,prev);
            return item;
        }
        yield return Step("初始",1000,400,Tier.Full);
        yield return Step("缩窄立即降档",1010,223,Tier.Compact);
        yield return Step("回宽",1020,224,Tier.Compact);
        yield return Step("阈值抖动",1110,223,Tier.Compact);
        yield return Step("重新计时",1120,224,Tier.Compact);
        yield return Step("恢复差 1ms",1419,224,Tier.Compact);
        yield return Step("稳定恢复",1420,224,Tier.Full);
        yield return Step("跳降入口",1430,52,Tier.Entry);
        yield return Step("立即隐藏",1440,51,Tier.Hidden,Reason.NoSpace);
        yield return Step("隐藏后等待",1450,600,Tier.Hidden,Reason.Stabilizing);
        yield return Step("跨屏 DPI 改变",1650,600,Tier.Hidden,Reason.Stabilizing,144);
        yield return Step("布局版本改变",1850,600,Tier.Hidden,Reason.Stabilizing,144,8);
        yield return Step("采样中断重计时",2450,600,Tier.Hidden,Reason.Stabilizing,144,8);
        yield return Step("隐藏后恢复",2750,600,Tier.Full,Reason.Visible,144,8);
        yield return Step("迟到的同版本结果",2749,600,Tier.Hidden,Reason.OutOfOrder,144,8);
        yield return Step("连续迟到仍拒绝",2748,600,Tier.Hidden,Reason.OutOfOrder,144,8);
        yield return Step("旧版本重复到达",2760,600,Tier.Hidden,Reason.OutOfOrder,144,7);
        yield return Step("新样本恢复计时",2770,600,Tier.Hidden,Reason.Stabilizing,144,8);
        yield return Step("恢复期间再次迟到",2769,600,Tier.Hidden,Reason.OutOfOrder,144,8);
        yield return Step("拒绝后不能沿用旧计时",3070,600,Tier.Hidden,Reason.Stabilizing,144,8);
        yield return Step("稳定后回到完整",3370,600,Tier.Full,Reason.Visible,144,8);
    }

    private static string Format(Rect? bounds) => bounds is Rect b
        ? $"[{b.Left},{b.Top},{b.Right},{b.Bottom})" : "—";

    // Independent pixel oracle: do not sort or merge the engine's intervals here.
    private static void CheckVisible(Case item, Decision result)
    {
        var s = item.Input!;
        var bar = s.Bar;
        var a = s.Sizes!;
        var r = result.Bounds!.Value;
        var segment = result.Free!.Value;
        var gap = Px(a.Gap,s.Dpi);
        var width = result.Tier switch { Tier.Full => a.Full, Tier.Compact => a.Compact, _ => a.Entry };
        Assert.IsTrue(r.Valid && r.Width == Px(width,s.Dpi) && r.Height == Px(a.Height,s.Dpi),item.Name);
        Assert.IsTrue(bar.Top <= r.Top && r.Bottom <= bar.Bottom &&
            r.Top == bar.Top + (bar.Height-r.Height)/2,item.Name);
        Assert.IsTrue(segment.Left <= r.Left && r.Right <= segment.Right &&
            segment.Left >= bar.Left && segment.Right <= bar.Right,item.Name);
        if (item.X.HasValue) Assert.AreEqual(item.X.Value,r.Left,item.Name);
        bool Clear(int x)
        {
            if (x < bar.Left+gap || x >= bar.Right) return false;
            foreach (var c in s.Controls!)
            {
                if (c!.Visible == false) continue;
                var box = c.Bounds!.Value;
                if (c.Role is Role.Start or Role.Search or Role.Apps && x >= box.Left-gap) return false;
                if (x >= box.Left-gap && x < box.Right+gap) return false;
            }
            return true;
        }
        for (int x=segment.Left; x<segment.Right; x++) Assert.IsTrue(Clear(x),item.Name);
        Assert.IsFalse(Clear(segment.Left-1) || Clear(segment.Right),item.Name);
    }

    private static void Validate(Case item, Decision result)
    {
        Assert.AreEqual(item.Expected,result.Tier,item.Name);
        Assert.AreEqual(item.Why,result.Reason,item.Name);
        if (result.Tier == Tier.Hidden)
        {
            Assert.IsNull(result.Bounds,item.Name);
            Assert.IsNull(result.Free,item.Name);
        }
        else CheckVisible(item,result);
    }

    public static IEnumerable<object[]> Rows() =>
        Cases().Select((c,i) => new object[] { i,c.Name });

    [TestMethod]
    [DynamicData(nameof(Rows), DynamicDataSourceType.Method)]
    public void Placement(int index,string label)
    {
        var item = Cases().ElementAt(index);
        Assert.AreEqual(label,item.Name);
        Validate(item,TaskbarLayout.Evaluate(item.Input,item.Clock,item.Previous));
    }

    [TestMethod]
    public void ReportAndRounding()
    {
        var rows = new StringBuilder();
        var counts = new int[4];
        int index=0;
        foreach (var c in Cases())
        {
            var d = TaskbarLayout.Evaluate(c.Input,c.Clock,c.Previous);
            Validate(c,d);
            counts[(int)d.Tier]++;
            var span = d.Free is Interval g ? $"[{g.Left},{g.Right})" : "—";
            rows.AppendLine($"|{++index:D3}|{c.Name}|{d.Tier}|{Format(d.Bounds)}|{span}|{d.Reason}|通过|");
        }
        Assert.IsTrue(index>=100);
        var doc = new StringBuilder();
        doc.AppendLine("# Liquid AI HUD · P0 离线布局测试报告");
        doc.AppendLine();
        doc.AppendLine($"合成布局 {index} 组全部通过。完整 {counts[3]}，紧凑 {counts[2]}，仅入口 {counts[1]}，隐藏 {counts[0]}。");
        doc.AppendLine();
        doc.AppendLine("仅验证数学布局。物理矩形依次为左、上、右、下，右边和下边不包含在内。每个可见结果均逐像素复核所在连续区间、控件安全距、尺寸和边界。隐藏结果必须无矩形且原因匹配。");
        doc.AppendLine();
        doc.AppendLine("三档宽度 208 / 112 / 36 DIP，高度 24 DIP，水平安全距 8 DIP。初次可信样本可直接显示，升档需同一位置稳定 300 ms，样本超过 500 ms 失效。");
        doc.AppendLine();
        doc.AppendLine("|编号|合成场景|档位|物理矩形 px|连续区间 px|判定|结果|");
        doc.AppendLine("|---|---|---|---|---|---|---|");
        doc.Append(rows);
        doc.AppendLine();
        doc.AppendLine("## 局部 DIP 取整");
        doc.AppendLine();
        doc.AppendLine("物理矩形为 [-1003,-303,-989,-289)，局部原点为 (-1000,-300)。按独立不等式检验每条边，舍入误差必须小于 1 DIP。");
        doc.AppendLine();
        doc.AppendLine("|DPI|占用向外|可用向内|结果|");
        doc.AppendLine("|---|---|---|---|");
        foreach (int dpi in new[] {96,120,144,168,192})
        {
            var p = new Rect(-1003,-303,-989,-289);
            var outer = p.ToLocalDip(-1000,-300,dpi,true)!.Value;
            var inner = p.ToLocalDip(-1000,-300,dpi,false)!.Value;
            foreach (var (value,edge,down) in new[] {
                (outer.Left,-3,true),(outer.Top,-3,true),(outer.Right,11,false),(outer.Bottom,11,false),
                (inner.Left,-3,false),(inner.Top,-3,false),(inner.Right,11,true),(inner.Bottom,11,true) })
            {
                int error = (edge*96-value*dpi)*(down?1:-1);
                Assert.IsTrue(error>=0 && error<dpi);
            }
            doc.AppendLine($"|{dpi}|{Format(outer)}|{Format(inner)}|通过|");
        }
        Assert.IsNull(new Rect(1,1,2,2).ToLocalDip(0,0,192,false));
        Assert.IsNull(new Rect(1,1,2,2).ToLocalDip(0,0,0,true));
        Assert.IsNull(new Rect(int.MinValue,1,0,2).ToLocalDip(0,0,96,true));
        doc.AppendLine();
        doc.AppendLine("另已验证向内取整后无面积、零 DPI 与极端坐标跨度均返回空值。未观察真实任务栏，未验证操作系统事件、窗口层级或鼠标命中。");
        if (Environment.GetEnvironmentVariable("LIQUIDHUD_P0_REPORT") is { Length: > 0 } path)
            File.WriteAllText(path,doc.ToString());
    }
}
