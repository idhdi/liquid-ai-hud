using Microsoft.VisualStudio.TestTools.UnitTesting;
using System.Text.Json;

namespace LiquidHud.Windows.Tests;

[TestClass]
public class SessionTests
{
    [TestMethod]
    public void DefaultsAndOptions()
    {
        Assert.AreEqual(new TrayOptions(false,null),TrayOptions.Parse(["--tray"]));
        Assert.AreEqual(new TrayOptions(true,"p"),TrayOptions.Parse(["--tray","--diagnostics","p","--open"]));
        Assert.AreEqual(new TrayOptions(true,"p"),TrayOptions.Parse(["--tray","--open","--diagnostics","p"]));
    }

    [TestMethod]
    public void RejectInvalidSwitches()
    {
        foreach(var s in new[]{"--open","--tray --open --open","--tray --diagnostics","--tray --port 5","--tray --diagnostics a --diagnostics b"})
            Assert.IsNull(TrayOptions.Parse(s.Split(' ')));
    }

    [TestMethod]
    public void EarlyDuplicateSignalsOwnerAndExitReleasesName()
    {
        string key=@"Local\LiquidHud.Test."+Guid.NewGuid();
        using(var first=new TrayInstance(key))
        {
            Assert.IsTrue(first.Primary);
            using(var next=new TrayInstance(key)) Assert.IsFalse(next.Primary);
            using var hit=new ManualResetEventSlim();
            first.Listen(hit.Set);
            Assert.IsTrue(hit.Wait(3000));
        }
        using var again=new TrayInstance(key);
        Assert.IsTrue(again.Primary);
    }

    [TestMethod]
    public void LocalOnly()
    {
        foreach(var bad in new[]{@"\\server\share\x.jsonl","local.jsonl",@"C:\test.txt",@"C:\foo:bar.jsonl"})
            Assert.ThrowsException<ArgumentException>(()=>new TrayLog(bad));
    }

    [TestMethod]
    public void NewFileOnlyAndTransitionDeduplication()
    {
        var path=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".jsonl");
        try
        {
            using(var log=new TrayLog(path))
            {
                log.State("在线","流式输出");
                log.State("在线","流式输出");
                log.State("在线","流式停滞");
                log.Write("closed",false);
            }
            Assert.ThrowsException<IOException>(()=>new TrayLog(path));
            var rows=File.ReadAllLines(path);
            Assert.AreEqual(3,rows.Length);
            Assert.AreEqual("流式停滞",JsonSerializer.Deserialize<JsonElement>(rows[1]).GetProperty("activity").GetString());
            Assert.IsFalse(JsonSerializer.Deserialize<JsonElement>(rows[2]).GetProperty("visible").GetBoolean());
        }
        finally { File.Delete(path); }
    }
}
