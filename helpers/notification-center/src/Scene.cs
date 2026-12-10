// A declarative scene: what the helper draws. No layout and no subject is known here: the sender says where, how big, which colour and which text.
// This file has no TV library: it is the part that can be parsed, checked and simulated on a PC (--check, --sim). The same rules are in scene.js (the hub checks first).
// The job file (job.json, at most 16384 bytes) is written by the hub: {"cmd":"show"|"stop","seconds":10-10800,"lanes":{"bar"|"corner"|"panel": null | {"id":"n1","images":{"image":"/dir/a.png",..},"scene":{...}}}}
//   A lane that is missing or null shows nothing. Each lane is its own window; the process stays up for all of them.
// The scene (at most 4096 bytes, 40 elements, 3 images, strict: an unknown key refuses the whole scene) is described at the top of scene.js.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.Json;

internal static partial class NcOverlay
{
    internal const int MaxElements = 40, MaxAnimated = 12, MaxImages = 3, MaxScene = 4096, MaxText = 64, MaxMarqueeText = 300, MaxMarquee = 60, MaxJob = 16384, ScreenW = 1920, ScreenH = 1080;
    internal const int MinVideoW = 64, MaxVideoW = 640, MinVideoH = 36, MaxVideoH = 360, MaxVideoUrl = 200;

    // A live video address: rtsp://, http:// or https:// and only characters that mean nothing to a shell or a pipeline description (the same rule as scene.js).
    internal static bool VideoUrl(string u)
    {
        if (u == null || u.Length > MaxVideoUrl) return false;
        int i = u.StartsWith("rtsp://", StringComparison.Ordinal) ? 7 : u.StartsWith("http://", StringComparison.Ordinal) ? 7 : u.StartsWith("https://", StringComparison.Ordinal) ? 8 : -1;
        if (i < 0 || i >= u.Length) return false;
        int part = 0;   // 0 host, 1 port, 2 path, 3 query
        for (int k = i; k < u.Length; k++)
        {
            char c = u[k];
            bool word = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
            if (part == 0) { if (word || ((c == '.' || c == '-') && k > i)) continue; if (k == i) return false; if (c == ':') { part = 1; continue; } }
            else if (part == 1) { if (c >= '0' && c <= '9') continue; }
            if (part <= 1 && c == '/') { part = 2; continue; }
            if (part <= 2 && c == '?') { part = 3; continue; }
            if (part >= 2 && (word || c == '.' || c == '_' || c == '~' || c == '/' || c == '%' || c == '+' || c == ',' || c == '=' || c == '-' || (part == 3 && c == '&'))) continue;
            return false;
        }
        return true;
    }

    // The fixed pipeline (the sender gives only the address and the size): gst-launch-1.0 writes raw BGRA frames (w x h x 4 bytes each) to its stdout. Each item is one argument (no shell is involved).
    // rtsp: no clock slaving (buffer-mode=0, or rtspsrc takes a whole core) and the software decoder with keep-yuv-format (the default output is a format only the TV's own player reads). http(s): the generic decoder (not tried on a TV yet).
    internal static string[] GstArgs(string url, int w, int h)
    {
        string caps = "video/x-raw,format=BGRA,width=" + w + ",height=" + h;
        string head = url.StartsWith("rtsp://", StringComparison.Ordinal)
            ? "-q rtspsrc location=" + url + " latency=200 buffer-mode=0 ! application/x-rtp,media=video ! rtph264depay ! h264parse ! ffdec_h264 keep-yuv-format=true"
            : "-q souphttpsrc location=" + url + " ! decodebin";
        // location=<url> has no space (VideoUrl), so splitting on spaces keeps it whole
        return (head + " ! videoconvert ! videoscale ! " + caps + " ! fdsink fd=1 sync=false").Split(' ');
    }

    internal sealed class Elem
    {
        public int Kind, X, Y, W, H, Colour = 0xffffff, Size = 30, Align, Src, PulseColour = -1, R, C2 = -1, Edge = -1;
        public string Text = "", Url = "";
        public Cam Video;                   // kind 3 (video): the child process and its frames (Draw.cs)
        public double Until, PulsePeriod = 2, PulseFor = 8;
        // animation (anim): kind 0 none, 1 pop (scale), 2 slide (comes in from a side), 3 bounce (jumps); duration, repeats, start delay, amplitude (scale or pixels), side 0-3 = l r t b, distance
        public int AKind, ANum = 1, AFrom;
        public double AD = 0.6, AAt, AAmp, ADist = 120, ALift;
        public bool AOut;
        // marquee (AKind 4): speed in px/s, gap in px between the end of the text and its next start; TextW = width of the text (measured by the drawing code; 0 = not measured, then EstWidth)
        public double AV = 120, AGap = 80, TextW;
        public double StepV, StepAt, StepP;  // marquee on a screen: the speed that is a whole number of pixels a frame (0 = AV), the time of the last step and the frame period
        public int Frame = -1;              // marquee on a screen: how many frame steps the text has made
        public IntPtr Clip;                 // marquee: the rectangle (the strip, w x h) that cuts the text
        public IntPtr Obj;                  // drawing state (Marker.cs)
        public bool Shown, Pulsing, Baked;
        public int BX, BY, BW, BH;          // where the object was built
        public double LDx, LDy, LSc = 1;    // last offset and scale drawn
    }

