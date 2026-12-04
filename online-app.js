/* 問末転倒 オンライン — online-app.js（画面と操作）
 * 出題者の端末が部屋の状態をすべて持ち、質問者には publicView() だけを送る。
 */
(function () {
  'use strict';
  const L = window.ZL, D = window.ZD, P = window.ZP, O = window.ZO, N = window.ZN, C = L.CONFIG;
  const $app = document.getElementById('app');
  const $layer = document.getElementById('layer');
  const NET_KIND = /[?&]net=local\b/.test(location.search) ? 'local' : 'p2p';
  // テスト用（net=local）は who= ごとに別人として保存する
  const SUFFIX = NET_KIND === 'local' ? '.local.' + ((location.search.match(/[?&]who=([a-z0-9]{1,8})/) || [])[1] || 'x') : '';
  const HOST_KEY = 'zure.online.host' + SUFFIX;
  const ME_KEY = 'zure.online.me' + SUFFIX;
  const CUSTOM_KEY = 'zure.online.custom';
  const HOST_MAX_AGE = 12 * 3600 * 1000;

  /* ================= 道具 ================= */
  function h(tag, props) {
    const el = document.createElement(tag);
    if (props) for (const k of Object.keys(props)) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'vars') { for (const n of Object.keys(v)) el.style.setProperty(n, v[n]); }
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (let i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach((k) => add(el, k)); return; }
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  const lenClass = (t) => { const n = L.cpLen(t); return n <= 6 ? 't1' : n <= 12 ? 't2' : n <= 20 ? 't3' : 't4'; };
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* この端末に保存できなくても遊べる */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* noop */ } }
  };
  let toastTimer = null;
  function toast(msg) {
    clearTimeout(toastTimer);
    let t = $layer.querySelector('.toast');
    if (!t) { t = h('div', { class: 'toast', role: 'status' }); $layer.append(t); }
    t.textContent = msg;
    toastTimer = setTimeout(() => t.remove(), 2600);
  }

  /* ================= 状態 ================= */
  const me = (() => {
    try { const o = JSON.parse(ls.get(ME_KEY) || 'null'); if (o && O.isId(o.pid)) return { pid: o.pid, name: O.cleanName(o.name) }; } catch (e) { /* noop */ }
    return { pid: 'p' + N.rid(), name: '' };
  })();
  const saveMe = () => ls.set(ME_KEY, JSON.stringify(me));

  const S = {
    screen: 'home', role: null, net: null, code: null,
    hs: null,                 // 出題者: 部屋の正しい状態
    view: null,               // 質問者: 受け取った公開状態
    conn: 'idle',             // 質問者: idle | searching | ok | lost
    hostPeer: null, peerPid: new Map(), searchTimer: null, slow: false,
    ui: {}, pick: null, errMsg: '', shell: null
  };

  /* ================= 画面の切り替え ================= */
  function go(screen) { S.screen = screen; S.ui = {}; S.shell = null; closeOverlay(); render(); window.scrollTo(0, 0); }
  function render() {
    if (S.screen === 'player' && S.shell && S.shell.root.isConnected && S.view && S.view.phase !== 'lobby' && S.shell.round === S.view.round) { paintPlayer(); return; }
    S.shell = null;
    $app.replaceChildren(SCREENS[S.screen]());
  }

  /* ================= 共通部品 ================= */
  function connChip() {
    let kind, text;
    if (S.role === 'host') {
      const on = S.hs ? Object.values(S.hs.players).filter((p) => p.online).length : 0;
      kind = on ? 'cloud' : 'checking'; text = on ? `質問者 ${on}人と接続中` : '質問者を待っています';
    } else {
      kind = S.conn === 'ok' ? 'cloud' : S.conn === 'lost' ? 'failed' : 'checking';
      text = S.conn === 'ok' ? '出題者と接続中' : S.conn === 'lost' ? '出題者との接続が切れました' : '出題者を探しています…';
    }
    return h('div', { class: 'chip st-' + kind, role: 'status', 'data-conn': kind }, h('span', { class: 'dot' }), h('span', {}, text));
  }
  function roomBar(title) {
    return h('div', { class: 'topbar' },
      h('div', { class: 'roomtag' }, h('span', { class: 'lab' }, '部屋'), h('span', { class: 'code', 'data-testid': 'room-code' }, S.code)),
      title ? h('span', { class: 'set-name' }, title) : null,
      connChip());
  }
  function counterBlock(n, used, limit, history) {
    const pips = h('div', { class: 'pips', 'aria-hidden': 'true' });
    for (let i = 0; i < limit; i++) { const e = history[i]; pips.append(h('span', { class: 'pip' + (e ? (e.isNew ? ' hit' : ' dup') : '') })); }
    const found = history.filter((e) => e.isNew).length;
    return h('section', { class: 'counter' },
      h('div', { class: 'remain' }, h('span', { class: 'lab' }, 'のこり'), h('span', { class: 'n', 'data-testid': 'remaining' }, String(limit - used)), h('span', { class: 'unit' }, '問')),
      h('div', { class: 'found', 'data-testid': 'found' }, `${n}個中 ${found}個 出た`),
      pips);
  }
  function slotsGrid(n, slots, unrevealed, flipLast) {
    const wrap = h('div', { class: 'slots', 'data-testid': 'slots' });
    const un = unrevealed || [];
    for (let i = 0; i < n; i++) {
      if (i < slots.length) {
        wrap.append(h('div', { class: 'slot filled ' + lenClass(slots[i]) + (flipLast && i === slots.length - 1 ? ' flip' : ''), 'data-state': 'filled' }, h('span', { class: 'no' }, String(i + 1)), h('span', { class: 'txt' }, slots[i])));
      } else if (i - slots.length < un.length) {
        const t = un[i - slots.length];
        wrap.append(h('div', { class: 'slot unrev ' + lenClass(t), 'data-state': 'unrevealed', vars: { '--i': i - slots.length } }, h('span', { class: 'no' }, String(i + 1)), h('span', { class: 'tagline' }, '未出'), h('span', { class: 'txt' }, t)));
      } else {
        wrap.append(h('div', { class: 'slot empty', 'data-state': 'empty' }, h('span', { class: 'no' }, String(i + 1)), h('span', { class: 'qm', 'aria-label': '未出の答え' }, '？')));
      }
    }
    return wrap;
  }
  function playerList(players, hostName) {
    const ul = h('ul', { class: 'plist', 'data-testid': 'players' });
    ul.append(h('li', { class: 'on host' }, h('span', { class: 'dot' }), h('span', { class: 'pname' }, hostName || '出題者'), h('span', { class: 'prole' }, '出題者')));
    for (const p of players) ul.append(h('li', { class: p.online ? 'on' : 'off', 'data-pid': p.pid }, h('span', { class: 'dot' }), h('span', { class: 'pname' }, p.name + (p.pid === me.pid ? '（あなた）' : '')), h('span', { class: 'prole' }, p.online ? '質問者' : '離席中')));
    return h('section', { class: 'card players' }, h('h3', {}, `参加者（${players.filter((p) => p.online).length + 1}人）`), ul);
  }
  const askerLabel = (view, pid, q) => (q ? `${O.nameOf(view, pid) || '？'}「${q}」` : (pid ? `${O.nameOf(view, pid) || '？'}（口頭の質問）` : '（口頭の質問）'));
  function turnBar(view) {
    const t = view.turn;
    if (!t || view.phase !== 'playing') return null;
    const ul = h('ul', { class: 'turnbar', 'data-testid': 'turnbar' });
    for (const pid of t.order) {
      const p = view.players.find((x) => x.pid === pid);
      const left = t.per - (t.used[pid] || 0);
      ul.append(h('li', { class: (pid === t.cur ? 'cur ' : '') + (p && p.online ? '' : 'off ') + (left ? '' : 'done'), 'data-pid': pid },
        h('span', { class: 'tn' }, (p ? p.name : '？') + (pid === me.pid ? '（あなた）' : '')),
        h('span', { class: 'tl' }, pid === t.cur ? 'の番' : (left ? `あと${left}` : '終了'))));
    }
    return h('section', { class: 'turns' }, h('div', { class: 'turns-head' }, `順番に質問（1人${t.per}回）`), ul);
  }
  function historyList(view) {
    const ul = h('ul', { 'data-testid': 'history' });
    for (let i = view.history.length - 1; i >= 0; i--) {
      const e = view.history[i];
      ul.append(h('li', { 'data-n': e.n },
        h('span', { class: 'qn' }, 'Q' + e.n),
        h('span', { class: 'hq' }, askerLabel(view, e.by, e.q)),
        h('span', { class: 'arrow' }, '→'), h('span', { class: 'at' }, '「' + e.text + '」'),
        e.isNew ? null : h('span', { class: 'stamp' }, '既出')));
    }
    return h('section', { class: 'hist' }, h('h3', {}, '履歴'), view.history.length ? ul : h('p', { class: 'note' }, 'まだ質問はありません。'));
  }
  function resultBlock(view, buttons) {
    const won = view.status === 'won';
    return h('section', { class: 'card result', 'data-testid': 'result', 'data-result': view.status, role: 'status' },
      h('h2', {}, won ? 'クリア！' : 'ざんねん…'),
      h('p', {}, won ? `${view.n}個ぜんぶ、${view.used}問で出せました。` : `${view.limit}問を使い切りました。出なかった答えは点線の枠に出しています（答え合わせ）。`),
      buttons);
  }

  /* ----- 答えが返った瞬間の演出（全員の画面） ----- */
  let overlayEl = null, overlayTimer = null;
  function closeOverlay() { if (overlayEl) { overlayEl.remove(); overlayEl = null; } clearTimeout(overlayTimer); }
  function showReveal(view, r) {
    closeOverlay();
    const asker = askerLabel(view, r.by, r.q);
    overlayEl = h('div', { class: 'overlay', role: 'status', 'aria-live': 'assertive', 'data-testid': 'reveal', onclick: closeOverlay },
      h('div', { class: 'card reveal-card' + (r.isNew ? '' : ' repeat') },
        h('div', { class: 'rv-q' }, 'Q' + r.n),
        h('div', { class: 'rv-ask' }, asker),
        h('div', { class: 'rv-text ' + lenClass(r.text) }, r.text),
        r.isNew ? null : h('span', { class: 'stamp' }, '既出')),
      h('div', { class: 'rv-hint' }, 'タップで閉じる'));
    $layer.append(overlayEl);
    overlayTimer = setTimeout(closeOverlay, 2600);
  }

  function openModal(title, body) {
    closeModal();
    const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: (e) => { if (e.target === m) closeModal(); } },
      h('div', { class: 'modal-card card' }, h('div', { class: 'modal-head' }, h('h2', {}, title), h('button', { class: 'btn small', type: 'button', 'data-act': 'close-modal', onclick: closeModal }, '閉じる')), body));
    $layer.append(m);
  }
  function closeModal() { const m = $layer.querySelector('.modal'); if (m) m.remove(); }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(); closeOverlay(); } });

  function openHowTo() {
    const li = (n, t) => h('li', {}, h('b', {}, n), h('span', {}, t));
    openModal('遊び方', h('div', { class: 'stack' },
      h('ol', { class: 'howto' },
        li('1', '出題者が部屋を作り、招待リンク（または部屋のコード）を友達に送ります。'),
        li('2', '出題者がお題を選んでゲーム開始。答えは出題者の画面にだけ表示されます。'),
        li('3', '質問者は入った順に1人ずつ質問します。出題者は、いちばん近い答えを必ず1つ返します。1人あたりの質問回数は全員同じです。'),
        li('4', '同じ答えが何度出てもOK（既出）。毎回、質問を1つ使います。回数内に全部出せたらクリア。')),
      h('p', { class: 'note' }, '通話アプリで話しながら遊ぶなら、出題者は「口頭の質問に返す」で、文字の質問なしでも答えを返せます。'),
      h('p', { class: 'note' }, '通信はサーバーを通さず、ブラウザ同士が直接つながります（P2P）。つながらないときは、Wi-Fiとモバイル回線を切り替えてみてください。')));
  }

  /* ================= ホーム ================= */
  function screenHome() {
    const hashCode = O.normCode(location.hash.slice(1));
    const nameIn = h('input', { id: 'name-input', class: 'ed-in', type: 'text', value: me.name, maxlength: 24, autocomplete: 'nickname', placeholder: '例：たろう',
      oninput: (e) => { me.name = O.cleanName(e.target.value); saveMe(); } });
    const codeIn = h('input', { id: 'code-input', class: 'ed-in code-in', type: 'text', value: hashCode || '', maxlength: 8, autocomplete: 'off', autocapitalize: 'characters', placeholder: '例：ABC234', 'aria-label': '部屋のコード' });
    const msg = h('p', { class: 'msg-line bad', role: 'alert', 'data-testid': 'home-msg' });
    const needName = () => { if (!me.name) { msg.textContent = '名前を入れてください'; nameIn.focus(); return false; } return true; };
    const joinNow = () => {
      if (!needName()) return;
      const c = O.normCode(codeIn.value);
      if (!c) { msg.textContent = '部屋のコードは英数字6文字です'; codeIn.focus(); return; }
      startPlayer(c);
    };
    let resume = null;
    const saved = ls.get(HOST_KEY);
    if (saved) resume = O.restoreHost(saved, Date.now(), HOST_MAX_AGE);
    return h('main', { class: 'screen' },
      h('header', { class: 'hero' },
        h('h1', { class: 'logo', 'aria-label': '問末転倒 オンライン' }, h('span', { class: 'q', 'aria-hidden': 'true' }, '問'), h('span', { class: 'r', 'aria-hidden': 'true' }, '末転倒')),
        h('p', { class: 'romaji', 'aria-hidden': 'true' }, 'MONMATSU TENTOU'),
        h('p', { class: 'tag' }, '答えは、先に決まっている。その答えに質問のほうを寄せていく、友達とオンラインで遊ぶパーティゲーム。')),
      h('div', { class: 'field' }, h('label', { for: 'name-input' }, 'あなたの名前（12文字まで）'), nameIn),
      hashCode ? h('section', { class: 'card invite' },
        h('p', {}, h('b', {}, `部屋 ${hashCode}`), ' に招待されています'),
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'join-invite', onclick: () => { if (needName()) startPlayer(hashCode); } }, 'この部屋に入る')) : null,
      h('section', { class: 'modes' },
        h('button', { class: 'card mode', type: 'button', 'data-act': 'create', onclick: () => { if (needName()) startHost(null); } },
          h('span', { class: 'name' }, '部屋を作る'), h('span', { class: 'desc' }, 'あなたが出題者。お題を選んで、友達の質問に答えます。')),
        h('div', { class: 'card mode joinbox' },
          h('span', { class: 'name' }, '部屋に入る'), h('span', { class: 'desc' }, '質問者として参加。出題者から聞いた6文字のコードを入れます。'),
          h('form', { class: 'ask', onsubmit: (e) => { e.preventDefault(); joinNow(); } }, codeIn, h('button', { class: 'btn primary', type: 'submit', 'data-act': 'join' }, '入る')))),
      msg,
      resume ? h('section', { class: 'card invite' },
        h('p', {}, `前に作った部屋 ${resume.code} を続けられます。`),
        h('div', { class: 'row' },
          h('button', { class: 'btn', type: 'button', 'data-act': 'resume', onclick: () => startHost(resume) }, '部屋を再開する'),
          h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'discard', onclick: () => { ls.del(HOST_KEY); render(); } }, '破棄'))) : null,
      h('div', { class: 'row' },
        h('button', { class: 'btn small', type: 'button', 'data-act': 'howto', onclick: openHowTo }, '遊び方'),
        h('a', { class: 'btn small', href: 'party.html', 'data-act': 'party' }, '1台で遊ぶ（パーティ用）')),
      NET_KIND === 'local' ? h('p', { class: 'note' }, 'テスト用：同じブラウザのタブ同士でつながるモードです。') : null);
  }

  /* ================= 出題者 ================= */
  function startHost(restored) {
    const hs = restored || O.hostCreate({ code: O.genCode(rand), hostPid: me.pid, hostName: me.name, mult: O.ONLINE_DEFAULT_MULT, now: Date.now() });
    S.role = 'host'; S.code = hs.code; S.hs = hs; S.pick = null; S.peerPid = new Map(); S.handoff = null; S.pendingHost = null;
    if (!restored && location.hash !== '#' + hs.code) history.replaceState(null, '', location.pathname + location.search);
    connect(hs.code, {
      onPeerJoin(peer) { sendState(peer); },
      onPeerLeave(peer) {
        const pid = S.peerPid.get(peer);
        S.peerPid.delete(peer);
        if (pid && ![...S.peerPid.values()].includes(pid)) setHs(O.hostPresence(S.hs, pid, false));
      },
      onMessage(type, d, peer) {
        if (!d || typeof d !== 'object') return;
        if (type === 'hello') {
          if (!O.isId(d.pid) || d.pid === S.hs.hostPid) return;
          const before = S.hs;
          const next = O.hostHello(S.hs, d.pid, d.name, true);
          if (next === before && !before.players[d.pid]) { S.net.send('err', { msg: '部屋が満員です' }, peer); return; }
          S.peerPid.set(peer, d.pid);
          setHs(next);
          sendState(peer);
        } else if (type === 'ask') {
          const pid = S.peerPid.get(peer);
          if (!pid) return;
          const r = O.hostAsk(S.hs, pid, d.text);
          if (!r.ok) { S.net.send('err', { msg: r.error }, peer); return; }
          setHs(r.hs);
        } else if (type === 'withdraw') {
          const pid = S.peerPid.get(peer);
          if (pid) setHs(O.hostWithdraw(S.hs, pid, d.qid));
        } else if (type === 'handoff-ok') {
          const pid = S.peerPid.get(peer);
          if (!S.handoff || pid !== S.handoff.to) return;
          finishHandoff(pid);
        }
      }
    });
    saveHost();
    go('host');
  }
  function rand() {
    try { const b = new Uint32Array(1); crypto.getRandomValues(b); return b[0] / 4294967296; } catch (e) { return Math.random(); }
  }
  function saveHost() { if (S.hs) ls.set(HOST_KEY, JSON.stringify(Object.assign({}, S.hs, { savedAt: Date.now() }))); }
  function sendState(peer) { if (S.net && S.hs) S.net.send('state', O.publicView(S.hs), peer); }
  function setHs(next, opts) {
    if (next === S.hs) return;
    const prevReveal = S.hs.lastReveal;
    S.hs = next;
    if (S.pick && !next.queue.some((q) => q.qid === S.pick)) S.pick = null;
    saveHost();
    sendState();
    if (opts && opts.reveal && next.lastReveal && next.lastReveal !== prevReveal) {
      showReveal(O.publicView(next), next.lastReveal);
    }
    if (S.screen === 'host' && !(opts && opts.quiet)) render();
  }
  function inviteUrl() { return location.origin + location.pathname + location.search + '#' + S.code; }
  async function shareInvite() {
    const url = inviteUrl();
    const text = `問末転倒の部屋 ${S.code} に招待します`;
    if (navigator.share) { try { await navigator.share({ title: '問末転倒', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); toast('招待リンクをコピーしました'); }
    catch (e) { openModal('招待リンク', h('div', { class: 'stack' }, h('p', { class: 'note' }, 'このリンクをコピーして送ってください。'), h('textarea', { readonly: true, class: 'invite-url', onfocus: (ev) => ev.target.select() }, url))); }
  }
  function leaveRoom(clearHost) {
    if (S.net) S.net.leave();
    S.net = null; S.role = null; S.hs = null; S.view = null; S.conn = 'idle'; S.hostPeer = null;
    clearTimeout(S.searchTimer);
    if (clearHost) ls.del(HOST_KEY);
    history.replaceState(null, '', location.pathname + location.search);
    go('home');
  }

  /* ----- 出題者の交代（親ごと譲る） ----- */
  function startHandoff(pid) {
    const r = O.hostHandoff(S.hs, pid);
    if (!r.ok) { toast(r.error); return; }
    const name = S.hs.players[pid].name;
    clearTimeout(S.handoff && S.handoff.timer);
    S.handoff = { to: pid, name, timer: setTimeout(() => { S.handoff = null; toast(`${name}さんから応答がなく、交代できませんでした`); if (S.screen === 'host') render(); }, 10000) };
    S.net.send('handoff', { to: pid, state: r.payload });
    toast(`${name}さんに交代しています…`);
    render();
  }
  function finishHandoff(pid) {
    const name = S.handoff.name;
    clearTimeout(S.handoff.timer);
    S.handoff = null;
    ls.del(HOST_KEY);
    const code = S.code;
    // 届いたことを確かめてから、自分は質問者として入り直す
    setTimeout(() => { startPlayer(code, { pendingHost: pid }); toast(`${name}さんが出題者になりました`); }, 300);
  }

  function screenHost() {
    const hs = S.hs;
    if (hs.phase === 'lobby') return hostLobby(hs);
    return hostGame(hs);
  }
  function hostLobby(hs) {
    const players = Object.values(hs.players);
    const sel = S.ui.setRef || null;
    const choose = (ref) => { S.ui.setRef = ref; S.ui.peek = false; S.ui.pickNum = false; render(); };
    const refOf = (id) => { const s = D.getSet(id); return { id: s.id, title: s.title, answers: D.answerTexts(s) }; };
    const poolRef = (n) => ({ id: null, title: 'ランダムお題', answers: P.generate(n, rand), pool: true });
    const mults = h('div', { class: 'seg-row', role: 'group', 'aria-label': '質問回数の倍率' },
      C.MULT_OPTIONS.map((m) => h('button', { class: 'seg' + (m === hs.mult ? ' on' : ''), type: 'button', 'aria-pressed': String(m === hs.mult), 'data-act': 'mult', 'data-mult': m.toFixed(1), onclick: () => setHs(O.hostSetMult(S.hs, m)) }, '×' + m.toFixed(1))));
    const tile = (act, name, desc, fn) => h('button', { class: 'card tile', type: 'button', 'data-act': act, onclick: fn }, h('span', { class: 'name' }, name), h('span', { class: 'desc' }, desc));
    let picker = null;
    if (S.ui.pickNum) {
      picker = h('div', { class: 'numgrid' }, D.SETS.map((s) => h('button', { class: 'card num', type: 'button', 'data-set': s.id, onclick: () => choose(refOf(s.id)) }, pad2(s.n))));
    }
    const selBox = sel ? h('section', { class: 'field' },
      h('label', { 'data-testid': 'plan' }, planText(sel.answers.length, hs.mult, players.filter((p) => p.online).length, sel.title)),
      S.ui.peek
        ? (sel.pool ? poolEditor(sel) : h('div', { class: 'card preview', 'data-testid': 'preview' }, h('ol', {}, sel.answers.map((a) => h('li', {}, a)))))
        : h('button', { class: 'cover', type: 'button', 'data-act': 'peek', onclick: () => { S.ui.peek = true; render(); } }, h('span', { class: 'cover-title' }, 'マスター以外は見ないでね'), h('span', { class: 'cover-sub' }, 'タップして答えを確認')),
      sel.pool ? h('div', { class: 'row' },
        h('span', { class: 'muted' }, '答えの数'),
        h('div', { class: 'seg-row compact', role: 'group', 'aria-label': '答えの数' }, [4, 5, 6, 8].map((n) => h('button', { class: 'seg' + (sel.answers.length === n ? ' on' : ''), type: 'button', 'data-act': 'pool-n', 'data-n': n, onclick: () => { S.ui.poolN = n; S.ui.setRef = poolRef(n); render(); } }, n + '個'))),
        h('button', { class: 'btn small', type: 'button', 'data-act': 'pool-reroll', onclick: () => { S.ui.setRef = poolRef(sel.answers.length); render(); } }, '全部引き直す')) : null) : null;
    function poolEditor(ref) {
      return h('ul', { class: 'card preview pool-list', 'data-testid': 'preview' }, ref.answers.map((a, i) => h('li', {},
        h('span', { class: 'pa' }, a),
        h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'pool-swap', 'data-idx': i, 'aria-label': `「${a}」を入れ替える`, onclick: () => { S.ui.setRef = Object.assign({}, ref, { answers: P.replaceOne(ref.answers, i, rand) }); render(); } }, '入れ替え'))));
    }
    return h('main', { class: 'screen' },
      roomBar(null),
      h('section', { class: 'card invite' },
        h('p', {}, '友達に招待リンクを送るか、部屋のコード ', h('b', { class: 'code-inline' }, S.code), ' を伝えてください。'),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', type: 'button', 'data-act': 'invite', onclick: shareInvite }, '招待リンクを送る'),
          h('span', { class: 'muted invite-url-text' }, inviteUrl()))),
      playerList(players, hs.hostName),
      handoffBox(players),
      h('section', { class: 'stack' },
        h('h3', { class: 'sec-title' }, 'お題を選ぶ'),
        h('div', { class: 'tiles' },
          tile('random', 'ランダム', '回答プールからその場で作る', () => choose(poolRef(S.ui.poolN || 6))),
          tile('numbers', '番号で選ぶ', `お題01〜${pad2(D.SETS.length)}`, () => { S.ui.pickNum = !S.ui.pickNum; render(); }),
          tile('custom', '自分で作る', '答えを3〜10個', () => go('host-edit'))),
        picker),
      selBox,
      h('div', { class: 'field' }, h('label', {}, '質問回数の倍率'), mults),
      h('div', { class: 'stack' },
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'start', disabled: !sel || !players.some((p) => p.online) || !!S.handoff, onclick: () => { const r = O.hostStart(S.hs, sel); if (r.ok) { S.pick = null; S.ui = {}; setHs(r.hs); } else toast(r.error); } }, 'ゲーム開始'),
        !players.some((p) => p.online) ? h('p', { class: 'note' }, '質問者が1人以上入ると始められます。') : h('p', { class: 'note' }, '質問者は入った順に1人ずつ質問します。ゲーム中に入った人は、次のお題から参加です。'),
        h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'close-room', onclick: () => confirmBox('部屋を閉じますか？', '参加者との接続が切れます。', '閉じる', () => leaveRoom(true)) }, '部屋を閉じる')));
  }
  function handoffBox(players) {
    const on = players.filter((p) => p.online);
    if (!on.length) return null;
    if (S.handoff) return h('section', { class: 'card invite', role: 'status', 'data-testid': 'handoff-wait' }, h('p', {}, `${S.handoff.name}さんに出題者を交代しています…`));
    return h('details', { class: 'card handoff', 'data-testid': 'handoff' },
      h('summary', {}, '出題者を交代する'),
      h('p', { class: 'note' }, '部屋はそのままで、選んだ人が次の出題者になります。あなたは質問者になります。'),
      h('div', { class: 'row' }, on.map((p) => h('button', { class: 'btn small', type: 'button', 'data-act': 'handoff', 'data-pid': p.pid,
        onclick: () => confirmBox(`${p.name}さんに交代しますか？`, `${p.name}さんが出題者になり、あなたは質問者として残ります。`, '交代する', () => startHandoff(p.pid)) }, `${p.name}さんに任せる`))));
  }
  function planText(n, mult, k, title) {
    const p = O.turnPlan(n, mult, Math.max(1, k));
    return `お題：${title}（答え${n}個 × ${mult.toFixed(1)} = ${p.base}問` + (k ? ` → ${k}人で1人${p.per}回、計${p.total}問）` : '）');
  }
  function confirmBox(title, text, yes, onYes) {
    openModal(title, h('div', { class: 'stack' }, h('p', {}, text), h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', 'data-act': 'confirm-yes', onclick: () => { closeModal(); onYes(); } }, yes),
      h('button', { class: 'btn', type: 'button', 'data-act': 'confirm-no', onclick: closeModal }, 'やめる'))));
  }

  function hostGame(hs) {
    const view = O.publicView(hs);
    const g = hs.game;
    const ended = hs.phase === 'ended';
    const parts = [roomBar(hs.setRef.title), counterBlock(view.n, view.used, view.limit, view.history)];
    if (!ended) parts.push(turnBar(view));
    if (ended) {
      parts.push(resultBlock(view, h('div', { class: 'stack' },
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'next', onclick: () => setHs(O.hostToLobby(S.hs)) }, '次のお題を選ぶ'),
        h('button', { class: 'btn quiet', type: 'button', 'data-act': 'close-room', onclick: () => confirmBox('部屋を閉じますか？', '参加者との接続が切れます。', '閉じる', () => leaveRoom(true)) }, '部屋を閉じる'))));
      parts.push(slotsGrid(view.n, view.slots, view.unrevealed));
      parts.push(historyList(view));
      parts.push(playerList(Object.values(hs.players), hs.hostName));
      return h('main', { class: 'screen host-game ' + view.status, 'data-status': view.status }, parts);
    }
    // 質問待ち
    const qs = h('ul', { class: 'qlist', 'data-testid': 'queue' });
    for (const q of hs.queue) {
      const on = S.pick === q.qid;
      qs.append(h('li', {}, h('div', { class: 'card qcard' + (on ? ' sel' : ''), 'data-qid': q.qid },
        h('button', { class: 'qbody', type: 'button', 'aria-pressed': String(on), 'data-act': 'select-q', onclick: () => { S.pick = on ? null : q.qid; S.ui.confirmIdx = null; render(); } },
          h('span', { class: 'who' }, O.nameOf(view, q.pid)), h('span', { class: 'qt' }, q.text)),
        h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'skip-q', onclick: () => setHs(O.hostSkip(S.hs, q.qid)) }, '見送る'))));
    }
    const picked = activeQ();
    const curName = O.nameOf(view, O.currentPid(hs)) || '？';
    const target = picked ? `${O.nameOf(view, picked.pid)}「${picked.text}」に返す答え` : `${curName}さんの番：口頭の質問に返す答え`;
    // 答えの一覧
    let answers;
    if (!S.ui.revealed) {
      answers = h('button', { class: 'cover', type: 'button', 'data-act': 'panel-reveal', onclick: () => { S.ui.revealed = true; render(); } }, h('span', { class: 'cover-title' }, 'マスター以外は見ないでね'), h('span', { class: 'cover-sub' }, 'タップして答えを表示'));
    } else {
      answers = h('ul', { class: 'ans-list' }, g.answers.map((a, i) => h('li', {}, h('button', { class: 'ans-row' + (g.revealed[i] ? ' done' : ''), type: 'button', 'data-act': 'pick', 'data-idx': i, onclick: () => hostPick(i) },
        h('span', { class: 'ans-text' }, a), g.revealed[i] ? h('span', { class: 'stamp' }, '既出') : null))));
    }
    const ci = S.ui.confirmIdx;
    parts.push(
      h('section', { class: 'stack' }, h('h3', { class: 'sec-title' }, `質問待ち（${hs.queue.length}）`), hs.queue.length ? qs : h('p', { class: 'note' }, '番の人の質問が届くとここに出ます。通話で聞いた質問には、そのまま下の答えを選んで返せます。')),
      h('section', { class: 'stack' },
        h('div', { class: 'row between' }, h('h3', { class: 'sec-title', 'data-testid': 'answer-target' }, target),
          S.ui.revealed ? h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'hide-answers', onclick: () => { S.ui.revealed = false; render(); } }, '答えを隠す') : null),
        answers,
        ci != null ? h('div', { class: 'card askbox', role: 'alert', 'data-testid': 'confirm-end' },
          h('p', {}, h('b', {}, 'この答えでゲームが終わります。'), `「${g.answers[ci]}」を返しますか？`),
          h('div', { class: 'row' },
            h('button', { class: 'btn primary', type: 'button', 'data-act': 'confirm-yes', onclick: () => doHostPick(ci) }, '返す'),
            h('button', { class: 'btn', type: 'button', 'data-act': 'confirm-no', onclick: () => { S.ui.confirmIdx = null; render(); } }, 'やめる'))) : null,
        h('div', { class: 'row' },
          h('button', { class: 'btn', type: 'button', 'data-act': 'undo', disabled: !L.canUndo(g), onclick: () => { setHs(O.hostUndo(S.hs)); toast('直前の1回を取り消しました'); } }, '直前を取り消す'),
          h('button', { class: 'btn small', type: 'button', 'data-act': 'skip-turn', onclick: () => { setHs(O.hostSkipTurn(S.hs)); toast(`${curName}さんの番を飛ばしました`); } }, `${curName}さんの番を飛ばす`)),
        h('div', { class: 'row' },
          h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'give-up', onclick: () => confirmBox('ここで答え合わせしますか？', '残りの答えを全員に公開して、ゲームを終わります（クリアにはなりません）。', '答え合わせする', () => setHs(O.hostGiveUp(S.hs))) }, 'ここで答え合わせ'),
          h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'quit', onclick: () => confirmBox('このゲームをやめますか？', 'お題選びに戻ります。', 'やめる', () => setHs(O.hostToLobby(S.hs))) }, 'ゲームをやめる'))),
      h('p', { class: 'note' }, '質問者の画面（公開情報）'),
      slotsGrid(view.n, view.slots, null),
      historyList(view),
      playerList(Object.values(hs.players), hs.hostName));
    return h('main', { class: 'screen host-game', 'data-status': 'playing' }, parts);
  }
  function hostPick(i) {
    const g = S.hs.game;
    if (L.pickWillEnd(g, i) && S.ui.confirmIdx !== i) { S.ui.confirmIdx = i; render(); return; }
    doHostPick(i);
  }
  // 返す相手の質問：選んでいればそれ、なければ届いている質問（順番制なので最大1つ）
  function activeQ() {
    const q = S.pick ? S.hs.queue.find((x) => x.qid === S.pick) : null;
    return q || S.hs.queue[0] || null;
  }
  function doHostPick(i) {
    const aq = activeQ();
    const next = O.hostAnswer(S.hs, i, aq ? aq.qid : null);
    S.ui.confirmIdx = null;
    S.pick = null;
    setHs(next, { reveal: true });
  }

  /* ----- 自作お題（1行に1つ） ----- */
  function screenHostEdit() {
    let saved = {};
    try { saved = JSON.parse(ls.get(CUSTOM_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    const titleIn = h('input', { id: 'ce-title', class: 'ed-in', type: 'text', value: saved.title || '', placeholder: '例：うちのサークル編' });
    const ta = h('textarea', { id: 'ce-answers', rows: 8, placeholder: '1行に1つずつ書きます（3〜10個）\n例：\nゴリラ\n寝坊したから\n「ちょっと待って」' }, (saved.answers || []).join('\n'));
    const msg = h('div', { class: 'ed-err', role: 'alert', 'data-testid': 'ce-msg' });
    const use = () => {
      const answers = ta.value.split('\n').map((s) => s.trim()).filter(Boolean);
      const v = L.validateSet(titleIn.value, answers);
      if (!v.ok) {
        const lines = [];
        if (v.titleError) lines.push('タイトル：' + v.titleError);
        if (v.countError) lines.push(v.countError);
        v.items.forEach((m, i) => { if (m) lines.push(`${i + 1}行目「${L.cpCut(answers[i], 12)}」：${m}`); });
        msg.replaceChildren(...lines.map((t) => h('div', {}, t)));
        return;
      }
      const title = titleIn.value.trim() || '自作のお題';
      ls.set(CUSTOM_KEY, JSON.stringify({ title: titleIn.value.trim(), answers }));
      S.screen = 'host'; S.ui = { setRef: { id: null, title, answers }, peek: true };
      render();
    };
    return h('main', { class: 'screen' },
      h('div', { class: 'head' }, h('button', { class: 'btn small', type: 'button', 'data-act': 'back', onclick: () => go('host') }, '← もどる'), h('h2', {}, '自分で作る')),
      h('p', { class: 'note' }, '名詞・理由・セリフ・行動など、種類を混ぜると盛り上がります。タイトルは質問者にも見えるので、答えが分かる名前は避けましょう。'),
      h('div', { class: 'field' }, h('label', { for: 'ce-title' }, 'タイトル（任意・30文字まで）'), titleIn),
      h('div', { class: 'field' }, h('label', { for: 'ce-answers' }, `答え（1行に1つ・${C.SET_MIN}〜${C.SET_MAX}個・各${C.ANSWER_MAX}文字まで）`), ta),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', type: 'button', 'data-act': 'pool-add', onclick: () => {
          const cur = ta.value.split('\n').map((s) => s.trim()).filter(Boolean);
          if (cur.length >= C.SET_MAX) { msg.replaceChildren(h('div', {}, `答えは${C.SET_MAX}個までです`)); return; }
          const pick = P.POOL.filter((p) => !cur.includes(p.t) && !cur.some((c) => P.tooSimilar(c, p.t)));
          if (!pick.length) return;
          cur.push(pick[Math.floor(rand() * pick.length)].t);
          ta.value = cur.join('\n');
          msg.replaceChildren();
        } }, 'プールから1つ足す'),
        h('span', { class: 'muted' }, '思いつかないときは、回答プールから足せます')),
      msg,
      h('button', { class: 'btn primary', type: 'button', 'data-act': 'use-custom', onclick: use }, 'このお題を使う'));
  }

  /* ================= 質問者 ================= */
  function startPlayer(code, opts) {
    S.role = 'player'; S.code = code; S.view = null; S.conn = 'searching'; S.hostPeer = null; S.slow = false; S.errMsg = '';
    S.pendingHost = (opts && opts.pendingHost) || null; S.handoff = null; S.hs = null;
    if (location.hash !== '#' + code) history.replaceState(null, '', location.pathname + location.search + '#' + code);
    connect(code, {
      onPeerJoin(peer) { S.net.send('hello', { pid: me.pid, name: me.name }, peer); },
      onPeerLeave(peer) {
        if (peer === S.hostPeer) { S.hostPeer = null; S.conn = 'lost'; refreshPlayer(); }
      },
      onMessage(type, d, peer) {
        if (type === 'state') {
          if (!d || d.code !== S.code) return;
          const takeover = !!(S.pendingHost && d.hostPid === S.pendingHost); // 交代した新しい出題者
          if (S.hostPeer && S.hostPeer !== peer && S.conn === 'ok' && !takeover) return; // 出題者は1人
          const prev = S.view;
          // 新しくつながった出題者（再読み込み・交代）からは、番号に関係なく最新として受け取る
          const base = peer === S.hostPeer ? prev : null;
          const next = O.acceptView(base, d);
          if (!next || next === base) return;
          S.hostPeer = peer; S.conn = 'ok'; S.slow = false;
          S.view = next;
          if (takeover) { S.pendingHost = null; if (prev) toast(`出題者が${next.hostName}さんに交代しました`); }
          const reveal = prev && O.isNewReveal(prev, next) && next.phase !== 'lobby';
          if (prev && prev.round !== next.round) S.errMsg = '';
          refreshPlayer();
          if (reveal) showReveal(next, next.lastReveal);
          if (!next.players.some((p) => p.pid === me.pid)) S.net.send('hello', { pid: me.pid, name: me.name }, peer);
        } else if (type === 'handoff' && peer === S.hostPeer && d && O.isId(d.to)) {
          if (d.to === me.pid) {
            const hs = O.acceptHandoff(d.state, me.pid);
            if (!hs) return;
            S.net.send('handoff-ok', {}, peer);
            setTimeout(() => { startHost(hs); toast('あなたが出題者になりました'); }, 200);
          } else {
            S.pendingHost = d.to;
          }
        } else if (type === 'err' && peer === S.hostPeer && d && typeof d.msg === 'string') {
          S.errMsg = L.cpCut(d.msg, 60); refreshPlayer();
        }
      }
    });
    clearTimeout(S.searchTimer);
    S.searchTimer = setTimeout(() => { if (S.conn === 'searching') { S.slow = true; refreshPlayer(); } }, 15000);
    go('player');
  }
  function refreshPlayer() { if (S.screen === 'player') render(); }

  function screenPlayer() {
    const v = S.view;
    if (!v) {
      return h('main', { class: 'screen' },
        roomBar(null),
        h('section', { class: 'card searching', role: 'status' },
          h('div', { class: 'spinner', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
          h('p', {}, `部屋 ${S.code} の出題者を探しています…`),
          S.slow ? h('p', { class: 'note', 'data-testid': 'slow-hint' }, '見つかりません。コードが合っているか、出題者が部屋を開いたままか確認してください。つながらないときは、Wi-Fiとモバイル回線を切り替えてみてください。') : null),
        h('button', { class: 'btn', type: 'button', 'data-act': 'leave', onclick: () => leaveRoom(false) }, 'やめる'));
    }
    if (v.phase === 'lobby') {
      return h('main', { class: 'screen' },
        roomBar(null),
        S.conn === 'lost' ? lostBanner() : null,
        h('section', { class: 'card searching', role: 'status' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('p', { 'data-testid': 'lobby-wait' }, `${v.hostName || '出題者'}さんがお題を選んでいます…`)),
        playerList(v.players, v.hostName),
        h('div', { class: 'row' },
          h('button', { class: 'btn small', type: 'button', 'data-act': 'howto', onclick: openHowTo }, '遊び方'),
          h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'leave', onclick: () => confirmBox('部屋から出ますか？', 'あとで同じコードで戻れます。', '出る', () => leaveRoom(false)) }, '部屋を出る')));
    }
    return buildPlayerShell();
  }
  const lostBanner = () => h('div', { class: 'err', role: 'alert', 'data-testid': 'lost' }, h('span', { class: 'err-text' }, S.pendingHost ? '出題者を交代しています。少し待つと、新しい出題者につながります。' : '出題者との接続が切れました。出題者がページを開き直すと、自動でつながります。'));

  // 入力中のキーボードを閉じないよう、ゲーム中は枠だけ作って中身を塗り替える
  function buildPlayerShell() {
    const ui = { round: S.view.round, root: h('main', { class: 'screen play solo player' }), top: h('div', { class: 'solo-top' }), log: h('div', { class: 'log', 'aria-live': 'polite', 'data-testid': 'log' }), bar: h('div', { class: 'solo-bar' }) };
    ui.input = h('input', { id: 'q-input', type: 'text', maxlength: C.QUESTION_MAX, autocomplete: 'off', enterkeyhint: 'send', placeholder: '出題者に質問する', 'aria-label': '質問（80文字まで）', oninput: () => { ui.count.textContent = `${L.cpLen(ui.input.value)}/${C.QUESTION_MAX}`; } });
    ui.send = h('button', { class: 'btn primary', type: 'submit', 'data-act': 'send' }, '送信');
    ui.form = h('form', { class: 'ask', onsubmit: (e) => { e.preventDefault(); playerSend(); } }, ui.input, ui.send);
    ui.count = h('span', { class: 'cnt' }, `0/${C.QUESTION_MAX}`);
    ui.wait = h('div', { class: 'err waitbox', 'data-testid': 'my-pending', hidden: true });
    ui.err = h('div', { class: 'err', role: 'alert', 'data-testid': 'player-error', hidden: true });
    ui.turnNote = h('span', { class: 'note turn-note', 'data-testid': 'turn-note' });
    ui.meta = h('div', { class: 'askmeta' }, ui.turnNote, ui.count);
    ui.bar.append(ui.err, ui.wait, ui.form, ui.meta);
    ui.root.append(ui.top, ui.log, ui.bar);
    S.shell = ui;
    paintPlayer();
    return ui.root;
  }
  function paintPlayer() {
    const v = S.view, ui = S.shell;
    const ended = v.phase === 'ended';
    ui.root.classList.toggle('won', v.status === 'won');
    ui.root.classList.toggle('lost', v.status === 'lost');
    ui.root.setAttribute('data-status', ended ? v.status : 'playing');
    ui.top.replaceChildren(...[
      roomBar(v.title),
      S.conn === 'lost' ? lostBanner() : null,
      counterBlock(v.n, v.used, v.limit, v.history),
      turnBar(v),
      slotsGrid(v.n, v.slots, ended && v.status === 'lost' ? v.unrevealed : null)].filter(Boolean));
    ui.log.replaceChildren();
    if (!v.history.length) ui.log.append(h('p', { class: 'note' }, 'なんでも質問してみましょう。「好きな食べ物は？」「なぜ遅刻したの？」… 質問の形で、返ってくる答えも変わります。'));
    for (const e of v.history) {
      const mine = e.by === me.pid;
      ui.log.append(h('div', { class: 'msg q' + (mine ? '' : ' other'), 'data-role': 'q' }, e.by ? h('span', { class: 'who' }, (O.nameOf(v, e.by) || '？') + (mine ? '（あなた）' : '')) : null, e.q || '（口頭の質問）'));
      ui.log.append(h('div', { class: 'msg a', 'data-role': 'a' }, h('div', { class: 'meta' }, h('span', { class: 'qn' }, 'Q' + e.n), e.isNew ? null : h('span', { class: 'stamp' }, '既出')), h('div', { class: 'ans' }, e.text)));
    }
    const others = v.queue.filter((q) => q.pid !== me.pid);
    if (!ended && others.length) ui.log.append(h('div', { class: 'pending-others note' }, `${others.map((q) => `${O.nameOf(v, q.pid)}「${q.text}」`).join('、')}　…マスターが考え中`));
    if (ended) ui.log.append(resultBlock(v, h('p', { class: 'note' }, `${v.hostName || '出題者'}さんが次のお題を選ぶのを待っています。`)));
    ui.log.append(h('div', { class: 'row' }, h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'leave', onclick: () => confirmBox('部屋から出ますか？', 'あとで同じコードで戻れます。', '出る', () => leaveRoom(false)) }, '部屋を出る')));
    ui.log.scrollTop = ui.log.scrollHeight;
    const mineQ = v.queue.find((q) => q.pid === me.pid);
    ui.form.hidden = ended; ui.meta.hidden = ended;
    const t = v.turn;
    const inGame = !!(t && t.order.includes(me.pid));
    const myTurn = !!(t && t.cur === me.pid);
    const left = inGame ? t.per - (t.used[me.pid] || 0) : 0;
    ui.turnNote.textContent = !inGame ? '観戦中です。次のお題から参加できます。'
      : myTurn ? `あなたの番です！（あと${left}回）`
      : `いまは${O.nameOf(v, t.cur) || '？'}さんの番（あなたはあと${left}回）`;
    ui.root.classList.toggle('my-turn', myTurn && !ended);
    ui.input.placeholder = myTurn ? '出題者に質問する' : (inGame ? '自分の番を待っています' : '観戦中');
    const blocked = !!mineQ || S.conn !== 'ok' || !myTurn;
    ui.input.disabled = blocked; ui.send.disabled = blocked;
    if (mineQ && !ended) {
      ui.wait.hidden = false;
      ui.wait.replaceChildren(h('span', { class: 'err-text' }, `返事を待っています：「${mineQ.text}」`),
        h('button', { class: 'btn small', type: 'button', 'data-act': 'withdraw', onclick: () => S.net.send('withdraw', { qid: mineQ.qid }, S.hostPeer) }, '取り消す'));
    } else { ui.wait.hidden = true; ui.wait.replaceChildren(); }
    ui.err.hidden = !S.errMsg; ui.err.textContent = S.errMsg;
  }
  function playerSend() {
    const ui = S.shell;
    if (!S.hostPeer || S.conn !== 'ok') return;
    const q = L.cpCut(L.sanitizeQuestion(ui.input.value), C.QUESTION_MAX);
    if (!q) { S.errMsg = '質問を入力してください'; paintPlayer(); return; }
    S.errMsg = '';
    S.net.send('ask', { text: q }, S.hostPeer);
    ui.input.value = '';
    ui.count.textContent = `0/${C.QUESTION_MAX}`;
    paintPlayer();
  }

  /* ================= 通信の開始 ================= */
  function connect(code, handlers) {
    if (S.net) S.net.leave();
    try {
      S.net = N.createNet(Object.assign({ code, kind: NET_KIND, onError: (m) => toast(m) }, handlers));
    } catch (e) {
      S.net = null;
      toast(e.message || '通信を始められませんでした');
    }
  }

  const SCREENS = { home: screenHome, host: screenHost, 'host-edit': screenHostEdit, player: screenPlayer };
  window.addEventListener('hashchange', () => { if (S.screen === 'home') render(); });
  window.__zo = { S, me };
  render();
})();
