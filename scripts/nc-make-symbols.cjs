'use strict';
// Draws the generic symbol pack of the Notification Center into plugins/notification-center/assets.json (symbols: name -> base64 PNG, 128x128; wallpapers are kept).
// Every symbol is an original, simple drawing made here from circles, rectangles, polygons and lines: no brand, club or channel logo.
// No dependencies: 4x4 supersampling and zlib. Run: node scripts/nc-make-symbols.cjs [--check]
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const SIZE = 128, SS = 4;
const assets = path.join(__dirname, '../plugins/notification-center/assets.json');   // one file: the TV's installer takes at most 20 files and 512 KB per Shard

// --- shapes in a 0..100 box: each is a function (x, y) -> boolean
const circle = (cx, cy, r) => (x, y) => (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r;
const ring = (cx, cy, r, w) => (x, y) => { const d = Math.hypot(x - cx, y - cy); return d <= r + w / 2 && d >= r - w / 2; };
const rect = (x0, y0, w, h) => (x, y) => x >= x0 && x <= x0 + w && y >= y0 && y <= y0 + h;
const rrect = (x0, y0, w, h, r) => (x, y) => {
    if (x < x0 || x > x0 + w || y < y0 || y > y0 + h) return false;
    const cx = Math.min(Math.max(x, x0 + r), x0 + w - r), cy = Math.min(Math.max(y, y0 + r), y0 + h - r);
    return (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r;
};
const poly = (pts) => (x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
};
const seg = (x1, y1, x2, y2, w) => (x, y) => {
    const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)) <= w / 2;
};
const arc = (cx, cy, r, w, a0, a1) => (x, y) => {   // degrees, clockwise from 3 o'clock
    const d = Math.hypot(x - cx, y - cy);
    if (d > r + w / 2 || d < r - w / 2) return false;
    let a = Math.atan2(y - cy, x - cx) * 180 / Math.PI; if (a < 0) a += 360;
    return a0 <= a1 ? a >= a0 && a <= a1 : a >= a0 || a <= a1;
};
const any = (...f) => (x, y) => f.some(g => g(x, y));
const not = (f, ...cut) => (x, y) => f(x, y) && !cut.some(g => g(x, y));
const both = (f, g) => (x, y) => f(x, y) && g(x, y);
const hex = (h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
const L = (f, c) => ({ f, c: hex(c) });

// --- shared parts
const cloud = (c, dx, dy) => L(any(circle(34 + (dx || 0), 58 + (dy || 0), 14), circle(52 + (dx || 0), 46 + (dy || 0), 19), circle(72 + (dx || 0), 57 + (dy || 0), 14), rrect(22 + (dx || 0), 56 + (dy || 0), 64, 16, 8)), c);
const sun = (cx, cy, k) => { const l = [L(circle(cx, cy, 17 * k), 'FFC83D')]; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; l.push(L(seg(cx + Math.cos(a) * 26 * k, cy + Math.sin(a) * 26 * k, cx + Math.cos(a) * 38 * k, cy + Math.sin(a) * 38 * k, 6 * k), 'FFC83D')); } return l; };
const flake = (cx, cy) => L(circle(cx, cy, 4), 'FFFFFF');
const drop = (x, y) => L(seg(x, y, x - 5, y + 12, 5), '4DA3FF');
const bang = (c) => [L(seg(50, 30, 50, 58, 9), c), L(circle(50, 72, 6), c)];
const warning = (c) => [L(poly([[50, 9], [94, 86], [6, 86]]), c), ...bang('1B1B1B')];
const crest = (c, stripe) => {
    const pts = [[18, 12], [82, 12], [82, 50]];
    for (let i = 1; i <= 12; i++) { const a = i / 12 * Math.PI / 2; pts.push([50 + 32 * Math.cos(a), 50 + 38 * Math.sin(a)]); }
    for (let i = 11; i >= 0; i--) { const a = i / 12 * Math.PI / 2; pts.push([50 - 32 * Math.cos(a), 50 + 38 * Math.sin(a)]); }
    pts.push([18, 50]);
    const shape = poly(pts);
    return [L(shape, 'F2F2F2'), L(both(shape, rect(24, 0, 52, 100)), c), L(both(shape, rect(44, 0, 12, 100)), stripe)];
};

