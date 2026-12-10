// Notification Center screen helper (netcoreapp3.1, run by the TV's own dotnet): draws declarative scenes (see Scene.cs and scene.js) in small windows, one per lane.
//   dotnet ncoverlay.dll --scenes <job.json>            one process for the three lanes (bar, corner, panel); stays up to "seconds" or until a "stop" job
//   dotnet ncoverlay.dll --check <job.json>             only reads and validates the job and prints a summary (no TV libraries are touched)
//   dotnet ncoverlay.dll --sim <job.json> <lane> t1 ... prints the fade and the colour of each element of that lane at those seconds (also without TV libraries)
// The windows are like the Vetro launcher's: notification level, transparent, no focus, no input. A changed job file replaces the scene of a lane in place (no new process);
// a lane that is visible does not fade in again. state.txt (next to the job) says: pid, redraws, seconds up. The job is looked at 10 times a second while something moves, else every 0.5 s.
// This helper knows no layout and no subject: boxes (also rounded, with a gradient and a rim), text and up to three pictures per lane, as the hub sends them.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;

internal static partial class NcOverlay
{
    private const int ElmWinNotification = 12, NotificationLevelTop = 40;
    private const string Elm = "libelementary.so.1", Evas = "libevas.so.1", Ecore = "libecore.so.1", Util = "libcapi-ui-efl-util.so.0";

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int TaskCb(IntPtr data);

    [DllImport(Elm)] private static extern int elm_init(int argc, IntPtr argv);
    [DllImport(Elm)] private static extern IntPtr elm_win_add(IntPtr parent, string name, int type);
    [DllImport(Elm)] private static extern void elm_win_alpha_set(IntPtr win, int alpha);
    [DllImport(Elm)] private static extern void elm_win_borderless_set(IntPtr win, int borderless);
    [DllImport(Elm)] private static extern int elm_win_aux_hint_add(IntPtr win, string hint, string value);
    [DllImport(Elm)] private static extern void elm_win_layer_set(IntPtr win, int layer);
    [DllImport(Elm)] private static extern void elm_win_input_rect_set(IntPtr win, int x, int y, int w, int h);
    [DllImport(Elm)] private static extern void elm_win_prop_focus_skip_set(IntPtr win, int skip);
    [DllImport(Util)] private static extern int efl_util_set_notification_window_level(IntPtr win, int level);
    [DllImport(Evas)] private static extern IntPtr evas_object_evas_get(IntPtr obj);
    [DllImport(Evas)] private static extern IntPtr evas_object_image_add(IntPtr evas);
    [DllImport(Evas)] private static extern void evas_object_image_alpha_set(IntPtr obj, int alpha);
    [DllImport(Evas)] private static extern void evas_object_image_size_set(IntPtr obj, int w, int h);
    [DllImport(Evas)] private static extern void evas_object_image_data_set(IntPtr obj, IntPtr data);
    [DllImport(Evas)] private static extern void evas_object_image_data_update_add(IntPtr obj, int x, int y, int w, int h);
    [DllImport(Evas)] private static extern void evas_object_image_fill_set(IntPtr obj, int x, int y, int w, int h);
    [DllImport(Evas)] private static extern IntPtr evas_object_text_add(IntPtr evas);
    [DllImport(Evas)] private static extern void evas_object_text_font_set(IntPtr obj, string font, int size);
    [DllImport(Evas)] private static extern void evas_object_text_text_set(IntPtr obj, string text);
    [DllImport(Evas)] private static extern int evas_object_text_horiz_advance_get(IntPtr obj);
    [DllImport(Evas)] private static extern void evas_object_color_set(IntPtr obj, int r, int g, int b, int a);
    [DllImport(Evas)] private static extern void evas_object_pass_events_set(IntPtr obj, int pass);
    [DllImport(Evas)] private static extern void evas_object_move(IntPtr obj, int x, int y);
    [DllImport(Evas)] private static extern void evas_object_resize(IntPtr obj, int w, int h);
    [DllImport(Evas)] private static extern void evas_object_show(IntPtr obj);
    [DllImport(Evas)] private static extern void evas_object_hide(IntPtr obj);
    [DllImport(Evas)] private static extern IntPtr evas_object_rectangle_add(IntPtr evas);
    [DllImport(Evas)] private static extern void evas_object_clip_set(IntPtr obj, IntPtr clip);
    [DllImport(Evas)] private static extern void evas_object_del(IntPtr obj);
    [DllImport(Ecore)] private static extern IntPtr ecore_timer_add(double seconds, TaskCb cb, IntPtr data);
    [DllImport(Ecore)] private static extern void ecore_timer_interval_set(IntPtr timer, double seconds);
    [DllImport(Ecore)] private static extern IntPtr ecore_animator_add(TaskCb cb, IntPtr data);   // runs once per frame of the display, only while it exists
    [DllImport(Ecore)] private static extern IntPtr ecore_animator_del(IntPtr animator);
    [DllImport(Ecore)] private static extern void ecore_main_loop_begin();
    [DllImport(Ecore)] private static extern void ecore_main_loop_quit();
    [DllImport(Ecore)] private static extern double ecore_time_get();
    [DllImport("libc.so.6")] private static extern int setenv(string name, string value, int overwrite);
    [DllImport("libc.so.6")] private static extern uint getuid();

