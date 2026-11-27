// Generate docs/banner.svg from the terminal banner font (same glyphs and gradient).
import { writeFileSync, readFileSync } from 'node:fs';
const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { FONT, SUNSET } = await import(`${ROOT}/daemon/banner.js`);

const W = 10, H = 20, D = 2.2; // cell size, half-gap of double lines
const rows = FONT.F.map((_, r) => [...'FORKSTAND'].map((ch) => FONT[ch][r]).join(''));
const cols = rows[0].length;
const PAD_X = 28, PAD_TOP = 26;
const artW = cols * W, artH = rows.length * H;
const width = artW + PAD_X * 2, height = PAD_TOP + artH + 52;

const f = (n) => +n.toFixed(2);
const rects = [];
const lines = [];
rows.forEach((row, r) => {
  [...row].forEach((ch, c) => {
    const x = PAD_X + c * W, y = PAD_TOP + r * H;
    const cx = x + W / 2, cy = y + H / 2, x2 = x + W, y2 = y + H;
    const pl = (...pts) => lines.push(pts.map(([a, b]) => `${f(a)},${f(b)}`).join(' '));
    switch (ch) {
      case '█': rects.push(`<rect x="${f(x)}" y="${f(y)}" width="${W + 0.4}" height="${H + 0.4}"/>`); break;
      case '═': pl([x, cy - D], [x2, cy - D]); pl([x, cy + D], [x2, cy + D]); break;
      case '║': pl([cx - D, y], [cx - D, y2]); pl([cx + D, y], [cx + D, y2]); break;
      case '╗': pl([x, cy - D], [cx + D, cy - D], [cx + D, y2]); pl([x, cy + D], [cx - D, cy + D], [cx - D, y2]); break;
      case '╔': pl([x2, cy - D], [cx - D, cy - D], [cx - D, y2]); pl([x2, cy + D], [cx + D, cy + D], [cx + D, y2]); break;
      case '╝': pl([x, cy + D], [cx + D, cy + D], [cx + D, y]); pl([x, cy - D], [cx - D, cy - D], [cx - D, y]); break;
      case '╚': pl([x2, cy + D], [cx - D, cy + D], [cx - D, y]); pl([x2, cy - D], [cx + D, cy - D], [cx + D, y]); break;
    }
  });
});

const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const stops = SUNSET.map((c, i) => `<stop offset="${f((i / (SUNSET.length - 1)) * 100)}%" stop-color="${hex(c)}"/>`).join('');
const { version } = JSON.parse(readFileSync(`${ROOT}/package.json`, 'utf8'));

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="ForkStand — anvil forks for deployed stands">
  <defs>
    <linearGradient id="sun" gradientUnits="userSpaceOnUse" x1="${PAD_X}" y1="0" x2="${PAD_X + artW}" y2="0">${stops}</linearGradient>
  </defs>
  <rect width="${width}" height="${height}" rx="12" fill="#0d0c12"/>
  <g fill="url(#sun)">${rects.join('')}</g>
  <g fill="none" stroke="url(#sun)" stroke-width="1.1" stroke-linecap="square" stroke-linejoin="miter">${lines.map((p) => `<polyline points="${p}"/>`).join('')}</g>
  <text x="${PAD_X}" y="${PAD_TOP + artH + 32}" fill="#8b8798" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="17">anvil forks for deployed stands · v${version}</text>
</svg>
`;
writeFileSync(`${ROOT}/docs/banner.svg`, svg);
console.log(`docs/banner.svg ${width}x${height}, ${(svg.length / 1024).toFixed(1)} KB`);
