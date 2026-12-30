using System;
using System.Windows;
using LiquidHud.Telemetry;
using LiquidHud.Visual;
using System.Windows.Media;
using System.Windows.Interop;
using System.Runtime.InteropServices;

namespace LiquidHud.Windows;

public partial class StatusPanel : Window
{
    public Action? Reposition { get; set; }

    readonly Surface style;
    [DllImport("dwmapi")] static extern int DwmSetWindowAttribute(nint hwnd,int attribute,ref int value,int size);

    public StatusPanel() : this(Material.Current()) { }

    internal StatusPanel(Surface surface)
    {
        InitializeComponent();
        style=surface;
        Light.Configure(style);
        Closed+=(_,_)=>Light.Stop();
        AllowsTransparency=!style.Solid;
        if(style.Solid)
            System.Windows.Shell.WindowChrome.SetWindowChrome(this,new System.Windows.Shell.WindowChrome
            {
                CaptionHeight=0, ResizeBorderThickness=new Thickness(0),
                GlassFrameThickness=new Thickness(0), UseAeroCaptionButtons=false
            });
        Brush ColorOf(string color)=>style.HighContrast ? SystemColors.WindowTextBrush : Material.Paint(color);
        Resources["Ink"]=Foreground=ColorOf(style.Ink);
        Resources["Secondary"]=ColorOf(style.Secondary);
        Resources["Accent"]=ColorOf(style.Accent);
        Resources["Wash"]=style.HighContrast ? SystemColors.WindowBrush : Material.Paint(style.Dark?"#183ADBC4":"#14008278");
        Resources["Frost"]=style.HighContrast ? SystemColors.WindowBrush : Material.Paint(style.Dark?"#40061931":"#70FFFFFF");
        Resources["Line"]=ColorOf(style.Dark?"#455B7A":"#B6CDDF");
        SourceInitialized+=(_,_)=>{
            if(style.Solid)
            {
                int rounded=2;
                DwmSetWindowAttribute(new WindowInteropHelper(this).Handle,33,ref rounded,4);
            }
            ApplyMaterial();
        };
        DpiChanged+=(_,_)=>ApplyMaterial();
    }

    void ApplyMaterial() => Background=Material.Background(style,Width,Height,VisualTreeHelper.GetDpi(this).DpiScaleX);

    public void Render(FeedState status)
    {
        var data=status.Value;
        Light.SetActivity(data?.Label);
        Connection.Text=status.Connection;
        Activity.Text=data?.Label ?? "不可用";
        Rate.Text=data?.Tps?.ToString("0.0") ?? "—";
        QueueSize.Text=data?.Queue?.ToString() ?? "—";
        Tokens.Text=data?.Tokens?.ToString("N0") ?? "—";
        TemperatureLabel.Text=data?.TemperatureSource is string source ? $"温度 · {source}" : "温度";
        Temperature.Text=data?.Temperature?.ToString("0.0 '°C'") ?? "—";
        Heat.Text=data?.Heat?.ToString("0.#%") ?? "—";
    }

    private void ResizePanel(object sender,RoutedEventArgs e)
    {
        bool expand=Details.Visibility!=Visibility.Visible;
        Details.Visibility=expand ? Visibility.Visible : Visibility.Collapsed;
        Chevron.RenderTransform=new RotateTransform(expand ? 180 : 0);
        Height=expand ? 344 : 244;
        ApplyMaterial();
        Reposition?.Invoke();
    }

    private void ClosePanel(object sender,RoutedEventArgs e) => Close();
}
