'use strict';
// Scenes for the screen helper (overlay/): the format and its strict checker, the lanes (what is on screen, what waits), and the two built-in looks (glass bar, panel).
// The hub knows no subject: a scene is boxes, text and up to three pictures that a Shard describes; the hub checks it, queues it and has the helper draw it. ES5.
// A scene may also hold one live video (element `video`, only in the corner lane): the helper plays the URL in the rectangle; the pipeline is fixed in the helper, the scene gives only the address and the size.
// Format v1 (at most 4096 bytes), strict: an unknown key, a wrong type or a value outside its limit refuses the whole scene (nothing is corrected).
var LIMITS = { version: 1, animated: 12, elements: 40, images: 3, bytes: 4096, text: 64, marqueeText: 300, marquee: 60, screenW: 1920, screenH: 1080, margin: 200, video: { lane: 'corner', count: 1, minW: 64, maxW: 640, minH: 36, maxH: 360, url: 200 } };
var ANCHORS = ['tl', 'tr', 'bl', 'br', 'bc', 'tc', 'cc'], ALIGNS = ['l', 'c', 'r'], SRCS = ['image', 'image2', 'image3'], LANE_NAMES = ['bar', 'corner', 'panel'];

function isInt(v, lo, hi) { return typeof v === 'number' && v % 1 === 0 && v >= lo && v <= hi; }
function isNum(v, lo, hi) { return typeof v === 'number' && v === v && v >= lo && v <= hi; }
function isHex(v) { return typeof v === 'string' && /^[0-9a-fA-F]{6}$/.test(v); }
function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
// rtsp://, http:// or https:// and only characters that cannot mean anything to a shell or to a pipeline description (no space, quote, ! ; | & at the host, no user:password@, no #).
function videoUrl(v) { return typeof v === 'string' && v.length <= LIMITS.video.url && /^(rtsp|https?):\/\/[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]{1,5})?(\/[A-Za-z0-9._~\/%+,=-]*)?(\?[A-Za-z0-9._~\/%+,=&-]*)?$/.test(v); }
function videoOf(scene) { var i; if (scene && Array.isArray(scene.els)) { for (i = 0; i < scene.els.length; i += 1) { if (scene.els[i] && scene.els[i].t === 'video') { return scene.els[i]; } } } return null; }
function only(o, keys) { var k; for (k in o) { if (Object.prototype.hasOwnProperty.call(o, k) && keys.indexOf(k) < 0) { return k; } } return ''; }

// What a marquee lasts, estimated from the text length (0.55 em a character, as the helper does before it has measured): (text + w + gap) / v x n. The helper cuts it at LIMITS.marquee seconds anyway.
function marqueeSeconds(e) { var a = e.anim; return (e.v.length * (e.s === undefined ? 30 : e.s) * 0.55 + e.w + (a.gap === undefined ? 80 : a.gap)) / (a.v === undefined ? 120 : a.v) * (a.n === undefined ? 1 : a.n); }

// How long a scene with a marquee has to stay so that the text finishes its run (0 = no marquee). Only the helper knows the real width, so the width here is a generous 0.65 em a character:
// at + the laps (the last one without its gap) + 1 s for the fade out, at most LIMITS.marquee.
var TEXT_EM = 0.65;
function marqueeHold(scene) {
    var els = scene && Array.isArray(scene.els) ? scene.els : [], i, e, a, v, run, lap;
    for (i = 0; i < els.length; i += 1) {
        e = els[i]; a = e && e.anim;
        if (!a || a.t !== 'marquee') { continue; }
        v = a.v === undefined ? 120 : a.v;
        run = (e.v.length * (e.s === undefined ? 30 : e.s) * TEXT_EM + e.w) / v;
        lap = run + (a.gap === undefined ? 80 : a.gap) / v;
        return Math.min(LIMITS.marquee, Math.ceil((a.at || 0) + lap * ((a.n || 1) - 1) + run + 1));
    }
    return 0;
}

