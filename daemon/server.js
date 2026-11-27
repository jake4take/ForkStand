import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { ForkManager } from './fork.js';
import { NETWORKS, networkByChainId } from './networks.js';
import { loadConfig, saveConfig } from './config.js';
import { loadCommands, describe } from './commands.js';
import { createContext } from './context.js';
import { loadScripts, saveScripts, startRun, getRun, stopRun } from './scripts.js';

const PORT = Number(process.env.DAEMON_PORT ?? 8590);
// Папка проекта — панель показывает её в команде запуска, когда daemon недоступен
const PROJECT_DIR = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const ANVIL_BASE_PORT = Number(process.env.ANVIL_PORT ?? 8545);

// Свой anvil на каждую сеть: mainnet :8545, hoodi :8546, optimism :8547, base :8548, arbitrum :8549, linea :8550
const forks = Object.fromEntries(
  Object.entries(NETWORKS).map(([network, n]) => [
    network,
    new ForkManager({ network, port: ANVIL_BASE_PORT + n.port, anvilBin: process.env.ANVIL_BIN ?? 'anvil' }),
  ]),
);
const running = () => Object.values(forks).filter((f) => f.state === 'running');

function forkOf(network) {
  const fork = forks[network];
  if (!fork) throw new Error(`Unknown network: ${network}`);
  return fork;
}

// chainId перехваченного URL: из ?chainId=, иначе спрашиваем сам RPC (eth_chainId), кешируем
const chainIdCache = new Map();
async function chainIdOfTarget(target) {
  let u;
  try {
    u = new URL(target);
  } catch {
    return null;
  }
  const fromQuery = u.searchParams.get('chainId');
  if (fromQuery) return Number(fromQuery);
  const key = u.origin + u.pathname;
  if (!chainIdCache.has(key)) {
    const probe = fetch(target, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      signal: AbortSignal.timeout(4000),
    })
      .then((r) => r.json())
      .then((j) => (j.result ? Number(j.result) : null))
      .catch(() => null);
    chainIdCache.set(key, probe);
    if ((await probe) === null) chainIdCache.delete(key); // не кешируем неудачу
  }
  return chainIdCache.get(key) ?? null;
}

function send(res, status, body, headers = {}) {
  const isString = typeof body === 'string';
  // CORS не отдаём: расширение (host_permissions) ходит в daemon без CORS, а сайтам доступ закрыт
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(isString ? body : JSON.stringify(body));
}

/**
 * Защита: daemon умеет запускать bash-скрипты, поэтому принимаем запросы только
 * - на 127.0.0.1/localhost (защита от DNS rebinding — чужой домен, указывающий на 127.0.0.1);
 * - от расширения (Origin chrome-extension://…) или без Origin (curl/локальные процессы).
 * Обычные сайты всегда шлют Origin http(s)://… и подделать его не могут.
 */
