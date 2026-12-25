/**
 * The look (docs/adr/0001): that every Liquid Textile class this Tool uses or restyles is
 * still in the installed kit, so an upgrade cannot quietly strand the engraved finish;
 * that the finish keeps its own rules; and that every ink reads on every paper (WCAG AA).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

let failures = 0;
const check = (ok, what) => { if (!ok) { failures++; console.error('FAIL', what); } };
const files = (dir, ext) => readdirSync(dir, { recursive: true }).filter((f) => ext.test(f)).map((f) => join(dir, f));
const read = (f) => readFileSync(f, 'utf8');
const kit = 'node_modules/@swavely-lol/kit';
const kitCss = files(`${kit}/styles`, /\.css$/).map(read).join('\n');
const own = read('src/styles/global.css');

const used = new Set([own, ...files('src', /\.astro$/).map(read)].join('\n').match(/\blt-(?!color|font|radius|btn-font|text|ink|canvas|gap|stack|theme)[a-z-]+[a-z]/g));
for (const c of used) check(kitCss.includes(`.${c}`), `.${c} is not in the kit`);
const shell = read(`${kit}/src/Shell.astro`);
check(shell.includes('data-finish="textile"') && shell.includes('<slot name="head" />'), 'the Shell still takes a finish and a head slot');

const code = own.replace(/\/\*[\s\S]*?\*\//g, '');
for (const m of code.matchAll(/(box-shadow|text-shadow|border-radius|letter-spacing|font-style|text-transform):\s*([^;}]+)/g)) check(/^(none|0|normal)$/.test(m[2].trim()), `${m[1]}: ${m[2]} breaks the engraved finish`);

const block = (sel) => Object.fromEntries([...code.slice(code.indexOf(sel)).split('}')[0].matchAll(/(--[a-z-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
for (const theme of ['light', 'dark']) {
  const t = block(`[data-theme='${theme}']`);
  for (const ink of ['text', 'text-muted', 'primary', 'accent', 'error']) for (const paper of ['bg', 'surface', 'raised']) {
    const r = ratio(t[`--lt-color-${ink}`], t[`--lt-color-${paper}`]);
    check(r >= 4.5, `${theme}: ${ink} on ${paper} is ${r.toFixed(2)}`);
  }
  check(ratio(t['--pc-stock-ink'], t['--pc-stock']) >= 7, `${theme}: the Card reads`);
}
if (failures) { console.error(`look: ${failures} broken`); process.exit(1); }
console.log(`look: all hold (${used.size} kit classes)`);
