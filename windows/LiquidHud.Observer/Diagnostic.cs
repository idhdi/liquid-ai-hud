using System.Diagnostics;
using System.Windows.Automation;
using System.Windows.Threading;
using LiquidHud.Layout;

namespace LiquidHud.Observer;

internal static partial class Program
{
    static bool diagnosing;
    static readonly Stopwatch Elapsed=new();
    static double Now=>Math.Round(Elapsed.Elapsed.TotalMilliseconds,3);
    const int Period=16, Burst=1200, Quiet=300;
    static double burstEnd, nextAllowed, lastEvent, lastRead, verifyAt;
    static int burstId, flight, serial;
    static bool dirty;
    static long subscribed=-1;
    static AutomationElement? root;

    static void DiagnosticEvent(string source,long? eventLag)
    {
        double received=Now;
        lock(Gate)
        {
            if(stopping) return;
            version++;
            dirty=true;
            lastEvent=Now;
            if(source is not ("initial" or "watchdog") && lastEvent>=nextAllowed)
            {
                burstId++;
                burstEnd=lastEvent+Burst;
                nextAllowed=burstEnd+1000;
            }
            Write("event",new {source,received,eventLag,invalidated=lastEvent,
                memoryInvalidationMs=lastEvent-received,burstId,burstEnd,inFlight=flight});
            Wake.Set();
        }
    }

    // Time provider calls separately from cache traversal. A blocked call cannot start a second worker.
    static T Timed<T>(string name,Func<T> invoke)
    {
        int id;
        double begin;
        lock(Gate)
        {
            id=++serial; flight=1;
            begin=Now;
            Write("call",new {id,name,begin,inFlight=flight});
        }
        double start=Now;
        bool ok=false;
        try { var result=invoke(); ok=true; return result; }
        finally
        {
            double end=Now;
            lock(Gate)
            {
                flight=0;
                if(!stopping) Write("return",new {id,name,start,end,duration=end-start,ok,inFlight=flight});
            }
        }
    }

    static void Subscribe(EnvironmentState e,long gen)
    {
        if(subscribed==gen && root!=null) return;
        if(subscribed!=-1 || root!=null)
            Timed("detach",()=>{Automation.RemoveAllEventHandlers();return true;});
        subscribed=-1;
        root=Timed("root",()=>AutomationElement.FromHandle(e.Handle));
        Timed("subscribeStructure",()=>{
            Automation.AddStructureChangedEventHandler(root,TreeScope.Subtree,
                (_,_)=>Signal("structure")); return true;});
        Timed("subscribeGeometry",()=>{
            Automation.AddAutomationPropertyChangedEventHandler(root,TreeScope.Subtree,
                (_,a)=>Signal(a.Property==AutomationElement.IsOffscreenProperty?"offscreen":"geometry"),
                AutomationElement.BoundingRectangleProperty,AutomationElement.IsOffscreenProperty);
            return true;});
        subscribed=gen;
    }

    record Anchor(Rect? box,bool? offscreen,int nodes,int visible);
    static Dictionary<string,Anchor> Anchors(AutomationElement cache)
    {
        var map=new Dictionary<string,HashSet<(Rect? box,bool offscreen)>>();
        foreach(string name in new[]{"WidgetsButton","StartButton","Search","Apps"}) map[name]=new();
        int seen=0;
        void Visit(AutomationElement n,int level,bool hidden)
        {
            if(++seen>1024 || level>32) throw new InvalidOperationException();
            var c=n.Cached;
            hidden|=level>0 && c.IsOffscreen;
            string id=Geometry.SafeId(c.AutomationId) switch
            {
                "SearchBox" or "SearchButton"=>"Search",
                "AppGroup"=>"Apps",
                var other=>other
            };
            if(map.TryGetValue(id,out var set))
            {
                var r=c.BoundingRectangle;
                Rect? box=r.IsEmpty || r.Width<=0 || r.Height<=0 ? null :
                    checked(new Rect((int)Math.Floor(r.Left),(int)Math.Floor(r.Top),
                        (int)Math.Ceiling(r.Right),(int)Math.Ceiling(r.Bottom)));
                set.Add((box,hidden));
            }
            if(n.CachedChildren is {} children)
                foreach(AutomationElement child in children) Visit(child,level+1,hidden);
        }
        Visit(cache,0,false);
        var result=new Dictionary<string,Anchor>();
        foreach(var (key,set) in map)
        {
            var visible=set.Where(x=>!x.offscreen).ToArray();
            var selected=visible.Length>0?visible:set.ToArray();
            var boxes=selected.Where(x=>x.box.HasValue).Select(x=>x.box!.Value).ToArray();
            Rect? rect=null;
            if(boxes.Length>0 && boxes.Length==selected.Length && (boxes.Length==1 || key is "Apps" or "Search"))
                rect=new(boxes.Min(b=>b.Left),boxes.Min(b=>b.Top),boxes.Max(b=>b.Right),boxes.Max(b=>b.Bottom));
            result[key]=new(rect,set.Count==0?null:visible.Length==0,set.Count,visible.Length);
        }
        return result;
    }

