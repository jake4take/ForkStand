import { netIcon, netBadge } from './icons.js';
import { initScripts, timeStamp } from './scripts-ui.js';

const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;

let daemonUrl = 'http://127.0.0.1:8590';
let networks = {};
let forksState = {}; // network → статус из daemon
let activeNetwork = null; // сеть для команд, снапшотов и логов anvil
let daemonOnline = null;
let prevUp = null; // запущенные сети в прошлом опросе статуса
const forkRows = {}; // network → DOM-элементы строки

// ---------- daemon API ----------
async function api(path, body) {
  const res = await fetch(daemonUrl + path, body === undefined
    ? {}
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

// Команда запуска daemon (путь к проекту daemon сообщает сам, панель запоминает его на случай, когда он недоступен)
let projectDir = null;
store.get('projectDir').then(({ projectDir: d }) => {
  if (d) projectDir = d;
  renderStartCmd();
});
const startCommand = () => `cd "${projectDir ?? '<fork-stand-tool folder>'}" && npm start`;
function renderStartCmd() {
  $('start-cmd').textContent = startCommand();
}
$('start-cmd-copy').onclick = async () => {
  await navigator.clipboard.writeText(startCommand());
  $('start-cmd-copy').textContent = 'Copied ✓';
  setTimeout(() => ($('start-cmd-copy').textContent = 'Copy'), 1500);
};

function setDaemon(ok) {
  // подсказка «Daemon is not running» стоит в блоке Forks — раскрываем его, чтобы её было видно
  if (!ok && $('daemon-offline').hidden) $('block-fork').open = true;
  $('daemon-offline').hidden = ok;
  const el = $('daemon-status');
  el.textContent = ok ? 'daemon ✓' : 'daemon offline';
  el.className = `pill ${ok ? 'ok' : 'err'}`;
  el.title = ok ? daemonUrl : `Run: npm start in the fork-stand-tool folder (${daemonUrl})`;
}

// ---------- forks ----------
function copyable(text) {
  const c = document.createElement('code');
  c.textContent = text;
  c.title = 'Copy';
  c.onclick = () => navigator.clipboard.writeText(text);
  return c;
}

// Строки строим один раз, дальше только обновляем — иначе поллинг раз в 2с сбивал бы ввод в полях
function buildForkRows(forkUrls) {
  $('fork-list').replaceChildren(
    ...Object.entries(networks).map(([net, n]) => {
      const root = el('div', 'fork-row');
      const meta = el('span', 'fork-meta');
      const chevron = el('span', 'fork-chevron', '▸');
      const btn = el('button', 'fork-btn');
      const head = el('div', 'fork-head');
      head.append(chevron, netIcon(net, 16), el('span', 'fork-name', n.label), meta, btn);
      head.tabIndex = 0;
      head.setAttribute('role', 'button');
      head.title = 'Fork URL, block, info, intercepted URLs';

      const wallet = el('div', 'fork-wallet');
      const error = el('div', 'fork-error');
      const warning = el('div', 'fork-warning');
      const settings = el('div', 'fork-settings');
      settings.hidden = true;
      const url = Object.assign(el('input'), { type: 'text', spellcheck: false, value: forkUrls[net] ?? '' });
      const block = Object.assign(el('input'), { type: 'text', placeholder: 'latest', inputMode: 'numeric' });
      const urlLabel = el('label', null, 'Fork URL (where to fork from)');
      addRequiredStar(urlLabel);
      urlLabel.append(url);
      const blockLabel = el('label', null, 'Block (empty = latest)');
      blockLabel.append(block);
      const info = el('button', 'info-btn', 'Fork info');
      info.onclick = async () => {
        info.disabled = true;
        const title = `Fork info · ${n.label}`;
        showOutput(settings, { net, title, pending: true, after: actions });
        try {
          const { result } = await api(`/commands/fork-info?network=${net}`, {});
          showOutput(settings, { net, title, body: result, after: actions });
        } catch (e) {
          showOutput(settings, { net, title, body: e.message, error: true, after: actions });
        } finally {
          info.disabled = forksState[net]?.state !== 'running';
        }
      };
      const actions = el('div', 'row fork-actions');
      actions.append(info);

      // Перехватываемые URL этой сети
      // Внутренний сворачиваемый блок: заголовок + список + поле добавления (состояние — на сеть)
      const patBlock = el('details', 'inner-block');
      const patSummary = el('summary', 'inner-summary');
      const patTitle = el('span', 'inner-title', 'Intercepted URLs');
      const patHint = el('span', 'muted inner-hint', 'POST, * = wildcard');
      patSummary.append(el('span', 'fork-chevron', '▸'), patTitle, patHint);
      const patKey = `patternsOpen:${net}`;
      try {
        patBlock.open = localStorage.getItem(patKey) === '1';
      } catch {}
      patBlock.addEventListener('toggle', () => {
        try {
          localStorage.setItem(patKey, patBlock.open ? '1' : '0');
        } catch {}
      });
      const patList = el('ul', 'list');
      const patInput = Object.assign(el('input', 'grow'), { type: 'text', spellcheck: false, placeholder: '*://rpc.example.com/*' });
      const patAdd = el('button', null, '+');
      const patRow = el('div', 'row');
      patRow.append(patInput, patAdd);
      const addPattern = () => {
        const v = patInput.value.trim();
        if (!requireValue(patInput)) return;
        updatePatterns(net, (l) => (l.includes(v) ? l : [...l, v]));
        patInput.value = '';
      };
      patAdd.onclick = addPattern;
      patInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') addPattern();
      });
      const patBody = el('div', 'inner-body');
      patBody.append(patList, patRow);
      patBlock.append(patSummary, patBody);
      settings.append(urlLabel, blockLabel, actions, patBlock);

      url.onchange = () => api('/config', { forkUrls: { [net]: url.value.trim() } }).catch(() => {});
      // строка раскрывается кликом по ней (кроме кнопки «Поднять/Стоп» и копируемых значений)
      const toggle = () => {
        settings.hidden = !settings.hidden;
        root.classList.toggle('open', !settings.hidden);
      };
      head.onclick = (e) => {
        if (e.target.closest('button, code, input, a')) return;
        toggle();
      };
      head.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === head) {
          e.preventDefault();
          toggle();
        }
      });
      btn.onclick = () => (forksState[net]?.state === 'running' ? stopFork(net) : startFork(net));

      root.append(head, wallet, error, warning, settings);
      forkRows[net] = { root, meta, btn, wallet, error, warning, url, block, info, patTitle, patList };
      return root;
    }),
  );
}

function renderForkRow(net, f) {
  const r = forkRows[net];
  if (!r) return;
  r.root.dataset.state = f.state;
  r.meta.textContent =
    f.state === 'running' ? `block ${f.blockNumber ?? '?'}` : { starting: 'starting…', error: 'error' }[f.state] ?? '';
  r.btn.textContent = f.state === 'running' ? 'Stop' : f.state === 'starting' ? '…' : 'Start';
  r.btn.className = `fork-btn${f.state === 'running' ? ' stop-btn' : ' primary'}`;
  r.btn.disabled = f.state === 'starting';
  r.info.disabled = f.state !== 'running';
  r.info.title = f.state === 'running' ? '' : 'Fork is not running';
  r.wallet.hidden = f.state !== 'running';
  if (f.state === 'running') r.wallet.replaceChildren('RPC ', copyable(f.rpcUrl), ' chainId ', copyable(String(f.chainId)));
  r.error.hidden = !f.error;
  r.error.textContent = f.error ?? '';
  r.warning.hidden = !f.warning || f.state !== 'running';
  r.warning.textContent = f.warning ? `⚠ ${f.warning}` : '';
}

