'use strict';
// Notices, without a root command, when Samsung's YouTube may have been started without our flags. Plain ES5.
//
// Vetro's process can list /proc but, on Tizen, cannot read /proc/<pid>/cmdline of other apps or root commands without logging
// a kernel SMACK denial. Every Tizen AUL app binds /run/aul/apps/<uid>/<pid>/.app-sock, which appears in /proc/net/unix
// (world-readable SMACK `_`), while short-lived root-agent commands and system daemons do not. So the gate reads /proc/net/unix
// when available (falling back to /proc if unavailable or empty) and only inspects new AUL app PIDs: readable Cobalt lines
// are classified directly, while unreadable ones that persist past one scan ask for a root check. Backstop root checks back off
// exponentially in idle up to BACKSTOP_MAX_MS.

var fs = require('fs');

var COBALT_BIN = '/usr/apps/com.samsung.tv.cobalt/bin/cobalt_launcher';

function fromBase64(text) { return Buffer.from && Buffer.from !== Uint8Array.from ? Buffer.from(text, 'base64') : new Buffer(text, 'base64'); }

function decodeAul(b64) {
    if (!b64) return '';
    try { return fromBase64(b64).toString('binary').replace(/[^\x20-\x7e]/g, ' '); } catch (e) { return ''; }
}

// The same decision as setup.checkScript(), from one process's /proc/<pid>/cmdline: 'ok' (YouTube with our flags), 'relaunch'
// (YouTube without them), or null (not Samsung's YouTube). Scans all NUL-separated AUL tokens for USERDATA (falling back to
// args[3] on older Tizen) and __AUL_APPID__ (for bare launches without USERDATA).
function classify(cmdline) {
    var args = String(cmdline || '').split('\0');
    if (args[0].indexOf(COBALT_BIN) !== 0) return null;
    var ud = null, appId = null;
    for (var i = 1; i < args.length - 1; i++) {
        if (args[i] === 'USERDATA' && ud === null) ud = args[i + 1];
        else if (args[i] === '__AUL_APPID__' && appId === null) appId = args[i + 1];
    }
    var text = decodeAul(ud || args[3]);
    var isYt = (' ' + text + ' ').indexOf('dial_name=YouTube ') >= 0;
    if (!isYt && appId) {
        var idText = decodeAul(appId);
        if (/(?:^| )com\.samsung\.tv\.cobalt-yt(?: |$)/.test(idText)) isYt = true;
    }
    if (!isYt) return null;
    return text.indexOf('share/vyt') >= 0 ? 'ok' : 'relaunch';
}

var AUL_SOCK_RE = /\/(?:var\/)?run\/aul\/apps\/\d+\/(\d+)\/\.app-sock(?=$|\s)/g;

function parseAulPids(text) {
    var seen = {}, list = [], m;
    AUL_SOCK_RE.lastIndex = 0;
    while ((m = AUL_SOCK_RE.exec(text)) !== null) {
        if (m.index > 0 && text.charCodeAt(m.index - 1) > 32) continue;
        var pid = m[1];
        if (!seen[pid]) { seen[pid] = true; list.push(pid); }
    }
    return list;
}

// opts: { proc: '/proc', fs: (for tests) }
function Gate(opts) {
    opts = opts || {};
    this.proc = opts.proc || '/proc';
    this.fs = opts.fs || fs;
    this.seen = null;            // pid -> 'base' (there before, never tried) | 'read' | 'new' (unreadable, seen once) | 'done'
    this.source = null;          // 'aul' | 'proc' | null
    this.aulDisabled = false;
}

// Forget what was seen: the next scan only takes note of what is running.
Gate.prototype.reset = function () { this.seen = null; this.source = null; this.aulDisabled = false; };

// Reads active AUL application PIDs from /proc/net/unix (SMACK floor `_`) without triggering SMACK denials on /proc/<pid>.
Gate.prototype.readAulPids = function () {
    if (this.aulDisabled || typeof this.fs.readFileSync !== 'function') return null;
    var text;
    try { text = this.fs.readFileSync(this.proc + '/net/unix', 'utf8'); }
    catch (e) { this.aulDisabled = true; return null; }
    var list = parseAulPids(String(text || ''));
    if (!list.length) { this.aulDisabled = true; return null; }
    return list;
};

