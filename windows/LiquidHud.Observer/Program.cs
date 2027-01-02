using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Windows.Automation;
using System.Windows.Interop;
using System.Windows.Threading;
using LiquidHud.Layout;

namespace LiquidHud.Observer;

internal static partial class Program
{
    delegate void EventProc(nint hook,uint code,nint hwnd,int obj,int child,uint thread,uint time);
    [DllImport("user32")] static extern nint SetWinEventHook(uint min,uint max,nint module,EventProc callback,uint pid,uint thread,uint flags);
    [DllImport("user32")] static extern bool UnhookWinEvent(nint hook);
    [DllImport("user32",CharSet=CharSet.Unicode)] static extern uint RegisterWindowMessage(string name);
    static readonly EventProc Callback=OnEvent;
    static readonly object Gate=new();
    static readonly AutoResetEvent Wake=new(false);
    static readonly JsonSerializerOptions Options=new(){Converters={new JsonStringEnumConverter()}};
    static readonly long Start=Environment.TickCount64;
    static long Ms=>Environment.TickCount64-Start;
    static StreamWriter log=null!;
    static long version,generation,due,expires,busySince;
    static volatile bool stopping;
    static volatile bool pending,busy;
    static bool expired,ready;
    static nint handle;
    static Decision? previous;
    static EnvironmentState? state;
    static void Write(string kind,object info)
    {
        if(diagnosing) { diagnosticLog!.Add(kind,info); return; }
        log.WriteLine(JsonSerializer.Serialize(new {at=DateTimeOffset.UtcNow,ms=Ms,screen="primary",
            generation,version,kind,info},Options));
    }

    static void Signal(string source,long? eventLag=null)
    {
        if(diagnosing) { DiagnosticEvent(source,eventLag); return; }
        long detect=Ms;
        lock(Gate)
        {
            if(stopping) return;
            version++;
            bool hadCandidate=expires>0 && detect<expires;
            expires=0;
            if(!pending) due=detect+75;
            pending=true;
            Write("invalidate",new {source,eventLag,detectMs=detect,withdrawMs=Ms-detect,hadCandidate});
        }
    }
    static void OnEvent(nint h,uint code,nint w,int obj,int child,uint thread,uint time)
    {
        long lag=unchecked((uint)Environment.TickCount-time);
        if(code==3) Signal("foreground",lag);
        else if(w!=0 && (w==handle || Shell.GetAncestor(w,2)==handle ||
            (obj==0 && code==0x8000 && w==Shell.PrimaryBar()))) Signal(diagnosing ? code switch
            {
                0x8000=>"create",0x8001=>"destroy",0x8002=>"show",0x8003=>"hide",_=>"location"
            } : "window",lag);
    }