    // How the Shard's own looks (glass, panel) move: set by the hub in the job, never by a sender's scene. Without it a scene fades in over 0.4 s and out over 0.8 s.
    // The whole scene comes in after Delay, over In seconds, sliding Slide pixels from the bottom (or the top) edge; it starts to leave at Leave (0 = at hold) over Out seconds.
    // Run: a light that runs along the bottom; Glow: the index of an element (a logo) that swells and fades slowly.
    internal sealed class Fx
    {
        public double Delay, In = 0.4, Out = 0.8, Leave, RunSpeed = 400, Tail = -1;
        public int Slide, Glow = -1, RunColour = -1, RunX, RunY, RunW = 160, RunH = 8, RunSpan = 1;
        public bool Top;
    }

    internal sealed class Scene
    {
        public Fx Fx;
        public int W, H, Margin = 60, Opacity = 55, Hold = 12, Left, Top;
        public bool HasVideo;
        public double FadeBias;             // seconds of fade-in already done (a scene that replaces a visible one does not fade in again)
        public string Anchor = "tl";
        public List<Elem> Els = new List<Elem>();
    }

    internal sealed class LaneJob
    {
        public string Id = "";
        public string[] Images = new string[3] { "", "", "" };
        public Scene Scene;
    }

    internal sealed class Job
    {
        public bool Stop;
        public int Seconds = 600;
        public Dictionary<string, LaneJob> Lanes = new Dictionary<string, LaneJob>();
    }

    private static bool Int(JsonElement e, int lo, int hi, out int v)
    {
        v = 0;
        return e.ValueKind == JsonValueKind.Number && e.TryGetInt32(out v) && v >= lo && v <= hi;
    }

    private static bool Num(JsonElement e, double lo, double hi, out double v)
    {
        v = 0;
        return e.ValueKind == JsonValueKind.Number && e.TryGetDouble(out v) && v >= lo && v <= hi;
    }

    private static bool Hex(JsonElement e, out int v)
    {
        v = 0;
        string s = e.ValueKind == JsonValueKind.String ? e.GetString() : null;
        return s != null && s.Length == 6 && int.TryParse(s, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out v);
    }

    // The scene, or null with the reason in err. Everything outside the limits is refused, never silently changed.
    internal static Scene ParseScene(JsonElement root, out string err)
    {
        err = null;
        if (root.ValueKind != JsonValueKind.Object) { err = "scene must be an object"; return null; }
        if (System.Text.Encoding.UTF8.GetByteCount(root.GetRawText()) > MaxScene) { err = "scene over " + MaxScene + " bytes"; return null; }
        Scene s = new Scene();
        bool area = false, els = false;
        HashSet<string> seen = new HashSet<string>();
        foreach (JsonProperty p in root.EnumerateObject())
        {
            if (!seen.Add(p.Name)) { err = "duplicate key " + p.Name; return null; }
            switch (p.Name)
            {
                case "area":
                    area = true;
                    if (p.Value.ValueKind != JsonValueKind.Object) { err = "area must be an object"; return null; }
                    bool w = false, h = false;
                    HashSet<string> own = new HashSet<string>();
                    foreach (JsonProperty a in p.Value.EnumerateObject())
                    {
                        if (!own.Add(a.Name)) { err = "duplicate key area." + a.Name; return null; }
                        if (a.Name == "w") { w = true; if (!Int(a.Value, 1, ScreenW, out s.W)) { err = "area.w"; return null; } }
                        else if (a.Name == "h") { h = true; if (!Int(a.Value, 1, ScreenH, out s.H)) { err = "area.h"; return null; } }
                        else if (a.Name == "margin") { if (!Int(a.Value, 0, 200, out s.Margin)) { err = "area.margin"; return null; } }
                        else if (a.Name == "anchor")
                        {
                            string an = a.Value.ValueKind == JsonValueKind.String ? a.Value.GetString() : "";
                            if (an != "tl" && an != "tr" && an != "bl" && an != "br" && an != "bc" && an != "tc" && an != "cc") { err = "area.anchor"; return null; }
                            s.Anchor = an;
                        }
                        else { err = "unknown key area." + a.Name; return null; }
                    }
                    if (!w || !h) { err = "area needs w and h"; return null; }
                    break;
                case "v": { int ver; if (!Int(p.Value, 1, 1, out ver)) { err = "v (format version) must be 1"; return null; } break; }
                case "opacity": if (!Int(p.Value, 20, 100, out s.Opacity)) { err = "opacity"; return null; } break;
                case "hold": if (!Int(p.Value, 0, 3600, out s.Hold)) { err = "hold"; return null; } break;
                case "els":
                    els = true;
                    if (p.Value.ValueKind != JsonValueKind.Array) { err = "els must be an array"; return null; }
                    break;
                default: err = "unknown key " + p.Name; return null;
            }
        }
        if (!area || !els) { err = "scene needs area and els"; return null; }
        // the area must be inside the screen
        bool mid = s.Anchor == "bc" || s.Anchor == "tc" || s.Anchor == "cc";
        if ((mid ? s.W : s.W + s.Margin) > ScreenW || s.H + (s.Anchor == "cc" ? 0 : s.Margin) > ScreenH) { err = "area outside the screen"; return null; }
        s.Left = mid ? (ScreenW - s.W) / 2 : s.Anchor.EndsWith("r") ? ScreenW - s.Margin - s.W : s.Margin;
        s.Top = s.Anchor == "cc" ? (ScreenH - s.H) / 2 : s.Anchor.StartsWith("b") ? ScreenH - s.Margin - s.H : s.Margin;
        int images = 0;
        foreach (JsonElement e in root.GetProperty("els").EnumerateArray())
        {
            if (s.Els.Count >= MaxElements) { err = "more than " + MaxElements + " elements"; return null; }
            Elem el = ParseElem(e, s, ref images, out err);
            if (el == null) { err = "els[" + s.Els.Count + "]: " + err; return null; }
            s.Els.Add(el);
        }
        if (s.Els.Count == 0) { err = "els is empty"; return null; }
        int animated = 0, videos = 0;
        foreach (Elem e in s.Els) { if (e.AKind != 0) animated++; if (e.Kind == 3) videos++; }
        if (videos > 1) { err = "more than 1 video"; return null; }
        s.HasVideo = videos == 1;
        if (animated > MaxAnimated) { err = "more than " + MaxAnimated + " animated elements"; return null; }
        int marquees = 0;
        foreach (Elem e in s.Els) if (e.AKind == 4) marquees++;
        if (marquees > 1) { err = "more than 1 marquee"; return null; }
        return s;
    }