const SYMBOLS = {};
// weather
SYMBOLS['wx-sun'] = sun(50, 50, 1.15);
SYMBOLS['wx-moon'] = [L(not(circle(48, 52, 32), circle(64, 42, 27)), 'F4E7A1')];
SYMBOLS['wx-cloud'] = [cloud('DCE6EE')];
SYMBOLS['wx-partly-cloudy'] = [...sun(38, 38, 0.8), cloud('E6EEF4', 6, 8)];
SYMBOLS['wx-rain'] = [cloud('AEBBC8', 0, -8), drop(36, 66), drop(54, 70), drop(72, 66)];
SYMBOLS['wx-storm'] = [cloud('7F8CA0', 0, -10), L(poly([[56, 56], [38, 78], [49, 78], [43, 96], [66, 68], [53, 68]]), 'FFC83D')];
SYMBOLS['wx-snow'] = [cloud('C8D4DE', 0, -8), flake(36, 72), flake(52, 82), flake(68, 72), flake(52, 64)];
SYMBOLS['wx-fog'] = [cloud('C8D4DE', 0, -12), L(seg(22, 70, 78, 70, 6), 'AEBBC8'), L(seg(30, 82, 86, 82, 6), 'AEBBC8'), L(seg(18, 94, 70, 94, 6), 'AEBBC8')];
SYMBOLS['wx-wind'] = [L(seg(12, 36, 62, 36, 6), '9FC4E8'), L(arc(62, 26, 10, 6, 270, 90), '9FC4E8'), L(seg(12, 54, 78, 54, 6), '9FC4E8'), L(arc(78, 68, 14, 6, 270, 90), '9FC4E8'), L(seg(12, 72, 56, 72, 6), '9FC4E8')];
SYMBOLS['wx-thermometer'] = [L(rrect(42, 8, 16, 62, 8), 'EDEDED'), L(circle(50, 76, 17), 'EDEDED'), L(circle(50, 76, 12), 'E5483B'), L(rrect(46, 30, 8, 46, 4), 'E5483B')];
SYMBOLS['wx-warning-yellow'] = warning('FFD400');
SYMBOLS['wx-warning-orange'] = warning('FF8A00');
SYMBOLS['wx-warning-red'] = warning('E5252A');
// news and alerts
SYMBOLS['news-alert'] = [L(circle(50, 50, 44), 'D91E2B'), L(ring(50, 50, 38, 4), 'FFFFFF'), ...bang('FFFFFF')];
SYMBOLS['news-live'] = [L(circle(50, 50, 13), 'D91E2B'), L(arc(50, 50, 26, 6, 300, 60), 'D91E2B'), L(arc(50, 50, 26, 6, 120, 240), 'D91E2B'), L(arc(50, 50, 40, 6, 310, 50), 'D91E2B'), L(arc(50, 50, 40, 6, 130, 230), 'D91E2B')];
SYMBOLS['news-newspaper'] = [L(rrect(10, 18, 80, 64, 6), 'F2F2F2'), L(rect(18, 28, 26, 22), '8A97A6'), L(rect(50, 28, 32, 5), '5B6775'), L(rect(50, 38, 32, 5), '5B6775'), L(rect(50, 48, 32, 5), '5B6775'), L(rect(18, 58, 64, 5), '5B6775'), L(rect(18, 68, 64, 5), '5B6775')];
SYMBOLS['alert-bell'] = [L(any(circle(50, 42, 24), poly([[26, 42], [74, 42], [82, 70], [18, 70]]), rrect(16, 66, 68, 8, 4), circle(50, 80, 8), circle(50, 16, 5)), 'FFC83D')];
SYMBOLS['alert-siren'] = [L(both(circle(50, 62, 26), rect(0, 0, 100, 62)), 'D91E2B'), L(rrect(20, 62, 60, 12, 4), '5B6775'), L(rrect(14, 74, 72, 12, 4), '3A424D'), L(seg(50, 8, 50, 20, 5), 'D91E2B'), L(seg(18, 18, 26, 28, 5), 'D91E2B'), L(seg(82, 18, 74, 28, 5), 'D91E2B'), L(rrect(38, 40, 8, 20, 4), 'FFFFFF')];
SYMBOLS['alert-info'] = [L(circle(50, 50, 42), '2F80ED'), L(circle(50, 28, 6), 'FFFFFF'), L(rrect(44, 40, 12, 34, 5), 'FFFFFF')];
SYMBOLS['alert-ok'] = [L(circle(50, 50, 42), '27AE60'), L(seg(28, 52, 44, 68, 9), 'FFFFFF'), L(seg(44, 68, 74, 34, 9), 'FFFFFF')];
SYMBOLS['alert-fire'] = [L(any(circle(50, 64, 28), poly([[50, 6], [76, 52], [24, 52]]), poly([[30, 40], [40, 20], [50, 56]])), 'F2711C'), L(any(circle(50, 70, 16), poly([[50, 38], [64, 66], [36, 66]])), 'FFC83D')];
SYMBOLS['alert-clock'] = [L(circle(50, 50, 42), 'F2F2F2'), L(circle(50, 50, 36), '2B3340'), L(seg(50, 50, 50, 24, 6), 'FFFFFF'), L(seg(50, 50, 68, 58, 6), 'FFFFFF'), L(circle(50, 50, 5), 'FFC83D')];
SYMBOLS['alert-pin'] = [L(any(circle(50, 38, 26), poly([[27, 48], [73, 48], [50, 92]])), 'E5483B'), L(circle(50, 38, 10), 'FFFFFF')];
// sport (generic, no club or competition)
const pentagon = (cx, cy, r) => poly([0, 1, 2, 3, 4].map(i => [cx + r * Math.sin(i * 2 * Math.PI / 5), cy - r * Math.cos(i * 2 * Math.PI / 5)]));
const spokes = []; for (let i = 0; i < 5; i++) { const a = i * 2 * Math.PI / 5; spokes.push(L(seg(50 + 16 * Math.sin(a), 50 - 16 * Math.cos(a), 50 + 36 * Math.sin(a), 50 - 36 * Math.cos(a), 4), '1B1B1B')); }
SYMBOLS['sport-ball'] = [L(circle(50, 50, 44), '1B1B1B'), L(circle(50, 50, 40), 'FFFFFF'), L(pentagon(50, 50, 16), '1B1B1B'), ...spokes];
SYMBOLS['sport-card-yellow'] = [L(rrect(28, 12, 44, 76, 6), 'FFD400')];
SYMBOLS['sport-card-red'] = [L(rrect(28, 12, 44, 76, 6), 'E5252A')];
SYMBOLS['sport-substitution'] = [L(poly([[34, 8], [58, 40], [42, 40], [42, 62], [26, 62], [26, 40], [10, 40]]), '27AE60'), L(poly([[66, 92], [90, 60], [74, 60], [74, 38], [58, 38], [58, 60], [42, 60]]), 'E5252A')];
SYMBOLS['sport-trophy'] = [L(ring(22, 32, 11, 6), 'F2B01E'), L(ring(78, 32, 11, 6), 'F2B01E'), L(any(poly([[24, 10], [76, 10], [66, 50], [34, 50]]), circle(50, 50, 16), rect(44, 56, 12, 20), rrect(30, 76, 40, 12, 4)), 'F2B01E')];
SYMBOLS['sport-whistle'] = [L(any(circle(40, 58, 26), rect(40, 32, 50, 14), circle(26, 24, 6)), 'C9D1D9'), L(circle(40, 58, 12), '2B3340')];
// neutral crests, for a club that has no logo to send
for (const [n, c, s] of [['red', 'D91E2B', 'F2F2F2'], ['blue', '1F5FBF', 'F2F2F2'], ['green', '1F9D55', 'F2F2F2'], ['yellow', 'F2C21E', '1B1B1B'], ['black', '1B1B1B', 'D91E2B'], ['white', 'E8E8E8', '1F5FBF']]) SYMBOLS['crest-' + n] = crest(c, s);

