using System.Text;

namespace LiquidHud.Telemetry;

public static class Sse
{
    // Bound both the current line and the event. Never dispatch an incomplete EOF frame.
    public static async Task ReadAsync(Stream stream,Action<Reading> publish,CancellationToken ct)
    {
        const int limit=65536;
        using var reader=new StreamReader(stream,new UTF8Encoding(false,true),false,4096,true);
        var buffer=new char[4096];
        var line=new StringBuilder();
        var data=new StringBuilder();
        string name="";
        bool cr=false,first=true;
        void FinishLine()
        {
            var text=line.ToString();
            line.Clear();
            if(text.Length==0)
            {
                if(name is "init" or "snapshot" && data.Length>0 && Reading.Parse(data.ToString()) is {} result)
                    publish(result);
                name="";
                data.Clear();
                return;
            }
            if(text[0]==':') return;
            int split=text.IndexOf(':');
            var field=split<0?text:text[..split];
            var value=split<0?"":text[(split+1)..];
            if(value.StartsWith(' ')) value=value[1..];
            if(field=="event") name=value;
            if(field=="data")
            {
                if(data.Length+value.Length+1>limit) throw new InvalidDataException();
                data.Append(value).Append('\n');
            }
        }
        while(true)
        {
            ct.ThrowIfCancellationRequested();
            int n=await reader.ReadAsync(buffer.AsMemory(),ct).ConfigureAwait(false);
            if(n==0) return;
            for(int i=0;i<n;i++)
            {
                char ch=buffer[i];
                if(first){first=false;if(ch=='\uFEFF') continue;}
                bool skip=cr && ch=='\n';
                cr=ch=='\r';
                if(skip) continue;
                if(ch is '\r' or '\n') FinishLine();
                else if(line.Length>=limit) throw new InvalidDataException();
                else line.Append(ch);
            }
        }
    }
}