function anim(a, t) {
    var k, kind;
    if (!isObj(a)) { return 'anim must be an object'; }
    kind = a.t;
    if (kind !== 'pop' && kind !== 'slide' && kind !== 'bounce' && kind !== 'marquee') { return 'anim.t must be pop, slide, bounce or marquee'; }
    if (kind === 'marquee') {
        if (t !== 'text') { return 'marquee is for text only'; }
        if ((k = only(a, ['t', 'v', 'gap', 'n', 'at']))) { return 'anim.' + k; }
        if (a.v !== undefined && !isNum(a.v, 40, 400)) { return 'anim.v'; }
        if (a.gap !== undefined && !isNum(a.gap, 0, 400)) { return 'anim.gap'; }
        if (a.n !== undefined && !isInt(a.n, 1, 5)) { return 'anim.n'; }
        if (a.at !== undefined && !isNum(a.at, 0, 60)) { return 'anim.at'; }
        return '';
    }
    if (kind === 'pop' && t === 'text') { return 'pop is not for text'; }
    if ((k = only(a, kind === 'slide' ? ['t', 'd', 'at', 'from', 'dist', 'out'] : kind === 'pop' ? ['t', 'd', 'at', 'n', 'amp', 'lift'] : ['t', 'd', 'at', 'n', 'amp']))) { return 'anim.' + k; }
    if (a.lift !== undefined && !isNum(a.lift, 0, 60)) { return 'anim.lift'; }
    if (a.out !== undefined && typeof a.out !== 'boolean') { return 'anim.out'; }
    if (a.d !== undefined && !isNum(a.d, 0.2, 3)) { return 'anim.d'; }
    if (a.at !== undefined && !isNum(a.at, 0, 60)) { return 'anim.at'; }
    if (a.n !== undefined && !isInt(a.n, 1, 5)) { return 'anim.n'; }
    if (a.amp !== undefined && !(kind === 'pop' ? isNum(a.amp, 1.05, 2) : isNum(a.amp, 4, 100))) { return 'anim.amp'; }
    if (a.from !== undefined && ['l', 'r', 't', 'b'].indexOf(a.from) < 0) { return 'anim.from'; }
    if (a.dist !== undefined && !isNum(a.dist, 10, 400)) { return 'anim.dist'; }
    if ((a.d === undefined ? 0.6 : a.d) * (a.n === undefined ? 1 : a.n) > 10) { return 'anim longer than 10 s'; }
    return '';
}

