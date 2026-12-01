// Isolated world: держит конфиг из chrome.storage и пересылает перехваченные запросы в background.
(() => {
  const TAG = '__forkStand';
  const glob = globalThis.forkStandGlob;

  // Для iframe смотрим на хост верхней страницы (стенд может встраивать виджет во фрейм)
  const origins = location.ancestorOrigins;
  let top = { hostname: location.hostname, host: location.host };
  try {
    if (origins && origins.length) top = new URL(origins[origins.length - 1]);
  } catch {}
  // Сайт из списка: «localhost», «localhost:3000», «http://localhost:3000/…» — схема и путь отбрасываются,
  // без порта совпадает любой порт, с портом — только он
  const siteMatches = (entry) => {
    const site = String(entry).trim().replace(/^[a-z*]+:\/\//i, '').replace(/\/.*$/, '');
    return !!site && (glob(site, top.hostname) || glob(site, top.host));
  };

  let lastConfig = null;

  async function pushConfig() {
    try {
      const s = await chrome.storage.local.get(['enabled', 'runningNetworks', 'sites', 'patternsByNetwork']);
      const running = s.runningNetworks ?? [];
      // перехватываем только URL запущенных форков; в какой именно форк — решает background по тем же спискам
      const patterns = [...new Set(running.flatMap((net) => s.patternsByNetwork?.[net] ?? []))];
      const active = !!s.enabled && running.length > 0 && (s.sites ?? []).some(siteMatches);
      lastConfig = { active, patterns };
      window.postMessage({ [TAG]: 'toMain', type: 'config', config: lastConfig }, '*');
    } catch {
      // контекст расширения инвалидирован (расширение перезагрузили) — тихо выходим
    }
  }

  pushConfig();
  chrome.storage.onChanged.addListener((_, area) => area === 'local' && pushConfig());

  window.addEventListener('message', async (e) => {
    if (e.source !== window || !e.data || e.data[TAG] !== 'toBridge') return;
    const msg = e.data;
    if (msg.type === 'hello') {
      if (lastConfig) window.postMessage({ [TAG]: 'toMain', type: 'config', config: lastConfig }, '*');
      return;
    }
    if (msg.type !== 'rpc') return;
    if (!lastConfig?.active) {
      window.postMessage({ [TAG]: 'toMain', type: 'rpcResult', id: msg.id, passthrough: true }, '*');
      return;
    }
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: 'rpc', url: msg.url, body: msg.body });
    } catch (err) {
      res = {
        status: 502,
        body: JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: `fork-stand: ${err.message}` } }),
      };
    }
    window.postMessage({ [TAG]: 'toMain', type: 'rpcResult', id: msg.id, ...res }, '*');
  });
})();
