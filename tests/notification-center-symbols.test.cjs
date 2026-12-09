'use strict';
// Symbol library (0.34.0): `symbol:<name>` in image, image2 and image3 reads a generic PNG shipped with the Shard; the pack has no brand logos.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const {EventEmitter} = require('events');

const folder = path.join(__dirname, '../plugins/notification-center');
const pack = JSON.parse(fs.readFileSync(path.join(folder, 'assets.json'), 'utf8')).symbols;
const create = require(path.join(folder, 'index.js'));
const scene = require(path.join(folder, 'scene.js'));
const names = Object.keys(pack).sort();

test('the pack: names follow <group>-<thing>, every entry is a 96x96 palette PNG that decodes, and the Shard stays inside the installer limit of 20 files and 512 KB', () => {
    assert.ok(names.length >= 45, 'pack has ' + names.length);
    let total = 0;
    for (const n of names) {
        assert.match(n, /^(wx|news|alert|sport|crest)-[a-z0-9]+(-[a-z0-9]+)*$/, n);
        const b = Buffer.from(pack[n], 'base64'); total += b.length;
        assert.ok(b.length < 4000, n + ' is ' + b.length + ' bytes');
        assert.deepEqual([...b.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], n);
        assert.equal(b.readUInt32BE(16), 96); assert.equal(b.readUInt32BE(20), 96); assert.equal(b[24], 8); assert.equal(b[25], 3, n + ' is a palette PNG (the helper reads it)');
        let p = 8, pal = null, trns = null; const idat = [];
        while (p < b.length) { const len = b.readUInt32BE(p), type = b.toString('latin1', p + 4, p + 8); if (type === 'IDAT') idat.push(b.subarray(p + 8, p + 8 + len)); if (type === 'PLTE') pal = len / 3; if (type === 'tRNS') trns = b.subarray(p + 8, p + 8 + len); p += 12 + len; }
        assert.ok(pal > 1 && pal <= 256 && trns && trns.length === pal, n + ' palette and transparency');
        const raw = zlib.inflateSync(Buffer.concat(idat));
        assert.equal(raw.length, (96 + 1) * 96, n);
        const idx = Buffer.alloc(96 * 96);
        for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) { let v = raw[y * 97 + 1 + x]; if (raw[y * 97] === 2 && y) v = (v + idx[(y - 1) * 96 + x]) & 255; else if (raw[y * 97] > 2) assert.fail('unexpected filter'); idx[y * 96 + x] = v; }
        let seen = 0, clear = 0;
        for (let i = 0; i < idx.length; i++) { const a = trns[idx[i]]; if (a > 200) seen++; else if (a === 0) clear++; }
        assert.ok(seen > 400 && clear > 400, n + ' must be a drawing on a transparent background');
    }
    assert.ok(total < 60000, 'pack is ' + total + ' bytes');
    const files = [], walk = d => fs.readdirSync(d, {withFileTypes: true}).forEach(e => { if (e.name === '.claude') return; e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name)); });
    walk(folder);
    assert.ok(files.length <= 20, 'the plugin has ' + files.length + ' files; the installer takes 20');
    assert.ok(files.reduce((n, f) => n + fs.statSync(f).size, 0) <= 512 * 1024, 'the plugin is over 512 KB');
    // what the TV really takes is the bundle text (JSON: every quote and line break is escaped), at most 516 KiB in the request
    const bundle = {format: 'vetro-plugin', version: 1, manifest: JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8')), files: {}};
    for (const f of files) { const rel = path.relative(folder, f).split(path.sep).join('/'); if (rel !== 'manifest.json' && !rel.startsWith('.') && rel !== 'config.json') bundle.files[rel] = fs.readFileSync(f, 'utf8'); }
    assert.ok(Buffer.byteLength(JSON.stringify(bundle)) + 1 <= 526000, 'the bundle text is ' + Buffer.byteLength(JSON.stringify(bundle)) + ' bytes; the TV refuses over 528384');
});

test('the pack carries no brand, club or channel names, and API.md names every symbol', () => {
    assert.ok(!names.some(n => /cmtv|rtp|sic|tvi|benfica|porto|sporting|uefa|fifa|ipma|google|apple/.test(n)), 'a brand in a symbol name');
    for (const n of ['news-alert', 'wx-sun', 'wx-rain', 'wx-warning-red', 'sport-ball', 'crest-red']) assert.ok(names.includes(n), n);
    const apiMd = fs.readFileSync(path.join(folder, 'API.md'), 'utf8');
    for (const n of names) assert.ok(apiMd.includes('`' + n.split('-').slice(1).join('-') + '`'), 'API.md does not mention ' + n);
});