    private static Elem ParseElem(JsonElement e, Scene s, ref int images, out string err)
    {
        err = null;
        if (e.ValueKind != JsonValueKind.Object) { err = "must be an object"; return null; }
        Elem el = new Elem();
        string t = null;
        bool hx = false, hy = false, hw = false, hh = false, hc = false, hv = false, hs = false;
        string rawSrc = "";
        HashSet<string> seen = new HashSet<string>();
        foreach (JsonProperty p in e.EnumerateObject())
        {
            if (!seen.Add(p.Name)) { err = "duplicate key " + p.Name; return null; }
            switch (p.Name)
            {
                case "t": t = p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() : ""; break;
                case "x": hx = true; if (!Int(p.Value, 0, ScreenW, out el.X)) { err = "x"; return null; } break;
                case "y": hy = true; if (!Int(p.Value, 0, ScreenH, out el.Y)) { err = "y"; return null; } break;
                case "w": hw = true; if (!Int(p.Value, 1, ScreenW, out el.W)) { err = "w"; return null; } break;
                case "h": hh = true; if (!Int(p.Value, 1, ScreenH, out el.H)) { err = "h"; return null; } break;
                case "c": hc = true; if (!Hex(p.Value, out el.Colour)) { err = "c must be 6 hex digits"; return null; } break;
                case "c2": if (!Hex(p.Value, out el.C2)) { err = "c2 must be 6 hex digits"; return null; } break;
                case "edge": if (!Hex(p.Value, out el.Edge)) { err = "edge must be 6 hex digits"; return null; } break;
                case "r": if (!Int(p.Value, 0, 60, out el.R)) { err = "r"; return null; } break;
                case "s": if (!Int(p.Value, 8, 120, out el.Size)) { err = "s"; return null; } break;
                case "v":
                    hv = true;
                    el.Text = p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() : null;
                    if (el.Text == null || el.Text.Length < 1 || el.Text.Length > MaxMarqueeText) { err = "v must be 1-" + MaxText + " characters"; return null; }
                    foreach (char ch in el.Text) if (ch < ' ' || ch == '\u007f') { err = "v has a control character"; return null; }
                    break;
                case "al":
                    string al = p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() : "";
                    if (al != "l" && al != "c" && al != "r") { err = "al"; return null; }
                    el.Align = al == "l" ? -1 : al == "r" ? 1 : 0; break;
                case "src":
                    hs = true;
                    rawSrc = p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() : "";   // an image name, or the address of a video: decided once the kind is known
                    break;
                case "until": if (!Num(p.Value, 0.5, 3600, out el.Until)) { err = "until"; return null; } break;
                case "anim":
                    if (!ParseAnim(p.Value, el, out err)) return null;
                    break;
                case "pulse":
                    if (p.Value.ValueKind != JsonValueKind.Object) { err = "pulse must be an object"; return null; }
                    HashSet<string> own = new HashSet<string>();
                    foreach (JsonProperty q in p.Value.EnumerateObject())
                    {
                        if (!own.Add(q.Name)) { err = "duplicate key pulse." + q.Name; return null; }
                        if (q.Name == "c") { if (!Hex(q.Value, out el.PulseColour)) { err = "pulse.c"; return null; } }
                        else if (q.Name == "p") { if (!Num(q.Value, 0.5, 10, out el.PulsePeriod)) { err = "pulse.p"; return null; } }
                        else if (q.Name == "n") { if (!Num(q.Value, 0.5, 3600, out el.PulseFor)) { err = "pulse.n"; return null; } }
                        else { err = "unknown key pulse." + q.Name; return null; }
                    }
                    if (el.PulseColour < 0) { err = "pulse needs c"; return null; }
                    break;
                default: err = "unknown key " + p.Name; return null;
            }
        }
        el.Kind = t == "box" ? 0 : t == "text" ? 1 : t == "img" ? 2 : t == "video" ? 3 : -1;
        if (el.Kind < 0) { err = "t must be box, text, img or video"; return null; }
        if (el.Kind == 3)
        {
            foreach (string k in seen) if (k != "t" && k != "x" && k != "y" && k != "w" && k != "h" && k != "src") { err = "unknown key " + k; return null; }
        }
        else if (hs && el.Kind == 2)
        {
            el.Src = rawSrc == "image" ? 1 : rawSrc == "image2" ? 2 : rawSrc == "image3" ? 3 : 0;
            if (el.Src == 0) { err = "src must be image, image2 or image3"; return null; }
        }
        if (el.AKind == 1 && el.Kind == 1) { err = "pop is not for text"; return null; }
        if (el.AKind == 4 && el.Kind != 1) { err = "marquee is for text only"; return null; }
        if (el.Kind == 1 && el.AKind != 4 && el.Text != null && el.Text.Length > MaxText) { err = "v must be 1-" + MaxText + " characters"; return null; }
        if (el.AKind == 4 && seen.Contains("al") && el.Align != -1) { err = "al of a marquee must be l"; return null; }
        if (el.AKind == 4 && MarqueeRaw(el) > MaxMarquee) { err = "marquee longer than " + MaxMarquee + " s (estimated from the text length)"; return null; }
        if (el.AOut && el.Until < el.AAt + 2 * el.AD) { err = "anim.out needs until after the slide in"; return null; }
        if (!hx || !hy || !hw || !hh) { err = "needs x, y, w and h"; return null; }
        if (el.X + el.W > s.W || el.Y + el.H > s.H) { err = "outside the area"; return null; }
        if ((el.Kind == 0 || el.Kind == 1) && !hc) { err = "needs c"; return null; }
        if (el.Kind == 1 && !hv) { err = "text needs v"; return null; }
        if (el.Kind != 0 && (el.C2 >= 0 || el.Edge >= 0 || seen.Contains("r"))) { err = "c2, r and edge are for box only"; return null; }
        if (el.PulseColour >= 0 && (el.C2 >= 0 || el.Edge >= 0 || el.R > 0)) { err = "pulse is for plain boxes (no c2, r or edge)"; return null; }
        if (el.Kind != 1 && (hv || seen.Contains("s") || seen.Contains("al"))) { err = "v, s and al are for text only"; return null; }
        if (el.Kind == 2) { if (!hs) { err = "img needs src"; return null; } if (hc || el.PulseColour >= 0) { err = "img has no colour or pulse"; return null; } if (++images > MaxImages) { err = "more than " + MaxImages + " images"; return null; } }
        else if (el.Kind == 3)
        {
            if (!hs) { err = "video needs src"; return null; }
            if (el.W < MinVideoW || el.W > MaxVideoW || el.H < MinVideoH || el.H > MaxVideoH) { err = "size of a video must be " + MinVideoW + "-" + MaxVideoW + " x " + MinVideoH + "-" + MaxVideoH; return null; }
            if (!VideoUrl(rawSrc)) { err = "src of a video must be an rtsp, http or https address of at most " + MaxVideoUrl + " safe characters"; return null; }
            el.Url = rawSrc;
        }
        else if (hs) { err = "src is for img and video only"; return null; }
        return el;
    }

