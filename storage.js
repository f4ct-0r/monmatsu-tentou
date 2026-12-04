/* 問末転倒 — storage.js
 * 保存層。クラウド（db）とこの端末（localStorage）を使い分け、マージして、書き込みを間引く。
 * 外部とのやりとりは deps で注入するので、Node.js で本物の db なしにテストできる。
 *
 * deps:
 *   now()                      現在時刻(ms)
 *   setTimeout / clearTimeout  タイマー
 *   local                      {read(key)->string|null, write(key,str), remove(key)} / 使えないなら null
 *   anonKey, userKey(uid)      localStorage のキー
 *   minIntervalMs, debounceMs  クラウド書き込みの間引き
 *   onStatus(status), onData(data)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'));
  else root.ZS = factory(root.ZL);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (L) {
  'use strict';

  // これらが返ったら、このセッションではクラウドを諦める（以降はこの端末のみ）
  const PERMANENT = new Set(['invalid_argument', 'not_granted', 'capability_disabled', 'capability_removed', 'revoked', 'transform_error']);

  function createStorage(deps) {
    const now = deps.now || Date.now;
    const setT = deps.setTimeout || setTimeout;
    const clearT = deps.clearTimeout || clearTimeout;
    const MIN_INTERVAL = deps.minIntervalMs != null ? deps.minIntervalMs : L.CONFIG.CLOUD_MIN_INTERVAL_MS;
    const DEBOUNCE = deps.debounceMs != null ? deps.debounceMs : 250;

    let local = deps.local || null;
    let localOk = false;
    if (local) {
      try { local.write('zure.v1.probe', '1'); local.remove('zure.v1.probe'); localOk = true; } catch (e) { local = null; localOk = false; }
    }

    let key = deps.anonKey;
    let data = L.emptyData();
    let cloud = null;
    let cloudDead = false;
    let mode = 'checking'; // 'checking' | 'cloud' | 'local'
    let cloudErr = null;
    let dirty = false, inflight = false, timer = null, lastWriteAt = -Infinity;
    let status = { kind: 'checking', detail: '' };
    const stats = { cloudWrites: 0, cloudReads: 0 };

    function computeStatus() {
      if (mode === 'checking') return { kind: 'checking', detail: '' };
      if (mode === 'cloud') {
        if (cloudErr) return { kind: 'failed', detail: cloudErr + (localOk ? '（この端末には保存しています）' : '') };
        return { kind: 'cloud', detail: '' };
      }
      return localOk
        ? { kind: 'local', detail: '' }
        : { kind: 'failed', detail: 'この端末に保存できません。この画面を閉じると記録は消えます' };
    }
    function refreshStatus() {
      const next = computeStatus();
      if (next.kind !== status.kind || next.detail !== status.detail) {
        status = next;
        if (deps.onStatus) deps.onStatus(status);
      }
    }

    function readLocal(k) {
      if (!local) return null;
      try {
        const s = local.read(k);
        return s ? L.normalizeData(JSON.parse(s)).data : null;
      } catch (e) { return null; }
    }
    function writeLocal() {
      if (!local) { localOk = false; return false; }
      try { local.write(key, JSON.stringify(data)); localOk = true; return true; } catch (e) { localOk = false; return false; }
    }

    function init() {
      const saved = readLocal(key);
      if (saved) data = saved;
      refreshStatus();
      return data;
    }

    function commit(updater) {
      const next = typeof updater === 'function' ? updater(data) : updater;
      data = Object.assign({}, next, { updatedAt: now() });
      writeLocal();
      if (cloud && !cloudDead) scheduleCloud(); else refreshStatus();
      return data;
    }

    /* ----- クラウド ----- */
    function describeCloudError(e) {
      const code = e && e.code;
      if (code === 'quota_exceeded') return 'クラウドの容量がいっぱいです';
      if (code === 'resource_exhausted') return 'クラウドへの書き込みが混み合っています。少し待ってからやり直します';
      return 'クラウドに保存できませんでした';
    }
    function onCloudError(e) {
      const code = e && e.code;
      if (PERMANENT.has(code)) {
        cloudDead = true; cloud = null; cloudErr = null; mode = 'local'; dirty = false;
        if (timer !== null) { clearT(timer); timer = null; }
      } else {
        mode = 'cloud';
        cloudErr = describeCloudError(e);
      }
      refreshStatus();
    }

    // クラウドをつなぐ。この端末の保存・クラウドの保存・いまのデータをマージして、あとで1回書き戻す。
    async function attachCloud(uid, adapter) {
      const saved = readLocal(deps.userKey(uid));
      key = deps.userKey(uid);
      if (saved) data = L.mergeData(data, saved);
      cloud = adapter;
      try {
        stats.cloudReads++;
        const remote = await adapter.read();
        if (remote) data = L.mergeData(data, L.normalizeData(remote).data);
      } catch (e) {
        onCloudError(e);
        if (!cloudDead) scheduleCloud(); // 読めなかっただけ。あとの書き込みで再挑戦する
      }
      writeLocal();
      if (cloud && !cloudDead) scheduleCloud(); // 書けるかどうかの確認もかねて、必ず1回書き戻す
      if (deps.onData) deps.onData(data);
      return data;
    }

    function unavailableCloud() {
      cloud = null; cloudDead = true; mode = 'local';
      refreshStatus();
    }

    function scheduleCloud() {
      if (!cloud || cloudDead) return;
      dirty = true;
      if (timer !== null || inflight) return; // 実行中の書き込みが終わったあと、dirty を見て続きをやる
      const wait = Math.max(DEBOUNCE, lastWriteAt + MIN_INTERVAL - now());
      timer = setT(() => {
        timer = null;
        flush();
      }, wait);
    }

    async function flush() {
      if (inflight || !cloud || cloudDead) return;
      inflight = true;
      dirty = false;
      lastWriteAt = now();
      try {
        stats.cloudReads++;
        const remote = await cloud.read();
        if (remote) {
          const merged = L.mergeData(data, L.normalizeData(remote).data);
          if (!L.dataEquals(merged, data)) {
            data = merged;
            writeLocal();
            if (deps.onData) deps.onData(data);
          }
        }
        const snapshot = JSON.parse(JSON.stringify(data));
        stats.cloudWrites++;
        await cloud.write(snapshot);
        cloudErr = null;
        mode = 'cloud';
        refreshStatus();
      } catch (e) {
        onCloudError(e);
      } finally {
        inflight = false;
        // 書き込み中にまた commit があったら、間隔を空けてもう1回
        if (dirty && cloud && !cloudDead) scheduleCloud();
      }
    }

    function retryNow() { if (cloud && !cloudDead) scheduleCloud(); }

    // 読み込み（JSON）などで、外から来たデータをマージして保存する
    function replaceWith(next) { return commit(next); }

    return {
      init, commit, replaceWith, attachCloud, unavailableCloud, retryNow,
      getData: () => data,
      getStatus: () => status,
      stats,
      _debug: () => ({ mode, dirty, inflight, timer: timer !== null, cloudDead, localOk, key })
    };
  }

  // 本番用: window.localStorage を安全に包む（使えなければ null）
  function browserLocal(win) {
    try {
      const ls = win.localStorage;
      if (!ls) return null;
      return {
        read: (k) => ls.getItem(k),
        write: (k, v) => ls.setItem(k, v),
        remove: (k) => ls.removeItem(k)
      };
    } catch (e) { return null; }
  }

  // 本番用: db の自分専用ドキュメント data/users/<id>/zure-mondo を読み書きする
  // 'unavailable' は短い待ちのあと1回だけやり直す（dbの仕様どおり）
  function cloudAdapter(db, uid, sleep) {
    const ref = db.collection('data/users/' + uid).doc('zure-mondo');
    const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    async function retryOnce(fn) {
      try { return await fn(); } catch (e) {
        if (e && e.code === 'unavailable') { await wait(400 + Math.random() * 800); return fn(); }
        throw e;
      }
    }
    return {
      path: 'data/users/' + uid + '/zure-mondo',
      read: () => retryOnce(async () => { const s = await ref.get(); return s.exists ? s.data() : null; }),
      write: (obj) => retryOnce(() => ref.set(obj))
    };
  }

  return { createStorage, browserLocal, cloudAdapter, PERMANENT };
});
