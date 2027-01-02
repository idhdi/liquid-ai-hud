using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace LiquidHud.Windows.Tests;

[TestClass]
public class TrayLifetimeTests
{
    [TestMethod]
    public void MenuTakesFocusThenExitWinsOverQueuedDismiss()
    {
        var life=new TrayLifetime();
        Assert.IsFalse(life.ShouldDismiss(true,false,true));
        Assert.IsTrue(life.TryExit());
        Assert.IsFalse(life.ShouldDismiss(false,false,true));
        Assert.IsFalse(life.TryExit());
    }

    [TestMethod]
    public void CancelDismissesOnlyVisibleInactivePanel()
    {
        var life=new TrayLifetime();
        Assert.IsTrue(life.ShouldDismiss(false,false,true));
        Assert.IsFalse(life.ShouldDismiss(false,true,true));
        Assert.IsFalse(life.ShouldDismiss(false,false,false));
        Assert.IsFalse(life.Exiting);
    }
}