function rejectReason(req) {
  const host = (req.headers.host ?? '').toLowerCase();
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return `forbidden host ${host}`;
  const origin = req.headers.origin;
  if (origin && !origin.startsWith('chrome-extension://')) return `forbidden origin ${origin}`;
  return null;
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

function rpcError(body, message, code = -32603) {
  let id = null;
  try {
    const parsed = JSON.parse(body);
    id = Array.isArray(parsed) ? null : parsed.id ?? null;
  } catch {}
  return { jsonrpc: '2.0', id, error: { code, message } };
}

const json = (body) => JSON.parse(body || '{}');

const routes = {
  'GET /status': async () => {
    const statuses = await Promise.all(Object.entries(forks).map(async ([k, f]) => [k, await f.status()]));
    return { forks: Object.fromEntries(statuses), networks: NETWORKS, config: loadConfig(), projectDir: PROJECT_DIR };
  },

  'GET /config': async () => loadConfig(),
  'POST /config': async (body) => saveConfig(json(body)),

  'POST /fork/start': async (body) => {
    const { network, forkUrl, blockNumber } = json(body);
    const url = forkUrl || loadConfig().forkUrls[network];
    if (forkUrl) saveConfig({ forkUrls: { [network]: forkUrl } });
    return forkOf(network).start({ forkUrl: url, blockNumber });
  },
  // без network — остановить все
  'POST /fork/stop': async (body) => {
    const { network } = json(body);
    await Promise.all((network ? [forkOf(network)] : Object.values(forks)).map((f) => f.stop()));
    return { ok: true };
  },

  'GET /logs': async (_, url) => {
    const f = forkOf(url.searchParams.get('network') ?? 'mainnet');
    return { lines: f.logs, times: f.logTimes };
  },

  'POST /snapshots': async (body) => forkOf(json(body).network).snapshot(json(body).label),
  'POST /snapshots/revert': async (body) => forkOf(json(body).network).revert(json(body).id),
  'POST /snapshots/delete': async (body) => forkOf(json(body).network).removeSnapshot(json(body).id),

  'GET /commands': async () => (await loadCommands()).map(describe),

  // --- пользовательские скрипты (вкладка «Scripts») ---
  'GET /scripts': async () => loadScripts(),
  'POST /scripts': async (body) => saveScripts(json(body)),
  'POST /scripts/run': async (body) => {
    const { network, script, stepIds, myAddress, autoSnapshot } = json(body);
    const fork = forkOf(network);
    if (fork.state !== 'running') throw new Error(`${NETWORKS[network].label} fork is not running`);
    // Автоснапшоты (общая галочка с «Commands»): до запуска и после успешного завершения
    const steps = (script?.steps ?? []).filter((st) => !stepIds || stepIds.includes(st.id));
    const label = `${script?.name || 'script'}${stepIds && steps.length === 1 ? ` · ${steps[0].name || 'step'}` : ''}`;
    if (autoSnapshot) await fork.snapshot(`before: ${label}`);
    fork.note(`▶ script: ${label}`);
    const onDone = async (code) => {
      fork.note(code === 0 ? `✓ script done: ${label}` : `✕ script failed (exit ${code}): ${label}`);
      if (autoSnapshot && code === 0 && fork.state === 'running') await fork.snapshot(`after: ${label}`);
    };
    return startRun({ fork, script, stepIds, myAddress, onDone });
  },
  'GET /scripts/run': async (_, url) => getRun(url.searchParams.get('id'), Number(url.searchParams.get('from') ?? 0)),
  'POST /scripts/stop': async (body) => stopRun(json(body).id),

  // Произвольный JSON-RPC в anvil выбранной сети (консоль в панели)
  'POST /raw': async (body, url) => {
    const { method, params = [] } = json(body);
    if (!method || typeof method !== 'string') throw new Error('Method is not set');
    const fork = forkOf(url.searchParams.get('network') ?? 'mainnet');
    if (fork.state !== 'running') throw new Error(`${NETWORKS[fork.network].label} fork is not running`);
    return { result: await fork.rpc(method, Array.isArray(params) ? params : [params]) };
  },
};

const server = http.createServer(async (req, res) => {
  const reject = rejectReason(req);
  if (reject) return send(res, 403, { error: reject });
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === 'OPTIONS') return send(res, 204, '');

  try {
    // Прокси JSON-RPC на форк нужной сети. target — исходный URL, который перехватили на стенде.
    if (req.method === 'POST' && url.pathname === '/rpc') {
      const body = await readBody(req);
      const up = running();
      if (!up.length) {
        // Ни одного форка — не ломаем стенд, пусть запрос идёт в оригинальный RPC
        return send(res, 409, { passthrough: true, forkDown: true, reason: 'no fork is running' });
      }
      const target = url.searchParams.get('target');
      // candidates — сети, в чьи URL-паттерны попал запрос (решает расширение по спискам из ⚙ форков)
      const candidates = (url.searchParams.get('candidates') ?? '').split(',').filter((n) => forks[n]?.state === 'running');
      let fork;
      if (candidates.length === 1) {
        fork = forks[candidates[0]];
        // явный ?chainId= в URL важнее паттерна: не шлём запросы другой сети в чужой форк
        let explicit = null;
        try {
          explicit = new URL(target).searchParams.get('chainId');
        } catch {}
        if (explicit && Number(explicit) !== fork.chainId) {
          return send(res, 409, { passthrough: true, reason: `URL has chainId ${explicit}, but the ${NETWORKS[fork.network].label} fork is ${fork.chainId}` });
        }
      } else if (candidates.length > 1) {
        // URL подходит под паттерны нескольких сетей — выбираем по chainId (из ?chainId= или eth_chainId исходного RPC)
        const chainId = target ? await chainIdOfTarget(target) : null;
        const network = chainId != null ? networkByChainId(chainId) : null;
        if (!network || !candidates.includes(network)) {
          return send(res, 409, { passthrough: true, reason: `URL matches ${candidates.join(', ')}, but chainId ${chainId ?? '?'} belongs to none of them` });
        }
        fork = forks[network];
      } else {
        return send(res, 409, { passthrough: true, reason: 'URL does not match any running fork patterns' });
      }
      const upstream = await fetch(fork.rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      return send(res, upstream.status, await upstream.text(), {
        'x-fork-network': fork.network,
        'access-control-expose-headers': 'x-fork-network',
      });
    }

    const cmdMatch = req.method === 'POST' && url.pathname.match(/^\/commands\/([\w-]+)$/);
    if (cmdMatch) {
      const params = JSON.parse((await readBody(req)) || '{}');
      const cmd = (await loadCommands()).find((c) => c.name === cmdMatch[1]);
      if (!cmd) return send(res, 404, { error: `Command ${cmdMatch[1]} not found` });
      if (cmd.loadError) return send(res, 500, { error: `Command failed to load: ${cmd.loadError}` });
      const ctx = await createContext(forkOf(url.searchParams.get('network') ?? 'mainnet'));
      if (cmd.networks && !cmd.networks.includes(ctx.network)) {
        return send(res, 400, { error: `Command is not available on ${ctx.network}` });
      }
      // Автоснапшоты (галочка в панели): до и после команды, кроме команд только для чтения
      const fork = forkOf(ctx.network);
      const auto = url.searchParams.get('autoSnapshot') === '1' && !cmd.readonly;
      const label = `${cmd.title}${cmd.snapshotLabel ? ` (${cmd.snapshotLabel(params)})` : ''}`;
      if (auto) await fork.snapshot(`before: ${label}`);
      fork.note(`▶ command: ${label}`);
      let result;
      try {
        result = await cmd.run(ctx, params);
      } catch (e) {
        fork.note(`✕ command failed: ${label} — ${(e.shortMessage ?? e.message ?? '').split('\n')[0]}`);
        throw e;
      }
      fork.note(`✓ command done: ${label}`);
      if (auto) await fork.snapshot(`after: ${label}`);
      return send(res, 200, { result: result ?? 'ok' }, {});
    }

    const handler = routes[`${req.method} ${url.pathname}`];
    if (!handler) return send(res, 404, { error: 'not found' });
    send(res, 200, await handler(await readBody(req), url));
  } catch (e) {
    send(res, 500, { error: e.shortMessage ?? e.message });
  }
});

// BigInt в ответах команд
BigInt.prototype.toJSON = function () {
  return this.toString();
};

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use — is another fork-stand daemon running? Stop it or set DAEMON_PORT.`);
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`fork-stand daemon: http://127.0.0.1:${PORT}`);
  for (const f of Object.values(forks)) console.log(`  ${NETWORKS[f.network].label.padEnd(9)} anvil → ${f.rpcUrl}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await Promise.all(Object.values(forks).map((f) => f.stop()));
    process.exit(0);
  });
}
