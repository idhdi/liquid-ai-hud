using System;
using System.Diagnostics;
using System.Windows;
using System.Windows.Media;
using System.Windows.Threading;
using LiquidHud.Visual;

namespace LiquidHud.Windows;

// A non-interactive sibling of the content. Retain the border drawing and
// change only its opacity on ticks. No layout or material work on this path.
public sealed class EdgeLight : FrameworkElement
{
    readonly DispatcherTimer timer=new(DispatcherPriority.Background)
        { Interval=TimeSpan.FromMilliseconds(66.67) };
    internal LightTimeline Timeline { get; set; }=new();
    LightState state;
    bool paused, solid, highContrast, closed;
    string? color;
    Pen[] pens=Array.Empty<Pen>();
    // Cumulative UI-thread counts survive closing and reopening the panel.
    internal static long Frames { get; private set; }
    internal static long Draws { get; private set; }
    internal static long Ticks { get; private set; }
    internal long AnimationTicks { get; private set; }

    public EdgeLight()
    {
        IsHitTestVisible=false;
        Focusable=false;
        timer.Tick+=Tick;
        IsVisibleChanged+=(_,_)=>Refresh();
        Loaded+=(_,_)=>{
            SystemParameters.StaticPropertyChanged+=SystemChanged;
            Microsoft.Win32.SystemEvents.PowerModeChanged+=PowerChanged;
        };
        Unloaded+=(_,_)=>{
            SystemParameters.StaticPropertyChanged-=SystemChanged;
            Microsoft.Win32.SystemEvents.PowerModeChanged-=PowerChanged;
            timer.Stop();
        };
    }

    void SystemChanged(object? sender,System.ComponentModel.PropertyChangedEventArgs e)
        =>Dispatcher.InvokeAsync(Refresh);

    void PowerChanged(object sender,Microsoft.Win32.PowerModeChangedEventArgs e)
        =>Dispatcher.InvokeAsync(Refresh);

    internal void Configure(Surface style)
    {
        solid=style.Solid;
        highContrast=style.HighContrast;
        Refresh();
    }

    internal void SetActivity(string? label)
    {
        var next=BreathingLight.Map(label);
        if(next==state) return;
        state=next;
        Timeline.Observe(label,Stopwatch.GetTimestamp());
        Refresh();
    }

    internal void Pause(bool value)
    {
        paused=value;
        Refresh();
    }

    internal void Stop()
    {
        closed=true;
        timer.Stop();
        timer.Tick-=Tick;

    }

    void Tick(object? sender,EventArgs e)
    {
        if(closed || !IsVisible || paused) { timer.Stop(); return; }
        AnimationTicks++;
        Ticks++;
        double previous=Opacity;
        Apply();
        if(previous!=Opacity) Frames++;
    }

    internal void Refresh()
    {
        if(closed) return;
        motionAllowed=!solid && !paused && SystemParameters.ClientAreaAnimation &&
            !SystemParameters.HighContrast && !Material.SavingPower;
        Apply();
    }

    bool motionAllowed;
    void Apply()
    {
        var sample=BreathingLight.At(state,Stopwatch.GetElapsedTime(Timeline.Started).TotalSeconds,
            IsVisible && !highContrast && !SystemParameters.HighContrast,motionAllowed);
        if(color!=sample.Color)
        {
            color=sample.Color;
            pens=color==null ? Array.Empty<Pen>() : CreatePens(color);
            InvalidateVisual();
        }
        Opacity=sample.Opacity;
        if(sample.Running)
        {
            if(!timer.IsEnabled) timer.Start();
        }
        else timer.Stop();
    }

    static Pen[] CreatePens(string hex)
    {
        var rgb=(Color)ColorConverter.ConvertFromString(hex);
        var result=new Pen[9];
        for(int i=0;i<result.Length;i++)
        {
            var brush=new SolidColorBrush(rgb){Opacity=i==0 ? .92 : .32*Math.Exp(-i*.37)};
            var pen=new Pen(brush,i==0 ? 1.6 : 1.2);
            pen.Freeze();
            result[i]=pen;
        }
        return result;
    }

    protected override void OnRender(DrawingContext dc)
    {
        Draws++;
        for(int i=0;i<pens.Length;i++)
        {
            double inset=1.65+i;
            if(RenderSize.Width<=2*inset || RenderSize.Height<=2*inset) break;
            double radius=Math.Max(0,(solid?8:24)-inset);
            dc.DrawRoundedRectangle(null,pens[i],new Rect(inset,inset,
                RenderSize.Width-2*inset,RenderSize.Height-2*inset),radius,radius);
        }
    }
}
