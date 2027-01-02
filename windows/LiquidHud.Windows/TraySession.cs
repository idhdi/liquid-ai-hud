using System;
using System.IO;
using System.Text.Json;
using System.Threading;

namespace LiquidHud.Windows;

internal sealed record TrayOptions(bool Open, string? Diagnostics)
{
    internal static TrayOptions? Parse(string[] args)
    {
        if(args.Length==0 || args[0]!="--tray") return null;
        bool open=false;
        string? path=null;
        for(int i=1;i<args.Length;i++)
        {
            if(args[i]=="--open" && !open) open=true;
            else if(args[i]=="--diagnostics" && path==null && ++i<args.Length)
                path=args[i];
            else return null;
        }
        return new(open,path);
    }
}

// The named event exists for the lifetime of the first host. A signal sent
// during startup stays pending until the dispatcher callback is registered.
internal sealed class TrayInstance : IDisposable
{
    readonly EventWaitHandle signal;
    RegisteredWaitHandle? listener;
    internal bool Primary { get; }

    internal TrayInstance(string name)
    {
        signal=new EventWaitHandle(false,EventResetMode.AutoReset,name,out bool created);
        Primary=created;
        if(!created) signal.Set();
    }

    internal void Listen(Action activate) =>
        listener=ThreadPool.RegisterWaitForSingleObject(signal,(_,_)=>activate(),null,Timeout.Infinite,false);

    public void Dispose()
    {
        listener?.Unregister(null);
        signal.Dispose();
    }
}

internal sealed class TrayLog : IDisposable
{
    readonly StreamWriter writer;
    (string,string)? last;
    bool stopped;

    // Only new JSONL files in an existing local directory. Never overwrite
    // an existing file, traverse a junction or write into a Git checkout.
    internal TrayLog(string path)
    {
        if(path.Length<4 || !char.IsAsciiLetter(path[0]) || path[1]!=':' ||
           path[2]!='\\' || path.AsSpan(2).Contains(':') ||
           !path.EndsWith(".jsonl",StringComparison.OrdinalIgnoreCase) ||
           new DriveInfo(path[..3]).DriveType!=DriveType.Fixed)
            throw new ArgumentException();
        path=Path.GetFullPath(path);
        for(var dir=new DirectoryInfo(Path.GetDirectoryName(path)!);dir!=null;dir=dir.Parent)
        {
            if(!dir.Exists || (dir.Attributes & FileAttributes.ReparsePoint)!=0 ||
               Directory.Exists(Path.Combine(dir.FullName,".git")) ||
               File.Exists(Path.Combine(dir.FullName,".git")))
                throw new ArgumentException();
        }
        writer=new StreamWriter(new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.Read));
    }

    internal void State(string connection,string activity)
    {
        if(last==(connection,activity)) return;
        last=(connection,activity);
        Write("state",null,activity,connection);
    }

    internal void Write(string kind,bool? visible=null,string? activity=null,string? connection=null)
    {
        if(stopped) return;
        try
        {
            writer.WriteLine(JsonSerializer.Serialize(new {utc=DateTimeOffset.UtcNow,kind,visible,activity,connection}));
            writer.Flush();
        }
        catch(IOException) { Dispose(); }
    }

    internal void Counters(bool visible,bool paused,long ticks,long frames,long draws)
    {
        if(stopped) return;
        try
        {
            writer.WriteLine(JsonSerializer.Serialize(new {utc=DateTimeOffset.UtcNow,kind="light",visible,paused,ticks,frames,draws}));
            writer.Flush();
        }
        catch(IOException) { Dispose(); }
    }

    public void Dispose()
    {
        if(stopped) return;
        stopped=true;
        try { writer.Dispose(); } catch(IOException) { }
    }
}