    // A live video: the TV's gst-launch-1.0 (a child process) receives and decodes the stream and writes raw BGRA frames to its stdout; a thread reads whole frames into a native
    // buffer that an Evas image shows (the picture is only marked as changed when a new frame is there). The child is killed when the scene goes (Halt), and when this process exits.
    internal sealed class Cam
    {
        public IntPtr Mem;
        public volatile int Frames;
        public volatile bool Fresh, Dead, Halted;
        public int Seen; public double SeenAt;          // main thread only: frames counted at the last look, and when they last grew
        public string Why = "";
        public static readonly object FrameLock = new object();
        private System.Diagnostics.Process _p;
        private System.Threading.Thread _reader, _err;

        public void Start(string url, int w, int h, double now)
        {
            SeenAt = now;
            Mem = Marshal.AllocHGlobal(w * h * 4);
            for (int i = 0; i < w * h; i++) Marshal.WriteInt32(Mem, i * 4, unchecked((int)0xff000000));   // opaque black until the first frame
            try
            {
                System.Diagnostics.ProcessStartInfo psi = new System.Diagnostics.ProcessStartInfo("/usr/bin/gst-launch-1.0") { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true };
                foreach (string a in GstArgs(url, w, h)) psi.ArgumentList.Add(a);
                _p = System.Diagnostics.Process.Start(psi);
            }
            catch (Exception ex) { Dead = true; Why = ex.GetType().Name; return; }
            System.Diagnostics.Process p = _p;
            _reader = new System.Threading.Thread(delegate ()
            {
                try
                {
                    Stream s = p.StandardOutput.BaseStream;
                    byte[] buf = new byte[w * h * 4];
                    while (!Halted)
                    {
                        int got = 0;
                        while (got < buf.Length) { int n = s.Read(buf, got, buf.Length - got); if (n <= 0) { Dead = true; return; } got += n; }
                        lock (FrameLock) { if (Halted) return; Marshal.Copy(buf, 0, Mem, buf.Length); }
                        Frames++; Fresh = true;
                    }
                }
                catch (Exception) { Dead = true; }
            });
            _reader.IsBackground = true; _reader.Start();
            _err = new System.Threading.Thread(delegate ()
            {
                try { string l; while ((l = p.StandardError.ReadLine()) != null) if (l.Length > 0 && !l.Contains("GLib") && !l.Contains("Sticky event")) Why = l.Substring(0, Math.Min(l.Length, 80)).Replace(' ', '_'); }
                catch (Exception) { }
            });
            _err.IsBackground = true; _err.Start();
        }

        // Stops the child at once (the memory stays until Free, because the picture may still point at it).
        public void Halt()
        {
            Halted = true;
            try { if (_p != null && !_p.HasExited) _p.Kill(); } catch (Exception) { }
        }

        // After the picture is deleted: waits for the threads, then gives the memory back (not given back if a thread did not end: a leak is better than a crash).
        public void Free()
        {
            Halt();
            bool ended = (_reader == null || _reader.Join(1500)) && (_err == null || _err.Join(500));
            if (ended && Mem != IntPtr.Zero) { Marshal.FreeHGlobal(Mem); Mem = IntPtr.Zero; }
        }
    }

    // One lane: its window, the scene on it and the clock of that scene.
    private sealed class Lane
    {
        public string Name, Id = "", VideoState = "";
        public IntPtr Win, EvasCanvas, Runner;
        public Scene Scene;
        public string[] Images;
        public double Start, Fade;
        public bool Shown;
        public readonly List<IntPtr> Mems = new List<IntPtr>();
    }

    private static readonly TaskCb TickCb = Tick, WatchCb = Watch, AnimCb = AnimTick;
    private static readonly string[] LaneNames = { "bar", "corner", "panel" };
    private static readonly Dictionary<string, Lane> Lanes = new Dictionary<string, Lane>();
    private static string _file, _dir, _stateFile, _last;
    private static double _start, _lastState, _rate = 0.1;
    private static int _seconds, _redraws;
    private static IntPtr _white, _timer, _cur, _watch, _anim;
    private static bool _noAnimator;   // NCO_TIMER=1: the old 33 ms timer instead of the animator (to compare the two)
    // Measurements (written to state.txt line 2 and to perf.log): job file written -> job seen -> first callback after the first draw; frames of each smooth animation.
    private static DateTime _jobSeen;
    private static bool _firstPending;
    private static int _jobs, _anims, _animFrames, _frames, _late, _veryLate, _step;
    private static double _period = 0.02;
    private static double _detectMs = -1, _firstMs = -1, _fps = -1, _animMs = -1, _worstMs = -1, _lastFrame, _animStart, _worst;
    private static int _gx, _gy, _gw, _gh;   // geometry of the last picture built
    private static DateTime _mtime;
    private static long _length = -1;
    private static List<IntPtr> _mems;       // where Picture keeps the buffers of the lane being built
    private sealed class Pix { public string Stamp; public byte[] Data; public int W, H; }
    private static readonly Dictionary<string, Pix> Cache = new Dictionary<string, Pix>();   // decoded pictures (at most 9: 3 per lane), by path

