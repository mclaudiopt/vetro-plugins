'use strict';
// Fluidity (proposals 1-4 of docs/pesquisa-fluidez-launcher.md): status shows the helper measurements; the helper starts with the Shard (warm start) and with the fixed command only.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const {EventEmitter} = require('events');
const folder = path.join(__dirname, '../plugins/notification-center');
const create = require(path.join(folder, 'index.js'));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function start(execute) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-flu-')), commands = [];
    let config = {settings: {defaultMode: 'banner'}};
    const ctx = {
        id: 'notification-center', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-flu-shard-')),
        config: {get: () => JSON.parse(JSON.stringify(config)), set: v => { config = JSON.parse(JSON.stringify(v)); }},
        queueFile: path.join(os.tmpdir(), 'nc-flu-q-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.json'),
        overlay: {dir, secondMs: 0}, sound: {gapMs: 0, waitMs: 0, songScale: 0.01}
    };
    if (execute) { ctx.execute = cmd => { commands.push(cmd); return Promise.resolve({exit_code: 0, stdout: 'started', stderr: ''}); }; }
    const shard = create(ctx);
    shard.start();
    return {shard, dir, commands};
}
function get(shard, sub) {
    return new Promise((resolve, reject) => {
        const req = new EventEmitter();
        req.method = 'GET'; req.url = '/' + sub; req.headers = {}; req.destroy = () => {};
        const res = {writeHead() {}, end(text) { resolve(JSON.parse(text)); }};
        if (!shard.route(req, res, sub)) return reject(new Error('route not handled'));
        setImmediate(() => req.emit('end'));
    });
}

test('status carries the helper measurements read from state.txt', async () => {
    const {shard, dir} = start(true);
    try {
        assert.equal((await get(shard, 'status')).helper, null);
        fs.writeFileSync(path.join(dir, 'state.txt'), '1234 56 78\njobs=3 detectMs=42 firstMs=71 anims=2 fps=58.5 animMs=620 worstMs=34 mode=animator nice=-10\n');
        const h = (await get(shard, 'status')).helper;
        assert.equal(h.pid, 1234); assert.equal(h.upS, 78);
        assert.equal(h.detectMs, 42); assert.equal(h.firstMs, 71); assert.equal(h.fps, 58.5); assert.equal(h.worstMs, 34);
        assert.equal(h.mode, 'animator'); assert.equal(h.nice, -10);
    } finally { shard.stop(); }
});

test('without ctx.execute there is no helper and no measurements', async () => {
    const {shard} = start(false);
    try { assert.equal((await get(shard, 'status')).helper, null); } finally { shard.stop(); }
});

test('the helper is started with the Shard (idle job), with priority and without diagnostics', async () => {
    const {shard, dir, commands} = start(true);
    try {
        await wait(4400);
        assert.equal(commands.length, 1);
        assert.match(commands[0], /DOTNET_EnableDiagnostics=0 \$N dotnet /);
        assert.match(commands[0], /nice -n -10/);
        const job = JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8'));
        assert.equal(job.cmd, 'show'); assert.deepEqual(job.lanes, {});
    } finally { shard.stop(); }
});

test('stopping the Shard cancels the warm start', async () => {
    const {shard, commands} = start(true);
    shard.stop();
    await wait(4400);
    assert.equal(commands.length, 0);
});
