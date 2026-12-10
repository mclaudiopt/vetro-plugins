'use strict';
// Scenes (0.31.0): the format and its checker, the lanes, the built-in looks, POST notify with `scene`, show and dismiss, and the shipped helper reading the same scenes.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), cp = require('child_process');
const {EventEmitter} = require('events');

const folder = path.join(__dirname, '../plugins/notification-center');
const create = require(path.join(folder, 'index.js'));
const scene = require(path.join(folder, 'scene.js'));
const examples = JSON.parse(fs.readFileSync(path.join(folder, 'examples.json'), 'utf8'));
const wait = ms => new Promise(r => setTimeout(r, ms));
const clone = o => JSON.parse(JSON.stringify(o));

function start(options = {}) {
    let config = options.config || {};
    const commands = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-scene-'));
    const ctx = {
        id: 'notification-center', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-scene-shard-')),
        config: {get: () => clone(config), set: v => { config = clone(v); }},
        queueFile: path.join(os.tmpdir(), 'nc-q-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.json'),
        overlay: {dir, secondMs: options.secondMs || 0}, sound: {gapMs: 0, waitMs: 0, songScale: 0.01}
    };
    if (options.execute !== null) ctx.execute = cmd => { commands.push(cmd); return Promise.resolve({exit_code: 0, stdout: '', stderr: ''}); };
    const shard = create(ctx);
    if (shard.start) shard.start();
    return {shard, commands, dir};
}
function call(shard, method, sub, body, headers) {
    return new Promise((resolve, reject) => {
        const req = new EventEmitter();
        req.method = method; req.url = '/' + sub; req.headers = headers || {}; req.destroy = () => {};
        const res = {writeHead(code) { this.code = code; }, end(text) { let j = null; try { j = JSON.parse(text); } catch (e) { /* not JSON */ } resolve({code: this.code, json: j, text}); }};
        if (!shard.route(req, res, sub)) return reject(new Error('route not handled: ' + method + ' ' + sub));
        setImmediate(() => { if (body != null) req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
    });
}
async function withShard(fn, options) {
    const s = start(options);
    try { await fn(s.shard, s.commands, s.dir); } finally { if (s.shard.stop) s.shard.stop(); }
}
const job = dir => JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8'));
const ex = name => clone(examples.examples.find(e => e.name.startsWith(name)).body);
const box = (w, h, extra) => Object.assign({t: 'box', x: 0, y: 0, w, h, c: '112233'}, extra);
const mini = extra => Object.assign({area: {w: 300, h: 100, anchor: 'tl'}, els: [box(300, 100)]}, extra);

test('the checker accepts the scenes of examples.json and refuses the bad ones with the reason', () => {
    assert.ok(examples.examples.length >= 4 && examples.invalid.length >= 8);
    for (const e of examples.examples) assert.equal(scene.validate(e.body.scene).ok, true, e.name);
    for (const e of examples.invalid) {
        const r = scene.validate(e.body.scene, e.body.lane);
        assert.equal(r.ok, false, e.name);
        assert.equal(r.error, e.error, e.name);
    }
});

test('the format: limits, new anchors, rounded boxes, and nothing is corrected', () => {
    const bad = (s, why) => { const r = scene.validate(s); assert.equal(r.ok, false, why); return r.error; };
    assert.equal(scene.validate(mini({v: 1, opacity: 20, hold: 0})).ok, true);
    assert.equal(scene.validate(mini({area: {w: 900, h: 300, anchor: 'cc'}, els: [box(900, 300, {r: 40, c2: '000000', edge: 'ffffff'})]})).ok, true);
    assert.equal(scene.validate(mini({area: {w: 1920, h: 200, anchor: 'tc', margin: 0}, els: [box(1920, 200)]})).ok, true);
    bad(mini({v: 2}), 'version'); bad(mini({opacity: 19}), 'opacity'); bad(mini({hold: 3601}), 'hold'); bad(mini({extra: 1}), 'unknown key');
    bad(mini({area: {w: 300, h: 100, anchor: 'mc'}}), 'anchor');
    assert.match(bad(mini({els: [box(300, 100, {r: 61})]}), 'radius'), /\br\b/);
    assert.match(bad(mini({els: [box(300, 100, {r: 10, pulse: {c: 'ffffff'}})]}), 'pulse on a rounded box'), /pulse/);
    assert.match(bad(mini({els: [{t: 'text', x: 0, y: 0, w: 100, h: 40, c: 'ffffff', v: 'x'.repeat(65)}]}), 'text length'), /1-64/);
    assert.equal(scene.validate(mini({els: [{t: 'text', x: 0, y: 0, w: 100, h: 40, c: 'ffffff', v: 'x'.repeat(64)}]})).ok, true);
    assert.match(bad(mini({els: [{t: 'img', x: 0, y: 0, w: 10, h: 10, src: '/etc/passwd'}]}), 'path'), /src/);
    assert.match(bad(mini({els: new Array(41).fill(box(10, 10))}), '41 elements'), /40 elements/);
    assert.match(bad(mini({els: [box(300, 100, {c: 'x'.repeat(5000)})]}), 'size'), /4096/);
    assert.match(bad(mini({area: {w: 300, h: 1070, anchor: 'tl', margin: 60}, els: [box(300, 100)]}), 'outside the screen'), /outside the screen/);
    // twelve animated elements at most
    const many = n => mini({els: new Array(n).fill(box(10, 10, {anim: {t: 'bounce'}}))});
    assert.equal(scene.validate(many(12)).ok, true);
    assert.match(bad(many(13), '13 animated'), /animated/);
});

test('lanes: one scene at a time, urgent first, the same key replaces, a panel puts the others aside', () => {
    const h = scene.create(), item = (id, extra) => Object.assign({id, show: 5, scene: {}, data: {}}, extra);
    scene.offer(h, 'bar', item('a'), 0); scene.offer(h, 'bar', item('b'), 0);
    assert.deepEqual(scene.step(h, 0).map(c => c.lane + ':' + c.item.id), ['bar:a']);
    scene.offer(h, 'bar', item('urgent', {priority: 'high'}), 1);
    assert.equal(scene.step(h, 1)[0].item.id, 'urgent');
    assert.equal(scene.step(h, 6)[0].item.id, 'a', 'the one that was put aside comes back, with the time it had left');
    assert.deepEqual(scene.offer(h, 'bar', item('a2', {key: 'k'}), 6), []);
    assert.deepEqual(scene.offer(h, 'bar', item('a3', {key: 'k'}), 7), ['a2'], 'the same key replaces the one that waits');
    scene.offer(h, 'panel', item('big'), 8);
    const changes = scene.step(h, 8);
    assert.equal(h.lanes.panel.cur.id, 'big');
    assert.equal(h.lanes.bar.cur, null, 'the bar is put aside while the panel is up');
    assert.ok(changes.some(c => c.lane === 'bar' && c.item === null));
    assert.deepEqual(scene.remove(h, it => it.id === 'big'), ['big']);
    scene.step(h, 9);
    assert.ok(h.lanes.bar.cur, 'and comes back');
    // waiting too long, and a full queue
    const g = scene.create();
    scene.offer(g, 'corner', item('c1', {show: 100}), 0); scene.offer(g, 'corner', item('c2', {ttl: 3}), 0); scene.step(g, 0); scene.step(g, 4);
    assert.deepEqual(g.out, [{id: 'c2', why: 'waited too long'}]);
    for (let i = 0; i < scene.MAX_QUEUE; i++) scene.offer(g, 'corner', item('q' + i, {key: 'q' + i}), 5);
    assert.equal(scene.isFull(g, 'corner', {priority: ''}), true);
    assert.equal(scene.isFull(g, 'corner', {priority: 'high'}), false);
    assert.equal(scene.isFull(g, 'corner', {key: 'q0'}), false, 'only a new key can be full');
});

test('the built-in looks are valid scenes for any text and any pictures, and keep the old sizes', () => {
    const texts = ['', 'x', 'a very long message '.repeat(12), '\u{1F600} emoji \u{1F600}'.repeat(20), 'w'.repeat(300), 'line\nbreak\ttab'];
    for (const kind of ['glass', 'panel']) for (const motion of [true, false]) for (const top of [true, false]) for (const t of texts) for (const imgs of [[0, 0], [1, 0], [0, 1], [1, 1]]) for (const title of ['', 'Title', 'T'.repeat(200)]) {
        const r = scene.look(kind, {title, message: t, color: 'ee5a74', images: imgs.map(Boolean), highlight: imgs[0] ? 'image' : '', opacity: 88, motion, top, duration: 8});
        const v = scene.validate(r.scene);
        assert.equal(v.ok, true, kind + ' ' + (v.error || ''));
        assert.equal(r.lane, kind === 'panel' ? 'panel' : 'bar');
        if (kind === 'glass') { assert.equal(r.scene.area.w, 1600); assert.equal(r.scene.area.margin, 90); }
        else { assert.deepEqual([r.scene.area.w, r.scene.area.h], [1760, 940]); assert.ok(r.scene.opacity >= 94); }
    }
    const lines = scene.wrap('one two three four five six seven eight nine ten', 15, 2);
    assert.deepEqual(lines, ['one two three', 'four five six …']);
});

test('the hub, its source and its examples know no subject (nothing about football or news)', () => {
    const subject = /\b(gol[o|s]?|goals?|futebol|football|soccer|cart[aã]o|yellow card|red card|half.?time|minutes?)\b/i;
    for (const f of ['scene.js', '../../helpers/notification-center/src/Draw.cs', '../../helpers/notification-center/src/Scene.cs', '../../helpers/notification-center/src/Png.cs', 'examples.json']) assert.doesNotMatch(fs.readFileSync(path.join(folder, f), 'utf8'), subject, f);
});

test('POST notify with a scene draws it in its lane; the request without one is as before', () => withShard(async (s, commands, dir) => {
    const body = ex('corner');
    const r = await call(s, 'POST', 'notify', body);
    assert.equal(r.code, 200);
    assert.equal(r.json.effective.mode, 'scene');
    assert.equal(r.json.status, 'shown');
    await wait(30);
    assert.deepEqual(Object.keys(job(dir).lanes), ['corner']);
    assert.deepEqual(job(dir).lanes.corner.scene, body.scene, 'the hub draws exactly what it was sent');
    assert.equal(commands.length, 1);
    assert.match(commands[0], /then echo running; else if .*; then kill \$\(cat \$P\); sleep 1; fi; \( N=; nice -n -10 true .*DOTNET_EnableDiagnostics=0 \$N dotnet/, 'a running helper is kept; one older than its dll is replaced (the kill is only in that branch)');
    const rec = (await call(s, 'GET', 'recent')).json.recent[0];
    assert.equal(rec.mode, 'scene');
    assert.equal((await call(s, 'GET', 'notifications')).json.notifications.length, 0, 'not in the queue the app and the banner service read');
    // a plain request in the other lane keeps working next to it
    await call(s, 'POST', 'notify', {message: 'plain', mode: 'glass', group: false});
    await wait(30);
    assert.deepEqual(Object.keys(job(dir).lanes).sort(), ['bar', 'corner']);
    // and a request that says no look still follows defaultMode
    assert.equal((await call(s, 'POST', 'notify', {message: 'm', open: false, group: false})).json.effective.mode, 'ticker');
}));

test('a scene that is not valid is refused whole with 400 and the reason, and is logged', () => withShard(async (s, commands, dir) => {
    for (const e of examples.invalid) {
        const r = await call(s, 'POST', 'notify', e.body);
        assert.equal(r.code, 400, e.name);
        assert.equal(r.json.error, 'scene refused: ' + e.error, e.name);
    }
    assert.equal(commands.length, 0);
    assert.equal(fs.existsSync(path.join(dir, 'job.json')), false);
    assert.equal((await call(s, 'POST', 'notify', Object.assign(ex('corner'), {lane: 'middle'}))).code, 400);
    assert.equal((await call(s, 'POST', 'notify', Object.assign(ex('corner'), {scene: 'not an object'}))).code, 400);
    assert.equal((await call(s, 'GET', 'recent')).json.recent[0].status, 'rejected');
}));

test('GET api announces scene, show and dismiss, and describes the format and the lanes', async () => {
    await withShard(async s => {
        const d = (await call(s, 'GET', 'api')).json;
        for (const f of ['scene', 'show', 'dismiss']) assert.ok(d.features.includes(f), f);
        assert.deepEqual(d.scene.lanes, ['bar', 'corner', 'panel']);
        assert.equal(d.scene.version, 1);
        assert.equal(d.scene.limits.bytes, 4096);
        for (const f of ['scene', 'lane', 'image3']) assert.ok(d.fields[f], f);
        for (const r of ['show', 'dismiss', 'examples']) assert.ok(d.endpoints.some(e => e.path === r), r);
        assert.ok(!d.enums.mode.includes('scene'), 'scene is not a mode a request names');
        const e = (await call(s, 'GET', 'examples')).json;
        assert.deepEqual(e, examples);
    });
    // without exec permission the helper cannot run, so the feature is not announced, and a scene is ignored: the message shows as usual
    await withShard(async s => {
        assert.ok(!(await call(s, 'GET', 'api')).json.features.includes('scene'));
        const r = await call(s, 'POST', 'notify', ex('corner'));
        assert.equal(r.code, 200);
        assert.equal(r.json.effective.mode, 'banner');
    }, {execute: null});
});

test('quiet hours, the emitter switch, its key and its rate apply to a scene as to any notification', () => withShard(async (s, commands, dir) => {
    await call(s, 'POST', 'settings', {quiet: {enabled: true, from: '00:00', to: '23:59', allow: 'alert'}});
    const quiet = await call(s, 'POST', 'notify', ex('corner'));
    assert.equal(quiet.json.status, 'suppressed');
    assert.equal(commands.length, 0);
    const high = await call(s, 'POST', 'notify', Object.assign(ex('bar'), {priority: 'high'}));
    assert.equal(high.json.status, 'shown');
    await call(s, 'POST', 'settings', {quiet: {enabled: false}});
    await call(s, 'POST', 'profiles', {source: 'nc-test', enabled: false});
    assert.equal((await call(s, 'POST', 'notify', ex('panel'))).code, 403);
    await call(s, 'POST', 'profiles', {source: 'nc-test', enabled: true, key: 'secretkey1'});
    assert.equal((await call(s, 'POST', 'notify', ex('panel'))).code, 403, 'a key is needed');
    assert.equal((await call(s, 'POST', 'notify', ex('panel'), {'x-nc-key': 'secretkey1'})).code, 200);
}));

test('dismiss takes a source or one key off the screen and out of the waiting lists; show brings the last scene back for a while', () => withShard(async (s, commands, dir) => {
    const a = ex('corner'), b = ex('bar');
    await call(s, 'POST', 'notify', a); await call(s, 'POST', 'notify', b);
    await wait(30);
    assert.deepEqual(Object.keys(job(dir).lanes).sort(), ['bar', 'corner']);
    assert.equal((await call(s, 'POST', 'dismiss', {replace: 'ex-bar'})).code, 400, 'a source is needed');
    const d1 = await call(s, 'POST', 'dismiss', {source: 'nc-test', replace: 'ex-bar'});
    assert.deepEqual([d1.code, d1.json.dismissed], [200, 1]);
    await wait(30);
    assert.deepEqual(Object.keys(job(dir).lanes), ['corner']);
    // show: the last scene with that key, with the hold it is asked for
    const sh = await call(s, 'POST', 'show', {source: 'nc-test', replace: 'ex-bar', seconds: 90});
    assert.equal(sh.code, 200);
    await wait(30);
    assert.equal(job(dir).lanes.bar.scene.hold, 90);
    assert.equal((await call(s, 'POST', 'show', {source: 'nc-test', replace: 'never-sent', seconds: 5})).code, 404);
    assert.equal((await call(s, 'POST', 'show', {source: 'nc-test', replace: 'ex-bar', seconds: 0})).code, 400);
    const d2 = await call(s, 'POST', 'dismiss', {source: 'nc-test'});
    assert.equal(d2.json.dismissed, 2);
    await wait(30);
    assert.deepEqual(job(dir).lanes, {});
    assert.equal((await call(s, 'POST', 'dismiss', {source: 'nc-test'})).json.dismissed, 0);
}));

test('lanes keep time: the next scene waits for the one on screen, then takes the lane', () => withShard(async (s, commands, dir) => {
    const one = ex('minimal'), two = ex('minimal');
    one.scene.hold = 1; two.scene.hold = 1; two.replace = 'second'; two.message = 'second';
    const r1 = await call(s, 'POST', 'notify', one), r2 = await call(s, 'POST', 'notify', two);
    assert.deepEqual([r1.json.status, r2.json.status], ['shown', 'queued']);
    await wait(60);
    assert.equal(job(dir).lanes.bar.id, r1.json.id);
    await wait(300);
    assert.equal(job(dir).lanes.bar.id, r2.json.id, 'the second one came up when the first ran its hold');
    await wait(350);
    assert.deepEqual(job(dir).lanes, {}, 'and the lane is empty at the end');
    // a waiting one that waits too long expires
    const slow = ex('minimal'); slow.scene.hold = 0; slow.replace = 'forever';
    const quick = ex('minimal'); quick.replace = 'quick'; quick.ttl = 1; quick.message = 'quick';
    await call(s, 'POST', 'notify', slow);
    const q = await call(s, 'POST', 'notify', quick);
    assert.equal(q.json.status, 'queued');
    await wait(1500);
    const st = (await call(s, 'GET', 'notify-status?id=' + q.json.id)).json;
    assert.equal(st.status, 'expired');
}, {secondMs: 100}));

test('the shipped helper reads every scene the hub can send (same rules as scene.js)', {skip: !(() => { try { return cp.spawnSync('dotnet', ['--version']).status === 0; } catch (e) { return false; } })() && 'no dotnet here'}, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-helper-'));
    fs.writeFileSync(path.join(dir, 'ncoverlay.dll'), zlib.gunzipSync(Buffer.from(fs.readFileSync(path.join(folder, 'overlay', 'ncoverlay.dll.b64'), 'ascii'), 'base64')));
    fs.writeFileSync(path.join(dir, 'ncoverlay.runtimeconfig.json'), '{"runtimeOptions":{"tfm":"netcoreapp3.1","framework":{"name":"Microsoft.NETCore.App","version":"3.1.0"}}}');
    const run = (lanes, extra) => {
        fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({cmd: 'show', seconds: 600, lanes}) + '\n');
        const r = cp.spawnSync('dotnet', [path.join(dir, 'ncoverlay.dll'), '--check', path.join(dir, 'job.json')].concat(extra || []), {encoding: 'utf8'});
        return {code: r.status, out: String(r.stdout).trim()};
    };
    const looks = [];
    for (const kind of ['glass', 'panel']) for (const motion of [true, false]) looks.push(scene.look(kind, {title: 'Title', message: 'Some message to show on two lines maybe, or only one of them', color: 'ffb020', images: [true, true], highlight: 'image2', opacity: 70, motion, top: !motion, duration: 8}));
    for (const l of looks) { const r = run({[l.lane]: {id: 'x1', images: {}, scene: l.scene}}); assert.equal(r.code, 0, r.out); assert.match(r.out, /^show\|600\|(bar|panel)\|x1\|(bc|tc|cc)\|/); }
    const all = {corner: {id: 'c', images: {}, scene: ex('corner').scene}, bar: {id: 'b', images: {}, scene: ex('bar').scene}, panel: {id: 'p', images: {}, scene: ex('panel').scene}};
    const r3 = run(all);
    assert.equal(r3.code, 0, r3.out);
    assert.match(r3.out, /corner\|c\|tl\|430x\d+\|60,60\|55\|12\|/);
    assert.match(r3.out, /bar\|b\|bc\|/); assert.match(r3.out, /panel\|p\|cc\|900x300\|510,390\|90\|10\|/);
    // the bad scenes are refused by the helper too (a different reason text is fine: what matters is that both refuse)
    for (const e of examples.invalid) { const r = run({bar: {id: 'z', images: {}, scene: e.body.scene}}); assert.equal(r.code, 3, e.name + ' ' + r.out); assert.match(r.out, /^error\|/); }
    // a picture path outside the job folder, an unknown lane and an unknown key are refused
    assert.equal(run({bar: {id: 'z', images: {image: '/etc/passwd'}, scene: ex('minimal').scene}}).code, 3);
    assert.equal(run({middle: {id: 'z', images: {}, scene: ex('minimal').scene}}).code, 3);
    // the motion of the looks (fx): in after 0.6 s over 0.6 s sliding 90 px, out over the last 0.4 s; off: still, then gone; a sender's scene cannot carry fx
    const simFx = (name, l, times) => cp.spawnSync('dotnet', [path.join(dir, 'ncoverlay.dll'), '--sim', path.join(dir, name + '.json'), l.lane].concat(times), {encoding: 'utf8'}).stdout.split('\n').filter(Boolean).map(x => x.split(' ').slice(1, 3).join(' '));
    for (const [name, motion, want] of [['fxon', true, ['f=0.00 s=90', 'f=0.00 s=90', 'f=0.50 s=45', 'f=1.00 s=0', 'f=0.50 s=45', 'f=0.00 s=90']], ['fxoff', false, ['f=1.00 s=0', 'f=1.00 s=0', 'f=1.00 s=0', 'f=1.00 s=0', 'f=1.00 s=0', 'f=0.00 s=0']]]) {
        const l = scene.look('glass', {title: 'T', message: 'm', color: 'ffb020', images: [true, true], highlight: 'image', opacity: 80, motion, top: false, duration: 8});
        fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify({cmd: 'show', seconds: 600, lanes: {[l.lane]: {id: 'a', images: {}, scene: l.scene, fx: l.fx}}}) + '\n');
        assert.deepEqual(simFx(name, l, ['0', '0.5', '0.9', '1.5', '7.8', '8.2']).map(x => x.replace(/ g=.*/, '')), want, name);
    }
    const bad = (fx) => { fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({cmd: 'show', seconds: 600, lanes: {bar: {id: 'a', images: {}, scene: mini(), fx}}}) + '\n'); return cp.spawnSync('dotnet', [path.join(dir, 'ncoverlay.dll'), '--check', path.join(dir, 'job.json')], {encoding: 'utf8'}).status; };
    assert.equal(bad({delay: 0.6, in: 0.6, slide: 90, from: 'b'}), 0);
    for (const fx of [{slide: 500}, {from: 'x'}, {extra: 1}, {run: {c: 'zzzzzz'}}, {run: {x: 1}}, 'fast']) assert.equal(bad(fx), 3, JSON.stringify(fx));
    assert.equal(scene.validate(Object.assign(mini(), {fx: {in: 1}})).ok, false, 'fx is not part of a sender scene');
    // the simulated time: fade in over 0.4 s, hold, fade out over 0.8 s
    fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({cmd: 'show', seconds: 600, lanes: {bar: {id: 'a', images: {}, scene: mini({hold: 2})}}}) + '\n');
    const sim = cp.spawnSync('dotnet', [path.join(dir, 'ncoverlay.dll'), '--sim', path.join(dir, 'job.json'), 'bar', '0', '0.2', '1', '2.4', '3'], {encoding: 'utf8'}).stdout.split('\n');
    assert.deepEqual(sim.slice(0, 5).map(l => l.split(' ')[1]), ['f=0.00', 'f=0.50', 'f=1.00', 'f=0.50', 'f=0.00']);
});
