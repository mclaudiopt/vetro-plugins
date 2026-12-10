'use strict';
// Marquee (0.33.0): anim.t 'marquee' on a text, checked by scene.js and by the shipped helper (same rules; the helper is run with --check and --sim, no TV).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), cp = require('child_process');

const folder = path.join(__dirname, '../plugins/notification-center');
const scene = require(path.join(folder, 'scene.js'));
const strip = (anim, over) => Object.assign({t: 'text', x: 0, y: 0, w: 200, h: 30, c: 'ffffff', s: 20, v: 'AAAAAAAAAA', anim}, over || {});
const wrap = (...els) => ({area: {w: 400, h: 100}, hold: 30, els});
const bad = (s) => { const r = scene.validate(s); assert.equal(r.ok, false, JSON.stringify(s)); return r.error; };

test('scene.js accepts a marquee and its defaults, text up to 300 characters, and publishes the limits', () => {
    assert.equal(scene.validate(wrap(strip({t: 'marquee'}))).ok, true);
    assert.equal(scene.validate(wrap(strip({t: 'marquee', v: 40, gap: 0, n: 5, at: 60}, {s: 8, v: 'x'}))).ok, true);
    assert.equal(scene.validate(wrap(strip({t: 'marquee', v: 400, gap: 400, n: 1, at: 0}, {v: 'x'.repeat(300), s: 8}))).ok, true);
    assert.equal(scene.LIMITS.marqueeText, 300); assert.equal(scene.LIMITS.marquee, 60);
    // a text without a marquee keeps its 64 characters
    assert.match(bad(wrap(strip(undefined, {v: 'x'.repeat(65), anim: undefined}))), /v must be 1-64/);
    assert.match(bad(wrap(strip({t: 'marquee'}, {v: 'x'.repeat(301)}))), /v must be 1-300/);
});

test('scene.js refuses a bad marquee: wrong element, keys, ranges, more than one, alignment, longer than 60 s', () => {
    assert.match(bad(wrap({t: 'box', x: 0, y: 0, w: 10, h: 10, c: 'ffffff', anim: {t: 'marquee'}})), /marquee is for text only/);
    assert.match(bad(wrap(strip({t: 'marquee', d: 1}))), /anim\.d/);
    assert.match(bad(wrap(strip({t: 'marquee', amp: 20}))), /anim\.amp/);
    assert.match(bad(wrap(strip({t: 'marquee', from: 'l'}))), /anim\.from/);
    assert.match(bad(wrap(strip({t: 'marquee', out: true}))), /anim\.out/);
    for (const [k, v] of [['v', 39], ['v', 401], ['v', '100'], ['gap', -1], ['gap', 401], ['n', 0], ['n', 6], ['n', 1.5], ['at', -1], ['at', 61]]) assert.match(bad(wrap(strip({t: 'marquee', [k]: v}))), new RegExp('anim\.' + k + '$'), k + '=' + v);
    assert.match(bad(wrap(strip({t: 'marquee'}), strip({t: 'marquee'}, {y: 40}))), /more than 1 marquee/);
    assert.match(bad(wrap(strip({t: 'marquee'}, {al: 'r'}))), /al of a marquee/);
    assert.match(bad(wrap(strip({t: 'marquee'}, {al: 'c'}))), /al of a marquee/);
    assert.equal(scene.validate(wrap(strip({t: 'marquee'}, {al: 'l'}))).ok, true);
    // (300 x 0.55 x 120 + 400 + 400) / 40 = well over 60 s
    assert.match(bad(wrap(strip({t: 'marquee', v: 40, gap: 400}, {v: 'x'.repeat(300), s: 120, w: 400}))), /longer than 60 s/);
    assert.match(bad(wrap(strip({t: 'marquee', v: 40, n: 5}, {v: 'x'.repeat(40)}))), /longer than 60 s/);
    // a marquee still counts as animated (12 at most)
    const els = []; for (let i = 0; i < 11; i += 1) els.push({t: 'box', x: 0, y: 0, w: 10, h: 10, c: 'ffffff', anim: {t: 'bounce'}});
    assert.equal(scene.validate(wrap(...els, strip({t: 'marquee'}))).ok, true);
    assert.match(bad(wrap(...els, {t: 'box', x: 0, y: 0, w: 10, h: 10, c: 'ffffff', anim: {t: 'bounce'}}, strip({t: 'marquee'}))), /more than 12 animated/);
});