test('the generator draws exactly the symbols in assets.json', () => {
    const src = fs.readFileSync(path.join(__dirname, '../scripts/nc-make-symbols.cjs'), 'utf8');
    const drawn = new Set([...src.matchAll(/SYMBOLS\['([a-z0-9-]+)'\]/g)].map(m => m[1]));
    for (const c of ['red', 'blue', 'green', 'yellow', 'black', 'white']) drawn.add('crest-' + c);
    assert.deepEqual([...drawn].sort(), names);
});

test('a scene that draws a symbol picture is valid', () => {
    const s = {v: 1, area: {w: 600, h: 120, anchor: 'bl', margin: 40}, hold: 10, els: [
        {t: 'img', src: 'image', x: 10, y: 10, w: 100, h: 100}, {t: 'text', x: 125, y: 40, w: 460, h: 40, c: 'ffffff', s: 32, v: 'Aviso laranja: vento'}]};
    assert.equal(scene.validate(s).ok, true, JSON.stringify(scene.validate(s)));
});

async function withShard(fn) {
    let config = {};
    const shard = create({
        id: 'notification-center', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-sym-')),
        config: {get: () => JSON.parse(JSON.stringify(config)), set: v => { config = JSON.parse(JSON.stringify(v)); }},
        queueFile: path.join(os.tmpdir(), 'nc-sym-q-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.json'),
        overlay: {dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-sym-ovl-')), secondMs: 0},
        sound: {gapMs: 0, waitMs: 0, songScale: 0.01},
        execute: () => Promise.resolve({exit_code: 0})
    });
    if (shard.start) shard.start();
    const call = (method, sub, body) => new Promise((resolve, reject) => {
        const req = new EventEmitter();
        req.method = method; req.url = '/' + sub; req.headers = {}; req.destroy = () => {};
        const res = {setHeader() {}, writeHead(code) { this.code = code; }, end(text) { let j = null; try { j = JSON.parse(text); } catch (e) { /* not JSON */ } resolve({code: this.code, json: j}); }};
        if (!shard.route(req, res, sub.split('?')[0])) return reject(new Error('route not handled: ' + sub));
        setImmediate(() => { if (body != null) req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
    });
    try { await fn(call); } finally { if (shard.stop) shard.stop(); }
}

test('GET symbols lists the pack and GET api documents it', () => withShard(async call => {
    const r = await call('GET', 'symbols');
    assert.equal(r.code, 200); assert.deepEqual(r.json.builtin, names); assert.deepEqual(r.json.symbols, names); assert.deepEqual(r.json.custom, []); assert.equal(r.json.size, 96);
    const api = (await call('GET', 'api')).json;
    assert.ok(api.features.includes('symbol'));
    assert.ok(api.endpoints.some(e => e.method === 'GET' && e.path === 'symbols'));
}));

test('a symbol is served as the notification picture; a bad or unknown name gives no picture and the notification is still queued', () => withShard(async call => {
    const ok = await call('POST', 'notify', {message: 'x', mode: 'full', open: false, group: false, image: 'symbol:wx-rain', image2: 'symbol:crest-red'});
    assert.equal(ok.code, 200);
    let r = await call('GET', 'img?id=' + ok.json.id + '&info=1');
    assert.deepEqual([r.json.ok, r.json.type], [true, 'image/png']); assert.ok(r.json.bytes > 500);
    r = await call('GET', 'img?id=' + ok.json.id + '&kind=image2&info=1');
    assert.equal(r.json.ok, true);
    const unknown = await call('POST', 'notify', {message: 'x', mode: 'full', open: false, group: false, image: 'symbol:nothing-here'});
    assert.equal(unknown.code, 200);
    r = await call('GET', 'img?id=' + unknown.json.id + '&info=1');
    assert.equal(r.code, 502); assert.match(r.json.error, /unknown symbol/);
    for (const bad of ['symbol:../index', 'symbol:Wx-Sun', 'symbol:wx--sun', 'symbol:', 'symbol:a/b', 'symbol:' + 'a'.repeat(60)]) {
        const q = await call('POST', 'notify', {message: 'x', mode: 'full', open: false, group: false, image: bad});
        assert.equal(q.code, 200, bad);
        r = await call('GET', 'img?id=' + q.json.id + '&info=1');
        assert.equal(r.code, 404, bad + ' must not become a picture');
    }
}));

const png = Buffer.from(pack['wx-sun'], 'base64');
function post(call, sub, buf) {   // a binary body, as the panel and curl send it
    return call('POST', sub, buf);
}

test('your own symbols: add, use as a picture, list, serve, replace, delete; built-in names, bad names, bad files and the 40 limit are refused', () => withShard(async call => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-mysym-'));
    const shard2 = create({id: 'notification-center', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-sym2-')), symbols: {dir},
        config: {get: () => ({}), set: () => {}}, queueFile: path.join(os.tmpdir(), 'nc-sym2-q-' + process.pid + '.json'),
        overlay: {dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-sym2-ovl-')), secondMs: 0}, sound: {gapMs: 0, waitMs: 0, songScale: 0.01}, execute: () => Promise.resolve({exit_code: 0})});
    const c = (method, sub, body) => new Promise((resolve, reject) => {
        const req = new EventEmitter(); let sent = false;
        req.method = method; req.url = '/' + sub; req.headers = {}; req.destroy = () => {};
        const res = {setHeader() {}, writeHead(code) { this.code = code; }, end(text) { if (sent) return; sent = true; let j = null; try { j = JSON.parse(text); } catch (e) { /* binary */ } resolve({code: this.code, json: j, body: text}); }};
        if (!shard2.route(req, res, sub.split('?')[0])) return reject(new Error('route not handled: ' + sub));
        setImmediate(() => { if (Buffer.isBuffer(body)) req.emit('data', body); else if (body != null) req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
    });
    let r = await c('POST', 'symbol-upload?name=my-club', png);
    assert.equal(r.code, 200); assert.deepEqual([r.json.name, r.json.width, r.json.use], ['my-club', 96, 'symbol:my-club']);
    r = await c('GET', 'symbols');
    assert.deepEqual(r.json.custom, ['my-club']); assert.ok(r.json.symbols.includes('my-club') && r.json.symbols.includes('wx-sun')); assert.deepEqual(r.json.builtin, names);
    r = await c('GET', 'symbol?name=my-club'); assert.equal(r.code, 200); assert.ok(Buffer.compare(Buffer.from(r.body), png) === 0);
    r = await c('GET', 'symbol?name=wx-sun'); assert.equal(r.code, 200);
    r = await c('POST', 'notify', {message: 'x', mode: 'full', open: false, group: false, image: 'symbol:my-club'});
    r = await c('GET', 'img?id=' + r.json.id + '&info=1'); assert.deepEqual([r.json.ok, r.json.type], [true, 'image/png']);
    assert.equal((await c('POST', 'symbol-upload?name=my-club', png)).code, 200, 'replace');
    for (const bad of ['wx-sun', 'My-Club', 'a--b', '', '../x', 'a'.repeat(41)]) assert.equal((await c('POST', 'symbol-upload?name=' + encodeURIComponent(bad), png)).code, 400, bad);
    assert.equal((await c('POST', 'symbol-upload?name=not-png', Buffer.from('hello, not a picture at all, just text'))).code, 400);
    const tiny = Buffer.from(png); tiny.writeUInt32BE(8, 16); tiny.writeUInt32BE(8, 20);
    assert.equal((await c('POST', 'symbol-upload?name=tiny', tiny)).code, 400, 'under 16 px');
    assert.equal((await c('POST', 'symbol-delete', {name: 'wx-sun'})).code, 404, 'a built-in one is not deleted');
    r = await c('POST', 'symbol-delete', {name: 'my-club'}); assert.deepEqual(r.json, {ok: true, deleted: 'my-club'});
    assert.deepEqual((await c('GET', 'symbols')).json.custom, []);
    assert.equal((await c('GET', 'symbol?name=my-club')).code, 404);
    for (let i = 0; i < 40; i++) assert.equal((await c('POST', 'symbol-upload?name=s' + i, png)).code, 200);
    assert.equal((await c('POST', 'symbol-upload?name=one-too-many', png)).code, 400);
    assert.equal((await c('POST', 'symbol-upload?name=s3', png)).code, 200, 'replacing one at the limit still works');
    fs.rmSync(dir, {recursive: true, force: true});
}));