function element(e, area, state, lane) {
    var k, t, marquee;
    if (!isObj(e)) { return 'must be an object'; }
    t = e.t;
    if (t !== 'box' && t !== 'text' && t !== 'img' && t !== 'video') { return 't must be box, text, img or video'; }
    k = only(e, t === 'box' ? ['t', 'x', 'y', 'w', 'h', 'c', 'c2', 'r', 'edge', 'until', 'pulse', 'anim'] : t === 'text' ? ['t', 'x', 'y', 'w', 'h', 'c', 's', 'v', 'al', 'until', 'pulse', 'anim'] : t === 'video' ? ['t', 'x', 'y', 'w', 'h', 'src'] : ['t', 'x', 'y', 'w', 'h', 'src', 'until', 'anim']);
    if (k) { return 'unknown key ' + k; }
    if (!isInt(e.x, 0, LIMITS.screenW)) { return 'x'; }
    if (!isInt(e.y, 0, LIMITS.screenH)) { return 'y'; }
    if (!isInt(e.w, 1, LIMITS.screenW)) { return 'w'; }
    if (!isInt(e.h, 1, LIMITS.screenH)) { return 'h'; }
    if (e.x + e.w > area.w || e.y + e.h > area.h) { return 'outside the area'; }
    if (t !== 'img' && t !== 'video' && !isHex(e.c)) { return 'c must be 6 hex digits'; }
    if (e.c2 !== undefined && !isHex(e.c2)) { return 'c2 must be 6 hex digits'; }
    if (e.edge !== undefined && !isHex(e.edge)) { return 'edge must be 6 hex digits'; }
    if (e.r !== undefined && !isInt(e.r, 0, 60)) { return 'r'; }
    if (e.until !== undefined && !isNum(e.until, 0.5, 3600)) { return 'until'; }
    if (e.anim !== undefined) { k = anim(e.anim, t); if (k) { return k; } state.animated += 1; if (state.animated > LIMITS.animated) { return 'more than ' + LIMITS.animated + ' animated elements'; } if (e.anim.out === true && !(e.until >= (e.anim.at === undefined ? 0 : e.anim.at) + 2 * (e.anim.d === undefined ? 0.6 : e.anim.d))) { return 'anim.out needs until after the slide in'; } }
    if (e.pulse !== undefined) {
        if (!isObj(e.pulse)) { return 'pulse must be an object'; }
        if (e.c2 !== undefined || e.r !== undefined || e.edge !== undefined) { return 'pulse is for plain boxes (no c2, r or edge)'; }
        if ((k = only(e.pulse, ['c', 'p', 'n']))) { return 'unknown key pulse.' + k; }
        if (!isHex(e.pulse.c)) { return 'pulse.c'; }
        if (e.pulse.p !== undefined && !isNum(e.pulse.p, 0.5, 10)) { return 'pulse.p'; }
        if (e.pulse.n !== undefined && !isNum(e.pulse.n, 0.5, 3600)) { return 'pulse.n'; }
    }
    if (t === 'text') {
        marquee = isObj(e.anim) && e.anim.t === 'marquee';
        if (typeof e.v !== 'string' || e.v.length < 1 || e.v.length > (marquee ? LIMITS.marqueeText : LIMITS.text)) { return 'v must be 1-' + (marquee ? LIMITS.marqueeText : LIMITS.text) + ' characters'; }
        if (/[\x00-\x1f\x7f]/.test(e.v)) { return 'v has a control character'; }
        if (e.s !== undefined && !isInt(e.s, 8, 120)) { return 's'; }
        if (e.al !== undefined && ALIGNS.indexOf(e.al) < 0) { return 'al'; }
        if (marquee) {
            if (e.al !== undefined && e.al !== 'l') { return 'al of a marquee must be l'; }
            state.marquee += 1;
            if (state.marquee > 1) { return 'more than 1 marquee'; }
            if (marqueeSeconds(e) > LIMITS.marquee) { return 'marquee longer than ' + LIMITS.marquee + ' s (estimated from the text length)'; }
        }
    }
    if (t === 'video') {
        if (lane !== LIMITS.video.lane) { return 'video is only for the ' + LIMITS.video.lane + ' lane'; }
        state.video += 1;
        if (state.video > LIMITS.video.count) { return 'more than ' + LIMITS.video.count + ' video'; }
        if (e.w < LIMITS.video.minW || e.w > LIMITS.video.maxW) { return 'w of a video must be ' + LIMITS.video.minW + '-' + LIMITS.video.maxW; }
        if (e.h < LIMITS.video.minH || e.h > LIMITS.video.maxH) { return 'h of a video must be ' + LIMITS.video.minH + '-' + LIMITS.video.maxH; }
        if (!videoUrl(e.src)) { return 'src of a video must be an rtsp, http or https address of at most ' + LIMITS.video.url + ' safe characters'; }
    }
    if (t === 'img') {
        if (SRCS.indexOf(e.src) < 0) { return 'src must be image, image2 or image3'; }
        state.images += 1;
        if (state.images > LIMITS.images) { return 'more than ' + LIMITS.images + ' images'; }
    }
    return '';
}

function validate(scene, lane) {
    var k, i, bytes, area, wide, err, margin, state = { images: 0, animated: 0, video: 0, marquee: 0 };
    if (!isObj(scene)) { return { ok: false, error: 'scene must be an object' }; }
    try { bytes = Buffer.byteLength(JSON.stringify(scene), 'utf8'); } catch (e) { return { ok: false, error: 'not JSON' }; }
    if (bytes > LIMITS.bytes) { return { ok: false, error: 'scene over ' + LIMITS.bytes + ' bytes' }; }
    if ((k = only(scene, ['v', 'area', 'opacity', 'hold', 'els']))) { return { ok: false, error: 'unknown key ' + k }; }
    area = scene.area;
    if (!isObj(area)) { return { ok: false, error: 'scene needs area and els' }; }
    if ((k = only(area, ['w', 'h', 'anchor', 'margin']))) { return { ok: false, error: 'unknown key area.' + k }; }
    if (!isInt(area.w, 1, LIMITS.screenW)) { return { ok: false, error: 'area.w' }; }
    if (!isInt(area.h, 1, LIMITS.screenH)) { return { ok: false, error: 'area.h' }; }
    if (area.margin !== undefined && !isInt(area.margin, 0, LIMITS.margin)) { return { ok: false, error: 'area.margin' }; }
    if (area.anchor !== undefined && ANCHORS.indexOf(area.anchor) < 0) { return { ok: false, error: 'area.anchor' }; }
    if (scene.v !== undefined && scene.v !== LIMITS.version) { return { ok: false, error: 'v (format version) must be 1' }; }
    if (scene.opacity !== undefined && !isInt(scene.opacity, 20, 100)) { return { ok: false, error: 'opacity' }; }
    if (scene.hold !== undefined && !isInt(scene.hold, 0, 3600)) { return { ok: false, error: 'hold' }; }
    if (!Array.isArray(scene.els)) { return { ok: false, error: 'scene needs area and els' }; }
    wide = area.anchor === 'bc' || area.anchor === 'tc' || area.anchor === 'cc';
    margin = area.margin === undefined ? 60 : area.margin;
    if ((wide ? area.w : area.w + margin) > LIMITS.screenW || area.h + (area.anchor === 'cc' ? 0 : margin) > LIMITS.screenH) { return { ok: false, error: 'area outside the screen' }; }
    if (scene.els.length === 0) { return { ok: false, error: 'els is empty' }; }
    if (scene.els.length > LIMITS.elements) { return { ok: false, error: 'more than ' + LIMITS.elements + ' elements' }; }
    for (i = 0; i < scene.els.length; i += 1) {
        err = element(scene.els[i], area, state, lane);
        if (err) { return { ok: false, error: 'els[' + i + ']: ' + err }; }
    }
    return { ok: true, scene: scene, bytes: bytes };
}

