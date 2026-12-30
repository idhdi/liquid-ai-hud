using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LiquidHud.Visual;
using Microsoft.Win32;

namespace LiquidHud.Windows;

internal static class Material
{
    const string Personalize=@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
    [DllImport("kernel32")] static extern bool GetSystemPowerStatus(out Power power);
    [StructLayout(LayoutKind.Sequential)]
    struct Power { public byte Ac,Flags,Percent,Saver; public uint Left,Full; }

    internal static bool SavingPower=>!GetSystemPowerStatus(out var p) || p.Saver!=0;

    internal static Surface Current()
    {
        bool dark=false,transparent=false;
        try
        {
            dark=Registry.GetValue(Personalize,"AppsUseLightTheme",1) is 0;
            transparent=Registry.GetValue(Personalize,"EnableTransparency",1) is 1;
        }
        catch(Exception e) when(e is UnauthorizedAccessException or System.Security.SecurityException or System.IO.IOException) { }
        return Surface.Select(dark,SystemParameters.HighContrast,transparent,
            System.Windows.Forms.SystemInformation.TerminalServerSession,
            SavingPower,RenderCapability.Tier>0);
    }

    // UI thread only. Two panel sizes per theme at the active scale.
    static readonly Dictionary<(Surface,int,int,double),Brush> cache=new();
    internal static Brush Background(Surface style,double width,double height,double scale)
    {
        if(style.HighContrast) return SystemColors.WindowBrush;
        if(style.Solid) return Paint(style.Base);
        int w=(int)Math.Round(width*scale), h=(int)Math.Round(height*scale);
        var key=(style,w,h,scale);
        if(cache.TryGetValue(key,out var hit)) return hit;
        var image=BitmapSource.Create(w,h,96*scale,96*scale,PixelFormats.Bgra32,null,
            style.Raster(w,h,scale),4*w);
        image.Freeze();
        var brush=new ImageBrush(image);
        brush.Freeze();
        if(cache.Count>=4) cache.Clear();
        return cache[key]=brush;
    }

    internal static Brush Paint(string hex)
    {
        var brush=new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
        brush.Freeze();
        return brush;
    }
}
