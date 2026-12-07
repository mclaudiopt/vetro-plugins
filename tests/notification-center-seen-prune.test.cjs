'use strict';
// Automatic cleanup of "seen" senders: a sender with no stored profile, never opened, that has not sent anything for
// SEEN_TTL_DAYS (30) is removed from the seen list at start. A sender with a stored profile is never removed, and a
// sender whose last activity is not saved (an old config) is treated as active now, so it is never removed by surprise.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const {EventEmitter} = require('events');

const folder = path.join(__dirname, '../plugins/notification-center');
const create = require(path.join(folder, 'index.js'));
const DAY = 24 * 60 * 60 * 1000;

function start(seed) {
    let config = JSON.parse(JSON.stringify(seed || {}));
    const shard = create({
        id: 'notification-center', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-prune-')),
        config: {get: () => JSON.parse(JSON.stringify(config)), set: v => { config = JSON.parse(JSON.stringify(v)); }},
        execute: () => Promise.reject(new Error('no exec')), queueFile: path.join(os.tmpdir(), 'nc-prune-q-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.json')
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
        setImmediate(() => { if (body != null) req.emit('data', typeof body === 'string' ? body : JSON.stringify(body)); req.emit('end'); });
    });
}
const seenOf = async s => (await call(s, 'GET', 'profiles')).json.seen;

test('a seen sender with no profile and inactive for 31 days is removed', async () => {
    const s = start({seen: {stale: ['goal']}, seenAt: {stale: Date.now() - 31 * DAY}});
    try {
        assert.ok(!Object.prototype.hasOwnProperty.call(await seenOf(s), 'stale'), 'the stale sender is forgotten');
    } finally { if (s.stop) s.stop(); }
});

test('a seen sender inactive for 29 days stays', async () => {
    const s = start({seen: {recent: ['goal']}, seenAt: {recent: Date.now() - 29 * DAY}});
    try {
        assert.ok(Object.prototype.hasOwnProperty.call(await seenOf(s), 'recent'), 'the recent sender stays');
    } finally { if (s.stop) s.stop(); }
});

test('a seen sender with a stored profile stays even after 100 days', async () => {
    const s = start({seen: {saved: ['goal']}, seenAt: {saved: Date.now() - 100 * DAY}, profiles: {saved: {enabled: true, key: 'a-valid-key-123'}}});
    try {
        assert.ok(Object.prototype.hasOwnProperty.call(await seenOf(s), 'saved'), 'a sender with a profile is never removed');
    } finally { if (s.stop) s.stop(); }
});

test('a seen sender without a stored date is not removed (treated as now)', async () => {
    const s = start({seen: {undated: ['goal']}});
    try {
        assert.ok(Object.prototype.hasOwnProperty.call(await seenOf(s), 'undated'), 'no date: never deleted by surprise');
    } finally { if (s.stop) s.stop(); }
});

test('a seen sender the panel opened stays even when inactive', async () => {
    const s = start({seen: {opened: ['goal']}, seenAt: {opened: Date.now() - 40 * DAY}, opened: {opened: true}});
    try {
        assert.ok(Object.prototype.hasOwnProperty.call(await seenOf(s), 'opened'), 'an opened sender is never removed');
    } finally { if (s.stop) s.stop(); }
});