var BLOCKED_BY = { bar: ['panel'], corner: ['panel'], panel: [] }, MAX_QUEUE = 5;

function create() {
    var h = { lanes: {}, shown: {}, out: [] }, i;
    for (i = 0; i < LANE_NAMES.length; i += 1) { h.lanes[LANE_NAMES[i]] = { cur: null, queue: [] }; h.shown[LANE_NAMES[i]] = null; }
    return h;
}
function start(item, now) { item.endsAt = item.show > 0 ? now + item.left : 0; return item; }
function shelve(l, now) { var q = l.cur; q.left = q.show > 0 ? Math.max(1, q.endsAt - now) : 0; q.at = now; l.queue.unshift(q); l.cur = null; }

function isFull(h, lane, item) {
    var l = h.lanes[lane], i;
    if (!l || l.queue.length < MAX_QUEUE || item.priority === 'high') { return false; }
    if (item.key && l.cur && l.cur.key === item.key) { return false; }
    for (i = 0; i < l.queue.length; i += 1) { if (item.key && l.queue[i].key === item.key) { return false; } }
    return true;
}

function offer(h, lane, item, now) {
    var l = h.lanes[lane], i, gone = [];
    if (!l) { return gone; }
    item = { id: item.id, key: item.key || '', high: item.priority === 'high', show: item.show || 0, ttl: item.ttl === undefined ? 60 : item.ttl, scene: item.scene, data: item.data, at: now, left: item.show || 0 };
    if (item.key && l.cur && l.cur.key === item.key) { gone.push(l.cur.id); item.high = l.cur.high; l.cur = start(item, now); return gone; }
    for (i = 0; i < l.queue.length; i += 1) { if (item.key && l.queue[i].key === item.key) { gone.push(l.queue[i].id); l.queue[i] = item; return gone; } }
    // a high one takes the lane from a normal one, but never from another high one (that would cut its text): it waits behind the other high ones
    if (item.high && l.cur && !l.cur.high) { shelve(l, now); l.queue.unshift(item); }
    else if (item.high) { for (i = 0; i < l.queue.length && l.queue[i].high; i += 1) { } l.queue.splice(i, 0, item); }
    else { l.queue.push(item); }
    while (l.queue.length > MAX_QUEUE) {   // the oldest normal one goes; never the one that has just arrived, unless only high ones wait
        var drop = -1;
        for (i = 0; i < l.queue.length && drop < 0; i += 1) { if (!l.queue[i].high && l.queue[i] !== item) { drop = i; } }
        if (drop < 0) { drop = !item.high ? l.queue.indexOf(item) : l.queue[0] === item ? 1 : 0; }
        h.out.push({ id: l.queue.splice(drop, 1)[0].id, why: 'queue full' });
    }
    return gone;
}

function blocked(h, lane) {
    var by = BLOCKED_BY[lane], i;
    for (i = 0; i < by.length; i += 1) { if (h.lanes[by[i]].cur) { return true; } }
    return false;
}

