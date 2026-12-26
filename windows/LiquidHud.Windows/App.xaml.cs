using System.Windows;

namespace LiquidHud.Windows;

public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        // Stage 0 only verifies WPF startup. No windows or background services.
        Shutdown(Dispatcher.CheckAccess() && Thread.CurrentThread.GetApartmentState() == ApartmentState.STA ? 0 : 1);
    }
}
