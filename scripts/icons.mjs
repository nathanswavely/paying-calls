/**
 * The Home Screen icons, drawn once (`node scripts/icons.mjs [card|script]`).
 * card:   a square cream Card, its corner turned down, on ink.
 * script: the same, with a C in the hand the Cards are written in.
 * The corner is the top left, the Fold that says "Visit".
 */
import sharp from 'sharp';
const ink = '#1d2230', stock = '#fbf9f3', back = '#cfc4a8';
const ground = `<rect width="512" height="512" fill="${ink}"/>`;
const blank = `<path d="M172 92 H420 V420 H92 V172 Z" fill="${stock}"/>
  <path d="M172 92 V172 H92 Z" fill="${back}"/>`;
// The C of Pinyon Script, the hand on every Card, thickened a little so its hairlines survive at 60 points.
const c = `<path transform="translate(140 347) scale(1.08)" fill="${ink}" stroke="${ink}" stroke-width="5" d="M74.6 32.0Q72.4 32.0 68.7 22.8Q65.1 13.7 64.5 -0.1Q53.3 -1.7 45.9 -9.3Q38.5 -17.0 38.5 -30.6Q38.5 -45.5 45.5 -61.5Q52.6 -77.4 64.5 -92.7Q50.4 -95.8 43.5 -104.6Q36.6 -113.3 36.6 -124.5Q36.6 -133.7 43.5 -143.2Q50.3 -152.7 62.2 -160.9Q74.1 -169.1 89.3 -174.1Q104.5 -179.1 121.2 -179.1Q125.2 -179.1 128.2 -178.5Q131.1 -178.0 131.1 -177.0Q131.1 -176.0 129.5 -176.0Q128.2 -176.0 125.9 -176.3Q123.7 -176.5 120.6 -176.5Q108.4 -176.5 94.7 -171.9Q81.1 -167.2 69.0 -159.2Q57.0 -151.2 49.4 -141.0Q41.9 -130.7 41.9 -119.5Q41.9 -111.7 48.3 -104.9Q54.7 -98.1 66.7 -95.5Q79.1 -110.8 95.1 -124.5Q111.1 -138.2 128.8 -148.6Q146.5 -159.1 164.1 -165.0Q181.6 -171.0 197.3 -171.0Q202.5 -171.0 206.0 -169.0Q209.5 -167.0 209.5 -162.0Q209.5 -153.7 201.7 -144.3Q193.8 -134.9 180.7 -125.9Q167.5 -116.8 151.1 -109.3Q134.8 -101.7 117.4 -96.9Q100.1 -92.0 84.4 -91.3Q68.0 -73.4 57.3 -56.0Q46.6 -38.7 46.6 -26.0Q46.6 -16.4 51.5 -10.8Q56.3 -5.2 64.5 -3.5Q64.5 -20.3 70.6 -35.7Q76.8 -51.1 87.2 -63.3Q97.5 -75.4 110.4 -82.5Q123.3 -89.5 136.8 -89.5Q147.1 -89.5 152.5 -84.8Q158.0 -80.1 158.0 -72.4Q158.0 -61.9 151.2 -49.4Q144.5 -36.9 132.5 -25.6Q120.5 -14.3 104.6 -7.0Q88.6 0.2 70.2 0.2Q68.7 0.2 68.0 0.1Q68.2 6.7 69.8 15.7Q71.3 24.7 75.2 29.8Q75.7 30.4 75.7 30.8Q75.7 31.1 75.7 31.4Q75.7 32.0 74.6 32.0ZM87.4 -94.6Q100.8 -95.9 116.8 -101.3Q132.8 -106.7 148.6 -114.4Q164.4 -122.1 177.6 -130.7Q190.7 -139.4 198.6 -147.5Q206.5 -155.6 206.5 -161.6Q206.5 -165.2 203.9 -166.6Q201.3 -168.1 197.0 -168.1Q188.0 -168.1 174.8 -162.0Q161.6 -156.0 146.5 -145.6Q131.3 -135.1 116.1 -122.0Q100.8 -108.9 87.4 -94.6ZM71.5 -2.9Q81.4 -2.9 91.9 -8.3Q102.4 -13.7 112.2 -22.3Q121.9 -30.9 129.8 -40.8Q137.6 -50.8 142.2 -60.3Q146.7 -69.8 146.7 -76.7Q146.7 -86.2 135.5 -86.2Q125.1 -86.2 113.4 -79.8Q101.7 -73.4 91.4 -62.0Q81.1 -50.7 74.5 -35.6Q68.0 -20.5 68.0 -3.2V-3.1Q68.8 -2.9 69.8 -2.9Q70.7 -2.9 71.5 -2.9Z"/>`;
const drawings = { card: blank, script: blank + c };
const pick = process.argv[2] ?? 'script';
if (!Object.hasOwn(drawings, pick)) throw new Error(`No drawing called ${pick}`);
const svg = (inner) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">${inner}</svg>`);
for (const n of [180, 192, 512]) await sharp(svg(ground + drawings[pick])).resize(n, n).png().toFile(`public/icon-${n}.png`);
// Android may crop to a circle, so the Card is drawn smaller for it.
await sharp(svg(`${ground}<g transform="translate(256 256) scale(0.84) translate(-256 -256)">${drawings[pick]}</g>`)).png().toFile('public/icon-maskable-512.png');
// Android draws the badge from its alpha alone.
const badge = svg('<path d="M64 176 L144 96 H448 V416 H64 Z M112 208 H176 V144 H400 V368 H112 Z" fill="#fff" fill-rule="evenodd"/>');
await sharp(badge).resize(96, 96).png().toFile('public/badge-96.png');
