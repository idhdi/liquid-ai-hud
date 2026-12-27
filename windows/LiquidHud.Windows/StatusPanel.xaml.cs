using System;
using System.Windows;
using LiquidHud.Telemetry;

namespace LiquidHud.Windows;

public partial class StatusPanel : Window
{
    public Action? Reposition { get; set; }

    public StatusPanel() => InitializeComponent();

    public void Render(FeedState status)
    {
        var data=status.Value;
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
        Height=Details.IsExpanded ? 344 : 244;
        Reposition?.Invoke();
    }

    private void ClosePanel(object sender,RoutedEventArgs e) => Close();
}
