// PNG decoding and drawing, copied as it is from the Notification Center overlay helper (overlay/Overlay.cs, same author).
using System;
using System.IO;

internal static partial class NcOverlay
{
    // How much of pixel (i, j) is inside a rounded rectangle: 1 inside, 0 outside, in between on the curved edge.
    private static double Cover(int i, int j, int w, int h, int rad)
    {
        double dx = 0, dy = 0;
        if (i < rad) dx = rad - 0.5 - i; else if (i >= w - rad) dx = i - (w - rad) + 0.5;
        if (j < rad) dy = rad - 0.5 - j; else if (j >= h - rad) dy = j - (h - rad) + 0.5;
        if (dx <= 0 || dy <= 0) return 1;
        double d = Math.Sqrt(dx * dx + dy * dy);
        return d <= rad - 1 ? 1 : d >= rad ? 0 : rad - d;
    }

    // A small PNG decoder (grey, grey+alpha, RGB, RGBA and palette with 8 bits per channel, grey and palette also with 1, 2 or 4; not interlaced),
    // because the EFL image loader is not available to this process.
    // Returns premultiplied-free RGBA bytes, or null for anything it does not understand or that is too big.
    private static byte[] DecodePng(byte[] f, out int w, out int h)
    {
        w = 0; h = 0;
        if (f.Length < 33 || f.Length > 2 * 1024 * 1024 || f[0] != 0x89 || f[1] != 0x50 || f[2] != 0x4E || f[3] != 0x47) return null;
        int pos = 8, depth = 0, ctype = 0, interlace = 0;
        byte[] plte = null, trns = null;
        MemoryStream idat = new MemoryStream();
        while (pos + 12 <= f.Length)
        {
            int len = (f[pos] << 24) | (f[pos + 1] << 16) | (f[pos + 2] << 8) | f[pos + 3];
            if (len < 0 || pos + 12 + len > f.Length) return null;
            string type = System.Text.Encoding.ASCII.GetString(f, pos + 4, 4);
            int d = pos + 8;
            if (type == "IHDR" && len >= 13)
            {
                w = (f[d] << 24) | (f[d + 1] << 16) | (f[d + 2] << 8) | f[d + 3];
                h = (f[d + 4] << 24) | (f[d + 5] << 16) | (f[d + 6] << 8) | f[d + 7];
                depth = f[d + 8]; ctype = f[d + 9]; interlace = f[d + 12];
            }
            else if (type == "PLTE") { plte = new byte[len]; Array.Copy(f, d, plte, 0, len); }
            else if (type == "tRNS") { trns = new byte[len]; Array.Copy(f, d, trns, 0, len); }
            else if (type == "IDAT") { idat.Write(f, d, len); }
            else if (type == "IEND") break;
            pos += 12 + len;
        }
        if (w < 1 || h < 1 || w > 1024 || h > 1024 || interlace != 0) return null;
        if (depth != 8 && !((depth == 1 || depth == 2 || depth == 4) && (ctype == 0 || ctype == 3))) return null;
        int ch;
        switch (ctype) { case 0: ch = 1; break; case 2: ch = 3; break; case 3: ch = 1; break; case 4: ch = 2; break; case 6: ch = 4; break; default: return null; }
        if (ctype == 3 && plte == null) return null;
        int stride = (w * ch * depth + 7) / 8, bpp = depth == 8 ? ch : 1, rawLen = (stride + 1) * h;
        byte[] raw = new byte[rawLen];
        idat.Position = 2;   // skip the zlib header
        try
        {
            using (System.IO.Compression.DeflateStream z = new System.IO.Compression.DeflateStream(idat, System.IO.Compression.CompressionMode.Decompress))
            {
                int got = 0, n;
                while (got < rawLen && (n = z.Read(raw, got, rawLen - got)) > 0) got += n;
                if (got < rawLen) return null;
            }
        }
        catch (InvalidDataException) { return null; }
        byte[] pix = new byte[stride * h];
        for (int y = 0; y < h; y++)
        {
            int ft = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
            for (int x = 0; x < stride; x++)
            {
                int a = x >= bpp ? pix[dst + x - bpp] : 0, b = y > 0 ? pix[dst - stride + x] : 0, c = (x >= bpp && y > 0) ? pix[dst - stride + x - bpp] : 0, v = raw[src + x];
                switch (ft)
                {
                    case 1: v += a; break;
                    case 2: v += b; break;
                    case 3: v += (a + b) / 2; break;
                    case 4:
                        int p = a + b - c, pa = Math.Abs(p - a), pb = Math.Abs(p - b), pc = Math.Abs(p - c);
                        v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); break;
                    case 0: break;
                    default: return null;
                }
                pix[dst + x] = (byte)v;
            }
        }
        if (depth < 8)   // several pixels per byte, the first one in the high bits: one byte per pixel from here on
        {
            int mask = (1 << depth) - 1;
            byte[] one = new byte[w * h];
            for (int y = 0; y < h; y++)
            {
                for (int x = 0; x < w; x++)
                {
                    int v = (pix[y * stride + x * depth / 8] >> (8 - depth - x * depth % 8)) & mask;
                    one[y * w + x] = (byte)(ctype == 0 ? v * 255 / mask : v);
                }
            }
            pix = one;
        }
        byte[] rgba = new byte[w * h * 4];
        for (int i = 0; i < w * h; i++)
        {
            int r, g, b, a = 255;
            switch (ctype)
            {
                case 0: r = g = b = pix[i]; break;
                case 2: r = pix[i * 3]; g = pix[i * 3 + 1]; b = pix[i * 3 + 2]; break;
                case 3:
                    int k = pix[i];
                    if (k * 3 + 2 >= plte.Length) return null;
                    r = plte[k * 3]; g = plte[k * 3 + 1]; b = plte[k * 3 + 2];
                    if (trns != null && k < trns.Length) a = trns[k];
                    break;
                case 4: r = g = b = pix[i * 2]; a = pix[i * 2 + 1]; break;
                default: r = pix[i * 4]; g = pix[i * 4 + 1]; b = pix[i * 4 + 2]; a = pix[i * 4 + 3]; break;
            }
            rgba[i * 4] = (byte)r; rgba[i * 4 + 1] = (byte)g; rgba[i * 4 + 2] = (byte)b; rgba[i * 4 + 3] = (byte)a;
        }
        return rgba;
    }

    // The pixels of an icon file, or null when there is none or it cannot be decoded (the bar is then laid out without it).
    private static byte[] LoadIcon(string path, out int w, out int h)
    {
        w = 0; h = 0;
        try { return path.Length > 0 && Path.IsPathRooted(path) && File.Exists(path) ? DecodePng(File.ReadAllBytes(path), out w, out h) : null; }
        catch (Exception) { return null; }   // any bad file: draw without the icon, never take the helper down
    }

    // The icon fitted inside a `bw` x `bh` rectangle, keeping its shape (box filter), with rounded corners, drawn through the same pixel-buffer path as the bar.
    private static void Icon(IntPtr evas, int x, int y, int bw, int bh, byte[] src, int w, int h)
    {
        int dw = bw, dh = h * bw / w;
        if (dh > bh) { dh = bh; dw = w * bh / h; }
        dw = Math.Max(1, dw); dh = Math.Max(1, dh);
        int[] px = new int[dw * dh];
        // a wide picture (a camera photo) gets nearly straight corners; a logo (about square) keeps the rounded ones
        int rad = Math.Abs(dw - dh) > dw / 4 ? Math.Min(6, Math.Min(dw, dh) / 5) : Math.Min(dw, dh) / 5;
        for (int j = 0; j < dh; j++)
        {
            for (int i = 0; i < dw; i++)
            {
                int x0 = i * w / dw, x1 = Math.Max(x0 + 1, (i + 1) * w / dw), y0 = j * h / dh, y1 = Math.Max(y0 + 1, (j + 1) * h / dh);
                long sr = 0, sg = 0, sb = 0, sa = 0; int n = 0;
                for (int yy = y0; yy < y1 && yy < h; yy++)
                {
                    for (int xx = x0; xx < x1 && xx < w; xx++)
                    {
                        int o = (yy * w + xx) * 4, al = src[o + 3];
                        sr += src[o] * al; sg += src[o + 1] * al; sb += src[o + 2] * al; sa += al; n++;
                    }
                }
                if (n == 0) continue;
                double alpha = (sa / (double)n) / 255.0 * Cover(i, j, dw, dh, rad);   // premultiplied: colour = average of (colour * alpha) already
                int pa = (int)Math.Round(alpha * 255);
                double norm = sa > 0 ? 1.0 / sa : 0;   // weighted average colour, then premultiplied by the final alpha
                int pr = (int)Math.Round(sr * norm * alpha), pg = (int)Math.Round(sg * norm * alpha), pb = (int)Math.Round(sb * norm * alpha);
                px[j * dw + i] = (pa << 24) | (pr << 16) | (pg << 8) | pb;
            }
        }
        Picture(evas, px, x + (bw - dw) / 2, y + (bh - dh) / 2, dw, dh);
    }

    // The icon fitted into a square of `size`: the same rectangle fit, with `size` for both sides.
    private static void Icon(IntPtr evas, int x, int y, int size, byte[] src, int w, int h)
    {
        Icon(evas, x, y, size, size, src, w, h);
    }

}
