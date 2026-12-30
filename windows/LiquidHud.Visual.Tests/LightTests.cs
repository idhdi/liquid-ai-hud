using Microsoft.VisualStudio.TestTools.UnitTesting;
using LiquidHud.Visual;

[TestClass]
public class LightTests
{
    [DataTestMethod]
    [DataRow("思考中",4.8)]
    [DataRow("流式输出",3.2)]
    public void Periodic(string label,double period)
    {
        var state=BreathingLight.Map(label);
        double At(double t)=>BreathingLight.At(state,t,true,true).Opacity;
        Assert.IsTrue(At(0)<At(period/2));
        Assert.AreEqual(At(0),At(period),.00001);
        Assert.IsTrue(BreathingLight.At(state,0,true,true).Running);
    }

    [TestMethod]
    public void PauseAndHide()
    {
        foreach(var state in Enum.GetValues<LightState>())
        {
            Assert.AreEqual(default(LightSample),BreathingLight.At(state,1,false,true));
            Assert.IsFalse(BreathingLight.At(state,0,true,false).Running);
            Assert.AreEqual(BreathingLight.At(state,0,true,false),BreathingLight.At(state,10,true,false));
        }
    }

    [TestMethod]
    public void DoneSettlesOnce()
    {
        var t=new LightTimeline();
        t.Observe("已完成",10);
        t.Observe("已完成",50);
        Assert.AreEqual(10L,t.Started);
        var first=BreathingLight.At(t.State,0,true,true);
        var last=BreathingLight.At(t.State,1.5,true,true);
        Assert.IsTrue(first.Running && first.Opacity>last.Opacity);
        Assert.IsFalse(last.Running);
        Assert.AreEqual(last,BreathingLight.At(t.State,8,true,true));
        t.Observe(null,70);
        t.Observe("已完成",90);
        Assert.AreEqual(90L,t.Started);
    }

    [TestMethod]
    public void StaticStatesAndOffline()
    {
        foreach(var label in new[]{"待机","流式停滞"})
        {
            var state=BreathingLight.Map(label);
            var sample=BreathingLight.At(state,0,true,true);
            Assert.IsTrue(sample.Opacity>0 && !sample.Running);
            Assert.AreEqual(sample,BreathingLight.At(state,100,true,true));
        }
        foreach(var label in new[]{null,"未知","离线"})
            Assert.AreEqual(default(LightSample),BreathingLight.At(BreathingLight.Map(label),0,true,true));
    }
}