// quiet: true while the patched app is running (the proxy has connections): new processes are noted, not tried.
// Returns { blind: true } when /proc cannot be listed, else { verdict: 'relaunch' | 'ok' | null, check: boolean }.
Gate.prototype.scan = function (quiet) {
    var aul = this.readAulPids(), names, source;
    if (aul) {
        names = aul;
        source = 'aul';
    } else {
        try { names = this.fs.readdirSync(this.proc); } catch (e) { return { blind: true, error: e.message }; }
        source = 'proc';
    }
    var first = !this.seen || this.source !== source, old = first ? {} : this.seen, now = {}, verdict = null, check = false;
    for (var i = 0; i < names.length; i++) {
        var pid = names[i];
        if (source === 'proc' && !/^\d+$/.test(pid)) continue;
        var was = old[pid];
        if (was === 'new') { now[pid] = 'done'; check = true; continue; }
        if (was) { now[pid] = was; continue; }
        if (first || quiet) { now[pid] = 'base'; continue; }
        var cmdline;
        try { cmdline = this.fs.readFileSync(this.proc + '/' + pid + '/cmdline', 'binary'); }
        catch (e) {
            if (e.code === 'ENOENT' || e.code === 'ESRCH') continue;          // already gone
            now[pid] = 'new';                                                  // EACCES / EPERM: not ours to read
            continue;
        }
        now[pid] = 'read';
        var v = classify(cmdline);
        if (v === 'relaunch' || (v === 'ok' && !verdict)) verdict = v;
    }
    this.seen = now;
    this.source = source;
    return { verdict: verdict, check: check };
};

// When to look, without the side effects: index.js calls step() every SCAN_MS and runs what it answers.
// A root check is asked for at most every CHECK_MS when something new started (or a check failed, or the patched app just
// closed), and every backstop interval anyway (backing off from BACKSTOP_MS to BACKSTOP_MAX_MS in idle), except while the
// patched app is open. Blind (no /proc): every CHECK_MS, as before.
var SCAN_MS = 3000, CHECK_MS = 6000, BACKSTOP_MS = 60 * 1000, BACKSTOP_MAX_MS = 10 * 60 * 1000;

function Watcher(opts) {
    this.gate = new Gate(opts);
    this.blind = false;
    this.want = true;            // the first step after a start checks as root: an app already running is in the first scan
    this.last = -Infinity;
    this.wasQuiet = false;
    this.backstopMs = BACKSTOP_MS;
}
// The watch cannot act (the proxy or the certificate is not ready): start over, and check as soon as it can.
Watcher.prototype.blocked = function () { this.gate.reset(); this.want = true; this.backstopMs = BACKSTOP_MS; };
// A root check failed (no root agent yet, the TV busy): try again after CHECK_MS, not a minute later.
Watcher.prototype.failed = function () { this.want = true; this.backstopMs = BACKSTOP_MS; };
// An unpatched YouTube is sitting in the background: keep the backstop at BACKSTOP_MS instead of backing off.
Watcher.prototype.pending = function () { this.backstopMs = BACKSTOP_MS; };
// now: ms; quiet: the proxy has connections (the patched app is open); canAct: false while relaunches are rate-limited.
// Returns { blind: <error, once>, relaunch: true } or { check: 'check' | 'backstop' } (or neither).
Watcher.prototype.step = function (now, quiet, canAct) {
    var out = {}, r = this.blind ? null : this.gate.scan(quiet);
    if (r && r.blind) { this.blind = true; out.blind = r.error; r = null; }
    if (r && r.check) { this.want = true; this.backstopMs = BACKSTOP_MS; }
    if (this.wasQuiet && !quiet) { this.want = true; this.backstopMs = BACKSTOP_MS; } // it just closed: what started meanwhile was only noted
    this.wasQuiet = quiet;
    if (!canAct) return out;
    if (r && r.verdict === 'relaunch') { this.backstopMs = BACKSTOP_MS; out.relaunch = true; return out; }
    var kind = null;
    if (this.blind || this.want) {
        if (now - this.last >= CHECK_MS) kind = 'check';
    } else if (!quiet && now - this.last >= this.backstopMs) {
        kind = 'backstop';
        this.backstopMs = Math.min(this.backstopMs * 2, BACKSTOP_MAX_MS);
    }
    if (kind) { this.want = false; this.last = now; out.check = kind; }
    return out;
};

module.exports = { Gate: Gate, Watcher: Watcher, classify: classify, parseAulPids: parseAulPids, COBALT_BIN: COBALT_BIN, SCAN_MS: SCAN_MS, CHECK_MS: CHECK_MS, BACKSTOP_MS: BACKSTOP_MS, BACKSTOP_MAX_MS: BACKSTOP_MAX_MS };