async function updatePatterns(net, fn) {
  const { patternsByNetwork = {} } = await store.get('patternsByNetwork');
  await store.set({ patternsByNetwork: { ...patternsByNetwork, [net]: fn(patternsByNetwork[net] ?? []) } });
}

function renderPatterns(patternsByNetwork = {}) {
  for (const [net, r] of Object.entries(forkRows)) {
    const list = patternsByNetwork[net] ?? [];
    r.patTitle.textContent = `Intercepted URLs (${list.length})`;
    renderList(r.patList, list, (i) => updatePatterns(net, (l) => l.filter((_, j) => j !== i)));
  }
}

async function startFork(net) {
  const r = forkRows[net];
  if (!r.url.value.trim()) {
    // раскрыть строку, чтобы было видно подсвеченное поле
    r.root.querySelector('.fork-settings').hidden = false;
    r.root.classList.add('open');
    flagInvalid(r.url);
    r.url.focus();
    return;
  }
  renderForkRow(net, { state: 'starting' });
  try {
    await api('/fork/start', { network: net, forkUrl: r.url.value.trim(), blockNumber: r.block.value.trim() || undefined });
    // (пере)запуск — новый старт: перехват включаем, даже если его выключали вручную
    store.set({ enabled: true });
    if (forksState[activeNetwork]?.state !== 'running') setActiveNetwork(net);
  } catch (e) {
    renderForkRow(net, { state: 'error', error: e.message });
  }
  refreshStatus();
}

async function stopFork(net) {
  await api('/fork/stop', { network: net }).catch(() => {});
  refreshStatus();
}

function renderActiveNetworkOptions() {
  const sel = $('active-network');
  if (sel.options.length !== Object.keys(networks).length) {
    sel.replaceChildren(...Object.entries(networks).map(([k, n]) => new Option(n.label, k)));
  }
  for (const opt of sel.options) {
    opt.textContent = `${forksState[opt.value]?.state === 'running' ? '●' : '○'} ${networks[opt.value].label}`;
  }
  sel.value = activeNetwork;
  // вкладка Scripts использует ту же сеть
  const sel2 = $('scripts-network');
  sel2.replaceChildren(...[...sel.options].map((o) => new Option(o.textContent, o.value)));
  sel2.value = activeNetwork;
}
$('scripts-network').onchange = () => setActiveNetwork($('scripts-network').value);

// ---------- сеть логов anvil (отдельно от сети команд) ----------
let logsNetwork = null;
let prevUpLogs = null;

function setLogsNetwork(net) {
  if (net === logsNetwork) return;
  logsNetwork = net;
  store.set({ logsNetwork: net });
  $('logs-network').value = net;
  $('logs-network-icon').replaceChildren(netIcon(net, 18));
  $('fork-logs').textContent = '';
  delete $('fork-logs').dataset.key;
}
$('logs-network').onchange = () => {
  setLogsNetwork($('logs-network').value);
  refreshStatus(); // сразу подтянуть лог выбранной сети, не дожидаясь опроса
};

function renderLogsNetworkOptions() {
  const sel = $('logs-network');
  if (sel.options.length !== Object.keys(networks).length) {
    sel.replaceChildren(...Object.entries(networks).map(([k, n]) => new Option(n.label, k)));
  }
  for (const opt of sel.options) {
    opt.textContent = `${forksState[opt.value]?.state === 'running' ? '●' : '○'} ${networks[opt.value].label}`;
  }
  sel.value = logsNetwork;
}

function setActiveNetwork(net) {
  if (net === activeNetwork) return;
  activeNetwork = net;
  store.set({ activeNetwork: net });
  $('active-network').value = net;
  $('active-network-icon').replaceChildren(netIcon(net, 18));
  $('scripts-network-icon').replaceChildren(netIcon(net, 18));
  if ($('scripts-network').options.length) $('scripts-network').value = net;
  renderScriptVars();
  snapshotsKey = null;
  renderSnapshots(forksState[net] ?? { state: 'idle' });
  loadCommands();
}
$('active-network').onchange = () => setActiveNetwork($('active-network').value);

// Убирает из лога anvil упавшие eth_call с «execution reverted» (пробные вызовы кошелька и dapp).
// Строки параллельных запросов могут перемешиваться, поэтому смотрим на пары Request → Error, а не на блоки целиком.
function hideReverts(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.text === 'RPC request failed:') continue;
    if (line.text.trim().startsWith('Request: EthCall') && /execution reverted/.test(lines[i + 1]?.text ?? '')) {
      i += 1;
      continue;
    }
    out.push(line);
  }
  return out;
}

