const fs = require('fs');
const r = (f) => fs.readFileSync(f, 'utf8');
const js = ['logic.js', 'sets.js', 'storage.js', 'app.js'].map(r).join('\n;\n');
if (/<\/script/i.test(js)) throw new Error('script内に </script があります');
const html = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>問末転倒</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Dela+Gothic+One&family=Zen+Kaku+Gothic+New:wght@400;500;700;900&display=swap">
<style>
:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}[hidden]{display:none!important}
${r('style.css')}
</style>
</head>
<body>
<div id="app"></div>
<div id="layer"></div>
<script>
${js}
</script>
</body>
</html>
`;
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/index.html', html);
console.log('built', html.length, 'bytes');