    // marquee: {"t":"marquee","v":40-400 px/s (120),"gap":0-400 px (80),"n":1-5 laps (1),"at":0-60 s (0)}: only for a text with a width w (the strip). The text comes in at the right edge of the strip and runs
    // to the left until it has left (width of the text + w px), then waits gap px and starts again; n laps, at most MaxMarquee seconds in all. The strip cuts the text (Draw.cs). Text up to 300 characters, left to right only.
    // anim: {"t":"pop|slide|bounce","d":0.2-3 (0.6),"at":0-60 (0)} plus, for pop and bounce, "n":1-5 (1) and "amp" (pop 1.05-2 = 1.4; bounce 4-100 px = 20),
    // for slide "from":"l|r|t|b" (l) and "dist":10-400 px (120). Pop is not for text (it cannot be scaled). d x n at most 10 s.
    private static bool ParseAnim(JsonElement a, Elem el, out string err)
    {
        err = null;
        if (a.ValueKind != JsonValueKind.Object) { err = "anim must be an object"; return false; }
        HashSet<string> seen = new HashSet<string>();
        string kind = null, from = "l";
        foreach (JsonProperty q in a.EnumerateObject())
        {
            if (!seen.Add(q.Name)) { err = "duplicate key anim." + q.Name; return false; }
            if (q.Name == "t") kind = q.Value.ValueKind == JsonValueKind.String ? q.Value.GetString() : null;
        }
        el.AKind = kind == "pop" ? 1 : kind == "slide" ? 2 : kind == "bounce" ? 3 : kind == "marquee" ? 4 : 0;
        if (el.AKind == 0) { err = "anim.t must be pop, slide, bounce or marquee"; return false; }
        if (el.AKind == 1 && el.Kind == 1) { err = "pop is not for text"; return false; }
        el.AAmp = el.AKind == 1 ? 1.4 : 20;
        foreach (JsonProperty q in a.EnumerateObject())
        {
            bool ok = true;
            switch (q.Name)
            {
                case "t": break;
                case "d": ok = el.AKind != 4 && Num(q.Value, 0.2, 3, out el.AD); break;
                case "v": ok = el.AKind == 4 && Num(q.Value, 40, 400, out el.AV); break;
                case "gap": ok = el.AKind == 4 && Num(q.Value, 0, 400, out el.AGap); break;
                case "at": ok = Num(q.Value, 0, 60, out el.AAt); break;
                case "n": ok = el.AKind != 2 && Int(q.Value, 1, 5, out el.ANum); break;
                case "amp": ok = el.AKind == 1 ? Num(q.Value, 1.05, 2, out el.AAmp) : el.AKind == 3 && Num(q.Value, 4, 100, out el.AAmp); break;
                case "from": from = q.Value.ValueKind == JsonValueKind.String ? q.Value.GetString() : ""; ok = el.AKind == 2 && (from == "l" || from == "r" || from == "t" || from == "b"); break;
                case "dist": ok = el.AKind == 2 && Num(q.Value, 10, 400, out el.ADist); break;
                case "lift": ok = el.AKind == 1 && Num(q.Value, 0, 60, out el.ALift); break;
                case "out": ok = el.AKind == 2 && (q.Value.ValueKind == JsonValueKind.True || q.Value.ValueKind == JsonValueKind.False); if (ok) el.AOut = q.Value.ValueKind == JsonValueKind.True; break;
                default: ok = false; break;
            }
            if (!ok) { err = "anim." + q.Name; return false; }
        }
        el.AFrom = from == "r" ? 1 : from == "t" ? 2 : from == "b" ? 3 : 0;
        if (el.AKind != 4 && el.AD * el.ANum > 10) { err = "anim longer than 10 s"; return false; }
        return true;
    }