    private static string Read(string path)
    {
        try
        {
            FileInfo fi = new FileInfo(path);
            return fi.Exists && fi.Length <= MaxJob ? File.ReadAllText(path, System.Text.Encoding.UTF8) : null;
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    // The picture of a file, decoded once while the file does not change.
    private static Pix Decoded(string path)
    {
        if (path.Length == 0) return null;
        try
        {
            FileInfo fi = new FileInfo(path);
            if (!fi.Exists) return null;
            string stamp = fi.Length + "/" + fi.LastWriteTimeUtc.Ticks;
            Pix p;
            if (Cache.TryGetValue(path, out p) && p.Stamp == stamp) return p;
            Cache.Remove(path);
            if (Cache.Count >= 9) Cache.Clear();
            int w, h;
            byte[] data = LoadIcon(path, out w, out h);
            if (data == null) return null;
            p = new Pix { Stamp = stamp, Data = data, W = w, H = h };
            Cache[path] = p;
            return p;
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    // A plain coloured rectangle: one white pixel stretched and tinted, so a new colour needs no new buffer.
    private static IntPtr Box(IntPtr evas, int x, int y, int w, int h)
    {
        if (_white == IntPtr.Zero) { _white = Marshal.AllocHGlobal(4); Marshal.WriteInt32(_white, -1); }
        IntPtr o = evas_object_image_add(evas);
        evas_object_image_alpha_set(o, 1);
        evas_object_image_size_set(o, 1, 1);
        evas_object_image_data_set(o, _white);
        evas_object_image_data_update_add(o, 0, 0, 1, 1);
        evas_object_image_fill_set(o, 0, 0, w, h);
        evas_object_move(o, x, y);
        evas_object_resize(o, w, h);
        return o;
    }

    // A picture from a pixel buffer (premultiplied ARGB). The buffer is freed with the scene.
    private static void Picture(IntPtr evas, int[] px, int x, int y, int w, int h)
    {
        IntPtr mem = Marshal.AllocHGlobal(px.Length * 4);
        Marshal.Copy(px, 0, mem, px.Length);
        _mems.Add(mem);
        IntPtr img = evas_object_image_add(evas);
        evas_object_image_alpha_set(img, 1);
        evas_object_image_size_set(img, w, h);
        evas_object_image_data_set(img, mem);
        evas_object_image_data_update_add(img, 0, 0, w, h);
        evas_object_image_fill_set(img, 0, 0, w, h);
        evas_object_move(img, x, y);
        evas_object_resize(img, w, h);
        _cur = img; _gx = x; _gy = y; _gw = w; _gh = h;
    }

    private static int Pixel(double r, double g, double b, double a)
    {
        int al = (int)Math.Round(a);
        return (al << 24) | (((int)r * al / 255) << 16) | (((int)g * al / 255) << 8) | ((int)b * al / 255);
    }

    // A rounded box: colour c (or c to c2 from top to bottom), and a rim of colour `edge` that is brightest at the top and fades downwards (no blur). Tinted like a picture.
    private static void Rounded(IntPtr evas, Elem e)
    {
        int w = e.W, h = e.H, rad = Math.Min(e.R, Math.Min(w, h) / 2), c2 = e.C2 >= 0 ? e.C2 : e.Colour;
        int[] px = new int[w * h];
        for (int j = 0; j < h; j++)
        {
            double t = h > 1 ? j / (double)(h - 1) : 0;
            double r = ((e.Colour >> 16) & 255) * (1 - t) + ((c2 >> 16) & 255) * t, g = ((e.Colour >> 8) & 255) * (1 - t) + ((c2 >> 8) & 255) * t, b = (e.Colour & 255) * (1 - t) + (c2 & 255) * t;
            for (int i = 0; i < w; i++)
            {
                double cov = Cover(i, j, w, h, rad), shine = 0;
                if (e.Edge >= 0)
                {
                    double inner = i < 2 || j < 2 || i >= w - 2 || j >= h - 2 ? 0 : Cover(i - 2, j - 2, w - 4, h - 4, Math.Max(0, rad - 2));
                    shine = (1 - inner) * (0.5 - 0.38 * t);
                }
                int er = (e.Edge >> 16) & 255, eg = (e.Edge >> 8) & 255, eb = e.Edge & 255;
                px[j * w + i] = e.Edge >= 0 ? Pixel(r + (er - r) * shine, g + (eg - g) * shine, b + (eb - b) * shine, 255 * cov) : Pixel(r, g, b, 255 * cov);
            }
        }
        Picture(evas, px, e.X, e.Y, w, h);
    }

    // An animated element: moved by dx, dy and scaled about its centre (text is only moved).
    private static void Place(Elem e, double dx, double dy, double sc)
    {
        int nw = (int)(e.BW * sc), nh = (int)(e.BH * sc), x = e.BX + (e.BW - nw) / 2 + (int)Math.Round(dx), y = e.BY + (e.BH - nh) / 2 + (int)dy;
        evas_object_move(e.Obj, x, y);
        if (e.Kind != 1) { evas_object_resize(e.Obj, nw, nh); evas_object_image_fill_set(e.Obj, 0, 0, nw, nh); }
        e.LDx = dx; e.LDy = dy; e.LSc = sc;
    }

    // The strip of a marquee: an opaque white rectangle (it changes no colour) of the size of the element; the text is clipped to it. It stays shown; only the text hides.
    private static void MakeClip(Lane l, Elem e)
    {
        IntPtr c = evas_object_rectangle_add(l.EvasCanvas);
        evas_object_color_set(c, 255, 255, 255, 255);
        evas_object_move(c, e.X, e.Y);
        evas_object_resize(c, e.W, e.H);
        evas_object_show(c);
        evas_object_clip_set(e.Obj, c);
        e.Clip = c;
    }

    // Text cut with an ellipsis until it fits its width, then placed by its alignment and centred in its height.
    private static void PlaceText(Elem e)
    {
        IntPtr o = e.Obj;
        evas_object_text_text_set(o, e.Text);
        if (e.AKind == 4)
        {
            // marquee: never cut with an ellipsis; the width is measured here (Motion needs it) and the text starts at the left of the strip (Motion moves it)
            e.TextW = evas_object_text_horiz_advance_get(o);
            e.BX = e.X; e.BY = e.Y + (int)((e.H - 1.18 * e.Size) / 2);
            evas_object_move(o, e.BX, e.BY);
            return;
        }
        for (int n = e.Text.Length - 1; n > 0 && evas_object_text_horiz_advance_get(o) > e.W; n--) evas_object_text_text_set(o, e.Text.Substring(0, n) + "…");
        int adv = evas_object_text_horiz_advance_get(o), dx = e.Align < 0 ? 0 : e.Align > 0 ? e.W - adv : (e.W - adv) / 2;
        e.BX = e.X + Math.Max(0, dx); e.BY = e.Y + (int)((e.H - 1.18 * e.Size) / 2);
        evas_object_move(o, e.BX, e.BY);
    }

    // One element's colour now: backgrounds take the opacity, text and pictures stay solid; everything takes the fade. EFL wants premultiplied colours.
    private static void Tint(Lane l, Elem e, double t)
    {
        int rgb = ColourAt(e, t), a = (int)(255 * l.Fade * (e.Kind == 0 ? l.Scene.Opacity / 100.0 : 1));
        if (l.Scene.Fx != null && l.Scene.Fx.Glow >= 0 && l.Scene.Els.IndexOf(e) == l.Scene.Fx.Glow) a = (int)(a * GlowNow(t));
        if (e.Kind >= 2 || e.Baked) evas_object_color_set(e.Obj, a, a, a, a);
        else evas_object_color_set(e.Obj, ((rgb >> 16) & 255) * a / 255, ((rgb >> 8) & 255) * a / 255, (rgb & 255) * a / 255, a);
    }

    private static void Build(Lane l)
    {
        _mems = l.Mems;
        foreach (Elem e in l.Scene.Els)
        {
            e.Obj = IntPtr.Zero; e.Clip = IntPtr.Zero; e.TextW = 0; e.Frame = -1; e.StepV = 0; e.Shown = false; e.Pulsing = false; e.LDx = 0; e.LDy = 0; e.LSc = 1; e.Baked = false; e.Video = null;
            if (e.Kind == 0 && (e.R > 0 || e.C2 >= 0 || e.Edge >= 0)) { _cur = IntPtr.Zero; Rounded(l.EvasCanvas, e); e.Baked = true; e.Obj = _cur; e.BX = e.X; e.BY = e.Y; e.BW = e.W; e.BH = e.H; }
            else if (e.Kind == 0) { e.Obj = Box(l.EvasCanvas, e.X, e.Y, e.W, e.H); e.BX = e.X; e.BY = e.Y; e.BW = e.W; e.BH = e.H; }
            else if (e.Kind == 1) { e.Obj = evas_object_text_add(l.EvasCanvas); evas_object_text_font_set(e.Obj, "SamsungOne", e.Size); PlaceText(e); if (e.AKind == 4) MakeClip(l, e); }
            else if (e.Kind == 3)
            {
                Cam c = new Cam();
                c.Start(e.Url, e.W, e.H, ecore_time_get());
                e.Video = c;
                IntPtr img = evas_object_image_add(l.EvasCanvas);
                evas_object_image_alpha_set(img, 1);   // like every other picture of a scene (a window with only an opaque picture did not show on the TV); the frames are opaque anyway
                evas_object_image_size_set(img, e.W, e.H);
                evas_object_image_data_set(img, c.Mem);
                evas_object_image_data_update_add(img, 0, 0, e.W, e.H);
                evas_object_image_fill_set(img, 0, 0, e.W, e.H);
                evas_object_move(img, e.X, e.Y);
                evas_object_resize(img, e.W, e.H);
                e.Obj = img; e.BX = e.X; e.BY = e.Y; e.BW = e.W; e.BH = e.H;
            }
            else
            {
                Pix p = Decoded(l.Images[e.Src - 1]);   // a picture that is missing or cannot be decoded is simply not drawn
                if (p == null) continue;
                _cur = IntPtr.Zero;
                Icon(l.EvasCanvas, e.X, e.Y, e.W, e.H, p.Data, p.W, p.H);
                e.Obj = _cur; e.BX = _gx; e.BY = _gy; e.BW = _gw; e.BH = _gh;
            }
        }
    }

    private static void HaltVideo(Lane l)
    {
        if (l.Scene == null) return;
        foreach (Elem e in l.Scene.Els) if (e.Video != null) e.Video.Halt();
    }

    // The new frames go to the screen; a child that died, or that gave no frame for 12 s, fails the scene (the hub reads video.txt: "<id> <starting|playing|failed> <why>").
    private static void VideoStep(Lane l, double now)
    {
        string state = l.VideoState;
        foreach (Elem e in l.Scene.Els)
        {
            Cam c = e.Video;
            if (c == null) continue;
            if (c.Fresh && e.Shown && !c.Halted) { c.Fresh = false; lock (Cam.FrameLock) { evas_object_image_data_update_add(e.Obj, 0, 0, e.W, e.H); } }
            if (c.Halted) continue;
            int n = c.Frames;
            if (n != c.Seen) { c.Seen = n; c.SeenAt = now; }
            if (c.Dead || now - c.SeenAt > 12) { if (c.Why.Length == 0 && !c.Dead) c.Why = "no_frames"; c.Halt(); state = "failed " + c.Why; }
            else if (state != null && !state.StartsWith("failed")) state = n > 0 ? "playing" : "starting";
        }
        if (state != l.VideoState)
        {
            l.VideoState = state;
            try { File.WriteAllText(Path.Combine(_dir, "video.txt"), l.Id + " " + state + "\n"); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    private static void Teardown(Lane l)
    {
        if (l.Scene == null) return;
        HaltVideo(l);   // first: the child must be gone before its picture and buffer are
        foreach (Elem e in l.Scene.Els) if (e.Obj != IntPtr.Zero) evas_object_del(e.Obj);
        foreach (Elem e in l.Scene.Els) if (e.Clip != IntPtr.Zero) { evas_object_del(e.Clip); e.Clip = IntPtr.Zero; }
        foreach (Elem e in l.Scene.Els) if (e.Video != null) { e.Video.Free(); e.Video = null; }
        l.VideoState = "";
        if (l.Runner != IntPtr.Zero) { evas_object_del(l.Runner); l.Runner = IntPtr.Zero; }
        foreach (IntPtr m in l.Mems) Marshal.FreeHGlobal(m);
        l.Mems.Clear();
        l.Scene = null;
    }

    // The window of a lane is made when the lane is first used and kept.
    private static bool MakeWindow(Lane l, Scene s)
    {
        IntPtr win = elm_win_add(IntPtr.Zero, "nc-" + l.Name, ElmWinNotification);
        if (win == IntPtr.Zero) { Console.Error.WriteLine("elm_win_add failed"); return false; }
        elm_win_alpha_set(win, 1);
        elm_win_borderless_set(win, 1);
        elm_win_prop_focus_skip_set(win, 1);
        efl_util_set_notification_window_level(win, NotificationLevelTop);
        elm_win_layer_set(win, 900);
        elm_win_input_rect_set(win, 0, 0, 0, 0);
        elm_win_aux_hint_add(win, "wm.comp.win.effect.enable", "0");
        l.EvasCanvas = evas_object_evas_get(win);
        if (l.EvasCanvas == IntPtr.Zero) return false;
        elm_win_aux_hint_add(win, "wm.policy.win.user.geometry", "1");
        evas_object_move(win, s.Left, s.Top);
        evas_object_resize(win, s.W, s.H);
        evas_object_pass_events_set(win, 1);
        l.Win = win;
        return true;
    }

    // A new scene on a lane: the old objects go, the window takes the new area, and the clock of the scene restarts.
    private static void Apply(Lane l, LaneJob j, double now)
    {
        if (l.Win == IntPtr.Zero && !MakeWindow(l, j.Scene)) return;
        bool keep = l.Scene != null && l.Shown && l.Fade >= 1 && !(LeaveAt(l.Scene) > 0 && now - l.Start > LeaveAt(l.Scene));   // visible and not on its way out
        Teardown(l);
        l.Id = j.Id; l.Images = j.Images;
        l.Scene = j.Scene;
        l.Scene.FadeBias = keep ? (l.Scene.Fx != null ? l.Scene.Fx.Delay + l.Scene.Fx.In : 0.4) : 0;
        evas_object_move(l.Win, l.Scene.Left, l.Scene.Top);
        evas_object_resize(l.Win, l.Scene.W, l.Scene.H);
        Build(l);
        if (l.Scene.Fx != null && l.Scene.Fx.RunColour >= 0) { l.Runner = Box(l.EvasCanvas, l.Scene.Fx.RunX, l.Scene.Fx.RunY, l.Scene.Fx.RunW, l.Scene.Fx.RunH); evas_object_color_set(l.Runner, 0, 0, 0, 0); evas_object_show(l.Runner); }
        l.Start = now;
        l.Fade = keep ? 1 : 0;
        foreach (Elem e in l.Scene.Els) if (e.Obj != IntPtr.Zero) { Tint(l, e, 0); evas_object_show(e.Obj); e.Shown = true; }
        _redraws++;
        Update(l, now);
    }

    // The lane is told to show nothing: the scene goes and the window is hidden.
    private static void Clear(Lane l)
    {
        Teardown(l);
        l.Id = "";
        if (l.Win != IntPtr.Zero && l.Shown) { evas_object_hide(l.Win); l.Shown = false; }
    }

    // A marquee moves the same whole number of pixels every frame of the display (one step a frame, more only when frames were lost), not "speed x time of the callback": a few ms of
    // jitter would otherwise show as steps of 2 and 4 px. The speed is the asked one rounded up to whole pixels a frame (150 px/s = 3 px at 50 Hz), so it is never slower than asked.
    private static double Step(Elem e, double t)
    {
        if (t < e.AAt) return t;
        if (e.Frame < 0)
        {
            e.StepP = _period < 0.0182 ? 1.0 / 60 : 1.0 / 50;
            _step = (int)Math.Ceiling(e.AV * e.StepP - 0.01);
            e.StepV = _step / e.StepP; e.Frame = (int)((t - e.AAt) / e.StepP); e.StepAt = t;
        }
        else if (t - e.StepAt > e.StepP * 0.5) { e.Frame += Math.Max(1, (int)Math.Floor((t - e.StepAt) / e.StepP + 0.5)); e.StepAt = t; }
        return e.AAt + (e.Frame + 1e-6) * e.StepP;
    }

    // The scene of a lane at this moment: window shown or hidden, elements that are due to go, pulses, fade. Only what changes is touched.
    // Returns the seconds until this lane needs to be looked at again (0.5 when idle).
    private static double Update(Lane l, double now)
    {
        if (l.Scene == null) return 0.5;
        double t = now - l.Start, f = Fade(l.Scene, t);
        bool fadeChanged = f != l.Fade;
        l.Fade = f;
        double gy = SlideNow(l.Scene, t);
        Fx fx = l.Scene.Fx;
        if (f > 0 && !l.Shown) { evas_object_show(l.Win); l.Shown = true; }
        foreach (Elem e in l.Scene.Els)
        {
            if (e.Obj == IntPtr.Zero) continue;
            double mx, my, ms; bool hide;
            Motion(e, e.AKind == 4 ? Step(e, t) : t, out mx, out my, out ms, out hide);
            bool vis = Visible(e, t) && !hide, pulsing = IsPulsing(e, t);
            if (vis && (e.AKind != 0 || gy != 0 || e.LDy != 0) && (mx != e.LDx || my + gy != e.LDy || ms != e.LSc)) Place(e, mx, my + gy, ms);
            if (vis != e.Shown) { if (vis) { Tint(l, e, t); evas_object_show(e.Obj); } else evas_object_hide(e.Obj); e.Shown = vis; }
            if (vis && (fadeChanged || pulsing || e.Pulsing || (fx != null && fx.Glow >= 0 && f > 0 && l.Scene.Els.IndexOf(e) == fx.Glow))) Tint(l, e, t);   // one more tint when a pulse ends, to put the colour back
            e.Pulsing = pulsing;
        }
        if (l.Runner != IntPtr.Zero)
        {
            int a = (int)Math.Round(255 * f);
            evas_object_move(l.Runner, fx.RunX + (int)(now * fx.RunSpeed % Math.Max(1, fx.RunSpan)), fx.RunY + (int)Math.Round(gy));
            evas_object_color_set(l.Runner, ((fx.RunColour >> 16) & 255) * a / 255, ((fx.RunColour >> 8) & 255) * a / 255, (fx.RunColour & 255) * a / 255, a);
        }
        if (f == 0 && l.Shown && t > LeaveAt(l.Scene)) { evas_object_hide(l.Win); l.Shown = false; HaltVideo(l); }   // the hold is over: no video keeps playing behind a hidden window
        if (l.Scene.HasVideo) VideoStep(l, now);
        // Moving: 10 times a second. Otherwise sleep until the next change, at most 0.5 s (the job file is looked at that often).
        double next = NextChange(l.Scene, t);
        return Animating(l.Scene, t) ? (l.Scene.HasVideo ? VideoRate : (Smooth(l.Scene) || MovingNow(l.Scene, t)) ? 0.033 : 0.1) : next > 0 ? Math.Max(0.05, Math.Min(0.5, next)) : 0.5;
    }

    // Draws every lane. Returns true while the animator must keep running (a smooth animation is on): then the animator makes the frames, in step with the display, and the timer only sleeps.
    private static bool UpdateAll(double now, bool fromAnim)
    {
        double want = 0.5;
        foreach (Lane l in Lanes.Values) want = Math.Min(want, Update(l, now));
        bool smooth = want <= 0.034;
        Measure(now, smooth);
        if (smooth && !_noAnimator && _anim == IntPtr.Zero) _anim = ecore_animator_add(AnimCb, IntPtr.Zero);
        bool keep = smooth && _anim != IntPtr.Zero;
        if (!keep && _anim != IntPtr.Zero) { if (!fromAnim) ecore_animator_del(_anim); _anim = IntPtr.Zero; }   // from the animator itself: returning false ends it
        double rate = keep ? 0.5 : want;
        if (rate != _rate && _timer != IntPtr.Zero) { _rate = rate; ecore_timer_interval_set(_timer, rate); }
        return keep;
    }

    // First callback after a job was drawn (an upper bound of the first frame) and frames per second of each smooth animation (its worst gap between two frames too).
    private static void Measure(double now, bool smooth)
    {
        if (_firstPending) { _firstPending = false; _firstMs = (DateTime.UtcNow - _jobSeen).TotalMilliseconds; Log("first"); }
        if (smooth)
        {
            if (_animFrames == 0) { _animStart = now; _worst = 0; _late = 0; _veryLate = 0; }
            else
            {
                double gap = now - _lastFrame;
                if (gap > _worst) _worst = gap;
                if (gap > 0.012 && gap < 0.025) _period += (gap - _period) * 0.05;   // the display's own rate (50 or 60 Hz)
                if (gap > 0.025) _late++;        // a frame or more was lost at 60 Hz
                if (gap > 0.045) _veryLate++;
            }
            _animFrames++; _lastFrame = now;
        }
        else if (_animFrames > 0)
        {
            double d = _lastFrame - _animStart;
            _fps = _animFrames > 1 && d > 0 ? (_animFrames - 1) / d : 0; _animMs = d * 1000; _worstMs = _worst * 1000; _frames = _animFrames; _anims++;
            Log("anim frames=" + _animFrames);
            _animFrames = 0;
        }
    }
    private static string Nice()
    {
        try { string t = File.ReadAllText("/proc/self/stat"); return t.Substring(t.LastIndexOf(')') + 2).Split(' ')[16]; }
        catch (Exception) { return "?"; }
    }
    private static string Perf()
    {
        return string.Format(CultureInfo.InvariantCulture, "jobs={0} detectMs={1:0} firstMs={2:0} anims={3} fps={4:0.0} animMs={5:0} worstMs={6:0} mode={7} nice={8} late={9} veryLate={10} frames={11} step={12} hz={13:0.0}",
            _jobs, _detectMs, _firstMs, _anims, _fps, _animMs, _worstMs, _noAnimator ? "timer" : "animator", Nice(), _late, _veryLate, _frames, _step, 1 / _period);
    }
    private static void Log(string what)
    {
        try
        {
            string f = Path.Combine(_dir, "perf.log");
            if (File.Exists(f) && new FileInfo(f).Length > 16000) File.Delete(f);
            File.AppendAllText(f, DateTime.UtcNow.ToString("HH:mm:ss.fff", CultureInfo.InvariantCulture) + " " + what + " " + Perf() + "\n");
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    // A job: each lane shows its scene (a new id replaces it), or nothing.
    private static void ApplyJob(Job j, double now)
    {
        foreach (string name in LaneNames)
        {
            LaneJob lj;
            Lane l;
            bool has = j.Lanes.TryGetValue(name, out lj), known = Lanes.TryGetValue(name, out l);
            if (!has) { if (known) Clear(l); continue; }
            if (!known) { l = new Lane { Name = name }; Lanes[name] = l; }
            if (l.Scene == null || l.Id != lj.Id) Apply(l, lj, now);
        }
    }

    private static void State()
    {
        try { File.WriteAllText(_stateFile, System.Diagnostics.Process.GetCurrentProcess().Id + " " + _redraws + " " + (int)(ecore_time_get() - _start) + "\n" + Perf() + "\n"); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
    // The job file is looked at every 0.1 s, whatever the drawing is doing: a new notice is seen within 0.1 s (it used to wait up to 1 s).
    private static int Watch(IntPtr data)
    {
        double now = ecore_time_get();
        FileInfo fi = new FileInfo(_file);
        if (now - _start >= _seconds || !fi.Exists) { ecore_main_loop_quit(); return 0; }
        if (fi.LastWriteTimeUtc != _mtime || fi.Length != _length)
        {
            _mtime = fi.LastWriteTimeUtc; _length = fi.Length;
            string text = Read(_file);
            if (text != null && text != _last)
            {
                _last = text;
                string err;
                Job j = ParseJob(text, _dir, out err);
                if (j == null) Console.Error.WriteLine("job refused: " + err);
                else if (j.Stop) { ecore_main_loop_quit(); return 0; }
                else
                {
                    _jobSeen = _mtime; _detectMs = (DateTime.UtcNow - _mtime).TotalMilliseconds; _jobs++;
                    ApplyJob(j, now);
                    UpdateAll(ecore_time_get(), false);   // draw at once, do not wait for the render timer
                    _firstPending = true;
                }
            }
        }
        if (now - _lastState >= 5) { _lastState = now; State(); }
        return 1;
    }
    private static int Tick(IntPtr data)
    {
        if (_anim == IntPtr.Zero) UpdateAll(ecore_time_get(), false);
        return 1;
    }
    private static int AnimTick(IntPtr data) { return UpdateAll(ecore_time_get(), true) ? 1 : 0; }
    private static void Accelerate()
    {
        string run = "/run";
        foreach (string dir in new[] { "/run/user/5001", "/run", "/run/user/" + getuid(), Environment.GetEnvironmentVariable("XDG_RUNTIME_DIR") })
            if (!string.IsNullOrEmpty(dir) && File.Exists(dir + "/wayland-0")) run = dir;   // the last one found wins
        setenv("XDG_RUNTIME_DIR", run, 1);
        setenv("ELM_ENGINE", "gl", 1);
        setenv("ECORE_EVAS_ENGINE", "wayland_egl", 1);
        foreach (string pair in ("WAYLAND_DISPLAY=wayland-0 ELM_PROFILE=tv ELM_DISPLAY=wl EVAS_FONT_DPI=72 ELM_ACCEL=gl EVAS_GL_NO_BLACKLIST=1 " +
            "ECORE_EVAS_COMP_NOSYNC=1 ECORE_VSYNC_DRM_ALL=1 ECORE_EVAS_GL_SYNC_DRAW_DONE=1 EVAS_GL_PARTIAL_DISABLE=1").Split(' '))
            setenv(pair.Substring(0, pair.IndexOf('=')), pair.Substring(pair.IndexOf('=') + 1), 0);
    }

    private static int Main(string[] args)
    {
        if (args.Length < 2 || (args[0] != "--scenes" && args[0] != "--check" && args[0] != "--sim")) { Console.Error.WriteLine("usage: ncoverlay --scenes|--check|--sim job.json [lane seconds...]"); return 2; }
        _file = Path.GetFullPath(args[1]);
        _dir = Path.GetDirectoryName(_file);
        _last = Read(_file);
        if (_last == null) { Console.Error.WriteLine("job file missing, unreadable or over " + MaxJob + " bytes"); return 2; }
        string err;
        Job j = ParseJob(_last, _dir, out err);
        if (j == null) { Console.WriteLine("error|" + err); return 3; }
        if (args[0] == "--check")
        {
            if (j.Stop) { Console.WriteLine("stop"); return 0; }
            List<string> parts = new List<string>();
            foreach (string name in LaneNames)
            {
                LaneJob lj;
                if (!j.Lanes.TryGetValue(name, out lj)) continue;
                Scene s = lj.Scene;
                int boxes = 0, texts = 0, pics = 0, vids = 0;
                foreach (Elem e in s.Els) { if (e.Kind == 0) boxes++; else if (e.Kind == 1) texts++; else if (e.Kind == 3) vids++; else pics++; }
                parts.Add(string.Join("|", name, lj.Id, s.Anchor, s.W + "x" + s.H, s.Left + "," + s.Top, s.Opacity.ToString(), s.Hold.ToString(), boxes + "/" + texts + "/" + pics + (vids > 0 ? "/" + vids : "")));
            }
            Console.WriteLine("show|" + j.Seconds + (parts.Count == 0 ? "|idle" : "|" + string.Join(";", parts)));
            return 0;
        }
        if (args[0] == "--sim")
        {
            LaneJob lj;
            if (args.Length < 4 || !j.Lanes.TryGetValue(args[2], out lj)) { Console.WriteLine("error|no such lane in the job"); return 3; }
            double[] times = new double[args.Length - 3];
            for (int i = 3; i < args.Length; i++) times[i - 3] = double.Parse(args[i], CultureInfo.InvariantCulture);
            Console.Write(Sim(lj.Scene, times));
            return 0;
        }
        if (j.Stop) return 0;
        _stateFile = Path.Combine(_dir, "state.txt");
        _seconds = j.Seconds;
        Accelerate();
        AppDomain.CurrentDomain.ProcessExit += delegate { foreach (Lane l in Lanes.Values) HaltVideo(l); };   // never leave a gst-launch behind
        elm_init(0, IntPtr.Zero);
        _start = ecore_time_get();
        _noAnimator = Environment.GetEnvironmentVariable("NCO_TIMER") == "1";
        _timer = ecore_timer_add(0.1, TickCb, IntPtr.Zero);
        _watch = ecore_timer_add(0.1, WatchCb, IntPtr.Zero);
        ApplyJob(j, _start);
        UpdateAll(_start, false);
        State();
        ecore_main_loop_begin();
        // The vendor notification windows must not be deleted in a short-lived client: hide them and let the process exit close everything.
        foreach (Lane l in Lanes.Values) { HaltVideo(l); if (l.Win != IntPtr.Zero) evas_object_hide(l.Win); }
        return 0;
    }
}