function step(h, now) {
    var changes = [], i, name, l, was, id;
    for (i = LANE_NAMES.length - 1; i >= 0; i -= 1) {
        name = LANE_NAMES[i]; l = h.lanes[name];
        if (l.cur && l.cur.endsAt > 0 && now >= l.cur.endsAt) { l.cur = null; }
        l.queue = l.queue.filter(function (it) { if (it.ttl <= 0 || now - it.at < it.ttl) { return true; } h.out.push({ id: it.id, why: 'waited too long' }); return false; });
        if (l.cur && blocked(h, name)) { shelve(l, now); }
        if (!l.cur && !blocked(h, name) && l.queue.length) { l.cur = start(l.queue.shift(), now); }
        was = h.shown[name]; id = l.cur ? l.cur.id : null;
        if (id !== (was ? was.id : null) || l.cur !== was) { h.shown[name] = l.cur; changes.push({ lane: name, item: l.cur }); }
    }
    return changes;
}

function remove(h, match) {
    var ids = [], i, l;
    for (i = 0; i < LANE_NAMES.length; i += 1) {
        l = h.lanes[LANE_NAMES[i]];
        if (l.cur && match(l.cur)) { ids.push(l.cur.id); l.cur = null; }
        l.queue = l.queue.filter(function (it) { if (match(it)) { ids.push(it.id); return false; } return true; });
    }
    return ids;
}
function active(h) {
    var i;
    for (i = 0; i < LANE_NAMES.length; i += 1) { if (h.lanes[LANE_NAMES[i]].cur || h.lanes[LANE_NAMES[i]].queue.length) { return true; } }
    return false;
}

function clip(s, n) { return s.length <= n ? s : s.slice(0, n - 1) + '…'; }
function wrap(text, max, lines) {
    var words = String(text).replace(/[\x00-\x1f\x7f]/g, ' ').split(/\s+/), out = [], cur = '', i, w, more = false;
    max = Math.min(max, LIMITS.text);
    for (i = 0; i < words.length; i += 1) {
        w = words[i];
        if (!w) { continue; }
        if (cur && (cur + ' ' + w).length > max) {
            if (out.length === lines - 1) { more = true; break; }
            out.push(cur); cur = '';
        }
        cur = cur ? cur + ' ' + w : w;
    }
    if (cur) { out.push(more ? clip(cur + ' …', max) : cur); }
    return out.map(function (s) { return clip(s, max); });
}
function charsFor(width, size) { return Math.max(4, Math.floor(width / (size * 0.52))); }

// The ticker look: a full-width strip, the picture on the left (the logo; else the second picture) and the title and message as one line running right to left.
function tickerLook(n) {
    var size = Math.max(24, Math.min(72, Math.round(n.size || 46))), H = Math.round(size * 2.6), W = 1920, pad = Math.round(H * 0.15), ph = H - 2 * pad, pw = Math.round(ph * 2.2);
    var src = n.images[0] ? 'image' : n.images[1] ? 'image2' : '', text = clip(((n.title ? n.title + '  •  ' : '') + (n.message || '')).replace(/\s+/g, ' ').trim(), LIMITS.marqueeText) || ' ';
    var tx = src ? pad + pw + pad + 6 : 40, strip = W - tx - 20, run = strip + text.length * size * TEXT_EM, speed = 150, at = 1.5;
    if (at + run / speed > 55) { speed = Math.min(400, Math.ceil(run / (55 - at))); }
    var hold = Math.min(60, Math.max(Math.round(n.duration || 8), Math.ceil(at + run / speed + 1))), els = [];
    els.push({ t: 'box', x: 0, y: 0, w: W, h: H, c: '0b1b3a' });
    els.push({ t: 'box', x: 0, y: n.top ? H - 2 : 0, w: W, h: 2, c: '9aa3b5' });   // a thin soft grey line, whatever the level
    if (src) { els.push({ t: 'img', src: src, x: pad, y: pad, w: pw, h: ph, anim: { t: 'pop', d: 1.6, at: 0.4, n: 4, amp: 1.08 } }); }
    els.push({ t: 'text', x: tx, y: Math.round((H - size * 1.25) / 2), w: strip, h: Math.round(size * 1.25), c: 'ffffff', s: size, v: text, anim: { t: 'marquee', v: speed, gap: 80, n: 1, at: at } });
    return { lane: 'bar', scene: { v: 1, area: { w: W, h: H, anchor: n.top ? 'tl' : 'bl', margin: 0 }, opacity: Math.max(n.opacity || 88, 88), hold: hold, els: els } };
}

