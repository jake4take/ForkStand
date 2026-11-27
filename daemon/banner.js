// Startup banner: "FORKSTAND" in a block font, painted with the panel's sunset gradient.
import { readFileSync } from 'node:fs';

// ANSI Shadow font, 6 rows per letter
export const FONT = {
  F: ['███████╗', '██╔════╝', '█████╗  ', '██╔══╝  ', '██║     ', '╚═╝     '],
  O: [' ██████╗ ', '██╔═══██╗', '██║   ██║', '██║   ██║', '╚██████╔╝', ' ╚═════╝ '],
  R: ['██████╗ ', '██╔══██╗', '██████╔╝', '██╔══██╗', '██║  ██║', '╚═╝  ╚═╝'],
  K: ['██╗  ██╗', '██║ ██╔╝', '█████╔╝ ', '██╔═██╗ ', '██║  ██╗', '╚═╝  ╚═╝'],
  S: ['███████╗', '██╔════╝', '███████╗', '╚════██║', '███████║', '╚══════╝'],
  T: ['████████╗', '╚══██╔══╝', '   ██║   ', '   ██║   ', '   ██║   ', '   ╚═╝   '],
  A: [' █████╗ ', '██╔══██╗', '███████║', '██╔══██║', '██║  ██║', '╚═╝  ╚═╝'],
  N: ['███╗   ██╗', '████╗  ██║', '██╔██╗ ██║', '██║╚██╗██║', '██║ ╚████║', '╚═╝  ╚═══╝'],
  D: ['██████╗ ', '██╔══██╗', '██║  ██║', '██║  ██║', '██████╔╝', '╚═════╝ '],
};
// same colors as --sun-1…--sun-7 in the panel, purple → yellow
export const SUNSET = ['#5c53a5', '#a059a0', '#ce6693', '#eb7f86', '#f8a07e', '#fac484', '#f3e79b'].map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));

function gradientAt(t) {
  const x = t * (SUNSET.length - 1);
  const i = Math.min(Math.floor(x), SUNSET.length - 2);
  const f = x - i;
  return SUNSET[i].map((c, k) => Math.round(c + (SUNSET[i + 1][k] - c) * f));
}

export function printBanner() {
  const rows = FONT.F.map((_, r) => [...'FORKSTAND'].map((ch) => FONT[ch][r]).join(''));
  const width = rows[0].length;
  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  // 24-bit color by column; plain text when piped or NO_COLOR is set
  const paintRow = (row) =>
    color
      ? [...row].map((ch, x) => (ch === ' ' ? ch : `\x1b[38;2;${gradientAt(x / (width - 1)).join(';')}m${ch}`)).join('') + '\x1b[0m'
      : row;
  let version = '';
  try {
    version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch {}
  const tagline = `anvil forks for deployed stands${version ? ` · v${version}` : ''}`;
  console.log('');
  for (const row of rows) console.log(` ${paintRow(row)}`);
  console.log(` ${color ? `\x1b[2m${tagline}\x1b[0m` : tagline}\n`);
}
