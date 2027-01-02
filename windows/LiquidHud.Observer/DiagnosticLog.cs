using System.IO;
using System.Text.Json;

namespace LiquidHud.Observer;

internal static partial class Program
{
    // Gate orders version changes and immutable snapshots. Only the consumer touches the file.
    sealed class DiagnosticLog(StreamWriter output)
    {
        const int Capacity=2048;
        readonly Queue<Entry> queue=new(Capacity);
        readonly AutoResetEvent available=new(false);
        sealed record Entry(long Seq,object Row,double At) { public double Enqueue; }
        long accepted,dropped;
        bool closing,failed;
        Thread writer=null!;

        public void Start()
        {
            writer=new Thread(Consume){IsBackground=true,Name="Diagnostic log"};
            writer.Start();
        }

        public void Add(string kind,object info)
        {
            double start=Now;
            lock(Gate)
            {
                if(closing) return;
                if(queue.Count>=Capacity){dropped++;return;}
                long seq=++accepted;
                var row=new {at=DateTimeOffset.UtcNow,ms=Ms,screen="primary",generation,version,kind,info,seq};
                bool wake=queue.Count==0;
                var entry=new Entry(seq,row,Now);
                queue.Enqueue(entry);
                if(wake) available.Set();
                entry.Enqueue=Now-start;
            }
        }

        public bool Finish()
        {
            lock(Gate) {closing=true;available.Set();}
            return writer.Join(2500) && !failed && dropped==0;
        }

        void Consume()
        {
            try
            {
                using(output)
                {
                    var batch=new Entry[64];
                    while(true)
                    {
                        int count=0;
                        lock(Gate)
                        {
                            while(count<batch.Length && queue.TryDequeue(out var e)) batch[count++]=e;
                            if(count==0 && closing) break;
                        }
                        if(count==0){available.WaitOne();continue;}
                        double start=Now;
                        var lines=new string[count];
                        for(int i=0;i<count;i++) lines[i]=JsonSerializer.Serialize(batch[i].Row,Options);
                        double serialized=Now;
                        foreach(var line in lines) output.WriteLine(line);
                        output.Flush();
                        double flushed=Now;
                        // The timing row describes only its preceding payload, never itself.
                        output.WriteLine(JsonSerializer.Serialize(new {kind="io",info=new {
                            first=batch[0].Seq,count,enqueueMs=batch.Take(count).Select(x=>x.Enqueue).ToArray(),
                            oldestWaitMs=start-batch[0].At,serializeMs=serialized-start,
                            writeFlushMs=flushed-serialized,oldestToFlushMs=flushed-batch[0].At}}));
                    }
                    output.WriteLine(JsonSerializer.Serialize(new {kind="drain",info=new {
                        accepted,dropped,capacity=Capacity,elapsed=Now,cpuMs=System.Diagnostics.Process.GetCurrentProcess().TotalProcessorTime.TotalMilliseconds}}));
                }
            }
            catch(Exception){failed=true;}
        }
    }
    static DiagnosticLog? diagnosticLog;
}
