/* 問末転倒 — online.js
 * オンライン対戦の状態管理（純粋関数）。部屋の「正しい状態」は出題者の端末だけが持つ。
 * 質問者に送るのは publicView() の結果だけで、まだ出ていない答えは絶対に含めない。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'));
  else root.ZO = factory(root.ZL);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (L) {
  'use strict';
  const C = L.CONFIG;
  const PROTO = 1;
  const NAME_MAX = 12;
  const MAX_PLAYERS = 12;
  const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 0/O・1/I/L を除く
  const CODE_LEN = 6;
  const ONLINE_DEFAULT_MULT = 2.0;

  // 質問の総数は「答えの数×倍率」を、人数で割り切れるよう切り上げる → 1人あたりは全員同じ
  function turnPlan(n, mult, k) {
    const base = L.calcLimit(n, mult);
    const players = Math.max(1, k | 0);
    const per = Math.ceil(base / players);
    return { base, per, total: per * players };
  }

  function genCode(rand) {
    const r = rand || Math.random;
    let s = '';
    for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[Math.floor(r() * CODE_ALPHABET.length)];
    return s;
  }
  function normCode(s) {
    const t = String(s == null ? '' : s).toUpperCase().replace(/[\s\-]/g, '');
    return new RegExp('^[' + CODE_ALPHABET + ']{' + CODE_LEN + '}$').test(t) ? t : null;
  }
  function cleanName(s) {
    const t = L.sanitizeQuestion(s);
    return L.cpCut(t, NAME_MAX);
  }
  const isId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{4,40}$/.test(s);

  /* ================= 出題者側 ================= */
  function hostCreate(o) {
    return {
      v: PROTO, code: o.code, hostPid: o.hostPid, hostName: cleanName(o.hostName) || '出題者',
      phase: 'lobby', seq: 1, round: 0,
      setRef: null, mult: L.sanitizeMult(o.mult != null ? o.mult : ONLINE_DEFAULT_MULT),
      game: null, queue: [], players: {}, lastReveal: null, qCounter: 0, createdAt: o.now || 0,
      turn: null, turnStack: []
    };
  }
  const bump = (hs, patch) => Object.assign({}, hs, patch, { seq: hs.seq + 1 });

  // 質問者があいさつしてきた（再接続も同じ）
  function hostHello(hs, pid, name, online) {
    if (!isId(pid)) return hs;
    const prev = hs.players[pid];
    if (!prev && Object.keys(hs.players).length >= MAX_PLAYERS) return hs;
    const nm = cleanName(name) || (prev && prev.name) || '質問者';
    const next = Object.assign({}, hs.players, { [pid]: { pid, name: nm, online: online !== false } });
    return bump(hs, { players: next });
  }
  function hostPresence(hs, pid, online) {
    const p = hs.players[pid];
    if (!p || p.online === online) return hs;
    const players = Object.assign({}, hs.players, { [pid]: Object.assign({}, p, { online }) });
    let patch = { players };
    // 番の人がいなくなったら、ほかにオンラインで残り回数のある人がいれば次へ回す
    if (!online && hs.phase === 'playing' && hs.turn && currentPid(hs) === pid) {
      const t = advance(hs.turn, players, true);
      if (t.cur !== -1 && t.order[t.cur] !== pid) patch = { players, turn: t, queue: hs.queue.filter((q) => q.pid !== pid) };
    }
    return bump(hs, patch);
  }

  /* ----- 順番 ----- */
  const currentPid = (hs) => (hs.turn && hs.turn.cur >= 0 ? hs.turn.order[hs.turn.cur] : null);
  // 次の番を決める。残り回数のある人を順に回る。オンラインの人を優先し、いなければ離席中の人でも回す。
  function advance(turn, players, fromCurrent) {
    const k = turn.order.length;
    const has = (pid) => (turn.used[pid] || 0) < turn.per;
    const start = turn.cur < 0 ? 0 : turn.cur + (fromCurrent ? 1 : 1);
    let fallback = -1;
    for (let step = 0; step < k; step++) {
      const i = (start + step) % k;
      const pid = turn.order[i];
      if (!has(pid)) continue;
      if (players[pid] && players[pid].online) return Object.assign({}, turn, { cur: i });
      if (fallback < 0) fallback = i;
    }
    return Object.assign({}, turn, { cur: fallback });
  }

  function hostSetMult(hs, mult) {
    if (hs.phase === 'playing') return hs;
    return bump(hs, { mult: L.sanitizeMult(mult) });
  }

  // ゲーム開始。setRef = {id|null, title, answers[]}
  function hostStart(hs, setRef) {
    const v = L.validateSet(setRef.title || '', setRef.answers || []);
    if (!v.ok) return { ok: false, error: 'お題が正しくありません' };
    const answers = setRef.answers.map((a) => a.trim());
    const order = Object.values(hs.players).filter((p) => p.online).map((p) => p.pid);
    if (!order.length) return { ok: false, error: 'まだ質問者がいません' };
    const plan = turnPlan(answers.length, hs.mult, order.length);
    const used = {};
    order.forEach((pid) => { used[pid] = 0; });
    const game = Object.assign(L.newGame(answers, hs.mult), { limit: plan.total });
    return {
      ok: true,
      hs: bump(hs, {
        phase: 'playing', round: hs.round + 1, setRef: { id: setRef.id || null, title: setRef.title || '無題のお題', answers },
        game, queue: [], lastReveal: null,
        turn: { order, per: plan.per, used, cur: 0 }, turnStack: []
      })
    };
  }

  // 質問を受け付ける。1人につき待ちは1問まで。
  function hostAsk(hs, pid, text) {
    if (hs.phase !== 'playing' || !hs.game || hs.game.status !== 'playing') return { ok: false, error: 'いまは質問できません' };
    if (!hs.players[pid]) return { ok: false, error: '参加者ではありません' };
    const q = L.cpCut(L.sanitizeQuestion(text), C.QUESTION_MAX);
    if (!q) return { ok: false, error: '質問が空です' };
    if (hs.turn && currentPid(hs) !== pid) return { ok: false, error: hs.turn.order.includes(pid) ? 'いまはあなたの番ではありません' : 'このお題は観戦中です（次のお題から参加できます）' };
    if (hs.queue.some((x) => x.pid === pid)) return { ok: false, error: '前の質問への返事を待っています' };
    const qid = 'q' + (hs.qCounter + 1);
    return { ok: true, qid, hs: bump(hs, { qCounter: hs.qCounter + 1, queue: hs.queue.concat([{ qid, pid, text: q }]) }) };
  }
  function hostWithdraw(hs, pid, qid) {
    const q = hs.queue.find((x) => x.qid === qid);
    if (!q || q.pid !== pid) return hs;
    return bump(hs, { queue: hs.queue.filter((x) => x.qid !== qid) });
  }
  function hostSkip(hs, qid) {
    if (!hs.queue.some((x) => x.qid === qid)) return hs;
    return bump(hs, { queue: hs.queue.filter((x) => x.qid !== qid) });
  }

  // 答えを返す。qid が null なら「口頭の質問」への返事。
  function hostAnswer(hs, idx, qid) {
    if (hs.phase !== 'playing' || !hs.game) return hs;
    const q = qid ? hs.queue.find((x) => x.qid === qid) : null;
    if (qid && !q) return hs;
    const meta = q ? { q: q.text } : undefined;
    const g = L.pick(hs.game, idx, meta);
    if (g === hs.game) return hs;
    const e = g.history[g.history.length - 1];
    const asker = q ? q.pid : currentPid(hs); // 口頭の質問は、いまの番の人の1回として数える
    if (asker) e.by = asker; // pick が作った新しいオブジェクトなので書き足してよい
    const ended = g.status !== 'playing';
    let turn = hs.turn, turnStack = hs.turnStack || [];
    if (turn && asker && turn.order.includes(asker)) {
      turnStack = turnStack.concat([turn]);
      const t = Object.assign({}, turn, { used: Object.assign({}, turn.used, { [asker]: (turn.used[asker] || 0) + 1 }) });
      turn = ended ? t : advance(t, hs.players, true);
    }
    return bump(hs, {
      game: g, turn, turnStack,
      queue: ended ? [] : hs.queue.filter((x) => x.qid !== qid),
      phase: ended ? 'ended' : 'playing',
      lastReveal: { n: e.n, text: g.answers[idx], isNew: e.isNew, q: q ? q.text : null, by: asker || null }
    });
  }
  function hostUndo(hs) {
    if (hs.phase !== 'playing' || !L.canUndo(hs.game)) return hs;
    const stack = hs.turnStack || [];
    const turn = stack.length ? stack[stack.length - 1] : hs.turn;
    return bump(hs, { game: L.undoLast(hs.game), lastReveal: null, turn, turnStack: stack.slice(0, -1) });
  }
  // いまの番の人を飛ばす（回数は減らない）
  function hostSkipTurn(hs) {
    if (hs.phase !== 'playing' || !hs.turn) return hs;
    const pid = currentPid(hs);
    const t = advance(hs.turn, hs.players, true);
    if (t.cur === hs.turn.cur) return hs;
    return bump(hs, { turn: t, queue: hs.queue.filter((q) => q.pid !== pid) });
  }
  // ここで終わって答え合わせ（負け扱い）
  function hostGiveUp(hs) {
    if (hs.phase !== 'playing' || !hs.game) return hs;
    return bump(hs, { phase: 'ended', game: Object.assign({}, hs.game, { status: 'lost' }), queue: [], lastReveal: null });
  }
  function hostToLobby(hs) {
    return bump(hs, { phase: 'lobby', game: null, setRef: null, queue: [], lastReveal: null, turn: null, turnStack: [] });
  }

  /* ----- 出題者の交代（ロビーのときだけ。部屋の状態ごと次の人に渡す） ----- */
  function hostHandoff(hs, newPid) {
    if (hs.phase !== 'lobby') return { ok: false, error: 'お題を選ぶ画面でだけ交代できます' };
    const p = hs.players[newPid];
    if (!p || !p.online) return { ok: false, error: 'その人はいま参加していません' };
    const players = {};
    for (const k of Object.keys(hs.players)) if (k !== newPid) players[k] = hs.players[k];
    players[hs.hostPid] = { pid: hs.hostPid, name: hs.hostName, online: true }; // 元の出題者は質問者になる
    const next = {
      v: PROTO, code: hs.code, hostPid: newPid, hostName: p.name, phase: 'lobby', seq: hs.seq + 1, round: hs.round,
      setRef: null, mult: hs.mult, game: null, queue: [], players, lastReveal: null, qCounter: hs.qCounter || 0,
      createdAt: hs.createdAt || 0, turn: null, turnStack: []
    };
    return { ok: true, payload: next };
  }
  // 交代で受け取った状態を検査して、自分が出題者の状態にする
  function acceptHandoff(payload, myPid) {
    const o = payload;
    if (!o || typeof o !== 'object' || o.v !== PROTO || !normCode(o.code) || o.hostPid !== myPid || o.phase !== 'lobby') return null;
    const players = {};
    for (const k of Object.keys(o.players || {}).slice(0, MAX_PLAYERS)) {
      const p = o.players[k];
      if (!isId(k) || k === myPid || !p) continue;
      players[k] = { pid: k, name: cleanName(p.name) || '質問者', online: false }; // つながり直した人から戻る
    }
    return Object.assign(hostCreate({ code: o.code, hostPid: myPid, hostName: o.hostName, mult: o.mult }), {
      seq: Number.isInteger(o.seq) ? o.seq + 1 : 2, round: Number.isInteger(o.round) ? o.round : 0,
      qCounter: Number.isInteger(o.qCounter) ? o.qCounter : 0, players
    });
  }

  // 質問者に送ってよい情報だけを取り出す
  function publicView(hs) {
    const players = Object.values(hs.players).map((p) => ({ pid: p.pid, name: p.name, online: !!p.online }));
    const base = { v: PROTO, code: hs.code, seq: hs.seq, phase: hs.phase, round: hs.round, hostPid: hs.hostPid, hostName: hs.hostName, mult: hs.mult, players };
    if (!hs.game) return base;
    const g = hs.game;
    const order = L.revealOrder(g);
    const view = Object.assign(base, {
      title: hs.setRef.title, n: g.answers.length, limit: g.limit, used: g.used, status: g.status,
      slots: order.map((i) => g.answers[i]),
      history: g.history.map((e) => ({ n: e.n, text: g.answers[e.idx], isNew: e.isNew, q: e.q || null, by: e.by || null })),
      queue: hs.queue.map((x) => ({ qid: x.qid, pid: x.pid, text: x.text })),
      lastReveal: hs.lastReveal,
      turn: hs.turn ? { order: hs.turn.order.slice(), per: hs.turn.per, used: Object.assign({}, hs.turn.used), cur: currentPid(hs) } : null
    });
    if (g.status === 'lost') view.unrevealed = L.unrevealedIdx(g).map((i) => g.answers[i]); // 答え合わせ
    return view;
  }

  /* ================= 質問者側 ================= */
  // 受け取った状態の検査（壊れた・古い・変なデータを捨てる）
  function acceptView(prev, v) {
    if (!v || typeof v !== 'object' || v.v !== PROTO || !Number.isInteger(v.seq)) return prev;
    if (prev && prev.code === v.code && v.seq <= prev.seq) return prev;
    if (!['lobby', 'playing', 'ended'].includes(v.phase)) return prev;
    const str = (s, max) => (typeof s === 'string' ? L.cpCut(s, max) : '');
    const out = {
      v: PROTO, code: str(v.code, 8), seq: v.seq, phase: v.phase, round: Number.isInteger(v.round) ? v.round : 0,
      hostPid: isId(v.hostPid) ? v.hostPid : null, hostName: str(v.hostName, NAME_MAX), mult: L.sanitizeMult(v.mult),
      players: Array.isArray(v.players) ? v.players.slice(0, MAX_PLAYERS).filter((p) => p && isId(p.pid)).map((p) => ({ pid: p.pid, name: str(p.name, NAME_MAX), online: !!p.online })) : []
    };
    if (v.phase !== 'lobby') {
      const n = Number.isInteger(v.n) && v.n >= C.SET_MIN && v.n <= C.SET_MAX ? v.n : null;
      if (!n) return prev;
      const texts = (a, max) => (Array.isArray(a) ? a.slice(0, max).map((s) => str(s, C.ANSWER_MAX)) : []);
      Object.assign(out, {
        title: str(v.title, C.TITLE_MAX + 10), n,
        limit: Number.isInteger(v.limit) && v.limit > 0 && v.limit <= 100 ? v.limit : n,
        used: Number.isInteger(v.used) && v.used >= 0 ? v.used : 0,
        status: ['playing', 'won', 'lost'].includes(v.status) ? v.status : 'playing',
        slots: texts(v.slots, n),
        history: Array.isArray(v.history) ? v.history.slice(0, 100).filter((e) => e && Number.isInteger(e.n)).map((e) => ({
          n: e.n, text: str(e.text, C.ANSWER_MAX), isNew: !!e.isNew, q: e.q ? str(e.q, C.QUESTION_MAX) : null, by: isId(e.by) ? e.by : null
        })) : [],
        queue: Array.isArray(v.queue) ? v.queue.slice(0, MAX_PLAYERS).filter((x) => x && typeof x.qid === 'string' && isId(x.pid)).map((x) => ({ qid: str(x.qid, 12), pid: x.pid, text: str(x.text, C.QUESTION_MAX) })) : [],
        lastReveal: v.lastReveal && Number.isInteger(v.lastReveal.n) ? {
          n: v.lastReveal.n, text: str(v.lastReveal.text, C.ANSWER_MAX), isNew: !!v.lastReveal.isNew,
          q: v.lastReveal.q ? str(v.lastReveal.q, C.QUESTION_MAX) : null, by: isId(v.lastReveal.by) ? v.lastReveal.by : null
        } : null
      });
      if (out.status === 'lost') out.unrevealed = texts(v.unrevealed, n);
      const t = v.turn;
      if (t && Array.isArray(t.order) && Number.isInteger(t.per) && t.per > 0 && t.per <= 100) {
        const order = t.order.slice(0, MAX_PLAYERS).filter(isId);
        const used = {};
        order.forEach((pid) => { const u = t.used && t.used[pid]; used[pid] = Number.isInteger(u) && u >= 0 ? Math.min(u, t.per) : 0; });
        out.turn = { order, per: t.per, used, cur: isId(t.cur) && order.includes(t.cur) ? t.cur : null };
      } else out.turn = null;
    }
    return out;
  }
  // 新しく演出すべき「答えが返った」瞬間か
  function isNewReveal(prev, next) {
    if (!next || !next.lastReveal) return false;
    if (!prev || !prev.lastReveal) return true;
    return prev.round !== next.round || prev.lastReveal.n !== next.lastReveal.n || (prev.used !== next.used && next.used === next.lastReveal.n);
  }
  const nameOf = (view, pid) => {
    const p = view && view.players.find((x) => x.pid === pid);
    return p ? p.name : '';
  };

  // 出題者の保存用（再読み込みしても部屋を続けられるように）
  function serializeHost(hs) { return JSON.stringify(hs); }
  function restoreHost(text, now, maxAgeMs) {
    try {
      const o = JSON.parse(text);
      if (!o || o.v !== PROTO || !normCode(o.code) || !isId(o.hostPid)) return null;
      if (now - (o.savedAt || 0) > maxAgeMs) return null;
      // 再開時は全員オフライン扱い（つながり直した人から戻る）
      const players = {};
      for (const k of Object.keys(o.players || {})) if (isId(k)) players[k] = Object.assign({}, o.players[k], { online: false });
      return Object.assign({}, o, { players, seq: (o.seq || 1) + 1 });
    } catch (e) { return null; }
  }

  return {
    PROTO, NAME_MAX, MAX_PLAYERS, CODE_LEN, genCode, normCode, cleanName, isId,
    ONLINE_DEFAULT_MULT, turnPlan, currentPid, hostCreate, hostHello, hostPresence, hostSetMult, hostStart, hostAsk, hostWithdraw, hostSkip, hostSkipTurn, hostGiveUp, hostHandoff, acceptHandoff, hostAnswer, hostUndo, hostToLobby,
    publicView, acceptView, isNewReveal, nameOf, serializeHost, restoreHost
  };
});
