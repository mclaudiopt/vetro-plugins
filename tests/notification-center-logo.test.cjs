'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const { lightOnDark } = require('../plugins/notification-center/index.js');

const chunk = (name, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(name, 4, 'ascii'); data.copy(b, 8); return b; };
function png(type, pixels, extra) {
    const head = Buffer.alloc(13); head.writeUInt32BE(pixels.length, 0); head.writeUInt32BE(1, 4); head[8] = 8; head[9] = type;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...(extra || []),
        chunk('IDAT', zlib.deflateSync(Buffer.from([0].concat(...pixels)))), chunk('IEND', Buffer.alloc(0))]);
}
const pixels = b => { let at = 8; while (b.toString('ascii', at + 4, at + 8) !== 'IDAT') at += 12 + b.readUInt32BE(at); return [...zlib.inflateSync(b.slice(at + 8, at + 8 + b.readUInt32BE(at)))].slice(1); };

test('a black logo on transparency is turned light; colour and solid pictures stay', () => {
    assert.deepStrictEqual(pixels(lightOnDark(png(6, [[0, 0, 0, 255], [0, 0, 0, 0]]))), [255, 255, 255, 255, 255, 255, 255, 0]);
    const red = png(6, [[220, 0, 0, 255], [0, 0, 0, 0]]), solid = png(6, [[0, 0, 0, 255], [0, 0, 0, 255]]);
    assert.strictEqual(lightOnDark(red), red);
    assert.strictEqual(lightOnDark(solid), solid);
    const pal = png(3, [[0], [1]], [chunk('PLTE', Buffer.from([10, 10, 10, 0, 0, 0])), chunk('tRNS', Buffer.from([255, 0]))]);
    const out = lightOnDark(pal), at = out.indexOf('PLTE');
    assert.deepStrictEqual([...out.slice(at + 4, at + 7)], [245, 245, 245]);
    const junk = Buffer.from('not a png at all, just some text that is long enough');
    assert.strictEqual(lightOnDark(junk), junk);
});
