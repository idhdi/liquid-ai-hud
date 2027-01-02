namespace LiquidHud.Layout;

// Half-open rectangles. Pixel inputs use signed virtual desktop coordinates.
public readonly record struct Rect(int Left, int Top, int Right, int Bottom)
{
    public long Width => (long)Right - Left;
    public long Height => (long)Bottom - Top;
    public bool Valid => Width is > 0 and <= int.MaxValue && Height is > 0 and <= int.MaxValue;

    public Rect? ToLocalDip(int originX, int originY, int dpi, bool occupied)
    {
        if (!Valid || dpi is < 48 or > 960) return null;
        long Edge(int value, int origin, bool lower)
        {
            decimal scaled = ((long)value - origin) * 96m / dpi;
            return (long)(lower == occupied ? Math.Floor(scaled) : Math.Ceiling(scaled));
        }
        long l = Edge(Left, originX, true), t = Edge(Top, originY, true);
        long r = Edge(Right, originX, false), b = Edge(Bottom, originY, false);
        if (l < int.MinValue || t < int.MinValue || r > int.MaxValue || b > int.MaxValue
            || r <= l || b <= t) return null;
        var local = new Rect((int)l, (int)t, (int)r, (int)b);
        return local.Valid ? local : null;
    }
}

public enum Role { Unknown, Start, Search, Apps, Widgets, OtherKnown }
public enum Tier { Hidden, Entry, Compact, Full }
public enum Reason
{
    Visible, InvalidGeometry, InvalidMetrics, UnsupportedBar, Untrusted, MissingAnchor,
    UnknownControl, InvalidControl, StaleGeneration, StaleVersion, Expired, OutOfOrder,
    NoSpace, Stabilizing
}

public sealed record ControlBox(Role Role, Rect? Bounds, bool? Visible);
public sealed record Metrics(int Full, int Compact, int Entry, int Height, int Gap = 8);
public sealed record Sample(Rect Monitor, Rect Bar, int Dpi, bool? AutoHide, bool? Vertical,
    bool? LeftAligned, bool Complete, long Generation, long Version, long SampleMs,
    IReadOnlyList<ControlBox?>? Controls, Metrics? Sizes);
public readonly record struct Clock(long Generation, long Version, long NowMs);
public readonly record struct Interval(int Left, int Right);

public sealed record Decision(Tier Tier, Reason Reason, Rect? Bounds, Interval? Free)
{
    internal History? State { get; init; }
}

internal sealed record History(long Generation, long Version, long Time, Rect Monitor, Rect Bar,
    int Dpi, Tier Target, Rect? Candidate, long Since);

public static class TaskbarLayout
{
    public const int MaxAgeMs = 500;
    public const int RecoveryMs = 300;