    static void Observe()
    {
        if(!Shell.UsePhysicalPixels()) { lock(Gate) Write("failure",new {reason="DpiContext"}); return; }
        nint watched=0;
        long epoch=0;
        bool registered=false;
        while(true)
        {
            Wake.WaitOne();
            long v,g,begin;
            lock(Gate) { if(stopping) return; v=version;g=generation;begin=Ms; }
            EnvironmentState env=Shell.Read();
            Scan? scan=null;
            string? failure=env.Failure;
            bool changed=watched!=env.Handle || epoch!=g;
            try
            {
                if(changed)
                {
                    Automation.RemoveAllEventHandlers();
                    registered=false;
                    watched=env.Handle; epoch=g;
                }
                if(failure==null)
                {
                    var root=AutomationElement.FromHandle(env.Handle);
                    if(!registered)
                    {
                        Automation.AddStructureChangedEventHandler(root,TreeScope.Subtree,(_,_)=>Signal("structure"));
                        Automation.AddAutomationPropertyChangedEventHandler(root,TreeScope.Subtree,
                            (_,_)=>Signal("geometry"),AutomationElement.BoundingRectangleProperty,AutomationElement.IsOffscreenProperty);
                        registered=true;
                    }
                    scan=Geometry.Read(root,env.Bar);
                    failure=scan.Failure;
                }
            }
            catch(Exception e)
            {
                failure="UIA_"+e.GetType().Name;
                if(!registered) watched=0;
            }
            var after=Shell.Read();
            lock(Gate)
            {
                if(stopping) return;
                busy=false;
                if(v!=version || env!=after || env!=state || Ms-begin>500)
                {
                    Write("discard",new {sampleVersion=v,elapsed=Ms-begin,reason=v!=version?"Invalidated":env!=after || env!=state?"EnvironmentChanged":"Expired"});
                    if(!pending && Ms-begin<=500) Signal("resample");
                    continue;
                }
                var items=scan?.Items ?? [];
                var starts=items.Where(i=>i.Role==Role.Start).ToArray();
                if(!ready) failure="HooksUnavailable";
                if(failure==null && !items.Any(i=>i.Role==Role.Widgets)) failure="WidgetsUnconfirmed";
                if(failure==null && !items.Any(i=>i.Role==Role.Apps)) failure="AppsUnconfirmed";
                if(failure==null && env.Alignment==null && starts.Length==1)
                {
                    // Limit the pilot to an inset group spanning the midpoint, with Widgets to its left.
                    var left=starts[0].Box.Left;
                    long midpoint=env.Bar.Left+env.Bar.Width/2;
                    if(left>=midpoint || !items.Any(i=>i.Role==Role.Widgets && i.Box.Right<left) ||
                       !items.Any(i=>i.Role==Role.Apps && i.Box.Right>midpoint)) failure="CenterUnconfirmed";
                }
                var sample=new Sample(env.Monitor,env.Bar,env.Dpi,env.AutoHide,false,false,failure==null,
                    g,v,begin,items.Select(i=>new ControlBox(i.Role,i.Box,true)).ToArray(),new(208,112,36,24));
                var result=TaskbarLayout.Evaluate(sample,new(g,v,Ms),previous);
                previous=result;
                if(result.Bounds!=null) expires=begin+500;
                Write("sample",new {elapsed=Ms-begin,env.Monitor,env.Bar,env.Dpi,env.AutoHide,env.Fullscreen,
                    env.Alignment,registered,scan?.Offscreen,scan?.Containers,items,reason=failure??result.Reason.ToString(),
                    result.Tier,result.Bounds,result.Free});
                if(result.Reason==Reason.Stabilizing && !pending) {pending=true; due=Ms+320;}
            }
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        if(args.Length==3 && args[0] is "--diagnose" or "--diagnose-raw" or "--diagnose-positive" or "--diagnose-delay")
        {
            diagnosing=true;
            delayEnabled=args[0]=="--diagnose-delay";
            positive=args[0]=="--diagnose-positive";
            compareRaw=positive || args[0]=="--diagnose-raw";
            args=args[1..];
        }
        if(args.Length!=2 || !int.TryParse(args[0],out int seconds) || seconds is < 5 or > 900) return 2;
        if(!Shell.UsePhysicalPixels()) return 3;
        using var file=diagnosing ? null : new StreamWriter(new FileStream(args[1],FileMode.CreateNew,FileAccess.Write,FileShare.Read)){AutoFlush=true};
        log=file!;
        uint rebuilt=RegisterWindowMessage("TaskbarCreated");
        using var sink=new HwndSource(new HwndSourceParameters("P1")
            {WindowStyle=unchecked((int)0x80000000),ExtendedWindowStyle=0x08000080,Width=0,Height=0});
        sink.AddHook((nint w,int msg,nint a,nint b,ref bool handled)=>{
            if(rebuilt!=0 && msg==rebuilt) {lock(Gate){generation++;Signal("rebuilt");}}
            else if(msg is 0x7e or 0x1a or 0x2e0) Signal("display");
            return 0;
        });
        var hooks=new[]{SetWinEventHook(3,3,0,Callback,0,0,2),SetWinEventHook(0x8000,0x8003,0,Callback,0,0,2),
            SetWinEventHook(0x800b,0x800b,0,Callback,0,0,2)};
        ready=rebuilt!=0 && hooks.All(x=>x!=0);
        if(diagnosing)
        {
            diagnosticLog=new(new StreamWriter(new FileStream(args[1],FileMode.CreateNew,FileAccess.Write,FileShare.Read)));
            diagnosticLog.Start();
            int result;
            bool drained;
            try { result=RunDiagnostic(seconds); }
            finally
            {
                lock(Gate) stopping=true;
                foreach(var h in hooks) if(h!=0) UnhookWinEvent(h);
                drained=diagnosticLog.Finish();
            }
            return drained ? result : 5;
        }
        var worker=new Thread(Observe){IsBackground=true};
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
        Write("start",new {build=Environment.OSVersion.Version.Build,seconds,ready,coalesceMs=75,checkMs=3000});
        Signal("initial");
        long next=0;
        var timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(20)};
        timer.Tick+=(_,_)=>{
            if(Ms>=seconds*1000L)
            {
                lock(Gate){stopping=true; Write("end",new {busy,pending,ready});}
                timer.Stop(); Dispatcher.ExitAllFrames(); return;
            }
            if(Ms>=next || (pending && !busy && Ms>=due))
            {
                var now=Shell.Read();
                lock(Gate)
                {
                    if(state==null || now.Handle!=state.Handle || now.Pid!=state.Pid || now.Birth!=state.Birth)
                    {generation++; handle=now.Handle;}
                    if(now!=state && !pending) Signal("watchdog");
                    state=now;
                    next=Ms+3000;
                }
            }
            lock(Gate)
            {
                if(expires!=0 && Ms>=expires){expires=0; Write("expire",new {reason="LeaseEnded"});}
                if(busy && !expired && Ms-busySince>500){expired=true;Signal("workerTimeout");}
                if(pending && !busy && Ms>=due)
                {pending=false;busy=true;expired=false;busySince=Ms;Wake.Set();}
            }
        };
        timer.Start(); Dispatcher.Run();
        foreach(var h in hooks) if(h!=0) UnhookWinEvent(h);
        return ready?0:4;
    }
}