    // The job file. Returns null with err when it is not valid; a "stop" job needs no lanes.
    internal static Job ParseJob(string text, string dir, out string err)
    {
        err = null;
        if (System.Text.Encoding.UTF8.GetByteCount(text) > MaxJob) { err = "job over " + MaxJob + " bytes"; return null; }
        try
        {
            using (JsonDocument d = JsonDocument.Parse(text, new JsonDocumentOptions { MaxDepth = 10 }))
            {
                JsonElement r = d.RootElement;
                if (r.ValueKind != JsonValueKind.Object) { err = "job must be an object"; return null; }
                Job j = new Job();
                string cmd = null;
                foreach (JsonProperty p in r.EnumerateObject())
                {
                    switch (p.Name)
                    {
                        case "cmd": cmd = p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() : null; break;
                        case "seconds": if (!Int(p.Value, 10, 10800, out j.Seconds)) { err = "seconds"; return null; } break;
                        case "lanes":
                            if (p.Value.ValueKind != JsonValueKind.Object) { err = "lanes"; return null; }
                            foreach (JsonProperty q in p.Value.EnumerateObject())
                            {
                                if (q.Name != "bar" && q.Name != "corner" && q.Name != "panel") { err = "unknown lane " + q.Name; return null; }
                                if (q.Value.ValueKind == JsonValueKind.Null) continue;
                                LaneJob lj = ParseLane(q.Value, dir, out err);
                                if (lj == null) { err = q.Name + ": " + err; return null; }
                                if (lj.Scene.HasVideo && q.Name != "corner") { err = q.Name + ": a video is only for the corner lane"; return null; }
                                j.Lanes[q.Name] = lj;
                            }
                            break;
                        default: err = "unknown key " + p.Name; return null;
                    }
                }
                if (cmd != "show" && cmd != "stop") { err = "cmd must be show or stop"; return null; }
                j.Stop = cmd == "stop";
                return j;
            }
        }
        catch (JsonException ex) { err = "invalid JSON: " + ex.Message; return null; }
    }