// Раскраска лога anvil по смыслу строк; ключи в URL маскируем (удобно при показе экрана)
const maskKeys = (t) => t.replace(/([A-Za-z0-9_-]{6})[A-Za-z0-9_-]{16,}/g, '$1…');
const logTime = (t) => (t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
const logTitle = (t) => (t ? new Date(t).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' }) : '');
function renderAnvilLines(lines) {
  let prevTime = null;
  return lines
    .map(({ text: l, t }) => {
      let cls = '';
      if (/^\s*(eth|anvil|evm|net|web3|debug|ots|txpool)_\w+\s*$/.test(l)) cls = 't-method';
      else if (/^\s*(Transaction|Contract created|Gas used|Block Number|Block Hash|Block Time):/.test(l)) cls = 't-tx';
      else if (/execution reverted/i.test(l)) cls = 't-revert';
      else if (/error|failed|panic|exited/i.test(l)) cls = 't-err';
      else if (/^\[fork-stand\] [▶✓✕]/.test(l)) cls = 't-action';
      else if (/^\[fork-stand\]/.test(l)) cls = 't-note';
      else if (/^\$ /.test(l)) cls = 't-cmd';
      else if (/^\s*Request:|^RPC request failed/.test(l)) cls = 't-muted';
      let html = esc(cls === 't-cmd' ? maskKeys(l) : l);
      if (cls === 't-tx' || cls === 't-note') html = html.replace(/0x[0-9a-fA-F]+/g, (m) => `<span class="t-hex">${m}</span>`);
      // время слева; одинаковое подряд — приглушено, чтобы не рябило
      const time = logTime(t);
      const ts = `<span class="t-ts${time === prevTime ? ' same' : ''}" title="${logTitle(t)}">${time}</span>`;
      prevTime = time;
      return `<div class="log-line ${cls}">${ts}<span class="log-text">${html || '&nbsp;'}</span></div>`;
    })
    .join('');
}

async function refreshStatus() {
  try {
    const s = await api('/status');
    setDaemon(true);
    if (s.projectDir && s.projectDir !== projectDir) {
      projectDir = s.projectDir;
      store.set({ projectDir });
      renderStartCmd();
    }
    if (daemonOnline !== true) {
      if (daemonOnline === false) loadCommands();
      syncWatchAddress();
      if (currentPage === 2) setTimeout(() => scriptsUi.load()); // панель открылась сразу на вкладке Scripts
    }
    daemonOnline = true;
    if (!Object.keys(networks).length) {
      networks = s.networks;
      buildForkRows(s.config.forkUrls);
      renderLog(); // перерисовать лог с человекочитаемыми названиями сетей
      renderPatterns((await store.get('patternsByNetwork')).patternsByNetwork);
      const { activeNetwork: saved, logsNetwork: savedLogs } = await store.get(['activeNetwork', 'logsNetwork']);
      setActiveNetwork(saved && networks[saved] ? saved : Object.keys(networks)[0]);
      logsNetwork = null;
      setLogsNetwork(savedLogs && networks[savedLogs] ? savedLogs : Object.keys(networks)[0]);
    }
    forksState = s.forks;
    for (const [net, r] of Object.entries(forkRows)) {
      if (document.activeElement !== r.url && s.config.forkUrls[net]) r.url.value = s.config.forkUrls[net];
    }
    for (const [net, f] of Object.entries(forksState)) renderForkRow(net, f);
    const up = Object.keys(forksState).filter((k) => forksState[k].state === 'running');
    $('forks-summary').replaceChildren(
      ...(up.length ? ['· running: ', ...up.flatMap((k, i) => [...(i ? [', '] : []), netBadge(k, networks[k].label)])] : []),
    );
    // Автопереключение сети — только если выбранный форк только что остановился (был запущен в прошлом опросе),
    // или при открытии панели, когда сохранённая сеть не запущена. Ручной выбор не запущенной сети не трогаем.
    const justStopped = prevUp !== null && prevUp.includes(activeNetwork) && !up.includes(activeNetwork);
    const firstPoll = prevUp === null && !up.includes(activeNetwork);
    if ((justStopped || firstPoll) && up.length) setActiveNetwork(up[0]);
    prevUp = up;
    const logsStopped = prevUpLogs !== null && prevUpLogs.includes(logsNetwork) && !up.includes(logsNetwork);
    const logsFirst = prevUpLogs === null && !up.includes(logsNetwork);
    prevUpLogs = up;
    if ((logsStopped || logsFirst) && up.length) setLogsNetwork(up[0]);
    renderActiveNetworkOptions();
    renderLogsNetworkOptions();
    setRunningNetworks(up); // переход в running включает перехват (см. background.js)
    renderSnapshots(forksState[activeNetwork]);
    updateCommandButtons();
    if ($('fork-logs-details').open) {
      const { lines, times = [] } = await api(`/logs?network=${logsNetwork}`);
      const box = $('fork-logs');
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 20;
      const entries = lines.map((text, i) => ({ text, t: times[i] }));
      let shown = $('fork-logs-hide-reverts').checked ? hideReverts(entries) : entries;
      // «only my actions»: команды, скрипты, снапшоты и откаты из панели (строки-маркеры daemon)
      if ($('fork-logs-only-mine').checked) shown = shown.filter((e) => /^\[fork-stand\] [▶✓✕📸↺]/u.test(e.text));
      shown = shown.slice(-300);
      const key = shown.map((e) => `${e.t}|${e.text}`).join('\n');
      if (box.dataset.key !== key) {
        box.dataset.key = key;
        box.innerHTML =
          shown.length || !$('fork-logs-only-mine').checked
            ? renderAnvilLines(shown)
            : '<div class="t-muted">No commands, scripts or snapshots on this fork yet</div>';
        if (atBottom) box.scrollTop = box.scrollHeight;
      }
    }
  } catch {
    setDaemon(false);
    daemonOnline = false;
    setRunningNetworks([]);
  }
}

// runningNetworks читают bridge.js и background: перехватываются только URL запущенных форков
let runningCache = null;
function setRunningNetworks(list) {
  const key = [...list].sort().join(',');
  if (runningCache === key) return;
  runningCache = key;
  store.set({ runningNetworks: key ? key.split(',') : [], forkRunning: list.length > 0 });
}

// ---------- тема ----------
const THEMES = { auto: { icon: '◐', title: 'Theme: system' }, light: { icon: '☀', title: 'Theme: light' }, dark: { icon: '☾', title: 'Theme: dark' } };
function applyTheme(theme) {
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  $('theme-toggle').textContent = THEMES[theme].icon;
  $('theme-toggle').title = `${THEMES[theme].title} (click to switch)`;
  try {
    localStorage.setItem('theme', theme);
  } catch {}
}
let currentTheme = 'auto';
try {
  currentTheme = localStorage.getItem('theme') || 'auto';
} catch {}
applyTheme(currentTheme);
$('theme-toggle').onclick = () => {
  const order = ['auto', 'light', 'dark'];
  currentTheme = order[(order.indexOf(currentTheme) + 1) % order.length];
  applyTheme(currentTheme);
};
// ---------- палитра ----------
const PALETTES = { sunset: { icon: '🌅', title: 'Palette: Sunset' }, cy: { icon: '🌿', title: 'Palette: Cyan–Yellow' } };
function applyPalette(palette) {
  if (palette === 'sunset') delete document.documentElement.dataset.palette;
  else document.documentElement.dataset.palette = palette;
  $('palette-toggle').textContent = PALETTES[palette].icon;
  $('palette-toggle').title = `${PALETTES[palette].title} (click to switch)`;
  try {
    localStorage.setItem('palette', palette);
  } catch {}
}
let currentPalette = 'sunset';
try {
  currentPalette = localStorage.getItem('palette') || 'sunset';
} catch {}
if (!PALETTES[currentPalette]) currentPalette = 'sunset';
applyPalette(currentPalette);
$('palette-toggle').onclick = () => {
  const order = Object.keys(PALETTES);
  currentPalette = order[(order.indexOf(currentPalette) + 1) % order.length];
  applyPalette(currentPalette);
};

// панель и вкладка с панелью — синхронизируем выбор между ними
window.addEventListener('storage', (e) => {
  if (e.key === 'theme' && e.newValue) {
    currentTheme = e.newValue;
    applyTheme(currentTheme);
  }
  if (e.key === 'palette' && e.newValue && PALETTES[e.newValue]) {
    currentPalette = e.newValue;
    applyPalette(currentPalette);
  }
});

// «Открыть во вкладке»: уже открытую вкладку панели выводим вперёд, а боковую панель закрываем
$('open-tab').onclick = async () => {
  const url = chrome.runtime.getURL('panel/panel.html?tab=1');
  // query({ url }) не принимает схему chrome-extension:// — фильтруем сами
  const existing = (await chrome.tabs.query({})).find((t) => t.url === url);
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else await chrome.tabs.create({ url });
  window.close(); // в side panel закрывает саму панель
};
if (new URLSearchParams(location.search).has('tab')) $('open-tab').hidden = true;
$('fork-logs-details').addEventListener('toggle', refreshStatus);
$('fork-logs-hide-reverts').addEventListener('change', () => {
  store.set({ hideReverts: $('fork-logs-hide-reverts').checked });
  refreshStatus();
});
store.get('hideReverts').then(({ hideReverts }) => ($('fork-logs-hide-reverts').checked = !!hideReverts));
store.get('logsOnlyMine').then(({ logsOnlyMine }) => ($('fork-logs-only-mine').checked = !!logsOnlyMine));
$('fork-logs-only-mine').addEventListener('change', () => {
  store.set({ logsOnlyMine: $('fork-logs-only-mine').checked });
  refreshStatus();
});


// ---------- snapshots ----------
let snapshotsKey = null;

// Кнопки команд (Run / Save / Delete / My balances) работают только при запущенном форке выбранной сети
function updateCommandButtons() {
  const running = forksState[activeNetwork]?.state === 'running';
  renderNetworkWarning();
  const hint = running ? '' : `Start the ${networks[activeNetwork]?.label ?? activeNetwork} fork first`;
  document.querySelectorAll('#commands form button.primary, #commands .action-btn, #my-balances, #scripts-root .script-run').forEach((b) => {
    if (b.dataset.busy) return; // команда выполняется — не трогаем
    b.disabled = !running;
    b.title = hint;
  });
}

// Красная подсказка под выбором сети, если форк не запущен
function renderNetworkWarning() {
  renderNetworkWarningInto($('network-warning'));
  renderNetworkWarningInto($('scripts-network-warning'));
  renderScriptVars();
}

// Список встроенных переменных скриптов с текущими значениями (по выбранной сети)
let scriptVarsKey = null;
function renderScriptVars() {
  const f = forksState[activeNetwork] ?? {};
  const vars = [
    ['RPC', f.rpcUrl, 'fork RPC'],
    ['ETH_RPC_URL', f.rpcUrl, 'same, read by cast'],
    ['CHAIN_ID', f.chainId != null ? String(f.chainId) : null, ''],
    ['NETWORK', activeNetwork, ''],
    ['MY_ADDRESS', $('my-address').value.trim(), 'from “My address”'],
  ];
  const label = networks[activeNetwork]?.label ?? activeNetwork ?? '';
  const key = JSON.stringify([vars, label]);
  if (key === scriptVarsKey) return;
  scriptVarsKey = key;
  $('scripts-vars-net').replaceChildren(...(activeNetwork ? [netIcon(activeNetwork, 13), label] : []));
  $('scripts-vars-list').replaceChildren(
    ...vars.map(([name, value, hint]) => {
      const row = document.createElement('div');
      row.className = 'env-row';
      const n = Object.assign(document.createElement('span'), { className: 'env-name', textContent: `$${name}` });
      const v = document.createElement('span');
      v.className = `env-value${value ? '' : ' empty'}`;
      v.textContent = value || 'not set';
      if (value) {
        v.title = 'Click to copy';
        v.onclick = () => {
          navigator.clipboard.writeText(value);
          v.classList.add('copied');
          setTimeout(() => v.classList.toggle('copied', false), 700);
        };
      }
      row.append(n, v);
      if (hint) row.append(Object.assign(document.createElement('span'), { className: 'env-hint', textContent: `# ${hint}` }));
      return row;
    }),
  );
}
{
  // свёрнутость блока запоминается
  const card = $('scripts-vars');
  const apply = (open) => {
    card.classList.toggle('collapsed', !open);
    $('scripts-vars-toggle').setAttribute('aria-expanded', String(open));
  };
  let open = true;
  try { open = localStorage.getItem('scriptsVarsOpen') !== '0'; } catch {}
  apply(open);
  $('scripts-vars-toggle').onclick = () => {
    open = !open;
    apply(open);
    try { localStorage.setItem('scriptsVarsOpen', open ? '1' : '0'); } catch {}
  };
}
function renderNetworkWarningInto(w) {
  const f = forksState[activeNetwork];
  const label = networks[activeNetwork]?.label ?? activeNetwork;
  if (!activeNetwork || !daemonOnline || f?.state === 'running') {
    w.hidden = true;
    return;
  }
  w.hidden = false;
  if (f?.state === 'starting') {
    w.replaceChildren(`${label} fork is starting…`);
    return;
  }
  w.replaceChildren(`${label} fork is not running`);
}

function renderSnapshots(f = { state: 'idle' }) {
  const running = f.state === 'running';
  $('snapshot-create').disabled = !running;
  const snaps = running ? f.snapshots ?? [] : [];
  $('snapshot-count').textContent = snaps.length ? `(${snaps.length})` : '';
  const key = JSON.stringify(snaps);
  if (key === snapshotsKey) return; // не перерисовываем каждые 2с без изменений
  snapshotsKey = key;
  // новые сверху: откатываются обычно к последнему
  $('snapshot-list').replaceChildren(
    ...[...snaps].reverse().map((snap) => {
      const row = el('div', 'snap-row');
      const btn = el('button', 'snap-btn');
      btn.title = `${snap.label ? `${snap.label}\n` : ''}Revert to this snapshot. Later snapshots will be removed`;
      btn.append(
        el('span', 'sid', `Snapshot ${snap.id}`),
        el('span', 'label', snap.label ?? ''),
        el('span', 'meta', `${new Date(snap.createdAt).toLocaleTimeString('en-GB', { hour12: false })} · block ${snap.block}`),
      );
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const { block, resnapshot } = await api('/snapshots/revert', { network: activeNetwork, id: snap.id });
          showOutput(document.querySelector('.snapshots'), { net: activeNetwork, title: `Revert to ${snap.id}${snap.label ? ` · ${snap.label}` : ''}`, body: `Reverted, current block ${block}.\nRestore point re-created: ${resnapshot} — you can revert to it again.` });
        } catch (e) {
          showOutput(document.querySelector('.snapshots'), { net: activeNetwork, title: `Revert to ${snap.id}`, body: e.message, error: true });
        }
        refreshStatus();
      };
      const del = el('button', 'snap-del', '✕');
      del.title = 'Remove from list (fork state is not changed)';
      del.onclick = async () => {
        del.disabled = true;
        await api('/snapshots/delete', { network: activeNetwork, id: snap.id }).catch((e) => showOutput(document.querySelector('.snapshots'), { net: activeNetwork, title: 'Remove snapshot', body: e.message, error: true }));
        refreshStatus();
      };
      row.append(btn, del);
      return row;
    }),
  );
}