    static void ReadDiagnostic(Shell.ExplorerIdentity identity,string phase,double waitMs,double watchdogMs,double scheduled)
    {
        double started=Now;
        var e=Shell.Read(identity);
        double beforeMs=Now-started;
        double? subscribeMs=null,anchorsMs=null,parseMs=null;
        T Measure<T>(Func<T> action,out double? duration)
        {
            double start=Now;
            try {return action();}
            finally {duration=Now-start;}
        }
        long g,v;
        int batch;
        lock(Gate)
        {
            if(stopping) return;
            if(state==null || e.Handle!=state.Handle || e.Pid!=state.Pid || e.Birth!=state.Birth)
            {generation++;handle=e.Handle;}
            if(state!=null && e!=state) Signal("environment");
            state=e;
            g=generation; v=version; batch=burstId;
        }
        string? reason=e.Failure;
        Dictionary<string,Anchor>? anchors=null;
        Scan? scan=null;
        int? call=null;
        double? begin=null,end=null;
        try
        {
            if(reason==null)
            {
                Measure(()=>{Subscribe(e,g);return true;},out subscribeMs);
                lock(Gate)
                {
                    if(stopping) return;
                    v=version; batch=burstId; call=serial+1;
                }
                var cache=Timed("cache",()=>{
                    begin=Now;
                    try {return Geometry.Capture(root!);}
                    finally {end=Now;}
                });
                anchors=Measure(()=>Anchors(cache),out anchorsMs);
                scan=Measure(()=>Geometry.Parse(cache,e.Bar),out parseMs);
                reason=scan.Failure;
                if(anchors["StartButton"].visible!=1 || anchors["WidgetsButton"].visible!=1 ||
                   anchors["Apps"].visible<1) reason="MissingAnchor";
                else if(e.Alignment==null && !(anchors["StartButton"].box is Rect start &&
                    anchors["WidgetsButton"].box is Rect weather && anchors["Apps"].box is Rect apps &&
                    weather.Right<start.Left && start.Left<e.Bar.Left+e.Bar.Width/2 &&
                    apps.Right>e.Bar.Left+e.Bar.Width/2)) reason="CenterUnconfirmed";
            }
        }
        catch(Exception ex) {reason="UIA_"+ex.GetType().Name; subscribed=-1;}
        double check=Now;
        var after=Shell.Read(identity);
        double afterMs=Now-check;
        lock(Gate)
        {
            if(stopping) return;
            if(after!=e) Signal("environment");
            bool crossed=v!=version || g!=generation || e!=after;
            if(crossed) reason="ChangedDuringRead";
            if(end-begin>500) reason="Expired";
            Write("read",new {phase,batch,call,begin,end,startVersion=v,startGeneration=g,crossed,
                e.Monitor,e.Bar,e.Dpi,fullscreen=e.Failure is "ForegroundUnknown" or "MissingBar" ? (bool?)null:e.Fullscreen,
                e.AutoHide,anchors,scan?.Offscreen,scan?.Containers,occupied=phase=="burst"?null:scan?.Items,
                reason,timing=new {started,waitMs,watchdogMs,scheduled,beforeMs,subscribeMs,
                    cacheMs=end-begin,anchorsMs,parseMs,afterMs},complete=Now});
        }
    }

    static void DiagnosticWorker()
    {
        if(!Shell.UsePhysicalPixels()) {lock(Gate) Write("failure",new {reason="Dpi"});return;}
        using var identity=new Shell.ExplorerIdentity();
        double nextCheck=0,notBefore=0,waitMs=0,watchdogMs=0;
        bool baseline=true;
        while(!stopping)
        {
            string? phase=null;
            double t=Now;
            if(t>=nextCheck)
            {
                var current=Shell.Read(identity);
                watchdogMs+=Now-t;
                lock(Gate) if(state!=null && current!=state) Signal("watchdog");
                nextCheck=Now+3000;
            }
            int wait;
            double scheduled;
            lock(Gate)
            {
                if(stopping) return;
                t=Now;
                double due=nextCheck;
                if(baseline) {phase="baseline";baseline=false;dirty=false;}
                else if(t<burstEnd)
                {
                    verifyAt=0;
                    due=Math.Min(burstEnd,Math.Max(lastRead+Period,notBefore));
                    if(t>=due) phase="burst";
                }
                else if(dirty)
                {
                    due=Math.Max(lastEvent+Quiet,notBefore);
                    if(t>=due){phase="stable";dirty=false;verifyAt=0;}
                }
                else if(verifyAt>0)
                {
                    due=verifyAt;
                    if(t>=due){phase="confirm";verifyAt=0;}
                }
                scheduled=phase=="baseline"?t:due;
                wait=(int)Math.Clamp(Math.Ceiling(Math.Min(due,nextCheck)-t),1,3000);
            }
            if(phase==null) {double w=Now; Wake.WaitOne(wait); waitMs+=Now-w; continue;}
            lastRead=Now;
            ReadDiagnostic(identity,phase,waitMs,watchdogMs,scheduled);
            waitMs=watchdogMs=0;
            // Skip missed beats, leave headroom even when a provider is slow.
            double done=Now;
            notBefore=done+Math.Max(4,(done-lastRead)*.25);
            if(phase is "stable" or "baseline") verifyAt=done+Quiet;
        }
    }

    static int RunDiagnostic(int seconds)
    {
        Elapsed.Restart();
        Write("diagnostic",new {build=Environment.OSVersion.Version.Build,seconds,ready,
            periodMs=Period,burstMs=Burst,quietMs=Quiet,checkMs=3000});
        if(!ready) return 4;
        Signal("initial");
        var worker=new Thread(DiagnosticWorker){IsBackground=true};
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
        var timer=new DispatcherTimer{Interval=TimeSpan.FromSeconds(seconds)};
        timer.Tick+=(_,_)=>{
            lock(Gate) {stopping=true; Write("end",new {inFlight=flight,elapsed=Now});}
            Wake.Set();
            timer.Stop();
            Dispatcher.ExitAllFrames();
        };
        timer.Start();
        Dispatcher.Run();
        worker.Join(250);
        return 0;
    }
}