    private static Fx ParseFx(JsonElement e, out string err)
    {
        err = null;
        if (e.ValueKind != JsonValueKind.Object) { err = "fx must be an object"; return null; }
        Fx x = new Fx();
        foreach (JsonProperty p in e.EnumerateObject())
        {
            switch (p.Name)
            {
                case "delay": if (!Num(p.Value, 0, 5, out x.Delay)) { err = "fx.delay"; return null; } break;
                case "in": if (!Num(p.Value, 0, 5, out x.In)) { err = "fx.in"; return null; } break;
                case "out": if (!Num(p.Value, 0, 5, out x.Out)) { err = "fx.out"; return null; } break;
                case "leave": if (!Num(p.Value, 0, 3600, out x.Leave)) { err = "fx.leave"; return null; } break;
                case "tail": if (!Num(p.Value, 0, 10, out x.Tail)) { err = "fx.tail"; return null; } break;
                case "slide": if (!Int(p.Value, 0, 200, out x.Slide)) { err = "fx.slide"; return null; } break;
                case "from": { string f = p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() : ""; if (f != "b" && f != "t") { err = "fx.from"; return null; } x.Top = f == "t"; break; }
                case "glow": if (!Int(p.Value, 0, MaxElements - 1, out x.Glow)) { err = "fx.glow"; return null; } break;
                case "run":
                    if (p.Value.ValueKind != JsonValueKind.Object) { err = "fx.run"; return null; }
                    foreach (JsonProperty r in p.Value.EnumerateObject())
                    {
                        bool ok = r.Name == "c" ? Hex(r.Value, out x.RunColour) : r.Name == "x" ? Int(r.Value, 0, ScreenW, out x.RunX) : r.Name == "y" ? Int(r.Value, 0, ScreenH, out x.RunY) :
                            r.Name == "w" ? Int(r.Value, 1, 400, out x.RunW) : r.Name == "h" ? Int(r.Value, 1, 40, out x.RunH) : r.Name == "span" ? Int(r.Value, 1, ScreenW, out x.RunSpan) : r.Name == "speed" ? Num(r.Value, 1, 2000, out x.RunSpeed) : false;
                        if (!ok) { err = "fx.run." + r.Name; return null; }
                    }
                    if (x.RunColour < 0) { err = "fx.run needs c"; return null; }
                    break;
                default: err = "unknown key fx." + p.Name; return null;
            }
        }
        return x;
    }

    // The window gets room to slide through (as the old bar had): below the scene, or above it, and the elements keep their place on screen.
    private static void AttachFx(Scene s, Fx x)
    {
        s.Fx = x;
        if (x.Slide <= 0) return;
        s.H += x.Slide;
        if (x.Top) { s.Top -= x.Slide; foreach (Elem e in s.Els) e.Y += x.Slide; x.RunY += x.Slide; }
    }

    private static LaneJob ParseLane(JsonElement e, string dir, out string err)
    {
        err = null;
        if (e.ValueKind != JsonValueKind.Object) { err = "must be an object"; return null; }
        LaneJob l = new LaneJob();
        Fx fx = null;
        bool scene = false;
        foreach (JsonProperty p in e.EnumerateObject())
        {
            switch (p.Name)
            {
                case "id": l.Id = p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() : ""; if (l.Id.Length > 24) { err = "id"; return null; } break;
                case "images":
                    if (p.Value.ValueKind != JsonValueKind.Object) { err = "images"; return null; }
                    foreach (JsonProperty q in p.Value.EnumerateObject())
                    {
                        int n = q.Name == "image" ? 0 : q.Name == "image2" ? 1 : q.Name == "image3" ? 2 : -1;
                        string path = q.Value.ValueKind == JsonValueKind.String ? q.Value.GetString() : null;
                        if (n < 0 || path == null) { err = "images." + q.Name; return null; }
                        // only files the hub itself saved next to the job: the sender never names a path
                        if (path.Length > 0 && !(path.Replace('\\', '/').StartsWith(dir.Replace('\\', '/') + "/") && path.IndexOf("..") < 0)) { err = "image path outside the job folder"; return null; }
                        l.Images[n] = path;
                    }
                    break;
                case "scene": scene = true; l.Scene = ParseScene(p.Value, out err); if (l.Scene == null) return null; break;
                case "fx": fx = ParseFx(p.Value, out err); if (fx == null) return null; break;
                default: err = "unknown key " + p.Name; return null;
            }
        }
        if (!scene) { err = "needs a scene"; return null; }
        if (fx != null) AttachFx(l.Scene, fx);
        return l;
    }

    // ---- time: pure functions (the same on the TV and in --sim) ----