function look(kind, n) {
    if (kind === 'ticker') { return tickerLook(n); }
    var panel = kind === 'panel', els = [], pics = n.images, count = (pics[0] ? 1 : 0) + (pics[1] ? 1 : 0), hold = Math.max(1, Math.round(n.duration)), glow = -1;
    var W = panel ? 1760 : 1600, textW = panel ? W - 160 : W - 116 - count * 158, tSize = panel ? 80 : 46, bSize = panel ? 52 : 38;
    var head = n.title ? wrap(n.title, charsFor(textW, tSize), 1) : [], body = wrap(n.message || '', charsFor(textW, bSize), panel ? 4 : 2);
    var textH = 56 + (head.length + body.length) * 58, H = panel ? 940 : (count ? Math.max(textH, 176) : textH), tx = 58, y, x;
    // The looks do not use the scene's own animations: the helper moves the whole bar (see `fx` below), as the old helper did.
    function add(el) { els.push(el); }
    function logo(src, px, py, size) { if (n.highlight === src && n.motion) { glow = els.length; } add({ t: 'img', x: px, y: py, w: size, h: size, src: src }); }
    add(panel ? { t: 'box', x: 0, y: 0, w: W, h: H, c: '0a0c12', r: 36 } : { t: 'box', x: 0, y: 0, w: W, h: H, c: '283652', c2: '0c121e', r: 36, edge: 'ffffff' }, false);
    if (!panel) { add({ t: 'box', x: 22, y: 20, w: 12, h: H - 40, c: n.color, r: 6 }, false); }
    if (panel) {
        y = (H - ((count ? 430 : 0) + (head.length ? 110 : 0) + body.length * 70)) / 2;
        if (count) {
            x = (W - (count === 2 ? 1060 : 380)) / 2;
            if (pics[0]) { logo('image', Math.round(x), Math.round(y), 380); x += 680; }
            if (pics[1]) { logo('image2', Math.round(x), Math.round(y), 380); }
            y += 430;
        }
        if (head.length) { els.push({ t: 'text', x: 80, y: Math.round(y), w: W - 160, h: 95, c: 'ffffff', s: 80, v: head[0], al: 'c' }); y += 110; }
        body.forEach(function (line) { els.push({ t: 'text', x: 80, y: Math.round(y), w: W - 160, h: 62, c: 'd6deee', s: 52, v: line, al: 'c' }); y += 70; });
    } else {
        y = Math.round((H - textH) / 2 + 24);
        if (pics[0]) { logo('image', 58, Math.round((H - 128) / 2), 128); tx = 58 + 158; }
        if (pics[1]) { logo('image2', W - 58 - 128, Math.round((H - 128) / 2), 128); }
        if (head.length) { add({ t: 'text', x: tx, y: y, w: textW, h: 55, c: 'ffffff', s: 46, v: head[0] }, false); y += 62; }
        body.forEach(function (line) { add({ t: 'text', x: tx, y: y, w: textW, h: 45, c: 'd6deee', s: 38, v: line }, false); y += 54; });
    }
    // Motion as the old helper had it (setting overlayMotion): in after 0.6 s over 0.6 s (the glass bar also slides 90 px from its edge), out over the last 0.4 s, a light running along the bottom, the highlighted logo swelling every 2.5 s. Off: the bar is simply there, then gone.
    var fx = n.motion ? { delay: 0.6, in: 0.6, out: 0.4, leave: Math.max(0.1, hold - 0.4), slide: panel ? 0 : 90, from: n.top ? 't' : 'b', run: { c: n.color, x: 40, y: H - 14, w: 160, h: 8, span: W - 240, speed: 400 } } : { delay: 0, in: 0, out: 0, leave: hold, slide: 0 };
    if (n.motion && glow >= 0) { fx.glow = glow; }
    return { fx: fx, lane: panel ? 'panel' : 'bar', scene: { v: 1, area: { w: W, h: H, anchor: panel ? 'cc' : n.top ? 'tc' : 'bc', margin: panel ? 0 : 90 }, opacity: panel ? Math.max(n.opacity, 94) : n.opacity, hold: hold, els: els } };
}

module.exports = { LIMITS: LIMITS, LANES: LANE_NAMES, MAX_QUEUE: MAX_QUEUE, validate: validate, create: create, offer: offer, step: step, remove: remove, active: active, isFull: isFull, marqueeHold: marqueeHold, videoUrl: videoUrl, videoOf: videoOf, look: look, wrap: wrap };
