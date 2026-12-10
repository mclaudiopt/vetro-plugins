'use strict';
// Notification Center: queue notifications from any device on the LAN and show them as native TV banners
// through a small companion web app (see README). It talks to Vetro on 127.0.0.1:8099 (to launch that app); the one other thing it does on the
// network is to fetch an http(s) image URL when a sender gives an `image`, `image2` or `wallpaper` (at most 2 at a time, 10 s each, 3 MB).
var fs = require('fs');
var path = require('path');
var http = require('http');
var https = require('https');
var urlmod = require('url');
var os = require('os');
var rules = require('./rules.js');
var sceneLib = require('./scene.js');

var MAX_HOOK_BODY = 65536;
// A small built-in set for the icon picker (the full list was removed to keep the package small).
var EMOJI_LIST = [["😀",0,"grinning face","rosto risonho",""],
    ["😂",0,"face with tears of joy","rosto a chorar de rir",""],
    ["😍",0,"smiling face with heart eyes","rosto sorridente com olhos de coração",""],
    ["😎",0,"smiling face with sunglasses","rosto sorridente com óculos de sol",""],
    ["😢",0,"crying face","rosto a chorar",""],
    ["😡",0,"enraged face","rosto zangado",""],
    ["😴",0,"sleeping face","rosto a dormir",""],
    ["🤔",0,"thinking face","rosto a pensar",""],
    ["👍",1,"thumbs up","polegar para cima",""],
    ["👏",1,"clapping hands","mãos a aplaudir",""],
    ["🙏",1,"folded hands","mãos juntas",""],
    ["👋",1,"waving hand","mão a acenar",""],
    ["🐶",2,"dog face","cara de cão",""],
    ["🐱",2,"cat face","cara de gato",""],
    ["🌸",2,"cherry blossom","flor de cerejeira",""],
    ["🔥",2,"fire","fogo",""],
    ["🍕",3,"pizza","pizza",""],
    ["🍔",3,"hamburger","hambúrguer",""],
    ["☕",3,"hot beverage","bebida quente",""],
    ["🍺",3,"beer mug","caneca de cerveja",""],
    ["🚗",4,"automobile","automóvel",""],
    ["✈️",4,"airplane","avião",""],
    ["🏠",4,"house","casa",""],
    ["🌧️",4,"cloud with rain","nuvem com chuva",""],
    ["☀️",4,"sun","sol",""],
    ["⛈️",4,"cloud with lightning and rain","nuvem com trovoada",""],
    ["❄️",4,"snowflake","floco de neve",""],
    ["🌊",4,"water wave","onda",""],
    ["⚽",5,"soccer ball","bola de futebol",""],
    ["🏀",5,"basketball","bola de basquetebol",""],
    ["🏆",5,"trophy","troféu",""],
    ["🥇",5,"1st place medal","medalha de ouro",""],
    ["🎉",5,"party popper","chapéu de festa",""],
    ["🎮",5,"video game","videojogo",""],
    ["🎬",5,"clapper board","claquete",""],
    ["🎵",5,"musical note","nota musical",""],
    ["🔔",6,"bell","sino",""],
    ["📢",6,"loudspeaker","megafone",""],
    ["📰",6,"newspaper","jornal",""],
    ["📺",6,"television","televisão",""],
    ["📱",6,"mobile phone","telemóvel",""],
    ["💡",6,"light bulb","lâmpada",""],
    ["🔑",6,"key","chave",""],
    ["🔒",6,"locked","trancado",""],
    ["📅",6,"calendar","calendário",""],
    ["⏰",6,"alarm clock","despertador",""],
    ["💰",6,"money bag","saco de dinheiro",""],
    ["📷",6,"camera","câmara",""],
    ["🚪",6,"door","porta",""],
    ["🔋",6,"battery","bateria",""],
    ["✅",7,"check mark button","botão de visto",""],
    ["❌",7,"cross mark","cruz",""],
    ["⚠️",7,"warning","aviso",""],
    ["🚨",7,"police car light","luz de emergência",""],
    ["ℹ️",7,"information","informação",""],
    ["❤️",7,"red heart","coração vermelho",""],
    ["⭐",7,"star","estrela",""],
    ["🔴",7,"red circle","círculo vermelho",""],
    ["🟢",7,"green circle","círculo verde",""],
    ["🟡",7,"yellow circle","círculo amarelo",""],
    ["🟨",7,"yellow square","quadrado amarelo",""],
    ["🟥",7,"red square","quadrado vermelho",""],
    ["🇵🇹",8,"flag: Portugal","bandeira: Portugal",""],
    ["🇪🇸",8,"flag: Spain","bandeira: Espanha",""],
    ["🇬🇧",8,"flag: United Kingdom","bandeira: Reino Unido",""]];
var EMOJI_GROUPS = ['Smileys', 'People', 'Animals', 'Food', 'Travel', 'Activities', 'Objects', 'Symbols', 'Flags'];
var SOUND_DIR = '/usr/share/feedback/sound/operation/', SOUND_GAP_MS = 800;
var SOUND_BOOST = 3;
var SEEN_FILE = '/tmp/notification-center-seen.json', SOUND_WAIT_MS = 10000, SOUND_POLL_MS = 50, MAX_WAITING_SOUNDS = 8;
var SEEN_TTL_DAYS = 30, SEEN_PRUNE_MS = 86400000;
var SOUND_FILES = { chime: 'normal_noti.wav', soft: 'select.wav', reward: 'vi_reward.wav', success: 'vi_success.wav', alert: 'vi_fail.wav', rotation: 'p_rotation_fail.wav', open: 'home_open.wav', poweron: 'power_on.wav' };
var CUSTOM_DIR = '/home/owner/share/tmp/nc-sounds', CUSTOM_NAME_RE = /^[a-z0-9][a-z0-9-]{0,23}$/, MAX_CUSTOM = 12, MAX_WAV_BYTES = 1048576, MAX_WAV_SECONDS = 10;
var MAX_TITLE = 40, MAX_MESSAGE = 200, MAX_QUEUE = 5, MAX_RECENT = 20, MAX_RECENT_AGE_MS = 3600000, MAX_BODY = 8192, MAX_ICON = 16;
var DEFAULT_SECONDS = 30, MIN_SECONDS = 5, MAX_SECONDS = 300, MIN_RELAUNCH_MS = 2000, APP_ACTIVE_MS = 3500;
var QUEUE_FILE = '/tmp/notification-center-queue.json';
var REPORT_FILE = '/tmp/notification-center-report.json', MAX_REPORTS = 8;
var REPORT_TEXT = ['stage', 'node', 'fetch', 'webapis', 'postFunction', 'source', 'fileError', 'netError', 'error', 'returned', 'id'];
var DEFAULT_APP = 'NotifCtr01.NotifCenter';
var SERVICE_APP = 'NotifCtr01.Svc';
var LEVELS = { info: 1, ok: 1, warn: 1, alert: 1 };
var MIN_DURATION = 1, MAX_DURATION = 60, DEFAULT_DURATION = 8;
var MODES = rules.MODES;
var VIDEO_STATE = 'video.txt', VIDEO_LANE = 'corner';
var BARS = { overlay: 1, glass: 1, panel: 1, scene: 1, ticker: 1 };
var LEVEL_SYMBOL = { info: 'symbol:alert-info', ok: 'symbol:alert-ok', warn: 'symbol:alert-bell', alert: 'symbol:news-alert' };   // the picture of a ticker that has none: by level, generic
var OVERLAY_DIR = '/home/owner/share/tmp/ncoverlay';
var OVERLAY_COLORS = { info: '00beff', ok: '34c78f', warn: 'ffb020', alert: 'ee5a74' };
var OVERLAY_RUNTIMECONFIG = '{"runtimeOptions":{"tfm":"netcoreapp3.1","framework":{"name":"Microsoft.NETCore.App","version":"3.1.0"},"configProperties":{"System.GC.Concurrent":false,"System.Globalization.Invariant":true}}}';
var LANE_SET = { bar: 1, corner: 1, panel: 1 }, HELPER_LIFE_S = 10800, MAX_SHOWN = 12;
// The source name the panel's own test buttons (examples, camera tests, remove from screen) use. It is reserved:
// those sends go through the internal notify-self / dismiss-self routes and never need a key, so testing the
// Shard from its own panel keeps working even when a sender called nc-test happens to have a key.
var PANEL_SOURCE = 'nc-test';

// A logo drawn in black or grey on a transparent background cannot be seen on the dark ticker: its colours are inverted.
// Anything with colour, or without transparency, stays as it is. 8-bit PNG only (palette or RGBA, not interlaced).
function lightOnDark(png) {
    try {
        var zlib = require('zlib'), parts = [], at = 8, w, h, type, i;
        while (at + 12 <= png.length) {
            var len = png.readUInt32BE(at);
            parts.push({ name: png.toString('ascii', at + 4, at + 8), data: png.slice(at + 8, at + 8 + len) });
            at += 12 + len;
        }
        var part = function (n) { return parts.filter(function (p) { return p.name === n; }); };
        var head = part('IHDR')[0].data;
        w = head.readUInt32BE(0); h = head.readUInt32BE(4); type = head[9];
        if (head[8] !== 8 || head[12] || (type !== 3 && type !== 6) || w * h > 1048576) { return png; }
        var dark = 0, solid = 0, clear = 0;
        var count = function (b, o, alpha) {
            if (alpha < 16) { clear++; }
            if (alpha <= 128) { return; }
            solid++;
            var max = Math.max(b[o], b[o + 1], b[o + 2]);
            if (max < 100 && max - Math.min(b[o], b[o + 1], b[o + 2]) < 50) { dark++; }
        };
        var invert = function (b, o) { b[o] = 255 - b[o]; b[o + 1] = 255 - b[o + 1]; b[o + 2] = 255 - b[o + 2]; };
        var mostlyDark = function (minClear) { return clear >= minClear && solid > 0 && dark >= solid * 0.95; };
        if (type === 3) {
            var pal = Buffer.from(part('PLTE')[0].data), trns = part('tRNS')[0];
            if (!trns) { return png; }
            for (i = 0; i < pal.length / 3; i++) { count(pal, i * 3, i < trns.data.length ? trns.data[i] : 255); }
            if (!mostlyDark(1)) { return png; }
            for (i = 0; i < pal.length / 3; i++) { invert(pal, i * 3); }
            part('PLTE')[0].data = pal;
        } else {
            var row = w * 4, raw = zlib.inflateSync(Buffer.concat(part('IDAT').map(function (p) { return p.data; })), { maxOutputLength: (row + 1) * h });
            if (raw.length < (row + 1) * h) { return png; }
            for (var y = 0; y < h; y++) {
                var line = y * (row + 1) + 1, filter = raw[line - 1];
                for (i = 0; i < row; i++) {
                    var left = i >= 4 ? raw[line + i - 4] : 0, up = y ? raw[line + i - row - 1] : 0, corner = y && i >= 4 ? raw[line + i - row - 5] : 0, add = 0;
                    if (filter === 1) { add = left; } else if (filter === 2) { add = up; } else if (filter === 3) { add = (left + up) >> 1; }
                    else if (filter === 4) { var p = left + up - corner, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - corner); add = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner; }
                    raw[line + i] = (raw[line + i] + add) & 255;
                }
            }
            for (var ry = 0; ry < h; ry++) { raw[ry * (row + 1)] = 0; for (i = ry * (row + 1) + 1; i < (ry + 1) * (row + 1); i += 4) { count(raw, i, raw[i + 3]); } }
            if (!mostlyDark(w * h * 0.1)) { return png; }
            for (var iy = 0; iy < h; iy++) { for (i = iy * (row + 1) + 1; i < (iy + 1) * (row + 1); i += 4) { invert(raw, i); } }
            var first = parts.indexOf(part('IDAT')[0]);
            parts = parts.filter(function (p) { return p.name !== 'IDAT'; });
            parts.splice(first, 0, { name: 'IDAT', data: zlib.deflateSync(raw) });
        }
        var table = [], n, k, c;
        for (n = 0; n < 256; n++) { for (c = n, k = 0; k < 8; k++) { c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } table[n] = c >>> 0; }
        return Buffer.concat([png.slice(0, 8)].concat(parts.map(function (p) {
            var out = Buffer.alloc(12 + p.data.length), crc = 0xffffffff, j;
            out.writeUInt32BE(p.data.length, 0); out.write(p.name, 4, 'ascii'); p.data.copy(out, 8);
            for (j = 4; j < 8 + p.data.length; j++) { crc = table[(crc ^ out[j]) & 255] ^ (crc >>> 8); }
            out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + p.data.length);
            return out;
        })));
    } catch (e) { return png; }
}

