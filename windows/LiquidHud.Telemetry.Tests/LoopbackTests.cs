using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace LiquidHud.Telemetry.Tests;

[TestClass]
public class LoopbackTests
{
    static async Task<TcpClient> Accept(TcpListener server,CancellationToken ct)
    {
        var socket=await server.AcceptTcpClientAsync(ct);
        var stream=socket.GetStream();
        using var reader=new StreamReader(stream,leaveOpen:true);
        Assert.AreEqual("GET /events HTTP/1.1",await reader.ReadLineAsync(ct));
        while(await reader.ReadLineAsync(ct) is {Length:>0}) { }
        await stream.WriteAsync("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nConnection: close\r\n\r\n"u8.ToArray(),ct);
        return socket;
    }

    static async Task Wait(Func<bool> test,CancellationToken ct)
    {
        while(!test()) await Task.Delay(20,ct);
    }

    [TestMethod]
    public async Task DisconnectRestartAndShutdown()
    {
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(18));
        var ct=timeout.Token;
        using var server=new TcpListener(IPAddress.Loopback,0);
        server.Start();
        var port=(ushort)((IPEndPoint)server.LocalEndpoint).Port;
        var feed=new Feed(()=>{},port);
        using var again=new TcpListener(IPAddress.Loopback,port);
        TcpClient? second=null;
        try
        {
            using(var first=await Accept(server,ct))
            {
                await first.GetStream().WriteAsync("event: init\ndata: {\"state\":\"thinking\",\"queue\":2}\n\n"u8.ToArray(),ct);
                await Wait(()=>feed.Current.Value?.Queue==2,ct);
                Assert.IsFalse(server.Pending());
                server.Stop();
            }
            await Wait(()=>feed.Current.Connection=="离线",ct);
            Assert.IsNull(feed.Current.Value);
            again.Start();
            second=await Accept(again,ct);
            await second.GetStream().WriteAsync("event: snapshot\ndata: {\"state\":\"done\"}\n\n"u8.ToArray(),ct);
            await Wait(()=>feed.Current.Value?.Label=="已完成",ct);
            Assert.IsNull(feed.Current.Value?.Queue);
            Assert.IsFalse(again.Pending());
        }
        finally { await feed.DisposeAsync().AsTask().WaitAsync(ct); }
        using(second)
            Assert.AreEqual(0,await second!.GetStream().ReadAsync(new byte[1],ct));
        Assert.IsNull(feed.Current.Value);
    }

    [TestMethod]
    public async Task HeartbeatsAndMalformedSnapshotsCannotExtendLease()
    {
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(12));
        var ct=timeout.Token;
        using var server=new TcpListener(IPAddress.Loopback,0);
        server.Start();
        await using var feed=new Feed(()=>{},(ushort)((IPEndPoint)server.LocalEndpoint).Port);
        using var client=await Accept(server,ct);
        var s=client.GetStream();
        var watch=Stopwatch.StartNew();
        await s.WriteAsync("event: init\ndata: {\"state\":\"idle\",\"tokensTotal\":5}\n\n"u8.ToArray(),ct);
        await Wait(()=>feed.Current.Value!=null,ct);
        for(int i=0;i<7;i++)
        {
            await Task.Delay(480,ct);
            await s.WriteAsync(": hb 42\n\nevent: snapshot\ndata: bad\n\n"u8.ToArray(),ct);
        }
        Assert.AreEqual(5L,feed.Current.Value?.Tokens);
        await Wait(()=>feed.Current.Connection=="离线",ct);
        Assert.IsNull(feed.Current.Value);
        Assert.IsTrue(watch.Elapsed.TotalSeconds is >=3.9 and <5.5);
        using var retry=await Accept(server,ct);
    }

    [TestMethod]
    public async Task StalledHeadersAndCancellation()
    {
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(12));
        var ct=timeout.Token;
        using var server=new TcpListener(IPAddress.Loopback,0);
        server.Start();
        await using var feed=new Feed(()=>{},(ushort)((IPEndPoint)server.LocalEndpoint).Port);
        using var first=await server.AcceptTcpClientAsync(ct);
        await Wait(()=>feed.Current.Connection=="离线",ct);
        using var retry=await Accept(server,ct);
    }
}
