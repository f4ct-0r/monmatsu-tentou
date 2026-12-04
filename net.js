/* 問末転倒 — net.js
 * 通信層。画面からは同じ形で使える2種類を用意する。
 *   p2p   : Trystero（Nostrの公開リレーで相手を見つけ、WebRTCで直接つなぐ。サーバー不要）
 *   local : BroadcastChannel（同じブラウザのタブ同士。テストと1台での動作確認用）
 * createNet(opts) → { selfId, kind, send(type, data, peerId?), leave() }
 *   opts: code, kind, onPeerJoin(peerId), onPeerLeave(peerId), onMessage(type, data, peerId), onError(message)
 */
(function (root) {
  'use strict';
  const APP_ID = 'zure-mondo-p2p-v1';

  function rid() {
    const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    try { const b = new Uint8Array(12); crypto.getRandomValues(b); for (const x of b) s += a[x % 36]; } catch (e) { for (let i = 0; i < 12; i++) s += a[Math.floor(Math.random() * 36)]; }
    return s;
  }
  const isMsg = (m) => m && typeof m === 'object' && typeof m.t === 'string' && m.t.length <= 16;

  function p2pNet(o) {
    const T = root.Trystero;
    if (!T || typeof T.joinRoom !== 'function') throw new Error('通信ライブラリを読み込めませんでした');
    const room = T.joinRoom({ appId: APP_ID, password: 'zm-' + o.code }, 'room-' + o.code, {
      onJoinError: (e) => o.onError && o.onError('相手との接続に失敗しました（' + (e && e.error ? e.error : '不明') + '）')
    });
    const action = room.makeAction('zm');
    action.onMessage = (data, ctx) => { if (isMsg(data)) o.onMessage(data.t, data.d, ctx.peerId); };
    room.onPeerJoin = (id) => o.onPeerJoin(id);
    room.onPeerLeave = (id) => o.onPeerLeave(id);
    return {
      kind: 'p2p', selfId: T.selfId,
      send(type, data, peerId) {
        return action.send({ t: type, d: data }, peerId ? { target: peerId } : undefined).catch(() => {});
      },
      leave() { try { room.leave(); } catch (e) { /* noop */ } }
    };
  }

  function localNet(o) {
    const self = rid();
    const ch = new BroadcastChannel('zure-local-' + o.code);
    const peers = new Map(); // id -> lastSeen
    const post = (m) => { try { ch.postMessage(Object.assign({ from: self }, m)); } catch (e) { /* noop */ } };
    const join = (id) => { if (!peers.has(id)) { peers.set(id, Date.now()); o.onPeerJoin(id); } else peers.set(id, Date.now()); };
    const drop = (id) => { if (peers.delete(id)) o.onPeerLeave(id); };
    ch.onmessage = (ev) => {
      const m = ev.data;
      if (!m || m.from === self || (m.to && m.to !== self)) return;
      if (m.k === 'hi') { post({ k: 'hi-ack', to: m.from }); join(m.from); }
      else if (m.k === 'hi-ack' || m.k === 'beat') join(m.from);
      else if (m.k === 'bye') drop(m.from);
      else if (m.k === 'msg' && isMsg(m.p)) { join(m.from); o.onMessage(m.p.t, m.p.d, m.from); }
    };
    const beat = setInterval(() => {
      post({ k: 'beat' });
      const now = Date.now();
      for (const [id, t] of peers) if (now - t > 6000) drop(id);
    }, 2000);
    const bye = () => post({ k: 'bye' });
    window.addEventListener('pagehide', bye);
    setTimeout(() => post({ k: 'hi' }), 0);
    return {
      kind: 'local', selfId: self,
      send(type, data, peerId) { post({ k: 'msg', to: peerId || null, p: { t: type, d: data } }); return Promise.resolve(); },
      leave() { bye(); clearInterval(beat); window.removeEventListener('pagehide', bye); ch.close(); }
    };
  }

  function createNet(o) { return o.kind === 'local' ? localNet(o) : p2pNet(o); }
  root.ZN = { createNet, rid };
})(typeof globalThis !== 'undefined' ? globalThis : this);
