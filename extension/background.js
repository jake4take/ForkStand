import { DEFAULT_PATTERNS, LEGACY_GLOBAL_DEFAULTS, globToRe } from './patterns.js';

const DEFAULTS = {
  enabled: true,
  daemonUrl: 'http://127.0.0.1:8590',
  // Сайты (хосты), на которых включён перехват. Пусто = нигде.
  sites: [],
  // URL-паттерны по сетям: POST на совпавший URL уходит в форк этой сети (если он запущен)
  patternsByNetwork: DEFAULT_PATTERNS,
  runningNetworks: [],
};
const LOG_LIMIT = 300;
const PREVIEW_LIMIT = 1500; // символов на params/result одного вызова

async function init() {
  const current = await chrome.storage.local.get(null);
  const next = { ...DEFAULTS, ...current };

  // Миграция с общего списка: свои (не дефолтные) паттерны переносим в Ethereum
  if (current.patterns && !current.patternsByNetwork) {
    const custom = current.patterns.filter((p) => !LEGACY_GLOBAL_DEFAULTS.includes(p));
    next.patternsByNetwork = { ...DEFAULT_PATTERNS, mainnet: [...DEFAULT_PATTERNS.mainnet, ...custom] };
    await chrome.storage.local.remove(['patterns', 'knownDefaultPatterns']);
    delete next.patterns;
    delete next.knownDefaultPatterns;
  }

  // Новые дефолтные паттерны докидываем в существующую установку (удалённые пользователем не возвращаем)
  const known = current.knownDefaultPatternsByNetwork ?? {};
  next.patternsByNetwork = { ...next.patternsByNetwork };
  for (const [net, defaults] of Object.entries(DEFAULT_PATTERNS)) {
    const list = next.patternsByNetwork[net] ?? [];
    const seen = known[net] ?? (current.patternsByNetwork ? defaults : []);
    next.patternsByNetwork[net] = [...list, ...defaults.filter((p) => !seen.includes(p) && !list.includes(p))];
  }
  next.knownDefaultPatternsByNetwork = DEFAULT_PATTERNS;

  await chrome.storage.local.set(next);
  chrome.action.setBadgeText({ text: '' }); // счётчик на иконке больше не используется — чистим остатки
  chrome.alarms.create('fork-status', { periodInMinutes: 0.5 });
  pollForkStatus();
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
}
chrome.runtime.onInstalled.addListener(init);
chrome.runtime.onStartup.addListener(init);

function methodsOf(body) {
  try {
    const parsed = JSON.parse(body);
    return (Array.isArray(parsed) ? parsed : [parsed]).map((r) => r.method).filter(Boolean);
  } catch {
    return [];
  }
}