async function createSnapshot() {
  $('snapshot-create').disabled = true;
  try {
    const snap = await api('/snapshots', { network: activeNetwork, label: $('snapshot-label').value });
    $('snapshot-label').value = '';
    showOutput(document.querySelector('.snapshots'), { net: activeNetwork, title: 'Snapshot taken', body: { id: snap.id, label: snap.label, block: snap.block } });
  } catch (e) {
    showOutput(document.querySelector('.snapshots'), { net: activeNetwork, title: 'Snapshot', body: e.message, error: true });
  }
  refreshStatus();
}
$('snapshot-create').onclick = createSnapshot;
// список снапшотов сворачивается по клику на заголовок «Snapshots» (состояние запоминается)
function setSnapshotsCollapsed(collapsed) {
  document.querySelector('.snapshots').classList.toggle('collapsed', collapsed);
  $('snapshots-toggle').classList.toggle('open', !collapsed);
  try {
    localStorage.setItem('snapshotsCollapsed', collapsed ? '1' : '0');
  } catch {}
}
$('snapshots-toggle').onclick = () => setSnapshotsCollapsed(!document.querySelector('.snapshots').classList.contains('collapsed'));
try {
  setSnapshotsCollapsed(localStorage.getItem('snapshotsCollapsed') === '1');
} catch {
  setSnapshotsCollapsed(false);
}
// галочка автоснапшотов запоминается
// Одна настройка автоснапшотов на «Commands» и «Scripts» — две галочки синхронны
store.get('autoSnapshots').then(({ autoSnapshots }) => {
  $('auto-snapshots').checked = $('scripts-auto-snapshot').checked = !!autoSnapshots;
});
for (const id of ['auto-snapshots', 'scripts-auto-snapshot']) {
  $(id).onchange = () => {
    const on = $(id).checked;
    $('auto-snapshots').checked = $('scripts-auto-snapshot').checked = on;
    store.set({ autoSnapshots: on });
  };
}
$('snapshot-label').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') createSnapshot();
});