test('the shipped helper has the same rules and the simulated motion is the contract', {skip: !(() => { try { return cp.spawnSync('dotnet', ['--version']).status === 0; } catch (e) { return false; } })() && 'no dotnet here'}, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-marquee-'));
    fs.writeFileSync(path.join(dir, 'ncoverlay.dll'), zlib.gunzipSync(Buffer.from(fs.readFileSync(path.join(folder, 'overlay', 'ncoverlay.dll.b64'), 'ascii'), 'base64')));
    fs.writeFileSync(path.join(dir, 'ncoverlay.runtimeconfig.json'), '{"runtimeOptions":{"tfm":"netcoreapp3.1","framework":{"name":"Microsoft.NETCore.App","version":"3.1.0"}}}');
    const dll = path.join(dir, 'ncoverlay.dll'), job = path.join(dir, 'job.json');
    const put = s => fs.writeFileSync(job, JSON.stringify({cmd: 'show', seconds: 600, lanes: {bar: {id: 'm', images: {}, scene: s}}}) + '\n');
    const check = s => { put(s); const r = cp.spawnSync('dotnet', [dll, '--check', job], {encoding: 'utf8'}); return {code: r.status, out: String(r.stdout).trim()}; };
    const sim = (s, times) => { put(s); return cp.spawnSync('dotnet', [dll, '--sim', job, 'bar'].concat(times.map(String)), {encoding: 'utf8'}).stdout.split('\n').filter(Boolean).map(l => l.split(' ')[2]); };
    // same verdicts as scene.js
    const good = [wrap(strip({t: 'marquee'})), wrap(strip({t: 'marquee', v: 40, gap: 0, n: 5, at: 60}, {s: 8, v: 'x'})), wrap(strip({t: 'marquee'}, {v: 'x'.repeat(300), s: 8})), wrap(strip({t: 'marquee'}, {al: 'l'}))];
    for (const s of good) { assert.equal(scene.validate(s).ok, true); const r = check(s); assert.equal(r.code, 0, r.out); }
    const refused = [
        wrap({t: 'box', x: 0, y: 0, w: 10, h: 10, c: 'ffffff', anim: {t: 'marquee'}}), wrap(strip({t: 'marquee', d: 1})), wrap(strip({t: 'marquee', amp: 20})), wrap(strip({t: 'marquee', from: 'l'})), wrap(strip({t: 'marquee', out: true})),
        wrap(strip({t: 'marquee', v: 39})), wrap(strip({t: 'marquee', v: 401})), wrap(strip({t: 'marquee', gap: -1})), wrap(strip({t: 'marquee', gap: 401})), wrap(strip({t: 'marquee', n: 0})), wrap(strip({t: 'marquee', n: 6})), wrap(strip({t: 'marquee', at: 61})),
        wrap(strip({t: 'marquee'}), strip({t: 'marquee'}, {y: 40})), wrap(strip({t: 'marquee'}, {al: 'r'})), wrap(strip({t: 'marquee'}, {al: 'c'})), wrap(strip({t: 'marquee'}, {v: 'x'.repeat(301)})), wrap(strip(undefined, {v: 'x'.repeat(65), anim: undefined})),
        wrap(strip({t: 'marquee', v: 40, gap: 400}, {v: 'x'.repeat(300), s: 120, w: 400})), wrap(strip({t: 'marquee', v: 40, n: 5}, {v: 'x'.repeat(40)}))
    ];
    for (const s of refused) { assert.equal(scene.validate(s).ok, false, JSON.stringify(s)); const r = check(s); assert.equal(r.code, 3, JSON.stringify(s) + ' ' + r.out); assert.match(r.out, /^error\|/); }
    // motion (text estimated at 0.55 x 20 x 10 = 110 px; strip w 200; gap 50; 100 px/s: a lap lasts (110 + 200 + 50) / 100 = 3.6 s; 2 laps = 7.2 s)
    const m = (anim, over) => wrap(strip(Object.assign({t: 'marquee', v: 100, gap: 50, n: 2}, anim), over));
    assert.deepEqual(sim(m(), [0, 1, 2, 3.5, 3.6, 4.6, 7.1, 7.2, 9]), ['ffffff@200.0,0.0,1.00', 'ffffff@100.0,0.0,1.00', 'ffffff@0.0,0.0,1.00', 'ffffff@-150.0,0.0,1.00', 'ffffff@200.0,0.0,1.00', 'ffffff@100.0,0.0,1.00', 'ffffff@-150.0,0.0,1.00', '-', '-']);
    // `at` waits (hidden), the first lap starts then
    assert.deepEqual(sim(m({at: 2, n: 1}), [0, 1.9, 2, 3, 5.5, 5.7]), ['-', '-', 'ffffff@200.0,0.0,1.00', 'ffffff@100.0,0.0,1.00', 'ffffff@-150.0,0.0,1.00', '-']);
    // the end of the whole run is capped at 60 s (a long text that the estimate lets through is stopped by the helper at the real width); the default speed is 120 px/s
    assert.deepEqual(sim(wrap(strip({t: 'marquee', gap: 0}, {v: 'x'.repeat(10)})), [0, 1]), ['ffffff@200.0,0.0,1.00', 'ffffff@80.0,0.0,1.00']);
});