// --- raster + PNG
function render(layers) {
    const px = Buffer.alloc(SIZE * SIZE * 4), n = SS * SS, k = 100 / SIZE;
    for (let py = 0; py < SIZE; py++) for (let pxl = 0; pxl < SIZE; pxl++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (const l of layers) {
            let hit = 0;
            for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) if (l.f((pxl + (sx + 0.5) / SS) * k, (py + (sy + 0.5) / SS) * k)) hit++;
            if (!hit) continue;
            const c = hit / n, na = c + a * (1 - c);
            r = (l.c[0] * c + r * a * (1 - c)) / na; g = (l.c[1] * c + g * a * (1 - c)) / na; b = (l.c[2] * c + b * a * (1 - c)) / na; a = na;
        }
        const o = (py * SIZE + pxl) * 4;
        if (a > 0) { px[o] = Math.round(r); px[o + 1] = Math.round(g); px[o + 2] = Math.round(b); px[o + 3] = Math.round(a * 255); }
    }
    return px;
}
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (b) => { let c = 0xFFFFFFFF; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]), cs = Buffer.alloc(4); cs.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cs]); };
function png(px) {
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(SIZE, 0); ihdr.writeUInt32BE(SIZE, 4); ihdr[8] = 8; ihdr[9] = 6;
    const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
    for (let y = 0; y < SIZE; y++) px.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const check = process.argv.includes('--check');
const file = JSON.parse(fs.readFileSync(assets, 'utf8')), symbols = {};
for (const name of Object.keys(SYMBOLS)) symbols[name] = png(render(SYMBOLS[name])).toString('base64');
if (check) { if (JSON.stringify(file.symbols) !== JSON.stringify(symbols)) { console.log('stale: run node scripts/nc-make-symbols.cjs'); process.exit(1); } }
else { file.symbols = symbols; fs.writeFileSync(assets, JSON.stringify(file)); }
console.log((check ? 'checked ' : 'wrote ') + Object.keys(symbols).length + ' symbols, ' + fs.statSync(assets).size + ' bytes');
