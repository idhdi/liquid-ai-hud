using System.Text.Json;

namespace LiquidHud.Telemetry;

public sealed record Reading(string Label,double? Tps,int? Queue,long? Tokens,
    double? Heat,double? Temperature,string? TemperatureSource)
{
    public static Reading? Parse(string json)
    {
        try
        {
            using var doc=JsonDocument.Parse(json);
            var root=doc.RootElement;
            if(root.ValueKind!=JsonValueKind.Object) return null;
            static JsonElement Field(JsonElement o,string key) =>
                o.ValueKind==JsonValueKind.Object && o.TryGetProperty(key,out var v) ? v : default;
            static double? Number(JsonElement v,double max=double.MaxValue) =>
                v.ValueKind==JsonValueKind.Number && v.TryGetDouble(out double n) &&
                double.IsFinite(n) && n>=0 && n<=max ? n : null;
            static long? Count(JsonElement v,long max) =>
                v.ValueKind==JsonValueKind.Number && v.TryGetInt64(out long n) && n>=0 && n<=max ? n : null;

            var state=Field(root,"state");
            var stalled=Field(root,"stalled").ValueKind;
            if(state.ValueKind!=JsonValueKind.String ||
               stalled is not (JsonValueKind.Undefined or JsonValueKind.False or JsonValueKind.True)) return null;
            var label=(state.GetString(),stalled==JsonValueKind.True) switch
            {
                ("idle",false)=>"待机", ("thinking",false)=>"思考中",
                ("streaming",false)=>"流式输出", ("streaming",true)=>"流式停滞",
                ("done",false)=>"已完成", _=>null
            };
            if(label==null) return null;

            var gpu=Field(root,"gpu");
            var gpuTemp=Field(gpu,"ok").ValueKind==JsonValueKind.True ? Number(Field(gpu,"tempC"),150) : null;
            var temp=gpuTemp ?? Number(Field(root,"temp"),150);
            return new(label,Number(Field(root,"tps")),(int?)Count(Field(root,"queue"),64),
                Count(Field(root,"tokensTotal"),9007199254740991L),Number(Field(root,"heat"),1),
                temp,gpuTemp!=null?"GPU":temp!=null?"上报":null);
        }
        catch(JsonException) { return null; }
    }
}
