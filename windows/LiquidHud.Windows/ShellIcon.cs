using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Threading;
using Forms = System.Windows.Forms;

namespace LiquidHud.Windows;

// Own the (HWND, ID) pair. A managed Visible flag cannot confirm Explorer accepted it.
internal sealed class ShellIcon : Forms.NativeWindow, IDisposable
{
    const uint Add=0, Modify=1, Delete=2, Id=1;
    const int Callback=0x8001;
    readonly uint rebuilt=RegisterWindowMessageW("TaskbarCreated");
    readonly DispatcherTimer timer=new();
    readonly Action<Point> open;
    readonly Forms.ContextMenuStrip menu;
    readonly Action<bool> status;
    Data data;
    bool registered, verified, disposed;
    int failures;

    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct Data
    {
        public uint size;
        public nint window;
        public uint id, flags, message;
        public nint icon;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string tip;
        public uint state, mask;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=256)] public string info;
        public uint version;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=64)] public string title;
        public uint infoFlags;
        public Guid guid;
        public nint balloon;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Key { public uint size; public nint window; public uint id; public Guid guid; }
    [StructLayout(LayoutKind.Sequential)]
    struct Box { public int left,top,right,bottom; }

    [DllImport("shell32",ExactSpelling=true)] static extern bool Shell_NotifyIconW(uint command,ref Data data);
    [DllImport("shell32")] static extern int Shell_NotifyIconGetRect(ref Key key,out Box box);
    [DllImport("user32",CharSet=CharSet.Unicode,ExactSpelling=true)] static extern uint RegisterWindowMessageW(string name);
    [DllImport("user32")] static extern bool SetForegroundWindow(nint window);

    public ShellIcon(Icon icon,Forms.ContextMenuStrip menu,Action<Point> open,Action<bool> status)
    {
        this.menu=menu;
        this.open=open;
        this.status=status;
        // Invisible top-level window receives TaskbarCreated even with the panel closed.
        CreateHandle(new Forms.CreateParams { Caption="Liquid AI HUD tray",Style=unchecked((int)0x80000000) });
        data=new Data { size=(uint)Marshal.SizeOf<Data>(),window=Handle,id=Id,flags=7,
            message=Callback,icon=icon.Handle,tip="Liquid AI HUD · 连接中",info="",title="" };
        timer.Tick+=Check;
        Schedule(1);
    }

    public string Text
    {
        get=>data.tip;
        set
        {
            data.tip=value;
            if(registered && !Shell_NotifyIconW(Modify,ref data)) Schedule(250);
        }
    }

    void Schedule(int ms)
    {
        timer.Stop();
        timer.Interval=TimeSpan.FromMilliseconds(ms);
        timer.Start();
    }

    bool Located()
    {
        var key=new Key {size=(uint)Marshal.SizeOf<Key>(),window=Handle,id=Id};
        // A collapsed overflow icon can legitimately point to the chevron.
        return Shell_NotifyIconGetRect(ref key,out var box)>=0 &&
            box.right>box.left && box.bottom>box.top;
    }

    void Check(object? sender,EventArgs e)
    {
        timer.Stop();
        if(disposed) return;
        if(!registered)
        {
            registered=Shell_NotifyIconW(Add,ref data) || Shell_NotifyIconW(Modify,ref data);
        }
        if(registered && Located())
        {
            failures=0;
            Schedule(15000);
            if(!verified) { verified=true; status(true); }
            return;
        }
        // Give Explorer time to create the rectangle before repairing the registration.
        failures++;
        if(failures>=6) { status(false); return; }
        if(failures>=2 && registered)
        {
            Shell_NotifyIconW(Delete,ref data);
            registered=false;
        }
        Schedule(Math.Min(4000,250 << (failures-1)));
    }

    protected override void WndProc(ref Forms.Message m)
    {
        if(!disposed && rebuilt!=0 && m.Msg==rebuilt)
        {
            registered=verified=false;
            Schedule(250);
        }
        if(!disposed && m.Msg==Callback && m.WParam==Id)
        {
            var point=Forms.Cursor.Position;
            if(m.LParam==0x202) open(point); // WM_LBUTTONUP
            if(m.LParam==0x205)             // WM_RBUTTONUP
            {
                SetForegroundWindow(Handle);
                menu.Show(point);
            }
            return;
        }
        base.WndProc(ref m);
    }

    public void Dispose()
    {
        if(disposed) return;
        disposed=true;
        timer.Stop();
        timer.Tick-=Check;
        Shell_NotifyIconW(Delete,ref data);
        DestroyHandle();
    }
}
