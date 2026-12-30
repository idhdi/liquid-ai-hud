using Microsoft.VisualStudio.TestTools.UnitTesting;
using LiquidHud.Visual;

[TestClass]
public class SurfaceTests
{
    [TestMethod]
    public void AllFallbackReasons()
    {
        for(int m=0;m<32;m++)
        {
            var s=Surface.Select(false,(m&1)!=0,(m&2)==0,(m&4)!=0,(m&8)!=0,(m&16)==0);
            Assert.AreEqual(m!=0,s.Solid);
        }
    }

    [TestMethod]
    public void RepeatableAndClipped()
    {
        var s=new Surface(false,false,false);
        var data=s.Raster(344,244,1);
        CollectionAssert.AreEqual(data,s.Raster(344,244,1));
        Assert.AreEqual(0,data[3]);
        Assert.IsTrue(data[4*(100*344+100)+3] is >220 and <255);
    }

    static double L(double r,double g,double b)
    {
        static double F(double c)=>c<=.04045 ? c/12.92 : Math.Pow((c+.055)/1.055,2.4);
        return .2126*F(r/255)+.7152*F(g/255)+.0722*F(b/255);
    }

    [DataTestMethod]
    [DataRow(false,1.0)]
    [DataRow(false,1.5)]
    [DataRow(false,2.0)]
    [DataRow(true,1.0)]
    [DataRow(true,1.5)]
    [DataRow(true,2.0)]
    public void TextContrast(bool dark,double scale)
    {
        var s=new Surface(dark,false,false);
        var colors=new[]{s.Ink,s.Secondary,s.Accent};
        var lum=colors.Select(hex=>L(Convert.ToInt32(hex[1..3],16),Convert.ToInt32(hex[3..5],16),Convert.ToInt32(hex[5..],16))).ToArray();
        double worst=100;
        foreach(int height in new[]{244,344})
        {
            int w=(int)(344*scale),h=(int)(height*scale),pad=(int)(16*scale);
            var pix=s.Raster(w,h,scale);
            for(int y=pad;y<h-pad;y++)
            for(int x=pad;x<w-pad;x++)
            {
                int i=4*(y*w+x);
                double a=pix[i+3]/255.0;
                // Black minimizes contrast for dark text, white for light text.
                double bg=dark ? 255*(1-a) : 0;
                double r=pix[i+2]*a+bg,g=pix[i+1]*a+bg,b=pix[i]*a+bg;
                double l=L(r,g,b);
                // The badge also has a translucent tint.
                double k=(dark?24:20)/255.0;
                double badge=L(r*(1-k)+(dark?58:0)*k,g*(1-k)+(dark?219:130)*k,b*(1-k)+(dark?196:120)*k);
                double bound=dark?Math.Max(l,badge):Math.Min(l,badge);
                foreach(double text in lum)
                    worst=Math.Min(worst,dark?(text+.05)/(bound+.05):(bound+.05)/(text+.05));
            }
        }
        Console.WriteLine($"{dark} {scale} {worst:F3}");
        Assert.IsTrue(worst>=4.5,$"minimum ratio {worst:F3}");
    }
}
