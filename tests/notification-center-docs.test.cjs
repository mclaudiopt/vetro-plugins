'use strict';
// Keeps the documentation in step with the code: GET api (built from the validating code), API.md, CHANGELOG.md and manifest.json.
// A new field, route or version that is not documented in all of them fails here.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const {EventEmitter} = require('events');

const folder = path.join(__dirname, '../plugins/notification-center');
const read = f => fs.readFileSync(path.join(folder, f), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const apiMd = read('API.md');
const changelog = read('CHANGELOG.md');
const readme = read('README.md');

function describeApi() {
    let config = {};
    const shard = require(path.join(folder, 'index.js'))({
        id: 'notification-center', dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nc-docs-')),
        config: {get: () => config, set: v => { config = v; }}, execute: () => Promise.reject(new Error('no exec')), queueFile: path.join(os.tmpdir(), 'nc-q-docs-' + process.pid + '.json')
    });
    let out;
    const req = new EventEmitter(); req.method = 'GET'; req.url = '/api'; req.headers = {};
    shard.route(req, {writeHead() {}, end(text) { out = JSON.parse(text); }}, 'api');
    if (shard.stop) shard.stop();
    return out;
}
const api = describeApi();

test('GET api reports the manifest version, and the CHANGELOG has an entry for it', () => {
    assert.equal(api.version, manifest.version);
    assert.match(changelog, new RegExp('^## ' + manifest.version.replace(/\./g, '\\.') + '\\b', 'm'), 'CHANGELOG.md needs a "## ' + manifest.version + '" section');
});

test('every field GET api lists is documented in API.md', () => {
    for (const name of Object.keys(api.fields)) assert.ok(apiMd.includes('`' + name + '`'), 'API.md does not mention field `' + name + '`');
});

test('every route GET api lists is documented in API.md', () => {
    for (const e of api.endpoints) assert.ok(apiMd.includes('`' + e.method + ' ' + e.path), 'API.md does not document ' + e.method + ' ' + e.path);
});

test('every enum value GET api lists is documented in API.md', () => {
    for (const [name, values] of Object.entries(api.enums || {})) for (const v of values) assert.ok(apiMd.includes(String(v)), 'API.md does not mention ' + name + ' value ' + v);
});

test('the panel links to the request generator and the documentation, without the removed blocks or orphan ids', () => {
    const ui = read('ui.html');
    assert.match(ui, /href="https:\/\/mclaudiopt\.github\.io\/tv-notification-center\/gerador\.html" id="link-gen"/);
    assert.match(ui, /href="https:\/\/github\.com\/mclaudiopt\/tv-notification-center" id="link-doc"/);
    assert.doesNotMatch(ui, /data-copy=/, 'the addresses are plain text: no copy buttons');
    assert.doesNotMatch(ui, /id="(scene|dyn|reqtabs|reqcode|doclist|hooklist|h_save|hurl)"|preview\(|api\("hooks"/);
    const ids = new Set((ui.match(/\bid="[\w-]+"/g) || []).map(m => m.slice(4, -1)).concat((ui.match(/\bsw\("[\w-]+"/g) || []).map(m => m.slice(4, -1))));   // sw("id", ...) builds a switch with that id
    const used = (ui.match(/\$\("[\w-]+"\)/g) || []).map(m => m.slice(3, -2));
    assert.deepEqual(used.filter(id => !ids.has(id)), []);
    for (const id of ['g_secs', 'g_ok', 'g_save']) assert.ok(ids.has(id), 'repeats and unknown senders stays: ' + id);
    for (const route of ['hooks', 'hook/<name>']) assert.ok(api.endpoints.some(e => e.path === route), 'route stays: ' + route);
});

test('no block of the panel shows a scrollbar or has a scroll of its own, except the icon drawer', () => {
    const ui = read('ui.html');
    assert.match(ui, /\*\s*\{[^}]*scrollbar-width:\s*none/);
    assert.match(ui, /\*::-webkit-scrollbar\s*\{\s*display:\s*none/);
    assert.doesNotMatch(ui, /scrollbar-width:\s*auto|::-webkit-scrollbar[^\n]*display:\s*block|::-webkit-scrollbar-(thumb|track)/);
    assert.doesNotMatch(ui, /max-height:|overflow-[xy]:\s*(auto|scroll)/);
    const scrolling = (ui.match(/[^{}\n]+\{[^}]*overflow:\s*(auto|scroll)[^}]*\}/g) || []).map(r => r.trim().split(/\s*\{/)[0]);
    assert.deepEqual(scrolling, ['.dlg']);
});

test('the README points at API.md and the CHANGELOG', () => {
    assert.match(readme, /\(API\.md\)/);
    assert.match(readme, /\(CHANGELOG\.md\)/);
});
