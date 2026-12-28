using Microsoft.VisualStudio.TestTools.UnitTesting;
using System.Text;

namespace LiquidHud.Telemetry.Tests;

[TestClass]
public class ParserTests
{
    sealed class Fragmented(byte[] data, int size) : MemoryStream(data)
    {
        public override ValueTask<int> ReadAsync(Memory<byte> buf,CancellationToken ct=default) =>
            base.ReadAsync(buf[..Math.Min(size,buf.Length)],ct);
    }

    static async Task<List<Reading>> Parse(string text,int size=3)
    {
        using var stream = new Fragmented(Encoding.UTF8.GetBytes(text),size);
        var readings = new List<Reading>();
        await Sse.ReadAsync(stream,readings.Add,default);
        return readings;
    }

    [DataTestMethod]
    [DataRow(1)]
    [DataRow(2)]
    [DataRow(7)]
    [DataRow(1024)]
    public async Task Fragments(int size)
    {
        var rows=await Parse("\uFEFFretry: 2000\r\n\r\nevent: init\r\ndata: {\"state\":\"thinking\",\r\n: hb\r\ndata: \"other\":\"中文\",\"queue\":0}\r\n\r\n"+
            "event:snapshot\ndata:{\"state\":\"streaming\",\"stalled\":true}\n\n",size);
        Assert.AreEqual(2,rows.Count);
        Assert.AreEqual("思考中",rows[0].Label);
        Assert.AreEqual(0,rows[0].Queue);
        Assert.AreEqual(new Reading("流式停滞",null,null,null,null,null,null),rows[1]);

        var recovery=await Parse("""
            event: snapshot
            data: {"state":"streaming","stalled":true,"tps":0,"queue":3,"tokensTotal":900,"heat":0.52,"temp":31}

            event: snapshot
            data: {"state":"done","stalled":false,"tokensTotal":900}

            event: snapshot
            data: {"state":"idle","tokensTotal":900}


            """,size);
        Assert.AreEqual(3,recovery.Count);
        Assert.AreEqual(new Reading("流式停滞",0,3,900,0.52,31,"上报"),recovery[0]);
        Assert.AreEqual(new Reading("已完成",null,null,900,null,null,null),recovery[1]);
        Assert.AreEqual(new Reading("待机",null,null,900,null,null,null),recovery[2]);
    }

    [TestMethod]
    public async Task IgnoreInvalidAndIncompleteEvents()
    {
        var rows=await Parse(": hb 123\n\nevent: other\ndata: {\"state\":\"idle\"}\n\n"+
            "data: {\"state\":\"idle\"}\n\nevent: init\ndata: bad\n\nevent: snapshot\ndata: {\"state\":\"done\"}\n");
        Assert.AreEqual(0,rows.Count);
    }

    [TestMethod]
    public async Task BareCarriageReturns()
    {
        var rows=await Parse("event: snapshot\rdata: {\"state\":\"streaming\"}\r\r");
        Assert.AreEqual("流式输出",rows.Single().Label);
    }

    [TestMethod]
    public void InvalidStateIsNotAnUpdate()
    {
        foreach(var s in new[]{"null","[]","{","{}","{\"state\":1}","{\"state\":\"running\"}",
            "{\"state\":\"done\",\"stalled\":true}","{\"state\":\"thinking\",\"stalled\":\"false\"}"})
            Assert.IsNull(Reading.Parse(s));
    }

    [TestMethod]
    public void InvalidNumbersStayNull()
    {
        foreach(var s in new[]{"{\"state\":\"idle\"}",
            "{\"state\":\"idle\",\"tps\":\"0\",\"queue\":-1,\"tokensTotal\":0.5,\"heat\":2,\"temp\":151}",
            "{\"state\":\"idle\",\"tps\":1e500,\"queue\":65,\"tokensTotal\":-1,\"heat\":null,\"temp\":false}"})
            Assert.AreEqual(new Reading("待机",null,null,null,null,null,null),Reading.Parse(s));
    }

    [TestMethod]
    public void ValidZeroAndGpuError()
    {
        var r=Reading.Parse("{\"state\":\"done\",\"tokensTotal\":0,\"queue\":0,\"tps\":0,\"heat\":0,\"gpu\":{\"ok\":false,\"tempC\":90},\"temp\":31}");
        Assert.AreEqual(new Reading("已完成",0,0,0,0,31,"上报"),r);
    }

    [TestMethod]
    public void ValidGpu()
    {
        var r=Reading.Parse("{\"state\":\"streaming\",\"tokensTotal\":900,\"queue\":3,\"tps\":8.5,\"heat\":0.52,\"gpu\":{\"ok\":true,\"tempC\":65},\"temp\":31}");
        Assert.AreEqual(new Reading("流式输出",8.5,3,900,0.52,65,"GPU"),r);
    }

    [TestMethod]
    public async Task LimitMalformedLine()
    {
        await Assert.ThrowsExceptionAsync<InvalidDataException>(()=>Parse(new string('x',70000),1024));
    }
}
