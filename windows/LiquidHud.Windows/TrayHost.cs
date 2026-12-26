using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using Forms = System.Windows.Forms;

namespace LiquidHud.Windows;

// E-1 uses only its own tray icon and the work area at the invocation point.
// No dependency on the geometry observer, taskbar internals or AI telemetry.
internal sealed class TrayHost : IDisposable
{
    readonly Icon icon = MakeIcon();
    readonly Forms.ContextMenuStrip menu = new();
    readonly Forms.NotifyIcon tray;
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

    public TrayHost()
    {
        menu.Opening += (_,_) => anchor = Forms.Cursor.Position;
        menu.Items.Add("打开状态面板 (&O)",null,(_,_)=>Open(anchor));
        menu.Items.Add("退出 (&X)",null,(_,_)=>Application.Current.Shutdown());
        tray = new Forms.NotifyIcon { Icon=icon, Text="Liquid AI HUD · 未连接", ContextMenuStrip=menu };
        tray.MouseClick += (_,e) => { if(e.Button==Forms.MouseButtons.Left) Open(Forms.Cursor.Position); };
        tray.Visible=true;
    }

    void Open(System.Drawing.Point point)
    {
        if(panel!=null) { panel.Activate(); return; }
        var view = new StatusPanel();
        panel=view;
        var work = Forms.Screen.FromPoint(point).WorkingArea;
        view.SourceInitialized += (_,_) =>
        {
            var handle = new WindowInteropHelper(view).Handle;
            void Move(int x,int y) => SetWindowPos(handle,0,x,y,0,0,0x15);
            // Select the target monitor before measuring the final device scale.
            Move(work.Left,work.Top);
            var transform = PresentationSource.FromVisual(view)!.CompositionTarget!.TransformToDevice;
            int w=(int)Math.Ceiling(view.Width*transform.M11);
            int h=(int)Math.Ceiling(view.Height*transform.M22);
            int gap=(int)Math.Ceiling(8*transform.M11);
            int x=Math.Clamp(point.X-w/2,work.Left,Math.Max(work.Left,work.Right-w));
            int y=point.Y-h-gap>=work.Top ? point.Y-h-gap : point.Y+gap;
            Move(x,Math.Clamp(y,work.Top,Math.Max(work.Top,work.Bottom-h)));
        };
        view.PreviewKeyDown += (_,e) => { if(e.Key==Key.Escape) view.Close(); };
        view.Deactivated += (_,_) => view.Dispatcher.InvokeAsync(()=>
        {
            if(view.IsVisible && !view.IsActive) view.Close();
        });
        view.Closed += (_,_) => { if(panel==view) panel=null; };
        view.Show();
        view.Activate();
    }

    public void Dispose()
    {
        tray.Visible=false;
        tray.Dispose();
        menu.Dispose();
        icon.Dispose();
    }
}