    // Clock and sample times share one monotonic epoch. One history per monitor.
    public static Decision Evaluate(Sample? s, Clock clock, Decision? previous = null)
    {
        var old = previous?.State;
        // A rejection cancels the pending upgrade but must not rewind the sample watermark.
        var watermark = old is null ? null : old with { Target = Tier.Hidden, Candidate = null };
        Decision Reject(Reason why) => new(Tier.Hidden, why, null, null) { State = watermark };
        if (s is null || !s.Complete) return Reject(Reason.Untrusted);
        if (s.Generation <= 0 || s.Generation != clock.Generation) return Reject(Reason.StaleGeneration);
        if (s.Version <= 0 || s.Version != clock.Version) return Reject(Reason.StaleVersion);
        if (s.SampleMs < 0 || s.SampleMs > clock.NowMs || clock.NowMs - s.SampleMs > MaxAgeMs)
            return Reject(Reason.Expired);
        if (old != null && (s.Generation < old.Generation ||
            (s.Generation == old.Generation && (s.Version < old.Version || s.SampleMs < old.Time))))
            return Reject(Reason.OutOfOrder);

        var m = s.Monitor;
        var b = s.Bar;
        watermark = new(s.Generation, s.Version, s.SampleMs, m, b, s.Dpi, Tier.Hidden, null, s.SampleMs);
        if (!m.Valid || !b.Valid || s.Dpi is < 48 or > 960) return Reject(Reason.InvalidGeometry);
        if (s.AutoHide is null || s.Vertical is null || s.LeftAligned is null)
            return Reject(Reason.Untrusted);
        if (s.AutoHide.Value || s.Vertical.Value || s.LeftAligned.Value ||
            b.Left != m.Left || b.Right != m.Right || b.Bottom != m.Bottom ||
            b.Top <= m.Top || b.Width <= b.Height) return Reject(Reason.UnsupportedBar);

        var a = s.Sizes;
        if (a is null || a.Entry <= 0 || a.Compact < a.Entry || a.Full < a.Compact ||
            a.Height <= 0 || a.Gap <= 0) return Reject(Reason.InvalidMetrics);
        long Px(int dip) => ((long)dip * s.Dpi + 95) / 96;
        long gap = Px(a.Gap), height = Px(a.Height);
        if (s.Controls is not { Count: > 0 }) return Reject(Reason.MissingAnchor);

        int starts = 0;
        long limit = b.Right;
        var blocked = new List<(long L, long R)>();
        foreach (var c in s.Controls)
        {
            if (c?.Visible is null) return Reject(Reason.Untrusted);
            if (!c.Visible.Value) continue;
            if (c.Role == Role.Unknown || !Enum.IsDefined(c.Role)) return Reject(Reason.UnknownControl);
            if (c.Bounds is not Rect box || !box.Valid) return Reject(Reason.InvalidControl);
            int l = Math.Max(b.Left, box.Left), r = Math.Min(b.Right, box.Right);
            if (l >= r || Math.Max(b.Top, box.Top) >= Math.Min(b.Bottom, box.Bottom))
                return Reject(Reason.InvalidControl);
            if (c.Role == Role.Start) starts++;
            if (c.Role is Role.Start or Role.Search or Role.Apps) limit = Math.Min(limit, l);
            blocked.Add((l - gap, r + gap));
        }
        if (starts != 1) return Reject(Reason.MissingAnchor);

        // Sorted union sweep. A gap is a candidate only within the left-hand band.
        long cursor = b.Left + gap, end = limit - gap;
        var free = new List<Interval>();
        foreach (var (l, r) in blocked.OrderBy(i => i.L))
        {
            if (cursor >= end) break;
            if (l > cursor) free.Add(new((int)cursor, (int)Math.Min(l, end)));
            cursor = Math.Max(cursor, r);
        }
        if (cursor < end) free.Add(new((int)cursor, (int)end));

        Decision Fit(Tier ceiling)
        {
            if (height <= b.Height)
            {
                int y = (int)(b.Top + (b.Height - height) / 2);
                foreach (var tier in new[] { Tier.Full, Tier.Compact, Tier.Entry })
                {
                    if (tier > ceiling) continue;
                    long w = Px(tier == Tier.Full ? a.Full : tier == Tier.Compact ? a.Compact : a.Entry);
                    foreach (var span in free)
                    {
                        long right = span.Left + w;
                        if (right <= span.Right)
                            return new(tier, Reason.Visible, new(span.Left, y, (int)right, (int)(y + height)), span);
                    }
                }
            }
            return Reject(Reason.NoSpace);
        }

        var best = Fit(Tier.Full);
        var chosen = best;
        long since = s.SampleMs;
        if (previous != null && best.Tier > previous.Tier)
        {
            // Never reuse old coordinates. Upgrades require fresh samples of the same placement.
            if (old != null && old.Generation == s.Generation && old.Version == s.Version &&
                old.Dpi == s.Dpi && old.Bar == b && old.Monitor == m &&
                old.Target == best.Tier && old.Candidate == best.Bounds &&
                s.SampleMs - old.Time <= MaxAgeMs)
                since = old.Since;
            if (s.SampleMs - since < RecoveryMs)
                chosen = previous.Tier == Tier.Hidden ? Reject(Reason.Stabilizing) : Fit(previous.Tier);
        }
        return chosen with { State = new(s.Generation, s.Version, s.SampleMs, m, b, s.Dpi,
            best.Tier, best.Bounds, since) };
    }
}