const preview = (v) => {
  const text = typeof v === 'string' ? v : JSON.stringify(v);
  return text === undefined ? '' : text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT)}… (${text.length} chars)` : text;
};

/** Пары запрос → ответ по id для лога. */
function callsOf(reqText, resText) {
  try {
    const reqs = [JSON.parse(reqText)].flat();
    let res = [];
    try {
      res = [JSON.parse(resText)].flat();
    } catch {}
    const byId = new Map(res.map((r) => [r?.id, r]));
    return reqs.map((r) => {
      const out = byId.get(r.id);
      return {
        method: r.method,
        params: preview(r.params ?? []),
        result: out && 'result' in out ? preview(out.result) : undefined,
        error: out?.error ? preview(out.error.message ?? out.error) : undefined,
      };
    });
  } catch {
    return [{ method: '?', params: preview(reqText), result: preview(resText) }];
  }
}

// JSON-RPC ошибки приходят с HTTP 200 — достаём их, чтобы было видно в логе панели
function rpcErrorOf(text) {
  try {
    const parsed = JSON.parse(text);
    const errors = (Array.isArray(parsed) ? parsed : [parsed]).filter((r) => r?.error);
    // revert — нормальное поведение контрактов, ошибкой форка не считаем
    const real = errors.filter((r) => !/revert/i.test(r.error.message ?? ''));
    return real.length ? real.map((r) => r.error.message).join('; ').slice(0, 300) : undefined;
  } catch {
    return undefined;
  }
}

// Записи сериализуем через цепочку промисов, иначе параллельные запросы перетирают друг друга
let logQueue = Promise.resolve();
function record(entry, tabId) {
  logQueue = logQueue.then(() => writeLog(entry, tabId)).catch(() => {});
  return logQueue;
}

async function writeLog(entry, tabId) {
  const { log = [] } = await chrome.storage.session.get('log');
  log.unshift(entry);
  await chrome.storage.session.set({ log: log.slice(0, LOG_LIMIT) });
}


// Сети, в чьи паттерны попал URL (только запущенные форки)
async function candidateNetworks(url) {
  const { patternsByNetwork = {}, runningNetworks = [] } = await chrome.storage.local.get(['patternsByNetwork', 'runningNetworks']);
  return runningNetworks.filter((net) => (patternsByNetwork[net] ?? []).some((p) => globToRe(p).test(url)));
}

async function handleRpc({ url, body }, sender) {
  const { daemonUrl } = await chrome.storage.local.get('daemonUrl');
  const started = Date.now();
  const entry = { t: started, url, methods: methodsOf(body) };
  const candidates = await candidateNetworks(url);
  if (!candidates.length) {
    await record({ ...entry, passthrough: true, reason: 'URL does not match any running fork patterns', ms: 0 }, sender.tab?.id);
    return { passthrough: true };
  }
  try {
    const res = await fetch(`${daemonUrl}/rpc?target=${encodeURIComponent(url)}&candidates=${candidates.join(',')}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    const text = await res.text();
    if (res.status === 409) {
      let info = {};
      try {
        info = JSON.parse(text);
      } catch {}
      if (info.forkDown) setRunningNetworks([]);
      await record({ ...entry, passthrough: true, reason: info.reason, status: 409, ms: Date.now() - started }, sender.tab?.id);
      return { passthrough: true };
    }
    await record(
      {
        ...entry,
        network: res.headers.get('x-fork-network') ?? undefined,
        status: res.status,
        error: rpcErrorOf(text),
        ms: Date.now() - started,
        calls: callsOf(body, text),
      },
      sender.tab?.id,
    );
    return { status: res.status, body: text };
  } catch (e) {
    // daemon не запущен — значит и форка нет: пропускаем в оригинальный RPC
    setRunningNetworks([]);
    await record({ ...entry, passthrough: true, reason: `daemon is unreachable (${daemonUrl})`, ms: Date.now() - started }, sender.tab?.id);
    return { passthrough: true };
  }
}

// Фоновая проверка, чтобы forkRunning был актуален даже при закрытой панели
async function pollForkStatus() {
  const { daemonUrl } = await chrome.storage.local.get('daemonUrl');
  try {
    const res = await fetch(`${daemonUrl}/status`);
    const { forks } = await res.json();
    await setRunningNetworks(Object.keys(forks).filter((k) => forks[k].state === 'running'));
  } catch {
    await setRunningNetworks([]);
  }
}
chrome.alarms.onAlarm.addListener((a) => a.name === 'fork-status' && pollForkStatus());

// Форк поднялся (откуда угодно) → перехват по умолчанию включаем. Ручное выключение живёт до следующего старта.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.forkRunning?.newValue === true && changes.forkRunning.oldValue !== true) {
    chrome.storage.local.set({ enabled: true });
  }
});

// runningNetworks / forkRunning читает bridge.js: перехват активен только для URL запущенных форков
async function setRunningNetworks(list) {
  const { runningNetworks = [] } = await chrome.storage.local.get('runningNetworks');
  const next = [...list].sort();
  if (JSON.stringify([...runningNetworks].sort()) === JSON.stringify(next)) return;
  await chrome.storage.local.set({ runningNetworks: next, forkRunning: next.length > 0 });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'rpc') {
    handleRpc(msg, sender).then(sendResponse);
    return true;
  }
});
