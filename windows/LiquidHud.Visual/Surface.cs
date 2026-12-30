namespace LiquidHud.Visual;

public readonly record struct Surface(bool Dark, bool Solid, bool HighContrast)
{
    public static Surface Select(bool dark,bool contrast,bool transparent,bool remote,bool saver,bool accelerated)
        => new(dark,contrast || !transparent || remote || saver || !accelerated,contrast);

    public string Ink => Dark ? "#F5FAFF" : "#0C2039";
    public string Secondary => Dark ? "#D0E1F4" : "#324961";
    public string Accent => Dark ? "#79EFE1" : "#005A56";
    public string Base => Dark ? "#12243B" : "#F2F8FF";

    // Straight BGRA. All highlights, the fine grain and the bevel are baked once.
    public byte[] Raster(int width,int height,double scale)
    {
        if(Solid || width<1 || height<1 || !double.IsFinite(scale) || scale<=0 ||
           (long)width*height>4000000) throw new ArgumentOutOfRangeException();
        var pixels=new byte[width*height*4];
        double radius=24*scale;
        uint seed=37;
        static byte Channel(double x)=>(byte)Math.Clamp(x+0.5,0,255);
        for(int y=0;y<height;y++)
        {
            double v=(y+.5)/height;
            double dy=Math.Max(0,radius-Math.Min(y+.5,height-y-.5));
            for(int x=0;x<width;x++)
            {
                double u=(x+.5)/width;
                double dx=Math.Max(0,radius-Math.Min(x+.5,width-x-.5));
                double edge=radius-Math.Sqrt(dx*dx+dy*dy);
                if(edge<=-.5) continue;
                double d=edge/scale;
                double arc=v+.52*u+.19*u*u;
                double silk=Math.Max(0,1-Math.Abs(arc-.62)*3);
                double pool=Math.Max(0,1-3*((u-.91)*(u-.91)+(v-.1)*(v-.1)));
                seed=unchecked(seed*1664525+1013904223);
                double grain=(seed>>24)/100.0-1.275;
                double tone=grain+silk*silk*(Dark?7:10)+6*(1-v);
                double r=(Dark?15:228)+tone-9*pool+6*v;
                double g=(Dark?29:238)+tone+pool*(Dark?16:5);
                double b=(Dark?52:249)+tone+pool*(Dark?19:4);
                double alpha=Dark?238:237;
                if(!Dark)
                {
                    // Cool edge refraction, leaving the text field nearly opaque.
                    double bend=Math.Max(0,1-d/21);
                    double band=Math.Max(0,1-Math.Abs(arc-.57)*11);
                    r+=band*9-18*bend-9*pool;
                    g+=band*8-7*bend;
                    b+=band*5;
                }
                if(d<8)
                {
                    double k=Math.Max(0,1-d/8);
                    double glint=(1-v)*.55+u*.13+.18;
                    double bevel=d<.8 ? -.25 : d<1.7 ? glint : k*k*.23;
                    r+=bevel*(bevel<0?155:255-r);
                    g+=bevel*(bevel<0?90:255-g);
                    b+=bevel*(bevel<0?65:255-b);
                    alpha=d<.8 ? 222 : d<1.7 ? 254 : 238-70*k;
                }
                int i=(y*width+x)*4;
                pixels[i]=Channel(b); pixels[i+1]=Channel(g); pixels[i+2]=Channel(r);
                pixels[i+3]=Channel(alpha*Math.Clamp(edge+.5,0,1));
            }
        }
        return pixels;
    }
}
