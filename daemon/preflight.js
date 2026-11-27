// Startup check: everything the daemon needs is installed.
// No imports from node_modules here — this file must run even before `npm install`.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const MIN_NODE = 20;
// anvil flags the daemon passes (daemon/fork.js); a missing one means Foundry is too old
const ANVIL_FLAGS = ['--fork-url', '--auto-impersonate', '--no-rate-limit', '--no-storage-caching', '--prune-history', '--fork-block-number', '--optimism'];

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const ok = (s) => console.log(`  ${paint(32, '✓')} ${s}`);
const warn = (s, fix) => console.log(`  ${paint(33, '!')} ${s}${fix ? `\n      ${paint(2, fix)}` : ''}`);
const fail = (s, fix) => console.log(`  ${paint(31, '✕')} ${s}${fix ? `\n      ${paint(2, fix)}` : ''}`);

function run(bin, args) {
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 10_000 });
  if (r.error) return null;
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

// "anvil Version: 1.5.1-stable" → "anvil 1.5.1-stable"
const firstLine = (s) => s.trim().split('\n')[0].replace(/ Version:/, '');

export async function preflight() {
  console.log('fork-stand: checking dependencies');
  let errors = 0;

  // Node.js
  const major = Number(process.versions.node.split('.')[0]);
  if (major >= MIN_NODE) ok(`Node.js ${process.versions.node}`);
  else {
    errors++;
    fail(`Node.js ${process.versions.node} — need ${MIN_NODE}+`, 'Install a newer Node.js: https://nodejs.org (or `nvm install 20`)');
  }

  // npm packages
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const missing = [];
  for (const name of Object.keys(pkg.dependencies ?? {})) {
    try {
      await import(name);
    } catch {
      missing.push(name);
    }
  }
  if (!missing.length) ok('npm packages');
  else {
    errors++;
    fail(`npm packages missing: ${missing.join(', ')}`, 'Run: npm install');
  }

  // anvil (required: every fork is an anvil process)
  const anvilBin = process.env.ANVIL_BIN ?? 'anvil';
  const ver = run(anvilBin, ['--version']);
  if (!ver || ver.code !== 0) {
    errors++;
    fail(`anvil not found (${anvilBin})`, 'Install Foundry: curl -L https://foundry.paradigm.xyz | bash && foundryup  (or set ANVIL_BIN)');
  } else {
    const help = run(anvilBin, ['--help'])?.out ?? '';
    const unsupported = ANVIL_FLAGS.filter((f) => !help.includes(f));
    if (unsupported.length) {
      errors++;
      fail(`${firstLine(ver.out)} — too old, no ${unsupported.join(', ')}`, 'Update Foundry: foundryup');
    } else ok(firstLine(ver.out));
  }

  // bash and cast — only the Scripts tab needs them, so just warn
  if (run('bash', ['-c', 'true'])?.code === 0) ok('bash');
  else warn('bash not found — the Scripts tab will not work');
  const cast = run('cast', ['--version']);
  if (cast?.code === 0) ok(firstLine(cast.out));
  else warn('cast not found — scripts that use cast will fail', 'Install Foundry: curl -L https://foundry.paradigm.xyz | bash && foundryup');

  if (errors) {
    console.log(paint(31, `\nCannot start: fix the ${errors === 1 ? 'problem' : 'problems'} above and run npm start again.`));
    process.exit(1);
  }
  console.log('');
}