    // Opacity of the whole scene t seconds after it started: in over 0.4 s, and out over 0.8 s after `hold` (0 = it stays).
    internal static double Fade(Scene s, double t)
    {
        Fx x = s.Fx;
        double inS = x != null ? x.In : 0.4, outS = x != null ? x.Out : 0.8, delay = x != null ? x.Delay : 0, leave = LeaveAt(s);
        double a = inS <= 0 ? (t + s.FadeBias >= delay ? 1 : 0) : Math.Min(1, (t + s.FadeBias - delay) / inS);
        if (leave > 0 && t > leave) a = Math.Min(a, outS <= 0 ? 0 : 1 - (t - leave) / outS);
        return Math.Max(0, a);
    }

    // When the scene starts to leave: the hub's Leave, or the hold.
    internal static double LeaveAt(Scene s)
    {
        double at = s.Fx != null && s.Fx.Leave > 0 ? s.Fx.Leave : s.Hold;
        // fx.tail: the scene leaves that long after the text of its marquee has gone (the real, measured width), if that is before the hold
        if (at > 0 && s.Fx != null && s.Fx.Tail >= 0)
            foreach (Elem e in s.Els) if (e.AKind == 4) at = Math.Min(at, e.AAt + MarqueeLap(e) * (e.ANum - 1) + (MarqueeWidth(e) + e.W) / MarqueeSpeed(e) + s.Fx.Tail);
        return at;
    }
    internal static double OutSeconds(Scene s) { return s.Fx != null ? s.Fx.Out : 0.8; }

    // How far (pixels) the whole scene is shifted towards its edge now: the whole way while invisible, none when in place.
    internal static double SlideNow(Scene s, double t) { return s.Fx == null || s.Fx.Slide <= 0 ? 0 : (1 - Fade(s, t)) * s.Fx.Slide * (s.Fx.Top ? -1 : 1); }

    // 30 times a second while something moves smoothly, else 10.
    // Element animations (slide, pop, bounce) and the fade of the window also need a frame per refresh, not 10 a second.
    internal static bool MovingNow(Scene s, double t)
    {
        double f = Fade(s, t);
        if (f > 0 && f < 1) return true;
        foreach (Elem e in s.Els) if (Moving(e, t)) return true;
        return false;
    }
    internal static bool Smooth(Scene s) { return s.Fx != null && (s.Fx.In > 0 || s.Fx.RunColour >= 0 || s.Fx.Glow >= 0); }

    // A scene with a video wants a look every 0.05 s (the frames come at about 10 a second) for as long as it is on screen.
    internal const double VideoRate = 0.05;

    // The slow swell of the highlighted logo: every 2.5 s, between 10 and 100 %.
    internal static double GlowNow(double t) { return 0.55 + 0.45 * Math.Cos(t * 2 * Math.PI / 2.5); }

    internal static bool Visible(Elem e, double t) { return e.Until <= 0 || t < e.Until; }

    // The colour a part of the way from a to b.
    private static int Mix(int a, int b, double f)
    {
        int r = (int)(((a >> 16) & 255) * (1 - f) + ((b >> 16) & 255) * f), g = (int)(((a >> 8) & 255) * (1 - f) + ((b >> 8) & 255) * f), bl = (int)((a & 255) * (1 - f) + (b & 255) * f);
        return (r << 16) | (g << 8) | bl;
    }

    internal static bool IsPulsing(Elem e, double t) { return e.PulseColour >= 0 && t < e.PulseFor && Visible(e, t); }

    // Offset (pixels), scale and "not there yet" of an element t seconds after the scene started. pop: grows to amp and back; bounce: jumps up and down;
    // slide: waits hidden until `at`, then comes in from a side and slows down (the window cuts what is outside the area).
    internal static void Motion(Elem e, double t, out double dx, out double dy, out double sc, out bool hide)
    {
        dx = 0; dy = 0; sc = 1; hide = false;
        if (e.AKind == 0) return;
        double el = t - e.AAt;
        if (e.AKind == 4)
        {
            // from the right edge of the strip (dx = w) to the left; each lap lasts (text + w + gap) / v, hidden before `at` and after the end
            if (el < 0 || el >= MarqueeTotal(e)) { hide = true; return; }
            dx = e.W - MarqueeSpeed(e) * (el % MarqueeLap(e));
            return;
        }
        if (e.AKind == 2)
        {
            if (el < 0) { hide = true; return; }
            double p = Math.Min(1, el / e.AD), rem = (1 - p) * (1 - p) * e.ADist;
            if (e.AOut && t > e.Until - e.AD) { double q = Math.Min(1, (t - (e.Until - e.AD)) / e.AD); rem = -q * q * e.ADist; }
            if (e.AFrom == 0) dx = -rem; else if (e.AFrom == 1) dx = rem; else if (e.AFrom == 2) dy = -rem; else dy = rem;
            return;
        }
        if (el < 0 || el >= e.AD * e.ANum) return;
        double u = (el / e.AD) % 1.0;
        if (e.AKind == 1) { sc = 1 + (e.AAmp - 1) * Math.Sin(Math.PI * u); dy = -e.ALift * Math.Sin(Math.PI * u); } else dy = -e.AAmp * Math.Abs(Math.Sin(Math.PI * u));
    }

