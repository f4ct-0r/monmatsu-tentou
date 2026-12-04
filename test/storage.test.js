'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logic.js');
const S = require('../storage.js');

const settle = () => new Promise((r) => setImmediate(r));

function fakeClock(start = 1_000_000) {
  let t = start;
  const timers = [];
  let id = 0;
  return {
    now: () => t,
    setTimeout: (fn, ms) => { const h = ++id; timers.push({ h, at: t + ms, fn }); return h; },
    clearTimeout: (h) => { const i = timers.findIndex((x) => x.h === h); if (i >= 0) timers.splice(i, 1); },
    async advance(ms) {
      const target = t + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > target) break;
        timers.shift();
        t = Math.max(t, next.at);
        next.fn();
        await settle(); await settle();
      }
      t = target;
      await settle();
    },
    pending: () => timers.length
  };
}
function fakeLocal(opts = {}) {
  const m = new Map();
  return {
    m,
    read: (k) => (m.has(k) ? m.get(k) : null),
    write: (k, v) => { if (opts.failWrites) throw new Error('quota'); m.set(k, v); },
    remove: (k) => { m.delete(k); }
  };
}
function fakeCloud(clock, opts = {}) {
  const c = {
    doc: opts.initial || null,
    writes: [], reads: 0, writeTimes: [],
    failWith: null,
    async read() { c.reads++; if (c.readFail) throw c.readFail; return c.doc ? JSON.parse(JSON.stringify(c.doc)) : null; },
    async write(obj) {
      if (c.failWith) throw c.failWith;
      c.writes.push(obj); c.writeTimes.push(clock.now()); c.doc = JSON.parse(JSON.stringify(obj));
    }
  };
  return c;
}
function mkStore(over = {}) {
  const clock = over.clock || fakeClock();
  const local = over.local === undefined ? fakeLocal() : over.local;
  const statuses = [];
  const store = S.createStorage({
    now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    local, anonKey: 'zure.v1.anon', userKey: (u) => 'zure.v1.u.' + u,
    onStatus: (s) => statuses.push(s.kind), onData: () => {}
  });
  store.init();
  return { clock, local, store, statuses };
}
const bump = (store, setId, used, won = true) => store.commit((d) => {
  const next = JSON.parse(JSON.stringify(d));
  next.recs.party[setId] = L.applyResult(next.recs.party[setId], { won, used, now: Date.now() });
  return next;
});
const err = (code) => ({ code, message: code });

test('ローカルのみ: 保存して読み戻せる。状態は「この端末のみ」', async () => {
  const { store, local } = mkStore();
  assert.equal(store.getStatus().kind, 'checking');
  store.unavailableCloud();
  assert.equal(store.getStatus().kind, 'local');
  bump(store, 's01', 7);
  assert.ok(local.m.has('zure.v1.anon'));
  const { store: s2 } = mkStore({ local });
  assert.equal(s2.getData().recs.party.s01.bestUsed, 7);
});

test('localStorage が使えない: メモリだけで動き、状態は「保存に失敗」', async () => {
  const { store } = mkStore({ local: null });
  store.unavailableCloud();
  assert.equal(store.getStatus().kind, 'failed');
  assert.match(store.getStatus().detail, /消えます/);
  bump(store, 's01', 6);
  assert.equal(store.getData().recs.party.s01.bestUsed, 6); // メモリ上では動く
});

test('localStorage の書き込みが途中で失敗しても落ちない（状態が failed に）', async () => {
  const local = fakeLocal();
  const { store } = mkStore({ local });
  store.unavailableCloud();
  assert.equal(store.getStatus().kind, 'local');
  local.write = () => { throw new Error('QuotaExceeded'); };
  bump(store, 's01', 6);
  store.unavailableCloud(); // 状態を再計算
  assert.equal(store.getStatus().kind, 'failed');
  assert.equal(store.getData().recs.party.s01.clears, 1);
});

