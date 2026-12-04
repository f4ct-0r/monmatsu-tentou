/* 問末転倒 — app.js（画面と操作）。ロジックは logic.js、保存は storage.js、お題は sets.js。 */
(function () {
  'use strict';
  const L = window.ZL, D = window.ZD, ZS = window.ZS, C = L.CONFIG;
  const $app = document.getElementById('app');
  const $layer = document.getElementById('layer');
  const NO_SOLO = !!window.ZURE_NO_SOLO; // Web公開版（GitHub Pages）はひとり用なし
  const ONLINE_URL = window.ZURE_ONLINE_URL || 'https://f4ct-0r.github.io/monmatsu-tentou/'; // オンライン版

  /* ================= 小さな道具 ================= */
  function h(tag, props) {
    const el = document.createElement(tag);
    if (props) {
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'vars') { for (const n of Object.keys(v)) el.style.setProperty(n, v[n]); }
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (let i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach((k) => append(el, k)); return; }
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const pad2 = (n) => String(n).padStart(2, '0');
  const lenClass = (t) => { const n = L.cpLen(t); return n <= 6 ? 't1' : n <= 12 ? 't2' : n <= 20 ? 't3' : 't4'; };
  function genId() {
    const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    try { const b = new Uint8Array(10); crypto.getRandomValues(b); for (const x of b) s += a[x % 36]; } catch (e) { for (let i = 0; i < 10; i++) s += a[Math.floor(Math.random() * 36)]; }
    return 'm_' + s;
  }
  const mySetTitle = (s) => (s.title && s.title.trim()) || '無題のお題';
  function titleOfId(id) {
    const b = D.getSet(id);
    if (b) return b.title;
    const m = S.data.mySets[id];
    return m && !L.isTomb(m) ? mySetTitle(m) : null;
  }

  /* ================= 状態 ================= */
  const S = {
    screen: 'title',
    data: L.emptyData(),
    store: null,
    sample: undefined,     // undefined=確認中 / null=使えない / function=使える
    downloads: undefined,
    soloBlock: null,       // 実行中に「このビューでは使えない」と分かったとき {code,message}
    party: null, solo: null, editor: null, soloUI: null,
    ui: {}, modal: null
  };
  const SOFT = new Set(['title', 'party-menu', 'party-numbers', 'party-my', 'solo-menu', 'solo-numbers']);

  function commit(mutate) {
    S.data = S.store.commit((d) => { const n = clone(d); mutate(n); return n; });
    return S.data;
  }
  function replaceData(next) { S.data = S.store.commit(() => next); return S.data; }
  const recOf = (mode, id) => (id && S.data.recs[mode][id]) || null;

  /* ================= 画面遷移・レイヤー ================= */
  let panelEl = null, overlayEl = null, overlayTimer = null, toastTimer = null;

  function closeLayers() {
    if (panelEl) { panelEl.remove(); panelEl = null; }
    if (overlayEl) { overlayEl.remove(); overlayEl = null; }
    clearTimeout(overlayTimer); overlayTimer = null;
    if (S.modal) { S.modal.remove(); S.modal = null; }
    const t = $layer.querySelector('.toast'); if (t) t.remove();
  }
  function go(screen) {
    closeLayers();
    if (screen !== 'solo-play') S.soloUI = null;
    S.screen = screen;
    S.ui = {};
    render();
    window.scrollTo(0, 0);
  }
  function render() {
    if (S.screen === 'solo-play' && S.soloUI && S.soloUI.root.isConnected) { paintSolo(); return; }
    const node = SCREENS[S.screen]();
    $app.replaceChildren(node);
  }
  function toast(msg) {
    clearTimeout(toastTimer);
    let t = $layer.querySelector('.toast');
    if (!t) { t = h('div', { class: 'toast', role: 'status' }); $layer.append(t); }
    t.textContent = msg;
    toastTimer = setTimeout(() => t.remove(), 2400);
  }

  /* ================= 部品 ================= */
  const STATUS_TEXT = { cloud: 'クラウドに保存中', local: 'この端末のみに保存中', failed: '保存に失敗', checking: '保存先を確認中…' };
  function statusChip() {
    const st = S.store ? S.store.getStatus() : { kind: 'checking', detail: '' };
    return h('div', { class: 'chip st-' + st.kind, role: 'status', 'data-status': st.kind },
      h('span', { class: 'dot' }),
      h('span', { class: 'chip-text' }, STATUS_TEXT[st.kind]),
      st.detail ? h('span', { class: 'chip-detail' }, st.detail) : null,
      st.kind === 'failed' && S.store && S.store._debug().mode === 'cloud'
        ? h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'retry-save', onclick: () => S.store.retryNow() }, '再試行') : null);
  }
  function updateStatusChips() { document.querySelectorAll('.chip').forEach((el) => el.replaceWith(statusChip())); }

  const backBtn = (to, label) => h('button', { class: 'btn small', type: 'button', 'data-act': 'back', 'aria-label': label || 'もどる', onclick: () => go(to) }, '← もどる');
  function pageHead(title, backTo) { return h('div', { class: 'head' }, backBtn(backTo), h('h2', {}, title)); }
  function clearMark(on) { return h('span', { class: 'clearmark ' + (on ? 'on' : 'off'), 'aria-label': on ? 'クリア済み' : '未クリア' }, on ? '✓' : ''); }

  function openModal(title, body, opts) {
    if (S.modal) S.modal.remove();
    const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: (e) => { if (e.target === m) closeModal(); } },
      h('div', { class: 'modal-card card' },
        h('div', { class: 'modal-head' }, h('h2', {}, title), h('button', { class: 'btn small', type: 'button', 'data-act': 'close-modal', onclick: closeModal }, '閉じる')),
        body));
    $layer.append(m);
    S.modal = m;
    const first = m.querySelector('[data-autofocus]') || m.querySelector('button');
    if (first && !(opts && opts.noFocus)) first.focus();
    return m;
  }
  function closeModal() { if (S.modal) { S.modal.remove(); S.modal = null; } }

  function slotsGrid(g, o) {
    o = o || {};
    const order = L.revealOrder(g);
    const unrev = o.showUnrev ? L.unrevealedIdx(g) : [];
    const wrap = h('div', { class: 'slots', 'data-testid': 'slots' });
    for (let i = 0; i < g.answers.length; i++) {
      if (i < order.length) {
        const text = g.answers[order[i]];
        const cls = ['slot', 'filled', lenClass(text)];
        if (o.lr && o.lr.isNew && o.lr.slot === i) cls.push('flip');
        if (o.lr && !o.lr.isNew && o.lr.idx === order[i]) cls.push('again');
        wrap.append(h('div', { class: cls.join(' '), 'data-state': 'filled' }, h('span', { class: 'no' }, String(i + 1)), h('span', { class: 'txt' }, text)));
      } else if (i - order.length < unrev.length) {
        const k = i - order.length;
        const text = g.answers[unrev[k]];
        wrap.append(h('div', { class: 'slot unrev ' + lenClass(text), 'data-state': 'unrevealed', vars: { '--i': k } }, h('span', { class: 'no' }, String(i + 1)), h('span', { class: 'tagline' }, '未出'), h('span', { class: 'txt' }, text)));
      } else {
        wrap.append(h('div', { class: 'slot empty', 'data-state': 'empty' }, h('span', { class: 'no' }, String(i + 1)), h('span', { class: 'qm', 'aria-label': '未出の答え' }, '？')));
      }
    }
    return wrap;
  }
  function counterBlock(g) {
    const pips = h('div', { class: 'pips', 'aria-hidden': 'true' });
    for (let i = 0; i < g.limit; i++) {
      const e = g.history[i];
      pips.append(h('span', { class: 'pip' + (e ? (e.isNew ? ' hit' : ' dup') : '') }));
    }
    return h('section', { class: 'counter' },
      h('div', { class: 'remain' }, h('span', { class: 'lab' }, 'のこり'), h('span', { class: 'n', 'data-testid': 'remaining' }, String(L.remaining(g))), h('span', { class: 'unit' }, '問')),
      h('div', { class: 'found', 'data-testid': 'found' }, `${g.answers.length}個中 ${L.revealedCount(g)}個 出た`),
      pips);
  }
  function partyHistory(g) {
    const ul = h('ul', { 'data-testid': 'history' });
    for (let i = g.history.length - 1; i >= 0; i--) {
      const e = g.history[i];
      ul.append(h('li', { 'data-n': e.n }, h('span', { class: 'qn' }, 'Q' + e.n), h('span', { class: 'arrow' }, '→'), h('span', { class: 'at' }, '「' + g.answers[e.idx] + '」'), e.isNew ? null : h('span', { class: 'stamp' }, '既出')));
    }
    return h('section', { class: 'hist' }, h('h3', {}, '履歴'), g.history.length ? ul : h('p', { class: 'note' }, 'まだ質問していません。口頭で質問してみましょう。'));
  }

  /* ================= タイトル ================= */
  function modeCard(act, name, desc, disabled) {
    return h('button', { class: 'card mode', type: 'button', 'data-act': act, disabled: disabled, onclick: () => go(act === 'party' ? 'party-menu' : 'solo-menu') },
      h('span', { class: 'name' }, name), h('span', { class: 'desc' }, desc));
  }
  function soloNote() {
    if (S.soloBlock) return S.soloBlock.message;
    if (S.sample === null) return 'ひとり用はClaudeの利用が許可されている環境でのみ遊べます';
    if (S.sample === undefined) return 'Claudeの利用を確認中…';
    return '';
  }
  function recRow(id, rec) {
    const title = titleOfId(id);
    if (!title || !rec || !rec.plays) return null;
    const cleared = rec.clears > 0;
    return h('li', { class: 'rec', 'data-set': id },
      clearMark(cleared), h('span', { class: 'rec-title' }, title),
      h('span', { class: 'rec-meta' }, cleared ? `最少${rec.bestUsed}問 ・ クリア${rec.clears}回 / ${rec.plays}回` : `未クリア ・ ${rec.plays}回`));
  }
  function recordsSection() {
    const ids = D.BUILTIN_IDS.concat(L.liveSets(S.data).map((s) => s.id).sort());
    const groups = [['party', 'パーティ用'], ['solo', 'ひとり用']].filter(([m]) => !(NO_SOLO && m === 'solo')).map(([mode, label]) => {
      const rows = ids.map((id) => recRow(id, S.data.recs[mode][id])).filter(Boolean);
      return h('div', { class: 'rec-group', 'data-mode': mode }, h('h3', {}, label), rows.length ? h('ul', {}, rows) : h('p', { class: 'note' }, 'まだ記録はありません。'));
    });
    return h('section', { class: 'records' }, h('h2', {}, 'きろく'), groups);
  }
  function screenTitle() {
    const disabled = S.sample === null || S.sample === undefined || !!S.soloBlock;
    const note = soloNote();
    return h('main', { class: 'screen title' },
      h('header', { class: 'hero' },
        h('h1', { class: 'logo', 'aria-label': '問末転倒' }, h('span', { class: 'q', 'aria-hidden': 'true' }, '問'), h('span', { class: 'r', 'aria-hidden': 'true' }, '末転倒')),
        h('p', { class: 'romaji', 'aria-hidden': 'true' }, 'MONMATSU TENTOU'),
        h('p', { class: 'tag' }, '答えは、先に決まっている。その答えに質問のほうを寄せて、全部引き出そう。マスターは必ずどれかを返します。')),
      h('section', { class: 'modes' },
        modeCard('party', 'パーティ用', '1台をみんなで囲んで遊ぶ。マスターは人間。AIは使いません。', false),
        NO_SOLO ? null : modeCard('solo', 'ひとり用', 'AIがマスター。自由に質問して、答えを引き出す。', disabled)),
      note && !NO_SOLO ? h('p', { class: 'note mode-note', 'data-testid': 'solo-note', role: 'status' }, note) : null,
      h('div', { class: 'row' },
        h('button', { class: 'btn small', type: 'button', 'data-act': 'howto', onclick: openHowTo }, '遊び方'),
        h('button', { class: 'btn small', type: 'button', 'data-act': 'data', onclick: () => openDataDialog('all') }, 'データの書き出し・読み込み')),
      h('a', { class: 'card online-link', href: ONLINE_URL, target: NO_SOLO ? null : '_blank', rel: 'noopener', 'data-act': 'online' },
        h('span', { class: 'name' }, '友達とオンラインで遊ぶ →'), h('span', { class: 'desc' }, 'それぞれのスマホで、部屋を作って招待。アカウント不要。')),
      recordsSection(),
      h('footer', { class: 'foot' }, statusChip()));
  }
  function openHowTo() {
    const li = (n, t) => h('li', {}, h('b', {}, n), h('span', {}, t));
    openModal('遊び方', h('div', { class: 'stack' },
      h('ol', { class: 'howto' },
        li('1', 'みんなで質問する。マスターは、決めてある答えの中から「いちばん近いもの」を1つ返します。'),
        li('2', 'ぴったりの答えがなくても、必ずどれかを返します。そのずれを笑いましょう。'),
        li('3', '同じ答えが何度出てもOK（既出と表示）。ただし毎回、質問を1つ使います。'),
        li('4', '質問の回数内に、答えを全部出させたらクリア。足りなければ答え合わせです。')),
      h('p', { class: 'note' }, 'パーティ用：質問は口頭で。マスターは公開画面の右下のボタンを約1秒長押しして、答えを選びます。'),
      NO_SOLO ? null : h('p', { class: 'note' }, 'ひとり用：質問を文字で入力すると、AIのマスターが答えます。影のずれが小さいほど、ぴったりに近い答えです。')));
  }

  /* ================= パーティ用：お題を選ぶ ================= */
  function screenPartyMenu() {
    const mine = L.liveSets(S.data).length;
    const tile = (act, name, desc, fn) => h('button', { class: 'card tile', type: 'button', 'data-act': act, onclick: fn }, h('span', { class: 'name' }, name), h('span', { class: 'desc' }, desc));
    return h('main', { class: 'screen' },
      pageHead('パーティ用', 'title'),
      h('p', { class: 'note' }, 'お題を選んだら、マスターが答えを確認してからゲームを始めます。質問は口頭で行い、アプリは質問の中身を知りません。'),
      h('div', { class: 'tiles' },
        tile('random', 'ランダム', 'お題をおまかせで選ぶ', () => startPartyConfirm(refOfBuiltin(L.chooseRandom(D.BUILTIN_IDS, Math.random)), 'random')),
        tile('numbers', '番号で選ぶ', `お題01〜${pad2(D.SETS.length)}から選ぶ`, () => go('party-numbers')),
        tile('my', 'マイセット', mine ? `自作のお題（${mine}個）` : '自作のお題を使う', () => go('party-my')),
        tile('create', '新しく作る', '答えを3〜10個決める', () => openEditor(null))),
      h('footer', { class: 'foot' }, statusChip()));
  }
  function refOfBuiltin(id) { const s = D.getSet(id); return { id: s.id, title: s.title, answers: D.answerTexts(s), kind: 'builtin' }; }
  function numberGrid(mode, onPick) {
    const grid = h('div', { class: 'numgrid' });
    for (const s of D.SETS) {
      const r = recOf(mode, s.id);
      grid.append(h('button', { class: 'card num', type: 'button', 'data-set': s.id, 'aria-label': `${s.title}${r && r.clears ? '（クリア済み）' : ''}`, onclick: () => onPick(s.id) },
        pad2(s.n), r && r.clears ? h('span', { class: 'mk clearmark on' }, '✓') : (r && r.plays ? h('span', { class: 'mk clearmark off' }) : null)));
    }
    return grid;
  }
  const numberLegend = () => h('p', { class: 'legend' }, h('span', { class: 'clearmark on' }, '✓'), 'クリア済み', h('span', { class: 'clearmark off' }), '遊んだけど未クリア');
  function screenPartyNumbers() {
    return h('main', { class: 'screen' }, pageHead('番号で選ぶ', 'party-menu'), numberLegend(),
      numberGrid('party', (id) => startPartyConfirm(refOfBuiltin(id), 'numbers')),
      h('footer', { class: 'foot' }, statusChip()));
  }
  function screenPartyMy() {
    const sets = L.liveSets(S.data).sort((a, b) => b.updatedAt - a.updatedAt);
    const list = h('ul', { class: 'mysets' });
    for (const s of sets) {
      const confirming = S.ui.confirmDel === s.id;
      const r = recOf('party', s.id);
      list.append(h('li', { class: 'card myset', 'data-set': s.id },
        h('div', { class: 'my-title' }, mySetTitle(s)),
        h('div', { class: 'muted' }, `答え${s.answers.length}個 ・ 質問${L.calcLimit(s.answers.length, S.data.settings.mult)}回` + (r && r.clears ? ` ・ クリア${r.clears}回` : '')),
        confirming
          ? h('div', { class: 'row' }, h('span', { class: 'note' }, 'このお題を削除しますか？'),
            h('button', { class: 'btn small primary', type: 'button', 'data-act': 'del-yes', onclick: () => deleteMySet(s.id) }, '削除する'),
            h('button', { class: 'btn small', type: 'button', 'data-act': 'del-no', onclick: () => { S.ui.confirmDel = null; render(); } }, 'やめる'))
          : h('div', { class: 'row' },
            h('button', { class: 'btn small primary', type: 'button', 'data-act': 'play-my', onclick: () => startPartyConfirm({ id: s.id, title: mySetTitle(s), answers: s.answers.slice(), kind: 'mine' }, 'my') }, '遊ぶ'),
            h('button', { class: 'btn small', type: 'button', 'data-act': 'edit-my', onclick: () => openEditor(s.id) }, '編集'),
            h('button', { class: 'btn small', type: 'button', 'data-act': 'del-my', onclick: () => { S.ui.confirmDel = s.id; render(); } }, '削除'))));
    }
    return h('main', { class: 'screen' }, pageHead('マイセット', 'party-menu'),
      sets.length ? list : h('p', { class: 'note' }, 'まだマイセットはありません。「新しく作る」で、自分たちだけのお題を作れます。'),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'create', onclick: () => openEditor(null) }, '新しく作る'),
        h('button', { class: 'btn small', type: 'button', 'data-act': 'sets-io', onclick: () => openDataDialog('sets') }, 'マイセットの書き出し・読み込み')),
      h('footer', { class: 'foot' }, statusChip()));
  }
  function deleteMySet(id) {
    const now = Date.now();
    commit((d) => { d.mySets[id] = { id, deletedAt: now, updatedAt: now, version: 1 }; }); // 墓石を残して復活を防ぐ
    S.ui.confirmDel = null;
    render();
    toast('削除しました');
  }

  /* ================= 自作お題エディタ ================= */
  function openEditor(id) {
    const s = id ? S.data.mySets[id] : null;
    S.editor = id && s && !L.isTomb(s)
      ? { id, title: s.title || '', answers: s.answers.slice(), attempted: false }
      : { id: null, title: '', answers: ['', '', '', '', '', ''], attempted: false };
    go('editor');
  }
  function screenEditor() {
    const e = S.editor;
    const titleIn = h('input', { id: 'ed-title', class: 'ed-in', type: 'text', value: e.title, autocomplete: 'off', placeholder: '例：うちの家族編', 'aria-describedby': 'ed-title-err',
      oninput: (ev) => { e.title = ev.target.value; refreshErrors(); } });
    const titleErr = h('span', { id: 'ed-title-err', class: 'ed-err', role: 'alert' });
    const rows = h('div', { class: 'ed-rows' });
    const countErr = h('p', { class: 'ed-err', role: 'alert', 'data-testid': 'count-err' });
    const addBtn = h('button', { class: 'btn small', type: 'button', 'data-act': 'add-row', onclick: () => { if (e.answers.length < C.SET_MAX) { e.answers.push(''); buildRows(); const ins = rows.querySelectorAll('input'); ins[ins.length - 1].focus(); } } }, '＋ 答えを追加');
    const msg = h('p', { class: 'msg-line bad', role: 'alert', 'data-testid': 'ed-msg' });

    function buildRows() {
      rows.replaceChildren();
      e.answers.forEach((val, i) => {
        const inp = h('input', { id: 'ed-a' + i, class: 'ed-in', type: 'text', value: val, autocomplete: 'off', 'aria-label': `答え${i + 1}`, 'data-idx': i,
          oninput: (ev) => { e.answers[i] = ev.target.value; refreshErrors(); } });
        const del = h('button', { class: 'btn small', type: 'button', 'aria-label': `答え${i + 1}を削除`, 'data-act': 'del-row', disabled: e.answers.length <= C.SET_MIN,
          onclick: () => { if (e.answers.length > C.SET_MIN) { e.answers.splice(i, 1); buildRows(); } } }, '×');
        rows.append(h('div', { class: 'ed-row', 'data-row': i }, h('span', { class: 'idx' }, String(i + 1)), inp, del,
          h('span', { class: 'sub' }, h('span', { class: 'ed-err' }), h('span', { class: 'cnt' }))));
      });
      refreshErrors();
    }
    function refreshErrors() {
      const v = L.validateSet(e.title, e.answers);
      titleErr.textContent = v.titleError || '';
      countErr.textContent = v.countError || '';
      addBtn.disabled = e.answers.length >= C.SET_MAX;
      rows.querySelectorAll('.ed-row').forEach((row, i) => {
        let m = v.items[i];
        if (m === '空欄です' && !e.attempted) m = null; // 空欄は、保存を押すまで責めない
        row.classList.toggle('bad', !!m);
        row.querySelector('.ed-err').textContent = m || '';
        const n = L.cpLen(e.answers[i].trim());
        const cnt = row.querySelector('.cnt');
        cnt.textContent = `${n}/${C.ANSWER_MAX}`;
        cnt.classList.toggle('over', n > C.ANSWER_MAX);
      });
      return v;
    }
    function validateOrShow() {
      e.attempted = true;
      const v = refreshErrors();
      if (v.ok) { msg.textContent = ''; return true; }
      msg.textContent = '入力を見直してください。';
      const bad = rows.querySelector('.ed-row.bad input');
      if (bad) bad.focus(); else if (v.titleError) titleIn.focus();
      return false;
    }
    const cleaned = () => ({ title: e.title.trim(), answers: e.answers.map((a) => a.trim()) });
    function save(thenPlay) {
      if (!validateOrShow()) return;
      const { title, answers } = cleaned();
      const now = Date.now();
      const existing = e.id ? S.data.mySets[e.id] : null;
      if (!existing && L.liveSets(S.data).length >= C.MY_SET_LIMIT) { msg.textContent = `マイセットは最大${C.MY_SET_LIMIT}個までです。いらないセットを削除してください。`; return; }
      const id = e.id || genId();
      commit((d) => { d.mySets[id] = { id, title, answers, createdAt: existing && existing.createdAt ? existing.createdAt : now, updatedAt: now, version: 1 }; });
      e.id = id;
      if (thenPlay) startPartyConfirm({ id, title: mySetTitle({ title }), answers: answers.slice(), kind: 'mine' }, 'my');
      else { go('party-my'); toast('保存しました'); }
    }
    function playOnce() {
      if (!validateOrShow()) return;
      const { title, answers } = cleaned();
      startPartyConfirm({ id: null, title: mySetTitle({ title }), answers, kind: 'temp' }, 'temp');
    }
    buildRows();
    return h('main', { class: 'screen' },
      pageHead(e.id ? 'お題を編集' : '新しいお題', 'party-menu'),
      h('p', { class: 'note' }, '答えは名詞だけでなく、理由・セリフ・大喜利・行動など、種類を混ぜると盛り上がります。タイトルは公開画面にも出るので、答えが分かる名前は避けましょう。'),
      h('div', { class: 'field' }, h('label', { for: 'ed-title' }, 'タイトル（任意・30文字まで）'), titleIn, titleErr),
      h('div', { class: 'field' }, h('label', {}, `答え（${C.SET_MIN}〜${C.SET_MAX}個・各${C.ANSWER_MAX}文字まで）`), rows, countErr, h('div', { class: 'row' }, addBtn)),
      msg,
      h('div', { class: 'stack' },
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'save-play', onclick: () => save(true) }, '保存して遊ぶ'),
        h('div', { class: 'row' },
          h('button', { class: 'btn', type: 'button', 'data-act': 'save', onclick: () => save(false) }, '保存だけする'),
          h('button', { class: 'btn', type: 'button', 'data-act': 'play-once', onclick: playOnce }, '保存せず遊ぶ')),
        h('p', { class: 'note' }, '「保存せず遊ぶ」のお題は、記録にも残りません。'),
        h('div', { class: 'row' }, h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'cancel', onclick: () => go(e.id ? 'party-my' : 'party-menu') }, 'キャンセル'))));
  }

  /* ================= パーティ用：確認 → ゲーム ================= */
  function startPartyConfirm(ref, source) {
    S.party = { ref, source, mult: S.data.settings.mult, peek: false, game: null, recorded: false, showResult: false, lastReveal: null, newBest: false, panel: null };
    go('party-confirm');
  }
  function screenPartyConfirm() {
    const p = S.party, n = p.ref.answers.length;
    const mults = h('div', { class: 'seg-row', role: 'group', 'aria-label': '質問回数の倍率' },
      C.MULT_OPTIONS.map((m) => h('button', { class: 'seg' + (m === p.mult ? ' on' : ''), type: 'button', 'aria-pressed': String(m === p.mult), 'data-act': 'mult', 'data-mult': m.toFixed(1),
        onclick: () => { p.mult = m; commit((d) => { d.settings = { mult: m, updatedAt: Date.now() }; }); render(); } }, '×' + m.toFixed(1))));
    const preview = p.peek
      ? h('div', { class: 'card preview', 'data-testid': 'preview' }, h('ol', {}, p.ref.answers.map((a) => h('li', {}, a))))
      : h('button', { class: 'cover', type: 'button', 'data-act': 'peek', onclick: () => { p.peek = true; render(); } },
        h('span', { class: 'cover-title' }, 'マスター以外は見ないでね'), h('span', { class: 'cover-sub' }, 'タップして答えを確認'));
    return h('main', { class: 'screen' },
      pageHead(p.ref.title, p.source === 'random' ? 'party-menu' : (p.source === 'numbers' ? 'party-numbers' : (p.source === 'my' ? 'party-my' : 'editor'))),
      h('p', { class: 'found', 'data-testid': 'limit-line' }, `答え${n}個 × ${p.mult.toFixed(1)} → 質問${L.calcLimit(n, p.mult)}回`),
      h('div', { class: 'field' }, h('label', {}, '質問回数の倍率'), mults),
      h('div', { class: 'field' }, h('label', {}, 'マスターの確認'), preview,
        p.peek ? h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', 'data-act': 'hide', onclick: () => { p.peek = false; render(); } }, '隠す')) : null),
      p.ref.kind === 'temp' ? h('p', { class: 'note' }, '保存していないお題なので、記録は残りません。') : null,
      h('div', { class: 'stack' },
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'start', onclick: startPartyGame }, 'ゲーム開始'),
        p.source === 'random' ? h('button', { class: 'btn', type: 'button', 'data-act': 'reroll', onclick: () => startPartyConfirm(refOfBuiltin(L.chooseRandom(D.BUILTIN_IDS.filter((i) => i !== p.ref.id), Math.random)), 'random') }, '別のお題にする') : null,
        h('p', { class: 'note' }, 'ゲームを始めると、みんなに見せる公開画面になります。')),
      h('footer', { class: 'foot' }, statusChip()));
  }
  function startPartyGame() {
    const p = S.party;
    p.game = L.newGame(p.ref.answers, p.mult);
    p.recorded = false; p.showResult = false; p.lastReveal = null; p.newBest = false; p.panel = null;
    go('party-play');
  }

  function screenPartyPlay() {
    const p = S.party, g = p.game;
    const lr = p.lastReveal; p.lastReveal = null;
    const ended = g.status !== 'playing';
    const lrFull = lr ? Object.assign({}, lr, { slot: L.revealOrder(g).length - 1 }) : null;
    const root = h('main', { class: 'screen play party-play ' + g.status, 'data-status': g.status },
      h('div', { class: 'topbar' }, h('span', { class: 'set-name' }, p.ref.title), statusChip()),
      counterBlock(g),
      p.showResult ? resultBlock('party') : null,
      slotsGrid(g, { lr: lrFull, showUnrev: p.showResult && g.status === 'lost' }),
      partyHistory(g),
      ended ? null : longPressButton());
    return root;
  }

  function resultBlock(mode) {
    const ctx = mode === 'party' ? S.party : S.solo;
    const g = ctx.game;
    const won = g.status === 'won';
    const noRec = !ctx.ref.id;
    const again = () => (mode === 'party' ? startPartyGame() : startSolo(ctx.ref.id));
    return h('section', { class: 'card result', 'data-testid': 'result', 'data-result': g.status, role: 'status' },
      h('h2', {}, won ? 'クリア！' : 'ざんねん…'),
      won
        ? h('p', {}, `${g.answers.length}個ぜんぶ、${g.used}問で出せました。`)
        : h('p', {}, `${g.limit}問を使い切りました。出なかった答えは、点線の枠に出しています（答え合わせ）。`),
      ctx.newBest ? h('p', { class: 'best' }, '最少記録を更新！') : null,
      noRec ? h('p', { class: 'note' }, '保存していないお題なので、記録は残りません。') : null,
      h('div', { class: 'stack' },
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'again', onclick: again }, 'もう一度（同じお題）'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'other', onclick: () => go(mode === 'party' ? 'party-menu' : 'solo-menu') }, '別のお題'),
        h('button', { class: 'btn quiet', type: 'button', 'data-act': 'to-title', onclick: () => go('title') }, 'タイトルへ')));
  }

  // ゲームが終わった瞬間に、記録を1回だけ確定する
  function finishGame(mode) {
    const ctx = mode === 'party' ? S.party : S.solo;
    if (ctx.recorded) return;
    ctx.recorded = true;
    const g = ctx.game, id = ctx.ref.id;
    if (!id) return;
    const prev = recOf(mode, id);
    const won = g.status === 'won';
    ctx.newBest = won && L.isNewBest(prev, g.used);
    commit((d) => { d.recs[mode][id] = L.applyResult(prev, { won, used: g.used, now: Date.now() }); });
  }

  /* ----- 長押しボタン ----- */
  function longPressButton() {
    const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ring.setAttribute('viewBox', '0 0 56 56');
    ring.innerHTML = '<circle class="ring" cx="28" cy="28" r="24"/>';
    const gear = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    gear.setAttribute('viewBox', '0 0 24 24'); gear.setAttribute('class', 'gear'); gear.setAttribute('aria-hidden', 'true');
    gear.innerHTML = '<path fill="currentColor" d="M3 6h18v2H3zM3 11h18v2H3zM3 16h18v2H3z"/>';
    const btn = h('button', { class: 'lp', type: 'button', 'data-act': 'master', 'aria-label': 'マスター操作パネルを開く（約1秒長押し）', vars: { '--lp': C.LONG_PRESS_MS + 'ms' } });
    btn.append(ring, gear);
    let timer = null;
    const start = () => {
      if (timer) return;
      btn.classList.add('pressing');
      timer = setTimeout(() => { timer = null; btn.classList.remove('pressing'); openPanel(); }, C.LONG_PRESS_MS);
    };
    const stop = (hint) => {
      const was = timer !== null;
      clearTimeout(timer); timer = null;
      btn.classList.remove('pressing');
      if (was && hint) toast('マスター用：約1秒、長押ししてください');
    };
    btn.addEventListener('pointerdown', (e) => { if (e.button > 0) return; start(); });
    btn.addEventListener('pointerup', () => stop(true));
    btn.addEventListener('pointerleave', () => stop(false));
    btn.addEventListener('pointercancel', () => stop(false));
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    btn.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); start(); } });
    btn.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') stop(true); });
    return btn;
  }

  /* ----- マスター操作パネル ----- */
  function openPanel() {
    const p = S.party;
    if (!p || !p.game || p.game.status !== 'playing' || panelEl) return;
    p.panel = { revealed: false, confirmIdx: null, quit: false };
    const tt = $layer.querySelector('.toast'); if (tt) tt.remove();
    panelEl = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'マスター操作パネル', 'data-testid': 'panel' });
    $layer.append(panelEl);
    renderPanel();
  }
  function closePanel() {
    if (S.party) S.party.panel = null;
    if (panelEl) { panelEl.remove(); panelEl = null; }
  }
  function renderPanel() {
    const p = S.party;
    if (!p || !p.panel || !panelEl) return;
    const pn = p.panel, g = p.game;
    const inner = h('div', { class: 'sheet-in' });
    inner.append(h('div', { class: 'sheet-head' }, h('h2', {}, 'マスター操作パネル'),
      h('button', { class: 'btn small', type: 'button', 'data-act': 'panel-close', onclick: closePanel }, '閉じる')));
    if (!pn.revealed) {
      inner.append(h('button', { class: 'cover', type: 'button', 'data-act': 'panel-reveal', style: 'min-height:50vh', onclick: () => { pn.revealed = true; renderPanel(); } },
        h('span', { class: 'cover-title' }, 'マスター以外は見ないでね'), h('span', { class: 'cover-sub' }, 'タップして中身を見る')));
    } else {
      inner.append(h('p', { class: 'note', 'data-testid': 'panel-hint' }, `のこり${L.remaining(g)}問。質問にいちばん近い答えをタップ。ぴったりがなくても、必ずどれかを返します。`));
      const list = h('ul', { class: 'ans-list' });
      g.answers.forEach((a, i) => list.append(h('li', {}, h('button', { class: 'ans-row' + (g.revealed[i] ? ' done' : ''), type: 'button', 'data-act': 'pick', 'data-idx': i, onclick: () => partyPick(i) },
        h('span', { class: 'ans-text' }, a), g.revealed[i] ? h('span', { class: 'stamp' }, '既出') : null))));
      inner.append(list);
      if (pn.confirmIdx != null) {
        const i = pn.confirmIdx;
        inner.append(h('div', { class: 'card askbox', role: 'alert', 'data-testid': 'confirm-end' },
          h('p', {}, h('b', {}, 'この答えでゲームが終わります。'), `「${g.answers[i]}」を返しますか？`),
          h('div', { class: 'row' },
            h('button', { class: 'btn primary', type: 'button', 'data-act': 'confirm-yes', onclick: () => doPartyPick(i) }, '返す'),
            h('button', { class: 'btn', type: 'button', 'data-act': 'confirm-no', onclick: () => { pn.confirmIdx = null; renderPanel(); } }, 'やめる'))));
      }
      if (pn.quit) {
        inner.append(h('div', { class: 'card askbox', role: 'alert' },
          h('p', {}, h('b', {}, 'このゲームをやめますか？'), '記録には残りません。'),
          h('div', { class: 'row' },
            h('button', { class: 'btn primary', type: 'button', 'data-act': 'quit-yes', onclick: () => go('title') }, 'やめてタイトルへ'),
            h('button', { class: 'btn', type: 'button', 'data-act': 'quit-no', onclick: () => { pn.quit = false; renderPanel(); } }, '続ける'))));
      }
      inner.append(h('div', { class: 'sheet-bar' },
        h('button', { class: 'btn', type: 'button', 'data-act': 'undo', disabled: !L.canUndo(g), onclick: partyUndo }, '直前を取り消す'),
        h('button', { class: 'btn small quiet', type: 'button', 'data-act': 'quit', onclick: () => { pn.quit = true; renderPanel(); } }, 'ゲームをやめる'),
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'panel-close2', onclick: closePanel }, '閉じる')));
    }
    panelEl.replaceChildren(inner);
  }
  function partyPick(idx) {
    const p = S.party, g = p.game;
    if (g.status !== 'playing') return;
    if (L.pickWillEnd(g, idx) && p.panel.confirmIdx !== idx) { p.panel.confirmIdx = idx; renderPanel(); return; }
    doPartyPick(idx);
  }
  function doPartyPick(idx) {
    const p = S.party, g = p.game;
    if (g.status !== 'playing') return;
    const next = L.pick(g, idx);
    if (next === g) return;
    const e = next.history[next.history.length - 1];
    p.game = next;
    p.lastReveal = { idx, isNew: e.isNew };
    closePanel();
    const ended = next.status !== 'playing';
    if (ended) finishGame('party');
    showReveal(next.answers[idx], e.n, e.isNew, () => { if (ended) { p.showResult = true; } render(); });
    render();
  }
  function partyUndo() {
    const p = S.party;
    if (!L.canUndo(p.game)) return;
    p.game = L.undoLast(p.game);
    p.lastReveal = null;
    p.panel.confirmIdx = null;
    renderPanel();
    render();
    toast('直前の1回を取り消しました');
  }
  function showReveal(text, n, isNew, onDone) {
    if (overlayEl) { overlayEl.remove(); clearTimeout(overlayTimer); }
    const done = () => {
      if (!overlayEl) return;
      overlayEl.remove(); overlayEl = null; clearTimeout(overlayTimer); overlayTimer = null;
      onDone && onDone();
    };
    overlayEl = h('div', { class: 'overlay', role: 'status', 'aria-live': 'assertive', 'data-testid': 'reveal', onclick: done },
      h('div', { class: 'card reveal-card' + (isNew ? '' : ' repeat') },
        h('div', { class: 'rv-q' }, 'Q' + n),
        h('div', { class: 'rv-text ' + lenClass(text) }, text),
        isNew ? null : h('span', { class: 'stamp' }, '既出')),
      h('div', { class: 'rv-hint' }, 'タップで閉じる'));
    $layer.append(overlayEl);
    overlayTimer = setTimeout(done, 2800);
  }

  /* ================= ひとり用 ================= */
  function screenSoloMenu() {
    const note = soloNote();
    return h('main', { class: 'screen' },
      pageHead('ひとり用', 'title'),
      h('p', { class: 'note' }, 'AIがマスターです。お題は30個（お題01〜30）。質問回数は答えの数×1.5（6個なら9問）。答えの数は見えますが、中身は出るまで分かりません。'),
      h('div', { class: 'tiles' },
        h('button', { class: 'card tile', type: 'button', 'data-act': 'solo-random', onclick: () => startSolo(L.chooseSoloSet(D.BUILTIN_IDS, S.data.recs.solo, Math.random)) },
          h('span', { class: 'name' }, 'ランダム'), h('span', { class: 'desc' }, '未クリアのお題を優先して選ぶ')),
        h('button', { class: 'card tile', type: 'button', 'data-act': 'solo-numbers', onclick: () => go('solo-numbers') },
          h('span', { class: 'name' }, '番号で選ぶ'), h('span', { class: 'desc' }, `お題01〜${pad2(D.SETS.length)}`))),
      note ? h('p', { class: 'note', role: 'status' }, note) : null,
      h('footer', { class: 'foot' }, statusChip()));
  }
  function screenSoloNumbers() {
    return h('main', { class: 'screen' }, pageHead('番号で選ぶ', 'solo-menu'), numberLegend(),
      numberGrid('solo', (id) => startSolo(id)), h('footer', { class: 'foot' }, statusChip()));
  }
  function startSolo(id) {
    if (!S.sample || S.soloBlock) { go('title'); return; }
    S.solo = { ref: refOfBuiltin(id), game: L.newGame(D.answerTexts(D.getSet(id)), C.SOLO_MULT), busy: false, error: null, recorded: false, newBest: false, ctl: null, pendingQ: null, token: Math.random() };
    S.soloUI = null;
    go('solo-play');
  }

  // 画面を作り直さず、上（枠）・履歴・入力欄を部分的に更新する（入力中のキーボードを閉じないため）
  function buildSoloScreen() {
    const ui = { root: h('main', { class: 'screen play solo' }), top: h('div', { class: 'solo-top' }), log: h('div', { class: 'log', 'aria-live': 'polite', 'data-testid': 'log' }), bar: h('div', { class: 'solo-bar' }) };
    ui.input = h('input', { id: 'q-input', type: 'text', maxlength: C.QUESTION_MAX, autocomplete: 'off', enterkeyhint: 'send', placeholder: 'マスターに質問する', 'aria-label': '質問（80文字まで）', oninput: () => { ui.count.textContent = `${L.cpLen(ui.input.value)}/${C.QUESTION_MAX}`; } });
    ui.send = h('button', { class: 'btn primary', type: 'submit', 'data-act': 'send' }, '送信');
    ui.stop = h('button', { class: 'btn', type: 'button', 'data-act': 'stop', onclick: () => { if (S.solo && S.solo.ctl) S.solo.ctl.abort(); } }, '中止');
    ui.form = h('form', { class: 'ask', onsubmit: (ev) => { ev.preventDefault(); soloSend(); } }, ui.input, ui.send, ui.stop);
    ui.count = h('span', { class: 'cnt' }, `0/${C.QUESTION_MAX}`);
    ui.notice = h('p', { class: 'note', 'data-testid': 'usage-note' }, '質問ごとに、あなたのClaude利用枠を少し使います。');
    ui.err = h('div', { class: 'err', role: 'alert', 'data-testid': 'solo-error', hidden: true });
    ui.meta = h('div', { class: 'askmeta' }, ui.notice, ui.count);
    ui.bar.append(ui.err, ui.form, ui.meta);
    ui.root.append(ui.top, ui.log, ui.bar);
    return ui;
  }
  function paintSolo() {
    const s = S.solo, ui = S.soloUI, g = s.game;
    const ended = g.status !== 'playing';
    ui.root.classList.toggle('won', g.status === 'won');
    ui.root.classList.toggle('lost', g.status === 'lost');
    ui.root.setAttribute('data-status', g.status);
    // 上部
    ui.top.replaceChildren(
      h('div', { class: 'topbar' },
        h('button', { class: 'btn small', type: 'button', 'data-act': 'solo-quit', onclick: soloQuit }, '← やめる'),
        h('span', { class: 'set-name' }, s.ref.title), statusChip()),
      counterBlock(g),
      slotsGrid(g, { showUnrev: ended && g.status === 'lost' && !s.busy }));
    // 履歴
    ui.log.replaceChildren();
    if (!g.history.length && !s.busy) ui.log.append(h('p', { class: 'note' }, 'なんでも質問してみましょう。「好きな食べ物は？」「なぜ遅刻したの？」「いつ行く？」… 質問の形で、返ってくる答えも変わります。'));
    for (const e of g.history) {
      ui.log.append(h('div', { class: 'msg q', 'data-role': 'q' }, e.q || ''));
      ui.log.append(h('div', { class: 'msg a', 'data-role': 'a', 'data-c': e.closeness || '', 'data-idx': e.idx },
        h('div', { class: 'ans' }, g.answers[e.idx]),
        h('div', { class: 'meta' },
          e.closeness ? h('span', { class: 'badge', 'data-c': e.closeness }, h('span', { class: 'meter', 'aria-hidden': 'true' }, h('b'), h('b'), h('b'), h('b')), L.CLOSENESS_LABEL[e.closeness]) : null,
          e.isNew ? null : h('span', { class: 'stamp' }, '既出'))));
    }
    if (s.busy) {
      ui.log.append(h('div', { class: 'msg q', 'data-role': 'q' }, s.pendingQ || ''));
      ui.log.append(h('div', { class: 'thinking', 'data-testid': 'thinking', role: 'status' }, h('span', {}, 'マスターが考え中…'), h('i'), h('i'), h('i')));
    }
    if (ended) ui.log.append(resultBlock('solo'));
    ui.log.scrollTop = ui.log.scrollHeight;
    // 入力欄
    ui.form.hidden = ended; ui.meta.hidden = ended;
    ui.input.disabled = s.busy;
    ui.send.hidden = s.busy; ui.stop.hidden = !s.busy;
    ui.send.disabled = s.busy;
    if (s.error && s.error.kind !== 'cancel') {
      ui.err.hidden = false;
      ui.err.replaceChildren(h('span', { class: 'err-text' }, s.error.message),
        s.error.kind === 'retry' ? h('button', { class: 'btn small', type: 'button', 'data-act': 'resend', onclick: soloSend }, 'もう一度送る') : null);
    } else if (s.error) {
      ui.err.hidden = false;
      ui.err.replaceChildren(h('span', { class: 'err-text' }, s.error.message));
    } else { ui.err.hidden = true; ui.err.replaceChildren(); }
    ui.count.textContent = `${L.cpLen(ui.input.value)}/${C.QUESTION_MAX}`;
  }
  function screenSoloPlay() {
    S.soloUI = buildSoloScreen();
    paintSolo();
    return S.soloUI.root;
  }
  function soloQuit() {
    const s = S.solo;
    const leave = () => { if (s.ctl) s.ctl.abort(); S.solo = null; go('solo-menu'); };
    if (!s.game.history.length || s.game.status !== 'playing') { leave(); return; }
    openModal('ゲームをやめますか？', h('div', { class: 'stack' }, h('p', {}, 'やめると、このゲームは記録されません。'),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'quit-yes', onclick: () => { closeModal(); leave(); } }, 'やめる'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'quit-no', 'data-autofocus': '', onclick: closeModal }, '続ける'))));
  }
  async function soloSend() {
    const s = S.solo, ui = S.soloUI;
    if (!s || s.busy || s.game.status !== 'playing') return;
    const q = L.sanitizeQuestion(ui.input.value);
    if (!q) { s.error = { kind: 'input', message: '質問を入力してください' }; paintSolo(); ui.input.focus(); return; }
    const ctl = new AbortController();
    s.busy = true; s.error = null; s.ctl = ctl; s.pendingQ = q;
    paintSolo();
    const sample = S.sample;
    const ask = (prompt) => {
      if (!sample || typeof sample.json !== 'function') return Promise.reject({ code: 'capability_removed', message: 'json unavailable' });
      return sample.json(prompt, { modelTier: C.MODEL_TIER, signal: ctl.signal }); // cache は標準のまま
    };
    const r = await L.runSoloTurn({ game: s.game, question: q, ask });
    if (S.solo !== s) return; // 画面を離れたあとの返事は捨てる
    s.busy = false; s.ctl = null; s.pendingQ = null;
    if (r.ok) {
      s.game = r.game;
      ui.input.value = '';
      if (r.game.status !== 'playing') finishGame('solo');
    } else if (r.kind === 'disable') {
      S.soloBlock = { code: r.code, message: r.message };
      S.solo = null;
      go('title');
      return;
    } else {
      s.error = { kind: r.kind, message: r.message };
    }
    paintSolo();
    if (S.solo === s && s.game.status === 'playing' && !ui.input.disabled) ui.input.focus();
  }

  /* ================= データの書き出し・読み込み ================= */
  function openDataDialog(scope) {
    const isAll = scope === 'all';
    const ta = h('textarea', { id: 'export-text', readonly: true, 'aria-label': '書き出すデータ（JSON）', 'data-testid': 'export-text' });
    const msg = h('p', { class: 'msg-line', role: 'status', 'data-testid': 'data-msg' });
    const setMsg = (t, bad) => { msg.textContent = t; msg.classList.toggle('bad', !!bad); };
    const refresh = () => { ta.value = JSON.stringify(L.buildExport(S.data, scope, Date.now()), null, 2); };
    refresh();
    const saveBtn = S.downloads
      ? h('button', { class: 'btn small', type: 'button', 'data-act': 'export-save', onclick: async () => {
        try { await S.downloads.save({ filename: isAll ? 'zure-mondo-data.json' : 'zure-mondo-sets.json', data: ta.value }); setMsg('保存しました'); }
        catch (e) { setMsg(e && e.code === 'declined' ? '保存をキャンセルしました' : 'この環境ではファイルに保存できません。「コピー」を使ってください', e && e.code !== 'declined'); }
      } }, 'ファイルに保存') : null;
    const copyBtn = h('button', { class: 'btn small', type: 'button', 'data-act': 'export-copy', onclick: async () => {
      try { await navigator.clipboard.writeText(ta.value); setMsg('コピーしました'); }
      catch (e) { ta.focus(); ta.select(); setMsg('選択しました。コピーして保存してください'); }
    } }, 'コピー');
    const imp = h('textarea', { id: 'import-text', placeholder: '書き出したJSONをここに貼り付け', 'aria-label': '読み込むデータ（JSON）', 'data-testid': 'import-text' });
    const file = h('input', { type: 'file', id: 'import-file', accept: '.json,application/json', 'aria-label': 'JSONファイルを選ぶ',
      onchange: (ev) => {
        const f = ev.target.files && ev.target.files[0];
        if (!f) return;
        if (f.size > C.IMPORT_MAX_BYTES) { setMsg('ファイルが大きすぎます', true); return; }
        const rd = new FileReader();
        rd.onload = () => { imp.value = String(rd.result || ''); setMsg('ファイルを読み取りました。「読み込む」を押してください'); };
        rd.onerror = () => setMsg('ファイルを読み取れませんでした', true);
        rd.readAsText(f);
      } });
    const importBtn = h('button', { class: 'btn small primary', type: 'button', 'data-act': 'import-run', onclick: () => {
      const p = L.parseImport(imp.value);
      if (!p.ok) { setMsg(p.error, true); return; }
      const r = L.prepareImport(S.data, p.data, { now: Date.now(), genId });
      if (!r.ok) { setMsg(r.error, true); return; }
      replaceData(r.data);
      refresh();
      imp.value = '';
      const parts = [`読み込みました（マイセット${r.stats.sets}件・記録${r.stats.recs}件）`];
      if (r.stats.renamed) parts.push(`削除済みだったセット${r.stats.renamed}件は、新しいセットとして追加しました`);
      if (p.dropped.sets || p.dropped.recs) parts.push(`読み取れなかった項目は取り込んでいません（セット${p.dropped.sets}件・記録${p.dropped.recs}件）`);
      setMsg(parts.join('。'));
      if (SOFT.has(S.screen)) render();
    } }, '読み込む');
    openModal(isAll ? 'データの書き出し・読み込み' : 'マイセットの書き出し・読み込み', h('div', { class: 'stack' },
      h('div', { class: 'field' }, h('label', { for: 'export-text' }, '書き出し'), h('p', { class: 'note' }, isAll ? '記録・マイセット・設定がすべて入ります。' : 'マイセットだけが入ります（記録は入りません）。'), ta, h('div', { class: 'row' }, saveBtn, copyBtn)),
      h('div', { class: 'field' }, h('label', { for: 'import-text' }, '読み込み'), h('p', { class: 'note' }, 'いまのデータにマージします。最少質問数は小さい方、クリア数とプレイ数は大きい方を残し、マイセットは新しい方を残します。'), file, imp, h('div', { class: 'row' }, importBtn)),
      msg));
  }

  /* ================= 画面表 ================= */
  const SCREENS = {
    title: screenTitle,
    'party-menu': screenPartyMenu,
    'party-numbers': screenPartyNumbers,
    'party-my': screenPartyMy,
    editor: screenEditor,
    'party-confirm': screenPartyConfirm,
    'party-play': screenPartyPlay,
    'solo-menu': screenSoloMenu,
    'solo-numbers': screenSoloNumbers,
    'solo-play': screenSoloPlay
  };

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (S.modal) closeModal();
    else if (overlayEl) overlayEl.click();
    else if (panelEl) closePanel();
  });

  /* ================= 起動 ================= */
  function onData(d) {
    S.data = d;
    if (SOFT.has(S.screen) && !S.modal) render();
  }
  function onStatus() { updateStatusChips(); }

  function boot() {
    S.store = ZS.createStorage({
      local: ZS.browserLocal(window),
      anonKey: 'zure.v1.anon',
      userKey: (u) => 'zure.v1.u.' + u,
      onStatus, onData
    });
    S.data = S.store.init();
    const cl = window.claude;
    if (!cl || typeof cl.use !== 'function') {
      S.sample = null; S.downloads = null;
      S.store.unavailableCloud();
      render();
      return;
    }
    const use = (name) => { try { return Promise.resolve(cl.use(name)).catch(() => null); } catch (e) { return Promise.resolve(null); } };
    render();
    use('sample').then((fn) => { S.sample = fn || null; if (S.screen === 'title' || S.screen === 'solo-menu') render(); });
    use('downloads').then((d) => { S.downloads = d || null; });
    Promise.all([use('db'), use('user')]).then(async ([db, user]) => {
      if (!db || !user) { S.store.unavailableCloud(); return; }
      let uid = null;
      try { uid = await user.id(); } catch (e) { uid = null; }
      if (!uid) { S.store.unavailableCloud(); return; } // ユーザーIDが取れない → この端末のみ
      S.data = await S.store.attachCloud(uid, ZS.cloudAdapter(db, uid));
      if (SOFT.has(S.screen) && !S.modal) render();
    });
  }
  window.__zure = { S, go, render }; // 動作確認用
  boot();
})();