module.exports = function (ctx) {
    var vetro = ctx.vetro && typeof ctx.vetro === 'object' ? ctx.vetro : {};
    var VHOST = typeof vetro.host === 'string' ? vetro.host : '127.0.0.1', VPORT = typeof vetro.port === 'number' ? vetro.port : 8099;
    var soundLast = null, soundAt = 0, soundTrace = null;
    var queueFile = QUEUE_FILE, seenFile = SEEN_FILE, soundWaitMs = SOUND_WAIT_MS, waitingSounds = {};
    if (typeof ctx.queueFile === 'string') { queueFile = ctx.queueFile; }
    if (typeof ctx.sound === 'object' && ctx.sound) {
        if (typeof ctx.sound.gapMs === 'number') { SOUND_GAP_MS = ctx.sound.gapMs; }
        if (typeof ctx.sound.waitMs === 'number') { soundWaitMs = ctx.sound.waitMs; }
        if (typeof ctx.sound.seenFile === 'string') { seenFile = ctx.sound.seenFile; }
    }
    var reportFile = typeof ctx.reportFile === 'string' ? ctx.reportFile : REPORT_FILE;
    var serviceReports = [], serviceLaunch = null;
    var queue = [];
    var recent = [];
    try { var saved = (ctx.config.get() || {}).recent; if (Array.isArray(saved)) { recent = saved.slice(0, MAX_RECENT); } } catch (e) { recent = []; }
    function saveRecent() { try { var c = ctx.config.get() || {}; c.recent = recent; ctx.config.set(c); } catch (e) { } }
    function dropOld() {
        var limit = Date.now() - MAX_RECENT_AGE_MS, kept = recent.filter(function (r) { return r.at > limit; });
        if (kept.length !== recent.length) { recent = kept; saveRecent(); }
    }
    dropOld();
    var seq = 0;
    var lastOpen = 0, appPoll = 0;
    var appSeen = { ntjs: 0, poll: 0, img: 0, from: '' };
    function mark(kind, req) {
        appSeen[kind] = Date.now();
        try { appSeen.from = str(req && req.socket && req.socket.remoteAddress).replace(/^::ffff:/, '').slice(0, 45); } catch (e) { appSeen.from = ''; }
    }
    function ageS(t) { return t ? Math.round((Date.now() - t) / 1000) : null; }

    function getLang() { var c = ctx.config.get() || {}; return c.lang === 'pt' ? 'pt' : 'en'; }
    function appId() { return DEFAULT_APP; }
    function send(res, code, type, body) {
        res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        res.end(body);
    }
    function sendJson(res, code, obj) { send(res, code, 'application/json; charset=utf-8', JSON.stringify(obj)); }
    function sendScript(res, obj) {
        var json = JSON.stringify(obj).replace(/</g, '\\u003c');
        json = json.split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029');
        send(res, 200, 'application/javascript; charset=utf-8', 'window.__ncNotes&&window.__ncNotes(' + json + ');');
    }
    function wantsScript(req) { return /[?&]js=1(&|$)/.test(String(req.url || '')); }
    function toBuf(d) { return Buffer.isBuffer(d) ? d : (Buffer.from && Buffer.from !== Uint8Array.from ? Buffer.from(String(d), 'utf8') : new Buffer(String(d), 'utf8')); }
    function readBody(req, cb, max) {
        var chunks = [], n = 0, limit = max || MAX_BODY, over = false;
        req.on('data', function (d) {
            if (over) { return; }
            var b = toBuf(d);
            n += b.length;
            if (n > limit) {
                over = true; chunks = [];
                if (cb.res) { try { sendJson(cb.res, 413, { error: 'request body too large' }); } catch (e) { } }
                return;
            }
            chunks.push(b);
        });
        req.on('end', function () { if (!over) { cb(Buffer.concat(chunks).toString('utf8')); } });
    }
    function guard(res, fn) {
        var f = function (raw) {
            try { fn(raw); } catch (e) { try { sendJson(res, 500, { error: 'internal error' }); } catch (e2) { } }
        };
        f.res = res;
        return f;
    }
    function readBodyG(req, res, cb, max) { readBody(req, guard(res, cb), max); }
    var limiter = rules.makeLimiter(), groups = {};
    var str = rules.str, num = rules.num, has = rules.has;
    function cfgGet() { return ctx.config.get() || {}; }
    var MAX_GROUPS = 200;
    function pruneGroups(now, windowMs) {
        var keys = Object.keys(groups);
        if (keys.length <= 50) { return; }
        keys.forEach(function (k) { if (now - groups[k].at >= windowMs) { delete groups[k]; } });
        keys = Object.keys(groups);
        if (keys.length > MAX_GROUPS) {
            keys.sort(function (x, y) { return groups[x].at - groups[y].at; }).slice(0, keys.length - MAX_GROUPS).forEach(function (k) { delete groups[k]; });
        }
    }
    function appIconUrl(v) { var id = str(v); return /^[A-Za-z0-9._-]{1,64}$/.test(id) ? 'http://' + VHOST + ':' + VPORT + '/apps/icon?appId=' + id : ''; }
    function soundVolume(v) { return rules.clampVolume(v); }
    function settingsNow() { return rules.sanitizeSettings(cfgGet().settings, {}); }
    function clean(text, max) {
        return str(text).replace(/[\x00-\x1f]/g, ' ').slice(0, max).trim();
    }
    function prune() {
        var now = Date.now();
        queue = queue.filter(function (n) { return n.expires > now; });
        var keep = {};
        queue.forEach(function (n) { keep[n.id] = 1; });
        Object.keys(imgCache).forEach(function (k) { if (!keep[k.split(':')[0]]) { delete imgCache[k]; } });
    }

    function openApp(service, id) {
        var now = Date.now();
        if (!service) {
            if (now - appPoll < APP_ACTIVE_MS) { return 'app is open: it will pick it up'; }
            if (now - lastOpen < MIN_RELAUNCH_MS) { return 'skipped (launched less than 2 s ago)'; }
            lastOpen = now;
        }
        var body = JSON.stringify({ appId: service ? SERVICE_APP : appId() });
        try {
            var rq = http.request({
                host: VHOST, port: VPORT, path: '/apps/launch', method: 'POST', timeout: 5000,
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
            }, function (r) {
                var answer = '';
                r.on('data', function (d) { if (answer.length < 300) { answer += d; } });
                r.on('end', function () {
                    if (service) { serviceLaunch = { at: now, status: r.statusCode, body: clean(answer, 200) }; }
                    if (r.statusCode >= 400) { setStatus(id, 'failed', 'could not open the app (http ' + r.statusCode + ')'); }
                });
            });
            rq.on('error', function (e) { if (service) { serviceLaunch = { at: now, error: clean(e && e.message, 200) }; } setStatus(id, 'failed', 'could not reach Vetro'); });
            rq.setTimeout(5000);
            rq.on('timeout', function () { rq.destroy(); });
            rq.write(body);
            rq.end();
            return 'requested';
        } catch (e) { return 'error'; }
    }

    var imgCache = {}, MAX_IMG = 3000000, MAX_FETCHES = 2, MAX_WAITING = 8, FETCH_DEADLINE_MS = 10000;
    var running = [], waiting = [];
    function pump() {
        while (running.length < MAX_FETCHES && waiting.length) { var w = waiting.shift(); startFetch(w.url, w.cb); }
    }
    // assets.json (one file: the TV's installer takes at most 20 files and 512 KB per Shard) holds the two theme wallpapers (SVG text) and the symbols.
    // `symbol:<name>` is a picture shipped with the Shard (generic drawings, no brand logos): decoded from assets.json, never downloaded.
    var SYMBOL_RE = /^symbol:([a-z0-9]+(?:-[a-z0-9]+)*)$/, assetsData = null;
    function assets() { if (!assetsData) { try { assetsData = JSON.parse(fs.readFileSync(path.join(__dirname, 'assets.json'), 'utf8')); } catch (e) { assetsData = {}; } } return assetsData; }
    function builtinSymbols() { return Object.keys(assets().symbols || {}).sort(); }
    // Symbols the user adds from the panel live next to the custom sounds, outside the Shard's folder (an update keeps them).
    var CUSTOM_SYMBOL_DIR = '/home/owner/share/tmp/nc-symbols', MAX_CUSTOM_SYMBOLS = 40, MAX_SYMBOL_BYTES = 262144, MAX_SYMBOL_PX = 512;
    function symbolDir() { var d = ctx.symbols && ctx.symbols.dir; return typeof d === 'string' && /^[A-Za-z0-9_:\\\/.-]+$/.test(d) && d.charAt(0) !== '-' ? d : CUSTOM_SYMBOL_DIR; }
    function customSymbols() {
        var list = [];
        try { list = fs.readdirSync(symbolDir()); } catch (e) { return []; }
        return list.sort().map(function (f) { var m = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.png$/.exec(f); return m && m[1].length <= 40 && !has(assets().symbols || {}, m[1]) ? m[1] : ''; }).filter(Boolean).slice(0, MAX_CUSTOM_SYMBOLS);
    }
    function symbolNames() { return builtinSymbols().concat(customSymbols()).sort(); }
    function pngSize(b) { return isPng(b) && b.length > 24 ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null; }
    function symbolBuffer(name) {
        if (has(assets().symbols || {}, name)) { return Buffer.from(assets().symbols[name], 'base64'); }
        if (customSymbols().indexOf(name) < 0) { return null; }
        try { return fs.readFileSync(symbolDir() + '/' + name + '.png'); } catch (e) { return null; }
    }
    function fetchImage(url, cb) {
        var sm = SYMBOL_RE.exec(url), sy = sm ? symbolBuffer(sm[1]) : null;
        if (sm) { return setImmediate(function () { if (!isPng(sy)) { return cb('unknown symbol ' + sm[1]); } cb(null, { type: 'image/png', buf: sy }); }); }
        if (running.length >= MAX_FETCHES) {
            if (waiting.length >= MAX_WAITING) { return cb('busy: too many picture downloads'); }
            waiting.push({ url: url, cb: cb });
            return;
        }
        startFetch(url, cb);
    }
    function startFetch(url, cb) {
        var job = { reqs: [], done: false, timer: null };
        function end(e, r) {
            if (job.done) { return; }
            job.done = true;
            clearTimeout(job.timer);
            job.reqs.forEach(function (q) { try { q.destroy(); } catch (x) { } });
            running = running.filter(function (j) { return j !== job; });
            try { cb(e, r); } catch (x) { }
            pump();
        }
        job.end = end;
        running.push(job);
        job.timer = setTimeout(function () { end('timeout (10 s)'); }, FETCH_DEADLINE_MS);
        get(url, 0);
        function get(u0, hops) {
            var u = urlmod.parse(u0), lib = u.protocol === 'https:' ? https : http;
            try {
                var rq = lib.get({ host: u.hostname, port: u.port, path: u.path, headers: { 'User-Agent': 'vetro-notification-center', 'Accept': 'image/*' }, timeout: 8000 }, function (r) {
                    if (job.done) { r.resume(); return; }
                    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && hops < 3) {
                        r.resume();
                        return get(urlmod.resolve(u0, r.headers.location), hops + 1);
                    }
                    var type = str(r.headers['content-type']).split(';')[0];
                    if (r.statusCode !== 200 || !/^image\/(png|jpe?g|gif|webp|bmp)$/i.test(type)) { r.resume(); return end('not an image (http ' + r.statusCode + ' ' + type + ')'); }
                    var chunks = [], n = 0;
                    r.on('data', function (d) { n += d.length; if (n > MAX_IMG) { r.destroy(); end('image is larger than 3 MB'); } else { chunks.push(d); } });
                    r.on('end', function () { end(null, { type: type, buf: Buffer.concat(chunks) }); });
                    r.on('error', function () { end('download failed'); });
                });
                job.reqs.push(rq);
                rq.on('error', function (e) { end(str(e && e.code || e && e.message)); });
                rq.setTimeout(8000);
                rq.on('timeout', function () { end('timeout'); });
            } catch (e) { end('request failed'); }
        }
    }
    function abortFetches() {
        var w = waiting; waiting = [];
        running.slice().forEach(function (j) { j.end('stopped'); });
        w.forEach(function (x) { try { x.cb('stopped'); } catch (e) { } });
    }

    function playSound(name, volume) {
        if (typeof name !== 'string' || !rules.hasSound(name)) { return 'none'; }
        var now = Date.now();
        if (now - soundAt < SOUND_GAP_MS) { return 'skipped'; }
        soundAt = now;
        return execSound(name, volume, now);
    }
    function execSound(name, volume, now) {
        var v = Math.round(65536 * (volume >= 10 && volume <= 100 ? volume : 100) / 100 * settingsNow().soundVolume / 100 * SOUND_BOOST), job;
        try { job = ctx.execute('paplay --volume=' + v + ' ' + (has(SOUND_FILES, name) ? SOUND_DIR + SOUND_FILES[name] : customDir() + '/' + name + '.wav'), 8000); } catch (e) { soundLast = { at: now, ok: false, error: 'exec failed' }; return 'requested'; }
        if (!job || typeof job.then !== 'function') { soundLast = { at: now, ok: false, error: 'exec unavailable' }; return 'requested'; }
        job.then(function (r) {
            soundLast = r && r.exit_code ? { at: now, ok: false, error: 'paplay exit ' + r.exit_code + (r.stderr ? ': ' + str(r.stderr).slice(0, 120) : '') } : { at: now, ok: true };
        }, function (e) { soundLast = { at: now, ok: false, error: str(e && e.message).slice(0, 160) || 'exec failed' }; });
        return 'requested';
    }

    function scheduleSound(note) {
        if (Object.keys(waitingSounds).length >= MAX_WAITING_SOUNDS) { return false; }
        var entry = { timer: null, done: false, fired: false }, started = Date.now();
        var fireAt = started + Math.min(settingsNow().soundDelayMs, soundWaitMs);
        var trace = { id: note.id, mode: note.mode, plannedMs: fireAt - started, startedMs: null, seenMs: null };
        soundTrace = trace;
        function fire() { if (!entry.fired) { entry.fired = true; trace.startedMs = Date.now() - started; playSound(note.sound, note.volume); } }
        function finish() { entry.done = true; clearTimeout(entry.timer); delete waitingSounds[note.id]; }
        entry.fire = function () { fire(); finish(); };
        waitingSounds[note.id] = entry;
        function shown() { try { return has(JSON.parse(fs.readFileSync(seenFile, 'utf8')), note.id); } catch (e) { return false; } }
        function tick() {
            if (entry.done) { return; }
            var now = Date.now();
            if (note.mode === 'banner') {
                if (shown()) { trace.seenMs = now - started; fire(); return finish(); }
                if (!entry.fired && now >= fireAt) { fire(); }
                if (now - started > soundWaitMs + 3000) { return finish(); }
            } else if (now - started >= soundWaitMs) { fire(); return finish(); }
            entry.timer = setTimeout(tick, SOUND_POLL_MS);
        }
        entry.timer = setTimeout(tick, SOUND_POLL_MS);
        return true;
    }
    function cancelSounds() { Object.keys(waitingSounds).forEach(function (id) { var e = waitingSounds[id]; e.done = true; clearTimeout(e.timer); }); waitingSounds = {}; }
    function soundAvailable() { return typeof ctx.execute === 'function'; }

    function customDir() { var d = ctx.sound && ctx.sound.dir; return typeof d === 'string' && /^[A-Za-z0-9_:\\\/.-]+$/.test(d) && d.charAt(0) !== '-' ? d : CUSTOM_DIR; }
    function soundNames() { return Object.keys(rules.SOUNDS).concat(Object.keys(rules.CUSTOM)); }
    function loadCustom() {
        var list = [];
        try { list = fs.readdirSync(customDir()); } catch (e) { list = []; }
        Object.keys(rules.CUSTOM).forEach(function (k) { delete rules.CUSTOM[k]; });
        list.sort().forEach(function (f) {
            var m = /^([a-z0-9][a-z0-9-]{0,23})\.wav$/.exec(f);
            if (m && !has(SOUND_FILES, m[1]) && Object.keys(rules.CUSTOM).length < MAX_CUSTOM) { rules.CUSTOM[m[1]] = 1; }
        });
    }
    function wavInfo(b) {
        if (!b || b.length < 44 || b.length > MAX_WAV_BYTES || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') { return null; }
        var pos = 12, fmt = null, dataLen = -1, id, len;
        while (pos + 8 <= b.length) {
            id = b.toString('ascii', pos, pos + 4); len = b.readUInt32LE(pos + 4);
            if (id === 'fmt ' && len >= 16 && pos + 24 <= b.length) { fmt = { f: b.readUInt16LE(pos + 8), ch: b.readUInt16LE(pos + 10), rate: b.readUInt32LE(pos + 12), bits: b.readUInt16LE(pos + 22) }; }
            else if (id === 'data') { dataLen = Math.min(len, b.length - pos - 8); break; }
            pos += 8 + len + (len & 1);
        }
        if (!fmt || dataLen <= 0 || fmt.f !== 1 || fmt.ch < 1 || fmt.ch > 2 || fmt.bits !== 16 || fmt.rate < 8000 || fmt.rate > 48000) { return null; }
        var secs = dataLen / (fmt.rate * fmt.ch * 2);
        return secs <= MAX_WAV_SECONDS ? { seconds: Math.round(secs * 10) / 10 } : null;
    }
    function readBinary(req, res, cb, limit) {
        var chunks = [], n = 0, over = false, max = limit || MAX_WAV_BYTES;
        req.on('data', function (d) {
            if (over) { return; }
            var b = toBuf(d);
            n += b.length;
            if (n > max) { over = true; chunks = []; try { sendJson(res, 413, { error: 'request body too large' }); } catch (e) { } return; }
            chunks.push(b);
        });
        req.on('end', function () {
            if (over) { return; }
            try { cb(Buffer.concat(chunks)); } catch (e) { try { sendJson(res, 500, { error: 'internal error' }); } catch (e2) { } }
        });
    }
    function handleSoundUpload(req, res) {
        var m = /[?&]name=([^&]*)/.exec(String(req.url || '')), name = '';
        try { name = m ? decodeURIComponent(m[1]) : ''; } catch (e) { name = ''; }
        if (!CUSTOM_NAME_RE.test(name) || has(SOUND_FILES, name)) { return sendJson(res, 400, { error: 'name: 1-24 characters, a-z, 0-9 and -, and not the name of a built-in sound' }); }
        if (!has(rules.CUSTOM, name) && Object.keys(rules.CUSTOM).length >= MAX_CUSTOM) { return sendJson(res, 400, { error: 'at most ' + MAX_CUSTOM + ' own sounds: delete one first' }); }
        readBinary(req, res, function (buf) {
            var info = wavInfo(buf);
            if (!info) { return sendJson(res, 400, { error: 'not a WAV the TV can play: PCM 16 bit, mono or stereo, 8-48 kHz, at most ' + MAX_WAV_SECONDS + ' s and 1 MB' }); }
            var dir = customDir();
            try { fs.mkdirSync(dir); } catch (e) { }
            if (!putFile(dir + '/' + name + '.wav', buf)) { return sendJson(res, 500, { error: 'could not save the file' }); }
            loadCustom();
            sendJson(res, 200, { ok: true, name: name, seconds: info.seconds });
        });
    }
    function handleSymbolUpload(req, res) {
        var m = /[?&]name=([^&]*)/.exec(String(req.url || '')), name = '';
        try { name = m ? decodeURIComponent(m[1]) : ''; } catch (e) { name = ''; }
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 40 || has(assets().symbols || {}, name)) { return sendJson(res, 400, { error: 'name: 1-40 characters, a-z, 0-9 and single -, and not the name of a built-in symbol' }); }
        var have = customSymbols();
        if (have.indexOf(name) < 0 && have.length >= MAX_CUSTOM_SYMBOLS) { return sendJson(res, 400, { error: 'at most ' + MAX_CUSTOM_SYMBOLS + ' own symbols: delete one first' }); }
        readBinary(req, res, function (buf) {
            var sz = pngSize(buf);
            if (!sz || sz.w < 16 || sz.h < 16 || sz.w > MAX_SYMBOL_PX || sz.h > MAX_SYMBOL_PX) { return sendJson(res, 400, { error: 'not a PNG of 16 to ' + MAX_SYMBOL_PX + ' pixels a side, at most ' + MAX_SYMBOL_BYTES + ' bytes' }); }
            var dir = symbolDir();
            try { fs.mkdirSync(dir); } catch (e) { }
            if (!putFile(dir + '/' + name + '.png', buf)) { return sendJson(res, 500, { error: 'could not save the file' }); }
            sendJson(res, 200, { ok: true, name: name, width: sz.w, height: sz.h, use: 'symbol:' + name });
        }, MAX_SYMBOL_BYTES);
    }
    function handleSymbolDelete(req, res) {
        readBodyG(req, res, function (raw) {
            var b;
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            var name = rules.isObj(b) ? str(b.name) : '';
            if (customSymbols().indexOf(name) < 0) { return sendJson(res, 404, { error: 'no own symbol with that name (built-in ones cannot be deleted)' }); }
            try { fs.unlinkSync(symbolDir() + '/' + name + '.png'); } catch (e) { }
            sendJson(res, 200, { ok: true, deleted: name });
        });
    }
    function serveSymbol(req, res) {
        var m = /[?&]name=([^&]*)/.exec(String(req.url || '')), name = '', buf;
        try { name = m ? decodeURIComponent(m[1]) : ''; } catch (e) { name = ''; }
        buf = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ? symbolBuffer(name) : null;
        if (!buf) { return sendJson(res, 404, { error: 'no symbol with that name' }); }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': buf.length });
        res.end(buf);
    }
    function handleSoundDelete(req, res) {
        readBodyG(req, res, function (raw) {
            var b;
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            var name = rules.isObj(b) ? str(b.name) : '';
            if (!has(rules.CUSTOM, name)) { return sendJson(res, 404, { error: 'no own sound with that name' }); }
            try { fs.unlinkSync(customDir() + '/' + name + '.wav'); } catch (e) { }
            loadCustom();
            sendJson(res, 200, { ok: true, deleted: name });
        });
    }

    function overlayDir() { var d = ctx.overlay && ctx.overlay.dir; return typeof d === 'string' && /^[A-Za-z0-9_:\\\/.-]+$/.test(d) && d.charAt(0) !== '-' ? d : OVERLAY_DIR; }
    function overlayAvailable() { return typeof ctx.execute === 'function'; }
    function putFile(file, data) {
        var tmp = file + '.' + process.pid + '.' + Date.now().toString(36) + '.tmp';
        try { fs.writeFileSync(tmp, data, { mode: 420, flag: 'wx' }); fs.renameSync(tmp, file); return true; } catch (e) { try { fs.unlinkSync(tmp); } catch (e2) { } return false; }
    }
    function overlayInstall() {
        var dir = overlayDir(), dll = dir + '/ncoverlay.dll', rc = dir + '/ncoverlay.runtimeconfig.json', buf, size = -1, same = false;
        try {
            try { fs.mkdirSync(dir); } catch (e) { }
            buf = require('zlib').gunzipSync(new Buffer(fs.readFileSync(path.join(__dirname, 'overlay', 'ncoverlay.dll.b64'), 'ascii'), 'base64'));
            try { same = fs.readFileSync(dll).toString('base64') === buf.toString('base64'); } catch (e) { same = false; }
            if (!same) { if (!putFile(dll, buf)) { return ''; } }
            try { size = fs.statSync(rc).size; } catch (e) { size = -1; }
            if (size !== OVERLAY_RUNTIMECONFIG.length && !putFile(rc, OVERLAY_RUNTIMECONFIG)) { return ''; }
            return dir;
        } catch (e) { return ''; }
    }
    function isPng(b) { return b && b.length > 33 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47; }
    var lanes = sceneLib.create(), laneTimer = null, laneBusy = false, laneQuiet = 0, laneObj = {}, shownReq = {}, shownKeys = [];
    var barSecondMs = ctx.overlay && typeof ctx.overlay.secondMs === 'number' ? ctx.overlay.secondMs : 1000;
    function laneClock() { return barSecondMs > 0 ? Date.now() / barSecondMs : 0; }
    function sameSlot(a, b) { return !!b.replace && a.replace === b.replace && a.source === b.source; }
    function laneWrite() {
        var jobObj = { cmd: 'show', seconds: HELPER_LIFE_S, lanes: {} }, any = false, dir = overlayDir();
        sceneLib.LANES.forEach(function (name) { if (laneObj[name]) { jobObj.lanes[name] = laneObj[name]; any = true; } });
        if (!putFile(dir + '/job.json', JSON.stringify(jobObj) + '\n')) { return false; }
        if (any) { laneEnsure(dir); }
        return true;
    }
    function laneEnsure(dir) {
        if (laneBusy || Date.now() < laneQuiet) { return; }
        // A helper that is running but was started before the file ncoverlay.dll was last written (an update) is replaced: it would not know the new scene elements.
        var cmd = 'P=' + dir + '/pid; if [ -f $P ] && grep -q scenes /proc/$(cat $P)/cmdline 2>/dev/null && ! [ $P -ot ' + dir + '/ncoverlay.dll ]; then echo running; else ' +
            'if [ -f $P ] && grep -q scenes /proc/$(cat $P)/cmdline 2>/dev/null; then kill $(cat $P); sleep 1; fi; ' +
            '( N=; nice -n -10 true >/dev/null 2>&1 && N="nice -n -10"; DOTNET_EnableDiagnostics=0 $N dotnet ' + dir + '/ncoverlay.dll --scenes ' + dir + '/job.json >/dev/null 2>&1 & echo $! > $P ); echo started; fi';
        function done(started) { laneBusy = false; if (started) { laneQuiet = Date.now() + 6000; } }
        laneBusy = true;
        try { ctx.execute(cmd, 8000).then(function (r) { done(/started/.test(str(r && r.stdout))); }, function () { done(false); sceneLib.LANES.forEach(function (n) { if (lanes.shown[n]) { setStatus(lanes.shown[n].id, 'failed', 'the bar did not start'); } }); }); } catch (e) { done(false); }
    }
    // Warm start: the helper (the .NET start is slow, seconds on the TV) runs idle from the moment the Shard starts, so the first notice does not wait for it. Every 30 min it is looked at again (it ends after HELPER_LIFE_S).
    var warmTimer = null, warmFirst = null;
    function warmEnsure() {
        var dir;
        if (!overlayAvailable() || cfgGet().warmStart === false || sceneLib.active(lanes)) { return; }
        dir = overlayInstall();
        if (!dir) { return; }
        /* an old 'stop' job (written when the Shard stopped) would end the helper at once: always put the idle job */ if (!putFile(dir + '/job.json', JSON.stringify({ cmd: 'show', seconds: HELPER_LIFE_S, lanes: {} }) + '\n')) { return; }
        laneEnsure(dir);
    }
    function warmStart() {
        warmFirst = setTimeout(warmEnsure, 4000);
        warmTimer = setInterval(warmEnsure, 1800000);
        if (warmFirst.unref) { warmFirst.unref(); }
        if (warmTimer.unref) { warmTimer.unref(); }
    }
    function helperPerf() {
        var t, o = {}, h, m;
        if (!overlayAvailable()) { return null; }
        try {
            t = fs.readFileSync(overlayDir() + '/state.txt', 'utf8').split('\n');
            h = t[0].split(' ');
            o.pid = parseInt(h[0], 10) || 0; o.redraws = parseInt(h[1], 10) || 0; o.upS = parseInt(h[2], 10) || 0;
            (t[1] || '').split(' ').forEach(function (kv) { m = /^(\w+)=(.*)$/.exec(kv); if (m) { o[m[1]] = /^-?[0-9.]+$/.test(m[2]) ? parseFloat(m[2]) : m[2]; } });
            o.ageS = Math.round((Date.now() - fs.statSync(overlayDir() + '/state.txt').mtime.getTime()) / 1000);
            return o;
        } catch (e) { return null; }
    }
    function laneTurn(name, item) {
        var d = item.data, dir = overlayDir(), files = {}, left = 0, names = ['image', 'image2', 'image3'];
        function ready() {
            var built = d.build ? d.build(files) : { scene: item.scene }, v = built.scene && sceneLib.validate(built.scene, name);
            if (lanes.shown[name] !== item) { return; }
            if (!v || !v.ok) { delete laneObj[name]; laneWrite(); setStatus(item.id, 'failed', 'scene refused: ' + (v ? v.error : 'not built')); return; }
            // A ticker must not leave before its text has gone, whatever the sender asked for (hold 0 stays: until dismissed).
            var need = sceneLib.marqueeHold(built.scene), hold = built.scene.hold === undefined ? 12 : built.scene.hold;
            if (need && hold > 0) {
                if (d.build || hold <= need) { built.fx = built.fx || {}; built.fx.tail = 0.3; }   // the helper closes it when the text has really gone
                built.scene.hold = Math.max(hold, need);
                item.show = built.scene.hold + 1;   // + the fade out
                item.endsAt = laneClock() + item.show;
            }
            laneObj[name] = { id: item.id, images: files, scene: built.scene };
            if (d.video) { try { fs.unlinkSync(overlayDir() + '/' + VIDEO_STATE); } catch (e) { } }   // an old answer of the helper must not be taken for this scene's
            if (built.fx) { laneObj[name].fx = built.fx; }
            laneWrite();
            setStatus(item.id, 'shown');
        }
        d.urls.forEach(function (url, i) {
            if (!url) { return; }
            left += 1;
            fetchImage(url, function (err, hit) {
                var file = dir + '/' + name + '-' + (i + 1) + '.png';
                if (!err && hit && isPng(hit.buf) && putFile(file, d.darkBar ? lightOnDark(hit.buf) : hit.buf)) { files[names[i]] = file; }
                left -= 1;
                if (!left) { ready(); }
            });
        });
        if (!left) { ready(); }
    }
    // The helper plays a video in a child process; when it stops or never starts, the helper says so in video.txt ("<id> <playing|failed>") and the scene is taken off with the status `failed`.
    function videoWatch() {
        var cur = lanes.shown[VIDEO_LANE], line, parts;
        if (!cur || !cur.data.video) { return; }
        try { line = fs.readFileSync(overlayDir() + '/' + VIDEO_STATE, 'utf8').split(/\r?\n/)[0]; } catch (e) { return; }
        parts = line.split(' ');
        if (parts[0] !== cur.id || parts[1] !== 'failed') { return; }
        setStatus(cur.id, 'failed', 'the video did not play or stopped');
        sceneLib.remove(lanes, function (it) { return it.id === cur.id; });
    }
    function laneStep() {
        videoWatch();
        var changes = sceneLib.step(lanes, laneClock()), wrote = false;
        lanes.out.splice(0).forEach(function (o) { setStatus(o.id, o.why === 'queue full' ? 'dropped' : 'expired', o.why); });
        changes.forEach(function (c) {
            if (c.item) { laneTurn(c.lane, c.item); } else if (laneObj[c.lane]) { delete laneObj[c.lane]; wrote = true; }
        });
        if (wrote) { laneWrite(); }
        if (!sceneLib.active(lanes) && laneTimer) { clearInterval(laneTimer); laneTimer = null; }
    }
    function laneStop() {
        clearInterval(laneTimer); laneTimer = null;
        lanes = sceneLib.create(); laneObj = {};
        try { fs.writeFileSync(overlayDir() + '/job.json', JSON.stringify({ cmd: 'stop' }) + '\n'); } catch (e) { }
    }
    function sceneShow(note, spec) {
        if (!overlayAvailable()) { return 'unavailable'; }
        if (!overlayInstall()) { return 'error'; }
        // a high one waits for the high ones before it, so it must not expire after the usual 30 s in the queue (unless the sender set a ttl)
        var item = { id: note.id, key: note.replace ? note.source + '/' + note.replace : '', priority: note.priority, show: spec.show, ttl: Math.max(note.priority === 'high' && !note.ownTtl ? 180 : 1, (note.expires - Date.now()) / 1000 * (barSecondMs > 0 ? 1000 / barSecondMs : 1)), scene: spec.scene, data: { urls: spec.urls, build: spec.build, lane: spec.lane, source: note.source, video: !!sceneLib.videoOf(spec.scene) } };
        if (barSecondMs <= 0) { sceneLib.remove(lanes, function (it) { return it.data.lane === spec.lane; }); }
        sceneLib.offer(lanes, spec.lane, item, laneClock()).forEach(function (id) { setStatus(id, 'replaced'); });
        laneStep();
        if (barSecondMs > 0 && !laneTimer && sceneLib.active(lanes)) { laneTimer = setInterval(laneStep, Math.max(5, Math.min(250, barSecondMs / 4))); if (laneTimer.unref) { laneTimer.unref(); } }
        return lanes.shown[spec.lane] && lanes.shown[spec.lane].id === note.id ? 'requested' : 'queued';
    }
    function laneFull(note, lane) { return barSecondMs > 0 && sceneLib.isFull(lanes, lane, { priority: note.priority, key: note.replace ? note.source + '/' + note.replace : '' }); }
    function lookSpec(note) {
        var kind = note.mode === 'panel' ? 'panel' : note.mode === 'ticker' ? 'ticker' : 'glass';
        if (kind === 'ticker') {
            return { lane: 'bar', darkBar: true, show: note.duration, urls: [note.image || (note.image2 ? '' : LEVEL_SYMBOL[has(LEVEL_SYMBOL, note.level) ? note.level : 'info']), note.image2], build: function (files) {
                var s = settingsNow();
                return sceneLib.look('ticker', { title: note.title, message: note.message, color: OVERLAY_COLORS[has(OVERLAY_COLORS, note.level) ? note.level : 'info'], images: [!!files.image, !!files.image2], opacity: s.overlayOpacity, top: s.tickerPosition !== 'bottom', size: s.tickerSize, duration: note.duration });
            } };
        }
        return { lane: kind === 'panel' ? 'panel' : 'bar', show: note.duration, urls: [note.image, note.image2], build: function (files) {
            var s = settingsNow();
            return sceneLib.look(kind, { title: note.title, message: note.message, color: OVERLAY_COLORS[has(OVERLAY_COLORS, note.level) ? note.level : 'info'], images: [!!files.image, !!files.image2], highlight: note.highlight, opacity: s.overlayOpacity, motion: !!s.overlayMotion, top: s.overlayPosition === 'top', duration: note.duration });
        } };
    }

    function handleApps(res) {
        var done = false;
        function reply(list) { if (!done) { done = true; sendJson(res, 200, { apps: list }); } }
        try {
            var rq = http.get({ host: VHOST, port: VPORT, path: '/apps', timeout: 5000 }, function (r) {
                var s = '';
                r.setEncoding('utf8');
                r.on('data', function (d) { s += d; if (s.length > 3000000) { r.destroy(); reply([]); } });
                r.on('end', function () {
                    var out = [], i;
                    try {
                        var j = JSON.parse(s), list = Array.isArray(j) ? j : (j.apps || []);
                        for (i = 0; i < list.length && out.length < 250; i++) {
                            if (list[i] && list[i].show === true && /^[A-Za-z0-9._-]{1,64}$/.test(str(list[i].appId))) { out.push({ appId: str(list[i].appId), name: clean(list[i].name, 60) }); }
                        }
                    } catch (e) { out = []; }
                    reply(out);
                });
            });
            rq.on('error', function () { reply([]); });
            rq.setTimeout(5000);
            rq.on('timeout', function () { rq.destroy(); reply([]); });
        } catch (e) { reply([]); }
    }

    var serviceSeenAt = 0, postBroken = false, readBroken = false, servicePosts = [];
    function serviceHeard(r) {
        if (r.stage === 'queue-failed') { readBroken = true; }
        if (r.stage === 'queue') { readBroken = false; }
        if (r.stage !== 'posted' && r.stage !== 'post-failed') { return; }
        postBroken = r.stage === 'post-failed';
        if (!postBroken) { readBroken = false; }
        servicePosts.push({ id: r.id, ok: !postBroken });
        if (servicePosts.length > 20) { servicePosts.shift(); }
    }
    function serviceHas(id) {
        var i;
        for (i = servicePosts.length - 1; i >= 0; i--) { if (servicePosts[i].id === id) { return servicePosts[i].ok; } }
        return !postBroken && !readBroken && Date.now() - serviceSeenAt < 600000;
    }
    function cleanReport(v) {
        if (!rules.isObj(v) || !str(v.stage)) { return null; }
        var out = {};
        REPORT_TEXT.forEach(function (k) { if (has(v, k)) { out[k] = clean(v[k], 200); } });
        ['count', 'fresh'].forEach(function (k) { if (has(v, k) && num(v[k]) >= 0) { out[k] = num(v[k]); } });
        return out;
    }
    function handleServiceReport(req, res) {
        readBodyG(req, res, function (raw) {
            var r;
            try { r = cleanReport(JSON.parse(raw)); } catch (e) { r = null; }
            if (!r) { return sendJson(res, 400, { error: 'a JSON object with a stage' }); }
            r.at = serviceSeenAt = Date.now();
            serviceHeard(r);
            serviceReports.push(r);
            if (serviceReports.length > MAX_REPORTS) { serviceReports.shift(); }
            sendJson(res, 200, { ok: true });
        });
    }
    function fileReport() {
        try {
            if (fs.statSync(reportFile).size > 20000) { return null; }
            var d = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
            return { at: num(d.at) || 0, reports: (Array.isArray(d.reports) ? d.reports.slice(-MAX_REPORTS) : []).map(cleanReport).filter(Boolean) };
        } catch (e) { return null; }
    }
    function statusInfo(cb) {
        var out = { version: '', app: false, appVersion: '', service: false, pairing: 'unknown', handoff: false, sound: soundAvailable(), overlay: overlayAvailable(), screen: { ntjsAgoS: ageS(appSeen.ntjs), pollAgoS: ageS(appSeen.poll), imgAgoS: ageS(appSeen.img), from: appSeen.from, open: appPoll > 0 && Date.now() - appPoll < APP_ACTIVE_MS } }, left = 2;
        try { out.handoff = fs.existsSync(queueFile); } catch (e) { }
        out.serviceDiag = { launch: serviceLaunch, reports: serviceReports, file: fileReport() };
        out.helper = helperPerf();
        try { out.version = require('./manifest.json').version; } catch (e) { }
        function once() { var d = false; return function () { if (!d) { d = true; left -= 1; if (!left) { cb(out); } } }; }
        var d1 = once(), d2 = once();
        try {
            var rq = http.get({ host: VHOST, port: VPORT, path: '/apps', timeout: 5000 }, function (r) {
                var s = '';
                r.setEncoding('utf8');
                r.on('data', function (d) { s += d; if (s.length > 3000000) { r.destroy(); } });
                r.on('end', function () {
                    try {
                        var j = JSON.parse(s), list = Array.isArray(j) ? j : (j.apps || []), i;
                        for (i = 0; i < list.length; i++) {
                            if (list[i].appId === DEFAULT_APP) { out.app = true; out.appVersion = str(list[i].version); }
                            if (list[i].appId === SERVICE_APP) { out.service = true; }
                        }
                    } catch (e) { }
                    d1();
                });
            });
            rq.on('error', d1);
            rq.setTimeout(5000);
            rq.on('timeout', function () { rq.destroy(); });
        } catch (e) { d1(); }
        var ip = null, ifs = os.networkInterfaces(), k, j2;
        for (k in ifs) { if (ifs.hasOwnProperty(k)) { for (j2 = 0; j2 < ifs[k].length; j2++) { if (ifs[k][j2].family === 'IPv4' && !ifs[k][j2].internal && !ip) { ip = ifs[k][j2].address; } } } }
        if (!ip) { return d2(); }
        try {
            var rq2 = http.get({ host: ip, port: 8099, path: '/plugins/notification-center/api/lang', timeout: 4000 }, function (r) {
                r.resume();
                out.pairing = r.statusCode === 401 ? 'on' : r.statusCode === 200 ? 'off' : 'unknown';
                d2();
            });
            rq2.on('error', d2);
            rq2.setTimeout(4000);
            rq2.on('timeout', function () { rq2.destroy(); });
        } catch (e) { d2(); }
    }

    function serveImage(req, res) {
        var m = /[?&]id=([^&]+)/.exec(String(req.url || '')), id = '', info = /[?&]info=1(&|$)/.test(String(req.url || '')), note = null, i;
        try { id = m ? decodeURIComponent(m[1]) : ''; } catch (e) { id = ''; }
        for (i = 0; i < queue.length; i++) { if (queue[i].id === id) { note = queue[i]; } }
        var asked = /[?&]kind=(wallpaper|image2)(&|$)/.exec(String(req.url || '')), kind = asked ? asked[1] : 'image', src = note && note[kind], key = id + ':' + kind;
        if (!src) { return sendJson(res, 404, { error: 'no ' + kind + ' for that notification' }); }
        var tm = /^theme:(sport|news)$/.exec(String(src));
        if (tm) {
            var svg = assets().wallpapers && assets().wallpapers[tm[1]], buf = typeof svg === 'string' ? Buffer.from(svg, 'utf8') : null;
            if (!buf) { return sendJson(res, 404, { ok: false, error: 'theme wallpaper missing' }); }
            if (info) { return sendJson(res, 200, { ok: true, type: 'image/svg+xml', bytes: buf.length }); }
            res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': buf.length });
            return res.end(buf);
        }
        function out(hit) {
            if (info) { return sendJson(res, 200, { ok: true, type: hit.type, bytes: hit.buf.length }); }
            res.writeHead(200, { 'Content-Type': hit.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': hit.buf.length });
            res.end(hit.buf);
        }
        if (imgCache[key]) { return out(imgCache[key]); }
        fetchImage(src, function (err, hit) {
            if (err) { return sendJson(res, 502, { ok: false, error: err }); }
            imgCache[key] = hit;
            out(hit);
        });
    }

    function describe() {
        var ver = '';
        try { ver = require('./manifest.json').version; } catch (e) { }
        return {
            name: 'notification-center', version: ver, apiVersion: 1,
            features: ['category', 'status', 'ttl', 'replace', 'policy', 'image2', 'highlight', 'sourceTime', 'symbol'].concat(overlayAvailable() ? ['scene', 'show', 'dismiss', 'video'] : []),
            base: '/plugins/notification-center/api/',
            auth: 'Same as the rest of Vetro: no key with pairing off; with pairing on, other devices send "Authorization: Bearer <key>". Shards on the same TV call http://127.0.0.1:8099 and need no key.',
            enums: { level: Object.keys(LEVELS), mode: Object.keys(MODES), sound: soundNames() },
            limits: { title: MAX_TITLE, message: MAX_MESSAGE, queue: MAX_QUEUE, recent: MAX_RECENT, durationSeconds: [MIN_DURATION, MAX_DURATION], queueSeconds: [MIN_SECONDS, MAX_SECONDS], image: 'image, image2 and wallpaper: 3 MB, png/jpeg/gif/webp/bmp, http(s) URL up to 290 characters; the overlay bar draws only PNG up to 2 MB and 1024x1024, not interlaced, 8 bits per channel (grey and palette also 1, 2 or 4 bits); per download 8 s without data on a socket and 10 s in total, 3 redirects; 2 downloads at once', relaunchAfterSeconds: MIN_RELAUNCH_MS / 1000 },
            fields: {
                message: { type: 'string', required: true, max: MAX_MESSAGE, note: 'The text of the notification.' },
                title: { type: 'string', max: MAX_TITLE },
                level: { type: 'string', enum: Object.keys(LEVELS), default: 'info', note: 'Colours the card and the panel; the native banner shows the level emoji.' },
                mode: { type: 'string', enum: Object.keys(MODES), default: 'setting defaultMode (glass)', note: 'banner = native Samsung banner over the running app (no app switch); full = full-screen card; both = card and banner; overlay = the same bar as glass, kept for older senders, over the running picture, drawn by the Shard\'s own helper; glass = the same bar in glass style, sliding and fading (setting overlayMotion); panel = dark panel almost the size of the screen with large logos, over the picture, no buttons (with action it is shown as full). In overlay, glass and panel `level` colours the stripe, a PNG `image` is the left icon and a PNG `image2` the right one; overlayPosition moves the two bars. See settings bannerAsOverlay and bannerImageAsBar.' },
                duration: { type: 'integer', min: MIN_DURATION, max: MAX_DURATION, default: DEFAULT_DURATION, note: 'Seconds on screen. overlay, glass and panel without it use the setting overlayDuration (default 8).' },
                icon: { type: 'string', max: MAX_ICON, note: 'One emoji (or an emoji sequence) in front of the title; default by level. Cut at whole emoji, never in the middle of one.' },
                image: { type: 'url', note: 'http/https picture under the message on the full-screen card, or the left icon of the overlay bar (PNG), for example the logo of the home club. The Shard fetches it.' },
                image2: { type: 'url', note: 'A second http/https picture, for example the logo of the away club: next to `image` on the card, the right icon of the overlay bar (PNG). Same rules as image; `app` does not fill it.' },
                highlight: { type: 'string', enum: ['image', 'image2'], note: 'That logo fades in and out in glass and panel, for example the club that scored.' },
                scene: { type: 'object', note: 'A drawing of your own, over the picture (only where features lists scene): {v:1, area:{w,h,anchor:tl|tr|bl|br|bc|tc|cc,margin}, opacity:20-100, hold:0-3600 s (0 = until dismissed), els:[box|text|img...]}. The hub checks it with the format in `scene` below, refuses the whole request with 400 and the reason when it is not valid, and draws it; it knows nothing about its subject. `message` is still required (the log shows it, and a hub that has no scene feature shows it as a normal notification). Pictures are `image`, `image2`, `image3` (PNG URLs), used by the img elements.' },
                image3: { type: 'url', note: 'A third picture for a scene (for example a competition logo). Same rules as image; only a scene draws it.' },
                lane: { type: 'string', enum: sceneLib.LANES, default: 'bar', note: 'Where a scene goes. One scene at a time per lane: the next waits (at most ' + sceneLib.MAX_QUEUE + '), priority high goes first, the same replace key replaces. While a panel is on screen the bar and the corner are put aside.' },
                sourceTime: { type: 'integer or string', note: 'When the source published this: milliseconds, an ISO date and time, or YYYY-MM-DD. Shown before the message in TV local time. Send only what the source says, never the time of sending.' },
                app: { type: 'string', note: 'Id of an app installed on the TV (for example 9Ur5IzDKqV.TizenYouTube; GET /apps on Vetro lists them). Its icon is used as the picture when there is no image: the card shows it, the overlay bar uses it as its icon.' },
                wallpaper: { type: 'url', note: 'http/https full-screen background behind the card. The Shard fetches it. It wins over `theme`.' },
                theme: { type: 'string', enum: themeNames(), note: 'A default wallpaper for the full-screen card: sport or news (shipped with the Shard) or a theme you added (GET themes), used when the request has no `wallpaper`. A source can have its own default theme.' },
                priority: { type: 'string', enum: Object.keys(rules.PRIORITIES), default: 'normal', note: 'high = first in the queue, shown even in quiet hours and never merged as a repeat. A source can have a default priority. ntfy priority 5 is high.' },
                action: { type: 'object', note: '{app, label?}: a button on the full-screen card (modes full and both) that opens the installed app with that id; label is up to 24 characters (default Open). The card also has a Dismiss button. The bar and the Samsung banner have no buttons.' },
                seconds: { type: 'integer', min: MIN_SECONDS, max: MAX_SECONDS, default: DEFAULT_SECONDS, note: 'How long it waits in the queue (always at least duration + 20).' },
                open: { type: 'boolean', default: true, note: 'false only queues it, without launching the app or its service.' },
                sound: { type: 'string', enum: soundNames(), note: 'Plays one of the TV system sounds, or one of your own uploaded sounds (see GET sounds, custom), with the notification. Empty = no sound; one sound at most every 0.8 s. Not played for a notification held back by quiet hours or merged as a repeat.' },
                volume: { type: 'integer', min: 10, max: 100, default: 100, note: 'Volume of the sound, in percent.' },
                group: { type: 'boolean', default: true, note: 'false = never merge this notification with an identical recent one (the panel sends false for Resend and the test buttons). Merging only happens while the setting groupSeconds is above 0.' },
                category: { type: 'string', max: 24, note: 'What kind of notification it is (a-z, 0-9, _ -), for example goal, civil, weather. A source can have its own defaults per category.' },
                ttl: { type: 'integer', min: 1, max: 3600, note: 'After this many seconds it is no longer shown. It replaces seconds.' },
                replace: { type: 'string', max: 40, note: 'A key of your own (for example match-123): a new notification of the same source with it replaces the one that waits or the bar on screen.' },
                source: { type: 'string', max: 32, note: 'Who is sending (a-z, 0-9, . _ -), or the header X-NC-Source. If a profile with that name exists, its defaults (also per category) fill in what you leave out, its allow switches can overrule what you ask for, and its key, enabled flag and rate limit apply. It is only a name the sender states: without it that profile does not apply (strict refuses unknown names).' },
                key: { type: 'string', max: 64, note: 'The key of the source, when its profile has one: this field of POST notify, or the header X-NC-Key (which wins). ntfy and webhooks take the header only. Never stored with the notification.' }
            },
            scene: { version: sceneLib.LIMITS.version, limits: { bytes: sceneLib.LIMITS.bytes, elements: sceneLib.LIMITS.elements, images: sceneLib.LIMITS.images, video: sceneLib.LIMITS.video, animated: sceneLib.LIMITS.animated, textCharacters: sceneLib.LIMITS.text, marquee: { textCharacters: sceneLib.LIMITS.marqueeText, seconds: sceneLib.LIMITS.marquee, count: 1 }, screen: [sceneLib.LIMITS.screenW, sceneLib.LIMITS.screenH] }, lanes: sceneLib.LANES,
                format: 'Strict: any unknown key or value outside its limit refuses the whole scene (nothing is corrected). area {w 1-1920, h 1-1080, anchor tl|tr|bl|br|bc|tc|cc (tl), margin 0-200 (60)}; opacity 20-100 (55, backgrounds only); hold 0-3600 s (12, 0 = until dismissed; the scene fades in over 0.4 s and out over 0.8 s). els, at most 40, all x,y,w,h whole pixels inside the area: box {c rrggbb, optional c2 (second colour, top to bottom), r (corner radius 0-60), edge (bright rim)}; text {c, s 8-120 (30), v 1-64 characters, al l|c|r}; img {src image|image2|image3, at most 3}, video {src an rtsp://, http:// or https:// address of at most 200 safe characters (no spaces, quotes, # or user:password@), w 64-640, h 36-360; at most one, only in lane corner, no until or anim; the picture is live and silent, shown for as long as the scene is, and the scene is taken off with status failed if the video does not start or stops; the pipeline is fixed in the helper}. Every element may have until (0.5-3600 s: it goes), anim {t pop|bounce|slide, d 0.2-3 s, n 1-5, at 0-60 s, amp, lift, from l|r|t|b, dist 10-400, out} (d x n at most 10 s, at most 12 animated) and, for plain boxes and text, pulse {c, p 0.5-10 s, n 0.5-3600 s}.',
                examples: 'GET examples: ready-made test scenes (made-up data) and scenes that must be refused.' },
            endpoints: [
                { method: 'POST', path: 'show', summary: 'Shows again for `seconds` (1-3600) the last scene that source sent with that `replace` key (for example the interval of a match). Same checks as notify.', returns: 'as notify; 404 when there is nothing to show' },
                { method: 'POST', path: 'dismiss', summary: 'Takes the scenes of a source (all, or the one with `replace`) off the screen and out of the waiting lists. Body {source, replace?, key?}.', returns: '{ok, dismissed}' },
                { method: 'GET', path: 'examples', summary: 'Test scenes with made-up data (the panel test buttons use them) and scenes that must be refused (400).', returns: '{examples:[{name, body}], invalid:[{name, body, error}]}' },
                { method: 'POST', path: 'notify', summary: 'Send a notification (JSON body with the fields above). With quiet hours it may answer {ok, id, suppressed}; a repeat inside the grouping window answers {ok, id, merged:true, count}.', returns: '{ok, id, status: queued|shown|merged|suppressed|failed, reason, effective:{mode,sound,volume,duration}, open, sound}; 429 {error, retryAfter} when the queue is full or over the rate' },
                { method: 'GET', path: 'notify-status?id=<id>', summary: 'What happened to one of the last notifications: queued, shown, merged, suppressed, replaced, expired, dropped, rejected or failed.', returns: '{ok, id, status, reason, source, category}' },
                { method: 'POST', path: 'ntfy', summary: 'ntfy-compatible publish: body = message; headers Title, Priority (5 alert, 4 warning), Tags; or JSON {message,title,priority,tags}.', returns: '{ok, id, open}' },
                { method: 'GET', path: 'notifications', summary: 'The active queue (used by the app and its service); add ?js=1 for the script form.', returns: '{lang, notifications:[{id,title,message,level,mode,duration,icon,image,image2,wallpaper,priority:"high"|"",svc,action:{label}|null,seconds}]}; svc true = the banner service posts that banner (it reported in the last 10 minutes and did not say it failed), so the app screen must not' },
                { method: 'GET', path: 'recent', summary: 'The last 20 of the past hour, newest first, also the held back and refused ones. Older ones are deleted.', returns: '{recent:[{id,title,message,level,mode,duration,icon,image,image2,wallpaper,theme,priority,action,source,category,status,reason,sound,volume,at,count?,suppressed?}]}; action is the button label; a refused one has only id,title,message,level,source,category,status,reason,at' },
                { method: 'GET', path: 'symbols', summary: 'The symbols a request can use as image, image2 or image3 with `symbol:<name>`: the built-in ones (weather, alerts, sport, neutral crests) and the ones added from the panel. Never downloaded.', returns: '{symbols:[name], builtin:[name], custom:[name], max, use, size}' },
                { method: 'GET', path: 'symbol?name=<name>', summary: 'The PNG of one symbol (the panel shows it).', returns: 'image/png' },
                { method: 'POST', path: 'symbol-upload?name=<name>', summary: 'Add (or replace) your own symbol: the body is the PNG itself (16 to 512 pixels a side, at most 256 KB). name: 1-40 characters, a-z, 0-9 and single -, not a built-in name; at most 40 own symbols. It is kept across updates.', returns: '{ok, name, width, height, use}' },
                { method: 'POST', path: 'symbol-delete', summary: 'Delete one of your own symbols: {name}. Built-in ones cannot be deleted.', returns: '{ok, deleted}' },
                { method: 'GET', path: 'img?id=<id>[&kind=<kind>][&info=1]', summary: 'The picture of a queued notification (image, or with kind image2 or wallpaper), fetched and served by the Shard; info=1 returns {ok,type,bytes}.', returns: 'image bytes or JSON' },
                { method: 'GET', path: 'status', summary: 'Installation status: companion app, its service, Vetro pairing, Shard version.', returns: '{version, app, appVersion, service, handoff, pairing, sound, overlay, screen, serviceDiag:{launch,reports,file}, helper}; helper = measurements of the screen helper (null if none ran): {pid, redraws, upS, ageS, jobs, detectMs, firstMs, anims, fps, animMs, worstMs, mode, nice}; handoff = the queue file the banner service reads exists' },
                { method: 'POST', path: 'service-report', summary: 'Used by the banner service to say what happened (started, where it read the queue, whether the banner function exists, its error). The last 8 are in GET status, serviceDiag.', body: '{stage, ...}', returns: '{ok}' },
                { method: 'GET', path: 'lang', summary: 'Display language (en or pt).', returns: '{lang}' },
                { method: 'POST', path: 'lang', summary: 'Set the display language.', body: '{lang: "en"|"pt"}', returns: '{lang}' },
                { method: 'GET', path: 'profiles', summary: 'The sources (profiles): defaults per sender. Keys are never returned, only hasKey.', returns: '{profiles:{<source>:{enabled,icon,level,mode,duration,rate,sound,volume,theme,priority,allowSound,allowMode,allowUrgent,categories,hasKey}}, seen:{<source>:{categories,at,opened}}, max}' },
                { method: 'POST', path: 'profiles', summary: 'Create, change or delete a source.', body: '{source, icon?, level?, mode?, duration?, sound?, volume?, theme?, priority?, allowSound?, allowMode?, allowUrgent? (false = what is set here wins over the request), categories? ({name:{mode?,sound?,volume?,duration?}}), rate? (per minute, 0 = no limit), enabled?, key? ("" clears), genKey? (true returns a new key once), delete?} or {source, opened:true} (the panel opened that sender: not new any more, nothing else changes)', returns: '{ok, source, profile, key?} or {ok, source, opened}' },
                { method: 'GET', path: 'settings', summary: 'Quiet hours, grouping of repeats and strict mode.', returns: '{settings:{quiet:{enabled,from,to,allow},groupSeconds,strict,soundVolume,oneSound,bannerAsOverlay,soundDelayMs,overlayOpacity,defaultMode,bannerImageAsBar,overlayPosition:"bottom"|"top",overlayMotion,overlayDuration}}' },
                { method: 'POST', path: 'settings', summary: 'Change those settings (send only what changes).', body: '{quiet?:{enabled,from:"22:00",to:"07:00",allow:"alert"|"warn"|"none"}, groupSeconds? (0 = off), strict? (true rejects unknown sources), soundVolume? (10-100 %, the volume of every sound, default 100), oneSound? (a sound name: every notification that has a sound plays this one instead; "" = off, the default), defaultMode? (a mode: the look of a request that names none; default glass), bannerImageAsBar? (true: a banner with a picture is shown as overlay; default false), bannerAsOverlay? (true: every banner is shown as overlay; both is not changed; default false), soundDelayMs? (0-10000, how long after the request the sound starts, default 3000), overlayOpacity? (20-100 %, how opaque the background of the overlay bar is, default 88)}', returns: '{ok, settings}' },
                { method: 'GET', path: 'hooks', summary: 'The webhooks (templates that turn any JSON into a notification).', returns: '{hooks:{<name>:{title,message,level,icon,mode,duration,source,sound,volume}}, max, base}' },
                { method: 'POST', path: 'hooks', summary: 'Create, change or delete a webhook.', body: '{name, message (template), title?, level?, icon?, mode?, duration?, sound? (a sound name), volume? (10-100), source?, delete?}; templates use {{a.b.0.c}} from the posted JSON', returns: '{ok, name, hook, url}' },
                { method: 'POST', path: 'hook/<name>', summary: 'Send any JSON (up to 64 KB) to a webhook; its templates build the notification. Non-JSON bodies are available as {{text}}.', returns: 'same as notify' },
                { method: 'POST', path: 'play', summary: 'Play one of the sounds without a notification. The sound volume setting applies. Answers 429 if another sound was played less than 0.8 s ago.', body: '{sound, volume?}', returns: '{ok, sound:"requested"}' },
                { method: 'POST', path: 'sound-upload?name=<name>', summary: 'Upload one of your own sounds: the raw bytes of a WAV (PCM 16 bit, mono or stereo, 8-48 kHz, at most 10 s and 1 MB) as the body. The name is 1-24 characters of a-z, 0-9 and -, and cannot be a built-in sound; at most 12. Then use the name as `sound`.', returns: '{ok, name, seconds}' },
                { method: 'POST', path: 'sound-delete', summary: 'Delete one of your own sounds.', body: '{name}', returns: '{ok, deleted}' },
                { method: 'POST', path: 'action?id=<id>', summary: 'Used by the full-screen card when the button of a notification is pressed: launches the app that notification named in `action` (404 if that notification has no button or is gone, 429 if used less than 2 s ago).', returns: '{ok, app}' },
                { method: 'GET', path: 'themes', summary: 'The wallpaper themes: the built-in ones (sport, news) and your own (name to picture address).', returns: '{builtin:[...], custom:{name:url}, max}' },
                { method: 'POST', path: 'themes', summary: 'Add or change one of your own themes, or delete it. Its name is 1-24 characters of a-z, 0-9 and -, not a built-in name; the address is http or https; at most 12. Then send theme:"<name>" (or give a source that default).', body: '{name, url} or {name, delete:true}', returns: '{ok, name, url} or {ok, deleted}' },
                { method: 'GET', path: 'apps', summary: 'The apps shown on the TV, for the app id of an action button.', returns: '{apps:[{appId,name}]} (empty if Vetro does not answer)' },
                { method: 'GET', path: 'export[?sounds=1][&keys=1]', summary: 'The setup of this Notification Center as one JSON file (settings, sources, webhooks); sounds=1 adds your own sounds, keys=1 adds the keys of the senders (keep that file private). Load it on another TV with POST import.', returns: 'a JSON file ({format, formatVersion, shard, exportedAt, settings, sources, webhooks, sounds})' },
                { method: 'POST', path: 'import', summary: 'Load a setup file made by GET export: the settings are replaced, sources and webhooks of the same name are replaced and the others are kept, sounds are added. Everything is checked again; what cannot be used is listed in skipped.', body: 'the file, as it is', returns: '{ok, imported:{settings,sources,webhooks,sounds}, skipped:[...]}' },
                { method: 'GET', path: 'sounds', summary: 'The sounds a request can choose, whether this Shard can play sounds (exec granted), the volume and timing settings, the timing of the last banner sound (trace) and the result of the last attempt.', returns: '{sounds:[...], available, volume, delayMs, trace, last}' },
                { method: 'GET', path: 'emoji', summary: 'A short built-in emoji list (about 60) for the icon picker.', returns: '{source, groups, list}' },
                { method: 'GET', path: 'api', summary: 'This description.', returns: 'JSON' }
            ],
            docs: 'API.md in the Shard folder'
        };
    }

    function writeQueueFile() {
        var tmp = queueFile + '.' + process.pid + '.' + Date.now().toString(36) + '.tmp';
        try {
            fs.writeFileSync(tmp, JSON.stringify({ at: Date.now(), notifications: queue.map(function (n) {
                return { id: n.id, title: n.title, message: n.message, level: n.level, mode: n.mode, duration: n.duration, icon: n.icon, expires: n.expires };
            }) }), { mode: 420, flag: 'wx' });
            fs.renameSync(tmp, queueFile);
        } catch (e) {
            try { fs.unlinkSync(tmp); } catch (e2) { }
        }
    }

    function cleanIcon(v) {
        var t = str(v).replace(/[\x00-\x1f]/g, '').replace(/^\s+|\s+$/g, ''), out = '', i = 0, step, c;
        while (i < t.length) {
            c = t.charCodeAt(i);
            step = (c >= 0xD800 && c <= 0xDBFF && i + 1 < t.length) ? 2 : 1;
            if (out.length + step > MAX_ICON) { break; }
            out += t.substr(i, step);
            i += step;
        }
        if (i < t.length) {
            while (out.length && /[\u200D\uFE0F]$/.test(out)) { out = out.slice(0, -1); }
        }
        return out;
    }

    function cleanImage(u) { u = str(u).trim(); return u.length <= 48 && SYMBOL_RE.test(u) ? u : cleanUrl(u); }
    function cleanUrl(u) { u = str(u).trim(); return /^https?:\/\/[^\s"'<>]{4,290}$/.test(u) ? u : ''; }

    var NTFY_TAGS = { warning: '\u26A0\uFE0F', rotating_light: '\uD83D\uDEA8', white_check_mark: '\u2705', heavy_check_mark: '\u2714\uFE0F', tada: '\uD83C\uDF89',
        fire: '\uD83D\uDD25', soccer: '\u26BD', bell: '\uD83D\uDD14', skull: '\uD83D\uDC80', house: '\uD83C\uDFE0', package: '\uD83D\uDCE6', sunny: '\u2600\uFE0F' };
    function handleNtfy(req, res) {
        readBody(req, guard(res, function (raw) {
            var b = {}, h = req.headers || {}, j = null, i, t;
            if (/json/i.test(str(h['content-type']))) { try { j = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); } }
            if (rules.isObj(j)) { b.message = j.message; b.title = j.title; } else { b.message = raw; j = null; }
            b.title = b.title || h.title || h.t;
            var p = j ? num(j.priority) : NaN, tags;
            if (!(p >= 0)) { p = num(str(h.priority || h.p)); }
            tags = j && j.tags != null ? j.tags : (h.tags || h.ta || '');
            tags = (Array.isArray(tags) ? tags : str(tags).split(',')).slice(0, 10);
            b.level = p >= 5 ? 'alert' : p === 4 ? 'warn' : 'info';
            if (p >= 5) { b.priority = 'high'; }
            for (i = 0; i < tags.length; i++) {
                t = str(tags[i]).trim().toLowerCase();
                if (has(NTFY_TAGS, t)) {
                    b.icon = NTFY_TAGS[t];
                    if (t === 'rotating_light' || t === 'skull') { b.level = 'alert'; }
                    else if (t === 'warning' && b.level === 'info') { b.level = 'warn'; }
                    else if ((t === 'white_check_mark' || t === 'heavy_check_mark' || t === 'tada') && b.level === 'info') { b.level = 'ok'; }
                    break;
                }
            }
            b.sound = j ? j.sound : h.sound; b.volume = j ? j.volume : h.volume;
            submit(b, h, res);
        }));
    }

    function handleNotify(req, res) {
        readBody(req, guard(res, function (raw) {
            var b;
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            submit(b, req.headers || {}, res);
        }));
    }
    function handleNotifySelf(req, res) {
        readBody(req, guard(res, function (raw) {
            var b;
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            submit(b, req.headers || {}, res, undefined, true);
        }));
    }

    function handlePlay(req, res) {
        readBodyG(req, res, function (raw) {
            var b;
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            b = rules.isObj(b) ? b : {};
            if (!rules.hasSound(b.sound)) { return sendJson(res, 400, { error: 'sound must be one of: ' + soundNames().join(', ') }); }
            var st = playSound(b.sound, soundVolume(b.volume));
            sendJson(res, st === 'skipped' ? 429 : 200, st === 'skipped' ? { ok: false, error: 'too soon: one sound every 0.8 s' } : { ok: true, sound: st });
        });
    }

    function handleHook(req, res, rawName) {
        var name = rules.cleanHookName(rawName), hooks = cfgGet().hooks || {}, hook = name && has(hooks, name) ? hooks[name] : null;
        if (!hook) { return sendJson(res, 404, { error: 'no such hook' }); }
        readBody(req, guard(res, function (raw) {
            var data;
            try { data = JSON.parse(raw); } catch (e) { data = { text: raw }; }
            if (!data || typeof data !== 'object') { data = { text: raw }; }
            submit(rules.buildFromHook(hook, data), req.headers || {}, res, hook.source || name);
        }), MAX_HOOK_BODY);
    }

    function setStatus(id, status, reason) {
        var i;
        for (i = 0; i < recent.length; i++) {
            if (recent[i].id !== id) { continue; }
            if (recent[i].status !== status || recent[i].reason !== (reason || '')) { recent[i].status = status; recent[i].reason = reason || ''; saveRecent(); }
            return;
        }
    }
    function record(entry) { dropOld(); recent.unshift(entry); if (recent.length > MAX_RECENT) { recent.pop(); } saveRecent(); }
    function refuse(res, code, text, source, b, known) {
        var last = recent[0];
        if (known && !(last && last.status === 'rejected' && last.source === source && last.reason === text)) {
            seq += 1;
            record({ id: seq + '-' + Date.now().toString(36), title: clean(b.title, MAX_TITLE), message: clean(b.message, MAX_MESSAGE), level: 'info', source: source, category: rules.cleanCategory(b.category), status: 'rejected', reason: text, at: Date.now() });
        }
        if (code === 429 && res.setHeader) { res.setHeader('Retry-After', '60'); }
        sendJson(res, code, code === 429 ? { error: text, reason: text, retryAfter: 60 } : { error: text, reason: text });
        return null;
    }
    var seenAt = {};
    (function () { var sa = cfgGet().seenAt || {}, k; for (k in sa) { if (has(sa, k) && sa[k]) { seenAt[k] = sa[k]; } } })();
    function recentAt(k) {
        var i;
        for (i = 0; i < recent.length; i++) { if (recent[i].source === k && recent[i].at) { return recent[i].at; } }
        return 0;
    }
    function noteSeen(source, category) {
        if (!source) { return; }
        var now = Date.now();
        seenAt[source] = now;
        var seen = cfgGet().seen || {}, s = has(seen, source) ? seen[source] : null;
        if (!s && Object.keys(seen).length >= rules.MAX_SOURCES) { return; }
        var add = s ? (category && s.indexOf(category) < 0 && s.length < 12 ? [category] : null) : (category ? [category] : []);
        saveCfg(function (c) {
            c.seen = c.seen || {};
            c.seenAt = c.seenAt || {};
            c.seenAt[source] = now;
            if (add) { c.seen[source] = (has(c.seen, source) ? c.seen[source] : []).concat(add); }
        });
    }
    // A sender with no stored profile (no key), never opened, that has not sent anything for SEEN_TTL_DAYS is forgotten automatically.
    // An old config has no seenAt dates: they are filled with "now" on the first run, so nothing is ever removed by surprise.
    function pruneSeen() {
        saveCfg(function (c) {
            var seen = c.seen || {}, profiles = c.profiles || {}, opened = c.opened || {};
            var now = Date.now(), cutoff = now - SEEN_TTL_DAYS * 86400000, keys = Object.keys(seen), i, k, t;
            c.seenAt = c.seenAt || {};
            for (i = 0; i < keys.length; i++) {
                k = keys[i];
                if (has(profiles, k) || opened[k] === true) { continue; }
                t = c.seenAt[k] || seenAt[k] || recentAt(k);
                if (!t) { c.seenAt[k] = now; seenAt[k] = now; continue; }
                if (t <= cutoff) {
                    delete seen[k]; delete seenAt[k]; delete c.seenAt[k];
                    if (has(opened, k)) { delete opened[k]; }
                }
            }
        });
    }
    var lastSeenPrune = 0;
    function pruneSeenMaybe(force) {
        var now = Date.now();
        if (!force && now - lastSeenPrune < SEEN_PRUNE_MS) { return; }
        lastSeenPrune = now;
        pruneSeen();
    }
    function seenSources() {
        var seen = cfgGet().seen || {}, opened = cfgGet().opened || {}, list = {};
        Object.keys(seen).forEach(function (k) {
            var at = seenAt[k] || 0, i;
            for (i = 0; i < recent.length && !at; i++) { if (recent[i].source === k) { at = recent[i].at; } }
            list[k] = { categories: seen[k], at: at, opened: opened[k] === true };
        });
        return list;
    }

    function admit(b, headers, res, forcedSource, self) {
        var settings = settingsNow(), profiles = cfgGet().profiles || {};
        var source = forcedSource || rules.cleanSource(b.source || headers['x-nc-source']);
        if (self) {
            // The panel testing itself (the internal notify-self / dismiss-self routes): always its own test
            // source, never keyed, disabled or rate limited. It cannot name another source.
            source = PANEL_SOURCE;
            return { b: rules.applyProfile(b, null), source: source, settings: settings };
        }
        var profile = source && has(profiles, source) ? profiles[source] : null;
        if (settings.strict && !profile) { return refuse(res, 403, source ? 'unknown source' : 'source is required', source, b, false); }
        if (profile) {
            if (profile.enabled === false) { return refuse(res, 403, 'source is disabled', source, b, true); }
            if (profile.key && !rules.sameKey(headers['x-nc-key'] || b.key, profile.key)) { return refuse(res, 403, 'invalid key for this source', source, b, false); }
            if (!limiter(source, profile.rate, Date.now())) { return refuse(res, 429, 'rate limit for this source', source, b, true); }
        }
        return { b: rules.applyProfile(b, profile), source: source, settings: settings };
    }

    var THEME_NAME_RE = /^[a-z0-9][a-z0-9-]{0,23}$/, MAX_THEMES = 12;
    function storedThemes() { var t = cfgGet().themes; return rules.isObj(t) ? t : {}; }
    function loadThemes() {
        var t = storedThemes();
        Object.keys(rules.CUSTOM_THEMES).forEach(function (k) { delete rules.CUSTOM_THEMES[k]; });
        Object.keys(t).forEach(function (n) {
            if (THEME_NAME_RE.test(n) && !has(rules.THEMES, n) && cleanUrl(t[n]) && Object.keys(rules.CUSTOM_THEMES).length < MAX_THEMES) { rules.CUSTOM_THEMES[n] = 1; }
        });
    }
    function themeNames() { return Object.keys(rules.THEMES).concat(Object.keys(rules.CUSTOM_THEMES)); }
    function customThemes() { var t = storedThemes(), out = {}; Object.keys(rules.CUSTOM_THEMES).forEach(function (n) { out[n] = cleanUrl(t[n]); }); return out; }
    function themeWallpaper(name) {
        if (has(rules.THEMES, name)) { return 'theme:' + name; }
        return has(rules.CUSTOM_THEMES, name) ? cleanUrl(storedThemes()[name]) : '';
    }
    function handleThemes(req, res) {
        if (req.method === 'GET') { return sendJson(res, 200, { builtin: Object.keys(rules.THEMES), custom: customThemes(), max: MAX_THEMES }); }
        readBodyG(req, res, function (raw) {
            var b;
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            b = rules.isObj(b) ? b : {};
            var name = str(b.name).trim();
            if (!THEME_NAME_RE.test(name) || has(rules.THEMES, name)) { return sendJson(res, 400, { error: 'name: 1-24 characters, a-z, 0-9 and -, and not the name of a built-in theme' }); }
            if (b.delete === true) {
                if (!has(rules.CUSTOM_THEMES, name)) { return sendJson(res, 404, { error: 'no theme with that name' }); }
                saveCfg(function (c) { if (rules.isObj(c.themes)) { delete c.themes[name]; } });
                loadThemes();
                return sendJson(res, 200, { ok: true, deleted: name });
            }
            var url = cleanUrl(b.url);
            if (!url) { return sendJson(res, 400, { error: 'url must be an http or https address of a picture (up to 290 characters)' }); }
            if (!has(rules.CUSTOM_THEMES, name) && Object.keys(rules.CUSTOM_THEMES).length >= MAX_THEMES) { return sendJson(res, 400, { error: 'at most ' + MAX_THEMES + ' own themes: delete one first' }); }
            saveCfg(function (c) { c.themes = rules.isObj(c.themes) ? c.themes : {}; c.themes[name] = url; });
            loadThemes();
            sendJson(res, 200, { ok: true, name: name, url: url });
        });
    }

    var SETUP_FORMAT = 'notification-center-setup', MAX_SETUP_BYTES = 12582912;
    function handleExport(req, res) {
        var q = String(req.url || ''), withKeys = /[?&]keys=1(&|$)/.test(q), withSounds = /[?&]sounds=1(&|$)/.test(q), c = cfgGet(), ver = '';
        try { ver = require('./manifest.json').version; } catch (e) { }
        var out = { format: SETUP_FORMAT, formatVersion: 1, shard: ver, exportedAt: new Date().toISOString(), keysIncluded: withKeys, settings: settingsNow(), sources: {}, webhooks: c.hooks || {}, themes: customThemes(), sounds: {} };
        Object.keys(c.profiles || {}).forEach(function (k) {
            var p = c.profiles[k], pub = rules.publicProfile(p);
            delete pub.hasKey;
            if (withKeys && p && p.key) { pub.key = p.key; }
            out.sources[k] = pub;
        });
        if (withSounds) {
            Object.keys(rules.CUSTOM).forEach(function (n) { try { out.sounds[n] = fs.readFileSync(customDir() + '/' + n + '.wav').toString('base64'); } catch (e) { } });
        }
        var body = JSON.stringify(out, null, 1);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="notification-center-setup.json"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.end(body);
    }
    function handleImport(req, res) {
        readBinary(req, res, function (buf) {
            var d;
            try { d = JSON.parse(buf.toString('utf8')); } catch (e) { return sendJson(res, 400, { error: 'not a JSON file' }); }
            if (!rules.isObj(d) || d.format !== SETUP_FORMAT || d.formatVersion !== 1) { return sendJson(res, 400, { error: 'not a Notification Center setup file' }); }
            var skipped = [], done = { settings: false, sources: 0, webhooks: 0, sounds: 0, themes: 0 };
            function short(v) { return str(v).replace(/[^A-Za-z0-9 ._-]/g, '?').slice(0, 32); }
            if (rules.isObj(d.sounds)) {
                Object.keys(d.sounds).forEach(function (name) {
                    var wb;
                    if (!CUSTOM_NAME_RE.test(name) || has(SOUND_FILES, name) || typeof d.sounds[name] !== 'string') { skipped.push('sound ' + short(name)); return; }
                    if (!has(rules.CUSTOM, name) && Object.keys(rules.CUSTOM).length >= MAX_CUSTOM) { skipped.push('sound ' + name + ' (too many sounds)'); return; }
                    wb = new Buffer(d.sounds[name], 'base64');
                    if (!wavInfo(wb)) { skipped.push('sound ' + name + ' (not a WAV the TV can play)'); return; }
                    try { fs.mkdirSync(customDir()); } catch (e) { }
                    if (!putFile(customDir() + '/' + name + '.wav', wb)) { skipped.push('sound ' + name + ' (could not save)'); return; }
                    loadCustom(); done.sounds += 1;
                });
            }
            saveCfg(function (c) {
                if (rules.isObj(d.themes)) {
                    c.themes = rules.isObj(c.themes) ? c.themes : {};
                    Object.keys(d.themes).forEach(function (n) {
                        var u = cleanUrl(d.themes[n]);
                        if (!THEME_NAME_RE.test(n) || has(rules.THEMES, n) || !u) { skipped.push('theme ' + short(n)); return; }
                        if (!has(c.themes, n) && Object.keys(c.themes).length >= MAX_THEMES) { skipped.push('theme ' + n + ' (too many themes)'); return; }
                        c.themes[n] = u; done.themes += 1;
                    });
                }
                if (rules.isObj(d.settings)) { c.settings = rules.sanitizeSettings(d.settings, c.settings); done.settings = true; }
                var ps = c.profiles = c.profiles || {}, hs = c.hooks = c.hooks || {};
                if (rules.isObj(d.sources)) {
                    Object.keys(d.sources).forEach(function (k) {
                        var name = rules.cleanSource(k), s;
                        if (!name) { skipped.push('source ' + short(k)); return; }
                        if (!has(ps, name) && Object.keys(ps).length >= rules.MAX_SOURCES) { skipped.push('source ' + name + ' (too many sources)'); return; }
                        s = rules.sanitizeProfile(d.sources[k], cleanIcon, has(ps, name) ? ps[name] : {});
                        if (s.error) { delete s.error; }
                        ps[name] = s; done.sources += 1;
                    });
                }
                if (rules.isObj(d.webhooks)) {
                    Object.keys(d.webhooks).forEach(function (k) {
                        var name = rules.cleanHookName(k), h;
                        if (!name) { skipped.push('webhook ' + short(k)); return; }
                        if (!has(hs, name) && Object.keys(hs).length >= rules.MAX_HOOKS) { skipped.push('webhook ' + name + ' (too many webhooks)'); return; }
                        h = rules.sanitizeHook(d.webhooks[k]);
                        if (!h.message) { skipped.push('webhook ' + name + ' (no message template)'); return; }
                        hs[name] = h; done.webhooks += 1;
                    });
                }
            });
            loadThemes();
            sendJson(res, 200, { ok: true, imported: done, skipped: skipped.slice(0, 50) });
        }, MAX_SETUP_BYTES);
    }

    function enqueue(note) {
        if (note.priority === 'high') { queue.unshift(note); } else { queue.push(note); }
        while (queue.length > MAX_QUEUE) {
            var i, drop = -1;
            for (i = 0; i < queue.length; i++) { if (queue[i].priority !== 'high') { drop = i; break; } }
            setStatus(queue.splice(drop < 0 ? queue.length - 1 : drop, 1)[0].id, 'dropped', 'queue full');
        }
    }
    function cleanAction(v) {
        if (!rules.isObj(v)) { return null; }
        var app = str(v.app);
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(app)) { return null; }
        return { app: app, label: clean(v.label, 24) || 'Open' };
    }
    var lastAction = 0;
    function handleAction(req, res) {
        var m = /[?&]id=([^&]+)/.exec(String(req.url || '')), id = '', note = null, i;
        try { id = m ? decodeURIComponent(m[1]) : ''; } catch (e) { id = ''; }
        for (i = 0; i < queue.length; i++) { if (queue[i].id === id) { note = queue[i]; } }
        if (!note || !note.action) { return sendJson(res, 404, { ok: false, error: 'no button for that notification' }); }
        var now = Date.now();
        if (now - lastAction < MIN_RELAUNCH_MS) { return sendJson(res, 429, { ok: false, error: 'too soon' }); }
        lastAction = now;
        var body = JSON.stringify({ appId: note.action.app });
        try {
            var rq = http.request({ host: VHOST, port: VPORT, path: '/apps/launch', method: 'POST', timeout: 5000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, function (r) { r.resume(); });
            rq.on('error', function () { });
            rq.setTimeout(5000);
            rq.on('timeout', function () { rq.destroy(); });
            rq.write(body);
            rq.end();
        } catch (e) { return sendJson(res, 502, { ok: false, error: 'could not reach Vetro' }); }
        sendJson(res, 200, { ok: true, app: note.action.app });
    }

    function sourceStamp(v) {
        var day = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null, d, now = new Date();
        function two(n) { return (n < 10 ? '0' : '') + n; }
        if (day) { d = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])); } else if (typeof v === 'number' && v > 1e11) { d = new Date(v); } else if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) { d = new Date(v); } else { return ''; }
        if (isNaN(d.getTime())) { return ''; }
        var date = two(d.getDate()) + '/' + two(d.getMonth() + 1), time = two(d.getHours()) + ':' + two(d.getMinutes()), age = now.getTime() - d.getTime(), mins = Math.floor(age / 60000);
        // A time of day becomes its age ("h\u00E1 3 h"): it reads at a glance. A bare date, or a time in the future, keeps the clock form.
        if (!day && age >= 0) { return '\uD83D\uDD52 ' + (mins < 1 ? 'agora' : mins < 60 ? 'h\u00E1 ' + mins + ' min' : mins < 1440 ? 'h\u00E1 ' + Math.floor(mins / 60) + ' h' : 'h\u00E1 ' + Math.floor(mins / 1440) + ' d'); }
        return '\uD83D\uDD52 ' + (day ? date : (d.toDateString() === now.toDateString() ? time : date + ' ' + time));
    }

    function rememberScene(source, replace, b) {
        var k = source + '/' + replace, copy = JSON.parse(JSON.stringify(b));
        delete copy.key; delete copy.seconds;
        if (!has(shownReq, k)) { shownKeys.push(k); if (shownKeys.length > MAX_SHOWN) { delete shownReq[shownKeys.shift()]; } }
        shownReq[k] = copy;
    }
    function handleShow(req, res) {
        readBodyG(req, res, function (raw) {
            var b, adm, k, again, secs;
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            b = rules.isObj(b) ? b : {};
            adm = admit(b, req.headers || {}, res);
            if (!adm) { return; }
            k = adm.source + '/' + clean(b.replace, 40);
            if (!clean(b.replace, 40) || !has(shownReq, k)) { return sendJson(res, 404, { error: 'no scene to show for that source and replace key' }); }
            secs = num(b.seconds);
            if (!(secs >= 1) || secs > 3600) { return sendJson(res, 400, { error: 'seconds must be 1-3600' }); }
            again = JSON.parse(JSON.stringify(shownReq[k]));
            again.scene.hold = Math.round(secs);
            again.group = false;
            submit(again, req.headers || {}, res, adm.source);
        });
    }
    function handleDismiss(req, res, self) {
        readBodyG(req, res, function (raw) {
            var b, adm, key, ids, gone = [];
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            b = rules.isObj(b) ? b : {};
            adm = admit(b, req.headers || {}, res, undefined, self);
            if (!adm) { return; }
            if (!adm.source) { return sendJson(res, 400, { error: 'source is required' }); }
            key = clean(b.replace, 40) ? adm.source + '/' + clean(b.replace, 40) : '';
            ids = sceneLib.remove(lanes, function (it) { return key ? it.key === key : it.data.source === adm.source; });
            queue = queue.filter(function (n) { if (n.source === adm.source && (!key || sameSlot(n, { replace: clean(b.replace, 40), source: adm.source }))) { ids.push(n.id); return false; } return true; });
            ids.forEach(function (id) { setStatus(id, 'dismissed'); gone.push(id); });
            writeQueueFile();
            laneStep();
            sendJson(res, 200, { ok: true, dismissed: gone.length });
        });
    }

    function submit(b, headers, res, forcedSource, self) {
        b = rules.isObj(b) ? b : {};
        {
            var adm = admit(b, headers, res, forcedSource, self);
            if (!adm) { return; }
            b = adm.b;
            var settings = adm.settings, source = adm.source;
            var message = clean(b.message, MAX_MESSAGE);
            if (!message) { return sendJson(res, 400, { error: 'message is required' }); }
            var secs = num(b.seconds);
            if (!(secs >= MIN_SECONDS)) { secs = DEFAULT_SECONDS; }
            if (secs > MAX_SECONDS) { secs = MAX_SECONDS; }
            var image = cleanImage(b.image) || appIconUrl(b.app), image2 = cleanImage(b.image2);
            var useScene = b.scene !== undefined && b.scene !== null && overlayAvailable(), laneIn = 'bar', holdIn = 0, check;
            if (useScene) {
                if (b.lane !== undefined && !has(LANE_SET, b.lane)) { return refuse(res, 400, 'lane must be bar, corner or panel', source, b, true); }
                laneIn = has(LANE_SET, b.lane) ? b.lane : 'bar';
                check = sceneLib.validate(b.scene, laneIn);
                if (!check.ok) { return refuse(res, 400, 'scene refused: ' + check.error, source, b, true); }
                holdIn = b.scene.hold === undefined ? 12 : b.scene.hold;
            }
            var mode = has(MODES, b.mode) ? b.mode : settings.defaultMode;
            if (!has(MODES, b.mode) && has(BARS, mode) && !overlayAvailable()) { mode = 'banner'; }
            if (mode === 'panel' && cleanAction(b.action)) { mode = 'full'; }
            if (mode === 'banner' && overlayAvailable() && (settings.bannerAsOverlay || (settings.bannerImageAsBar && (image || image2) && overlayInstall()))) { mode = 'overlay'; }
            if (useScene) { mode = 'scene'; }
            var dur = num(b.duration);
            if (!(dur >= MIN_DURATION)) { dur = has(BARS, mode) ? settings.overlayDuration : DEFAULT_DURATION; }
            if (dur > MAX_DURATION) { dur = MAX_DURATION; }
            if (useScene) { dur = holdIn > 0 && holdIn < MAX_DURATION ? holdIn : MAX_DURATION; }
            if (secs < dur + 20) { secs = dur + 20; }
            var ttl = num(b.ttl);
            if (ttl >= 1) { secs = ttl > 3600 ? 3600 : ttl; }
            var category = rules.cleanCategory(b.category), stamp = sourceStamp(b.sourceTime);
            noteSeen(source, category);
            prune();
            seq += 1;
            var note = {
                id: seq + '-' + Date.now().toString(36),
                title: clean(b.title, MAX_TITLE),
                icon: cleanIcon(b.icon),
                image: image,
                image2: image2,
                highlight: b.highlight === 'image' || b.highlight === 'image2' ? b.highlight : '',
                wallpaper: cleanUrl(b.wallpaper) || themeWallpaper(b.theme),
                theme: rules.hasTheme(b.theme) ? b.theme : '',
                priority: b.priority === 'high' ? 'high' : '',
                action: cleanAction(b.action),
                message: stamp ? (stamp + ' · ' + message).slice(0, MAX_MESSAGE) : message,
                level: has(LEVELS, b.level) ? b.level : 'info',
                mode: mode,
                duration: dur,
                source: source,
                category: category,
                replace: clean(b.replace, 40),
                sound: !rules.hasSound(b.sound) ? '' : (rules.hasSound(settings.oneSound) ? settings.oneSound : b.sound),
                volume: soundVolume(b.volume),
                expires: Date.now() + secs * 1000, ownTtl: ttl >= 1
            };
            var entry = { id: note.id, title: note.title, message: note.message, level: note.level, mode: note.mode, duration: note.duration, icon: note.icon, image: note.image, image2: note.image2, highlight: note.highlight, wallpaper: note.wallpaper, theme: note.theme, priority: note.priority, action: note.action ? note.action.label : '', source: source, category: category, status: 'queued', reason: '', sound: note.sound, volume: note.volume, at: Date.now() };
            var effective = { mode: note.mode, sound: note.sound, volume: note.volume || 100, duration: note.duration };
            if (stamp) { entry.message = message; entry.sourceTime = b.sourceTime; entry.stamp = stamp; }
            if (note.priority !== 'high' && rules.isQuiet(settings, note.level, new Date())) {
                entry.suppressed = true; entry.status = 'suppressed'; entry.reason = 'quiet hours';
                record(entry);
                return sendJson(res, 200, { ok: true, id: note.id, status: 'suppressed', reason: 'quiet hours', suppressed: 'quiet hours', effective: effective });
            }
            var isOverlay = has(BARS, note.mode), spec = null;
            if (isOverlay) { spec = useScene ? { lane: laneIn, show: holdIn > 0 ? holdIn + 1 : 0, scene: b.scene, urls: [image, image2, cleanImage(b.image3)], build: null } : lookSpec(note); }
            if (isOverlay ? laneFull(note, spec.lane) : (note.priority !== 'high' && queue.length >= MAX_QUEUE && queue.every(function (n) { return n.priority === 'high'; }))) {
                entry.status = 'rejected'; entry.reason = 'queue full';
                record(entry);
                if (res.setHeader) { res.setHeader('Retry-After', '10'); }
                return sendJson(res, 429, { ok: false, id: note.id, error: 'queue full', reason: 'queue full', retryAfter: 10 });
            }
            if (settings.groupSeconds && b.group !== false && !note.replace && note.priority !== 'high') {
                var sig = [source, note.title, note.message, note.level].join(String.fromCharCode(1)), nowMs = Date.now(), g = has(groups, sig) ? groups[sig] : null, r;
                if (g && nowMs - g.at < settings.groupSeconds * 1000) {
                    g.count += 1;
                    for (r = 0; r < recent.length; r++) { if (recent[r].id === g.id) { recent[r].count = g.count; } }
                    saveRecent();
                    return sendJson(res, 200, { ok: true, id: g.id, status: 'merged', reason: 'repeat', merged: true, count: g.count, effective: effective });
                }
                groups[sig] = { at: nowMs, id: note.id, count: 1 };
                pruneGroups(nowMs, settings.groupSeconds * 1000);
            }
            record(entry);
            if (useScene && note.replace) { rememberScene(source, note.replace, b); }
            if (!isOverlay) {
                if (note.replace) { queue = queue.filter(function (n) { if (sameSlot(n, note)) { setStatus(n.id, 'replaced'); return false; } return true; }); }
                enqueue(note);
                writeQueueFile();
            }
            var opened = b.open === false ? 'not requested' : (isOverlay ? sceneShow(note, spec) : openApp(note.mode === 'banner', note.id));
            if (isOverlay && (opened === 'error' || opened === 'unavailable')) { setStatus(note.id, 'failed', 'the bar is not available'); }
            var soundState = 'none';
            if (note.sound) {
                if (b.open === false || soundWaitMs <= 0 || isOverlay) { soundState = playSound(note.sound, note.volume); } else { soundState = scheduleSound(note) ? 'requested' : 'skipped'; }
            }
            var status = entry.status === 'failed' ? 'failed' : (isOverlay && opened === 'requested' ? 'shown' : 'queued');
            sendJson(res, 200, { ok: true, id: note.id, status: status, reason: entry.reason, effective: effective, open: opened, sound: soundState });
        }
    }

    function saveCfg(mut) { var c = cfgGet(); mut(c); ctx.config.set(c); }
    function handleProfiles(req, res) {
        if (req.method === 'GET') {
            pruneSeenMaybe(false);
            var out = {}, ps = cfgGet().profiles || {};
            Object.keys(ps).forEach(function (k) { out[k] = rules.publicProfile(ps[k]); });
            return sendJson(res, 200, { profiles: out, seen: seenSources(), max: rules.MAX_SOURCES });
        }
        readBodyG(req, res, function (raw) {
            var b, source, ps, p, genKey = '';
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            source = rules.cleanSource(b && b.source);
            if (!source) { return sendJson(res, 400, { error: 'source must be 1-32 characters: a-z, 0-9, . _ -' }); }
            ps = cfgGet().profiles || {};
            if (b.delete === true) { saveCfg(function (c) { c.profiles = c.profiles || {}; delete c.profiles[source]; if (c.seen) { delete c.seen[source]; } if (c.opened) { delete c.opened[source]; } if (c.seenAt) { delete c.seenAt[source]; } }); delete seenAt[source]; return sendJson(res, 200, { ok: true, deleted: source }); }
            if (b.opened === true) {
                var known = has(cfgGet().seen || {}, source);
                if (known && !has(cfgGet().opened || {}, source)) { saveCfg(function (c) { c.opened = c.opened || {}; c.opened[source] = true; }); }
                return sendJson(res, 200, { ok: true, source: source, opened: known });
            }
            if (!has(ps, source) && Object.keys(ps).length >= rules.MAX_SOURCES) { return sendJson(res, 400, { error: 'at most ' + rules.MAX_SOURCES + ' sources' }); }
            if (b.genKey === true) { genKey = require('crypto').randomBytes(16).toString('hex'); b.key = genKey; }
            p = rules.sanitizeProfile(b, cleanIcon, has(ps, source) ? ps[source] : null);
            if (p.error) { return sendJson(res, 400, { error: p.error }); }
            saveCfg(function (c) { c.profiles = c.profiles || {}; c.profiles[source] = p; });
            sendJson(res, 200, genKey ? { ok: true, source: source, profile: rules.publicProfile(p), key: genKey } : { ok: true, source: source, profile: rules.publicProfile(p) });
        });
    }
    function handleSettings(req, res) {
        if (req.method === 'GET') { return sendJson(res, 200, { settings: settingsNow() }); }
        readBodyG(req, res, function (raw) {
            var b;
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            var s = rules.sanitizeSettings(b && b.settings || b, settingsNow());
            saveCfg(function (c) { c.settings = s; });
            sendJson(res, 200, { ok: true, settings: s });
        });
    }
    function handleHooks(req, res) {
        if (req.method === 'GET') { return sendJson(res, 200, { hooks: cfgGet().hooks || {}, max: rules.MAX_HOOKS, base: 'hook/<name>' }); }
        readBodyG(req, res, function (raw) {
            var b, name, hs;
            try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
            name = rules.cleanHookName(b && b.name);
            if (!name) { return sendJson(res, 400, { error: 'name must be 1-24 characters: a-z, 0-9, -' }); }
            hs = cfgGet().hooks || {};
            if (b.delete === true) { saveCfg(function (c) { c.hooks = c.hooks || {}; delete c.hooks[name]; }); return sendJson(res, 200, { ok: true, deleted: name }); }
            if (!has(hs, name) && Object.keys(hs).length >= rules.MAX_HOOKS) { return sendJson(res, 400, { error: 'at most ' + rules.MAX_HOOKS + ' hooks' }); }
            var h = rules.sanitizeHook(b);
            if (!h.message) { return sendJson(res, 400, { error: 'message template is required' }); }
            saveCfg(function (c) { c.hooks = c.hooks || {}; c.hooks[name] = h; });
            sendJson(res, 200, { ok: true, name: name, hook: h, url: 'hook/' + name });
        });
    }

    function sendFile(res, name, type) {
        fs.readFile(path.join(__dirname, name), 'utf8', function (err, text) {
            if (err) { return sendJson(res, 500, { error: name + ' is missing' }); }
            send(res, 200, type, text);
        });
    }

    return {
        start: function () { loadCustom(); loadThemes(); pruneSeenMaybe(true); warmStart(); },
        stop: function () { clearInterval(warmTimer); clearTimeout(warmFirst); warmTimer = warmFirst = null; abortFetches(); cancelSounds(); laneStop(); queue = []; writeQueueFile(); },
        status: function () { prune(); return { queued: queue.length, appId: appId() }; },
        route: function (req, res, sub) {
            sub = String(sub || '').split('?')[0].replace(/^\/+|\/+$/g, '');
            try {
            if (sub === 'ui' && req.method === 'GET') { sendFile(res, 'ui.html', 'text/html; charset=utf-8'); return true; }
            if (sub === 'api' && req.method === 'GET') { sendJson(res, 200, describe()); return true; }
            if (sub === 'status' && req.method === 'GET') { statusInfo(function (o) { sendJson(res, 200, o); }); return true; }
            if (sub === 'service-report' && req.method === 'POST') { handleServiceReport(req, res); return true; }
            if (sub === 'symbols' && req.method === 'GET') { sendJson(res, 200, { symbols: symbolNames(), builtin: builtinSymbols(), custom: customSymbols(), max: MAX_CUSTOM_SYMBOLS, use: 'symbol:<name> in image, image2 or image3', size: 80 }); return true; }
            if (sub === 'symbol' && req.method === 'GET') { serveSymbol(req, res); return true; }
            if (sub === 'symbol-upload' && req.method === 'POST') { handleSymbolUpload(req, res); return true; }
            if (sub === 'symbol-delete' && req.method === 'POST') { handleSymbolDelete(req, res); return true; }
            if (sub === 'img' && req.method === 'GET') { mark('img', req); serveImage(req, res); return true; }
            if (sub === 'ntfy' && req.method === 'POST') { handleNtfy(req, res); return true; }
            if (sub === 'play' && req.method === 'POST') { handlePlay(req, res); return true; }
            if (sub === 'themes' && (req.method === 'GET' || req.method === 'POST')) { handleThemes(req, res); return true; }
            if (sub === 'action' && req.method === 'POST') { handleAction(req, res); return true; }
            if (sub === 'apps' && req.method === 'GET') { handleApps(res); return true; }
            if (sub === 'export' && req.method === 'GET') { handleExport(req, res); return true; }
            if (sub === 'import' && req.method === 'POST') { handleImport(req, res); return true; }
            if (sub === 'sound-upload' && req.method === 'POST') { handleSoundUpload(req, res); return true; }
            if (sub === 'sound-delete' && req.method === 'POST') { handleSoundDelete(req, res); return true; }
            if (sub === 'sounds' && req.method === 'GET') { sendJson(res, 200, { sounds: soundNames(), custom: Object.keys(rules.CUSTOM), available: soundAvailable(), volume: settingsNow().soundVolume, delayMs: settingsNow().soundDelayMs, trace: soundTrace, last: soundLast }); return true; }
            if (sub === 'profiles' && (req.method === 'GET' || req.method === 'POST')) { handleProfiles(req, res); return true; }
            if (sub === 'settings' && (req.method === 'GET' || req.method === 'POST')) { handleSettings(req, res); return true; }
            if (sub === 'hooks' && (req.method === 'GET' || req.method === 'POST')) { handleHooks(req, res); return true; }
            if (/^hook\/[^\/]+$/.test(sub) && req.method === 'POST') { handleHook(req, res, sub.slice(5)); return true; }
            if (sub === 'emoji' && req.method === 'GET') { sendJson(res, 200, { source: 'A short built-in list (the full Unicode list is not in this version)', groups: EMOJI_GROUPS, list: EMOJI_LIST }); return true; }
            if (sub === 'nt.js' && req.method === 'GET') { mark('ntjs', req); sendFile(res, 'nt.js', 'application/javascript; charset=utf-8'); return true; }
            if (sub === 'notify' && req.method === 'POST') { handleNotify(req, res); return true; }
            if (sub === 'examples' && req.method === 'GET') { sendFile(res, 'examples.json', 'application/json; charset=utf-8'); return true; }
            if (sub === 'show' && req.method === 'POST') { handleShow(req, res); return true; }
            if (sub === 'dismiss' && req.method === 'POST') { handleDismiss(req, res); return true; }
            if (sub === 'notify-self' && req.method === 'POST') { handleNotifySelf(req, res); return true; }
            if (sub === 'dismiss-self' && req.method === 'POST') { handleDismiss(req, res, true); return true; }
            if (sub === 'notifications' && req.method === 'GET') {
                if (/[?&]src=app(&|$)/.test(String(req.url || ''))) {
                    mark('poll', req);
                    queue.forEach(function (n) { if (n.mode !== 'banner') { setStatus(n.id, 'shown'); } });
                    appPoll = /[?&]bye=1(&|$)/.test(String(req.url || '')) ? 0 : Date.now();
                    if (appPoll) { queue.forEach(function (n) { if (n.mode !== 'banner' && has(waitingSounds, n.id)) { waitingSounds[n.id].fire(); } }); }
                }
                prune();
                var now = Date.now();
                var out = { lang: getLang(), notifications: queue.map(function (n) {
                    return { id: n.id, title: n.title, message: n.message, level: n.level, mode: n.mode, duration: n.duration, icon: n.icon, image: n.image, image2: n.image2, wallpaper: n.wallpaper, priority: n.priority, svc: n.mode === 'banner' && serviceHas(n.id), action: n.action ? { label: n.action.label } : null, seconds: Math.ceil((n.expires - now) / 1000) };
                }) };
                if (wantsScript(req)) { sendScript(res, out); } else { sendJson(res, 200, out); }
                return true;
            }
            if (sub === 'lang' && req.method === 'GET') { sendJson(res, 200, { lang: getLang() }); return true; }
            if (sub === 'lang' && req.method === 'POST') {
                readBodyG(req, res, function (raw) {
                    var b;
                    try { b = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
                    if (!b || (b.lang !== 'en' && b.lang !== 'pt')) { return sendJson(res, 400, { error: 'lang must be en or pt' }); }
                    var c = ctx.config.get() || {};
                    c.lang = b.lang;
                    ctx.config.set(c);
                    sendJson(res, 200, { lang: b.lang });
                });
                return true;
            }
            if (sub === 'notify-status' && req.method === 'GET') {
                dropOld();
                var want = /[?&]id=([0-9a-z-]+)/.exec(String(req.url || '')), found = want ? recent.filter(function (r) { return r.id === want[1]; })[0] : null;
                sendJson(res, found ? 200 : 404, found ? { ok: true, id: found.id, status: found.status || 'queued', reason: found.reason || '', source: found.source || '', category: found.category || '' } : { ok: false, error: 'unknown id (only the last ' + MAX_RECENT + ' are kept)' });
                return true;
            }
            if (sub === 'recent' && req.method === 'GET') { dropOld(); sendJson(res, 200, { recent: recent }); return true; }
            return false;
            } catch (e) { try { sendJson(res, 500, { error: 'internal error' }); } catch (e2) { } return true; }
        }
    };
};
module.exports.lightOnDark = lightOnDark;