// The hub keeps a ticker until the text has run, whatever the sender asked for.
const create = require(path.join(folder, 'index.js'));
const {EventEmitter} = require('events');
const wait = ms => new Promise(r => setTimeout(r, ms));

function call(shard, method, sub, body) {
    return new Promise((resolve, reject) => {
        const req = new EventEmitter();
        req.method = method; req.url = '/' + sub; req.headers = {}; req.destroy = () => {};
        const res = {writeHead(code) { this.code = code; }, end(text) { let j = null; try { j = JSON.parse(text); } catch (e) { /* not JSON */ } resolve({code: this.code, json: j}); }};
        if (!shard.route(req, res, sub)) return reject(new Error('route not handled: ' + sub));
        setImmediate(() => { if (body != null) req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
    });
}

test('marqueeHold covers the whole run (generous width), at most 60 s, 0 without a marquee', () => {
    assert.equal(scene.marqueeHold(wrap({t: 'box', x: 0, y: 0, w: 10, h: 10, c: 'ffffff'})), 0);
    // text 10 x 20 x 0.65 = 130 px, strip 200, 100 px/s: one run 3.3 s, a lap with gap 50 is 3.8 s; at 2, 2 laps, + 1 s fade
    assert.equal(scene.marqueeHold(wrap(strip({t: 'marquee', v: 100, gap: 50, n: 2, at: 2}))), Math.ceil(2 + 3.8 + 3.3 + 1));
    assert.equal(scene.marqueeHold(wrap(strip({t: 'marquee', v: 40, n: 5}, {v: 'x'.repeat(300), s: 120}))), 60);
});

test('a ticker stays on screen until its text has run, even if the sender asked for less; hold 0 stays', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-hold-'));
    let config = {};
    const shard = create({
        id: 'notification-center', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-hold-shard-')),
        config: {get: () => JSON.parse(JSON.stringify(config)), set: v => { config = v; }},
        queueFile: path.join(os.tmpdir(), 'nc-hold-q-' + process.pid + '.json'),
        overlay: {dir, secondMs: 100}, sound: {gapMs: 0, waitMs: 0, songScale: 0.01},
        execute: () => Promise.resolve({exit_code: 0, stdout: '', stderr: ''})
    });
    if (shard.start) shard.start();
    const job = () => JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8'));
    try {
        const text = 'x'.repeat(40);
        const body = {message: 'm', source: 'hold-test', group: false, lane: 'bar', scene: wrap(strip({t: 'marquee', v: 100, gap: 50}, {v: text}))};
        body.scene.hold = 2;
        const need = scene.marqueeHold(body.scene);
        assert.ok(need > 5);
        const first = await call(shard, 'POST', 'notify', body); assert.equal(first.json.status, 'shown', JSON.stringify(first));
        await wait(100 * 4);   // 4 s: the 2 s the sender asked for are long gone
        assert.equal(job().lanes.bar.scene.hold, need);
        await wait(100 * (need + 3));
        assert.equal(job().lanes.bar || null, null, 'gone once the run is over');
        // the ticker look: duration 1 s, the long message still gets its whole run
        assert.equal((await call(shard, 'POST', 'notify', {message: 'y'.repeat(120), mode: 'ticker', duration: 1, group: false})).code, 200);
        await wait(100 * 5);
        assert.ok(job().lanes.bar.scene.hold > 10, 'the ticker is still there after 5 s');
        // hold 0 (until dismissed) is left alone
        assert.equal((await call(shard, 'POST', 'notify', Object.assign({}, body, {priority: 'high', scene: Object.assign({}, body.scene, {hold: 0})}))).code, 200);
        await wait(100 * 3);
        assert.equal(job().lanes.bar.scene.hold, 0);
    } finally { if (shard.stop) shard.stop(); }
});

test('the helper takes a ticker off just after its text has gone (fx.tail), not at the hold', {skip: !(() => { try { return cp.spawnSync('dotnet', ['--version']).status === 0; } catch (e) { return false; } })() && 'no dotnet here'}, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-tail-'));
    fs.writeFileSync(path.join(dir, 'ncoverlay.dll'), zlib.gunzipSync(Buffer.from(fs.readFileSync(path.join(folder, 'overlay', 'ncoverlay.dll.b64'), 'ascii'), 'base64')));
    fs.writeFileSync(path.join(dir, 'ncoverlay.runtimeconfig.json'), '{"runtimeOptions":{"tfm":"netcoreapp3.1","framework":{"name":"Microsoft.NETCore.App","version":"3.1.0"}}}');
    const job = path.join(dir, 'job.json');
    const sim = (fx, times) => {
        const s = wrap(strip({t: 'marquee', v: 100, gap: 50}));   // 110 px estimated + 200 px strip at 100 px/s: gone at 3.1 s
        fs.writeFileSync(job, JSON.stringify({cmd: 'show', seconds: 600, lanes: {bar: {id: 'm', images: {}, scene: s, fx}}}) + '\n');
        return cp.spawnSync('dotnet', [path.join(dir, 'ncoverlay.dll'), '--sim', job, 'bar'].concat(times.map(String)), {encoding: 'utf8'}).stdout.split('\n').filter(Boolean).map(l => l.split(' ')[1]);
    };
    assert.deepEqual(sim({tail: 0.3}, [1, 3.4, 4.5]), ['f=1.00', 'f=1.00', 'f=0.00']);
    assert.deepEqual(sim({}, [1, 4.5, 20]), ['f=1.00', 'f=1.00', 'f=1.00'], 'without tail the hold (30 s) rules');
});

test('a high notice never cuts another high one: they run one after the other; a high one still takes over a normal one', () => {
    const h = scene.create();
    const put = (id, priority) => { scene.offer(h, 'bar', {id, priority, show: 10, ttl: 600, data: {}}, 0); scene.step(h, 0); };
    put('n', ''); put('h1', 'high');
    assert.equal(h.lanes.bar.cur.id, 'h1', 'high takes the lane from a normal one');
    put('h2', 'high'); put('h3', 'high');
    assert.equal(h.lanes.bar.cur.id, 'h1', 'the high one on screen stays');
    assert.deepEqual(h.lanes.bar.queue.map(i => i.id), ['h2', 'h3', 'n']);
    scene.step(h, 10); assert.equal(h.lanes.bar.cur.id, 'h2');
    scene.step(h, 20); assert.equal(h.lanes.bar.cur.id, 'h3');
    scene.step(h, 30); assert.equal(h.lanes.bar.cur.id, 'n');
});
