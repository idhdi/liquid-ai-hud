using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using LiquidHud.Layout;

namespace LiquidHud.Observer;

internal record EnvironmentState(nint Handle, uint Pid, long Birth, Rect Monitor, Rect Bar,
    int Dpi, bool AutoHide, bool Fullscreen, int? Alignment, string? Failure);

internal static class Shell
{
    [StructLayout(LayoutKind.Sequential)]
    struct Bounds { public int L,T,R,B; public Rect Value => new(L,T,R,B); }
    [StructLayout(LayoutKind.Sequential)]
    struct MonitorInfo { public int Size; public Bounds Monitor,Work; public int Flags; }
    [StructLayout(LayoutKind.Sequential)]
    struct AppBar { public int Size; public nint Window; public uint Message,Edge; public Bounds Box; public nint Param; }
    [DllImport("user32")] static extern nint SetThreadDpiAwarenessContext(nint value);
    [DllImport("user32")] static extern nint GetThreadDpiAwarenessContext();
    [DllImport("user32")] static extern bool AreDpiAwarenessContextsEqual(nint a,nint b);
    internal static bool UsePhysicalPixels() => SetThreadDpiAwarenessContext(-4)!=0 &&
        AreDpiAwarenessContextsEqual(GetThreadDpiAwarenessContext(),-4);
    [DllImport("user32",CharSet=CharSet.Unicode)] static extern nint FindWindow(string cls,string? title);
    [DllImport("user32")] internal static extern nint GetAncestor(nint w,int flag);
    [DllImport("user32")] static extern bool IsWindowVisible(nint w);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(nint w,out uint pid);
    [DllImport("user32")] static extern bool GetWindowRect(nint w,out Bounds r);
    [DllImport("user32")] static extern uint GetDpiForWindow(nint w);
    [DllImport("user32")] static extern nint MonitorFromWindow(nint w,uint flags);
    [DllImport("user32")] static extern bool GetMonitorInfo(nint m,ref MonitorInfo info);
    [DllImport("user32")] static extern nint GetForegroundWindow();
    [DllImport("user32")] static extern nint GetShellWindow();
    [DllImport("shell32")] static extern nuint SHAppBarMessage(uint msg,ref AppBar data);
    internal static nint PrimaryBar() => FindWindow("Shell_TrayWnd",null);
    // Owned by the diagnostic MTA only. Never cache Shell geometry or visibility.
    internal sealed class ExplorerIdentity : IDisposable
    {
        internal Process? Verified;
        public void Dispose() { Verified?.Dispose(); Verified=null; }
    }

    static bool VerifyExplorer(uint pid,ExplorerIdentity? identity,out long birth)
    {
        if(identity?.Verified is {} prior)
        {
            if(prior.Id==pid && !prior.HasExited)
            {
                birth=prior.StartTime.ToFileTimeUtc();
                return true;
            }
            identity.Dispose();
        }
        var proc=Process.GetProcessById((int)pid);
        try
        {
            // Pin the process object before checking identity so PID reuse cannot
            // transfer verification to a later process.
            if(identity!=null) _=proc.Handle;
            using var self=Process.GetCurrentProcess();
            birth=proc.StartTime.ToFileTimeUtc();
            string expected=System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe");
            if(proc.SessionId!=self.SessionId ||
               !string.Equals(expected,proc.MainModule?.FileName,StringComparison.OrdinalIgnoreCase))
                return false;
            if(identity!=null)
            {
                if(proc.HasExited) return false;
                identity.Verified=proc;
            }
            return true;
        }
        finally { if(identity?.Verified!=proc) proc.Dispose(); }
    }

    // No HWND, PID, executable name or title is serialized.
    internal static string FrontKind(nint window)
    {
        if(window==0 || GetWindowThreadProcessId(window,out var pid)==0) return "unknown";
        try
        {
            using var process=Process.GetProcessById((int)pid);
            return process.ProcessName.Equals("StartMenuExperienceHost",StringComparison.OrdinalIgnoreCase)
                ? "startHost" : "other";
        }
        catch {return "unknown";}
    }

    internal static EnvironmentState Read(ExplorerIdentity? identity=null) => Read(identity,out _);
    internal static EnvironmentState Read(ExplorerIdentity? identity,out nint foreground)
    {
        foreground=0;
        nint w=PrimaryBar();
        uint pid=0;
        long birth=0;
        Rect monitor=default,bar=default;
        int dpi=0;
        int? alignment=null;
        bool hide=false,full=false;
        EnvironmentState Finish(string? why) => new(w,pid,birth,monitor,bar,dpi,hide,full,alignment,why);
        try
        {
            if(w==0 || GetWindowThreadProcessId(w,out pid)==0) return Finish("MissingBar");
            if(!VerifyExplorer(pid,identity,out birth)) return Finish("UnverifiedExplorer");
            if(!IsWindowVisible(w) || !GetWindowRect(w,out var rect)) return Finish("InvisibleBar");
            bar=rect.Value;
            dpi=(int)GetDpiForWindow(w);
            var info=new MonitorInfo { Size=Marshal.SizeOf<MonitorInfo>() };
            if(!GetMonitorInfo(MonitorFromWindow(w,0),ref info) || (info.Flags&1)==0)
                return Finish("NotPrimary");
            monitor=info.Monitor.Value;
            var app=new AppBar { Size=Marshal.SizeOf<AppBar>() };
            hide=(SHAppBarMessage(4,ref app)&1)!=0; // ABM_GETSTATE
            if(SHAppBarMessage(5,ref app)==0 || app.Edge!=3 || app.Box.Value!=bar ||
               bar.Bottom!=monitor.Bottom || bar.Left!=monitor.Left || bar.Right!=monitor.Right ||
               bar.Width<=bar.Height || !bar.Valid || dpi<=0) return Finish("BarMismatch");
            using var key=Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",false);
            alignment=key?.GetValue("TaskbarAl") as int?;
            var fg=foreground=GetForegroundWindow();
            if(fg==0 || !GetWindowRect(fg,out var front)) return Finish("ForegroundUnknown");
            full=fg!=GetShellWindow() && fg!=w && front.L<=monitor.Left && front.T<=monitor.Top &&
                 front.R>=monitor.Right && front.B>=monitor.Bottom;
            return Finish(hide?"AutoHide":full?"Fullscreen":alignment==0?"LeftAligned":
                alignment is not (null or 1)?"AlignmentUnknown":null);
        }
        catch { identity?.Dispose(); return Finish("EnvironmentUnavailable"); }
    }
}
