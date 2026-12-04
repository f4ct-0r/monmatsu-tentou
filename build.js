const fs = require('fs');
const r = (f) => fs.readFileSync(f, 'utf8');
const js = ['logic.js', 'sets.js', 'storage.js', 'app.js'].map(r).join('\n;\n');
if (/<\/script/i.test(js)) throw new Error('script内に </script があります');
const html = `<title>問末転倒</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Dela+Gothic+One&family=Zen+Kaku+Gothic+New:wght@400;500;700;900&display=swap">
<style>
${r('style.css')}
</style>
<div id="app"></div>
<div id="layer"></div>
<script>
${js}
</script>
`;
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/index.html', html);
console.log('built', html.length, 'bytes');
