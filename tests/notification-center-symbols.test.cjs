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

test('the pack: names follow <group>-<thing>, every entry is a 128x128 RGBA PNG that decodes, and the Shard stays inside the installer limit of 20 files and 512 KB', () => {
    assert.ok(names.length >= 30, 'pack has ' + names.length);
    let total = 0;
    for (const n of names) {
        assert.match(n, /^(wx|news|alert|sport|crest)-[a-z0-9]+(-[a-z0-9]+)*$/, n);
        const b = Buffer.from(pack[n], 'base64'); total += b.length;
        assert.ok(b.length < 6000, n + ' is ' + b.length + ' bytes');
        assert.deepEqual([...b.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], n);
        assert.equal(b.readUInt32BE(16), 128); assert.equal(b.readUInt32BE(20), 128); assert.equal(b[24], 8); assert.equal(b[25], 6, n + ' is RGBA');
        let p = 8; const idat = [];
        while (p < b.length) { const len = b.readUInt32BE(p); if (b.toString('latin1', p + 4, p + 8) === 'IDAT') idat.push(b.subarray(p + 8, p + 8 + len)); p += 12 + len; }
        const raw = zlib.inflateSync(Buffer.concat(idat));
        assert.equal(raw.length, (128 * 4 + 1) * 128, n);
        let seen = 0, clear = 0;
        for (let i = 0; i < 128 * 128; i++) { const a = raw[Math.floor(i / 128) * 513 + 1 + (i % 128) * 4 + 3]; if (a > 200) seen++; else if (a === 0) clear++; }
        assert.ok(seen > 500 && clear > 500, n + ' must be a drawing on a transparent background');
    }
    assert.ok(total < 70000, 'pack is ' + total + ' bytes');
    const files = [], walk = d => fs.readdirSync(d, {withFileTypes: true}).forEach(e => { if (e.name === '.claude') return; e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name)); });
    walk(folder);
    assert.ok(files.length <= 20, 'the plugin has ' + files.length + ' files; the installer takes 20');
    assert.ok(files.reduce((n, f) => n + fs.statSync(f).size, 0) <= 512 * 1024, 'the plugin is over 512 KB');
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
    assert.equal(r.code, 200); assert.deepEqual(r.json.symbols, names); assert.equal(r.json.size, 128);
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
