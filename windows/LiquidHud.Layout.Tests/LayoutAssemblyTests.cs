using System.Reflection;
using System.Runtime.Versioning;
using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace LiquidHud.Layout.Tests;

[TestClass]
public class LayoutAssemblyTests
{
    [TestMethod]
    public void LayoutTargetsPortableNet8()
    {
        var layout = Assembly.Load("LiquidHud.Layout");
        Assert.AreEqual(".NETCoreApp,Version=v8.0",
            layout.GetCustomAttribute<TargetFrameworkAttribute>()?.FrameworkName);
        Assert.IsNull(layout.GetCustomAttribute<TargetPlatformAttribute>());
    }

    [TestMethod]
    public void LayoutDoesNotReferenceWindowOrNetworkAssemblies()
    {
        foreach (var reference in Assembly.Load("LiquidHud.Layout").GetReferencedAssemblies())
        {
            var name = reference.Name!;
            Assert.IsFalse(name is "PresentationCore" or "PresentationFramework" or "WindowsBase"
                or "LiquidHud.Windows" or "System.Windows.Forms"
                || name.StartsWith("System.Net", StringComparison.Ordinal)
                || name.StartsWith("UIAutomation", StringComparison.Ordinal), name);
        }
    }
}