// ---------- interception settings ----------
function renderList(ul, items, onRemove) {
  ul.replaceChildren();
  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'empty';
    ul.append(li);
    return;
  }
  items.forEach((item, i) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = item;
    const del = document.createElement('button');
    del.textContent = '✕';
    del.title = 'Remove';
    del.onclick = () => onRemove(i);
    li.append(span, del);
    ul.append(li);
  });
}

async function renderSettings() {
  const s = await store.get(['enabled', 'forkRunning', 'sites', 'patternsByNetwork', 'myAddress']);
  $('enabled').checked = !!s.enabled;
  const forkUp = !!s.forkRunning;
  $('enabled').disabled = !forkUp;
  $('enabled').closest('.toggle').classList.toggle('inactive', !forkUp);
  $('enabled-warning').hidden = forkUp && !!s.enabled;
  $('enabled-warning').textContent = !forkUp
    ? 'No fork is running — interception is inactive, the stand uses real RPCs.'
    : 'Interception is off — the stand uses real RPCs.';
  renderList($('sites'), s.sites ?? [], (i) => updateList('sites', (l) => l.filter((_, j) => j !== i)));
  renderPatterns(s.patternsByNetwork);
  if (document.activeElement !== $('my-address')) $('my-address').value = s.myAddress ?? '';
}

async function updateList(key, fn) {
  const { [key]: list = [] } = await store.get(key);
  await store.set({ [key]: fn(list) });
}

function addTo(key, inputId) {
  let value = $(inputId).value.trim();
  // сайт хранится как хост (с портом, если указан): «http://localhost:3000/path» → «localhost:3000»
  if (key === 'sites') value = value.replace(/^[a-z*]+:\/\//i, '').replace(/\/.*$/, '');
  if (!requireValue($(inputId))) return;
  updateList(key, (l) => (l.includes(value) ? l : [...l, value]));
  $(inputId).value = '';
}

$('enabled').onchange = () => store.set({ enabled: $('enabled').checked });
$('site-add').onclick = () => addTo('sites', 'site-input');
$('site-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') addTo('sites', 'site-input');
});
// «Текущий сайт» — последняя открытая http(s)-вкладка (панель может сама быть открыта во вкладке)
$('site-add-current').onclick = async () => {
  const tabs = (await chrome.tabs.query({})).filter((t) => /^https?:/.test(t.url ?? ''));
  tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  if (!tabs[0]) return;
  const host = new URL(tabs[0].url).hostname;
  updateList('sites', (l) => (l.includes(host) ? l : [...l, host]));
};
// «Мой адрес» отдаём daemon: он следит, чтобы nonce этого адреса не откатывался при рестарте/revert
async function syncWatchAddress() {
  const addr = $('my-address').value.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(addr)) await api('/config', { watchAddresses: [addr] }).catch(() => {});
}
// «Мои балансы» — ETH и токены выбранной сети для «Моего адреса», вывод прямо под кнопкой
$('my-balances').onclick = async () => {
  const block = $('my-address-block');
  const net = activeNetwork;
  const title = `My balances · ${networks[net]?.label ?? net}`;
  const address = $('my-address').value.trim();
  if (!address) {
    showOutput(block, { net, title, body: 'Set “My address” first', error: true });
    return;
  }
  $('my-balances').disabled = true;
  $('my-balances').dataset.busy = '1';
  showOutput(block, { net, title, pending: true });
  try {
    const { result } = await api(`/commands/balances?network=${net}`, { address });
    showOutput(block, { net, title, body: result });
  } catch (e) {
    showOutput(block, { net, title, body: e.message, error: true });
  } finally {
    delete $('my-balances').dataset.busy;
    updateCommandButtons();
  }
};

$('my-address').onchange = () => {
  renderScriptVars();
  store.set({ myAddress: $('my-address').value.trim() });
  syncWatchAddress();
};

// ---------- request log ----------
const openLogEntries = new Set(); // раскрытые записи переживают перерисовку

