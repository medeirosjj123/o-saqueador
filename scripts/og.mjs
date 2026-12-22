import { createRequire } from 'node:module';
import { readFileSync, statSync } from 'node:fs';
// Draws public/img/og.jpg, the picture shown when the link is shared: node scripts/og.mjs
const P = new URL('..', import.meta.url).pathname, out = P + 'public/img/og.jpg';
const { chromium } = createRequire(P + 'package.json')('playwright');
const art = 'data:image/jpeg;base64,' + readFileSync(P + 'public/img/saqueador.jpg').toString('base64');
const grain = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.8' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='220' height='220' filter='url(%23g)' opacity='.13'/%3E%3C/svg%3E\")";
const html = `<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=EB+Garamond:wght@500;700&display=swap" rel="stylesheet">
<style>
body{margin:0;width:1200px;height:630px;overflow:hidden;position:relative;background:#0d0d0b;font-family:'EB Garamond'}
.art{position:absolute;right:0;top:0;width:630px;height:630px}
.paper{position:absolute;left:0;top:0;width:660px;height:630px;background:#f2ead8 ${grain};
 clip-path:polygon(0 0,95% 0,99% 6%,94% 13%,98% 21%,93% 30%,100% 38%,95% 47%,98% 56%,92% 63%,97% 72%,94% 81%,100% 89%,95% 95%,97% 100%,0 100%)}
.text{position:absolute;left:56px;top:66px;width:560px;color:#0d0d0b}
h1{margin:0;font:400 214px/.84 'Bebas Neue';text-transform:uppercase}
h1 span{display:block}
h1 span:first-child{font-size:88px;line-height:1.05}h1 span+span{font-size:154px;line-height:.92;color:#c8080b}
p{margin:30px 0 0;font:500 37px/1.2 'EB Garamond';width:520px}
.tag{position:absolute;left:56px;bottom:46px;font:400 34px/1 'Bebas Neue';letter-spacing:.08em;color:#fff;background:#f60b0e;padding:14px 22px 9px;transform:skewX(-6deg)}
</style>
<img class="art" src="${art}"><div class="paper"></div>
<div class="text"><h1><span>O</span><span>Saqueador</span></h1><p>Diga o ramo e o bairro. Ele volta com o WhatsApp das empresas.</p></div>
<div class="tag">Só para a tripulação do Código Livre</div>`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html, { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: out, type: 'jpeg', quality: 84 });
await browser.close();
console.log(Math.round(statSync(out).size / 1024) + ' KB');