test('クラウド接続: ローカル・クラウド・メモリをマージして1回書き戻す。状態は「クラウド」', async () => {
  const clock = fakeClock();
  const { store, local } = mkStore({ clock });
  bump(store, 's01', 8); // 接続前にこの端末で遊んだ記録
  const cloud = fakeCloud(clock, { initial: { version: 1, updatedAt: 5, recs: { party: { s01: { bestUsed: 6, clears: 3, plays: 4, updatedAt: 5, version: 1 }, s02: { bestUsed: 9, clears: 1, plays: 1, updatedAt: 5, version: 1 } }, solo: {} }, mySets: {}, settings: { mult: 1.5, updatedAt: 0 } } });
  await store.attachCloud('u_abc', cloud);
  assert.equal(store.getStatus().kind, 'checking'); // 書き込みが通るまでは確認中
  await clock.advance(300);
  assert.equal(store.getStatus().kind, 'cloud');
  const d = store.getData();
  assert.equal(d.recs.party.s01.bestUsed, 6);   // 小さい方
  assert.equal(d.recs.party.s01.clears, 3);     // 大きい方（合算ではない: 1+3 にならない）
  assert.equal(d.recs.party.s02.bestUsed, 9);
  assert.equal(cloud.writes.length, 1);
  assert.deepEqual(cloud.doc.recs.party.s01.bestUsed, 6);
  assert.ok(local.m.has('zure.v1.u.u_abc'));    // ユーザー別のキーにも保存
});

test('クラウドへの書き込みは1秒あたり最大1回に間引く（連打しても）', async () => {
  const clock = fakeClock();
  const { store } = mkStore({ clock });
  const cloud = fakeCloud(clock);
  await store.attachCloud('u_abc', cloud);
  await clock.advance(300);
  const base = cloud.writes.length;
  // 100ms 刻みで30回 commit（3秒間）
  for (let i = 0; i < 30; i++) {
    bump(store, 's' + String(1 + (i % 9)).padStart(2, '0'), 5 + (i % 4));
    await clock.advance(100);
  }
  await clock.advance(3000);
  const times = cloud.writeTimes;
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 1000, `間隔 ${times[i] - times[i - 1]}ms`);
  assert.ok(cloud.writes.length - base <= 5, `書き込み回数 ${cloud.writes.length - base}`);
  assert.ok(cloud.writes.length - base >= 3);
  // 最後の状態がクラウドに届いている
  assert.ok(L.dataEquals(L.normalizeData(cloud.doc).data.recs, store.getData().recs));
});

test('1回の commit は 1回の書き込みにまとまる', async () => {
  const clock = fakeClock();
  const { store } = mkStore({ clock });
  const cloud = fakeCloud(clock);
  await store.attachCloud('u_abc', cloud);
  await clock.advance(300);
  const base = cloud.writes.length;
  bump(store, 's01', 5); bump(store, 's02', 6); bump(store, 's03', 7);
  await clock.advance(1500);
  assert.equal(cloud.writes.length - base, 1);
  assert.equal(Object.keys(cloud.doc.recs.party).length, 3);
});

test('書き込み中の commit も取りこぼさない（1つずつ書く）', async () => {
  const clock = fakeClock();
  const { store } = mkStore({ clock });
  const cloud = fakeCloud(clock);
  let release;
  const origWrite = cloud.write.bind(cloud);
  let first = true;
  cloud.write = (obj) => (first ? (first = false, new Promise((r) => { release = () => r(origWrite(obj)); })) : origWrite(obj));
  await store.attachCloud('u_abc', cloud);
  await clock.advance(300);          // 1回目の書き込みが保留中
  bump(store, 's01', 5);             // 保留中に commit
  release(); await settle(); await settle();
  await clock.advance(2000);
  assert.ok(cloud.doc.recs.party.s01, '保留中の commit がクラウドに届く');
});

