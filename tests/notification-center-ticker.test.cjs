'use strict';
// The ticker (0.34.0) is the default look: scene.look('ticker'), the settings tickerPosition and tickerSize, and who keeps another look.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const {EventEmitter} = require('events');

const folder = path.join(__dirname, '../plugins/notification-center');
const create = require(path.join(folder, 'index.js'));
const scene = require(path.join(folder, 'scene.js'));
const base = {title: 'Aviso', message: 'Vento forte no litoral', color: 'ffb020', opacity: 90, top: true, size: 46, duration: 8};

test('the ticker is a valid scene for every size, side, picture and text length, and never runs over 60 s', () => {
    for (const size of [24, 46, 72]) for (const top of [true, false]) for (const images of [[false, false], [true, false], [false, true], [true, true]]) for (const message of ['x', 'Vento forte no litoral', 'y'.repeat(400)]) {
        const r = scene.look('ticker', Object.assign({}, base, {size, top, images, message}));
        const v = scene.validate(r.scene, r.lane);
        assert.equal(v.ok, true, JSON.stringify([size, top, images, message.length, v.error]));
        assert.ok(r.scene.hold <= 60 && r.scene.hold >= 8, 'hold ' + r.scene.hold);
        assert.equal(r.scene.area.anchor, top ? 'tl' : 'bl'); assert.equal(r.scene.area.w, 1920); assert.equal(r.scene.area.h, Math.round(size * 2.6));
        const pics = r.scene.els.filter(e => e.t === 'img');
        assert.deepEqual(pics.map(e => e.src), images[0] ? ['image'] : images[1] ? ['image2'] : [], 'a logo replaces the other picture; none, none');
        const text = r.scene.els.find(e => e.t === 'text');
        assert.equal(text.anim.t, 'marquee'); assert.equal(text.s, size); assert.ok(text.v.length <= 300);
        assert.ok(!images[0] && !images[1] ? text.x === 40 : text.x > 100, 'the text starts after the picture');
    }
});

test('the title and the message are one line, a bullet apart', () => {
    const r = scene.look('ticker', Object.assign({}, base, {images: [false, false]}));
    assert.equal(r.scene.els.find(e => e.t === 'text').v, 'Aviso • Vento forte no litoral');
    assert.equal(scene.look('ticker', Object.assign({}, base, {title: '', images: [false, false]})).scene.els.find(e => e.t === 'text').v, 'Vento forte no litoral');
});

async function withShard(fn) {
    let config = {};
    const shard = create({
        id: 'notification-center', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-tk-')),
        config: {get: () => JSON.parse(JSON.stringify(config)), set: v => { config = JSON.parse(JSON.stringify(v)); }},
        queueFile: path.join(os.tmpdir(), 'nc-tk-q-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.json'),
        overlay: {dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-tk-ovl-')), secondMs: 0},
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

test('a request that names no look is the ticker; a named look, a scene and a source or category with another look keep theirs', () => withShard(async call => {
    const mode = async extra => (await call('POST', 'notify', Object.assign({message: 'm', open: false, group: false}, extra))).json.effective.mode;
    assert.equal(await mode({}), 'ticker');
    assert.equal(await mode({source: 'news', category: 'news'}), 'ticker');
    for (const m of ['glass', 'overlay', 'panel', 'full', 'banner', 'ticker']) assert.equal(await mode({mode: m}), m);
    await call('POST', 'profiles', {source: 'tv-info', categories: {weather: {mode: 'glass'}, civil: {mode: 'glass'}}});
    assert.equal(await mode({source: 'tv-info', category: 'weather'}), 'glass');
    assert.equal(await mode({source: 'tv-info', category: 'civil'}), 'glass');
    assert.equal(await mode({source: 'tv-info', category: 'news'}), 'ticker');
}));

test('tickerPosition and tickerSize are settings, with defaults top and 46', () => withShard(async call => {
    let s = (await call('GET', 'settings')).json.settings;
    assert.deepEqual([s.defaultMode, s.tickerPosition, s.tickerSize], ['ticker', 'top', 46]);
    s = (await call('POST', 'settings', {tickerPosition: 'bottom', tickerSize: 60})).json.settings;
    assert.deepEqual([s.tickerPosition, s.tickerSize], ['bottom', 60]);
    assert.equal((await call('POST', 'settings', {tickerPosition: 'sideways'})).json.settings.tickerPosition, 'top');
    assert.ok((await call('GET', 'api')).json.enums.mode.includes('ticker'));
}));
