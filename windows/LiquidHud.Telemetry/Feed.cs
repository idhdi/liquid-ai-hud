using System.Diagnostics;
using System.Text;

namespace LiquidHud.Telemetry;

public sealed record FeedState(string Connection, Reading? Value, long ReceivedAt=0);

public sealed class Feed : IAsyncDisposable
{
    private static readonly TimeSpan Freshness=TimeSpan.FromSeconds(4);
    private static readonly FeedState Offline=new("离线",null);
    private readonly CancellationTokenSource stop=new();
    private readonly Task worker;
    private FeedState state=new("连接中",null);
    private readonly Action notify;

    public Feed(Action changed, ushort port=17861)
    {
        if(port==0) throw new ArgumentOutOfRangeException(nameof(port));
        notify=changed;
        worker=Task.Run(()=>RunAsync(port,stop.Token));
    }

    public FeedState Current
    {
        get
        {
            var latest=Volatile.Read(ref state);
            return latest.Value!=null && Stopwatch.GetElapsedTime(latest.ReceivedAt)>=Freshness
                ? Offline : latest;
        }
    }

    private void Publish(FeedState next)
    {
        Volatile.Write(ref state,next);
        notify();
    }

    private async Task RunAsync(ushort port,CancellationToken token)
    {
        using var http=new HttpClient(new SocketsHttpHandler {
            UseProxy=false, AllowAutoRedirect=false, UseCookies=false, MaxConnectionsPerServer=1
        }) { Timeout=Timeout.InfiniteTimeSpan };
        http.DefaultRequestHeaders.Accept.ParseAdd("text/event-stream");
        var endpoint=new Uri($"http://127.0.0.1:{port}/events");
        int delay=500;
        try
        {
            while(!token.IsCancellationRequested)
            {
                long started=Stopwatch.GetTimestamp();
                bool received=false;
                try
                {
                    // Also cover stalled headers / an open connection with no first snapshot.
                    using var lease=CancellationTokenSource.CreateLinkedTokenSource(token);
                    lease.CancelAfter(Freshness);
                    using var response=await http.GetAsync(endpoint,HttpCompletionOption.ResponseHeadersRead,lease.Token);
                    if(!response.IsSuccessStatusCode || !string.Equals(
                        response.Content.Headers.ContentType?.MediaType,"text/event-stream",
                        StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
                    await using var body=await response.Content.ReadAsStreamAsync(lease.Token);
                    await Sse.ReadAsync(body,value=>{
                        lease.Token.ThrowIfCancellationRequested();
                        lease.CancelAfter(Freshness);
                        received=true;
                        Publish(new("在线",value,Stopwatch.GetTimestamp()));
                    },lease.Token);
                }
                catch(Exception e) when(e is HttpRequestException or IOException or OperationCanceledException
                    or DecoderFallbackException or InvalidDataException) { }
                if(token.IsCancellationRequested) break;
                Publish(Offline);
                // A server that sends init and immediately closes must also back off.
                if(received && Stopwatch.GetElapsedTime(started)>=Freshness) delay=500;
                await Task.Delay(delay,token);
                delay=Math.Min(delay*2,8000);
            }
        }
        catch(OperationCanceledException) when(token.IsCancellationRequested) { }
        finally { Volatile.Write(ref state,Offline); }
    }

    public async ValueTask DisposeAsync()
    {
        stop.Cancel();
        try { await worker.ConfigureAwait(false); }
        finally { stop.Dispose(); }
    }
}
