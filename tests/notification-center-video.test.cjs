'use strict';
// Live video in a scene (0.32.0): the `video` element, the hub that checks and relays it, the status `failed` when the helper reports a dead video, and the shipped helper reading the same rules.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), cp = require('child_process');
const {EventEmitter} = require('events');

const folder = path.join(__dirname, '../plugins/notification-center');
const create = require(path.join(folder, 'index.js'));
const scene = require(path.join(folder, 'scene.js'));
const wait = ms => new Promise(r => setTimeout(r, ms));
const clone = o => JSON.parse(JSON.stringify(o));

const CAM = 'rtsp://192.168.1.23/stream/1';
const vid = extra => Object.assign({t: 'video', x: 0, y: 0, w: 480, h: 270, src: CAM}, extra);
const corner = (els, extra) => Object.assign({area: {w: 480, h: 270, anchor: 'br', margin: 40}, hold: 30, els: els || [vid()]}, extra);

const GOOD = [CAM, 'rtsp://192.168.1.23:554/stream/1', 'http://cam.local/live.mjpg', 'https://example.org/a/b.m3u8?x=1&y=2', 'rtsp://10.0.0.5'];
const BAD = ['', 'ftp://a/b', 'rtsp://', 'rtsp:///x', 'rtsp://a/b c', 'rtsp://a/b;reboot', 'rtsp://a/b|x', 'rtsp://a/$(x)', 'rtsp://a/`x`', 'rtsp://a/b"c', "rtsp://a/b'c", 'rtsp://a/b!c', 'rtsp://u:p@a/b', 'rtsp://a/b#c', 'rtsp://a/b\nc', 'rtsp://-a/b', 'rtsp://a_b/c', 'file:///etc/passwd', 'RTSP://a/b', 'rtsp://a/' + 'x'.repeat(200), 42, null, {}];

test('the checker accepts one video in the corner lane and nothing else', () => {
    assert.equal(scene.validate(corner(), 'corner').ok, true);
    assert.equal(scene.validate(corner([{t: 'box', x: 0, y: 0, w: 480, h: 270, c: '000000'}, vid({x: 10, y: 10, w: 320, h: 180})]), 'corner').ok, true, 'next to other elements');
    for (const lane of ['bar', 'panel', undefined, 'other']) assert.match(scene.validate(corner(), lane).error, /video is only for the corner lane/, String(lane));
    assert.match(scene.validate(corner([vid(), vid({x: 240, w: 200, h: 100})]), 'corner').error, /more than 1 video/);
    for (const k of [{until: 5}, {anim: {t: 'bounce'}}, {c: 'ffffff'}, {pulse: {c: 'ffffff'}}, {r: 4}, {v: 'x'}, {extra: 1}]) assert.match(scene.validate(corner([vid(k)]), 'corner').error, /unknown key/, JSON.stringify(k));
    assert.match(scene.validate(corner([vid({x: 100})]), 'corner').error, /outside the area/);
    for (const [w, h] of [[63, 270], [641, 270], [480, 35], [480, 361]]) assert.match(scene.validate(corner([vid({w, h})], {area: {w: 700, h: 400, anchor: 'br'}}), 'corner').error, /of a video must be/, w + 'x' + h);
    assert.equal(scene.validate(corner([vid({w: 64, h: 36})], {area: {w: 64, h: 36, anchor: 'br'}}), 'corner').ok, true);
    assert.equal(scene.validate(corner([vid({w: 640, h: 360})], {area: {w: 640, h: 360, anchor: 'br'}}), 'corner').ok, true);
    const noSrc = vid(); delete noSrc.src;
    assert.match(scene.validate(corner([noSrc]), 'corner').error, /src of a video/);
    // the pictures still work as before, and the image names are not video addresses
    assert.equal(scene.validate({area: {w: 100, h: 100}, els: [{t: 'img', x: 0, y: 0, w: 50, h: 50, src: 'image2'}]}, 'corner').ok, true);
    assert.match(scene.validate({area: {w: 100, h: 100}, els: [{t: 'img', x: 0, y: 0, w: 50, h: 50, src: CAM}]}, 'corner').error, /src must be image/);
    assert.match(scene.validate({area: {w: 480, h: 270}, els: [{t: 'box', x: 0, y: 0, w: 5, h: 5, c: '000000', src: CAM}]}, 'corner').error, /unknown key src/);
});

