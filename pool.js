/* 問末転倒 — pool.js
 * 回答プール。ランダムお題は、ここから種類を混ぜて答えをその場で組み合わせる。
 * プール = 組み込みお題30セットの答え（sets.js）＋ 下の EXTRA。
 * 足すときは EXTRA の該当する種類の行に追記するだけ。
 *   N=名詞  C=造語・ダジャレ  R=理由  O=大喜利  A=行動・動作  S=口語のセリフ  T=数・時間
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sets.js'));
  else root.ZP = factory(root.ZD);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
  'use strict';

  const EXTRA = {
    N: ['シロクマ', '観覧車', '駄菓子屋のおばあちゃん', '深夜のファミレス', '体育倉庫', 'アルパカ', '富士山の山頂', '学級委員長', '銭湯の番台', 'ダンゴムシ',
      '新幹線の窓際の席', 'カブトムシ', '社長室', 'タピオカ', '路地裏の喫茶店', 'ハムスター', '遊園地のお化け屋敷', '天気予報士', 'ちくわ', '空港の手荷物受取所'],
    C: ['もぐもぐ大作戦', '眉毛サミット', 'ふわとろ革命', 'のびのび経済学', 'ポテトの哲学', '靴下ルネサンス', 'まくら投げ外交', 'ぬるぬる選手権', '筋肉カーニバル', 'おでん会議は踊る',
      'まったり宇宙旅行', 'パン粉まみれの青春', '耳たぶ同盟', 'しょんぼり天国', 'ちゃぶ台クーデター', 'ぽかぽか非常事態', 'ドーナツの穴保存会', '湯けむり探偵団', 'へそ曲がり祭り', '寝言コンテスト'],
    R: ['お腹が空いていたから', '星占いで1位だったから', '鍵をなくしたから', '前髪が決まらなかったから', '電車が止まったから', '祖母の遺言だから', '目が合ったから', 'くしゃみが止まらなかったから', '昨日見た夢のせいだから', '傘を持っていなかったから',
      'カレーが辛すぎたから', '誰も止めなかったから', '風が強かったから', '給料日前だから', '暇だったから', '鳩に囲まれたから', 'なんとなく', '血が騒いだから', 'Wi-Fiが遅かったから', 'ノリで'],
    O: ['3日で飽きた筋トレ', '既読がつかないメッセージ', '冷蔵庫の奥の謎のタッパー', '会議で発言しない人', '朝礼の長い部長', 'エレベーターの閉ボタン連打', '天然パーマの寝起き', '温めすぎた肉まん', '値札を外し忘れた服', '充電コードの絡まり',
      '傘を忘れて帰る人', '電車で隣が寝てくる', '自撮りの角度研究家', '家に帰るまでが遠足', '映画の予告だけ見た人', 'ポイントカードの束', '旅行先で買った木刀', '使わない健康器具', '集合写真で目をつぶる人', '途中まで書いた日記'],
    A: ['無言でうなずく', 'ひとりで大縄跳び', 'カニ歩きで帰る', '空を見上げて考える', '指をパチンと鳴らす', '布団にくるまって作戦会議', 'マイクを握って熱唱', '電話のふりをする', '机の下に隠れる', 'くるくる回る',
      '背伸びして覗く', '小声でガッツポーズ', '鏡に向かって練習', '早歩きで逃げる', 'あくびをかみ殺す', '鼻をつまんで飲み込む', '拝み倒す', 'こっそり二度見する', 'ストレッチしながら待つ', '一礼して去る'],
    S: ['「話せば長くなる」', '「ここだけの話ね」', '「逆に？」', '「なんかごめん」', '「いける、いける」', '「それな」', '「聞いてないよ」', '「お腹すいた」', '「まあまあまあ」', '「ちょっと何言ってるかわからない」',
      '「明日やる」', '「今のなし」', '「ありがとう、助かる」', '「どっちでもいい」', '「すぐ戻ります」', '「懐かしい！」', '「了解です」', '「ほんまに？」', '「うそでしょ」', '「いただきます」'],
    T: ['0.5秒', '10年後', '週に3回', '真夜中の2時', '金曜日の夕方', '48時間', '小学3年生の夏', '1000円', '大晦日', '5人',
      '毎朝6時', '半年に1回', '13番目', '朝飯前', '30分後', '月に一度', '9割', '2泊3日', 'ゴールデンウィーク', '人生で3回目']
  };
  const KIND_KEYS = Object.keys(EXTRA);

  // 重複を除いてプールを作る
  const POOL = (() => {
    const seen = new Set();
    const out = [];
    const push = (t, k) => { const key = t.trim(); if (!key || seen.has(key)) return; seen.add(key); out.push({ t: key, k }); };
    for (const s of D.SETS) for (const a of s.answers) push(a.t, a.k);
    for (const k of KIND_KEYS) for (const t of EXTRA[k]) push(t, k);
    return out;
  })();

  // 「似すぎ」の簡易判定：カギ括弧などを除いて、漢字・カナの2文字が共通なら似ているとみなす
  const IGNORE = new Set(['から', 'ちょ', 'って', 'する', 'した', 'いる', 'ない', 'まで']);
  function bigrams(t) {
    const s = t.replace(/[「」『』、。！？!?…\s]/g, '');
    const out = new Set();
    for (let i = 0; i < s.length - 1; i++) {
      const b = s.slice(i, i + 2);
      if (IGNORE.has(b)) continue;
      if (/^[぀-ゟ]{2}$/.test(b)) continue; // ひらがなだけの組は無視
      out.add(b);
    }
    return out;
  }
  function tooSimilar(a, b) {
    const A = bigrams(a), B = bigrams(b);
    for (const x of A) if (B.has(x)) return true;
    return false;
  }

  // n 個の答えを作る。種類はなるべくばらけさせる（6個なら4種類以上）。
  // exclude: 使いたくない答えの文字列（入れ替え時に今の答えなど）
  function generate(n, rand, exclude) {
    const r = rand || Math.random;
    const ex = new Set(exclude || []);
    const shuffled = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    for (let attempt = 0; attempt < 50; attempt++) {
      // 種類の並び：全種類をシャッフルして順に使い、足りなければもう一巡
      let kinds = [];
      while (kinds.length < n) kinds = kinds.concat(shuffled(KIND_KEYS));
      kinds = kinds.slice(0, n);
      const picked = [];
      let ok = true;
      for (const k of kinds) {
        const cands = shuffled(POOL.filter((p) => p.k === k && !ex.has(p.t)));
        const hit = cands.find((p) => !picked.some((q) => q.t === p.t || tooSimilar(q.t, p.t)));
        if (!hit) { ok = false; break; }
        picked.push(hit);
      }
      if (ok) return shuffled(picked).map((p) => p.t);
    }
    throw new Error('お題を作れませんでした');
  }

  // 1つだけ入れ替える。ほかの答えと似ないもの、できれば同じ種類から。
  function replaceOne(answers, idx, rand) {
    const r = rand || Math.random;
    const cur = answers[idx];
    const curItem = POOL.find((p) => p.t === cur);
    const others = answers.filter((_, i) => i !== idx);
    const fits = (p) => p.t !== cur && !answers.includes(p.t) && !others.some((o) => tooSimilar(o, p.t));
    let cands = POOL.filter((p) => fits(p) && (!curItem || p.k === curItem.k));
    if (!cands.length) cands = POOL.filter(fits);
    if (!cands.length) return answers.slice();
    const pick = cands[Math.floor(r() * cands.length)].t;
    const next = answers.slice();
    next[idx] = pick;
    return next;
  }

  const kindOf = (t) => { const p = POOL.find((x) => x.t === t); return p ? p.k : null; };

  return { EXTRA, POOL, KIND_KEYS, generate, replaceOne, tooSimilar, kindOf };
});