test('書き込みが拒否されたら（invalid_argument）この端末のみに切り替わり、以降クラウドを呼ばない', async () => {
  const clock = fakeClock();
  const { store, local } = mkStore({ clock });
  const cloud = fakeCloud(clock);
  cloud.failWith = err('invalid_argument');
  await store.attachCloud('u_abc', cloud);
  await clock.advance(300);
  assert.equal(store.getStatus().kind, 'local');
  const writesBefore = cloud.writes.length, readsBefore = cloud.reads;
  bump(store, 's01', 5);
  await clock.advance(5000);
  assert.equal(cloud.writes.length, writesBefore);
  assert.equal(cloud.reads, readsBefore);
  assert.equal(store.getData().recs.party.s01.bestUsed, 5);
  assert.ok(JSON.parse(local.m.get('zure.v1.u.u_abc')).recs.party.s01);
});

test('他の恒久エラー（not_granted / revoked など）でも localStorage に切り替わる', async () => {
  for (const code of ['not_granted', 'revoked', 'capability_disabled', 'capability_removed']) {
    const clock = fakeClock();
    const { store } = mkStore({ clock });
    const cloud = fakeCloud(clock);
    cloud.readFail = err(code); cloud.failWith = err(code);
    await store.attachCloud('u_abc', cloud);
    await clock.advance(500);
    assert.equal(store.getStatus().kind, 'local', code);
  }
});

test('一時的なエラーは「保存に失敗」。次の commit で再挑戦して回復する', async () => {
  const clock = fakeClock();
  const { store } = mkStore({ clock });
  const cloud = fakeCloud(clock);
  await store.attachCloud('u_abc', cloud);
  await clock.advance(300);
  assert.equal(store.getStatus().kind, 'cloud');
  cloud.failWith = err('quota_exceeded');
  bump(store, 's01', 5);
  await clock.advance(1500);
  assert.equal(store.getStatus().kind, 'failed');
  assert.match(store.getStatus().detail, /容量/);
  assert.match(store.getStatus().detail, /この端末には保存/);
  cloud.failWith = null;
  store.retryNow();
  await clock.advance(1500);
  assert.equal(store.getStatus().kind, 'cloud');
  assert.ok(cloud.doc.recs.party.s01);
});

test('クラウドの書き込み前に読み直してマージ（別の端末の記録を上書きしない）', async () => {
  const clock = fakeClock();
  const { store } = mkStore({ clock });
  const cloud = fakeCloud(clock);
  await store.attachCloud('u_abc', cloud);
  await clock.advance(300);
  // 別の端末が先にクラウドへ書いた
  cloud.doc = { version: 1, updatedAt: 9, recs: { party: { s07: { bestUsed: 4, clears: 2, plays: 2, updatedAt: 9, version: 1 } }, solo: {} }, mySets: {}, settings: { mult: 1.5, updatedAt: 0 } };
  bump(store, 's01', 6);
  await clock.advance(1500);
  assert.ok(cloud.doc.recs.party.s07, '別端末の記録が残る');
  assert.ok(cloud.doc.recs.party.s01);
  assert.equal(store.getData().recs.party.s07.bestUsed, 4);
});

test('マイセットの削除（墓石）が、別の端末の古いコピーで復活しない', async () => {
  const clock = fakeClock();
  const { store } = mkStore({ clock });
  const cloud = fakeCloud(clock, { initial: { version: 1, updatedAt: 1, recs: { party: {}, solo: {} }, mySets: { m_aaaa1: { id: 'm_aaaa1', title: 'やっぱり消す', answers: ['a', 'b', 'c'], createdAt: 1, updatedAt: 5, version: 1 } }, settings: { mult: 1.5, updatedAt: 0 } } });
  await store.attachCloud('u_abc', cloud);
  await clock.advance(300);
  assert.equal(L.liveSets(store.getData()).length, 1);
  store.commit((d) => { const n = JSON.parse(JSON.stringify(d)); n.mySets.m_aaaa1 = { id: 'm_aaaa1', deletedAt: clock.now(), updatedAt: clock.now(), version: 1 }; return n; });
  await clock.advance(1500);
  assert.equal(L.isTomb(cloud.doc.mySets.m_aaaa1), true);
  // 古い端末が昔のコピーを書き戻してきても、次のマージで墓石が勝つ
  cloud.doc = { version: 1, updatedAt: 1, recs: { party: {}, solo: {} }, mySets: { m_aaaa1: { id: 'm_aaaa1', title: 'やっぱり消す', answers: ['a', 'b', 'c'], createdAt: 1, updatedAt: 99999999999999, version: 1 } }, settings: { mult: 1.5, updatedAt: 0 } };
  bump(store, 's01', 5);
  await clock.advance(1500);
  assert.equal(L.liveSets(store.getData()).length, 0);
  assert.equal(L.isTomb(cloud.doc.mySets.m_aaaa1), true);
});