test('which addresses a video may have', () => {
    for (const u of GOOD) assert.equal(scene.videoUrl(u), true, u);
    for (const u of BAD) assert.equal(scene.videoUrl(u), false, String(u).slice(0, 40));
    assert.equal(scene.videoUrl('rtsp://a/' + 'x'.repeat(191)), true, '200 characters');
    assert.equal(scene.videoUrl('rtsp://a/' + 'x'.repeat(192)), false, '201 characters');
    assert.equal(scene.videoOf(corner()).src, CAM);
    assert.equal(scene.videoOf({els: [{t: 'box'}]}), null);
});

function start(options = {}) {
    let config = {};
    const commands = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-video-'));
    const ctx = {
        id: 'notification-center', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-video-shard-')),
        config: {get: () => clone(config), set: v => { config = clone(v); }},
        queueFile: path.join(os.tmpdir(), 'nc-vq-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.json'),
        overlay: {dir, secondMs: options.secondMs || 0}, sound: {gapMs: 0, waitMs: 0, songScale: 0.01}
    };
    ctx.execute = cmd => { commands.push(cmd); return Promise.resolve({exit_code: 0, stdout: '', stderr: ''}); };
    const shard = create(ctx);
    if (shard.start) shard.start();
    return {shard, commands, dir};
}
function call(shard, method, sub, body) {
    return new Promise((resolve, reject) => {
        const req = new EventEmitter();
        req.method = method; req.url = '/' + sub; req.headers = {}; req.destroy = () => {};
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
const note = extra => Object.assign({message: 'Gate open', source: 'gate', category: 'door', lane: 'corner', scene: corner()}, extra);

test('POST notify with a video: the hub relays exactly the scene, advertises the feature and refuses what is not allowed', () => withShard(async (s, commands, dir) => {
    const api = (await call(s, 'GET', 'api')).json;
    assert.ok(api.features.indexOf('video') >= 0, 'features lists video');
    assert.deepEqual(api.scene.limits.video, scene.LIMITS.video);
    assert.match(api.scene.format, /video \{src/);
    const r = await call(s, 'POST', 'notify', note());
    assert.equal(r.code, 200, r.text);
    assert.equal(r.json.status, 'shown');
    await wait(30);
    assert.deepEqual(job(dir).lanes.corner.scene.els, [vid()]);
    assert.equal(commands.length, 1, 'the helper is started once, nothing about the video is run by the hub');
    assert.doesNotMatch(commands.join('\n'), /gst-launch|rtsp/, 'the hub never builds a command from the scene');
    // refused: wrong lane (explicit and by default), a second video, an unsafe address
    const bad = [note({lane: 'bar'}), note({lane: undefined}), note({lane: 'panel'}), note({scene: corner([vid(), vid({x: 240, w: 200, h: 100})])}), note({scene: corner([vid({src: 'rtsp://a/b; reboot'})])})];
    for (const b of bad) { const x = await call(s, 'POST', 'notify', b); assert.equal(x.code, 400, JSON.stringify(b).slice(0, 80)); assert.match(x.json.error, /^scene refused: /); }
    assert.deepEqual(job(dir).lanes.corner.scene.els, [vid()], 'the scene on screen was not touched by the refused ones');
}));

test('a video that the helper reports as failed is taken off and the request gets the status failed', () => withShard(async (s, commands, dir) => {
    const r = await call(s, 'POST', 'notify', note({replace: 'gate'}));
    await wait(150);
    assert.ok(job(dir).lanes.corner, 'on screen');
    const file = path.join(dir, 'video.txt');
    assert.equal(fs.existsSync(file), false, 'an old answer is not left from before');
    fs.writeFileSync(file, r.json.id + ' playing\n');
    await wait(300);
    assert.ok(job(dir).lanes.corner, 'playing: stays');
    fs.writeFileSync(file, 'zzz failed gst_error\n');
    await wait(300);
    assert.ok(job(dir).lanes.corner, 'the answer of another id is ignored');
    fs.writeFileSync(file, r.json.id + ' failed gst_error\n');
    await wait(600);
    const st = (await call(s, 'GET', 'notify-status?id=' + r.json.id)).json;
    assert.equal(st.status, 'failed');
    assert.match(st.reason, /video/);
    assert.deepEqual(job(dir).lanes, {}, 'the scene is off the screen');
}, {secondMs: 100}));

test('a new video scene does not take the answer of an older one for its own', () => withShard(async (s, commands, dir) => {
    fs.writeFileSync(path.join(dir, 'video.txt'), 'n1 failed old\n');
    const r = await call(s, 'POST', 'notify', note());
    await wait(50);
    assert.equal(fs.existsSync(path.join(dir, 'video.txt')), false);
    assert.equal((await call(s, 'GET', 'notify-status?id=' + r.json.id)).json.status, 'shown');
}, {secondMs: 100}));

test('the shipped helper reads the video element with the same rules as scene.js', {skip: !(() => { try { return cp.spawnSync('dotnet', ['--version']).status === 0; } catch (e) { return false; } })() && 'no dotnet here'}, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-vhelper-'));
    fs.writeFileSync(path.join(dir, 'ncoverlay.dll'), zlib.gunzipSync(Buffer.from(fs.readFileSync(path.join(folder, 'overlay', 'ncoverlay.dll.b64'), 'ascii'), 'base64')));
    fs.writeFileSync(path.join(dir, 'ncoverlay.runtimeconfig.json'), '{"runtimeOptions":{"tfm":"netcoreapp3.1","rollForward":"Major","framework":{"name":"Microsoft.NETCore.App","version":"3.1.0"}}}');
    const run = (lanes, args) => {
        fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({cmd: 'show', seconds: 600, lanes}) + '\n');
        const r = cp.spawnSync('dotnet', [path.join(dir, 'ncoverlay.dll'), args ? args[0] : '--check', path.join(dir, 'job.json')].concat(args ? args.slice(1) : []), {encoding: 'utf8'});
        return {code: r.status, out: String(r.stdout).trim()};
    };
    const lane = sc => ({corner: {id: 'v1', images: {}, scene: sc}});
    const ok = run(lane(corner()));
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /^show\|600\|corner\|v1\|br\|480x270\|1400,770\|55\|30\|0\/0\/0\/1$/);
    const sim = run(lane(corner()), ['--sim', 'corner', '0', '1', '31']);
    assert.match(sim.out, /1\.0 f=1\.00 video a=1/, 'a video keeps the helper looking often while it is shown');
    assert.match(sim.out, /31\.0 f=0\.00 video a=0 n=0\.0/);
    // the same refusals as the hub: address, size, a second video, keys that a video does not have, any lane but corner
    for (const u of GOOD) assert.equal(run(lane(corner([vid({src: u})]))).code, 0, u);
    for (const u of BAD) { if (typeof u === 'string') assert.equal(run(lane(corner([vid({src: u})]))).code, 3, 'address ' + u.slice(0, 30)); }
    for (const [w, h] of [[63, 270], [641, 270], [480, 35], [480, 361]]) assert.equal(run(lane(corner([vid({w, h})], {area: {w: 700, h: 400, anchor: 'br'}}))).code, 3, w + 'x' + h);
    assert.equal(run(lane(corner([vid(), vid({x: 240, w: 200, h: 100})]))).code, 3);
    for (const k of [{until: 5}, {anim: {t: 'bounce'}}, {c: 'ffffff'}, {r: 4}]) assert.equal(run(lane(corner([vid(k)]))).code, 3, JSON.stringify(k));
    for (const name of ['bar', 'panel']) assert.match(run({[name]: {id: 'v', images: {}, scene: corner()}}).out, /a video is only for the corner lane/, name);
    // a picture still needs its name (an address is not a picture)
    assert.equal(run(lane({area: {w: 100, h: 100}, els: [{t: 'img', x: 0, y: 0, w: 50, h: 50, src: CAM}]})).code, 3);
});

test('the panel has a button that sends the camera video test as a valid corner scene', () => {
    const html = fs.readFileSync(path.join(folder, 'ui.html'), 'utf8');
    assert.match(html, /id="camtest"/);
    assert.match(html, /camtest: \["Camera video test", "Teste de vídeo da câmara"\]/);
    const m = html.match(/sendNotice\(this, (\{ message: "Camera video test".*?\})\)\.catch/);
    assert.ok(m, 'the button sends a notice');
    const body = (0, eval)('(' + m[1] + ')');
    assert.equal(body.lane, 'corner');
    assert.equal(scene.validate(body.scene, body.lane).ok, true);
    assert.equal(body.scene.hold, 30);
    assert.deepEqual(scene.videoOf(body.scene), {t: 'video', x: 0, y: 0, w: 480, h: 270, src: 'rtsp://192.168.1.23/stream/1'});
    assert.deepEqual(body.scene.area, {w: 480, h: 270, anchor: 'br', margin: 40});
});
