using System.Windows;

namespace LiquidHud.Windows;

public partial class StatusPanel : Window
{
    public StatusPanel() => InitializeComponent();
    private void ClosePanel(object sender, RoutedEventArgs e) => Close();
}