    // The width of a text before it is measured: 0.55 em a character (scene.js uses the same rule to refuse a marquee that would last more than MaxMarquee seconds).
    internal static double EstWidth(Elem e) { return e.Text.Length * e.Size * 0.55; }
    internal static double MarqueeSpeed(Elem e) { return e.StepV > 0 ? e.StepV : e.AV; }
    internal static double MarqueeWidth(Elem e) { return e.TextW > 0 ? e.TextW : EstWidth(e); }
    internal static double MarqueeLap(Elem e) { return (MarqueeWidth(e) + e.W + e.AGap) / MarqueeSpeed(e); }
    internal static double MarqueeRaw(Elem e) { return MarqueeLap(e) * e.ANum; }
    internal static double MarqueeTotal(Elem e) { return Math.Min(MaxMarquee, MarqueeRaw(e)); }

    internal static double AnimEnd(Elem e) { return e.AKind == 0 ? 0 : e.AAt + (e.AKind == 2 ? e.AD : e.AKind == 4 ? MarqueeTotal(e) : e.AD * e.ANum); }
    internal static bool Moving(Elem e, double t) { return e.AKind != 0 && Visible(e, t) && (t < AnimEnd(e) || (e.AOut && t > e.Until - e.AD)); }

    // A slow swell (a cosine: 0 at the start, up to the pulse colour, and back), only while it pulses.
    internal static int ColourAt(Elem e, double t)
    {
        return IsPulsing(e, t) ? Mix(e.Colour, e.PulseColour, 0.5 - 0.5 * Math.Cos(t * 2 * Math.PI / e.PulsePeriod)) : e.Colour;
    }

    // True while something moves (fading, or a pulse): the caller then wakes up 10 times a second.
    internal static bool Animating(Scene s, double t)
    {
        double f = Fade(s, t);
        if (f > 0 && f < 1) return true;
        if (f > 0 && s.HasVideo) return true;
        if (f > 0 && s.Fx != null && (s.Fx.RunColour >= 0 || s.Fx.Glow >= 0)) return true;
        foreach (Elem e in s.Els) if (IsPulsing(e, t) || Moving(e, t)) return true;
        return false;
    }

    // Seconds until the next thing happens (an element goes, a pulse ends, the fade out starts, the scene ends); 0 = nothing more.
    internal static double NextChange(Scene s, double t)
    {
        double next = 0;
        Action<double> use = delegate (double at) { if (at > t && (next == 0 || at < next)) next = at; };
        if (LeaveAt(s) > 0) { use(LeaveAt(s)); use(LeaveAt(s) + OutSeconds(s)); }
        if (s.Fx != null) { use(s.Fx.Delay); use(s.Fx.Delay + s.Fx.In); }
        foreach (Elem e in s.Els) { use(e.Until); if (e.PulseColour >= 0 && (e.Until <= 0 || e.PulseFor < e.Until)) use(e.PulseFor); if (e.AKind != 0) { use(e.AAt); if (e.Until <= 0 || AnimEnd(e) < e.Until) use(AnimEnd(e)); if (e.AOut) use(e.Until - e.AD); } }
        return next == 0 ? 0 : next - t;
    }

    // --sim: for each time, the fade and each element ("-" when hidden, else the colour or "img").
    internal static string Sim(Scene sc, double[] times)
    {
        System.Text.StringBuilder sb = new System.Text.StringBuilder();
        foreach (double t in times)
        {
            sb.Append(t.ToString("0.0", CultureInfo.InvariantCulture)).Append(" f=").Append(Fade(sc, t).ToString("0.00", CultureInfo.InvariantCulture));
            if (sc.Fx != null) sb.Append(" s=").Append(SlideNow(sc, t).ToString("0", CultureInfo.InvariantCulture)).Append(sc.Fx.Glow >= 0 ? " g=" + GlowNow(t).ToString("0.00", CultureInfo.InvariantCulture) : "");
            foreach (Elem e in sc.Els)
            {
                double dx, dy, k; bool hide;
                Motion(e, t, out dx, out dy, out k, out hide);
                sb.Append(' ').Append(!Visible(e, t) || hide ? "-" : e.Kind == 2 ? "img" : e.Kind == 3 ? "video" : ColourAt(e, t).ToString("x6"));
                if (e.AKind != 0 && !hide && Visible(e, t)) sb.Append('@').Append((Math.Abs(dx) < 1e-9 ? 0 : dx).ToString("0.0", CultureInfo.InvariantCulture)).Append(',').Append((Math.Abs(dy) < 1e-9 ? 0 : dy).ToString("0.0", CultureInfo.InvariantCulture)).Append(',').Append(k.ToString("0.00", CultureInfo.InvariantCulture));
            }
            sb.Append(" a=").Append(Animating(sc, t) ? 1 : 0).Append(" n=").Append(NextChange(sc, t).ToString("0.0", CultureInfo.InvariantCulture)).Append('\n');
        }
        return sb.ToString();
    }
}
