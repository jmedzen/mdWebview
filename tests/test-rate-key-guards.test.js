/**
 * 限速來源鍵（IPv6 以 /64 計）、計數表淘汰、全文搜尋資源上限、錯誤清單淘汰順序。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { rateLimitKey, expandIPv6, evictLowest } = require('../lib/rate-key.js');
const searchGuard = require('../lib/search-guard.js');
const store = require('../lib/error-store.js');

describe('rateLimitKey', () => {
  test('IPv4 is unchanged; IPv4-mapped IPv6 becomes the IPv4 address', () => {
    assert.equal(rateLimitKey('203.0.113.7'), '203.0.113.7');
    assert.equal(rateLimitKey('::ffff:203.0.113.7'), '203.0.113.7');
  });
  test('IPv6 addresses in the same /64 share one key; other /64s do not', () => {
    const a = rateLimitKey('2001:db8:1:2::1');
    assert.equal(a, '2001:0db8:0001:0002::/64');
    assert.equal(rateLimitKey('2001:DB8:1:2:ffff:ffff:ffff:ffff'), a);
    assert.equal(rateLimitKey('2001:db8:0001:0002:0:0:0:9'), a);
    assert.notEqual(rateLimitKey('2001:db8:1:3::1'), a);
    assert.equal(rateLimitKey('fe80::1%eth0'), 'fe80:0000:0000:0000::/64');
  });
  test('empty or unknown values are returned as they are', () => {
    assert.equal(rateLimitKey(''), '');
    assert.equal(rateLimitKey(undefined), '');
    assert.equal(rateLimitKey('not-an-ip'), 'not-an-ip');
  });
  test('expandIPv6 handles :: and embedded IPv4', () => {
    assert.deepEqual(expandIPv6('::1'), ['0000', '0000', '0000', '0000', '0000', '0000', '0000', '0001']);
    assert.deepEqual(expandIPv6('64:ff9b::192.0.2.1').slice(6), ['c000', '0201']);
    assert.equal(expandIPv6('1::2::3'), null);
  });
});

describe('evictLowest', () => {
  test('drops the lowest-scoring sampled entry and spares protected ones', () => {
    const m = new Map([['busy', 9], ['locked', 0], ['quiet', 1], ['newer', 3]]);
    evictLowest(m, (k, v) => v, k => k === 'locked');
    assert.deepEqual([...m.keys()], ['busy', 'locked', 'newer']);
  });
  test('when every sampled entry is protected, the oldest goes so the map cannot grow forever', () => {
    const m = new Map([['a', 1], ['b', 1]]);
    evictLowest(m, (k, v) => v, () => true);
    assert.deepEqual([...m.keys()], ['b']);
  });
});

describe('search guard', () => {
  test('query length and term count limits', () => {
    assert.equal(searchGuard.queryProblem('心經', ['心經']), '');
    assert.match(searchGuard.queryProblem('x'.repeat(searchGuard.MAX_QUERY_CHARS + 1), ['x']), /太長/);
    assert.match(searchGuard.queryProblem('a', new Array(searchGuard.MAX_TERMS + 1).fill('a')), /太多/);
  });
  test('full-library scans are capped; release frees the slot exactly once', () => {
    const held = [];
    for (let i = 0; i < searchGuard.MAX_FULL_SCANS; i++) held.push(searchGuard.tryAcquireFullScan());
    assert.ok(held.every(Boolean));
    assert.equal(searchGuard.tryAcquireFullScan(), null);
    held[0](); held[0]();
    assert.equal(searchGuard._internals.active(), searchGuard.MAX_FULL_SCANS - 1);
    const again = searchGuard.tryAcquireFullScan();
    assert.ok(again);
    again(); for (const r of held.slice(1)) r();
    assert.equal(searchGuard._internals.active(), 0);
    assert.equal(searchGuard.busyError().code, 'SEARCH_BUSY');
  });
});

describe('error store eviction', () => {
  test('a flood of one-off browser reports does not push out server errors or repeated ones', () => {
    store.configure({});
    store.clear();
    store.record({ source: 'server', tag: 'Boot', message: 'server problem', t: 1 });
    store.record({ source: 'client', tag: 'JS', message: 'repeated client problem', t: 2 });
    store.record({ source: 'client', tag: 'JS', message: 'repeated client problem', t: 3 });
    // 訊息裡的數字會被歸成同一類，用字母區分
    const word = i => 'one-off ' + [...i.toString(26)].map(c => String.fromCharCode(97 + parseInt(c, 26))).join('');
    for (let i = 0; i < store.MAX_GROUPS + 50; i++) store.record({ source: 'client', tag: 'JS', message: word(i), t: 10 + i });
    const msgs = store.list({ limit: 1000 }).map(g => g.message);
    assert.equal(msgs.length, store.MAX_GROUPS);
    assert.ok(msgs.includes('server problem'));
    assert.ok(msgs.includes('repeated client problem'));
    assert.ok(msgs.includes(word(store.MAX_GROUPS + 49)), 'the newest report is kept');
    store.clear();
  });
});
