using System;
using System.IO;
using System.Threading;
using System.Windows;

namespace LiquidHud.Windows;

public partial class App : Application
{
    TrayHost? tray;
    TrayInstance? instance;
    TrayLog? log;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        if (!Dispatcher.CheckAccess() || Thread.CurrentThread.GetApartmentState() != ApartmentState.STA)
        {
            Shutdown(1);
            return;
        }
        if(e.Args is ["--check-tray"]) { tray=new TrayHost(checkOnly:true); return; }
        if(TrayOptions.Parse(e.Args) is not {} options)
        {
            Shutdown(e.Args.Length==0 ? 0 : 2);
            return;
        }

        try
        {
            instance=new TrayInstance(@"Local\LiquidHud.Windows.Tray.v1");
            if(!instance.Primary) { Shutdown(0); return; }
            if(options.Diagnostics is {} path) log=new TrayLog(path);
        }
        catch(Exception ex) when(ex is IOException or UnauthorizedAccessException or
                                  ArgumentException or NotSupportedException or WaitHandleCannotBeOpenedException)
        {
            Shutdown(4);
            return;
        }
        log?.Write("start");
        tray=new TrayHost(log:log,openOnReady:options.Open);
        instance.Listen(()=>Dispatcher.InvokeAsync(()=>tray?.RequestOpen()));
    }

    protected override void OnExit(ExitEventArgs e)
    {
        try { tray?.Dispose(); log?.Write("exit"); }
        finally
        {
            log?.Dispose();
            instance?.Dispose();
            base.OnExit(e);
        }
    }
}