function fmtTime(t) {
  const d = new Date(t);
  return `${d.toLocaleTimeString('en-GB', { hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function summarizeMethods(methods) {
  const counts = new Map();
  for (const m of methods) counts.set(m, (counts.get(m) ?? 0) + 1);
  return [...counts].map(([m, n]) => (n > 1 ? `${m} ×${n}` : m)).join(', ') || '?';
}

function renderLogEntry(e) {
  const key = `${e.t}-${e.url}-${e.methods.join()}`;
  const details = el('details', 'req');
  details.open = openLogEntries.has(key);
  details.ontoggle = () => (details.open ? openLogEntries.add(key) : openLogEntries.delete(key));

  const isErr = !e.passthrough && (e.status !== 200 || e.error);
  const summary = el('summary');
  summary.append(
    el('span', 'time', fmtTime(e.t)),
    el('span', `st ${e.passthrough ? 's-pass' : isErr ? 's-err' : 's-ok'}`, e.passthrough ? 'pass' : String(e.status || 'ERR')),
    el('span', `ms${e.ms > 1000 ? ' slow' : ''}`, `${e.ms ?? '?'}ms`),
    (() => {
      const tag = el('span', 'net');
      if (e.network) tag.append(netBadge(e.network, networks[e.network]?.label ?? e.network));
      return tag;
    })(),
    el('span', 'methods', summarizeMethods(e.methods)),
  );
  summary.title = e.url;
  details.append(summary);

  // Тело рисуем лениво — только для раскрытых записей
  const fill = () => {
    if (details.querySelector('.body')) return;
    const body = el('div', 'body');
    body.append(el('div', 'url', e.url));
    if (e.passthrough) body.append(el('div', 'in', `Passed through to the original RPC: ${e.reason ?? 'chainId does not match the fork'}`));
    if (e.error && !e.calls?.some((c) => c.error)) body.append(el('div', 'err', e.error));
    for (const c of e.calls ?? []) {
      const call = el('div', 'call');
      const inp = el('div', 'in');
      inp.innerHTML = `<span class="t-muted">→</span> ${hl(c.params)}`;
      call.append(el('div', 'm', c.method), inp);
      if (c.error !== undefined) {
        const er = el('div', 'err');
        er.innerHTML = `<span class="t-err">✕ ${esc(c.error)}</span>`;
        call.append(er);
      } else if (c.result !== undefined) {
        const out = el('div', 'out');
        out.innerHTML = `<span class="t-muted">←</span> ${hl(c.result)}`;
        call.append(out);
      }
      body.append(call);
    }
    details.append(body);
  };
  if (details.open) fill();
  details.addEventListener('toggle', () => details.open && fill());
  return details;
}

async function renderLog() {
  const { log = [] } = await chrome.storage.session.get('log');
  const q = $('log-filter').value.trim().toLowerCase();
  const onlyErrors = $('log-errors').checked;
  const visible = log.filter((e) => {
    if (onlyErrors && (e.passthrough || (e.status === 200 && !e.error))) return false;
    if (!q) return true;
    return [e.url, ...e.methods, ...(e.calls ?? []).map((c) => c.params)].join(' ').toLowerCase().includes(q);
  });
  $('log-count').textContent = log.length ? `(${visible.length === log.length ? log.length : `${visible.length}/${log.length}`})` : '';
  if (!$('log-details').open) return;
  const box = $('log');
  const scroll = box.scrollTop;
  box.replaceChildren(...(visible.length ? visible.map(renderLogEntry) : [el('div', 'empty', 'nothing yet')]));
  box.scrollTop = scroll;
}
$('log-clear').onclick = () => chrome.storage.session.set({ log: [] });
$('log-filter').addEventListener('input', renderLog);
$('log-errors').addEventListener('change', renderLog);
$('log-details').addEventListener('toggle', renderLog);

chrome.storage.onChanged.addListener((_, area) => {
  if (area === 'local') renderSettings();
  if (area === 'session') renderLog();
});

// ---------- commands ----------
let commandsKey = null;
async function loadCommands({ keepOutput } = {}) {
  const box = $('commands');
  try {
    const commands = (await api('/commands')).filter(
      (c) => !c.hidden && (!c.networks || !activeNetwork || c.networks.includes(activeNetwork)),
    );
    // перерисовываем, только если список или сеть изменились — иначе сбросились бы введённые значения
    const key = JSON.stringify([activeNetwork, commands]);
    if (key === commandsKey) return;
    commandsKey = key;
    const { openCommands = [] } = await store.get('openCommands');
    const groups = Map.groupBy(commands, (c) => c.group);
    box.replaceChildren();
    // без заголовков групп: перед каждой карточкой — разделитель (порядок групп сохраняется)
    for (const [, cmds] of groups) {
      for (const cmd of cmds) box.append(Object.assign(el('hr'), { className: 'divider' }), renderCommand(cmd, openCommands.includes(cmd.name)));
    }
    updateCommandButtons();
    if (keepOutput) {
      const form = box.querySelector(`details.cmd[data-name="${keepOutput.name}"] form`);
      if (form) {
        for (const [field, value] of Object.entries(keepOutput.select ?? {})) {
          if (!form.elements[field]) continue;
          form.elements[field].value = value;
          form.applyPrefill?.(field);
        }
        form.updateVisibility?.();
        showOutput(form, { net: activeNetwork, title: keepOutput.title, body: keepOutput.body });
      }
    }
  } catch (e) {
    commandsKey = null;
    box.textContent = `Failed to load commands: ${e.message}`;
  }
}

function renderCommand(cmd, open) {
  const details = document.createElement('details');
  details.className = 'cmd';
  details.dataset.name = cmd.name;
  details.open = open;
  details.ontoggle = () => updateOpen(cmd.name, details.open);
  const summary = document.createElement('summary');
  summary.textContent = cmd.title;
  details.append(summary);

  const form = document.createElement('form');
  if (cmd.description) {
    const p = document.createElement('p');
    p.className = 'desc';
    p.textContent = cmd.description;
    form.append(p);
  }
  if (cmd.loadError) {
    const p = document.createElement('p');
    p.className = 'load-error';
    p.textContent = cmd.loadError;
    form.append(p);
  }
  const conditional = []; // [label, showIf] — поля, видимые только при определённом значении другого поля
  for (const param of cmd.params ?? []) {
    const label = document.createElement('label');
    label.textContent = param.label ?? param.name;
    let input;
    if (param.type === 'divider') {
      const hr = Object.assign(el('hr'), { className: 'divider field-divider' });
      form.append(hr);
      if (param.showIf) conditional.push([hr, param.showIf]);
      continue;
    }
    if (param.type === 'checkbox') {
      input = Object.assign(document.createElement('input'), { type: 'checkbox' });
      label.className = 'switch cmd-check';
      label.textContent = '';
      label.append(input, el('span', null, param.label ?? param.name));
      input.name = param.name;
      form.append(label);
      if (param.showIf) conditional.push([label, param.showIf]);
      continue;
    }
    if (param.type === 'select') {
      input = document.createElement('select');
      // optionsByNetwork — свой список для каждой сети (например токены в «Установить баланс»)
      const options = param.optionsByNetwork?.[activeNetwork] ?? param.options ?? [];
      input.append(...options.map((o) => new Option(o, o)));
    } else {
      input = document.createElement('input');
      input.type = 'text';
      input.spellcheck = false;
      if (param.type === 'number') input.inputMode = 'decimal';
      if (param.type === 'address' && !param.noSelf) input.placeholder = 'empty = my address';
      if (param.placeholder) input.placeholder = param.placeholder;
    }
    input.name = param.name;
    if (param.required) addRequiredStar(label);
    if (param.default !== undefined) input.value = param.default;
    if (param.type === 'select' && !input.value && input.options.length) input.selectedIndex = 0;
    label.append(input);
    // row: 'имя' — соседние поля с одинаковым row стоят в одной строке
    if (param.row) {
      let row = form.lastElementChild;
      if (!row?.classList.contains('field-row') || row.dataset.row !== param.row) {
        row = el('div', 'field-row');
        row.dataset.row = param.row;
        form.append(row);
      }
      row.append(label);
    } else form.append(label);
    if (param.showIf) conditional.push([label, param.showIf]);
  }
  // showIf: { field: 'значение' | ['a','b'] | { [network]: [...] } }
  const matches = (value, cond) => {
    const c = cond && typeof cond === 'object' && !Array.isArray(cond) ? cond[activeNetwork] ?? [] : cond;
    return Array.isArray(c) ? c.includes(value) : value === c;
  };
  const updateVisibility = () => {
    for (const [label, showIf] of conditional) {
      label.hidden = !Object.entries(showIf).every(([k, v]) => matches(form.elements[k]?.value, v));
    }
  };
  // prefill: { from: 'field', values: { [network]: { [вариант]: значение } } } — подставить при выборе варианта
  const prefillable = (cmd.params ?? []).filter((p) => p.prefill);
  const applyPrefill = (changed) => {
    for (const p of prefillable) {
      if (p.prefill.from !== changed) continue;
      const value = p.prefill.values?.[activeNetwork]?.[form.elements[changed].value];
      form.elements[p.name].value = value ?? p.default ?? '';
    }
  };
  form.addEventListener('change', (e) => {
    if (e.target.name) applyPrefill(e.target.name);
    updateVisibility();
  });
  form.applyPrefill = applyPrefill; // для выбора варианта после перерисовки (см. loadCommands keepOutput.select)
  form.updateVisibility = updateVisibility;
  const run = document.createElement('button');
  run.type = 'submit';
  run.className = 'primary';
  run.textContent = 'Run';
  const buttons = el('div', 'row cmd-buttons');
  buttons.append(run);
  // дополнительные кнопки команды (actions): вызывают другую команду с теми же полями
  for (const action of cmd.actions ?? []) {
    const btn = el('button', `action-btn${action.danger ? ' danger-btn' : ''}`, action.label);
    btn.type = 'button';
    if (action.showIf) conditional.push([btn, action.showIf]);
    btn.onclick = async () => {
      const params = collectParams({ only: action.requires ?? [] });
      if (!params) return;
      if (action.confirm) {
        // {поле} в тексте подставляется из формы, {network} — название сети
        const fill = (t) => t.replace(/\{(\w+)\}/g, (_, k) => (k === 'network' ? networks[activeNetwork]?.label ?? activeNetwork : params[k] ?? ''));
        const ok = await confirmModal({ title: fill(action.confirm.title ?? action.label), text: fill(action.confirm.text ?? 'Are you sure?'), ok: action.confirm.ok ?? action.label, danger: !!action.danger });
        if (!ok) return;
      }
      const title = `${action.label} · ${networks[activeNetwork]?.label ?? activeNetwork}`;
      btn.disabled = true;
      btn.dataset.busy = '1';
      showOutput(form, { net: activeNetwork, title, pending: true });
      try {
        const { result } = await api(`/commands/${action.command}?network=${activeNetwork}`, params);
        showOutput(form, { net: activeNetwork, title, body: result });
        // список вариантов мог измениться (например, сохранили токен) — перерисовать и выбрать сохранённое
        if (action.refresh) {
          await loadCommands({ keepOutput: { name: cmd.name, title, body: result, select: result?.saved ? { token: result.saved } : null } });
        }
      } catch (e) {
        showOutput(form, { net: activeNetwork, title, body: e.message, error: true });
      } finally {
        delete btn.dataset.busy;
        updateCommandButtons();
      }
    };
    buttons.append(btn);
  }
  form.append(buttons);

  // Собрать значения полей. Пустые обязательные (видимые) поля подсвечиваются → возвращает null.
  // only — проверять только эти поля (для кнопок-действий), иначе все обязательные.
  function collectParams({ only } = {}) {
    const params = {};
    let ok = true;
    // сбросить прошлую подсветку — проверяем заново (например, «My address» могли заполнить отдельно)
    form.querySelectorAll('.invalid').forEach((e) => e.classList.remove('invalid'));
    for (const param of cmd.params ?? []) {
      if (param.type === 'divider') continue;
      if (form.elements[param.name].closest('label')?.hidden) continue;
      const field = form.elements[param.name];
      if (param.type === 'checkbox') {
        params[param.name] = field.checked;
        continue;
      }
      let v = field.value.trim();
      const usesMyAddress = param.type === 'address' && !param.noSelf;
      if (usesMyAddress && !v) v = $('my-address').value.trim();
      const mustCheck = param.required && (!only || only.includes(param.name));
      if (mustCheck && !v) {
        flagInvalid(field);
        ok = false;
      }
      params[param.name] = v;
    }
    return ok ? params : null;
  }

  form.onsubmit = async (e) => {
    e.preventDefault();
    const params = collectParams();
    if (!params) return;
    run.disabled = true;
    run.dataset.busy = '1';
    run.textContent = '…';
    const title = `${cmd.title} · ${networks[activeNetwork]?.label ?? activeNetwork}`;
    showOutput(form, { net: activeNetwork, title, pending: true });
    try {
      const auto = $('auto-snapshots').checked ? '&autoSnapshot=1' : '';
      const { result } = await api(`/commands/${cmd.name}?network=${activeNetwork}${auto}`, params);
      showOutput(form, { net: activeNetwork, title, body: result });
    } catch (err) {
      showOutput(form, { net: activeNetwork, title, body: err.message, error: true });
    } finally {
      delete run.dataset.busy;
      run.textContent = 'Run';
      updateCommandButtons();
      refreshStatus();
    }
  };
  details.append(form);
  form.updateVisibility(); // скрыть условные поля и кнопки сразу при отрисовке
  return details;
}

// ---------- обязательные поля ----------
/** Звёздочка обязательного поля — в одной строке с текстом подписи (подпись раскладывается колонкой). */
function addRequiredStar(label) {
  const textNode = [...label.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
  const caption = el('span', 'label-caption');
  if (textNode) {
    caption.textContent = textNode.textContent;
    textNode.replaceWith(caption);
  } else {
    label.prepend(caption);
  }
  caption.append(el('span', 'req-star', '*'));
}

/** Подсветить пустое обязательное поле красной рамкой; снимается при вводе. */
function flagInvalid(input) {
  input.classList.add('invalid');
  const clear = () => {
    input.classList.remove('invalid');
    input.removeEventListener('input', clear);
    input.removeEventListener('change', clear);
  };
  input.addEventListener('input', clear);
  input.addEventListener('change', clear);
}

/** true — поле непустое; иначе подсвечивает и возвращает false. */
function requireValue(input) {
  if (input.value.trim()) return true;
  flagInvalid(input);
  return false;
}

// ---------- модалка подтверждения ----------
/** Показать модалку; resolve(true) — подтвердили, false — отменили (Cancel, Esc, клик мимо). */
function confirmModal({ title, text, ok = 'OK', danger = false }) {
  return new Promise((resolve) => {
    const modal = $('modal');
    $('modal-title').textContent = title;
    $('modal-text').textContent = text;
    $('modal-ok').textContent = ok;
    $('modal-ok').className = danger ? 'danger-btn' : 'primary';
    modal.hidden = false;
    $('modal-cancel').focus();
    const close = (result) => {
      modal.hidden = true;
      document.removeEventListener('keydown', onKey, true);
      modal.onclick = $('modal-ok').onclick = $('modal-cancel').onclick = null;
      resolve(result);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(false);
      }
    };
    document.addEventListener('keydown', onKey, true);
    $('modal-ok').onclick = () => close(true);
    $('modal-cancel').onclick = () => close(false);
    modal.onclick = (e) => e.target === modal && close(false);
  });
}

// ---------- терминальный вывод и подсветка ----------
const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

function hlJSON(value) {
  const json = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return esc(json).replace(
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g,
    (m, str, colon, kw) => {
      if (str) {
        if (colon) return `<span class="t-key">${str}</span>${colon}`;
        return `<span class="${/^"0x[0-9a-f]*"$/i.test(str) ? 't-hex' : 't-str'}">${str}</span>`;
      }
      if (kw) return `<span class="t-bool">${m}</span>`;
      return `<span class="t-num">${m}</span>`;
    },
  );
}

function hlText(text) {
  return esc(text).replace(/0x[0-9a-fA-F]+|\b\d+(?:\.\d+)?\b/g, (m) =>
    m.startsWith('0x') ? `<span class="t-hex">${m}</span>` : `<span class="t-num">${m}</span>`,
  );
}

// объект → JSON с подсветкой; строка → JSON, если парсится, иначе текст с подсвеченными адресами/числами
function hl(value) {
  if (typeof value !== 'string') return hlJSON(value);
  const t = value.trim();
  if (/^[[{"]/.test(t)) {
    try {
      return hlJSON(JSON.stringify(JSON.parse(t), null, 2));
    } catch {}
  }
  return hlText(value);
}

// Окно вывода прямо под карточкой, где нажали кнопку (container — форма команды, снапшоты, консоль)
function showOutput(container, { title, body, error = false, pending = false, after = null, net = null }) {
  let out = container.querySelector(':scope > .output');
  if (!out) {
    out = el('div');
    // after — вставить сразу под этим элементом (например под кнопками), иначе в конец карточки
    if (after) after.after(out);
    else container.append(out);
  }
  out.className = `output term${error ? ' err' : ''}`; // сбрасывает и «collapsed»
  const head = el('div', 't-head');
  const close = el('button', 't-close', '✕');
  close.type = 'button';
  close.title = 'Close';
  close.onclick = () => out.remove();
  // время выполнения (по завершении; пока выполняется — не показываем)
  head.append(el('span', 't-prompt', '›'), ...(net ? [netIcon(net, 13)] : []), el('span', 't-title', title ?? ''), ...(pending ? [] : [timeStamp()]), close);
  // клик по заголовку сворачивает/разворачивает код (кроме ✕)
  head.title = 'Collapse / expand';
  head.onclick = (e) => {
    if (e.target.closest('.t-close')) return;
    out.classList.toggle('collapsed');
  };
  const pre = el('pre', 't-body');
  if (pending) pre.innerHTML = '<span class="t-muted">running…</span>';
  else if (error) pre.innerHTML = `<span class="t-err">✕ ${esc(body)}</span>`;
  else pre.innerHTML = hl(body ?? 'ok');
  out.replaceChildren(head, pre);
  out.scrollIntoView({ block: 'nearest' });
}

async function updateOpen(name, open) {
  const { openCommands = [] } = await store.get('openCommands');
  const next = open ? [...new Set([...openCommands, name])] : openCommands.filter((n) => n !== name);
  await store.set({ openCommands: next });
}


// ---------- вкладка Scripts ----------
const scriptsUi = initScripts({
  $,
  el,
  api,
  hlText,
  esc,
  confirmModal,
  netIcon,
  getNetwork: () => activeNetwork,
  getMyAddress: () => $('my-address').value.trim(),
  updateButtons: () => updateCommandButtons(),
  // пока скрипт выполняется — его кнопки заняты (updateCommandButtons их не трогает)
  setBusy: (card, busy) => {
    card.querySelectorAll('.script-run').forEach((b) => {
      if (busy) {
        b.dataset.busy = '1';
        b.disabled = true;
      } else {
        delete b.dataset.busy;
      }
    });
    if (!busy) updateCommandButtons();
  },
});

// ---------- страницы со свайпом (Форки ↔ Команды) ----------
const pager = $('pager');
const pages = [...pager.querySelectorAll('.page')];
let currentPage = 0;

function markActivePage(i) {
  if (i === 1 && currentPage !== 1 && daemonOnline) loadCommands();
  if (i === 2 && currentPage !== 2 && daemonOnline) scriptsUi.load();
  currentPage = i;
  document.querySelectorAll('.pager-tab, .pager-dots button').forEach((b) => b.classList.toggle('active', Number(b.dataset.page) === i));
  document.querySelectorAll('.pager-tab').forEach((b) => b.setAttribute('aria-selected', String(Number(b.dataset.page) === i)));
  try {
    localStorage.setItem('pagerPage', String(i));
  } catch {}
}

function goToPage(i, smooth = true) {
  i = Math.max(0, Math.min(pages.length - 1, i));
  markActivePage(i);
  pager.scrollTo({ left: i * pager.clientWidth, behavior: smooth ? 'smooth' : 'instant' });
}

// во время свайпа/анимации двигаем только индикатор вкладок…
pager.addEventListener('scroll', () => {
  const progress = pager.scrollLeft / Math.max(1, pager.clientWidth);
  document.querySelector('.pager-indicator').style.setProperty('--pager-progress', String(progress));
}, { passive: true });
// …а активную страницу фиксируем, когда прокрутка остановилась (после «щелчка» на странице)
pager.addEventListener('scrollend', () => {
  const i = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
  if (i !== currentPage) markActivePage(i);
});

document.querySelectorAll('.pager-tab, .pager-dots button').forEach((b) => (b.onclick = () => goToPage(Number(b.dataset.page))));

// ←/→ листают страницы, если фокус не в поле ввода
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowLeft') goToPage(currentPage - 1);
  if (e.key === 'ArrowRight') goToPage(currentPage + 1);
});

// Логи: в узкой раскладке (боковая панель) живут на первой странице, чтобы не прыгать при перелистывании;
// в широкой (вкладка) — отдельной колонкой справа
const logsCol = document.querySelector('.col-logs');
const layoutEl = document.querySelector('.layout');
const wideMq = matchMedia('(min-width: 900px)');
function placeLogs() {
  if (wideMq.matches) {
    if (logsCol.parentElement !== layoutEl) layoutEl.append(logsCol);
  } else if (logsCol.parentElement !== pages[0]) {
    pages[0].append(logsCol);
  }
}
placeLogs();
wideMq.addEventListener('change', placeLogs);

// ширина изменилась (боковую панель потянули) — держим текущую страницу на месте
let pagerWidth = pager.clientWidth;
new ResizeObserver(() => {
  if (pager.clientWidth === pagerWidth) return;
  pagerWidth = pager.clientWidth;
  pager.scrollTo({ left: currentPage * pagerWidth, behavior: 'instant' });
}).observe(pager);

{
  let saved = 0;
  try {
    saved = Number(localStorage.getItem('pagerPage')) || 0;
  } catch {}
  requestAnimationFrame(() => goToPage(saved, false));
}

// ---------- сворачиваемые блоки ----------
const BLOCKS = ['block-fork', 'block-intercept', 'log-details', 'fork-logs-details'];
const wide = matchMedia('(min-width: 900px)').matches;
const blocksKey = `openBlocks:${wide ? 'wide' : 'narrow'}`;

async function initBlocks() {
  const { [blocksKey]: saved } = await store.get(blocksKey);
  for (const id of BLOCKS) {
    const d = $(id);
    // по умолчанию: основные блоки открыты, логи — только в широком режиме
    const def = id.startsWith('block-') || wide;
    d.open = saved?.[id] ?? def;
    d.addEventListener('toggle', async () => {
      const { [blocksKey]: cur = {} } = await store.get(blocksKey);
      store.set({ [blocksKey]: { ...cur, [id]: d.open } });
    });
  }
}

// ---------- init ----------
(async () => {
  // daemonUrl — до initBlocks: раскрытие блоков дёргает refreshStatus, а он должен идти в нужный daemon
  const s = await store.get('daemonUrl');
  if (s.daemonUrl) daemonUrl = s.daemonUrl;
  await initBlocks();
  await renderSettings();
  await renderLog();
  await refreshStatus();
  await loadCommands();
  setInterval(refreshStatus, 2000);
})();
