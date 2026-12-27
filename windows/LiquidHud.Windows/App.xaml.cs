using System;
using System.Threading;
using System.Windows;

namespace LiquidHud.Windows;

public partial class App : Application
{
    private TrayHost? tray;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        if (!Dispatcher.CheckAccess() || Thread.CurrentThread.GetApartmentState() != ApartmentState.STA)
        {
            Shutdown(1);
            return;
        }
        // No arguments: headless startup check. Tray mode is explicitly opt-in.
        if (e.Args is ["--tray"]) tray = new TrayHost();
        else if (e.Args is ["--check-tray"]) tray = new TrayHost(checkOnly:true);
        else Shutdown(e.Args.Length == 0 ? 0 : 2);
    }

    protected override void OnExit(ExitEventArgs e)
    {
        tray?.Dispose();
        base.OnExit(e);
    }
}
