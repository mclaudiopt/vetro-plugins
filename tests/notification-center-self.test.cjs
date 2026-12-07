'use strict';
// The panel tests itself through the internal notify-self / dismiss-self routes: those sends never need the
// sender's key (the Shard owner is testing their own display), while the public notify / dismiss still do.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const {EventEmitter} = require('events');

const folder = path.join(__dirname, '../plugins/notification-center');
const create = require(path.join(folder, 'index.js'));
const examples = JSON.parse(fs.readFileSync(path.join(folder, 'examples.json'), 'utf8'));

function start() {
    let config = {settings: {defaultMode: 'banner'}};
    const shard = create({
        id: 'notification-center', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-self-')),
        config: {get: () => JSON.parse(JSON.stringify(config)), set: v => { config = JSON.parse(JSON.stringify(v)); }},
        queueFile: path.join(os.tmpdir(), 'nc-self-q-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.json'),
        execute: () => Promise.reject(new Error('no exec'))
    });
    if (shard.start) shard.start();
    return shard;
}
function call(shard, method, sub, body, headers) {
    return new Promise((resolve, reject) => {
        const req = new EventEmitter();
        req.method = method; req.url = '/' + sub; req.headers = headers || {}; req.destroy = () => {};
        const res = {writeHead(code) { this.code = code; }, end(text) { let j = null; try { j = JSON.parse(text); } catch (e) { /* not JSON */ } resolve({code: this.code, json: j, text}); }};
        if (!shard.route(req, res, sub)) return reject(new Error('route not handled: ' + method + ' ' + sub));
        setImmediate(() => { if (body != null) req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))); req.emit('end'); });
    });
}
// The exact body the panel's "Experimentar" examples send (from examples.json), with group:false like the panel.
const ex = name => Object.assign(JSON.parse(JSON.stringify(examples.examples.find(e => e.name.startsWith(name)).body)), {group: false});

test('an emitter with a stored key still needs it on the public notify route', async () => {
    const s = start();
    try {
        await call(s, 'POST', 'profiles', {source: 'nc-test', enabled: true, key: 'secretkey1'});
        assert.equal((await call(s, 'POST', 'notify', ex('panel'))).code, 403, 'no key is refused');
        assert.equal((await call(s, 'POST', 'notify', ex('panel'), {'x-nc-key': 'wrong-key-1'})).code, 403, 'a wrong key is refused');
        assert.equal((await call(s, 'POST', 'notify', ex('panel'), {'x-nc-key': 'secretkey1'})).code, 200, 'the right key still works');
    } finally { if (s.stop) s.stop(); }
});

test('the panel test send is accepted even when that sender has a key', async () => {
    const s = start();
    try {
        await call(s, 'POST', 'profiles', {source: 'nc-test', enabled: true, key: 'secretkey1'});
        const r = await call(s, 'POST', 'notify-self', ex('panel'));
        assert.equal(r.code, 200, r.text);
        assert.equal((await call(s, 'GET', 'recent')).json.recent[0].source, 'nc-test');
    } finally { if (s.stop) s.stop(); }
});

test('notify-self cannot speak as another source: it always acts as the test source', async () => {
    const s = start();
    try {
        await call(s, 'POST', 'profiles', {source: 'thermostat', enabled: true, key: 'thermo-key-1'});
        const r = await call(s, 'POST', 'notify-self', {message: 'spoof', source: 'thermostat'});
        assert.equal(r.code, 200);
        assert.equal((await call(s, 'GET', 'recent')).json.recent[0].source, 'nc-test', 'the source in the body is ignored');
    } finally { if (s.stop) s.stop(); }
});

test('remove from screen uses dismiss-self and works with a keyed test source', async () => {
    const s = start();
    try {
        await call(s, 'POST', 'profiles', {source: 'nc-test', enabled: true, key: 'secretkey1'});
        const d = await call(s, 'POST', 'dismiss-self', {source: 'nc-test'});
        assert.equal(d.code, 200, d.text);
    } finally { if (s.stop) s.stop(); }
});
