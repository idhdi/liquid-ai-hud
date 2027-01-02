using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Threading;
using LiquidHud.Telemetry;
using Forms = System.Windows.Forms;

namespace LiquidHud.Windows;

// The subscription belongs to the tray lifetime, never to an individual panel.
internal sealed class TrayHost : IDisposable
{
    readonly Icon icon = MakeIcon();
    readonly Forms.ContextMenuStrip menu = new();
    readonly ShellIcon tray;
    readonly Feed? feed;
    readonly System.Windows.Threading.Dispatcher dispatcher=Application.Current.Dispatcher;
    readonly TrayLog? log;
    readonly TrayLifetime lifetime=new();
    bool ready, pendingOpen, paused;
    readonly LiquidHud.Visual.LightTimeline timeline=new();
    int queued;
    volatile bool disposed;
    StatusPanel? panel;
    System.Drawing.Point anchor;

    [DllImport("user32")] static extern bool DestroyIcon(nint icon);
    [DllImport("user32")] static extern bool SetWindowPos(nint window,nint after,int x,int y,int w,int h,uint flags);

    static Icon MakeIcon()
    {
        using var bitmap = new Bitmap(32,32);
        using (var g = Graphics.FromImage(bitmap))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using var fill = new LinearGradientBrush(new Rectangle(0,0,32,32),
                Color.FromArgb(117,245,219), Color.FromArgb(65,118,237), 60f);
            g.FillEllipse(fill,1,1,30,30);
            using var stroke = new Pen(Color.FromArgb(15,36,63),3.5f);
            g.DrawArc(stroke,8,7,16,17,35,270);
        }
        var h = bitmap.GetHicon();
        try { using var borrowed = Icon.FromHandle(h); return (Icon)borrowed.Clone(); }
        finally { DestroyIcon(h); }
    }

    public TrayHost(ushort port=17861,bool checkOnly=false,TrayLog? log=null,bool openOnReady=false)
    {
        this.log=log;
        pendingOpen=openOnReady;
        menu.Opening += (_,_) =>{
            anchor=Forms.Cursor.Position;
            log?.Write("menuOpening",panel?.IsVisible==true);
        };
        menu.Closed += (_,_) => {
            if(panel is {} view) QueueDismiss(view);
        };
        menu.Items.Add("打开状态面板 (&O)",null,(_,_)=>Open(anchor));
        var pause=new Forms.ToolStripMenuItem("暂停动效 (&P)") { CheckOnClick=true };
        pause.CheckedChanged+=(_,_)=>{
            paused=pause.Checked;
            panel?.Light.Pause(paused);
            SampleLight(true);
            log?.Write(paused ? "motionPaused" : "motionResumed");
        };
        menu.Items.Add(pause);
        menu.Items.Add("退出 (&X)",null,(_,_)=>RequestExit());
        tray=new ShellIcon(icon,menu,Open,ok=>
        {
            if(!ok && !checkOnly)
                MessageBox.Show("无法在 Windows 通知区域注册 HUD。请确认 Explorer 已就绪后重试。","Liquid AI HUD",MessageBoxButton.OK,MessageBoxImage.Warning);
            if(checkOnly || !ok) { Application.Current.Shutdown(ok ? 0 : 3); return; }
            ready=true;
            if(pendingOpen) RequestOpen();
        });
        if(!checkOnly) feed=new Feed(QueueRefresh,port);
    }

    void RequestExit()
    {
        if(!lifetime.TryExit()) return;
        log?.Write("exitRequested",panel?.IsVisible==true);
        // Let WinForms unwind the menu callback before WPF closes its windows.
        dispatcher.InvokeAsync(()=>Application.Current.Shutdown());
    }

    void QueueDismiss(StatusPanel view)
    {
        dispatcher.InvokeAsync(()=>{
            if(panel==view && lifetime.ShouldDismiss(menu.Visible,view.IsActive,view.IsVisible))
                view.Close();
        },System.Windows.Threading.DispatcherPriority.Background);
    }

    internal void RequestOpen()
    {
        if(disposed || lifetime.Exiting) return;
        if(!ready) { pendingOpen=true; return; }
        pendingOpen=false;
        Open(Forms.Cursor.Position);
    }

    void Render(StatusPanel view,FeedState state)
    {
        bool changed=log!=null && (view.Activity.Text!=(state.Value?.Label ?? "不可用")
                                   || view.Connection.Text!=state.Connection);
        view.Render(state);
        if(changed) log?.Write("bound",view.IsVisible,view.Activity.Text,view.Connection.Text);
    }

    long lastSample;
    void SampleLight(bool force=false)
    {
        if(log==null) return;
        long now=Environment.TickCount64;
        if(!force && now-lastSample<900) return;
        lastSample=now;
        log.Counters(panel?.IsVisible==true,paused,EdgeLight.Ticks,EdgeLight.Frames,EdgeLight.Draws);
    }

    void QueueRefresh()
    {
        if(disposed || Interlocked.Exchange(ref queued,1)!=0) return;
        dispatcher.InvokeAsync(()=>
        {
            Interlocked.Exchange(ref queued,0);
            if(disposed) return;
            var latest=feed!.Current;
            timeline.Observe(latest.Value?.Label,System.Diagnostics.Stopwatch.GetTimestamp());
            var text="Liquid AI HUD · "+(latest.Value?.Label ?? latest.Connection);
            if(tray.Text!=text) tray.Text=text;
            log?.State(latest.Connection,latest.Value?.Label ?? "不可用");
            if(panel is {} view) Render(view,latest);
            SampleLight();
        });
    }

    void Open(System.Drawing.Point point)
    {
        if(disposed || lifetime.Exiting || feed==null) return;
        if(panel!=null) { panel.Activate(); return; }
        var view = new StatusPanel();
        panel=view;
        view.Light.Timeline=timeline;
        view.Light.Pause(paused);
        Render(view,feed.Current);
        if(log!=null)
        {
            view.IsVisibleChanged += (_,_)=>log.Write("visibility",view.IsVisible,view.Activity.Text,view.Connection.Text);
            view.ContentRendered += (_,_)=>log.Write("contentRendered",view.IsVisible,view.Activity.Text,view.Connection.Text);
        }
        var work = Forms.Screen.FromPoint(point).WorkingArea;
        view.SourceInitialized += (_,_) =>
        {
            var handle = new WindowInteropHelper(view).Handle;
            void Move(int x,int y) => SetWindowPos(handle,0,x,y,0,0,0x15);
            // Select the target monitor before measuring the final device scale.
            Move(work.Left,work.Top);
            view.Reposition=()=>
            {
                var transform = PresentationSource.FromVisual(view)!.CompositionTarget!.TransformToDevice;
                int w=(int)Math.Ceiling(view.Width*transform.M11);
                int h=(int)Math.Ceiling(view.Height*transform.M22);
                int gap=(int)Math.Ceiling(8*transform.M11);
                int x=Math.Clamp(point.X-w/2,work.Left,Math.Max(work.Left,work.Right-w));
                int y=point.Y-h-gap>=work.Top ? point.Y-h-gap : point.Y+gap;
                Move(x,Math.Clamp(y,work.Top,Math.Max(work.Top,work.Bottom-h)));
            };
            view.Reposition();
        };
        view.PreviewKeyDown += (_,e) => { if(e.Key==Key.Escape) view.Close(); };
        view.Deactivated += (_,_) => QueueDismiss(view);
        view.Closed += (_,_) => { if(panel==view) panel=null; log?.Write("closed",false); SampleLight(true); };
        view.Show();
        log?.Write("opened",view.IsVisible,view.Activity.Text,view.Connection.Text);
        SampleLight(true);
        view.Activate();
    }

    public void Dispose()
    {
        if(disposed) return;
        disposed=true;
        var closed=feed?.DisposeAsync().AsTask();
        panel?.Close();

        tray.Dispose();
        menu.Dispose();
        icon.Dispose();
        closed?.GetAwaiter().GetResult();
    }
}
