/** The Home Screen icons, drawn once (`node scripts/icons.mjs`): a Card with its corner turned down, ink on paper. */
import sharp from 'sharp';
const card = (paper, ink, back) => `
  <path d="M112 192 L168 136 H400 V376 H112 Z" fill="${paper}" stroke="${ink}" stroke-width="12" stroke-linejoin="miter"/>
  <path d="M112 192 H168 V136 Z" fill="${back}" stroke="${ink}" stroke-width="12" stroke-linejoin="miter"/>
  <path d="M176 268 H336 M208 312 H304" stroke="${ink}" stroke-width="12" fill="none"/>`;
const svg = (inner, bg) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${bg ? `<rect width="512" height="512" fill="${bg}"/>` : ''}${inner}</svg>`);
const app = svg(card('#fbf9f3', '#1d2230', '#e6dfcc'), '#f1ede3');
for (const n of [180, 192, 512]) await sharp(app, { density: 300 }).resize(n, n).png().toFile(`public/icon-${n}.png`);
// Android draws the badge from its alpha alone.
const badge = svg('<path d="M64 176 L144 96 H448 V416 H64 Z M112 208 H176 V144 H400 V368 H112 Z" fill="#fff" fill-rule="evenodd"/>');
await sharp(badge, { density: 300 }).resize(96, 96).png().toFile('public/badge-96.png');
