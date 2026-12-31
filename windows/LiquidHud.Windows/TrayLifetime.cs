namespace LiquidHud.Windows;

// Dispatcher-owned. WinForms can close a menu before invoking the item action.
internal sealed class TrayLifetime
{
    public bool Exiting { get; private set; }
    public bool TryExit()
    {
        if(Exiting) return false;
        Exiting=true;
        return true;
    }

    public bool ShouldDismiss(bool menuVisible,bool active,bool visible)
        => !Exiting && !menuVisible && !active && visible;
}