test('無記名（anon）で遊んだ記録が、あとでログインしたときにユーザーの記録へ入る', async () => {
  const clock = fakeClock();
  const { store, local } = mkStore({ clock });
  bump(store, 's03', 7);
  const cloud = fakeCloud(clock);
  await store.attachCloud('u_abc', cloud);
  await clock.advance(300);
  assert.equal(cloud.doc.recs.party.s03.bestUsed, 7);
  assert.ok(local.m.has('zure.v1.u.u_abc'));
});

test('壊れた保存データ（localStorage・クラウド）で落ちない', async () => {
  const clock = fakeClock();
  const local = fakeLocal();
  local.m.set('zure.v1.anon', '{{{ not json');
  const { store } = mkStore({ clock, local });
  assert.deepEqual(store.getData(), L.emptyData());
  const cloud = fakeCloud(clock, { initial: { recs: 'zzz', mySets: [1, 2], settings: 5 } });
  await store.attachCloud('u_abc', cloud);
  await clock.advance(300);
  assert.equal(store.getStatus().kind, 'cloud');
  assert.deepEqual(Object.keys(store.getData().recs.party), []);
});

test('書き込むドキュメントは自分専用の領域 data/users/<id>/ の下だけ', () => {
  const writes = [];
  const db = { collection: (p) => ({ doc: (id) => ({ get: async () => ({ exists: false }), set: async () => { writes.push(p + '/' + id); } }) }) };
  const a = S.cloudAdapter(db, 'u_abc123', async () => {});
  assert.equal(a.path, 'data/users/u_abc123/zure-mondo');
  return a.write({ x: 1 }).then(() => assert.deepEqual(writes, ['data/users/u_abc123/zure-mondo']));
});

test('cloudAdapter: unavailable は1回だけやり直す。それ以外は即エラー', async () => {
  let calls = 0;
  const db = { collection: () => ({ doc: () => ({ get: async () => { calls++; if (calls === 1) throw err('unavailable'); return { exists: true, data: () => ({ ok: 1 }) }; }, set: async () => { calls++; throw err('invalid_argument'); } }) }) };
  const a = S.cloudAdapter(db, 'u_x', async () => {});
  assert.deepEqual(await a.read(), { ok: 1 });
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(a.write({}), (e) => e.code === 'invalid_argument');
  assert.equal(calls, 1);
  let n = 0;
  const db2 = { collection: () => ({ doc: () => ({ get: async () => { n++; throw err('unavailable'); } }) }) };
  await assert.rejects(S.cloudAdapter(db2, 'u_x', async () => {}).read(), (e) => e.code === 'unavailable');
  assert.equal(n, 2); // 1回目 + やり直し1回 まで
});

test('browserLocal: localStorage が例外を投げても null を返す', () => {
  assert.equal(S.browserLocal({ get localStorage() { throw new Error('denied'); } }), null);
  assert.equal(S.browserLocal({}), null);
  const ok = S.browserLocal({ localStorage: { getItem: () => 'v', setItem() {}, removeItem() {} } });
  assert.equal(ok.read('k'), 'v');
});
