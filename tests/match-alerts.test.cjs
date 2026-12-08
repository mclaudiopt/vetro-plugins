'use strict';
// Catalog-side contract checks for the NEWS Shard. The full 23 mocked tests live in the Shard's
// repository; these few run in the catalog CI so a bad update cannot be published unnoticed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIR = path.join(__dirname, '..', 'plugins', 'match-alerts');
const factory = require(path.join(DIR, 'index.js'));

function make(extra) {
  const store = Object.assign({ modules: { sport: false, weather: false, news: false }, civ: { enabled: false } }, extra || {});
  return factory({ id: 'match-alerts', dir: DIR, config: { get: () => store, set: s => { store = s; } } });
}
function get(shard, sub) {
  return new Promise(resolve => {
    const res = { writeHead() {}, end(body) { resolve(JSON.parse(body)); } };
    shard.route({ method: 'GET', url: '/plugins/match-alerts/api/' + sub, on() {} }, res, sub);
  });
}

test('NEWS starts, reports status and stops cleanly', () => {
  const shard = make();
  assert.equal(typeof shard.start, 'function');
  assert.equal(typeof shard.stop, 'function');
  assert.equal(typeof shard.card, 'function');
  assert.equal(typeof shard.cardSelect, 'function');
  shard.start();
  assert.ok(shard.status());
  const card = shard.card();
  assert.ok(card.rows.length <= 7);
  assert.deepEqual(card.rows.map(row => row.id),
    ['check-sport', 'check-weather', 'check-news', 'check-civ'], 'every control-center row must be an action');
  shard.stop();
});

test('/api/last is public and never carries config or keys', async () => {
  const shard = make();
  shard.start();
  const last = await get(shard, 'last');
  assert.equal(last.version, require(path.join(DIR, 'manifest.json')).version);
  assert.ok(last.at > 0);
  assert.equal(last.config, undefined);
  assert.equal(last.keys, undefined);
  assert.equal(last.hasKey, undefined);
  shard.stop();
});

test('test-club crest is built only from the club id', async () => {
  const shard = make({
    sim: {
      clubs: [
        { id: '2250', name: 'Sporting', level: 'ok', msg: 'Golo!', logo: 'http://example.invalid/evil.png' },
        { id: '437', name: 'Porto', level: 'info', logo: 'https://evil.example/x.png' },
        { id: '2250;../x', name: 'Bad id', logo: 'http://example.invalid/evil.png' }
      ]
    }
  });
  shard.start();
  const state = await get(shard, 'state');
  shard.stop();
  const clubs = state.config.sim.clubs;
  assert.equal(clubs.length, 2, 'a club without a numeric ESPN id is not kept');
  assert.deepEqual(clubs.map(club => club.id), ['2250', '437']);
  assert.deepEqual(clubs.map(club => club.logo), [
    'https://a.espncdn.com/i/teamlogos/soccer/500/2250.png',
    'https://a.espncdn.com/i/teamlogos/soccer/500/437.png'
  ]);
  clubs.forEach(club => {
    assert.match(club.logo, /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/soccer\/500\/\d{1,8}\.png$/);
    assert.ok(club.logo.indexOf('evil') < 0, 'the logo from the config is ignored');
  });
});
