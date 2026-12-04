// GitHub Pages 用の出力（docs/ フォルダ）を作る
const fs = require('fs');
const r = (f) => fs.readFileSync(f, 'utf8');
const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Dela+Gothic+One&family=Zen+Kaku+Gothic+New:wght@400;500;700;900&display=swap">`;
const RESET = `:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}[hidden]{display:none!important}`;
const safe = (js) => { if (/<\/script/i.test(js)) throw new Error('</script in js'); return js; };
function page({ title, desc, css, scripts }) {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${desc}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta name="theme-color" content="#EEF1F8">
${FONTS}
<style>
${RESET}
${css}
</style>
</head>
<body>
<div id="app"></div>
<div id="layer"></div>
${scripts.map((s) => `<script>\n${safe(s)}\n</script>`).join('\n')}
</body>
</html>
`;
}
fs.mkdirSync('docs', { recursive: true });
const core = ['logic.js', 'sets.js'].map(r).join('\n;\n');
const pool = r('pool.js');
fs.writeFileSync('docs/index.html', page({
  title: '問末転倒 オンライン',
  desc: '答えは先に決まっている。その答えに質問を寄せていく、友達とオンラインで遊ぶパーティゲーム。',
  css: r('style.css') + '\n' + r('online.css'),
  scripts: [r('vendor/trystero.min.js'), core + '\n;\n' + pool + '\n;\n' + r('online.js') + '\n;\n' + r('net.js') + '\n;\n' + r('online-app.js')]
}));
fs.writeFileSync('docs/party.html', page({
  title: '問末転倒 パーティ',
  desc: '1台をみんなで囲んで遊ぶ、問末転倒のパーティ用。',
  css: r('style.css') + '\n.back-online{display:inline-block;margin-bottom:8px;font-size:.875rem;font-weight:700;color:var(--blue)}',
  scripts: ["window.ZURE_NO_SOLO = true; window.ZURE_ONLINE_URL = './';", core + '\n;\n' + r('storage.js') + '\n;\n' + r('app.js')]
}));
fs.writeFileSync('docs/.nojekyll', '');
console.log('docs/index.html', fs.statSync('docs/index.html').size, 'docs/party.html', fs.statSync('docs/party.html').size);
