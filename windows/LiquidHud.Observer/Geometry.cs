using System.Windows.Automation;
using LiquidHud.Layout;

namespace LiquidHud.Observer;

internal record Item(string Type,string Id,Rect Box,Role Role);
internal record Scan(Item[] Items,int Offscreen,int Containers,string? Failure);

internal static class Geometry
{
    // Never emit arbitrary automation IDs (application and document identifiers may be embedded).
    internal static string SafeId(string id) => id switch
    {
        "StartButton" or "SearchButton" or "WidgetsButton" or "TaskViewButton" or
        "SearchBox" or "SystemTrayIcon" or "TaskbarFrame" or "TaskbarFrameRepeater" => id,
        _ when id.StartsWith("Appid:",StringComparison.OrdinalIgnoreCase) => "AppGroup",
        _ => "Other"
    };

    internal static Scan Read(AutomationElement root,Rect bar) => Parse(Capture(root),bar);

    internal static AutomationElement Capture(AutomationElement root)
    {
        var req=new CacheRequest { TreeScope=TreeScope.Subtree,TreeFilter=Automation.ControlViewCondition,
            AutomationElementMode=AutomationElementMode.None };
        req.Add(AutomationElement.ControlTypeProperty);
        req.Add(AutomationElement.AutomationIdProperty);
        req.Add(AutomationElement.IsOffscreenProperty);
        req.Add(AutomationElement.BoundingRectangleProperty);
        return root.GetUpdatedCache(req);
    }

    internal static Scan Parse(AutomationElement cache,Rect bar)
    {
        var items=new HashSet<Item>();
        int off=0,containers=0,count=0;
        string? failure=null;
        bool Visit(AutomationElement node,int depth)
        {
            if(++count>1024 || depth>32) throw new InvalidOperationException();
            var data=node.Cached;
            if(depth!=0 && data.IsOffscreen) { off++; return false; }
            string id=SafeId(data.AutomationId);
            var type=data.ControlType;
            var children=node.CachedChildren;
            bool child=false;
            if(children!=null)
                foreach(AutomationElement c in children) child |= Visit(c,depth+1);
            if(depth==0) return child;
            if(child && id is "Other" or "TaskbarFrame" or "TaskbarFrameRepeater" && (type==ControlType.Pane || type==ControlType.Group ||
                type==ControlType.ToolBar || type==ControlType.List || type==ControlType.Window))
            { containers++; return true; }
            var r=data.BoundingRectangle;
            if(r.IsEmpty || r.Width<=0 || r.Height<=0)
            { failure="MissingGeometry"; return false; }
            var box=checked(new Rect((int)Math.Floor(r.Left),(int)Math.Floor(r.Top),
                (int)Math.Ceiling(r.Right),(int)Math.Ceiling(r.Bottom)));
            if(box.Right<=bar.Left || box.Left>=bar.Right || box.Bottom<=bar.Top || box.Top>=bar.Bottom)
            { failure="OutsideBar"; return false; }
            Role role=id switch {
                "StartButton"=>Role.Start, "SearchButton" or "SearchBox"=>Role.Search,
                "WidgetsButton"=>Role.Widgets, "AppGroup" or "TaskViewButton"=>Role.Apps,
                _=>Role.OtherKnown // unidentified visible boxes are always blocked
            };
            items.Add(new(type.ProgrammaticName.Split('.').Last(),id,box,role));
            return true;
        }
        Visit(cache,0);
        var apps=items.Where(i=>i.Role==Role.Apps).ToArray();
        if(apps.Length>0)
        {
            items.RemoveWhere(i=>i.Role==Role.Apps);
            items.Add(new("Group","AppGroup",new(apps.Min(i=>i.Box.Left),apps.Min(i=>i.Box.Top),
                apps.Max(i=>i.Box.Right),apps.Max(i=>i.Box.Bottom)),Role.Apps));
        }
        // Drop leaves already covered by another occupied box. Never drop the Start anchor.
        return new(items.Where(i=>i.Role==Role.Start || !items.Any(j=>j.Box!=i.Box &&
            j.Box.Left<=i.Box.Left && j.Box.Right>=i.Box.Right && j.Box.Top<=i.Box.Top &&
            j.Box.Bottom>=i.Box.Bottom)).OrderBy(i=>i.Box.Left).ThenBy(i=>i.Box.Top).ToArray(),
            off,containers,failure);
    }
}
