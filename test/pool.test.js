const test = require('node:test');
const assert = require('node:assert');
const L = require('../logic.js');
const P = require('../pool.js');

function seeded(s) { return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }

test('pool: size, kinds, lengths, no duplicates', () => {
  assert.ok(P.POOL.length >= 300, 'pool size ' + P.POOL.length);
  const set = new Set(P.POOL.map((p) => p.t));
  assert.strictEqual(set.size, P.POOL.length);
  for (const k of P.KIND_KEYS) assert.ok(P.POOL.filter((p) => p.k === k).length >= 25, 'kind ' + k);
  for (const p of P.POOL) assert.ok(L.cpLen(p.t) <= 40 && L.cpLen(p.t) > 0, p.t);
});

test('generate: valid sets, mixed kinds, not too similar (1000 runs)', () => {
  const r = seeded(42);
  for (let i = 0; i < 1000; i++) {
    const n = [3, 4, 6, 8, 10][i % 5];
    const a = P.generate(n, r);
    assert.strictEqual(a.length, n);
    assert.ok(L.validateSet('', a).ok, a.join('/'));
    const kinds = new Set(a.map(P.kindOf));
    assert.ok(kinds.size >= Math.min(n, 4), 'kinds ' + a.join('/'));
    for (let x = 0; x < n; x++) for (let y = x + 1; y < n; y++) assert.ok(!P.tooSimilar(a[x], a[y]), a[x] + ' ~ ' + a[y]);
  }
});

test('generate: varies', () => {
  const r = seeded(7);
  const seen = new Set();
  for (let i = 0; i < 50; i++) seen.add(P.generate(6, r).slice().sort().join('|'));
  assert.ok(seen.size >= 49);
});

test('replaceOne: changes only one, stays valid', () => {
  const r = seeded(3);
  for (let i = 0; i < 300; i++) {
    const a = P.generate(6, r);
    const idx = i % 6;
    const b = P.replaceOne(a, idx, r);
    assert.notStrictEqual(b[idx], a[idx]);
    b.forEach((t, j) => { if (j !== idx) assert.strictEqual(t, a[j]); });
    assert.ok(L.validateSet('', b).ok);
    for (let j = 0; j < 6; j++) if (j !== idx) assert.ok(!P.tooSimilar(b[idx], b[j]));
  }
});
