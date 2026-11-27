import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Пользовательские скрипты (вкладка «Scripts»): разделы → скрипты → константы + шаги (bash).
// Хранятся в scripts.json в корне проекта — локальные данные, файл в .gitignore и в репозиторий не попадает.
const PROJECT_DIR = fileURLToPath(new URL('..', import.meta.url));
const FILE = process.env.FORK_STAND_SCRIPTS ?? `${PROJECT_DIR}scripts.json`;

// Переменные, которые daemon подставляет сам по выбранной сети (в константах игнорируются)
export const BUILTIN_VARS = ['RPC', 'ETH_RPC_URL', 'CHAIN_ID', 'NETWORK', 'MY_ADDRESS'];
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_LINES = 5000;
const KEEP_RUNS = 30;

export function loadScripts() {
  try {
    const doc = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { sections: Array.isArray(doc.sections) ? doc.sections : [] };
  } catch {
    return { sections: [] };
  }
}

export function saveScripts(doc) {
  if (!doc || !Array.isArray(doc.sections)) throw new Error('Invalid scripts document');
  fs.writeFileSync(FILE, `${JSON.stringify({ sections: doc.sections }, null, 2)}\n`);
  return { ok: true };
}

// ---------- запуск ----------
const runs = new Map(); // id → { lines, done, exitCode, proc, startedAt, finishedAt }

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * Запустить шаги скрипта одним bash-процессом (переменные из ранних шагов видны следующим).
 * После каждого шага проверяется код выхода последней команды — при ошибке выполнение останавливается.
 * В вывод пишутся маркеры ::step::<имя> и ::fail::<код> — панель рисует их как заголовки/ошибки.
 */
export function startRun({ fork, script, stepIds, myAddress, onDone }) {
  const steps = (script?.steps ?? []).filter((s) => !stepIds || stepIds.includes(s.id));
  if (!steps.length) throw new Error('No steps to run');
  if (!steps.some((s) => (s.body ?? '').trim())) throw new Error('Steps are empty');

  const env = { ...process.env };
  for (const c of script.constants ?? []) {
    const name = String(c.name ?? '').trim();
    if (!name) continue;
    if (!NAME_RE.test(name)) throw new Error(`Invalid constant name: “${name}”`);
    if (BUILTIN_VARS.includes(name)) continue;
    env[name] = String(c.value ?? '');
  }
  Object.assign(env, {
    RPC: fork.rpcUrl,
    ETH_RPC_URL: fork.rpcUrl,
    CHAIN_ID: String(fork.chainId),
    NETWORK: fork.network,
    MY_ADDRESS: myAddress ?? '',
    NO_COLOR: '1',
    FOUNDRY_DISABLE_NIGHTLY_WARNING: '1',
  });

  const program = steps
    .map((s, i) => {
      // хвостовой «\» склеил бы тело со служебной строкой — убираем
      const body = String(s.body ?? '').replace(/\s+$/, '').replace(/\\$/, '');
      return [
        `printf '%s\\n' ${shq(`::step::${s.name?.trim() || `Step ${i + 1}`}`)}`,
        body || ':',
        `__fs_rc=$?; if [ $__fs_rc -ne 0 ]; then printf '%s\\n' "::fail::$__fs_rc"; exit $__fs_rc; fi`,
      ].join('\n');
    })
    .join('\n');

  const id = randomUUID();
  const run = { lines: [], done: false, exitCode: null, startedAt: Date.now(), finishedAt: null, proc: null };
  const push = (text, stream) => {
    if (run.lines.length < MAX_LINES) run.lines.push({ text, stream });
    else if (run.lines.length === MAX_LINES) run.lines.push({ text: `… output truncated at ${MAX_LINES} lines`, stream: 'stderr' });
  };
  const splitter = (stream) => {
    let buf = '';
    return {
      data: (chunk) => {
        buf += chunk.toString();
        const parts = buf.split('\n');
        buf = parts.pop();
        parts.forEach((l) => push(l, stream));
      },
      flush: () => buf && push(buf, stream),
    };
  };
  const out = splitter('stdout');
  const err = splitter('stderr');

  // detached — своя группа процессов, чтобы «Stop» убивал и дочерние cast
  const proc = spawn('bash', ['-c', program], { env, cwd: PROJECT_DIR, detached: true });
  run.proc = proc;
  proc.stdout.on('data', out.data);
  proc.stderr.on('data', err.data);
  proc.on('error', (e) => push(`spawn error: ${e.message}`, 'stderr'));
  proc.on('close', (code, signal) => {
    out.flush();
    err.flush();
    run.done = true;
    run.exitCode = code ?? (signal ? 130 : 1);
    if (signal) push(`::stopped::${signal}`, 'stderr');
    run.finishedAt = Date.now();
    run.proc = null;
    Promise.resolve(onDone?.(run.exitCode)).catch((e) => push(`after-run hook failed: ${e.message}`, 'stderr'));
  });

  runs.set(id, run);
  while (runs.size > KEEP_RUNS) runs.delete(runs.keys().next().value);
  return { id };
}

export function getRun(id, from = 0) {
  const run = runs.get(id);
  if (!run) throw new Error('Run not found');
  return {
    lines: run.lines.slice(from),
    next: run.lines.length,
    done: run.done,
    exitCode: run.exitCode,
    durationMs: (run.finishedAt ?? Date.now()) - run.startedAt,
  };
}

export function stopRun(id) {
  const run = runs.get(id);
  if (!run?.proc) return { ok: false };
  try {
    process.kill(-run.proc.pid, 'SIGTERM');
  } catch {
    run.proc.kill('SIGTERM');
  }
  return { ok: true };
}
