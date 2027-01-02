namespace LiquidHud.Visual;

public enum LightState { Off, Idle, Thinking, Streaming, Stalled, Done }

public readonly record struct LightSample(string? Color,double Opacity,bool Running);

public static class BreathingLight
{
    public static LightState Map(string? label)=>label switch
    {
        "待机"=>LightState.Idle,
        "思考中"=>LightState.Thinking,
        "流式输出"=>LightState.Streaming,
        "流式停滞"=>LightState.Stalled,
        "已完成"=>LightState.Done,
        _=>LightState.Off
    };

    public static LightSample At(LightState state,double seconds,bool visible,bool motion)
    {
        if(!visible) return default;
        double t=Math.Max(0,seconds);
        return state switch
        {
            LightState.Idle=>new("#71AEF2",.27,false),
            LightState.Thinking=>Pulse("#876BFF",4.8,t,motion),
            LightState.Streaming=>Pulse("#00BDCF",3.2,t,motion),
            LightState.Stalled=>new("#F0A026",.69,false),
            LightState.Done when motion && t<1.5=>new("#21C893",.28+.58*Math.Pow(1-t/1.5,2),true),
            LightState.Done=>new("#21C893",.28,false),
            _=>default
        };
    }

    static LightSample Pulse(string color,double period,double time,bool motion)
        =>new(color,motion ? .52-.29*Math.Cos(2*Math.PI*time/period) : .52,motion);
}

// Owned by the tray so a newly opened panel cannot replay an old completion.
public sealed class LightTimeline
{
    public LightState State { get; private set; }
    public long Started { get; private set; }

    public void Observe(string? label,long now)
    {
        var next=BreathingLight.Map(label);
        if(State==next) return;
        State=next;
        Started=now;
    }
}
